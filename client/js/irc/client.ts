/**
 * IrcClient — one IRC network, spoken directly to an IRCv3 server over a
 * WebSocket, feeding the Vue UI through the in-process event bus.
 *
 * It owns a {@link WsTransport}, a {@link CapNegotiator}, an {@link ISupport}
 * registry and the `SharedNetwork` model the UI is given (lobby, channels,
 * queries, users, topics). Inbound lines are parsed and dispatched to the
 * handlers in `./handlers/` (one file per command / numeric); typed input is
 * routed through the commands in `./commands/`. Both are registries so new
 * behaviour is added by dropping in a file, not by editing this class.
 *
 * Bus contract: docs/resources/bus-contract.md. Everything the UI needs to
 * react to is a `dispatch()`; the client never touches the store directly
 * (that keeps it usable under mocha, where there is no DOM).
 */

import socket, {EventBus} from "../socket";
import {t} from "../i18n/core";
import {collator} from "../i18n/collation";
import {accountRequired, brandingFeatures} from "../branding";
import {createHighlightTester} from "../highlight";
import {ChanState, ChanType} from "../../../shared/types/chan";
import {MessageType, SharedMsg, TypingState} from "../../../shared/types/msg";
import type {
	ServicesConfig,
	SharedNetwork,
	SharedNetworkPresence,
	SharedNetworkStatus,
	SharedServerOptions,
} from "../../../shared/types/network";
import type {
	PushSession,
	SaslFailure,
	ServerToClientEvents,
} from "../../../shared/types/socket-events";
import {
	BOUNCER_NETWORKS_CAP,
	BOUNCER_NOTIFY_CAP,
	bindLine,
	isBouncerControl,
	listNetworks,
	sameBouncerAccount,
	type BouncerAttrs,
	type BouncerNetwork,
} from "./bouncer";
import {
	CapNegotiator,
	parseCapList,
	SEANCE_CAPS,
	SOJU_WEBPUSH_CAP,
	webpushVapidOf,
	WEBPUSH_CAP,
} from "./caps";
import {casefold, namesEqual} from "./casemap";
import {
	Author,
	authorOf,
	Channel,
	isEditAuthor,
	MsgRef,
	SAID_TYPES,
	countsAsUnread,
} from "./channel";
import {ConversationStore, type ConvKind} from "./conversationStore";
import {commandNames, dispatchInput} from "./commands";
import {describeClose} from "./disconnect";
import {handlers, unhandled} from "./handlers";
import {scriptManager} from "./scripting/manager";
import {FILEHOST_SERVICE, TokenRequests, filehostUrlOf} from "./authtoken";
import {interceptBatchLine, resetBatches} from "./handlers/batch";
import {PAYLOAD_KEY} from "./handlers/metadata";
import {
	AVATAR_KEY,
	avatarSubKeys,
	avatarsClosed,
	avatarsMetadataRenewed,
	expectAvatarSub,
	avatarsWelcomed,
	onChannelOpened,
	syncAvatarsOfJoinedChannels,
	expectOwnAvatar,
} from "./avatars";
import {bindNetwork} from "../avatars/registry";
import {resetModeLists} from "./handlers/lists";
import {resetWho} from "./handlers/who";
import {collectWhois, resetWhois} from "./handlers/whois";
import type {WhoisData, WhoisProfileAnswer, WhoisProfileStatus} from "../../../shared/types/whois";
import {CLOSED_KEY, ClosedQueries, closedQueriesKept, encodeClosed} from "./closedQueries";
import {
	CONCAT_LINE_TAG_BYTES,
	MULTILINE_CAP,
	MultilineLimits,
	MultilinePlan,
	batchesWaiting,
	holdBehindBatches,
	parseMultilineValue,
	planMultiline,
	resetMultiline,
	sendMultiline,
} from "./multiline";
import {
	applyReadMarker,
	cancelMarkRead,
	countPageUnread,
	flushDeferredMarkRead,
	markReadAt,
	markReadConfirmed,
	markReadsClosed,
	markable,
	readNow,
	scheduleMarkRead,
} from "./handlers/markread";
import {entryFor} from "../helpers/inbox";
import type {InboxEntry} from "../../../shared/types/mention";
import {
	effectiveMode,
	type GlobalModeState,
	type NetworkMode,
	type PresenceMode,
} from "../helpers/dnd";
import {
	PresenceState,
	initialPresence,
	presenceClosed,
	presenceRegistered,
	registrationAwayLine,
	presenceSnapshot,
	setAttended,
	syncPresence,
} from "./presence";
import {abortHistory, GAP_IDS, noteZncLine, retryLostHistory} from "./history";
import {resetSearches} from "./historysearch";
import {globalUntil, MUTE_KEY, MUTE_READ_DELAY_MS, type PendingMute, releaseMute} from "./pushMute";
import {MODE_KEY, PRESENCE_KEY, syncShared, type Stamped} from "./presenceShare";
import {SYNC_KEY} from "../sync/file";
import {getMuteMemory, setMuteMemory, type MuteMemory} from "./muteMemory";
import {STAMP_EVERY_MS, lastInSync, mayHaveMissed, setInSync} from "./presenceSync";
import {getUserAway} from "./userAwayStore";
import {
	cancelCatchup,
	dropFromCatchup,
	enqueueCatchup,
	noteJoinsSent,
	enqueueMarkerFetch,
	releaseMarkers,
	prefetchCatchup,
	prioritiseCatchup,
	queueModes,
} from "./catchup";
import {
	attachCursorLine,
	awaitRestoration,
	beginSettling,
	cancelRestoration,
	persistenceEnableLine,
	PERSISTENCE_CAP,
	RESTORE_QUIET_MS,
	serverReplayCovers,
} from "./persistence";
import {IdAllocator, type IdBlock, sharedIds} from "./ids";
import {NoticeLog} from "./noticelog";
import {initialOper, OperState, operRegistered, resetOper} from "./oper";
import {detectProfile, type ServerProfile} from "./profiles";
import {canManagePush} from "./pushList";
import {canRequest, interceptRequestLine, request, resetRequests} from "./request";
import {noticeMessage} from "./snotice";
import {ISupport} from "./isupport";
import {languageFieldsOf} from "./langtag";
import {ChannelList} from "./channelList";
import {BanLists, takeBanList} from "./banList";
import {
	formatLine,
	IrcMessage,
	MAX_LINE_BYTES,
	parseLine,
	splitMessage,
	utf8ByteLength,
} from "./message";
import {
	armPending,
	LABEL_TAG_BYTES,
	PendingMessage,
	pendingLabel,
	resetPending,
	showPending,
} from "./pending";
import {splitStatusTarget} from "./handlers/privmsg";
import {mechanismOffered, SASL_TIMEOUT_MS, SaslAuth, SaslMechanism, SaslResult} from "./sasl";
import {
	applyDuration,
	clearExpired,
	getPolicy,
	parseStsValue,
	policyHost,
	refreshPolicy,
	type HeldPolicy,
	holdPolicy,
	StsUpgrade,
	stsHost,
	upgradeOptions,
} from "./sts";
import {shellSocketCtor, type SocketBridge, type UntrustedCertificate} from "./shellSocket";
import {
	channelOrder,
	get as getSavedNetwork,
	isSaved as isSavedNetwork,
	MAX_TRUSTED_CERTIFICATES,
	NetworkCursor,
	save as saveNetwork,
	setBouncerSettled,
	zncLogin,
	setCursor,
} from "./saved-networks";
import {effectiveServices} from "./known-networks";
import {noteServiceReply, resetServiceReplies} from "./services";
import {dropQuietLine, isRepeatedMissingBot} from "./quiet";
import {BackgroundQueue, FakeLagClock, type FakeLagModel} from "./fakelag";
import {forgetLogin, loginTrusted, trustLogin} from "./saslTrust";
import {tokenKeeper, tokenKeeperFor, type TokenAnswer} from "./oauth";

/** A token answer, or a sign-in for another account than the network's. */
type OAuthAnswer = TokenAnswer | {error: "account"};
import {
	FOREGROUND_PROBE_MS,
	KEPT_SESSION_PROBE_AGE_MS,
	KEPT_SESSION_PROBE_MS,
	isOffline,
	ReconnectOptions,
	RetryReason,
	TransportEvent,
	TransportOptions,
	WsTransport,
} from "./transport";
import type {ConnectOptions, InputOptions, IrcClientState, Transport} from "./types";
import {
	ClientTags,
	editTagOf,
	editTags,
	withoutLegacyEdit,
	REACT_TAG,
	REDACTION_CAP,
	REPLY_TAG,
	replyTags,
	tagPrefix,
	trailingLine,
	TYPING_INTERVAL_MS,
	TYPING_TAG,
	UNREACT_TAG,
} from "./wire";

/** How long after a refused read of the sync pointer it is asked again. */
const SYNC_REREAD_DELAY_MS = 30_000;

export interface HighlightKeywords {
	keywords: string[];
	exceptions: string[];
}

/** A message produced while replaying history (see {@link IrcClient.collectReplay}). */
export interface ReplayedMessage {
	chan: Channel;
	msg: SharedMsg;
}

/** What one {@link IrcClient.collectReplay} run produced. */
export interface ReplayCollection {
	messages: ReplayedMessage[];
	/**
	 * Work to do once the collected messages have ids and are shown: the
	 * `msg:react` / `msg:redact` / `msg:edit` dispatches that refer to them
	 * (see {@link IrcClient.afterReplay}).
	 */
	after: (() => void)[];
}

/** Options for {@link IrcClient.sendMessage}. */
export interface SendMessageOptions {
	notice?: boolean;
	action?: boolean;
	/** Client tags (`+name` keys, unescaped values) put on every chunk. */
	tags?: ClientTags;
	/** Client tags put on the first chunk only (the edit tags, `editTags`). */
	firstTags?: ClientTags;
}

/**
 * Outbound `+typing` throttle state for one target (see {@link IrcClient.typing}).
 * An entry exists only while a typing session is announced: it is created by
 * the first `active` put on the wire and dropped when `done` goes out, when
 * we send a message to the target, or when the connection closes.
 */
interface TypingEntry {
	/** The last state put on the wire (`active` or `paused`). */
	lastState?: TypingState;
	lastSentAt: number;
	/** Delivers `wanted` at `lastSentAt + TYPING_INTERVAL_MS`. */
	timer?: ReturnType<typeof setTimeout>;
	/** The transition waiting for the timer, replaced by later requests. */
	wanted?: TypingState;
}

/** An edit waiting for the server to confirm the REDACT of the old message. */
interface PendingEdit {
	chan: Channel;
	text: string;
	replyTo?: string;
	/** The replacement is an action (`/me`). */
	action: boolean;
	timer: ReturnType<typeof setTimeout>;
}

/** How long an edit waits for the echoed REDACT before giving up. */
export const EDIT_TIMEOUT_MS = 5000;

/** How a SASL login failed, which decides whether another connection may help (`saslFailed`). */
export type SaslFailureCause = SaslFailure;

/**
 * Unexplained 904s a login that has worked on the network gets retried
 * through before it is given up for this connection: enough to ride out a
 * login backend that is briefly unreachable, few enough that a password
 * changed elsewhere is reported within minutes (nefarious2's default
 * IPcheck spaces the connections about a minute apart, which also rides
 * out a blip). The count is of this connection's attempts, missing-cap
 * retries between them included, and starts over at each connect the user
 * or a page load asks for.
 */
export const SASL_TRUSTED_RETRIES = 3;

/** Trailing throttle on writing the catch-up cursor to localStorage. */
export const CURSOR_SAVE_INTERVAL_MS = 1000;

/** How long the user profile reuses a WHOIS answer before asking again. */
export const PROFILE_REUSE_MS = 60_000;

/** `METADATA * SET <key> private :` (nefarious2's private write), the value follows. */
function metadataSetPrefix(key: string): string {
	return `METADATA * SET ${key} private :`;
}

export interface IrcClientOptions extends ConnectOptions {
	/** Stable network id; derived from host/port/nick when omitted. */
	uuid?: string;
	username?: string;
	realname?: string;
	leaveMessage?: string;
	/** Where to dispatch bus events; defaults to the app bus. */
	bus?: Pick<EventBus, "dispatch">;
	ids?: IdAllocator;
	/** Build the transport (tests inject a fake); defaults to `new WsTransport(opts)`. */
	transportFactory?: (opts: TransportOptions) => Transport;
	/**
	 * The app shell's bridge, for `transport: "tcp"` (shellSocket.ts). The
	 * manager passes `window.seanceShell`; without one (a browser) a TCP
	 * network does not connect.
	 */
	socketBridge?: SocketBridge;
	/** The server's flood rule as we model it (fakelag.ts); ircu's by default. */
	fakeLag?: FakeLagModel;
	reconnect?: ReconnectOptions;
	/** Custom highlight keywords (from the settings store). */
	highlights?: () => HighlightKeywords;
	/** Persist a channel's muted flag (`/mute`, `/unmute`); see client/js/mute.ts. */
	setMuteStatus?: (chanId: number, muted: boolean) => void;
	/**
	 * Networks to send in `init`. The `init` listener replaces the store's
	 * network list wholesale, so with several networks the manager supplies
	 * all of them here. Defaults to just this network.
	 */
	networksForInit?: () => SharedNetwork[];
	/**
	 * An STS policy upgraded this connect from `ws://` to `wss://` (see sts.ts).
	 * The manager persists the new port/tls so the saved network stays secure.
	 */
	onStsUpgrade?: (change: StsUpgrade) => void;
	/**
	 * A SASL login the deploy insists on was refused, so this connect was
	 * dropped. The manager stands the saved network's `autoconnect` down:
	 * credentials the server has already refused would fail again at every
	 * page load, and an autoconnecting entry that never registers leaves no
	 * way back to the connect screen to fix them. A deploy that lets only
	 * accounts in calls it for a network with no login at all, too: such an
	 * entry can never connect as it is.
	 */
	onSaslRejected?: () => void;
	/** The server password was missing or refused (464 before 001): same effect. */
	onServerPasswordRejected?: () => void;
	/**
	 * The app shell refused the server's TLS certificate (an expired or
	 * self-signed one): the connection stays down, and this asks the user
	 * whether to trust it (manager.ts, certificatePrompt.ts).
	 */
	onUntrustedCertificate?: (certificate: UntrustedCertificate) => void;
	/**
	 * The name the user gave this network, if any (manager.ts, from the saved
	 * entry): it beats ISUPPORT NETWORK ({@link IrcClient.serverNamed}).
	 */
	savedName?: () => string | undefined;
	/**
	 * A bouncer's control connection listed its networks (bouncer.ts). The
	 * manager adds the new ones as networks of their own and returns the
	 * names of those it added and of those it left out for want of room,
	 * for the lobby to say so.
	 */
	onBouncerNetworks?: (networks: BouncerNetwork[]) => {added: string[]; over: string[]};
	/**
	 * The bouncer deleted one of its networks: on the control connection,
	 * `BOUNCER NETWORK <id> *` (`-notify`). The manager stops the entry bound
	 * to it connecting by itself.
	 */
	onBouncerNetworkRemoved?: (id: string) => void;
	/**
	 * The bouncer calls network `id` `name` (a list, or a `-notify` change):
	 * the entry bound to it follows unless the user renamed it here.
	 */
	onBouncerNetworkRenamed?: (id: string, name: string) => void;
	/**
	 * This connection's `BOUNCER BIND` was refused (`FAIL BOUNCER
	 * INVALID_NETID`): the network is gone from the bouncer. Same effect.
	 */
	onBouncerNetworkGone?: () => void;
}

/**
 * What to try after a SASL login the deploy insists on did not happen. A
 * deploy that lets only accounts in (`accountRequired`) does not offer "No
 * authentication" as a way out: it would be refused too.
 */
export function saslRequiredHint(): string {
	return accountRequired() ? t("connect.saslAccountRequiredHint") : t("connect.saslRequiredHint");
}

/** The trusted retries ran out: the login is kept, the next connect tries again. */
export function saslTrustedGaveUpHint(): string {
	return t("connect.saslTrustedGaveUpHint");
}

/**
 * The server is ZNC: it offers `znc.in/batch` or `znc.in/server-time-iso`,
 * which only ZNC sends. Not any `znc.in/*` cap: Ergo, a plain ircd, offers
 * `znc.in/self-message` and `znc.in/playback` itself.
 */
export function offersZncCaps(available: ReadonlyMap<string, unknown>): boolean {
	return available.has("znc.in/batch") || available.has("znc.in/server-time-iso");
}

/** Prefix characters a channel name may start with when the user omits one. */
const CHANNEL_PREFIXES = "#&!+";

/** Bytes to allow for our host before the server has told us it: nefarious2's HOSTLEN. */
export const UNKNOWN_HOST_BYTES = 75;

/** A `+typing` TAGMSG: one command of fake lag. */
const TYPING_COST_MS = 2000;

/** An original's author's edit shown before it ({@link IrcClient.settleLateOriginal}). */
interface LateEdit {
	/** The edit that takes its place. */
	id: number;
	/** The lines the original itself edits in turn, now hidden behind the edit too. */
	behind: number[];
	/** Whether a line hidden this way gave its count back. */
	uncounted: boolean;
}

export class IrcClient {
	readonly uuid: string;
	/** Replaced (not mutated) when an STS upgrade changes port/tls, see {@link reconfigure}. */
	options: Readonly<IrcClientOptions>;
	/** Swapped for a new one on an STS upgrade; always subscribed via {@link reconfigure}. */
	transport: Transport;
	readonly isupport = new ISupport();
	/** The channel browser's rows and the MOTD's featured channels (channelList.ts). */
	readonly channelList = new ChannelList();
	/** The Bans window's rows, per channel (banList.ts). */
	readonly bans = new BanLists((name) => this.casefold(name));
	/** The user profile's lookups by folded nick: under way, or answered at `at` (pruned past {@link PROFILE_REUSE_MS}). */
	private readonly profiles = new Map<
		string,
		{at: number; pending: boolean; answer: Promise<WhoisProfileAnswer>}
	>();
	/** NICKLEN as registration learned it before 005 (`handlers/numerics.ts`);
	 * cleared with ISUPPORT, since the next connection may be another server. */
	learnedNickLen: number | undefined;
	/** Attention and away bookkeeping (presence.ts). */
	readonly presence: PresenceState = initialPresence();
	/** Online / Auto / Away / Do not disturb (docs/projects/do-not-disturb.md). */
	/** This network's own mode; `global` follows the pill (helpers/dnd.ts effectiveMode). */
	presenceMode: NetworkMode = "global";
	/** When `presenceMode` was chosen (Unix ms); undefined = never (presenceShare.ts). */
	presenceAt: number | undefined = undefined;
	/** The pill's global mode (client/js/dnd.ts, manager.setGlobalModeAll). */
	globalMode: GlobalModeState = {value: "auto", at: null};
	/** The shared mode / switch was read on this connection, and the server's last value. */
	presenceKnown = false;
	presenceServer: Stamped | null = null;
	globalKnown = false;
	globalServer: Stamped | null = null;
	/**
	 * The account's settings sync pointer (`seance/sync`, sync/file.ts) as
	 * this connection last read it: undefined until it has, "" when the key
	 * is not set. sync/index.ts follows it through `sync:pointer`.
	 */
	syncPointer: string | undefined = undefined;
	private syncPointerWaiters: Array<() => void> = [];
	/** A pointer SET is out and not answered yet: a FAIL naming the key is its refusal. */
	private syncSetPending = false;
	/** A pointer SET is queued behind what the user waits for, and not sent yet. */
	private syncSetQueued = false;
	/**
	 * The mute and the shared keys are subscribed on this connection: before
	 * `CAP END` when the server offers `draft/metadata-2=before-connect` and
	 * a SASL login succeeded, so a change another device makes the moment we
	 * register is not missed (nefarious2 answers a later GET from this
	 * connection's own copy, which a missed change leaves stale); else with
	 * the login read.
	 */
	metadataSubscribed = false;
	/**
	 * That subscription went out before `CAP END`, so the server sends the
	 * account's subscribed keys at registration (handlers/metadata.ts
	 * metadataBatch) and presence.ts holds this connection away until then.
	 */
	metadataBeforeConnect = false;
	/** The last line received while in sync with the shared state (irc/presenceSync.ts). */
	private syncLineAt: number | null = null;
	/** When {@link syncLineAt} was last written down. */
	private syncStampedAt = 0;
	/** The global do-not-disturb, fed by client/js/dnd.ts. */
	globalDnd: {active: boolean; until: number | null} = {active: false, until: null};
	/** The account's push mute list as last read or written (irc/pushMute.ts). */
	muteValue = "";
	/** `muteValue` has been read on this connection (GET answered). */
	muteKnown = false;
	/**
	 * The `*` end (unix seconds) this client last wrote, null once cleared or
	 * taken over, and the last of those the server echoed back. Both are kept
	 * across a reconnect and, per device, a reload (irc/muteMemory.ts), so
	 * the next GET can tell our own entry from another device's.
	 */
	private muteMemory: MuteMemory = {ownedUntil: null, confirmedUntil: null};
	get muteOwnedUntil(): number | null {
		return this.muteMemory.ownedUntil;
	}
	set muteOwnedUntil(until: number | null) {
		this.rememberMute({...this.muteMemory, ownedUntil: until});
	}
	get muteConfirmedUntil(): number | null {
		return this.muteMemory.confirmedUntil;
	}
	set muteConfirmedUntil(until: number | null) {
		this.rememberMute({...this.muteMemory, confirmedUntil: until});
	}
	/** The user changed DND by hand: the next sync takes the live `*` entry as ours (pushMute.ts `claimMute`). */
	muteClaim = false;
	/** A payload-tier write asked for while metadata was out of use: sent once it is in use. */
	private payloadPending: {key: string; value: string} | null = null;
	/** The pill's Off came before the mute list was read: it is done once the read answers (pushMute.ts `clearRemoteDnd`). */
	muteClearPending = false;
	/** Another device cleared our entry: write nothing until local DND ends and starts again. */
	muteSuppressed = false;
	/** Our writes awaiting their echoes (pushMute.ts `ownEcho`). */
	readonly mutePending: PendingMute[] = [];
	private muteReadTimer: ReturnType<typeof setTimeout> | null = null;

	private rememberMute(next: MuteMemory): void {
		if (
			next.ownedUntil !== this.muteMemory.ownedUntil ||
			next.confirmedUntil !== this.muteMemory.confirmedUntil
		) {
			this.muteMemory = next;
			setMuteMemory(this.uuid, next, Math.floor(Date.now() / 1000));
		}
	}

	/** The live `*` entry is the one this client wrote. */
	get muteOwned(): boolean {
		return (
			this.muteOwnedUntil !== null &&
			globalUntil(this.muteValue, Math.floor(Date.now() / 1000)) === this.muteOwnedUntil
		);
	}

	/** A live `*` entry in the account's push mute list (another device's DND, or ours). */
	get remoteDnd(): boolean {
		return (
			this.muteKnown && globalUntil(this.muteValue, Math.floor(Date.now() / 1000)) !== null
		);
	}
	/** Outstanding `TOKEN GENERATE` requests (draft/authtoken). */
	readonly authtoken = new TokenRequests();
	readonly channels: Channel[] = [];
	readonly lobby: Channel;
	/** Every window's lines kept on this device (conversationStore.ts). */
	readonly conversations: ConversationStore;
	/** The queries the user closed: a line from before the close never reopens one. */
	readonly closed: ClosedQueries;
	/** This connection's GET of the shared closes answered (irc/closedQueries.ts). */
	closedKnown = false;
	/** A close waits for that answer before it is written. */
	closedPending = false;

	/** This connection will read the account's closed queries but has not yet. */
	get closedReadAhead(): boolean {
		return !this.closedKnown && !!this.account && this.caps.hasCapability("draft/metadata-2");
	}
	/** Server notices and WALLOPS kept on the device (noticelog.ts). */
	readonly noticeLog: NoticeLog;
	/** Being an oper here (oper.ts): level, privileges, snomask. */
	oper: OperState = initialOper();
	/** The version the server reports in 004, for {@link profile}. */
	serverVersion: string | undefined;
	/** The name of the server we are connected to (004). */
	serverName: string | undefined;
	/**
	 * The network's services, as the oper set them up (services.ts,
	 * servicesfeed.ts): read from the saved network, changed by the edit
	 * form through {@link setServices}. Undefined: none configured.
	 */
	services: ServicesConfig | undefined;
	/** Windows brought back from the device's store, filled on the first announce. */
	private restoredWindows: Channel[] = [];
	caps = new CapNegotiator(SEANCE_CAPS);

	/** Our current nick as the server knows it (or the one we asked for). */
	nick: string;
	ident: string;
	/** Our visible host; empty until the server tells us (JOIN echo, 396, CHGHOST). */
	host = "";
	/** MOTD lines being collected between 375 and 376. */
	motdBuffer: string[] | null = null;
	/**
	 * A `MOTD` the channel browser sent for the featured channels, once per
	 * connection: the answer is parsed and not shown (handlers/numerics.ts).
	 * Set when a server gives only its short MOTD on connect (ircu's
	 * NODEFAULTMOTD), which carries no featured lines.
	 */
	motdForFeatured: "unsent" | "sent" | "answered" = "unsent";
	/** Counter behind {@link nextBatchRef}. */
	private batchRefs = 0;
	/** The SASL exchange in progress during registration, if any. */
	sasl: SaslAuth | null = null;
	/**
	 * OAUTHBEARER: this connection's token request (oauth.ts), made when the
	 * socket opens so it runs alongside the CAP exchange, and its answer
	 * once it has come.
	 */
	private oauthRequest: Promise<OAuthAnswer> | null = null;
	private oauthAnswer: OAuthAnswer | null = null;
	/** OAUTHBEARER: the token this connection's exchange sent, and whether it was just refreshed. */
	private oauthSent: {token: string; refreshed: boolean} | null = null;
	/** This connection's SASL exchange ended successfully (903); a configured
	 * login that was asked for and succeeded. Drives the push-subscribe prompt. */
	saslOk = false;
	/** Unexplained 904s in a row on a login that has worked (`SASL_TRUSTED_RETRIES`). */
	private saslUnexplainedRun = 0;
	/** Services account we are logged in as (900/901); "" when not. */
	account = "";
	/** The server holds our session across disconnects (`PERSISTENCE STATUS ON`, see persistence.ts). */
	persistenceHold = false;
	/** The user's setting from the last `PERSISTENCE STATUS` line (`ON`,
	 * `OFF`, `DEFAULT`), undefined before one. An alias of another device's
	 * session reads `ON OFF`: not held itself, though the session is. */
	persistenceSetting: string | undefined = undefined;
	/** `NOTE BOUNCER ALIAS_ATTACHED` on this connection: it joined another
	 * device's live session as an alias (presence.ts `heldByBouncer`). */
	bouncerAlias = false;
	/** Our registration-time `PERSISTENCE SET ON` ack is pending (swallowed
	 * by handlers/persistence.ts until the STATUS echo lands). */
	persistenceAutoSetPending = false;
	/** Buffer for `PERSISTENCE LIST`'s SESSION lines until ENDOFLIST closes
	 * the batch (Settings → session panel). */
	persistenceListBuf: PushSession[] | undefined = undefined;
	/** Set while a `draft/persistence` batch restores channel state: handlers update the model but show nothing. */
	restoring = false;
	/**
	 * Newest message we have shown on this network, over every channel and
	 * query: the catch-up cursor offered as `PERSISTENCE ATTACH default
	 * <msgid>` (persistence.ts). Loaded from the saved network so it survives
	 * the page being killed, and written back throttled.
	 */
	cursor: NetworkCursor | undefined;
	/** The msgid offered in this registration's `PERSISTENCE ATTACH`, if any. */
	attachCursor: string | undefined;
	/** The server took that cursor: it replays the gap, so catchup.ts stands down. */
	serverReplay = false;
	/** The server could not place that cursor and replays from a point of its own (`CURSOR_UNKNOWN`). */
	cursorUnknown = false;
	/** Ids for the cursor's replay, every target's, set aside when the server took the cursor. */
	replayIds: IdBlock | undefined = undefined;
	/** This connection goes through ZNC ({@link offersZncCaps}): see history.ts `noteZncLine`. */
	behindZnc = false;
	/**
	 * Registered behind a bouncer on this page already ({@link autojoin}); the
	 * saved entry's `bouncerSettled` keeps it across page loads.
	 */
	private bouncerSettled = false;
	/**
	 * A bouncer's networks by id with their attributes, on its control
	 * connection (bouncer.ts `takeNetworkLine`): what the bouncer panel lists.
	 */
	readonly bouncerNetworks = new Map<string, BouncerAttrs>();
	/** This connection said already why a login without SASL gets no networks (bouncer.ts). */
	bouncerSaslNoted = false;
	/** The networks this connection named already as left out for want of room (bouncer.ts). */
	readonly bouncerOverNoted = new Set<string>();

	private saslTimer: ReturnType<typeof setTimeout> | null = null;
	private readonly bus: Pick<EventBus, "dispatch">;
	private readonly ids: IdAllocator;
	private url: string;
	private unsubscribeTransport: () => void = () => undefined;
	/**
	 * {@link disconnect} closed a live socket and its close event, which the
	 * transport delivers later, has not come yet. A connect or a transport
	 * swap before then would lose that event (a redial makes the transport
	 * ignore the old socket; a swap unsubscribes from it), and the teardown
	 * in {@link onClose} with it: see {@link settleClose}.
	 */
	private closeUnreported = false;
	/** One insecure → secure reconnect per connection; reset when the transport closes. */
	private stsUpgradeTried = false;
	/**
	 * The host's STS policy as this secure connection knows it: read when it
	 * opens, replaced by a `duration` it learns. The close reschedules from
	 * this copy, since another dial may have pruned the stored one meanwhile.
	 */
	private stsPolicy: HeldPolicy | undefined;
	/** Settings edited while connected (`network:edit`); applied on the next connect. */
	private pendingOptions: IrcClientOptions | null = null;
	private networkName: string;
	private _state: IrcClientState = "disconnected";
	private connected = false;
	/** When this connection's 001 came ({@link foregroundProbeMs}). */
	private welcomedAt = 0;
	/** 001 seen on this connection: the server takes commands (`isWelcomed`). */
	private welcomed = false;
	/**
	 * Counts registrations (001s): whatever was learned about the network on
	 * one connection — which services bots are real (bottrust.ts) — is
	 * stale on the next.
	 */
	connectionSerial = 0;
	/** The server's fake-lag clock as we reckon it (fakelag.ts). */
	readonly fakeLag: FakeLagClock;
	/**
	 * Work nobody is waiting for — catch-up, read markers, mode queries,
	 * push renewal — sent only while {@link fakeLag} leaves the user room.
	 */
	readonly background: BackgroundQueue;
	/** Tells {@link whenRoom}'s jobs apart. */
	private roomWaits = 0;
	private announced = false;
	private quitting = false;
	/** Last transport error text for the close report; browsers say nothing useful. */
	private lastTransportError?: string;
	/** The certificate the last failed dial was refused for, if that was why. */
	private lastCertificate?: UntrustedCertificate;
	/**
	 * Certificates trusted for this session only ("Just this once"), each for
	 * the server it was shown for: `host`, `port` and SHA-256, a line each.
	 */
	private readonly trustedOnce = new Set<string>();
	/** The certificate trusted last, kept within the shell's cap (certificatesToTrust). */
	private newestTrust?: string;
	/** The close report's hint is shown once per attempt series, not per retry. */
	private closeHintShown = false;
	/** The close about to arrive is ours and the lobby already says why (transport.abandon). */
	private closeExplained = false;
	/** When the transport's next automatic dial is due; only while waiting for a retry. */
	private retryAt: number | undefined;
	/** Why that wait: the server's throttle, or no network here (transport.ts). */
	private retryReason: RetryReason | undefined;
	/** The lobby has said we are offline, since the last socket that opened. */
	private offlineNoted = false;
	private activeChanId = 0;
	/** Set while a history batch is replayed through the handlers (see `collectReplay`). */
	private replayContext: {
		target: Channel;
		inert: boolean;
		/** The page's lines collected before this one (history.ts `replay`). */
		earlier?: ReplayCollection;
		collected: ReplayCollection;
	} | null = null;
	/** Edits whose REDACT is in flight, by the msgid being replaced. */
	private readonly pendingEdits = new Map<string, PendingEdit>();
	/** Announced typing sessions by casefolded target (see {@link typing}). */
	private readonly typingState = new Map<string, TypingEntry>();
	/** Pending throttled write of {@link cursor} (see {@link noteCursor}). */
	private cursorTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * The cursor the server is replaying from ({@link holdCursor}): the one
	 * saved, and offered again if the connection ends before the replay does.
	 */
	private heldCursor: NetworkCursor | undefined;

	constructor(options: IrcClientOptions) {
		const host = options.host.trim();
		this.options = {...options, host};
		this.fakeLag = new FakeLagClock(options.fakeLag);
		this.background = new BackgroundQueue(this.fakeLag, () => this.isWelcomed);
		this.nick = options.nick;
		this.ident = this.registrationIdent;
		this.uuid = options.uuid ?? deriveUuid(host, options.port, options.nick);
		this.networkName = hostnameOf(host);
		this.bus = options.bus ?? socket;
		this.ids = options.ids ?? sharedIds;
		this.url = buildUrl(host, options.port, options.tls, options.transport);
		this.transport = this.createTransport();
		this.unsubscribeTransport = this.transport.on((ev) => this.onTransportEvent(ev));

		this.cursor = savedCursor(this.uuid);
		this.muteMemory = getMuteMemory(this.uuid);
		// A `/away` set before the reload is declared again at registration.
		const away = getUserAway(this.uuid);

		if (away !== null) {
			this.presence.userAway = true;
			this.presence.userAwayText = away;
		}

		this.services = effectiveServices(getSavedNetwork(this.uuid), host);
		this.lobby = new Channel(this.ids.chanId(), this.networkName, ChanType.LOBBY, (s) =>
			this.casefold(s)
		);
		this.channels.push(this.lobby);

		for (const {name, key} of parseJoinList(options.join)) {
			const {channel} = this.createChannel(name, ChanType.CHANNEL, {key});
			channel.autoJoin = true;
		}

		// The windows of the last page come back, channels and private
		// conversations alike; their lines follow the announce.
		this.conversations = new ConversationStore(
			this.uuid,
			(s) => this.casefold(s),
			() => isSavedNetwork(this.uuid)
		);

		this.noticeLog = new NoticeLog(this.uuid, () => isSavedNetwork(this.uuid));
		this.closed = new ClosedQueries(this.uuid, (s) => this.casefold(s));
		bindNetwork(
			this.uuid,
			(s) => this.casefold(s),
			() => isSavedNetwork(this.uuid)
		);

		for (const window of this.conversations.windows()) {
			const {name} = window;

			if (window.kind === "channel") {
				// A channel whose window was open: it is back at once. Whether
				// we are in it is the server's to say where something holds
				// our channels (a held session, a bouncer); where nothing
				// does, one we were in is joined again, as a reconnect joins
				// it (`autojoin`). A window the user closed, channel or
				// private, is not here at all: it stays remembered, and its
				// lines come back with the window the day it is opened again
				// (`announceChannel`).
				let channel = this.findChannel(name);

				if (!channel) {
					channel = this.createChannel(name, ChanType.CHANNEL, {key: window.key}).channel;
					channel.autoJoin = window.joined;
					channel.fromStore = true;
				}

				if (channel.type === ChanType.CHANNEL) {
					this.restoredWindows.push(channel);
				}

				continue;
			}

			// Closed in another tab since these lines were written.
			if (this.closed.suppresses(name, new Date(window.touched))) {
				this.conversations.close(name, new Date(window.touched));
				continue;
			}

			if (!this.findChannel(name) && !this.isChannelName(name)) {
				const {channel} = this.createChannel(name, ChanType.QUERY);
				channel.autoOpened = true;
				this.restoredWindows.push(channel);
			}
		}

		// The cursor is never ahead of the lines: a write that did not land
		// (a page killed inside the throttle) would leave a hole behind it.
		const kept = this.conversations.newestStamped();

		if (kept && this.cursor && this.cursor.time > kept.time) {
			this.cursor = {msgid: kept.msgid, time: kept.time};
		}
	}

	// ---------------------------------------------------------------- state

	get state(): IrcClientState {
		return this._state;
	}

	/** Registered with the server (001 and end of MOTD seen). */
	get isConnected(): boolean {
		return this.connected;
	}

	/**
	 * The server has welcomed this connection (001): from here on it takes
	 * commands. Before it, anything but the registration exchange (CAP,
	 * AUTHENTICATE, NICK/USER, PING, PERSISTENCE, QUIT) is answered with
	 * `451 Register first.` — so a sender that may fire while a reconnect
	 * is still registering (a debounced MARKREAD, a history page) checks
	 * this, not the transport. Earlier than {@link isConnected}, which waits
	 * for the end of the MOTD.
	 */
	get isWelcomed(): boolean {
		return this.welcomed && this.transport.state === "open";
	}

	/** The 001 handler: see {@link isWelcomed}. */
	markWelcomed(): void {
		this.welcomed = true;
		this.welcomedAt = Date.now();
		this.connectionSerial++;

		this.fakeLag.start();
		avatarsWelcomed(this); // the join burst brings the avatars again
		this.background.pump(); // anything queued before 001 can go now
		this.flushPayloadTier(); // a tier asked for before 001
	}

	/**
	 * How long the foreground poke (manager.ts `reconnectAll`) waits for a
	 * PONG before it takes the socket for dead and dials again: coming back
	 * to a phone's app, most of the reconnect. Nobody sees a
	 * needless redial of a session the server or a bouncer keeps, so it waits
	 * less; anyone else would quit and rejoin in front of everyone. Only on a
	 * connection that has lasted: a link too slow for the short deadline
	 * redials at every poke, and nefarious2 refuses the fourth dial in a row
	 * with gaps of 40 s or less.
	 */
	foregroundProbeMs(): number {
		const kept = this.persistenceHold || this.bouncerAlias || this.behindBouncer;
		const lasted = this.isWelcomed && Date.now() - this.welcomedAt >= KEPT_SESSION_PROBE_AGE_MS;

		return kept && lasted ? KEPT_SESSION_PROBE_MS : FOREGROUND_PROBE_MS;
	}

	get name(): string {
		return this.networkName;
	}

	/** The ircd family this server belongs to (profiles/): what the oper tools speak. */
	get profile(): ServerProfile {
		return detectProfile(this.serverVersion, this.isupport);
	}

	/**
	 * The line that writes one of our own metadata keys (`value` empty
	 * deletes it), or undefined when it must not be written. Every key we
	 * keep (closed queries, presence, the push mute and payload tier) is
	 * for the account's own sessions only, and only nefarious2 lets a
	 * client say so ({@link ServerProfile.privateMetadata}): draft/metadata-2
	 * leaves visibility to the server, and a public key is listed in
	 * everyone's WHOIS of us. So on any other server they are not written.
	 * Until this connection's 004 has named the server family (a write right
	 * behind 001), the write is private: on a server without the parameter
	 * that stores a junk value, which leaks nothing.
	 */
	metadataSetLine(key: string, value: string): string | undefined {
		if (!value) {
			return `METADATA * SET ${key}`;
		}

		if (this.serverVersion !== undefined && !this.profile.privateMetadata) {
			return undefined;
		}

		return `${metadataSetPrefix(key)}${value}`;
	}

	/** True between our own QUIT/disconnect and the transport closing. */
	get isQuitting(): boolean {
		return this.quitting;
	}

	/**
	 * Whether a line sent now would go out: the socket is open. False
	 * after `transport.abandon()` has dropped it from inside a handler, when
	 * the handler's remaining lines must be dropped rather than reported as
	 * sent to a dead socket (handlers/cap.ts, `finalLines`).
	 */
	get socketOpen(): boolean {
		return this.transport.state === "open";
	}

	/**
	 * The upload host the network advertises (`draft/FILEHOST` ISUPPORT,
	 * or soju's `soju.im/FILEHOST`), usable from this connection; undefined
	 * when there is none. Read at 005 and after a reconnect.
	 */
	filehostUrl(): string | undefined {
		return filehostUrlOf(this.isupport, this.options.tls);
	}

	/**
	 * Ask the server for a `draft/authtoken` token for `service` (the
	 * upload host: `FILEHOST`), scoped to `scope` (a channel) when given.
	 * Resolves with the opaque token; rejects with a `TokenError` on
	 * `FAIL TOKEN …`, timeout or disconnect.
	 */
	generateToken(service = FILEHOST_SERVICE, scope?: string): Promise<string> {
		return this.authtoken.request(service, () =>
			this.send(scope ? `TOKEN GENERATE ${service} ${scope}` : `TOKEN GENERATE ${service}`)
		);
	}

	get serverOptions(): SharedServerOptions {
		const {modes, symbols} = this.isupport.prefix;
		const prefix = modes.split("").map((mode, i) => ({mode, symbol: symbols[i]}));
		const modeToSymbol: Record<string, string> = {};

		for (const entry of prefix) {
			modeToSymbol[entry.mode] = entry.symbol;
		}

		return {
			CHANTYPES: this.isupport.chantypes.split(""),
			PREFIX: {prefix, modeToSymbol, symbols: symbols.split("")},
			NETWORK: this.isupport.network ?? this.networkName,
			FILEHOST: this.filehostUrl(),
			CASEMAPPING: this.isupport.casemapping,
		};
	}

	/** The connection state as the UI sees it; `retryAt` only while a retry is pending. */
	private get status(): SharedNetworkStatus {
		return {
			connected: this.connected,
			connecting: this._state === "connecting" || this._state === "registering",
			secure: this.options.tls,
			...(this.retryAt !== undefined ? {retryAt: this.retryAt} : {}),
			...(this.retryReason ? {retryReason: this.retryReason} : {}),
		};
	}

	/** `network:status` for the current state. */
	private announceStatus(): void {
		this.bus.dispatch("network:status", {network: this.uuid, ...this.status});
	}

	/** The `SharedNetwork` snapshot the UI is given (channels carry no messages). */
	get network(): SharedNetwork {
		return {
			uuid: this.uuid,
			name: this.networkName,
			nick: this.nick,
			serverOptions: this.serverOptions,
			status: this.status,
			presence: presenceSnapshot(this),
			channels: this.channels.map((chan) => chan.snapshot()),
			...(this.services ? {services: this.services} : {}),
		};
	}

	/** The services setting changed (`network:edit`); takes effect at once. */
	setServices(services: ServicesConfig | undefined): void {
		this.services = services;
	}

	/**
	 * Services found out at oper-up (services/detect.ts): used from now on,
	 * kept with the saved network so the next oper-up asks nothing, and
	 * shown to the page. Not the oper's choice (`servicesChosen` stays off).
	 */
	adoptServices(services: ServicesConfig): void {
		this.services = services;

		const stored = getSavedNetwork(this.uuid);

		if (stored && !stored.services && !stored.servicesChosen) {
			saveNetwork({...stored, services});
		}

		this.bus.dispatch("network:info", {uuid: this.uuid, services});
	}

	/** The settings the next connect will use: an edit made while connected waits in `pendingOptions`. */
	get nextOptions(): Readonly<IrcClientOptions> {
		return this.pendingOptions ?? this.options;
	}

	/** Fields `network:info` / the edit form expect, minus `channels`. */
	get editableInfo(): Record<string, unknown> {
		const o = this.options;

		return {
			uuid: this.uuid,
			name: this.networkName,
			nick: this.nick,
			host: o.host,
			port: o.port,
			tls: o.tls,
			rejectUnauthorized: true,
			username: this.ident,
			realname: o.realname || o.nick,
			password: "",
			leaveMessage: o.leaveMessage ?? "",
			sasl: o.sasl,
			saslAccount: o.saslAccount,
			saslPassword: o.saslPassword,
			commands: [],
			proxyEnabled: false,
			proxyHost: "",
			proxyPort: 0,
			proxyUsername: "",
			proxyPassword: "",
			transport: o.transport ?? "websocket",
			hasSTSPolicy: getPolicy(stsHost(o)) !== undefined,
		};
	}

	// ------------------------------------------------------------ lifecycle

	/** Announce the network to the UI (first call only) and open the transport. */
	connect(): void {
		if (!this.announced) {
			this.announced = true;
			this.bus.dispatch("network", {network: this.network});
			this.restoreWindows();
			void this.restoreNotices();
		}

		if (this.transport.state === "open" || this.transport.state === "connecting") {
			return;
		}

		this.settleClose(); // before quitting is reset: it was our QUIT
		this.applyPendingOptions();

		if (this.options.transport === "tcp" && !this.options.socketBridge) {
			// No app shell, no raw socket: say so rather than dial and retry forever.
			this.pushMessage(
				this.lobby,
				{type: MessageType.ERROR, text: t("connect.tcpNeedsApp")},
				true
			);
			return;
		}

		// A deploy that lets only accounts in: a network with no login is not
		// dialled at all (onOpen checks again, for options changed while a
		// reconnect was waiting).
		if (this.refusedWithoutLogin()) {
			return;
		}

		this.applyStsPolicy();
		this.quitting = false;
		this.closeHintShown = false;
		this.retryAt = undefined;
		this.retryReason = undefined;
		this._state = "connecting";
		this.bus.dispatch("connecting");
		this.announceStatus();
		this.pushMessage(
			this.lobby,
			{text: t("connect.connectingTo", {host: this.options.host, port: this.options.port})},
			true
		);
		this.transport.connect();
	}

	/**
	 * Send QUIT and close without reconnecting; the network stays in the UI.
	 * Also cancels a pending reconnect.
	 */
	disconnect(reason?: string): void {
		this.quitting = true;
		const state = this.transport.state;

		if (state === "open") {
			// The reason is the user's text: a line break or a long paste must
			// not stop the close below, so it is flattened and cut to fit.
			const text = (reason ?? "Seance").replace(/[\r\n\0]+/g, " ");
			const [fits = ""] = splitMessage(utf8ByteLength("QUIT :"), text);
			this.send(trailingLine("QUIT", [fits]));
		}

		if (state === "open" || state === "connecting") {
			this.closeUnreported = true; // a second call must not clear it: the event is still due
		}

		this.clearSaslTimer();
		this.transport.close();
		this.retryAt = undefined;
		this.retryReason = undefined;

		if (state === "reconnect-wait") {
			// The socket is already gone, so no close event follows: settle here.
			this._state = "disconnected";
			this.announceStatus();
			this.pushMessage(this.lobby, {text: t("connect.reconnectCancelled")}, true);
		}
	}

	/**
	 * Foreground poke on a dial that seems stuck: start over now
	 * (`transport.redial`), securely if a policy for the host came since.
	 */
	redial(): void {
		if (this.applyStsPolicy()) {
			this.transport.connect();
		} else {
			this.transport.redial?.();
		}
	}

	/**
	 * The page is going away (`pagehide`): say goodbye, and reschedule the
	 * host's STS policy as the close would — its event never comes.
	 */
	unload(): void {
		if (this.transport.state !== "open") {
			return;
		}

		if (this.options.tls) {
			refreshPolicy(stsHost(this.options), this.stsPolicy);
		}

		if (this.isConnected) {
			this.send("QUIT :page closed");
		}
	}

	/** `/quit`: remove the network from the UI, then disconnect for good. */
	quit(reason?: string): void {
		// Before the QUIT, on the same socket: our do not disturb goes too.
		releaseMute(this);
		this.bus.dispatch("quit", {network: this.uuid});
		this.disconnect(reason);
	}

	/**
	 * Accept `sha256` from `host`:`port` for this session only ("Just this
	 * once"), then dial. A network moved elsewhere does not take it along.
	 */
	trustCertificateOnce(sha256: string, host: string, port: number): void {
		this.trustedOnce.add(`${host}\n${port}\n${sha256}`);
		this.newestTrust = sha256;
		this.connect();
	}

	/**
	 * Accept `sha256` for this network from now on ("Always"; the caller
	 * saves it with the network), then dial. Only the trusted list changes:
	 * the live address (an STS upgrade's port) and the live credentials (a
	 * password not kept on disk) stay as they are.
	 */
	trustCertificate(sha256: string): void {
		const kept = (this.options.trustedCertificates ?? []).filter((fp) => fp !== sha256);
		this.options = {
			...this.options,
			trustedCertificates: [...kept, sha256].slice(-MAX_TRUSTED_CERTIFICATES),
		};
		this.newestTrust = sha256;
		this.connect();
	}

	/** Whether the next dial already offers the shell `sha256`. */
	trusts(sha256: string): boolean {
		return this.certificatesToTrust().includes(sha256);
	}

	/**
	 * The certificates the shell is to accept for the server dialled now:
	 * the saved ones and those trusted once for this host and port, without
	 * repeats. The shell takes at most MAX_TRUSTED_CERTIFICATES; the one
	 * trusted last is always among them, whichever way it was trusted.
	 */
	private certificatesToTrust(): string[] {
		const here = `${this.options.host}\n${this.options.port}\n`;
		const once = [...this.trustedOnce]
			.filter((key) => key.startsWith(here))
			.map((key) => key.slice(here.length));
		const all = [...new Set([...(this.options.trustedCertificates ?? []), ...once])];
		const newest = this.newestTrust;

		if (newest && all.includes(newest)) {
			all.splice(all.indexOf(newest), 1);
			all.push(newest);
		}

		return all.slice(-MAX_TRUSTED_CERTIFICATES);
	}

	/**
	 * Take edited connection settings (`network:edit`). Host, port and TLS
	 * need a fresh transport, so while a connection is up (or being opened)
	 * they wait for the next connect — including the automatic reconnect
	 * after that connection drops. An idle client switches at once; one that
	 * is waiting to reconnect switches and retries right away, so a typo in
	 * the port or TLS box does not keep it hammering the wrong address.
	 * The nick is not touched here: `/nick` owns it.
	 */
	applySettings(next: ConnectOptions): void {
		const merged: IrcClientOptions = {
			...this.options,
			trustedCertificates: next.trustedCertificates ?? this.options.trustedCertificates,
			host: next.host,
			port: next.port,
			tls: next.tls,
			transport: next.transport,
			join: next.join,
			sasl: next.sasl,
			saslAccount: next.saslAccount,
			saslPassword: next.saslPassword,
			// Undefined: configured but not kept on disk, so keep the one in memory.
			serverPassword: next.serverPassword ?? this.options.serverPassword,
		};
		const state = this.transport.state;

		// Another server, account or ZNC network: its first registration
		// behind the bouncer is still to come (autojoin), like the saved
		// entry's (saved-networks.ts otherBouncerLogin).
		if (
			!sameBouncerAccount(merged, this.options) ||
			zncLogin(merged.serverPassword) !== zncLogin(this.options.serverPassword)
		) {
			this.bouncerSettled = false;
		}

		// New credentials have not proved themselves here yet.
		if (
			next.saslAccount !== this.options.saslAccount ||
			next.saslPassword !== this.options.saslPassword
		) {
			forgetLogin(this.uuid);
			this.saslUnexplainedRun = 0;
		}

		if (state === "open" || state === "connecting") {
			this.pendingOptions = merged;
			return;
		}

		this.pendingOptions = null;

		if (!this.endpointChanged(merged)) {
			this.options = merged;
			return;
		}

		this.transport.close(); // drops a pending reconnect
		this.reconfigure(merged);

		if (state === "reconnect-wait") {
			this.connect();
		}
	}

	private endpointChanged(next: IrcClientOptions): boolean {
		const o = this.options;
		return (
			next.host !== o.host ||
			next.port !== o.port ||
			next.tls !== o.tls ||
			(next.transport === "tcp") !== (o.transport === "tcp")
		);
	}

	/** Swap in settings edited while connected, if any (before a connect). */
	private applyPendingOptions(): boolean {
		const next = this.pendingOptions;

		if (!next) {
			return false;
		}

		this.pendingOptions = null;

		// Credentials edited while a login ran: that login may have succeeded
		// since and trusted the account again; the edited ones are unproven.
		if (
			next.saslAccount !== this.options.saslAccount ||
			next.saslPassword !== this.options.saslPassword
		) {
			forgetLogin(this.uuid);
			this.saslUnexplainedRun = 0;
		}

		if (this.endpointChanged(next)) {
			this.transport.close();
			this.reconfigure(next);
		} else {
			this.options = next;
		}

		return true;
	}

	// ------------------------------------------------------------------- STS

	private createTransport(): Transport {
		const transportOptions: TransportOptions = {
			url: this.url,
			subprotocols: ["text.ircv3.net", "binary.ircv3.net"],
		};

		if (this.options.transport === "tcp" && this.options.socketBridge) {
			// The trusted certificates are read at each dial, not now: a
			// certificate trusted after this transport was made counts.
			const trusted = () => this.certificatesToTrust();
			transportOptions.WebSocketImpl = shellSocketCtor(this.options.socketBridge, {
				host: tcpHostOf(this.options.host),
				port: this.options.port,
				tls: this.options.tls,
				get trust() {
					return trusted();
				},
			});
		}

		if (this.options.reconnect) {
			transportOptions.reconnect = this.options.reconnect;
		}

		return this.options.transportFactory
			? this.options.transportFactory(transportOptions)
			: new WsTransport(transportOptions);
	}

	/** Switch to `next` (port/tls) with a fresh transport; the old one is left to close. */
	private reconfigure(next: IrcClientOptions): void {
		this.settleClose(); // the old transport's close event will not reach us
		this.unsubscribeTransport();
		this.options = {...next};
		this.url = buildUrl(next.host, next.port, next.tls, next.transport);
		this.transport = this.createTransport();
		this.unsubscribeTransport = this.transport.on((ev) => this.onTransportEvent(ev));
	}

	/**
	 * Before every dial: a cached STS policy for the host turns `ws://` into
	 * `wss://`. The plain transport is closed (a retry it had pending must
	 * not dial) and a fresh one, not yet dialling, takes its place. True if
	 * it upgraded.
	 */
	private applyStsPolicy(): boolean {
		clearExpired();
		const upgraded = upgradeOptions(this.options);

		if (upgraded === this.options) {
			return false;
		}

		this.transport.close();
		this.reconfigure(upgraded);
		this.pushMessage(this.lobby, {text: t("connect.stsUpgrade", {port: upgraded.port})}, true);
		this.options.onStsUpgrade?.({port: upgraded.port, tls: true});
		return true;
	}

	/**
	 * After the final `CAP LS`, or a `CAP NEW` that names `sts` (the spec has
	 * the client store or update a policy it learns that way too): over
	 * `ws://` an `sts` with `port=` means drop the connection and come back
	 * over `wss://` on that port (once); over `wss://` a `duration=` caches /
	 * refreshes / removes the host's policy.
	 */
	private checkSts(msg: IrcMessage): boolean {
		if (msg.command !== "CAP") {
			return false;
		}

		const subcommand = (msg.params[1] ?? "").toUpperCase();
		const more = msg.params[2] === "*" && msg.params.length > 3;

		if ((subcommand !== "LS" && subcommand !== "NEW") || (subcommand === "LS" && more)) {
			return false; // not LS or NEW, or more LS lines follow
		}

		// Read before the CAP handler sees the line: this line's own value,
		// else (LS only) one an earlier line of the reply brought.
		const own = parseCapList(msg.params[msg.params.length - 1] ?? "").find(
			([name]) => name === "sts"
		);
		const raw = own ? own[1] : subcommand === "LS" ? this.caps.value("sts") : undefined;

		if (raw === undefined) {
			return false;
		}

		const value = parseStsValue(raw);

		if (this.options.tls) {
			if (value.duration !== undefined) {
				const host = stsHost(this.options);
				this.stsPolicy = holdPolicy(host, () =>
					applyDuration(host, this.options.port, value)
				);
			}

			return false;
		}

		if (value.port === undefined || this.stsUpgradeTried) {
			return false;
		}

		this.stsUpgradeTried = true;
		this.pushMessage(this.lobby, {text: t("connect.stsReconnect", {port: value.port})}, true);
		const secure = {tls: true, port: value.port};

		// Settings edited during this connection for this host keep the
		// secure endpoint; an edit to another host is left alone.
		const pending = this.pendingOptions;

		if (
			pending &&
			(pending.transport === "tcp") === (this.options.transport === "tcp") &&
			policyHost(pending.host) === policyHost(this.options.host)
		) {
			this.pendingOptions = {...pending, ...secure};
		}

		this.closeExplained = true; // the line above says why
		this.disconnect("STS upgrade");
		// Not the user's quit: channels joined so far (a `CAP NEW` after
		// registration) are rejoined quietly, as after a lost connection.
		this.quitting = false;
		this.reconfigure({...this.options, ...secure}); // tears the old session down
		this.connect();
		return true;
	}

	private onTransportEvent(ev: TransportEvent): void {
		switch (ev.type) {
			case "open":
				if (this.options.tls) {
					const host = stsHost(this.options);
					this.stsPolicy = holdPolicy(host, () => getPolicy(host));
				} else {
					this.stsPolicy = undefined;
				}
				this.onOpen();
				break;
			case "line":
				this.noteSyncLine();
				this.handleLine(ev.line);
				break;
			case "close":
				this.onClose(ev.code, ev.reason, ev.willReconnect, ev.delayMs);
				break;
			case "reconnecting":
				this._state = "connecting";
				this.bus.dispatch("connecting");

				// The server's throttle or no network here: the close before
				// this event did not know why it would wait. Or the wait was
				// pushed back past another dial to the host (transport.ts).
				if (ev.reason || ev.spaced) {
					this.retryAt = Date.now() + ev.delayMs;
					this.retryReason = ev.reason;
					this.announceStatus();
				}

				// No network: say so once, and wait for it.
				if (ev.reason === "offline") {
					if (!this.offlineNoted) {
						this.offlineNoted = true;
						this.pushMessage(this.lobby, {text: t("connect.offlineWaiting")}, true);
					}

					break;
				}

				this.pushMessage(
					this.lobby,
					{
						// A stable connection's loss retries at once (transport.ts).
						text:
							ev.reason === "throttled"
								? t("connect.reconnectWaitThrottled", {
										seconds: Math.round(ev.delayMs / 1000),
										attempt: ev.attempt,
								  })
								: ev.delayMs < 500
								? t("connect.reconnectNow", {attempt: ev.attempt})
								: t("connect.reconnectIn", {
										seconds: Math.round(ev.delayMs / 1000),
										attempt: ev.attempt,
								  }),
					},
					true
				);
				break;
			case "retry":
				// A policy learned since this transport was made (by another
				// network or tab on the host) takes this dial: the plain
				// transport is closed, so it does not dial after this event.
				// The scheduled retry is dialling now: no due time any more.
				// (Before the upgraded dial below, whose own failure may set one.)
				this._state = "connecting";
				this.retryAt = undefined;
				this.retryReason = undefined;

				if (this.applyStsPolicy()) {
					this.transport.connect();
				}

				this.announceStatus();
				this.pushMessage(
					this.lobby,
					{
						text: t("connect.connectingToAttempt", {
							host: this.options.host,
							port: this.options.port,
							attempt: ev.attempt,
						}),
					},
					true
				);
				break;
			case "error":
				// Always followed by a close event, which is where we report.
				this.lastTransportError = ev.message;
				this.lastCertificate = ev.certificate;
				break;
		}
	}

	/** The ident USER asks for: the configured one, or one made from the nick. */
	private get registrationIdent(): string {
		return this.options.username || sanitizeIdent(this.options.nick);
	}

	/** Transport open: fresh negotiation state, then CAP LS / NICK / USER. */
	private onOpen(): void {
		this._state = "registering";
		this.offlineNoted = false;
		this.connected = false;
		this.welcomed = false;
		this.serverVersion = undefined; // this connection's 004 says again
		this.fakeLag.stop();
		this.retryAt = undefined;
		this.retryReason = undefined;
		this.closeHintShown = false;
		this.isupport.reset();
		this.learnedNickLen = undefined;
		this.authtoken.clear("Reconnecting");
		this.motdBuffer = null;
		this.motdForFeatured = "unsent";
		this.channelList.reset();
		this.bans.reset();
		this.host = "";
		// Not the ident the last connection learned: that is the server's
		// ("~rdrake" when unverified), and Ergo refuses it in USER (468).
		this.ident = this.registrationIdent;
		this.account = "";
		// Only this connection's SASL exchange says we logged in: a network
		// edited to "No authentication", or left without credentials, runs
		// none, and must not count as logged in on the last connection's word.
		this.saslOk = false;
		this.persistenceHold = false;
		this.persistenceSetting = undefined;
		this.bouncerAlias = false;
		this.attachCursor = undefined;
		this.serverReplay = false;
		this.cursorUnknown = false;
		this.replayIds = undefined;
		this.endSasl();

		if (this.refusedWithoutLogin()) {
			return;
		}

		this.requestOAuthToken();

		// SASL was picked for this network but there is nothing to log in
		// with: say so before registering as a stranger.
		if (
			this.options.sasl &&
			!this.saslMechanism &&
			this.saslFailed(t("connect.saslReason.noCredentials"))
		) {
			return;
		}

		this.caps = this.createCaps();

		for (const line of this.caps.start()) {
			this.send(line);
		}

		// Before NICK/USER, as registration requires; trailing, so spaces survive.
		if (this.options.serverPassword) {
			this.send(trailingLine("PASS", [this.options.serverPassword]));
		}

		this.send(formatLine({command: "NICK", params: [this.nick]}));
		this.send(trailingLine("USER", [this.ident, "0", "*", this.options.realname || this.nick]));
	}

	// ------------------------------------------------------------------ SASL

	/** The mechanism the user configured, or null for none. */
	private get saslMechanism(): SaslMechanism | null {
		switch (this.options.sasl) {
			case "plain":
				return this.options.saslAccount && this.options.saslPassword ? "PLAIN" : null;
			case "external":
				return "EXTERNAL";
			case "oauthbearer":
				// The deploy's provider (config.json `auth`), and only on the
				// deploy's own server (oauth.ts tokenKeeperFor): anywhere else
				// there is nothing to sign in with.
				return tokenKeeperFor(this.oauthEndpoint) ? "OAUTHBEARER" : null;
			default:
				return null;
		}
	}

	/**
	 * Deploy policy: when the user picked SASL, does the login have to
	 * succeed for the connection to go ahead? `config.json`'s
	 * `features.saslDisconnectOnFail` (default true) decides; a caller may
	 * override it per network through {@link ConnectOptions}.
	 */
	private get saslRequired(): boolean {
		// A deploy that lets only accounts in has no "carry on as a stranger".
		return (
			accountRequired() ||
			(this.options.saslDisconnectOnFail ?? brandingFeatures().saslDisconnectOnFail)
		);
	}

	/**
	 * A deploy that lets only accounts in (branding.ts `accountRequired`),
	 * and a network set to log in with nothing: however it came to be — a
	 * saved entry from when guests were welcome, `/server <host>`, "No
	 * authentication" in its settings — it could only register as the
	 * stranger the deploy turned away. Say so, stand its autoconnect down
	 * (`onSaslRejected`: it can never connect as it is) and, when the
	 * socket is already open, close it before NICK/USER. Final.
	 *
	 * A login that is set but empty is not this: it is a SASL failure
	 * (`connect.saslReason.noCredentials`), reported as one.
	 *
	 * Returns true when it refused, so callers stop there.
	 */
	private refusedWithoutLogin(): boolean {
		if (this.options.sasl || !accountRequired()) {
			return false;
		}

		const reason = t("connect.accountRequired", {host: this.options.host});
		this.pushMessage(this.lobby, {type: MessageType.ERROR, text: reason}, true);
		// The view goes to the lobby that says why, as for a refused login.
		this.bus.dispatch("network:aborted", {network: this.uuid, reason});
		this.options.onSaslRejected?.();

		// An open socket (onOpen) or a pending redial: closed or called off.
		if (this.transport.state !== "closed") {
			this.disconnect("Sign-in required");
		}

		return true;
	}

	/**
	 * SASL was asked for and did not succeed. Always reported — silently
	 * registering as a stranger when the user asked to log in hides
	 * everything from a typo in the password to services being down — and,
	 * unless the deploy turned {@link saslRequired} off, never carried on
	 * with: QUIT instead of connecting unauthenticated.
	 *
	 * What comes after the QUIT depends on `cause`:
	 *
	 * - `server`: the server could not check the login — our timeout, its
	 *   own (`904 … request timed out`, which comes first: nefarious2 waits
	 *   10 s, we wait 12), its services unreachable or gone mid-exchange.
	 *   Retrying is exactly right: the socket is dropped as lost
	 *   (`transport.abandon`) and the usual reconnect follows, so the
	 *   foreground poke and the schedule keep working on it instead of
	 *   leaving the network for the user to reconnect by hand.
	 * - `unavailable`: no usable `sasl` cap, or a NAK. nefarious2 stops
	 *   offering the cap while its services are split, so on a network where
	 *   this login has worked before ({@link loginTrusted}) it is the server
	 *   and is retried like `server`; anywhere else it is a server that does
	 *   not do SASL, and final.
	 * - `unexplained`: a plain 904, which nefarious2 sends for a wrong
	 *   password and for a Keycloak it cannot reach alike. A login that has
	 *   worked here is given `SASL_TRUSTED_RETRIES` more connections; then,
	 *   and for any other login, it is a refusal.
	 * - `refused` (the default): final. Missing credentials, 902/905/907.
	 *
	 * A final failure stays down. One that follows the trusted retries keeps
	 * the trust and the autoconnect: a Keycloak outage reads as a bare 904
	 * for its whole length (and nefarious2 withdraws and re-offers `sasl`
	 * meanwhile, so the retries are rarely the uninterrupted run the name
	 * suggests), and a cold start after it must still dial. Any other final
	 * failure forgets the login and turns autoconnect off (manager.ts
	 * `onSaslRejected`): the same credentials would be refused at every
	 * page load.
	 *
	 * Nothing beyond the report once the user has disconnected: the socket
	 * is theirs to close, and a close report held back for a retry that
	 * never comes would swallow the next real drop's.
	 *
	 * Returns true when it dropped the connection, so callers stop there.
	 */
	private saslFailed(reason: string, cause: SaslFailureCause = "refused"): boolean {
		this.pushMessage(
			this.lobby,
			{type: MessageType.ERROR, text: t("connect.saslFailed", {reason})},
			true
		);

		if (!this.saslRequired) {
			return false;
		}

		if (this.isQuitting) {
			return true;
		}

		const trusted = loginTrusted(this.uuid, this.options.saslAccount ?? "");

		if (this.saslRetries(cause, trusted) && this.transport.abandon) {
			this.pushMessage(
				this.lobby,
				{
					type: MessageType.ERROR,
					text: t("connect.saslQuitHintRetry", {host: this.options.host}),
				},
				true
			);

			if (this.transport.state === "open") {
				this.transport.send(trailingLine("QUIT", ["SASL authentication failed"]));
			}

			this.closeExplained = true;
			this.transport.abandon(`SASL failed (${cause})`);
			return true;
		}

		// The trusted retries ran out: this connection gives up, the login
		// and its autoconnect stay (see above), and the next connect gets
		// the retries again.
		const keepsLogin = cause === "unexplained" && trusted;
		this.saslUnexplainedRun = 0;

		if (!keepsLogin) {
			forgetLogin(this.uuid);
		}

		this.pushMessage(
			this.lobby,
			{
				type: MessageType.ERROR,
				text: t("connect.saslQuitHint", {host: this.options.host}),
			},
			true
		);
		this.pushMessage(
			this.lobby,
			{text: keepsLogin ? saslTrustedGaveUpHint() : saslRequiredHint()},
			true
		);

		// ZNC before 1.10 has no client SASL (`behindZnc` is set only at
		// registration): its login is the server password,
		// `username/network:password`.
		if (
			cause === "unavailable" &&
			!this.options.serverPassword &&
			offersZncCaps(this.caps.available)
		) {
			this.pushMessage(this.lobby, {text: t("connect.serverPasswordHint")}, true);
		}
		// The connect flow has already opened an autojoin channel; the reason
		// this network is empty is in the lobby, so the view goes there (or,
		// on a deploy with a sign-in panel, back to the panel: `sasl`).
		this.bus.dispatch("network:aborted", {network: this.uuid, reason, sasl: cause});

		if (!keepsLogin) {
			this.options.onSaslRejected?.();
		}

		this.disconnect("SASL authentication failed");
		return true;
	}

	/**
	 * 464 before 001: the server (often a bouncer: ZNC answers a client with
	 * no PASS this way, then waits) wants a server password, or refused the
	 * one sent. Every connection would get the same answer, so this one
	 * stops, says why, and the entry stops connecting by itself. After 001 a
	 * 464 is an ordinary error (OPER with the wrong password).
	 */
	serverPasswordFailed(): void {
		if (this.welcomed || this.isQuitting) {
			return;
		}

		const host = this.options.host;
		const sent = !!this.options.serverPassword;
		this.pushMessage(
			this.lobby,
			{
				type: MessageType.ERROR,
				text: sent
					? t("connect.serverPasswordRefused", {host})
					: t("connect.serverPasswordNeeded", {host}),
			},
			true
		);
		this.pushMessage(this.lobby, {text: t("connect.serverPasswordHint")}, true);
		this.closeExplained = true;
		this.bus.dispatch("network:aborted", {
			network: this.uuid,
			reason: sent ? "server password refused" : "server password required",
		});
		this.options.onServerPasswordRejected?.();
		this.disconnect(sent ? "Server password refused" : "Server password required");
	}

	/**
	 * The bouncer refused to bind this connection to its network (`FAIL
	 * BOUNCER INVALID_NETID`): the network was deleted there, from this or
	 * another client. Every connection would get the same answer, so this one
	 * stops, says why, and the entry stops connecting by itself; the user can
	 * remove it. soju would otherwise carry on with an unbound login that
	 * joins nothing.
	 */
	bouncerNetworkGone(): void {
		if (this.isQuitting) {
			return;
		}

		this.pushMessage(
			this.lobby,
			{type: MessageType.ERROR, text: t("bouncer.networkGone")},
			true
		);
		this.closeExplained = true;
		this.bus.dispatch("network:aborted", {
			network: this.uuid,
			reason: "bouncer network deleted",
		});
		this.options.onBouncerNetworkGone?.();
		this.disconnect("Bouncer network deleted");
	}

	/** Whether a SASL failure of this kind is worth another connection (see saslFailed). */
	private saslRetries(cause: SaslFailureCause, trusted: boolean): boolean {
		switch (cause) {
			case "server":
				return true;
			case "unavailable":
				return trusted;
			case "unexplained":
				if (!trusted || this.saslUnexplainedRun >= SASL_TRUSTED_RETRIES) {
					return false;
				}

				this.saslUnexplainedRun++;
				return true;
			default:
				return false;
		}
	}

	/** Why the server's `sasl` cap cannot carry `mechanism`, for the report. */
	private saslUnavailable(mechanism: SaslMechanism): string {
		const offered = this.caps.value("sasl");

		if (offered === undefined || offered === "") {
			return t("connect.saslReason.unavailable");
		}

		return t("connect.saslReason.wrongMechanism", {offered, mechanism});
	}

	/**
	 * A negotiator that also asks for `sasl` (when usable) and runs SASL
	 * before `CAP END`. The `accept` hook drops a cap whose 302 value says
	 * we cannot use it: a `sasl` without our mechanism, a `draft/multiline`
	 * without both of its limits (multiline.ts).
	 */
	private createCaps(): CapNegotiator {
		const mechanism = this.saslMechanism;

		const accept = (name: string, value: string): boolean => {
			if (name === MULTILINE_CAP) {
				return parseMultilineValue(value) !== undefined;
			}

			if (name === "sasl") {
				return mechanism !== null && mechanismOffered(mechanism, value);
			}

			// The network list's updates are the control connection's: a
			// bound network ignores them, and soju would send them to each.
			if (name === BOUNCER_NOTIFY_CAP) {
				return !this.options.bouncerNetId;
			}

			return true;
		};

		const caps = new CapNegotiator({
			...SEANCE_CAPS,
			wanted: mechanism ? [...SEANCE_CAPS.wanted, "sasl"] : SEANCE_CAPS.wanted,
			accept,
		});

		caps.isRegistered = () => this.isWelcomed;

		if (mechanism) {
			caps.beforeEnd = () => this.startSasl(mechanism);
			// The same deadline covers the wait for the sasl ACK.
			caps.onHold = () => this.armSaslTimer();
		}

		// The shared metadata, subscribed before registration where the server
		// allows it, and the away state, declared right before `CAP END`
		// (presence.ts).
		caps.finalLines = () => {
			const lines: string[] = [];
			const metadata = caps.value("draft/metadata-2");

			if (
				!this.isQuitting &&
				this.socketOpen &&
				this.saslOk &&
				metadata !== undefined &&
				metadata.split(",").includes("before-connect") &&
				// It needs batch: nefarious2 takes a SUB before batch is
				// ACKed, but drops it if batch is off when registration ends.
				(caps.hasCapability("draft/metadata-2") ||
					(caps.isRequesting("draft/metadata-2") &&
						(caps.enabled.has("batch") || caps.isRequesting("batch"))))
			) {
				this.metadataSubscribed = true;
				this.metadataBeforeConnect = true;
				this.presence.syncStale = mayHaveMissed(
					Math.max(this.syncLineAt ?? -Infinity, lastInSync(this.uuid) ?? -Infinity),
					Date.now()
				);
				const avatar = avatarSubKeys(this);
				lines.push(
					[
						`METADATA * SUB ${MUTE_KEY} ${PRESENCE_KEY} ${MODE_KEY} ${CLOSED_KEY} ${SYNC_KEY}`,
						...avatar,
					].join(" ")
				);

				if (avatar.length > 0) {
					expectAvatarSub(this);
				}
			}

			// Bound to one of a bouncer's networks (bouncer.ts): said before CAP END.
			const bind = bindLine(this);

			if (bind) {
				lines.unshift(bind);
			}

			const line = registrationAwayLine(this);
			return line ? [...lines, line] : lines;
		};

		return caps;
	}

	/**
	 * `beforeEnd` hook: open the exchange once the server has ACKed `sasl`
	 * (caps.ts holds it back until every REQ is answered). A server that
	 * offers no usable `sasl` is a SASL failure like any other: the user
	 * asked to log in and will not be logged in.
	 */
	private startSasl(mechanism: SaslMechanism): string[] {
		if (!this.caps.hasCapability("sasl")) {
			this.saslCapLost(mechanism);
			return [];
		}

		const answer = this.oauthAnswer;

		if (mechanism === "OAUTHBEARER" && answer && "error" in answer) {
			this.oauthFailed(answer.error);
			return [];
		}

		const token =
			mechanism === "OAUTHBEARER" && answer && "token" in answer ? answer : undefined;

		if (token) {
			this.oauthSent = {token: token.token, refreshed: !!token.refreshed};
		}

		this.sasl = new SaslAuth(mechanism, {
			account: this.options.saslAccount,
			password: this.options.saslPassword,
			token: token?.token,
		});
		this.armSaslTimer();
		return this.sasl.start();
	}

	/**
	 * OAUTHBEARER: ask the provider for a token as the socket opens. The
	 * answer goes to the exchange if it is already waiting for it (sasl.ts
	 * `supplyToken`), else {@link startSasl} reads it.
	 */
	private requestOAuthToken(): void {
		this.oauthRequest = null;
		this.oauthAnswer = null;
		this.oauthSent = null;
		const keeper =
			this.options.sasl === "oauthbearer" ? tokenKeeperFor(this.oauthEndpoint) : null;

		if (!keeper) {
			return;
		}

		const asked = keeper.token().then((answer) => this.forThisAccount(answer));
		this.oauthRequest = asked;
		void asked.then((answer) => {
			// A later connection has its own request, and a closed one none.
			if (this.oauthRequest !== asked) {
				return;
			}

			this.oauthAnswer = answer;

			if (!this.sasl || this.sasl.done) {
				return;
			}

			if ("error" in answer) {
				this.oauthFailed(answer.error);
				return;
			}

			this.oauthSent = {token: answer.token, refreshed: !!answer.refreshed};
			this.saslProgress(this.sasl.supplyToken(answer.token));
		});
	}

	/**
	 * A token for another account than this network's (someone signed in
	 * with the provider as someone else, in another tab) is not used: the
	 * network would come up as that person with this one's channels and
	 * history. Only signing in again as the right account helps.
	 */
	private forThisAccount(answer: TokenAnswer): OAuthAnswer {
		const expected = this.options.saslAccount;

		if (
			"token" in answer &&
			expected &&
			answer.account &&
			this.casefold(answer.account) !== this.casefold(expected)
		) {
			return {error: "account"};
		}

		return answer;
	}

	/** The endpoint this network dials, as the provider's tokens are gated on it (oauth.ts). */
	private get oauthEndpoint(): {host: string; port: number; tls: boolean} {
		return {host: this.options.host, port: this.options.port, tls: this.options.tls};
	}

	/**
	 * No token to log in with: the provider could not be reached (retried
	 * like a server that could not check the login), or there is no sign-in
	 * left and only the user can make one (final). An exchange already open
	 * is aborted; before one is, it is a failure like a missing `sasl` cap.
	 */
	private oauthFailed(error: "signin" | "unavailable" | "account"): void {
		const reason =
			error === "signin"
				? t("connect.saslReason.signInAgain")
				: error === "account"
				? t("connect.saslReason.otherAccount", {account: this.options.saslAccount})
				: t("connect.saslReason.providerUnavailable");
		const cause: SaslFailureCause = error === "unavailable" ? "server" : "refused";

		if (this.sasl && !this.sasl.done) {
			this.saslProgress(this.sasl.abort(reason), cause);
			return;
		}

		this.clearSaslTimer();
		this.saslOk = false;
		this.saslFailed(reason, cause);
	}

	/** `sasl` did not end up enabled (not offered usably, NAKed or DELed): fail as `unavailable`. */
	private saslCapLost(mechanism: SaslMechanism): boolean {
		// The ACK wait's deadline has nothing left to wait for.
		this.clearSaslTimer();
		this.saslOk = false;
		// Offered with our mechanism, so we asked for it: the server NAKed it.
		const refused = mechanismOffered(mechanism, this.caps.value("sasl"));
		return this.saslFailed(
			refused ? t("connect.saslReason.capRefused") : this.saslUnavailable(mechanism),
			"unavailable"
		);
	}

	/**
	 * Apply what the state machine returned for one inbound line (called by
	 * handlers/sasl.ts), or for the exchange ending without one: the timer
	 * running out (`server`), the server NAKing `sasl` (`unavailable`).
	 */
	saslProgress(result: SaslResult, ended?: SaslFailureCause): void {
		for (const line of result.send) {
			this.send(line);
		}

		if (result.info) {
			this.pushMessage(this.lobby, {text: result.info}, true);
		}

		if (!result.done) {
			this.armSaslTimer();
			return;
		}

		const responded = this.sasl?.responded ?? false;
		this.endSasl();

		if (!result.ok) {
			this.saslOk = false;

			// A token the server would not take (a 904 after it went out, not
			// a timeout or an abort): the next login asks the provider for a
			// new one rather than offering the same again. A token that was
			// not fresh from the provider gets that one more try, as a
			// server-side failure; a fresh one refused is final.
			const sent = this.oauthSent;
			const tokenRefused =
				this.options.sasl === "oauthbearer" &&
				sent !== null &&
				responded &&
				!result.retryable &&
				!ended;

			if (tokenRefused) {
				tokenKeeperFor(this.oauthEndpoint)?.dropAccessToken(sent.token);
			}

			const cause: SaslFailureCause =
				ended ??
				(result.retryable || (tokenRefused && !sent.refreshed)
					? "server"
					: result.unexplained
					? "unexplained"
					: "refused");

			if (this.saslFailed(result.error ?? t("connect.saslReason.unknown"), cause)) {
				return;
			}
		} else {
			this.saslOk = true;
			this.saslUnexplainedRun = 0;
			trustLogin(this.uuid, this.options.saslAccount ?? "");

			// Logged in with the provider's token: keep its sign-in alive
			// while connected, so a reconnect later still has one (oauth.ts).
			if (this.options.sasl === "oauthbearer") {
				tokenKeeperFor(this.oauthEndpoint)?.hold(this);
			}

			// The one window `PERSISTENCE ATTACH` fits in: the server refuses
			// it without an account and again once we are registered. It goes
			// out in the same flush as `CAP END`, before it (persistence.ts).
			this.offerAttachCursor();
		}

		for (const line of this.caps.end()) {
			this.send(line);
		}
	}

	/**
	 * Hand the server the newest msgid we hold so it replays the gap itself
	 * (`PERSISTENCE ATTACH default <msgid>`). Nothing is sent when the server
	 * does not advertise the `attach-cursor` token or we have no cursor, and
	 * the reply (or its absence) decides whether catchup.ts stands down —
	 * see handlers/persistence.ts.
	 */
	private offerAttachCursor(): void {
		const line = attachCursorLine(this);

		if (line && this.send(line)) {
			this.attachCursor = this.cursor?.msgid;
		}
	}

	/** Give up on an exchange in progress (e.g. the server NAKed `sasl`) and finish CAP. */
	abortSasl(reason: string): void {
		if (this.sasl && !this.sasl.done) {
			this.saslProgress(this.sasl.abort(reason), "unavailable");
		}
	}

	private armSaslTimer(): void {
		this.clearSaslTimer();
		this.saslTimer = setTimeout(() => {
			this.saslTimer = null;

			if (this.sasl && !this.sasl.done) {
				this.saslProgress(this.sasl.abort(t("connect.saslReason.timeout")), "server");
			} else if (!this.sasl && !this.caps.done && this.saslMechanism) {
				// Still waiting on the REQ replies: nothing was opened, so there
				// is nothing to abort. If `sasl` itself is already settled as
				// unusable (NAKed, DELed), that is the answer, whatever reply
				// is still missing; otherwise the server is slow.
				const settled = !this.caps.hasCapability("sasl") && !this.caps.isRequesting("sasl");
				const dropped = settled
					? this.saslCapLost(this.saslMechanism)
					: this.saslFailed(t("connect.saslReason.timeout"), "server");

				if (!dropped) {
					for (const line of this.caps.end()) {
						this.send(line);
					}
				}
			}
		}, SASL_TIMEOUT_MS);
	}

	private clearSaslTimer(): void {
		if (this.saslTimer !== null) {
			clearTimeout(this.saslTimer);
			this.saslTimer = null;
		}
	}

	private endSasl(): void {
		this.clearSaslTimer();
		this.sasl = null;
	}

	/**
	 * Run the teardown of a socket {@link disconnect} closed now, instead of
	 * when its close event comes: the caller is about to redial or swap the
	 * transport, after which that event never arrives.
	 */
	private settleClose(): void {
		if (this.closeUnreported) {
			this.onClose(1000, "", false);
		}
	}

	private onClose(code: number, reason: string, willReconnect: boolean, delayMs?: number): void {
		this.closeUnreported = false;
		tokenKeeper()?.release(this);
		// A token that comes after the close feeds no exchange.
		this.oauthRequest = null;
		const phase = this._state;
		const wasUp = phase !== "disconnected";
		this._state = "disconnected";
		this.connected = false;
		this.welcomed = false;
		this.fakeLag.stop();
		this.background.clear();
		avatarsClosed(this);

		this.clearMuteRead();

		if (this.syncLineAt !== null) {
			setInSync(this.uuid, this.syncLineAt);
		}

		// Unknown until read again: the snapshot below stops counting it.
		this.muteKnown = false;
		this.presenceKnown = false;
		this.presenceServer = null;
		this.globalKnown = false;
		this.globalServer = null;
		this.closedKnown = false;
		this.syncPointer = undefined;
		this.syncSetPending = false;
		this.syncSetQueued = false;
		this.syncPointerRead();
		this.metadataSubscribed = false;
		this.metadataBeforeConnect = false;
		this.mutePending.length = 0;
		// A tier asked for on this connection is not re-sent on the next.
		this.payloadPending = null;
		presenceClosed(this);
		// No echo comes for a marker the worker's relay is waiting on.
		markReadsClosed(this);
		// The wait before the transport's retry, for the UI to count down;
		// an immediate retry has nothing worth counting. Whether it is the
		// server's throttle comes with the `reconnecting` that follows.
		this.retryReason = undefined;
		this.retryAt =
			willReconnect && delayMs !== undefined && delayMs > 0
				? Date.now() + delayMs
				: undefined;
		this.stsUpgradeTried = false;
		this.endSasl();
		this.authtoken.clear();

		// An opened secure connection reschedules its host's policy, also an
		// expired one; a dial that never opened leaves the store alone.
		if (this.options.tls && (phase === "registering" || phase === "registered")) {
			refreshPolicy(stsHost(this.options), this.stsPolicy);
		}

		this.stsPolicy = undefined;

		resetBatches(this);
		// Before resetMultiline, which takes the copies of what it had queued
		// down without a word: every copy still waiting is reported here, with
		// the reason, where it was typed.
		resetPending(this, t("pending.connectionLost"));
		resetMultiline(this);
		// Replies the close cut off before their end numeric never end.
		resetWhois(this);
		this.forgetProfile();
		resetWho(this);
		resetModeLists(this);
		abortHistory(this);
		resetSearches(this);
		clearTimeout(this.rejoinTimer);
		cancelCatchup(this);
		cancelRestoration(this);
		this.cursor = this.heldCursor ?? this.cursor; // cut off mid-replay
		this.heldCursor = undefined;
		this.saveCursor(); // the newest one must not die with the connection
		void this.conversations.flush();
		this.noticeLog.flush();
		resetRequests(this);
		resetServiceReplies(this);
		resetOper(this);
		this.serverReplay = false;
		this.cursorUnknown = false;
		this.replayIds = undefined;
		this.clearPendingEdits();
		this.clearTyping();

		for (const chan of this.channels) {
			chan.users.clear();
			chan.namesBuffer = null;

			// A marker the socket died holding goes out once we are back.
			if (chan.markReadTimer !== null) {
				chan.markReadDeferred = true;
			}

			cancelMarkRead(chan);

			// An account may read it on another device meanwhile: a `*`
			// answer no longer holds (a server that volunteers the marker
			// after JOIN still drops the query, catchup.ts).
			if (this.options.saslAccount) {
				chan.markerAnswered = false;
			}

			if (chan.type === ChanType.CHANNEL) {
				// Dropped, not our QUIT: the re-JOIN is state, not news (Channel.rejoining).
				// Still so when this dial never got as far as the JOIN (a
				// refused socket, a page load without a network).
				chan.rejoining =
					!this.quitting && (chan.state === ChanState.JOINED || chan.rejoining);
				chan.state = ChanState.PARTED;
				chan.replayCovered = false;
			}
		}

		this.bus.dispatch("network:status", {
			network: this.uuid,
			connected: false,
			connecting: willReconnect,
			secure: this.options.tls,
			...(this.retryAt !== undefined ? {retryAt: this.retryAt} : {}),
			...(this.retryReason ? {retryReason: this.retryReason} : {}),
		});

		// Offline, and the lobby has said so: each failed try says nothing new.
		const quiet = this.offlineNoted && isOffline();

		if (wasUp && !quiet) {
			if (this.closeExplained) {
				// We dropped the socket ourselves and said why just before.
				this.closeExplained = false;
			} else if (this.quitting) {
				this.pushMessage(this.lobby, {text: t("connect.disconnected")}, true);
			} else {
				const report = describeClose({
					url: this.url,
					host: this.options.host,
					phase,
					code,
					reason,
					errorMessage: this.lastTransportError,
					pageProtocol: globalThis.location?.protocol,
					willReconnect,
				});
				this.pushMessage(this.lobby, {type: MessageType.ERROR, text: report.text}, true);

				// Offline, the hint's causes (server, port, certificate) are not it.
				if (report.hint && !this.closeHintShown && !isOffline()) {
					this.closeHintShown = true;
					this.pushMessage(this.lobby, {text: report.hint}, true);
				}
			}
		}

		this.lastTransportError = undefined;
		const certificate = this.lastCertificate;
		this.lastCertificate = undefined;

		// A certificate the shell would not trust: the next dial would be
		// refused the same way (the transport does not retry it), so ask.
		if (certificate && !willReconnect) {
			this.options.onUntrustedCertificate?.(certificate);
		}

		// Settings edited during this connection: reconnect with them instead
		// of letting the transport retry the old address.
		if (willReconnect && this.pendingOptions) {
			const moved = this.endpointChanged(this.pendingOptions);
			this.applyPendingOptions();

			if (moved) {
				this.connect(); // replaces the old transport's retry
			}
		}
	}

	/** Called by the 376/422 handler once registration has completed. */
	onRegistered(): void {
		if (this.connected) {
			return;
		}

		this.connected = true;
		this.behindZnc = offersZncCaps(this.caps.available);
		this._state = "registered";

		const first = this.channels.find((chan) => chan.type === ChanType.CHANNEL);
		const networks = this.options.networksForInit
			? this.options.networksForInit()
			: [this.network];
		this.bus.dispatch("init", {active: (first ?? this.lobby).id, networks});
		this.bus.dispatch("network:status", {
			network: this.uuid,
			connected: true,
			connecting: false,
			secure: this.options.tls,
		});
		this.bus.dispatch("commands", commandNames());
		if (this.metadataBeforeConnect && !this.caps.hasCapability("draft/metadata-2")) {
			// The SUB went out before CAP END while batch was still asked
			// for, and batch was refused: nefarious2 drops it then.
			this.metadataSubscribed = false;
			this.metadataBeforeConnect = false;
		}

		presenceRegistered(this);
		this.scheduleMuteRead();
		flushDeferredMarkRead(this);
		operRegistered(this);

		if (this.caps.enabled.size > 0) {
			this.pushMessage(
				this.lobby,
				{
					text: t("connect.enabledCaps", {
						caps: Array.from(this.caps.enabled).join(", "),
					}),
					// Names like `soju.im/search` are not addresses.
					plain: true,
				},
				true
			);
		}

		// Whatever a bouncer says in the next few seconds is setup chatter,
		// on any build (persistence.ts).
		beginSettling(this);

		// Queries have no JOIN to hang it on: a `more` page the last
		// connection died on is asked again here (channels: catchup.ts).
		for (const chan of this.channels) {
			if (chan.type === ChanType.QUERY) {
				retryLostHistory(this, chan);
			}
		}

		// Web Push availability (draft/webpush): announce the server's VAPID
		// key (or its absence) so webpush.ts can re-register a stored
		// subscription and the Settings UI can tell the two cases apart. The
		// WEBPUSH REGISTER itself is emitted later through the bus — a
		// REGISTER sent before CAP END is silently dropped by nefarious2.
		// A bouncer's control connection: what networks it has (bouncer.ts).
		this.bouncerNetworks.clear();
		this.bouncerSaslNoted = false;
		this.bouncerOverNoted.clear();
		listNetworks(this);

		this.dispatch("webpush:available", {
			network: this.uuid,
			vapid: this.webpushVapid(),
			sasl: this.saslOk,
			manage: this.saslOk && canManagePush(this),
		});

		if (this.persistenceHold || this.serverReplay) {
			// The server may be about to restore the channels of our held
			// session (a draft/persistence batch right behind the MOTD, or
			// the replay our ATTACH cursor asked for): JOIN only what it does
			// not restore, once that batch is in.
			awaitRestoration(this);
		} else if (this.persistenceSetting === "ON") {
			// A setting of ON that is not in force (`STATUS ON OFF`) is most
			// often an alias of another device's live session, which nefarious2
			// only says after the MOTD (`NOTE BOUNCER ALIAS_ATTACHED`), in the
			// same call that sent the MOTD and right before the channels
			// (bounce_setup_local_alias): it is already on the wire, and the
			// note extends the wait. Otherwise nothing comes, so a short wait.
			awaitRestoration(this, RESTORE_QUIET_MS);
		} else {
			this.restorationSettled();
		}
	}

	/**
	 * This connection goes through a bouncer that keeps its own channel list:
	 * soju (`BOUNCER_NETID`, `soju.im/bouncer-networks`) or ZNC
	 * ({@link offersZncCaps}). What it holds is what the user is in, on every device.
	 */
	get behindBouncer(): boolean {
		return (
			this.behindZnc ||
			this.isupport.tokens.has("BOUNCER_NETID") ||
			this.caps.available.has(BOUNCER_NETWORKS_CAP)
		);
	}

	/**
	 * Registration's restoration is in, or was never coming: opt into
	 * session persistence if that still does something, then JOIN what the
	 * server did not give back. Once per connection (persistence.ts).
	 */
	restorationSettled(): void {
		// `PERSISTENCE SET ON` creates the server's bouncer session and turns
		// its hold on, which is what draft/webpush triggers fire against. It
		// needs the account flag, so it only goes out post-registration (a SET
		// sent before CAP END is answered FAIL ACCOUNT_REQUIRED), and it is
		// idempotent — so it is skipped when it would change nothing: every
		// command after 001 costs fake lag (fakelag.ts).
		if (
			this.caps.hasCapability(PERSISTENCE_CAP) &&
			this.options.saslAccount &&
			// The setting is ON and in force, or this connection is an alias of
			// a session that is (it reads `ON OFF`: the alias is not held, the
			// session is). A setting of ON not in force otherwise (no session,
			// bouncer off) still asks, since SET ON is what creates the session.
			!(this.persistenceSetting === "ON" && (this.persistenceHold || this.bouncerAlias))
		) {
			// Flag the ack + STATUS echo as ours: handlers/persistence.ts
			// swallows them (the user never typed anything).
			this.persistenceAutoSetPending = true;
			this.send(persistenceEnableLine());
		}

		this.autojoin();
	}

	private rejoinTimer: ReturnType<typeof setTimeout> | undefined;

	/**
	 * The server lets an address into only so many channels at once (439): ask
	 * again for all that are missing once the newest wait is over. One timer,
	 * because every refusal lengthens the wait, and a long one comes without a 439.
	 */
	rejoinIn(seconds: number): void {
		clearTimeout(this.rejoinTimer);
		this.rejoinTimer = setTimeout(() => this.autojoin(), (seconds + 1) * 1000);
	}

	/**
	 * JOIN every autojoin channel we are not in (behind a bouncer that holds
	 * channels, none: see {@link behindBouncer}), the active one's catch-up
	 * pipelined behind it: the server processes lines in order, so by the
	 * time it reads the history request we are a member. Saves a round trip
	 * on the channel the user is looking at.
	 */
	autojoin(): void {
		// A bouncer owns the channel list: it JOINs us to what it holds right
		// after the MOTD, leaves out what was parted or detached from another
		// client, and sends nothing while it is off the network. Saved channels
		// it did not give back stay parted here until the user joins them. The
		// exception is this entry's first registration behind it: the channels
		// typed into the connect form are JOINed once, and the bouncer keeps
		// them from then on (a JOIN for one it holds already is ignored
		// upstream). A soju control connection has no channels at all.
		const bouncerOwns =
			this.behindBouncer &&
			(isBouncerControl(this) ||
				this.bouncerSettled ||
				getSavedNetwork(this.uuid)?.bouncerSettled === true);

		if (this.behindBouncer && !isBouncerControl(this)) {
			this.bouncerSettled = true;
			setBouncerSettled(this.uuid);
		}

		const joining = bouncerOwns
			? []
			: this.channels.filter(
					(chan) =>
						chan.type === ChanType.CHANNEL &&
						chan.autoJoin &&
						chan.state === ChanState.PARTED &&
						// A held session gave back the channels it holds: one
						// only this device remembers was left on another, and
						// stays parted here.
						!(chan.fromStore && (this.persistenceHold || this.serverReplay))
			  );

		if (joining.length > 0) {
			this.joinChannels(joining.map((chan) => ({name: chan.name, key: chan.shared.key})));
			const active = joining.find((chan) => chan.id === this.activeChanId);

			if (active) {
				prefetchCatchup(this, active);
			}
		}

		// A logged query with unread lines asks for its read marker behind
		// the channels (catchup.ts): held until their JOINs have echoed.
		for (const chan of this.channels) {
			if (chan.type === ChanType.QUERY) {
				enqueueMarkerFetch(this, chan);
			}
		}
	}

	// ------------------------------------------------------- web push (draft/webpush)

	/**
	 * The VAPID public key this server advertises for Web Push, when the
	 * `draft/webpush` capability (or soju's `soju.im/webpush`) is enabled: the `VAPID` ISUPPORT token the
	 * spec has the server send once the cap is on, or nefarious2's cap 302
	 * value (`vapid=<key>`). The cap is requested bare too, as the spec has
	 * it offered; undefined when the network cannot push (cap missing or no
	 * key), and nothing subscribes then.
	 */
	webpushVapid(): string | undefined {
		// soju offers only its own name for it (caps.ts SOJU_WEBPUSH_CAP).
		const cap = [WEBPUSH_CAP, SOJU_WEBPUSH_CAP].find((name) => this.caps.hasCapability(name));

		// A bouncer's control connection carries no conversations; its bound
		// networks subscribe for theirs (bouncer.ts).
		if (!cap || isBouncerControl(this)) {
			return undefined;
		}

		return (
			webpushVapidOf(this.caps.value(cap) ?? "") ??
			// The same checks and normal form for the 005 token.
			webpushVapidOf(`vapid=${this.isupport.vapid ?? ""}`)
		);
	}

	/**
	 * `WEBPUSH REGISTER <endpoint> <keys>`: store the browser's push
	 * subscription with this account. The endpoint must be https (the server
	 * rejects anything else) and the keys are the `PushSubscription.toJSON()`
	 * material (`p256dh`, `auth`). Registration is idempotent per endpoint —
	 * re-registering on every connect is the draft's renewal mechanism. That
	 * renewal is background work (nefarious2 keeps a registration 90 days):
	 * it waits in {@link background} until the fake-lag clock has room.
	 */
	webpushRegister(
		endpoint: string,
		keys: {p256dh: string; auth: string},
		{renewal = false}: {renewal?: boolean} = {}
	): boolean {
		const line = `WEBPUSH REGISTER ${endpoint} p256dh=${keys.p256dh};auth=${keys.auth}`;

		// A REGISTER split in two would be two garbage commands: endpoints are
		// ~150 bytes and the keys ~120, but refuse whole rather than send a
		// mangled line (MAX_LINE_BYTES guards the ircd's 500-byte WS frames).
		if (utf8ByteLength(line) > MAX_LINE_BYTES) {
			this.pushMessage(this.lobby, {
				type: MessageType.ERROR,
				text: t("send.pushTooLong"),
			});
			return false;
		}

		if (renewal) {
			this.background.add({
				key: `webpush:${endpoint}`,
				cost: this.fakeLag.cost(line),
				run: () => void this.send(line),
			});
			return true;
		}

		return this.send(line);
	}

	/**
	 * `WEBPUSH UNREGISTER <endpoint>`: drop one subscription for this
	 * account (the draft defines no wildcard). The server echoes even when
	 * the endpoint was not registered.
	 */
	webpushUnregister(endpoint: string): boolean {
		// A renewal still waiting for the clock must not re-register it after.
		this.background.take(`webpush:${endpoint}`);
		// ...nor a payload tier still waiting for metadata be written after.
		this.payloadPending = null;
		return this.send(`WEBPUSH UNREGISTER ${endpoint}`);
	}

	// --------------------------------------------------------------- sending

	/**
	 * Resolves when the fake-lag clock has room for `cost` ms more of
	 * background work (fakelag.ts), for a sender that awaits a reply — the
	 * oper-up queries. Ahead of the catch-up: the oper panel and its menus
	 * wait on these, other channels' history on nobody. Never resolves if
	 * the connection closes first.
	 */
	whenRoom(key: string, cost = 2000): Promise<void> {
		return new Promise((resolve) => {
			this.background.add(
				{
					// Never in place of an earlier wait on the same key: that
					// promise would never resolve.
					key: `${key}#${++this.roomWaits}`,
					cost,
					run: () => {
						resolve();
						// The caller's line goes out in a microtask: let it be charged first.
						this.background.yieldTurn();
					},
				},
				{ahead: (k) => /^(catchup|mode|page|targets):/.test(k)}
			);
		});
	}

	/**
	 * Ask the server for its channel list (`channel:list:ask`, `/list`). One
	 * LIST is the whole answer and costs one command of fake lag, so a list
	 * under way, or the delay the server named, refuses a second ask. `args`
	 * are passed to the server as they are (`>10`, `#a*`).
	 */
	requestChannelList(args: string[] = []): boolean {
		if (!this.isWelcomed || this.channelList.busy) {
			return false;
		}

		this.channelList.start();
		this.dispatchChannelList();

		// A server that gave its short MOTD on connect kept the featured
		// lines: one MOTD per connection, the first time the browser asks —
		// unless the ISUPPORT token already named the channels, in which case
		// the command is saved and the cards take the list's topics.
		if (this.channelList.featured.length === 0 && this.motdForFeatured === "unsent") {
			this.motdForFeatured = "sent";
			this.send("MOTD");
		}

		return this.send(formatLine({command: "LIST", params: args}));
	}

	/** The browser's copy of {@link channelList}. */
	dispatchChannelList(): void {
		this.bus.dispatch("channel:list", {network: this.uuid, list: this.channelList.snapshot()});
	}

	/**
	 * Ask the server for a channel's bans (`channel:bans:ask`, `/banlist`).
	 * Labeled where the server can, so a refusal ends the wait; else the 367s
	 * and 368 reach handlers/lists.ts on their own. `open` shows the window.
	 */
	requestBanList(channel: string, open = false): void {
		if (!this.isWelcomed) {
			return;
		}

		this.bans.start(channel);
		this.dispatchBans(channel, open);
		const line = formatLine({command: "MODE", params: [channel, "b"]});

		if (canRequest(this)) {
			void request(this, line, {end: ["368"]}).then((reply) =>
				takeBanList(this, channel, reply)
			);
		} else {
			this.send(line);
		}
	}

	/**
	 * The user profile's lookup (`whois:profile:ask`): a labeled WHOIS, and a
	 * WHOWAS when the nick is not online, read into a record that is
	 * dispatched as `whois:profile` and never printed in a window. Each costs
	 * a command of fake lag, so an answer is reused for
	 * {@link PROFILE_REUSE_MS} unless `fresh` (Refresh), and a lookup under
	 * way is joined, not repeated. A server without `labeled-response`
	 * cannot be asked quietly: the profile then shows what the client knows.
	 */
	requestProfile(nick: string, fresh = false): void {
		const key = this.casefold(nick);
		const now = Date.now();

		for (const [k, kept] of this.profiles) {
			if (!kept.pending && now - kept.at >= PROFILE_REUSE_MS) {
				this.profiles.delete(k);
			}
		}

		const kept = this.profiles.get(key);

		if (kept && (kept.pending || !fresh)) {
			void kept.answer.then((answer) => {
				if (this.profiles.get(key) === kept) {
					this.bus.dispatch("whois:profile", answer);
				}
			});
			return;
		}

		const entry = {at: 0, pending: true, answer: this.lookUpProfile(nick)};
		this.profiles.set(key, entry);
		void entry.answer.then((answer) => {
			// Forgotten while under way (the nick changed hands, the socket
			// closed): the profile asks again rather than show it.
			if (this.profiles.get(key) !== entry) {
				return;
			}

			entry.pending = false;
			entry.at = answer.at;

			if (answer.status === "unavailable") {
				this.profiles.delete(key);
			}

			this.bus.dispatch("whois:profile", answer);
		});
	}

	/**
	 * What a profile knows of `nick` (every nick when absent) no longer holds:
	 * it quit, changed nick or the socket closed. An open profile asks again.
	 */
	forgetProfile(nick?: string): void {
		if (nick === undefined) {
			this.profiles.clear();
		} else {
			this.profiles.delete(this.casefold(nick));
		}

		this.bus.dispatch("whois:profile:stale", {network: this.uuid, nick});
	}

	private async lookUpProfile(nick: string): Promise<WhoisProfileAnswer> {
		const answer = (status: WhoisProfileStatus, whois: WhoisData | null = null) => ({
			network: this.uuid,
			nick,
			status,
			at: Date.now(),
			...(whois ? {whois} : {}),
		});

		if (!this.isWelcomed || !canRequest(this)) {
			return answer("unavailable");
		}

		const opts = {quiet: true};
		const reply = await request(this, formatLine({command: "WHOIS", params: [nick, nick]}), {
			...opts,
			end: ["318"],
		});
		const online = collectWhois(this, reply.lines);

		if (online) {
			return answer("online", online);
		}

		// Offline only when the server says so (401); a 263 (try again), a
		// FAIL, a timeout or anything else is a lookup that did not work.
		if (!reply.lines.some((msg) => msg.command === "401")) {
			return answer("unavailable");
		}

		const past = await request(this, formatLine({command: "WHOWAS", params: [nick, "1"]}), {
			...opts,
			end: ["369"],
		});
		const gone = collectWhois(this, past.lines);

		// 406: the server remembers no one by that name; still offline.
		if (gone || past.lines.some((msg) => msg.command === "406")) {
			return answer("offline", gone);
		}

		return answer("unavailable");
	}

	/** The window's copy of a channel's bans. */
	dispatchBans(channel: string, open = false): void {
		const list = this.bans.snapshot(channel, this.isupport.maxBans);
		this.bus.dispatch("channel:bans", {network: this.uuid, list, open});
	}

	/** Send one raw line. Reports an ERROR message in the lobby instead of throwing. */
	send(line: string, charge = true): boolean {
		if (this.transport.state !== "open") {
			this.pushMessage(this.lobby, {type: MessageType.ERROR, text: t("send.notConnected")});
			return false;
		}

		try {
			this.transport.send(line);

			if (charge) {
				this.fakeLag.charge(line);
			}

			return true;
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			this.pushMessage(this.lobby, {
				type: MessageType.ERROR,
				text: t("send.notSent", {message}),
			});
			return false;
		}
	}

	/**
	 * PRIVMSG/NOTICE `text` to `target`, split into lines that fit the frame
	 * cap (client tags counted in). Without `echo-message` the lines are fed
	 * back through the inbound handlers, tags included, as if the server had
	 * echoed them.
	 */
	sendMessage(target: string, text: string, opts: SendMessageOptions = {}) {
		if (!this.caps.hasCapability("message-tags") && (opts.tags || opts.firstTags)) {
			// Client tags (a reply, an edit) need `message-tags`: a server
			// without it would read `@+reply=…` as the command and the
			// message would be lost. It goes out plain instead.
			opts = {...opts, tags: undefined, firstTags: undefined};
		}

		scriptManager.dispatchSend(text, target);
		// The message itself ends the typing session on the receiver's side:
		// forget ours (no `done`), and let the next `active` go out at once.
		this.resetTyping(target);
		const written = this.findChannel(target);

		if (written) {
			written.autoOpened = false; // the user wrote in it
		}

		const command = opts.notice ? "NOTICE" : "PRIVMSG";
		const firstTags: ClientTags | undefined =
			opts.tags || opts.firstTags ? {...opts.firstTags, ...opts.tags} : undefined;
		// The server prepends our full source to the echo; budget for it even
		// when the host is still unknown. nefarious2's HOSTLEN is 75 (a cloak
		// can run that long), past the usual 63, and an untagged line it
		// delivers is cut at 510 bytes, source included.
		const originBytes =
			utf8ByteLength(`:${this.nick}!${this.ident}@`) +
			(this.host.length || UNKNOWN_HOST_BYTES);
		const sourceBytes = originBytes + utf8ByteLength(` ${command} ${target} :`);
		const actionBytes = opts.action ? "\x01ACTION \x01".length : 0;
		// With `echo-message` each line is labelled so its echo can be told
		// apart (pending.ts); without it there is no echo to label.
		const echo = this.caps.hasCapability("echo-message");
		const labelled = echo && this.caps.hasCapability("labeled-response");
		// The frame cap applies to the whole line; the first chunk carries the
		// most tags, so every chunk is budgeted as if it did.
		const prefixBytes =
			sourceBytes +
			actionBytes +
			utf8ByteLength(tagPrefix(firstTags)) +
			(labelled ? LABEL_TAG_BYTES : 0);
		const fitsOneLine = (line: string) =>
			utf8ByteLength(line.replace(/[\r\n\0]/g, " ")) <= MAX_LINE_BYTES - prefixBytes;
		const limits = this.multilineLimits();
		let plain = text;

		// More than one line goes out as a batch, and so does one line too
		// long for a single message: with `draft/multiline-concat` the
		// receiver joins the pieces back into the one line that was typed (a
		// URL, a hash, a paste) and the server keeps it as one message.
		// Without the cap it is split into separate messages below.
		if (limits && (text.includes("\n") || !fitsOneLine(text))) {
			let plan: MultilinePlan;

			try {
				// Inside a batch a line carries `batch` (+ concat) and nothing
				// else; the client tags go on the opener.
				plan = planMultiline(
					text,
					sourceBytes + actionBytes + CONCAT_LINE_TAG_BYTES,
					limits,
					actionBytes
				);
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : String(err);
				this.pushMessage(this.lobby, {
					type: MessageType.ERROR,
					text: t("send.notSent", {message}),
				});
				return;
			}

			const count = plan.reduce((n, batch) => n + batch.length, 0);

			if (count === 0) {
				return; // nothing but blank lines
			}

			if (count > 1 || !fitsOneLine(plan[0][0].text)) {
				// `opts.tags` (a reply) belongs on every batch, `opts.firstTags`
				// (an edit) only on the first — one edit replaces one message.
				// The opener carries them all; the legacy edit tag gives way
				// before the opener would pass the frame cap.
				let first = opts.firstTags ?? {};
				const opener = `BATCH +${"x".repeat(8)} draft/multiline ${target}`;
				const openerBytes =
					originBytes +
					utf8ByteLength(`${tagPrefix({...first, ...opts.tags})} ${opener}`) +
					(labelled ? LABEL_TAG_BYTES : 0);

				if (openerBytes > MAX_LINE_BYTES) {
					first = withoutLegacyEdit(first);
				}

				sendMultiline(
					this,
					target,
					command,
					plan,
					opts.tags ?? {},
					opts.action === true,
					first
				);
				return;
			}

			// One line once the blanks are gone: an ordinary message.
			plain = plan[0][0].text;
		}

		let chunks: string[];

		try {
			chunks = splitMessage(prefixBytes, plain.replace(/[\r\n\0]/g, " "));
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			this.pushMessage(this.lobby, {
				type: MessageType.ERROR,
				text: t("send.notSent", {message}),
			});
			return;
		}

		// Where the pending copy shows: the channel a STATUSMSG names, or the
		// open channel / query. A target that is not open shows nothing (its
		// echo opens the query, as it always did).
		const {target: shownTarget, group} = splitStatusTarget(this, target);
		const chan = echo ? this.findChannel(shownTarget) : undefined;
		const type = opts.notice
			? MessageType.NOTICE
			: opts.action
			? MessageType.ACTION
			: MessageType.MESSAGE;

		const lines = chunks.map((chunk, i) => {
			const base = i === 0 ? firstTags : opts.tags;
			const label = echo ? pendingLabel(this) : undefined;
			return {
				chunk,
				base,
				label,
				body: opts.action ? `\x01ACTION ${chunk}\x01` : chunk,
				tags: label ? {...base, label} : base,
			};
		});
		// Behind a batch still waiting for its turn or its answer, the message
		// waits too, so it does not reach the channel before what was typed
		// ahead of it. Its copy shows now, in place; its timeout starts when it
		// goes out.
		const held = batchesWaiting(this);
		const pending: PendingMessage[] = [];

		const pendingFields = (chunk: string, label: string | undefined, i: number) => ({
			type,
			text: chunk,
			label,
			replyTo: opts.tags?.[REPLY_TAG],
			editOf: i === 0 ? editTagOf((name) => opts.firstTags?.[name]) : undefined,
			statusmsgGroup: group,
			...languageFieldsOf((name) => opts.tags?.[name]),
		});

		const deliver = (): boolean => {
			for (const [i, line] of lines.entries()) {
				if (!this.send(trailingLine(command, [target, line.body], line.tags))) {
					return false;
				}

				if (!echo) {
					// As the server would tag it (`account-tag`), so the edit
					// rule sees our account on our own lines (isEditAuthor).
					const own = this.account ? {...line.base, account: this.account} : line.base;
					this.handleLine(
						`${tagPrefix(own)}:${this.nick}!${this.ident}@${
							this.host || "localhost"
						} ${command} ${target} :${line.body}`
					);
				} else if (chan && !held) {
					showPending(this, chan, pendingFields(line.chunk, line.label, i));
				} else if (pending[i]) {
					armPending(this, pending[i]);
				}
			}

			return true;
		};

		if (!held) {
			deliver();
			return;
		}

		if (chan) {
			for (const [i, line] of lines.entries()) {
				pending.push(
					showPending(this, chan, pendingFields(line.chunk, line.label, i), {arm: false})
				);
			}
		}

		holdBehindBatches(this, deliver, pending);
	}

	/**
	 * `TAGMSG target` carrying only `tags`. Without `echo-message` the line is
	 * fed back through the handlers so our own reaction shows up.
	 */
	sendTagmsg(target: string, tags: ClientTags): boolean {
		const line = formatLine({tags, command: "TAGMSG", params: [target]});

		if (utf8ByteLength(line) > MAX_LINE_BYTES) {
			this.pushMessage(this.lobby, {
				type: MessageType.ERROR,
				text: t("send.tagsTooLong"),
			});
			return false;
		}

		if (!this.send(line)) {
			return false;
		}

		if (!this.caps.hasCapability("echo-message")) {
			this.handleLine(
				`${tagPrefix(tags)}:${this.nick}!${this.ident}@${
					this.host || "localhost"
				} TAGMSG ${target}`
			);
		}

		return true;
	}

	/**
	 * React to (or, with `remove`, take a reaction off) the message `msgid`
	 * in `chan`: `@+draft/react=<text>;+reply=<msgid>;+draft/reply=<msgid> TAGMSG`
	 * (bus-contract §1.4).
	 */
	react(chan: Channel, msgid: string, text: string, remove = false): boolean {
		if (!this.caps.hasCapability("message-tags")) {
			this.pushMessage(chan, {
				type: MessageType.ERROR,
				text: t("send.reactNeedsTags"),
			});
			return false;
		}

		if (chan.type !== ChanType.CHANNEL && chan.type !== ChanType.QUERY) {
			this.pushMessage(chan, {
				type: MessageType.ERROR,
				text: t("send.reactTargets"),
			});
			return false;
		}

		return this.sendTagmsg(chan.name, {
			[remove ? UNREACT_TAG : REACT_TAG]: text,
			...replyTags(msgid),
		});
	}

	/**
	 * The user read `target` up to `time` (ISO 8601) somewhere else — a
	 * notification's Mark read, relayed by the service worker (bus-contract
	 * §2 `markread`). Sent at once, undebounced; nothing without the
	 * `draft/read-marker` cap or while not connected.
	 */
	markRead(target: string, time: string): void {
		markReadAt(this, target, new Date(time));
	}

	/**
	 * {@link markRead} for the service worker's relay, which must know the
	 * marker reached the server: `done(true)` on the server's echo (or with
	 * nothing better to do: no `draft/read-marker`), `done(false)` when not
	 * connected, on close, or after `timeoutMs` without an echo
	 * (`handlers/markread.ts` `markReadConfirmed`).
	 */
	markReadConfirmed(
		target: string,
		time: string,
		timeoutMs: number,
		done: (ok: boolean) => void
	): void {
		markReadConfirmed(this, target, new Date(time), timeoutMs, done);
	}

	/**
	 * Announce our typing `state` in `chan` with `@+typing=<state> TAGMSG`
	 * (bus-contract §1.5). The UI reports unthrottled; this applies the
	 * spec's rule that two notifications to one target are at least
	 * {@link TYPING_INTERVAL_MS} apart:
	 *
	 * - `active` goes out at once when no typing session is announced (nothing
	 *   sent yet, or `done` / a message went out) or the last send is ≥ 3 s
	 *   old; otherwise it is dropped — the UI keeps reporting it, so the first
	 *   report after the 3 s re-sends it. It also cancels a scheduled
	 *   `paused`/`done`.
	 * - `paused`/`done` need an announced session and are sent once per
	 *   transition: at once when the last send is ≥ 3 s old, else scheduled
	 *   for `lastSentAt + 3 s` with the latest requested state winning.
	 *
	 * Nothing is sent to the lobby, without `message-tags`, or while not
	 * registered. `done` ends the session, as does {@link sendMessage} to the
	 * same target (without a `done`) and the connection closing.
	 */
	typing(chan: Channel, state: TypingState): void {
		if (
			chan.type === ChanType.LOBBY ||
			!this.connected ||
			!this.caps.hasCapability("message-tags")
		) {
			return;
		}

		const key = this.casefold(chan.name);
		const entry = this.typingState.get(key);
		const wait = entry ? entry.lastSentAt + TYPING_INTERVAL_MS - Date.now() : 0;

		if (state === "active") {
			if (entry) {
				this.cancelTypingTimer(entry);
			}

			// Each notice costs as much fake lag as the message it announces,
			// and one the server reads seconds late is worse than none: it
			// goes only when nothing else is waiting and the clock has room
			// (fakelag.ts), never ahead of the catch-up.
			if (wait <= 0 && this.background.fits(TYPING_COST_MS)) {
				this.sendTyping(chan.name, key, state);
			}

			return;
		}

		// A transition needs an announced session and must change something:
		// `paused` after `paused` or `done` after `done` is a no-op.
		if (!entry || (entry.wanted ?? entry.lastState) === state) {
			return;
		}

		if (wait <= 0) {
			this.cancelTypingTimer(entry);
			this.sendTyping(chan.name, key, state);
			return;
		}

		entry.wanted = state;

		if (!entry.timer) {
			entry.timer = setTimeout(() => {
				const wanted = entry.wanted;
				entry.timer = undefined;
				entry.wanted = undefined;

				if (wanted && this.typingState.get(key) === entry) {
					this.sendTyping(chan.name, key, wanted);
				}
			}, wait);
		}
	}

	private sendTyping(target: string, key: string, state: TypingState): void {
		// A transition is held to the same room as `active` (typing above);
		// the other side lets an unended session lapse on its own.
		if (state !== "active" && !this.background.fits(TYPING_COST_MS)) {
			if (state === "done") {
				this.typingState.delete(key);
			}

			return;
		}

		if (!this.connected || !this.sendTagmsg(target, {[TYPING_TAG]: state})) {
			return;
		}

		if (state === "done") {
			this.typingState.delete(key);
			return;
		}

		const entry = this.typingState.get(key) ?? {lastSentAt: 0};
		entry.lastState = state;
		entry.lastSentAt = Date.now();
		this.typingState.set(key, entry);
	}

	private cancelTypingTimer(entry: TypingEntry): void {
		if (entry.timer) {
			clearTimeout(entry.timer);
			entry.timer = undefined;
		}

		entry.wanted = undefined;
	}

	/** Forget the typing session with `target`, if any (no `done` goes out). */
	private resetTyping(target: string): void {
		const key = this.casefold(target);
		const entry = this.typingState.get(key);

		if (entry) {
			this.cancelTypingTimer(entry);
			this.typingState.delete(key);
		}
	}

	private clearTyping(): void {
		for (const entry of this.typingState.values()) {
			this.cancelTypingTimer(entry);
		}

		this.typingState.clear();
	}

	/**
	 * What one `draft/multiline` batch may carry, or undefined when
	 * multi-line messages are not available: the cap has to be enabled with
	 * a usable 302 value, and the two the draft depends on with it — `batch`,
	 * which carries the message, and `message-tags`, without which the
	 * `batch` tag never reaches the server and the batch has no lines.
	 */
	multilineLimits(): MultilineLimits | undefined {
		if (
			!this.caps.hasCapability(MULTILINE_CAP) ||
			!this.caps.hasCapability("batch") ||
			!this.caps.hasCapability("message-tags")
		) {
			return undefined;
		}

		return parseMultilineValue(this.caps.value(MULTILINE_CAP));
	}

	/**
	 * A reference for our next outbound batch (`m1`, `m2`, …). Only has to be
	 * unique among the batches we have open, which is at most one at a time.
	 */
	nextBatchRef(): string {
		this.batchRefs++;
		return `m${this.batchRefs}`;
	}

	/** An id for a message delivered to the UI outside {@link pushMessage} (a pending copy). */
	nextMsgId(): number {
		return this.ids.msgId();
	}

	/** Whether the server lets us send REDACT. */
	get canRedact(): boolean {
		// The draft has redaction depend on `message-tags` (a msgid is a tag).
		return this.caps.hasCapability(REDACTION_CAP) && this.caps.hasCapability("message-tags");
	}

	/**
	 * `REDACT <chan> <msgid> [:reason]`. Channels only, and only with
	 * `draft/message-redaction` negotiated; otherwise an error in `chan`.
	 */
	redact(chan: Channel, msgid: string, reason?: string): boolean {
		if (!this.canRedact) {
			this.pushMessage(chan, {
				type: MessageType.ERROR,
				text: t("send.redactUnavailable"),
			});
			return false;
		}

		if (chan.type !== ChanType.CHANNEL) {
			this.pushMessage(chan, {
				type: MessageType.ERROR,
				text: t("send.redactChannels"),
			});
			return false;
		}

		return this.send(
			reason
				? trailingLine("REDACT", [chan.name, msgid, reason])
				: formatLine({command: "REDACT", params: [chan.name, msgid]})
		);
	}

	/**
	 * Replace our own message `oldMsgid` with `text`, an action when
	 * `action` (bus-contract §1.4).
	 * There is no edit on the wire, so in a channel where REDACT works the
	 * old message is redacted (`:edited`) first and the resend, tagged
	 * the edit tags (`editTags`), goes out once our own REDACT is echoed back
	 * ({@link settleEdit}); `FAIL REDACT` ({@link rejectEdit}) or
	 * {@link EDIT_TIMEOUT_MS} without an answer abort it. In queries, or
	 * without the cap, only the tagged resend happens. Without
	 * `echo-message` the server never echoes our REDACT, so there is
	 * nothing to wait for: the REDACT is applied locally and the resend
	 * follows at once (a late `FAIL REDACT` then only shows as an error).
	 */
	editMessage(
		chan: Channel,
		oldMsgid: string,
		text: string,
		replyTo?: string,
		action = false
	): void {
		if (chan.type !== ChanType.CHANNEL || !this.canRedact) {
			this.sendEdit(chan, oldMsgid, text, replyTo, action);
			return;
		}

		if (!this.caps.hasCapability("echo-message")) {
			if (this.redact(chan, oldMsgid, "edited")) {
				this.handleLine(
					`:${this.nick}!${this.ident}@${this.host || "localhost"} REDACT ${
						chan.name
					} ${oldMsgid} :edited`
				);
				this.sendEdit(chan, oldMsgid, text, replyTo, action);
			}

			return;
		}

		if (this.pendingEdits.has(oldMsgid)) {
			this.pushMessage(chan, {
				type: MessageType.ERROR,
				text: t("send.editWaiting"),
			});
			return;
		}

		if (!this.redact(chan, oldMsgid, "edited")) {
			return;
		}

		const timer = setTimeout(() => {
			if (this.pendingEdits.delete(oldMsgid)) {
				this.pushMessage(chan, {
					type: MessageType.ERROR,
					text: t("send.editNoReply"),
				});
			}
		}, EDIT_TIMEOUT_MS);
		this.pendingEdits.set(oldMsgid, {chan, text, replyTo, action, timer});
	}

	/**
	 * `msg` was just delivered, and an edit of it is already shown (it came
	 * first: an older page brought the original in, or a catch-up). The edit
	 * takes its place now (`msg:edit`), as it does when the original is
	 * there first, so the two are never both on screen — nor both in a copy
	 * of the conversation. The ids its own author's edit hid: `msg`, and the
	 * lines `msg` itself edits in turn; none when anyone else's edit is
	 * all there was ({@link isAuthor}). Neither counts: the edit did.
	 */
	settleLateOriginal(chan: Channel, msg: SharedMsg): number[] {
		const late = this.takeLateEdit(chan, msg);

		if (late === undefined) {
			return [];
		}

		this.dispatch("msg:edit", {chan: chan.id, id: late.id, replaces: msg.id});

		if (late.uncounted) {
			const shared = chan.shared;
			this.dispatch("markread", {
				chan: chan.id,
				firstUnread: shared.firstUnread,
				unread: shared.unread,
				highlight: shared.highlight,
			});
		}

		return [msg.id, ...late.behind];
	}

	/**
	 * The id of the newest edit of `msg` already shown that its author sent,
	 * if one is still loaded. Every waiting edit is taken off the list, and
	 * anyone else's becomes a line of its own (`msg:unedit`): it was counted
	 * as one when it came, its original not being there to replace.
	 */
	private takeLateEdit(chan: Channel, msg: SharedMsg): LateEdit | undefined {
		const author = authorOf(msg);
		const revisions: number[] = [];

		for (const edit of msg.msgid ? chan.takeEditsOf(msg.msgid) : []) {
			const id = chan.idOf(edit.msgid);

			if (id === undefined || id === msg.id) {
				continue;
			}

			if (this.isAuthor(author, edit.by)) {
				revisions.push(id);
			} else {
				this.dispatch("msg:unedit", {chan: chan.id, id});
			}
		}

		if (revisions.length === 0) {
			return undefined;
		}

		// The author's newest edit (by time: older pages deliver older ones
		// last) stands for the whole line. Its earlier ones, and every line
		// `msg` edits in turn back to the first, count for nothing more.
		const timeOf = (id: number) => chan.msgRefs.get(id)?.time.getTime() ?? 0;
		revisions.sort((a, b) => timeOf(a) - timeOf(b) || a - b);
		const id = revisions.pop()!;
		const behind = this.chainBehind(chan, msg, author);
		let uncounted = false;

		for (const earlier of revisions) {
			// Behind the newest, as an edit of an edit would be (applyEdit).
			this.dispatch("msg:edit", {chan: chan.id, id, replaces: earlier});
		}

		for (const hidden of [...revisions, ...behind]) {
			uncounted = this.uncount(chan, hidden) || uncounted;
		}

		return {id, behind, uncounted};
	}

	/** The shown lines `msg` edits in turn, by its author, newest first. */
	private chainBehind(chan: Channel, msg: SharedMsg, author: Author): number[] {
		const behind: number[] = [];
		let next = msg.editOf;

		while (next !== undefined) {
			const id = chan.idOf(next);
			const ref = id !== undefined ? chan.msgRefs.get(id) : undefined;

			if (
				id === undefined ||
				!ref ||
				behind.includes(id) ||
				!this.isAuthor(ref.from, author)
			) {
				break;
			}

			behind.push(id);
			next = ref.editOf;
		}

		return behind;
	}

	/**
	 * Take back what the line `id` added to the counters, if it still
	 * counts: past the read marker. True if anything changed.
	 */
	private uncount(chan: Channel, id: number): boolean {
		const ref = chan.msgRefs.get(id);

		if (!ref || (!ref.unread && !ref.highlight)) {
			return false;
		}

		const counted = !chan.readMarker || ref.time.getTime() > chan.readMarker.getTime();
		const shared = chan.shared;

		if (counted && ref.unread) {
			shared.unread = Math.max(0, shared.unread - 1);
		}

		if (counted && ref.highlight) {
			shared.highlight = Math.max(0, shared.highlight - 1);
		}

		ref.unread = false;
		ref.highlight = false;
		return counted;
	}

	/** {@link isEditAuthor} under this server's casemapping. */
	isAuthor(author: Author | undefined, by: Author): boolean {
		return isEditAuthor(author, by, (name) => this.casefold(name));
	}

	/** The tagged resend that completes an edit. */
	private sendEdit(
		chan: Channel,
		oldMsgid: string,
		text: string,
		replyTo?: string,
		action = false
	): void {
		const opts: SendMessageOptions = {firstTags: editTags(oldMsgid), action};

		if (replyTo) {
			opts.tags = replyTags(replyTo);
		}

		this.sendMessage(chan.name, text, opts);
	}

	/** Our REDACT of `msgid` was echoed: send the edit waiting on it, if any. */
	settleEdit(msgid: string): void {
		const pending = this.takePendingEdit(msgid);

		if (pending) {
			this.sendEdit(pending.chan, msgid, pending.text, pending.replyTo, pending.action);
		}
	}

	/** The REDACT of `msgid` failed: drop the edit waiting on it. Returns its channel. */
	rejectEdit(msgid: string): Channel | undefined {
		return this.takePendingEdit(msgid)?.chan;
	}

	/** Whether an edit of `msgid` is waiting for the server (tests / diagnostics). */
	hasPendingEdit(msgid: string): boolean {
		return this.pendingEdits.has(msgid);
	}

	private takePendingEdit(msgid: string): PendingEdit | undefined {
		const pending = this.pendingEdits.get(msgid);

		if (pending) {
			clearTimeout(pending.timer);
			this.pendingEdits.delete(msgid);
		}

		return pending;
	}

	private clearPendingEdits(): void {
		for (const pending of this.pendingEdits.values()) {
			clearTimeout(pending.timer);
		}

		this.pendingEdits.clear();
	}

	joinChannel(name: string, key = ""): void {
		this.send(formatLine({command: "JOIN", params: key ? [name, key] : [name]}));
	}

	/**
	 * JOIN several channels with as few lines as possible (`JOIN a,b,c k1,k2`):
	 * every command costs fake lag on ircu-family servers, so the autojoin
	 * list must not become one command per channel. Keys are positional, so
	 * keyed channels go first; lines respect `MAX_LINE_BYTES` and a
	 * `TARGMAX=JOIN:<n>` limit when the server advertises one.
	 */
	joinChannels(chans: {name: string; key?: string}[]): void {
		const limit = this.isupport.targmax.get("JOIN");
		const ordered = [...chans.filter((c) => c.key), ...chans.filter((c) => !c.key)];
		let names: string[] = [];
		let keys: string[] = [];

		const lineFor = (n: string[], k: string[]) =>
			formatLine({
				command: "JOIN",
				params: k.length ? [n.join(","), k.join(",")] : [n.join(",")],
			});

		const flush = () => {
			if (names.length > 0) {
				noteJoinsSent(this, names);
				this.send(lineFor(names, keys));
				names = [];
				keys = [];
			}
		};

		for (const chan of ordered) {
			const nextNames = [...names, chan.name];
			const nextKeys = chan.key ? [...keys, chan.key] : keys;
			const tooMany = limit !== undefined && limit > 0 && nextNames.length > limit;

			if (
				names.length > 0 &&
				(tooMany || utf8ByteLength(lineFor(nextNames, nextKeys)) > MAX_LINE_BYTES)
			) {
				flush();
			}

			names.push(chan.name);

			if (chan.key) {
				keys.push(chan.key);
			}
		}

		flush();
	}

	/** Handle a line of user input typed into channel `chanId`. */
	input(chanId: number, text: string, opts: InputOptions = {}): void {
		const chan = this.channelById(chanId);

		if (chan) {
			dispatchInput(this, chan, text, opts);
		}
	}

	/** Id of the channel the UI is showing (0 for none). */
	get activeChannelId(): number {
		return this.activeChanId;
	}

	/** Someone is reading `chan`: it is open, they are looking, and no jump holds it. */
	isReading(chan: Channel): boolean {
		return chan.id === this.activeChanId && this.presence.attended && !chan.readHeld;
	}

	/** The channel the UI shows for this network, if any. */
	activeChannel(): Channel | undefined {
		return this.activeChanId ? this.channelById(this.activeChanId) : undefined;
	}

	/** Attention changed (foreground.ts); see presence.ts. */
	setAttended(attended: boolean): void {
		setAttended(this, attended);
	}

	/**
	 * Apply a presence mode. `at` stamps it as a choice (made here: now;
	 * adopted from the server: its time) and shares it (presenceShare.ts);
	 * without one the time is left as it is.
	 */
	setPresenceMode(mode: NetworkMode, at?: number): void {
		if (at !== undefined) {
			this.presenceAt = at;
		}

		if (this.presenceMode !== mode) {
			this.presenceMode = mode;
			syncPresence(this);
		}

		if (at !== undefined) {
			syncShared(this);
		}
	}

	/** The mode in force: this network's own, or the global one (helpers/dnd.ts). */
	get effectiveMode(): PresenceMode {
		return effectiveMode(this.presenceMode, this.globalMode.value);
	}

	/** The pill's global mode (docs/projects/shared-presence-modes.md § 2). */
	setGlobalMode(mode: GlobalModeState): void {
		if (this.globalMode.value === mode.value && this.globalMode.at === mode.at) {
			return;
		}

		const changed = this.globalMode.value !== mode.value;
		this.globalMode = {value: mode.value, at: mode.at};

		if (changed) {
			syncPresence(this);
		}

		syncShared(this);
	}

	setGlobalDnd(active: boolean, until: number | null): void {
		if (this.globalDnd.active !== active || this.globalDnd.until !== until) {
			this.globalDnd = {active, until};
			syncPresence(this);
		}
	}

	presenceSnapshot(): SharedNetworkPresence {
		return presenceSnapshot(this);
	}

	/**
	 * The push mute list (do not disturb), read once the connect burst is
	 * over: every command costs fake lag and the server stops reading at
	 * 10 s (docs/resources/nefarious2-websocket.md § Fake lag). The account
	 * comes from SASL's 900, before 001; without one the list is neither
	 * read nor written (push needs an account anyway).
	 */
	private scheduleMuteRead(): void {
		this.clearMuteRead();

		if (!this.caps.hasCapability("draft/metadata-2")) {
			return;
		}

		// Without an account only the avatar key is ours to hear (irc/avatars.ts).
		if (!this.account) {
			if (!this.metadataSubscribed && avatarSubKeys(this).length > 0) {
				this.muteReadTimer = setTimeout(() => {
					this.muteReadTimer = null;

					// Not metadataSubscribed: that is the shared keys', which a
					// login later on this connection still has to subscribe.
					if (
						this.isWelcomed &&
						!this.metadataSubscribed &&
						avatarSubKeys(this).length > 0
					) {
						if (this.send(`METADATA * SUB ${AVATAR_KEY}`)) {
							expectAvatarSub(this);
						}

						// After the autojoin: those bursts said no one's avatar.
						syncAvatarsOfJoinedChannels(this);
					}
				}, MUTE_READ_DELAY_MS);
				(this.muteReadTimer as {unref?: () => void}).unref?.();
			}

			return;
		}

		this.muteReadTimer = setTimeout(() => {
			this.muteReadTimer = null;

			if (
				this.isWelcomed &&
				this.transport.state === "open" &&
				this.caps.hasCapability("draft/metadata-2")
			) {
				if (!this.metadataSubscribed) {
					this.metadataSubscribed = true;
					const avatarSub = avatarSubKeys(this);

					if (
						this.send(
							[
								`METADATA * SUB ${MUTE_KEY} ${PRESENCE_KEY} ${MODE_KEY} ${CLOSED_KEY} ${SYNC_KEY}`,
								...avatarSub,
							].join(" ")
						) &&
						avatarSub.length > 0
					) {
						expectAvatarSub(this);
					}

					// After the autojoin: those bursts said no one's avatar.
					syncAvatarsOfJoinedChannels(this);
				}

				// Our own avatar (Settings → Account) rides along: its reply is state.
				const avatar = avatarSubKeys(this);

				if (avatar.length > 0) {
					expectOwnAvatar(this);
				}

				// The payload tier rides along: an account that wrote it public
				// before it was written private (WHOIS listed it) is told so in
				// the answer, and handlers/metadata.ts rewrites it private.
				this.send(
					[
						`METADATA * GET ${MUTE_KEY} ${PRESENCE_KEY} ${MODE_KEY} ${PAYLOAD_KEY} ${CLOSED_KEY} ${SYNC_KEY}`,
						...avatar,
					].join(" ")
				);
			}
		}, MUTE_READ_DELAY_MS);
		// Never what keeps a process (mocha) alive.
		(this.muteReadTimer as {unref?: () => void}).unref?.();
	}

	/**
	 * A line in on a connection in sync with the shared state (subscribed,
	 * and read by the burst or the GET): this device has heard every change
	 * up to now. Written down every STAMP_EVERY_MS (irc/presenceSync.ts).
	 */
	private noteSyncLine(): void {
		const read = this.presence.burstRead || (this.presenceKnown && this.globalKnown);

		if (!this.metadataSubscribed || !read) {
			return;
		}

		const now = Date.now();
		this.syncLineAt = now;

		if (now - this.syncStampedAt >= STAMP_EVERY_MS) {
			this.syncStampedAt = now;
			setInSync(this.uuid, now);
		}
	}

	/**
	 * After 001, `draft/metadata-2` came into use or went out of it through
	 * `CAP NEW` / `DEL`, of the cap itself or of `batch`, which it needs
	 * (caps.ts DEPENDS_ON). Out: the subscription is gone with it and a
	 * pending read is dropped. In: subscribe and read again, or the mute and
	 * the shared keys would stay unknown for the rest of the connection.
	 */
	metadataUsableChanged(): void {
		// Unknown until read again, as after a reconnect: a write built on a
		// value read before the gap could undo another device's change made
		// in it. Local choices stay; writes wait for the read (closedPending).
		this.muteKnown = false;
		this.presenceKnown = false;
		this.presenceServer = null;
		this.globalKnown = false;
		this.globalServer = null;
		this.closedKnown = false;
		this.syncPointer = undefined;
		this.syncSetPending = false;
		this.syncPointerRead();
		this.metadataSubscribed = false;
		avatarsMetadataRenewed(this);
		this.mutePending.length = 0;
		// Nor is this connection in sync until that read: the registration
		// burst no longer counts (noteSyncLine).
		this.presence.burstRead = false;
		// The registration hold (presence.ts shareUnread) is over: there is
		// no registration burst to wait for any more, only the read below.
		this.metadataBeforeConnect = false;
		// A remote DND this connection was away for is unknown now: AWAY follows.
		syncPresence(this);
		this.scheduleMuteRead();
		this.flushPayloadTier();
	}

	private flushPayloadTier(): void {
		const pending = this.payloadPending;

		if (pending) {
			this.writePayloadTier(pending.key, pending.value); // waits again while unusable
		}
	}

	/**
	 * Write the web push payload tier (bus.ts `webpush:metadata`). Only
	 * with metadata in use, which needs batch; otherwise the write waits
	 * for metadata to come (back) into use (registration, or a CAP ACK).
	 */
	writePayloadTier(key: string, value: string): void {
		if (!this.isWelcomed || !this.caps.hasCapability("draft/metadata-2")) {
			this.payloadPending = {key, value};
			return;
		}

		this.payloadPending = null;
		const line = this.metadataSetLine(key, value);

		if (line) {
			this.send(line);
		}
	}

	/** A `seance/sync` value read: our own key, from the burst, the login read or a notification. */
	onSyncPointer(value: string): void {
		this.syncSetPending = false;
		this.syncRereading = false;

		// Our SET still waits in the background queue: a read answered now
		// says what the server held before it, not a refusal of it.
		if (this.syncSetQueued) {
			this.syncPointerRead();
			return;
		}

		if (this.syncPointer !== value) {
			this.syncPointer = value;
			this.dispatchBus("sync:pointer", {network: this.uuid});
		}

		this.syncPointerRead();
	}

	/**
	 * The connection logged in, out, or as another account once registered
	 * (a 900 or 901: a SASL exchange after 001; nefarious2 sends none for a
	 * login through services): the pointer read was another account's. A
	 * login subscribes and reads the account's own keys as registration
	 * does; before 001, registration's own read is still to come.
	 */
	onAccountChanged(): void {
		if (!this.isWelcomed) {
			return;
		}

		this.forgetSyncPointer();
		// The other own keys were the first account's too: unknown until
		// read again, as after a reconnect, so nothing is written on them.
		this.muteKnown = false;
		this.presenceKnown = false;
		this.presenceServer = null;
		this.globalKnown = false;
		this.globalServer = null;
		this.closedKnown = false;

		if (this.account !== "") {
			this.scheduleMuteRead();
		}
	}

	/**
	 * A `FAIL METADATA` naming the pointer: if it answers our SET (a full
	 * key list, a rate limit), the server kept the value it had, which this
	 * connection no longer knows. Read it again; sync/engine.ts sees the
	 * old value come back and waits longer before it uploads again.
	 */
	onSyncPointerFail(): void {
		if (this.syncSetPending) {
			this.forgetSyncPointer();
			this.rereadSyncPointer(0);
		} else if (this.syncRereading) {
			// The read was refused too (a rate limit): ask again later, or
			// the pointer stays unknown until a reconnect.
			this.rereadSyncPointer(SYNC_REREAD_DELAY_MS);
		}
	}

	/** A read of the pointer after a refused SET is out and not answered yet. */
	private syncRereading = false;
	private syncRereadTimer: ReturnType<typeof setTimeout> | null = null;

	private rereadSyncPointer(delayMs: number): void {
		if (this.syncRereadTimer !== null) {
			clearTimeout(this.syncRereadTimer);
		}

		this.syncRereadTimer = null;
		this.syncRereading = false;
		const read = () => {
			this.syncRereadTimer = null;

			if (!this.isWelcomed || this.syncPointer !== undefined) {
				return;
			}

			const line = `METADATA * GET ${SYNC_KEY}`;
			this.background.add({
				key: `metadata:get:${SYNC_KEY}`,
				cost: this.fakeLag.cost(line),
				run: () => {
					this.syncRereading = this.send(line);
				},
			});
		};

		if (delayMs <= 0) {
			read();
			return;
		}

		this.syncRereadTimer = setTimeout(read, delayMs);
		(this.syncRereadTimer as {unref?: () => void}).unref?.();
	}

	/** The pointer is unknown again: whoever follows it hears so. */
	private forgetSyncPointer(): void {
		const known = this.syncPointer !== undefined;
		this.syncPointer = undefined;
		this.syncSetPending = false;
		this.syncPointerRead();

		if (known) {
			this.dispatchBus("sync:pointer", {network: this.uuid});
		}
	}

	/** Whoever waits on {@link readSyncPointer} has its answer, or none is coming. */
	private syncPointerRead(): void {
		for (const resolve of this.syncPointerWaiters.splice(0)) {
			resolve();
		}
	}

	/**
	 * Ask the server for our own value of a key, after a notification that
	 * may be the account's but does not name our nick
	 * (handlers/metadata.ts): the 761 answer names our nick. Queued behind
	 * the user's work and asked once however many such lines arrive.
	 */
	rereadOwnMetadata(key: string): void {
		if (!this.isWelcomed || !this.caps.hasCapability("draft/metadata-2")) {
			return;
		}

		const line = `METADATA * GET ${key}`;
		this.background.add({
			key: `metadata:get:${key}`,
			cost: this.fakeLag.cost(line),
			run: () => {
				this.send(line);
			},
		});
	}

	/**
	 * Read the settings sync pointer again, for a user who asked to sync
	 * now (sync/engine.ts `syncNow`): resolves once the server answered, or
	 * at once where there is nothing to ask.
	 */
	readSyncPointer(): Promise<void> {
		if (!this.isWelcomed || !this.caps.hasCapability("draft/metadata-2")) {
			return Promise.resolve();
		}

		return new Promise((resolve) => {
			this.syncPointerWaiters.push(resolve);
			this.send(`METADATA * GET ${SYNC_KEY}`);
		});
	}

	/**
	 * Write the settings sync pointer (sync/engine.ts), behind whatever the
	 * user is waiting for. False when this connection cannot write it as a
	 * private key; then nothing is sent.
	 */
	writeSyncPointer(value: string): boolean {
		const line = this.canWriteSyncPointer ? this.metadataSetLine(SYNC_KEY, value) : undefined;

		if (!line) {
			return false;
		}

		this.syncPointer = value;
		this.syncSetQueued = true;
		this.background.add({
			key: `metadata:${SYNC_KEY}`,
			cost: this.fakeLag.cost(line),
			run: () => {
				this.syncSetQueued = false;
				this.syncSetPending = this.send(line);
			},
		});
		return true;
	}

	/** Whether a pointer written now would be private: metadata in use on a server that can say so. */
	get canWriteSyncPointer(): boolean {
		return (
			this.isWelcomed &&
			this.account !== "" &&
			this.caps.hasCapability("draft/metadata-2") &&
			this.serverVersion !== undefined &&
			this.profile.privateMetadata === true
		);
	}

	/**
	 * A `draft/authtoken` token for the file host, asked behind whatever
	 * the user is waiting for (the settings sync upload, sync/engine.ts).
	 */
	backgroundToken(service = FILEHOST_SERVICE): Promise<string> {
		const line = `TOKEN GENERATE ${service}`;
		return new Promise((resolve, reject) => {
			this.background.add({
				key: `token:${service}#${++this.roomWaits}`,
				cost: this.fakeLag.cost(line),
				run: () => {
					this.authtoken.request(service, () => this.send(line)).then(resolve, reject);
				},
			});
		});
	}

	private clearMuteRead(): void {
		if (this.muteReadTimer !== null) {
			clearTimeout(this.muteReadTimer);
			this.muteReadTimer = null;
		}
	}

	/** Dispatch on the bus this client was given (presence.ts reports through it). */
	dispatchBus<E extends keyof ServerToClientEvents>(
		event: E,
		...args: Parameters<ServerToClientEvents[E]>
	): void {
		this.bus.dispatch(event, ...args);
	}

	/**
	 * The UI opened `chanId` (or 0 for none): unread counters restart there,
	 * a pending catch-up is served now, and the channel modes (and, when
	 * none is known, its avatar) are asked for the first time round.
	 */
	open(chanId: number): void {
		this.activeChanId = chanId;
		const chan = this.channelById(chanId);

		if (chan) {
			chan.autoOpened = false; // the user has it now

			// Only a person looking reads it: a page that lands here hidden
			// (a cold start, a deep link) leaves that to attention returning
			// (presence.ts).
			if (this.isReading(chan)) {
				readNow(this, chan);
			}

			prioritiseCatchup(this, chan);

			// The modes only feed the "Channel modes" line: background work,
			// so clicking through channels during the catch-up costs the user
			// nothing (catchup.ts).
			if (chan.type === ChanType.CHANNEL && chan.state === ChanState.JOINED) {
				queueModes(this, chan);
				onChannelOpened(this, chan.name); // its avatar, when the burst said none
			}
		}
	}

	// -------------------------------------------------------------- inbound

	/** Parse and handle one inbound line (also used for local echo). */
	handleLine(line: string): void {
		const msg = parseLine(line);

		if (!msg || msg.command === "PING" || msg.command === "PONG") {
			return; // the transport answers PING itself
		}

		this.handleMessage(msg);
	}

	/**
	 * Route one parsed message: batch buffering first, then the handler for
	 * its command. Also the entry point for replaying buffered batch lines.
	 */
	handleMessage(msg: IrcMessage): void {
		// Learn our own ident@host from anything the server attributes to us
		// now: a batched line may be stored, with a host we no longer have.
		if (
			msg.source?.user !== undefined &&
			this.isSelf(msg.source.name) &&
			!msg.tags.has("batch")
		) {
			this.ident = msg.source.user;

			if (msg.source.host) {
				this.host = msg.source.host;
			}
		}

		if (interceptBatchLine(this, msg)) {
			return;
		}

		// Behind ZNC, what we saw live is what its next buffer replay repeats.
		if (
			this.behindZnc &&
			!this.replaying &&
			(msg.command === "PRIVMSG" || msg.command === "NOTICE")
		) {
			noteZncLine(this, msg);
		}

		// An answer to one of our labeled requests (request.ts): its asker
		// renders it, the handlers never see it.
		if (interceptRequestLine(this, msg)) {
			return;
		}

		// The echo of a quiet line of ours — a lookup sent to a services bot
		// (quiet.ts) — opens no window and shows nowhere.
		if (dropQuietLine(this, msg)) {
			return;
		}

		// A services bot answering a command we sent it, or the server
		// saying there is no such bot (services.ts). A line a quiet watcher
		// consumed is shown in no window — the asker renders the answer.
		if (noteServiceReply(this, msg)) {
			return;
		}

		// That bot's 401 was shown a moment ago: the services layer has it.
		if (isRepeatedMissingBot(msg)) {
			return;
		}

		// Our own JOIN (live, not replayed) is what triggers a history load;
		// the reference for a catch-up is the newest message the server
		// stamped before the JOIN, never a local line on our own clock.
		const selfJoin =
			msg.command === "JOIN" &&
			!this.replayContext &&
			msg.source !== undefined &&
			this.isSelf(msg.source.name);
		const joinName = selfJoin ? msg.params[0] ?? "" : "";
		const joined = selfJoin ? this.findChannel(joinName) : undefined;
		const beforeJoin: MsgRef | undefined = selfJoin ? joined?.catchupRef() : undefined;
		// Only once history has filled it: before that, its newest stamped line
		// can be our own previous JOIN, with the scrollback never fetched.
		const heldBeforeJoin: MsgRef | undefined =
			selfJoin && joined?.historyFilled ? joined.newestServerRef() : undefined;
		// A JOIN for a channel we are already in repeats a membership we have
		// (see handlers/join.ts): its history and modes are not asked again.
		const alreadyJoined = joined?.state === ChanState.JOINED;
		// What a reconnect's catch-up walk may stop on: only what we held at
		// this JOIN. A line relayed while the walk runs is in its pages too,
		// with the gap below it still unfilled (history.ts).
		let heldIds = joined && !alreadyJoined ? new Set(joined.msgids) : undefined;
		let before = beforeJoin;

		// An upgrade policy read on a plain connection is acted on before the
		// CAP handler answers the line: that socket gets nothing but the
		// QUIT, no `CAP REQ` and no `CAP END` that would register us there.
		if (this.checkSts(msg)) {
			return;
		}

		const handler = handlers.get(msg.command) ?? unhandled;

		try {
			handler(this, msg);
		} catch (err: unknown) {
			// eslint-disable-next-line no-console
			console.error(`[irc] handler for ${msg.command} failed on: ${msg.raw}`, err);
		}

		if (selfJoin && !alreadyJoined) {
			const chan = this.findChannel(joinName);

			// The ATTACH cursor's server-driven replay already covers the gap
			// of a channel the server restored; asking again per channel is
			// exactly what the cursor replaces (persistence.ts).
			// A window this JOIN opened with lines the device kept (a channel
			// the user had closed): they are what the catch-up walks back to.
			if (chan && !joined && chan.historyRequested) {
				const own = chan.msgRefs.get(chan.idOf(msg.tags.get("msgid") ?? "") ?? NaN);
				before = chan.newestServerRefBefore(Infinity, own) ?? chan.newestRef;
				heldIds = new Set(chan.msgids);

				if (own?.msgid) {
					heldIds.delete(own.msgid);
				}
			}

			if (chan) {
				chan.replayCovered = serverReplayCovers(this, chan, before);
			}

			if (chan && !chan.replayCovered) {
				// History + read marker, paced (catchup.ts): the active channel
				// now, the rest one at a time so the server's flood penalty
				// never queues the user's own lines.
				enqueueCatchup(this, chan, before, heldBeforeJoin, heldIds);
				this.noteFilled(chan);
			} else if (chan) {
				// The replay fills the gap, not a `more` page the last
				// connection died on: that one is asked again here.
				retryLostHistory(this, chan);
			}

			// The last autojoin echo lets the queries' markers queue behind
			// the channels (enqueueMarkerFetch).
			releaseMarkers(this);
		}
	}

	/** `@time` tag as a Date, or now. */
	timeOf(msg: IrcMessage): Date {
		const tag = msg.tags.get("time");

		if (tag) {
			const time = new Date(tag);

			if (!Number.isNaN(time.getTime())) {
				return time;
			}
		}

		return new Date();
	}

	/** Record a nick change of our own and tell the UI. */
	setNick(nick: string): void {
		this.nick = nick;
		this.bus.dispatch("nick", {network: this.uuid, nick});
	}

	/**
	 * ISUPPORT named the network: take the name unless the user gave it one
	 * ({@link IrcClientOptions.savedName}). Read here, before anything is
	 * announced: putting the user's name back from a `network:name` listener
	 * re-entered the dispatch, and the store kept whichever came last, the
	 * server's, whenever a server resent 005 (soju does on an upstream
	 * reconnect).
	 */
	serverNamed(name: string): void {
		this.setNetworkName(this.options.savedName?.() || name);
	}

	/** Record the network name and rename the lobby. */
	setNetworkName(name: string): void {
		if (name === this.networkName) {
			return;
		}

		this.networkName = name;
		this.lobby.shared.name = name;
		this.bus.dispatch("network:name", {uuid: this.uuid, name});
	}

	// -------------------------------------------------------------- helpers

	dispatch: EventBus["dispatch"] = (event, ...args) => {
		if (this.replayContext?.inert) {
			return false;
		}

		this.followInStore(event, args[0]);
		return this.bus.dispatch(event, ...args);
	};

	/**
	 * An edit, a redaction or a reaction reaches the device's store the way
	 * it reaches the UI — through the one dispatch every handler uses — so
	 * the kept line follows what is on screen. A redaction is also sent
	 * straight from its handler, for a line that is kept but not loaded
	 * (handlers/redact.ts).
	 */
	private followInStore(event: string, payload: unknown): void {
		if (event !== "msg:edit" && event !== "msg:redact" && event !== "msg:react") {
			return;
		}

		const data = payload as {chan: number; id: number};
		const chan = this.channelById(data.chan);
		const msgid = chan?.msgRefs.get(data.id)?.msgid;

		if (!chan || !this.storeKind(chan) || !msgid) {
			return;
		}

		if (event === "msg:edit") {
			const original = chan.msgRefs.get((payload as {replaces: number}).replaces)?.msgid;

			if (original) {
				this.conversations.edit(chan.name, original, msgid);
			}
		} else if (event === "msg:redact") {
			this.conversations.redact(chan.name, msgid);
		} else {
			const {text, nick, remove} = payload as {text: string; nick: string; remove: boolean};
			this.conversations.react(chan.name, msgid, text, nick, remove);
		}
	}

	/** Keep a line handed to the UI on the device (conversationStore.ts); whether it was. */
	keep(chan: Channel, msg: SharedMsg): boolean {
		const kind = this.storeKind(chan);

		if (
			!kind ||
			(chan.clearedAt !== undefined && new Date(msg.time).getTime() <= chan.clearedAt)
		) {
			return false;
		}

		// A channel we are in that the store knows nothing of (what was kept
		// was deleted: the setting went off and on): a page load joins it
		// again, as it would have.
		if (
			kind === "channel" &&
			chan.state === ChanState.JOINED &&
			!this.conversations.meta(chan.name)
		) {
			this.conversations.setJoined(chan.name, true, chan.shared.key);
		}

		const kept = this.conversations.append(chan.name, kind, msg);
		this.conversations.setFilled(chan.name, kind, chan.historyFilled);
		return kept;
	}

	/**
	 * `chan`'s catch-up walk is over. The first line relayed while it was
	 * owed is kept marked on the device (Channel.walkGap). `lost`: the walk
	 * never delivered (the connection closed, no answer), so the lines below
	 * that one are missing and the marker is shown; else they are here, and
	 * the marker goes.
	 */
	settleWalkGap(chan: Channel, lost: boolean): void {
		const id = chan.walkGap;
		chan.walkGap = undefined;

		if (typeof id !== "number") {
			return;
		}

		if (lost) {
			this.setGap(chan, id, true);
			return;
		}

		const ref = chan.msgRefs.get(id);
		const key = ref?.msgid ?? ref?.key;

		if (ref && key !== undefined && !ref.gap) {
			this.conversations.setGap(chan.name, ref.time, key, false);
		}
	}

	/**
	 * The server's replay does not cover what it was trusted to (its cursor
	 * was unknown, persistence.ts): the channels whose JOIN left the gap to
	 * it walk for themselves after all.
	 */
	catchUpUncovered(): void {
		for (const chan of this.channels) {
			if (!chan.replayCovered) {
				continue;
			}

			chan.replayCovered = false;

			if (chan.state === ChanState.JOINED) {
				enqueueCatchup(
					this,
					chan,
					chan.catchupRef(),
					chan.historyFilled ? chan.newestServerRef() : undefined,
					new Set(chan.msgids)
				);
				this.noteFilled(chan);
			}
		}
	}

	/** `chan.historyFilled` as it stands now goes with its lines on the device. */
	noteFilled(chan: Channel): void {
		const kind = this.storeKind(chan);

		if (kind) {
			this.conversations.setFilled(chan.name, kind, chan.historyFilled);
		}
	}

	/**
	 * Lines are missing before message `id` of `chan`, or no longer are: the
	 * model, the UI's divider (`msg:gap`) and the kept line follow. Always
	 * dispatched, also when nothing changed: the divider's control waits for it.
	 */
	setGap(chan: Channel, id: number, on: boolean): void {
		const ref = chan.msgRefs.get(id);

		if (!ref) {
			return;
		}

		if (!!ref.gap !== on) {
			ref.gap = on || undefined;
			const key = ref.msgid ?? ref.key;

			if (key !== undefined) {
				this.conversations.setGap(chan.name, ref.time, key, on);
			}
		}

		this.dispatch("msg:gap", {chan: chan.id, id, gap: on});
	}

	/**
	 * The user cleared `chan`'s history (client/js/history.ts, which has
	 * emptied the store's copy): everything shown is forgotten as a trim
	 * forgets it, the counters start again from nothing, and the lines kept
	 * on this device go. Nothing at or before the newest of them is kept,
	 * shown or fetched again here: without that the next page load, or the
	 * next history page, would bring the cleared lines back.
	 */
	clearHistory(chan: Channel): void {
		// By the server's clock where it stamped a line: a local one (an error
		// shown while offline) on a clock ahead would keep out what comes next.
		const newest = Math.max(chan.newestServerAt ?? 0, chan.catchupRef()?.time.getTime() ?? 0);
		chan.forget([...chan.msgRefs.keys()]);
		chan.shared.unread = 0;
		chan.shared.highlight = 0;
		chan.shared.firstUnread = 0;

		if (newest > 0) {
			chan.clearedAt = Math.max(chan.clearedAt ?? 0, newest);
			this.conversations.clear(chan.name, new Date(chan.clearedAt));
		}
	}

	casefold(s: string): string {
		return casefold(s, this.isupport.casemapping);
	}

	namesEqual(a: string, b: string): boolean {
		return namesEqual(a, b, this.isupport.casemapping);
	}

	isSelf(nick: string): boolean {
		return this.namesEqual(nick, this.nick);
	}

	isChannelName(name: string): boolean {
		return name.length > 0 && this.isupport.chantypes.includes(name[0]);
	}

	/** Position of a prefix symbol in PREFIX (0 = most privileged); unknown → large. */
	prefixRank(symbol: string): number {
		const idx = this.isupport.prefix.symbols.indexOf(symbol);
		return idx === -1 ? 1000 : idx;
	}

	/** Compiled highlight regexes, cached until nick or settings change. */
	private highlightTester = createHighlightTester();

	/** Whether `text` mentions our nick or a custom highlight keyword. */
	isHighlight(text: string): boolean {
		const {keywords, exceptions} = this.options.highlights?.() ?? {
			keywords: [],
			exceptions: [],
		};
		return this.highlightTester.isHighlight(text, this.nick, keywords, exceptions);
	}

	/**
	 * Whether `text` matches a highlight exception on its own — for
	 * highlights that are not derived from the text (the query
	 * auto-highlight), where {@link isHighlight}'s folded-in exceptions
	 * never run.
	 */
	isHighlightException(text: string): boolean {
		const {exceptions} = this.options.highlights?.() ?? {keywords: [], exceptions: []};
		return this.highlightTester.isHighlightException(text, exceptions);
	}

	/**
	 * The inbox entry for a highlight in `chan`, live, caught up or in a
	 * history page, or null. One read already (looked at here, or past
	 * another session's marker) goes in read, as one read later stays
	 * (helpers/inbox.ts), so every device lists the same mentions. A private
	 * conversation's entry is the conversation itself: only an unread line
	 * puts it in. Nothing from the lobby (inboxEntry).
	 */
	mentionEntry(chan: Channel, msg: SharedMsg, unread: boolean): InboxEntry | null {
		if (!msg.highlight || (!unread && chan.type === ChanType.QUERY)) {
			return null;
		}

		const entry = this.inboxEntry(chan, msg);
		return entry && !unread ? {...entry, read: true} : entry;
	}

	/** The inbox entry for an unread highlight in `chan` (helpers/inbox.ts), or null. */
	inboxEntry(chan: Channel, msg: SharedMsg): InboxEntry | null {
		if (!markable(chan)) {
			return null; // the lobby: no read point would ever clear it
		}

		const {keywords} = this.options.highlights?.() ?? {keywords: []};
		return entryFor(this.uuid, chan.name, msg, {
			query: chan.type === ChanType.QUERY,
			findMention: (plain) => this.highlightTester.mentionIndex(plain, this.nick, keywords),
		});
	}

	findChannel(name: string): Channel | undefined {
		return this.channels.find((chan) => this.namesEqual(chan.name, name));
	}

	/**
	 * Channels the user asked to `/join` (casefolded) whose JOIN has not come
	 * back yet. Their JOIN announces a window the user wants to see
	 * (`join.shouldOpen`, like `/query` and whois do), unlike an autojoin, a
	 * restore or a forced join, which are state and must not move the view.
	 */
	private requestedJoins = new Set<string>();

	/** Note a `/join` the user typed (commands/join.ts). */
	requestJoin(name: string): void {
		this.requestedJoins.add(this.casefold(name));
	}

	/** Whether the user asked for this channel — once: the request is consumed. */
	takeRequestedJoin(name: string): boolean {
		return this.requestedJoins.delete(this.casefold(name));
	}

	/**
	 * Channels (casefolded) whose topic/modes the user asked about without
	 * being in them (`/topic #chan`, `/mode #chan`). The 331/332/324 for a
	 * channel not in the channel list is normally dropped; one that was asked
	 * for renders in the lobby with `showInActive` instead.
	 */
	private infoAsked = new Set<string>();

	/** Note a topic/modes query for a channel we are not in (commands/). */
	markInfoAsked(name: string): void {
		this.infoAsked.add(this.casefold(name));
	}

	/** Whether the user asked about this channel — once: the request is consumed. */
	takeInfoAsked(name: string): boolean {
		return this.infoAsked.delete(this.casefold(name));
	}

	channelById(id: number): Channel | undefined {
		return this.channels.find((chan) => chan.id === id);
	}

	/**
	 * Create a channel/query and insert it after the lobby (the index is what
	 * `join` needs; always >= 1): in the order the user gave the sidebar
	 * (saved-networks `channelOrder`, names the user dragged) first, then
	 * alphabetically among the names that order does not know.
	 */
	createChannel(
		name: string,
		type: ChanType,
		options: {state?: ChanState; key?: string} = {}
	): {channel: Channel; index: number} {
		const channel = new Channel(
			this.ids.chanId(),
			name,
			type,
			(s) => this.casefold(s),
			options
		);
		const order = channelOrder(this.uuid).map((n) => this.casefold(n));

		const rank = (n: string) => {
			const i = order.indexOf(this.casefold(n));
			return i === -1 ? Infinity : i;
		};

		const mine = rank(name);
		let index = this.channels.length;

		for (let i = 1; i < this.channels.length; i++) {
			const other = this.channels[i];
			const sortable = other.type === ChanType.CHANNEL || other.type === ChanType.QUERY;
			const theirs = rank(other.name);
			const before = mine === theirs ? compareNames(name, other.name) <= 0 : mine < theirs;

			if (!sortable || before) {
				index = i;
				break;
			}
		}

		this.channels.splice(index, 0, channel);
		return {channel, index};
	}

	/**
	 * Open the query with `nick` for a line it did not ask for (a message, a
	 * catch-up), unless the user closed that conversation after `time`:
	 * then nothing opens (irc/closedQueries.ts). A `live` line — not in a
	 * replay, not in the settling window where a reattach replays unwrapped —
	 * is news whatever its time: another server stamps it with its own clock,
	 * and a reply that crossed ours can carry a time before our last line.
	 * It opens the window, and the close gives way to a reopen so a reload
	 * keeps it open.
	 */
	openAutoQuery(nick: string, time: Date, live = false): Channel | undefined {
		if (this.closed.suppresses(nick, time)) {
			if (!live) {
				return undefined;
			}

			if (this.closed.reopen(nick)) {
				this.writeClosed();
			}
		}

		const chan = this.announceChannel(nick, ChanType.QUERY);
		chan.autoOpened = true;
		return chan;
	}

	/**
	 * Write the closes this device knows to the account's private
	 * {@link CLOSED_KEY} (irc/closedQueries.ts), once this connection's read
	 * of it has answered; until then the write waits for it.
	 */
	writeClosed(): void {
		// Private conversations not kept: nothing is shared (closedQueries.ts).
		if (!closedQueriesKept()) {
			this.closedPending = false;
			return;
		}

		if (!this.closedKnown) {
			this.closedPending = true;
			return;
		}

		this.closedPending = false;

		if (
			!this.isWelcomed ||
			this.transport.state !== "open" ||
			!this.caps.hasCapability("draft/metadata-2")
		) {
			return;
		}

		// What the server keeps, and what fits one line after the command
		// (MAX_LINE_BYTES): a server allowing more must not get an unsendable line.
		const prefix = metadataSetPrefix(CLOSED_KEY);
		const room = MAX_LINE_BYTES - new TextEncoder().encode(prefix).length;
		const value = encodeClosed(
			this.closed.entries(),
			Math.min(this.metadataMaxValueBytes(), room),
			Date.now()
		);
		const line = this.metadataSetLine(CLOSED_KEY, value);

		if (line) {
			this.send(line);
		}
	}

	/**
	 * Sharing stopped (closedQueries.ts setClosedQueriesKept, or a login read
	 * that finds a list while it is off): delete the account's list of closed
	 * conversations, which the network's operators can read, if this
	 * connection can. The server answers the delete with a 766, the same
	 * "key not set" a read gets, and that (closedQueries.ts onClosedValue)
	 * is what marks the network done: a delete lost with the socket or
	 * refused (`FAIL METADATA RATE_LIMITED`) is tried again at the next read.
	 */
	unshareClosed(): void {
		this.closedPending = false;

		if (
			this.isWelcomed &&
			this.transport.state === "open" &&
			this.account &&
			this.caps.hasCapability("draft/metadata-2")
		) {
			this.send(`METADATA * SET ${CLOSED_KEY}`);
		}
	}

	/**
	 * The server said it throttled this connection (handlers/error.ts): the
	 * retry after it waits `waitMs`, or the transport's fallback.
	 */
	noteThrottled(waitMs: number | undefined): void {
		this.transport.throttled?.(waitMs);
	}

	/** The server's `max-value-bytes` (draft/metadata-2): a plain number, else nefarious2's 300. */
	private metadataMaxValueBytes(): number {
		const token = (this.caps.value("draft/metadata-2") ?? "")
			.split(",")
			.find((entry) => entry.startsWith("max-value-bytes="));
		const value = token?.slice("max-value-bytes=".length) ?? "";
		return /^[1-9]\d*$/.test(value) ? Number(value) : 300;
	}

	/** Create + announce (`join` event) a channel or query. */
	announceChannel(
		name: string,
		type: ChanType,
		options: {state?: ChanState; key?: string; shouldOpen?: boolean} = {}
	): Channel {
		const {channel, index} = this.createChannel(name, type, options);
		this.bus.dispatch("join", {
			network: this.uuid,
			chan: channel.snapshot(),
			index,
			shouldOpen: options.shouldOpen ?? false,
		});

		// A window the user had closed, opened again: what was kept of it.
		if ((type === ChanType.CHANNEL || type === ChanType.QUERY) && this.announced) {
			this.restoreWindow(channel);

			// Asked for by the user: open from here on, a reload included.
			if (type === ChanType.QUERY && options.shouldOpen) {
				this.conversations.reopen(name, "query");
			}
		}

		return channel;
	}

	/** What the store calls `chan`'s kind, or undefined for a window it does not keep. */
	storeKind(chan: Channel): ConvKind | undefined {
		return chan.type === ChanType.CHANNEL
			? "channel"
			: chan.type === ChanType.QUERY
			? "query"
			: undefined;
	}

	/**
	 * Hand the restored windows their kept lines, as one history page each
	 * (`more`, negative ids), before any connection: a page load is then a
	 * reconnect. The lines are remembered by msgid like any page, so the
	 * server's own copy of them (the ATTACH cursor's replay, a CHATHISTORY
	 * page) is deduplicated against them, and a channel's JOIN starts the
	 * catch-up walk from its newest one instead of a first fill (history.ts).
	 */
	private restoreWindows(): void {
		for (const chan of this.restoredWindows.splice(0)) {
			if (this.channels.includes(chan)) {
				this.restoreWindow(chan);
			}
		}
	}

	/**
	 * Hand `chan` the lines this device kept of it, if it kept any: at the
	 * first announce for the windows the last page left open, and when a
	 * window the user had closed is opened again (a channel joined anew, a
	 * private conversation written in or asked for).
	 */
	private restoreWindow(chan: Channel): void {
		{
			const meta = this.conversations.meta(chan.name);
			chan.clearedAt = meta?.clearedAt;
			const messages = this.conversations.restoredMessages(chan.name);

			if (messages.length === 0) {
				return;
			}

			const ids = this.historyIds(messages.length);
			let lastRef: MsgRef | undefined;
			// Lines this device had not read when the page went away count
			// again; where neither a read point nor one was kept, nothing does.
			const read = this.conversations.readPoint(chan.name);
			const page: Array<[SharedMsg, MsgRef]> = [];
			let lastRead = 0;

			messages.forEach((msg, i) => {
				msg.id = ids[i];
				const ref = chan.remember(msg);
				lastRef = ref;
				page.push([msg, ref]);

				if (read && ref.time.getTime() <= read.getTime()) {
					lastRead = msg.id;
				}
			});

			for (const [msgid, index] of this.conversations.restoredAliases(chan.name)) {
				if (!chan.idByMsgid.has(msgid)) {
					chan.idByMsgid.set(msgid, messages[index].id);
				}
			}

			chan.newestRef ??= lastRef;
			chan.shared.totalMessages += messages.length;

			if (chan.type === ChanType.CHANNEL) {
				// As a live page holds them: the JOIN's catch-up walks back
				// to these lines, and the server's replay may cover the gap
				// when they were complete (persistence.ts serverReplayCovers).
				chan.historyRequested = true;
				chan.historyFilled = !!meta?.filled;
				// Its JOIN is state, not something that happened.
				chan.rejoining = chan.autoJoin;
			}

			// Older lines: the device's first, then the server's. A private
			// conversation's server may keep none, so it offers only what
			// the device has.
			const moreAvailable =
				chan.type === ChanType.CHANNEL || this.conversations.hasOlder(chan.name);
			this.bus.dispatch("more", {
				chan: chan.id,
				messages,
				totalMessages: chan.shared.totalMessages + (moreAvailable ? 1 : 0),
				moreAvailable,
				device: this.conversations.hasOlder(chan.name),
			});

			// Only what was really read: a bound taken from the oldest unread
			// line would pass off an older one the catch-up brings as read.
			if (meta?.read) {
				chan.readMarker = read;
			}

			if (read) {
				countPageUnread(this, chan, page, read, lastRead);
			}
		}
	}

	/**
	 * Put the server notices and WALLOPS the last page kept back into the
	 * lobby, as one history page (noticelog.ts): the server never replays
	 * them, and a discarded PWA would otherwise come back without them.
	 * Asynchronous (IndexedDB), so live lines may already be there; the page
	 * goes in ahead of them.
	 */
	private async restoreNotices(): Promise<void> {
		// The services feed's lines (servicesfeed.ts) were channel messages,
		// never lobby lines: they come back for the Opers rollup only.
		const entries = (await this.noticeLog.load()).filter(
			(entry) => entry.type === "snotice" || entry.type === "wallops"
		);

		if (entries.length === 0) {
			return;
		}

		const ids = this.historyIds(entries.length);
		const messages = entries.map((entry, i) => {
			const msg: SharedMsg = {
				users: [],
				...noticeMessage(entry, true),
				id: ids[i],
			} as SharedMsg;
			this.lobby.remember(msg);
			return msg;
		});

		this.lobby.shared.totalMessages += messages.length;
		this.bus.dispatch("more", {
			chan: this.lobby.id,
			messages,
			totalMessages: this.lobby.shared.totalMessages,
			moreAvailable: false,
		});
	}

	/** Drop a channel from the model and the UI (`part` event). */
	removeChannel(chan: Channel): void {
		// Closed: not brought back by itself. Its lines stay for the day it
		// is opened again.
		if (this.storeKind(chan)) {
			this.conversations.close(chan.name, chan.catchupRef()?.time);
		}

		const idx = this.channels.indexOf(chan);

		if (idx > 0) {
			this.channels.splice(idx, 1);
		}

		if (this.activeChanId === chan.id) {
			this.activeChanId = 0;
		}

		dropFromCatchup(this, chan);
		this.bus.dispatch("part", {chan: chan.id});
	}

	/**
	 * Allocate an id, keep the unread counters and dispatch `msg`. Mirrors
	 * `Chan.pushMessage` in the old server. With `replay` (history catch-up
	 * appends) the message counts as unread as it would have live — what
	 * someone else said, not an edit, newer than the read marker — and
	 * `increasesUnread` is ignored; the flag travels on the `msg` event so
	 * the consumer skips notifications. A highlight, replayed or not, also
	 * goes out as `inbox:add`, read when it is read already. `ids`: the catch-up's own block
	 * ({@link reserveIds}), while it lasts. `id`: a catch-up line placed
	 * among the rows already shown, by its time (history.ts `placeByTime`):
	 * it takes that id. `old`: such a line, placed or not (out of room
	 * between its neighbours): it is not the channel's newest line, a line
	 * of ours moves `firstUnread` only forward, and one that counts as unread
	 * below the marker moves it back above itself and is flagged `counted`
	 * for the store, whose own marker may lie elsewhere.
	 */
	pushMessage(
		chan: Channel,
		partial: Partial<SharedMsg>,
		increasesUnread = false,
		{
			replay = false,
			ids,
			id,
			old = false,
		}: {replay?: boolean; ids?: IdBlock; id?: number; old?: boolean} = {}
	): SharedMsg {
		const msg: SharedMsg = {
			users: [],
			...partial,
			id: 0,
			time: partial.time ?? new Date(),
		};

		if (this.replayContext) {
			// History replay: collect, the caller allocates ids and delivers.
			this.replayContext.collected.messages.push({chan, msg});
			return msg;
		}

		const placed = old;
		msg.id = id ?? (ids && ids.next < ids.end ? ids.next++ : this.ids.msgId());
		const ref = chan.remember(msg);
		const newest = chan.newestRef;

		// A catch-up line is delivered after the lines relayed while it was
		// fetched: one older than a line the server stamped since is not the
		// newest, or the read marker would stop short of that line. Judged
		// against a server-stamped line only: a local one is on our clock.
		if (
			!newest ||
			(!placed && (!replay || !newest.msgid || ref.time.getTime() >= newest.time.getTime()))
		) {
			chan.newestRef = ref;
		}

		this.noteCursor(msg);

		// Before the counting below, which may move the read point it keeps.
		if (this.keep(chan, msg) && chan.walkGap === true && !replay) {
			const key = ref.msgid ?? ref.key;

			if (key !== undefined) {
				chan.walkGap = msg.id;
				this.conversations.setGap(chan.name, ref.time, key, true);
			}
		}

		// An original its author's edit already replaced on screen counts
		// for nothing: the edit counted in its place (privmsg.ts counts an
		// edit whose original is not shown, countsAsUnread too).
		const lateEdit = this.takeLateEdit(chan, msg)?.id;
		const shared = chan.shared;
		shared.totalMessages++;
		// Already read on another session (draft/read-marker), e.g. a catch-up.
		const read =
			chan.readMarker !== undefined && ref.time.getTime() <= chan.readMarker.getTime();
		const said = SAID_TYPES.has(msg.type ?? MessageType.MESSAGE);

		if (lateEdit !== undefined) {
			// Hidden behind its edit, which counted already: nothing to count,
			// and an old line of ours reads nothing either.
		} else if (msg.self) {
			// Something we said is read by definition; our own JOIN/MODE
			// are not (a reconnect must not advance the read marker), and
			// replayed by a catch-up they leave the counters and the
			// new-messages line where the lines before them put them.
			if (
				!replay ||
				(said && (!placed || !shared.firstUnread || msg.id > shared.firstUnread))
			) {
				shared.firstUnread = msg.id;
			}

			if (said && replay) {
				// An old line of ours in a catch-up read what came before it,
				// not a live line that arrived while the catch-up was out. No
				// MARKREAD: the server has the line, and the marker is now at it.
				applyReadMarker(this, chan, ref.time);
			} else if (said) {
				shared.unread = 0;
				shared.highlight = 0;
				scheduleMarkRead(this, chan);
			}
		} else if (this.isReading(chan)) {
			// Only a person looking reads it; a hidden page marks nothing
			// (presence.ts marks the open channel when attention returns).
			scheduleMarkRead(this, chan);
		} else if (!read) {
			if (!shared.firstUnread) {
				shared.firstUnread = msg.id;
			}

			// A catch-up line counts as privmsg.ts counts a live one.
			if (replay ? countsAsUnread(msg, chan) : increasesUnread || msg.highlight) {
				shared.unread++;
				ref.unread = true;
				const kind = chan.readMarker ? undefined : this.storeKind(chan);

				if (kind) {
					this.conversations.setUnread(chan.name, kind, ref.time);
				}
			}

			// Placed among older rows by its time (history.ts `placeByTime`),
			// it may lie below the marker: the marker goes back above it.
			if (placed && ref.unread && msg.id <= shared.firstUnread) {
				shared.firstUnread = this.rowBefore(chan, msg.id);
			}

			if (msg.highlight) {
				shared.highlight++;
				ref.highlight = true;
			}
		}

		this.bus.dispatch("msg", {
			chan: chan.id,
			msg,
			unread: shared.unread,
			highlight: shared.highlight,
			...(replay ? {replay: true} : {}),
			...(placed ? {placed: true} : {}),
			...(placed && ref.unread ? {counted: true} : {}),
		});
		// An original its edit already replaced is not news, read or not.
		if (lateEdit !== undefined) {
			this.dispatch("msg:edit", {chan: chan.id, id: lateEdit, replaces: msg.id});
		}

		const entry = lateEdit !== undefined ? null : this.mentionEntry(chan, msg, !!ref.highlight);

		if (entry) {
			this.bus.dispatch("inbox:add", {entries: [entry]});
		}

		return msg;
	}

	/**
	 * Run `fn` with every `pushMessage` collected instead of dispatched, and
	 * handlers told (via {@link replaying}) to skip state side effects. Used
	 * to turn a chathistory batch into messages (history.ts). `inert`: nothing
	 * a handler dispatches gets out either, for rows that are only being looked
	 * at (historysearch.ts), where history's `inbox:drop` for an edit would be wrong.
	 */
	collectReplay(
		target: Channel,
		fn: () => void,
		inert = false,
		earlier?: ReplayCollection
	): ReplayCollection {
		const previous = this.replayContext;
		const context = {
			target,
			inert,
			earlier,
			collected: {messages: [], after: []} as ReplayCollection,
		};
		this.replayContext = context;

		try {
			fn();
		} finally {
			this.replayContext = previous;
		}

		return context.collected;
	}

	/**
	 * Run `fn` once the messages of the current replay are delivered (ids
	 * allocated, msgid map filled) — or right away when not replaying. This
	 * is how `msg:react` / `msg:redact` / `msg:edit` keep the contract's
	 * ordering guarantee: they always follow the `msg` they refer to.
	 */
	afterReplay(fn: () => void): void {
		if (this.replayContext) {
			this.replayContext.collected.after.push(fn);
		} else {
			fn();
		}
	}

	/**
	 * A message of `chan` collected by the replay under way, by msgid: from
	 * this line or an earlier one of the same page (`collectReplay`'s `earlier`).
	 */
	replayedMessage(chan: Channel, msgid: string): SharedMsg | undefined {
		const context = this.replayContext;
		const find = (c: ReplayCollection | undefined) =>
			c?.messages.find((m) => m.chan === chan && m.msg.msgid === msgid)?.msg;
		return find(context?.collected) ?? find(context?.earlier);
	}

	/** True inside {@link collectReplay}: handlers must not touch channel state. */
	get replaying(): boolean {
		return this.replayContext !== null;
	}

	/** The channel whose history is being replayed (for QUIT/NICK, which name none). */
	get replayTarget(): Channel | undefined {
		return this.replayContext?.target;
	}

	/**
	 * Ids for a catch-up gap that arrives after lines relayed live meanwhile
	 * but goes above them ({@link IdAllocator.reserve}): taken when the
	 * catch-up starts, before any of those lines.
	 */
	reserveIds(): IdBlock {
		return this.ids.reserve(GAP_IDS);
	}

	/** The id of the row just before `id` in `chan` (by id), or just under `id`. */
	private rowBefore(chan: Channel, id: number): number {
		let before: number | undefined;

		for (const other of chan.msgRefs.keys()) {
			if (other < id && (before === undefined || other > before)) {
				before = other;
			}
		}

		return before ?? id - 1;
	}

	/** Ids for `count` older messages, below everything shown so far (see ids.ts). */
	historyIds(count: number): number[] {
		return this.ids.historyIds(count);
	}

	/**
	 * Remember `msg` as the newest thing we have shown, if it is. The
	 * catch-up cursor is the globally newest msgid over every channel and
	 * query, picked by time so a page of older history (`more`, the LATEST
	 * fill) can never move it backwards. Called wherever a message gets its
	 * id: {@link pushMessage} for live and appended messages, history.ts for
	 * prepended ones.
	 */
	noteCursor(msg: SharedMsg): void {
		if (!msg.msgid) {
			return;
		}

		const time = (msg.time instanceof Date ? msg.time : new Date(msg.time)).getTime();

		if (Number.isNaN(time) || (this.cursor && this.cursor.time >= time)) {
			return;
		}

		this.cursor = {msgid: msg.msgid, time};

		if (this.cursorTimer === null) {
			// Trailing throttle: a busy channel must not write localStorage
			// once per line.
			this.cursorTimer = setTimeout(() => {
				this.cursorTimer = null;
				this.saveCursor();
			}, CURSOR_SAVE_INTERVAL_MS);
		}
	}

	/**
	 * The server's replay (persistence.ts) comes one channel at a time and
	 * moves the cursor past those whose turn has not come: until it is over
	 * ({@link releaseCursor}) the old one stands.
	 */
	holdCursor(): void {
		this.heldCursor = this.cursor;
	}

	/** The replay is over: the cursor counts again. */
	releaseCursor(): void {
		if (this.heldCursor) {
			this.heldCursor = undefined;
			this.saveCursor();
		}
	}

	/** Write the cursor now, throttle or not (the connection is going away). */
	private saveCursor(): void {
		if (this.cursorTimer !== null) {
			clearTimeout(this.cursorTimer);
			this.cursorTimer = null;
		}

		const cursor = this.heldCursor ?? this.cursor;

		if (cursor) {
			// A network the user never saved has nowhere to keep it: skip.
			setCursor(this.uuid, cursor);
		}
	}

	/** Tell the UI a channel's user list changed (it will ask `names`). */
	usersChanged(chan: Channel): void {
		this.bus.dispatch("users", {chan: chan.id});
	}
}

// ----------------------------------------------------------------- utilities

/** Where a newly created channel/query lands in the sidebar: the active
 * locale's collation, case-insensitively as before (sensitivity "base"
 * matches the old localeCompare options). */
function compareNames(a: string, b: string): number {
	return collator({sensitivity: "base"}).compare(a, b);
}

function sanitizeIdent(nick: string): string {
	const ident = nick.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 10);
	return ident || "seance";
}

/** `host[:port][/path]` with an optional scheme → hostname only. */
function hostnameOf(host: string): string {
	const stripped = host.replace(/^(?:wss?|https?|ircs?):\/\//i, "");
	const slash = stripped.indexOf("/");
	return slash === -1 ? stripped : stripped.slice(0, slash);
}

export function buildUrl(
	host: string,
	port: number,
	tls: boolean,
	transport?: ConnectOptions["transport"]
): string {
	const stripped = host.trim().replace(/^(?:wss?|https?|ircs?):\/\//i, "");
	const slash = stripped.indexOf("/");
	let hostname = slash === -1 ? stripped : stripped.slice(0, slash);
	const path = slash === -1 ? "/" : stripped.slice(slash);

	if (hostname.includes(":") && !hostname.startsWith("[")) {
		hostname = `[${hostname}]`; // bare IPv6 literal
	}

	if (transport === "tcp") {
		return `${tls ? "ircs" : "irc"}://${hostname}:${port}`; // no path over TCP
	}

	return `${tls ? "wss" : "ws"}://${hostname}:${port}${path}`;
}

/** The host to dial over TCP: no scheme, path or IPv6 brackets. */
export function tcpHostOf(host: string): string {
	const name = hostnameOf(host.trim());
	return name.startsWith("[") && name.endsWith("]") ? name.slice(1, -1) : name;
}

/** The cursor stored for `uuid`, if the network was saved and has one. */
function savedCursor(uuid: string): NetworkCursor | undefined {
	try {
		return getSavedNetwork(uuid)?.cursor;
	} catch (err: unknown) {
		return undefined;
	}
}

/** A readable, stable id so per-network preferences survive reloads. */
export function deriveUuid(host: string, port: number, nick: string): string {
	const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9.-]+/g, "_");
	return `${clean(hostnameOf(host))}-${port}-${clean(nick)}`;
}

/** `"#a key, b, #c"` → channels with optional keys; a missing prefix gets `#`. */
export function parseJoinList(join: string): {name: string; key: string}[] {
	const result: {name: string; key: string}[] = [];

	for (const entry of join.split(",")) {
		const [rawName, key = ""] = entry.trim().split(/\s+/);

		if (!rawName) {
			continue;
		}

		const name = CHANNEL_PREFIXES.includes(rawName[0]) ? rawName : `#${rawName}`;

		if (!result.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
			result.push({name, key});
		}
	}

	return result;
}
