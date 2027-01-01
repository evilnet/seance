import {expect} from "chai";

import {oneLine, topicCommand, topicOverflow} from "../../client/js/helpers/topicEdit";

describe("helpers/topicEdit", function () {
	it("names the channel, so a topic that starts with another one stays here", function () {
		expect(topicCommand("#one", "#two is where the talk is")).to.equal(
			"/topic #one #two is where the talk is"
		);
	});

	it("takes the topic off when nothing but spaces is left", function () {
		expect(topicCommand("#one", "")).to.equal("/cleartopic");
		expect(topicCommand("#one", "  ")).to.equal("/cleartopic");
	});

	it("makes one line of a pasted several", function () {
		expect(oneLine("rules \r\n  be kind\nsearch first")).to.equal("rules be kind search first");
	});

	it("keeps the spaces someone typed", function () {
		expect(oneLine("a  b ")).to.equal("a  b ");
	});

	it("counts bytes over the server's limit, not letters", function () {
		expect(topicOverflow("#one", "abcde", 5)).to.equal(0);
		expect(topicOverflow("#one", "abcdé", 5)).to.equal(1);
	});

	it("holds to the line's own cap where the server names no limit", function () {
		expect(topicOverflow("#one", "a".repeat(300), NaN)).to.equal(0);
		expect(topicOverflow("#one", "a".repeat(600), NaN)).to.be.greaterThan(99);
	});
});
