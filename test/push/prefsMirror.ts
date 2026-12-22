/**
 * The prefs mirror (client/js/push-prefs.ts): the page's updates to the
 * worker's `prefs` entry run one at a time, so two started together (the
 * markdown setting and the mute list, at boot) both land.
 */
import {expect} from "chai";
import {afterEach, beforeEach, describe, it} from "mocha";
import {mirrorIgnoreList, mirrorPushPrefs, PREFS_KEY} from "../../client/js/push-prefs";

type Req = {result?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void};
type Tx = {objectStore(): unknown; oncomplete?: () => void};

describe("push prefs mirror (client/js/push-prefs.ts)", function () {
	let kv: Map<string, unknown>;
	const scope = globalThis as {indexedDB?: unknown};

	beforeEach(function () {
		kv = new Map();
		// Every answer a turn later, as the real one fires.
		const later = (fn: () => void) => setTimeout(fn, 1);
		const store = {
			get(key: string) {
				const req: Req = {};
				later(() => {
					req.result = kv.get(key);
					req.onsuccess?.();
				});
				return req;
			},
			put(value: unknown, key: string) {
				later(() => kv.set(key, value));
				return {};
			},
		};
		const db = {
			createObjectStore: () => store,
			transaction() {
				const tx: Tx = {objectStore: () => store};
				later(() => later(() => tx.oncomplete?.()));
				return tx;
			},
			close() {},
		};
		// Not enumerable: mocha's leak check would take it for a leaked global.
		Object.defineProperty(scope, "indexedDB", {
			configurable: true,
			enumerable: false,
			value: {
				open() {
					const req: Req = {};
					later(() => {
						req.result = db;
						req.onsuccess?.();
					});
					return req;
				},
			},
		});
	});

	afterEach(function () {
		delete scope.indexedDB;
	});

	it("keeps both of two updates started together", async function () {
		await Promise.all([
			mirrorPushPrefs({markdown: false}),
			mirrorPushPrefs({muted: ["net-1/#help"]}),
		]);

		expect(kv.get(PREFS_KEY)).to.deep.equal({markdown: false, muted: ["net-1/#help"]});
	});

	describe("in the Android shell", function () {
		const globals = globalThis as {window?: unknown};
		const troll = {nick: "troll", ident: "*", hostname: "*"};
		let calls: unknown[];

		/** `fn` in a page of `platform`'s shell; the window goes before mocha's leak check. */
		async function inShell(
			platform: string,
			fn: () => Promise<unknown>,
			answer: Promise<void> = Promise.resolve()
		): Promise<void> {
			calls = [];
			globals.window = {
				seanceShell: {
					platform,
					version: "1.0.0",
					call(plugin: string, method: string, options: unknown) {
						calls.push([`${plugin}.${method}`, options]);
						return answer;
					},
					listen() {},
				},
			};

			try {
				await fn();
			} finally {
				delete globals.window;
			}
		}

		it("hands the push service each change of the mutes and ignore lists, nothing else", async function () {
			await inShell("android", async () => {
				await mirrorPushPrefs({muted: ["net-1/#busy"]});
				await mirrorPushPrefs({markdown: true});
				await mirrorIgnoreList("net-1", [troll]);
				await mirrorIgnoreList("net-1", []);
			});

			expect(calls).to.deep.equal([
				["NativePush.prefs", {muted: ["net-1/#busy"]}],
				["NativePush.prefs", {ignored: {"net-1": [troll]}}],
				["NativePush.prefs", {ignored: {"net-1": []}}],
			]);
		});

		it("does so where there is no IndexedDB", async function () {
			delete scope.indexedDB;
			await inShell("android", () => mirrorPushPrefs({muted: ["net-1/#busy"]}));
			expect(calls).to.deep.equal([["NativePush.prefs", {muted: ["net-1/#busy"]}]]);
		});

		it("waits for the shell to have one change before it sends the next", async function () {
			let release: () => void = () => {};
			const answer = new Promise<void>((resolve) => (release = resolve));

			await inShell(
				"android",
				async () => {
					await Promise.all([
						mirrorPushPrefs({muted: ["net-1/#busy"]}),
						mirrorIgnoreList("net-1", [troll]),
					]);
					expect(calls).to.have.length(1);
					release();
					await new Promise((resolve) => setImmediate(resolve));
					expect(calls).to.have.length(2);
				},
				answer
			);
		});

		it("asks nothing of the other shells", async function () {
			await inShell("ios", () => mirrorPushPrefs({muted: ["net-1/#busy"]}));
			expect(calls).to.deep.equal([]);
		});
	});

	it("mirrors each network's ignore list on its own, an empty one as none", async function () {
		const troll = {nick: "troll", ident: "*", hostname: "*"};
		const host = {nick: "*", ident: "*", hostname: "evil.example"};

		await Promise.all([
			mirrorPushPrefs({markdown: false}),
			mirrorIgnoreList("net-1", [troll]),
			mirrorIgnoreList("net-2", [host]),
		]);
		expect(kv.get(PREFS_KEY)).to.deep.equal({
			markdown: false,
			ignored: {"net-1": [troll], "net-2": [host]},
		});

		await mirrorIgnoreList("net-1", []);
		expect(kv.get(PREFS_KEY)).to.deep.equal({markdown: false, ignored: {"net-2": [host]}});
	});
});
