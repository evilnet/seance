import {expect} from "chai";
import fs from "fs";
import path from "path";

// The app's type (client/css/typefaces.css, docs/resources/themes.md
// § Typefaces). What a browser does with it is tools/scenarios/typefaces.mjs.

const root = path.resolve(__dirname, "../..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const FAMILIES = ["Neon", "Argon", "Xenon", "Radon", "Krypton"];
const VOICES = ["--font-chat", "--font-names", "--font-server", "--font-aside"];

describe("typefaces", function () {
	const css = read("client/css/typefaces.css");
	const faces = css.match(/@font-face \{[^}]+\}/g) ?? [];

	it("declares one face for each Monaspace family, its file in the tree", function () {
		expect(faces).to.have.length(FAMILIES.length);

		for (const family of FAMILIES) {
			const face = faces.find((f) => f.includes(`"Monaspace ${family}"`));
			expect(face, family).to.be.a("string");

			const file = face!.match(/url\("\.\.\/fonts\/monaspace\/([^"]+)"\)/)?.[1];
			expect(file, family).to.equal(`monaspace-${family.toLowerCase()}.woff2`);
			expect(fs.existsSync(path.join(root, "client/fonts/monaspace", file!)), file).to.be
				.true;
		}

		expect(fs.existsSync(path.join(root, "client/fonts/monaspace/OFL-Monaspace.txt"))).to.be
			.true;
	});

	it("keeps every face out of the emoji ranges", function () {
		// Monaspace draws U+26A0, U+1F512 and others in monochrome; a face
		// without this range would stand in for the system's colour emoji.
		for (const face of faces) {
			expect(face).to.include("unicode-range: U+0000-25FF, U+27C0-2BFF;");
		}
	});

	it("weighs nothing: every voice rule is inside :where()", function () {
		const rules = css.slice(css.indexOf("/* The voices."));
		const selectors = rules.match(/^[^\s/}][^{]*(?=\{)/gm) ?? [];

		expect(selectors.length).to.be.greaterThan(0);

		for (const selector of selectors) {
			expect(selector.trim(), selector).to.match(/^:where\([\s\S]*\)$/);
		}
	});

	it("turns common ligatures off after the font shorthand that would reset it", function () {
		const style = read("client/css/style.css");
		const shorthand = style.indexOf("font: 1rem var(--font-ui);");
		const ligatures = style.indexOf("font-variant-ligatures: no-common-ligatures;");

		expect(shorthand).to.be.greaterThan(-1);
		expect(ligatures).to.be.greaterThan(shorthand);
	});

	it("assigns the faces in day.css, which every theme imports", function () {
		const day = read("client/themes/day.css");

		for (const family of FAMILIES) {
			expect(day).to.include(`"Monaspace ${family}"`);
		}

		// Not in the base stylesheet: a theme with type of its own would
		// fetch a face before its stylesheet arrived.
		expect(css.slice(css.indexOf(":root {"))).not.to.include('"Monaspace');
	});

	it("a theme that names a font of its own switches every voice off", function () {
		const themes = fs
			.readdirSync(path.join(root, "client/themes"))
			.filter((file) => file.endsWith(".css") && file !== "day.css");
		const own = themes.filter((file) => {
			const theme = read(`client/themes/${file}`);
			return (
				/^\s*font-family: (?!inherit|var\()/m.test(theme) || theme.includes("--font-ui:")
			);
		});

		// zelenzy and oikarinen get theirs through the theme they import.
		const direct = own.filter((file) => !["zelenzy.css", "oikarinen.css"].includes(file));

		expect(direct.map((file) => file.replace(".css", "")).sort()).to.deep.equal([
			"bourbaki",
			"gates",
			"macos",
			"mardam",
			"panasync",
			"ps",
			"sandrof",
		]);

		for (const file of direct) {
			const theme = read(`client/themes/${file}`);

			for (const voice of VOICES) {
				expect(theme, `${file} ${voice}`).to.include(`${voice}: initial;`);
			}

			expect(theme, file).to.include("--font-code: var(--font-system-code);");
		}

		expect(read("client/themes/zelenzy.css")).to.include('@import "mardam.css"');
		expect(read("client/themes/oikarinen.css")).to.include('@import "sandrof.css"');
	});
});
