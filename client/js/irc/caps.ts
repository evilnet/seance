/**
 * IRCv3 capability negotiation (CAP LS 302 / REQ / ACK / NAK / NEW / DEL).
 *
 * {@link CapNegotiator} does no I/O: feed it parsed messages and send back
 * the lines it returns. The intended sequence is
 *
 *   1. send `start()`                      -> `CAP LS 302`
 *   2. send `NICK` and `USER` yourself     (the negotiator never does)
 *   3. for each incoming `CAP` message call `handle()` and send `.send`
 *      - after the final `CAP * LS` it emits one or more `CAP REQ :...`
 *      - once every requested cap is ACKed/NAKed it emits `CAP END`
 *        and reports `done: true`
 *   4. keep calling `handle()` after registration for `CAP NEW` / `CAP DEL`
 *      (`cap-notify`); it may emit further `CAP REQ`s.
 *
 * SASL runs between the ACK and `CAP END` via {@link CapNegotiator.beforeEnd}:
 * when that hook returns lines, they are sent instead of `CAP END` and the
 * caller finishes later with {@link CapNegotiator.end}.
 */

import {IrcMessage, MAX_LINE_BYTES, splitMessage} from "./message";

export interface CapNegotiatorOptions {
	/** Caps we cannot function without; missing/NAKed ones are reported. */
	required: string[];
	/** Caps to request if the server offers them. */
	wanted: string[];
	/**
	 * Veto a wanted cap based on its CAP 302 value (e.g. only request `sasl`
	 * when the mechanism list includes PLAIN). Absent = request everything.
	 */
	accept?: (name: string, value: string) => boolean;
}

export interface CapResult {
	/** Lines to send, in order. */
	send: string[];
	/** True once `CAP END` has been emitted. */
	done: boolean;
	/** Required caps the server did not offer, NAKed or removed. */
	missingRequired: string[];
	/** Caps the server refused in this message (after any per-cap retry was queued). */
	naked: string[];
	/**
	 * Why negotiation cannot go on, as a code: the IRC layer has no copy of
	 * its own, so the lobby (handlers/cap.ts) renders it through the
	 * catalog. `MISSING_CAPS` carries `missingRequired` as its detail.
	 */
	errorCode?: "MISSING_CAPS";
}

/**
 * Caps Seance requests when offered. Everything is "wanted" for v1 so that a
 * plain ircd (nefarious2 master, which has no CAP 302 and only seven caps)
 * still registers. `draft/persistence` only buys the `PERSISTENCE STATUS`
 * line at registration (see persistence.ts); `evilnet.github.io/persistence`
 * is where nefarious2 is to move the extras it carries today (the
 * `attach-cursor` token among them). `draft/multiline` is only
 * requested when its CAP 302 value parses (the `accept` hook in client.ts,
 * see multiline.ts); `draft/webpush` is requested bare too, its key read
 * from the `vapid=` value (nefarious2) or the `VAPID` 005 token (the spec),
 * and without either nothing subscribes (see webpush.ts and
 * docs/projects/push-subscription.md); `evilnet.github.io/webpush-manage` lets
 * a connection list the account's push subscriptions and remove one by its id
 * (nefarious2, pushList.ts) — and `draft/metadata-2` carries the
 * account settings push needs (payload tier, the push mute list (do not
 * disturb)), and
 * `draft/pre-away` lets the away state be declared before `CAP END`, so a
 * resumed bouncer session is never announced as back (presence.ts
 * `registrationAwayLine`). `soju.im/bouncer-networks` lists a bouncer's
 * networks and binds a connection to one (bouncer.ts). Deliberately
 * absent: `draft/bouncer`, `no-implicit-names`.
 */
export const SEANCE_CAPS: CapNegotiatorOptions = {
	required: [],
	wanted: [
		"multi-prefix",
		"userhost-in-names",
		"extended-join",
		"away-notify",
		"account-notify",
		"cap-notify",
		"server-time",
		"echo-message",
		"account-tag",
		"chghost",
		"invite-notify",
		"labeled-response",
		"batch",
		"setname",
		"standard-replies",
		"message-tags",
		"draft/multiline",
		"draft/chathistory",
		"draft/event-playback",
		"draft/read-marker",
		"draft/message-redaction",
		"draft/webpush",
		"soju.im/webpush",
		"evilnet.github.io/webpush-manage",
		"draft/authtoken",
		"draft/metadata-2",
		"draft/persistence",
		"evilnet.github.io/persistence",
		"draft/pre-away",
		"soju.im/search",
		"soju.im/bouncer-networks",
		"soju.im/bouncer-networks-notify",
	],
};

/**
 * Caps that are never put in a `CAP REQ`: `tls` (STARTTLS) is meaningless
 * over a WebSocket and `sts` is informational only. `sasl` is absent from
 * {@link SEANCE_CAPS} and only added to `wanted` by the client when the user
 * configured an account (see client.ts).
 */
const NEVER_REQUEST: ReadonlySet<string> = new Set(["tls", "sts"]);

const REQ_PREFIX = "CAP REQ :";

/**
 * Caps that only work with another one: `labeled-response` "depends on the
 * `batch` capability which MUST be negotiated" (a server strips labels until
 * `batch` is on), `draft/multiline` requires it too, and `draft/event-playback`
 * only adds lines to `chathistory` batches. `draft/metadata-2` "depends on
 * the `batch` capability which MUST be negotiated" (its registration burst
 * and every list it returns come as `metadata` batches). One reads as off while its
 * dependency is off: a NAKed REQ is retried cap by cap, so `batch` can fail
 * alone, and a `CAP DEL` can drop it.
 */
const DEPENDS_ON: ReadonlyMap<string, string> = new Map([
	["labeled-response", "batch"],
	["draft/multiline", "batch"],
	["draft/event-playback", "batch"],
	["draft/metadata-2", "batch"],
]);

/** The cap name for the Web Push draft (draft/webpush). */
export const WEBPUSH_CAP = "draft/webpush";

/**
 * soju's name for the same extension, from before the draft was named: the
 * same `WEBPUSH` command, the `VAPID` 005 token and a one-line payload. A
 * server offering both is used through {@link WEBPUSH_CAP}.
 */
export const SOJU_WEBPUSH_CAP = "soju.im/webpush";

/**
 * The VAPID public key a `draft/webpush` CAP 302 value advertises
 * (`vapid=<url-safe base64>`, nefarious2's), undefined when the value does
 * not carry one: then the key can only come from the `VAPID` 005 token, and
 * without a key the server could never send a push, so nothing subscribes.
 */
export function webpushVapidOf(value: string): string | undefined {
	// Comma-separated `key=value` tokens, as other cap values; RFC 4648 §5
	// allows `=` padding, which is dropped so one key always reads the same.
	const token = value.split(",").find((part) => part.startsWith("vapid="));

	if (token === undefined) {
		return undefined;
	}

	const key = token.slice("vapid=".length).replace(/=+$/, "");

	// URL-safe base64 of a 65-byte uncompressed P-256 point is 86-88 chars;
	// accept anything non-empty over 32 so a key-format change upstream does
	// not silently disable negotiation.
	return key.length >= 32 && /^[A-Za-z0-9_-]+$/.test(key) ? key : undefined;
}

/** Parse a CAP LS/NEW/ACK list (`name[=value] ...`) into [name, value] pairs. */
export function parseCapList(list: string): [string, string][] {
	const result: [string, string][] = [];

	for (const token of list.split(/[ \t]+/)) {
		if (token.length === 0) {
			continue;
		}

		const eq = token.indexOf("=");

		if (eq === -1) {
			result.push([token, ""]);
		} else {
			result.push([token.slice(0, eq), token.slice(eq + 1)]);
		}
	}

	return result;
}

export class CapNegotiator {
	/** Caps the server advertised (LS / NEW minus DEL) with their 302 values ("" if none). */
	readonly available = new Map<string, string>();
	/** Caps currently enabled (ACKed, not DELed). */
	readonly enabled = new Set<string>();

	/**
	 * Called once all REQs are answered, before `CAP END`. Lines it returns
	 * (e.g. `AUTHENTICATE PLAIN`) are sent instead of `CAP END`, and the
	 * caller must call {@link end} when that exchange completes. Returning
	 * `[]` ends negotiation immediately.
	 */
	beforeEnd?: () => string[];

	/**
	 * Lines sent immediately before `CAP END`, in the same flush, whichever
	 * way negotiation ends (pipelined, after a late ACK/NAK, or after SASL):
	 * the `draft/pre-away` declaration of the away state (presence.ts).
	 */
	finalLines?: () => string[];

	private readonly required: string[];
	private readonly wanted: string[];
	private readonly accept?: (name: string, value: string) => boolean;
	/** Caps in flight in a `CAP REQ` that have not been ACKed/NAKed. */
	private readonly outstanding = new Set<string>();
	private lsComplete = false;
	private ended = false;
	/**
	 * Called when `CAP END` is held back for the `sasl` ACK (pipelineEnd):
	 * the caller's deadline for a server that never answers.
	 */
	onHold?: () => void;

	/**
	 * True once the server has registered us (001). A `CAP REQ` sent after
	 * `CAP END` but before that suspends registration again (cap-negotiation:
	 * a REQ during registration means the server MUST NOT finish it until
	 * `CAP END`), so the negotiator sends `CAP END` again behind it.
	 */
	isRegistered?: () => boolean;

	/** `beforeEnd` took over; waiting for `end()`. */
	private pendingEnd = false;
	/** Set when a required cap is missing at LS time; negotiation halts. */
	private failed = false;
	/** Caps re-requested one at a time after a multi-cap REQ was NAKed (once each). */
	private readonly nakRetried = new Set<string>();
	/** A `CAP LIST` reply spread over lines is in progress (its first line cleared `enabled`). */
	private listInProgress = false;
	/**
	 * Tokens of an ACK spread over lines (`CAP * ACK * :…`), held until the
	 * last line: the spec forbids changing capabilities before then.
	 */
	private ackBuffer: [string, string][] = [];

	constructor(options: CapNegotiatorOptions) {
		this.required = [...options.required];
		this.wanted = [...options.wanted];
		this.accept = options.accept;
	}

	/** Finish a negotiation `beforeEnd` deferred: the `CAP END` line, or nothing if already sent. */
	end(): string[] {
		if (this.ended) {
			return [];
		}

		this.ended = true;
		this.pendingEnd = false;
		return this.endLines();
	}

	/** True once `CAP END` has been emitted. */
	get done(): boolean {
		return this.ended;
	}

	/** Lines that open negotiation. */
	start(): string[] {
		return ["CAP LS 302"];
	}

	/** The 302 value the server advertised for `cap`, "" if none, undefined if not offered. */
	value(cap: string): string | undefined {
		return this.available.get(cap);
	}

	hasCapability(cap: string): boolean {
		const needs = DEPENDS_ON.get(cap);
		return this.enabled.has(cap) && (needs === undefined || this.enabled.has(needs));
	}

	/** True while `cap` is in a `CAP REQ` the server has not answered yet. */
	isRequesting(cap: string): boolean {
		return this.outstanding.has(cap);
	}

	/** Process one incoming message. Non-CAP messages are ignored. */
	handle(msg: IrcMessage): CapResult {
		const result: CapResult = {send: [], done: this.ended, missingRequired: [], naked: []};

		if (msg.command !== "CAP" || msg.params.length < 2) {
			return result;
		}

		const subcommand = msg.params[1].toUpperCase();
		let list = msg.params[2] ?? "";
		let more = false;

		if (list === "*" && msg.params.length > 3) {
			more = true;
			list = msg.params[3];
		}

		switch (subcommand) {
			case "LS":
				this.onLs(parseCapList(list), more, result);
				break;
			case "LIST":
				// A 302 reply may span lines: only its first line starts afresh.
				if (!this.listInProgress) {
					this.enabled.clear();
				}

				this.listInProgress = more;

				for (const [name] of parseCapList(list)) {
					this.enabled.add(name);
				}

				break;
			case "ACK":
				this.ackBuffer.push(...parseCapList(list));

				if (!more) {
					const acked = this.ackBuffer;
					this.ackBuffer = [];
					this.onAck(acked);
				}

				break;
			case "NAK":
				this.onNak(parseCapList(list), result);
				break;
			case "NEW":
				this.onNew(parseCapList(list), result);
				break;
			case "DEL":
				this.onDel(parseCapList(list), result);
				break;
			default:
				break;
		}

		this.maybeEnd(result);
		this.reEnd(result);
		result.done = this.ended;

		if (result.missingRequired.length > 0 && result.errorCode === undefined) {
			result.errorCode = "MISSING_CAPS";
		}

		return result;
	}

	private onLs(caps: [string, string][], more: boolean, result: CapResult): void {
		for (const [name, value] of caps) {
			this.available.set(name, value);
		}

		if (more || this.lsComplete) {
			return;
		}

		this.lsComplete = true;

		for (const name of this.required) {
			if (!this.available.has(name)) {
				result.missingRequired.push(name);
			}
		}

		if (result.missingRequired.length > 0) {
			// Leave the caller to QUIT; do not proceed to REQ/END.
			this.failed = true;
			return;
		}

		this.request(this.desired(), result);
		this.pipelineEnd(result);
	}

	/**
	 * Pipelining: the server answers a REQ before it reads our next line, so
	 * waiting for the ACK before sending what follows only costs a round
	 * trip. Right after the REQ we send `CAP END` (or the SASL failure
	 * `beforeEnd` reports when the server offers no `sasl`). The SASL opener
	 * is the exception: sasl-3.1 says the client MUST enable `sasl` before
	 * using AUTHENTICATE, and a NAKed REQ makes the server drop an opener
	 * pipelined behind it, so while `sasl` is being requested `beforeEnd`
	 * waits for the replies (maybeEnd). ACK/NAK replies are processed as
	 * they arrive; a NAK re-requests caps one at a time (see onNak).
	 */
	private pipelineEnd(result: CapResult): void {
		if (this.ended || this.pendingEnd || this.failed) {
			return;
		}

		if (this.beforeEnd && this.outstanding.has("sasl")) {
			this.onHold?.();
			return;
		}

		const first = this.beforeEnd?.() ?? [];

		if (first.length > 0) {
			this.pendingEnd = true;
			result.send.push(...first);
			return;
		}

		this.ended = true;
		result.send.push(...this.endLines());
	}

	private endLines(): string[] {
		return [...(this.finalLines?.() ?? []), "CAP END"];
	}

	private onAck(caps: [string, string][]): void {
		for (const [token] of caps) {
			if (token.startsWith("-")) {
				const name = token.slice(1);
				this.enabled.delete(name);
				this.outstanding.delete(name);
			} else {
				this.enabled.add(token);
				this.outstanding.delete(token);
			}
		}
	}

	private onNak(caps: [string, string][], result: CapResult): void {
		// A REQ is all-or-nothing: a NAK of several caps says nothing about
		// each one, so ask for them again one at a time (once). This also
		// works after CAP END; caps may be requested at any time.
		const retry = caps.length > 1;

		for (const [name] of caps) {
			this.outstanding.delete(name);

			if (
				retry &&
				this.available.has(name) &&
				!this.nakRetried.has(name) &&
				(this.accept === undefined || this.accept(name, this.available.get(name) ?? ""))
			) {
				this.nakRetried.add(name);
				this.outstanding.add(name);
				result.send.push(REQ_PREFIX + name);
				continue;
			}

			result.naked.push(name);

			if (this.required.includes(name)) {
				result.missingRequired.push(name);
			}
		}
	}

	private onNew(caps: [string, string][], result: CapResult): void {
		for (const [name, value] of caps) {
			this.available.set(name, value);
		}

		if (!this.lsComplete) {
			// Still collecting LS; the REQ after the final LS will pick these up.
			return;
		}

		const newNames = new Set(caps.map(([name]) => name));

		this.request(
			this.desired().filter((name) => newNames.has(name)),
			result
		);
	}

	private onDel(caps: [string, string][], result: CapResult): void {
		for (const [name] of caps) {
			this.available.delete(name);
			this.enabled.delete(name);
			this.outstanding.delete(name);

			if (this.required.includes(name)) {
				result.missingRequired.push(name);
			}
		}
	}

	/** Required + wanted caps the server offers, deduplicated, minus the never-REQ set. */
	private desired(): string[] {
		const names: string[] = [];

		for (const name of [...this.required, ...this.wanted]) {
			const value = this.available.get(name);

			if (
				value !== undefined &&
				!NEVER_REQUEST.has(name) &&
				!this.enabled.has(name) &&
				!this.outstanding.has(name) &&
				!names.includes(name) &&
				(this.accept === undefined || this.accept(name, value))
			) {
				names.push(name);
			}
		}

		return names;
	}

	private request(names: string[], result: CapResult): void {
		if (names.length === 0) {
			return;
		}

		for (const name of names) {
			this.outstanding.add(name);
		}

		// One REQ normally; split only if the line would exceed the frame cap.
		for (const chunk of splitMessage(REQ_PREFIX.length, names.join(" "), MAX_LINE_BYTES)) {
			result.send.push(REQ_PREFIX + chunk);
		}
	}

	/** `CAP END` again behind a REQ sent after it during registration (isRegistered). */
	private reEnd(result: CapResult): void {
		if (!this.ended || this.isRegistered === undefined || this.isRegistered()) {
			return;
		}

		const lastEnd = result.send.lastIndexOf("CAP END");

		if (result.send.slice(lastEnd + 1).some((line) => line.startsWith(REQ_PREFIX))) {
			result.send.push("CAP END");
		}
	}

	private maybeEnd(result: CapResult): void {
		if (
			this.ended ||
			this.pendingEnd ||
			this.failed ||
			!this.lsComplete ||
			this.outstanding.size > 0
		) {
			return;
		}

		const first = this.beforeEnd?.() ?? [];

		if (first.length > 0) {
			this.pendingEnd = true;
			result.send.push(...first);
			return;
		}

		this.ended = true;
		result.send.push(...this.endLines());
	}
}
