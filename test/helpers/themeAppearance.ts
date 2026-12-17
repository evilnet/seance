import {expect} from "chai";
import {
	describeThemePairs,
	effectiveTheme,
	heldHalf,
	pairLabel,
	pairMedia,
	themeAppearance,
	themeChoices,
	themePartner,
	THEME_PAIRS,
} from "../../client/js/helpers/themeAppearance";
import {themeHref, themeNameOf} from "../../client/js/helpers/themeHref";

describe("themeAppearance", function () {
	it("pairs each light theme with its dark one, both ways", function () {
		for (const [a, b] of [
			["coffee", "creama"],
			["cobalt", "frost"],
			["princess_", "princess"],
			["morning", "day"],
			["keeki", "keekiblush"],
		]) {
			expect(themePartner(a)).to.equal(b);
			expect(themePartner(b)).to.equal(a);
		}

		expect(themePartner("ps")).to.equal(null);
	});

	it("names which half of its pair a theme is, for the Light and Dark choices", function () {
		expect(themeAppearance("coffee")).to.equal("dark");
		expect(themeAppearance("creama")).to.equal("light");
		expect(themeAppearance("ps")).to.equal(null);
	});

	it("shows the chosen theme when not following the system", function () {
		expect(effectiveTheme("coffee", false, false)).to.equal("coffee");
		expect(effectiveTheme("creama", false, true)).to.equal("creama");
	});

	it("swaps to the partner whose mode matches the system", function () {
		expect(effectiveTheme("coffee", true, true)).to.equal("coffee");
		expect(effectiveTheme("coffee", true, false)).to.equal("creama");
		expect(effectiveTheme("creama", true, true)).to.equal("coffee");
		expect(effectiveTheme("frost", true, true)).to.equal("cobalt");
		expect(effectiveTheme("princess_", true, false)).to.equal("princess");
		expect(effectiveTheme("day", true, true)).to.equal("morning");
		expect(effectiveTheme("keeki", true, false)).to.equal("keekiblush");
		expect(effectiveTheme("keekiblush", true, true)).to.equal("keeki");
	});

	it("names every pair in the settings hint, dark first", function () {
		const label = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
		expect(describeThemePairs(label)).to.equal(
			"Coffee / Creama, Cobalt / Frost, Princess, Morning / Day, and Keeki / Keekiblush"
		);
		expect(THEME_PAIRS).to.have.length(5);
	});

	it("leaves a theme without a partner alone", function () {
		expect(effectiveTheme("ps", true, false)).to.equal("ps");
		expect(effectiveTheme("gates", true, true)).to.equal("gates");
	});

	it("names a pair by both halves, dark first, or by the name they share or start with", function () {
		expect(pairLabel("Coffee", "Creama")).to.equal("Coffee / Creama");
		expect(pairLabel("Morning", "Day")).to.equal("Morning / Day");
		expect(pairLabel("Princess_", "Princess")).to.equal("Princess");
		expect(pairLabel("Keeki", "Keeki Blush")).to.equal("Keeki");
		expect(pairLabel("Day", "Daybreak")).to.equal("Day / Daybreak");
	});

	describe("both halves linked", function () {
		it("gives each half the media query of its own appearance", function () {
			expect(pairMedia("keeki")).to.equal("(prefers-color-scheme: dark)");
			expect(pairMedia("keekiblush")).to.equal("(prefers-color-scheme: light)");
			expect(pairMedia("macos")).to.equal(null);
		});

		it("keeps the half #theme holds, so a change of mode loads nothing", function () {
			// iOS 27.3: the app starts light (Blush linked), then turns dark.
			expect(heldHalf("keekiblush", "keeki", "keekiblush")).to.equal("keekiblush");
			expect(heldHalf("keeki", "keeki", "keekiblush")).to.equal("keeki");
		});

		it("links the shown half when #theme holds neither", function () {
			expect(heldHalf("coffee", "keeki", "keekiblush")).to.equal("keeki");
			expect(heldHalf(null, "keeki", "keekiblush")).to.equal("keeki");
		});

		it("reads the theme back from its href", function () {
			expect(themeNameOf(themeHref("keekiblush"))).to.equal("keekiblush");
			expect(themeNameOf("themes/princess_.css?v=abc")).to.equal("princess_");
			expect(themeNameOf("css/style.css")).to.equal(null);
			expect(themeNameOf(null)).to.equal(null);
		});
	});

	describe("the theme picker's entries", function () {
		const themes = [
			{name: "coffee", displayName: "Coffee"},
			{name: "creama", displayName: "Creama"},
			{name: "molokai", displayName: "Molokai"},
			{name: "princess", displayName: "Princess"},
			{name: "princess_", displayName: "Princess_"},
			{name: "day", displayName: "Day"},
		];

		it("lists every theme on its own when not following the system", function () {
			expect(themeChoices(themes, false, "creama")).to.deep.equal(
				themes.map((t) => ({value: t.name, label: t.displayName}))
			);
		});

		it("lists a pair once when following the system", function () {
			expect(themeChoices(themes, true, "molokai")).to.deep.equal([
				{value: "coffee", label: "Coffee / Creama"},
				{value: "molokai", label: "Molokai"},
				{value: "princess_", label: "Princess"},
				// morning is not in this build, so day stands alone.
				{value: "day", label: "Day"},
			]);
		});

		it("keeps the stored half as the pair's value, so it stays selected", function () {
			const choices = themeChoices(themes, true, "creama");
			expect(choices[0]).to.deep.equal({value: "creama", label: "Coffee / Creama"});
			expect(themeChoices(themes, true, "princess")[2].value).to.equal("princess");
		});
	});
});
