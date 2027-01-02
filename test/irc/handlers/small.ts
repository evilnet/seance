/**
 * The smaller handlers (client/js/irc/handlers/): PERSISTENCE, ERROR, KILL,
 * INVITE, CHGHOST, ACCOUNT/SETNAME, WEBPUSH, SASL numerics outside an
 * exchange, ban/invite lists, NAMES, TAGMSG, REDACT, LIST and BATCH.
 */

import {expect} from "chai";
import sinon from "sinon";
import socket from "../../../client/js/socket";
import {MessageType, SharedMsg} from "../../../shared/types/msg";
import {Harness, joined, setup, stubStorage} from "../support";

function lobbyMsgs(h: Harness): SharedMsg[] {
	return h.messages(h.client.lobby.id);
}

function lobbyTexts(h: Harness): string[] {
	return lobbyMsgs(h).map((m) => m.text);
}

describe("handlers (small)", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	describe("ERROR", function () {
		it("is shown as an error, unread, unless we are quitting", function () {
			const h = setup();
			joined(h);
			const before = h.client.lobby.shared.unread;
			h.transport.line("ERROR :Closing Link: alice (Ping timeout)");
			const [m] = lobbyMsgs(h);
			expect(m.type).to.equal(MessageType.ERROR);
			expect(m.text).to.equal("Closing Link: alice (Ping timeout)");
			expect(h.client.lobby.shared.unread).to.equal(before + 1);

			const g = setup();
			joined(g);
			g.client.disconnect();
			g.dispatch.resetHistory();
			g.transport.line("ERROR :Closing Link: alice (Quit)");
			expect(lobbyMsgs(g).filter((x) => x.type === MessageType.ERROR)).to.deep.equal([]);
		});
	});

	it("KILL is still shown", function () {
		const h = setup();
		joined(h);
		h.transport.line(":oper!o@o.example KILL alice :Bye");
		expect(lobbyMsgs(h).map((m) => m.type)).to.deep.equal([MessageType.UNHANDLED]);
	});

	it("INVITE is an invite, not an unhandled line", function () {
		const h = setup();
		joined(h);
		h.transport.line(":bob!b@bob.example INVITE alice #secret");
		const [m] = lobbyMsgs(h);
		expect(m.type).to.equal(MessageType.INVITE);
		expect(m.invitedYou).to.equal(true);
	});

	it("CHGHOST is shown where the user is", function () {
		const h = setup();
		const id = joined(h);
		h.transport.line(":bob!b@old.example CHGHOST b new.example");
		expect(h.messages(id).map((m) => [m.type, m.new_ident, m.new_host, m.self])).to.deep.equal([
			[MessageType.CHGHOST, "", "new.example", false],
		]);
		expect(lobbyMsgs(h)).to.deep.equal([]);
	});

	describe("SASL numerics with no exchange running", function () {
		it("900 records the account and is shown", function () {
			const h = setup();
			joined(h);
			h.transport.line(
				":irc.test 900 alice alice!a@host.example acct :You are now logged in as acct"
			);
			expect(h.client.account).to.equal("acct");
			expect(lobbyTexts(h)).to.deep.equal(["You are now logged in as acct"]);
		});

		it("903 is plain, a failure is an error with its prefix", function () {
			const h = setup();
			joined(h);
			h.transport.lines(
				":irc.test 903 alice :SASL authentication successful",
				":irc.test 906 alice :SASL authentication aborted"
			);
			expect(lobbyMsgs(h).map((m) => [m.type, m.text])).to.deep.equal([
				[undefined, "SASL authentication successful"],
				[MessageType.ERROR, "SASL: SASL authentication aborted"],
			]);
		});
	});

	describe("NAMES", function () {
		it("ranks prefixes and skips a token that is all prefix", function () {
			const h = setup();
			joined(h);
			h.transport.lines(
				":irc.test 353 alice = #seance :+@dave @ erin",
				":irc.test 366 alice #seance :End of /NAMES list."
			);
			const chan = h.client.findChannel("#seance")!;
			expect(chan.findUser("dave")!.modes).to.deep.equal(["@", "+"]);
			expect(chan.findUser("")).to.equal(undefined);
			expect(chan.findUser("erin")).to.not.equal(undefined);
		});
	});

	describe("REDACT", function () {
		it("drops the message from the inbox by the conversation's own name, loaded or not", function () {
			const h = setup();
			joined(h);
			h.transport.lines(
				":bob!b@bob.example REDACT #SEANCE m1",
				":bob!b@bob.example REDACT #nowhere m2",
				"REDACT #seance m3",
				":bob!b@bob.example REDACT #seance"
			);
			expect(h.payloads("inbox:drop")).to.deep.equal([
				{network: h.client.uuid, target: "#seance", msgid: "m1"},
				{network: h.client.uuid, target: "#nowhere", msgid: "m2"},
				{network: h.client.uuid, target: "#seance", msgid: "m3"},
			]);
		});
	});
});
