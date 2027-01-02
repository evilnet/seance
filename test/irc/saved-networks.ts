import {expect} from "chai";
import sinon from "sinon";
import storage from "../../client/js/localStorage";
import {forgetIgnoreList, ignoreListFor, ignoreStorageKey} from "../../client/js/ignore";
import * as saved from "../../client/js/irc/saved-networks";
import type {SavedNetwork, StorageBackend} from "../../client/js/irc/saved-networks";
import {normalizeBranding, resetBranding, setBranding} from "../../client/js/branding";
import {
	loginTrusted,
	trustLogin,
	useStorageBackend as useTrustBackend,
} from "../../client/js/irc/saslTrust";

/** In-memory stand-in for the localStorage wrapper. */
class MemoryBackend implements StorageBackend {
	data = new Map<string, string>();

	get(key: string): string | null {
		return this.data.has(key) ? (this.data.get(key) as string) : null;
	}

	set(key: string, value: string): void {
		this.data.set(key, value);
	}

	remove(key: string): void {
		this.data.delete(key);
	}
}

function entry(overrides: Partial<SavedNetwork> = {}): SavedNetwork {
	return {
		uuid: "11111111-1111-4111-8111-111111111111",
		name: "",
		host: "irc.example.org",
		port: 8443,
		tls: true,
		nick: "alice",
		join: "#seance",
		sasl: "",
		saslAccount: "",
		saslPassword: "",
		...overrides,
	};
}

describe("saved-networks", function () {
	let backend: MemoryBackend;

	beforeEach(function () {
		backend = new MemoryBackend();
		saved.useStorageBackend(backend);
	});

	afterEach(function () {
		saved.useStorageBackend(null);
	});

	it("isSaved follows the list and parses it only when it changed", function () {
		const net = entry();
		expect(saved.isSaved(net.uuid)).to.equal(false);
		saved.save(net);
		const parse = sinon.spy(JSON, "parse");

		try {
			expect(saved.isSaved(net.uuid)).to.equal(true);
			expect(saved.isSaved(net.uuid)).to.equal(true);
			expect(saved.isSaved("someone-else")).to.equal(false);
			expect(parse.callCount).to.equal(1);
		} finally {
			parse.restore();
		}

		saved.remove(net.uuid);
		expect(saved.isSaved(net.uuid)).to.equal(false);
	});

	it("remembers a channel order per network under thelounge.sort.channels", function () {
		expect(saved.channelOrder("a")).to.deep.equal([]);

		saved.setChannelOrder("a", ["#zeta", "#alpha"]);
		saved.setChannelOrder("b", ["#one"]);

		expect(saved.channelOrder("a")).to.deep.equal(["#zeta", "#alpha"]);
		expect(saved.channelOrder("b")).to.deep.equal(["#one"]);
		expect(JSON.parse(backend.get(saved.CHANNEL_ORDER_KEY) as string)).to.deep.equal({
			a: ["#zeta", "#alpha"],
			b: ["#one"],
		});

		backend.set(saved.CHANNEL_ORDER_KEY, "{not json");
		expect(saved.channelOrder("a")).to.deep.equal([]);
	});

	it("starts empty and tolerates missing storage", function () {
		expect(saved.list()).to.deep.equal([]);
		expect(saved.get("nope")).to.equal(undefined);
		expect(saved.lastUsed()).to.equal(undefined);

		saved.useStorageBackend(null); // real wrapper; no window under mocha
		expect(saved.list()).to.deep.equal([]);
	});

	it("keeps IRC over TCP through save, edit and connect options", function () {
		saved.save({...entry(), transport: "tcp", port: 6697});
		expect(saved.get(entry().uuid)?.transport).to.equal("tcp");
		expect(saved.toConnectOptions(saved.get(entry().uuid)!)).to.include({
			transport: "tcp",
			port: 6697,
		});

		// The form sends `websocket` to go back; the stored `tcp` must not survive the merge.
		const back = saved.fromForm(
			{uuid: entry().uuid, transport: "websocket", tls: "on"},
			saved.get(entry().uuid)
		);
		expect(back).to.not.have.property("transport");
		expect(saved.toConnectOptions(back)).to.not.have.property("transport");

		// Anything but `tcp` is the WebSocket default.
		expect(saved.normalize({...entry(), transport: "carrier pigeon"})).to.not.have.property(
			"transport"
		);
	});

	it("lets the connect form switch a saved TCP network back to WebSocket", function () {
		const tcp = saved.normalize({...entry(), transport: "tcp", port: 6697})!;
		const back = {host: tcp.host, port: 8443, tls: true, transport: "websocket" as const};
		expect(saved.normalize(saved.mergeOptions(tcp, tcp.uuid, back))).to.not.have.property(
			"transport"
		);
		// Options that do not name the connection type keep the stored one.
		expect(saved.normalize(saved.mergeOptions(tcp, tcp.uuid, {nick: "bob"}))).to.include({
			transport: "tcp",
			nick: "bob",
		});
	});

	it("keeps a TCP and a WebSocket entry for one host and port apart", function () {
		saved.save({...entry(), uuid: "ws", port: 6697});
		saved.save({...entry(), uuid: "tcp", port: 6697, transport: "tcp"});
		expect(saved.findMatching("irc.example.org", 6697, "alice")?.uuid).to.equal("ws");
		expect(saved.findMatching("irc.example.org", 6697, "alice", "websocket")?.uuid).to.equal(
			"ws"
		);
		expect(saved.findMatching("irc.example.org", 6697, "alice", "tcp")?.uuid).to.equal("tcp");
	});

	it("has TCP default ports beside the WebSocket ones", function () {
		expect(saved.defaultPort(true, "tcp")).to.equal(6697);
		expect(saved.defaultPort(false, "tcp")).to.equal(6667);
		expect(saved.defaultPort(true)).to.equal(9998);
		expect(
			saved.normalize({...entry(), transport: "tcp", tls: false, port: ""})?.port
		).to.equal(6667);
	});

	it("knows the suggested ports the edit form swaps when TLS or the connection type changes", function () {
		expect(saved.isSuggestedPort(8067, false)).to.equal(true);
		expect(saved.isSuggestedPort(9998, true)).to.equal(true);
		expect(saved.isSuggestedPort(9998, true, "websocket")).to.equal(true);
		// nefarious2's wss:// port, suggested before 9998.
		expect(saved.isSuggestedPort(8443, true)).to.equal(true);
		expect(saved.isSuggestedPort(8443, false)).to.equal(false);
		expect(saved.isSuggestedPort(9998, false)).to.equal(false);
		expect(saved.isSuggestedPort(6697, true, "tcp")).to.equal(true);
		expect(saved.isSuggestedPort(6667, false, "tcp")).to.equal(true);
		expect(saved.isSuggestedPort(8443, true, "tcp")).to.equal(false);
		// Anything else is the user's own.
		expect(saved.isSuggestedPort(7000, true)).to.equal(false);
	});

	it("saves and reads back an entry under thelounge.networks", function () {
		saved.save(entry());

		const raw = JSON.parse(backend.get(saved.STORAGE_KEY) as string);
		expect(raw).to.be.an("array").with.length(1);
		expect(raw[0]).to.include({uuid: entry().uuid, host: "irc.example.org", nick: "alice"});

		const stored = saved.get(entry().uuid);
		expect(stored).to.include({
			host: "irc.example.org",
			port: 8443,
			tls: true,
			nick: "alice",
			join: "#seance",
			sasl: "",
			autoconnect: false,
			rememberPassword: false,
		});
		expect(stored?.commands).to.deep.equal([]);
	});

	it("never persists the SASL password unless rememberPassword is set", function () {
		const net = entry({sasl: "plain", saslAccount: "alice", saslPassword: "hunter2"});
		const returned = saved.save(net);

		expect(returned.saslPassword).to.equal("");
		expect(saved.get(net.uuid)?.saslPassword).to.equal("");
		expect(backend.get(saved.STORAGE_KEY)).to.not.include("hunter2");

		saved.save({...net, rememberPassword: true});
		expect(saved.get(net.uuid)?.saslPassword).to.equal("hunter2");
		expect(saved.get(net.uuid)?.rememberPassword).to.equal(true);
	});

	it("drops SASL fields when sasl is off", function () {
		saved.save(entry({sasl: "", saslAccount: "x", saslPassword: "y", rememberPassword: true}));
		expect(saved.get(entry().uuid)).to.include({saslAccount: "", saslPassword: ""});
	});

	it("updates in place by uuid and keeps lastUsed", function () {
		saved.save(entry());
		saved.touchLastUsed(entry().uuid, 1000);
		saved.save(entry({nick: "alice2", name: "Home"}));

		expect(saved.list()).to.have.length(1);
		expect(saved.get(entry().uuid)).to.include({nick: "alice2", name: "Home", lastUsed: 1000});
	});

	it("keeps the catch-up cursor across saves and drops it with the entry", function () {
		saved.save(entry());
		saved.setCursor(entry().uuid, {msgid: "abc123", time: 1700});
		expect(saved.get(entry().uuid)?.cursor).to.deep.equal({msgid: "abc123", time: 1700});

		// An edit that knows nothing about the cursor must not lose it.
		saved.save(entry({name: "Home"}));
		expect(saved.get(entry().uuid)?.cursor).to.deep.equal({msgid: "abc123", time: 1700});

		// Junk in storage is dropped, and a missing time is 0.
		expect(saved.normalize({...entry(), cursor: {msgid: "", time: 5}})?.cursor).to.equal(
			undefined
		);
		expect(saved.normalize({...entry(), cursor: "nope"})?.cursor).to.equal(undefined);
		expect(saved.normalize({...entry(), cursor: {msgid: "x"}})?.cursor).to.deep.equal({
			msgid: "x",
			time: 0,
		});

		saved.setCursor("unknown", {msgid: "z", time: 1}); // no throw, no entry
		saved.remove(entry().uuid);
		expect(saved.get(entry().uuid)).to.equal(undefined);
	});

	it("removes entries", function () {
		saved.save(entry());
		saved.save(entry({uuid: "22222222-2222-4222-8222-222222222222", host: "other.example"}));
		saved.remove(entry().uuid);

		expect(saved.list().map((n) => n.host)).to.deep.equal(["other.example"]);
		saved.remove("unknown"); // no throw
		expect(saved.list()).to.have.length(1);
	});

	it("removing an entry forgets the SASL login that worked on it", function () {
		useTrustBackend(backend);

		try {
			saved.save(entry());
			trustLogin(entry().uuid, "alice");
			// The Networks page removes a network with no live client here,
			// where no bus handler runs.
			saved.remove(entry().uuid);
			expect(loginTrusted(entry().uuid, "alice")).to.equal(false);
		} finally {
			useTrustBackend(null);
		}
	});

	it("removing an entry forgets its channel order and its ignore list", function () {
		// ignore.ts writes through the localStorage wrapper itself.
		const data = new Map<string, string>();
		const stubs = [
			sinon.stub(storage, "get").callsFake((key: string) => data.get(key) ?? null),
			sinon.stub(storage, "set").callsFake((key: string, v: string) => void data.set(key, v)),
			sinon.stub(storage, "remove").callsFake((key: string) => void data.delete(key)),
		];

		try {
			const other = "22222222-2222-4222-8222-222222222222";
			saved.save(entry());
			saved.setChannelOrder(entry().uuid, ["#seance"]);
			saved.setChannelOrder(other, ["#other"]);
			ignoreListFor(entry().uuid).add("troll");
			ignoreListFor(other).add("spammer");

			saved.remove(entry().uuid);

			expect(JSON.parse(backend.get(saved.CHANNEL_ORDER_KEY)!)).to.deep.equal({
				[other]: ["#other"],
			});
			expect(data.has(ignoreStorageKey(entry().uuid))).to.equal(false);
			expect(data.has(ignoreStorageKey(other))).to.equal(true);
			// Not cached either: a list for that uuid starts empty.
			expect(ignoreListFor(entry().uuid).list).to.deep.equal([]);
			expect(ignoreListFor(other).list.map((e) => e.nick)).to.deep.equal(["spammer"]);
		} finally {
			forgetIgnoreList(entry().uuid);
			forgetIgnoreList("22222222-2222-4222-8222-222222222222");
			stubs.forEach((stub) => stub.restore());
		}
	});

	it("orders the list by recency and reports the last-used entry", function () {
		const a = entry({uuid: "a0000000-0000-4000-8000-000000000000", name: "Alpha"});
		const b = entry({uuid: "b0000000-0000-4000-8000-000000000000", name: "Beta"});
		const c = entry({uuid: "c0000000-0000-4000-8000-000000000000", name: "Gamma"});
		saved.save(c);
		saved.save(b);
		saved.save(a);

		// Never used: alphabetical by display name.
		expect(saved.list().map((n) => n.name)).to.deep.equal(["Alpha", "Beta", "Gamma"]);
		expect(saved.lastUsed()).to.equal(undefined);

		saved.touchLastUsed(b.uuid, 10);
		saved.touchLastUsed(c.uuid, 20);
		expect(saved.list().map((n) => n.name)).to.deep.equal(["Gamma", "Beta", "Alpha"]);
		expect(saved.lastUsed()?.uuid).to.equal(c.uuid);
	});

	it("finds an existing entry for the same host, port and nick", function () {
		saved.save(entry());

		expect(saved.findMatching("IRC.Example.org", 8443, "Alice")?.uuid).to.equal(entry().uuid);
		expect(saved.findMatching("wss://irc.example.org/ws", 8443, "alice")?.uuid).to.equal(
			entry().uuid
		);
		expect(saved.findMatching("irc.example.org", 8067, "alice")).to.equal(undefined);
		expect(saved.findMatching("irc.example.org", 8443, "bob")).to.equal(undefined);
	});

	it("keeps a matching entry's channels and login under `/connect host +port`", function () {
		const existing = entry({
			join: "#seance,#dev",
			sasl: "plain",
			saslAccount: "alice",
			saslPassword: "hunter2",
			rememberPassword: true,
		});
		saved.save(existing);

		// What commands/connect.ts sends: the server and the nick, nothing else.
		const options = {host: "irc.example.org", port: 8443, tls: true, nick: "alice"};
		const match = saved.findMatching(options.host, options.port, options.nick);
		expect(match?.uuid).to.equal(existing.uuid);

		const merged = saved.normalize(saved.mergeOptions(match, existing.uuid, options));
		expect(merged).to.include({
			join: "#seance,#dev",
			sasl: "plain",
			saslAccount: "alice",
			saslPassword: "hunter2",
		});

		// A host never saved gets empty fields, as before.
		const fresh = saved.normalize(
			saved.mergeOptions(undefined, "22222222-2222-4222-8222-222222222222", {
				...options,
				host: "irc.other.org",
			})
		);
		expect(fresh).to.include({join: "", sasl: "", saslAccount: "", saslPassword: ""});
	});

	it("generates stable, unique v4 uuids", function () {
		const a = saved.newUuid();
		const b = saved.newUuid();

		expect(a).to.match(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(a).to.not.equal(b);

		saved.save(entry({uuid: a}));
		expect(saved.get(a)?.uuid).to.equal(a);
	});

	it("normalizes the edit form's FormData-style payload", function () {
		const existing = saved.save(
			entry({sasl: "plain", saslAccount: "alice", saslPassword: "pw", rememberPassword: true})
		);

		const next = saved.fromForm(
			{
				uuid: existing.uuid,
				name: " Home ",
				host: "irc.example.org",
				port: "8067",
				nick: "alice",
				join: "#a, #b key",
				sasl: "plain",
				saslAccount: "alice",
				saslPassword: "",
				commands: "/msg NickServ IDENTIFY x\r\n\n  /join #late  ",
				rememberPassword: "on",
				// tls and autoconnect omitted: unchecked boxes are absent from FormData
			},
			existing
		);

		expect(next).to.include({
			name: "Home",
			port: 8067,
			tls: false,
			autoconnect: false,
			rememberPassword: true,
			join: "#a, #b key",
			saslPassword: "pw", // blank field keeps the stored password
		});
		expect(next.commands).to.deep.equal(["/msg NickServ IDENTIFY x", "/join #late"]);

		expect(() => saved.fromForm({name: "no uuid"})).to.throw(/uuid/);
	});

	it("fromForm: a blank password keeps the stored one for the same account only", function () {
		const existing = saved.save(
			entry({sasl: "plain", saslAccount: "alice", saslPassword: "pw", rememberPassword: true})
		);
		const edit = (saslAccount: string) =>
			saved.fromForm(
				{
					uuid: existing.uuid,
					sasl: "plain",
					saslAccount,
					saslPassword: "",
					rememberPassword: "on",
				},
				existing
			).saslPassword;

		expect(edit(" alice ")).to.equal("pw");
		expect(edit("bob")).to.equal("");
	});

	it("keeps the spaces at either end of a password, and reads a whitespace-only one as none", function () {
		const net = saved.normalize(
			entry({
				sasl: "plain",
				saslAccount: " alice ",
				saslPassword: " pass word ",
				serverPassword: " bob/rig:pw ",
			})
		) as SavedNetwork;
		expect(net.saslAccount).to.equal("alice");
		expect(net.saslPassword).to.equal(" pass word ");
		expect(net.serverPassword).to.equal(" bob/rig:pw ");
		expect(saved.toConnectOptions(net)).to.include({
			saslPassword: " pass word ",
			serverPassword: " bob/rig:pw ",
		});

		const blank = saved.normalize(
			entry({
				sasl: "plain",
				saslAccount: "alice",
				saslPassword: "   ",
				serverPassword: " \t ",
			})
		) as SavedNetwork;
		expect(blank.saslPassword).to.equal("");
		expect(blank).to.not.have.property("serverPassword");

		// In the edit form a whitespace-only field keeps the stored password, as a blank one does.
		const existing = saved.save(
			entry({
				sasl: "plain",
				saslAccount: "alice",
				saslPassword: " pw ",
				serverPassword: " spw ",
				rememberPassword: true,
			})
		);
		const edited = saved.fromForm(
			{
				uuid: existing.uuid,
				sasl: "plain",
				saslAccount: "alice",
				saslPassword: "  ",
				hasServerPassword: "on",
				serverPassword: " ",
				rememberPassword: "on",
			},
			existing
		);
		expect(edited.saslPassword).to.equal(" pw ");
		expect(edited.serverPassword).to.equal(" spw ");
	});

	it("fromForm: another account with no password field does not inherit the stored one", function () {
		const existing = saved.save(
			entry({sasl: "plain", saslAccount: "alice", saslPassword: "pw", rememberPassword: true})
		);
		const edit = (data: Record<string, unknown>) =>
			saved.fromForm(
				{uuid: existing.uuid, sasl: "plain", rememberPassword: "on", ...data},
				existing
			).saslPassword;

		expect(edit({saslAccount: "bob"})).to.equal("");
		expect(edit({saslAccount: "bob", saslPassword: undefined})).to.equal("");
		expect(edit({saslAccount: "bob", saslPassword: "bobpw"})).to.equal("bobpw");
		expect(edit({})).to.equal("pw");
	});

	it('fromForm: a posted "global" clears a stored presence mode, a missing or undefined one keeps it', () => {
		const stored = saved.normalize({uuid: "u1", host: "h", presenceMode: "dnd"})!;

		expect(saved.presenceModeOf(stored)).to.equal("dnd");
		expect(
			saved.presenceModeOf(saved.fromForm({uuid: "u1", presenceMode: "global"}, stored))
		).to.equal("global");
		expect(saved.presenceModeOf(saved.fromForm({uuid: "u1"}, stored))).to.equal("dnd");
		expect(
			saved.presenceModeOf(saved.fromForm({uuid: "u1", presenceMode: undefined}, stored))
		).to.equal("dnd");
	});

	it("reads the push flag as enabled unless explicitly disabled", function () {
		// Entries stored before the flag existed (and networks never saved)
		// are push-enabled; only an explicit false opts out.
		expect(saved.pushEnabledOf(undefined)).to.equal(true);
		expect(saved.pushEnabledOf({pushEnabled: undefined})).to.equal(true);
		expect(saved.pushEnabledOf({pushEnabled: true})).to.equal(true);
		expect(saved.pushEnabledOf({pushEnabled: false})).to.equal(false);

		// ...and normalize stamps the default so old storage gains the field.
		const legacy = saved.normalize({uuid: "x", host: "h", port: "6697", tls: "on"});

		expect(legacy?.pushEnabled).to.equal(true);
	});

	it("persists the push flag through save and the edit form", function () {
		const off = saved.save(entry({pushEnabled: false}));

		expect(saved.get(off.uuid)?.pushEnabled).to.equal(false);

		// The form checkbox unchecked (absent from FormData) saves as off;
		// checked / present saves as on.
		const viaForm = saved.fromForm({uuid: off.uuid, pushEnabled: "on"}, off);

		expect(viaForm.pushEnabled).to.equal(true);

		const viaUnchecked = saved.fromForm({uuid: off.uuid}, off);

		expect(viaUnchecked.pushEnabled).to.equal(false);
	});

	it("reads the notify flag as enabled unless explicitly disabled", function () {
		// Same rule as the push flag: entries stored before the flag existed
		// (and networks never saved) notify; only an explicit false opts out.
		expect(saved.notifyEnabledOf(undefined)).to.equal(true);
		expect(saved.notifyEnabledOf({notifyEnabled: undefined})).to.equal(true);
		expect(saved.notifyEnabledOf({notifyEnabled: true})).to.equal(true);
		expect(saved.notifyEnabledOf({notifyEnabled: false})).to.equal(false);

		// ...and normalize stamps the default so old storage gains the field.
		const legacy = saved.normalize({uuid: "x", host: "h", port: "6697", tls: "on"});

		expect(legacy?.notifyEnabled).to.equal(true);
	});

	it("persists the notify flag through save and the edit form", function () {
		const off = saved.save(entry({notifyEnabled: false}));

		expect(saved.get(off.uuid)?.notifyEnabled).to.equal(false);

		// The form checkbox unchecked (absent from FormData) saves as off;
		// checked / present saves as on.
		const viaForm = saved.fromForm({uuid: off.uuid, notifyEnabled: "on"}, off);

		expect(viaForm.notifyEnabled).to.equal(true);

		const viaUnchecked = saved.fromForm({uuid: off.uuid}, off);

		expect(viaUnchecked.notifyEnabled).to.equal(false);
	});

	it("migrates the old global desktop-notifications switch to the saved entries", function () {
		// The global switch is gone; a user who had it off keeps notifications
		// off — stamped once onto every saved network.
		backend.set("settings", JSON.stringify({desktopNotifications: false}));
		const a = saved.save(entry({uuid: saved.newUuid()}));
		const b = saved.save(entry({uuid: saved.newUuid(), notifyEnabled: true}));

		saved.migrateGlobalNotify();

		expect(saved.get(a.uuid)?.notifyEnabled).to.equal(false);
		expect(saved.get(b.uuid)?.notifyEnabled).to.equal(false);
	});

	it("migrates the old switch once: a network switched back on stays on at the next boot", function () {
		backend.set("settings", JSON.stringify({desktopNotifications: false, theme: "coffee"}));
		const a = saved.save(entry({uuid: saved.newUuid()}));

		saved.migrateGlobalNotify();
		expect(saved.get(a.uuid)?.notifyEnabled).to.equal(false);
		// The old key is gone; the other settings stay.
		expect(JSON.parse(backend.get("settings")!)).to.deep.equal({theme: "coffee"});

		// The user switches the network back on; the next boot leaves it on.
		saved.save({...saved.get(a.uuid)!, notifyEnabled: true});
		saved.migrateGlobalNotify();
		expect(saved.get(a.uuid)?.notifyEnabled).to.equal(true);
	});

	it("migration leaves notifications alone when the old switch was not off", function () {
		const on = saved.save(entry({uuid: saved.newUuid()}));

		backend.set("settings", JSON.stringify({desktopNotifications: true}));
		saved.migrateGlobalNotify();
		expect(saved.get(on.uuid)?.notifyEnabled).to.equal(true);

		backend.set("settings", JSON.stringify({}));
		saved.migrateGlobalNotify();
		expect(saved.get(on.uuid)?.notifyEnabled).to.equal(true);

		// Garbage in the settings key must not wedge the migration.
		backend.set("settings", "not json");
		saved.migrateGlobalNotify();
		expect(saved.get(on.uuid)?.notifyEnabled).to.equal(true);

		backend.set("settings", "null");
		saved.migrateGlobalNotify();
		expect(saved.get(on.uuid)?.notifyEnabled).to.equal(true);
	});

	it("coerces loose values and falls back to the default port", function () {
		const net = saved.normalize({
			uuid: "x",
			host: " irc.example.org ",
			port: "not a port",
			tls: "false",
			nick: 42,
			join: ["#a", " #b ", {}],
			sasl: "external",
			commands: ["/a", "", " /b "],
			lastUsed: "yesterday",
		});

		expect(net).to.include({
			host: "irc.example.org",
			port: 8067,
			tls: false,
			nick: "42",
			join: "#a,#b",
			sasl: "",
		});
		expect(net?.commands).to.deep.equal(["/a", "/b"]);
		expect(net?.lastUsed).to.equal(undefined);
		expect(saved.normalize({host: "irc.example.org"})).to.equal(undefined);
		expect(saved.defaultPort(true)).to.equal(9998);
	});

	it("refuses a uuid every object already answers to", function () {
		// A restored settings file can name any uuid, and the uuid keys a dozen
		// per-network stores: these read Object.prototype (or a Vue proxy's
		// own answers) back as the network's entry.
		for (const uuid of ["__proto__", "constructor", "toString", "hasOwnProperty", "__v_raw"]) {
			expect(saved.normalize({uuid, host: "irc.example.org"}), uuid).to.equal(undefined);
		}

		expect(saved.normalize({uuid: "net-a", host: "irc.example.org"})?.uuid).to.equal("net-a");
	});

	it("ignores corrupt or malformed storage", function () {
		backend.set(saved.STORAGE_KEY, "{not json");
		expect(saved.list()).to.deep.equal([]);
		expect(backend.get(saved.STORAGE_KEY)).to.equal(null);

		backend.set(saved.STORAGE_KEY, JSON.stringify({uuid: "not-an-array"}));
		expect(saved.list()).to.deep.equal([]);

		backend.set(
			saved.STORAGE_KEY,
			JSON.stringify([null, 7, {uuid: "no-host"}, entry(), entry({nick: "dupe"})])
		);
		expect(saved.list().map((n) => n.nick)).to.deep.equal(["alice"]);
	});

	it("strips saved-only fields for the IRC client", function () {
		const opts = saved.toConnectOptions(
			entry({name: "Home", autoconnect: true, commands: ["/x"], lastUsed: 1})
		);

		expect(Object.keys(opts).sort()).to.deep.equal([
			"host",
			"join",
			"nick",
			"port",
			"sasl",
			"saslAccount",
			"saslPassword",
			"serverPassword",
			"tls",
			"trustedCertificates",
		]);
		expect(saved.displayName(entry())).to.equal("irc.example.org");
		expect(saved.displayName(entry({name: "Home"}))).to.equal("Home");
		expect(saved.displayName({name: "", host: "wss://h.example/ws"})).to.equal("h.example");
	});

	it("has no services block by default, and round-trips one", function () {
		saved.save(entry());
		expect(saved.get(entry().uuid)).to.not.have.property("services");
		expect(JSON.parse(backend.get(saved.STORAGE_KEY) as string)[0]).to.not.have.property(
			"services"
		);

		const services = {
			package: "x3" as const,
			bots: {
				oper: "O3",
				account: "AuthServ",
				channel: "ChanServ",
				report: "#operserv",
				snoop: "",
			},
		};
		saved.save(entry({services}));
		expect(saved.get(entry().uuid)?.services).to.deep.equal(services);
		expect(saved.toConnectOptions(entry({services}))).to.not.have.property("services");

		// The edit form sends the key whole; nothing in it is None, a missing
		// key keeps what was stored.
		expect(
			saved.fromForm({uuid: entry().uuid, nick: "alice"}, saved.get(entry().uuid)).services
		).to.deep.equal(services);
		expect(
			saved.fromForm({uuid: entry().uuid, services: undefined}, saved.get(entry().uuid))
		).to.not.have.property("services");
		expect(
			saved.fromForm({uuid: entry().uuid, services: null}, saved.get(entry().uuid))
		).to.not.have.property("services");
	});

	it("coerces a loose services block and drops an unknown package", function () {
		expect(saved.asServices(undefined)).to.equal(undefined);
		expect(saved.asServices("x3")).to.equal(undefined);
		expect(saved.asServices({package: "anope", bots: {oper: "OperServ"}})).to.equal(undefined);
		expect(saved.asServices({package: "X3"})).to.deep.equal({
			package: "x3",
			bots: {oper: "", account: "", channel: "", report: "", snoop: ""},
		});
		expect(
			saved.asServices({package: "x3", bots: {oper: " O3 ", snoop: "#MrSnoopy", extra: "x"}})
		).to.deep.equal({
			package: "x3",
			bots: {oper: "O3", account: "", channel: "", report: "", snoop: "#MrSnoopy"},
		});
		expect(
			saved.normalize({uuid: "u", host: "h", services: {package: "x3"}})?.services
		).to.deep.equal({
			package: "x3",
			bots: {oper: "", account: "", channel: "", report: "", snoop: ""},
		});
	});

	it("keeps a presence mode, reads a missing or bad one as Same as global, and keeps an explicit auto", function () {
		const net = saved.normalize({uuid: "p1", host: "irc.test", presenceMode: "away"});
		expect(saved.presenceModeOf(net)).to.equal("away");
		const plain = saved.normalize({uuid: "p2", host: "irc.test"});
		expect(plain?.presenceMode).to.equal(undefined);
		expect(saved.presenceModeOf(plain)).to.equal("global");
		const auto = saved.normalize({uuid: "p3", host: "irc.test", presenceMode: "auto"});
		expect(auto?.presenceMode, "an explicit auto is kept").to.equal("auto");

		for (const bad of ["busy", "global"]) {
			const n = saved.normalize({uuid: "p4", host: "irc.test", presenceMode: bad});
			expect(n?.presenceMode, bad).to.equal(undefined);
			expect(saved.presenceModeOf(n)).to.equal("global");
		}
	});

	it("keeps presenceAt, and drops a malformed one", function () {
		const base = {uuid: "p1", host: "h.test", port: 6697, tls: true, nick: "n"};
		expect(
			saved.normalize({...base, presenceMode: "away", presenceAt: 1792000000000})?.presenceAt
		).to.equal(1792000000000);

		for (const bad of [-1, 0, 1.5, "1792000000000", Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(saved.normalize({...base, presenceAt: bad}), String(bad)).to.not.have.property(
				"presenceAt"
			);
		}
	});

	it("the edit form sets the presence mode and keeps it when absent", function () {
		const base = saved.normalize({uuid: "p4", host: "irc.test", presenceMode: "dnd"})!;
		expect(saved.fromForm({host: "irc.test"}, base).presenceMode).to.equal("dnd");
		expect(
			saved.fromForm({host: "irc.test", presenceMode: "online"}, base).presenceMode
		).to.equal("online");
		expect(
			saved.fromForm({host: "irc.test", presenceMode: "auto"}, base).presenceMode
		).to.equal("auto");
		expect(
			saved.fromForm({host: "irc.test", presenceMode: "global"}, base).presenceMode
		).to.equal(undefined);
	});

	it("saving Same as global drops a stored presence mode", function () {
		const net = saved.save({uuid: "p5", host: "irc.test", presenceMode: "dnd"} as any);
		expect(saved.get(net.uuid)?.presenceMode).to.equal("dnd");
		saved.save({...net, presenceMode: undefined});
		expect(saved.get(net.uuid)?.presenceMode).to.equal(undefined);
		expect(saved.presenceModeOf(saved.get(net.uuid))).to.equal("global");
	});

	it("tells change listeners about every write until they unsubscribe", function () {
		let calls = 0;
		const off = saved.onSavedNetworksChange(() => calls++);
		const net = entry();

		saved.save(net);
		saved.touchLastUsed(net.uuid);
		saved.remove(net.uuid);
		expect(calls).to.equal(3);

		saved.remove(net.uuid); // nothing to remove, nothing written
		expect(calls).to.equal(3);

		off();
		saved.save(net);
		expect(calls).to.equal(3);
	});

	it("does not tell change listeners about a cursor write", function () {
		const net = entry();
		saved.save(net);
		let calls = 0;
		const off = saved.onSavedNetworksChange(() => calls++);

		saved.setCursor(net.uuid, {msgid: "a", time: 1});
		off();

		expect(calls).to.equal(0);
		expect(saved.get(net.uuid)?.cursor).to.deep.equal({msgid: "a", time: 1});
	});

	describe("needsPassword on a deploy that lets only accounts in", function () {
		afterEach(resetBranding);

		const login = {sasl: "plain" as const, saslAccount: "alice", saslPassword: "pw"};

		it("holds back an entry that logs in with nothing", function () {
			// A guest's entry from before guests were turned off: autoconnect
			// skips it, a link to it and its sidebar row open the sign-in
			// panel instead of registering a stranger.
			expect(saved.needsPassword(entry(), true)).to.equal(true);
			expect(saved.needsPassword(entry(login), true)).to.equal(false);
			expect(saved.needsPassword(entry({...login, saslPassword: ""}), true)).to.equal(true);
		});

		it("leaves a guest's entry alone anywhere else", function () {
			expect(saved.needsPassword(entry(), false)).to.equal(false);
			expect(saved.needsPassword(entry())).to.equal(false); // the default deploy
		});

		it("reads the deploy from the loaded config by default", function () {
			setBranding(
				normalizeBranding({
					defaultNetwork: {host: "irc.example.org"},
					features: {signIn: true, guestAccess: false},
				})
			);
			expect(saved.needsPassword(entry())).to.equal(true);
			expect(saved.needsPassword(entry(login))).to.equal(false);

			setBranding(
				normalizeBranding({
					defaultNetwork: {host: "irc.example.org"},
					features: {signIn: true},
				})
			);
			expect(saved.needsPassword(entry())).to.equal(false);
		});
	});

	describe("onDeployServer", function () {
		afterEach(resetBranding);

		const deploy = {host: "irc.example.org", port: 8443};

		it("is the deploy's host and port, however the host is typed", function () {
			expect(saved.onDeployServer(entry(), deploy)).to.equal(true);
			expect(saved.onDeployServer(entry({host: " IRC.Example.org"}), deploy)).to.equal(true);
		});

		it("is not another host, nor another port of the same one", function () {
			// The network a sign-in deploy's user added with `/server`: its
			// refused login is not the sign-in panel's (socket-events/network.ts).
			expect(saved.onDeployServer(entry({host: "irc.other.example"}), deploy)).to.equal(
				false
			);
			expect(saved.onDeployServer(entry({port: 9998}), deploy)).to.equal(false);
		});

		it("takes the port a deploy does not name from its TLS", function () {
			const host = "irc.example.org";
			expect(saved.onDeployServer(entry({port: 9998}), {host})).to.equal(true);
			expect(saved.onDeployServer(entry({port: 8067}), {host, tls: false})).to.equal(true);
			expect(saved.onDeployServer(entry({port: 8067}), {host})).to.equal(false);
		});

		it("reads the deploy from the loaded config, and a deploy with no network has none", function () {
			expect(saved.onDeployServer(entry())).to.equal(false); // the default deploy

			setBranding(normalizeBranding({defaultNetwork: deploy, features: {signIn: true}}));
			expect(saved.onDeployServer(entry())).to.equal(true);
			expect(saved.onDeployServer(entry({host: "irc.other.example"}))).to.equal(false);
		});
	});

	describe("server password", function () {
		it("is kept on disk only with rememberPassword, and marked when it is not", function () {
			saved.save(entry({serverPassword: "bob/rig:pw", rememberPassword: true}));
			expect(saved.get(entry().uuid)?.serverPassword).to.equal("bob/rig:pw");
			expect(saved.get(entry().uuid)?.hasServerPassword).to.equal(true);
			expect(saved.needsPassword(saved.get(entry().uuid) as SavedNetwork)).to.equal(false);

			saved.save(entry({serverPassword: "bob/rig:pw", rememberPassword: false}));
			const raw = backend.get(saved.STORAGE_KEY) as string;
			expect(raw).to.not.include("bob/rig:pw");
			const stored = saved.get(entry().uuid) as SavedNetwork;
			expect(stored).to.not.have.property("serverPassword");
			expect(stored.hasServerPassword).to.equal(true);
			expect(saved.needsPassword(stored)).to.equal(true);
		});

		it("is absent from an entry that never had one", function () {
			const net = saved.normalize(entry()) as SavedNetwork;
			expect(net).to.not.have.property("serverPassword");
			expect(net).to.not.have.property("hasServerPassword");
			expect(saved.needsPassword(net)).to.equal(false);
			expect(saved.toConnectOptions(net).serverPassword).to.equal("");
		});

		it("drops CR, LF and NUL, which would end the PASS line", function () {
			const net = saved.normalize(entry({serverPassword: "a\r\nb\0c"})) as SavedNetwork;
			expect(net.serverPassword).to.equal("abc");
		});

		it("is undefined in the connect options when configured but not kept", function () {
			const net = saved.normalize(entry({hasServerPassword: true})) as SavedNetwork;
			expect(saved.toConnectOptions(net).serverPassword).to.equal(undefined);
			expect(
				saved.toConnectOptions(
					saved.normalize(entry({serverPassword: "x"})) as SavedNetwork
				).serverPassword
			).to.equal("x");
		});

		it("edit form: the switch off clears it, on and blank keeps it", function () {
			const existing = saved.normalize(
				entry({serverPassword: "old", rememberPassword: true})
			) as SavedNetwork;

			const kept = saved.fromForm(
				{...existing, hasServerPassword: true, serverPassword: ""},
				existing
			);
			expect(kept.serverPassword).to.equal("old");

			const changed = saved.fromForm(
				{...existing, hasServerPassword: true, serverPassword: "new"},
				existing
			);
			expect(changed.serverPassword).to.equal("new");

			const {hasServerPassword: _off, ...withoutSwitch} = existing;
			void _off;
			const cleared = saved.fromForm({...withoutSwitch, serverPassword: "old"}, existing);
			expect(cleared).to.not.have.property("serverPassword");
			expect(cleared).to.not.have.property("hasServerPassword");
		});
	});
});

describe("saved networks: trusted certificates", function () {
	const a = "aa".repeat(32);
	const b = "BB:".repeat(31) + "BB";

	it("keeps well-formed SHA-256 fingerprints, lowercased and deduplicated", function () {
		const net = saved.normalize({
			uuid: "u1",
			host: "h",
			trustedCertificates: [a, b, a, "nope", 5],
		});
		expect(net?.trustedCertificates).to.deep.equal([a, "bb".repeat(32)]);
		expect(saved.toConnectOptions(net!).trustedCertificates).to.deep.equal([
			a,
			"bb".repeat(32),
		]);
		expect(saved.normalize({uuid: "u2", host: "h"})).to.not.have.property(
			"trustedCertificates"
		);
	});

	it("adds one at the end and drops the oldest past the cap", function () {
		let net = saved.normalize({uuid: "u3", host: "h"})!;

		for (let i = 0; i <= saved.MAX_TRUSTED_CERTIFICATES; i++) {
			net = saved.withTrustedCertificate(net, i.toString(16).padStart(64, "0"));
		}

		expect(net.trustedCertificates).to.have.length(saved.MAX_TRUSTED_CERTIFICATES);
		expect(net.trustedCertificates?.[0]).to.equal("1".padStart(64, "0"));
	});

	it("drops them when the form moves the network to another server", function () {
		const existing = saved.normalize({
			uuid: "u4",
			host: "h",
			port: 6697,
			trustedCertificates: [a],
		})!;
		expect(saved.fromForm({uuid: "u4", host: "h"}, existing).trustedCertificates).to.deep.equal(
			[a]
		);
		expect(saved.fromForm({uuid: "u4", host: "other"}, existing)).to.not.have.property(
			"trustedCertificates"
		);
	});

	it("drops them when the connect screen points the network at another server", function () {
		const existing = saved.normalize({
			uuid: "u5",
			host: "irc.example",
			port: 6697,
			trustedCertificates: [a],
		})!;
		const same = saved.mergeOptions(existing, "u5", {host: "IRC.example ", port: 6697});
		expect(same.trustedCertificates).to.deep.equal([a]);
		expect(saved.mergeOptions(existing, "u5", {nick: "bob"}).trustedCertificates).to.deep.equal(
			[a]
		);
		expect(saved.mergeOptions(existing, "u5", {host: "evil.example"})).to.not.have.property(
			"trustedCertificates"
		);
		expect(saved.mergeOptions(existing, "u5", {port: 7000})).to.not.have.property(
			"trustedCertificates"
		);
	});
});

describe("saved networks: a bouncer's bookkeeping belongs to its server and login", function () {
	// What an entry learned behind one bouncer account: soju's network ids
	// are small integers every soju reuses, and a ZNC network settled once
	// is not another one's.
	const bookkept = {
		uuid: "b1",
		host: "soju.a",
		port: 6697,
		tls: true,
		sasl: "plain",
		saslAccount: "alice",
		hasServerPassword: true,
		serverPassword: "alice/libera:pw",
		bouncerSeen: ["1", "2"],
		bouncerSettled: true,
	};

	it("keeps it while the server and login stay", function () {
		const existing = saved.normalize(bookkept)!;
		const form = saved.fromForm({...bookkept, nick: "bob"}, existing);
		expect(form.bouncerSeen).to.deep.equal(["1", "2"]);
		expect(form.bouncerSettled).to.equal(true);
		// A new password for the same ZNC network is the same login.
		expect(
			saved.fromForm({...bookkept, serverPassword: "alice/libera:new"}, existing)
				.bouncerSettled
		).to.equal(true);
		expect(saved.mergeOptions(existing, "b1", {nick: "bob"}).bouncerSeen).to.deep.equal([
			"1",
			"2",
		]);
	});

	for (const [what, change] of [
		["another host", {host: "soju.b"}],
		["another port", {port: 7000}],
		["another SASL account", {saslAccount: "bob"}],
		["another ZNC network", {serverPassword: "alice/oftc:pw"}],
	] as const) {
		it(`drops it for ${what} (the edit form and the connect screen)`, function () {
			const existing = saved.normalize(bookkept)!;
			const form = saved.fromForm({...bookkept, ...change}, existing);
			expect(form).to.not.have.property("bouncerSeen");
			expect(form).to.not.have.property("bouncerSettled");
			const merged = saved.mergeOptions(existing, "b1", change);
			expect(merged).to.not.have.property("bouncerSeen");
			expect(merged).to.not.have.property("bouncerSettled");
		});
	}
});

describe("saved networks: provider sign-in", function () {
	it("keeps sasl oauthbearer and its account, never a password", function () {
		const net = saved.normalize({
			uuid: "11111111-1111-4111-8111-111111111111",
			host: "irc.test",
			port: 8443,
			nick: "bob",
			sasl: "oauthbearer",
			saslAccount: "bob",
			saslPassword: "should-not-stay",
		});
		expect(net).to.include({sasl: "oauthbearer", saslAccount: "bob", saslPassword: ""});
		expect(saved.needsPassword(net!)).to.equal(false);
	});
});

describe("saved-networks: storage edges", function () {
	const UUID = "11111111-1111-4111-8111-111111111111";
	class CountingBackend extends MemoryBackend {
		sets = 0;

		set(key: string, value: string): void {
			this.sets++;
			super.set(key, value);
		}
	}

	let backend: CountingBackend;

	beforeEach(function () {
		backend = new CountingBackend();
		saved.useStorageBackend(backend);
	});

	afterEach(function () {
		saved.useStorageBackend(null);
	});

	it("stores under the keys every other module and old builds read", function () {
		expect(saved.STORAGE_KEY).to.equal("thelounge.networks");
		expect(saved.CHANNEL_ORDER_KEY).to.equal("thelounge.sort.channels");
		saved.save(entry());
		saved.setChannelOrder(UUID, ["#a"]);
		expect(backend.get("thelounge.networks")).to.be.a("string");
		expect(backend.get("thelounge.sort.channels")).to.be.a("string");
	});

	describe("hostnameOf", function () {
		it("strips every scheme it knows, and only at the start", function () {
			for (const scheme of ["ws", "wss", "http", "https", "irc", "ircs", "WSS"]) {
				expect(saved.hostnameOf(`${scheme}://irc.example.org:8443/path`), scheme).to.equal(
					"irc.example.org:8443"
				);
			}

			expect(saved.hostnameOf("abcws://def")).to.equal("abcws:");
			expect(saved.hostnameOf("  wss://irc.example.org/x  ")).to.equal("irc.example.org");
			expect(saved.hostnameOf("irc.example.org")).to.equal("irc.example.org");
		});
	});

	describe("newUuid", function () {
		const real = Object.getOwnPropertyDescriptor(globalThis, "crypto");
		const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

		const withCrypto = (value: unknown, fn: () => void): void => {
			Object.defineProperty(globalThis, "crypto", {
				value,
				configurable: true,
				writable: true,
			});

			try {
				fn();
			} finally {
				if (real) {
					Object.defineProperty(globalThis, "crypto", real);
				} else {
					delete (globalThis as {crypto?: unknown}).crypto;
				}
			}
		};

		it("uses the runtime's randomUUID when there is one", function () {
			withCrypto({randomUUID: () => "from-runtime"}, () => {
				expect(saved.newUuid()).to.equal("from-runtime");
			});
		});

		it("builds a v4 uuid from getRandomValues without randomUUID", function () {
			withCrypto(
				{
					getRandomValues(bytes: Uint8Array) {
						bytes.fill(0xff);
						return bytes;
					},
				},
				() => {
					expect(saved.newUuid()).to.equal("ffffffff-ffff-4fff-bfff-ffffffffffff");
				}
			);
		});

		it("falls back to Math.random without any crypto", function () {
			withCrypto(undefined, () => {
				const random = sinon.stub(Math, "random").returns(0.5);

				try {
					expect(saved.newUuid()).to.equal("80808080-8080-4080-8080-808080808080");
				} finally {
					random.restore();
				}
			});
		});
	});

	describe("normalize", function () {
		it("gives a fixed shape with defaults for everything left out", function () {
			expect(saved.normalize({uuid: UUID, name: null, host: " h "})).to.deep.equal({
				uuid: UUID,
				name: "",
				host: "h",
				port: 9998,
				tls: true,
				nick: "",
				join: "",
				sasl: "",
				saslAccount: "",
				saslPassword: "",
				autoconnect: false,
				rememberPassword: false,
				pushEnabled: true,
				notifyEnabled: true,
				commands: [],
			});
		});

		it("reads a loose boolean as off only for the off words", function () {
			for (const off of ["", "0", "false", "off", "OFF", " False ", false, null]) {
				expect(saved.normalize({uuid: UUID, autoconnect: off})?.autoconnect, String(off)).to
					.be.false;
			}

			for (const on of ["on", "1", "yes", true, 1]) {
				expect(saved.normalize({uuid: UUID, autoconnect: on})?.autoconnect, String(on)).to
					.be.true;
			}
		});

		it("keeps a port only when it is a whole number in range", function () {
			const port = (value: unknown, tls = true) =>
				saved.normalize({uuid: UUID, port: value, tls})?.port;
			expect(port(1)).to.equal(1);
			expect(port(65535)).to.equal(65535);
			expect(port("6697")).to.equal(6697);
			expect(port(0)).to.equal(9998);
			expect(port(-1)).to.equal(9998);
			expect(port(65536)).to.equal(9998);
			expect(port(8443.5)).to.equal(9998);
			expect(port("nope", false)).to.equal(8067);
		});

		it("drops a cursor it cannot use and a time that is not a number", function () {
			for (const cursor of [null, "m1", {msgid: ""}, {time: 5}]) {
				expect(
					saved.normalize({uuid: UUID, cursor}),
					JSON.stringify(cursor)
				).not.to.have.property("cursor");
			}

			expect(
				saved.normalize({uuid: UUID, cursor: {msgid: "m1", time: "5"}})?.cursor
			).to.deep.equal({msgid: "m1", time: 0});
			expect(
				saved.normalize({uuid: UUID, cursor: {msgid: "m1", time: Infinity}})?.cursor
			).to.deep.equal({msgid: "m1", time: 0});
			expect(
				saved.normalize({uuid: UUID, cursor: {msgid: "m1", time: 7}})?.cursor
			).to.deep.equal({msgid: "m1", time: 7});
		});

		it("reads a services block without bots as every role empty", function () {
			expect(saved.asServices(null)).to.equal(undefined);
			expect(saved.asServices({package: "x3"})).to.deep.equal({
				package: "x3",
				bots: {oper: "", account: "", channel: "", report: "", snoop: ""},
			});
		});

		it("keeps lastUsed, presenceMode and presenceAt only when they are what they say", function () {
			const bad = saved.normalize({
				uuid: UUID,
				lastUsed: "5",
				presenceMode: "bogus",
				presenceAt: -5,
			});
			expect(bad).not.to.have.property("lastUsed");
			expect(bad).not.to.have.property("presenceMode");
			expect(bad).not.to.have.property("presenceAt");
			expect(saved.normalize({uuid: UUID, lastUsed: Infinity})).not.to.have.property(
				"lastUsed"
			);
			expect(saved.normalize({uuid: UUID, presenceAt: 1.5})).not.to.have.property(
				"presenceAt"
			);

			const good = saved.normalize({
				uuid: UUID,
				lastUsed: 5,
				presenceMode: "dnd",
				presenceAt: 9,
			});
			expect(good?.lastUsed).to.equal(5);
			expect(good?.presenceMode).to.equal("dnd");
			expect(good?.presenceAt).to.equal(9);
			expect(saved.presenceModeOf(undefined)).to.equal("global");
		});
	});

	describe("fromForm", function () {
		it("turns every absent checkbox off, and keeps a field sent as undefined", function () {
			const existing = saved.normalize({
				uuid: UUID,
				name: "Kept",
				host: "h",
				tls: true,
				autoconnect: true,
				rememberPassword: true,
				pushEnabled: true,
				notifyEnabled: true,
			})!;
			const net = saved.fromForm({uuid: UUID, name: undefined}, existing);
			expect(net.name).to.equal("Kept");
			expect(net.tls).to.be.false;
			expect(net.autoconnect).to.be.false;
			expect(net.rememberPassword).to.be.false;
			expect(net.pushEnabled).to.be.false;
			expect(net.notifyEnabled).to.be.false;
		});

		it("a typed password replaces the stored one; a blank one keeps it", function () {
			const existing = saved.normalize({
				uuid: UUID,
				host: "h",
				sasl: "plain",
				saslPassword: "old",
			})!;
			expect(
				saved.fromForm({uuid: UUID, sasl: "plain", saslPassword: "new"}, existing)
					.saslPassword
			).to.equal("new");
			expect(
				saved.fromForm({uuid: UUID, sasl: "plain", saslPassword: ""}, existing).saslPassword
			).to.equal("old");
		});
	});

	describe("the list", function () {
		it("skips an entry that is not an object, and keeps the rest", function () {
			backend.set(saved.STORAGE_KEY, JSON.stringify([null, 5, "x", entry()]));
			expect(saved.list().map((n) => n.uuid)).to.deep.equal([UUID]);
		});

		it("orders by most recently used, then by name", function () {
			backend.set(
				saved.STORAGE_KEY,
				JSON.stringify([
					entry({uuid: "a", name: "A", lastUsed: 1}),
					entry({uuid: "c", name: "C", lastUsed: 3}),
					entry({uuid: "b", name: "B", lastUsed: 2}),
					entry({uuid: "z", name: "Z"}),
					entry({uuid: "y", name: "Y"}),
				])
			);
			expect(saved.list().map((n) => n.uuid)).to.deep.equal(["c", "b", "a", "y", "z"]);
		});

		it("refuses to save an entry without a host", function () {
			expect(() => saved.save(entry({host: ""}))).to.throw(/required/);
			expect(() => saved.save(entry({uuid: ""}))).to.throw(/required/);
			expect(backend.get(saved.STORAGE_KEY)).to.equal(null);
		});

		it("removing a network it does not hold writes nothing", function () {
			saved.save(entry());
			const sets = backend.sets;
			saved.remove("not-there");
			expect(backend.sets).to.equal(sets);
			expect(saved.list()).to.have.length(1);
		});

		it("touching or moving the cursor of a network it does not hold changes nothing", function () {
			saved.save(entry());
			const sets = backend.sets;
			expect(() => saved.touchLastUsed("not-there", 5)).not.to.throw();
			saved.setCursor("not-there", {msgid: "m", time: 1});
			expect(backend.sets).to.equal(sets);
			expect(saved.get(UUID)).not.to.have.property("cursor");
			expect(saved.get(UUID)).not.to.have.property("lastUsed");
		});

		it("finds a matching entry by host, port and nick, all three", function () {
			saved.save(entry({host: "wss://irc.example.org/ws"}));
			expect(saved.findMatching("IRC.example.org", 8443, " Alice ")?.uuid).to.equal(UUID);
			expect(saved.findMatching("other.example.org", 8443, "alice")).to.equal(undefined);
			expect(saved.findMatching("irc.example.org", 6697, "alice")).to.equal(undefined);
			expect(saved.findMatching("irc.example.org", 8443, "bob")).to.equal(undefined);
		});
	});

	describe("removing a network forgets what is kept beside it", function () {
		it("its oper preferences, its presence sync time and its notice log", async function () {
			const operprefs = await import("../../client/js/irc/operprefs");
			const presenceSync = await import("../../client/js/irc/presenceSync");
			const noticelog = await import("../../client/js/irc/noticelog");
			const removed: string[] = [];
			noticelog.useNoticeLogBackend({
				load: () => Promise.resolve(undefined),
				save: () => Promise.resolve(),
				remove(uuid) {
					removed.push(uuid);
					return Promise.resolve();
				},
			});
			operprefs.useOperPrefsBackend(backend);
			presenceSync.useStorageBackend(backend);

			try {
				backend.set(operprefs.OPER_PREFS_KEY, JSON.stringify({[UUID]: {wasOper: true}}));
				backend.set(presenceSync.PRESENCE_SYNC_KEY, JSON.stringify({[UUID]: 5, other: 6}));
				saved.save(entry());
				saved.remove(UUID);

				expect(
					JSON.parse(backend.get(operprefs.OPER_PREFS_KEY) ?? "{}")
				).not.to.have.property(UUID);
				expect(JSON.parse(backend.get(presenceSync.PRESENCE_SYNC_KEY)!)).to.deep.equal({
					other: 6,
				});
				expect(removed).to.deep.equal([UUID]);
			} finally {
				noticelog.useNoticeLogBackend(null);
				operprefs.useOperPrefsBackend(null);
				presenceSync.useStorageBackend(null);
			}
		});
	});

	describe("channel order", function () {
		it("keeps only the names of a stored order", function () {
			backend.set(
				saved.CHANNEL_ORDER_KEY,
				JSON.stringify({[UUID]: ["#a", 5, null, "#b"], x: "no"})
			);
			expect(saved.channelOrder(UUID)).to.deep.equal(["#a", "#b"]);
			expect(saved.channelOrder("x")).to.deep.equal([]);
			expect(saved.channelOrder("none")).to.deep.equal([]);
		});

		it("reads a stored null as no orders, and drops a broken store", function () {
			backend.set(saved.CHANNEL_ORDER_KEY, "null");
			expect(saved.channelOrder(UUID)).to.deep.equal([]);
			backend.set(saved.CHANNEL_ORDER_KEY, "{not json");
			expect(saved.channelOrder(UUID)).to.deep.equal([]);
			expect(backend.get(saved.CHANNEL_ORDER_KEY)).to.equal(null);
		});
	});
});
