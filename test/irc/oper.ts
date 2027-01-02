import {expect} from "chai";
import sinon from "sinon";
import socket from "../../client/js/socket";
import {IrcClient} from "../../client/js/irc/client";
import {IdAllocator} from "../../client/js/irc/ids";
import {dispatchInput} from "../../client/js/irc/commands";
import {
	LoggedNotice,
	NoticeLog,
	transactOn,
	trim,
	MAX_AGE_MS,
	MAX_ENTRIES,
	SAVE_DELAY_MS,
	useNoticeLogBackend,
} from "../../client/js/irc/noticelog";
import {
	getNote,
	getOperPrefs,
	OPER_PREFS_KEY,
	resetRoutes,
	routeFor,
	setRoute,
	setNote,
	setSnomaskPref,
	setTemporaryRoute,
	sweepTemporaryRoutes,
	temporaryRouteFor,
	useOperPrefsBackend,
} from "../../client/js/irc/operprefs";
import {applyModeString, levelOf, parseFeature, parsePrivs} from "../../client/js/irc/oper";
import {parseLine} from "../../client/js/irc/message";
import {request, REQUEST_TIMEOUT_MS} from "../../client/js/irc/request";
import {MessageType, SharedMsg} from "../../shared/types/msg";
import type {SharedOperState} from "../../shared/types/oper";
import {NO_FAKE_LAG} from "../../client/js/irc/fakelag";
import {FakeTransport} from "./support";

let dispatch: sinon.SinonSpy;
let ownsSpy = false;
let prefsStore: Map<string, string>;
let logStore: Map<string, LoggedNotice[]>;

function installSpy(): void {
	const current = (socket as unknown as Record<string, unknown>).dispatch;

	if ((current as {isSinonProxy?: boolean}).isSinonProxy) {
		dispatch = current as sinon.SinonSpy;
		ownsSpy = false;
	} else {
		dispatch = sinon.spy(socket, "dispatch");
		ownsSpy = true;
	}

	prefsStore = new Map();
	useOperPrefsBackend({
		get: (key) => prefsStore.get(key) ?? null,
		set: (key, value) => prefsStore.set(key, value),
	});

	logStore = new Map();
	useNoticeLogBackend({
		load: (uuid) => Promise.resolve(logStore.get(uuid)),
		save(uuid, entries) {
			logStore.set(uuid, [...entries]);
			return Promise.resolve();
		},
		remove(uuid) {
			logStore.delete(uuid);
			return Promise.resolve();
		},
	});
}

function removeSpy(): void {
	if (ownsSpy) {
		dispatch.restore();
	}

	useOperPrefsBackend(null);
	useNoticeLogBackend(null);
	socket.removeAllListeners();
}

function messages(chanId: number): SharedMsg[] {
	return dispatch
		.getCalls()
		.filter((call) => call.args[0] === "msg")
		.map((call) => call.args[1] as {chan: number; msg: SharedMsg; unread?: number})
		.filter((p) => p.chan === chanId)
		.map((p) => p.msg);
}

function operStates(): SharedOperState[] {
	return dispatch
		.getCalls()
		.filter((call) => call.args[0] === "oper:state")
		.map((call) => (call.args[1] as {state: SharedOperState}).state);
}

const NEF_VERSION = "u2.10.12.14+Nefarious(2.0.0)";

/** A registered client on a nefarious2 server with labeled-response + batch. */
function setup(opts: {labels?: boolean; version?: string; uuid?: string} = {}): {
	client: IrcClient;
	transport: FakeTransport;
} {
	const labels = opts.labels ?? true;
	const caps = labels ? "batch labeled-response message-tags server-time" : "server-time";
	const transport = new FakeTransport();
	const client = new IrcClient({
		host: "irc.test",
		port: 8443,
		tls: true,
		nick: "opr",
		join: "#seance",
		sasl: "",
		saslAccount: "",
		saslPassword: "",
		uuid: opts.uuid,
		ids: new IdAllocator(),
		transportFactory: () => transport,
		highlights: () => ({keywords: [], exceptions: []}),
		fakeLag: NO_FAKE_LAG,
	});

	client.connect();
	transport.open();
	transport.lines(
		`:irc.test CAP * LS :${caps}`,
		`:irc.test CAP opr ACK :${caps}`,
		":irc.test 001 opr :Welcome to the SeanceDev IRC Network, opr",
		`:irc.test 004 opr irc.test ${
			opts.version ?? NEF_VERSION
		} abdgiknoqswxyzBDHLMNORWXY abCcDdhHikLlMmNnOopPQRrSsTtvZz bkLlov`,
		":irc.test 005 opr CHANTYPES=#& PREFIX=(ov)@+ CHANMODES=b,k,Ll,imnpst CASEMAPPING=rfc1459 WHOX :are supported by this server",
		":irc.test 422 opr :MOTD File is missing",
		":opr!opr@host JOIN #seance",
		":irc.test 353 opr = #seance :@opr bob",
		":irc.test 366 opr #seance :End of /NAMES list."
	);
	transport.sent = [];
	dispatch.resetHistory();

	return {client, transport};
}

/** The label the last line we sent carries (`@label=r1 …` → `r1`). */
function lastLabel(transport: FakeTransport): string {
	const m = /^@label=(\S+) /.exec(transport.sent[transport.sent.length - 1] ?? "");
	return m ? m[1] : "";
}

/** Let promise callbacks run (requests resolve asynchronously). */
async function flush(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
}

describe("oper tools: labeled requests (irc/request.ts)", function () {
	beforeEach(installSpy);
	afterEach(removeSpy);

	it("resolves with the whole labeled batch, and the handlers never see it", async function () {
		const {client, transport} = setup();
		const reply = request(client, "STATS u");

		expect(transport.sent).to.deep.equal(["@label=r1 STATS u"]);
		transport.lines(
			"@label=r1 :irc.test BATCH +AA labeled-response",
			"@batch=AA :irc.test 242 opr :Server Up 0 days, 0:01:59",
			"@batch=AA :irc.test 250 opr :Highest connection count: 3 (3 clients)",
			"@batch=AA :irc.test 219 opr u :End of /STATS report",
			":irc.test BATCH -AA"
		);

		const unit = await reply;
		expect(unit.outcome).to.equal("batch");
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["242", "250", "219"]);
		expect(messages(client.lobby.id), "no raw lines").to.have.length(0);
	});

	it("takes an untagged server NOTICE inside our open batch into it (evilnet/nefarious2#119)", async function () {
		const {client, transport} = setup();
		const reply = request(client, "STATS w");
		const label = lastLabel(transport);

		transport.lines(
			`@label=${label} :irc.test BATCH +AB labeled-response`,
			":irc.test NOTICE opr :Minute  Hour    Day   Yest. YYest. Userload for:",
			":irc.test NOTICE opr :   0.0     0.0     0     0     0   local clients",
			"@batch=AB :irc.test 219 opr w :End of /STATS report",
			":irc.test BATCH -AB"
		);

		const unit = await reply;
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["NOTICE", "NOTICE", "219"]);
		expect(messages(client.lobby.id)).to.have.length(0);
	});

	it("leaves a real server notice (a +W whois notice) inside our open batch to be routed", async function () {
		const {client, transport} = setup();
		const reply = request(client, "STATS u");
		const label = lastLabel(transport);

		transport.lines(
			`@label=${label} :irc.test BATCH +AD labeled-response`,
			":irc.test NOTICE opr :*** Notice -- bob (b@h) did a /whois on you.",
			"@batch=AD :irc.test 219 opr u :End of /STATS report",
			":irc.test BATCH -AD"
		);

		const unit = await reply;
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["219"]);
		expect(
			messages(client.lobby.id).map((m) => m.text),
			"routed, not swallowed"
		).to.satisfy((texts: string[]) => texts.some((t) => t.includes("bob")));
	});

	it("collects an untagged reply it named and resolves on the ACK (evilnet/nefarious2#120)", async function () {
		const {client, transport} = setup();
		const reply = request(client, "PRIVS", {untagged: ["270"]});
		const label = lastLabel(transport);

		transport.lines(
			":irc.test 270 opr opr :CHAN_LIMIT KILL CHECK",
			`@label=${label} :irc.test ACK`
		);

		const unit = await reply;
		expect(unit.outcome).to.equal("ack");
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["270"]);
	});

	it("collects labeled lines until an end numeric when the server does not batch", async function () {
		const {client, transport} = setup();
		const reply = request(client, "GLINE", {end: ["281"]});
		const label = lastLabel(transport);

		transport.lines(
			`@label=${label} :irc.test 280 opr *@1.2.3.4 1791600000 1791500000 1791600000 * + :spam`,
			`@label=${label} :irc.test 281 opr :End of G-line List`
		);

		const unit = await reply;
		expect(unit.outcome).to.equal("lines");
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["280", "281"]);
	});

	it("takes the rest of a list whose first line alone is labeled", async function () {
		const {client, transport} = setup();
		const reply = request(client, "GLINE", {end: ["281"]});
		const label = lastLabel(transport);

		transport.lines(
			`@label=${label} :irc.test 280 opr *@1.2.3.4 1791600000 1791500000 1791600000 * + :spam`,
			":irc.test 280 opr *@1.2.3.5 1791600000 1791500000 1791600000 * + :spam",
			":irc.test 281 opr :End of G-line List"
		);

		const unit = await reply;
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["280", "280", "281"]);
	});

	it("ends on an error numeric even with end numerics given", async function () {
		const {client, transport} = setup();
		const reply = request(client, "GLINE +x@y * 1h :z", {end: ["281"]});
		transport.line(
			`@label=${lastLabel(
				transport
			)} :irc.test 481 opr :Permission Denied: Insufficient privileges`
		);

		const unit = await reply;
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["481"]);
	});

	it("ends on a FAIL even with end numerics given", async function () {
		const {client, transport} = setup();
		const reply = request(client, "GLINE +x@y * 1h :z", {end: ["281"]});
		transport.line(`@label=${lastLabel(transport)} :irc.test FAIL GLINE NO_PRIVS :Not allowed`);

		const unit = await reply;
		expect(unit).to.include({outcome: "lines"});
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["FAIL"]);
	});

	it("does not take a NOTICE into our batch from a user, or to anyone but us", async function () {
		const {client, transport} = setup();
		const reply = request(client, "STATS w");
		const label = lastLabel(transport);

		transport.lines(
			`@label=${label} :irc.test BATCH +AD labeled-response`,
			":bob!b@h NOTICE opr :not part of it",
			":irc.test NOTICE * :*** Notice -- not part of it either",
			"@batch=AD :irc.test 219 opr w :End of /STATS report",
			":irc.test BATCH -AD"
		);

		const unit = await reply;
		expect(unit.lines.map((m) => m.command)).to.deep.equal(["219"]);
	});

	it("collects a named untagged reply only from the server and outside other batches", async function () {
		const {client, transport} = setup();
		const reply = request(client, "PRIVS", {untagged: ["270"]});
		const label = lastLabel(transport);

		transport.lines(
			":bob!b@h 270 opr opr :FAKE",
			":irc.test BATCH +X other",
			"@batch=X :irc.test 270 opr opr :SOMEONE ELSE'S",
			":irc.test BATCH -X",
			":irc.test 270 opr opr :CHAN_LIMIT KILL CHECK",
			`@label=${label} :irc.test ACK`
		);

		const unit = await reply;
		expect(unit.lines.map((m) => m.params.at(-1))).to.deep.equal(["CHAN_LIMIT KILL CHECK"]);
	});

	it("resolves `closed` with nothing at once when it cannot ask, and honours its own timeout", async function () {
		const clock = sinon.useFakeTimers({toFake: ["setTimeout", "clearTimeout"]});

		try {
			const {client, transport} = setup();
			const quick = request(client, "STATS g", {timeoutMs: 1000});
			clock.tick(1001);
			expect((await quick).outcome).to.equal("timeout");

			transport.close();
			expect(await request(client, "STATS g")).to.deep.equal({lines: [], outcome: "closed"});
		} finally {
			clock.restore();
		}
	});

	it("leaves someone else's labeled batch to the normal handlers", function () {
		const {client, transport} = setup();
		const chan = client.findChannel("#seance")!;

		transport.lines(
			"@label=s9 :irc.test BATCH +AC labeled-response",
			"@batch=AC :bob!b@h PRIVMSG #seance :hello",
			":irc.test BATCH -AC"
		);

		expect(messages(chan.id).map((m) => m.text)).to.deep.equal(["hello"]);
	});

	it("resolves `closed` when the socket goes, and `timeout` when the server never finishes", async function () {
		const clock = sinon.useFakeTimers({toFake: ["setTimeout", "clearTimeout"]});

		try {
			const {client, transport} = setup();
			const slow = request(client, "STATS g");
			clock.tick(REQUEST_TIMEOUT_MS + 1);
			expect((await slow).outcome).to.equal("timeout");

			const cut = request(client, "STATS g");
			transport.close();
			expect((await cut).outcome).to.equal("closed");
		} finally {
			clock.restore();
		}
	});

	it("does not send at all without labeled-response", async function () {
		const {client, transport} = setup({labels: false});
		const unit = await request(client, "STATS u");

		expect(unit.outcome).to.equal("closed");
		expect(transport.sent).to.deep.equal([]);
	});
});

describe("oper tools: oper state (irc/oper.ts)", function () {
	beforeEach(installSpy);
	afterEach(removeSpy);

	it("parses mode strings, levels, PRIVS and GET replies", function () {
		const modes = new Set<string>();
		applyModeString(modes, "+owsg-w+x");
		expect(Array.from(modes).sort().join("")).to.equal("gosx");
		expect(levelOf(modes)).to.equal("global");
		expect(levelOf(new Set(["O"]))).to.equal("local");
		expect(levelOf(new Set(["o", "a"]))).to.equal("admin");
		expect(levelOf(new Set(["i"]))).to.equal("none");

		expect(
			parsePrivs(parseLine(":irc.test 270 opr opr :CHAN_LIMIT KILL WIDE_GLINE")!)
		).to.deep.equal(["CHAN_LIMIT", "KILL", "WIDE_GLINE"]);
		expect(
			parseFeature(parseLine(":irc.test 284 opr :Boolean value of CONNEXIT_NOTICES: FALSE")!)
		).to.deep.equal({
			name: "CONNEXIT_NOTICES",
			value: "FALSE",
		});
		expect(
			parseFeature(
				parseLine(":irc.test 284 opr :Integer value of SNOMASK_OPERDEFAULT: 5645")!
			)
		).to.deep.equal({name: "SNOMASK_OPERDEFAULT", value: "5645"});
	});

	it("an own +o (whoever set it) asks for PRIVS, the snomask and the features", async function () {
		const {client, transport} = setup();

		transport.line(":opr!opr@host MODE opr +owsg");
		await flush();

		expect(operStates().at(-1)).to.include({
			level: "global",
			umodes: "gosw",
			profile: "nefarious2",
		});
		expect(transport.sent.map((l) => l.replace(/^@label=\S+ /, ""))).to.have.members([
			"PRIVS",
			"MODE opr +s +0",
			"GET CONNEXIT_NOTICES",
			"GET SNOMASK_OPERDEFAULT",
		]);

		const labelOf = (cmd: string) =>
			/^@label=(\S+) /.exec(transport.sent.find((l) => l.endsWith(cmd))!)![1];

		transport.lines(
			":irc.test 270 opr opr :CHAN_LIMIT KILL CHECK",
			`@label=${labelOf("PRIVS")} :irc.test ACK`,
			`@label=${labelOf("+s +0")} :irc.test 008 opr 5645 :: Server notice mask (0x160d)`,
			`@label=${labelOf(
				"CONNEXIT_NOTICES"
			)} :irc.test 284 opr :Boolean value of CONNEXIT_NOTICES: FALSE`,
			`@label=${labelOf(
				"SNOMASK_OPERDEFAULT"
			)} :irc.test 284 opr :Integer value of SNOMASK_OPERDEFAULT: 5645`
		);
		await flush();

		const state = operStates().at(-1)!;
		expect(state.privs).to.deep.equal(["CHAN_LIMIT", "KILL", "CHECK"]);
		expect(state.privsKnown).to.equal(true);
		expect(state.snomask).to.equal(5645);
		expect(state.features).to.deep.equal({
			CONNEXIT_NOTICES: "FALSE",
			SNOMASK_OPERDEFAULT: "5645",
		});
		expect(client.oper.level).to.equal("global");
		expect(
			messages(client.lobby.id).filter((m) => m.type !== MessageType.MODE),
			"replies not shown raw"
		).to.have.length(0);
	});

	it("announces each oper-up answer as it lands, not after the last one", async function () {
		const {transport} = setup();

		transport.line(":opr!opr@host MODE opr +owsg");
		await flush();

		const privs = transport.sent.find((l) => l.endsWith("PRIVS"))!;
		transport.lines(
			":irc.test 270 opr opr :CHAN_LIMIT KILL CHECK",
			`${/^(@label=\S+) /.exec(privs)![1]} :irc.test ACK`
		);
		await flush();

		// The snomask and the features are still out: the panel shows the
		// privileges anyway.
		expect(operStates().at(-1)).to.include({privsKnown: true});
		expect(operStates().at(-1)!.privs).to.deep.equal(["CHAN_LIMIT", "KILL", "CHECK"]);
	});

	it("puts back the snomask chosen last time after oper-up", async function () {
		const {client, transport} = setup();
		setSnomaskPref(client.uuid, 983039);

		transport.line(":opr!opr@host MODE opr +ow");
		await flush();
		const privs = transport.sent.find((l) => l.endsWith("PRIVS"))!;
		transport.line(`${/^(@label=\S+) /.exec(privs)![1]} :irc.test ACK`);

		for (const line of transport.sent.filter((l) => l.includes(" GET "))) {
			transport.line(`${/^(@label=\S+) /.exec(line)![1]} :irc.test ACK`);
		}

		await flush();

		// Last of the oper-up's own lines; the services question follows it
		// (services/detect.ts).
		expect(transport.sent.filter((l) => !l.endsWith(" STATS R")).at(-1)).to.match(
			/^@label=\S+ MODE opr \+s 983039$/
		);
	});

	it("a restore that waited its turn reads the chosen mask again when it runs", async function () {
		const {client, transport} = setup();
		setSnomaskPref(client.uuid, 983039);
		// The clock is full: everything waits its turn behind fake lag.
		const waiting: (() => void)[] = [];
		const room = () => waiting.splice(0).forEach((go) => go());
		sinon.stub(client.background, "fits").returns(false);
		sinon.stub(client, "whenRoom").callsFake((key: string) =>
			// The services question (services/detect.ts) waits behind the
			// restore, and is not this test's business: it never gets its turn.
			key.startsWith("services:")
				? new Promise<void>(() => undefined)
				: new Promise<void>((resolve) => waiting.push(resolve))
		);

		transport.line(":opr!opr@host MODE opr +ow");
		await flush();
		room(); // the oper-up queries' turn
		await flush();

		for (const line of transport.sent.filter((l) => /PRIVS|GET /.test(l))) {
			transport.line(`${/^(@label=\S+) /.exec(line)![1]} :irc.test ACK`);
		}

		await flush();
		expect(waiting, "the restore is queued").to.have.length(1);
		// The oper picks another mask in the panel while the restore waits.
		setSnomaskPref(client.uuid, 5645);
		room();
		await flush();

		expect(
			transport.sent.some((l) => / MODE opr \+s 983039$/.test(l)),
			"the old mask"
		).to.equal(false);
	});

	it("-o drops the level and the privileges; the snomask goes with -s", function () {
		const {client, transport} = setup();
		transport.line(":opr!opr@host MODE opr +ows");
		client.oper.privs = ["KILL"];
		client.oper.snomask = 5645;

		transport.line(":opr!opr@host MODE opr -o");
		expect(client.oper.level).to.equal("none");
		expect(client.oper.privs).to.deep.equal([]);
		expect(client.oper.snomask).to.equal(5645);

		transport.line(":opr!opr@host MODE opr -s");
		expect(client.oper.snomask).to.equal(undefined);
	});

	/** Register `transport` again, as a reconnect does (setup() cleared `sent`). */
	function reregister(transport: FakeTransport, before: string[] = []): void {
		transport.close();
		transport.open();
		transport.lines(
			":irc.test CAP * LS :batch labeled-response",
			":irc.test CAP opr ACK :batch labeled-response",
			...before,
			":irc.test 001 opr :Welcome",
			":irc.test 422 opr :MOTD File is missing"
		);
	}

	it("a bouncer revive or attach takes its oper state from the MODE line after the MOTD", async function () {
		// nefarious2 d759a1a: the revived or attached connection is told its
		// modes (and a non-default snomask) after the end of the MOTD, as a
		// fresh registration is. A field an older build stored asks nothing.
		prefsStore.set(OPER_PREFS_KEY, JSON.stringify({u1: {wasOper: true}}));
		const {client, transport} = setup({uuid: "u1"});

		reregister(transport);
		expect(client.oper.level, "nothing before the mode line").to.equal("none");
		expect(
			transport.sent.some((l) => / MODE opr$/.test(l)),
			"no MODE <me>"
		).to.equal(false);

		transport.lines(
			":opr!opr@host MODE opr +owsg",
			":irc.test 008 opr 983039 :: Server notice mask (0xeffff)"
		);
		await flush();

		expect(client.oper.level).to.equal("global");
		expect(client.oper.snomask).to.equal(983039);
		expect(
			transport.sent.some((l) => l.endsWith(" PRIVS")),
			"then the oper-up queries"
		).to.equal(true);
		expect(
			transport.sent.some((l) => / MODE opr$/.test(l)),
			"still no MODE <me>"
		).to.equal(false);
	});

	it("a network opered before registration ended asks nothing more", function () {
		const {transport} = setup({uuid: "u3"});
		reregister(transport, [":opr!opr@host MODE opr +o"]);
		expect(transport.sent.some((l) => / MODE opr$/.test(l))).to.equal(false);
	});

	it("asks for the privileges again when services change them", async function () {
		const {client, transport} = setup();
		transport.line(":opr!opr@host MODE opr +o");
		await flush();
		const before = transport.sent.filter((l) => l.endsWith(" PRIVS")).length;

		transport.line(":irc.test NOTICE opr :Your privileges were modified");
		expect(transport.sent.filter((l) => l.endsWith(" PRIVS")).length).to.equal(before + 1);
		expect(messages(client.lobby.id).at(-1)?.text, "still shown").to.equal(
			"Your privileges were modified"
		);
	});

	it("an +o that lands before 001 is followed up once registration is done", function () {
		const transport = new FakeTransport();
		const client = new IrcClient({
			host: "irc.test",
			port: 8443,
			tls: true,
			nick: "opr",
			join: "",
			sasl: "",
			saslAccount: "",
			saslPassword: "",
			ids: new IdAllocator(),
			transportFactory: () => transport,
			highlights: () => ({keywords: [], exceptions: []}),
			fakeLag: NO_FAKE_LAG,
		});

		client.connect();
		transport.open();
		transport.lines(
			":irc.test CAP * LS :batch labeled-response",
			":irc.test CAP opr ACK :batch labeled-response",
			":opr!opr@host MODE opr +o"
		);
		expect(client.oper.level).to.equal("global");
		expect(
			transport.sent.some((l) => l.endsWith("PRIVS")),
			"nothing asked before 001"
		).to.equal(false);

		transport.lines(":irc.test 001 opr :Welcome", ":irc.test 422 opr :MOTD File is missing");
		expect(transport.sent.some((l) => /^@label=\S+ PRIVS$/.test(l))).to.equal(true);
	});

	it("a typed /mode +s answer (008) updates the snomask and says so where the user is", function () {
		const {client, transport} = setup();
		transport.line(":opr!opr@host MODE opr +os");
		transport.line(":irc.test 008 opr 983039 :: Server notice mask (0xeffff)");

		expect(client.oper.snomask).to.equal(983039);
		const shown = messages(client.lobby.id).find((m) =>
			m.text?.startsWith("Server notice mask")
		);
		expect(shown).to.include({
			text: "Server notice mask: 983039 (0xeffff)",
			showInActive: true,
		});
	});
});

describe("oper tools: temporary routes (irc/operprefs.ts)", function () {
	beforeEach(installSpy);
	afterEach(removeSpy);

	const now = Date.UTC(2026, 9, 10, 21, 0, 0);
	const HOUR = 3600_000;

	it("a temporary route is honoured until it lapses, then what stood before comes back", function () {
		setRoute("n1", "client.connect", "off");
		setTemporaryRoute("n1", "client.connect", "active", now + HOUR);

		expect(routeFor("n1", "client.connect", "network", now)).to.equal("active");
		expect(temporaryRouteFor("n1", "client.connect", now)).to.deep.equal({
			route: "active",
			until: now + HOUR,
			revert: "off",
		});
		expect(getOperPrefs("n1").routes).to.deep.equal({"client.connect": "off"});

		// Lapsed: reverted on the way past, and the stored temporary is gone.
		expect(routeFor("n1", "client.connect", "network", now + HOUR)).to.equal("off");
		expect(getOperPrefs("n1").temporary).to.equal(undefined);
		expect(temporaryRouteFor("n1", "client.connect", now + HOUR)).to.equal(undefined);
	});

	it("reverts to the default when nothing was chosen before, and a second temporary keeps the first's return", function () {
		setTemporaryRoute("n1", "oper.up", "off", now + HOUR);
		setTemporaryRoute("n1", "oper.up", "active", now + 2 * HOUR);
		expect(getOperPrefs("n1").temporary!["oper.up"].revert).to.equal(undefined);
		expect(routeFor("n1", "oper.up", "network", now)).to.equal("active");

		expect(sweepTemporaryRoutes("n1", now + 3 * HOUR)).to.equal(true);
		expect(sweepTemporaryRoutes("n1", now + 3 * HOUR)).to.equal(false);
		expect(getOperPrefs("n1")).to.deep.equal({});
		expect(routeFor("n1", "oper.up", "network", now + 3 * HOUR)).to.equal("network");
	});

	it("a choice made for good ends the temporary one; reset clears both", function () {
		setTemporaryRoute("n1", "oper.up", "off", now + HOUR);
		setRoute("n1", "oper.up", "network");
		expect(getOperPrefs("n1")).to.deep.equal({routes: {"oper.up": "network"}});

		setTemporaryRoute("n1", "oper.up", "off", now + HOUR);
		resetRoutes("n1");
		expect(getOperPrefs("n1")).to.deep.equal({});
	});

	it("a network's prefs never land on Object.prototype", function () {
		const leaked = () => (Object.prototype as {snomask?: unknown}).snomask;

		try {
			expect(getOperPrefs("constructor")).to.deep.equal({});
			setSnomaskPref("__proto__", 5645);
			expect(leaked()).to.equal(undefined);
			expect(getOperPrefs("__proto__")).to.deep.equal({snomask: 5645});
			expect(getOperPrefs("n1")).to.deep.equal({});
		} finally {
			delete (Object.prototype as {snomask?: unknown}).snomask;
		}
	});

	it("loads prefs written before temporary routes existed", function () {
		prefsStore.set(
			OPER_PREFS_KEY,
			JSON.stringify({n1: {routes: {"oper.up": "off"}, snomask: 5645}})
		);
		expect(routeFor("n1", "oper.up", "active", now)).to.equal("off");
		expect(temporaryRouteFor("n1", "oper.up", now)).to.equal(undefined);
		expect(sweepTemporaryRoutes("n1", now)).to.equal(false);
		expect(getOperPrefs("n1")).to.deep.equal({routes: {"oper.up": "off"}, snomask: 5645});
	});

	it("drops a malformed temporary route from a restored file instead of throwing", function () {
		prefsStore.set(
			OPER_PREFS_KEY,
			JSON.stringify({
				n1: {temporary: {"client.connect": null, "oper.up": {route: "off"}}},
			})
		);
		expect(sweepTemporaryRoutes("n1", now)).to.equal(false);
		expect(routeFor("n1", "client.connect", "network", now)).to.equal("network");
		expect(temporaryRouteFor("n1", "oper.up", now)).to.equal(undefined);
	});

	it("drops a restored network entry or `temporary` that is not an object", function () {
		prefsStore.set(OPER_PREFS_KEY, JSON.stringify({n1: "x", n2: {temporary: [null]}}));
		expect(getOperPrefs("n1")).to.deep.equal({});
		expect(sweepTemporaryRoutes("n2", now)).to.equal(false);
		expect(routeFor("n2", "oper.up", "active", now)).to.equal("active");
		setRoute("n1", "oper.up", "off");
		expect(getOperPrefs("n1")).to.deep.equal({routes: {"oper.up": "off"}});
	});

	it("drops a restored snomask, route or note of the wrong type", function () {
		prefsStore.set(
			OPER_PREFS_KEY,
			JSON.stringify({
				n1: {
					snomask: "1 x",
					wasOper: true,
					routes: {"oper.up": "loud", "client.connect": "off"},
					temporary: {"ban.add": {route: "off", until: now + HOUR, revert: "loud"}},
					notes: {alice: "seen before", bob: 3},
				},
				n2: {notes: "abc"},
			})
		);
		expect(getOperPrefs("n1")).to.deep.equal({
			routes: {"client.connect": "off"},
			temporary: {},
			notes: {alice: "seen before"},
		});
		expect(getNote("n2", "0")).to.equal("");
	});

	it("keeps notes by their own keys, `constructor` and `__proto__` included", function () {
		setNote("n1", "alice", "seen before");
		expect(getNote("n1", "constructor")).to.equal("");
		expect(getNote("n1", "toString")).to.equal("");

		setNote("n1", "__proto__", "odd nick");
		expect(getNote("n1", "__proto__")).to.equal("odd nick");
		expect(getNote("n1", "alice")).to.equal("seen before");

		setNote("n1", "__proto__", "");
		expect(getNote("n1", "__proto__")).to.equal("");
		expect(Object.keys(getOperPrefs("n1").notes ?? {})).to.deep.equal(["alice"]);
	});

	it("the IRC layer routes by it: a kind shown here for a while is promoted, then not", function () {
		const {client, transport} = setup();
		const line =
			":irc.test NOTICE * :*** Notice -- Client connecting: bob (b@h) [1.2.3.4] {Users} [Bob] <ABAAC>";

		setTemporaryRoute(client.uuid, "client.connect", "active", Date.now() + HOUR);
		transport.line(line);
		expect(messages(client.lobby.id)[0].showInActive).to.equal(true);

		setTemporaryRoute(client.uuid, "client.connect", "active", Date.now() - 1);
		transport.line(line);
		expect(messages(client.lobby.id)[1].showInActive).to.equal(undefined);
		expect(getOperPrefs(client.uuid).temporary).to.equal(undefined);
	});
});

describe("oper tools: server notice and WALLOPS routing (irc/snotice.ts)", function () {
	beforeEach(installSpy);
	afterEach(removeSpy);

	it("an important notice shows in the active window, without unread", function () {
		const {client, transport} = setup();
		const unread = client.lobby.shared.unread;
		transport.line(
			":irc.test NOTICE * :*** Notice -- opr (opr@172.17.0.1) is now a global operator (O)"
		);

		const [msg] = messages(client.lobby.id);
		expect(msg.type).to.equal(MessageType.SNOTICE);
		expect(msg.text).to.equal("opr (opr@172.17.0.1) is now a global operator (O)");
		expect(msg.showInActive).to.equal(true);
		expect(msg.snotice).to.deep.include({kind: "oper.up", category: "OLDSNO", route: "active"});
		expect(msg.snotice!.origin, "our own server is not named").to.equal(undefined);
		expect(client.lobby.shared.unread).to.equal(unread);

		transport.line(":leaf.test NOTICE * :*** Notice -- bob (b@h) is now a global operator (O)");
		expect(messages(client.lobby.id)[1].snotice!.origin).to.equal("leaf.test");
	});

	it("a plain notice in the network window names its server only when it is not ours", function () {
		const {client, transport} = setup();
		transport.line(":irc.test NOTICE me :Highest connection count: 24 (21 clients)");
		transport.line(":leaf.test NOTICE me :A line from another server");

		const [ours, theirs] = messages(client.lobby.id);
		expect(ours.type).to.equal(MessageType.NOTICE);
		expect(ours.origin).to.equal(undefined);
		expect(theirs.origin).to.equal("leaf.test");
	});

	it("a routine notice stays in the network window without unread", function () {
		const {client, transport} = setup();
		const unread = client.lobby.shared.unread;
		transport.line(
			":irc.test NOTICE * :*** Notice -- Client connecting: bob (bob@cpe.example) [203.0.113.7] {Users} [Bob [the] Builder] <ABAAC>"
		);

		const [msg] = messages(client.lobby.id);
		expect(msg.snotice).to.deep.include({kind: "client.connect", route: "network"});
		expect(msg.snotice!.fields).to.include({nick: "bob", ip: "203.0.113.7"});
		expect(msg.showInActive).to.equal(undefined);
		expect(client.lobby.shared.unread).to.equal(unread);
	});

	it("follows the oper's routing choices: off drops it, active promotes it", function () {
		const {client, transport} = setup();
		setRoute(client.uuid, "client.connect", "off");
		transport.line(
			":irc.test NOTICE * :*** Notice -- Client connecting: bob (b@h) [1.2.3.4] {Users} [Bob] <ABAAC>"
		);
		expect(messages(client.lobby.id)).to.have.length(0);

		setRoute(client.uuid, "client.connect", "active");
		transport.line(
			":irc.test NOTICE * :*** Notice -- Client connecting: bob (b@h) [1.2.3.4] {Users} [Bob] <ABAAC>"
		);
		expect(messages(client.lobby.id)[0].showInActive).to.equal(true);
	});

	it("an unrecognised notice goes to the network window as `unknown`", function () {
		const {client, transport} = setup();
		transport.line(":irc.test NOTICE * :*** Notice -- something nobody has seen before");

		const [msg] = messages(client.lobby.id);
		expect(msg.snotice).to.deep.include({kind: "unknown", category: "OTHER", route: "network"});
	});

	it("leaves other notices alone: a service's, and the pre-registration ones", function () {
		const {client, transport} = setup();
		transport.line(":X3!X3@services.test NOTICE opr :*** Notice -- not from a server");
		transport.line(":irc.test NOTICE opr :Highest connection count: 3 (3 clients)");

		expect(messages(client.lobby.id).map((m) => m.type)).to.deep.equal([
			MessageType.NOTICE,
			MessageType.NOTICE,
		]);
	});

	it("tells WALLOPS, WALLUSERS, server WALLOPS and DESYNCH apart", function () {
		const {client, transport} = setup();
		transport.lines(
			":rubin!r@h WALLOPS :* split in 5",
			":rubin!r@h WALLOPS :$ maintenance tonight",
			":irc.test WALLOPS :* Remote CONNECT leaf.test 4400 from rubin",
			":irc.test WALLOPS :Protocol Violation from hub.test: bad"
		);

		const msgs = messages(client.lobby.id);
		expect(msgs.map((m) => [m.snotice!.kind, m.text, m.showInActive])).to.deep.equal([
			["wallops", "split in 5", true],
			["wallusers", "maintenance tonight", true],
			["wallops.server", "Remote CONNECT leaf.test 4400 from rubin", true],
			["desynch", "Protocol Violation from hub.test: bad", undefined],
		]);
		expect(msgs[0]).to.deep.include({
			type: MessageType.WALLOPS,
			from: {nick: "rubin", mode: ""},
		});
	});

	it("keeps every routed line in the notice log, but not the dropped ones", function () {
		const {client, transport} = setup();
		setRoute(client.uuid, "desynch", "off");
		transport.lines(
			":irc.test NOTICE * :*** Notice -- opr (opr@h) is now a global operator (O)",
			":irc.test WALLOPS :Protocol Violation from hub.test: bad",
			":rubin!r@h WALLOPS :* hi"
		);

		expect(client.noticeLog.all().map((e) => e.snotice.kind)).to.deep.equal([
			"oper.up",
			"wallops",
		]);
	});
});

describe("oper tools: commands (irc/commands/oper.ts)", function () {
	beforeEach(installSpy);
	afterEach(removeSpy);

	it("/stats u becomes one report message where it was typed", async function () {
		const {client, transport} = setup();
		const chan = client.findChannel("#seance")!;

		dispatchInput(client, chan, "/stats u");
		expect(transport.sent).to.deep.equal(["@label=r1 STATS u"]);

		transport.lines(
			"@label=r1 :irc.test BATCH +AA labeled-response",
			"@batch=AA :irc.test 242 opr :Server Up 0 days, 0:01:59",
			"@batch=AA :irc.test 219 opr u :End of /STATS report",
			":irc.test BATCH -AA"
		);
		await flush();

		const msgs = messages(chan.id);
		expect(msgs).to.have.length(1);
		expect(msgs[0].type).to.equal(MessageType.REPORT);
		expect(msgs[0].report!.kind).to.equal("stats");
		expect(msgs[0].report!.command).to.equal("STATS u");
		expect(msgs[0].report!.raw).to.include("Server Up 0 days, 0:01:59");
	});

	it("/check reports an error reply as the card's error", async function () {
		const {client, transport} = setup();
		const chan = client.findChannel("#seance")!;

		dispatchInput(client, chan, "/check bob");
		transport.line(
			`@label=${lastLabel(
				transport
			)} :irc.test 481 opr :Permission Denied: Insufficient privileges`
		);
		await flush();

		const [msg] = messages(chan.id);
		expect(msg.type).to.equal(MessageType.REPORT);
		expect(msg.report!.error).to.be.a("string").and.not.equal("");
	});

	it("/check on another server shows no empty card; its unlabeled answer shows raw", async function () {
		const {client, transport} = setup();
		const chan = client.findChannel("#seance")!;

		dispatchInput(client, chan, "/check leaf.test bob");
		expect(transport.sent).to.deep.equal(["@label=r1 CHECK leaf.test bob"]);

		// The label is not forwarded: ACKed at once, the answer comes later.
		transport.line(`@label=r1 :irc.test ACK`);
		await flush();
		expect(messages(chan.id)).to.deep.equal([]);

		transport.lines(
			":leaf.test 286 opr :Information for user bob",
			":leaf.test 291 opr :End of CHECK"
		);
		await flush();
		expect(messages(client.lobby.id).map((m) => m.text)).to.deep.equal([
			"286 Information for user bob",
			"291 End of CHECK",
		]);
	});

	it("/check on another server is a card once the server carries the label to it", async function () {
		// What nefarious2 sends once CHECK is in its forwarded-label table
		// (ircd/forwarded_label.c): the remote answer in a labelled batch.
		const {client, transport} = setup();
		const chan = client.findChannel("#seance")!;

		dispatchInput(client, chan, "/check leaf.test bob");
		transport.lines(
			"@label=r1 :irc.test BATCH +fw1 labeled-response",
			"@batch=fw1 :leaf.test 290 opr : ",
			"@batch=fw1 :leaf.test 286 opr :Information for user bob",
			"@batch=fw1 :leaf.test 290 opr : ",
			"@batch=fw1 :leaf.test 290 opr :           Nick:: bob (ACAAB)",
			"@batch=fw1 :leaf.test 290 opr :  User/Hostmask:: bob@host.example",
			"@batch=fw1 :leaf.test 291 opr : ",
			":irc.test BATCH -fw1"
		);
		await flush();

		const msgs = messages(chan.id);
		expect(msgs).to.have.length(1);
		expect(msgs[0].type).to.equal(MessageType.REPORT);
		expect(msgs[0].report!.kind).to.equal("check-user");
		expect(msgs[0].report!.command).to.equal("CHECK leaf.test bob");
		expect(messages(client.lobby.id)).to.deep.equal([]);
	});

	it("/privs shows the privileges as chips and keeps our own", async function () {
		const {client, transport} = setup();
		const chan = client.findChannel("#seance")!;

		dispatchInput(client, chan, "/privs");
		transport.lines(
			":irc.test 270 opr opr :KILL CHECK",
			`@label=${lastLabel(transport)} :irc.test ACK`
		);
		await flush();

		const [msg] = messages(chan.id);
		expect(msg.report!.sections[0].entries![0].value).to.deep.equal({
			t: "chips",
			v: ["KILL", "CHECK"],
		});
		expect(client.oper.privs).to.deep.equal(["KILL", "CHECK"]);
	});

	it("without labeled-response the commands go out plainly", function () {
		const {client, transport} = setup({labels: false});
		const chan = client.findChannel("#seance")!;

		dispatchInput(client, chan, "/stats g");
		dispatchInput(client, chan, "/check #seance -o");
		expect(transport.sent).to.deep.equal(["STATS g", "CHECK #seance -o"]);
	});
});

describe("oper tools: the notice log (irc/noticelog.ts)", function () {
	beforeEach(installSpy);
	afterEach(removeSpy);

	const entry = (time: number, kind = "oper.up"): LoggedNotice => ({
		time,
		type: "snotice",
		text: `t${time}`,
		snotice: {kind, category: "OLDSNO", fields: {}, route: "network"},
	});

	/** A stand-in IDBDatabase whose one transaction the test ends by hand. */
	function fakeDb(opts: {throwOnTransaction?: boolean} = {}) {
		const tx: Record<string, unknown> = {
			error: null,
			objectStore: () => ({put: () => ({})}),
		};
		const db = {
			closed: 0,
			close() {
				db.closed++;
			},
			transaction() {
				if (opts.throwOnTransaction) {
					throw new DOMException("closing", "InvalidStateError");
				}

				return tx;
			},
		};
		return {db: db as unknown as IDBDatabase & {closed: number}, tx};
	}

	it("an aborted transaction rejects and closes the database", async function () {
		const {db, tx} = fakeDb();
		const done = transactOn(db, "readwrite", (store) => {
			store.put([], "u1");
		});

		tx.error = new DOMException("quota", "QuotaExceededError");
		(tx.onabort as () => void)();

		const error = await done.then(
			() => undefined,
			(err: unknown) => err
		);
		expect((error as DOMException).name).to.equal("QuotaExceededError");
		expect(db.closed).to.equal(1);
	});

	it("a transaction that cannot start rejects and closes the database", async function () {
		const {db} = fakeDb({throwOnTransaction: true});
		const error = await transactOn(db, "readonly", () => undefined).then(
			() => undefined,
			(err: unknown) => err
		);
		expect((error as DOMException).name).to.equal("InvalidStateError");
		expect(db.closed).to.equal(1);
	});

	it("keeps the newest entries within a day", function () {
		const now = 10 * MAX_AGE_MS;
		const many = Array.from({length: MAX_ENTRIES + 5}, (_, i) => entry(now - 1000 + i / 10));
		expect(trim(many, now)).to.have.length(MAX_ENTRIES);
		expect(
			trim([entry(now - MAX_AGE_MS - 1), entry(now)], now).map((e) => e.time)
		).to.deep.equal([now]);
	});

	it("loads what was stored ahead of what arrived meanwhile, and saves saved networks only", async function () {
		const clock = sinon.useFakeTimers({
			toFake: ["setTimeout", "clearTimeout"],
			now: 5 * MAX_AGE_MS,
		});

		try {
			let saved = false;
			const t = Date.now();
			logStore.set("n1", [entry(t - 1000)]);
			const log = new NoticeLog("n1", () => saved);
			log.append(entry(t));
			await log.load();
			expect(log.all().map((e) => e.time)).to.deep.equal([t - 1000, t]);

			log.append(entry(t + 1));
			log.flush();
			expect(logStore.get("n1"), "unsaved network: not written").to.have.length(1);

			saved = true;
			log.append(entry(t + 2));
			log.flush();
			expect(logStore.get("n1")).to.have.length(4);
		} finally {
			clock.restore();
		}
	});

	it("saves a line that arrived before the store was read, with no line after it", async function () {
		const clock = sinon.useFakeTimers({
			toFake: ["setTimeout", "clearTimeout"],
			now: 5 * MAX_AGE_MS,
		});

		try {
			const t = Date.now();
			logStore.set("n1", [entry(t - 1000)]);
			const log = new NoticeLog("n1", () => true);
			log.append(entry(t));
			log.flush(); // the page hiding before the read: nothing may be written yet
			expect(logStore.get("n1")).to.have.length(1);

			await log.load();
			clock.tick(SAVE_DELAY_MS);
			expect(logStore.get("n1")!.map((e) => e.time)).to.deep.equal([t - 1000, t]);
		} finally {
			clock.restore();
		}
	});
});
