/**
 * Registration and informational numerics, nick fallback and the generic
 * error path (client/js/irc/handlers/numerics.ts), and the fallback for
 * anything without a handler (client/js/irc/handlers/index.ts).
 */

import {expect} from "chai";
import sinon from "sinon";
import socket from "../../../client/js/socket";
import {MessageType, SharedMsg} from "../../../shared/types/msg";
import {Harness, joined, setup, stubStorage} from "../support";

function lobbyMsgs(h: Harness): SharedMsg[] {
	return h.messages(h.client.lobby.id);
}

/** Connected with no caps, before 001. */
function opening(h: Harness): void {
	h.client.connect();
	h.transport.open();
	h.transport.line(":irc.test CAP * LS :");
	h.sent();
	h.dispatch.resetHistory();
}

describe("handlers/numerics.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	describe("001", function () {
		it("takes the nick it names and shows the rest of the line, unread", function () {
			const h = setup();
			opening(h);
			const before = h.client.lobby.shared.unread;
			h.transport.line(":irc.test 001 alice2 Welcome :to the network");
			expect(h.client.nick).to.equal("alice2");
			const shown = lobbyMsgs(h);
			expect(shown.map((m) => m.text)).to.deep.equal(["Welcome to the network"]);
			expect(h.client.lobby.shared.unread).to.equal(before + 1);
		});
	});

	describe("432 / 433", function () {
		it("in use while registering: the next nick, and an error shown in the active window", function () {
			const h = setup();
			opening(h);
			const before = h.client.lobby.shared.unread;
			h.transport.line(":irc.test 433 * alice :Taken");
			expect(h.sent()).to.deep.equal(["NICK alice_"]);
			const [m] = lobbyMsgs(h);
			expect(m.text).to.equal("alice: Taken");
			expect(m.type).to.equal(MessageType.ERROR);
			expect(m.showInActive).to.equal(true);
			expect(h.client.lobby.shared.unread).to.equal(before + 1);
		});

		it("at NICKLEN varies the end of the nick", function () {
			sinon.stub(Math, "random").returns(0.5);
			const h = setup();
			opening(h);
			h.transport.lines(
				":irc.test 001 alice :Welcome",
				":irc.test 005 alice NICKLEN=6 :are supported by this server"
			);
			h.sent();
			h.transport.line(":irc.test 433 alice alice_ :Taken");
			expect(h.sent()).to.deep.equal(["NICK al5500"]);
		});

		it("a nick refused that is not our fallback gets a generated one", function () {
			sinon.stub(Math, "random").returns(0.5);
			const h = setup();
			opening(h);
			h.transport.line(":irc.test 432 * alice :Erroneous");
			expect(h.sent()).to.deep.equal(["NICK seance5500"]);

			const g = setup();
			opening(g);
			g.transport.line(":irc.test 432 * bogus :Erroneous");
			expect(g.sent()).to.deep.equal(["NICK seance5500"]);
		});
	});

	describe("other errors", function () {
		it("one naming nobody goes to the lobby, shown in the active window and unread", function () {
			const h = setup();
			joined(h);
			const before = h.client.lobby.shared.unread;
			h.transport.line(":irc.test 421 alice FOO :Unknown command");
			const [m] = lobbyMsgs(h);
			expect(m.command).to.equal("FOO");
			expect(m.reason).to.equal("Unknown command");
			expect(m.showInActive).to.equal(true);
			expect(m).to.not.have.property("nick");
			expect(m).to.not.have.property("channel");
			expect(h.client.lobby.shared.unread).to.equal(before + 1);
		});
	});
});

describe("handlers/index.ts unhandled", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	it("shows a line without a handler in the channel it names, unread", function () {
		const h = setup();
		const id = joined(h);
		const chan = h.client.findChannel("#seance")!;
		const before = chan.shared.unread;
		h.transport.line(":irc.test 329 alice #seance 1700000000");
		h.transport.line(":irc.test FOOBAR #seance x");
		const shown = h.messages(id);
		expect(shown.map((m) => m.text)).to.include("FOOBAR #seance x");
		expect(shown.every((m) => m.type === MessageType.UNHANDLED)).to.equal(true);
		expect(chan.shared.unread).to.be.greaterThan(before);
	});
});
