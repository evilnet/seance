import {expect} from "chai";
import {
	applyBackup,
	BackupFormatError,
	BackupStorageError,
	collectBackup,
	decodeBackup,
	encodeBackup,
	fileName,
	FORMAT,
	hasPasswords,
	isBackupKey,
	MAX_BACKUP_BYTES,
	networkCount,
	type SettingsBackup,
	useStorageBackend,
	VERSION,
} from "../../client/js/helpers/settingsBackup";

describe("settings backup (helpers/settingsBackup.ts)", function () {
	let store: Map<string, string>;

	beforeEach(function () {
		store = new Map<string, string>();
		useStorageBackend({
			get: (key) => store.get(key) ?? null,
			set: (key, value) => void store.set(key, value),
			remove: (key) => void store.delete(key),
			keys: () => [...store.keys()],
		});
	});

	afterEach(function () {
		useStorageBackend(null);
	});

	function seed() {
		store.set("settings", JSON.stringify({theme: "creama", coloredNicks: false}));
		store.set(
			"thelounge.networks",
			JSON.stringify([
				{uuid: "a", host: "irc.example", saslPassword: "hunter2", rememberPassword: true},
				{uuid: "b", host: "irc.other", saslPassword: ""},
			])
		);
		store.set(
			"thelounge.ignore.a",
			JSON.stringify([{nick: "spam", ident: "*", hostname: "*", when: 1}])
		);
		store.set("thelounge.muted", JSON.stringify(["a/#x"]));
		store.set(
			"thelounge.translate",
			JSON.stringify({"a/#x": {read: true, languages: ["de"], terms: {}}})
		);
		store.set("thelounge.sts", JSON.stringify({}));
		store.set("thelounge.push", JSON.stringify({a: {}}));
		store.set("thelounge.state.lastChannel", JSON.stringify({}));
		store.set("thelounge.mentions", "[]");
	}

	async function failure(bytes: Uint8Array): Promise<unknown> {
		try {
			await decodeBackup(bytes);
		} catch (e) {
			return e;
		}

		return undefined;
	}

	it("knows which keys are preferences", function () {
		expect(isBackupKey("settings")).to.equal(true);
		expect(isBackupKey("thelounge.translate")).to.equal(true);
		expect(isBackupKey("thelounge.ignore.some-uuid")).to.equal(true);
		expect(isBackupKey("thelounge.dnd")).to.equal(true);
		expect(isBackupKey("thelounge.sts")).to.equal(false);
		expect(isBackupKey("thelounge.push")).to.equal(false);
		expect(isBackupKey("thelounge.state.sidebar")).to.equal(false);
		expect(isBackupKey("thelounge.state.dndMute")).to.equal(false);
		// The models the user agreed to download belong to this device's storage.
		expect(isBackupKey("thelounge.state.translateConsent")).to.equal(false);
		// So do the removed copies and the one-time translation notes; the
		// translation blob (its schema version inside it) travels.
		expect(isBackupKey("thelounge.state.translateRemoved")).to.equal(false);
		expect(isBackupKey("thelounge.state.translateNotes")).to.equal(false);
		expect(isBackupKey("thelounge.mentions")).to.equal(false);
	});

	it("collects the covered entries and nothing device-bound", function () {
		seed();
		const backup = collectBackup({app: "Seance", now: new Date("2026-09-09T10:00:00Z")});

		expect(backup.format).to.equal(FORMAT);
		expect(backup.version).to.equal(VERSION);
		expect(backup.app).to.equal("Seance");
		expect(backup.exportedAt).to.equal("2026-09-09T10:00:00.000Z");
		expect(Object.keys(backup.entries).sort()).to.deep.equal([
			"settings",
			"thelounge.ignore.a",
			"thelounge.muted",
			"thelounge.networks",
			"thelounge.translate",
		]);
		// The per-channel translation state travels with the rest: which
		// channels read, into what, and their term memory.
		expect(backup.entries["thelounge.translate"]).to.deep.equal({
			"a/#x": {read: true, languages: ["de"], terms: {}},
		});
		expect(backup.entries.settings).to.deep.equal({theme: "creama", coloredNicks: false});
	});

	it("carries a channel's translation terms and never a query's", function () {
		const term = {source: "meet at 5", target: "um 5", from: "en", to: "de"};
		store.set(
			"thelounge.translate",
			JSON.stringify({
				"a/#x": {read: true, terms: [term]},
				"a/alice": {read: true, write: "de", terms: [term]},
			})
		);
		const backup = collectBackup();

		// A term is a whole short line the user sent; a query's is what was
		// said in private, and the queries' logs never travel either.
		expect(backup.entries["thelounge.translate"]).to.deep.equal({
			"a/#x": {read: true, terms: [term]},
			"a/alice": {read: true, write: "de", terms: []},
		});
		// The device keeps its own.
		expect(
			JSON.parse(store.get("thelounge.translate") as string)["a/alice"].terms
		).to.have.length(1);
	});

	it("strips saved passwords unless asked to keep them", function () {
		seed();
		const stripped = collectBackup();
		const nets = stripped.entries["thelounge.networks"] as Record<string, unknown>[];

		expect(nets[0]).to.not.have.property("saslPassword");
		expect(nets[0].rememberPassword).to.equal(false);
		expect(hasPasswords(stripped)).to.equal(false);
		expect(networkCount(stripped)).to.equal(2);

		const kept = collectBackup({includePasswords: true});
		const keptNets = kept.entries["thelounge.networks"] as Record<string, unknown>[];
		expect(hasPasswords(kept)).to.equal(true);
		expect(keptNets[0].saslPassword).to.equal("hunter2");
	});

	it("strips a server password too, and counts it as a password", function () {
		store.set(
			"thelounge.networks",
			JSON.stringify([{uuid: "z", host: "znc.example", serverPassword: "bob/rig:pw"}])
		);

		const stripped = collectBackup();
		const nets = stripped.entries["thelounge.networks"] as Record<string, unknown>[];
		expect(nets[0]).to.not.have.property("serverPassword");
		expect(hasPasswords(stripped)).to.equal(false);

		const kept = collectBackup({includePasswords: true});
		expect(hasPasswords(kept)).to.equal(true);
	});

	it("takes the live settings over the stored ones", function () {
		seed();
		const backup = collectBackup({settings: {theme: "day", coloredNicks: true}});
		expect(backup.entries.settings).to.deep.equal({theme: "day", coloredNicks: true});

		store.delete("settings");
		expect(collectBackup({settings: {theme: "day"}}).entries.settings).to.deep.equal({
			theme: "day",
		});
		expect(collectBackup().entries).to.not.have.property("settings");
	});

	it("skips a corrupt entry instead of failing", function () {
		store.set("settings", "{not json");
		store.set("thelounge.muted", "[]");
		expect(Object.keys(collectBackup().entries)).to.deep.equal(["thelounge.muted"]);
	});

	it("round-trips through gzip", async function () {
		seed();
		const backup = collectBackup({includePasswords: true});
		const bytes = await encodeBackup(backup);

		expect(bytes[0]).to.equal(0x1f);
		expect(bytes[1]).to.equal(0x8b);
		expect(await decodeBackup(bytes)).to.deep.equal(backup);
	});

	it("carries the per-channel translation state through a whole round trip", async function () {
		seed();
		const bytes = await encodeBackup(collectBackup());

		store.set("thelounge.translate", JSON.stringify({"a/#x": {read: false}}));
		applyBackup(await decodeBackup(bytes), "web", {});
		expect(JSON.parse(store.get("thelounge.translate") as string)).to.deep.equal({
			"a/#x": {read: true, languages: ["de"], terms: {}},
		});
	});

	it("reads a plain JSON file too", async function () {
		seed();
		const backup = collectBackup();
		const bytes = new TextEncoder().encode(JSON.stringify(backup));
		expect(await decodeBackup(bytes)).to.deep.equal(backup);
	});

	it("rejects what is not a settings file", async function () {
		const encode = (text: string) => new TextEncoder().encode(text);

		for (const text of ["hello", "{}", '{"format":"other","version":1,"entries":{}}', "[1]"]) {
			expect(await failure(encode(text)), text).to.be.instanceOf(BackupFormatError);
		}

		const newer = await failure(
			encode(JSON.stringify({format: FORMAT, version: VERSION + 1, entries: {}}))
		);
		expect(newer).to.be.instanceOf(BackupFormatError);
		// The Vue-free module carries stable codes; the render site
		// (Settings/Backup.vue) translates them.
		expect((newer as BackupFormatError).code).to.equal("newer-version");

		const damaged = await failure(new Uint8Array([0x1f, 0x8b, 1, 2, 3, 4]));
		expect(damaged).to.be.instanceOf(BackupFormatError);
	});

	it("refuses a file, or what a gzipped one inflates to, past the size cap", async function () {
		const tooLarge = async (bytes: Uint8Array, limit: number) => {
			try {
				await decodeBackup(bytes, limit);
			} catch (e) {
				return e instanceof BackupFormatError ? e.code : e;
			}

			return undefined;
		};

		seed();
		const backup = collectBackup();
		const plain = new TextEncoder().encode(JSON.stringify(backup));
		const gzipped = await encodeBackup(backup);

		// The file itself, plain or gzipped.
		expect(await tooLarge(plain, plain.length - 1)).to.equal("too-large");
		expect(await tooLarge(gzipped, gzipped.length - 1)).to.equal("too-large");
		// A small gzip that inflates past the cap is stopped as it streams.
		expect(gzipped.length).to.be.below(plain.length);
		expect(await tooLarge(gzipped, plain.length - 1)).to.equal("too-large");
		// At the cap it is read.
		expect(await decodeBackup(gzipped, plain.length)).to.deep.equal(backup);

		// A real bomb: 4 MiB of zeros in a few kilobytes.
		const bomb = await encodeBackup({...backup, exportedAt: "0".repeat(4 * 1024 * 1024)});
		expect(bomb.length).to.be.below(64 * 1024);
		expect(await tooLarge(bomb, 1024 * 1024)).to.equal("too-large");
		expect(MAX_BACKUP_BYTES).to.be.at.least(16 * 1024 * 1024);
	});

	it("a restore that runs out of storage changes nothing and says so", function () {
		seed();
		const before = new Map(store);
		// localStorage.ts swallows QuotaExceededError: the write just does not land
		useStorageBackend({
			get: (key) => store.get(key) ?? null,
			set: (key, value) => void (key === "thelounge.networks" || store.set(key, value)),
			remove: (key) => void store.delete(key),
			keys: () => [...store.keys()],
		});

		expect(() =>
			applyBackup(
				{
					format: FORMAT,
					version: VERSION,
					exportedAt: "",
					entries: {settings: {theme: "day"}, "thelounge.networks": [{uuid: "n"}]},
				},
				"web",
				{}
			)
		).to.throw(BackupStorageError);
		expect(store).to.deep.equal(before);
	});

	it("restoring replaces every covered entry and leaves the rest alone", function () {
		seed();
		applyBackup(
			{
				format: FORMAT,
				version: VERSION,
				exportedAt: "",
				entries: {
					settings: {theme: "day"},
					"thelounge.ignore.z": [],
					"thelounge.sts": {evil: true},
					"thelounge.state.sidebar": "false",
				},
			},
			"web",
			{}
		);

		expect(store.get("settings")).to.equal(JSON.stringify({theme: "day"}));
		expect(store.has("thelounge.networks")).to.equal(false);
		expect(store.has("thelounge.muted")).to.equal(false);
		expect(store.has("thelounge.ignore.a")).to.equal(false);
		expect(store.get("thelounge.ignore.z")).to.equal("[]");
		// Not covered: untouched, and a file cannot write them either.
		expect(store.get("thelounge.sts")).to.equal("{}");
		expect(store.get("thelounge.push")).to.equal(JSON.stringify({a: {}}));
		expect(store.has("thelounge.state.sidebar")).to.equal(false);
		expect(store.get("thelounge.mentions")).to.equal("[]");
	});

	it("restoring forgets the SASL logins this device trusted", function () {
		// A restored entry with the same uuid may carry other credentials, and
		// the key is never in a file: the first login after a restore proves itself.
		seed();
		store.set("thelounge.state.saslOk", JSON.stringify({a: "alice"}));
		applyBackup(
			{
				format: FORMAT,
				version: VERSION,
				exportedAt: "",
				entries: {settings: {theme: "day"}},
			},
			"web",
			{}
		);

		expect(store.has("thelounge.state.saslOk")).to.equal(false);
	});

	it("an older file leaves a key its version never carried alone", function () {
		// thelounge.translate joined the format in version 2: a v1 file says
		// nothing about it, so a restore must not read its absence as "this
		// device had no translation state".
		seed();
		applyBackup(
			{
				format: FORMAT,
				version: 1,
				exportedAt: "",
				entries: {settings: {theme: "day"}},
			},
			"web",
			{}
		);

		expect(JSON.parse(store.get("thelounge.translate") as string)).to.deep.equal({
			"a/#x": {read: true, languages: ["de"], terms: {}},
		});
		// Everything version 1 did carry is still replaced by the file.
		expect(store.has("thelounge.muted")).to.equal(false);
		expect(store.get("settings")).to.equal(JSON.stringify({theme: "day"}));
	});

	it("an older file keeps only the favorites of the networks it restores", function () {
		// Favorites joined the format in version 4: a version-3 file leaves
		// the device's, but one whose network the file dropped would stand
		// nowhere.
		store.set(
			"thelounge.favorites",
			JSON.stringify([
				{network: "kept", name: "#a", type: "channel"},
				{network: "gone", name: "#b", type: "channel"},
			])
		);
		applyBackup(
			{
				format: FORMAT,
				version: 3,
				exportedAt: "",
				entries: {"thelounge.networks": [{uuid: "kept"}]},
			},
			"web",
			{}
		);

		expect(JSON.parse(store.get("thelounge.favorites") as string)).to.deep.equal([
			{network: "kept", name: "#a", type: "channel"},
		]);

		// None left: the key goes.
		applyBackup(
			{format: FORMAT, version: 3, exportedAt: "", entries: {"thelounge.networks": []}},
			"web",
			{}
		);
		expect(store.has("thelounge.favorites")).to.equal(false);
	});

	it("a current file's favorites are restored as they are", function () {
		const favorites = [{network: "elsewhere", name: "#a", type: "channel"}];
		applyBackup(
			{
				format: FORMAT,
				version: VERSION,
				exportedAt: "",
				entries: {"thelounge.networks": [], "thelounge.favorites": favorites},
			},
			"web",
			{}
		);

		expect(JSON.parse(store.get("thelounge.favorites") as string)).to.deep.equal(favorites);
	});

	it("an older file without scripts leaves the device's scripts alone", function () {
		// Both histories wrote version-1 files and only develop's carried
		// scripts: a version-1 file without them says nothing about them.
		seed();
		store.set("thelounge.scripts", JSON.stringify([{id: "s", name: "s", code: "x"}]));
		store.set("thelounge.script_storage.s", JSON.stringify({n: 1}));
		applyBackup(
			{format: FORMAT, version: 1, exportedAt: "", entries: {settings: {theme: "day"}}},
			"web",
			{}
		);

		expect(store.has("thelounge.scripts")).to.equal(true);
		expect(store.get("thelounge.script_storage.s")).to.equal(JSON.stringify({n: 1}));
		// A current file without them does clear them.
		applyBackup(
			{format: FORMAT, version: VERSION, exportedAt: "", entries: {settings: {}}},
			"web",
			{}
		);
		expect(store.has("thelounge.scripts")).to.equal(false);
		expect(store.has("thelounge.script_storage.s")).to.equal(false);
	});

	it("an older file that carries scripts still restores them, switched off", function () {
		seed();
		applyBackup(
			{
				format: FORMAT,
				version: 1,
				exportedAt: "",
				entries: {"thelounge.scripts": [{id: "a", name: "a", code: "x", enabled: true}]},
			},
			"web",
			{}
		);

		expect(JSON.parse(store.get("thelounge.scripts") as string)).to.deep.equal([
			{id: "a", name: "a", code: "x", enabled: false},
		]);
	});

	it("restores scripts and the scripting switch turned off", function () {
		seed();
		applyBackup(
			{
				format: FORMAT,
				version: VERSION,
				exportedAt: "",
				entries: {
					settings: {theme: "day", enableScripting: true},
					"thelounge.scripts": [{id: "a", name: "a", code: "x", enabled: true}],
				},
			},
			"web",
			{}
		);

		expect(JSON.parse(store.get("settings") as string)).to.deep.equal({
			theme: "day",
			enableScripting: false,
		});
		expect(JSON.parse(store.get("thelounge.scripts") as string)).to.deep.equal([
			{id: "a", name: "a", code: "x", enabled: false},
		]);
	});

	describe("settings whose default depends on the platform", function () {
		const follow = {matchSystemAppearance: true, matchSystemTextSize: true};
		const dontFollow = {matchSystemAppearance: false, matchSystemTextSize: false};
		const defaults = {fontSize: "large", theme: "coffee"};

		function restored(platform: "web" | "ios" | "android" | undefined, settings: object) {
			return (target: "web" | "ios" | "android") => {
				applyBackup(
					{
						format: FORMAT,
						version: VERSION,
						exportedAt: "",
						...(platform ? {platform} : {}),
						entries: {settings: {theme: "coffee", ...settings}},
					},
					target,
					defaults
				);
				return JSON.parse(store.get("settings") ?? "null") as Record<string, unknown>;
			};
		}

		it("records where the file was made", async function () {
			const backup = collectBackup({settings: {}, platform: "ios"});
			expect(backup.platform).to.equal("ios");
			expect((await decodeBackup(await encodeBackup(backup))).platform).to.equal("ios");
		});

		it("gives a web file's defaults the shell's defaults", function () {
			expect(restored("web", dontFollow)("android")).to.deep.equal({
				theme: "coffee",
				...follow,
			});
		});

		it("gives a shell file's defaults the web's defaults", function () {
			expect(restored("ios", follow)("web")).to.deep.equal({theme: "coffee", ...dontFollow});
		});

		it("keeps a value the person chose", function () {
			expect(restored("ios", dontFollow)("android")).to.deep.equal({
				theme: "coffee",
				...dontFollow,
			});
			expect(restored("web", follow)("ios")).to.deep.equal({theme: "coffee", ...follow});
		});

		it("keeps a web file's text size and paired theme the person picked", function () {
			// Following the system would override both on the shell.
			const picked = {fontSize: "huge", theme: "creama"};
			expect(restored("web", {...dontFollow, ...picked})("ios")).to.deep.equal({
				...picked,
				...dontFollow,
			});
			expect(restored("web", {...dontFollow, fontSize: "huge"})("android")).to.deep.equal({
				theme: "coffee",
				fontSize: "huge",
				matchSystemTextSize: false,
				matchSystemAppearance: true,
			});
		});

		it("follows the system for a theme it would not change", function () {
			// gates has no light/dark partner; the default step is no choice.
			expect(
				restored("web", {...dontFollow, fontSize: "large", theme: "gates"})("ios")
			).to.deep.equal({fontSize: "large", theme: "gates", ...follow});
		});

		it("measures the theme against the restoring deploy's default", function () {
			applyBackup(
				{
					format: FORMAT,
					version: VERSION,
					exportedAt: "",
					platform: "web",
					entries: {settings: {theme: "princess", ...dontFollow}},
				},
				"ios",
				{fontSize: "large", theme: "princess"}
			);
			expect(JSON.parse(store.get("settings") ?? "null")).to.deep.equal({
				theme: "princess",
				...follow,
			});
		});

		it("keeps a shell file's setting between shells whatever it overrides", function () {
			const picked = {fontSize: "huge", theme: "creama"};
			expect(restored("ios", {...follow, ...picked})("android")).to.deep.equal({
				...picked,
				...follow,
			});
		});

		it("restores a file that does not say where it was made as it is", function () {
			expect(restored(undefined, dontFollow)("ios")).to.deep.equal({
				theme: "coffee",
				...dontFollow,
			});
			// Made before the settings existed: no key, so the migration decides.
			expect(restored(undefined, {})("ios")).to.deep.equal({theme: "coffee"});
		});
	});

	it("names the file after the deploy and the day", function () {
		expect(fileName("Seance", new Date("2026-09-09T23:00:00Z"))).to.equal(
			"seance-2026-09-09.seance-settings"
		);
		expect(fileName("AfterNET Chat!", new Date("2026-01-02T00:00:00Z"))).to.equal(
			"afternet-chat-2026-01-02.seance-settings"
		);
		expect(fileName("", new Date("2026-01-02T00:00:00Z"))).to.equal(
			"seance-2026-01-02.seance-settings"
		);
	});

	describe("edges", function () {
		const encode = (text: string) => new TextEncoder().encode(text);
		const backup = (
			entries: Record<string, unknown>,
			platform?: "web" | "ios" | "android"
		): SettingsBackup => ({
			format: FORMAT,
			version: VERSION,
			exportedAt: "",
			...(platform ? {platform} : {}),
			entries,
		});

		it("names its format and every key it carries as earlier files did", function () {
			expect(FORMAT).to.equal("seance-settings");

			for (const key of [
				"settings",
				"thelounge.networks",
				"thelounge.networks.collapsed",
				"thelounge.sort.networks",
				"thelounge.sort.channels",
				"thelounge.muted",
				"thelounge.media.trusted",
				"thelounge.reactions.recent",
				"thelounge.aliases",
				"thelounge.scripts",
				"thelounge.oper",
				"thelounge.dnd",
				"thelounge.ignore.a",
				"thelounge.script_storage.a",
			]) {
				expect(isBackupKey(key), key).to.equal(true);
			}

			expect(isBackupKey("")).to.equal(false);
		});

		it("collects the entries in key order", function () {
			store.set("thelounge.muted", "[]");
			store.set("settings", "{}");
			store.set("thelounge.aliases", "{}");
			expect(Object.keys(collectBackup().entries)).to.deep.equal([
				"settings",
				"thelounge.aliases",
				"thelounge.muted",
			]);
		});

		it("skips a listed key that holds nothing", function () {
			useStorageBackend({
				get: (key) => store.get(key) ?? null,
				set: (key, value) => void store.set(key, value),
				remove: (key) => void store.delete(key),
				keys: () => [...store.keys(), "thelounge.muted"],
			});
			expect(collectBackup().entries).to.deep.equal({});
		});

		it("leaves a network entry that is not an object as it is when stripping passwords", function () {
			store.set(
				"thelounge.networks",
				JSON.stringify([null, "x", {uuid: "a", saslPassword: "p", rememberPassword: true}])
			);
			expect(collectBackup().entries["thelounge.networks"]).to.deep.equal([
				null,
				"x",
				{uuid: "a", rememberPassword: false},
			]);
		});

		it("counts only a non-empty string as a password", function () {
			expect(
				hasPasswords(backup({"thelounge.networks": [null, {saslPassword: ""}]}))
			).to.equal(false);
			expect(hasPasswords(backup({"thelounge.networks": [{saslPassword: 5}]}))).to.equal(
				false
			);
			expect(
				hasPasswords(backup({"thelounge.networks": [null, {saslPassword: "p"}]}))
			).to.equal(true);
		});

		it("restores settings that are not an object as they are", function () {
			for (const settings of [null, [1], "str", 5]) {
				applyBackup(backup({settings}, "ios"), "web", {});
				expect(store.get("settings"), JSON.stringify(settings)).to.equal(
					JSON.stringify(settings)
				);
			}
		});

		it("adds no platform setting a file does not hold, and keeps one that is not a default", function () {
			applyBackup(backup({settings: {theme: "day"}}, "ios"), "web", {});
			expect(JSON.parse(store.get("settings")!)).to.deep.equal({theme: "day"});
			applyBackup(backup({settings: {matchSystemTextSize: "yes"}}, "ios"), "web", {});
			expect(JSON.parse(store.get("settings")!)).to.deep.equal({matchSystemTextSize: "yes"});
		});

		it("rebases and disarms only the settings and the scripts", function () {
			const nets = [{uuid: "n", host: "h", enabled: true}];
			const dnd = {matchSystemAppearance: true, enableScripting: true};
			applyBackup(
				backup(
					{
						"thelounge.networks": nets,
						"thelounge.dnd": dnd,
						"thelounge.aliases": {enableScripting: true},
					},
					"ios"
				),
				"web",
				{}
			);
			expect(JSON.parse(store.get("thelounge.networks")!)).to.deep.equal(nets);
			expect(JSON.parse(store.get("thelounge.dnd")!)).to.deep.equal(dnd);
			expect(JSON.parse(store.get("thelounge.aliases")!)).to.deep.equal({
				enableScripting: true,
			});
		});

		it("leaves a stored script that is not an object as it is", function () {
			applyBackup(
				backup({"thelounge.scripts": [null, [1], "x", {id: "a", enabled: true}]}),
				"web",
				{}
			);
			expect(JSON.parse(store.get("thelounge.scripts")!)).to.deep.equal([
				null,
				[1],
				"x",
				{id: "a", enabled: false},
			]);
		});

		it("a restore that runs out of storage removes the keys it had added", function () {
			seed();
			const before = new Map(store);
			useStorageBackend({
				get: (key) => store.get(key) ?? null,
				set: (key, value) => void (key === "thelounge.networks" || store.set(key, value)),
				remove: (key) => void store.delete(key),
				keys: () => [...store.keys()],
			});

			let error: unknown;

			try {
				applyBackup(
					backup({"thelounge.aliases": {a: "b"}, "thelounge.networks": [{uuid: "n"}]}),
					"web",
					{}
				);
			} catch (e) {
				error = e;
			}

			expect(error).to.be.instanceOf(BackupStorageError);
			expect((error as Error).message).to.equal(
				"There isn't room on this device to import that file. Nothing was changed."
			);
			expect(store).to.deep.equal(before);
		});

		it("names a file with one dash for any run of other characters", function () {
			expect(fileName("My  App!!", new Date("2026-01-02T00:00:00Z"))).to.equal(
				"my-app-2026-01-02.seance-settings"
			);
		});

		it("tells a damaged gzip file from a file that is not one", async function () {
			const messageOf = async (bytes: Uint8Array) =>
				((await failure(bytes)) as Error)?.message;
			expect(await messageOf(new Uint8Array([0x1f, 0x8b, 1, 2, 3, 4]))).to.equal("damaged");

			for (const bytes of [
				[0x1f, 0x8b],
				[0x1f, 0x41, 0x41, 0x41],
				[0x41, 0x8b, 0x41, 0x41],
				[0x41, 0x41, 0x41, 0x41],
			]) {
				expect(await messageOf(new Uint8Array(bytes)), String(bytes)).to.equal(
					"not-settings"
				);
			}
		});

		it("says why a file was refused", async function () {
			const messageOf = async (text: string) =>
				((await failure(encode(text))) as Error)?.message;

			for (const text of ["null", "5", '"x"', '{"format":"other"}']) {
				expect(await messageOf(text), text).to.equal("not-settings");
			}

			expect(
				await messageOf(JSON.stringify({format: FORMAT, version: "1", entries: {}}))
			).to.equal("newer-version");

			for (const entries of [null, [], "x", 5]) {
				expect(
					await messageOf(JSON.stringify({format: FORMAT, version: VERSION, entries})),
					JSON.stringify(entries)
				).to.equal("damaged");
			}
		});

		it("reads the file's optional fields only when they are strings", async function () {
			const decoded = async (extra: object) =>
				decodeBackup(
					encode(
						JSON.stringify({format: FORMAT, version: VERSION, entries: {}, ...extra})
					)
				);
			expect(await decoded({exportedAt: 5, app: 5})).to.deep.equal({
				format: FORMAT,
				version: VERSION,
				exportedAt: "",
				entries: {},
			});
			expect(await decoded({exportedAt: "then", app: "Seance"})).to.deep.equal({
				format: FORMAT,
				version: VERSION,
				exportedAt: "then",
				app: "Seance",
				entries: {},
			});
		});

		it("writes plain JSON where the browser cannot gzip, and says it cannot read gzip without it", async function () {
			const g = globalThis as Record<string, unknown>;
			const cs = g.CompressionStream;
			const ds = g.DecompressionStream;
			const zipped = await encodeBackup(collectBackup({now: new Date(0)}));

			try {
				g.CompressionStream = undefined;
				g.DecompressionStream = undefined;
				const bytes = await encodeBackup(collectBackup({now: new Date(0)}));
				expect(JSON.parse(new TextDecoder().decode(bytes)).format).to.equal(FORMAT);
				expect(((await failure(zipped)) as Error)?.message).to.equal("no-decompression");
			} finally {
				g.CompressionStream = cs;
				g.DecompressionStream = ds;
			}

			expect(zipped[0]).to.equal(0x1f);
		});
	});
});
