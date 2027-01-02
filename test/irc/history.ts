import {expect} from "chai";
import sinon from "sinon";
import socket from "../../client/js/socket";
import {IrcClient} from "../../client/js/irc/client";
import {IdAllocator} from "../../client/js/irc/ids";
import {registerBusHandlers} from "../../client/js/irc/bus";
import {
	formatRef,
	HISTORY_TIMEOUT_MS,
	historyLimit,
	pendingHistory,
} from "../../client/js/irc/history";
import {ISupport} from "../../client/js/irc/isupport";
import {ChanType} from "../../shared/types/chan";
import {MessageType, SharedMsg} from "../../shared/types/msg";
import {NO_FAKE_LAG} from "../../client/js/irc/fakelag";
import {insertMessage} from "../../client/js/helpers/messageUpdates";
import {FakeTransport} from "./support";

interface MorePayload {
	chan: number;
	messages: SharedMsg[];
	totalMessages: number;
}

interface MsgPayload {
	chan: number;
	msg: SharedMsg;
	unread?: number;
	highlight?: number;
	replay?: boolean;
}

let dispatch: sinon.SinonSpy;
/** Whether this file installed the spy (test/irc/client.ts has a root-level one). */
let ownsSpy = false;
let clock: sinon.SinonFakeTimers;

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

function payloads<T>(event: string): T[] {
	return dispatch
		.getCalls()
		.filter((call) => call.args[0] === event)
		.map((call) => call.args[1] as T);
}

function mores(chanId?: number): MorePayload[] {
	return payloads<MorePayload>("more").filter((p) => chanId === undefined || p.chan === chanId);
}

function msgs(chanId?: number): MsgPayload[] {
	return payloads<MsgPayload>("msg").filter((p) => chanId === undefined || p.chan === chanId);
}

interface SetupOptions {
	chathistory?: boolean;
	labels?: boolean;
	isupport?: string;
	join?: string;
}

interface Harness {
	client: IrcClient;
	transport: FakeTransport;
	chan: () => number;
	/** Lines sent since the last call. */
	sent: () => string[];
}

const BASE_CAPS = "batch message-tags server-time echo-message extended-join draft/event-playback";

/** A registered client (not yet in any channel). */
function setup(opts: SetupOptions = {}): Harness {
	const transport = new FakeTransport();
	const client = new IrcClient({
		host: "irc.test",
		port: 8443,
		tls: true,
		nick: "alice",
		join: opts.join ?? "#seance",
		sasl: "",
		saslAccount: "",
		saslPassword: "",
		ids: new IdAllocator(),
		transportFactory: () => transport,
		highlights: () => ({keywords: [], exceptions: []}),
		fakeLag: NO_FAKE_LAG,
	});
	let mark = 0;
	const caps = [
		BASE_CAPS,
		opts.chathistory === false ? "" : "draft/chathistory=100",
		opts.labels === false ? "" : "labeled-response",
	]
		.filter((s) => s.length > 0)
		.join(" ");

	client.connect();
	transport.open();
	transport.line(`:irc.test CAP * LS :${caps}`);
	const req = transport.sent.find((l) => l.startsWith("CAP REQ :"));
	expect(req, "CAP REQ sent").to.be.a("string");
	transport.line(`:irc.test CAP alice ACK :${(req as string).slice("CAP REQ :".length)}`);
	transport.lines(
		":irc.test 001 alice :Welcome to the SeanceDev IRC Network, alice",
		`:irc.test 005 alice CHANTYPES=#& PREFIX=(ov)@+ CHANMODES=b,k,l,imnpst CASEMAPPING=rfc1459 ${
			opts.isupport ?? "CHATHISTORY=100 MSGREFTYPES=timestamp,msgid"
		} :are supported by this server`,
		":irc.test 422 alice :MOTD File is missing"
	);
	registerBusHandlers(socket, {
		clientForChannel: (chanId) => (client.channelById(chanId) ? client : undefined),
		clientForNetwork: (uuid) => (uuid === client.uuid ? client : undefined),
		allClients: () => [client],
		createNetwork: () => client,
		remove: () => undefined,
	});
	mark = transport.sent.length;

	return {
		client,
		transport,
		chan: () => client.findChannel("#seance")!.id,
		sent() {
			const result = transport.sent.slice(mark);
			mark = transport.sent.length;
			return result;
		},
	};
}

/** Server confirms our JOIN to #seance (bob and carol present). */
function join(h: Harness): string[] {
	h.transport.lines(
		"@time=2026-08-25T12:00:00.000Z;msgid=join-1 :alice!alice@host JOIN #seance alice :Alice",
		":irc.test 353 alice = #seance :@alice bob carol",
		":irc.test 366 alice #seance :End of /NAMES list."
	);
	return h.sent();
}

/** The label of the last CHATHISTORY line sent, or undefined. */
function labelOf(line: string | undefined): string | undefined {
	return line?.match(/^@label=([^ ;]+)/)?.[1];
}

/** Send a chathistory batch: `lines` get the batch tag added. */
function batch(
	h: Harness,
	lines: string[],
	opts: {ref?: string; target?: string; label?: string; end?: boolean} = {}
): void {
	const ref = opts.ref ?? "hist1";
	const target = opts.target ?? "#seance";
	const tags = [opts.label ? `label=${opts.label}` : "", opts.end ? "draft/chathistory-end" : ""]
		.filter(Boolean)
		.join(";");
	h.transport.line(`${tags ? `@${tags} ` : ""}:irc.test BATCH +${ref} chathistory ${target}`);

	for (const line of lines) {
		h.transport.line(
			line.startsWith("@") ? `@batch=${ref};${line.slice(1)}` : `@batch=${ref} ${line}`
		);
	}

	h.transport.line(`:irc.test BATCH -${ref}`);
}

/** Join and answer the automatic LATEST with `lines` (default: nothing). */
function joined(h: Harness, lines: string[] = []): number {
	const label = labelOf(join(h).find((l) => l.includes("CHATHISTORY")));
	batch(h, lines, {label});
	dispatch.resetHistory();
	h.sent();
	return h.chan();
}

/** Answer whatever request `sentLines` contains. */
function reply(
	h: Harness,
	sentLines: string[],
	lines: string[],
	target?: string,
	end = false
): void {
	const label = labelOf(sentLines.find((l) => l.includes("CHATHISTORY")));
	batch(h, lines, {label, target, end});
}

function hist(n: number, nick = "bob", text = `message ${n}`): string {
	const minute = String(n).padStart(2, "0");
	return `@time=2026-08-25T11:${minute}:00.000Z;msgid=m${n} :${nick}!${nick}@host PRIVMSG #seance :${text}`;
}

describe("Chat history (history.ts)", function () {
	beforeEach(function () {
		installSpy();
		clock = sinon.useFakeTimers({
			now: new Date("2026-08-25T12:00:00.000Z"),
			toFake: ["setTimeout", "clearTimeout", "Date"],
		});
	});

	afterEach(function () {
		clock.restore();
		removeSpy();
	});

	describe("requests", function () {
		it("asks for the latest 50 messages when our JOIN is confirmed", function () {
			const h = setup();
			const sent = join(h);

			const line = sent.find((l) => l.includes("CHATHISTORY"));
			expect(line).to.match(/^@label=h\d+ CHATHISTORY LATEST #seance \* 50$/);
			expect(pendingHistory(h.client)).to.have.length(1);
			expect(h.client.findChannel("#seance")!.historyRequested).to.equal(true);
		});

		it("caps the limit at ISUPPORT CHATHISTORY", function () {
			const h = setup({isupport: "CHATHISTORY=30 MSGREFTYPES=timestamp,msgid"});
			expect(join(h).find((l) => l.includes("CHATHISTORY"))).to.match(
				/LATEST #seance \* 30$/
			);

			const id = joined(h);
			socket.emit("more", {target: id, lastId: -1, condensed: false});
			expect(h.sent()[0]).to.match(/LATEST #seance \* 30$/);
		});

		it("sends no label when labeled-response is off", function () {
			const h = setup({labels: false});
			expect(join(h).find((l) => l.includes("CHATHISTORY"))).to.equal(
				"CHATHISTORY LATEST #seance * 50"
			);
		});

		it("`more` sends BEFORE msgid=<first shown message> with limit 100", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=live-7;time=2026-08-25T12:01:00.000Z :bob!bob@host PRIVMSG #seance :hi"
			);
			const [{msg}] = msgs(id);

			socket.emit("more", {target: id, lastId: msg.id, condensed: false});

			expect(h.sent()).to.deep.equal([
				`@label=${labelOf(
					h.transport.sent.slice(-1)[0]
				)} CHATHISTORY BEFORE #seance msgid=live-7 100`,
			]);
			expect(mores(), "no reply until the batch closes").to.have.length(0);
		});

		it("`more` from a history message (negative id) sends BEFORE, not LATEST", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			reply(h, h.sent(), [hist(1), hist(2)]);
			const [more] = mores(id);
			const oldest = more.messages[0];
			expect(oldest.id).to.be.below(-1);
			expect(more.messages.map((m) => m.id)).to.not.include(-1);

			socket.emit("more", {target: id, lastId: oldest.id, condensed: false});

			expect(h.sent()[0]).to.match(/CHATHISTORY BEFORE #seance msgid=m1 100$/);
		});

		it("falls back to timestamp= when the message has no msgid", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@time=2026-08-25T12:01:30.500Z :bob!bob@host PRIVMSG #seance :no msgid"
			);
			const [{msg}] = msgs(id);

			socket.emit("more", {target: id, lastId: msg.id, condensed: false});

			expect(h.sent()[0]).to.match(
				/CHATHISTORY BEFORE #seance timestamp=2026-08-25T12:01:30\.500Z 100$/
			);
		});

		it("uses timestamp= when MSGREFTYPES excludes msgid", function () {
			const h = setup({isupport: "CHATHISTORY=100 MSGREFTYPES=timestamp"});
			const id = joined(h);
			h.transport.line(
				"@msgid=x;time=2026-08-25T12:02:00.000Z :bob!bob@host PRIVMSG #seance :hi"
			);
			const [{msg}] = msgs(id);

			socket.emit("more", {target: id, lastId: msg.id, condensed: false});

			expect(h.sent()[0]).to.match(/BEFORE #seance timestamp=2026-08-25T12:02:00\.000Z 100$/);
		});

		it("`more` with lastId -1 asks for LATEST", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});

			expect(h.sent()[0]).to.match(/CHATHISTORY LATEST #seance \* 100$/);
		});

		it("answers `more` immediately when lastId is unknown", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: 424242, condensed: false});

			expect(h.sent()).to.deep.equal([]);
			expect(mores(id)).to.deep.equal([
				{
					chan: id,
					messages: [],
					totalMessages: h.client.findChannel("#seance")!.shared.totalMessages,
				},
			]);
		});

		it("keeps the old behaviour without draft/chathistory", function () {
			const h = setup({chathistory: false});
			expect(join(h).some((l) => l.includes("CHATHISTORY"))).to.equal(false);
			const id = h.chan();
			dispatch.resetHistory();

			socket.emit("more", {target: id, lastId: -1, condensed: false});

			expect(h.sent()).to.deep.equal([]);
			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages).to.deep.equal([]);
		});

		it("never requests history for the lobby", function () {
			const h = setup();
			joined(h);

			socket.emit("more", {target: h.client.lobby.id, lastId: -1, condensed: false});

			expect(h.sent()).to.deep.equal([]);
			expect(mores(h.client.lobby.id)).to.have.length(1);
		});

		it("requests query history by nick", function () {
			const h = setup();
			joined(h);
			h.transport.line(
				"@msgid=pm1;time=2026-08-25T12:03:00.000Z :bob!bob@host PRIVMSG alice :psst"
			);
			const query = h.client.findChannel("bob")!;
			expect(query.type).to.equal(ChanType.QUERY);
			const [{msg}] = msgs(query.id);
			dispatch.resetHistory();

			socket.emit("more", {target: query.id, lastId: msg.id, condensed: false});
			const sent = h.sent();
			expect(sent[0]).to.match(/CHATHISTORY BEFORE bob msgid=pm1 100$/);

			reply(
				h,
				sent,
				[
					"@time=2026-08-25T11:50:00.000Z;msgid=pm0 :alice!alice@host PRIVMSG bob :earlier from me",
					"@time=2026-08-25T11:51:00.000Z;msgid=pm0b :bob!bob@host PRIVMSG alice :earlier from bob",
				],
				"bob"
			);

			const [more] = mores(query.id);
			expect(more.messages.map((m) => [m.from?.nick, m.text, m.self])).to.deep.equal([
				["alice", "earlier from me", true],
				["bob", "earlier from bob", false],
			]);
		});
	});

	describe("replies", function () {
		it("answers `more` with the batch, oldest first, ids below everything shown", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=live-1;time=2026-08-25T12:01:00.000Z :bob!bob@host PRIVMSG #seance :live"
			);
			const live = msgs(id)[0].msg;
			const chan = h.client.findChannel("#seance")!;
			const before = chan.shared.totalMessages;

			socket.emit("more", {target: id, lastId: live.id, condensed: false});
			reply(h, h.sent(), [
				hist(1),
				`@time=2026-08-25T11:02:00.000Z;msgid=m2 :carol!carol@host PRIVMSG #seance :\x01ACTION waves\x01`,
				"@time=2026-08-25T11:03:00.000Z;msgid=m3 :bob!bob@host NOTICE #seance :note",
			]);

			expect(mores(id)).to.have.length(1);
			const [more] = mores(id);
			expect(more.messages.map((m) => m.text)).to.deep.equal(["message 1", "waves", "note"]);
			expect(more.messages.map((m) => m.type)).to.deep.equal([
				MessageType.MESSAGE,
				MessageType.ACTION,
				MessageType.NOTICE,
			]);
			expect(more.messages.map((m) => m.msgid)).to.deep.equal(["m1", "m2", "m3"]);
			expect(more.messages[0].time).to.deep.equal(new Date("2026-08-25T11:01:00.000Z"));
			expect(more.messages[0].from).to.include({nick: "bob"});
			const ids = more.messages.map((m) => m.id);
			expect(ids).to.deep.equal([...ids].sort((a, b) => a - b));
			expect(Math.max(...ids)).to.be.below(Math.min(...msgs(id).map((p) => p.msg.id)));
			expect(chan.shared.totalMessages).to.equal(before + 3);
			// A short page without draft/chathistory-end is not the end: the
			// server may have cut its walk short (totalMessages == shown + new + 1
			// keeps the "show older messages" control).
			expect(more.totalMessages).to.equal(before + 3 + 1);
			expect(pendingHistory(h.client)).to.have.length(0);
			expect(chan.msgRefs.get(ids[0])).to.deep.include({msgid: "m1"});
		});

		it("a full page carrying draft/chathistory-end is the end too", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=live-1;time=2026-08-25T12:01:00.000Z :bob!bob@host PRIVMSG #seance :live"
			);
			const live = msgs(id)[0].msg;
			const chan = h.client.findChannel("#seance")!;

			socket.emit("more", {target: id, lastId: live.id, condensed: false});
			const sent = h.sent();
			const limit = Number(
				sent
					.find((l) => l.includes("CHATHISTORY"))!
					.split(" ")
					.pop()
			);
			const page = Array.from({length: limit}, (_, i) => hist(i + 1));
			reply(h, sent, page, undefined, true);
			const [more] = mores(id);
			expect(more.messages).to.have.length(limit);
			expect(more.totalMessages).to.equal(chan.shared.totalMessages);
		});

		it("a short page carrying draft/chathistory-end is the end; an empty page always is", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=live-1;time=2026-08-25T12:01:00.000Z :bob!bob@host PRIVMSG #seance :live"
			);
			const live = msgs(id)[0].msg;
			const chan = h.client.findChannel("#seance")!;

			socket.emit("more", {target: id, lastId: live.id, condensed: false});
			reply(h, h.sent(), [hist(1), hist(2)], undefined, true);
			let [more] = mores(id);
			expect(more.messages.map((m) => m.msgid)).to.deep.equal(["m1", "m2"]);
			// End tag: nothing older (totalMessages == shown + new).
			expect(more.totalMessages).to.equal(chan.shared.totalMessages);

			dispatch.resetHistory();
			socket.emit("more", {target: id, lastId: more.messages[0].id, condensed: false});
			reply(h, h.sent(), []);
			[more] = mores(id);
			expect(more.messages).to.have.length(0);
			expect(more.totalMessages).to.equal(chan.shared.totalMessages);
		});

		it("keeps `moreHistoryAvailable` while the server returns full pages", function () {
			const h = setup({isupport: "CHATHISTORY=2"});
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			reply(h, h.sent(), [hist(1), hist(2)]);

			const [more] = mores(id);
			expect(more.messages).to.have.length(2);
			expect(more.totalMessages).to.equal(chan.shared.totalMessages + 1);
		});

		it("drops messages the channel already shows (by msgid) but not repeats within the batch", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=m2;time=2026-08-25T11:02:00.000Z :bob!bob@host PRIVMSG #seance :message 2"
			);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			reply(h, h.sent(), [
				hist(1),
				hist(2),
				hist(3, "bob", "line a"),
				hist(3, "bob", "line b"),
			]);

			const [more] = mores(id);
			expect(more.messages.map((m) => m.text)).to.deep.equal([
				"message 1",
				"line a",
				"line b",
			]);
		});

		it("drops channel events already shown live (by msgid)", function () {
			const h = setup();
			const id = joined(h);
			const live = [
				"@time=2026-08-25T12:01:00.000Z;msgid=ev-part :bob!bob@host PART #seance :brb",
				"@time=2026-08-25T12:02:00.000Z;msgid=ev-nick :carol!carol@host NICK :carol2",
				"@time=2026-08-25T12:03:00.000Z;msgid=ev-topic :carol2!carol@host TOPIC #seance :new",
				"@time=2026-08-25T12:04:00.000Z;msgid=ev-mode :alice!alice@host MODE #seance +v carol2",
				"@time=2026-08-25T12:05:00.000Z;msgid=ev-kick :alice!alice@host KICK #seance carol2 :out",
				"@time=2026-08-25T12:06:00.000Z;msgid=ev-join :dave!dave@host JOIN #seance * :Dave",
				"@time=2026-08-25T12:07:00.000Z;msgid=ev-quit :dave!dave@host QUIT :Ping timeout",
			];
			h.transport.lines(...live);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			reply(h, h.sent(), [...live, hist(8)]);

			const [more] = mores(id);
			expect(more.messages.map((m) => m.text)).to.deep.equal(["message 8"]);
		});

		it("matches the reply by label, whatever the target spelling", function () {
			const h = setup();
			const id = joined(h);

			// A second channel, joined and its automatic fill answered (one
			// prepend per channel is in flight at most, so the second request
			// needs a second channel).
			h.transport.lines(
				"@time=2026-08-25T12:01:00.000Z;msgid=join-2 :alice!alice@host JOIN #other alice :Alice",
				":irc.test 353 alice = #other :@alice dave",
				":irc.test 366 alice #other :End of /NAMES list."
			);
			batch(h, [], {
				ref: "hist2",
				target: "#other",
				label: labelOf(h.sent().find((l) => l.includes("CHATHISTORY"))),
			});
			dispatch.resetHistory();
			const other = h.client.findChannel("#other")!.id;

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			const [first] = h.sent();
			socket.emit("more", {target: other, lastId: -1, condensed: false});
			const [second] = h.sent();
			expect(pendingHistory(h.client)).to.have.length(2);

			// #other's label on a batch whose target reads like #seance: the
			// label decides.
			batch(h, [hist(2, "dave", "message 2")], {
				label: labelOf(second),
				target: "#SEANCE",
				ref: "r2",
			});
			expect(pendingHistory(h.client).map((r) => r.label)).to.deep.equal([labelOf(first)]);
			batch(h, [hist(1)], {label: labelOf(first), ref: "r1"});

			expect(mores(other).map((m) => m.messages[0].text)).to.deep.equal(["message 2"]);
			expect(mores(id).map((m) => m.messages[0].text)).to.deep.equal(["message 1"]);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("matches by target without labels", function () {
			const h = setup({labels: false});
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			batch(h, [hist(1)]);

			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages[0].text).to.equal("message 1");
		});

		it("FAIL CHATHISTORY answers `more` with nothing and is still shown", function () {
			const h = setup();
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			const label = labelOf(h.sent()[0]);
			h.transport.line(
				`@label=${label} :irc.test FAIL CHATHISTORY MESSAGE_ERROR LATEST #seance :Failed to retrieve history`
			);

			expect(mores(id)).to.deep.equal([
				{
					chan: id,
					messages: [],
					totalMessages: chan.shared.totalMessages,
					moreAvailable: false,
				},
			]);
			expect(pendingHistory(h.client)).to.have.length(0);
			const shown = msgs(h.client.lobby.id).slice(-1)[0].msg;
			expect(shown.type).to.equal(MessageType.ERROR);
			expect(shown.text).to.include("Failed to retrieve history");
		});

		it("a FAIL whose label is not ours is matched by the target it names", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			h.sent();
			h.transport.line(
				"@label=elsewhere :irc.test FAIL CHATHISTORY MESSAGE_ERROR LATEST #SEANCE :Failed to retrieve history"
			);

			expect(mores(id)).to.have.length(1);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("a labeled ACK answers `more` with nothing", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			h.transport.line(`@label=${labelOf(h.sent()[0])} :irc.test ACK`);

			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages).to.deep.equal([]);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("never answers a pending request with another channel's unlabeled batch", function () {
			// 2026-09-06: after a reload, #operserv's reattach replay page was
			// rendered in #linux. The outer bouncer-replay batch had gone
			// unrecognised, so the inner batch had no parent and no label, its
			// target (#operserv) matched no pending request, and findRequest
			// fell back to pending[0] -- #linux's own fill. A batch that names
			// a target must never resolve a request for a different one; it is
			// delivered to its own channel instead.
			const h = setup();
			const seance = joined(h);

			// A second channel, joined and its automatic fill answered.
			h.transport.lines(
				"@time=2026-08-25T12:01:00.000Z;msgid=join-2 :alice!alice@host JOIN #other alice :Alice",
				":irc.test 353 alice = #other :@alice dave",
				":irc.test 366 alice #other :End of /NAMES list."
			);
			batch(h, [], {
				ref: "hist2",
				target: "#other",
				label: labelOf(h.sent().find((l) => l.includes("CHATHISTORY"))),
			});
			dispatch.resetHistory();
			const other = h.client.findChannel("#other")!.id;

			// #seance asks for older history: one request pending.
			socket.emit("more", {target: seance, lastId: -1, condensed: false});
			expect(h.sent().some((l) => l.includes("CHATHISTORY"))).to.equal(true);
			expect(pendingHistory(h.client)).to.have.length(1);

			// An UNLABELED chathistory batch for #other arrives (no parent, no
			// label): exactly the misrouted replay page.
			batch(
				h,
				[
					"@time=2026-08-25T11:05:00.000Z;msgid=o5 :dave!dave@host PRIVMSG #other :five",
					"@time=2026-08-25T11:06:00.000Z;msgid=o6 :dave!dave@host PRIVMSG #other :six",
				],
				{ref: "hist9", target: "#other"}
			);

			// #seance's request is still pending, untouched.
			expect(pendingHistory(h.client), "#seance request still pending").to.have.length(1);
			expect(mores(seance), "nothing delivered to #seance").to.have.length(0);
			// The rows reached #other, as unsolicited older history.
			const delivered = mores(other);
			expect(delivered, "one delivery to #other").to.have.length(1);
			expect(delivered[0].messages.map((m) => m.text)).to.deep.equal(["five", "six"]);
		});

		it("times out after 15s with an empty reply that keeps the button, then ignores a late batch", function () {
			const h = setup();
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			const sent = h.sent();
			clock.tick(HISTORY_TIMEOUT_MS - 1);
			expect(mores(id)).to.have.length(0);
			clock.tick(1);

			expect(mores(id)).to.deep.equal([
				{
					chan: id,
					messages: [],
					totalMessages: chan.shared.totalMessages + 1,
					moreAvailable: true,
				},
			]);
			expect(pendingHistory(h.client)).to.have.length(0);

			// A late reply is still worth showing: it arrives as one more `more`.
			reply(h, sent, [hist(1)]);
			expect(mores(id)).to.have.length(2);
			expect(mores(id)[1].messages.map((m) => m.text)).to.deep.equal(["message 1"]);
		});

		it("answers pending requests when the transport closes", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			h.transport.closed();

			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages).to.deep.equal([]);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("the first page after a JOIN counts what is past the read marker", function () {
			const h = setup();
			const sent = join(h);
			const id = h.chan();
			const chan = h.client.findChannel("#seance")!;
			// nefarious2 sends the stored marker right after the JOIN.
			h.transport.line(":irc.test MARKREAD #seance timestamp=2026-08-25T11:02:30.000Z");

			batch(h, [hist(1), hist(2), hist(3, "bob", "alice: you there?"), hist(4)], {
				label: labelOf(sent.find((l) => l.includes("CHATHISTORY"))),
			});

			expect(chan.shared.unread).to.equal(2);
			expect(chan.shared.highlight).to.equal(1);
			expect(payloads<{chan: number; unread: number}>("markread").pop()).to.include({
				chan: id,
				unread: 2,
			});
		});

		it("the first page after a JOIN counts only what came after a line of ours", function () {
			const h = setup();
			const sent = join(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(":irc.test MARKREAD #seance timestamp=2026-08-25T11:00:30.000Z");

			// We said something at 11:03 on another device: bob's 11:01 and
			// the mention at 11:02 were read by then.
			batch(
				h,
				[hist(1), hist(2, "bob", "alice: you there?"), hist(3, "alice", "back"), hist(4)],
				{label: labelOf(sent.find((l) => l.includes("CHATHISTORY")))}
			);

			expect(chan.shared.unread).to.equal(1);
			expect(chan.shared.highlight).to.equal(0);
			expect(chan.shared.firstUnread).to.equal(chan.idOf("m3"));
			expect(chan.readMarker?.toISOString()).to.equal("2026-08-25T11:03:00.000Z");
		});

		it("history highlights mentions on the line but never notifies or counts", function () {
			const h = setup();
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.client.open(h.client.lobby.id); // #seance is not the active channel
			expect(chan.shared.unread).to.equal(0);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			reply(h, h.sent(), [
				hist(1, "bob", "alice: are you there?"),
				hist(2, "carol", "nothing for you"),
			]);

			// The mention renders highlighted, but replay moves no counters.
			const [more] = mores(id);
			expect(more.messages.map((m) => m.highlight)).to.deep.equal([true, false]);
			expect(chan.shared.unread).to.equal(0);
			expect(chan.shared.highlight).to.equal(0);
			expect(msgs(id), "nothing dispatched as a live msg").to.have.length(0);

			// A live mention still highlights and counts.
			h.transport.line(":bob!bob@host PRIVMSG #seance :alice ping");
			expect(msgs(id)[0].msg.highlight).to.equal(true);
			expect(msgs(id)[0].replay).to.not.equal(true);
			expect(chan.shared.highlight).to.equal(1);
		});

		it("renders event-playback lines as their message types without touching state", function () {
			const h = setup();
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(":irc.test 332 alice #seance :current topic");
			dispatch.resetHistory();

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			reply(h, h.sent(), [
				"@time=2026-08-25T11:00:00.000Z :dave!dave@host JOIN #seance dave :Dave",
				"@time=2026-08-25T11:01:00.000Z :alice!alice@host JOIN #seance",
				"@time=2026-08-25T11:02:00.000Z :bob!bob@host PART #seance :brb",
				"@time=2026-08-25T11:03:00.000Z :carol!carol@host QUIT :Ping timeout",
				"@time=2026-08-25T11:04:00.000Z :alice!alice@host NICK :alice2",
				"@time=2026-08-25T11:05:00.000Z;msgid=ev-topic :dave!dave@host TOPIC #seance :old topic",
				"@time=2026-08-25T11:06:00.000Z :dave!dave@host MODE #seance +o bob",
				"@time=2026-08-25T11:07:00.000Z :dave!dave@host KICK #seance carol :out",
				"@time=2026-08-25T11:08:00.000Z :alice!alice@host PART #seance :cycling",
			]);

			const [more] = mores(id);
			expect(more.messages.map((m) => m.type)).to.deep.equal([
				MessageType.JOIN,
				MessageType.JOIN,
				MessageType.PART,
				MessageType.QUIT,
				MessageType.NICK,
				MessageType.TOPIC,
				MessageType.MODE,
				MessageType.KICK,
				MessageType.PART,
			]);
			expect(more.messages[1].self).to.equal(true);
			expect(more.messages[4]).to.include({new_nick: "alice2"});
			expect(more.messages[5].msgid, "msgid carried onto event messages").to.equal(
				"ev-topic"
			);
			expect(more.messages[6].text).to.equal("+o bob");
			expect(more.messages[7].target).to.include({nick: "carol"});
			// State is untouched: users, topic, our nick, no MODE query, channel kept.
			expect(chan.findUser("bob")).to.not.equal(undefined);
			expect(chan.findUser("carol")).to.not.equal(undefined);
			expect(chan.findUser("dave")).to.equal(undefined);
			expect(chan.findUser("bob")!.mode).to.equal("");
			expect(chan.shared.topic).to.equal("current topic");
			expect(h.client.nick).to.equal("alice");
			expect(h.client.channels).to.include(chan);
			expect(h.sent().filter((l) => l.startsWith("MODE"))).to.deep.equal([]);
			expect(payloads("topic")).to.have.length(0);
			expect(payloads("users")).to.have.length(0);
			expect(payloads("part")).to.have.length(0);
		});

		it("does not answer CTCP requests found in history", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			reply(h, h.sent(), [
				"@time=2026-08-25T11:00:00.000Z :bob!bob@host PRIVMSG #seance :\x01VERSION\x01",
				hist(1),
			]);

			expect(h.sent().filter((l) => l.startsWith("NOTICE"))).to.deep.equal([]);
			expect(mores(id)[0].messages.map((m) => m.text)).to.deep.equal(["message 1"]);
			expect(msgs(h.client.lobby.id)).to.have.length(0);
		});

		it("includes a nested batch inside the chathistory batch, joined, in its place", function () {
			const h = setup();
			const id = joined(h);

			socket.emit("more", {target: id, lastId: -1, condensed: false});
			const label = labelOf(h.sent()[0]);
			h.transport.lines(
				`@label=${label} :irc.test BATCH +outer chathistory #seance`,
				`@batch=outer;${hist(1).slice(1)}`,
				"@batch=outer;time=2026-08-25T11:02:00.000Z;msgid=m2 :irc.test BATCH +ml draft/multiline #seance",
				"@batch=ml :bob!bob@host PRIVMSG #seance :first line",
				"@batch=ml :bob!bob@host PRIVMSG #seance :second line",
				"@batch=outer :irc.test BATCH -ml",
				`@batch=outer;${hist(3).slice(1)}`,
				":irc.test BATCH -outer"
			);

			const [more] = mores(id);
			// draft/multiline has a batch handler (client/js/irc/multiline.ts):
			// its lines are one message, which keeps the batch's place here.
			expect(more.messages.map((m) => m.text)).to.deep.equal([
				"message 1",
				"first line\nsecond line",
				"message 3",
			]);
			expect(more.messages[1].msgid).to.equal("m2");
		});

		it("shows an unsolicited chathistory batch as older history", function () {
			const h = setup();
			const id = joined(h);

			batch(h, [hist(1)], {ref: "auto"});

			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages[0].text).to.equal("message 1");
		});

		it("the LATEST on join is delivered as `more` (prepended, not live)", function () {
			const h = setup();
			const sent = join(h);
			const id = h.chan();
			dispatch.resetHistory();

			reply(h, sent, [hist(1), hist(2)]);

			expect(msgs(id)).to.have.length(0);
			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages.map((m) => m.text)).to.deep.equal([
				"message 1",
				"message 2",
			]);
			// The newest history message becomes the catch-up reference only
			// when nothing live was shown; here the JOIN line came first.
			expect(h.client.findChannel("#seance")!.newestRef?.msgid).to.equal("join-1");
			expect(mores(id)[0].messages.some((m) => m.msgid === "join-1")).to.equal(false);
		});
	});

	describe("catch-up after a reconnect", function () {
		function reconnect(
			h: Harness,
			isupport = "CHATHISTORY=100 MSGREFTYPES=timestamp,msgid",
			whileDown?: () => void
		): string[] {
			h.transport.closed();
			whileDown?.();
			dispatch.resetHistory();
			h.client.connect();
			h.transport.open();
			h.transport.line(
				"@time=x :irc.test CAP * LS :draft/chathistory=100 labeled-response batch message-tags server-time"
			);
			const req = h.transport.sent.find(
				(l, i) => i >= h.transport.sent.length - 4 && l.startsWith("CAP REQ :")
			);
			h.transport.line(
				`:irc.test CAP alice ACK :${(req as string).slice("CAP REQ :".length)}`
			);
			h.transport.lines(
				":irc.test 001 alice :Welcome back",
				`:irc.test 005 alice CHANTYPES=#& PREFIX=(ov)@+ CHANMODES=b,k,l,imnpst CASEMAPPING=rfc1459 ${isupport} :are supported by this server`,
				":irc.test 422 alice :MOTD File is missing"
			);
			h.sent();
			h.transport.lines(
				"@time=2026-08-25T12:30:00.000Z;msgid=join-2 :alice!alice@host JOIN #seance",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			return h.sent();
		}

		/** A server-stamped line by bob at 12:mm[:ss]. */
		const said = (msgid: string, at: string, nick = "bob") =>
			`@time=2026-08-25T${
				at.length === 5 ? `${at}:00` : at
			}.000Z;msgid=${msgid} :${nick}!${nick}@host PRIVMSG #seance :${msgid}`;

		/** The channel's rows as the store keeps them: every remembered line, by id. */
		function rowsByStore(h: Harness): string[] {
			const chan = h.client.findChannel("#seance")!;
			const store: SharedMsg[] = [];

			for (const [id, ref] of chan.msgRefs) {
				insertMessage(store, {id, msgid: ref.msgid, time: ref.time, users: []});
			}

			return store.map((m) => m.msgid ?? "?");
		}

		it("#292: a line missed between two held lines goes between them, not below the newer", function () {
			// The `hole` fixture (formal/history, D38): h and i held, x stored
			// between them but never received (a capped walk, a dropped line).
			const h = setup();
			joined(h);
			h.transport.lines(said("h", "12:10"), said("i", "12:14"));
			const sent = reconnect(h);
			h.transport.line(said("live", "12:31", "carol"));
			reply(h, sent, [
				said("h", "12:10"),
				said("x", "12:12"),
				said("i", "12:14"),
				said("a", "12:16"),
			]);

			const chan = h.client.findChannel("#seance")!;
			const idOf = (msgid: string) => chan.idOf(msgid)!;
			expect(idOf("h")).to.be.lessThan(idOf("x"));
			expect(idOf("x")).to.be.lessThan(idOf("i"));
			// Newer than everything held: the reserved block, as before.
			expect(idOf("i")).to.be.lessThan(idOf("a"));
			expect(idOf("a")).to.be.lessThan(idOf("live"));
			expect(rowsByStore(h)).to.deep.equal(["join-1", "h", "x", "i", "a", "live"]);
			// Neither a placed line nor the gap's newest: the line relayed
			// during the walk is newer than both.
			expect(chan.newestRef?.msgid, "a placed line is not the newest").to.equal("live");
		});

		it("#292: a run of missed lines keeps its order between its neighbours, ties after the held line", function () {
			const h = setup();
			joined(h);
			h.transport.lines(said("h", "12:10"), said("i", "12:14"));
			const sent = reconnect(h);
			// More lines than halving one gap could ever number.
			const hole = Array.from({length: 120}, (_, n) =>
				said(`x${n}`, `12:1${2 + Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`)
			);
			reply(h, sent, [said("h", "12:10"), said("t", "12:10"), ...hole, said("i", "12:14")]);

			const rows = rowsByStore(h);
			expect(rows).to.deep.equal(["join-1", "h", "t", ...hole.map((_, n) => `x${n}`), "i"]);
			const chan = h.client.findChannel("#seance")!;
			expect(chan.newestRef?.msgid, "nothing newer arrived").to.equal("i");
		});

		it("#290: a line kept inside the skew window but older than everything held goes above it", function () {
			// The W_FuzzBelow shape: what we hold spans less than FUZZ, so the
			// cutoff (newest held - FUZZ) lies below the oldest held line, and
			// o, inside that window, is kept. It must go above what we hold.
			const h = setup();
			joined(h);
			h.transport.line(said("h", "12:00:02"));
			const sent = reconnect(h);
			reply(h, sent, [said("o", "11:59:58"), said("h", "12:00:02"), said("a", "12:05")]);

			const chan = h.client.findChannel("#seance")!;
			expect(chan.idOf("o"), "kept, as before").to.not.equal(undefined);
			expect(rowsByStore(h)).to.deep.equal(["o", "join-1", "h", "a"]);
		});

		it("#290: a line older than everything held takes a fresh id below every other, not a fraction", function () {
			// A fraction next to the first row would lie in the unit above an
			// integer id that may be another channel's row, and two channels
			// could mint the same one (translations are kept by id).
			const h = setup();
			joined(h);
			h.transport.line(said("h", "12:00:02"));
			const sent = reconnect(h);
			reply(h, sent, [said("o", "11:59:58"), said("h", "12:00:02"), said("a", "12:05")]);

			const chan = h.client.findChannel("#seance")!;
			const o = chan.idOf("o")!;
			expect(Number.isInteger(o), `id ${o}`).to.equal(true);
			expect(Math.min(...chan.msgRefs.keys())).to.equal(o);
		});

		it("a line that runs out of room between its neighbours is still not the newest", function () {
			// Each reconnect brings a line just after h, splitting the same gap
			// again, until the ids run out of precision and the line falls back
			// to the reserved block.
			const h = setup();
			joined(h);
			h.transport.lines(said("h", "12:10"), said("i", "12:14"));
			const chan = h.client.findChannel("#seance")!;
			const after = (n: number) =>
				`@time=2026-08-25T12:10:00.${String(999 - n).padStart(
					3,
					"0"
				)}Z;msgid=x${n} :bob!bob@host PRIVMSG #seance :x${n}`;

			for (let n = 0; n < 60; n++) {
				const sent = reconnect(h);
				reply(h, sent, [said("h", "12:10"), after(n), said("i", "12:14")]);
				expect(chan.newestRef?.msgid, `after ${n + 1} splits`).to.equal("i");
			}
		});

		it("moves the unread marker back above a placed line that counts as unread", function () {
			// The rejoin's own JOIN put the marker at itself; a gap line older
			// than it but unread must not sit above the marker.
			// h1 and h3 come with the JOIN's own history page, so their ids are
			// below the JOIN row's, as in tools/scenarios/catchup-gap-order.mjs.
			const h = setup();
			joined(h, [said("h1", "11:30"), said("h3", "11:32")]);
			const chan = h.client.findChannel("#seance")!;
			const sent = reconnect(h);
			h.transport.line(said("live", "12:31", "carol"));
			reply(h, sent, [
				said("h3", "11:32"),
				said("g1", "11:50"),
				said("g2", "11:51"),
				said("live", "12:31", "carol"),
			]);

			expect(chan.shared.firstUnread).to.be.lessThan(chan.idOf("g1")!);
			expect(chan.shared.firstUnread).to.equal(chan.idOf("h3"));
		});

		it("flags every placed line that counts as unread, whether or not this side's marker moved", function () {
			// The store's marker can lie above this side's (switching channels
			// moves only the store's), so it places its own marker from the flag.
			const h = setup();
			joined(h, [said("h1", "11:30"), said("h3", "11:32")]);
			const sent = reconnect(h);
			dispatch.resetHistory();
			reply(h, sent, [said("h3", "11:32"), said("g1", "11:50"), said("g2", "11:51")]);

			const events = dispatch
				.getCalls()
				.filter((c) => c.args[0] === "msg")
				.map((c) => c.args[1] as {msg: SharedMsg; placed?: boolean; counted?: boolean});
			expect(events.find((p) => p.msg.msgid === "g1")?.counted).to.equal(true);
			expect(events.find((p) => p.msg.msgid === "g2")?.counted).to.equal(true);
		});

		it("a line of ours placed among the held rows does not move the unread marker back", function () {
			// Something we said live during the walk read everything before
			// it; an older line of ours the walk brings must not undo that.
			const h = setup();
			joined(h);
			h.transport.lines(said("h", "12:10"), said("i", "12:14"));
			const chan = h.client.findChannel("#seance")!;
			const sent = reconnect(h);
			h.transport.line(said("mine", "12:31", "alice"));
			expect(chan.shared.firstUnread).to.equal(chan.idOf("mine"));
			reply(h, sent, [said("h", "12:10"), said("x", "12:12", "alice"), said("i", "12:14")]);

			expect(chan.idOf("x")!).to.be.lessThan(chan.idOf("i")!);
			expect(chan.shared.firstUnread).to.equal(chan.idOf("mine"));
		});

		it("does not append rows of its page that are older than what it held", function () {
			// A reconnect's LATEST page reaches past the oldest row we hold
			// (a busy channel, or only the last page loaded): those rows were
			// never in the gap and must not land above the rejoin as new ones.
			const h = setup();
			const id = joined(h, [hist(10), hist(11), hist(12)]);
			const sent = reconnect(h);
			dispatch.resetHistory();
			const missed =
				"@time=2026-08-25T12:20:00.000Z;msgid=new1 :bob!bob@host PRIVMSG #seance :missed";
			reply(h, sent, [...[5, 6, 7, 8, 9, 10, 11, 12].map((n) => hist(n)), missed]);

			expect(
				msgs(id)
					.filter((p) => p.msg.type === MessageType.MESSAGE)
					.map((p) => p.msg.text)
			).to.deep.equal(["missed"]);
		});

		it("without msgids, still delivers a page below a local line's floor", function () {
			// Nothing held carries a msgid, so there is no server-stamped
			// boundary to judge "older than what we hold" by: keep the page.
			const isup = "CHATHISTORY=100 MSGREFTYPES=timestamp";
			const h = setup({isupport: isup});
			const plain = (t: string, text: string) =>
				`@time=2026-08-25T${t}.000Z :bob!bob@host PRIVMSG #seance :${text}`;
			h.transport.lines(
				"@time=2026-08-25T12:00:00.000Z :alice!alice@host JOIN #seance alice :Alice",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			const id = h.chan();
			const first = h.sent().find((l) => l.includes("CHATHISTORY"));
			batch(h, [], {label: labelOf(first)});
			h.transport.line(plain("12:10:00", "held"));
			h.transport.closed();
			clock.setSystemTime(new Date("2026-08-25T12:40:00.000Z"));
			socket.emit("input", {target: id, text: "anyone?"});
			h.client.connect();
			h.transport.open();
			h.transport.line(
				"@time=x :irc.test CAP * LS :draft/chathistory=100 labeled-response batch message-tags server-time"
			);
			const req = h.transport.sent.find(
				(l, i) => i >= h.transport.sent.length - 4 && l.startsWith("CAP REQ :")
			);
			h.transport.line(
				`:irc.test CAP alice ACK :${(req as string).slice("CAP REQ :".length)}`
			);
			h.transport.lines(
				":irc.test 001 alice :Welcome back",
				`:irc.test 005 alice CHANTYPES=#& PREFIX=(ov)@+ CHANMODES=b,k,l,imnpst CASEMAPPING=rfc1459 ${isup} :are supported by this server`,
				":irc.test 422 alice :MOTD File is missing"
			);
			h.sent();
			h.transport.lines(
				"@time=2026-08-25T12:41:00.000Z :alice!alice@host JOIN #seance",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			const sent = h.sent();
			dispatch.resetHistory();
			reply(h, sent, [plain("12:16:00", "two"), plain("12:17:00", "three")]);

			expect(
				msgs(id)
					.filter((p) => p.msg.type === MessageType.MESSAGE)
					.map((p) => p.msg.text)
			).to.deep.equal(["two", "three"]);
		});

		it("judges a page by what was held at the JOIN, not a live line since", function () {
			// The same as above, but a live line with a msgid lands before
			// the reply: it is newer than the gap and must not become the
			// boundary the page is cut at.
			const isup = "CHATHISTORY=100 MSGREFTYPES=timestamp";
			const h = setup({isupport: isup});
			const plain = (t: string, text: string) =>
				`@time=2026-08-25T${t}.000Z :bob!bob@host PRIVMSG #seance :${text}`;
			h.transport.lines(
				"@time=2026-08-25T12:00:00.000Z :alice!alice@host JOIN #seance alice :Alice",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			const id = h.chan();
			const first = h.sent().find((l) => l.includes("CHATHISTORY"));
			batch(h, [], {label: labelOf(first)});
			h.transport.line(plain("12:10:00", "held"));
			h.transport.closed();
			clock.setSystemTime(new Date("2026-08-25T12:40:00.000Z"));
			socket.emit("input", {target: id, text: "anyone?"});
			h.client.connect();
			h.transport.open();
			h.transport.line(
				"@time=x :irc.test CAP * LS :draft/chathistory=100 labeled-response batch message-tags server-time"
			);
			const req = h.transport.sent.find(
				(l, i) => i >= h.transport.sent.length - 4 && l.startsWith("CAP REQ :")
			);
			h.transport.line(
				`:irc.test CAP alice ACK :${(req as string).slice("CAP REQ :".length)}`
			);
			h.transport.lines(
				":irc.test 001 alice :Welcome back",
				`:irc.test 005 alice CHANTYPES=#& PREFIX=(ov)@+ CHANMODES=b,k,l,imnpst CASEMAPPING=rfc1459 ${isup} :are supported by this server`,
				":irc.test 422 alice :MOTD File is missing"
			);
			h.sent();
			h.transport.lines(
				"@time=2026-08-25T12:41:00.000Z :alice!alice@host JOIN #seance",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			const sent = h.sent();
			h.transport.line(
				"@time=2026-08-25T12:42:00.000Z;msgid=live1 :bob!bob@host PRIVMSG #seance :live"
			);
			dispatch.resetHistory();
			reply(h, sent, [plain("12:16:00", "two"), plain("12:17:00", "three")]);

			expect(
				msgs(id)
					.filter((p) => p.msg.type === MessageType.MESSAGE)
					.map((p) => p.msg.text)
			).to.deep.equal(["two", "three"]);
		});

		it("delivers a page again after the UI dropped its rows (history:trim)", function () {
			const h = setup();
			const id = joined(h, [hist(1), hist(2), hist(3)]);
			const chan = h.client.findChannel("#seance")!;
			const dropped = [chan.idOf("m1")!, chan.idOf("m2")!];
			const total = chan.shared.totalMessages;

			// The UI keeps only the newest row of the channel (router.ts /
			// socket-events/msg.ts keep 100): the IRC layer forgets the rest.
			socket.emit("history:trim", {target: id, ids: dropped});
			expect(chan.idOf("m1")).to.equal(undefined);
			expect(chan.msgRefs.has(dropped[0])).to.equal(false);
			expect(chan.shared.totalMessages).to.equal(total - 2);

			// Scrolling up asks for the page before the row that is left, and
			// the same two rows come back: shown again, under fresh ids.
			socket.emit("more", {target: id, lastId: chan.idOf("m3")!, condensed: false});
			expect(h.sent()[0]).to.match(/ CHATHISTORY BEFORE #seance msgid=m3 100$/);
			batch(h, [hist(1), hist(2)], {
				label: labelOf(h.transport.sent[h.transport.sent.length - 1]),
			});
			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages.map((m) => m.text)).to.deep.equal([
				"message 1",
				"message 2",
			]);
			expect(mores(id)[0].messages.map((m) => m.id)).to.not.include.members(dropped);
			expect(chan.idOf("m1")).to.equal(mores(id)[0].messages[0].id);
		});

		it("folds a `more` onto a page already in flight for the channel", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=live-7;time=2026-08-25T12:01:00.000Z :bob!bob@host PRIVMSG #seance :hi"
			);
			const [{msg}] = msgs(id);
			socket.emit("more", {target: id, lastId: msg.id, condensed: false});
			h.transport.closed();

			// The lost page is re-asked behind the JOIN; the UI asks again at
			// the same moment (the button was left in view): one request.
			const sent = reconnect(h);
			socket.emit("more", {target: id, lastId: msg.id, condensed: false});
			expect(h.sent()).to.deep.equal([]);
			expect(sent.filter((l) => / CHATHISTORY BEFORE /.test(l))).to.have.length(1);

			// Its answer is the `more` the UI is waiting for, once.
			batch(h, [hist(1)], {label: labelOf(sent.find((l) => / BEFORE /.test(l)))});
			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages.map((m) => m.text)).to.deep.equal(["message 1"]);
		});

		it("re-asks for a `more` page that was lost with the connection, once the channel is back", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=live-7;time=2026-08-25T12:01:00.000Z :bob!bob@host PRIVMSG #seance :hi"
			);
			const [{msg}] = msgs(id);

			// The page is asked for; the socket dies before the answer (a phone
			// coming back from the background scrolls up while the transport
			// still believes its dead socket is open).
			socket.emit("more", {target: id, lastId: msg.id, condensed: false});
			expect(
				h.sent().some((l) => / CHATHISTORY BEFORE #seance msgid=live-7 100$/.test(l))
			).to.equal(true);
			h.transport.closed();
			expect(mores(id), "the UI is released at once").to.have.length(1);
			expect(mores(id)[0].messages).to.deep.equal([]);
			expect(mores(id)[0].moreAvailable, "and keeps its button").to.equal(true);

			// Back: the channel's fill goes out as usual, and the lost page with it.
			const sent = reconnect(h);
			const retry = sent.find((l) => / CHATHISTORY BEFORE #seance msgid=live-7 100$/.test(l));
			expect(retry, `no retry among:\n${sent.join("\n")}`).to.not.equal(undefined);

			// Its answer reaches the UI as the page it asked for (`reconnect`
			// reset the spy, so this is the first `more` it sees).
			batch(h, [hist(1), hist(2)], {label: labelOf(retry)});
			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages.map((m) => m.text)).to.deep.equal([
				"message 1",
				"message 2",
			]);

			// Once is enough: a further reconnect does not ask again.
			expect(reconnect(h).some((l) => / CHATHISTORY BEFORE /.test(l))).to.equal(false);
		});

		it("fills the gap from LATEST back to the newest message seen, appended in order and counted as unread", function () {
			const h = setup();
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(
				"@msgid=last-seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :before the drop"
			);
			h.client.open(h.client.lobby.id);
			expect(chan.shared.unread).to.equal(1);

			const sent = reconnect(h);
			expect(chan.shared.unread, "our re-JOIN is quiet").to.equal(1);
			// The spec's loop starts from the present, not from our anchor.
			expect(sent.find((l) => l.includes("CHATHISTORY"))).to.match(
				/CHATHISTORY LATEST #seance \* 100$/
			);
			expect(pendingHistory(h.client)[0]).to.include({mode: "append"});

			// The page reaches back past what we hold (last-seen is in it):
			// the walk stops here, and the known line is not shown twice.
			reply(h, sent, [
				"@time=2026-08-25T12:10:00.000Z;msgid=last-seen :bob!bob@host PRIVMSG #seance :before the drop",
				"@time=2026-08-25T12:15:00.000Z;msgid=gap-1 :bob!bob@host PRIVMSG #seance :alice you there?",
				"@time=2026-08-25T12:16:00.000Z;msgid=gap-2 :bob!bob@host PRIVMSG #seance :guess not",
			]);

			expect(mores(id)).to.have.length(0);
			const gap = msgs(id).filter((p) => p.msg.msgid?.startsWith("gap"));
			expect(gap.map((p) => p.msg.text)).to.deep.equal(["alice you there?", "guess not"]);
			expect(msgs(id).filter((p) => p.msg.msgid === "last-seen")).to.have.length(0);
			// The mention renders highlighted and both lines count, as they
			// would have live; the replay flag keeps the consumer from notifying.
			expect(gap.map((p) => p.msg.highlight)).to.deep.equal([true, false]);
			expect(gap.map((p) => p.replay)).to.deep.equal([true, true]);
			expect(gap.every((p) => p.msg.id > 0)).to.equal(true);
			expect(chan.shared.unread).to.equal(3);
			expect(chan.shared.highlight).to.equal(1);
			expect(chan.newestRef?.msgid).to.equal("gap-2");
			expect(pendingHistory(h.client)).to.have.length(0);
			expect(h.sent().filter((l) => l.includes("CHATHISTORY"))).to.deep.equal([]);
		});

		it("catch-up: our own replayed JOIN keeps the counters, and a later read marker recounts them", function () {
			const h = setup();
			joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(
				"@msgid=a;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :before the drop"
			);
			h.client.open(h.client.lobby.id);
			const sent = reconnect(h);

			reply(h, sent, [
				"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :before the drop",
				"@time=2026-08-25T12:20:00.000Z;msgid=b :bob!bob@host PRIVMSG #seance :missed",
				"@time=2026-08-25T12:30:00.000Z;msgid=join-2 :alice!alice@host JOIN #seance",
			]);
			expect(chan.shared.unread).to.equal(2);

			// Read on another device up to "missed"'s predecessor: one left.
			h.transport.line(":irc.test MARKREAD #seance timestamp=2026-08-25T12:15:00.000Z");
			expect(chan.shared.unread).to.equal(1);
		});

		it("catch-up: an old line of ours clears only what came before it", function () {
			const h = setup();
			joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(
				"@msgid=a;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :before the drop"
			);
			h.client.open(h.client.lobby.id);
			const sent = reconnect(h);
			// A live line lands while the catch-up is still out.
			h.transport.line(
				"@msgid=live;time=2026-08-25T12:40:00.000Z :bob!bob@host PRIVMSG #seance :just now"
			);
			const before = chan.shared.unread;

			reply(h, sent, [
				"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :before the drop",
				"@time=2026-08-25T12:20:00.000Z;msgid=mine :alice!alice@host PRIVMSG #seance :said elsewhere",
			]);
			expect(before).to.be.greaterThan(0);
			expect(chan.shared.unread, "the live line is still unread").to.equal(1);
		});

		it("catch-up: the gap takes ids between what we held and a line relayed during the walk", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(
				"@msgid=a;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :before the drop"
			);
			const sent = reconnect(h);
			// A live line lands while the catch-up is still out.
			h.transport.line(
				"@msgid=live;time=2026-08-25T12:40:00.000Z :bob!bob@host PRIVMSG #seance :just now"
			);

			reply(h, sent, [
				"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :before the drop",
				"@time=2026-08-25T12:20:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
				"@time=2026-08-25T12:25:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
			]);

			// The UI keeps rows in id order (insertMessage), so ids are what
			// put the gap above the line relayed while it was being fetched.
			const chan = h.client.findChannel("#seance")!;
			const idOf = (msgid: string) => chan.idOf(msgid)!;
			expect(idOf("a")).to.be.lessThan(idOf("g1"));
			expect(idOf("g1")).to.be.lessThan(idOf("g2"));
			expect(idOf("g2")).to.be.lessThan(idOf("live"));
			expect(msgs(id).map((p) => p.msg.text)).to.include.members(["one", "two", "just now"]);
		});

		it("catch-up: a line relayed during the walk stays the newest, and reading marks it read", function () {
			const h = setup();
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(
				"@msgid=a;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :before the drop"
			);
			h.client.open(h.client.lobby.id);
			const sent = reconnect(h);
			// A live line lands while the catch-up is still out, nobody looking.
			h.transport.line(
				"@msgid=live;time=2026-08-25T12:40:00.000Z :bob!bob@host PRIVMSG #seance :just now"
			);

			// Newer than what was held, older than the live line.
			reply(h, sent, [
				"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :before the drop",
				"@time=2026-08-25T12:20:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
				"@time=2026-08-25T12:25:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
			]);

			expect(chan.newestRef?.msgid).to.equal("live");
			expect(chan.catchupRef()?.msgid, "the next reconnect's floor").to.equal("live");
			// Opened: read up to the live line, not to the gap's newest.
			h.client.open(id);
			expect(chan.readMarker?.toISOString()).to.equal("2026-08-25T12:40:00.000Z");
		});

		it("catch-up: a walk outlived by a kick and a rejoin keeps its own ids", function () {
			const h = setup();
			joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(
				"@msgid=a;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :before the drop"
			);
			const first = reconnect(h);
			h.transport.lines(
				"@time=2026-08-25T12:31:00.000Z;msgid=k1 :bob!bob@host KICK #seance alice :out",
				"@time=2026-08-25T12:32:00.000Z;msgid=join-3 :alice!alice@host JOIN #seance",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			const second = h.sent();
			h.transport.line(
				"@msgid=live;time=2026-08-25T12:33:00.000Z :bob!bob@host PRIVMSG #seance :just now"
			);

			// The walk from before the kick answers last, and the rejoin's
			// walk brings nothing new: its line goes in above the kick.
			reply(h, second, [
				"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :before the drop",
			]);
			reply(h, first, [
				"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :before the drop",
				"@time=2026-08-25T12:20:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
			]);

			expect(chan.idOf("g1")!).to.be.lessThan(chan.idOf("k1")!);
			expect(chan.idOf("k1")!).to.be.lessThan(chan.idOf("live")!);
		});

		it("catch-up: a later live line still takes an id above the gap's", function () {
			const h = setup();
			joined(h);
			h.transport.line(
				"@msgid=a;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :before the drop"
			);
			const sent = reconnect(h);
			reply(h, sent, [
				"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :before the drop",
				"@time=2026-08-25T12:20:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
			]);
			h.transport.line(
				"@msgid=after;time=2026-08-25T12:41:00.000Z :bob!bob@host PRIVMSG #seance :later"
			);

			const chan = h.client.findChannel("#seance")!;
			expect(chan.idOf("g1")!).to.be.lessThan(chan.idOf("after")!);
		});

		it("catch-up: lines at or before a known read marker do not count", function () {
			const h = setup();
			joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.client.open(h.client.lobby.id);
			h.transport.line(":irc.test MARKREAD #seance timestamp=2026-08-25T12:15:00.000Z");
			const sent = reconnect(h);

			reply(
				h,
				sent,
				[
					"@time=2026-08-25T12:10:00.000Z;msgid=a :bob!bob@host PRIVMSG #seance :read elsewhere",
					"@time=2026-08-25T12:20:00.000Z;msgid=b :bob!bob@host PRIVMSG #seance :not yet",
				],
				undefined,
				true
			);
			expect(chan.shared.unread).to.equal(1);
		});

		it("pages BEFORE while pages are full and the gap is not yet closed, then appends oldest first", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			const id = joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			expect(sent.find((l) => l.includes("CHATHISTORY"))).to.match(/LATEST #seance \* 2$/);
			// Newest page: full, nothing we hold, nothing older than the floor.
			reply(h, sent, [
				"@time=2026-08-25T12:16:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
				"@time=2026-08-25T12:17:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
			]);
			// Nothing shown yet: the gap is delivered whole, in order.
			expect(msgs(id).map((p) => p.msg.text)).to.not.include.members(["two", "three"]);

			const next = h.sent();
			expect(next[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g2 2$/);
			// This page overlaps what we hold: the walk ends.
			reply(h, next, [
				"@time=2026-08-25T12:10:00.000Z;msgid=seen :bob!bob@host PRIVMSG #seance :x",
				"@time=2026-08-25T12:15:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
			]);

			expect(h.sent()).to.deep.equal([]);
			const texts = msgs(id).map((p) => p.msg.text);
			expect(texts.slice(-3)).to.deep.equal(["one", "two", "three"]);
			// The line we already held is not replayed.
			expect(msgs(id).filter((p) => p.msg.msgid === "seen")).to.have.length(0);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("does not stop at a line it only holds because it was relayed during the catch-up", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			// carol speaks while LATEST is in flight, so the page holds her line too
			h.transport.line(
				"@time=2026-08-25T12:31:00.000Z;msgid=g4 :carol!carol@host PRIVMSG #seance :four"
			);
			reply(h, sent, [
				"@time=2026-08-25T12:16:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
				"@time=2026-08-25T12:31:00.000Z;msgid=g4 :carol!carol@host PRIVMSG #seance :four",
			]);

			// A full page with nothing held from before the reconnect: walk on.
			const chan = h.client.findChannel("#seance")!;
			const next = h.sent();
			expect(next[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g2 2$/);
			expect(chan.historyFilled).to.equal(false);

			reply(h, next, [
				"@time=2026-08-25T12:10:00.000Z;msgid=seen :bob!bob@host PRIVMSG #seance :x",
				"@time=2026-08-25T12:15:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
			]);
			expect(h.sent()).to.deep.equal([]);
			expect(chan.historyFilled).to.equal(true);
			expect(msgs().filter((p) => p.msg.msgid === "g4")).to.have.length(1);
			expect(
				msgs()
					.filter((p) => p.replay)
					.map((p) => p.msg.text)
			).to.deep.equal(["one", "two"]);
		});

		it("does not stop at a line relayed during the catch-up even when its time ties the floor", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			h.transport.line(
				"@time=2026-08-25T12:10:00.000Z;msgid=g4 :carol!carol@host PRIVMSG #seance :four"
			);
			reply(h, sent, [
				"@time=2026-08-25T12:10:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
				"@time=2026-08-25T12:10:00.000Z;msgid=g4 :carol!carol@host PRIVMSG #seance :four",
			]);

			expect(h.sent()[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g3 2$/);
			expect(h.client.findChannel("#seance")!.historyFilled).to.equal(false);
		});

		it("keeps each walk's own record of what was held when a rejoin starts another", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const first = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			h.transport.lines(
				"@time=2026-08-25T12:31:00.000Z;msgid=g4 :carol!carol@host PRIVMSG #seance :four",
				"@time=2026-08-25T12:31:30.000Z;msgid=k1 :bob!bob@host KICK #seance alice :out",
				"@time=2026-08-25T12:32:00.000Z;msgid=join-3 :alice!alice@host JOIN #seance",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			h.sent();

			// The first walk's page: g4 was held by the second JOIN, not the first.
			reply(h, first, [
				"@time=2026-08-25T12:16:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
				"@time=2026-08-25T12:31:00.000Z;msgid=g4 :carol!carol@host PRIVMSG #seance :four",
			]);
			expect(h.sent()[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g2 2$/);
		});

		it("walks on past a short page with no end tag: the server may have cut it short", function () {
			const h = setup({isupport: "CHATHISTORY=3 MSGREFTYPES=timestamp,msgid"});
			const id = joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=3 MSGREFTYPES=timestamp,msgid");
			// Short, no end tag, nothing we hold: the hole is still open.
			reply(h, sent, [
				"@time=2026-08-25T12:17:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
			]);

			const next = h.sent();
			expect(next[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g3 3$/);
			reply(h, next, [
				"@time=2026-08-25T12:10:00.000Z;msgid=seen :bob!bob@host PRIVMSG #seance :x",
				"@time=2026-08-25T12:15:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
			]);

			expect(h.sent()).to.deep.equal([]);
			expect(
				msgs(id)
					.map((p) => p.msg.text)
					.slice(-2)
			).to.deep.equal(["one", "three"]);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("stops on an empty page with no end tag, and marks the gap it could not vouch for", function () {
			const h = setup({isupport: "CHATHISTORY=3 MSGREFTYPES=timestamp,msgid"});
			const id = joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=3 MSGREFTYPES=timestamp,msgid");
			reply(h, sent, [
				"@time=2026-08-25T12:17:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
			]);
			// The server's scan cap cut this page to nothing: no end tag.
			reply(h, h.sent(), []);

			expect(h.sent()).to.deep.equal([]);
			expect(msgs(id).map((p) => p.msg.text)).to.include("three");
			// Complete down to the marker, which says where lines are missing.
			expect(msgs(id).find((p) => p.msg.text === "three")!.msg.gapBefore).to.equal(true);
			expect(h.client.findChannel("#seance")!.historyFilled).to.equal(true);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("vouches for the gap on an empty page that carries the end tag", function () {
			const h = setup({isupport: "CHATHISTORY=3 MSGREFTYPES=timestamp,msgid"});
			joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=3 MSGREFTYPES=timestamp,msgid");
			reply(h, sent, [], undefined, true);

			expect(h.client.findChannel("#seance")!.historyFilled).to.equal(true);
		});

		it("stops on draft/chathistory-end even when the page is full", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			const id = joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			reply(
				h,
				sent,
				[
					"@time=2026-08-25T12:16:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
					"@time=2026-08-25T12:17:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
				],
				undefined,
				true
			);

			expect(h.sent()).to.deep.equal([]);
			expect(
				msgs(id)
					.map((p) => p.msg.text)
					.slice(-2)
			).to.deep.equal(["two", "three"]);
		});

		it("stops when a page is older than the newest message seen, within the skew allowance", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			const id = joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			// The server no longer shows us `seen` (aged out, or a presence
			// gap): the page skips it, but a line older than the floor still
			// proves the walk has reached our history.
			reply(h, sent, [
				"@time=2026-08-25T12:09:00.000Z;msgid=older :bob!bob@host PRIVMSG #seance :older",
				"@time=2026-08-25T12:15:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
			]);

			expect(h.sent()).to.deep.equal([]);
			expect(
				msgs(id)
					.map((p) => p.msg.text)
					.slice(-2)
			).to.deep.equal(["older", "one"]);
		});

		describe("our clock ahead of the server's", function () {
			/** A line typed while the socket is down: a local error, stamped by our clock at 12:40. */
			function typedWhileDown(h: Harness, id: number): () => void {
				return () => {
					clock.setSystemTime(new Date("2026-08-25T12:40:00.000Z"));
					socket.emit("input", {target: id, text: "anyone?"});
				};
			}

			/** The newest page of the gap; every line in it is older than our local line. */
			const NEWEST_PAGE = [
				"@time=2026-08-25T12:16:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
				"@time=2026-08-25T12:17:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
			];

			it("a local line does not set the floor: the walk goes on to what the server stamped", function () {
				const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
				const id = joined(h);
				h.transport.line(
					"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
				);

				const sent = reconnect(
					h,
					"CHATHISTORY=2 MSGREFTYPES=timestamp,msgid",
					typedWhileDown(h, id)
				);
				const chan = h.client.findChannel("#seance")!;
				// Our 12:40 error is the newest line held, ahead of the 12:30 JOIN.
				expect(chan.newestRef?.msgid).to.equal(undefined);
				reply(h, sent, NEWEST_PAGE);

				// 12:16 is older than our 12:40 error, but newer than `seen`:
				// the gap is not closed yet.
				const next = h.sent();
				expect(next[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g2 2$/);
				reply(h, next, [
					"@time=2026-08-25T12:10:00.000Z;msgid=seen :bob!bob@host PRIVMSG #seance :x",
					"@time=2026-08-25T12:15:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
				]);

				expect(h.sent()).to.deep.equal([]);
				expect(
					msgs(id)
						.map((p) => p.msg.text)
						.slice(-3)
				).to.deep.equal(["one", "two", "three"]);
				expect(chan.historyFilled).to.equal(true);
			});

			it("nor for the active channel, whose fetch goes out with the JOIN", function () {
				const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
				const id = joined(h);
				h.client.open(id);
				h.transport.line(
					"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
				);

				reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid", typedWhileDown(h, id));
				const fetch = h.transport.sent.filter((l) => l.includes("CHATHISTORY")).at(-1);
				expect(fetch).to.match(/CHATHISTORY LATEST #seance \* 2$/);
				reply(h, [fetch!], NEWEST_PAGE);

				const next = h.sent();
				expect(next[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g2 2$/);
				reply(h, next, [
					"@time=2026-08-25T12:10:00.000Z;msgid=seen :bob!bob@host PRIVMSG #seance :x",
					"@time=2026-08-25T12:15:00.000Z;msgid=g1 :bob!bob@host PRIVMSG #seance :one",
				]);

				expect(h.sent()).to.deep.equal([]);
				expect(
					msgs(id)
						.map((p) => p.msg.text)
						.slice(-3)
				).to.deep.equal(["one", "two", "three"]);
				expect(h.client.findChannel("#seance")!.historyFilled).to.equal(true);
			});
		});

		it("walks the gap on a server without msgids, from the newest line held", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp"});
			h.transport.lines(
				"@time=2026-08-25T12:00:00.000Z :alice!alice@host JOIN #seance",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			reply(h, h.sent(), []);
			const id = h.chan();
			h.transport.line("@time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x");

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp");
			reply(h, sent, [
				"@time=2026-08-25T12:16:00.000Z :bob!bob@host PRIVMSG #seance :two",
				"@time=2026-08-25T12:17:00.000Z :bob!bob@host PRIVMSG #seance :three",
			]);

			// Appended and walked, not a first fill put above what we hold.
			expect(mores(id)).to.have.length(0);
			const next = h.sent();
			expect(next[0]).to.match(
				/CHATHISTORY BEFORE #seance timestamp=2026-08-25T12:16:00.000Z 2$/
			);
			reply(h, next, [
				"@time=2026-08-25T12:09:00.000Z :bob!bob@host PRIVMSG #seance :older",
				"@time=2026-08-25T12:15:00.000Z :bob!bob@host PRIVMSG #seance :one",
			]);

			expect(h.sent()).to.deep.equal([]);
			expect(
				msgs(id)
					.map((p) => p.msg.text)
					.slice(-3)
			).to.deep.equal(["one", "two", "three"]);
			expect(h.client.findChannel("#seance")!.historyFilled).to.equal(true);
		});

		it("delivers the pages already gathered when a later one fails", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			const id = joined(h);
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			reply(h, sent, [
				"@time=2026-08-25T12:16:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
				"@time=2026-08-25T12:17:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
			]);
			const next = h.sent();
			const label = labelOf(next[0]);
			h.transport.line(
				`@label=${label} :irc.test FAIL CHATHISTORY MESSAGE_ERROR BEFORE #seance :Messages could not be retrieved`
			);

			expect(
				msgs(id)
					.map((p) => p.msg.text)
					.slice(-2)
			).to.deep.equal(["two", "three"]);
			expect(pendingHistory(h.client)).to.have.length(0);
		});

		it("drops a walk whole when the socket dies with its next page in flight", function () {
			const h = setup({isupport: "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid"});
			const id = joined(h);
			const chan = h.client.findChannel("#seance")!;
			h.transport.line(
				"@msgid=seen;time=2026-08-25T12:10:00.000Z :bob!bob@host PRIVMSG #seance :x"
			);

			const sent = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			const newest = chan.newestRef;
			const cursor = h.client.cursor;
			reply(h, sent, [
				"@time=2026-08-25T12:16:00.000Z;msgid=g2 :bob!bob@host PRIVMSG #seance :two",
				"@time=2026-08-25T12:17:00.000Z;msgid=g3 :bob!bob@host PRIVMSG #seance :three",
			]);
			expect(h.sent()[0]).to.match(/CHATHISTORY BEFORE #seance msgid=g2 2$/);
			h.transport.closed();

			// Landing the newest pages would make the next walk stop at them,
			// with the older part of the gap never fetched.
			expect(msgs(id).filter((p) => p.msg.msgid?.startsWith("g"))).to.deep.equal([]);
			expect(chan.idOf("g3")).to.equal(undefined);
			expect(chan.newestRef).to.equal(newest);
			expect(h.client.cursor).to.deep.equal(cursor);
			expect(pendingHistory(h.client)).to.have.length(0);

			// The next connection walks the same gap from the same floor.
			const again = reconnect(h, "CHATHISTORY=2 MSGREFTYPES=timestamp,msgid");
			expect(again.find((l) => l.includes("CHATHISTORY"))).to.match(
				/CHATHISTORY LATEST #seance \* 2$/
			);
			expect(pendingHistory(h.client)[0]).to.include({mode: "append"});
			expect(pendingHistory(h.client)[0].floor?.msgid).to.equal("seen");
		});

		it("uses LATEST on a re-JOIN when no history was ever loaded", function () {
			const h = setup({chathistory: false});
			join(h);
			h.transport.line("@msgid=seen :bob!bob@host PRIVMSG #seance :x");

			const sent = reconnect(h);
			expect(sent.find((l) => l.includes("CHATHISTORY"))).to.match(/LATEST #seance \* 50$/);
		});
	});

	describe("refused history (FAIL CHATHISTORY INVALID_TARGET)", function () {
		// nefarious2 with CHATHISTORY_REQUIRE_AUTH (AfterNET) answers this for
		// every channel to a client that is not logged in, on every connect.
		const NO_ACCESS = "No access to target";

		/** The server refuses the CHATHISTORY among `sent`. */
		function refuse(h: Harness, sent: string[], target = "#seance"): void {
			const line = sent.find((l) => l.includes("CHATHISTORY"));
			expect(line, "a CHATHISTORY was sent").to.be.a("string");
			const label = labelOf(line);
			const subcommand = (line as string).match(/CHATHISTORY (\w+)/)![1];
			h.transport.line(
				`${
					label ? `@label=${label} ` : ""
				}:irc.test FAIL CHATHISTORY INVALID_TARGET ${subcommand} ${target} :${NO_ACCESS}`
			);
		}

		/** Lines anywhere that show the refusal. */
		function shown(): string[] {
			return msgs()
				.map((p) => p.msg.text ?? "")
				.filter((text) => text.includes(NO_ACCESS));
		}

		function historyLines(sent: string[]): string[] {
			return sent.filter((l) => l.includes("CHATHISTORY"));
		}

		/** Drop the connection and come back, not logged in, into #seance. */
		function reconnect(h: Harness): string[] {
			h.transport.closed();
			dispatch.resetHistory();
			h.client.connect();
			h.transport.open();
			h.transport.line(
				"@time=x :irc.test CAP * LS :draft/chathistory=100 labeled-response batch message-tags server-time"
			);
			const req = h.transport.sent.find(
				(l, i) => i >= h.transport.sent.length - 4 && l.startsWith("CAP REQ :")
			);
			h.transport.line(
				`:irc.test CAP alice ACK :${(req as string).slice("CAP REQ :".length)}`
			);
			h.transport.lines(
				":irc.test 001 alice :Welcome back",
				":irc.test 005 alice CHANTYPES=#& PREFIX=(ov)@+ CHANMODES=b,k,l,imnpst CASEMAPPING=rfc1459 CHATHISTORY=100 MSGREFTYPES=timestamp,msgid :are supported by this server",
				":irc.test 422 alice :MOTD File is missing"
			);
			h.sent();
			h.transport.lines(
				"@time=2026-08-25T12:30:00.000Z;msgid=join-2 :alice!alice@host JOIN #seance",
				":irc.test 353 alice = #seance :@alice bob",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			return h.sent();
		}

		it("answers the JOIN fill with nothing, shows nothing, and closes the button", function () {
			const h = setup();
			refuse(h, join(h));
			const chan = h.client.findChannel("#seance")!;

			expect(mores(chan.id)).to.deep.equal([
				{
					chan: chan.id,
					messages: [],
					totalMessages: chan.shared.totalMessages,
					moreAvailable: false,
				},
			]);
			expect(pendingHistory(h.client)).to.have.length(0);
			expect(shown()).to.deep.equal([]);
			expect(chan.historyDenied).to.equal("");
		});

		it("is not asked again: scrolling up is answered at once", function () {
			const h = setup();
			refuse(h, join(h));
			const id = h.chan();
			dispatch.resetHistory();

			socket.emit("more", {target: id, lastId: -1, condensed: false});

			expect(historyLines(h.sent())).to.deep.equal([]);
			expect(mores(id)).to.have.length(1);
			expect(mores(id)[0].messages).to.deep.equal([]);
		});

		it("is not asked again after a reconnect as the same account", function () {
			const h = setup();
			refuse(h, join(h));

			expect(historyLines(reconnect(h))).to.deep.equal([]);
			expect(shown()).to.deep.equal([]);
		});

		it("is asked again once we log in", function () {
			const h = setup();
			refuse(h, join(h));
			const id = h.chan();
			reconnect(h);

			h.transport.line(
				":irc.test 900 alice alice!alice@host alice :You are now logged in as alice"
			);
			socket.emit("more", {target: id, lastId: -1, condensed: false});

			expect(historyLines(h.sent())).to.have.length(1);
			expect(historyLines(h.transport.sent.slice(-1))[0]).to.match(
				/CHATHISTORY LATEST #seance \* 100$/
			);
		});

		it("matches by target without labels", function () {
			const h = setup({labels: false});
			refuse(h, join(h));

			expect(shown()).to.deep.equal([]);
			expect(h.client.findChannel("#seance")!.historyDenied).to.equal("");
		});

		it("is silent but not remembered when we were no longer in the channel", function () {
			// A JOIN the server turned down draws the same answer (nefarious2
			// serves members only): that says nothing about a later JOIN.
			const h = setup();
			const sent = join(h);
			h.transport.line(":bob!bob@host KICK #seance alice :out");
			refuse(h, sent);

			expect(shown()).to.deep.equal([]);
			expect(h.client.findChannel("#seance")!.historyDenied).to.equal(undefined);
		});

		it("still shows the refusal of a request that is not ours", function () {
			// A `/quote CHATHISTORY …` the user typed: no request of ours waits.
			const h = setup();
			joined(h);

			h.transport.line(
				`:irc.test FAIL CHATHISTORY INVALID_TARGET LATEST #elsewhere :${NO_ACCESS}`
			);

			expect(shown()).to.have.length(1);
		});
	});
});

describe("history request helpers", function () {
	function withIsupport(...tokens: string[]): IrcClient {
		const isupport = new ISupport();
		isupport.apply(["me", ...tokens, "are supported by this server"]);
		return {isupport} as unknown as IrcClient;
	}

	it("caps the limit by ISUPPORT CHATHISTORY, and only by a positive one", function () {
		expect(historyLimit(withIsupport("CHATHISTORY=30"), 100)).to.equal(30);
		expect(historyLimit(withIsupport("CHATHISTORY=30"), 10)).to.equal(10);
		expect(historyLimit(withIsupport("CHATHISTORY=0"), 100)).to.equal(100);
		expect(historyLimit(withIsupport(), 100)).to.equal(100);
	});

	it("refers by msgid unless MSGREFTYPES leaves it out", function () {
		const ref = {msgid: "abc", time: new Date("2026-08-28T12:00:00.000Z")};

		expect(formatRef(withIsupport(), ref)).to.equal("msgid=abc");
		expect(formatRef(withIsupport("MSGREFTYPES=timestamp,msgid"), ref)).to.equal("msgid=abc");
		expect(formatRef(withIsupport("MSGREFTYPES=timestamp"), ref)).to.equal(
			"timestamp=2026-08-28T12:00:00.000Z"
		);
		expect(formatRef(withIsupport(), {time: ref.time})).to.equal(
			"timestamp=2026-08-28T12:00:00.000Z"
		);
	});
});
