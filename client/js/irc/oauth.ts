/**
 * Sign-in through the deploy's OpenID Connect provider (Keycloak), for SASL
 * `OAUTHBEARER` (sasl.ts). The provider runs its own sign-in page, so a
 * passkey or security key works there without Seance knowing about it; what
 * comes back is an access token the ircd checks for itself.
 *
 * The page is a static, public client: Authorization Code with PKCE, no
 * client secret (docs/projects/passkey-oauthbearer.md). This file holds the
 * parts that need no DOM — discovery, PKCE, the authorize URL, the token
 * calls and {@link TokenKeeper}, which keeps the tokens and refreshes the
 * access token before each login — so they run under mocha with a fake
 * `fetch` and storage. The redirect itself (leaving the page, reading the
 * answer at the next load) is `client/js/signIn.ts`.
 */

/** The deploy's provider, from `config.json`'s `auth` block (branding.ts). */
export interface OAuthConfig {
	/** The issuer URL, e.g. `https://auth.example.org/realms/example`. */
	issuer: string;
	/** The public client registered for this app. */
	clientId: string;
	/** Space-separated scopes; `openid` is always asked for. */
	scope?: string;
}

/** The two endpoints the flow uses, from the issuer's discovery document. */
export interface OAuthEndpoints {
	authorization: string;
	token: string;
	/** Absent when the provider has no RP-initiated logout. */
	endSession?: string;
}

/** What is kept between page loads. */
export interface StoredTokens {
	/** Which provider and client these belong to: a changed config drops them. */
	issuer: string;
	clientId: string;
	accessToken: string;
	/** ms since the epoch. */
	accessExpiresAt: number;
	refreshToken?: string;
	/** ms since the epoch; absent when the provider gave no expiry (offline tokens). */
	refreshExpiresAt?: number;
	/** The account the token names (`preferred_username`). */
	account: string;
}

/**
 * The answer {@link TokenKeeper.token} gives the IRC client:
 *
 * - a token to log in with;
 * - `signin`: nothing usable is kept, or the provider refused the refresh
 *   (the session ended or was revoked). Only signing in again helps;
 * - `unavailable`: the provider could not be reached. Another try may work.
 */
export type TokenAnswer = {token: string; account: string} | {error: "signin" | "unavailable"};

export type FetchLike = (
	url: string,
	init?: {method?: string; headers?: Record<string, string>; body?: string}
) => Promise<{ok: boolean; status: number; json(): Promise<unknown>}>;

/** The bits of `localStorage` this needs. */
export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

/** localStorage key; still `thelounge.*` like every other key (CLAUDE.md). */
export const TOKENS_KEY = "thelounge.oauth";

/**
 * An access token closer than this to its expiry is refreshed first: the
 * ircd checks `exp` when the token arrives, which is after the CAP
 * exchange and our fake lag, not when we read it.
 */
export const EXPIRY_MARGIN_MS = 60_000;

/** The scopes asked for: always `openid`, plus the deploy's. */
export function scopeOf(config: OAuthConfig): string {
	const scopes = (config.scope ?? "").split(/\s+/).filter(Boolean);
	return ["openid", ...scopes.filter((s) => s !== "openid")].join(" ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The issuer's discovery document, reduced to what the flow uses. */
export async function discover(issuer: string, fetchImpl: FetchLike): Promise<OAuthEndpoints> {
	const url = issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration";
	const res = await fetchImpl(url);

	if (!res.ok) {
		throw new Error(`discovery failed: HTTP ${res.status}`);
	}

	const doc = await res.json();

	if (
		!isRecord(doc) ||
		typeof doc.authorization_endpoint !== "string" ||
		typeof doc.token_endpoint !== "string"
	) {
		throw new Error("discovery document has no authorization or token endpoint");
	}

	return {
		authorization: doc.authorization_endpoint,
		token: doc.token_endpoint,
		...(typeof doc.end_session_endpoint === "string"
			? {endSession: doc.end_session_endpoint}
			: {}),
	};
}

/** base64url without padding (RFC 7636 §3). */
export function base64Url(bytes: Uint8Array): string {
	let binary = "";

	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}

	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A random base64url string of `bytes` random bytes. */
export function randomToken(bytes = 32): string {
	return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The S256 challenge for a PKCE verifier (RFC 7636 §4.2). */
export async function pkceChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return base64Url(new Uint8Array(digest));
}

/** Where to send the browser to sign in. */
export function authorizeUrl(
	endpoints: OAuthEndpoints,
	config: OAuthConfig,
	opts: {redirectUri: string; state: string; challenge: string; loginHint?: string}
): string {
	const url = new URL(endpoints.authorization);
	url.searchParams.set("client_id", config.clientId);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("response_mode", "query");
	url.searchParams.set("scope", scopeOf(config));
	url.searchParams.set("redirect_uri", opts.redirectUri);
	url.searchParams.set("state", opts.state);
	url.searchParams.set("code_challenge", opts.challenge);
	url.searchParams.set("code_challenge_method", "S256");

	if (opts.loginHint) {
		url.searchParams.set("login_hint", opts.loginHint);
	}

	return url.toString();
}

/** The claims of a JWT, unverified: only for reading the account name back. */
export function jwtClaims(token: string): Record<string, unknown> {
	const part = token.split(".")[1];

	if (!part) {
		return {};
	}

	try {
		const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
		const bytes = Uint8Array.from(json, (c) => c.charCodeAt(0));
		const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
		return isRecord(claims) ? claims : {};
	} catch (e) {
		return {};
	}
}

/** The account name a token is for, as the ircd will read it. */
export function accountOf(accessToken: string): string {
	const claims = jwtClaims(accessToken);
	const name = claims.preferred_username;
	return typeof name === "string" ? name : "";
}

/**
 * A token endpoint's answer as {@link StoredTokens}. `previous` supplies a
 * refresh token the answer leaves out (a provider that does not rotate it).
 */
export function tokensFrom(
	body: unknown,
	config: OAuthConfig,
	now: number,
	previous?: StoredTokens
): StoredTokens {
	if (!isRecord(body) || typeof body.access_token !== "string" || !body.access_token) {
		throw new Error("token response has no access_token");
	}

	const accessToken = body.access_token;
	const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 300;
	const refreshToken =
		typeof body.refresh_token === "string" ? body.refresh_token : previous?.refreshToken;
	// Keycloak: refresh_expires_in 0 for an offline token, which has no
	// fixed end (its idle timeout still applies on the server).
	const refreshIn =
		typeof body.refresh_expires_in === "number" && body.refresh_expires_in > 0
			? body.refresh_expires_in
			: undefined;
	const tokens: StoredTokens = {
		issuer: config.issuer,
		clientId: config.clientId,
		accessToken,
		accessExpiresAt: now + expiresIn * 1000,
		account: accountOf(accessToken) || previous?.account || "",
	};

	if (refreshToken) {
		tokens.refreshToken = refreshToken;

		if (refreshIn !== undefined) {
			tokens.refreshExpiresAt = now + refreshIn * 1000;
		} else if (previous?.refreshToken === refreshToken && previous.refreshExpiresAt) {
			tokens.refreshExpiresAt = previous.refreshExpiresAt;
		}
	}

	return tokens;
}

function formBody(fields: Record<string, string>): string {
	return new URLSearchParams(fields).toString();
}

const FORM_HEADERS = {"Content-Type": "application/x-www-form-urlencoded"};

/** Trade the code from the redirect for tokens. */
export async function exchangeCode(
	endpoints: OAuthEndpoints,
	config: OAuthConfig,
	opts: {code: string; verifier: string; redirectUri: string},
	fetchImpl: FetchLike,
	now: number
): Promise<StoredTokens> {
	const res = await fetchImpl(endpoints.token, {
		method: "POST",
		headers: FORM_HEADERS,
		body: formBody({
			grant_type: "authorization_code",
			client_id: config.clientId,
			code: opts.code,
			redirect_uri: opts.redirectUri,
			code_verifier: opts.verifier,
		}),
	});
	const body = await res.json().catch(() => undefined);

	if (!res.ok) {
		const error = isRecord(body) && typeof body.error === "string" ? body.error : "";
		throw new Error(`token exchange failed: HTTP ${res.status}${error ? ` (${error})` : ""}`);
	}

	return tokensFrom(body, config, now);
}

/**
 * Keeps the tokens in storage and hands out a fresh access token: the one
 * kept while it has {@link EXPIRY_MARGIN_MS} left, else one refreshed with
 * the refresh token. Refreshes are shared: several networks connecting at
 * once make one call. Several tabs may still refresh at the same time;
 * with refresh-token rotation off (Keycloak's default) that is harmless.
 */
export class TokenKeeper {
	private inFlight: Promise<TokenAnswer> | null = null;
	private endpoints: OAuthEndpoints | null = null;

	constructor(
		private readonly config: OAuthConfig,
		private readonly storage: StorageLike,
		private readonly fetchImpl: FetchLike,
		private readonly now: () => number = Date.now
	) {}

	/** The kept tokens, if they belong to this config. */
	load(): StoredTokens | undefined {
		let raw: unknown;

		try {
			raw = JSON.parse(this.storage.getItem(TOKENS_KEY) ?? "null");
		} catch (e) {
			return undefined;
		}

		if (
			!isRecord(raw) ||
			raw.issuer !== this.config.issuer ||
			raw.clientId !== this.config.clientId ||
			typeof raw.accessToken !== "string" ||
			typeof raw.accessExpiresAt !== "number"
		) {
			return undefined;
		}

		return raw as unknown as StoredTokens;
	}

	save(tokens: StoredTokens): void {
		try {
			this.storage.setItem(TOKENS_KEY, JSON.stringify(tokens));
		} catch (e) {
			// Storage full or blocked: the tokens last for this page.
		}
	}

	clear(): void {
		try {
			this.storage.removeItem(TOKENS_KEY);
		} catch (e) {
			// Nothing kept, nothing to clear.
		}
	}

	/** The account signed in, or "" when none is. */
	account(): string {
		const tokens = this.load();
		return tokens && this.usable(tokens) ? tokens.account : "";
	}

	/** Whether a login could be attempted without signing in again. */
	signedIn(): boolean {
		return this.account() !== "";
	}

	/** Forget the access token so the next {@link token} refreshes (the server refused it). */
	dropAccessToken(): void {
		const tokens = this.load();

		if (tokens) {
			this.save({...tokens, accessExpiresAt: 0});
		}
	}

	private usable(tokens: StoredTokens): boolean {
		const now = this.now();

		if (tokens.accessExpiresAt - EXPIRY_MARGIN_MS > now) {
			return true;
		}

		return (
			!!tokens.refreshToken &&
			(tokens.refreshExpiresAt === undefined || tokens.refreshExpiresAt > now)
		);
	}

	/** A token to log in with now, refreshed if need be. */
	token(): Promise<TokenAnswer> {
		if (!this.inFlight) {
			this.inFlight = this.fresh().finally(() => {
				this.inFlight = null;
			});
		}

		return this.inFlight;
	}

	private async fresh(): Promise<TokenAnswer> {
		const tokens = this.load();

		if (!tokens) {
			return {error: "signin"};
		}

		const now = this.now();

		if (tokens.accessExpiresAt - EXPIRY_MARGIN_MS > now) {
			return {token: tokens.accessToken, account: tokens.account};
		}

		if (
			!tokens.refreshToken ||
			(tokens.refreshExpiresAt !== undefined && tokens.refreshExpiresAt <= now)
		) {
			return {error: "signin"};
		}

		let res: Awaited<ReturnType<FetchLike>>;

		try {
			this.endpoints ??= await discover(this.config.issuer, this.fetchImpl);
			res = await this.fetchImpl(this.endpoints.token, {
				method: "POST",
				headers: FORM_HEADERS,
				body: formBody({
					grant_type: "refresh_token",
					client_id: this.config.clientId,
					refresh_token: tokens.refreshToken,
				}),
			});
		} catch (e) {
			return {error: "unavailable"};
		}

		const body = await res.json().catch(() => undefined);

		if (!res.ok) {
			// 400 invalid_grant: the session is over or the token revoked.
			// Anything else (5xx, a proxy's page) is the provider, not us.
			if (res.status === 400 || res.status === 401) {
				this.clear();
				return {error: "signin"};
			}

			return {error: "unavailable"};
		}

		let next: StoredTokens;

		try {
			next = tokensFrom(body, this.config, this.now(), tokens);
		} catch (e) {
			return {error: "unavailable"};
		}

		this.save(next);
		return {token: next.accessToken, account: next.account};
	}
}

let current: TokenKeeper | null = null;

/** The deploy's keeper, set at boot when `config.json` has an `auth` block (signIn.ts). */
export function setTokenKeeper(keeper: TokenKeeper | null): void {
	current = keeper;
}

/** The deploy's keeper, or null when the deploy offers no provider sign-in. */
export function tokenKeeper(): TokenKeeper | null {
	return current;
}
