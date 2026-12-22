/**
 * The prefs mirror (client/js/push-prefs.ts): the page's updates to the
 * worker's `prefs` entry run one at a time, so two started together (the
 * markdown setting and the mute list, at boot) both land.
 */
import {expect} from "chai";
import {afterEach, beforeEach, describe, it} from "mocha";
import {mirrorIgnoreList, mirrorPushPrefs, PREFS_KEY} from "../../client/js/push-prefs";

type Req = {result?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void};
type Tx = {
	objectStore(): unknown;
	oncomplete?: () => void;
	onerror?: () => void;
	error?: unknown;
};

describe("push prefs mirror (client/js/push-prefs.ts)", function () {
	let kv: Map<string, unknown>;
	let failWrites = false;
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
				later(() => failWrites || kv.set(key, value));
				return {};
			},
		};
		const db = {
			createObjectStore: () => store,
			transaction() {
				const tx: Tx = {objectStore: () => store};
				later(() => later(() => (failWrites ? tx.onerror?.() : tx.oncomplete?.())));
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
		type Call = {plugin: string; method: string; options: unknown};
		const globals = globalThis as {window?: unknown};
		let calls: Call[];
		/** The shell answers once this settles. */
		let held: Promise<void> | undefined;

		/** `fn` in a page of `platform`'s shell; the window goes before mocha's leak check. */
		async function inShell(platform: string, fn: () => Promise<unknown>): Promise<void> {
			calls = [];
			globals.window = {
				seanceShell: {
					platform,
					version: "1.0.0",
					call(plugin: string, method: string, options: unknown) {
						calls.push({plugin, method, options});
						return held ?? Promise.resolve();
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

		const troll = {nick: "troll", ident: "*", hostname: "*"};

		it("hands the push service every mute and ignore list on each change", async function () {
			kv.set(PREFS_KEY, {markdown: true, muted: ["net-1/#busy"]});
			await inShell("android", () => mirrorIgnoreList("net-1", [troll]));

			expect(calls).to.deep.equal([
				{
					plugin: "NativePush",
					method: "prefs",
					options: {muted: ["net-1/#busy"], ignored: {"net-1": [troll]}},
				},
			]);
		});

		it("still hands over every list while the disk is full", async function () {
			failWrites = true;
			await inShell("android", async () => {
				await mirrorPushPrefs({muted: ["net-1/#busy"]});
				await mirrorIgnoreList("net-1", [troll]);
			});
			const last = calls[calls.length - 1].options;
			failWrites = false;
			await mirrorPushPrefs({markdown: true});

			expect(last).to.deep.equal({muted: ["net-1/#busy"], ignored: {"net-1": [troll]}});
			expect(kv.get(PREFS_KEY), "stored once there is room").to.deep.equal({
				markdown: true,
				muted: ["net-1/#busy"],
				ignored: {"net-1": [troll]},
			});
		});

		it("replaces nothing when the stored lists cannot be read", async function () {
			delete scope.indexedDB;
			await inShell("android", () => mirrorPushPrefs({muted: ["net-1/#busy"]}));
			expect(calls).to.deep.equal([]);
		});

		it("waits for the shell to have one update before it sends the next", async function () {
			let release: () => void = () => {};
			held = new Promise((resolve) => (release = resolve));
			await inShell("android", async () => {
				const both = Promise.all([
					mirrorPushPrefs({muted: ["net-1/#busy"]}),
					mirrorIgnoreList("net-1", [troll]),
				]);
				await new Promise((resolve) => setTimeout(resolve, 30));
				expect(calls).to.have.length(1);
				release();
				await both;
			});
			held = undefined;
			expect(calls).to.have.length(2);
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
