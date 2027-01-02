/**
 * PRIVMSG / NOTICE / CTCP (client/js/irc/handlers/privmsg.ts): what the user
 * sees and what goes back to the server for each kind of line.
 */

import {expect} from "chai";
import sinon from "sinon";
import socket from "../../../client/js/socket";
import {scriptManager} from "../../../client/js/irc/scripting/manager";
import {MessageType, SharedMsg} from "../../../shared/types/msg";
import {ALL_CAPS, batch, Harness, joined, setup, stubStorage} from "../support";

function lobbyMsgs(h: Harness): SharedMsg[] {
	return h.messages(h.client.lobby.id);
}

describe("handlers/privmsg.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	describe("CTCP requests", function () {
		function ctcp(h: Harness, body: string, from = ":bob!bob@host.example"): string[] {
			h.transport.line(`${from} PRIVMSG alice :${body}`);
			return h.sent();
		}

		it("answers VERSION and shows the request in the lobby", function () {
			const h = setup();
			joined(h);
			expect(ctcp(h, "\x01VERSION\x01")).to.deep.equal([
				"NOTICE bob :\x01VERSION Seance\x01",
			]);
			const shown = lobbyMsgs(h);
			expect(shown).to.have.length(1);
			expect(shown[0].type).to.equal(MessageType.CTCP_REQUEST);
			expect(shown[0].from).to.deep.equal({nick: "bob", mode: ""});
			expect(shown[0].hostmask).to.equal("bob@host.example");
			expect(shown[0].ctcpMessage).to.equal("VERSION");
			expect(shown[0].showInActive).to.equal(true);
		});

		it("answers a request whose closing \\x01 is missing", function () {
			const h = setup();
			joined(h);
			expect(ctcp(h, "\x01VERSION")).to.deep.equal(["NOTICE bob :\x01VERSION Seance\x01"]);
		});

		it("ignores the echo of our own request to someone else", function () {
			const h = setup();
			joined(h);
			expect(ctcp(h, "\x01VERSION\x01", ":alice!alice@host.example").length).to.equal(1);
			h.dispatch.resetHistory();
			h.transport.line(":alice!alice@host.example PRIVMSG bob :\x01VERSION\x01");
			expect(h.sent()).to.deep.equal([]);
			expect(lobbyMsgs(h)).to.deep.equal([]);
		});
	});

	describe("CTCP replies (NOTICE)", function () {
		it("shows the reply and sends nothing back", function () {
			const h = setup();
			joined(h);
			h.transport.line(":bob!bob@host.example NOTICE alice :\x01VERSION Foo 1.0\x01");
			expect(h.sent()).to.deep.equal([]);
			const shown = lobbyMsgs(h);
			expect(shown).to.have.length(1);
			expect(shown[0].type).to.equal(MessageType.CTCP);
			expect(shown[0].ctcpMessage).to.equal("VERSION Foo 1.0");
			expect(shown[0].showInActive).to.equal(true);
		});
	});

	it("someone else's line with our pending text does not settle our copy", function () {
		const h = setup();
		const id = joined(h);
		h.client.sendMessage("#seance", "hello");
		h.transport.line("@msgid=b1 :bob!bob@host.example PRIVMSG #seance :hello");
		expect(h.payloads("msg:settled")).to.deep.equal([]);
		expect(h.messages(id).filter((m) => m.pending)).to.have.length(1);
	});

	describe("server lines", function () {
		it("a server NOTICE to a channel lands in that channel", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(":irc.test NOTICE #seance :maintenance");
			expect(h.messages(id).map((m) => m.text)).to.deep.equal(["maintenance"]);
		});
	});

	describe("Your privileges were modified", function () {
		function opered(): Harness {
			const h = setup();
			joined(h);
			h.transport.line(":irc.test MODE alice :+o");
			h.sent();
			return h;
		}

		const asked = (lines: string[]) => lines.some((l) => /\bPRIVS\b/.test(l));

		it("the same words from a user, to a channel or worded otherwise ask nothing", async function () {
			const h = opered();
			h.transport.lines(
				":X3!x3@services.test NOTICE alice :Your privileges were modified",
				":irc.test NOTICE #seance :Your privileges were modified",
				":irc.test NOTICE alice :Your privileges were not modified"
			);
			await Promise.resolve();
			expect(asked(h.sent())).to.equal(false);
		});
	});

	describe("scripts", function () {
		it("hear a live line with its kind, never a replayed one", function () {
			const stub = sinon.stub(scriptManager, "dispatchMessage");
			const h = setup();
			joined(h, ALL_CAPS);
			h.transport.lines(
				":bob!bob@host.example PRIVMSG #seance :hi",
				":bob!bob@host.example PRIVMSG #seance :\x01ACTION waves\x01",
				":bob!bob@host.example NOTICE #seance :note"
			);
			expect(
				stub.getCalls().map((c): unknown[] => [c.args[0].type, c.args[0].text])
			).to.deep.equal([
				["message", "hi"],
				["action", "waves"],
				["notice", "note"],
			]);
			stub.resetHistory();
			batch(h, ["@msgid=old1 :bob!bob@host.example PRIVMSG #seance :old"]);
			expect(stub.called).to.equal(false);
		});
	});
});
