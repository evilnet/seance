import {expect} from "chai";
import {isCommandInput, unindentCommand} from "../../client/js/helpers/commandInput";

describe("commandInput", function () {
	describe("unindentCommand", function () {
		it("drops the spaces and tabs in front of a command's slash", function () {
			expect(unindentCommand(" /join #seance")).to.equal("/join #seance");
			expect(unindentCommand("   /me waves")).to.equal("/me waves");
			expect(unindentCommand("\t /part")).to.equal("/part");
			expect(unindentCommand(" /away")).to.equal("/away");
			expect(unindentCommand(" /")).to.equal("/");
		});

		it("leaves everything else as typed", function () {
			for (const text of [
				"/join #seance",
				"",
				"   ",
				" hello",
				" hello /join",
				" //shrug",
				"\n/join #seance",
				"\n /join #seance",
				"/me a\n  /* b */",
			]) {
				expect(unindentCommand(text), JSON.stringify(text)).to.equal(text);
			}
		});

		it("keeps what follows the command, later lines included", function () {
			expect(unindentCommand("  /me a \n  /b")).to.equal("/me a \n  /b");
		});
	});

	describe("isCommandInput", function () {
		it("is true for a single leading slash, indented or not", function () {
			expect(isCommandInput("/join")).to.equal(true);
			expect(isCommandInput("  /join")).to.equal(true);
			expect(isCommandInput("/")).to.equal(true);
		});

		it("is false for text and for the // escape", function () {
			expect(isCommandInput("")).to.equal(false);
			expect(isCommandInput("hello /join")).to.equal(false);
			expect(isCommandInput("//shrug")).to.equal(false);
			expect(isCommandInput(" //shrug")).to.equal(false);
		});
	});
});
