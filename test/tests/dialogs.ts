import {expect} from "chai";
import fs from "fs";
import path from "path";

// Every question, short form and card over the app is one shell in style.css,
// `.dialog-overlay > .dialog` (docs/resources/design-guide.md § Dialogs), and
// every full page is `.settings-modal`. Each dialog used to bring its own: in
// 2026-12 there were three backdrops, three corner radii and two families of
// buttons, and the red a dangerous button asked for had no rule at all.
describe("dialogs share one shell", function () {
	const components = path.join(process.cwd(), "client", "components");

	const exempt: Record<string, string> = {
		"InstallGuide.vue": "an illustrated walk-through with a shell of its own",
		"Mentions.vue": "a popover at its header button",
		"ReactionPicker.vue": "a popover at its message",
		"SourceLanguagePicker.vue": "a popover at its chip",
		"TranslationSheet.vue": "a popover at its header button",
	};

	function vueFiles(dir: string): string[] {
		return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
			const full = path.join(dir, entry.name);
			return entry.isDirectory() ? vueFiles(full) : entry.name.endsWith(".vue") ? [full] : [];
		});
	}

	const files = vueFiles(components).map((file) => ({
		name: path.relative(components, file).split(path.sep).join("/"),
		source: fs.readFileSync(file, "utf8"),
	}));

	const has = (html: string, name: string) =>
		new RegExp(`class="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"`).test(html);

	for (const {name, source} of files) {
		const template = source.slice(0, source.lastIndexOf("</template>"));

		if (!/role="(?:alert)?dialog"/.test(template) || exempt[name]) {
			continue;
		}

		it(`${name} is a .dialog or a .settings-modal`, function () {
			const shared =
				(has(template, "dialog") && has(template, "dialog-overlay")) ||
				has(template, "settings-modal");
			expect(shared, `${name} brings a shell of its own`).to.equal(true);
		});
	}

	it("has a rule for every button role a component uses", function () {
		const css = [
			fs.readFileSync(path.join(process.cwd(), "client/css/style.css"), "utf8"),
			...files.map(({source}) => source.split("<style").slice(1).join("")),
		].join("\n");
		const roles = new Set<string>();

		for (const {source} of files) {
			for (const [, list] of source.matchAll(/class="([^"]*)"/g)) {
				const names = list.split(/\s+/);

				if (names.includes("btn")) {
					names.filter((n) => n.startsWith("btn-")).forEach((n) => roles.add(n));
				}
			}
		}

		// Names a script finds a button by; the look is another class's.
		roles.delete("btn-alt");
		roles.delete("btn-passkey");

		expect([...roles]).to.include.members(["btn-confirm", "btn-danger", "btn-cancel"]);
		const unstyled = [...roles].filter((n) => !new RegExp(`\\.${n}\\b`).test(css));
		expect(unstyled, "button roles without a rule").to.deep.equal([]);
	});
});
