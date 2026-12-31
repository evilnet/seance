import type {PushSubscriptionRow} from "./push";
import type {
	LineChange,
	SearchAttrs,
	SearchContextDirection,
	SearchHit,
	SearchStatus,
} from "./search";
import {InboxEntry} from "./mention";
import {ChanState, SharedChan} from "./chan";
import {
	ServicesConfig,
	SharedBouncerNetwork,
	SharedNetwork,
	SharedNetworkPresence,
	SharedNetworkChan,
	SharedNetworkMode,
	SharedPresenceMode,
	SharedServerOptions,
} from "./network";
import {SharedMsg, LinkPreview, TypingState} from "./msg";
import type {WhoisProfileAnswer} from "./whois";
import {SharedUser} from "./user";
import {SharedChangelogData} from "./changelog";
import {SharedConfiguration, LockedSharedConfiguration} from "./config";
import {SharedOperState, SnoticeInfo} from "./oper";
import {BanChange, BanChangeOutcome, SharedBanList} from "./ban-list";
import {SharedChannelList} from "./channel-list";

/** How a SASL login failed (client/js/irc/client.ts `saslFailed`). */
export type SaslFailure = "server" | "unavailable" | "unexplained" | "refused";

type Session = {
	current: boolean;
	active: number;
	lastUse: number;
	ip: string;
	agent: string;
	token: string;
};

/** One row of a `PERSISTENCE LIST` reply (draft/persistence): the account's
 * bouncer session as the server sees it. There is one session per account. */
type PushSession = {
	sessid: string;
	/** `ACTIVE` (a live connection holds it) or `HELD` (kept while away). */
	state: string;
	nick: string;
	channels: string[];
	info: string;
};

type EventHandler<T> = (data: T) => void;
type NoPayloadEventHandler = EventHandler<void>;

interface ServerToClientEvents {
	"auth:start": (serverHash: number) => void;
	"auth:failed": NoPayloadEventHandler;
	"auth:success": NoPayloadEventHandler;

	"upload:auth": (token: string) => void;

	changelog: EventHandler<SharedChangelogData>;
	"changelog:newversion": NoPayloadEventHandler;

	"channel:state": EventHandler<{chan: number; state: ChanState}>;

	"change-password": EventHandler<{success: boolean; error?: any}>;

	commands: EventHandler<string[]>;

	configuration: EventHandler<SharedConfiguration | LockedSharedConfiguration>;

	"push:issubscribed": EventHandler<boolean>;
	"push:unregister": NoPayloadEventHandler;

	"sessions:list": EventHandler<Session[]>;

	"setting:new": EventHandler<{name: string; value: any}>;
	"setting:all": EventHandler<{[key: string]: any}>;

	"history:clear": EventHandler<{target: number}>;

	"mute:changed": EventHandler<{target: number; status: boolean}>;

	names: EventHandler<{id: number; users: SharedUser[]}>;

	network: EventHandler<{network: SharedNetwork}>;
	"network:options": EventHandler<{network: string; serverOptions: SharedServerOptions}>;
	"network:presence": EventHandler<{network: string; presence: SharedNetworkPresence}>;
	"network:presence-shared": EventHandler<{
		network: string;
		mode: SharedNetworkMode;
		at: number;
	}>;
	"mode:shared": EventHandler<{network: string; mode: "online" | "auto" | "away"; at: number}>;
	/** The account's settings sync pointer was read or changed (`IrcClient.syncPointer`). */
	"sync:pointer": EventHandler<{network: string}>;
	/** Another device removed the shared do-not-disturb entry while this one wanted it. */
	"dnd:cleared": EventHandler<{network: string}>;
	"network:status": EventHandler<{
		network: string;
		connected: boolean;
		connecting: boolean;
		secure: boolean;
		/** Epoch ms of the next automatic dial, only while waiting for a retry. */
		retryAt?: number;
		/** That wait is the server's connection throttle, not the backoff. */
		retryReason?: "throttled" | "offline";
	}>;
	/**
	 * A connect was dropped before it registered, for a reason the user has
	 * to read (a refused SASL login the deploy insists on). The report is in
	 * the lobby; the view follows it there. `sasl` says a SASL login was what
	 * failed, and how (client.ts `SaslFailureCause`): a deploy with a sign-in
	 * panel shows the refusal there instead.
	 */
	"network:aborted": EventHandler<{network: string; reason: string; sasl?: SaslFailure}>;
	"network:info": EventHandler<{uuid: string; services?: ServicesConfig}>;
	"network:name": EventHandler<{uuid: string; name: string}>;

	nick: EventHandler<{network: string; nick: string}>;

	open: (id: number) => void;

	markread: EventHandler<{chan: number; firstUnread: number; unread: number; highlight: number}>;
	/** The answer to a `markread` emit that carried an `id` (the service worker's relay): `ok` once the server answered with the target's marker (any time: it clamps one past its clock to its own now) (or the network lacks `draft/read-marker`, where nothing better can be done anywhere), not ok when the network is not connected, the connection closed first, or no echo came within `timeoutMs`. Exactly one per id. */
	"markread:sent": EventHandler<{network: string; id: number; ok: boolean}>;

	part: EventHandler<{chan: number}>;

	"sign-out": NoPayloadEventHandler;

	"sync_sort:networks": EventHandler<{order: SharedNetwork["uuid"][]}>;
	"sync_sort:channels": EventHandler<{
		network: SharedNetwork["uuid"];
		order: SharedChan["id"][];
	}>;

	topic: EventHandler<{chan: number; topic: string}>;

	users: EventHandler<{chan: number}>;

	more: EventHandler<{
		chan: number;
		messages: SharedMsg[];
		totalMessages: number;
		/** Whether older history remains (the server's end tag / page fullness). */
		moreAvailable?: boolean;
		/**
		 * Whether this device may hold older lines of the channel
		 * (irc/conversationStore.ts): they can be asked for without a
		 * connection. Absent: no change.
		 */
		device?: boolean;
	}>;

	/** The answer to `search:request`: always one, whatever happened. */
	"search:results": EventHandler<{
		network: string;
		requestId: number;
		status: SearchStatus;
		error?: string;
		hits: SearchHit[];
	}>;
	/** The answer to the client's `search:context`: oldest first. */
	"search:context": EventHandler<{
		network: string;
		requestId: number;
		status: SearchStatus;
		error?: string;
		messages: SharedMsg[];
		/** The server says this side of history has ended (`draft/chathistory-end`). */
		end?: boolean;
		changes?: LineChange[];
		/** The msgids of the page's first and last lines, rows or not: where the next page starts. */
		edges?: {first?: string; last?: string};
	}>;

	/** A line changed, loaded or not: all a past view hears (see bus-contract §1.2). */
	"msg:changed": EventHandler<{chan: number} & LineChange>;

	/** The parent of a reply that is not loaded, for its quote; never a row of the channel. */
	"reply:parent": EventHandler<{chan: number; msgid: string; nick: string; text: string}>;

	"msg:preview": EventHandler<{id: number; chan: number; preview: LinkPreview}>;
	/** A `+draft/react` / `+draft/unreact` TAGMSG resolved to the message it targets. */
	"msg:react": EventHandler<{
		chan: number;
		id: number;
		text: string;
		nick: string;
		remove: boolean;
	}>;
	/** A REDACT resolved to the loaded message it targets. */
	"msg:redact": EventHandler<{chan: number; id: number; by: string; reason?: string; time: Date}>;
	/**
	 * Lines may be missing before message `id` (`gap` true), or no longer are:
	 * the divider above it is shown or taken away (see bus-contract §1.4).
	 */
	"msg:gap": EventHandler<{chan: number; id: number; gap: boolean}>;
	/** Message `id` (already delivered via `msg`) replaces message `replaces`. */
	"msg:edit": EventHandler<{chan: number; id: number; replaces: number}>;
	/**
	 * Message `id`, shown as an edit of a line not loaded yet, is not one:
	 * that line came, and someone else wrote it. It stands as a line of its own.
	 */
	"msg:unedit": EventHandler<{chan: number; id: number}>;
	/**
	 * The pending copy `id` (delivered via `msg` with `pending: true`) is
	 * settled: drop it. The echo, or the error line, that settles it
	 * follows as its own `msg`.
	 */
	"msg:settled": EventHandler<{chan: number; id: number}>;
	/** Someone else's `+typing` TAGMSG in a loaded channel/query (never our own). */
	typing: EventHandler<{chan: number; nick: string; state: TypingState}>;

	/** Web Push (draft/webpush): one dispatch per network at registration. `vapid` is the server's public key, or undefined when it cannot push (cap not negotiated or no key advertised). `sasl` is true when this connection logged in via SASL (903 seen). `manage`: the account's subscriptions can be listed and removed (irc/pushList.ts). Consumed by `client/js/webpush.ts` (re-register + the subscribe prompt). */
	"webpush:available": EventHandler<{
		network: string;
		vapid: string | undefined;
		sasl: boolean;
		manage: boolean;
	}>;
	/** The answer to `webpush:list:ask`; no `subscriptions` when they could not be read. */
	"webpush:list": EventHandler<{network: string; subscriptions?: PushSubscriptionRow[]}>;
	/** The answer to `webpush:list:remove`. */
	"webpush:list:removed": EventHandler<{network: string; id: string; ok: boolean}>;
	/** The server acknowledged (`ok: true`) or refused (`FAIL WEBPUSH`, `ok: false` + `code`/`reason`) a `WEBPUSH REGISTER|UNREGISTER`. */
	"webpush:state": EventHandler<{
		network: string;
		action: string;
		endpoint: string;
		ok: boolean;
		code?: string;
		reason?: string;
	}>;
	/** Being an oper on `network` changed: level, privileges, snomask, features (irc/oper.ts). */
	"oper:state": EventHandler<{network: string; state: SharedOperState}>;
	/**
	 * A bouncer's networks, whole, each time its control connection's list
	 * changes (irc/bouncer.ts). `editable`: the connection can send labeled
	 * requests, so the bouncer panel may add, change and delete them.
	 */
	"bouncer:networks": EventHandler<{
		network: string;
		networks: SharedBouncerNetwork[];
		editable: boolean;
	}>;
	/** The bouncer's verdict on a `bouncer:request` with the same `id`. */
	"bouncer:replied": EventHandler<{
		network: string;
		id: string;
		ok: boolean;
		netid?: string;
		error?: string;
	}>;
	/**
	 * The answer to an `oper:request`: every line of the labeled reply, raw,
	 * in order. `outcome` says how it ended (`batch`, `lines`, `ack`,
	 * `timeout`, `closed`).
	 */
	"oper:reply": EventHandler<{network: string; id: string; lines: string[]; outcome: string}>;
	/** The notice log of `network` (oldest first), for the oper panel's Notices tab. */
	"oper:notices": EventHandler<{
		network: string;
		entries: {
			time: number;
			type: "snotice" | "wallops" | "snoop" | "audit";
			text: string;
			from?: string;
			snotice: SnoticeInfo;
		}[];
	}>;
	/**
	 * The answer to a `services:check` (irc/services.ts `checkServices`):
	 * each configured bot, whether it is online and whether it looks like
	 * the package; `failure` when none could be asked.
	 */
	"services:checked": EventHandler<{
		network: string;
		id: string;
		results: {
			role: "oper" | "account" | "channel";
			bot: string;
			online: boolean;
			looksLikeX3: boolean;
			trusted: boolean;
		}[];
		failure?: "closed" | "timeout";
	}>;
	/**
	 * The oper service's verdict on a `services:ban`: `ok` or `refused` with
	 * its words in `text`, `timeout` when it never answered, `closed` when
	 * the network is down.
	 */
	"services:banned": EventHandler<{
		network: string;
		id: string;
		outcome: "ok" | "refused" | "timeout" | "closed";
		text?: string;
	}>;
	/** One `PushSession` per `PERSISTENCE LIST` row, dispatched when the list closes (Settings → session panel). */
	"persistence:sessions": EventHandler<{sessions: PushSession[]}>;
	"msg:special": EventHandler<{chan: number; data?: Record<string, any>}>;
	/** A network's channel list as the client holds it (irc/channelList.ts): on every change of its status, every PROGRESS_EVERY rows, and when the MOTD's featured channels are known. */
	"channel:list": EventHandler<{network: string; list: SharedChannelList}>;
	/** The user profile's quiet WHOIS (`whois:profile:ask`), never printed in a window. */
	"whois:profile": EventHandler<WhoisProfileAnswer>;
	/** What the profile knows of `nick` (every nick on the network when absent) no longer holds: it quit, changed nick or the socket closed. */
	"whois:profile:stale": EventHandler<{network: string; nick?: string}>;
	"channel:bans": EventHandler<{network: string; list: SharedBanList; open: boolean}>;
	"channel:bans:changed": EventHandler<{
		network: string;
		id: string;
		outcome: BanChangeOutcome;
		text?: string;
	}>;
	msg: EventHandler<{
		msg: SharedMsg;
		chan: number;
		highlight?: number;
		unread?: number;
		/**
		 * History catch-up replay: show the message (highlight included)
		 * but do not notify or play a sound.
		 */
		replay?: boolean;
		/**
		 * A catch-up line placed among rows already shown, by its server
		 * time (irc/history.ts `placeByTime`): its id lies between its
		 * neighbours', and a line of ours never moves `firstUnread` back.
		 */
		placed?: boolean;
		/**
		 * A placed line that counts as unread: if it lies under the store's
		 * marker, the marker goes back to the row before it.
		 */
		counted?: boolean;
	}>;
	/**
	 * Unread mentions for the inbox (docs/projects/inbox.md): a live or
	 * catch-up highlight that counted as unread, or the highlights past the
	 * read marker in a history page.
	 */
	"inbox:add": EventHandler<{entries: InboxEntry[]}>;
	/** `target` on network `network` (uuid) is read up to `time` (ISO 8601). */
	"inbox:read": EventHandler<{network: string; target: string; time: string}>;
	/**
	 * The message `msgid` in `target` on network `network` was deleted, or replaced by
	 * an edit from `by` (whom the inbox checks against the entry's sender),
	 * whether or not it is loaded.
	 */
	"inbox:drop": EventHandler<{
		network: string;
		target: string;
		msgid: string;
		by?: {nick?: string; account?: string};
	}>;

	init: EventHandler<{active: number; networks: SharedNetwork[]; token?: string}>;

	quit: EventHandler<{network: string}>;

	error: (error: any) => void;

	connecting: NoPayloadEventHandler;

	join: EventHandler<{
		shouldOpen: boolean;
		index: number;
		network: string;
		chan: SharedNetworkChan;
	}>;
}

type AuthPerformData =
	| Record<string, never> // funny way of saying an empty object
	| {user: string; password: string}
	| {
			user: string;
			token: string;
			lastMessage: number;
			openChannel: number | null;
			hasConfig: boolean;
	  };

interface ClientToServerEvents {
	"auth:perform": EventHandler<AuthPerformData>;

	changelog: NoPayloadEventHandler;

	"change-password": EventHandler<{
		old_password: string;
		new_password: string;
		verify_password: string;
	}>;

	open: (channelId: number) => void;

	names: EventHandler<{target: number}>;

	input: EventHandler<{
		target: number;
		text: string;
		/** msgid to reply to: plain text / `/me` get `+reply` (and `+draft/reply`). */
		reply?: string;
		/** msgid of our own message to replace: REDACT (channels) + resend with the edit tags. */
		edit?: string;
		/** The language the text is in (the composer's translation target): `+draft/language`. */
		language?: string;
		/** The composer machine-translated it: `+evilnet.github.io/machine-translated`. */
		machineTranslated?: boolean;
	}>;
	/** Send `text` to a target named by network uuid + channel/nick — the
	 * form a notification can use after the page (and its channel ids) is
	 * gone: the service worker's relayed reply and the queued outbox. Returns
	 * nothing; the bus handler drops it when that network is not connected,
	 * so callers check `network.status.connected` first. */
	send: EventHandler<{network: string; target: string; text: string; replyTo?: string}>;
	/** A notification's Mark read relayed by the service worker (and the outbox it drains): the account's read marker for `target` on `network` at `time` (ISO 8601, the notification's newest message). Sent as `MARKREAD` when the network is connected and negotiated `draft/read-marker`; otherwise dropped, so callers check `network.status.connected` first. With an `id` (the relay) it is sent even when this device's own marker is already there, and answered once by `markread:sent`: ok only once the server answers with the target's marker, within `timeoutMs`. */
	markread: EventHandler<{
		network: string;
		target: string;
		time: string;
		id?: number;
		timeoutMs?: number;
	}>;
	"msg:react": EventHandler<{target: number; msgid: string; text: string; remove?: boolean}>;
	"msg:redact": EventHandler<{target: number; msgid: string; reason?: string}>;
	/** The user's own input activity; the IRC layer throttles and sends `+typing` TAGMSGs. */
	typing: EventHandler<{target: number; state: TypingState}>;

	/** Web Push (draft/webpush): register the browser's push subscription with one network's server (docs/projects/push-subscription.md). */
	"webpush:register": EventHandler<{
		network: string;
		endpoint: string;
		keys: {p256dh: string; auth: string};
		/** The connect-time renewal of a stored subscription: nobody is waiting, so it waits for room in the fake-lag budget. */
		renewal?: boolean;
	}>;
	"webpush:unregister": EventHandler<{network: string; endpoint: string}>;
	/** Ask for every push subscription of the account, any device's; answered by `webpush:list`. */
	"webpush:list:ask": EventHandler<{network: string}>;
	/** Remove one of them by the server's id; answered by `webpush:list:removed`. */
	"webpush:list:remove": EventHandler<{network: string; id: string}>;
	/** Account metadata write for webpush settings (payload tier; the mute list is irc/pushMute.ts's). An empty value deletes the key. */
	"webpush:metadata": EventHandler<{network: string; key: string; value: string}>;
	/** Ask the server for the account's bouncer session(s) (`PERSISTENCE LIST`); the reply arrives as `persistence:sessions`. The network is optional — any connected client sees the same session. */
	"persistence:sessions:list": EventHandler<{network?: string}>;
	/** Ask a network for its channel list (one `LIST`, the whole answer, kept on the device); refused while one is under way or the server's delay runs. `args` are the server's own LIST arguments (`/list >10`). */
	"channel:list:ask": EventHandler<{network: string; args?: string[]}>;
	/** The user profile opened: WHOIS the nick quietly (a WHOWAS if it is offline), reusing an answer under a minute old unless `fresh`; answered by `whois:profile`. */
	"whois:profile:ask": EventHandler<{network: string; nick: string; fresh?: boolean}>;
	"channel:bans:ask": EventHandler<{network: string; channel: string}>;
	"channel:bans:change": EventHandler<{network: string; id: string; change: BanChange}>;
	/** End the current device's bouncer session (`PERSISTENCE DETACH`): the hold preference clears and the session is destroyed. */
	"persistence:sessions:logout": EventHandler<{network?: string}>;

	/**
	 * Oper tools (irc/oper.ts, irc/request.ts): send `line` to `network`
	 * labeled and answer with `oper:reply` carrying the same `id`.
	 * `untagged` names numerics the server sends without the label
	 * (evilnet/nefarious2#120), `end` the numerics that end an unbatched
	 * answer.
	 */
	"oper:request": EventHandler<{
		network: string;
		id: string;
		line: string;
		untagged?: string[];
		end?: string[];
	}>;
	/** Set the server notice mask (decimal; 0 turns +s off) and remember it for the next oper-up. */
	"oper:snomask": EventHandler<{network: string; mask: number}>;
	/** Ask again for privileges, snomask and features; answered by `oper:state`. */
	"oper:refresh": EventHandler<{network: string}>;
	/** Ask for the notice log; answered by `oper:notices`. */
	"oper:notices:get": EventHandler<{network: string}>;
	/** WHOIS the services bots named in `services` (the edit form's liveness check); answered by `services:checked`. */
	"services:check": EventHandler<{network: string; id: string; services: ServicesConfig}>;
	/** Add, change or delete one of a bouncer's networks (irc/bouncer.ts); answered by `bouncer:replied`. */
	"bouncer:request": EventHandler<{
		network: string;
		id: string;
		subcommand: "ADDNETWORK" | "CHANGENETWORK" | "DELNETWORK";
		netid?: string;
		attrs?: Record<string, string>;
	}>;
	/** Ask the oper service for a G-line or shun (irc/services.ts); answered by `services:banned`. */
	"services:ban": EventHandler<{
		network: string;
		id: string;
		type: "gline" | "shun";
		mask: string;
		seconds: number;
		reason: string;
	}>;

	"upload:auth": NoPayloadEventHandler;
	"upload:ping": (token: string) => void;

	"mute:change": EventHandler<{target: number; setMutedTo: boolean}>;

	"push:register": EventHandler<PushSubscriptionJSON>;
	"push:unregister": NoPayloadEventHandler;

	"setting:get": NoPayloadEventHandler;
	"setting:set": EventHandler<{name: string; value: any}>;

	"sessions:get": NoPayloadEventHandler;

	"sort:networks": EventHandler<{order: SharedNetwork["uuid"][]}>;
	"sort:channels": EventHandler<{
		network: SharedNetwork["uuid"];
		order: SharedChan["id"][];
	}>;

	more: EventHandler<{target: number; lastId: number; condensed: boolean}>;
	"search:request": EventHandler<{network: string; requestId: number; attrs: SearchAttrs}>;
	"search:context": EventHandler<{
		network: string;
		requestId: number;
		target: string;
		direction: SearchContextDirection;
		msgid: string;
		limit: number;
	}>;
	/** Taken to an older message: `chan` is not read until released (see bus-contract § 2). */
	"read:hold": EventHandler<{chan: number; held: boolean}>;
	/** A quote on screen names a message that is not loaded (see bus-contract §1.4). */
	"reply:parent": EventHandler<{chan: number; msgid: string}>;
	/** The UI dropped these messages from a channel's buffer (see bus-contract § 2). */
	"history:trim": EventHandler<{target: number; ids: number[]}>;

	/** Load the lines missing before message `id` of a channel (see bus-contract § 2). */
	"history:fill": EventHandler<{target: number; id: number}>;

	"msg:preview:toggle": EventHandler<{
		target: number;
		messageIds?: number[];
		msgId?: number;
		shown?: boolean | null;
		link?: string;
	}>;

	"network:get": (uuid: string) => void;
	// TODO typing
	"network:edit": (data: Record<string, any>) => void;
	"network:presence-mode": (data: {network: string; mode: SharedNetworkMode}) => void;
	"network:new": (data: Record<string, any>) => void;

	"sign-out": (token?: string) => void;

	/** The user cleared a channel's or query's history (client/js/history.ts, see bus-contract § 2): the IRC layer forgets what was shown, zeroes the counters and drops the lines kept on this device. */
	"history:clear": EventHandler<{target: number}>;
}
