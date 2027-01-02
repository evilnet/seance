/**
 * MODE, 324 and 221 (client/js/irc/handlers/mode.ts): how a mode string
 * splits, what it does to the user list and what is shown where.
 */

import {expect} from "chai";
import sinon from "sinon";
import socket from "../../../client/js/socket";
import {parseChannelModes} from "../../../client/js/irc/handlers/mode";
import {MessageType} from "../../../shared/types/msg";
import {batch, joined, setup, stubStorage} from "../support";

describe("handlers/mode.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	describe("parseChannelModes", function () {
		it("gives each mode its parameter by CHANMODES and PREFIX, signs included", function () {
			const h = setup();
			joined(h);
			expect(
				parseChannelModes(h.client, "ov-v+mlb-lk+k", [
					"bob",
					"carol",
					"carol",
					"10",
					"*!*@x",
					"old",
					"new",
				])
			).to.deep.equal([
				{add: true, mode: "o", param: "bob"},
				{add: true, mode: "v", param: "carol"},
				{add: false, mode: "v", param: "carol"},
				{add: true, mode: "m", param: undefined},
				{add: true, mode: "l", param: "10"},
				{add: true, mode: "b", param: "*!*@x"},
				{add: false, mode: "l", param: undefined},
				{add: false, mode: "k", param: "old"},
				{add: true, mode: "k", param: "new"},
			]);
		});
	});

	describe("channel MODE", function () {
		it("shows the change with the users it names and updates their prefixes", function () {
			const h = setup();
			const id = joined(h);
			h.transport.line(":bob!bob@host.example MODE #seance +vb carol *!*@x");
			const [m] = h.messages(id);
			expect(m.type).to.equal(MessageType.MODE);
			expect(m.text).to.equal("+vb carol *!*@x");
			expect(m.users).to.deep.equal(["carol"]);
			expect(h.payloads("users")).to.deep.equal([{chan: id}]);
			expect(h.client.findChannel("#seance")!.findUser("carol")!.modes).to.deep.equal(["+"]);
		});

		it("ranks prefixes by PREFIX order", function () {
			const h = setup();
			joined(h);
			h.transport.lines(
				":bob!bob@host.example MODE #seance +v alice",
				":bob!bob@host.example MODE #seance +o alice"
			);
			expect(h.client.findChannel("#seance")!.findUser("alice")!.modes).to.deep.equal([
				"@",
				"+",
			]);
		});

		it("a change no user's prefix depends on does not touch the list", function () {
			const h = setup();
			joined(h);
			h.transport.lines(
				":bob!bob@host.example MODE #seance +nt",
				":bob!bob@host.example MODE #seance +o nobody"
			);
			expect(h.payloads("users")).to.deep.equal([]);
			// An unknown nick does not stop the changes after it.
			h.transport.line(":irc.test MODE #seance +oo nobody bob");
			expect(h.client.findChannel("#seance")!.findUser("bob")!.modes).to.deep.equal(["@"]);
		});
	});

	describe("our own user MODE", function () {
		it("from a replay is not the oper signal", function () {
			const h = setup();
			joined(h);
			batch(h, ["@msgid=h1 :irc.test MODE alice +o"]);
			expect(h.payloads("oper:state")).to.deep.equal([]);
			h.transport.line(":irc.test MODE alice :+o");
			expect(h.payloads("oper:state")).to.not.deep.equal([]);
		});
	});
});
