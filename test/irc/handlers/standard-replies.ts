/**
 * Standard replies (client/js/irc/handlers/standard-replies.ts): FAIL / WARN /
 * NOTE, which ones the user sees, how they read and where they land.
 */

import {expect} from "chai";
import sinon from "sinon";
import socket from "../../../client/js/socket";
import {MessageType, SharedMsg} from "../../../shared/types/msg";
import {Harness, joined, setup, stubStorage} from "../support";

function lobbyMsgs(h: Harness): SharedMsg[] {
	return h.messages(h.client.lobby.id);
}

describe("handlers/standard-replies.ts", function () {
	let clock: sinon.SinonFakeTimers;

	beforeEach(function () {
		stubStorage();
		clock = sinon.useFakeTimers({
			now: new Date("2026-08-25T12:00:00.000Z"),
			toFake: ["setTimeout", "clearTimeout", "Date"],
		});
	});

	afterEach(function () {
		clock.restore();
		sinon.restore();
		socket.removeAllListeners();
	});

	describe("anything else is shown raw in the lobby", function () {
		it("FAIL: command, description, context and the code, as an error shown in the active window", function () {
			const h = setup();
			joined(h);
			h.transport.line(":irc.test FAIL FOO SOME_CODE a b :Something broke");
			const [m] = lobbyMsgs(h);
			expect(m.text).to.equal("FOO: Something broke (a b) [FAIL SOME_CODE]");
			expect(m.type).to.equal(MessageType.ERROR);
			expect(m.showInActive).to.equal(true);
		});
	});

	describe("FAIL REDACT", function () {
		it("lands in the channel it names, not in the active window", function () {
			const h = setup();
			const id = joined(h);
			const before = h.client.findChannel("#seance")!.shared.unread;
			h.transport.line(
				":irc.test FAIL REDACT REDACT_FORBIDDEN #seance m1 :You may not redact that"
			);
			const [m] = h.messages(id);
			expect(m.type).to.equal(MessageType.ERROR);
			expect(m.text).to.equal(
				"Could not delete message: You are not allowed to delete that message."
			);
			expect(m.showInActive).to.equal(false);
			expect(h.client.findChannel("#seance")!.shared.unread).to.equal(before + 1);
		});
	});

	describe("FAIL BATCH MULTILINE_*", function () {});
});
