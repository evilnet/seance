/**
 * METADATA lines and replies (draft/metadata-2). The account's push mute list
 * (`draft/webpush/mute`) and the shared presence values (`seance/presence`,
 * `seance/mode`, irc/presenceShare.ts) are read into the client
 * (irc/pushMute.ts: shared do not disturb). The replies for the keys this client writes itself — the
 * mute list and the webpush payload tier (webpush.ts) — stay silent; a reply
 * for any other key (a user's own `/metadata`) is shown as it always was,
 * through `unhandled`. METADATA lines for other keys stay silent. The
 * `avatar` key is anyone's and public (irc/avatars.ts): its values go to
 * the avatar registry, and the replies to the GETs and SETs this client
 * sends for it are kept quiet.
 *
 * Only our own entry counts, and a line only proves it is ours when it
 * names our nick. One under another nick that says `private` may be
 * another device of the account, but nothing in it says whose key it is:
 * taken, an oper's view of a member or a server that sends it wider would
 * hand us another user's value (their settings file, mute list, closed
 * queries). So it only makes us ask the server for our own (`METADATA *
 * GET`), whose 761 names our nick; a public value under another nick is
 * someone else's and is left alone.
 */
import type {Handler} from "../types";
import type {BatchHandler} from "./batch";
import {sharedBurstRead} from "../presence";
import {MUTE_KEY, onMuteValue} from "../pushMute";
import {MODE_KEY, PRESENCE_KEY, onGlobalModeValue, onPresenceValue} from "../presenceShare";
import {CLOSED_KEY, onClosedValue} from "../closedQueries";
import {AVATAR_KEY, onAvatarReply, onAvatarSubAnswered, onAvatarValue} from "../avatars";
import {SYNC_KEY} from "../../sync/file";
// index.ts imports this module too; `unhandled` is only called at run time.
import {unhandled} from "./index";

/** The webpush payload tier (webpush.ts writes it through `webpush:metadata`). */
export const PAYLOAD_KEY = "draft/webpush/payload";

const OWN_KEYS = new Set([MUTE_KEY, PAYLOAD_KEY, PRESENCE_KEY, MODE_KEY, CLOSED_KEY, SYNC_KEY]);

/** The shared keys this client reads (irc/presenceShare.ts). A Map: the key
 * is the server's, and a plain object answers `constructor` or `__proto__`. */
const SHARED = new Map<string, (client: Parameters<Handler>[0], value: string) => void>([
	[PRESENCE_KEY, onPresenceValue],
	[MODE_KEY, onGlobalModeValue],
]);

const ownKey = (key: string | undefined) => key !== undefined && OWN_KEYS.has(key);

/** A key this client reads and writes itself (its FAILs are not news, standard-replies.ts). */
export const isOwnMetadataKey = ownKey;

/** The keys whose notifications this client reads (the payload tier's are not news). */
const NOTIFIED_KEYS = new Set([MUTE_KEY, PRESENCE_KEY, MODE_KEY, CLOSED_KEY, SYNC_KEY]);

/**
 * Whether a notification for one of {@link NOTIFIED_KEYS} is ours to take:
 * only under our nick. A `private` one under another nick is a hint that
 * the account's value changed, so our own is read again instead.
 */
function ours(client: Parameters<Handler>[0], target: string, key: string, visibility: string) {
	if (client.isSelf(target)) {
		return true;
	}

	if (visibility === "private") {
		client.rereadOwnMetadata(key);
	}

	return false;
}

// METADATA <target> <key> <visibility> [:<value>]
const metadata: Handler = (client, msg) => {
	// Anyone's avatar (irc/avatars.ts): a public key, so only a public value counts.
	if (msg.params[1] === AVATAR_KEY && msg.params[2] !== "private") {
		onAvatarValue(client, msg.params[0] ?? "", msg.params[3] ?? "");
		return;
	}

	const target = msg.params[0] ?? "";
	const key = msg.params[1] ?? "";
	const value = msg.params[3] ?? "";

	if (!NOTIFIED_KEYS.has(key) || !ours(client, target, key, msg.params[2] ?? "")) {
		return;
	}

	if (key === MUTE_KEY) {
		onMuteValue(client, value);
	}

	SHARED.get(key)?.(client, value);

	// The closed queries (irc/closedQueries.ts): a notification is adopted
	// but is not this connection's read.
	if (key === CLOSED_KEY) {
		onClosedValue(client, value, false);
	}

	// The settings sync pointer (sync/file.ts): the file it names is
	// merged into this device's settings, so another user's would be too.
	if (key === SYNC_KEY) {
		client.onSyncPointer(value);
	}
};

// 761 <me> <target> <key> <visibility> :<value>: our own GET (`*` expands to our
// nick) — never another user's value an oper asked for, private or not.
const keyValue: Handler = (client, msg) => {
	if (msg.params[2] === AVATAR_KEY) {
		const target = msg.params[1] ?? "";
		const value = msg.params[3] === "private" ? undefined : msg.params[4] ?? "";

		// Shown: the user asked (`/metadata`); another device's answer about
		// our own avatar is kept quiet in irc/avatars.ts.
		if (!onAvatarReply(client, target, value)) {
			unhandled(client, msg);
		}

		return;
	}

	if (!ownKey(msg.params[2])) {
		unhandled(client, msg);
		return;
	}

	if (msg.params[2] === MUTE_KEY && client.isSelf(msg.params[1] ?? "")) {
		onMuteValue(client, msg.params[4] ?? "");
	}

	// Our own payload tier, still public from before it was written private:
	// a public key is in everyone's WHOIS of us. Same value, private.
	if (
		client.profile.privateMetadata &&
		client.caps.hasCapability("draft/metadata-2") &&
		msg.params[2] === PAYLOAD_KEY &&
		client.isSelf(msg.params[1] ?? "") &&
		msg.params[3] !== "private" &&
		msg.params[4]
	) {
		// Only where the server can say private: elsewhere the reply would
		// never say so, and this would write again on every read.
		client.send(`METADATA * SET ${PAYLOAD_KEY} private :${msg.params[4]}`);
	}

	const onShared = SHARED.get(msg.params[2] ?? "");

	if (onShared && client.isSelf(msg.params[1] ?? "")) {
		onShared(client, msg.params[4] ?? "");
	}

	if (msg.params[2] === CLOSED_KEY && client.isSelf(msg.params[1] ?? "")) {
		onClosedValue(client, msg.params[4] ?? "", true);
	}

	if (msg.params[2] === SYNC_KEY && client.isSelf(msg.params[1] ?? "")) {
		client.onSyncPointer(msg.params[4] ?? "");
	}
};

// 766 <me> <target> <key> :key not set
const keyNotSet: Handler = (client, msg) => {
	if (msg.params[2] === AVATAR_KEY) {
		const target = msg.params[1] ?? "";

		if (!onAvatarReply(client, target, "")) {
			unhandled(client, msg);
		}

		return;
	}

	if (!ownKey(msg.params[2])) {
		unhandled(client, msg);
		return;
	}

	if (msg.params[2] === MUTE_KEY && client.isSelf(msg.params[1] ?? "")) {
		onMuteValue(client, "");
	}

	const onShared = SHARED.get(msg.params[2] ?? "");

	if (onShared && client.isSelf(msg.params[1] ?? "")) {
		onShared(client, "");
	}

	if (msg.params[2] === CLOSED_KEY && client.isSelf(msg.params[1] ?? "")) {
		onClosedValue(client, "", true);
	}

	if (msg.params[2] === SYNC_KEY && client.isSelf(msg.params[1] ?? "")) {
		client.onSyncPointer("");
	}
};

// 770 <me> <key> [<key> ...]: silent when every key it names is ours (the
// avatar key's answers a SUB of ours, not one the user typed).
const subOk: Handler = (client, msg) => {
	const keys = msg.params
		.slice(1)
		.flatMap((p) => p.split(" "))
		.filter(Boolean);
	const typed = keys.includes(AVATAR_KEY) && onAvatarSubAnswered(client);

	if (typed || keys.length === 0 || !keys.every((key) => ownKey(key) || key === AVATAR_KEY)) {
		unhandled(client, msg);
	}
};

// 762 <me> :end of metadata. It names no key, so it cannot tell whose GET
// it ends; it adds nothing to the 761/766 lines shown before it.
const endOfMetadata: Handler = () => undefined;

/**
 * `BATCH +ref metadata <me>` right after 001: the subscribed keys the
 * account has set, sent to a connection that subscribed before `CAP END`
 * (nefarious2, client.ts finalLines). Its lines go through the handlers
 * above; once it closes, presence.ts's shareUnread hold ends. A key it did
 * not carry is *not* read as unset: the burst can come from a stale copy
 * (measured: one without `draft/webpush/mute` while do not disturb was on),
 * so writing, and an entry gone, wait for the 10 s GET. Any other metadata
 * batch (the GET's answer names no target) is just unwrapped.
 */
export const metadataBatch: BatchHandler = (client, batch) => {
	for (const msg of batch.messages) {
		client.handleMessage(msg);
	}

	if (client.isSelf(batch.params[0] ?? "")) {
		sharedBurstRead(client);
	}
};

export default {
	METADATA: metadata,
	"761": keyValue,
	"762": endOfMetadata,
	"766": keyNotSet,
	"770": subOk,
	// 771 <me> <key> [<key> ...]: the UNSUB of the avatar key (Settings → Account).
	"771": subOk,
};
