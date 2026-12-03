/**
 * The provider sign-in's DOM-free half (client/js/irc/oauth.ts): discovery,
 * PKCE, the authorize URL, the token answers and TokenKeeper's refresh.
 */
import {expect} from "chai";
import {
	accountOf,
	authorizeUrl,
	discover,
	EXPIRY_MARGIN_MS,
	FetchLike,
	pkceChallenge,
	scopeOf,
	StorageLike,
	StoredTokens,
	TokenKeeper,
	TOKENS_KEY,
	tokensFrom,
} from "../../client/js/irc/oauth";

const CONFIG = {issuer: "https://auth.test/realms/net", clientId: "seance-web"};
const DISCOVERY = {
	authorization_endpoint: "https://auth.test/realms/net/protocol/openid-connect/auth",
	token_endpoint: "https://auth.test/realms/net/protocol/openid-connect/token",
};

/** An unsigned JWT with these claims (the client never checks signatures). */
function jwt(claims: Record<string, unknown>): string {
	const part = (o: unknown) =>
		btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
	return `${part({alg: "none"})}.${part(claims)}.sig`;
}

class MemoryStorage implements StorageLike {
	items = new Map<string, string>();
	getItem(key: string): string | null {
		return this.items.get(key) ?? null;
	}
	setItem(key: string, value: string): void {
		this.items.set(key, value);
	}
	removeItem(key: string): void {
		this.items.delete(key);
	}
}

interface Call {
	url: string;
	body?: string;
}

/** A fetch answering discovery, and the token endpoint with `token`'s answers in turn. */
function fakeFetch(token: Array<{status: number; body: unknown}>): {
	fetch: FetchLike;
	calls: Call[];
} {
	const calls: Call[] = [];
	const fetch: FetchLike = (url, init) => {
		calls.push({url, body: init?.body});

		if (url.endsWith("/.well-known/openid-configuration")) {
			return Promise.resolve({ok: true, status: 200, json: () => Promise.resolve(DISCOVERY)});
		}

		const next = token.shift();

		if (!next) {
			return Promise.reject(new Error("offline"));
		}

		return Promise.resolve({
			ok: next.status < 400,
			status: next.status,
			json: () => Promise.resolve(next.body),
		});
	};
	return {fetch, calls};
}

function stored(overrides: Partial<StoredTokens> = {}): StoredTokens {
	return {
		...CONFIG,
		accessToken: jwt({preferred_username: "bob"}),
		accessExpiresAt: 0,
		refreshToken: "r1",
		account: "bob",
		...overrides,
	};
}

describe("oauth: the provider sign-in", function () {
	it("reads the endpoints from discovery", async function () {
		const {fetch, calls} = fakeFetch([]);
		const endpoints = await discover(CONFIG.issuer + "/", fetch);
		expect(calls[0].url).to.equal(
			"https://auth.test/realms/net/.well-known/openid-configuration"
		);
		expect(endpoints).to.deep.equal({
			authorization: DISCOVERY.authorization_endpoint,
			token: DISCOVERY.token_endpoint,
		});
	});

	it("builds the authorize URL with PKCE S256 and openid first", async function () {
		const challenge = await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
		// RFC 7636 appendix B.
		expect(challenge).to.equal("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
		const url = new URL(
			authorizeUrl(
				{authorization: DISCOVERY.authorization_endpoint, token: DISCOVERY.token_endpoint},
				{...CONFIG, scope: "offline_access openid"},
				{redirectUri: "https://seance.test/", state: "st", challenge, loginHint: "bob"}
			)
		);
		expect(Object.fromEntries(url.searchParams)).to.deep.equal({
			client_id: "seance-web",
			response_type: "code",
			response_mode: "query",
			scope: "openid offline_access",
			redirect_uri: "https://seance.test/",
			state: "st",
			code_challenge: challenge,
			code_challenge_method: "S256",
			login_hint: "bob",
		});
		expect(scopeOf(CONFIG)).to.equal("openid");
	});

	it("reads the account from the token", function () {
		expect(accountOf(jwt({preferred_username: "bob"}))).to.equal("bob");
		expect(accountOf("not a jwt")).to.equal("");
	});

	it("keeps an offline token's refresh token without an end", function () {
		const tokens = tokensFrom(
			{
				access_token: jwt({preferred_username: "bob"}),
				expires_in: 300,
				refresh_token: "r",
				refresh_expires_in: 0,
			},
			CONFIG,
			1000
		);
		expect(tokens).to.include({account: "bob", accessExpiresAt: 301_000, refreshToken: "r"});
		expect(tokens.refreshExpiresAt).to.equal(undefined);
	});
});

describe("oauth: TokenKeeper", function () {
	const NOW = 1_000_000;

	function keeper(
		tokens: StoredTokens | undefined,
		answers: Array<{status: number; body: unknown}>
	) {
		const storage = new MemoryStorage();

		if (tokens) {
			storage.setItem(TOKENS_KEY, JSON.stringify(tokens));
		}

		const {fetch, calls} = fakeFetch(answers);
		return {keeper: new TokenKeeper(CONFIG, storage, fetch, () => NOW), storage, calls};
	}

	it("asks for a sign-in when nothing is kept", async function () {
		const {keeper: k} = keeper(undefined, []);
		expect(await k.token()).to.deep.equal({error: "signin"});
		expect(k.signedIn()).to.equal(false);
	});

	it("hands out a kept token that has time left, without a call", async function () {
		const access = jwt({preferred_username: "bob"});
		const {keeper: k, calls} = keeper(
			stored({accessToken: access, accessExpiresAt: NOW + EXPIRY_MARGIN_MS + 1}),
			[]
		);
		expect(await k.token()).to.deep.equal({token: access, account: "bob"});
		expect(calls).to.have.length(0);
	});

	it("refreshes a token near its end, once for callers at the same time", async function () {
		const fresh = jwt({preferred_username: "bob"}) + "2";
		const {
			keeper: k,
			calls,
			storage,
		} = keeper(stored({accessExpiresAt: NOW + EXPIRY_MARGIN_MS - 1}), [
			{status: 200, body: {access_token: fresh, expires_in: 300, refresh_token: "r2"}},
		]);
		const [a, b] = await Promise.all([k.token(), k.token()]);
		expect(a).to.deep.equal({token: fresh, account: "bob"});
		expect(b).to.deep.equal(a);
		const tokenCalls = calls.filter((c) => c.url === DISCOVERY.token_endpoint);
		expect(tokenCalls).to.have.length(1);
		expect(new URLSearchParams(tokenCalls[0].body).get("grant_type")).to.equal("refresh_token");
		expect(new URLSearchParams(tokenCalls[0].body).get("refresh_token")).to.equal("r1");
		expect(JSON.parse(storage.getItem(TOKENS_KEY) as string)).to.include({
			accessToken: fresh,
			refreshToken: "r2",
		});
	});

	it("forgets a refused refresh and asks for a sign-in", async function () {
		const {keeper: k, storage} = keeper(stored(), [
			{status: 400, body: {error: "invalid_grant"}},
		]);
		expect(await k.token()).to.deep.equal({error: "signin"});
		expect(storage.getItem(TOKENS_KEY)).to.equal(null);
	});

	it("keeps the sign-in when the provider cannot be reached", async function () {
		const unreachable = keeper(stored(), []);
		expect(await unreachable.keeper.token()).to.deep.equal({error: "unavailable"});
		expect(unreachable.storage.getItem(TOKENS_KEY)).to.not.equal(null);

		const failing = keeper(stored(), [{status: 503, body: undefined}]);
		expect(await failing.keeper.token()).to.deep.equal({error: "unavailable"});
		expect(failing.storage.getItem(TOKENS_KEY)).to.not.equal(null);
	});

	it("asks for a sign-in once the refresh token has ended", async function () {
		const {keeper: k, calls} = keeper(stored({refreshExpiresAt: NOW - 1}), []);
		expect(await k.token()).to.deep.equal({error: "signin"});
		expect(calls).to.have.length(0);
		expect(k.signedIn()).to.equal(false);
	});

	it("ignores tokens kept for another provider or client", async function () {
		const {keeper: k} = keeper(
			stored({clientId: "other", accessExpiresAt: NOW + 10 * EXPIRY_MARGIN_MS}),
			[]
		);
		expect(await k.token()).to.deep.equal({error: "signin"});
	});

	it("refreshes after the server refused the kept token", async function () {
		const fresh = jwt({preferred_username: "bob"}) + "3";
		const {keeper: k} = keeper(stored({accessExpiresAt: NOW + 10 * EXPIRY_MARGIN_MS}), [
			{status: 200, body: {access_token: fresh, expires_in: 300}},
		]);
		k.dropAccessToken();
		expect(await k.token()).to.deep.equal({token: fresh, account: "bob"});
	});
});
