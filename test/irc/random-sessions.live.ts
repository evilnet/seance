/**
 * Random sessions against a real IRCv3 server: people chat, edit the channel
 * and change nicks while the connection is cut, the page is reloaded and the
 * device's clock is wrong. No server answer is scripted, so what is checked is
 * only what must always hold:
 *
 *  - members, topic and messages end up as the server has them, each message
 *    once, and what is missing is marked as a gap;
 *  - a page load changes nothing the user sees: the same lines in the same
 *    order, the same unread counts.
 *
 * Skipped unless SEANCE_IRC_URL is set. CI runs it against nefarious2
 * (`tools/server-smoke.sh live-random-sessions`) and Ergo. By hand, with Ergo:
 *
 *   tools/ergo-dev/run.sh -d
 *   SEANCE_IRC_URL=ws://127.0.0.1:8097/ NODE_ENV=test pnpm exec mocha \
 *     --config=test/.mocharc.yml test/irc/random-sessions.live.ts
 *
 * SEANCE_SESSIONS is how many to run (12), SEANCE_SEED the first one's seed
 * (1). A failure names its seed. The seed fixes what people do, not how the
 * network interleaves it, so a rare failure may take a few runs to come back.
 */
import {expect} from "chai";
import net from "node:net";
import {IrcClient} from "../../client/js/irc/client";
import {
	MemoryBackend,
	flushConversationStores,
	preloadConversations,
	useConversationBackend,
} from "../../client/js/irc/conversationStore";
import {NO_FAKE_LAG} from "../../client/js/irc/fakelag";
import {IdAllocator} from "../../client/js/irc/ids";
import {parseLine, type IrcMessage} from "../../client/js/irc/message";
import * as saved from "../../client/js/irc/saved-networks";
import {
	applyEdit,
	applyRedaction,
	findMessageById,
	insertMessage,
	removePending,
} from "../../client/js/helpers/messageUpdates";
import {ChanState, ChanType} from "../../shared/types/chan";
import {MessageType, type SharedMsg} from "../../shared/types/msg";

const url = process.env.SEANCE_IRC_URL;
const describeLive = url ? describe : describe.skip;
const FIRST_SEED = Number(process.env.SEANCE_SEED ?? 1);
const SESSIONS = Number(process.env.SEANCE_SESSIONS ?? 12);
const STEPS = 60;
const RELAY_JITTER_MS = 5;

const RealDate = Date;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what: string, test: () => boolean): Promise<void> {
	const end = performance.now() + 15_000;

	while (!test()) {
		if (performance.now() > end) {
			throw new Error(`timed out waiting for ${what}`);
		}

		await sleep(5);
	}
}

/** xorshift32: the same seed, the same session. */
function random(seed: number): () => number {
	let state = (seed * 7919 + 13) >>> 0;
	return () => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		state >>>= 0;
		return state / 2 ** 32;
	};
}

/** Someone else on the server: a plain connection that only sends and records. */
class Peer {
	readonly received: IrcMessage[] = [];
	private readonly ws: WebSocket;
	private pings = 0;

	constructor(public nick: string) {
		this.ws = new WebSocket(url as string, "text.ircv3.net");
		this.ws.onmessage = ({data}) => {
			const msg = parseLine(String(data));

			if (msg?.command === "PING") {
				this.send(`PONG :${msg.params[0]}`);
			} else if (msg) {
				this.received.push(msg);
			}
		};
	}

	async open(...lines: string[]): Promise<void> {
		await until(`${this.nick} to connect`, () => this.ws.readyState === WebSocket.OPEN);
		this.send(
			"CAP REQ :message-tags server-time batch draft/multiline draft/chathistory draft/event-playback draft/message-redaction",
			`NICK ${this.nick}`,
			`USER ${this.nick} 0 * :${this.nick}`,
			"CAP END"
		);
		await until(`${this.nick} to register`, () =>
			this.received.some((m) => m.command === "376" || m.command === "422")
		);
		this.send(...lines);
		await this.sync();
	}

	send(...lines: string[]): void {
		lines.forEach((line) => this.ws.send(line));
	}

	/** Everything sent so far has been answered; returns those answers. */
	async sync(...lines: string[]): Promise<IrcMessage[]> {
		const from = this.received.length;
		const token = `sync${++this.pings}`;
		this.send(...lines, `PING ${token}`);
		const answered = () =>
			this.received.findIndex(
				(m, i) => i >= from && m.command === "PONG" && m.params[1] === token
			);
		await until(`${this.nick}'s ${token}`, () => answered() !== -1);
		return this.received.slice(from, answered());
	}

	close(): void {
		this.ws.close();
	}
}

/** The network between the client and the server, which can go away. */
class Cable {
	up = true;
	port = 0;
	/** How often anything went through, either way. */
	traffic = 0;
	private readonly sockets = new Set<net.Socket>();
	private readonly server = net.createServer((near) => {
		if (!this.up) {
			near.destroy();
			return;
		}

		const target = new URL(url as string);
		const far = net.connect(Number(target.port), target.hostname);

		for (const [from, to] of [
			[near, far],
			[far, near],
		]) {
			this.sockets.add(from);
			from.on("data", (data) => {
				this.traffic++;
				to.write(data);
			});
			from.on("error", () => from.destroy());
			from.on("close", () => {
				this.sockets.delete(from);
				to.destroy();
			});
		}
	});

	async plug(): Promise<void> {
		this.server.listen(0, "127.0.0.1");
		await until("the proxy", () => this.server.listening);
		this.port = (this.server.address() as net.AddressInfo).port;
	}

	cut(): void {
		this.sockets.forEach((socket) => socket.destroy());
	}

	close(): void {
		this.cut();
		this.server.close();
	}
}

const isSaid = (msg: SharedMsg) =>
	msg.type === MessageType.MESSAGE || msg.type === MessageType.ACTION;

/** What the page shows: the bus events applied as the store applies them. */
class Page {
	readonly names = new Map<number, string>();
	readonly lines = new Map<number, SharedMsg[]>();
	readonly unread = new Map<number, number>();

	readonly dispatch = (event: string, data: any): boolean => {
		const lines = this.lines.get(data?.chan) ?? [];

		switch (event) {
			case "network":
				data.network.channels.forEach((chan: any) => this.add(chan));
				break;
			case "join":
				this.add(data.chan);
				break;
			case "part":
				this.names.delete(data.chan);
				break;
			case "msg":
				insertMessage(lines, {...data.msg});
				this.unread.set(data.chan, data.unread ?? this.unread.get(data.chan));
				break;
			case "markread":
				this.unread.set(data.chan, data.unread);
				break;
			case "more":
				lines.unshift(...data.messages.map((msg: SharedMsg) => ({...msg})));
				break;
			case "msg:settled":
				removePending(lines, data.id);
				break;
			case "msg:edit":
				applyEdit(lines, data.replaces, data.id);
				break;
			case "msg:redact":
				this.change(lines, data.id, (msg) => applyRedaction(msg, data));
				break;
			case "msg:gap":
				this.change(lines, data.id, (msg) => {
					msg.gapBefore = data.gap || undefined;
				});
				break;
		}

		return true;
	};

	private add(chan: {id: number; name: string; type: ChanType; unread: number}): void {
		if (chan.type === ChanType.LOBBY) {
			return; // connection notices, not kept
		}

		this.names.set(chan.id, chan.name);
		this.lines.set(chan.id, []);
		this.unread.set(chan.id, chan.unread);
	}

	private change(lines: SharedMsg[], id: number, apply: (msg: SharedMsg) => void): void {
		const msg = findMessageById(lines, id);

		if (msg) {
			apply(msg);
		}
	}

	/** What was said in each window, for comparing two pages. */
	windows(): Map<string, {said: string[]; unread: number; gone: number}> {
		const windows: ReturnType<Page["windows"]> = new Map();

		for (const [id, name] of this.names) {
			const lines = this.lines.get(id) as SharedMsg[];
			windows.set(name.toLowerCase(), {
				// Lines of one millisecond, one relayed live and one from
				// history, have no order to hold them to.
				said: lines
					.filter((msg) => isSaid(msg) && !msg.redacted)
					.map(
						(msg) =>
							`${new RealDate(msg.time).toISOString()} ${msg.text}${
								msg.gapBefore ? " (gap above)" : ""
							}`
					)
					.sort(),
				unread: this.unread.get(id) ?? 0,
				gone: lines.filter((msg) => msg.redacted || msg.type === MessageType.ERROR).length,
			});
		}

		return windows;
	}
}

/** The person whose client this is, across cuts and page loads. */
class User {
	page!: Page;
	client!: IrcClient;
	readonly uuid: string;

	constructor(readonly nick: string, readonly channels: string[], readonly cable: Cable) {
		this.uuid = `net-${nick}`;
		saved.save({...this.options(), name: ""});
		this.load();
	}

	private options() {
		return {
			uuid: this.uuid,
			host: "127.0.0.1",
			port: this.cable.port,
			tls: false,
			nick: this.nick,
			join: this.channels.join(","),
			sasl: "" as const,
			saslAccount: "",
			saslPassword: "",
		};
	}

	private load(): void {
		this.page = new Page();
		this.client = new IrcClient({
			...this.options(),
			ids: new IdAllocator(),
			bus: {dispatch: this.page.dispatch},
			highlights: () => ({keywords: [], exceptions: []}),
			fakeLag: NO_FAKE_LAG,
			reconnect: {
				enabled: true,
				initialDelayMs: 30,
				maxDelayMs: 60,
				factor: 1,
				jitter: false,
			},
		});
		this.client.connect();
	}

	async reload(): Promise<void> {
		await flushConversationStores();
		this.client.unload();
		this.client.disconnect();
		this.cable.cut();
		await preloadConversations(() => [this.uuid]);
		this.load();
	}

	/** In every channel, and nothing more is coming. */
	async settled(): Promise<void> {
		await until("every channel", () =>
			this.channels.every((name) => this.client.findChannel(name)?.state === ChanState.JOINED)
		);

		for (let seen = -1; seen !== this.cable.traffic; ) {
			seen = this.cable.traffic;
			await sleep(200);
		}
	}

	type(channel: string, text: string, opts: {reply?: string; edit?: string} = {}): void {
		const chan = this.client.findChannel(channel);

		if (chan) {
			this.client.input(chan.id, text, opts);
		}
	}
}

/** Everyone does something at random, `STEPS` times. */
async function live(rnd: () => number, user: User, host: Peer, peers: Peer[]): Promise<void> {
	const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];
	const tag = user.nick.slice(2);
	let n = 0;

	/** Something said in `channel`, by `nick` when given. */
	const said = (channel: string, nick?: string) =>
		pick(
			host.received.filter(
				(m) =>
					m.command === "PRIVMSG" &&
					m.params[0] === channel &&
					m.tags.has("msgid") &&
					(!nick || m.source?.name === nick)
			)
		)?.tags.get("msgid");

	const actions: Array<[weight: number, act: (peer: Peer, channel: string) => unknown]> = [
		[45, (peer, channel) => peer.send(`PRIVMSG ${channel} :line ${n}`)],
		[3, (peer) => peer.send(`PRIVMSG ${user.nick} :private ${n}`)],
		[2, (peer, channel) => peer.send(`PRIVMSG ${channel} :\x01ACTION waves ${n}\x01`)],
		[3, (peer, channel) => peer.send(`TOPIC ${channel} :topic ${n}`)],
		[2, (peer, channel) => peer.send(`PART ${channel} :bye`)],
		[4, (peer, channel) => peer.send(`PART ${channel} :bye`, `JOIN ${channel}`)],
		[2, (_, channel) => host.send(`KICK ${channel} ${pick(peers).nick} :out`)],
		[2, (_, channel) => peers.forEach((peer) => peer.send(`JOIN ${channel}`))],
		[
			3,
			(peer) => {
				peer.nick = `${peer.nick.split("_")[0]}_${tag}${pick(["", "x", "Y"])}`;
				peer.send(`NICK ${peer.nick}`);
			},
		],
		[
			4,
			(_, channel) =>
				host.send(`MODE ${channel} ${pick(["+v", "-v", "+o", "-o"])} ${pick(peers).nick}`),
		],
		[
			3,
			(peer, channel) => {
				const msgid = said(channel, peer.nick);
				return msgid && peer.send(`REDACT ${channel} ${msgid} :oops`);
			},
		],
		[
			3,
			(peer, channel) =>
				peer.send(
					`BATCH +b${n} draft/multiline ${channel}`,
					`@batch=b${n} PRIVMSG ${channel} :several ${n}`,
					`@batch=b${n} PRIVMSG ${channel} :lines`,
					`BATCH -b${n}`
				),
		],
		[5, (_, channel) => user.type(channel, `mine ${n}`)],
		[1, (_, channel) => user.type(channel, `mine ${n}\nin two lines`)],
		[1, (_, channel) => user.type(channel, `/me waves ${n}`)],
		[1, (_, channel) => user.type(channel, `mine ${n}`, {reply: said(channel)})],
		[
			1,
			(_, channel) => {
				const edit = said(channel, user.client.nick);
				return edit && user.type(channel, `mine ${n}, edited`, {edit});
			},
		],
		[3, (_, channel) => user.client.open(user.client.findChannel(channel)?.id ?? 0)],
		[2, () => user.client.setAttended(rnd() < 0.5)],
		[5, () => user.cable.cut()],
		[
			3,
			async (peer, channel) => {
				user.cable.up = false;
				user.cable.cut();

				for (let i = Math.floor(rnd() * 150); i > 0; i--) {
					peer.send(`PRIVMSG ${channel} :missed ${n}.${i}`);
				}

				await sleep(rnd() * 60);
				user.cable.up = true;
			},
		],
		[2, () => user.reload()],
	];
	const total = actions.reduce((sum, [weight]) => sum + weight, 0);

	while (n < STEPS) {
		let at = rnd() * total;
		const act = actions.find(([weight]) => (at -= weight) < 0) ?? actions[0];
		await act[1](pick(peers), pick(user.channels));
		n++;

		if (rnd() < 0.5) {
			await sleep(rnd() * 25);
		}
	}

	await Promise.all([host, ...peers].map((peer) => peer.sync()));
}

/** The channel as the client has it is the channel as the server has it. */
async function expectSameAsServer(user: User, host: Peer, channel: string): Promise<void> {
	const chan = user.client.findChannel(channel)!;
	const answer = await host.sync(
		`NAMES ${channel}`,
		`TOPIC ${channel}`,
		`CHATHISTORY LATEST ${channel} * 100`
	);
	const names = answer.filter((m) => m.command === "353").flatMap((m) => m.params[3].split(" "));
	expect(
		[...chan.users.values()].map((u) => (u.modes[0] ?? "") + u.nick),
		`${channel} members`
	).to.have.members(names.filter(Boolean));
	expect(chan.shared.topic, `${channel} topic`).to.equal(
		answer.find((m) => m.command === "332")?.params[2] ?? ""
	);

	const lines = user.page.lines.get(chan.id)!;
	const shown = lines.filter(isSaid);
	expect(
		shown.filter((msg) => msg.pending).map((msg) => msg.text),
		`${channel}: still "sending"`
	).to.deep.equal([]);

	const ids = shown.map((msg) => msg.msgid);
	expect(ids, `${channel}: a line shown twice`).to.deep.equal([...new Set(ids)]);

	// Two people's lines of the same moment can be relayed in the other order
	// than their times (Ergo: 1 ms off), and a live line stands as it came.
	const times = shown.map((msg) => new RealDate(msg.time).getTime());
	const early = times.filter(
		(time, i) => time < Math.max(...times.slice(0, i)) - RELAY_JITTER_MS
	);
	expect(early, `${channel}: lines out of order`).to.deep.equal([]);

	// Every line below the last gap marker, or below the oldest line loaded.
	const marker = lines.findLast((msg) => msg.gapBefore) ?? lines[0];
	const from = marker ? new Date(marker.time).getTime() : 0;
	const missing = answer
		.filter(
			(m) =>
				m.command === "PRIVMSG" &&
				m.tags.has("msgid") &&
				RealDate.parse(m.tags.get("time")!) > from &&
				!ids.includes(m.tags.get("msgid"))
		)
		.map((m) => m.params[1]);
	expect(missing, `${channel}: missing and not marked`).to.deep.equal([]);
}

/** Everything a page load shows is what the page before it showed. */
function expectSamePage(before: Page, after: Page): void {
	const [then, now] = [before.windows(), after.windows()];
	expect([...now.keys()], "the windows open after a reload").to.have.members([...then.keys()]);

	for (const [name, was] of then) {
		const is = now.get(name)!;
		// A page loads the newest lines only: as many as both have.
		const both = Math.min(was.said.length, is.said.length);
		expect(is.said.slice(is.said.length - both), `${name} after a reload`).to.deep.equal(
			was.said.slice(was.said.length - both)
		);
		// Of a long absence only the lines loaded count again. What a reload
		// does not bring back, a deleted line or an error, leaves the count.
		expect(is.unread, `${name}: unread after a reload`).to.be.within(
			Math.min(was.unread, is.said.length) - was.gone,
			was.unread
		);
	}
}

describeLive("Random sessions (live server)", function () {
	this.timeout(60_000);
	const storage = new Map<string, string>();
	/* eslint-disable no-console */
	const consoleError = console.error;
	const handlerErrors: unknown[] = [];

	before(function () {
		saved.useStorageBackend({
			get: (key) => storage.get(key) ?? null,
			set: (key, value) => void storage.set(key, value),
			remove: (key) => void storage.delete(key),
		});
		useConversationBackend(new MemoryBackend());
		// The client logs a handler's exception and carries on; here it fails.
		console.error = (...args) => void handlerErrors.push(args);
	});

	after(function () {
		console.error = consoleError;
		/* eslint-enable no-console */
		useConversationBackend(null);
		saved.useStorageBackend(null);
	});

	beforeEach(function () {
		handlerErrors.length = 0;
	});

	afterEach(function () {
		globalThis.Date = RealDate;
	});

	// nefarious2 lets an address into ten channels at once, then one every two
	// minutes, and a session reconnects far faster. (The dev ircd's operator;
	// any other server says no, which is fine.)
	before(async function () {
		const oper = new Peer("limits");
		await oper.open("OPER seanceop seance", "SET TARGET_LIMITING FALSE");
		oper.close();
	});

	for (let seed = FIRST_SEED; seed < FIRST_SEED + SESSIONS; seed++) {
		// Right, five minutes ahead, five minutes behind.
		const skew = [0, 300_000, -300_000][seed % 3];

		it(`seed ${seed}${skew ? `, on a clock ${skew / 1000} s off` : ""}`, async function () {
			const tag = `${process.pid.toString(36)}s${seed}`;
			const channels = ["a", "b", "C"].map((name) => `#${name}${tag}`);
			const host = new Peer(`host${tag}`);
			const peers = [0, 1, 2].map((i) => new Peer(`p${i}_${tag}`));
			const cable = new Cable();
			const joins = channels.map((name) => `JOIN ${name}`);
			let user: User | undefined;

			try {
				await Promise.all([cable.plug(), host.open(...joins)]);
				await Promise.all(peers.map((peer) => peer.open(...joins)));

				globalThis.Date = class extends RealDate {
					constructor(...args: any[]) {
						super(...((args.length ? args : [RealDate.now() + skew]) as [number]));
					}

					static now(): number {
						return RealDate.now() + skew;
					}
				} as DateConstructor;

				user = new User(`me${tag}`, channels, cable);
				await user.settled();
				await live(random(seed), user, host, peers);
				await user.settled();

				for (const channel of channels) {
					await expectSameAsServer(user, host, channel);
				}

				user.client.setAttended(false); // or the reload reads what it opens
				const before = user.page;
				await user.reload();
				user.client.setAttended(false);
				await user.settled();
				expectSamePage(before, user.page);
				expect(handlerErrors).to.deep.equal([]);
			} finally {
				user?.client.disconnect();
				cable.close();
				[host, ...peers].forEach((peer) => peer.close());
			}
		});
	}
});
