/**
 * The provider sign-in's browser half (irc/oauth.ts holds the rest): leave
 * for the provider's sign-in page, and at the next page load read its
 * answer, trade the code for tokens and connect the network the sign-in was
 * for. The provider's page is where a passkey or security key is used;
 * Seance never sees one.
 *
 * The redirect comes back to this page's own address with `?code=&state=`
 * (`response_mode=query`: the hash belongs to the router). What the sign-in
 * was started for — the connect form's network, minus any secret — waits in
 * sessionStorage, keyed by `state`, for the page that comes back.
 */

import {expandNick, nickFromAccount, type BrandingConfig} from "./branding";
import {isShell} from "./helpers/shell";
import {createNetwork, type CreateNetworkOptions} from "./irc/manager";
import {defaultPort} from "./irc/saved-networks";
import {
	authorizeUrl,
	discover,
	endSessionUrl,
	exchangeCode,
	isProviderServer,
	pkceChallenge,
	randomToken,
	setTokenKeeper,
	TokenKeeper,
	tokenKeeper,
	type FetchLike,
	type LockLike,
	type OAuthConfig,
	type ProviderServer,
} from "./irc/oauth";

/** sessionStorage key for the sign-in in progress; `thelounge.*` like the rest. */
const PENDING_KEY = "thelounge.oauthPending";
/** sessionStorage key for a sign-in that came back without one, for the connect form to say. */
const FAILED_KEY = "thelounge.oauthFailed";

/** The query parameters the provider adds on its way back. */
const REDIRECT_PARAMS = ["code", "state", "session_state", "iss", "error", "error_description"];

interface Pending {
	state: string;
	verifier: string;
	redirectUri: string;
	/** The network to connect once signed in (no secrets). */
	network: CreateNetworkOptions;
	/** The provider and client the sign-in was started with: a config changed meanwhile drops it. */
	issuer: string;
	clientId: string;
}

/**
 * How long a call to the provider may take. Boot waits for the sign-in's
 * answer, and every connection shares one refresh, so a provider that
 * stops answering must not hold either for good.
 */
const PROVIDER_TIMEOUT_MS = 15_000;

/**
 * `fetch`, given up on after {@link PROVIDER_TIMEOUT_MS}. The body is read
 * inside that time too: a reply whose headers arrive and whose body then
 * stalls would otherwise hold boot and the refresh lock as surely as no
 * reply at all.
 */
const providerFetch: FetchLike = async (url, init) => {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

	try {
		const res = await fetch(url, {...init, signal: controller.signal});
		const text = await res.text();

		return {
			ok: res.ok,
			status: res.status,
			json: () => Promise.resolve().then(() => JSON.parse(text) as unknown),
		};
	} finally {
		clearTimeout(timer);
	}
};

/** One refresh at a time across the origin's tabs, where the browser can (oauth.ts LockLike). */
const webLock: LockLike = (name, fn) =>
	typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(name, fn) : fn();

/** localStorage, or null where the browser refuses it (a privacy setting). */
function localStorageOrNull(): Storage | null {
	try {
		return window.localStorage;
	} catch (e) {
		return null;
	}
}

/** The deploy's own server, from `defaultNetwork`: where the provider's tokens may go. */
function deployServer(branding: BrandingConfig): ProviderServer | undefined {
	const net = branding.defaultNetwork;

	if (!net) {
		return undefined;
	}

	const tls = net.tls ?? true;
	return {host: net.host, port: net.port ?? defaultPort(tls), tls};
}

let config: OAuthConfig | null = null;
let server: ProviderServer | undefined;

/**
 * At boot, after branding: offer the sign-in when the deploy names a
 * provider. Not in the app shell yet: its page has no web origin to come
 * back to (docs/projects/passkey-oauthbearer.md § Tauri shells).
 */
export function initSignIn(branding: BrandingConfig): void {
	const storage = localStorageOrNull();
	// Without storage there is nowhere to keep a sign-in across the
	// redirect: the sign-in is not offered, and the rest works as ever.
	config = branding.auth && !isShell() && storage ? {...branding.auth} : null;
	// The provider's tokens are for the deploy's own server and no other
	// (oauth.ts tokenKeeperFor); a deploy that names none offers no sign-in.
	server = deployServer(branding);
	setTokenKeeper(
		config && storage
			? new TokenKeeper(config, storage, providerFetch, Date.now, webLock)
			: null,
		server
	);
}

/** Whether "Sign in with passkey" can be offered here. */
export function providerSignInAvailable(): boolean {
	return config !== null && server !== undefined && isProviderServer(server);
}

/** Whether a network dialling `endpoint` may log in with the provider's token. */
export function providerSignInFor(endpoint: {
	host?: string;
	port?: number;
	tls?: boolean;
}): boolean {
	return (
		config !== null &&
		isProviderServer({
			host: endpoint.host ?? "",
			port: endpoint.port ?? defaultPort(endpoint.tls ?? true),
			tls: endpoint.tls ?? true,
		})
	);
}

/** The account signed in with the provider, or "" (for the forms). */
export function providerAccount(): string {
	return tokenKeeper()?.account() ?? "";
}

/** The address the provider sends the browser back to: this page, without query or hash. */
function redirectUri(): string {
	return window.location.origin + window.location.pathname;
}

/**
 * Leave for the provider's sign-in page. `network` is connected when the
 * browser comes back signed in. Rejects (and stays on the page) when the
 * provider cannot be reached.
 */
export async function beginProviderSignIn(network: CreateNetworkOptions): Promise<void> {
	if (!config) {
		throw new Error("no sign-in provider configured");
	}

	const endpoints = await discover(config.issuer, providerFetch);
	const pending: Pending = {
		issuer: config.issuer,
		clientId: config.clientId,
		state: randomToken(16),
		verifier: randomToken(32),
		redirectUri: redirectUri(),
		// Kept in sessionStorage across the redirect, so no secrets: the
		// server password is dropped too. The deploy's own server, the only
		// one this sign-in is for, takes no PASS; one that did would need
		// the password entered again in the network's settings.
		network: {...network, sasl: "oauthbearer", saslPassword: "", serverPassword: ""},
	};
	window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
	window.location.assign(
		authorizeUrl(endpoints, config, {
			redirectUri: pending.redirectUri,
			state: pending.state,
			challenge: await pkceChallenge(pending.verifier),
			loginHint: network.saslAccount || undefined,
		})
	);
}

/**
 * Sign out of the provider on this device: forget the tokens, then, when
 * the provider supports it, send the browser through its sign-out page and
 * back here, so the next "Sign in with a passkey" asks again instead of
 * walking into the last person's session (its cookie). Resolves without
 * leaving the page when there was no sign-in or the provider has no
 * sign-out, or cannot be reached; the tokens are gone either way.
 */
export async function providerSignOut(): Promise<void> {
	const keeper = tokenKeeper();

	if (!config || !keeper) {
		return;
	}

	// The tokens go first, so nothing can log in with them while the
	// provider is asked where its session ends; the ID token is kept for
	// the hint that wants it.
	const tokens = keeper.load();
	keeper.clear();

	if (!tokens) {
		return;
	}

	let endSession: string | undefined;

	try {
		endSession = (await discover(config.issuer, providerFetch)).endSession;
	} catch (e) {
		endSession = undefined;
	}

	if (endSession) {
		window.location.assign(
			endSessionUrl(endSession, config, {
				redirectUri: redirectUri(),
				idToken: tokens.idToken,
			})
		);
	}
}

export type SignInOutcome =
	| {ok: true; account: string; network: CreateNetworkOptions}
	| {ok: false; error: string};

/**
 * At boot, before the query string is read as a link: when the page is the
 * provider's redirect back, finish the sign-in. Takes the provider's
 * parameters out of the address bar either way. Returns null when the page
 * is not such a redirect.
 */
export async function finishProviderSignIn(): Promise<SignInOutcome | null> {
	const params = new URLSearchParams(window.location.search);
	const state = params.get("state");

	if (!config || !state || !(params.has("code") || params.has("error"))) {
		return null;
	}

	let pending: Pending | null = null;

	try {
		pending = JSON.parse(
			window.sessionStorage.getItem(PENDING_KEY) ?? "null"
		) as Pending | null;
	} catch (e) {
		pending = null;
	}

	if (!pending || pending.state !== state) {
		// Not ours (another tab's, or a stale link): leave the query alone.
		return null;
	}

	window.sessionStorage.removeItem(PENDING_KEY);
	stripRedirectParams();

	const code = params.get("code");

	if (!code) {
		return {ok: false, error: params.get("error_description") || params.get("error") || ""};
	}

	// The code and verifier go only to the provider the sign-in started
	// with, and the answer must say it came from that provider (RFC 9207's
	// `iss`, which Keycloak sends).
	const iss = params.get("iss");

	if (
		pending.issuer !== config.issuer ||
		pending.clientId !== config.clientId ||
		(iss !== null && iss.replace(/\/+$/, "") !== config.issuer)
	) {
		return {ok: false, error: "the sign-in came back from another provider"};
	}

	try {
		const endpoints = await discover(config.issuer, providerFetch);
		const tokens = await exchangeCode(
			endpoints,
			config,
			{code, verifier: pending.verifier, redirectUri: pending.redirectUri},
			providerFetch,
			Date.now()
		);
		tokenKeeper()?.save(tokens);
		return {
			ok: true,
			account: tokens.account,
			network: {...pending.network, saslAccount: tokens.account},
		};
	} catch (e) {
		return {ok: false, error: e instanceof Error ? e.message : String(e)};
	}
}

/** Connect the network a finished sign-in was for (boot.ts, after the saved networks are read). */
export function connectSignedIn(outcome: {account: string; network: CreateNetworkOptions}): void {
	const nick = outcome.network.nick || nickFromAccount(outcome.account, expandNick("guest????"));
	createNetwork({...outcome.network, nick, autoconnect: true, rememberPassword: false});
}

/** Keep a failed sign-in's reason for the connect form ({@link takeSignInFailure}). */
export function noteSignInFailure(error: string): void {
	try {
		window.sessionStorage.setItem(FAILED_KEY, error);
	} catch (e) {
		// The form just will not say why.
	}
}

/** The reason the last sign-in came back without one, once; undefined when none did. */
export function takeSignInFailure(): string | undefined {
	try {
		const error = window.sessionStorage.getItem(FAILED_KEY);
		window.sessionStorage.removeItem(FAILED_KEY);
		return error ?? undefined;
	} catch (e) {
		return undefined;
	}
}

function stripRedirectParams(): void {
	const url = new URL(window.location.href);

	for (const name of REDIRECT_PARAMS) {
		url.searchParams.delete(name);
	}

	window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}
