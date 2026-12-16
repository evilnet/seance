import {expect} from "chai";
import {reactive} from "vue";
import {viewFor} from "../../client/js/avatars/view";
import type {TypedStore} from "../../client/js/store";
import {
	bindNetwork,
	clearAvatars,
	noteAccount,
	setAvatarValue,
} from "../../client/js/avatars/registry";

describe("a channel's avatar from its LIST row (avatars/view.ts value)", function () {
	const uuid = "list-view-net";
	const store = () =>
		({
			state: reactive({
				networks: [{uuid, serverOptions: {}}],
				branding: {},
				settings: {avatarLoad: "trusted"},
			}),
		} as unknown as TypedStore);

	beforeEach(function () {
		bindNetwork(uuid, (s) => s.toLowerCase());
		clearAvatars(uuid);
	});

	it("a row without the tag draws the initial, not a value the registry kept", function () {
		setAvatarValue(uuid, "#art", "https://old.example/a.png");

		expect(viewFor(store(), {uuid, nick: "#art", value: ""}).kind).to.equal("none");
	});

	it("never takes a person's trust, and refuses what any avatar would", function () {
		noteAccount(uuid, "art", "art");

		expect(
			viewFor(store(), {uuid, nick: "#art", value: "https://x.example/a.png"}).kind
		).to.equal("veiled");
		expect(viewFor(store(), {uuid, nick: "#a", value: "http://x.example/a.png"}).kind).to.equal(
			"none"
		);
	});
});
