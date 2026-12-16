/**
 * WHOIS / WHOWAS replies, accumulated per nick until 318 / 369 and then
 * shown as one `whois` message where the user is (lobby + `showInActive`,
 * docs/projects/reply-routing.md) — never opening a query window. Field
 * names match irc-framework's so
 * `client/components/MessageTypes/whois.vue` renders unchanged.
 */

import {ChanType} from "../../../../shared/types/chan";
import {MessageType} from "../../../../shared/types/msg";
import type {IrcClient} from "../client";
import type {IrcMessage} from "../message";
import {t} from "../../i18n/core";
import type {Handler} from "../types";
import type {WhoisData, WhoisMetadata} from "../../../../shared/types/whois";
import {parseAvatarUrl} from "../../avatars/url";
import {AWAY_STAR} from "../presence";
import {isIp} from "../profiles/report";
import {pendingLabelSpent} from "../pending";
import {multilineAnswered} from "../multiline";

const pending = new WeakMap<IrcClient, Map<string, WhoisData>>();

/**
 * While {@link collectWhois} replays a reply, the records go here instead of
 * the client's map, and a finished one is kept instead of shown.
 */
let collecting: {map: Map<string, WhoisData>; done: WhoisData | null} | null = null;

function pendingFor(client: IrcClient): Map<string, WhoisData> {
	if (collecting) {
		return collecting.map;
	}

	let map = pending.get(client);

	if (!map) {
		map = new Map();
		pending.set(client, map);
	}

	return map;
}

/**
 * The socket closed: a WHOIS it cut off before its 318 never ends. Its record
 * would otherwise take the next WHOIS of that nick's replies into it, and
 * swallow a 301 about the nick as a WHOIS in progress.
 */
export function resetWhois(client: IrcClient): void {
	pending.delete(client);
}

/** The in-progress record for the nick in params[1], created on first use. */
function record(client: IrcClient, msg: IrcMessage): WhoisData | undefined {
	const nick = msg.params[1];

	if (!nick) {
		return undefined;
	}

	const map = pendingFor(client);
	const key = client.casefold(nick);
	let data = map.get(key);

	if (!data) {
		data = {nick};
		map.set(key, data);
	}

	return data;
}

function last(msg: IrcMessage): string {
	return msg.params[msg.params.length - 1] ?? "";
}

/** A handler that stores the trailing parameter under `field`. */
function trailing(field: keyof WhoisData): Handler {
	return (client, msg) => {
		const data = record(client, msg);

		if (data) {
			(data as unknown as Record<string, unknown>)[field] = last(msg);
		}
	};
}

/** Show the finished record (or "no such nick") and forget it. */
function finish(client: IrcClient, msg: IrcMessage, whowas: boolean): void {
	const nick = msg.params[1];

	if (!nick) {
		return;
	}

	const map = pendingFor(client);
	const key = client.casefold(nick);
	const data = map.get(key);
	map.delete(key);

	const found = data && data.ident !== undefined ? data : null;

	if (found) {
		if (whowas) {
			found.whowas = true;
			// What someone set on themselves is said only of who is here now.
			delete found.metadata;
		}

		stamp(found);
	}

	if (collecting) {
		collecting.done = found;
		return;
	}

	// Errors never open windows: the nick may contain illegal characters.
	if (!found) {
		client.pushMessage(client.lobby, {
			type: MessageType.ERROR,
			time: client.timeOf(msg),
			text: t("msg.noSuchNick", {nick}),
			showInActive: true,
		});
		return;
	}

	client.pushMessage(client.lobby, {
		type: MessageType.WHOIS,
		time: client.timeOf(msg),
		whois: found,
		showInActive: true,
	});
}

/** Absolute times from the server's relative `idle` and epoch `logon`. */
function stamp(data: WhoisData): void {
	if (data.idle !== undefined) {
		data.idleTime = Date.now() - parseInt(data.idle, 10) * 1000;
	}

	if (data.logon !== undefined) {
		data.logonTime = parseInt(data.logon, 10) * 1000;
	}
}

// RPL_WHOISUSER / RPL_WHOWASUSER: <me> <nick> <user> <host> * :<real name>
const whoisUser: Handler = (client, msg) => {
	const data = record(client, msg);

	if (!data) {
		return;
	}

	// WHOWAS sends one 314 per remembered session, newest first: keep that one.
	if (msg.command === "314" && data.ident !== undefined) {
		return;
	}

	data.nick = msg.params[1];
	data.ident = msg.params[2] ?? "";
	data.hostname = msg.params[3] ?? "";
	data.real_name = last(msg);
};

// RPL_WHOISSERVER: <me> <nick> <server> :<server info>
const whoisServer: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.server = msg.params[2] ?? "";
		data.server_info = last(msg);
	}
};

// RPL_WHOISIDLE: <me> <nick> <idle seconds> [<signon epoch>] :seconds idle...
const whoisIdle: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.idle = msg.params[2] ?? "0";

		if (msg.params.length > 4) {
			data.logon = msg.params[3];
		}
	}
};

// RPL_WHOISCHANNELS: <me> <nick> :<prefix>#chan ... (may repeat)
const whoisChannels: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.channels = data.channels ? `${data.channels} ${last(msg)}` : last(msg);
	}
};

// RPL_WHOISACCOUNT: <me> <nick> <account> :is logged in as
const whoisAccount: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.account = msg.params[2] ?? "";
	}
};

// RPL_WHOISHOST: <me> <nick> :is connecting from <user>@<host> <ip>
const whoisHost: Handler = (client, msg) => {
	const data = record(client, msg);
	const match = last(msg).match(/.*@([^ ]+) ([^ ]+).*$/);

	if (data && match) {
		data.actual_hostname = match[1];
		data.actual_ip = match[2];
	}
};

// RPL_WHOISACTUALLY, in two shapes: ircu and nefarious2 send
// `<me> <nick> [<user>@]<host> <ip> :Actual user@host, Actual IP`; the
// ratbox family (Charybdis, Solanum) sends `<me> <nick> <ip> :actually using
// host`, the IP alone.
const whoisActually: Handler = (client, msg) => {
	const data = record(client, msg);

	if (!data) {
		return;
	}

	if (msg.params.length === 4) {
		const ip = msg.params[2];

		if (isIp(ip)) {
			data.actual_ip = ip;
		}

		return;
	}

	const userHost = msg.params[msg.params.length - 3] ?? "";
	const ip = msg.params[msg.params.length - 2] ?? "";
	const at = userHost.indexOf("@");
	const host = userHost.slice(at + 1);

	// UnrealIRCd reuses 338 for something else; ignore it when nothing parses.
	if (ip && host && msg.params.length >= 5) {
		data.actual_ip = ip;
		data.actual_hostname = host;

		if (at !== -1) {
			data.actual_username = userHost.slice(0, at);
		}
	}
};

// RPL_WHOISSECURE: <me> <nick> :is using a secure connection
const whoisSecure: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.secure = true;
	}
};

// RPL_WHOISCERTFP: <me> <nick> :has client certificate fingerprint <fp>
// (276 elsewhere, 616 on nefarious2): the fingerprint itself when it is one.
const whoisCertfp: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		const text = last(msg);
		const certfp = /([0-9a-f]{32,})\s*$/i.exec(text)?.[1] ?? text;
		data.certfp = data.certfp ?? certfp;
		data.certfps = [...(data.certfps ?? []), certfp];
	}
};

// RPL_WHOISSPECIAL: <me> <nick> :<free text> (may repeat). On nefarious2
// it also carries SWHOIS text and, for opers, the bouncer session line.
const whoisSpecial: Handler = (client, msg) => {
	const data = record(client, msg);

	if (!data) {
		return;
	}

	const text = last(msg);

	if (/^has a bouncer session\b/.test(text)) {
		data.bouncer = text.replace(/^has a /, "");
		return;
	}

	data.special = [...(data.special ?? []), text];
};

// nefarious2 RPL_WHOISWEBSOCKET (672): <me> <nick> :is connected via WebSocket (origin: <o>)
const whoisWebsocket: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.websocket = /\(origin: (.*)\)$/.exec(last(msg))?.[1] ?? last(msg);
	}
};

// nefarious2 RPL_WHOISWEBIRC (325): <me> <nick> :is connected via <description>
const whoisWebirc: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.webirc = last(msg).replace(/^is connected via /, "");
	}
};

// nefarious2 RPL_WHOISMARKS (339): <me> <nick> :is marked: <a, b> (may repeat)
const whoisMarks: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		const marks = last(msg)
			.replace(/^is marked: /, "")
			.split(/,\s*/)
			.filter(Boolean);
		data.marks = [...(data.marks ?? []), ...marks];
	}
};

// nefarious2 RPL_WHOISKILL (343): <me> <nick> :is Kill listed on <x>
const whoisKill: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.killListed = last(msg).replace(/^is Kill listed on /, "");
	}
};

/** The metadata keys a WHOIS shows (the IRCv3 registry's user keys), by the field each fills. */
const METADATA_FIELDS = new Map<string, keyof WhoisMetadata>([
	["avatar", "avatar"],
	["display-name", "displayName"],
	["pronouns", "pronouns"],
	["status", "status"],
	["homepage", "homepage"],
]);

/** `value` as one http or https URL, normalized; null when it is not one. */
function webUrl(value: string): string | null {
	if (/\s/.test(value)) {
		return null;
	}

	try {
		const url = new URL(value);
		return /^https?:$/.test(url.protocol) ? url.href : null;
	} catch {
		return null;
	}
}

/**
 * RPL_WHOISKEYVALUE (draft/metadata-2): <me> <nick> <key> <visibility>
 * :<value>, one per key the user has set that we may see. nefarious2 sends
 * them to a client with the capability, for anyone, a shared channel or not.
 * Only the keys in {@link METADATA_FIELDS} are kept, and only public ones (a
 * WHOIS of ourselves lists our private keys too, which are this client's own
 * state); the rest are dropped rather than printed raw. A homepage that is
 * not a single web address and an avatar this client would never load are
 * dropped; a homepage is kept as the URL it is, and shown as one link.
 */
const whoisKeyValue: Handler = (client, msg) => {
	// Only into a reply under way: a 760 naming another nick would leave a
	// record for the next WHOIS of it to inherit.
	const data = pendingFor(client).get(client.casefold(msg.params[1] ?? ""));

	if (!data || msg.params.length !== 5 || msg.params[3] !== "*") {
		return;
	}

	const field = METADATA_FIELDS.get(msg.params[2].toLowerCase());
	let value: string | null = msg.params[4].trim();

	if (field === "homepage") {
		value = webUrl(value);
	} else if (field === "avatar" && !parseAvatarUrl(value)) {
		value = null;
	}

	if (!field || !value) {
		return;
	}

	data.metadata = {...data.metadata, [field]: value};
};

// RPL_WHOISCOUNTRY: <me> <nick> [<code>] :<country>
const whoisCountry: Handler = (client, msg) => {
	const data = record(client, msg);

	if (data) {
		data.country = last(msg);

		if (msg.params.length === 4) {
			data.country_code = msg.params[2];
		}
	}
};

/**
 * RPL_AWAY: <me> <nick> :<away message>. Part of a WHOIS when one is in
 * progress; otherwise the server's reply to a PRIVMSG to an away user,
 * which is shown once in their query window.
 */
const away: Handler = (client, msg) => {
	const nick = msg.params[1];

	if (!nick) {
		return;
	}

	// It may answer a message of ours whose echo then comes unlabelled.
	const label = msg.tags.get("label");

	if (label && !collecting) {
		pendingLabelSpent(client, label, nick);
		// The server delivered it: a multi-line batch of ours may be
		// answered by this alone, its echo coming unlabelled or not at all.
		multilineAnswered(client, label);
	}

	const raw = last(msg);
	// `draft/pre-away`: nefarious2 hands a viewer that speaks it the bare
	// `*` (away, no reason given) where others get its stock message. It is
	// kept as the star: the whois card shows "Away" with no message for it,
	// the query "is away" with none.
	const star = raw === AWAY_STAR;
	const state = star ? AWAY_STAR : raw || t("whois.awayNoReason");
	const inProgress = pendingFor(client).get(client.casefold(nick));

	if (inProgress || collecting) {
		if (inProgress) {
			inProgress.away = state;
		}

		return;
	}

	const chan = client.findChannel(nick);
	const text = star ? "" : state;

	// The query keeps the star as the AWAY handler does (handlers/away.ts).
	if (!chan || chan.type !== ChanType.QUERY || chan.userAway === state) {
		return;
	}

	chan.userAway = state;
	chan.awayShown = true;
	client.pushMessage(chan, {
		type: MessageType.AWAY,
		time: client.timeOf(msg),
		text,
		from: chan.userRef(nick),
	});
};

const endOfWhois: Handler = (client, msg) => finish(client, msg, false);
const endOfWhowas: Handler = (client, msg) => finish(client, msg, true);

const handlers = {
	"276": whoisCertfp,
	"301": away,
	"307": trailing("registered_nick"),
	"310": trailing("helpop"),
	"311": whoisUser,
	"312": whoisServer,
	"313": trailing("operator"),
	"314": whoisUser,
	"317": whoisIdle,
	"318": endOfWhois,
	"319": whoisChannels,
	"320": whoisSpecial,
	"325": whoisWebirc,
	"330": whoisAccount,
	"335": trailing("bot"),
	"338": whoisActually,
	"339": whoisMarks,
	"343": whoisKill,
	"344": whoisCountry,
	"369": endOfWhowas,
	"378": whoisHost,
	"379": trailing("modes"),
	"569": trailing("asn"),
	"616": whoisCertfp,
	"671": whoisSecure,
	"672": whoisWebsocket,
	"760": whoisKeyValue,
};

/**
 * The record a labeled WHOIS or WHOWAS reply (request.ts) describes, built by
 * the same handlers as a shown one but never pushed to a window: the user
 * profile's quiet lookup. Null when the reply names no such user.
 */
export function collectWhois(client: IrcClient, lines: IrcMessage[]): WhoisData | null {
	const run = {map: new Map<string, WhoisData>(), done: null as WhoisData | null};
	collecting = run;

	try {
		for (const msg of lines) {
			const handler = (handlers as Record<string, Handler | undefined>)[msg.command];
			handler?.(client, msg);
		}
	} finally {
		collecting = null;
	}

	return run.done;
}

export default handlers;
