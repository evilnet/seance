import {expect} from "chai";
import sinon from "sinon";
import {momentAt} from "../../../client/js/scenes/ps/engine";
import {moonShape, sceneClasses} from "../../../client/js/scenes/ps/markup";
import {indoorTints} from "../../../client/js/scenes/ps/glass";
import {roofColourAt} from "../../../client/js/scenes/ps/indoor";
import {paletteAt} from "../../../client/js/scenes/ps/palette";
import {mount, RELEASE_MS} from "../../../client/js/scenes/psng/scene";
import {NG_STILL_CSS} from "../../../client/js/scenes/psng/styles";
import type {SceneHandle, SceneHostState} from "../../../client/js/themeScene";
import {followSystemAccessibility} from "../../../client/js/helpers/systemAccessibility";
import {GROUPS} from "../../../client/js/scenes/psng/groups";
import {
	FakeElement,
	FakeMutationObserver,
	FakeSvg,
	installPage,
	routeReducedMotion,
	setReducedMotion,
	type Page,
} from "../standin";

// The NG still scene's mount() (psng/scene.ts) on the shared stand-in page (test/scenes/standin.ts).

const SMIL = "animate, animateMotion, animateTransform, set";
const THEME_COLOR = "#3f8fe6";

/** Run `fn` with the stand-in's globals installed and sinon's clock at `at`; both removed after. */
function withPage(at: Date, fn: (page: Page, clock: sinon.SinonFakeTimers) => void) {
	const page = installPage();
	const clock = sinon.useFakeTimers({now: at.getTime()});

	try {
		fn(page, clock);
	} finally {
		clock.restore();
		page.restore();
	}
}

const state = (over: Partial<SceneHostState> = {}): SceneHostState => ({
	visible: true,
	attended: true,
	view: "channel",
	motion: "auto",
	phone: false,
	lowPower: false,
	...over,
});

const mountOn = (page: Page, over: Partial<SceneHostState> = {}): SceneHandle =>
	mount(page.root as unknown as HTMLElement, state(over));

/** An element for each selector, found by the scene's querySelectorAll. */
function plant(page: Page, ...selectors: string[]): Record<string, FakeElement> {
	const out: Record<string, FakeElement> = {};

	for (const selector of selectors) {
		const el = new FakeElement(selector);
		page.root.lists.set(selector, () => [el]);
		out[selector] = el;
	}

	return out;
}

/** What a scene has published, read off the stand-in page. */
function published(page: Page, meta: {content: string}) {
	return {
		htmlData: {...page.html.dataset},
		htmlStyle: Object.fromEntries(page.html.style.props),
		htmlClasses: [...page.html.classList.names].sort(),
		rootWeather: page.root.dataset.weather,
		rootSeason: page.root.dataset.season,
		// --psng-t is NG's own clock for its animations' phase, not something it publishes.
		rootStyle: Object.fromEntries([...page.root.style.props].filter(([n]) => n !== "--psng-t")),
		moon: Object.fromEntries(page.root.querySelector(".ps-m-ell").attrs),
		meta: meta.content,
	};
}

describe("ps NG scene: mount (psng/scene.ts, on a stand-in page)", function () {
	it("no animation and no SMIL: every SMIL element removed, every svg paused", function () {
		withPage(new Date(2026, 5, 21, 12, 0), (page) => {
			const smil = [new FakeElement("animate"), new FakeElement("animateTransform")];
			const removed = smil.map((el) => sinon.spy(el, "remove"));
			page.root.lists.set(SMIL, () => smil);
			const svgs = [new FakeSvg(), new FakeSvg()];
			page.root.lists.set("svg", () => svgs as unknown as FakeElement[]);
			const scene = mountOn(page);
			expect(removed.map((r) => r.called)).to.deep.equal([true, true]);
			expect(svgs.map((s) => s.paused)).to.deep.equal([true, true]);
			expect(page.root.classList.contains("psng")).to.equal(true);
			expect(page.doc.adoptedStyleSheets.map((s) => s.text)).to.deep.equal([NG_STILL_CSS]);
			scene.destroy();
		});
	});

	it("the still stylesheet holds the still rules and lifts the heat haze's filter", function () {
		expect(NG_STILL_CSS).to.contain("#theme-scene.psng * {\n\ttransition: none !important;");
		expect(NG_STILL_CSS).to.match(
			/#theme-scene\.psng \*:not\([^{]+\{\s*animation: none !important;/
		);
		expect(NG_STILL_CSS).to.contain("var(--cp)");
		expect(NG_STILL_CSS).to.match(/#theme-scene\.psng \.ps-ground \{\s*filter: none;?\s*\}/);
		expect(NG_STILL_CSS).to.not.match(/backdrop-filter|#sidebar|#form|\.header|\.userlist/);
	});

	it("gates without fades: at noon the stars and fireflies out, at 23:00 the sun", function () {
		withPage(new Date(2026, 5, 21, 12, 0), (page, clock) => {
			const el = plant(page, ".ps-stars", ".ps-fireflies", ".ps-sun");
			const scene = mountOn(page);
			expect(el[".ps-stars"].classList.contains("ps-off")).to.equal(true);
			expect(el[".ps-fireflies"].classList.contains("ps-off")).to.equal(true);
			expect(el[".ps-sun"].classList.contains("ps-off")).to.equal(false);
			expect(clock.countTimers(), "the minute's tick alone").to.equal(1);
			scene.destroy();
		});

		withPage(new Date(2026, 5, 21, 23, 0), (page, clock) => {
			const el = plant(page, ".ps-stars", ".ps-fireflies", ".ps-sun");
			const scene = mountOn(page);
			expect(el[".ps-sun"].classList.contains("ps-off")).to.equal(true);
			expect(el[".ps-stars"].classList.contains("ps-off")).to.equal(false);
			expect(el[".ps-fireflies"].classList.contains("ps-off")).to.equal(false);
			expect(clock.countTimers(), "the minute's tick alone").to.equal(1);
			scene.destroy();
		});
	});

	it("never hot: no ps-hot on a hot midday", function () {
		const at = new Date(2026, 5, 22, 13, 0);
		const m = momentAt(at);
		expect(sceneClasses(m, paletteAt(m))["ps-hot"], "classic would be hot").to.equal(true);
		withPage(at, (page) => {
			const scene = mountOn(page);
			expect(page.root.classList.contains("ps-hot")).to.equal(false);
			scene.destroy();
		});
	});

	it("the birds: each bird's and lark's place a pose stack, the buzzard in boxes, no SMIL in their layers", function () {
		withPage(new Date(2026, 2, 5, 21, 0), (page) => {
			const scene = mountOn(page);
			const birds = /<div class="ps-skeins">[\s\S]*<div class="ps-veil"/.exec(
				page.root.markup
			)?.[0];
			expect(birds, "the bird layers in the markup").to.be.a("string");
			expect(birds).to.not.match(/<animate|<set/);
			expect(
				birds!.match(/<span class="ps-bird"[^>]*><div class="psng-pose psng-pose-0"/g)
			).to.have.length(38);
			expect(
				birds!.match(
					/<div class="ps-lark-bird"><div class="psng-lark-fl"><div class="psng-pose psng-pose-0"/g
				)
			).to.have.length(3);
			expect(birds).to.contain('class="psng-buzz-orbit"');
			scene.destroy();
		});
	});

	describe("the weather layer", function () {
		/** The weather and overcast layers, planted so the test holds what the scene writes. */
		const layers = (page: Page) => {
			const weather = new FakeElement(".ps-weather");
			const overcast = new FakeElement(".ps-overcast");
			page.root.planted.set(".ps-weather", weather);
			page.root.planted.set(".ps-overcast", overcast);
			return {weather, overcast};
		};

		it("a rain day: classic's layers with the rain in tiles, no haze, no SMIL", function () {
			const at = new Date(2026, 9, 19, 12, 0);
			expect(momentAt(at).weather).to.equal("rain");
			withPage(at, (page) => {
				const {weather} = layers(page);
				const smil = new FakeElement("animate");
				const removed = sinon.spy(smil, "remove");
				weather.lists.set(SMIL, () => [smil]);
				const scene = mountOn(page);
				expect(weather.markup).to.contain('<div class="ps-rain">');
				expect(weather.markup.match(/class="psng-rain-tile"/g)).to.have.length(6);
				expect(weather.markup).to.contain('<div class="ps-seeds">');
				expect(weather.markup).to.not.match(/ps-heat|<animate|<set/);
				expect(removed.called, "SMIL stripped from the layer").to.equal(true);
				scene.destroy();
			});
		});

		it("a hot day: the heat band, never the haze", function () {
			const at = new Date(2026, 5, 22, 13, 0);
			expect(momentAt(at).weather).to.equal("heat");
			withPage(at, (page) => {
				const {weather} = layers(page);
				const scene = mountOn(page);
				expect(weather.markup).to.contain('<div class="ps-heatband"></div>');
				expect(weather.markup).to.not.match(/ps-heat-haze|ps-heat"|feTurbulence/);
				scene.destroy();
			});
		});

		it("rain into a clear day at local midnight: the rain gone in the tick that rebuilds the overcast", function () {
			const at = new Date(2026, 2, 29, 23, 58, 30);
			expect(momentAt(at).weather).to.equal("rain");
			expect(momentAt(new Date(2026, 2, 30, 0, 1)).weather).to.equal("clear");
			withPage(at, (page, clock) => {
				const {weather, overcast} = layers(page);
				const scene = mountOn(page);
				expect(weather.markup).to.contain("psng-rain-tile");
				const rebuilt = sinon.spy(overcast, "replaceChildren");
				clock.tick(60000);
				expect(weather.markup, "23:59 still rain").to.contain("psng-rain-tile");
				clock.tick(60000);
				expect(rebuilt.callCount, "the overcast rebuilt at 00:00").to.equal(1);
				expect(weather.markup, "and the rain gone with it").to.equal("");
				scene.destroy();
			});
		});
	});

	// Captured from NG when classic was deleted (2026-10-17), where it matched
	// classic exactly. The moon is read from the engine, not pinned: everything
	// else runs on the local clock, so this local noon publishes the same in
	// every zone, while the phase is the absolute instant's (engine.ts
	// moonPhase on epochDays) and local noon that day is 16:00Z where this was
	// captured, 19:00Z on the Pacific coast and 12:00Z under TZ=UTC, each a
	// different rx. The phase itself is held to true full and new moons in
	// test/scenes/ps/engine.ts, the shape rule in test/scenes/ps/scene.ts.
	it("publishes the noon of 21 June 2026", function () {
		const at = new Date(2026, 5, 21, 12, 0);
		const lit = moonShape(momentAt(at).phase);
		withPage(at, (page) => {
			const meta = page.plantMeta(THEME_COLOR);
			const scene = mountOn(page);
			expect(published(page, meta)).to.deep.equal({
				htmlData: {
					psLight: "day",
					psText: "light",
				},
				htmlStyle: {
					"--ps-halo": "#ebf6fd",
					"--ps-rim": "#042c53",
					"--canvas-bg-color": "#4291e6",
					"--ps-g-tint-header": "0.44",
					"--ps-g-tint-composer": "0.40",
					"--ps-g-tint-side": "0.58",
					"--ps-g-tint-float": "0.61",
					"--ps-g-tint-card": "0.47",
				},
				htmlClasses: [],
				rootWeather: "clear",
				rootSeason: "summer",
				rootStyle: {
					"--ps-sky-top": "#4291e6",
					"--ps-sky-mid": "#8fc3f4",
					"--ps-sky-hor": "#d3eafb",
					"--ps-stars": "0.000",
					"--ps-milky": "0.000",
					"--ps-glow": "#ffe8b8",
					"--ps-glow-op": "0.000",
					"--ps-glow-x": "47.08%",
					"--ps-sun-x": "47.08%",
					"--ps-sun-y": "10.25%",
					"--ps-sun-scale": "1.002",
					"--ps-sun-op": "1.00",
					"--ps-sun-mid": "#ffe07a",
					"--ps-sun-edge": "#ffb23c",
					"--ps-sun-flame": "#ffce5a",
					"--ps-sun-bloom": "#fff2b8",
					"--ps-moon-x": "172.98%",
					"--ps-moon-y": "66.24%",
					"--ps-moon-op": "0.000",
					"--ps-mount": "#aabcd6",
					"--ps-mount-far": "#bcd2e8",
					"--ps-mount-far-sh": "#95a8be",
					"--ps-mount-mid": "#a5bad6",
					"--ps-mount-mid-sh": "#8395b0",
					"--ps-mount-near": "#8497b3",
					"--ps-mount-near-sh": "#6a7a95",
					"--ps-far": "#d3dd9c",
					"--ps-hill2": "#aacf73",
					"--ps-hill1": "#92c15f",
					"--ps-grass": "#7db44d",
					"--ps-blade": "#689f3f",
					"--ps-felt": "#f9f5ed",
					"--ps-band": "#c55939",
					"--ps-door": "#cc5a2e",
					"--ps-cloud": "#ffffff",
					"--ps-cloud-under": "#ebf2fb",
					"--ps-tuft2": "#97c165",
					"--ps-tuft1": "#85b755",
					"--ps-tuft-lit": "#b3d17f",
					"--ps-riverbed": "#bec686",
					"--ps-bedstone": "#a3a778",
					"--ps-river-hi": "#e5f2fd",
					"--ps-river-sky-top": "#d3eafb",
					"--ps-river-sky-bottom": "#8fc3f4",
					"--ps-felt-shade": "#b3acae",
					"--ps-roof-top": "#f9f6ee",
					"--ps-roof-bottom": "#d0c9c3",
					"--ps-roof-stroke": "#aea49a",
					"--ps-band-mark": "#e4a249",
					"--ps-rope": "#aea296",
					"--ps-rib": "#cfc7bc",
					"--ps-door-orn": "#e7a155",
					"--ps-crown": "#b6ada3",
					"--ps-peak-snow": "#f4f7fb",
					"--ps-peak-snow-op": "0.000",
					"--ps-pine": "#6d9857",
					"--ps-pine-sh": "#59804a",
					"--ps-pine-trunk": "#6e5931",
					"--ps-pipe": "#7d7670",
					"--ps-stone": "#96ab7b",
					"--ps-lattice": "#c1b5a7",
					"--ps-log-end": "#af9e5b",
					"--ps-log-ring": "#7e723d",
					"--ps-roof-shade": "#776f78",
					"--ps-water": "0.25",
					"--ps-flowers": "0.75",
					"--ps-snowcap": "0.00",
					"--ps-ff-op": "0.00",
					"--ps-wind-op": "0.00",
					"--ps-sway": "2.2deg",
					"--ps-heat-op": "0.00",
					"--ps-veil": "0.00",
					"--ps-veil-c": "#5a6478",
					"--ps-rain-op": "0.00",
					"--ps-snow-op": "0.00",
					"--ps-tuft-lit-op": "0.50",
					"--ps-night-glow": "0.000",
					"--ps-smoke-op": "0.000",
					"--ps-smoke": "rgb(210 210 212 / 55%)",
					"--ps-dark": "0.000",
					"--ps-meteor-count": "0",
					"--ps-meteor-jx": "10.13%",
					"--ps-meteor-jy": "5.66%",
					"--ps-meteor-op": "0.000",
					"--ps-perseid-count": "0",
					"--ps-skeins-op": "0.00",
					"--ps-skein-count": "0",
					"--ps-bird-ink": "#2c3242",
					"--ps-bird-wing": "#2c3242",
					"--ps-bird-belly": "#2c3242",
					"--ps-bird-alpha": "0.740",
					"--ps-buzzard-op": "1",
					"--ps-lark-op": "1",
					"--ps-db-ink": "#3a3436",
					// The yurt's light levels (indoor.ts), written whatever the view.
					"--ps-in-shade": "0.000",
					"--ps-in-warm": "0.000",
					"--ps-in-golden": "0.000",
					"--ps-in-fire": "0.000",
					"--ps-in-burn": "0.000",
					"--ps-in-cavity": "0.000",
					"--ps-in-lamp": "0.000",
					"--ps-in-sun": "0.000",
					"--ps-in-screen": "0.000",
				},
				moon: {
					rx: lit.rx.toFixed(2),
					fill: lit.fill,
				},
				meta: "#4291e6",
			});
			scene.destroy();
		});
	});

	it("ticks on the minute, not while hidden", function () {
		withPage(new Date(2026, 5, 21, 20, 30, 0), (page, clock) => {
			const scene = mountOn(page, {visible: false});
			expect(page.html.dataset.psLight, "nothing written while hidden").to.equal(undefined);
			expect(clock.countTimers()).to.equal(0);
			clock.tick(120000);
			expect(page.html.dataset.psLight).to.equal(undefined);

			scene.update(state());
			expect(page.html.dataset.psLight, "written at once").to.not.equal(undefined);
			const writes = sinon.spy(page.html.style, "setProperty");
			clock.tick(59000);
			expect(writes.calledWith("--canvas-bg-color")).to.equal(false);
			clock.tick(1100);
			expect(writes.calledWith("--canvas-bg-color"), "the next minute").to.equal(true);

			scene.update(state({visible: false}));
			expect(clock.countTimers(), "no tick while hidden").to.equal(0);
			scene.destroy();
		});
	});

	it("a query sets ps-private", function () {
		withPage(new Date(2026, 5, 21, 12, 0), (page) => {
			const scene = mountOn(page);
			expect(page.root.classList.contains("ps-private")).to.equal(false);
			scene.update(state({view: "query"}));
			expect(page.root.classList.contains("ps-private")).to.equal(true);
			scene.update(state({view: "channel"}));
			expect(page.root.classList.contains("ps-private")).to.equal(false);
			scene.destroy();
		});
	});

	describe("the yurt in a private conversation (docs/projects/ps-yurt.md, plan 1 task 6)", function () {
		const room = (page: Page) => page.root.querySelector(".ps-indoor");

		it("a query builds the room once and shows it instead of the plains; back and forth leaves one room and one sheet", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				const scene = mountOn(page);
				expect(page.root.markup).to.not.contain("ps-indoor");
				const sheets = page.doc.adoptedStyleSheets.length;

				for (let i = 0; i < 5; i++) {
					scene.update(state({view: "query"}));
					scene.update(state());
				}

				scene.update(state({view: "query"}));
				expect((page.root.markup.match(/class="ps-indoor"/g) ?? []).length).to.equal(1);
				expect(page.doc.adoptedStyleSheets.length).to.equal(sheets + 1);
				expect(page.root.classList.contains("ps-private")).to.equal(true);
				scene.destroy();
			});
		});

		it("mounting straight into a query builds and colours the room in the first tick", function () {
			withPage(new Date(2026, 5, 21, 23, 0), (page) => {
				const scene = mountOn(page, {view: "query"});
				expect(page.root.markup).to.contain('class="ps-indoor"');
				expect(Number(page.root.style.props.get("--ps-in-shade"))).to.be.closeTo(
					0.74,
					0.001
				);
				expect(room(page).querySelector(".ps-yt-weather").dataset.weather).to.equal(
					"clear"
				);
				scene.destroy();
			});
		});

		it("a new day's weather rebuilds the windows' weather with the plains'", function () {
			// 21 June 2026 is clear, 22 June heat.
			withPage(new Date(2026, 5, 21, 23, 59, 30), (page, clock) => {
				const scene = mountOn(page, {view: "query"});
				const slot = room(page).querySelector(".ps-yt-weather");
				expect(slot.dataset.weather).to.equal("clear");
				expect(slot.markup).to.contain('data-weather="clear"');
				clock.tick(60_000);
				expect(page.root.dataset.weather).to.equal("heat");
				expect(slot.dataset.weather).to.equal("heat");
				expect(slot.markup).to.contain('data-weather="heat"');
				scene.destroy();
			});
		});

		it("the moving panes follow the day's weather with the static slot, moving or frozen (plan 2, Review Focus 2)", function () {
			// 21 June 2026 is clear, 22 June heat.
			withPage(new Date(2026, 5, 21, 23, 59), (page, clock) => {
				const scene = mountOn(page, {view: "query"});
				const panes = room(page).querySelector(".ps-ym-panes");
				expect(panes.dataset.weather).to.equal("clear");
				expect(panes.markup).to.contain("ps-ym-cloud");
				scene.update(state({view: "query", attended: false}));
				clock.tick(120_000);
				expect(() => scene.update(state({view: "query"}))).to.not.throw();
				expect(panes.dataset.weather).to.equal("heat");
				expect(panes.markup).to.not.contain("psng-rain-tile");
				scene.destroy();
			});
		});

		it("the moving fire, its glow and the steam sleep while the chimney does (plan 3, Review Focus 2)", function () {
			withPage(new Date(2026, 5, 21, 19, 0), (page, clock) => {
				const indoor = new FakeElement(".ps-indoor");
				const parts = [
					new FakeElement(".ps-ym-fire"),
					new FakeElement(".ps-ym-fireglow"),
					new FakeElement(".ps-ym-steam"),
				];
				indoor.lists.set(".ps-ym-fire, .ps-ym-fireglow, .ps-ym-steam", () => parts);
				page.root.planted.set(".ps-indoor", indoor);
				const scene = mountOn(page, {view: "query"});
				const smoke = () => Number(page.root.style.props.get("--ps-smoke-op") ?? 0);
				expect(smoke(), "no smoke at 19:00").to.equal(0);
				expect(
					parts.every((e) => e.classList.contains("ps-off")),
					"asleep by day"
				).to.equal(true);

				for (let i = 0; i < 4 * 60 && smoke() === 0; i++) {
					clock.tick(60_000);
				}

				expect(smoke(), "smoke by 23:00").to.be.above(0);
				expect(
					parts.some((e) => e.classList.contains("ps-off")),
					"awake with the smoke"
				).to.equal(false);
				scene.destroy();
			});
		});

		it("the room's stars sleep when the plains' do (the stars' gate): ps-off on its star layers by day", function () {
			for (const [hour, off] of [
				[12, true],
				[23, false],
			] as const) {
				withPage(new Date(2026, 5, 21, hour, 0), (page) => {
					const indoor = new FakeElement(".ps-indoor");
					const stars = new FakeElement(".ps-ym-stars");
					indoor.lists.set(".ps-ym-stars", () => [stars]);
					page.root.planted.set(".ps-indoor", indoor);
					const scene = mountOn(page, {view: "query"});
					expect(stars.classList.contains("ps-off"), `${hour}:00`).to.equal(off);
					scene.destroy();
				});
			}
		});

		it("marks the room burning while the chimney smokes, as the fire wakes: calm rests the window cloud then (ps-yurt.md §11.5)", function () {
			for (const [hour, burning] of [
				[12, false],
				[23, true],
			] as const) {
				withPage(new Date(2026, 5, 21, hour, 0), (page) => {
					const scene = mountOn(page, {view: "query"});
					const smoke = Number(page.root.style.props.get("--ps-smoke-op") ?? 0);
					expect(smoke > 0, `smoke at ${hour}:00`).to.equal(burning);
					expect(room(page).classList.contains("ps-ym-burn"), `${hour}:00`).to.equal(
						burning
					);
					scene.destroy();
				});
			}
		});

		it("a query publishes the roof as the canvas, light words and the room's tints; a channel publishes as before, at once both ways", function () {
			withPage(new Date(2026, 5, 21, 12, 30), (page) => {
				const meta = page.plantMeta(THEME_COLOR);
				const scene = mountOn(page);
				const channel = published(page, meta);
				scene.update(state({view: "query"}));
				const m = momentAt(new Date(2026, 5, 21, 12, 30));
				const p = paletteAt(m);
				expect(page.html.style.props.get("--canvas-bg-color")).to.equal(roofColourAt(m, p));
				expect(meta.content).to.equal(roofColourAt(m, p));
				expect(page.html.dataset.psText).to.equal("light");
				expect(page.html.style.props.get("--ps-g-tint-float")).to.equal(
					indoorTints(m).float.toFixed(2)
				);
				scene.update(state());
				expect(published(page, meta)).to.deep.equal(channel);
				scene.destroy();
			});
		});

		it("a window shows no moon while the moon's opacity is 0", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				const scene = mountOn(page, {view: "query"});
				// .ps-yt-moon reads it (indoor.ts roomCss).
				expect(Number(page.root.style.props.get("--ps-moon-op"))).to.equal(0);
				scene.destroy();
			});
		});
	});

	it("destroy leaves nothing", function () {
		withPage(new Date(2026, 5, 21, 23, 0), (page, clock) => {
			const meta = page.plantMeta(THEME_COLOR);
			const scene = mountOn(page, {view: "query"});
			expect(page.html.dataset.psLight).to.equal("night");
			scene.destroy();
			expect(page.doc.adoptedStyleSheets).to.deep.equal([]);
			expect([...page.root.classList.names]).to.deep.equal([]);
			expect(page.root.markup).to.equal("");
			expect([...page.root.style.props.keys()]).to.deep.equal([]);
			expect(Object.keys(page.root.dataset)).to.deep.equal([]);
			expect(clock.countTimers()).to.equal(0);
			expect(page.observers().filter((o) => !o.disconnected)).to.have.length(0);
			expect(page.win.all).to.deep.equal([]);
			expect(page.pendingFrames()).to.equal(0);
			expect(meta.content).to.equal(THEME_COLOR);
			expect(Object.keys(page.html.dataset)).to.deep.equal([]);
			expect([...page.html.style.props.keys()]).to.deep.equal([]);
			expect([...page.html.classList.names]).to.deep.equal([]);
		});
	});

	describe("motion groups", function () {
		const motionClasses = (page: Page) =>
			[...page.root.classList.names].filter(
				(n) => n.startsWith("psng-m-") || n === "psng-calm"
			);
		const all = GROUPS.map((g) => `psng-m-${g}`).sort();
		const calm = ["psng-m-clouds", "psng-m-hearth"];

		// systemAccessibility() follows the first window it is given for good.
		let following = false;

		const follow = (page: Page) => {
			routeReducedMotion(page);

			if (!following) {
				following = true;
				followSystemAccessibility();
			}
		};

		it("full: every group's class, none else; unattended: frozen with its classes; a query: every class, not frozen (spec §8)", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				follow(page);
				const scene = mountOn(page);
				const frozen = () => page.root.classList.contains("psng-frozen");
				expect(motionClasses(page).sort()).to.deep.equal(all);
				expect(frozen()).to.equal(false);
				scene.update(state({attended: false}));
				expect(motionClasses(page).sort(), "nothing leaves the page").to.deep.equal(all);
				expect(frozen()).to.equal(true);
				scene.update(state());
				expect(motionClasses(page).sort()).to.deep.equal(all);
				expect(frozen()).to.equal(false);
				scene.update(state({view: "query"}));
				expect(frozen(), "a query moves").to.equal(false);
				expect(motionClasses(page).sort()).to.deep.equal(all);
				scene.update(state({view: "query", attended: false}));
				expect(frozen(), "unattended in a query").to.equal(true);
				scene.update(state({view: "query", motion: "still"}));
				expect(motionClasses(page), "the setting at Still snaps").to.deep.equal([]);
				expect(frozen()).to.equal(false);
				scene.destroy();
				expect(frozen()).to.equal(false);
			});
		});

		it("reduced motion on takes every class off, and off puts them back", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				follow(page);
				const scene = mountOn(page);
				setReducedMotion(true);

				try {
					expect(motionClasses(page)).to.deep.equal([]);
					setReducedMotion(false);
					expect(motionClasses(page).sort()).to.deep.equal(all);
				} finally {
					setReducedMotion(false);
				}

				scene.destroy();
			});
		});

		it("calm: the clouds, the hearth and psng-calm; destroy removes every class", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				follow(page);
				const scene = mountOn(page, {motion: "calm"});
				expect(motionClasses(page).sort()).to.deep.equal([...calm, "psng-calm"].sort());
				scene.update(state({motion: "full"}));
				expect(motionClasses(page)).to.not.include("psng-calm");
				scene.update(state({motion: "calm"}));
				scene.destroy();
				expect(motionClasses(page)).to.deep.equal([]);
			});
		});

		/** The scene root's --psng-t writes and motion-class toggles, as sinon spies (their callIds order them). */
		const watch = (page: Page) => ({
			phase: sinon.spy(page.root.style, "setProperty").withArgs("--psng-t"),
			on: sinon.spy(page.root.classList, "toggle").withArgs(sinon.match(/^psng-m-/), true),
		});

		it("--psng-t: written at mount before any group class, from the mount day's midnight", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				follow(page);
				const {phase, on} = watch(page);
				const scene = mountOn(page);
				expect(phase.callCount).to.equal(1);
				expect(phase.firstCall.args[1]).to.equal(`${12 * 3600}s`);
				expect(on.called).to.equal(true);
				expect(phase.firstCall.calledBefore(on.firstCall)).to.equal(true);
				scene.destroy();
			});
		});

		it("--psng-t: once on still → full, never on full → full, calm, or the minute across midnight", function () {
			withPage(new Date(2026, 5, 21, 23, 58, 30), (page, clock) => {
				follow(page);
				const scene = mountOn(page, {attended: false});
				const {phase, on} = watch(page);
				scene.update(state());
				expect(phase.callCount, "still → full").to.equal(1);
				expect(phase.firstCall.args[1]).to.equal(`${23 * 3600 + 58 * 60 + 30}s`);
				expect(phase.firstCall.calledBefore(on.firstCall)).to.equal(true);
				scene.update(state());
				scene.update(state({motion: "calm"}));
				scene.update(state());
				clock.tick(3 * 60000);
				expect(phase.callCount, "full → full, full → calm, the ticks").to.equal(1);
				scene.update(state({attended: false}));
				scene.update(state());
				expect(phase.callCount, "the next resume").to.equal(2);
				// Past midnight, still from the mount day's: one day plus the minutes since.
				expect(parseFloat(phase.secondCall.args[1])).to.be.greaterThan(86400);
				scene.destroy();
			});
		});

		it("--psng-t: a frozen rest's time is taken off the phase, so the loops go on from where they stood", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page, clock) => {
				follow(page);
				const scene = mountOn(page);
				const {phase} = watch(page);
				clock.tick(10_000);
				scene.update(state({attended: false}));
				clock.tick(60_000);
				scene.update(state());
				expect(phase.lastCall.args[1]).to.equal(`${12 * 3600 + 10}s`);
				scene.destroy();
			});
		});

		it("--psng-t: rewritten at each change of view while moving, from the clock less the rested time", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page, clock) => {
				follow(page);
				const scene = mountOn(page);
				const {phase} = watch(page);
				clock.tick(90_000);
				scene.update(state({view: "query"}));
				expect(phase.lastCall.args[1], "into a query").to.equal(`${12 * 3600 + 90}s`);
				clock.tick(30_000);
				scene.update(state());
				expect(phase.lastCall.args[1], "back to the channel").to.equal(
					`${12 * 3600 + 120}s`
				);
				scene.update(state({attended: false}));
				clock.tick(60_000);
				scene.update(state());
				expect(phase.lastCall.args[1], "the thaw, the rest taken off").to.equal(
					`${12 * 3600 + 120}s`
				);
				clock.tick(10_000);
				scene.update(state({view: "query"}));
				expect(phase.lastCall.args[1], "into a query again").to.equal(
					`${12 * 3600 + 130}s`
				);
				clock.tick(10_000);
				scene.update(state());
				expect(phase.lastCall.args[1], "and back").to.equal(`${12 * 3600 + 140}s`);
				scene.destroy();
			});
		});

		it("--psng-t: kept across a channel and another view (Settings, Help): the same picture, nothing jumps", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page, clock) => {
				follow(page);
				const scene = mountOn(page);
				const {phase} = watch(page);
				clock.tick(300_000);
				scene.update(state({view: "other"}));
				clock.tick(60_000);
				scene.update(state());
				expect(phase.callCount, "the plains both ways").to.equal(0);
				scene.destroy();
			});
		});

		it("a freeze pins what moves and a thaw puts back the element's own inline values", function () {
			withPage(new Date(2026, 5, 21, 23, 0), (page) => {
				follow(page);
				const scene = mountOn(page);
				// A twinkling star carries its own opacity inline; its animation moves opacity.
				const star = new FakeElement("i.tw");
				star.style.setProperty("opacity", "0.35");
				const bird = new FakeElement(".ps-bird");
				const effect = (target: FakeElement, prop: string) => ({
					target,
					pseudoElement: null,
					getKeyframes: () => [{[prop]: "x"}],
				});
				const running = {playState: "running", currentTime: 0, pause() {}, play() {}};
				page.root.animations = [
					{...running, effect: effect(star, "opacity")},
					{...running, effect: effect(bird, "transform")},
				];

				scene.update(state({attended: false}));
				expect(star.style.getPropertyValue("opacity")).to.equal("1");
				expect(star.style.getPropertyPriority("opacity")).to.equal("important");

				page.root.animations = [];
				scene.update(state());
				expect(star.style.getPropertyValue("opacity")).to.equal("0.35");
				expect(star.style.getPropertyPriority("opacity")).to.equal("");
				expect(bird.style.props.has("transform")).to.equal(false);
				scene.destroy();
			});
		});

		it("the near grass is wrapped once at mount, in a div.psng-sway", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				follow(page);
				const scene = mountOn(page);
				const sway = page.root.querySelector(".ps-blades").parent;
				expect(sway?.className).to.equal("psng-sway");
				scene.update(state({attended: false}));
				scene.update(state());
				expect(page.root.querySelector(".ps-blades").parent).to.equal(sway);
				scene.destroy();
			});
		});

		it("destroy stops listening for reduced motion", function () {
			withPage(new Date(2026, 5, 21, 12, 0), (page) => {
				follow(page);
				const scene = mountOn(page);
				scene.destroy();
				setReducedMotion(true);

				try {
					expect(motionClasses(page)).to.deep.equal([]);
				} finally {
					setReducedMotion(false);
				}
			});
		});

		describe("the sun's fire", function () {
			/** A planted .ps-fire canvas with a 2D context that counts its paints. */
			const plantFire = (page: Page) => {
				const paints = {n: 0};
				const canvas = new FakeElement(".ps-fire") as FakeElement & {
					getContext: () => unknown;
				};
				canvas.getContext = () => ({
					createImageData: (w: number, h: number) => ({
						data: new Uint8ClampedArray(w * h * 4),
					}),
					putImageData: () => paints.n++,
				});
				page.root.planted.set(".ps-fire", canvas);
				// The fire's pending wake-ups alone: its timer is the one that calls back with performance.now().
				const win = (globalThis as unknown as {window: Record<string, unknown>}).window;
				const ids = new Set<number>();
				const after = win.setTimeout as (fn: () => void, ms: number) => number;
				const cancel = win.clearTimeout as ((id: number) => void) | undefined;

				win.setTimeout = (fn: () => void, ms: number) => {
					const id = after(() => {
						ids.delete(id);
						fn();
					}, ms);

					if (String(fn).includes("performance.now")) {
						ids.add(id);
					}

					return id;
				};

				win.clearTimeout = (id: number) => {
					ids.delete(id);
					(cancel ?? globalThis.clearTimeout)(id);
				};

				return Object.assign(paints, {pending: () => ids.size});
			};

			it("full at noon: one wake-up is pending, painted colours; the loop is cancelled by still", function () {
				withPage(new Date(2026, 5, 21, 12, 0), (page) => {
					follow(page);
					const paints = plantFire(page);
					const scene = mountOn(page);
					expect(paints.pending()).to.equal(1);
					expect(paints.n, "the minute's colours paint a frame").to.equal(1);
					scene.update(state({attended: false}));
					expect(paints.pending()).to.equal(0);
					scene.update(state());
					expect(paints.pending()).to.equal(1);
					scene.destroy();
					expect(paints.pending(), "destroy with the loop running").to.equal(0);
				});
			});

			it("calm: one frame painted and no frame request", function () {
				withPage(new Date(2026, 5, 21, 12, 0), (page) => {
					follow(page);
					const paints = plantFire(page);
					const scene = mountOn(page, {motion: "calm"});
					expect(paints.n).to.equal(1);
					expect(paints.pending()).to.equal(0);
					scene.destroy();
				});
			});

			it("stops in a query and runs again on the plains, every time", function () {
				withPage(new Date(2026, 5, 21, 12, 0), (page) => {
					follow(page);
					const paints = plantFire(page);
					const scene = mountOn(page);
					expect(paints.pending(), "the plains at noon").to.equal(1);

					for (let i = 0; i < 2; i++) {
						scene.update(state({view: "query"}));
						expect(paints.pending(), "a query").to.equal(0);
						scene.update(state());
						expect(paints.pending(), "the plains again").to.equal(1);
					}

					scene.destroy();
				});
			});

			it("its gate off (midnight): no frame request", function () {
				withPage(new Date(2026, 5, 21, 0, 0), (page) => {
					follow(page);
					const paints = plantFire(page);
					const scene = mountOn(page);
					expect(paints.pending(), "the sun is below the horizon").to.equal(0);
					expect(paints.n, "no fire frame computed").to.equal(0);
					scene.destroy();
				});
			});

			describe("the phone's drawer", function () {
				/** A #viewport the scene finds, a MutationObserver it reports through, and the phone layout on or off. */
				const plantDrawer = (page: Page, phone: boolean) => {
					const viewport = new FakeElement("#viewport") as FakeElement & {
						isConnected: boolean;
					};
					viewport.isConnected = true;
					const g = page.globals as Record<string, unknown>;
					(g.document as {getElementById: unknown}).getElementById = (id: string) =>
						id === "viewport" ? viewport : null;
					const win = g.window as {matchMedia: (q: string) => {matches: boolean}};
					const media = win.matchMedia;
					win.matchMedia = (q: string) =>
						q.includes("max-width: 768px") ? {...media(q), matches: phone} : media(q);

					const set = (...names: string[]) => {
						viewport.classList.names = new Set(names);
						FakeMutationObserver.notify();
					};

					return set;
				};

				const moving = (page: Page) =>
					[...page.root.classList.names].filter((c) => c.startsWith("psng-m-")).length;

				it("a phone: open or dragged, the scene is still (no group class, no fire loop); closed, all back after the slide", function () {
					withPage(new Date(2026, 5, 21, 12, 0), (page, clock) => {
						follow(page);
						const paints = plantFire(page);
						const set = plantDrawer(page, true);
						const scene = mountOn(page);
						expect(moving(page)).to.equal(GROUPS.length);
						expect(paints.pending()).to.equal(1);
						set("menu-dragging");
						expect(moving(page), "removed, not paused").to.equal(0);
						expect(paints.pending()).to.equal(0);
						set("menu-open");
						expect(moving(page)).to.equal(0);
						set();
						expect(moving(page), "still while the drawer slides shut").to.equal(0);
						clock.tick(RELEASE_MS - 1);
						set("menu-dragging");
						set();
						clock.tick(RELEASE_MS - 1);
						expect(
							moving(page),
							"a drag before the release starts the wait again"
						).to.equal(0);
						clock.tick(1);
						expect(moving(page)).to.equal(GROUPS.length);
						expect(paints.pending()).to.equal(1);
						scene.destroy();
					});
				});

				it("a phone in a query: auto is calm (the clouds and the hearth); the drawer holds it still", function () {
					withPage(new Date(2026, 5, 21, 12, 0), (page) => {
						follow(page);
						const set = plantDrawer(page, true);
						const scene = mountOn(page, {phone: true, motion: "auto", view: "query"});
						expect(
							[...page.root.classList.names]
								.filter((n) => n.startsWith("psng-m-") || n === "psng-calm")
								.sort()
						).to.deep.equal(["psng-calm", "psng-m-clouds", "psng-m-hearth"]);
						set("menu-open");
						expect(moving(page), "the drawer holds it still").to.equal(0);
						scene.destroy();
					});
				});

				it("the desktop: menu-open is the sidebar shown, and holds nothing", function () {
					withPage(new Date(2026, 5, 21, 12, 0), (page) => {
						follow(page);
						const paints = plantFire(page);
						const set = plantDrawer(page, false);
						const scene = mountOn(page);
						set("menu-open");
						expect(moving(page)).to.equal(GROUPS.length);
						expect(paints.pending()).to.equal(1);
						scene.destroy();
					});
				});
			});

			it("the markup has the canvas and no #ps-s-fire", function () {
				withPage(new Date(2026, 5, 21, 12, 0), (page) => {
					follow(page);
					const scene = mountOn(page);
					expect(page.root.markup).to.include('<canvas class="ps-fire"');
					expect(page.root.markup).to.not.include("ps-s-fire");
					scene.destroy();
				});
			});
		});
	});
});
