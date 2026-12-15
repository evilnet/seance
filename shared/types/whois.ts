/**
 * A WHOIS / WHOWAS reply as one record (client/js/irc/handlers/whois.ts).
 * Field names match irc-framework's, so the `whois` message renderer reads
 * them unchanged; the user profile (UserCard.vue) reads the same record.
 */
/**
 * What the user set on themselves: the draft/metadata-2 keys a WHOIS lists
 * (760) that this client shows, public ones only. Their own words, not the
 * server's, and shown apart from what the server says (the registry's `bot`
 * key, the name of a bot's software, is left out: beside a network's bot mode
 * it reads as the server vouching for it).
 */
export interface WhoisMetadata {
	/** The `avatar` value as it was set: a URL avatars/url.ts will load. */
	avatar?: string;
	displayName?: string;
	pronouns?: string;
	status?: string;
	/** An http or https URL. */
	homepage?: string;
}

export interface WhoisData {
	nick: string;
	metadata?: WhoisMetadata;
	ident?: string;
	hostname?: string;
	real_name?: string;
	server?: string;
	server_info?: string;
	operator?: string;
	channels?: string;
	modes?: string;
	/** Seconds idle, as sent by the server. */
	idle?: string;
	/** Epoch seconds of sign-on, as sent by the server. */
	logon?: string;
	registered_nick?: string;
	actual_ip?: string;
	actual_hostname?: string;
	actual_username?: string;
	secure?: boolean;
	certfp?: string;
	certfps?: string[];
	account?: string;
	special?: string[];
	helpop?: string;
	bot?: string;
	away?: string;
	country?: string;
	country_code?: string;
	asn?: string;
	whowas?: boolean;
	/** nefarious2 672 (opers only): the WebSocket origin the user connected from. */
	websocket?: string;
	/** nefarious2 325: the WebIRC gateway (`is connected via <description>`). */
	webirc?: string;
	/** nefarious2 339: marks set on the user (DNSBL, IAuth). */
	marks?: string[];
	/** nefarious2 343: `is Kill listed on <x>`. */
	killListed?: string;
	/** nefarious2 320 (opers or self): the bouncer session line. */
	bouncer?: string;
	/** Absolute epoch milliseconds derived from `idle` / `logon` at the end. */
	idleTime?: number;
	logonTime?: number;
}

/**
 * How the user profile's quiet lookup (`whois:profile`) went: `online` with
 * the WHOIS, `offline` with the WHOWAS when the server still remembers the
 * nick, `unavailable` when the server could not be asked or did not answer.
 */
export type WhoisProfileStatus = "online" | "offline" | "unavailable";

/** The `whois:profile` payload. */
export type WhoisProfileAnswer = {
	network: string;
	nick: string;
	status: WhoisProfileStatus;
	/** When the lookup answered (epoch ms): a reused answer keeps its own. */
	at: number;
	whois?: WhoisData;
};
