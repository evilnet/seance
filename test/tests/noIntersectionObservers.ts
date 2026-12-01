import {expect} from "chai";
import fs from "fs";
import path from "path";

// While a page holds any IntersectionObserver, Chromium makes every frame with a
// transform animation a main-thread one that restyles every running animation;
// `content-visibility: auto` holds one inside the browser. Whether something is
// in view is told by helpers/inView.ts instead (docs/resources/client-features.md
// § In view without an IntersectionObserver).
describe("no IntersectionObserver in the page", function () {
	const client = path.join(process.cwd(), "client");

	function files(dir: string): string[] {
		return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
			const full = path.join(dir, entry.name);

			if (entry.isDirectory()) {
				return files(full);
			}

			return /\.(vue|ts|css)$/.test(entry.name) ? [full] : [];
		});
	}

	const found = files(client).flatMap((file) => {
		const source = fs.readFileSync(file, "utf8");
		const at = path.relative(client, file);
		return [
			...[...source.matchAll(/new\s+(?:window\.)?IntersectionObserver\b/g)].map(
				() => `${at}: new IntersectionObserver`
			),
			...[...source.matchAll(/content-visibility\s*:\s*auto/g)].map(
				() => `${at}: content-visibility: auto`
			),
		];
	});

	// Still one: translation's on-screen reading watches every row, only while
	// translation is on (off by default); its rewrite by scroll position is its own change.
	const EXEMPT = ["js/helpers/lineVisibility.ts: new IntersectionObserver"];

	it("constructs none, and no element asks the browser for one", function () {
		expect(found.filter((f) => !EXEMPT.includes(f))).to.deep.equal([]);
	});

	it("keeps no exemption that is no longer needed", function () {
		for (const f of EXEMPT) {
			expect(found, f).to.include(f);
		}
	});
});
