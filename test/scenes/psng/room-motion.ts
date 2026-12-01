import {expect} from "chai";
import {readFileSync} from "node:fs";
import {ROOM_MOTION_CSS} from "../../../client/js/scenes/psng/room-motion";
import {NG_STILL_CSS} from "../../../client/js/scenes/psng/styles";
import {DESIGN_FRAME} from "../../../client/js/scenes/ps/yurt";

// The yurt's motion stylesheet (psng/room-motion.ts, docs/projects/ps-yurt.md §8) on its text: inside
// the room only, each group out of the page without its class and in phase with it, its still drawing
// out while it moves, and only keyframes that move by transform and opacity.

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const KEYFRAMES = /@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g;
/** The sheet's rules as [selector, body], comments and @keyframes blocks out. */
const rules = [
	...strip(ROOM_MOTION_CSS)
		.replace(KEYFRAMES, "")
		.matchAll(/([^{}]+)\{([^{}]*)\}/g),
].map((m) => [m[1].trim(), m[2]] as const);
const defined = (css: string) =>
	new Set([...strip(css).matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]));
const PS_CSS = readFileSync("client/themes/ps.css", "utf8");

/** Whether some rule, under `scope`, names `.cls` and has a body matching `body`. */
const rule = (scope: string, cls: string, body: RegExp) =>
	rules.some(
		([sel, b]) =>
			sel.split(",").some((s) => s.includes(scope) && s.includes(`.${cls}`)) && body.test(b)
	);
const NONE = /display:\s*none/;
const PHASED = /animation-delay:[^;]*var\(--psng-t\)/;

describe("the yurt's motion stylesheet (psng/room-motion.ts)", function () {
	it("selects inside the room only, never the plains", function () {
		for (const [sel] of rules) {
			for (const one of sel.split(",").map((s) => s.trim())) {
				expect(one).to.match(/^#theme-scene/);
				expect(one).to.match(/\.ps-indoor|\.ps-ym-|\.ps-yt-still-/);
			}
		}
	});

	it("clouds: out of the page without psng-m-clouds, in phase with it, the still clouds out while they move", function () {
		expect(rule(":not(.psng-m-clouds)", "ps-ym-cloud", NONE), "hidden").to.equal(true);
		expect(rule(".psng-m-clouds ", "ps-ym-cloud", PHASED), "in phase").to.equal(true);
		expect(rule(".psng-m-clouds ", "ps-yt-still-clouds", NONE), "swapped").to.equal(true);
	});

	it("rests a window cloud on its path where its loop puts it, whatever the group (the red team's C1)", function () {
		expect(
			rules.some(
				([sel, b]) =>
					sel === "#theme-scene .ps-ym-cloud" &&
					/transform:\s*translateX\(calc\(\(100cqw \+ 100% \+ 0\.5rem\) \* var\(--cp\) - 100% - 0\.25rem\)\)/.test(
						b
					)
			)
		).to.equal(true);
	});

	it("places the boxes by the design frame's own scale and middle (yurt.ts DESIGN_FRAME; the red team's D2)", function () {
		const f = DESIGN_FRAME;
		const css = strip(ROOM_MOTION_CSS);
		expect(css)
			.to.contain(`calc(100cqw / ${f.width})`)
			.and.contain(`calc(100cqh / ${f.height})`);
		expect(css).to.contain(`(var(--x) - ${f.x + f.width / 2})`);
		expect(css).to.contain(`(var(--y) - ${f.y + f.height / 2})`);
	});

	it('calm: the first cloud of every window drifts, day and night, the rest hidden (the user, 2026-12-01: "the clouds are only moving in one of the windows inside. not all")', function () {
		const calmCloudRules = rules
			.filter(
				([sel, b]) =>
					sel.includes(".psng-calm") && sel.includes(".ps-ym-cloud") && NONE.test(b)
			)
			.flatMap(([sel]) => sel.split(",").map((one) => one.trim()))
			.filter((one) => one.includes(".psng-calm") && one.includes(".ps-ym-cloud"));
		expect(calmCloudRules, "only those beyond each window's first").to.deep.equal([
			"#theme-scene.psng.psng-calm .ps-ym-cloud ~ .ps-ym-cloud",
		]);
		expect(ROOM_MOTION_CSS, "no window singled out").to.not.contain('data-pane="back"');
		expect(ROOM_MOTION_CSS, "not the stove's fire").to.not.contain("ps-ym-burn");
		expect(ROOM_MOTION_CSS, "nor the stars").to.not.contain(".ps-ym-stars:not(.ps-off) ~");
		expect(ROOM_MOTION_CSS, "nothing paused or stopped in place").to.not.match(
			/animation:\s*none/
		);
		// While the clouds move no window's still clouds show, calm or not.
		expect(rule(".psng-m-clouds ", "ps-yt-still-clouds", NONE), "the swap").to.equal(true);
		expect(
			rules.some(
				([sel, b]) =>
					sel.includes(".psng-calm") &&
					sel.includes("ps-yt-still") &&
					/display:\s*inline/.test(b)
			),
			"calm brings no still cloud back beside a moving one"
		).to.equal(false);
	});

	describe('calm: rain and snow fall in the windows, a little (the user, 2026-12-01: "let rain and snow fall in the windows in calm")', function () {
		const calmRules = rules.filter(([sel]) => sel.includes(".psng-calm"));
		const at = (part: string, body: RegExp) =>
			calmRules.some(([sel, b]) => sel.includes(part) && body.test(b));

		it("runs the plains' own fall in the windows, over NG's still, with its phase", function () {
			expect(
				at(
					".ps-ym-pane .psng-rain-tile",
					/animation:\s*psng-rain-fall var\(--rd\) linear infinite !important/
				),
				"the rain's sheets"
			).to.equal(true);
			expect(
				at(
					".ps-ym-pane .psng-rain-tile",
					/animation-delay:[^;]*var\(--psng-t\)[^;]*!important/
				),
				"in phase"
			).to.equal(true);
			expect(
				at(
					".ps-ym-pane .ps-snow i",
					/animation:\s*ps-flake var\(--fd\) linear infinite !important/
				),
				"the flakes"
			).to.equal(true);
			expect(
				at(
					".ps-ym-pane .ps-snow i",
					/animation-delay:[^;]*var\(--fdl\)[^;]*var\(--psng-t\)[^;]*!important/
				),
				"in phase"
			).to.equal(true);
			expect(at(".ps-ym-pane .ps-rain", /display:\s*block/), "the rain shown").to.equal(true);
			expect(at(".ps-ym-pane .ps-snow", /display:\s*block/), "the snow shown").to.equal(true);
		});

		it("lets a little fall: one rain sheet and twelve flakes a window; their still drawing goes", function () {
			expect(
				at(".ps-ym-pane .psng-rain-sheet ~ .psng-rain-sheet", NONE),
				"one sheet"
			).to.equal(true);
			expect(at(".ps-ym-pane .ps-snow i:nth-child(n + 13)", NONE), "twelve flakes").to.equal(
				true
			);
			expect(at(".ps-yt-still-weather", NONE), "the still rain and flakes").to.equal(true);
		});

		it("only in the windows, never outdoors, and never while frozen; no lightning", function () {
			const weatherSels = rules
				.flatMap(([sel]) => sel.split(",").map((one) => one.trim()))
				.filter((one) => /psng-rain|ps-rain|ps-snow|ps-flash/.test(one));
			expect(weatherSels).to.not.be.empty;
			weatherSels.forEach((one) => expect(one, "in a window").to.contain(".ps-ym-pane"));
			calmRules
				.filter(([, b]) => /!important/.test(b))
				.forEach(([sel]) => expect(sel, "not frozen").to.contain(":not(.psng-frozen)"));
			expect(ROOM_MOTION_CSS, "no flash").to.not.contain("ps-flash");
		});
	});

	it("draws a window cloud as blobs, as the plains' are, not an svg each (cheaper to move)", function () {
		expect(ROOM_MOTION_CSS).to.not.contain(".ps-ym-cloud > svg");
		expect(rule("", "ps-ym-cloud", /aspect-ratio/), "its box").to.equal(true);
		expect(
			rules.some(
				([sel, b]) => sel.includes(".ps-ym-cloud > i") && /border-radius:\s*50%/.test(b)
			),
			"its blobs"
		).to.equal(true);
	});

	it("stars: out of the page without psng-m-stars, each twinkle in phase with it", function () {
		expect(rule(":not(.psng-m-stars)", "ps-ym-stars", NONE), "hidden").to.equal(true);
		expect(rule(".psng-m-stars ", "ps-ym-tw", PHASED), "in phase").to.equal(true);
	});

	it("weather: the still streaks and flakes out while the weather moves (the moving weather is NG's own rules)", function () {
		expect(rule(".psng-m-weather ", "ps-yt-still-weather", NONE)).to.equal(true);
	});

	it("hearth: the stove's glow flickers with psng-m-hearth, in phase; the fire out of the page without it; the still fire out while it moves; the lamp is electric, no flame (2026-11-30)", function () {
		expect(rule(":not(.psng-m-hearth)", "ps-ym-fire", NONE), "the fire hidden").to.equal(true);
		expect(rule(":not(.psng-m-hearth)", "ps-ym-lamp", NONE), "no lamp flame to hide").to.equal(
			false
		);

		for (const c of ["ps-ym-fireglow"]) {
			expect(rule(".psng-m-hearth ", c, PHASED), c).to.equal(true);
		}

		expect(rule(".psng-m-hearth ", "ps-yt-still-hearth", NONE), "swapped").to.equal(true);
	});

	it("hearth: every pose of the fire flows on psng-yt-flow at its layer's beat, in phase, the same at full and in calm (the user, 2026-11-21)", function () {
		expect(
			rule(
				".psng-m-hearth ",
				"ps-ym-fpose",
				/animation:\s*psng-yt-flow var\(--fb\) ease-in-out infinite/
			),
			"the flow"
		).to.equal(true);
		expect(
			rule(
				".psng-m-hearth ",
				"ps-ym-fpose",
				/animation-delay:\s*calc\(var\(--fb\) \* var\(--fk\) \/ -6 - var\(--psng-t\)\)/
			),
			"each pose a sixth of its beat on, in phase"
		).to.equal(true);
		const beats = Object.fromEntries(
			["outer", "mid", "inner"].map((l) => [
				l,
				(rules.find(([sel]) => sel === `#theme-scene .ps-ym-fl-${l}`)?.[1] ?? "").match(
					/--fb:\s*([0-9.]+s)/
				)?.[1],
			])
		);
		// Quick as real fire flickers (the user, 2026-11-22: "would look better if it cycled faster").
		expect(beats).to.deep.equal({outer: "1.8s", mid: "1.35s", inner: "1s"});

		for (const [c, beat] of [
			["ps-ym-hotcore", /animation:\s*psng-yt-flick-b 0\.8s /],
			["ps-ym-fback", /animation:\s*psng-yt-flick 1\.2s /],
			["ps-ym-fembers", /animation:\s*psng-yt-embers 2s /],
		] as const) {
			expect(rule(".psng-m-hearth ", c, PHASED), `${c} in phase`).to.equal(true);
			expect(rule(".psng-m-hearth ", c, beat), `${c} on its quicker beat`).to.equal(true);
		}

		// Nothing in the fire is scoped by the tier: calm shows the same fire.
		expect(
			rules.some(
				([sel]) =>
					/psng-calm/.test(sel) && /ps-ym-(fpose|hotcore|fback|fembers|fl)/.test(sel)
			)
		).to.equal(false);
	});

	it("moves nothing in the fire by transform: its keyframes fade only (the cheap path, §11.3)", function () {
		const css = strip(ROOM_MOTION_CSS);
		const names = rules
			.filter(([sel]) => /ps-ym-(fpose|hotcore|fback|fembers)/.test(sel))
			.flatMap(([, b]) => [...b.matchAll(/animation:\s*([\w-]+)/g)].map((m) => m[1]));
		expect(names).to.include.members(["psng-yt-flow", "psng-yt-embers"]);

		for (const name of new Set(names)) {
			const block =
				new RegExp(`@keyframes ${name}\\s*\\{((?:[^{}]*\\{[^{}]*\\})*[^{}]*)\\}`).exec(
					css
				)?.[1] ?? "";
			expect(block, name)
				.to.match(/opacity/)
				.and.not.match(/transform/);
			[...block.matchAll(/opacity:\s*([0-9.]+)/g)]
				.map((m) => Number(m[1]))
				.forEach((v) => expect(v, name).to.be.above(0).and.below(1));
		}
	});

	it("blends the mid and inner flames and the core as light over the outer flame", function () {
		for (const c of ["ps-ym-fl-mid", "ps-ym-fl-inner", "ps-ym-hotcore"]) {
			expect(rule("", c, /mix-blend-mode:\s*screen/), c).to.equal(true);
		}
	});

	it("the fire's strength and size follow the burn (§16)", function () {
		expect(rule("", "ps-ym-fire", /opacity:\s*var\(--ps-in-burn\)/), "strength").to.equal(true);
		expect(rule("", "ps-ym-fire", /overflow:\s*hidden/), "kept in the door").to.equal(true);
		expect(rule("", "ps-ym-flames", /transform:[^;]*var\(--ps-in-burn\)/), "size").to.equal(
			true
		);
		expect(rule("", "ps-ym-flames", /transform-origin:\s*50% 100%/), "from the coals").to.equal(
			true
		);
	});

	it("steam: out of the page without psng-m-steam, rising in phase with it; the still steam out while it moves", function () {
		expect(rule(":not(.psng-m-steam)", "ps-ym-steam", NONE), "hidden").to.equal(true);
		expect(rule(".psng-m-steam ", "ps-ym-steam", PHASED), "in phase").to.equal(true);
		expect(rule(".psng-m-steam ", "ps-yt-still-steam", NONE), "swapped").to.equal(true);
	});

	it("the mockup's two flickers move by opacity alone, never at exactly 1 or 0", function () {
		for (const name of ["psng-yt-flick", "psng-yt-flick-b"]) {
			const block = new RegExp(
				`@keyframes ${name}\\s*\\{((?:[^{}]*\\{[^{}]*\\})*[^{}]*)\\}`
			).exec(strip(ROOM_MOTION_CSS));
			expect(block, name).to.not.equal(null);
			const values = [...(block?.[1] ?? "").matchAll(/opacity:\s*([0-9.]+)/g)].map((m) =>
				Number(m[1])
			);
			expect(values.length, name).to.be.greaterThan(3);
			values.forEach((v) => expect(v, name).to.be.above(0).and.below(1));
			expect(block?.[1], name).to.not.match(/transform/);
		}
	});

	it("names only keyframes that exist, and defines only ones that move by transform and opacity", function () {
		const known = new Set([
			...defined(PS_CSS),
			...defined(NG_STILL_CSS),
			...defined(ROOM_MOTION_CSS),
		]);

		for (const m of strip(ROOM_MOTION_CSS).matchAll(/animation:\s*([\w-]+)/g)) {
			expect(known.has(m[1]), m[1]).to.equal(true);
		}

		for (const m of strip(ROOM_MOTION_CSS).matchAll(KEYFRAMES)) {
			for (const p of m[2].matchAll(/([\w-]+)\s*:/g)) {
				expect(["transform", "opacity"], `${m[1]}: ${p[1]}`).to.include(p[1]);
			}
		}
	});

	it("is exempt from NG's catch-all still: every class it animates is in that rule's :not() list", function () {
		const list = (/#theme-scene\.psng \*:not\(([^)]*)\)/.exec(NG_STILL_CSS) ?? ["", ""])[1]
			.split(",")
			.map((x) => x.trim());
		const animated = rules
			.filter(([, body]) => /animation:/.test(body))
			.flatMap(([sel]) =>
				sel.split(",").map((x) =>
					x
						.trim()
						.replace(
							/^#theme-scene\.psng\.psng-m-[a-z]+(:not\([^)]*\)|\.psng-calm)? /,
							""
						)
						// Calm's fall in the windows (2026-12-01): the element after its window.
						.replace(
							/^#theme-scene\.psng\.psng-calm:not\(\.psng-frozen\) \.ps-ym-pane /,
							""
						)
				)
			);
		expect(animated).to.not.be.empty;

		// A compound like .ps-ym-tongue.ps-ym-t1 is exempt through any one of its classes.
		const exempt = (a: string) =>
			list.includes(a) ||
			(/^(\.[\w-]+)+$/.test(a) &&
				a
					.split(".")
					.filter(Boolean)
					.some((c) => list.includes(`.${c}`)));

		for (const a of animated) {
			expect(exempt(a), a).to.equal(true);
		}
	});

	it("no transition, no media query, no glass", function () {
		const css = strip(ROOM_MOTION_CSS);
		expect(css).to.not.match(/transition/);
		expect(css).to.not.match(/@media/);
		expect(css).to.not.match(/backdrop-filter/);
	});
});
