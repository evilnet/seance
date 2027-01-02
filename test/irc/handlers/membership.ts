/**
 * TOPIC / 331 / 332 / 333, QUIT, PART, NICK, TOKEN and METADATA 770
 * (client/js/irc/handlers/{topic,quit,part,nick,token,metadata}.ts): what
 * each line shows, the state it leaves and what scripts hear.
 */

import {expect} from "chai";
import sinon from "sinon";
import socket from "../../../client/js/socket";
import {scriptManager} from "../../../client/js/irc/scripting/manager";
import {MessageType, SharedMsg} from "../../../shared/types/msg";
import {batch, Harness, joined, setup, stubStorage} from "../support";

function lobbyMsgs(h: Harness): SharedMsg[] {
	return h.messages(h.client.lobby.id);
}

describe("handlers/topic.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	it("a TOPIC change is shown, kept, announced and told to scripts", function () {
		const stub = sinon.stub(scriptManager, "dispatchTopic");
		const h = setup();
		const id = joined(h);
		h.transport.lines(
			":bob!bob@host.example TOPIC #seance :new topic",
			"TOPIC #seance :by server"
		);
		expect(h.messages(id).map((m) => [m.type, m.text])).to.deep.equal([
			[MessageType.TOPIC, "new topic"],
			[MessageType.TOPIC, "by server"],
		]);
		const chan = h.client.findChannel("#seance")!;
		expect(chan.shared.topic).to.equal("by server");
		expect(h.payloads("topic")).to.deep.equal([
			{chan: id, topic: "new topic"},
			{chan: id, topic: "by server"},
		]);
		expect(stub.secondCall.args[0]).to.include({topic: "by server", nick: ""});
		expect(stub.firstCall.args[0]).to.deep.equal({
			network: h.client.name,
			networkUuid: h.client.uuid,
			channel: "#seance",
			topic: "new topic",
			nick: "bob",
		});
	});

	it("331 for a channel we are not in is shown only when asked", function () {
		const h = setup();
		joined(h);
		h.transport.line(":irc.test 331 alice #other :No topic is set");
		expect(lobbyMsgs(h)).to.deep.equal([]);
		h.client.markInfoAsked("#other");
		h.transport.line(":irc.test 331 alice #other :No topic is set");
		expect(lobbyMsgs(h).map((m) => m.text)).to.deep.equal(["No topic is set for #other."]);
	});

	it("331 clears the topic, and a 333 after it is shown", function () {
		const h = setup();
		const id = joined(h);
		h.transport.lines(
			":irc.test 332 alice #seance :hello",
			":irc.test 332 alice #seance :hello", // repeated: quiet
			":irc.test 331 alice #seance :No topic is set"
		);
		const chan = h.client.findChannel("#seance")!;
		expect(chan.shared.topic).to.equal("");
		expect(h.payloads("topic").pop()).to.deep.equal({chan: id, topic: ""});
		h.dispatch.resetHistory();
		h.transport.line(":irc.test 333 alice #seance bob!bob@host 1700000000");
		expect(h.messages(id).map((m) => m.type)).to.deep.equal([MessageType.TOPIC_SET_BY]);
	});

	it("only the asked-for 333 follows the user's tab", function () {
		const h = setup();
		const id = joined(h);
		h.client.findChannel("#seance")!.topicAsked = true;
		h.transport.lines(
			":irc.test 332 alice #seance :one",
			":irc.test 333 alice #seance bob!bob@host 1700000000",
			":irc.test 333 alice #seance bob!bob@host 1700000000",
			":irc.test 332 alice #seance :two",
			":irc.test 333 alice #seance bob!bob@host 1700000001"
		);
		const setBy = h.messages(id).filter((m) => m.type === MessageType.TOPIC_SET_BY);
		expect(setBy.map((m) => m.showInActive)).to.deep.equal([true, undefined]);
	});
});

describe("handlers/quit.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	it("is shown only in the channels the user was in, with the hostmask", function () {
		const h = setup();
		const id = joined(h);
		h.transport.lines(
			":alice!alice@host.example JOIN #other",
			":irc.test 353 alice = #other :@alice carol",
			":irc.test 366 alice #other :End of /NAMES list."
		);
		const other = h.client.findChannel("#other")!.id;
		h.dispatch.resetHistory();
		h.transport.line(":bob!b@bob.example QUIT :gone");
		expect(h.messages(id).map((m) => [m.type, m.text, m.hostmask])).to.deep.equal([
			[MessageType.QUIT, "gone", "b@bob.example"],
		]);
		expect(h.messages(other)).to.deep.equal([]);
		expect(h.client.findChannel("#seance")!.findUser("bob")).to.equal(undefined);
	});

	it("tells scripts live, with no message for an empty reason, and never a QUIT from nobody", function () {
		const stub = sinon.stub(scriptManager, "dispatchQuit");
		const h = setup();
		joined(h);
		h.transport.lines(":bob!b@bob.example QUIT :gone", ":carol!c@c.example QUIT", "QUIT :x");
		expect(stub.getCalls().map((c): unknown => c.args[0])).to.deep.equal([
			{network: h.client.name, networkUuid: h.client.uuid, nick: "bob", message: "gone"},
			{network: h.client.name, networkUuid: h.client.uuid, nick: "carol", message: undefined},
		]);
		stub.resetHistory();
		batch(h, ["@msgid=h1 :dave!d@d.example QUIT :old"]);
		expect(stub.called).to.equal(false);
	});
});

describe("handlers/part.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	it("tells scripts live, never for a PART from nobody", function () {
		const stub = sinon.stub(scriptManager, "dispatchPart");
		const h = setup();
		const id = joined(h);
		h.transport.lines(
			":bob!b@bob.example PART #seance :bye",
			":carol!c@c.example PART #seance",
			"PART #seance"
		);
		expect(stub.getCalls().map((c): unknown => c.args[0])).to.deep.equal([
			{
				network: h.client.name,
				networkUuid: h.client.uuid,
				channel: "#seance",
				nick: "bob",
				message: "bye",
				self: false,
			},
			{
				network: h.client.name,
				networkUuid: h.client.uuid,
				channel: "#seance",
				nick: "carol",
				message: undefined,
				self: false,
			},
		]);
		expect(h.messages(id)).to.have.length(2);
		stub.resetHistory();
		batch(h, ["@msgid=h1 :dave!d@d.example PART #seance"]);
		expect(stub.called).to.equal(false);
	});
});

describe("handlers/nick.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	it("someone else's change renames them where they are, and is not ours", function () {
		const h = setup();
		const id = joined(h);
		h.transport.line(":bob!b@bob.example NICK bobby");
		expect(h.client.nick).to.equal("alice");
		expect(lobbyMsgs(h)).to.deep.equal([]);
		expect(h.messages(id).map((m) => m.new_nick)).to.deep.equal(["bobby"]);
		expect(h.payloads("users")).to.deep.equal([{chan: id}]);
	});

	it("tells scripts live whether it is ours, and never a NICK from nobody", function () {
		const stub = sinon.stub(scriptManager, "dispatchNick");
		const h = setup();
		joined(h);
		h.transport.lines(
			":bob!b@bob.example NICK bobby",
			":alice!alice@host.example NICK alice2",
			"NICK nobody"
		);
		expect(stub.getCalls().map((c): unknown => c.args[0])).to.deep.equal([
			{
				network: h.client.name,
				networkUuid: h.client.uuid,
				oldNick: "bob",
				newNick: "bobby",
				self: false,
			},
			{
				network: h.client.name,
				networkUuid: h.client.uuid,
				oldNick: "alice",
				newNick: "alice2",
				self: true,
			},
		]);
		stub.resetHistory();
		batch(h, ["@msgid=h1 :carol!c@c.example NICK caroline"]);
		expect(stub.called).to.equal(false);
	});
});

describe("handlers/token.ts", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});

	it("only a TOKEN GENERATE for the service answers the request", async function () {
		const h = setup();
		joined(h);
		const p = h.client.generateToken("FILEHOST");
		h.transport.lines(
			":irc.test TOKEN NEW FILEHOST :https://up.example/filehost",
			":irc.test TOKEN GENERATE * :chunk",
			":irc.test TOKEN GENERATE",
			":irc.test TOKEN GENERATE FILEHOST :real"
		);
		expect(await p).to.equal("real");
	});
});

describe("handlers/metadata.ts 770", function () {
	beforeEach(function () {
		stubStorage();
	});

	afterEach(function () {
		sinon.restore();
		socket.removeAllListeners();
	});
});
