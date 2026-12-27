/**
 * The account's push subscriptions (irc/pushList.ts). The answers are
 * nefarious2's (ircd/m_webpush.c): several lines are one labeled batch, a
 * single line carries the label itself.
 */

import {expect} from "chai";
import sinon from "sinon";
import socket from "../../client/js/socket";
import {WEBPUSH_MANAGE_CAP, listPush, removePush} from "../../client/js/irc/pushList";
import {ALL_CAPS, register, setup, stubStorage, type Harness} from "./support";

const ID = "0123456789abcdef";
const OLD = "fedcba9876543210";

describe("The account's push subscriptions (webpush-manage)", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	function connected(caps = `${ALL_CAPS} labeled-response ${WEBPUSH_MANAGE_CAP}`): Harness {
		const h = setup();
		register(h, caps);
		return h;
	}

	/** The label `command` went out under, which must be the whole rest of the line. */
	function labelOf(h: Harness, command: string): string {
		const sent = h.transport.sent.at(-1) ?? "";
		const match = /^@label=(\S+) (.*)$/.exec(sent);
		expect(match?.[2]).to.equal(command);
		return match![1];
	}

	function answer(h: Harness, label: string, lines: string[]): void {
		h.transport.line(`@label=${label} :irc.test BATCH +b labeled-response`);

		for (const line of lines) {
			h.transport.line(`@batch=b :irc.test ${line}`);
		}

		h.transport.line(":irc.test BATCH -b");
	}

	it("lists them, the most recently renewed first", async function () {
		const h = connected();
		const list = listPush(h.client);

		answer(h, labelOf(h, "WEBPUSH LIST"), [
			`WEBPUSH LIST ${OLD} 1700000000 *`,
			`WEBPUSH LIST ${ID} 1790000000 https://push.example/a`,
			"WEBPUSH LIST *",
		]);

		expect(await list).to.deep.equal([
			{id: ID, renewedAt: 1790000000000, endpoint: "https://push.example/a"},
			{id: OLD, renewedAt: 1700000000000, endpoint: undefined},
		]);
	});

	it("reads a single labeled end line as an account with none", async function () {
		const h = connected();
		const list = listPush(h.client);
		h.transport.line(`@label=${labelOf(h, "WEBPUSH LIST")} :irc.test WEBPUSH LIST *`);
		expect(await list).to.deep.equal([]);
	});

	it("does not take a refusal, or a list without its end, for a list", async function () {
		const h = connected();
		const refused = listPush(h.client);
		h.transport.line(
			`@label=${labelOf(
				h,
				"WEBPUSH LIST"
			)} :irc.test FAIL WEBPUSH INTERNAL_ERROR LIST :Could not read`
		);
		expect(await refused).to.equal(undefined);

		const cut = listPush(h.client);
		answer(h, labelOf(h, "WEBPUSH LIST"), [
			`WEBPUSH LIST ${ID} 1790000000 https://push.example/a`,
		]);
		expect(await cut).to.equal(undefined);

		// The 2026-09 false alarm: a refused list is not this device's push being blocked.
		expect(h.payloads("webpush:state")).to.have.lengthOf(0);
	});

	it("removes one by its id", async function () {
		const h = connected();
		const removed = removePush(h.client, ID);
		h.transport.line(
			`@label=${labelOf(
				h,
				`WEBPUSH UNREGISTER ${ID}`
			)} :irc.test WEBPUSH UNREGISTER https://push.example/a`
		);
		expect(await removed).to.equal(true);

		const unknown = removePush(h.client, OLD);
		h.transport.line(
			`@label=${labelOf(
				h,
				`WEBPUSH UNREGISTER ${OLD}`
			)} :irc.test FAIL WEBPUSH INVALID_PARAMS UNREGISTER ${OLD} :No push subscription with that id`
		);
		expect(await unknown).to.equal(false);
	});

	it("never sends what would remove them all", async function () {
		const h = connected();
		const before = h.transport.sent.length;
		expect(await removePush(h.client, "*")).to.equal(false);
		expect(h.transport.sent).to.have.lengthOf(before);
	});

	it("asks nothing of a server that did not offer the capability", async function () {
		const h = connected(`${ALL_CAPS} labeled-response`);
		const before = h.transport.sent.length;
		expect(await listPush(h.client)).to.equal(undefined);
		expect(await removePush(h.client, ID)).to.equal(false);
		expect(h.transport.sent).to.have.lengthOf(before);
	});
});
