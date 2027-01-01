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
		const styled = (role: string) => new RegExp(`\\.${role}\\b`).test(css);
		const unstyled: string[] = [];

		// A button may carry a second name a script finds it by (btn-alt,
		// btn-passkey); one of its names has to draw it.
		for (const {name, source} of files) {
			for (const [, list] of source.matchAll(/class="([^"]*)"/g)) {
				const names = list.split(/\s+/);
				const roles = names.filter((n) => n.startsWith("btn-"));

				if (names.includes("btn") && roles.length > 0 && !roles.some(styled)) {
					unstyled.push(`${name}: ${list}`);
				}
			}
		}

		expect(["btn-confirm", "btn-danger", "btn-cancel", "btn-quiet"].every(styled)).to.equal(
			true
		);
		expect(unstyled, "buttons whose role has no rule").to.deep.equal([]);
	});

	it("gives every page the one header (PageHeader.vue)", function () {
		// A card about one person or channel leads with who it is about.
		const own = ["PageHeader.vue", "Oper/InvestigateCard.vue"];
		const drawn = files
			.filter(({source}) =>
				/settings-modal-done"|class="[^"]*(settings-modal-header|browse-head)\b/.test(
					source
				)
			)
			.map(({name}) => name)
			.filter((name) => !own.includes(name));

		expect(drawn, "pages that draw a header of their own").to.deep.equal([]);
	});

	it("draws the card in one place (.card)", function () {
		// Settings.vue repeats it once, for the controls that are a card each.
		const sheets = [
			{
				name: "style.css",
				source: fs.readFileSync(path.join(process.cwd(), "client/css/style.css"), "utf8"),
			},
			...files,
		];
		const drawn = sheets.flatMap(({name, source}) =>
			[...source.matchAll(/\{[^{}]*\}/g)]
				.filter(
					([rule]) =>
						/border: 1px solid var\(--card-line\)/.test(rule) &&
						/background: var\(--card-bg\)/.test(rule)
				)
				.map(() => name)
		);

		expect(drawn).to.deep.equal(["style.css", "Windows/Settings.vue"]);
	});
});
