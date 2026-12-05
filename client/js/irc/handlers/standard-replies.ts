/**
 * Standard replies (`standard-replies` cap): `FAIL|WARN|NOTE <command> <code> [context...] :<description>`.
 *
 * `FAIL REDACT <code> [<target> [<msgid>]] :text` gets a friendly message in
 * the channel the context names (or the active window) and aborts an edit
 * waiting on that msgid (bus-contract §1.4). `FAIL BATCH MULTILINE_* …` says
 * a multi-line message was dropped whole (../multiline.ts) — except
 * `MULTILINE_COOLDOWN`, which is the server pacing us: the batch goes out
 * again when the cooldown is over, and a long wait is said in the channel.
 * Any other `FAIL BATCH` while ours is out drops it the same way. `WARN BATCH
 * MULTILINE_FALLBACK` — one per multi-line message — is silent, and so is
 * `FAIL PERSISTENCE` about the catch-up cursor (../persistence.ts), and
 * `FAIL CHATHISTORY INVALID_TARGET` answering a history request of ours (the
 * server may not let us read that target: ../history.ts).
 * `FAIL WEBPUSH <code> <command> [<endpoint>] :text` becomes `webpush:state`
 * (../webpush.ts); everything else is shown raw.
 */

import {t, tCount} from "../../i18n/core";
import {MessageType} from "../../../../shared/types/msg";
import {bindFailed} from "../bouncer";
import {targetsFailed} from "../catchup";
import {chatHistoryFailed} from "../history";
import {searchContextFailed, searchFailed} from "../historysearch";
import {
	MULTILINE_SAY_COOLDOWN_S,
	multilineAnswered,
	multilineCooldown,
	multilineFailIsOurs,
	multilineRefused,
	multilineRejected,
	ownBatchTarget,
} from "../multiline";
import {failPendingLabel} from "../pending";
import {inRestorationWindow, noteRestorationActivity, persistenceFailed} from "../persistence";
import {isOwnMetadataKey} from "./metadata";
import {splitStatusTarget} from "./privmsg";
import {SYNC_KEY} from "../../sync/file";
import {onAvatarFail} from "../avatars";
import type {Handler} from "../types";
import type {IrcClient} from "../client";
import type {IrcMessage} from "../message";

/** nefarious2 `m_redact.c` codes → what to tell the user. The table holds
 * resolvers, not key strings, so every t() call keeps its key as a plain
 * literal (the pot ↔ call-site scanner only sees direct calls). */
const REDACT_ERRORS: Record<string, () => string> = {
	DISABLED: () => t("sr.redactDisabled"),
	INVALID_TARGET: () => t("sr.redactInvalidTarget"),
	REDACT_FORBIDDEN: () => t("sr.redactForbidden"),
	UNKNOWN_MSGID: () => t("sr.redactUnknownMsgid"),
	REDACT_WINDOW_EXPIRED: () => t("sr.redactWindowExpired"),
};

function redactFailed(client: IrcClient, msg: IrcMessage): void {
	const [, code = "", ...rest] = msg.params;
	const description = rest.length > 0 ? rest[rest.length - 1] : "";
	const [target, msgid] = rest.slice(0, -1);
	const say = REDACT_ERRORS[code.toUpperCase()];
	// A code we do not know is shown as the server's own description (or
	// the raw code) — that part is verbatim, only the known codes are ours.
	const why = say !== undefined ? say() : description || code;
	const edit = msgid ? client.rejectEdit(msgid) : undefined;
	const chan = edit ?? (target ? client.findChannel(target) : undefined) ?? client.lobby;

	const text = edit ? t("sr.redactEditPrefix", {why}) : t("sr.redactPrefix", {why});

	client.pushMessage(
		chan,
		{
			type: MessageType.ERROR,
			time: client.timeOf(msg),
			text,
			showInActive: chan === client.lobby,
		},
		true
	);
}

/**
 * `FAIL BATCH MULTILINE_… :text` (the draft's § Errors): the server threw the
 * whole `draft/multiline` batch away, so the message was not sent at all.
 * `MULTILINE_MAX_BYTES`/`MULTILINE_MAX_LINES` carry the limit as their
 * context, `MULTILINE_INVALID_TARGET` carries `<batch-target>
 * <provided-target>`, `MULTILINE_INVALID` carries nothing. Seance plans its
 * batches under the limits the capability advertised, so none of these should
 * ever arrive — but a dropped message the user watched themselves type has to
 * be reported where they typed it: the channel a context names, else the
 * active window.
 */
/**
 * nefarious2's window for `RATE_LIMIT_EXCEEDED` (`BATCH_RATE_LIMIT`: so many
 * batch openings a minute per connection).
 */
const BATCH_RATE_WINDOW_MS = 60_000;

function multilineWhy(msg: IrcMessage): string {
	const [, code = "", ...rest] = msg.params;
	const description = rest.length > 0 ? rest[rest.length - 1] : "";
	// A limit is all digits, so it is never mistaken for a target.
	const limit = rest.slice(0, -1).find((param) => /^\d+$/.test(param));
	let why: string;

	switch (code.toUpperCase()) {
		case "MULTILINE_MAX_BYTES":
			why =
				limit !== undefined
					? t("sr.multiline.maxBytesLimit", {limit})
					: t("sr.multiline.maxBytes");
			break;

		case "MULTILINE_MAX_LINES":
			why =
				limit !== undefined
					? t("sr.multiline.maxLinesLimit", {limit})
					: t("sr.multiline.maxLines");
			break;

		case "MULTILINE_INVALID_TARGET":
			why = t("sr.multiline.invalidTarget");
			break;

		default:
			why = description || t("sr.multiline.rejected");
	}

	return why;
}

function multilineFailed(client: IrcClient, msg: IrcMessage, target?: string, text?: string): void {
	const why = multilineWhy(msg);
	const context = msg.params.slice(2, -1);
	const chan =
		(target !== undefined
			? client.findChannel(splitStatusTarget(client, target).target)
			: undefined) ??
		context
			.filter((param) => !/^\d+$/.test(param))
			.map((param) => client.findChannel(param))
			.find((found) => found !== undefined) ??
		client.lobby;

	client.pushMessage(
		chan,
		{
			type: MessageType.ERROR,
			time: client.timeOf(msg),
			text: text
				? t("sr.multilineNotSentText", {why, text})
				: t("sr.multilineNotSent", {why}),
			showInActive: chan === client.lobby,
		},
		true
	);
}

/** Say when a held batch will go, so a late message is not taken for a lost one. */
function cooldownSaid(client: IrcClient, msg: IrcMessage, target: string, seconds: number): void {
	const chan = client.findChannel(splitStatusTarget(client, target).target) ?? client.lobby;

	client.pushMessage(
		chan,
		{
			time: client.timeOf(msg),
			text: tCount("sr.multilineCooldown", seconds),
			showInActive: chan === client.lobby,
		},
		true
	);
}

/**
 * `FAIL WEBPUSH <code> <command> [<endpoint>] :<text>` (draft/webpush § Errors,
 * plus nefarious2's non-spec `ACCOUNT_REQUIRED` which omits the endpoint).
 * Reported as `webpush:state` with `ok: false`; the subscription UI owns the
 * message, so nothing lands in the timeline.
 */
function webpushFailed(client: IrcClient, msg: IrcMessage): void {
	const [, code = "", context = "", ...rest] = msg.params;
	const description = rest.length > 0 ? rest[rest.length - 1] : "";
	// The spec shape carries the endpoint between the subcommand and the
	// text; nefarious2's ACCOUNT_REQUIRED drops it and the text comes first.
	const endpoint = rest.length > 1 ? rest[0] : "";

	client.dispatch("webpush:state", {
		network: client.uuid,
		action: context.toUpperCase(),
		endpoint,
		ok: false,
		code: code.toUpperCase(),
		reason: description,
	});
}

/** METADATA failures nefarious2 sends without naming the key (m_metadata.c). */
const UNNAMED_METADATA_FAILS = new Set(["RATE_LIMITED", "VALUE_INVALID", "INTERNAL_ERROR"]);

/** The wait a `MULTILINE_COOLDOWN` names, in whole seconds; undefined when it names none. */
function cooldownSeconds(rest: string[]): number | undefined {
	const seconds = rest.slice(0, -1).find((param) => /^\d+$/.test(param));

	return seconds === undefined ? undefined : Number(seconds);
}

function reply(kind: "FAIL" | "WARN" | "NOTE"): Handler {
	return (client, msg) => {
		const [command = "*", code = "", ...rest] = msg.params;

		if (kind === "FAIL" && command.toUpperCase() === "SEARCH") {
			searchFailed(client, msg); // the search window says so
			return;
		}

		if (kind === "FAIL" && command.toUpperCase() === "CHATHISTORY") {
			if (searchContextFailed(client, msg)) {
				return; // the search window's
			}

			if (targetsFailed(client, msg)) {
				return; // our TARGETS: the catch-up goes in JOIN order (catchup.ts)
			}

			// Answers the pending request; a refusal of one is routine and
			// unshown (history.ts), any other failure is still shown below.
			if (chatHistoryFailed(client, msg)) {
				return;
			}
		}

		if (kind === "FAIL" && bindFailed(client, msg)) {
			return; // our network was deleted on the bouncer (../bouncer.ts)
		}

		if (kind === "FAIL" && command.toUpperCase() === "REDACT") {
			redactFailed(client, msg);
			return;
		}

		if (kind === "FAIL" && command.toUpperCase() === "WEBPUSH") {
			webpushFailed(client, msg);
			return;
		}

		if (kind === "FAIL" && command.toUpperCase() === "TOKEN") {
			// draft/authtoken: an upload waiting on `TOKEN GENERATE` reports
			// the failure itself (the uploader's error line); a FAIL nobody
			// asked for is shown like any other.
			const description = rest.length > 0 ? rest[rest.length - 1] : "";

			if (client.authtoken.fail(code.toUpperCase(), description)) {
				return;
			}
		}

		if (
			kind === "FAIL" &&
			command.toUpperCase() === "BATCH" &&
			code.toUpperCase().startsWith("MULTILINE_")
		) {
			// A cooldown is the server pacing us, not something the user can
			// act on: the batch is re-sent when it expires and the message
			// arrives late rather than not at all. Only when it cannot be
			// re-sent does this become a failure worth reporting.
			//
			// One that is not for our batch on the wire (by label) answers an
			// earlier batch: reported, and the one out now is left alone.
			if (!multilineFailIsOurs(client, msg.tags.get("label"))) {
				multilineFailed(client, msg);
				return;
			}

			if (code.toUpperCase() === "MULTILINE_COOLDOWN") {
				// No wait named: nothing to time a retry by, so it is a failure.
				const seconds = cooldownSeconds(rest);
				const target =
					seconds === undefined ? undefined : multilineCooldown(client, seconds);

				if (seconds !== undefined && target !== undefined) {
					if (seconds >= MULTILINE_SAY_COOLDOWN_S) {
						cooldownSaid(client, msg, target, seconds);
					}

					return;
				}
			}

			// Reported once, in the batch's channel, with what was not sent.
			const dropped = multilineRejected(client);
			multilineFailed(client, msg, dropped.target, dropped.text);
			return;
		}

		const ownBatch =
			kind === "FAIL" && command.toUpperCase() === "BATCH"
				? ownBatchTarget(client, msg.tags.get("label"), rest.slice(0, -1))
				: undefined;

		if (ownBatch !== undefined) {
			// Our batch failed with a code of its own (TIMEOUT,
			// RATE_LIMIT_EXCEEDED, …): dropped whole, so say so now, where it
			// was sent, rather than let the verdict timer take it for delivered.
			// Not retried: a server without the batch meter delivers the lines
			// of a refused opening one by one, so sending the batch again would
			// say it twice, and nothing on the wire tells the two apart. After
			// RATE_LIMIT_EXCEEDED nothing batched goes for a minute (the
			// server's window), so the messages queued behind it are not
			// refused in turn.
			const dropped = multilineRejected(client, {
				holdMs: code.toUpperCase() === "RATE_LIMIT_EXCEEDED" ? BATCH_RATE_WINDOW_MS : 0,
			});
			multilineFailed(client, msg, ownBatch, dropped.text);
			return;
		}

		if (
			kind === "WARN" &&
			command.toUpperCase() === "BATCH" &&
			code.toUpperCase() === "MULTILINE_FALLBACK"
		) {
			// Under our batch's label, without `echo-message`, this warning
			// is the whole answer: the server took the batch.
			const label = msg.tags.get("label");

			if (label !== undefined) {
				multilineAnswered(client, label);
			}

			// nefarious2 warns once per multi-line message that some
			// recipient without the capability got a truncated copy. It is
			// not in the draft, it names nothing the sender can do about it,
			// and on a busy channel it is every message — so it is swallowed
			// (docs/projects/multiline-messages.md). Any *other* BATCH
			// warning, seen or unseen, is still shown.
			return;
		}

		if (
			kind === "FAIL" &&
			command.toUpperCase() === "PERSISTENCE" &&
			persistenceFailed(client, msg)
		) {
			return; // a refused / unknown catch-up cursor: nothing for the user
		}

		if (kind === "FAIL" && command.toUpperCase() === "METADATA" && onAvatarFail(client, msg)) {
			// The avatar's own (irc/avatars.ts): a refused SET goes to the
			// settings that asked, a GET for a user who left is nothing.
			return;
		}

		// A refused pointer SET, or a refused read of it after one: the
		// server kept what it had, so the pointer is read again (only while
		// one of ours is out). nefarious2 names no key in RATE_LIMITED,
		// VALUE_INVALID or INTERNAL_ERROR, so those count too.
		if (
			kind === "FAIL" &&
			command.toUpperCase() === "METADATA" &&
			(rest.slice(0, -1).includes(SYNC_KEY) || UNNAMED_METADATA_FAILS.has(code.toUpperCase()))
		) {
			client.onSyncPointerFail();
		}

		if (
			kind === "FAIL" &&
			command.toUpperCase() === "METADATA" &&
			rest.slice(0, -1).some((param) => isOwnMetadataKey(param))
		) {
			// A key this client keeps by itself (the push mute, the shared
			// presence): a server with draft/metadata-2 that does not take the
			// name refuses every SUB and GET on each connect. Nothing the user
			// asked for, and nothing written follows a read that failed. The
			// key is the first context parameter (KEY_INVALID, TOO_MANY_SUBS)
			// or follows the target (KEY_NO_PERMISSION, KEY_NOT_SET,
			// RATE_LIMITED); the last parameter is the description.
			return;
		}

		if (kind === "NOTE" && command.toUpperCase() === "BOUNCER") {
			// The bouncer talks to us while it reattaches us to a held
			// session; its channel-state burst follows. Keep the autojoin
			// waiting for that, and do not report the routine attach — on a
			// phone it would arrive on every switch back to the app.
			const routine = inRestorationWindow(client);
			noteRestorationActivity(client);

			if (code.toUpperCase() === "ALIAS_ATTACHED") {
				client.bouncerAlias = true;
			}

			if (routine && code.toUpperCase() === "ALIAS_ATTACHED") {
				return;
			}
		}

		const description = rest.length > 0 ? rest[rest.length - 1] : "";
		const label = msg.tags.get("label");

		// `labeled-response`: a FAIL that answers a message of ours (a
		// PRIVMSG / NOTICE refused) is reported with its text, where it was
		// typed, like a labelled numeric.
		if (kind === "FAIL" && label) {
			// The one answer to a multi-line batch of ours (a FAIL PRIVMSG,
			// say): refused, and the rest of its message with it, said once.
			if (multilineRefused(client, label, description || code)) {
				return;
			}

			if (failPendingLabel(client, label, description || code)) {
				return;
			}
		}

		// A WARN or NOTE under our batch's label is its answer too: the
		// server took the batch. Shown as ever.
		if (kind !== "FAIL" && label) {
			multilineAnswered(client, label);
		}

		const context = rest.slice(0, -1);
		const text = `${command === "*" ? "" : `${command}: `}${description}${
			context.length > 0 ? ` (${context.join(" ")})` : ""
		} [${kind} ${code}]`;

		client.pushMessage(
			client.lobby,
			{
				type: kind === "NOTE" ? undefined : MessageType.ERROR,
				time: client.timeOf(msg),
				text,
				showInActive: true,
			},
			true
		);
	};
}

export default {FAIL: reply("FAIL"), WARN: reply("WARN"), NOTE: reply("NOTE")};
