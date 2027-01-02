import {expect} from "chai";
import {feedRuns} from "../../client/js/helpers/followFeed";
import {
	addFollow,
	findFollow,
	follows,
	forgetNetworkFollows,
	removeFollow,
	useStorageBackend,
	type Follow,
} from "../../client/js/follows";
import type {ClientNetwork} from "../../client/js/types";
import {ChanType} from "../../shared/types/chan";
import {MessageType} from "../../shared/types/msg";

let nextId = 1;
const said = (nick: string, text: string, at: number, extra = {}) => ({
	id: nextId++,
	type: MessageType.MESSAGE,
	from: {nick},
	text,
	time: new Date(at),
	...extra,
});

function network(uuid: string, channels: Record<string, unknown[]>): ClientNetwork {
	return {
		uuid,
		serverOptions: {},
		channels: Object.entries(channels).map(([name, messages]) => ({
			name,
			type: name.startsWith("#") ? ChanType.CHANNEL : ChanType.QUERY,
			messages,
		})),
	} as unknown as ClientNetwork;
}

const channel = (net: string, name: string): Follow => ({network: net, name, type: "channel"});
const person = (net: string, name: string, account?: string): Follow => ({
	network: net,
	name,
	type: "person",
	...(account ? {account} : {}),
});
const read = (networks: ClientNetwork[], followed: Follow[], limit?: number) =>
	feedRuns(networks, followed, limit).map(
		(r) => `${r.channel.name}: ${r.messages.map((m) => m.text).join(" | ")}`
	);

describe("the Following page's lines (helpers/followFeed.ts)", function () {
	it("weaves followed channels of two networks by time, one run per stretch", function () {
		const nets = [
			network("a", {"#one": [said("x", "1", 1), said("y", "2", 2), said("x", "5", 5)]}),
			network("b", {"#two": [said("z", "3", 3)], "#loud": [said("z", "no", 4)]}),
		];

		expect(read(nets, [channel("a", "#ONE"), channel("b", "#two")])).to.deep.equal([
			"#one: 1 | 2",
			"#two: 3",
			"#one: 5",
		]);
	});

	it("takes only a followed person's lines from a channel, and their private conversation whole", function () {
		const nets = [
			network("a", {
				"#loud": [said("spam", "no", 1), said("Rubin", "yes", 2)],
				rubin: [said("me", "hi", 3), said("Rubin", "hello", 4)],
			}),
			network("b", {"#two": [said("Rubin", "another network's", 5)]}),
		];

		expect(read(nets, [person("a", "rubin")])).to.deep.equal([
			"#loud: yes",
			"rubin: hi | hello",
		]);
	});

	it("knows a person by account: under a new nick, and not someone else under the old one", function () {
		const nets = [
			network("a", {
				"#c": [
					said("Rubin|away", "mine", 1, {fromAccount: "rubin"}),
					said("Rubin", "not mine", 2, {fromAccount: "thief"}),
				],
			}),
		];

		expect(read(nets, [person("a", "Rubin", "rubin")])).to.deep.equal(["#c: mine"]);
	});

	it("leaves out joins, deleted and replaced lines, and keeps the newest", function () {
		const nets = [
			network("a", {
				"#c": [
					said("x", "old", 1),
					said("x", "gone", 2, {redacted: {}}),
					said("x", "typo", 3, {supersededBy: 99}),
					said("x", "", 4, {type: MessageType.JOIN}),
					said("x", "a", 5),
					said("x", "b", 6),
				],
			}),
		];

		expect(read(nets, [channel("a", "#c")], 2)).to.deep.equal(["#c: a | b"]);
	});
});

describe("follows (follows.ts)", function () {
	let store: Map<string, string>;

	beforeEach(function () {
		store = new Map();
		useStorageBackend({
			get: (key) => store.get(key) ?? null,
			set: (key, value) => void store.set(key, value),
			remove: (key) => void store.delete(key),
		});
	});

	afterEach(function () {
		useStorageBackend(null);
	});

	it("follows once, stops, and forgets a removed network", function () {
		addFollow(channel("a", "#c"));
		addFollow(channel("a", "#C"));
		addFollow(person("b", "Rubin", "rubin"));
		expect(JSON.parse(store.get("thelounge.follows")!)).to.have.length(2);

		expect(findFollow(person("b", "Rubin|away", "rubin"))?.name).to.equal("Rubin");
		forgetNetworkFollows("b");
		removeFollow(findFollow(channel("a", "#c"))!);
		expect(follows.value).to.deep.equal([]);
		expect(store.size).to.equal(0);
	});
});
