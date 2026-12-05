/**
 * `draft/multiline` (https://ircv3.net/specs/extensions/multiline).
 *
 * A multi-line message travels as a `BATCH … draft/multiline <target>` whose
 * lines are ordinary `PRIVMSG`/`NOTICE`s: they are joined with `\n`, except
 * where a line carries {@link CONCAT_TAG}, which glues it to the previous one
 * with no separator (that is how a paragraph longer than the line budget is
 * split). One batch is one message: one msgid, one timeline entry.
 *
 * Sending is paced: the server charges a cooldown per delivered batch and
 * drops one opened inside it, so batches go out one at a time and a cooldown
 * re-sends rather than loses them (see {@link MultilineQueue}).
 *
 * This module is store- and DOM-free (it runs under mocha).
 */

import {languageFieldsOf} from "./langtag";
import {t} from "../i18n/core";
import {MessageType} from "../../../shared/types/msg";
import type {IrcClient} from "./client";
import {BatchHandler, OpenBatch, openBatchesOf} from "./handlers/batch";
import {splitStatusTarget} from "./handlers/privmsg";
import {
	formatLine,
	graphemeCut,
	IrcMessage,
	IrcSource,
	MAX_LINE_BYTES,
	utf8ByteLength,
} from "./message";
import {
	armPending,
	disarmPending,
	failPending,
	PENDING_TIMEOUT_MS,
	pendingLabel,
	PendingMessage,
	settlePending,
	showPending,
} from "./pending";
import {ClientTags, editTagOf, REPLY_TAG, trailingLine} from "./wire";

/** The capability name, whose CAP 302 value carries the limits. */
export const MULTILINE_CAP = "draft/multiline";
/** Tag on a line that continues the previous one without a line feed. */
export const CONCAT_TAG = "draft/multiline-concat";

/**
 * Bytes the tags of a line inside a batch take: `batch` plus, at worst,
 * {@link CONCAT_TAG}. The reference is budgeted at ten characters, well past
 * what {@link IrcClient.nextBatchRef} needs. Inside a batch that is *all* the
 * tags there may be — the draft puts the message's own tags on the opener.
 */
export const CONCAT_LINE_TAG_BYTES = `@batch=0123456789;${CONCAT_TAG} `.length;

/** What one batch may carry, from the cap's 302 value. */
export type MultilineLimits = {
	/** Maximum total byte length of the joined message. */
	maxBytes: number;
	/**
	 * Maximum number of `PRIVMSG`/`NOTICE` lines in one batch, or `Infinity`
	 * when the server named none: the draft makes `max-lines` RECOMMENDED,
	 * not REQUIRED, so only `max-bytes` bounds such a batch.
	 */
	maxLines: number;
};

/** A positive integer token value, or undefined for anything else. */
function positiveInt(value: string | undefined): number | undefined {
	if (value === undefined || !/^\d+$/.test(value)) {
		return undefined;
	}

	const n = Number(value);
	return n > 0 ? n : undefined;
}

/**
 * `"max-bytes=16384,max-lines=100"` → the limits. `max-bytes` is REQUIRED by
 * the draft: without a usable one the server cannot tell us what it accepts
 * and the cap is treated as absent. `max-lines` is only RECOMMENDED, so a
 * missing (or unusable) one means "no line limit". Unknown tokens are
 * ignored, as future ones must be.
 */
export function parseMultilineValue(value: string | undefined): MultilineLimits | undefined {
	if (!value) {
		return undefined;
	}

	const tokens = new Map<string, string>();

	for (const token of value.split(",")) {
		const eq = token.indexOf("=");

		if (eq !== -1) {
			tokens.set(token.slice(0, eq), token.slice(eq + 1));
		}
	}

	const maxBytes = positiveInt(tokens.get("max-bytes"));

	if (maxBytes === undefined) {
		return undefined;
	}

	return {maxBytes, maxLines: positiveInt(tokens.get("max-lines")) ?? Infinity};
}

/** `nick!user@host`, as much of it as the line carried. */
function sourceString(source: IrcSource | undefined): string {
	if (!source) {
		return "";
	}

	return `${source.name}${source.user ? `!${source.user}` : ""}${
		source.host ? `@${source.host}` : ""
	}`;
}

const ACTION_PREFIX = "\x01ACTION ";

/** `\x01ACTION x\x01` framing, stripped from one line of an action batch. */
function unwrapAction(text: string): string {
	let body = text;

	if (body.startsWith(ACTION_PREFIX)) {
		body = body.slice(ACTION_PREFIX.length);
	} else if (body === "\x01ACTION") {
		body = "";
	}

	return body.endsWith("\x01") ? body.slice(0, -1) : body;
}

/** What one multiline batch says, as a single `PRIVMSG`/`NOTICE` would say it. */
export interface JoinedMultiline {
	command: "PRIVMSG" | "NOTICE";
	target: string;
	text: string;
	/** `nick!user@host` of the first line. */
	source: string;
}

/**
 * Join a multiline batch's buffered lines, or undefined when the batch is
 * malformed and its lines have to be shown one by one: the spec allows only
 * `PRIVMSG` lines or only `NOTICE` lines, all to the batch's target.
 *
 * An action is framed per line on the wire (`\x01ACTION …\x01`); joining
 * the raw parameters would leave `\x01`s in the middle of the text, so the
 * framing is stripped from every line and put back around the joined text.
 * That also accepts a sender that framed only the first and last line.
 *
 * `casefold` compares the lines' targets the way the network does (the
 * batch handler passes the client's); the default compares them literally.
 */
export function joinMultiline(
	lines: IrcMessage[],
	casefold: (s: string) => string = (s) => s
): JoinedMultiline | undefined {
	const first = lines[0];

	if (!first || (first.command !== "PRIVMSG" && first.command !== "NOTICE")) {
		return undefined;
	}

	const command = first.command;
	const target = first.params[0] ?? "";
	const action = (first.params[1] ?? "").startsWith(ACTION_PREFIX);
	let text = "";

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];

		if (line.command !== command || casefold(line.params[0] ?? "") !== casefold(target)) {
			return undefined;
		}

		const body = line.params[1] ?? "";

		if (i > 0 && !line.tags.has(CONCAT_TAG)) {
			text += "\n";
		}

		text += action ? unwrapAction(body) : body;
	}

	return {
		command,
		target,
		text: action ? `${ACTION_PREFIX}${text}\x01` : text,
		source: sourceString(first.source),
	};
}

/** Hand `lines` on: into the enclosing batch while it is open, else live. */
function passOn(client: IrcClient, batch: OpenBatch, lines: IrcMessage[]): void {
	if (batch.parent && openBatchesOf(client).get(batch.parent.ref) === batch.parent) {
		// Keep the batch's position in the parent (a chathistory page, a
		// labeled response, the bouncer's replay); it is unwrapped there.
		batch.parent.messages.push(...lines);
		return;
	}

	for (const line of lines) {
		// The batch is closed, so the line is not intercepted again.
		client.handleMessage(line);
	}
}

/**
 * A closed `draft/multiline` batch: one synthetic `PRIVMSG`/`NOTICE` with the
 * joined text, carrying the opener's tags (msgid, time, `+reply`,
 * the edit tags, …) and the first line's source, run through the ordinary
 * handlers so CTCP, highlights, replies and edits all see the whole message.
 * A malformed batch falls back to its lines, one by one, as an unhandled
 * batch type would. The handler is registered whether or not the cap was
 * negotiated: what the server sends, the server sends.
 */
export const multilineBatch: BatchHandler = (client, batch) => {
	const joined = joinMultiline(batch.messages, (s) => client.casefold(s));
	const target = batch.params[0] ?? "";

	// The lines must address the batch's target. An opener without one is
	// malformed too, but the lines still agree on a target: take theirs.
	if (!joined || (target !== "" && client.casefold(target) !== client.casefold(joined.target))) {
		passOn(client, batch, batch.messages);
		return;
	}

	const tags = new Map(batch.tags);
	// `batch` names the parent, which the synthetic message is not part of.
	tags.delete("batch");

	// The draft puts the message's own tags on the opener, but a server that
	// tags the first line instead (the shape of its non-multiline fallback)
	// must not leave the message without a msgid, a time or an account.
	for (const key of ["msgid", "time", "account"]) {
		const value = batch.messages[0].tags.get(key);

		if (value !== undefined && !tags.has(key)) {
			tags.set(key, value);
		}
	}

	// Our own batch coming back live is the server saying it took it, so the
	// next one of the message may go out. A nested batch is history, not an
	// echo, except in a `labeled-response` batch: the server wraps the echo
	// in one, the label on its opener, whenever the answer has a second line
	// (`WARN BATCH MULTILINE_FALLBACK` on a channel with a member that lacks
	// the capability). The label, or failing that the text, says whether it
	// is the batch of ours on the wire.
	const from = batch.messages[0].source;
	const answerLabel =
		batch.parent?.type.toLowerCase() === "labeled-response"
			? batch.parent.tags.get("label")
			: undefined;

	if ((!batch.parent || answerLabel !== undefined) && from && client.isSelf(from.name)) {
		multilineAccepted(client, batch.tags.get("label") ?? answerLabel, joined);
	}

	const prefix = joined.source ? `:${joined.source} ` : "";

	passOn(client, batch, [
		{
			tags,
			source: batch.messages[0].source,
			command: joined.command,
			params: [joined.target, joined.text],
			// Not a line that could have been received (the text has newlines
			// in it); it exists for diagnostics.
			raw: `${prefix}${joined.command} ${joined.target} :${joined.text}`,
		},
	]);
};

/** One `PRIVMSG`/`NOTICE` inside a batch: `concat` continues the line before it. */
export type MultilineLine = {text: string; concat: boolean};

/** A planned multi-line message: one inner array per batch, one batch per message. */
export type MultilinePlan = MultilineLine[][];

/**
 * Split one paragraph into chunks of at most `budget` bytes, leaving the
 * space a break lands on at the **end** of the chunk. That is the draft's
 * recommended method ("leave the space character at the end of the line"),
 * and the only one under which concatenating the chunks reproduces the
 * paragraph byte for byte — `splitMessage` drops the whitespace run around
 * the break instead, which is right for separate lines and wrong here.
 */
function splitConcat(text: string, budget: number): string[] {
	const chunks: string[] = [];
	let start = 0;

	while (start < text.length) {
		let pos = start;
		let bytes = 0;
		// Index just past the last space that still fits.
		let afterSpace = -1;

		while (pos < text.length) {
			const cp = text.codePointAt(pos) as number;
			const units = cp > 0xffff ? 2 : 1;
			const size = utf8ByteLength(text.slice(pos, pos + units));

			if (bytes + size > budget) {
				break;
			}

			bytes += size;
			pos += units;

			if (cp === 0x20 || cp === 0x09) {
				afterSpace = pos;
			}
		}

		if (pos >= text.length) {
			chunks.push(text.slice(start));
			break;
		}

		if (pos === start) {
			// One character does not fit the budget; emit it rather than spin.
			pos = start + ((text.codePointAt(start) as number) > 0xffff ? 2 : 1);
		}

		const end = afterSpace > start ? afterSpace : graphemeCut(text, start, pos);
		chunks.push(text.slice(start, end));
		start = end;
	}

	return chunks;
}

/**
 * Plan `text` as `draft/multiline` batches.
 *
 * Every line feed starts a new line; a paragraph longer than the line budget
 * (`MAX_LINE_BYTES - prefixBytes`, never more than one message's `max-bytes`)
 * is split into {@link CONCAT_TAG} chunks.
 * The lines are then packed into batches under the server's `max-lines` and
 * `max-bytes` — which count the message bodies (`bodyOverhead` is what each
 * body carries beyond its text, i.e. the `\x01ACTION …\x01` framing) plus one
 * byte per joining line feed. Each batch is one message, so a text too big
 * for one batch arrives as consecutive messages.
 *
 * Trailing blank lines are dropped: they are invisible, and the draft forbids
 * a message that is nothing but blank lines (which then plans as no batch at
 * all). Blank lines inside the message are kept — those are content.
 * `\r` and NUL cannot go on the wire and become spaces.
 *
 * Throws `RangeError` when the prefix leaves no room for text at all.
 */
export function planMultiline(
	text: string,
	prefixBytes: number,
	limits: MultilineLimits,
	bodyOverhead = 0
): MultilinePlan {
	// A line must fit the frame *and* the whole message must fit `max-bytes`:
	// a chunk larger than the latter could never be sent at all.
	const budget = Math.min(MAX_LINE_BYTES - prefixBytes, limits.maxBytes - bodyOverhead);

	if (budget <= 0) {
		throw new RangeError(
			t("multiline.noRoom", {prefix: prefixBytes, maxBytes: limits.maxBytes})
		);
	}

	const paragraphs = text
		.replace(/\r\n/g, "\n")
		.replace(/[\r\0]/g, " ")
		.split("\n");

	while (paragraphs.length > 0 && paragraphs[paragraphs.length - 1] === "") {
		paragraphs.pop();
	}

	const lines: MultilineLine[] = [];

	for (const paragraph of paragraphs) {
		if (utf8ByteLength(paragraph) <= budget) {
			lines.push({text: paragraph, concat: false});
			continue;
		}

		for (const [i, chunk] of splitConcat(paragraph, budget).entries()) {
			lines.push({text: chunk, concat: i > 0});
		}
	}

	const plan: MultilinePlan = [];
	let batch: MultilineLine[] = [];
	let bytes = 0;

	for (const line of lines) {
		const size = utf8ByteLength(line.text) + bodyOverhead;
		const feed = batch.length > 0 && !line.concat ? 1 : 0;

		if (
			batch.length > 0 &&
			(batch.length >= limits.maxLines || bytes + feed + size > limits.maxBytes)
		) {
			// Only the first batch can get here blank (its leading blank
			// lines): those are dropped rather than sent alone.
			if (batch.some((held) => held.text !== "")) {
				plan.push(batch);
			}

			batch = [];
			bytes = 0;
		}

		if (batch.length === 0 && line.text === "" && plan.length > 0) {
			// No batch may be blank throughout (the draft forbids sending one,
			// and the server's FAIL would drop the rest of the message): blank
			// lines where a later batch would start are left out, the gap
			// between two batches shows anyway.
			continue;
		}

		if (batch.length === 0) {
			// The first line of a batch starts a message: it continues nothing.
			// (A single line over `max-bytes` goes out anyway — the server's
			// FAIL is a better answer than dropping the message here.)
			batch.push({text: line.text, concat: false});
			bytes = size;
		} else {
			batch.push(line);
			bytes += feed + size;
		}
	}

	if (batch.length > 0) {
		plan.push(batch);
	}

	return plan;
}

/** The text one planned batch stands for, joined as a receiver joins it. */
function joinPlan(batch: MultilineLine[]): string {
	return batch.map((line, i) => (i > 0 && !line.concat ? `\n${line.text}` : line.text)).join("");
}

// -------------------------------------------------------------- the pacer

/**
 * How long a batch on the wire waits for the server's verdict.
 *
 * With `echo-message` the batch comes back when it is delivered, so this is
 * only a safety net for an echo that never arrives. Without it a delivered
 * batch says nothing at all, and silence for a settle period is the only
 * "it went through" there is.
 */
export const MULTILINE_VERDICT_MS = 30000;
/** @see {@link MULTILINE_VERDICT_MS} — the same wait, without `echo-message`. */
export const MULTILINE_SETTLE_MS = 1500;
/**
 * Longest cooldown a message is held for rather than reported as failed.
 * nefarious2's batch meter has a 360 s window, so its named wait can run to
 * minutes, and the meter's guide says to keep the batch through it.
 */
export const MULTILINE_MAX_COOLDOWN_MS = 600000;
/** A cooldown at least this long is said in the channel. */
export const MULTILINE_SAY_COOLDOWN_S = 10;

/**
 * The server charges a cooldown for every multiline batch it delivers and
 * *drops the opener* of a batch begun inside that window while still
 * delivering that batch's lines as standalone messages (so they duplicate,
 * and blank ones draw `ERR_NOTEXTTOSEND`, and the closer draws
 * `FAIL BATCH NO_ACTIVE_BATCH`). The echo of the previous batch comes back
 * long before its cooldown ends, so pacing the next batch on the echo alone
 * is not enough: {@link batchCooldownMs} waits out the cooldown too. (The
 * batch meter that replaces this cooldown refuses a batch whole instead; the
 * two cannot be told apart on the wire, so the pacing stays.)
 *
 * The formula is `nefarious2`'s `multiline_apply_cooldown` (`ircd/m_batch.c`)
 * read verbatim: `(MULTILINE_COOLDOWN_BASE + total_bytes/128) * discount/100`
 * seconds, where `total_bytes` is each line's body plus one byte per newline
 * joining a non-continued line to the one before it, and `discount` is the
 * `MULTILINE_COOLDOWN_DISCOUNT` feature — 0-100, default 50. Since the
 * discount is at most 100, the *undiscounted* figure is an upper bound on the
 * cooldown for any server with that cooldown, whatever its discount; a second
 * of margin covers the whole-second rounding on the server's side. It bounds
 * nothing under the meter, whose wait depends on the debt of the last few
 * minutes: there the pacing only spaces batches out, and the meter's own
 * `MULTILINE_COOLDOWN <seconds>` is what is waited for.
 */
const MULTILINE_COOLDOWN_BASE_S = 2;
/** `MULTILINE_COOLDOWN_BYTES_PER_SEC` in `ircd/m_batch.c`. */
const MULTILINE_COOLDOWN_BYTES_PER_SEC = 128;
/** Margin on the estimated cooldown, for the server's whole-second rounding. */
const MULTILINE_PACE_MARGIN_MS = 1000;

/** A safe upper bound (ms) on the old per-batch cooldown after delivering `batch`. */
export function batchCooldownMs(batch: {lines: MultilineLine[]; action: boolean}): number {
	// `total_bytes` exactly as the server counts it (m_batch.c L850): each
	// line's body, plus one byte for the newline joining a non-continued line
	// to the one before it. An action's body carries its `\x01ACTION …\x01`.
	let bytes = 0;

	batch.lines.forEach((line, i) => {
		const body = utf8ByteLength(line.text) + (batch.action ? ACTION_PREFIX.length + 1 : 0);
		const feed = i > 0 && !line.concat ? 1 : 0;
		bytes += body + feed;
	});

	return (
		Math.ceil((MULTILINE_COOLDOWN_BASE_S + bytes / MULTILINE_COOLDOWN_BYTES_PER_SEC) * 1000) +
		MULTILINE_PACE_MARGIN_MS
	);
}

/** A planned batch, and everything needed to put it on the wire again. */
interface SentBatch {
	target: string;
	command: "PRIVMSG" | "NOTICE";
	lines: MultilineLine[];
	tags: ClientTags;
	action: boolean;
	/** Its local echo has been shown already (no `echo-message`). */
	shown: boolean;
	/**
	 * `labeled-response` label on the opener of the attempt on the wire: a
	 * fresh one each time the batch goes out, so an answer to an earlier
	 * attempt is not taken for this one's. The server answers a labelled
	 * opener exactly once under it (the echo, a `FAIL`, an error numeric, or
	 * an `ACK`), which is the batch's verdict; it also settles
	 * {@link pending}.
	 */
	label?: string;
	/** The copy shown while the server has not taken it (with `echo-message`). */
	pending?: PendingMessage;
	/** The batch reference it last went out under. */
	ref?: string;
	/** Shared by the batches of one typed message, dropped together on a failure. */
	message: object;
}

/**
 * A plain message typed while a batch is still queued. It goes out the
 * moment no batch is ahead of it, so the server sees the user's messages in
 * the order they were typed.
 */
interface HeldMessage {
	/** Put the message on the wire; false when the transport is gone. */
	send: () => boolean;
	/** Its pending copies, shown when it was typed and armed by `send`. */
	pending: PendingMessage[];
}

/**
 * One batch at a time, per client.
 *
 * nefarious2 charges a cooldown for every multiline batch it delivers —
 * `(2 + bytes/128) x MULTILINE_COOLDOWN_DISCOUNT` seconds, so at least one
 * even for a short one — and answers a batch opened inside that window with
 * `FAIL BATCH MULTILINE_COOLDOWN <seconds>`, dropping it whole
 * (`ircd/m_batch.c`). A plan of several batches put on the wire in one flush
 * would therefore lose everything after the first, and so would a second
 * message typed a moment after the first.
 *
 * So a batch goes out only once the one before it has been answered, and a
 * cooldown puts it back at the front of the queue for the seconds the server
 * named: the message is late, never lost.
 */
interface MultilineQueue {
	/** On the wire, waiting for the server's verdict. */
	inFlight: SentBatch | null;
	/**
	 * Planned and not sent yet, in order: batches, and the plain messages
	 * typed after one of them ({@link holdBehindBatches}).
	 */
	waiting: (SentBatch | HeldMessage)[];
	/** Verdict timer for {@link inFlight}. */
	verdict: ReturnType<typeof setTimeout> | null;
	/** Cooldown re-send timer (a `MULTILINE_COOLDOWN` FAIL); nothing goes out while it runs. */
	retry: ReturnType<typeof setTimeout> | null;
	/**
	 * Proactive pacing timer: after a delivered batch, the next one waits out
	 * that batch's server-side cooldown ({@link batchCooldownMs}) so its opener
	 * is never dropped mid-cooldown. Nothing goes out while it runs.
	 */
	pace: ReturnType<typeof setTimeout> | null;
}

function isHeld(entry: SentBatch | HeldMessage): entry is HeldMessage {
	return "send" in entry;
}

const queues = new WeakMap<IrcClient, MultilineQueue>();

function queueOf(client: IrcClient): MultilineQueue {
	let queue = queues.get(client);

	if (!queue) {
		queue = {inFlight: null, waiting: [], verdict: null, retry: null, pace: null};
		queues.set(client, queue);
	}

	return queue;
}

/**
 * Queue `plan` and start it: one `BATCH +<ref> draft/multiline <target>` per
 * inner array, its lines tagged `batch` (and {@link CONCAT_TAG}), then
 * `BATCH -<ref>`. `openerTags` are the client-only tags every batch carries
 * (a reply reference applies to each of them); `firstOpenerTags` are the ones
 * only the first batch may carry (an edit replaces *one* message, so
 * a plan that needs several batches must not claim to replace it several
 * times). The draft requires those tags on the opener and forbids any tag but
 * `batch`/`concat` on the lines. An action is framed per line, which is what
 * nefarious2 relays verbatim and what a client without the cap sees as one
 * action per line.
 *
 * Only the first batch goes out now; the rest follow as the server answers
 * for the one before them (see {@link MultilineQueue}). Without
 * `echo-message` each batch is fed back through the handlers as one joined
 * message, as the single-line path does.
 */
export function sendMultiline(
	client: IrcClient,
	target: string,
	command: "PRIVMSG" | "NOTICE",
	plan: MultilinePlan,
	openerTags: ClientTags,
	action: boolean,
	firstOpenerTags: ClientTags = {}
): void {
	const queue = queueOf(client);
	// With `echo-message` every batch shows as a pending copy from the
	// start — the ones queued behind the first included, since to the user
	// they are one message — and is armed when it goes out (transmit).
	const echo = client.caps.hasCapability("echo-message");
	const chan = echo ? client.findChannel(splitStatusTarget(client, target).target) : undefined;
	const type =
		command === "NOTICE"
			? MessageType.NOTICE
			: action
			? MessageType.ACTION
			: MessageType.MESSAGE;

	const message = {};

	for (const [index, lines] of plan.entries()) {
		const tags = index === 0 ? {...firstOpenerTags, ...openerTags} : openerTags;
		const batch: SentBatch = {
			message,
			target,
			command,
			lines,
			tags,
			action,
			shown: false,
			label: pendingLabel(client),
		};

		if (chan) {
			batch.pending = showPending(
				client,
				chan,
				{
					type,
					text: joinPlan(lines),
					label: batch.label,
					replyTo: tags[REPLY_TAG],
					editOf: editTagOf((name) => tags[name]),
					statusmsgGroup: splitStatusTarget(client, target).group,
					...languageFieldsOf((name) => tags[name]),
				},
				{arm: false}
			);
		}

		queue.waiting.push(batch);
	}

	pump(client);
}

/**
 * True while a batch is queued, or on the wire with no answer yet: a plain
 * message sent now could overtake it (one the server sends back with
 * `MULTILINE_COOLDOWN` is sent again, after whatever went out meanwhile).
 */
export function batchesWaiting(client: IrcClient): boolean {
	const queue = queueOf(client);
	return queue.waiting.length > 0 || queue.inFlight !== null;
}

/**
 * Queue a plain message behind the batches waiting to go out. Its lines need
 * no cooldown of their own: once the batch ahead of it has been answered, the
 * server has taken it, so they follow at once.
 */
export function holdBehindBatches(
	client: IrcClient,
	send: () => boolean,
	pending: PendingMessage[]
): void {
	queueOf(client).waiting.push({send, pending});
	pump(client);
}

/**
 * Put what may go now on the wire: the next batch once the one before it has
 * been answered and its cooldown is over, and every plain message with no
 * batch ahead of it, queued or unanswered.
 */
function pump(client: IrcClient): void {
	const queue = queueOf(client);

	for (;;) {
		const next = queue.waiting[0];

		if (!next || queue.inFlight || (!isHeld(next) && (queue.retry || queue.pace))) {
			return;
		}

		queue.waiting.shift();

		if (!(isHeld(next) ? next.send() : transmit(client, next))) {
			// A write failed: the transport is gone, or (it is still open) a
			// line would not go. What was queued is reported, the entry that
			// failed first, rather than lost without a word; on a close the
			// copies are already down and nothing is said twice.
			const reason = t("pending.writeFailed");

			for (const pending of isHeld(next)
				? next.pending
				: next.pending
				? [next.pending]
				: []) {
				failPending(client, pending, reason);
			}

			resetMultiline(client, reason);
			return;
		}
	}
}

/** Write one batch out and start waiting for the server's answer. */
function transmit(client: IrcClient, batch: SentBatch): boolean {
	const queue = queueOf(client);

	// A re-sent batch takes a fresh label, so an answer to its earlier
	// attempt is not taken for this one's. A first attempt keeps the label
	// its copy has carried since it was queued: a copy without one could
	// be settled by an unlabelled echo of the same text before it ever went.
	if (batch.ref !== undefined) {
		batch.label = pendingLabel(client);

		if (batch.pending) {
			batch.pending.label = batch.label;
		}
	}

	const ref = client.nextBatchRef();
	batch.ref = ref;

	const opener = formatLine({
		tags: batch.label ? {...batch.tags, label: batch.label} : batch.tags,
		command: "BATCH",
		params: [`+${ref}`, MULTILINE_CAP, batch.target],
	});

	if (!client.send(opener)) {
		return false;
	}

	for (const line of batch.lines) {
		const lineTags: ClientTags = {batch: ref};

		if (line.concat) {
			lineTags[CONCAT_TAG] = "";
		}

		const body = batch.action ? `${ACTION_PREFIX}${line.text}\x01` : line.text;

		// Left open on a failed write: a `BATCH -` would have the server
		// deliver the lines it has as the whole message. Open, the server
		// fails it on the next line we write, or times it out.
		if (!client.send(trailingLine(batch.command, [batch.target, body], lineTags))) {
			return false;
		}
	}

	if (!client.send(formatLine({command: "BATCH", params: [`-${ref}`]}))) {
		return false;
	}

	const echo = client.caps.hasCapability("echo-message");

	queue.inFlight = batch;

	if (batch.label !== undefined) {
		// The server answers a labelled opener exactly once: wait for that,
		// as long as the copy waits for it. Silence then is not delivery.
		// The rest of the message is dropped rather than sent behind a
		// batch that may have been refused, and the copy says it was not
		// acknowledged (the server was lagging, or the answer was lost).
		queue.verdict = setTimeout(() => {
			queue.verdict = null;
			queue.inFlight = null;

			// Said once, with what was not acknowledged: the copies come
			// down with it, and without `echo-message` (no copies) the
			// message would otherwise show as sent.
			multilineNotSent(
				client,
				batch.target,
				t("pending.noAcknowledgement"),
				dropMessage(client, batch)
			);
		}, PENDING_TIMEOUT_MS);
	} else {
		// With an echo the echo is the verdict, and the timer only a safety
		// net. Without either, silence for a settle period is the only "it
		// went through" there is. Either way, treat the batch as delivered
		// and pace what comes after it.
		queue.verdict = setTimeout(
			() => {
				queue.verdict = null;
				queue.inFlight = null;
				paceAfter(client, batch);
				pump(client);
			},
			echo ? MULTILINE_VERDICT_MS : MULTILINE_SETTLE_MS
		);
	}

	if (batch.pending) {
		armPending(client, batch.pending); // (again, for a re-sent batch)
	}

	// A re-sent batch has been on screen since its first attempt.
	if (!echo && !batch.shown) {
		batch.shown = true;

		const text = joinPlan(batch.lines);
		const body = batch.action ? `${ACTION_PREFIX}${text}\x01` : text;

		// Tagged with our account as the server would (`account-tag`), so the
		// edit rule sees it on our own line (channel.ts isEditAuthor).
		const tags = new Map(Object.entries(batch.tags));

		if (client.account) {
			tags.set("account", client.account);
		}

		client.handleMessage({
			tags,
			source: {name: client.nick, user: client.ident, host: client.host || "localhost"},
			command: batch.command,
			params: [batch.target, body],
			// Not a line that could have been received (the text has line
			// feeds in it); it exists for diagnostics.
			raw: `${batch.command} ${batch.target} :${body}`,
		});
	}

	return true;
}

/** Take the batch off the wire; the caller decides what becomes of it. */
function settle(client: IrcClient): SentBatch | null {
	const queue = queueOf(client);
	const batch = queue.inFlight;

	if (queue.verdict) {
		clearTimeout(queue.verdict);
	}

	queue.verdict = null;
	queue.inFlight = null;

	return batch;
}

/** What `batch` says, as {@link joinMultiline} joins its echo. */
function sentText(batch: SentBatch): string {
	const text = joinPlan(batch.lines);
	return batch.action ? `${ACTION_PREFIX}${text}\x01` : text;
}

/**
 * Our own batch came back, so the server took it: the next one may go out.
 * Called from {@link multilineBatch} for a live echo of ours — a nested batch
 * is history, not an echo — with the `label` on its opener and what it says.
 */
export function multilineAccepted(
	client: IrcClient,
	label: string | undefined,
	echo: JoinedMultiline
): void {
	const inFlight = queueOf(client).inFlight;

	// The rule a single line's copy settles by (pending.ts settleEcho): a
	// label on both sides decides, and otherwise the echo is ours only when
	// it says what ours said, where. A batch of the same account's on another
	// device says something else, and taking it for ours would release the
	// queue before the server has decided on ours.
	if (!inFlight) {
		return;
	}

	const ours =
		label !== undefined && inFlight.label !== undefined
			? label === inFlight.label
			: echo.command === inFlight.command &&
			  client.casefold(echo.target) === client.casefold(inFlight.target) &&
			  echo.text === sentText(inFlight);

	if (!ours) {
		return;
	}

	const batch = settle(client);

	if (batch) {
		paceAfter(client, batch);
	}

	// A plain message held behind the batch goes now; the next batch waits
	// out the cooldown.
	pump(client);
}

/**
 * Hold whatever goes out next — the next batch of this message, or the first
 * batch of a message sent moments later — for `batch`'s server-side cooldown,
 * timed from its *delivery* (this is called from the echo, or the verdict
 * timeout that stands in for it). The gate outlives the queue, so the cooldown
 * a delivered batch leaves behind is not walked into by the next message; and
 * timing it from delivery, not from the send, is what keeps it right once the
 * server throttles and delivers a batch long after we sent it.
 */
function paceAfter(client: IrcClient, batch: SentBatch): void {
	const queue = queueOf(client);

	if (queue.pace) {
		clearTimeout(queue.pace);
	}

	queue.pace = setTimeout(() => {
		queue.pace = null;
		pump(client);
	}, batchCooldownMs(batch));
}

/**
 * A reply under `label` that is not a refusal (an `ACK`, or a `WARN` such as
 * `MULTILINE_FALLBACK`): when the label is our batch's on the wire, the
 * server took the batch, so the next one may go out. Returns whether it was.
 */
export function multilineAnswered(client: IrcClient, label: string): boolean {
	const inFlight = queueOf(client).inFlight;

	if (!inFlight || inFlight.label === undefined || inFlight.label !== label) {
		return false;
	}

	settle(client);
	paceAfter(client, inFlight);
	pump(client);
	return true;
}

/**
 * An error numeric under `label` (`404` on a moderated channel or a ban,
 * `401`, the target limit, …): the server refuses a batch it cannot send
 * the way it refuses a single line, once, under the opener's label. When
 * that is our batch on the wire it was not delivered, and the rest of its
 * message would be refused in turn, so the message is dropped and said
 * once, with its text. Returns whether it was ours.
 */
export function multilineRefused(client: IrcClient, label: string, reason: string): boolean {
	const inFlight = queueOf(client).inFlight;

	if (!inFlight || inFlight.label === undefined || inFlight.label !== label) {
		return false;
	}

	const {target, text} = multilineRejected(client);
	multilineNotSent(client, target ?? inFlight.target, reason, text ?? "");
	return true;
}

/**
 * Say once, in `target`'s window, that a multi-line message was not sent:
 * `reason` a short cause, `text` what it said.
 */
export function multilineNotSent(
	client: IrcClient,
	target: string,
	reason: string,
	text: string
): void {
	const chan = client.findChannel(splitStatusTarget(client, target).target) ?? client.lobby;

	client.pushMessage(chan, {
		type: MessageType.ERROR,
		text: t("pending.notSent", {reason, text}),
	});
}

/**
 * Whether a `FAIL BATCH MULTILINE_*` concerns our batch on the wire. A label
 * on both sides decides: a late failure for an earlier batch, which the
 * verdict timer already took for delivered, must not drop or hold the one
 * out now. Without one there is nothing to tell them apart by (the codes
 * name no reference), and the batch on the wire is the likeliest.
 */
export function multilineFailIsOurs(client: IrcClient, label: string | undefined): boolean {
	const inFlight = queueOf(client).inFlight;

	if (!inFlight) {
		return false;
	}

	return label === undefined || inFlight.label === undefined || label === inFlight.label;
}

/**
 * The target of our batch on the wire when a `FAIL BATCH` (`TIMEOUT`,
 * `RATE_LIMIT_EXCEEDED`, …) names it: by its opener's label, or without a
 * label by its reference among the context parameters.
 */
export function ownBatchTarget(
	client: IrcClient,
	label: string | undefined,
	context: string[]
): string | undefined {
	const inFlight = queueOf(client).inFlight;

	if (!inFlight) {
		return undefined;
	}

	const ours =
		label !== undefined
			? label === inFlight.label
			: inFlight.ref !== undefined && context.includes(inFlight.ref);

	return ours ? inFlight.target : undefined;
}

/**
 * `FAIL BATCH MULTILINE_COOLDOWN <seconds>`: the server refused the batch
 * whole. Put it back at the front of the queue and send it again once the
 * named wait is over.
 *
 * The batch's target, to tell the user; undefined when nothing is on the wire
 * or the wait is too long — then the failure is reported like any other.
 */
export function multilineCooldown(client: IrcClient, seconds: number): string | undefined {
	const queue = queueOf(client);

	// Too long to hold: left on the wire for the caller's
	// {@link multilineRejected} to drop, once (dropping it here as well would
	// send the next message and have that call drop it instead).
	if (!queue.inFlight || seconds * 1000 > MULTILINE_MAX_COOLDOWN_MS) {
		return undefined;
	}

	// This batch was not delivered, so its estimated cooldown does not apply;
	// the server's named wait replaces it.
	if (queue.pace) {
		clearTimeout(queue.pace);
		queue.pace = null;
	}

	const batch = settle(client);

	if (!batch) {
		return undefined;
	}

	// The copy's wait for the server starts again when the batch goes out:
	// a cooldown can outlast it, and the batch would be reported not sent
	// while it is still waiting its turn.
	if (batch.pending) {
		disarmPending(batch.pending);
	}

	queue.waiting.unshift(batch);
	// The server counts in whole seconds, so the one it names has already
	// partly elapsed: a second of margin saves a wasted round trip.
	queue.retry = setTimeout(() => {
		queue.retry = null;
		pump(client);
	}, (Math.max(seconds, 0) + 1) * 1000);

	return batch.target;
}

/**
 * Any other `FAIL BATCH` for our batch on the wire: it was dropped for a
 * reason waiting will not mend, so the rest of its message goes with it
 * rather than arriving on its own with the middle missing. A FAIL with no
 * batch of ours on the wire (a late one, or during a cooldown's wait)
 * touches nothing.
 */
export function multilineRejected(
	client: IrcClient,
	{holdMs = 0}: {holdMs?: number} = {}
): {target: string | undefined; text: string | undefined} {
	const queue = queueOf(client);
	const batch = settle(client);

	if (!batch) {
		return {target: undefined, text: undefined};
	}

	// A refusal that is about how often we open batches, not about this one
	// (`RATE_LIMIT_EXCEEDED`): the next message's batch would be refused the
	// same way, so nothing batched goes until the window has passed.
	if (holdMs > 0) {
		if (queue.retry) {
			clearTimeout(queue.retry);
		}

		queue.retry = setTimeout(() => {
			queue.retry = null;
			pump(client);
		}, holdMs);
	}

	return {target: batch.target, text: dropMessage(client, batch)};
}

/**
 * Drop `failed` (already off the wire) and the rest of its message's batches;
 * other messages, batched or plain, stay queued in order and go on. Their
 * copies come down without a word: the caller reports the message once,
 * with the text returned here (what the dropped batches said), so what was
 * typed is not lost from sight.
 */
function dropMessage(client: IrcClient, failed: SentBatch): string {
	const queue = queueOf(client);
	const dropped = queue.waiting.filter(
		(entry): entry is SentBatch => !isHeld(entry) && entry.message === failed.message
	);

	queue.waiting = queue.waiting.filter((entry) => !dropped.includes(entry as SentBatch));

	for (const batch of [failed, ...dropped]) {
		if (batch.pending) {
			settlePending(client, batch.pending);
		}
	}

	pump(client);
	return [failed, ...dropped].map((batch) => joinPlan(batch.lines)).join("\n");
}

/**
 * Drop everything queued and on the wire: the transport closed, and the
 * pending copies come down without a word of their own (`IrcClient` has
 * already reported them); or, with `reason`, a write failed, and each copy
 * still up is reported with it.
 */
export function resetMultiline(client: IrcClient, reason?: string): void {
	const queue = queueOf(client);

	if (queue.verdict) {
		clearTimeout(queue.verdict);
	}

	if (queue.retry) {
		clearTimeout(queue.retry);
	}

	if (queue.pace) {
		clearTimeout(queue.pace);
	}

	for (const entry of [queue.inFlight, ...queue.waiting]) {
		if (!entry) {
			continue;
		}

		// With a reason (a write failed on a transport that may still be
		// open), each copy says it was not sent; without one (the close),
		// they were reported already.
		for (const pending of isHeld(entry)
			? entry.pending
			: entry.pending
			? [entry.pending]
			: []) {
			if (reason === undefined) {
				settlePending(client, pending);
			} else {
				failPending(client, pending, reason);
			}
		}
	}

	queue.verdict = null;
	queue.retry = null;
	queue.pace = null;
	queue.inFlight = null;
	queue.waiting.length = 0;
}
