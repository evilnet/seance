/**
 * The provider sign-in's DOM-free half (client/js/irc/oauth.ts): discovery,
 * PKCE, the authorize URL, the token answers and TokenKeeper's refresh.
 */
import {expect} from "chai";
import sinon from "sinon";
import {
	accountOf,
	authorizeUrl,
	discover,
	endSessionUrl,
	EXPIRY_MARGIN_MS,
	isProviderServer,
	KEEPALIVE_MIN_MS,
	REFRESH_LOCK,
	FetchLike,
	isAnswerTo,
	pkceChallenge,
	scopeOf,
	StorageLike,
	StoredTokens,
	TokenKeeper,
	setTokenKeeper,
	tokenKeeperFor,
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

	it("refuses a discovery document that names another issuer", async function () {
		const naming =
			(issuer: string): FetchLike =>
			() =>
				Promise.resolve({
					ok: true,
					status: 200,
					json: () => Promise.resolve({...DISCOVERY, issuer}),
				});

		await discover(CONFIG.issuer, naming(CONFIG.issuer + "/"));
		const error = await discover(CONFIG.issuer, naming("https://evil.test")).catch(
			(e: Error) => e.message
		);
		expect(error).to.equal("discovery document is for another issuer");
	});

	it("takes an answer only from the provider and client the sign-in started with", function () {
		for (const iss of [null, CONFIG.issuer, CONFIG.issuer + "/"]) {
			expect(isAnswerTo(CONFIG, CONFIG, iss), String(iss)).to.equal(true);
		}

		expect(isAnswerTo(CONFIG, CONFIG, "https://evil.test")).to.equal(false);
		expect(isAnswerTo({...CONFIG, issuer: "https://old.test"}, CONFIG, null)).to.equal(false);
		expect(isAnswerTo({...CONFIG, clientId: "old"}, CONFIG, null)).to.equal(false);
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

describe("oauth: sign-out and the deploy's server", function () {
	afterEach(function () {
		setTokenKeeper(null);
	});

	it("builds the provider's sign-out URL with the ID token and the way back", function () {
		const url = new URL(
			endSessionUrl("https://auth.test/realms/net/logout", CONFIG, {
				redirectUri: "https://chat.test/",
				idToken: "id.tok.en",
			})
		);
		expect(url.searchParams.get("client_id")).to.equal("seance-web");
		expect(url.searchParams.get("post_logout_redirect_uri")).to.equal("https://chat.test/");
		expect(url.searchParams.get("id_token_hint")).to.equal("id.tok.en");
	});

	it("keeps the ID token across a refresh that leaves it out", function () {
		const first = tokensFrom(
			{access_token: "a1", id_token: "id1", refresh_token: "r1"},
			CONFIG,
			0
		);
		expect(first.idToken).to.equal("id1");
		const next = tokensFrom({access_token: "a2"}, CONFIG, 0, first);
		expect(next.idToken).to.equal("id1");
	});

	it("hands the keeper out for the deploy's own server only", function () {
		const k = new TokenKeeper(CONFIG, new MemoryStorage(), fakeFetch([]).fetch);
		setTokenKeeper(k, {host: "IRC.example.org", port: 443, tls: true});
		const at = (host: string, port = 443, tls = true) => tokenKeeperFor({host, port, tls});
		expect(at("irc.example.org")).to.equal(k);
		expect(at(" irc.Example.org. ")).to.equal(k);
		expect(at("irc.evil.test")).to.equal(null);
		expect(isProviderServer({host: "irc.evil.test", port: 443, tls: true})).to.equal(false);
		// Another port on the same host, or the same one without TLS: another service.
		expect(at("irc.example.org", 8080)).to.equal(null);
		expect(at("irc.example.org", 443, false)).to.equal(null);
	});

	it("hands it out for no server when the deploy names none", function () {
		setTokenKeeper(new TokenKeeper(CONFIG, new MemoryStorage(), fakeFetch([]).fetch));
		expect(tokenKeeperFor({host: "", port: 443, tls: true})).to.equal(null);
		expect(tokenKeeperFor({host: "irc.example.org", port: 443, tls: true})).to.equal(null);
	});

	it("hands it out for no server when the deploy's has no TLS", function () {
		const k = new TokenKeeper(CONFIG, new MemoryStorage(), fakeFetch([]).fetch);
		setTokenKeeper(k, {host: "irc.example.org", port: 80, tls: false});
		expect(tokenKeeperFor({host: "irc.example.org", port: 80, tls: false})).to.equal(null);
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
		expect(k.account()).to.equal("");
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
		expect(a).to.deep.equal({token: fresh, account: "bob", refreshed: true});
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
		expect(k.account()).to.equal("");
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
		// Another token (one refreshed since) is not this one: kept.
		k.dropAccessToken("some.other.token");
		expect(await k.token()).to.not.deep.include({token: fresh});
		k.dropAccessToken(jwt({preferred_username: "bob"}));
		expect(await k.token()).to.deep.equal({token: fresh, account: "bob", refreshed: true});
	});

	it("keeps the sign-in on a 400 that is not an OAuth error (a proxy's page)", async function () {
		const {keeper: k, storage} = keeper(stored(), [{status: 400, body: undefined}]);
		expect(await k.token()).to.deep.equal({error: "unavailable"});
		expect(storage.getItem(TOKENS_KEY)).to.not.equal(null);
	});

	it("does not bring back a sign-in that was signed out while its refresh was out", async function () {
		const storage = new MemoryStorage();
		storage.setItem(TOKENS_KEY, JSON.stringify(stored()));
		const fetch: FetchLike = (url) => {
			if (url.endsWith("/.well-known/openid-configuration")) {
				return Promise.resolve({
					ok: true,
					status: 200,
					json: () => Promise.resolve(DISCOVERY),
				});
			}

			// Signed out in another tab while this refresh was on its way.
			storage.removeItem(TOKENS_KEY);
			return Promise.resolve({
				ok: true,
				status: 200,
				json: () =>
					Promise.resolve({access_token: "a2", expires_in: 300, refresh_token: "r2"}),
			});
		};
		const k = new TokenKeeper(CONFIG, storage, fetch, () => NOW);
		expect(await k.token()).to.deep.equal({error: "signin"});
		expect(storage.getItem(TOKENS_KEY)).to.equal(null);
	});

	it("does not overwrite a newer sign-in made while its refresh was out", async function () {
		const storage = new MemoryStorage();
		storage.setItem(TOKENS_KEY, JSON.stringify(stored()));
		const carol = stored({
			accessToken: jwt({preferred_username: "carol"}),
			accessExpiresAt: NOW + 10 * EXPIRY_MARGIN_MS,
			refreshToken: "c1",
			account: "carol",
		});
		const fetch: FetchLike = (url) => {
			if (url.endsWith("/.well-known/openid-configuration")) {
				return Promise.resolve({
					ok: true,
					status: 200,
					json: () => Promise.resolve(DISCOVERY),
				});
			}

			storage.setItem(TOKENS_KEY, JSON.stringify(carol));
			return Promise.resolve({
				ok: true,
				status: 200,
				json: () =>
					Promise.resolve({access_token: "a2", expires_in: 300, refresh_token: "r2"}),
			});
		};
		const k = new TokenKeeper(CONFIG, storage, fetch, () => NOW);
		await k.token();
		expect(JSON.parse(storage.getItem(TOKENS_KEY) as string)).to.include({account: "carol"});
	});

	it("refreshes under the cross-tab lock, and uses what the lock's last holder saved", async function () {
		const storage = new MemoryStorage();
		storage.setItem(TOKENS_KEY, JSON.stringify(stored()));
		const theirs = stored({
			accessToken: jwt({preferred_username: "bob"}) + "t",
			accessExpiresAt: NOW + 10 * EXPIRY_MARGIN_MS,
			refreshToken: "r2",
		});
		const names: string[] = [];
		// The other tab held the lock and refreshed first.
		const lock = <T>(name: string, fn: () => Promise<T>): Promise<T> => {
			names.push(name);
			storage.setItem(TOKENS_KEY, JSON.stringify(theirs));
			return fn();
		};
		const {fetch, calls} = fakeFetch([]);
		const k = new TokenKeeper(CONFIG, storage, fetch, () => NOW, lock);
		expect(await k.token()).to.deep.equal({token: theirs.accessToken, account: "bob"});
		expect(names).to.deep.equal([REFRESH_LOCK]);
		expect(calls).to.have.length(0);
	});

	it("keeps the tokens for the page when storage refuses them", async function () {
		const storage = new MemoryStorage();
		storage.setItem(TOKENS_KEY, JSON.stringify(stored()));
		const {fetch} = fakeFetch([
			{status: 200, body: {access_token: "a2", expires_in: 300, refresh_token: "r2"}},
		]);
		const k = new TokenKeeper(CONFIG, storage, fetch, () => NOW);
		storage.setItem = () => {
			throw new Error("QuotaExceededError");
		};
		expect(await k.token()).to.include({token: "a2"});
		expect(k.load()).to.include({accessToken: "a2", refreshToken: "r2"});
	});

	it("refreshes when the refresh token nears its end, though the access token has time", async function () {
		const fresh = jwt({preferred_username: "bob"}) + "4";
		const {keeper: k} = keeper(
			stored({
				accessExpiresAt: NOW + 60 * 60_000,
				refreshExpiresAt: NOW + EXPIRY_MARGIN_MS - 1,
			}),
			[{status: 200, body: {access_token: fresh, expires_in: 3600, refresh_token: "r2"}}]
		);
		expect(await k.token()).to.include({token: fresh});
	});

	it("leaves another tab's newer tokens alone when its own refresh is refused", async function () {
		const storage = new MemoryStorage();
		storage.setItem(TOKENS_KEY, JSON.stringify(stored()));
		const theirs = stored({
			accessToken: jwt({preferred_username: "bob"}) + "t",
			accessExpiresAt: NOW + 10 * EXPIRY_MARGIN_MS,
			refreshToken: "r2",
		});
		const fetch: FetchLike = (url) => {
			if (url.endsWith("/.well-known/openid-configuration")) {
				return Promise.resolve({
					ok: true,
					status: 200,
					json: () => Promise.resolve(DISCOVERY),
				});
			}

			// The other tab won the race: rotation spent r1 and saved r2.
			storage.setItem(TOKENS_KEY, JSON.stringify(theirs));
			return Promise.resolve({
				ok: false,
				status: 400,
				json: () => Promise.resolve({error: "invalid_grant"}),
			});
		};
		const k = new TokenKeeper(CONFIG, storage, fetch, () => NOW);
		expect(await k.token()).to.deep.equal({token: theirs.accessToken, account: "bob"});
		expect(JSON.parse(storage.getItem(TOKENS_KEY) as string)).to.include({refreshToken: "r2"});
	});

	describe("keeping the sign-in alive while connected", function () {
		let clock: sinon.SinonFakeTimers;

		beforeEach(function () {
			clock = sinon.useFakeTimers({now: NOW, toFake: ["setTimeout", "clearTimeout", "Date"]});
		});
		afterEach(function () {
			clock.restore();
		});

		function live(answers: Array<{status: number; body: unknown}>) {
			const storage = new MemoryStorage();
			storage.setItem(TOKENS_KEY, JSON.stringify(stored({accessExpiresAt: NOW + 300_000})));
			const {fetch, calls} = fakeFetch(answers);
			const k = new TokenKeeper(CONFIG, storage, fetch, () => Date.now());
			const refreshes = () => calls.filter((c) => c.url === DISCOVERY.token_endpoint).length;
			return {k, storage, refreshes};
		}

		it("refreshes as the token nears its end, and again after that", async function () {
			const {k, refreshes} = live([
				{status: 200, body: {access_token: "a2", expires_in: 300, refresh_token: "r2"}},
				{status: 200, body: {access_token: "a3", expires_in: 300, refresh_token: "r3"}},
			]);
			k.hold(this);
			await clock.tickAsync(300_000 - EXPIRY_MARGIN_MS - 1);
			expect(refreshes()).to.equal(0);
			await clock.tickAsync(1);
			expect(refreshes()).to.equal(1);
			await clock.tickAsync(300_000 - EXPIRY_MARGIN_MS);
			expect(refreshes()).to.equal(2);
			k.release(this);
		});

		it("refreshes before a refresh window shorter than the access token runs out", async function () {
			const storage = new MemoryStorage();
			storage.setItem(
				TOKENS_KEY,
				JSON.stringify(
					stored({
						accessExpiresAt: NOW + 60 * 60_000,
						refreshExpiresAt: NOW + 30 * 60_000,
					})
				)
			);
			const {fetch, calls} = fakeFetch([
				{
					status: 200,
					body: {
						access_token: "a2",
						expires_in: 3600,
						refresh_token: "r2",
						refresh_expires_in: 1800,
					},
				},
			]);
			const k = new TokenKeeper(CONFIG, storage, fetch, () => Date.now());
			k.hold(this);
			await clock.tickAsync(30 * 60_000 - EXPIRY_MARGIN_MS);
			expect(calls.filter((c) => c.url === DISCOVERY.token_endpoint)).to.have.length(1);
			k.release(this);
		});

		it("stops once every connection has let go", async function () {
			const {k, refreshes} = live([]);
			const a = {};
			const b = {};
			k.hold(a);
			k.hold(b);
			k.release(a);
			k.release(b);
			await clock.tickAsync(600_000);
			expect(refreshes()).to.equal(0);
		});

		it("tries again later when the provider cannot be reached, not sooner than the floor", async function () {
			const {k, refreshes} = live([{status: 503, body: undefined}]);
			k.hold(this);
			await clock.tickAsync(300_000 - EXPIRY_MARGIN_MS);
			expect(refreshes()).to.equal(1);
			await clock.tickAsync(KEEPALIVE_MIN_MS - 1);
			expect(refreshes()).to.equal(1);
			await clock.tickAsync(1);
			expect(refreshes()).to.equal(2);
			k.release(this);
		});

		it("stops when the sign-in has ended", async function () {
			const {k, storage} = live([{status: 400, body: {error: "invalid_grant"}}]);
			k.hold(this);
			await clock.tickAsync(300_000);
			expect(storage.getItem(TOKENS_KEY)).to.equal(null);
			expect(clock.countTimers()).to.equal(0);
		});
	});
});
