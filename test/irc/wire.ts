import {expect} from "chai";
import {trailingLine} from "../../client/js/irc/wire";

describe("irc/wire", function () {
	describe("trailingLine", function () {
		it("rejects CR, LF and NUL in the trailing parameter", function () {
			for (const bad of ["a\rb", "a\nb", "a\0b"]) {
				expect(() => trailingLine("PRIVMSG", ["#a", bad])).to.throw(/CR, LF or NUL/);
			}
		});
	});
});
