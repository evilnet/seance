/**
 * SASL authentication (IRCv3 `sasl` cap): PLAIN, OAUTHBEARER (RFC 7628: a
 * bearer token from the deploy's sign-in provider, auth/oidc.ts), and an
 * untested EXTERNAL stub. Runs between `CAP ACK` and `CAP END` during
 * registration.
 *
 * {@link SaslAuth} is a pure state machine like {@link CapNegotiator}: it does
 * no I/O and owns no timers. The intended sequence is
 *
 *   1. send `start()`                  -> `AUTHENTICATE PLAIN`
 *   2. feed every `AUTHENTICATE` line and 900-908 numeric to `handle()`,
 *      sending back `.send` (the base64 credentials in 400-byte chunks
 *      after the server's `AUTHENTICATE +`)
 *   3. once `.done` is set, `.ok` says whether 903 (success) or one of
 *      902/904-907 (failure) arrived; `.error` carries the server's text
 *   4. if nothing arrives in time call `abort()` and send its lines
 *      (`AUTHENTICATE *`)
 *
 * Base64 uses `btoa` over a UTF-8 binary string so it works in the browser
 * (no `Buffer`). EXTERNAL needs a client certificate on the TLS session, which
 * a browser WebSocket cannot present, so it is unusable in Seance for now.
 */

import {t} from "../i18n/core";
import type {IrcMessage} from "./message";

export type SaslMechanism = "PLAIN" | "EXTERNAL" | "OAUTHBEARER";

export interface SaslCredentials {
	account: string;
	password: string;
	/** OAUTHBEARER: the access token. The account comes from the token. */
	token?: string;
}

export interface SaslResult {
	/** Lines to send, in order. */
	send: string[];
	/** True once the exchange has ended (success, failure or abort). */
	done: boolean;
	/** Meaningful once `done`: whether the server reported success (903). */
	ok: boolean;
	/** The server's text on failure / abort (without the "SASL ... failed:" prefix). */
	error?: string;
	/**
	 * A failure the server put down to itself, not to the credentials: its
	 * own timeout, its services unreachable or split mid-exchange
	 * ({@link isServerSideFailure}). Another connection may well succeed.
	 */
	retryable?: boolean;
	/**
	 * A plain 904 that is not {@link retryable}: the server may have refused
	 * the credentials or failed to reach its login backend; the wire does not
	 * say which.
	 */
	unexplained?: boolean;
	/** Informational text worth showing (900, 908). */
	info?: string;
	/**
	 * OAUTHBEARER: the server answered the token with an error challenge
	 * (RFC 7628 §3.2.2), so it refused the token itself. Signing in again
	 * gives a new one; the same token will not do better on another try.
	 */
	tokenRejected?: boolean;
}

/** Maximum payload per `AUTHENTICATE` line, per the IRCv3 SASL spec. */
export const SASL_CHUNK_BYTES = 400;

/**
 * How long to wait for the server before aborting with `AUTHENTICATE *`.
 * nefarious2 gives up on its own after 10s when services do not answer
 * (`904 :SASL authentication failed: request timed out`); this backstop is
 * a little longer so the server's more descriptive numeric wins.
 */
export const SASL_TIMEOUT_MS = 12_000;

export const RPL_LOGGEDIN = "900";
export const RPL_LOGGEDOUT = "901";
export const ERR_NICKLOCKED = "902";
export const RPL_SASLSUCCESS = "903";
export const ERR_SASLFAIL = "904";
export const ERR_SASLTOOLONG = "905";
export const ERR_SASLABORTED = "906";
export const ERR_SASLALREADY = "907";
export const RPL_SASLMECHS = "908";

/** Numerics that end the exchange unsuccessfully. */
const FAILURE_NUMERICS: ReadonlySet<string> = new Set([
	ERR_NICKLOCKED,
	ERR_SASLFAIL,
	ERR_SASLTOOLONG,
	ERR_SASLABORTED,
	ERR_SASLALREADY,
]);

/**
 * Whether a failure numeric says the server could not check the login,
 * rather than that it checked and refused it. nefarious2 (`m_sasl.c`
 * `abort_sasl`, `m_authenticate.c`) answers its own 10 s timeout with
 * `904 :SASL authentication failed: request timed out` — it runs out before
 * our {@link SASL_TIMEOUT_MS}, so this is the timeout a client actually sees
 * — services that are not linked with `904 :… service unavailable`, and
 * services that split during the exchange with a bare 906. A 906 we caused
 * (our own `AUTHENTICATE *`) arrives after the exchange is over and never
 * reaches here. A bare 904 says nothing either way (nefarious2 sends one for
 * a wrong password and for a Keycloak it cannot reach alike): not retryable
 * by itself.
 */
export function isServerSideFailure(command: string, text: string): boolean {
	if (command === ERR_SASLABORTED) {
		return true;
	}

	return command === ERR_SASLFAIL && /timed out|unavailable/i.test(text);
}

/** Base64 of the UTF-8 encoding of `str`, using only browser globals. */
export function base64Encode(str: string): string {
	const bytes = new TextEncoder().encode(str);
	let binary = "";

	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}

	return btoa(binary);
}

/** The PLAIN response: base64(`authzid NUL authcid NUL password`). */
export function encodePlain(account: string, password: string, authzid = account): string {
	return base64Encode(`${authzid}\0${account}\0${password}`);
}

/**
 * The OAUTHBEARER initial response (RFC 7628 §3.1): a GS2 header without an
 * authorization identity, then `auth=Bearer <token>`, each key/value pair
 * ended by ^A and the list by one more. host and port are optional and left
 * out: nefarious2 reads only `auth`.
 */
export function encodeOAuthBearer(token: string): string {
	return base64Encode(`n,,\x01auth=Bearer ${token}\x01\x01`);
}

/**
 * Split a base64 payload into `AUTHENTICATE` lines of at most 400 bytes,
 * ending with `AUTHENTICATE +` when the last chunk is exactly 400 bytes
 * (or the payload is empty), so the server knows the response is complete.
 */
export function chunkAuthenticate(payload: string): string[] {
	const lines: string[] = [];

	for (let i = 0; i < payload.length; i += SASL_CHUNK_BYTES) {
		lines.push(`AUTHENTICATE ${payload.slice(i, i + SASL_CHUNK_BYTES)}`);
	}

	if (payload.length % SASL_CHUNK_BYTES === 0) {
		lines.push("AUTHENTICATE +");
	}

	return lines;
}

/** Whether `mechanism` may be used given a CAP 302 `sasl=` value (empty = no info). */
export function mechanismOffered(mechanism: SaslMechanism, capValue: string | undefined): boolean {
	if (capValue === undefined) {
		return false;
	}

	if (capValue === "") {
		return true;
	}

	return capValue.split(",").some((m) => m.toUpperCase() === mechanism);
}

type Phase = "idle" | "challenge" | "token" | "result" | "done";

export class SaslAuth {
	readonly mechanism: SaslMechanism;
	/** undefined: an OAUTHBEARER token still on its way ({@link supplyToken}). */
	private payload: string | undefined;
	private phase: Phase = "idle";
	/** OAUTHBEARER: the server sent an error challenge for our token. */
	private tokenRefused = false;

	constructor(
		mechanism: SaslMechanism,
		credentials: SaslCredentials = {account: "", password: ""}
	) {
		this.mechanism = mechanism;
		this.payload =
			mechanism === "PLAIN"
				? encodePlain(credentials.account, credentials.password)
				: mechanism === "OAUTHBEARER"
				? credentials.token
					? encodeOAuthBearer(credentials.token)
					: undefined
				: "";
	}

	get done(): boolean {
		return this.phase === "done";
	}

	/** Lines that open the exchange. */
	start(): string[] {
		this.phase = "challenge";
		return [`AUTHENTICATE ${this.mechanism}`];
	}

	/** Give up (timeout): tell the server and finish as a failure. */
	abort(reason = t("connect.saslReason.timeout")): SaslResult {
		if (this.phase === "done") {
			return this.result([], false);
		}

		const send = this.phase === "idle" ? [] : ["AUTHENTICATE *"];
		this.phase = "done";
		return {send, done: true, ok: false, error: reason};
	}

	/** Process one incoming message. Unrelated messages are ignored. */
	handle(msg: IrcMessage): SaslResult {
		if (this.phase === "done") {
			return this.result([], false);
		}

		if (msg.command === "AUTHENTICATE") {
			return this.onAuthenticate(msg);
		}

		const text = msg.params[msg.params.length - 1] ?? "";

		switch (msg.command) {
			case RPL_LOGGEDIN:
				return {send: [], done: false, ok: false, info: text};
			case RPL_SASLMECHS:
				return {
					send: [],
					done: false,
					ok: false,
					info: t("connect.saslMechanisms", {mechanisms: msg.params[1] ?? ""}),
				};
			case RPL_SASLSUCCESS:
				this.phase = "done";
				return {send: [], done: true, ok: true, info: text};
			default:
				break;
		}

		if (FAILURE_NUMERICS.has(msg.command)) {
			this.phase = "done";
			return {
				send: [],
				done: true,
				ok: false,
				error: text || t("connect.saslReason.numeric", {code: msg.command}),
				...(this.tokenRefused ? {tokenRejected: true} : {}),
				...(isServerSideFailure(msg.command, text)
					? {retryable: true}
					: msg.command === ERR_SASLFAIL
					? {unexplained: true}
					: {}),
			};
		}

		return this.result([], false);
	}

	private onAuthenticate(msg: IrcMessage): SaslResult {
		// OAUTHBEARER: a challenge after our token is the server's error
		// (base64 JSON, `{"status":"invalid_token"}`). RFC 7628 has the client
		// end the exchange; nefarious2 then answers 904. Wait for that numeric.
		if (this.mechanism === "OAUTHBEARER" && this.phase === "result" && msg.params[0] !== "+") {
			this.tokenRefused = true;
			return this.result(["AUTHENTICATE *"], false);
		}

		if (this.phase !== "challenge") {
			// Nothing more to say once our response is out; wait for the numeric.
			return this.result([], false);
		}

		// All three expect an empty challenge (`+`) first. Anything
		// else is a server we do not understand; abort rather than hang.
		if (msg.params[0] !== "+") {
			this.phase = "done";
			return {
				send: ["AUTHENTICATE *"],
				done: true,
				ok: false,
				error: t("connect.saslReason.badChallenge", {mechanism: this.mechanism}),
			};
		}

		if (this.payload === undefined) {
			// The server is ready before the token is: send it when it comes.
			this.phase = "token";
			return this.result([], false);
		}

		this.phase = "result";
		return this.result(chunkAuthenticate(this.payload), false);
	}

	/**
	 * OAUTHBEARER: the token, once the provider has answered. Sends it when
	 * the server's `+` has already come, else keeps it for that.
	 */
	supplyToken(token: string): SaslResult {
		if (this.phase === "done") {
			return this.result([], false);
		}

		this.payload = encodeOAuthBearer(token);

		if (this.phase !== "token") {
			return this.result([], false);
		}

		this.phase = "result";
		return this.result(chunkAuthenticate(this.payload), false);
	}

	private result(send: string[], ok: boolean): SaslResult {
		return {send, done: this.phase === "done", ok};
	}
}
