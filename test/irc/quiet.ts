import {expect} from "chai";
import type {IrcClient} from "../../client/js/irc/client";
import {parseLine} from "../../client/js/irc/message";
import {dropQuietLine, quietLabel, sendQuiet} from "../../client/js/irc/quiet";

/** Just what quiet.ts reads of a client. */
function stub(labeled = true): IrcClient & {sent: string[]} {
	const sent: string[] = [];
	return {
		sent,
		caps: {hasCapability: (name: string) => labeled && name === "labeled-response"},
		isSelf: (nick: string) => nick.toLowerCase() === "alice",
		casefold: (name: string) => name.toLowerCase(),
		send(text: string) {
			sent.push(text);
			return true;
		},
	} as unknown as IrcClient & {sent: string[]};
}

function line(raw: string) {
	return parseLine(raw)!;
}

describe("irc/quiet", function () {
	it("labels what it sends and drops that line's echo and ACK", function () {
		const client = stub();

		sendQuiet(client, "PRIVMSG O3 :whois bob");
		sendQuiet(client, "PRIVMSG O3 :whois carol");
		expect(client.sent).to.deep.equal([
			"@label=svc1 PRIVMSG O3 :whois bob",
			"@label=svc2 PRIVMSG O3 :whois carol",
		]);
		const [first, second] = ["svc1", "svc2"];

		expect(
			dropQuietLine(client, line(`@label=${first} :alice!a@h PRIVMSG O3 :whois bob`))
		).to.equal(true);
		expect(dropQuietLine(client, line(`@label=${second} :irc.test ACK`))).to.equal(true);
		// Each label answers once.
		expect(dropQuietLine(client, line(`@label=${second} :irc.test ACK`))).to.equal(false);
	});

	it("drops our own NOTICE echo but not somebody else's line carrying the label", function () {
		const client = stub();
		const a = quietLabel(client)!;
		const b = quietLabel(client)!;

		expect(dropQuietLine(client, line(`@label=${a} :alice!a@h NOTICE O3 :x`))).to.equal(true);
		expect(dropQuietLine(client, line(`@label=${b} :bob!b@h PRIVMSG alice :x`))).to.equal(
			false
		);
	});
});
