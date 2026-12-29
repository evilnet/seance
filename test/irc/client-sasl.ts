/**
 * IrcClient + SASL: the CAP REQ/ACK → AUTHENTICATE → CAP END wiring, and the
 * "a login that was asked for must succeed" policy
 * (`features.saslDisconnectOnFail`, on by default). The pure state machine is
 * covered in test/irc/sasl.ts.
 */
import {expect} from "chai";
import sinon from "sinon";
import socket from "../../client/js/socket";
import {
	IrcClient,
	IrcClientOptions,
	saslRequiredHint,
	saslTrustedGaveUpHint,
	SASL_TRUSTED_RETRIES,
} from "../../client/js/irc/client";
import {IdAllocator} from "../../client/js/irc/ids";
import {encodeOAuthBearer, encodePlain, SASL_TIMEOUT_MS} from "../../client/js/irc/sasl";
import {setTokenKeeper, TokenAnswer, TokenKeeper} from "../../client/js/irc/oauth";
import {loginTrusted, trustLogin, useStorageBackend} from "../../client/js/irc/saslTrust";
import {DEFAULT_BRANDING, resetBranding, setBranding} from "../../client/js/branding";
import type {Transport} from "../../client/js/irc/types";
import type {TransportEvent, TransportState} from "../../client/js/irc/transport";
import {MessageType, SharedMsg} from "../../shared/types/msg";

/** Minimal in-memory transport: only what registration and line feeding need. */
class FakeTransport implements Transport {
	state: TransportState = "closed";
	sent: string[] = [];
	closeCalls = 0;
	abandonCalls: string[] = [];
	private listeners: ((ev: TransportEvent) => void)[] = [];

	on(listener: (ev: TransportEvent) => void): () => void {
		this.listeners.push(listener);

		return () => {
			this.listeners = this.listeners.filter((l) => l !== listener);
		};
	}

	connect(): void {
		this.state = "connecting";
	}

	send(line: string): void {
		if (this.state !== "open") {
			throw new Error("WsTransport: not open");
		}

		this.sent.push(line);
	}

	close(): void {
		this.closeCalls++;
		this.state = "closed";
	}

	/** What WsTransport.abandon() does: a lost-connection close, then the schedule. */
	abandon(reason: string): void {
		this.abandonCalls.push(reason);
		this.state = "reconnect-wait";
		this.emit({
			type: "close",
			code: 1006,
			reason,
			wasClean: false,
			willReconnect: true,
			delayMs: 1000,
		});
		this.emit({type: "reconnecting", attempt: 1, delayMs: 1000});
	}

	open(): void {
		this.state = "open";
		this.emit({type: "open", subprotocol: "text.ircv3.net"});
	}

	line(line: string): void {
		this.emit({type: "line", line});
	}

	lines(...lines: string[]): void {
		lines.forEach((line) => this.line(line));
	}

	private emit(ev: TransportEvent): void {
		for (const listener of [...this.listeners]) {
			listener(ev);
		}
	}
}

const OFFERED_CAPS = "multi-prefix account-notify cap-notify server-time echo-message message-tags";

let dispatch: sinon.SinonSpy;
/** Whether this file installed the spy (test/irc/client.ts has a root-level one). */
let ownsSpy = false;

function installSpy(): void {
	const current = (socket as unknown as Record<string, unknown>).dispatch;

	if ((current as {isSinonProxy?: boolean}).isSinonProxy) {
		dispatch = current as sinon.SinonSpy;
		ownsSpy = false;
		return;
	}

	dispatch = sinon.spy(socket, "dispatch");
	ownsSpy = true;
}

function removeSpy(): void {
	if (ownsSpy) {
		dispatch.restore();
	}

	socket.removeAllListeners();
}

function messages(chanId: number): SharedMsg[] {
	return dispatch
		.getCalls()
		.filter((call) => call.args[0] === "msg")
		.map((call) => call.args[1] as {chan: number; msg: SharedMsg})
		.filter((p) => p.chan === chanId)
		.map((p) => p.msg);
}

function errors(chanId: number): string[] {
	return messages(chanId)
		.filter((m) => m.type === MessageType.ERROR)
		.map((m) => m.text ?? "");
}

function texts(chanId: number): string[] {
	return messages(chanId).map((m) => m.text ?? "");
}

/** The QUIT a required-SASL abort sends, and nothing after it. */
function expectAborted(transport: FakeTransport, client: IrcClient): void {
	expect(transport.sent).to.not.include("CAP END");
	expect(transport.sent[transport.sent.length - 1]).to.equal("QUIT :SASL authentication failed");
	expect(transport.closeCalls).to.equal(1);
	expect(client.isQuitting).to.equal(true);
	expect(client.isConnected).to.equal(false);
	// The reason, why it is fatal, and what to do about it.
	expect(errors(client.lobby.id)).to.have.length(2);
	expect(errors(client.lobby.id)[1]).to.equal(
		"Not connecting to irc.test without the login you asked for."
	);
	expect(texts(client.lobby.id)).to.include(saslRequiredHint());
}

/** Options for the deploys that keep the old "connect anyway" behaviour. */
const CARRY_ON: Partial<IrcClientOptions> = {saslDisconnectOnFail: false};

function setup(overrides: Partial<IrcClientOptions> = {}): {
	client: IrcClient;
	transport: FakeTransport;
} {
	const transport = new FakeTransport();
	const client = new IrcClient({
		host: "irc.test",
		port: 8443,
		tls: true,
		nick: "alice",
		join: "",
		sasl: "plain",
		saslAccount: "alice",
		saslPassword: "s3cret",
		ids: new IdAllocator(),
		transportFactory: () => transport,
		highlights: () => ({keywords: [], exceptions: []}),
		...overrides,
	});
	client.connect();
	transport.open();
	return {client, transport};
}

/** Send the LS, answer our REQ with an ACK, and return the requested cap names. */
function offer(transport: FakeTransport, offered: string): string[] {
	transport.line(`:irc.test CAP * LS :${offered}`);
	const req = transport.sent.find((l) => l.startsWith("CAP REQ :"));
	expect(req, "CAP REQ sent").to.be.a("string");
	const names = (req as string).slice("CAP REQ :".length).split(" ");
	transport.line(`:irc.test CAP alice ACK :${names.join(" ")}`);
	return names;
}

function finishRegistration(transport: FakeTransport): void {
	transport.lines(
		":irc.test 001 alice :Welcome to the SeanceDev IRC Network, alice",
		":irc.test 005 alice NETWORK=SeanceDev CASEMAPPING=rfc1459 :are supported by this server",
		":irc.test 422 alice :MOTD File is missing"
	);
}

describe("IrcClient SASL", function () {
	beforeEach(installSpy);
	afterEach(function () {
		removeSpy();
		resetBranding();
	});

	it("requests sasl, authenticates with PLAIN and then sends CAP END", function () {
		const {client, transport} = setup();
		const requested = offer(transport, `${OFFERED_CAPS} sasl=PLAIN,EXTERNAL`);

		expect(requested).to.include("sasl");
		expect(transport.sent).to.not.include("CAP END");
		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE PLAIN");
		expect(client.sasl).to.not.equal(null);

		transport.line("AUTHENTICATE +");
		expect(transport.sent[transport.sent.length - 1]).to.equal(
			`AUTHENTICATE ${encodePlain("alice", "s3cret")}`
		);
		expect(transport.sent).to.not.include("CAP END");

		transport.lines(
			":irc.test 900 alice alice!alice@host alice :You are now logged in as alice",
			":irc.test 903 alice :SASL authentication successful"
		);
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(transport.sent.filter((l) => l === "CAP END")).to.have.length(1);
		expect(client.sasl).to.equal(null);
		expect(client.account).to.equal("alice");
		expect(errors(client.lobby.id)).to.deep.equal([]);
		expect(messages(client.lobby.id).map((m) => m.text)).to.include(
			"You are now logged in as alice"
		);

		finishRegistration(transport);
		expect(client.isConnected).to.equal(true);
	});

	describe("the foreground poke's PONG deadline", function () {
		let clock: sinon.SinonFakeTimers;

		beforeEach(function () {
			clock = sinon.useFakeTimers(1_000_000);
		});

		afterEach(function () {
			clock.restore();
		});

		/** A registered login; `status` is what the server says of its session. */
		function register(status?: string): {client: IrcClient; transport: FakeTransport} {
			const {client, transport} = setup();
			offer(transport, `${OFFERED_CAPS} sasl=PLAIN draft/persistence`);
			welcome(transport, status);
			return {client, transport};
		}

		function welcome(transport: FakeTransport, status?: string): void {
			transport.lines(
				"AUTHENTICATE +",
				":irc.test 903 alice :SASL authentication successful",
				":irc.test 001 alice :Welcome"
			);

			if (status) {
				transport.line(`:irc.test PERSISTENCE STATUS ${status}`);
			}

			transport.line(":irc.test 422 alice :MOTD File is missing");
		}

		it("is 1.5 s for a held session, once the connection has lasted 45 s", function () {
			const {client} = register("ON ON");
			clock.tick(44_999);
			expect(client.foregroundProbeMs()).to.equal(4000);
			clock.tick(1);
			expect(client.foregroundProbeMs()).to.equal(1500);
		});

		it("is 1.5 s for a device attached to a live session", function () {
			const {client, transport} = register("ON OFF");
			transport.line(":irc.test NOTE BOUNCER ALIAS_ATTACHED :Attached to session x as alias");
			clock.tick(45_000);
			expect(client.foregroundProbeMs()).to.equal(1500);
		});

		it("stays 4 s for a login whose session nobody keeps", function () {
			const {client} = register();
			clock.tick(45_000);
			expect(client.foregroundProbeMs()).to.equal(4000);
		});

		it("starts at 4 s again on the next connection", function () {
			const {client, transport} = register("ON ON");
			clock.tick(45_000);
			transport.abandon("no reply to PING");
			transport.open();
			offer(transport, `${OFFERED_CAPS} sasl=PLAIN draft/persistence`);
			welcome(transport, "ON ON");
			expect(client.foregroundProbeMs()).to.equal(4000);
			clock.tick(45_000);
			expect(client.foregroundProbeMs()).to.equal(1500);
		});

		it("is 1.5 s behind soju, but not while a reconnect is still logging in", function () {
			const {client, transport} = setup();
			const caps = `${OFFERED_CAPS} sasl=PLAIN soju.im/bouncer-networks`;
			offer(transport, caps);
			welcome(transport);
			clock.tick(45_000);
			expect(client.foregroundProbeMs()).to.equal(1500);

			transport.abandon("no reply to PING");
			transport.open();
			offer(transport, caps);
			expect(client.foregroundProbeMs()).to.equal(4000);
		});
	});

	it("aborts the connection on a 904, quoting what the server said", function () {
		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed: invalid credentials");

		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: SASL authentication failed: invalid credentials"
		);
		expectAborted(transport, client);
		expect(client.account).to.equal("");
	});

	it("tells the manager to stop a refused login connecting by itself", function () {
		// The same credentials would be refused again at every page load, and
		// an autoconnecting network that never registers leaves no way back
		// to the connect screen to fix them (manager.ts onSaslRejected).
		let rejected = 0;
		const {client, transport} = setup({onSaslRejected: () => rejected++});

		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(rejected).to.equal(1);
		expectAborted(transport, client);
	});

	it("sends the view to the lobby, where the refusal is reported", function () {
		// The connect flow has landed on an autojoin channel by now; the
		// explanation is in the lobby, so network:aborted moves the view there.
		const {client, transport} = setup();

		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		const aborted = dispatch.getCalls().filter((c) => c.args[0] === "network:aborted");
		expect(aborted).to.have.length(1);
		expect(aborted[0].args[1]).to.deep.equal({
			network: client.uuid,
			reason: "SASL authentication failed",
			// What a sign-in panel words its report by (network.ts).
			sasl: "unexplained",
		});
	});

	it("says the login service was what failed when the sasl cap is missing", function () {
		// nefarious2 withdraws `sasl` while its services are split away: a
		// sign-in panel says "try again in a few minutes", not "wrong password".
		const {client, transport} = setup();
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS}`);

		const aborted = dispatch.getCalls().filter((c) => c.args[0] === "network:aborted");
		expect(aborted).to.have.length(1);
		expect(aborted[0].args[1]).to.deep.equal({
			network: client.uuid,
			reason: "the server does not offer SASL",
			sasl: "unavailable",
		});
	});

	it("does not move the view when the deploy connects anyway", function () {
		const {transport} = setup(CARRY_ON);

		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(dispatch.getCalls().filter((c) => c.args[0] === "network:aborted")).to.be.empty;
	});

	it("leaves autoconnect alone when the deploy connects anyway", function () {
		// Nothing was dropped, so there is no loop to break.
		let rejected = 0;
		const {transport} = setup({...CARRY_ON, onSaslRejected: () => rejected++});

		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(rejected).to.equal(0);
	});

	it("reports a 904 and still completes registration when the deploy allows it", function () {
		const {client, transport} = setup(CARRY_ON);
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(errors(client.lobby.id)).to.deep.equal([
			"SASL authentication failed: SASL authentication failed",
		]);
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(transport.closeCalls).to.equal(0);
		expect(client.account).to.equal("");

		finishRegistration(transport);
		expect(client.isConnected).to.equal(true);
		expect(client.state).to.equal("registered");
	});

	it("takes features.saslDisconnectOnFail from the deploy config", function () {
		setBranding({
			...DEFAULT_BRANDING,
			features: {...DEFAULT_BRANDING.features, saslDisconnectOnFail: false},
		});

		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(errors(client.lobby.id)).to.have.length(1);
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(transport.closeCalls).to.equal(0);
	});

	it("aborts before CAP LS when SASL is on but there is nothing to log in with", function () {
		const {client, transport} = setup({saslPassword: ""});

		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: no account name or password is configured"
		);
		expect(transport.sent).to.not.include("CAP LS 302");
		expectAborted(transport, client);
	});

	it("aborts when the server does not offer the sasl cap", function () {
		const {client, transport} = setup();
		// The failure happens while the negotiator is still building its
		// reply, so not even the `CAP REQ` goes out: we QUIT instead.
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS}`);

		expect(transport.sent).to.not.include("AUTHENTICATE PLAIN");
		expect(transport.sent.some((l) => l.startsWith("CAP REQ"))).to.equal(false);
		expect(client.sasl).to.equal(null);
		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: the server does not offer SASL"
		);
		expectAborted(transport, client);
	});

	// ZNC before 1.10 has no client SASL: its login is the server password.
	const ZNC_HINT =
		"Set the server password in this network's settings. For ZNC it is username/network:password.";

	it("points a ZNC without SASL (before 1.10) at the server password", function () {
		const {client, transport} = setup();
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} znc.in/self-message znc.in/batch`);

		expectAborted(transport, client);
		expect(texts(client.lobby.id)).to.include(ZNC_HINT);
	});

	it("does not repeat the server password hint to a ZNC that already has one", function () {
		const {client, transport} = setup({serverPassword: "alice/net:pw"});
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} znc.in/self-message`);

		expectAborted(transport, client);
		expect(texts(client.lobby.id)).to.not.include(ZNC_HINT);
	});

	it("gives no ZNC hint to a server that is not ZNC", function () {
		const {client, transport} = setup();
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS}`);

		expect(texts(client.lobby.id)).to.not.include(ZNC_HINT);
	});

	it("gives no ZNC hint to Ergo, which offers znc.in/self-message and znc.in/playback", function () {
		const {client, transport} = setup();
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} znc.in/playback znc.in/self-message`);

		expect(texts(client.lobby.id)).to.not.include(ZNC_HINT);
	});

	it("reports the missing cap and connects anyway when the deploy allows it", function () {
		const {client, transport} = setup(CARRY_ON);
		const requested = offer(transport, OFFERED_CAPS);

		expect(requested).to.not.include("sasl");
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(errors(client.lobby.id)).to.deep.equal([
			"SASL authentication failed: the server does not offer SASL",
		]);

		finishRegistration(transport);
		expect(client.isConnected).to.equal(true);
	});

	it("aborts, naming the mechanisms, when PLAIN is not among the advertised ones", function () {
		const {client, transport} = setup();
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=EXTERNAL,SCRAM-SHA-256`);

		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: the server offers SASL EXTERNAL,SCRAM-SHA-256, not PLAIN"
		);
		expectAborted(transport, client);
	});

	it("does not request sasl when PLAIN is not advertised, and may still connect", function () {
		const {transport} = setup(CARRY_ON);
		const requested = offer(transport, `${OFFERED_CAPS} sasl=EXTERNAL`);

		expect(requested).to.not.include("sasl");
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
	});

	it("requests sasl when the cap has no value (no CAP 302)", function () {
		const {transport} = setup();
		const requested = offer(transport, `${OFFERED_CAPS} sasl`);

		expect(requested).to.include("sasl");
		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE PLAIN");
	});

	it("does not touch SASL when no account is configured", function () {
		const {transport} = setup({sasl: "", saslAccount: "", saslPassword: ""});
		const requested = offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);

		expect(requested).to.not.include("sasl");
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
	});

	it("ends registration again behind the retries of a REQ NAKed after CAP END", function () {
		// nefarious2 holds registration for a REQ sent after CAP END until the
		// next CAP END (cap-negotiation); without one, 001 never came.
		const {client, transport} = setup({sasl: "", saslAccount: "", saslPassword: ""});
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS}`);
		const req = transport.sent.find((l) => l.startsWith("CAP REQ :")) as string;
		expect(transport.sent.slice(-2)).to.deep.equal([req, "CAP END"]);

		transport.line(`:irc.test CAP alice NAK :${req.slice("CAP REQ :".length)}`);
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(transport.sent.filter((l) => l === "CAP END")).to.have.length(2);

		finishRegistration(transport);
		expect(client.isWelcomed).to.equal(true);
		transport.line(":irc.test CAP alice NEW :draft/pre-away");
		expect(transport.sent.filter((l) => l === "CAP END")).to.have.length(2);
	});

	it("waits for the sasl ACK before AUTHENTICATE, and ends with CAP END when sasl is NAKed", function () {
		// sasl-3.1: the client MUST enable sasl before using AUTHENTICATE.
		const {client, transport} = setup(CARRY_ON);
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=PLAIN`);
		const req = transport.sent.find((l) => l.startsWith("CAP REQ :")) as string;
		const names = req.slice("CAP REQ :".length).split(" ");
		expect(transport.sent[transport.sent.length - 1]).to.equal(req);
		expect(client.sasl).to.equal(null);

		// A NAKed multi-cap REQ is retried one cap at a time...
		transport.line(`:irc.test CAP alice NAK :${names.join(" ")}`);
		expect(transport.sent.filter((l) => l === "CAP REQ :sasl")).to.have.length(1);

		for (const name of names.filter((n) => n !== "sasl")) {
			transport.line(`:irc.test CAP alice ACK :${name}`);
		}

		expect(transport.sent).to.not.include("CAP END");
		expect(transport.sent).to.not.include("AUTHENTICATE PLAIN");

		// ...and a NAK of `sasl` itself ends negotiation with nothing opened.
		transport.line(":irc.test CAP alice NAK :sasl");
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(transport.sent).to.not.include("AUTHENTICATE PLAIN");
		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: the server refused the sasl capability"
		);
	});

	it("opens SASL after a NAKed multi-cap REQ once sasl alone is ACKed", function () {
		// A pipelined opener would have been dropped with the NAKed REQ, and
		// the retry never sent it again: a 12 s wait and a reconnect.
		const {client, transport} = setup();
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=PLAIN`);
		const req = transport.sent.find((l) => l.startsWith("CAP REQ :")) as string;
		const names = req.slice("CAP REQ :".length).split(" ");
		transport.line(`:irc.test CAP alice NAK :${names.join(" ")}`);

		for (const name of names) {
			transport.line(`:irc.test CAP alice ACK :${name}`);
		}

		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE PLAIN");
		transport.line("AUTHENTICATE +");
		transport.lines(
			":irc.test 900 alice alice!alice@host alice :You are now logged in as alice",
			":irc.test 903 alice :SASL authentication successful"
		);
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(client.account).to.equal("alice");
	});

	it("aborts the connection when the server NAKs sasl", function () {
		const {client, transport} = setup();
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=PLAIN`);
		const req = transport.sent.find((l) => l.startsWith("CAP REQ :")) as string;
		const names = req.slice("CAP REQ :".length).split(" ");
		transport.line(`:irc.test CAP alice NAK :${names.join(" ")}`);

		for (const name of names.filter((n) => n !== "sasl")) {
			transport.line(`:irc.test CAP alice ACK :${name}`);
		}

		transport.line(":irc.test CAP alice NAK :sasl");

		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: the server refused the sasl capability"
		);
		expect(transport.sent).to.not.include("AUTHENTICATE PLAIN");
		expectAborted(transport, client);
	});

	it("aborts with AUTHENTICATE * after the timeout and continues", function () {
		const clock = sinon.useFakeTimers();

		try {
			const {client, transport} = setup(CARRY_ON);
			offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
			expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE PLAIN");

			clock.tick(SASL_TIMEOUT_MS + 1);

			expect(transport.sent.slice(-2)).to.deep.equal(["AUTHENTICATE *", "CAP END"]);
			expect(client.sasl).to.equal(null);
			expect(errors(client.lobby.id)).to.deep.equal([
				"SASL authentication failed: timed out waiting for the server",
			]);

			// The server's answer to our abort is shown but does not resend CAP END.
			transport.line(":irc.test 906 alice :SASL authentication aborted");
			expect(transport.sent.filter((l) => l === "CAP END")).to.have.length(1);
			expect(errors(client.lobby.id)).to.have.length(2);

			finishRegistration(transport);
			expect(client.isConnected).to.equal(true);
		} finally {
			clock.restore();
		}
	});

	it("QUITs and retries when the exchange times out: the server, not the login, is the problem", function () {
		// A phone coming back to a slow services link must not be left
		// disconnected for good; it also must not register unauthenticated.
		const clock = sinon.useFakeTimers();

		try {
			const {client, transport} = setup();
			offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);

			clock.tick(SASL_TIMEOUT_MS + 1);

			expect(errors(client.lobby.id)[0]).to.equal(
				"SASL authentication failed: timed out waiting for the server"
			);
			expect(transport.sent).to.include("AUTHENTICATE *");
			expect(transport.sent).to.not.include("CAP END");
			expect(transport.sent[transport.sent.length - 1]).to.equal(
				"QUIT :SASL authentication failed"
			);
			expect(transport.abandonCalls).to.deep.equal(["SASL failed (server)"]);
			expect(transport.closeCalls).to.equal(0);
			expect(client.isQuitting).to.equal(false);
			expect(client.isConnected).to.equal(false);
			expect(errors(client.lobby.id)).to.deep.equal([
				"SASL authentication failed: timed out waiting for the server",
				"Not connecting to irc.test without the login you asked for; trying again.",
			]);
			// Not a credentials problem, and the close that followed was ours.
			expect(texts(client.lobby.id)).to.not.include(saslRequiredHint());
			expect(texts(client.lobby.id)).to.include("Reconnecting in 1s (attempt 1)…");
		} finally {
			clock.restore();
		}
	});

	for (const [when, lines] of [
		[
			"the server gives up waiting for services",
			[
				"AUTHENTICATE +",
				":irc.test 904 alice :SASL authentication failed: request timed out",
			],
		],
		[
			"the services link splits mid-exchange",
			["AUTHENTICATE +", ":irc.test 906 alice :SASL authentication aborted"],
		],
	] as const) {
		it(`QUITs and retries, without turning autoconnect off, when ${when}`, function () {
			// nefarious2's own SASL timeout (10s) beats ours (12s); taking its
			// 904 for a refusal left a network with slow services off for good.
			const clock = sinon.useFakeTimers();

			try {
				let rejected = 0;
				const {client, transport} = setup({onSaslRejected: () => rejected++});
				offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
				transport.lines(...lines);

				expect(rejected).to.equal(0);
				expect(transport.sent).to.not.include("CAP END");
				expect(transport.sent[transport.sent.length - 1]).to.equal(
					"QUIT :SASL authentication failed"
				);
				expect(transport.abandonCalls).to.have.length(1);
				expect(transport.closeCalls).to.equal(0);
				expect(client.isQuitting).to.equal(false);
				expect(texts(client.lobby.id)).to.not.include(saslRequiredHint());
			} finally {
				clock.restore();
			}
		});
	}

	it("gives up waiting for the sasl ACK after the timeout, and retries", function () {
		const clock = sinon.useFakeTimers();

		try {
			let rejected = 0;
			const {client, transport} = setup({onSaslRejected: () => rejected++});
			transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=PLAIN`);

			clock.tick(SASL_TIMEOUT_MS + 1);

			expect(transport.sent).to.not.include("AUTHENTICATE PLAIN");
			expect(transport.sent).to.not.include("CAP END");
			expect(transport.sent[transport.sent.length - 1]).to.equal(
				"QUIT :SASL authentication failed"
			);
			expect(transport.abandonCalls).to.have.length(1);
			expect(rejected).to.equal(0);
			expect(client.isQuitting).to.equal(false);
		} finally {
			clock.restore();
		}
	});

	it("ends CAP when the sasl ACK never comes and the deploy connects anyway", function () {
		const clock = sinon.useFakeTimers();

		try {
			const {client, transport} = setup(CARRY_ON);
			transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=PLAIN`);

			clock.tick(SASL_TIMEOUT_MS + 1);
			expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");

			// The late ACK opens nothing and does not end CAP twice.
			const req = transport.sent.find((l) => l.startsWith("CAP REQ :")) as string;
			transport.line(`:irc.test CAP alice ACK :${req.slice("CAP REQ :".length)}`);
			expect(transport.sent).to.not.include("AUTHENTICATE PLAIN");
			expect(transport.sent.filter((l) => l === "CAP END")).to.have.length(1);
			expect(client.sasl).to.equal(null);
		} finally {
			clock.restore();
		}
	});

	it("keeps a NAK of sasl as the answer when another cap's reply never comes", function () {
		const clock = sinon.useFakeTimers();

		try {
			let rejected = 0;
			const {transport} = setup({onSaslRejected: () => rejected++});
			transport.line(":irc.test CAP * LS :multi-prefix sasl=PLAIN");
			transport.line(":irc.test CAP alice NAK :multi-prefix sasl");
			transport.line(":irc.test CAP alice NAK :sasl");
			// multi-prefix's own reply never comes.

			clock.tick(SASL_TIMEOUT_MS + 1);

			expect(rejected).to.equal(1);
			expect(transport.abandonCalls).to.deep.equal([]);
		} finally {
			clock.restore();
		}
	});

	it("stops the ACK deadline on disconnect", function () {
		const clock = sinon.useFakeTimers();

		try {
			const {client, transport} = setup(CARRY_ON);
			transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=PLAIN`);
			client.disconnect();
			const sent = transport.sent.length;

			clock.tick(SASL_TIMEOUT_MS + 1);

			expect(transport.sent).to.have.length(sent);
			expect(errors(client.lobby.id)).to.deep.equal([]);
		} finally {
			clock.restore();
		}
	});

	it("does not fire the timeout once the exchange completed", function () {
		const clock = sinon.useFakeTimers();

		try {
			const {client, transport} = setup();
			offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
			transport.line("AUTHENTICATE +");
			transport.line(":irc.test 903 alice :SASL authentication successful");
			const sentBefore = transport.sent.length;

			clock.tick(SASL_TIMEOUT_MS * 2);

			expect(transport.sent).to.have.length(sentBefore);
			expect(errors(client.lobby.id)).to.deep.equal([]);
		} finally {
			clock.restore();
		}
	});

	it("tracks 901 (logged out) after registration", function () {
		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.lines(
			":irc.test 900 alice alice!alice@host alice :You are now logged in as alice",
			":irc.test 903 alice :SASL authentication successful"
		);
		finishRegistration(transport);
		expect(client.account).to.equal("alice");

		transport.line(":irc.test 901 alice alice!alice@host :You are now logged out");
		expect(client.account).to.equal("");
		expect(messages(client.lobby.id).map((m) => m.text)).to.include("You are now logged out");
	});

	it("does not count the last connection's login on one that runs no SASL", function () {
		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.lines(
			":irc.test 900 alice alice!alice@host alice :You are now logged in as alice",
			":irc.test 903 alice :SASL authentication successful"
		);
		finishRegistration(transport);
		expect(client.saslOk).to.equal(true);

		// The network is edited to "No authentication" while the socket is down.
		transport.abandon("connection lost");
		client.applySettings({...client.options, sasl: "", saslAccount: "", saslPassword: ""});
		transport.sent.length = 0;
		dispatch.resetHistory();
		transport.open();
		expect(client.saslOk).to.equal(false);

		const requested = offer(transport, OFFERED_CAPS);
		expect(requested).to.not.include("sasl");
		finishRegistration(transport);

		const available = dispatch
			.getCalls()
			.filter((call) => call.args[0] === "webpush:available")
			.map((call) => call.args[1] as {sasl: boolean});
		expect(available).to.have.length(1);
		expect(available[0].sasl).to.equal(false);
	});

	it("EXTERNAL stub sends AUTHENTICATE EXTERNAL and an empty response", function () {
		const {transport} = setup({sasl: "external", saslAccount: "", saslPassword: ""});
		const requested = offer(transport, `${OFFERED_CAPS} sasl=PLAIN,EXTERNAL`);

		expect(requested).to.include("sasl");
		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE EXTERNAL");
		transport.line("AUTHENTICATE +");
		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE +");
	});

	it("takes EXTERNAL refused before any challenge as a refusal, not an outage", function () {
		// Atheme and Anope fail EXTERNAL without a client certificate before
		// `AUTHENTICATE +`, and a browser has none: retrying would loop.
		let rejected = 0;
		const {client, transport} = setup({
			sasl: "external",
			saslAccount: "",
			saslPassword: "",
			onSaslRejected: () => rejected++,
		});
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN,EXTERNAL`);
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(rejected).to.equal(1);
		expect(transport.abandonCalls).to.deep.equal([]);
		expect(client.isQuitting).to.equal(true);
	});
});

describe("IrcClient SASL: the server could not check the login", function () {
	let store: Map<string, string>;

	beforeEach(function () {
		installSpy();
		store = new Map();
		useStorageBackend({
			get: (key) => store.get(key) ?? null,
			set: (key, value) => void store.set(key, value),
			remove: (key) => void store.delete(key),
		});
	});

	afterEach(function () {
		useStorageBackend(null);
		removeSpy();
		resetBranding();
	});

	/**
	 * What a retry looks like: QUIT, the socket given up as lost, no
	 * rejection, and exactly two error lines — the failure and the retry.
	 * The negotiator's `CAP END` flush runs after `beforeEnd` abandoned the
	 * socket; a third line would be that flush reported as sent while
	 * disconnected.
	 */
	function expectRetried(transport: FakeTransport, client: IrcClient, rejected: number): void {
		expect(transport.sent).to.not.include("CAP END");
		expect(transport.sent[transport.sent.length - 1]).to.equal(
			"QUIT :SASL authentication failed"
		);
		expect(transport.abandonCalls).to.have.length.greaterThan(0);
		expect(transport.closeCalls).to.equal(0);
		expect(client.isQuitting).to.equal(false);
		expect(rejected).to.equal(0);
		const reported = errors(client.lobby.id);
		expect(reported).to.have.length(2);
		expect(reported[0]).to.match(/^SASL authentication failed: /);
		expect(reported[1]).to.equal(
			"Not connecting to irc.test without the login you asked for; trying again."
		);
		expect(texts(client.lobby.id)).to.not.include(saslRequiredHint());
	}

	/** A fresh connection on the same client, up to the server's answer to our PLAIN. */
	function again(transport: FakeTransport, offered = `${OFFERED_CAPS} sasl=PLAIN`): void {
		transport.sent = [];
		transport.open();
		offer(transport, offered);
		transport.line("AUTHENTICATE +");
	}

	for (const [what, line] of [
		[
			"its own timeout (it gives up at 10 s, before ours)",
			":irc.test 904 alice :SASL authentication failed: request timed out",
		],
		[
			"its services being unreachable",
			":irc.test 904 alice :SASL authentication failed: service unavailable",
		],
		["its services splitting mid-exchange", ":irc.test 906 alice :SASL authentication aborted"],
	]) {
		it(`retries after ${what}, even for a login never seen to work`, function () {
			let rejected = 0;
			const {client, transport} = setup({onSaslRejected: () => rejected++});
			offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
			transport.line("AUTHENTICATE +");
			transport.line(line);

			expectRetried(transport, client, rejected);
		});
	}

	it("remembers a login that worked, and forgets it when the credentials change", function () {
		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 903 alice :SASL authentication successful");
		expect(loginTrusted(client.uuid, "alice")).to.equal(true);
		expect(loginTrusted(client.uuid, "bob")).to.equal(false);

		client.applySettings({
			host: "irc.test",
			port: 8443,
			tls: true,
			join: "",
			sasl: "plain",
			saslAccount: "alice",
			saslPassword: "changed",
		} as Parameters<IrcClient["applySettings"]>[0]);
		expect(loginTrusted(client.uuid, "alice")).to.equal(false);
	});

	it("still takes a bare 904 for a refusal when the login never worked here", function () {
		let rejected = 0;
		const {client, transport} = setup({onSaslRejected: () => rejected++});
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(rejected).to.equal(1);
		expectAborted(transport, client);
	});

	it(`gives a login that worked ${SASL_TRUSTED_RETRIES} more tries on a bare 904, then stays down and keeps the login`, function () {
		// nefarious2 answers a Keycloak it cannot reach with the same bare 904
		// as a wrong password, for the whole of the outage: giving the login
		// up would turn autoconnect off, and the cold start after the outage
		// would never dial.
		let rejected = 0;
		const {client, transport} = setup({onSaslRejected: () => rejected++});
		trustLogin(client.uuid, "alice");

		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");

		for (let i = 0; i < SASL_TRUSTED_RETRIES; i++) {
			transport.line(":irc.test 904 alice :SASL authentication failed");
			expect(transport.abandonCalls, `retry ${i + 1}`).to.have.length(i + 1);
			expect(rejected).to.equal(0);
			again(transport);
		}

		transport.line(":irc.test 904 alice :SASL authentication failed");
		expect(transport.abandonCalls).to.have.length(SASL_TRUSTED_RETRIES);
		expect(transport.closeCalls).to.equal(1);
		expect(client.isQuitting).to.equal(true);
		expect(client.isConnected).to.equal(false);
		// Down, but not given up: no rejection (autoconnect stays), the login kept.
		expect(rejected).to.equal(0);
		expect(loginTrusted(client.uuid, "alice")).to.equal(true);
		expect(texts(client.lobby.id)).to.include(saslTrustedGaveUpHint());
		expect(texts(client.lobby.id)).to.not.include(saslRequiredHint());

		// The next connect the user or a page load asks for gets the tries again.
		client.connect();
		again(transport);
		transport.line(":irc.test 904 alice :SASL authentication failed");
		expect(transport.abandonCalls).to.have.length(SASL_TRUSTED_RETRIES + 1);
		expect(rejected).to.equal(0);
	});

	it("forgets a login edited while the exchange ran, even when the old one then succeeds", function () {
		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");

		client.applySettings({
			host: "irc.test",
			port: 8443,
			tls: true,
			join: "",
			sasl: "plain",
			saslAccount: "alice",
			saslPassword: "changed",
		} as Parameters<IrcClient["applySettings"]>[0]);
		transport.line(":irc.test 903 alice :SASL authentication successful");
		// The old password proved itself; the edited one has not.
		expect(loginTrusted(client.uuid, "alice")).to.equal(true);

		transport.abandon("lost");
		transport.open(); // the edited settings are taken here
		expect(loginTrusted(client.uuid, "alice")).to.equal(false);
	});

	it("ends with the report once the user has disconnected, even for a failure it would retry", function () {
		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		client.disconnect();
		expect(transport.closeCalls).to.equal(1);

		transport.line(":irc.test 904 alice :SASL authentication failed: request timed out");

		// The server's line, quoted whole, and nothing after it.
		expect(errors(client.lobby.id)).to.deep.equal([
			"SASL authentication failed: SASL authentication failed: request timed out",
		]);
		expect(transport.abandonCalls).to.have.length(0);
		expect(client.isQuitting).to.equal(true);
	});

	it("starts the count again after a login succeeds", function () {
		let rejected = 0;
		const {client, transport} = setup({onSaslRejected: () => rejected++});
		trustLogin(client.uuid, "alice");
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");

		for (let i = 0; i < SASL_TRUSTED_RETRIES; i++) {
			transport.line(":irc.test 904 alice :SASL authentication failed");
			again(transport);
		}

		transport.line(":irc.test 903 alice :SASL authentication successful");
		again(transport);
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(rejected).to.equal(0);
		expect(transport.abandonCalls).to.have.length(SASL_TRUSTED_RETRIES + 1);
	});

	it("retries when the sasl cap is gone on a network where the login worked (services split)", function () {
		// nefarious2 leaves sasl out of CAP LS while its services are not linked.
		let rejected = 0;
		const {client, transport} = setup({onSaslRejected: () => rejected++});
		trustLogin(client.uuid, "alice");
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS}`);

		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: the server does not offer SASL"
		);
		expectRetried(transport, client, rejected);
	});

	it("retries when the server NAKs sasl on a network where the login worked", function () {
		let rejected = 0;
		const {client, transport} = setup({onSaslRejected: () => rejected++});
		trustLogin(client.uuid, "alice");
		transport.line(`:irc.test CAP * LS :${OFFERED_CAPS} sasl=PLAIN`);
		const req = transport.sent.find((l) => l.startsWith("CAP REQ :")) as string;
		const names = req.slice("CAP REQ :".length).split(" ");
		transport.line(`:irc.test CAP alice NAK :${names.join(" ")}`);

		for (const name of names.filter((n) => n !== "sasl")) {
			transport.line(`:irc.test CAP alice ACK :${name}`);
		}

		transport.line(":irc.test CAP alice NAK :sasl");

		// Nothing was opened: the opener waits for the ACK.
		expect(transport.sent).to.not.include("AUTHENTICATE PLAIN");
		expectRetried(transport, client, rejected);
	});

	it("never retries without credentials, trusted or not", function () {
		let rejected = 0;
		const transport = new FakeTransport();
		const client = new IrcClient({
			host: "irc.test",
			port: 8443,
			tls: true,
			nick: "alice",
			join: "",
			sasl: "plain",
			saslAccount: "alice",
			saslPassword: "",
			ids: new IdAllocator(),
			transportFactory: () => transport,
			highlights: () => ({keywords: [], exceptions: []}),
			onSaslRejected: () => rejected++,
		});
		trustLogin(client.uuid, "alice");
		client.connect();
		transport.open();

		expect(transport.abandonCalls).to.deep.equal([]);
		expect(rejected).to.equal(1);
	});
});

describe("IrcClient SASL: a deploy that lets only accounts in", function () {
	/** A sign-in panel, with or without its guest half (branding.ts `accountRequired`). */
	const signInDeploy = (guestAccess: boolean) =>
		setBranding({
			...DEFAULT_BRANDING,
			defaultNetwork: {host: "irc.test", port: 8443, tls: true},
			features: {...DEFAULT_BRANDING.features, signIn: true, guestAccess},
		});

	const NO_LOGIN: Partial<IrcClientOptions> = {sasl: "", saslAccount: "", saslPassword: ""};

	beforeEach(installSpy);
	afterEach(function () {
		removeSpy();
		resetBranding();
	});

	/** A client that has not dialled yet; it logs in with nothing unless told to. */
	function idle(overrides: Partial<IrcClientOptions> = {}) {
		const transport = new FakeTransport();
		let rejected = 0;
		const client = new IrcClient({
			host: "irc.test",
			port: 8443,
			tls: true,
			nick: "guest1234",
			join: "#lobby",
			ids: new IdAllocator(),
			transportFactory: () => transport,
			highlights: () => ({keywords: [], exceptions: []}),
			onSaslRejected: () => rejected++,
			...NO_LOGIN,
			...overrides,
		});
		return {client, transport, rejected: () => rejected};
	}

	it("does not dial a network with no login, and says why", function () {
		// A guest's saved entry from before guests were turned off,
		// `/server <host>`, "No authentication" in the network's settings:
		// each would register as the stranger the deploy turned away.
		signInDeploy(false);
		const {client, transport, rejected} = idle();
		client.connect();

		expect(transport.state).to.equal("closed");
		expect(transport.sent).to.deep.equal([]);
		expect(client.isConnected).to.equal(false);
		expect(errors(client.lobby.id)).to.deep.equal([
			"Not connecting to irc.test without signing in: only accounts can connect here.",
		]);
		// Final: the entry stops connecting by itself, and the view goes to
		// the lobby that says why.
		expect(rejected()).to.equal(1);
		const aborted = dispatch.getCalls().filter((c) => c.args[0] === "network:aborted");
		expect(aborted).to.have.length(1);
		expect(aborted[0].args[1]).to.include({network: client.uuid});
	});

	it("stops at the socket's open too, before NICK and USER", function () {
		// Options can change while a reconnect waits (network:edit applies
		// them at once then), and the transport redials by itself.
		const {client, transport, rejected} = idle();
		client.connect();
		expect(transport.state).to.equal("connecting");

		signInDeploy(false);
		transport.open();

		expect(transport.sent).to.deep.equal(["QUIT :Sign-in required"]);
		expect(transport.closeCalls).to.equal(1);
		expect(client.isConnected).to.equal(false);
		expect(client.isQuitting).to.equal(true);
		expect(rejected()).to.equal(1);
	});

	it("dials a network that logs in, as ever", function () {
		signInDeploy(false);
		const {client, transport, rejected} = idle({
			sasl: "plain",
			saslAccount: "alice",
			saslPassword: "s3cret",
		});
		client.connect();
		transport.open();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);

		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE PLAIN");
		expect(errors(client.lobby.id)).to.deep.equal([]);
		expect(rejected()).to.equal(0);
	});

	it("lets a guest in where the panel offers guests", function () {
		signInDeploy(true);
		const {client, transport, rejected} = idle();
		client.connect();
		transport.open();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);

		expect(transport.sent).to.include("NICK guest1234");
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		finishRegistration(transport);
		expect(client.isConnected).to.equal(true);
		expect(rejected()).to.equal(0);
	});

	it("never carries on past a failed login, whatever saslDisconnectOnFail says", function () {
		signInDeploy(false);
		const {client, transport} = setup(CARRY_ON);
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		expect(transport.sent).to.not.include("CAP END");
		expect(transport.sent[transport.sent.length - 1]).to.equal(
			"QUIT :SASL authentication failed"
		);
		expect(client.isQuitting).to.equal(true);
	});

	it("points at the settings for the password, never at No authentication", function () {
		signInDeploy(false);
		const {client, transport} = setup();
		offer(transport, `${OFFERED_CAPS} sasl=PLAIN`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");

		const hint = "Check the account name and password, then sign in again.";
		expect(saslRequiredHint()).to.equal(hint);
		expect(texts(client.lobby.id)).to.include(hint);
		expect(texts(client.lobby.id).join("\n")).to.not.include("No authentication");
	});
});

/** A keeper whose answers the test gives by hand. */
class ManualKeeper {
	asked = 0;
	dropped = 0;
	private resolvers: ((answer: TokenAnswer) => void)[] = [];

	token(): Promise<TokenAnswer> {
		this.asked++;
		return new Promise((resolve) => this.resolvers.push(resolve));
	}

	answer(answer: TokenAnswer): Promise<void> {
		for (const resolve of this.resolvers.splice(0)) {
			resolve(answer);
		}

		// Past the client's own `.then`.
		return new Promise((resolve) => setTimeout(resolve, 0));
	}

	droppedTokens: string[] = [];

	dropAccessToken(token: string): void {
		this.dropped++;
		this.droppedTokens.push(token);
	}

	held = new Set<object>();

	hold(holder: object): void {
		this.held.add(holder);
	}

	release(holder: object): void {
		this.held.delete(holder);
	}
}

describe("IrcClient SASL: OAUTHBEARER (provider sign-in)", function () {
	const TOKEN = "header.payload.sig";
	let keeper: ManualKeeper;
	const OAUTH: Partial<IrcClientOptions> = {
		sasl: "oauthbearer",
		saslAccount: "alice",
		saslPassword: "",
	};

	beforeEach(function () {
		installSpy();
		keeper = new ManualKeeper();
		setTokenKeeper(keeper as unknown as TokenKeeper, {host: "irc.test", port: 8443, tls: true});
	});
	afterEach(function () {
		setTokenKeeper(null);
		removeSpy();
		resetBranding();
	});

	it("asks for a token as the socket opens and logs in with it", async function () {
		const {client, transport} = setup(OAUTH);
		expect(keeper.asked).to.equal(1);
		await keeper.answer({token: TOKEN, account: "alice"});

		offer(transport, `${OFFERED_CAPS} sasl=PLAIN,OAUTHBEARER`);
		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE OAUTHBEARER");
		transport.line("AUTHENTICATE +");
		expect(transport.sent[transport.sent.length - 1]).to.equal(
			`AUTHENTICATE ${encodeOAuthBearer(TOKEN)}`
		);
		transport.lines(
			":irc.test 900 alice alice!alice@host alice :You are now logged in as alice",
			":irc.test 903 alice :SASL authentication successful"
		);
		expect(transport.sent[transport.sent.length - 1]).to.equal("CAP END");
		expect(client.account).to.equal("alice");
		// Logged in with the token: its sign-in is kept alive while connected.
		expect(keeper.held.has(client)).to.equal(true);
	});

	it("sends no token to a server other than the deploy's, whatever the settings say", function () {
		const {client, transport} = setup({...OAUTH, host: "irc.elsewhere.test"});
		expect(keeper.asked).to.equal(0);
		expect(transport.sent.some((l) => l.startsWith("AUTHENTICATE"))).to.equal(false);
		expect(errors(client.lobby.id)[0]).to.match(/no account name or password/);
	});

	it("sends a token that comes after the server is ready for it", async function () {
		const {transport} = setup(OAUTH);
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		expect(transport.sent[transport.sent.length - 1]).to.equal("AUTHENTICATE OAUTHBEARER");

		await keeper.answer({token: TOKEN, account: "alice"});
		expect(transport.sent[transport.sent.length - 1]).to.equal(
			`AUTHENTICATE ${encodeOAuthBearer(TOKEN)}`
		);
	});

	it("does not connect without a sign-in, and says to sign in again", async function () {
		const {client, transport} = setup(OAUTH);
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		await keeper.answer({error: "signin"});

		expect(transport.sent).to.include("AUTHENTICATE *");
		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: the sign-in has ended; sign in again"
		);
		expectAborted(transport, client);
	});

	it("fails before opening the exchange when the answer came first", async function () {
		const {client, transport} = setup(OAUTH);
		await keeper.answer({error: "signin"});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);

		expect(transport.sent).to.not.include("AUTHENTICATE OAUTHBEARER");
		expectAborted(transport, client);
	});

	it("retries when the provider cannot be reached", async function () {
		const {client, transport} = setup(OAUTH);
		await keeper.answer({error: "unavailable"});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);

		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: the sign-in provider could not be reached"
		);
		expect(transport.abandonCalls).to.have.length(1);
	});

	it("drops a token the server refused, so the next login refreshes", async function () {
		const {transport} = setup(OAUTH);
		await keeper.answer({token: TOKEN, account: "alice"});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed: invalid token");
		expect(keeper.droppedTokens).to.deep.equal([TOKEN]);
	});

	it("tries once more when a kept token is refused, with a fresh one", async function () {
		const {client, transport} = setup(OAUTH);
		await keeper.answer({token: TOKEN, account: "alice"});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");
		// Retried like a server that could not check it, not given up on.
		expect(transport.abandonCalls).to.have.length(1);
		expect(client.isQuitting).to.equal(false);
	});

	it("gives up when a token fresh from the provider is refused", async function () {
		const {client, transport} = setup(OAUTH);
		await keeper.answer({token: TOKEN, account: "alice", refreshed: true});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		transport.line(":irc.test 904 alice :SASL authentication failed");
		expect(transport.abandonCalls).to.have.length(0);
		expect(client.isQuitting).to.equal(true);
	});

	it("drops no token when the exchange ends before one was sent", async function () {
		const {transport} = setup(OAUTH);
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		await keeper.answer({error: "signin"});
		expect(keeper.droppedTokens).to.deep.equal([]);
	});

	it("keeps a token the server refused before it went out", async function () {
		const {transport} = setup(OAUTH);
		await keeper.answer({token: TOKEN, account: "alice"});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		// A 904 to the mechanism line itself: the token was never seen.
		transport.line(":irc.test 904 alice :SASL authentication failed");
		expect(transport.sent).to.not.include(`AUTHENTICATE ${encodeOAuthBearer(TOKEN)}`);
		expect(keeper.droppedTokens).to.deep.equal([]);
	});

	it("does not log in as another account the provider has signed in since", async function () {
		const {client, transport} = setup(OAUTH);
		await keeper.answer({token: TOKEN, account: "bob"});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);

		expect(transport.sent.some((l) => l.startsWith("AUTHENTICATE"))).to.equal(false);
		expect(errors(client.lobby.id)[0]).to.equal(
			"SASL authentication failed: this device is signed in as someone else; sign in again as alice"
		);
	});

	it("sends no token to the deploy's host on another port, or without TLS", function () {
		for (const other of [{port: 6697}, {tls: false}]) {
			keeper.asked = 0;
			const {transport} = setup({...OAUTH, ...other});
			expect(keeper.asked).to.equal(0);
			expect(transport.sent.some((l) => l.startsWith("AUTHENTICATE"))).to.equal(false);
		}
	});

	it("feeds no exchange with a token that comes after the connection closed", async function () {
		const {client, transport} = setup(OAUTH);
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		client.disconnect();
		transport.sent.length = 0;
		await keeper.answer({token: TOKEN, account: "alice"});
		expect(transport.sent).to.deep.equal([]);
	});

	it("lets go of the sign-in when the server logs it out", async function () {
		const {client, transport} = setup(OAUTH);
		await keeper.answer({token: TOKEN, account: "alice"});
		offer(transport, `${OFFERED_CAPS} sasl=OAUTHBEARER`);
		transport.line("AUTHENTICATE +");
		transport.lines(
			":irc.test 900 alice alice!alice@host alice :You are now logged in as alice",
			":irc.test 903 alice :SASL authentication successful"
		);
		expect(keeper.held.has(client)).to.equal(true);
		transport.line(":irc.test 901 alice alice!alice@host :You are now logged out");
		expect(keeper.held.has(client)).to.equal(false);
	});

	it("has nothing to log in with on a deploy without a provider", function () {
		setTokenKeeper(null);
		const {client, transport} = setup(OAUTH);
		expect(keeper.asked).to.equal(0);
		expect(transport.sent.some((l) => l.startsWith("CAP"))).to.equal(false);
		expect(errors(client.lobby.id)[0]).to.match(/no account name or password/);
	});
});
