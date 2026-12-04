import {expect} from "chai";
import {indoorGrounds, roomCss} from "../../../client/js/scenes/ps/indoor";
import {momentFor, WEATHERS} from "../../../client/js/scenes/ps/engine";
import {paletteAt} from "../../../client/js/scenes/ps/palette";
import {
	circle3,
	DESIGN_FRAME,
	project,
	roofHeightAt,
	ROOM_GEOMETRY,
} from "../../../client/js/scenes/ps/yurt";
import {
	BASKET,
	BED,
	STEREO,
	BAR,
	PIPE,
	WALL_PIECES,
	wallPieceFrame,
	CHAIR_PARTS,
	CHAIRS,
	CURTAIN_ROD,
	ROOM_PIECES,
	STOVE,
	STOVE_FEET,
	STOVE_FACE,
	TABLE,
	TABLE_LEGS,
	roomMarkup,
	WINDOW_CLIPS,
	windowMotion,
	windowWeather,
} from "../../../client/js/scenes/ps/room";

/** Whether [x, y] lies in the polygon `o` or within half a pixel of its edge. */
function inPolygon(o: number[][], [x, y]: number[]): boolean {
	let inside = false;
	let near = Infinity;

	for (let k = 0, j = o.length - 1; k < o.length; j = k++) {
		const [xi, yi] = o[k];
		const [xj, yj] = o[j];

		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
			inside = !inside;
		}

		const dx = xj - xi;
		const dy = yj - yi;
		const t = Math.max(
			0,
			Math.min(1, ((x - xi) * dx + (y - yi) * dy) / (dx * dx + dy * dy || 1))
		);
		near = Math.min(near, Math.hypot(x - (xi + t * dx), y - (yi + t * dy)));
	}

	return inside || near <= 0.5;
}

describe("ps yurt: the room's markup (room.ts, docs/projects/ps-yurt.md §5)", function () {
	const markup = roomMarkup();

	it("is one static svg in the design frame, covering the scene around the stove", function () {
		expect(
			markup.startsWith(
				'<div class="ps-indoor"><svg class="ps-yt" viewBox="-320 0 1920 800" preserveAspectRatio="xMidYMid slice"'
			)
		).to.equal(true);
		expect(roomMarkup()).to.equal(markup); // deterministic
	});

	it("has no SMIL, prefixes every id, and defines every clip it uses", function () {
		expect(markup).to.not.match(/<(animate|animateMotion|animateTransform|set)\b/);
		const ids = [...markup.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
		expect(new Set(ids).size).to.equal(ids.length);
		ids.forEach((id) => expect(id).to.match(/^ps-yt-/));

		for (const ref of markup.matchAll(/url\(#([^)]+)\)/g)) {
			expect(ids).to.include(ref[1]);
		}

		[...WINDOW_CLIPS, "ps-yt-crown"].forEach((id) => expect(ids).to.include(id));
	});

	it("draws every piece, and colours the room by class or variable only", function () {
		ROOM_PIECES.forEach((p) => expect(markup, p).to.contain(p));
		const literal = [...markup.matchAll(/<[^>]*fill="#[^"]+"[^>]*>/g)].map((m) => m[0]);
		literal.forEach((tag) => expect(tag, tag).to.contain("ps-yt-lit"));
	});

	it("is a stack of layers in the design frame, in order (plan 2, task 2)", function () {
		const at = (s: string) => markup.indexOf(s);
		const order = [
			'<div class="ps-indoor"><svg class="ps-yt" viewBox="-320 0 1920 800" preserveAspectRatio="xMidYMid slice"',
			'<div class="ps-ym-panes" data-weather="">',
			'<svg class="ps-yt ps-yt-front" viewBox="-320 0 1920 800"',
			'<div class="ps-ym-fireglow"><svg class="ps-yt" viewBox="-320 0 1920 800"',
			'<svg class="ps-yt ps-yt-glow" viewBox="-320 0 1920 800"',
			'<svg class="ps-yt ps-yt-over" viewBox="-320 0 1920 800"',
			'<div class="ps-ym-top">',
		].map(at);
		expect(order[0]).to.equal(0);
		order.slice(1).forEach((i, k) => expect(i, `layer ${k + 1}`).to.be.above(order[k]));
		expect(markup.endsWith("</div></div>")).to.equal(true);
		expect(markup).to.not.contain("mix-blend-mode");
	});

	it("sees the views out, their weather and the crown's sky behind the panes; the frames, the ribs and all that stands in front; the glows above them", function () {
		const panes = markup.indexOf('class="ps-ym-panes"');
		const glow = markup.indexOf('class="ps-ym-fireglow"');
		expect(markup.indexOf('class="ps-yt-weather"')).to.be.within(0, panes);
		// The weather over the crown's sky and stars, as over the views out (2026-12-02).
		expect(markup.indexOf('class="ps-yt-weather"'), "after the crown's sky").to.be.above(
			markup.indexOf('<g class="ps-yt-p-crown">')
		);
		[
			"ps-yt-p-window-back",
			"ps-yt-p-window-left",
			"ps-yt-p-window-right",
			"ps-yt-ribs",
			"ps-yt-p-stove",
			"ps-yt-p-table",
		].forEach((c) => expect(markup.indexOf(c), c).to.be.above(panes).and.below(glow));
		expect(markup.indexOf('class="ps-yt-glow-fire"')).to.be.above(glow);
		// The front's holes are a clip, not a mask: a mask re-rasters the whole svg off the pixel grid
		// at a fractional scale (plan 2, task 2's ruling).
		expect(markup.split('clip-path="url(#ps-yt-openings)"').length - 1).to.equal(1);
		expect(markup).to.not.contain('<mask id="ps-yt-openings"');
	});

	it("lets the fire and the lamp light what stands in the room, the stove dark against its own glow (§6)", function () {
		const glows = markup.indexOf('class="ps-yt-glow-fire"');
		expect(glows).to.be.above(0);
		ROOM_PIECES.forEach((p) => expect(markup.indexOf(p), p).to.be.below(glows));
		const over = markup.indexOf('class="ps-yt-stove-over"');
		expect(over).to.be.above(glows);
		expect(markup.indexOf('class="ps-yt-still-hearth ps-yt-burn"')).to.be.above(over);
	});

	it("draws the fire and the steam over the over layer (plan 2, task 4); the lamp is electric, no flame (2026-11-30)", function () {
		const topAt = markup.indexOf('<div class="ps-ym-top">');
		const top = markup.slice(topAt);
		const over = markup.slice(markup.indexOf('<svg class="ps-yt ps-yt-over"'), topAt);
		expect(top).to.match(/^<div class="ps-ym-top"><div class="ps-ym-fire" style="--x:[^"]+">/);
		const still = (/<g class="ps-yt-still-hearth ps-yt-burn">(.*?)<\/g>/.exec(over) ?? [
			"",
			"",
		])[1];
		expect(still, "the still fire: one frame of the moving one").to.contain("<feGaussianBlur");
		expect(top, "no moving lamp flame").to.not.include("ps-ym-lamp");
		expect(top).to.not.include('class="ps-ym-flame"');
		const steam = (/<div class="ps-ym-steam" style="[^"]+">(.*?)<\/div>/.exec(top) ?? [
			"",
			"",
		])[1];
		expect(steam.split("<i ").length - 1).to.equal(3);
		expect(
			markup.split("ps-yt-still-hearth").length - 1,
			"the still fire, once (the lamp has no flame since 2026-11-30)"
		).to.equal(1);
		expect(markup.split("ps-yt-still-steam").length - 1, "the still steam, once").to.equal(1);
	});

	it("draws the still steam once, over the stove's second drawing, not under it as well (the red team's D3)", function () {
		const over = markup.slice(
			markup.indexOf('<svg class="ps-yt ps-yt-over"'),
			markup.indexOf('<div class="ps-ym-top">')
		);
		expect(over).to.contain("ps-yt-still-steam");
		expect(markup.slice(0, markup.indexOf('<svg class="ps-yt ps-yt-over"'))).to.not.contain(
			"ps-yt-still-steam"
		);
	});

	it("carries every element the scene writes into or gates (scene.ts; the red team's S2)", function () {
		for (const cls of [
			"ps-indoor",
			"ps-yt-weather",
			"ps-ym-panes",
			"ps-ym-fire",
			"ps-ym-fireglow",
			"ps-ym-steam",
		]) {
			expect(markup, cls).to.match(new RegExp(`class="(?:[^"]* )?${cls}(?: [^"]*)?"`));
		}
	});

	it("carries every class its stylesheet fades by the hour (indoor.ts roomCss; the red team's S4)", function () {
		const faded = [
			...roomCss().matchAll(/((?:\.ps-yt-[a-z-]+,?\s*)+)\{ opacity: var\(/g),
		].flatMap((m) => m[1].split(",").map((x) => x.trim().slice(1)));
		expect(faded).to.include.members(["ps-yt-moon", "ps-yt-star", "ps-yt-golden"]);

		for (const cls of faded) {
			expect(markup, cls).to.match(new RegExp(`class="(?:[^"]* )?${cls}(?: [^"]*)?"`));
		}
	});

	it("frames every layer in the design frame (yurt.ts DESIGN_FRAME; the red team's D2)", function () {
		const f = DESIGN_FRAME;
		const boxes = [...markup.matchAll(/<svg class="ps-yt[^"]*" viewBox="([^"]+)"/g)].map(
			(m) => m[1]
		);
		expect(boxes.length).to.be.at.least(4);
		boxes.forEach((b) => expect(b).to.equal(`${f.x} ${f.y} ${f.width} ${f.height}`));
	});

	it("lays the big rug without its dark blue dashed ring (the user, 2026-11-28)", function () {
		const at = markup.indexOf('<g class="ps-yt-p-rug">');
		const rug = markup.slice(at, markup.indexOf("</g>", at));
		expect(rug).to.not.include("ps-yt-s-rugP");
		expect(rug).to.include("ps-yt-c-rug");
	});

	it("has no posts under the crown: the roof poles hold it (the user, 2026-11-27)", function () {
		expect(markup).to.not.include("ps-yt-p-post");
		expect(ROOM_PIECES).to.not.include("ps-yt-p-post");
	});

	it("draws no sunbeam through the crown and no pool of sun on the floor: the beam washed out whatever it crossed, the pool read as a stray mat (the user, 2026-11-27)", function () {
		expect(markup).to.not.include("ps-yt-beam");
		expect(markup).to.not.include("ps-yt-pool-sun");
		expect(roomCss()).to.not.include("--ps-in-beam");
	});

	it("hangs the back curtains' rod on the wall: under the lattice's top, across the curtains' heads, ending just past them on finials and brackets (the user, 2026-11-19)", function () {
		// The curtains' heads are at 2.0 m, their outer edges at ±1.87 m (curtainOutline).
		const {height, end, depth} = CURTAIN_ROD;
		const R = ROOM_GEOMETRY.radius;
		expect(end, "just past the curtains").to.be.above(1.87).and.below(2.0);
		expect(depth, "in front of the wall at its ends").to.be.below(Math.sqrt(R * R - end * end));

		for (const x of [-end, 0, end]) {
			const rodY = project([x, height, depth])[1];
			const latticeTop = project([x, ROOM_GEOMETRY.wallHeight, Math.sqrt(R * R - x * x)])[1];
			expect(rodY, `under the lattice's top on screen at x ${x}`).to.be.above(
				latticeTop + 0.5
			);
		}

		const curtainsAt = markup.indexOf('<g class="ps-yt-p-curtains">');
		const rodAt = markup.indexOf('<g class="ps-yt-rod">');
		expect(rodAt, "in front of the curtains, drawn after them").to.be.above(
			markup.lastIndexOf(
				"ps-yt-c-curtain",
				markup.indexOf('class="ps-yt-p-', curtainsAt + 20)
			)
		);
		// One at each window: the side windows have theirs since 2026-11-30.
		expect(markup.split('class="ps-yt-rod"').length - 1, "a rod at each window").to.equal(3);
		const rod = markup.slice(rodAt, markup.indexOf('class="ps-yt-p-', rodAt));
		expect(rod.split("ps-yt-c-gold").length - 1, "a finial at each end").to.equal(2);
		const windowBack = markup.slice(
			markup.indexOf('<g class="ps-yt-p-window-back">'),
			curtainsAt
		);
		expect(windowBack, "no rod left floating with the window").to.not.contain(
			'stroke-linecap="round"'
		);
	});

	describe("the bed (the user, 2026-11-20: a visual pass on its proportions)", function () {
		const at = markup.indexOf('<g class="ps-yt-p-bed">');
		const bed = markup.slice(at, markup.indexOf('class="ps-yt-p-', at + 20));
		const points = (poly: string) =>
			poly.split(" ").map((p) => p.split(",").map(Number) as [number, number]);

		it("stands on its four corner posts, with no leg beside a post", function () {
			const posts = [...bed.matchAll(/<g class="ps-yt-bedpost">(.*?)<\/g>/g)].map(
				(m) => m[1]
			);
			expect(posts.length, "four posts").to.equal(4);
			const inPosts = posts.join("").split("ps-yt-c-furnD").length - 1;
			expect(
				bed.split("ps-yt-c-furnD").length - 1,
				"every dark-wood face is a post's"
			).to.equal(inPosts);
		});
	});

	it("draws the stove's fire soft and flowing: three blurred layers of six poses, a white-hot core, the embers and the firebox's glow, clipped to the door (the user, 2026-11-21)", function () {
		const top = markup.slice(markup.indexOf('<div class="ps-ym-top">'));
		const style = (/<div class="ps-ym-fire" style="([^"]+)">/.exec(top) ?? ["", ""])[1];
		const clip = (/clip-path:polygon\(([^)]*)\)/.exec(style) ?? ["", ""])[1];
		const points = clip.split(",").map((p) => p.trim().split(/\s+/));
		expect(points.length, "the door's outline").to.be.at.least(16);

		for (const p of points) {
			expect(p.length).to.equal(2);
			p.forEach((v) => {
				expect(v).to.match(/^[0-9.]+%$/);
				expect(parseFloat(v), "inside the box").to.be.within(0, 100);
			});
		}

		const flames = top.slice(
			top.indexOf('<div class="ps-ym-flames">'),
			top.indexOf('<div class="ps-ym-steam"')
		);
		expect(top).to.match(/<div class="ps-ym-fire" style="[^"]+"><div class="ps-ym-flames">/);
		const at = (c: string) => flames.indexOf(c);
		expect(at('class="ps-ym-fback"'), "the firebox's glow, first").to.be.above(0);
		expect(at('class="ps-ym-fembers"')).to.be.above(at('class="ps-ym-fback"'));
		// Outer, then the white-hot core, then mid and inner, which add their light to it.
		expect(at('class="ps-ym-fl ps-ym-fl-outer"')).to.be.above(at('class="ps-ym-fembers"'));
		expect(at('class="ps-ym-hotcore"')).to.be.above(at('class="ps-ym-fl ps-ym-fl-outer"'));
		expect(at('class="ps-ym-fl ps-ym-fl-mid"')).to.be.above(at('class="ps-ym-hotcore"'));
		expect(at('class="ps-ym-fl ps-ym-fl-inner"')).to.be.above(
			at('class="ps-ym-fl ps-ym-fl-mid"')
		);

		for (const layer of ["outer", "mid", "inner"]) {
			const from = at(`class="ps-ym-fl ps-ym-fl-${layer}"`);
			const body = flames.slice(from, flames.indexOf('class="ps-ym-fl ', from + 10));
			const keys = [...body.matchAll(/<div class="ps-ym-fpose" style="--fk:(\d)">/g)].map(
				(m) => Number(m[1])
			);
			expect(keys, `${layer}: six poses in order`).to.deep.equal([0, 1, 2, 3, 4, 5]);
			expect(body.split("<feGaussianBlur").length - 1, `${layer}: each blurred`).to.equal(6);
		}

		for (const gone of ["ps-ym-tongue", "ps-ym-core", "ps-ym-spark", 'ps-yt-fire"']) {
			expect(markup, gone).to.not.contain(gone);
		}
	});

	it("draws the coal bed under the fire, and fades the still fire and steam with the burn (plan 3)", function () {
		const over = markup.slice(
			markup.indexOf('<svg class="ps-yt ps-yt-over"'),
			markup.indexOf('<div class="ps-ym-top">')
		);
		const embers = over.indexOf('class="ps-yt-embers"');
		expect(embers).to.be.above(0);
		const bed = over.slice(embers, over.indexOf("</g>", embers));
		// Both are room colours, shaded with the hour and seen by the legibility sweep (§9): by day
		// the dark door stands under the message column (the final review of plan 3).
		const firebox = bed.indexOf('class="ps-yt-c-firebox"');
		expect(firebox, "a dark firebox behind the coals (§16)").to.be.above(0);
		expect(firebox).to.be.below(bed.indexOf('class="ps-yt-c-coalBed"'));
		expect(bed).to.not.contain('fill="#3a1610"');
		// Under the night glass it darkens behind the flames (never shaded: the sweep checks it, indoor.ts).
		const dark = bed.indexOf('fill="#120d10" class="ps-yt-lit ps-yt-cavity"');
		expect(dark, "the firebox darkening with the burn").to.be.above(firebox);
		expect(dark).to.be.below(bed.indexOf('class="ps-yt-c-coalBed"'));
		expect(embers).to.be.below(over.indexOf('class="ps-yt-still-hearth ps-yt-burn"'));
		expect(
			markup.split("ps-yt-still-steam ps-yt-burn").length - 1,
			"the still steam, once"
		).to.equal(1);
	});

	it("keeps the plains' classes out of the room", function () {
		expect(markup).to.not.match(/class="[^"]*\bps-(moon|sun|stars|weather|frost)\b/);
		expect(markup).to.contain("ps-m-ell").and.contain("ps-m-shape");
	});

	it("stays a reasonable size", function () {
		expect(markup.length).to.be.below(350_000);
	});

	describe("the windows' weather (docs/projects/ps-yurt.md §7)", function () {
		for (const w of WEATHERS) {
			it(`shows ${w} in the windows, the same on every call`, function () {
				const s = windowWeather(w, false);
				expect(s).to.contain(`data-weather="${w}"`);
				expect(windowWeather(w, false)).to.equal(s);
				expect(s).to.not.match(/<(animate|set)\b/);
			});
		}

		it("draws each weather's own marks", function () {
			const count = (s: string, c: string) =>
				(s.match(new RegExp(`class="[^"]*\\b${c}\\b`, "g")) ?? []).length;
			expect(count(windowWeather("clear", false), "ps-yt-cloud")).to.be.at.least(2);
			expect(count(windowWeather("rain", false), "ps-yt-rain")).to.be.greaterThan(
				count(windowWeather("rain", true), "ps-yt-rain")
			);
			expect(count(windowWeather("snow", false), "ps-yt-drift")).to.equal(3);
			expect(count(windowWeather("storm", false), "ps-yt-rain")).to.be.greaterThan(
				count(windowWeather("rain", false), "ps-yt-rain")
			);
			expect(windowWeather("heat", false)).to.not.contain("ps-yt-deck");
		});

		it("marks the still windows' fair clouds and their weather in flight, and nothing else", function () {
			const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
			expect(windowWeather("clear", false)).to.match(
				/class="ps-yt-cloud ps-yt-still-clouds"/
			);
			const rain = windowWeather("rain", false);
			expect(count(rain, /ps-yt-still-clouds/g), "the deck's clouds stay").to.equal(0);
			expect(count(rain, /class="ps-yt-rain ps-yt-still-weather"/g)).to.equal(
				count(rain, /class="ps-yt-rain/g)
			);
			expect(rain).to.not.match(/ps-yt-drop[^"]*ps-yt-still/);
			const snow = windowWeather("snow", false);
			expect(count(snow, /class="ps-yt-flake ps-yt-still-weather"/g)).to.equal(
				count(snow, /class="ps-yt-flake/g)
			);
			expect(snow).to.not.match(/ps-yt-drift[^"]*ps-yt-still/);
		});

		it("clips only to windows the room defines", function () {
			for (const ref of windowWeather("storm", false).matchAll(/url\(#([^)]+)\)/g)) {
				expect([...WINDOW_CLIPS, "ps-yt-crown-out"]).to.include(ref[1]);
			}
		});
	});

	describe("the windows' motion (plan 2, §8)", function () {
		const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
		const panesOf = (s: string) => s.split('<div class="ps-ym-pane" ').slice(1);
		const windowsOf = (s: string) => s.split('<g clip-path="url(#ps-yt-win-').slice(1);
		// Every opening's still drawing, in the panes' order: the windows, then the crown (2026-12-02).
		const openingsOf = (s: string) => s.split('<g clip-path="url(#ps-yt-').slice(1);
		// rain.ts draws each sheet's drops twice, one tile under the other.
		const drops = (pane: string) => count(pane, /<i style="left:/g) / 2;
		const clips = new Set(
			[...markup.matchAll(/<clipPath id="(ps-yt-win-[a-z]+)"/g)].map((m) => m[1])
		);

		for (const w of WEATHERS) {
			it(`${w}: one pane per window and the crown, placed and clipped, the same on every call`, function () {
				const s = windowMotion(w, false);
				expect(windowMotion(w, false)).to.equal(s);
				expect(s).to.not.match(/<(animate|set)\b/);
				const panes = panesOf(s);
				expect(panes).to.have.length(clips.size + 1);
				panes.forEach((p, i) => {
					expect(p).to.match(/^data-pane="(back|left|right|crown)"/);

					for (const v of ["--x", "--y", "--w", "--h"]) {
						expect(p, `${i} ${v}`).to.match(new RegExp(`${v}:-?[0-9.]+;`));
					}

					const poly = (/clip-path:polygon\(([^)]*)\)/.exec(p) ?? ["", ""])[1].split(",");

					if (i < panes.length - 1) {
						expect(poly, `pane ${i}`).to.have.length(4);
					} else {
						expect(poly.length, "the crown").to.be.at.least(20);
					}
				});
				expect(panes.at(-1)).to.match(/^data-pane="crown"/);
			});
		}

		it("drifts the fair weathers' clouds, as many as the still ones, faster in the wind", function () {
			const cds = (s: string) => [...s.matchAll(/--cd:([0-9.]+)s/g)].map((m) => Number(m[1]));

			for (const w of ["clear", "wind", "heat"] as const) {
				expect(count(windowMotion(w, false), /class="ps-ym-cloud"/g), w).to.equal(
					count(windowWeather(w, false), /ps-yt-still-clouds/g)
				);
			}

			expect(Math.max(...cds(windowMotion("wind", false)))).to.be.at.most(
				0.5 * Math.max(...cds(windowMotion("clear", false))) + 1
			);

			for (const w of ["rain", "snow", "storm"] as const) {
				expect(windowMotion(w, false), w).to.not.contain("ps-ym-cloud");
			}
		});

		it("rains, storms and snows in the panes as the still windows do, lightning in a storm", function () {
			const rain = windowMotion("rain", false);
			const storm = windowMotion("storm", false);
			const snow = windowMotion("snow", false);
			expect(rain).to.contain("psng-rain-tile");
			const still = openingsOf(windowWeather("rain", false));
			panesOf(rain).forEach((p, i) =>
				expect(drops(p), `pane ${i}`).to.equal(count(still[i], /class="ps-yt-rain/g))
			);
			expect(count(storm, /<i style="left:/g)).to.be.greaterThan(
				count(rain, /<i style="left:/g)
			);
			expect(count(storm, /class="ps-flash"/g), "every window and the crown").to.equal(
				clips.size + 1
			);
			expect(count(snow, /<i style="left:/g)).to.equal(
				count(windowWeather("snow", false), /class="ps-yt-flake/g)
			);
			const clear = windowMotion("clear", false);
			expect(clear).to.not.contain("psng-rain-tile");
			expect(clear).to.not.contain("ps-snow");
			expect(clear).to.not.contain("ps-flash");
		});

		it("brings the day's weather to the crown too, as much as its still drawing (the user, 2026-12-02: \"why doesn't weather show (like rain or snow or wind) in the top glass skylight\")", function () {
			const crown = (w: (typeof WEATHERS)[number]) =>
				panesOf(windowMotion(w, false)).at(-1) ?? "";
			const stillCrown = (w: (typeof WEATHERS)[number]) =>
				openingsOf(windowWeather(w, false)).at(-1) ?? "";

			for (const w of ["clear", "wind", "heat"] as const) {
				expect(crown(w), w).to.match(/^data-pane="crown"/);
				expect(count(crown(w), /class="ps-ym-cloud"/g), `${w}: drifting`).to.be.at.least(1);
				expect(count(crown(w), /class="ps-ym-cloud"/g), `${w}: as the still`).to.equal(
					count(stillCrown(w), /ps-yt-still-clouds/g)
				);
			}

			expect(count(crown("wind"), /class="ps-ym-cloud"/g), "more in the wind").to.be.above(
				count(crown("clear"), /class="ps-ym-cloud"/g) - 1
			);

			for (const w of ["rain", "storm"] as const) {
				expect(drops(crown(w)), `${w}: falling`).to.be.above(0);
				expect(drops(crown(w)), `${w}: as the still`).to.equal(
					count(stillCrown(w), /class="ps-yt-rain/g)
				);
			}

			expect(crown("storm"), "the storm's flash").to.contain('class="ps-flash"');
			expect(count(crown("snow"), /<i style="left:/g), "snow: as the still").to.equal(
				count(stillCrown("snow"), /class="ps-yt-flake/g)
			);

			for (const w of ["rain", "storm", "snow"] as const) {
				expect(stillCrown(w), `${w}: the deck overhead`).to.contain('class="ps-yt-deck"');
				expect(stillCrown(w), `${w}: no clouds of a fair day`).to.not.contain(
					"ps-yt-still-clouds"
				);
			}

			expect(stillCrown("snow"), "no sill to drift on").to.not.contain("ps-yt-drift");
			// Its veil is the crown's own, drawn with its sky: not twice.
			expect(stillCrown("rain"), "one veil").to.not.contain("--ps-veil");
			expect(stillCrown("rain")).to.match(/^crown-out\)"/);
		});

		it("twinkles stars in every pane: six in the back window, four in a side one, five in the crown", function () {
			const panes = panesOf(windowMotion("clear", false));
			panes.forEach((p) => {
				const want = p.startsWith('data-pane="back"')
					? 6
					: p.startsWith('data-pane="crown"')
					? 5
					: 4;
				expect(count(p, /class="ps-ym-tw"/g), p.slice(0, 20)).to.equal(want);
			});
		});

		it("halves the drops and the flakes on a phone (Review Focus 4)", function () {
			for (const w of ["rain", "storm", "snow"] as const) {
				const full = panesOf(windowMotion(w, false));
				const half = panesOf(windowMotion(w, true));
				const of = (p: string) => (w === "snow" ? count(p, /<i style="left:/g) : drops(p));
				full.slice(0, -1).forEach((p, i) =>
					expect(Math.abs(of(half[i]) - of(p) / 2), `${w} pane ${i}`).to.be.at.most(1)
				);
			}
		});
	});

	it("gives every window cloud its place in its loop (--cp), so a cloud at rest stands on its path (the red team's C1)", function () {
		for (const w of ["clear", "wind", "heat"] as const) {
			const clouds = [
				...windowMotion(w, false).matchAll(/class="ps-ym-cloud" style="([^"]+)"/g),
			].map((m) => m[1]);
			expect(clouds.length, w).to.be.above(0);

			for (const st of clouds) {
				const num = (k: string) =>
					Number((new RegExp(`--${k}:(-?[0-9.]+)`).exec(st) ?? ["", "NaN"])[1]);
				expect(num("cp"), `${w}: ${st}`).to.be.closeTo(-num("cdl") / num("cd"), 1e-3);
				expect(num("cp")).to.be.within(0, 1);
			}
		}
	});

	describe("the stove on the right, its pipe through the roof (the user, 2026-11-27)", function () {
		/** The first `<g class="ps-yt-p-stove">` group's markup. */
		const stoveGroup = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-stove">');
			let depth = 0;
			let i = at;

			for (; i < markup.length; i++) {
				if (markup.startsWith("<g", i)) {
					depth++;
				}

				if (markup.startsWith("</g>", i) && --depth === 0) {
					break;
				}
			}

			return markup.slice(at, i + 4);
		})();
		const pairs = (svg: string) =>
			[...svg.matchAll(/points="([^"]*)"/g)].flatMap((m) =>
				m[1]
					.trim()
					.split(/\s+/)
					.map((p) => p.split(",").map(Number))
			);

		it('meets the roof with a trim plate in the roof\'s slope, behind the pipe, which never pokes through the roof (the user, 2026-11-30: "still looks hollow")', function () {
			// A collar hanging below the roof read as a hollow tube seen from below, its foot open, then dark.
			expect(stoveGroup).to.not.include("ps-yt-f-bottom");
			const plate = (/<polygon points="([^"]*)" class="[^"]*\bps-yt-roofplate\b[^"]*"/.exec(
				stoveGroup
			) ?? ["", ""])[1];
			expect(plate.trim().split(/\s+/).length, "the plate, round").to.be.at.least(16);
			expect(stoveGroup.indexOf("ps-yt-roofplate"), "behind the pipe").to.be.below(
				stoveGroup.indexOf('class="ps-yt-c-pipe"')
			);
			// The pipe ends at the roof's lowest point round it: the roof slopes down away from the crown.
			const r = Math.hypot(PIPE.x, PIPE.z);
			expect(PIPE.top).to.be.at.most(roofHeightAt(r + 0.075) + 1e-6);
		});

		it("stands on the right, its plate wholly on the big rug, clear of the bed's foot post", function () {
			expect(STOVE.x).to.be.within(1.7, 1.9);
			expect(STOVE.z).to.be.within(0.3, 0.8);
			expect(Math.hypot(STOVE.x, STOVE.z - 0.1) + STOVE.plate).to.be.at.most(2.5);
			// Clear of the bed's near foot post, wherever the bed stands off the wall.
			const foot = wallPieceFrame("bed").pt(1.115, 1.37, 0);
			expect(Math.hypot(STOVE.x - foot[0], STOVE.z - foot[2])).to.be.at.least(
				STOVE.plate + 0.1
			);
		});

		it("lays the hearth plate under the stove, and nothing of it at the room's middle", function () {
			const hearths = [
				...markup.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-hearthL?"/g),
			];
			expect(hearths.length).to.equal(2);
			const mid = project([0, 0, 0]);
			const stove = project([STOVE.x, 0, STOVE.z]);

			for (const m of hearths) {
				const xs = m[1]
					.trim()
					.split(/\s+/)
					.map((p) => Number(p.split(",")[0]));
				const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
				expect(Math.abs(cx - stove[0]), "under the stove").to.be.below(40);
				expect(Math.abs(cx - mid[0]), "not at the middle").to.be.above(100);
			}
		});

		it("knows the roof's height: the wall's top at the wall, the crown ring at the crown", function () {
			expect(roofHeightAt(4)).to.be.closeTo(2.0, 1e-9);
			expect(roofHeightAt(0.75)).to.be.closeTo(3.2, 1e-9);
			expect(roofHeightAt(2.375)).to.be.closeTo(2.6, 1e-9);
		});

		it("raises a round pipe that ends where it meets the roof, and none of it in the crown", function () {
			const pipes = [
				...stoveGroup.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-pipe"/g),
			];
			expect(pipes.length, "the pipe").to.be.at.least(1);

			for (const m of pipes) {
				expect(
					m[1].trim().split(/\s+/).length,
					"a cylinder, not a flat strip"
				).to.be.at.least(20);
			}

			const top = project([
				STOVE.x,
				roofHeightAt(Math.hypot(STOVE.x, STOVE.z)) + 0.15,
				STOVE.z,
			])[1];
			const ys = pairs(stoveGroup).map((p) => p[1]);
			expect(Math.min(...ys), "nothing of the stove above the roof").to.be.above(top);
			const crown = circle3(0, ROOM_GEOMETRY.crownHeight, 0, ROOM_GEOMETRY.crownRadius).map(
				project
			);
			const cx = crown.map((q) => q[0]);
			const cy = crown.map((q) => q[1]);

			for (const [x, y] of pairs(stoveGroup)) {
				const inCrown = x > Math.min(...cx) && x < Math.max(...cx) && y < Math.max(...cy);
				expect(inCrown, `${x},${y} inside the crown`).to.equal(false);
			}
		});

		it("stands the fire and the steam on the stove, its glow before its door", function () {
			const at = project([STOVE.x, 0.44, STOVE.z]);
			const reach = (STOVE.r * ROOM_GEOMETRY.focal) / at[2] + 4;
			const fire =
				/<div class="ps-ym-fire" style="--x:([\d.-]+);--y:([\d.-]+);--w:([\d.-]+);--h:([\d.-]+)/.exec(
					markup
				)!;
			const fx = Number(fire[1]) + Number(fire[3]) / 2;
			expect(Math.abs(fx - at[0]), "the fire in the stove's door").to.be.below(reach);
			const glow = /<circle class="ps-yt-glow-fire" cx="([\d.-]+)" cy="([\d.-]+)"/.exec(
				markup
			)!;
			// The glow stands before the door, thrown the way the stove faces (2026-11-30), not round it.
			const ahead = project([
				STOVE.x + Math.cos(STOVE_FACE),
				0.44,
				STOVE.z + Math.sin(STOVE_FACE),
			]);
			const [gx, gy] = [Number(glow[1]) - at[0], Number(glow[2]) - at[1]];
			const [ax, ay] = [ahead[0] - at[0], ahead[1] - at[1]];
			expect(gx * ax + gy * ay, "the glow before the stove's door").to.be.above(0);
			const steam = /<div class="ps-ym-steam" style="--x:([\d.-]+);--y:([\d.-]+)/.exec(
				markup
			)!;
			expect(Math.abs(Number(steam[1]) - at[0]), "the steam over the stove").to.be.below(
				reach
			);
		});
	});

	describe("the dining set at the centre, solid (the user, 2026-11-27)", function () {
		const onRug = (x: number, z: number, reach: number) =>
			Math.hypot(x, z - 0.1) + reach <= 2.5;

		it("stands the table at the middle of the rug, a little behind the posts, wholly on the rug", function () {
			expect(Math.abs(TABLE[0])).to.be.at.most(0.15);
			expect(TABLE[1]).to.be.within(0.5, 1.0);
			expect(onRug(TABLE[0], TABLE[1], 0.52)).to.equal(true);
		});

		it("puts both chairs on the rug, clear of the posts and of the stove's plate", function () {
			expect(CHAIRS).to.have.length(2);

			for (const c of CHAIRS) {
				expect(onRug(c.x, c.z, 0.3), `${c.x},${c.z} on the rug`).to.equal(true);
				expect(
					Math.min(Math.hypot(c.x - 0.63, c.z), Math.hypot(c.x + 0.63, c.z))
				).to.be.at.least(0.35);
				expect(Math.hypot(c.x - STOVE.x, c.z - STOVE.z)).to.be.at.least(STOVE.plate + 0.3);
			}
		});

		it("builds each chair whole: four legs, a seat with thickness, two back posts and at least two slats", function () {
			const of = (k: string) => CHAIR_PARTS.filter((p) => p.part === k);
			expect(of("leg")).to.have.length(4);
			of("leg").forEach((l) => expect(l.c[0]).to.equal(0));
			expect(of("seat")).to.have.length(1);
			expect(of("seat")[0].c[1] - of("seat")[0].c[0]).to.be.at.least(0.04);
			expect(of("post")).to.have.length(2);
			of("post").forEach((p) => expect(p.c[1]).to.be.at.least(0.9));
			expect(of("slat").length).to.be.at.least(2);
			expect(of("rail").length).to.be.at.least(1);
		});

		it("gives the table no blue band", function () {
			const at = markup.indexOf('<g class="ps-yt-p-table">');
			const end = markup.indexOf('<g class="ps-yt-p-', at + 10);
			// No band round the pedestal (a cylinder in the blue class); the blue teapot is a sprite, not a polygon.
			expect(markup.slice(at, end)).to.not.match(
				/<polygon points="[^"]*" class="ps-yt-c-blue"/
			);
		});
	});

	describe('the dining table on its own legs (the user, 2026-12-01: "the ring around the dining table base has no back end and doesn\'t make sense - just remove it", and its feet "just look like cheap cross beam wood")', function () {
		const table = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-table">');
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();
		const legs = [...table.matchAll(/<g class="ps-yt-tableleg">([\s\S]*?)<\/g>/g)].map(
			(m) => m[1]
		);
		const longest = (svg: string) =>
			Math.max(
				...[...svg.matchAll(/<polygon points="([^"]*)"/g)].map(
					(m) => m[1].trim().split(/\s+/).length
				)
			);

		it("has no collar round its pedestal: one turned column, from a plinth to its apron", function () {
			expect(
				table.split('fill="url(#ps-yt-wood)"').length - 1,
				"the column, and nothing else in the wood's grain"
			).to.equal(1);
			expect(table, "the plinth its legs meet").to.contain("ps-yt-plinth");
		});

		it("stands on four curved legs, each on a toe pad, not four boxes in a cross", function () {
			expect(legs).to.have.length(4);

			for (const leg of legs) {
				expect(longest(leg), "a curved side, more than a box's corners").to.be.at.least(16);
				expect(leg, "its toe pad").to.contain("ps-yt-toe");
			}
		});

		it("turns its legs off the eye's line, so each shows its curve", function () {
			const [ex, , ez] = ROOM_GEOMETRY.eye;
			const toEye = Math.atan2(ez - TABLE[1], ex - TABLE[0]);
			expect(TABLE_LEGS).to.have.length(4);

			for (const a of TABLE_LEGS) {
				// The leg's angle from the eye's line, folded into a quarter turn: 45° is square to neither.
				const off = Math.abs(
					((((a - toEye) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) - Math.PI / 4
				);
				expect(off, "within 15° of the diagonal").to.be.below((15 * Math.PI) / 180);
			}
		});

		it("draws the legs behind its column before it and the legs in front after it", function () {
			const column = table.indexOf('fill="url(#ps-yt-wood)"');
			const starts = [...table.matchAll(/<g class="ps-yt-tableleg">/g)].map(
				(m) => m.index ?? 0
			);
			expect(
				starts.filter((i) => i < column),
				"behind"
			).to.have.length(2);
			expect(
				starts.filter((i) => i > column),
				"in front"
			).to.have.length(2);
		});
	});

	describe('a kitchenette and a wet bar (the user, 2026-11-28: either a tiny kitchen or a wet bar, "I rather like the idea of both")', function () {
		const kitchen = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-kitchen">');
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();

		it("keeps the bar and the sink where a 1440-wide window shows them: along the wall short of a = 0.2", function () {
			expect(BAR.bottles.length, "bottles").to.be.at.least(4);
			expect(BAR.hanging.length, "glasses hanging").to.be.at.least(3);
			expect(BAR.tumblers.length, "tumblers").to.be.at.least(2);
			[
				...BAR.bottles,
				...BAR.hanging,
				...BAR.tumblers,
				BAR.shaker[0],
				BAR.basin[0],
				BAR.tap[0],
			].forEach((a) => expect(a).to.be.below(0.2));
			// The tap stands behind the basin, toward the wall.
			expect(BAR.tap[0]).to.be.closeTo(BAR.basin[0], 0.02);
			expect(BAR.tap[1]).to.be.below(BAR.basin[1] - 0.14);
		});

		it("draws the bar: bottles, glasses hanging and on the shelf, a wine cooler's glass door with bottles lying in it", function () {
			expect(kitchen.split('class="ps-yt-c-mirror"').length - 1, "glass").to.be.at.least(
				BAR.hanging.length + BAR.tumblers.length
			);
			expect(kitchen).to.match(/<polygon points="[^"]*" class="ps-yt-c-monitor"/);
			// Bottles lying on their sides on the racks, square to the glass (2026-11-30: discs at three depths
			// "look super weird"): each its outline whole (body, shoulder, neck), its label, its foil and a glint.
			const bottles = [...kitchen.matchAll(/<g class="ps-yt-winebottle">(.*?)<\/g>/g)].map(
				(m) => m[1]
			);
			expect(bottles.length, "bottles in the cooler").to.be.at.least(6);
			for (const b of bottles) {
				const outline = [...b.matchAll(/<polygon points="([^"]*)"/g)][0];
				expect(outline[1].trim().split(/\s+/).length, "a bottle's outline").to.be.at.least(
					16
				);
				expect(b, "its label").to.match(/class="ps-yt-c-(cream|rugB)"/);
				expect(b, "its foil").to.match(/class="ps-yt-c-(rug|gold|curtain)"/);
				expect(b, "a glint along it").to.include('class="ps-yt-c-white"');
				// Rounded (2026-11-30: "can you make the wine bottles more 3d?"): a shade across it from a
				// highlight on top to shadow beneath, over its label so the label wraps round it, and its base's
				// round end.
				const round = b.indexOf('fill="url(#ps-yt-bottle-round)"');
				expect(round, "its rounding shade").to.be.above(-1);
				expect(round, "over its label").to.be.above(
					b.search(/class="ps-yt-c-(cream|rugB)"/)
				);
				expect(
					[
						...b.matchAll(
							/<polygon points="([^"]*)" class="ps-yt-c-[a-zA-Z]+ ps-yt-f-side"/g
						),
					].filter((m) => m[1].trim().split(/\s+/).length >= 12).length,
					"its base's end"
				).to.be.at.least(1);
			}
			expect(markup, "the rounding's stops take the hour's light").to.match(
				/<linearGradient id="ps-yt-bottle-round"[^>]*>(<stop [^>]*class="ps-yt-c-(white|black) ps-yt-stop"[^>]*\/>){4,}/
			);
			const lastBottle = kitchen.lastIndexOf('<g class="ps-yt-winebottle">');
			expect(
				kitchen.indexOf('class="ps-yt-c-monitor ps-yt-coolerglass"', lastBottle),
				"the dark glass over them"
			).to.be.above(lastBottle);
		});

		it("gives the sink its tap", function () {
			expect(kitchen).to.include('class="ps-yt-s-tin"');
		});
	});

	describe('a stereo where the bench stood (the user, 2026-11-28: "replace it with a cool stereo system")', function () {
		const stereo = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-stereo">');
			return at < 0 ? "" : markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();

		it("stands it wholly on the rug in the bench's place, and the bench gone", function () {
			expect(ROOM_PIECES).to.include("ps-yt-p-stereo");
			expect(ROOM_PIECES).to.not.include("ps-yt-p-bench");
			expect(markup).to.not.include("ps-yt-p-bench");
			expect(stereo).to.not.equal("");
			expect(
				Math.hypot(STEREO.x + 1.45, STEREO.z + 0.35),
				"about where the bench stood"
			).to.be.below(0.5);
			expect(Math.hypot(STEREO.x, STEREO.z - 0.1) + STEREO.length / 2 + 0.05).to.be.at.most(
				2.5
			);
		});

		it("turns its face toward the eye, within 45°, so its speakers, meters and records show", function () {
			const eye = ROOM_GEOMETRY.eye;
			const toEye = Math.atan2(eye[2] - STEREO.z, eye[0] - STEREO.x);
			let d = Math.atan2(STEREO.nz, STEREO.nx) - toEye;

			while (d > Math.PI) {
				d -= 2 * Math.PI;
			}

			while (d < -Math.PI) {
				d += 2 * Math.PI;
			}

			expect(Math.abs(d)).to.be.below(Math.PI / 4);
		});

		it("rolls on four casters, each a mount and a thick wheel, not on legs (the user, 2026-11-30)", function () {
			const wheels = [
				...stereo.matchAll(
					/<polygon points="([^"]*)" class="ps-yt-c-iron(?: ps-yt-f-side)?"/g
				),
			].filter((m) => m[1].trim().split(/\s+/).length >= 12);
			// Each wheel's two faces, its far one in shade.
			expect(wheels.length, "four wheels, two faces each").to.be.at.least(8);
			const hubs = [
				...stereo.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-tinL"/g),
			].filter((m) => m[1].trim().split(/\s+/).length >= 8);
			expect(hubs.length, "a hub on each wheel").to.be.at.least(4);
		});

		it('raises the tone arm over the record on a pivot post, the record on a platter, all as solids (the user, 2026-11-30: "the record player needle arm looks unusually flat")', function () {
			// The flat arm was a stroked line on the deck's top.
			expect(stereo).to.not.include('class="ps-yt-s-tinL"');
			const round = (c: string) =>
				[
					...stereo.matchAll(
						new RegExp(`<polygon points="([^"]*)" class="ps-yt-c-${c}"`, "g")
					),
				].filter((m) => m[1].trim().split(/\s+/).length >= 12).length;
			expect(round("tin"), "the pivot post").to.be.at.least(1);
			expect(round("ironD"), "the platter's side").to.be.at.least(1);
			// The arm, its headshell and its counterweight: box faces.
			expect(
				stereo.split('class="ps-yt-c-tinL').length - 1,
				"the arm's faces"
			).to.be.at.least(2);
			expect(stereo, "its shadow on the record").to.include("ps-yt-s-black");
		});

		it("is a stereo: two speakers with a cone and a tweeter each, a record on a turntable, a receiver's two meters, records on its shelves", function () {
			const discs = (c: string) =>
				[
					...stereo.matchAll(
						new RegExp(`<polygon points="([^"]*)" class="ps-yt-c-${c}"`, "g")
					),
				].filter((m) => m[1].trim().split(/\s+/).length >= 12).length;
			expect(discs("ironMid"), "two cones and two tweeters").to.be.at.least(4);
			expect(discs("monitor"), "the record").to.be.at.least(1);
			expect(
				stereo.split('class="ps-yt-c-jarAmber"').length - 1,
				"the meters"
			).to.be.at.least(2);
			// The sleeves' spines in their many colours.
			const spines = ["rug", "cream", "blue", "gold", "green"].filter((c) =>
				stereo.includes(`class="ps-yt-c-${c}"`)
			);
			expect(spines.length).to.be.at.least(4);
		});
	});

	describe("the kitchen, solid (the user, 2026-11-27: nonsensical things)", function () {
		const kitchen = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-kitchen">');
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();

		it("gives the cupboard doors pulls, not big blue ovals", function () {
			// The doors' ovals were polygons in the blue class; the blue jar on the shelf is a sprite.
			expect(kitchen).to.not.match(/<polygon points="[^"]*" class="ps-yt-c-blue/);
			expect(kitchen.split("ps-yt-c-handle").length - 1).to.be.at.least(2);
		});

		it("sets the basin into the counter and stands the plates as china discs, not hoops", function () {
			expect(kitchen).to.not.include("ps-yt-c-plate");
			expect(
				kitchen.split('class="ps-yt-c-china ps-yt-s-chinaB"').length - 1,
				"plates"
			).to.be.at.least(3);
			expect(
				kitchen.split('class="ps-yt-c-chinaB"').length - 1,
				"the basin's bowl and the plates' wells"
			).to.be.at.least(4);
		});
	});

	describe("the rest of the furniture, whole (the user, 2026-11-27)", function () {
		const group = (name: string) => {
			const at = markup.indexOf(`<g class="ps-yt-p-${name}">`);
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		};
		const blueShapes = (svg: string) =>
			[...svg.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-blue ps-yt-s-cream"/g)].map(
				(m) => m[1].trim().split(/\s+/).length
			);

		for (const name of ["chests", "closet"]) {
			it(`paints the ${name}' ornament as a lozenge medallion, not a plain blue disc`, function () {
				const shapes = blueShapes(group(name));
				expect(shapes.length, "a medallion").to.be.at.least(1);
				shapes.forEach((k) => expect(k, "a lozenge, not a disc").to.be.at.most(8));
				expect(
					group(name).split("ps-yt-c-cream").length - 1,
					"its cream dots"
				).to.be.at.least(3);
			});
		}

		it("turns the bed's four corner posts round, with rings, not square boxes", function () {
			const posts = [...group("bed").matchAll(/<g class="ps-yt-bedpost">(.*?)<\/g>/g)].map(
				(m) => m[1]
			);
			expect(posts).to.have.length(4);

			for (const p of posts) {
				const counts = [...p.matchAll(/<polygon points="([^"]*)"/g)].map(
					(m) => m[1].trim().split(/\s+/).length
				);
				expect(Math.max(...counts), "a round post").to.be.at.least(20);
				expect(
					counts.filter((k) => k >= 20).length,
					"the post and its rings"
				).to.be.at.least(3);
			}
		});
	});

	describe("soft shadows under what stands, and the wall's foot (2026-11-27)", function () {
		it("lays a soft shadow under each piece on the floor, after the rug and before what stands", function () {
			const at = markup.indexOf('<g class="ps-yt-shadows"');
			expect(at).to.be.above(markup.indexOf('<g class="ps-yt-p-rug">'));
			const first = Math.min(
				...["stove", "table", "chair", "stereo", "closet", "bed", "kitchen"].map((p) =>
					markup.indexOf(`<g class="ps-yt-p-${p}">`)
				)
			);
			expect(at).to.be.below(first);
			const g = /<g class="ps-yt-shadows" opacity="([\d.]+)">(.*?)<\/g>/.exec(markup)!;
			expect(Number(g[1]), "no more than a fifth black").to.be.at.most(0.2);
			// The stove, the table, two chairs, the stereo, the basket, and the seven pieces along the wall.
			expect(g[2].split("<polygon").length - 1).to.be.at.least(13);
		});

		it("shades the wall's foot", function () {
			expect(markup).to.match(
				/<polygon points="[^"]+" class="[^"]*\bps-yt-wallfoot\b[^"]*" opacity="\.1\d?"/
			);
		});
	});

	describe("the windows show the outside (the user, 2026-11-27)", function () {
		/** The view clipped to a window's pane: from its clip-path group to its end. */
		const view = (clip: string) => {
			const at = markup.indexOf(`<g clip-path="url(#${clip})"><rect`);
			let depth = 0;
			let i = at;

			for (; i < markup.length; i++) {
				if (markup.startsWith("<g", i)) {
					depth++;
				}

				if (markup.startsWith("</g>", i) && --depth === 0) {
					break;
				}
			}

			return markup.slice(at, i + 4);
		};

		it("draws the outside's own three ranges in the back window, their faces and their caps", function () {
			const back = view(WINDOW_CLIPS[0]);

			for (const c of [
				"ps-m-far",
				"ps-m-far-sh",
				"ps-m-mid",
				"ps-m-mid-sh",
				"ps-m-near",
				"ps-m-near-sh",
			]) {
				expect(back, c).to.include(`class="${c}"`);
			}

			expect(back.split('class="ps-m-snow"').length - 1).to.equal(3);
			// The old soft swells and the pale highlight that showed in every season are gone.
			expect(back).to.not.include("var(--ps-mount)");
			expect(back).to.not.include("#fff 55%");
			expect(back, "pines on the far plain").to.include('class="ps-l-pine-lit"');
		});

		it("shows the river and the left stand of pines to the left, the right stand to the right", function () {
			const left = view(WINDOW_CLIPS[1]);
			const right = view(WINDOW_CLIPS[2]);
			expect(left).to.include('class="ps-yt-view-river"');
			expect(left.split('class="ps-l-pine-lit"').length - 1).to.be.at.least(3);
			expect(right.split('class="ps-l-pine-lit"').length - 1).to.be.at.least(3);
			expect(right).to.not.include('class="ps-yt-view-river"');
		});

		it("holds the words over the panes' new colours, the caps only while they show, frosted on a snowy day as outside", function () {
			const at = (minute: number, doy: number, weather: "clear" | "snow" = "clear") =>
				momentFor({minute, doy, dayNumber: doy, epochDays: 20000, weather});
			const areas = (m: ReturnType<typeof at>) =>
				indoorGrounds(m, paletteAt(m)).map((g) => g.area);
			const winter = at(750, 15);
			const summer = at(750, 196);

			for (const k of ["mountNear", "mountFar", "pine"]) {
				expect(areas(summer), k).to.include(`room pane ${k}`);
			}

			expect(areas(summer)).to.not.include("room pane mount2");
			expect(areas(winter)).to.include("room pane peak snow");
			expect(areas(summer)).to.not.include("room pane peak snow");
			const snowy = at(750, 15, "snow");
			const pane = indoorGrounds(snowy, paletteAt(snowy)).find(
				(g) => g.area === "room pane mountNear"
			)!;
			expect(pane.hex).to.equal(paletteAt(snowy).mountNear);
		});
	});

	describe("the final review's fixes (2026-11-27)", function () {
		it("stands the wood basket beside the stove on its side toward the eye, out of its door's way, on the rug (the user, 2026-11-30)", function () {
			let d = Math.atan2(BASKET[1] - STOVE.z, BASKET[0] - STOVE.x) - STOVE_FACE;
			while (d > Math.PI) {
				d -= 2 * Math.PI;
			}

			while (d < -Math.PI) {
				d += 2 * Math.PI;
			}

			expect(Math.abs(d), "beside the stove, not before its door").to.be.at.least(
				(75 * Math.PI) / 180
			);
			expect(project([BASKET[0], 0, BASKET[1]])[2], "on its side toward the eye").to.be.below(
				project([STOVE.x, 0, STOVE.z])[2]
			);
			expect(Math.hypot(BASKET[0], BASKET[1] - 0.1) + 0.2, "on the rug").to.be.at.most(2.5);
		});

		it("keeps the wood basket off the stove on screen: the stove is drawn again over its glow, and would cover it", function () {
			const xs = (pts: ReadonlyArray<readonly number[]>) =>
				pts.map((q) => project(q as [number, number, number])[0]);
			const stove = [0.18, 0.76].flatMap((y) =>
				xs(circle3(STOVE.x, y, STOVE.z, STOVE.r + 0.06))
			);
			const basket = [0, 0.45].flatMap((y) => xs(circle3(BASKET[0], y, BASKET[1], 0.2)));
			const apart =
				Math.max(...basket) < Math.min(...stove) ||
				Math.min(...basket) > Math.max(...stove);
			expect(apart, "the basket clear of the stove's screen footprint").to.equal(true);
			expect(
				Math.hypot(BASKET[0] - STOVE.x, BASKET[1] - STOVE.z) - 0.2,
				"off the hearth plate"
			).to.be.at.least(STOVE.plate);
		});

		it('draws the wood basket in the round like the rest: a wicker body with its weave and rim, logs standing in it, their ends up (the user, 2026-11-30: "it looks unusually 2D")', function () {
			const at = markup.indexOf('<g class="ps-yt-p-basket">');
			const basket = markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
			expect(at).to.be.above(-1);
			// No flat picture: the old sprite was a translated, scaled group.
			expect(basket).to.not.include('<g transform="translate');
			const round = (c: string) =>
				[
					...basket.matchAll(
						new RegExp(`<polygon points="([^"]*)" class="ps-yt-c-${c}"`, "g")
					),
				].filter((m) => m[1].trim().split(/\s+/).length >= 12).length;
			expect(round("wicker"), "its round body").to.be.at.least(1);
			expect(round("wickerD"), "its rim and weave").to.be.at.least(2);
			expect(round("log"), "the logs' sides").to.be.at.least(3);
			expect(round("logEnd"), "their ends").to.be.at.least(3);
		});

		it("paints the washstand's cupboard with the medallion and a pull, not the plain blue disc", function () {
			const at = markup.indexOf('<g class="ps-yt-p-washstand">');
			const wash = markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
			const blue = [
				...wash.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-blue ps-yt-s-cream"/g),
			].map((m) => m[1].trim().split(/\s+/).length);
			expect(blue.length).to.be.at.least(1);
			blue.forEach((k) => expect(k, "a lozenge, not a disc").to.be.at.most(8));
			expect(wash).to.include("ps-yt-c-handle");
		});
	});

	describe('the bed, put right (the user, 2026-11-27: "several things wrong with it")', function () {
		const bed = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-bed">');
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();
		const discs = (cls: string) =>
			[...bed.matchAll(new RegExp(`<polygon points="([^"]*)" class="${cls}"`, "g"))].filter(
				(m) => m[1].trim().split(/\s+/).length > 8
			).length;

		it("stands its head posts taller than the headboard's arch, as a four-poster's", function () {
			expect(BED.headPost).to.be.above(BED.headPeak + 0.05);
		});

		it("paints its boards with the lozenge medallion, no blue or green discs, and no stray dots on the rail", function () {
			expect(discs("ps-yt-c-blue ps-yt-s-cream"), "blue discs").to.equal(0);
			expect(discs("ps-yt-c-green ps-yt-s-cream"), "green discs").to.equal(0);
			// One medallion, on the headboard (the footboard is a plain panel, 2026-11-28), its two cream
			// dots: the rail's three dots are gone.
			expect(discs("ps-yt-c-cream"), "cream dots").to.equal(2);
		});

		it("hangs the wall rug centred over the bed (an offset rug read as an offset pattern, the user, 2026-11-28)", function () {
			expect(BED.rugOffset).to.equal(0);
		});

		it("lays the bedding as solids that rest on one another: a slim mattress, the quilt on it, the pillows on the quilt", function () {
			expect(
				BED.quiltTop - BED.mattressTop,
				"the quilt on the mattress, not floating over it"
			).to.be.within(0.02, 0.05);
			expect(BED.mattressTop - BED.mattressBottom, "a slim mattress").to.be.at.most(0.2);
			expect(BED.pillowBottom, "the pillows on the quilt (2026-11-29)").to.equal(
				BED.quiltTop
			);
			// The old tilted cards: the pillows' shade patches and creases, the cushion's plane, the wavy hem.
			expect(bed).to.not.include("ps-yt-c-pillowShade");
			expect(bed).to.not.include("ps-yt-s-crease");
		});

		it("centres the quilt's pattern on the part of the quilt that shows, between the pillows and the throw", function () {
			expect(BED.patternCentre).to.be.closeTo((BED.pillowEnd + BED.throwStart) / 2, 0.005);
		});
	});

	describe("the bed softened and the stove squared to its door (the user, 2026-11-28)", function () {
		const bed = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-bed">');
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();

		it("rounds the pillows and the quilt: no blocks", function () {
			for (const c of ["pillow", "blue"]) {
				const counts = [
					...bed.matchAll(
						new RegExp(`<polygon points="([^"]*)" class="ps-yt-c-${c}"`, "g")
					),
				].map((m) => m[1].trim().split(/\s+/).length);
				expect(counts.length, c).to.be.at.least(1);
				counts.forEach((k) => expect(k, `${c}: a rounded silhouette`).to.be.at.least(16));
			}
		});

		it('covers the mattress whole with the quilt, the pillows lying on it: no mattress or sheet shows (the user, 2026-11-29: "I can see the mattress under the pillows through the blanket/comforter")', function () {
			for (const c of ["mattress", "sheet", "sheetSide"]) {
				expect(bed, c).to.not.include(`ps-yt-c-${c}"`);
				expect(bed, c).to.not.include(`ps-yt-c-${c} `);
			}

			// The quilt hangs over the mattress's sides to its foot, and runs from the headboard, under the pillows.
			expect(BED.quiltHem, "over the mattress's side").to.be.at.most(BED.mattressBottom);
			expect(BED.quiltStart, "from the head, under the pillows").to.be.below(BED.pillowStart);
			expect(BED.pillowBottom).to.equal(BED.quiltTop);
		});

		it("shades the floor under the bed, so the boards there read as floor in its shadow, not rails joining its legs (the user, 2026-11-30)", function () {
			const frame = bed.indexOf('class="ps-yt-c-furn');
			const shade = [
				...bed.matchAll(
					/<polygon points="([^"]*)" class="ps-yt-c-black" opacity="([\d.]+)"/g
				),
			];
			expect(shade.length, "soft, in steps").to.be.at.least(3);
			for (const m of shade) {
				expect(m.index, "under the bed: drawn before its frame").to.be.below(frame);
				expect(
					m[1].trim().split(/\s+/).length,
					"an ellipse, no straight edge"
				).to.be.at.least(16);
			}
			const total = shade.reduce((p, m) => p + Number(m[2]), 0);
			expect(total, "dark at its heart, not black").to.be.within(0.3, 0.5);
		});

		it('starts the head- and footboards at the frame\'s foot, so the posts stand free below as legs (the user, 2026-11-30: "strange connector shape between the bed feet")', function () {
			expect(BED.boardFoot, "clear of the floor").to.be.at.least(0.1);
			expect(BED.boardFoot, "at the frame's foot").to.equal(BED.railFoot);
		});

		it('rings every post all round: each ring\'s top ledge drawn, and the post above it over its far side (the user, 2026-11-30: "no apparent backside to them")', function () {
			const posts = [...bed.matchAll(/<g class="ps-yt-bedpost">(.*?)<\/g>/g)].map(
				(m) => m[1]
			);
			for (const p of posts) {
				expect(
					p.split('class="ps-yt-c-furnD ps-yt-f-top"').length - 1,
					"two ring tops"
				).to.equal(2);
				expect(
					p.split('fill="url(#ps-yt-wood)"').length - 1,
					"the post in three lengths"
				).to.equal(3);
				// The ring's ledge comes before the length of post that rises from it.
				const ledge = p.indexOf("ps-yt-f-top");
				expect(
					p.indexOf('fill="url(#ps-yt-wood)"', ledge),
					"the post above the ledge"
				).to.be.above(ledge);
			}
		});

		it('caps every post, where its ball sits (the user, 2026-11-30: "the bed posts also seem hollow")', function () {
			const posts = [...bed.matchAll(/<g class="ps-yt-bedpost">(.*?)<\/g>/g)].map(
				(m) => m[1]
			);
			expect(posts.length).to.equal(4);
			for (const p of posts) {
				const cap = (/<polygon points="([^"]*)" class="ps-yt-c-furnL"/.exec(p) ?? [
					"",
					"",
				])[1];
				expect(cap.trim().split(/\s+/).length, "a round top").to.be.at.least(12);
			}
		});

		it("keeps every top and pattern of the bedding inside its own rounded outline: no plate overhanging it (2026-11-28)", function () {
			const polys = [...bed.matchAll(/<polygon points="([^"]*)" class="([^"]*)"/g)].map(
				(m) => ({
					pts: m[1]
						.trim()
						.split(/\s+/)
						.map((q) => q.split(",").map(Number)),
					cls: m[2],
				})
			);
			const inOne = (outlines: number[][][], q: number[]) =>
				outlines.some((o) => inPolygon(o, q));
			const span = (l: number[][]) =>
				(Math.max(...l.map((v) => v[0])) - Math.min(...l.map((v) => v[0]))) *
				(Math.max(...l.map((v) => v[1])) - Math.min(...l.map((v) => v[1])));
			// Each soft piece's outline; for the throw, the largest gold one (the finials are gold too).
			const outlinesOf = (c: string) => {
				const l = polys
					.filter((p) => p.cls === `ps-yt-c-${c}` && p.pts.length >= 16)
					.map((p) => p.pts);
				return c === "gold" ? [...l].sort((p, q) => span(q) - span(p)).slice(0, 1) : l;
			};
			const checks: Array<[string, string]> = [
				["ps-yt-c-pillow ps-yt-f-top", "pillow"],
				["ps-yt-c-quiltTop", "blue"],
				["ps-yt-c-gold ps-yt-f-top", "gold"],
				["ps-yt-c-rug", "gold"],
			];
			for (const [c, of] of checks) {
				const outlines = outlinesOf(of);
				// The throw's stripes: the rug-red shapes about the throw (the wall rug over the bed is red too).
				const box = outlines.flat();
				const about = (q: number[]) =>
					q[0] > Math.min(...box.map((v) => v[0])) - 6 &&
					q[0] < Math.max(...box.map((v) => v[0])) + 6 &&
					q[1] > Math.min(...box.map((v) => v[1])) - 6 &&
					q[1] < Math.max(...box.map((v) => v[1])) + 6;
				const tops = polys.filter(
					(p) => p.cls === c && (c !== "ps-yt-c-rug" || p.pts.some(about))
				);
				expect(tops.length, c).to.be.at.least(1);
				expect(outlines.length, `${of}'s outline`).to.be.at.least(1);
				for (const t of tops) {
					t.pts.forEach((q) =>
						expect(
							inOne(outlines, q),
							`${c}: ${q.join(",")} inside the ${of}`
						).to.equal(true)
					);
				}
			}
		});

		it("stands the stove's body on its feet: no skirt round its foot with the hearth showing between (2026-11-28)", function () {
			const at = markup.indexOf('<g class="ps-yt-p-stove">');
			const stove = markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
			// The skirt was an ironTop band a little wider than the body, uncapped, under it.
			const bands = stove.split('class="ps-yt-c-ironTop"').length - 1;
			expect(bands, "only the top plate's rim").to.equal(1);
		});

		it("throws the fire's glow forward from the door, not round the stove: none behind it (the user, 2026-11-30: \"light can't project through the back of the stove\")", function () {
			const top = markup.slice(markup.indexOf('<div class="ps-ym-fireglow">'));
			const glow = top.slice(0, top.indexOf("</div>"));
			const behind = (d: number, y: number, turn = 0) =>
				project([
					STOVE.x - d * Math.cos(STOVE_FACE + turn),
					y,
					STOVE.z - d * Math.sin(STOVE_FACE + turn),
				]);
			const c =
				/<circle class="ps-yt-glow-fire" cx="([\d.-]+)" cy="([\d.-]+)" r="([\d.-]+)"/.exec(
					glow
				)!;
			const [cx, cy, r] = [Number(c[1]), Number(c[2]), Number(c[3])];
			for (const turn of [0, 0.6, -0.6]) {
				const [x, y] = behind(STOVE.r + 0.15, 0.9, turn);
				expect(Math.hypot(x - cx, y - cy), "the air's glow, behind the stove").to.be.above(
					r
				);
			}
			const fan = (/<polygon points="([^"]*)"[^>]*class="[^"]*ps-yt-firefan/.exec(glow) ?? [
				"",
				"",
			])[1]
				.trim()
				.split(/\s+/)
				.map((q) => q.split(",").map(Number));
			expect(fan.length, "the floor's glow, a fan from the door").to.be.at.least(12);
			for (const turn of [0, 0.6, -0.6]) {
				const [x, y] = behind(STOVE.r + 0.2, 0.005, turn);
				expect(inPolygon(fan, [x, y]), "the floor behind the stove").to.equal(false);
			}
		});

		it("turns the stove's door to the room's middle, well away from the eye (the user, 2026-11-30: \"faces the viewer too much\")", function () {
			const eye = ROOM_GEOMETRY.eye;
			const toward = (x: number, z: number) => {
				let d = Math.atan2(z - STOVE.z, x - STOVE.x) - STOVE_FACE;
				while (d > Math.PI) {
					d -= 2 * Math.PI;
				}

				while (d < -Math.PI) {
					d += 2 * Math.PI;
				}

				return Math.abs(d);
			};
			expect(toward(0, 0), "to the room's middle").to.be.below((3 * Math.PI) / 180);
			expect(toward(eye[0], eye[2]), "away from the eye").to.be.above((30 * Math.PI) / 180);
		});

		it('stands the stove on four turned cast feet, round from every side: a pad, a shaft with its ring, a flange (the user: "work on the look of the stove feet")', function () {
			const at = markup.indexOf('<g class="ps-yt-p-stove">');
			const stove = markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
			const feet = [...stove.matchAll(/<g class="ps-yt-stovefoot">(.*?)<\/g>/g)].map(
				(m) => m[1]
			);
			expect(feet.length).to.equal(4);
			for (const f of feet) {
				const round = [...f.matchAll(/<polygon points="([^"]*)"/g)].filter(
					(m) => m[1].trim().split(/\s+/).length >= 12
				);
				expect(round.length, "a pad, its top, a shaft, a ring, a flange").to.be.at.least(4);
			}
			// The square blocks they were, standing square to the room whichever way the stove turned.
			expect(stove).to.not.match(/ps-yt-c-ironD ps-yt-f-(left|right|back)/);
		});

		it("stands the stove's front feet either side of its door, mirror images about the way it faces", function () {
			const face = STOVE_FACE;
			const off = STOVE_FEET.map(([x, z]) => {
				let d = Math.atan2(z - STOVE.z, x - STOVE.x) - face;
				while (d > Math.PI) {
					d -= 2 * Math.PI;
				}

				while (d < -Math.PI) {
					d += 2 * Math.PI;
				}
				return d;
			}).sort((p, q) => Math.abs(p) - Math.abs(q));
			const [f1, f2] = off;
			expect(Math.sign(f1)).to.equal(-Math.sign(f2));
			expect(Math.abs(Math.abs(f1) - Math.abs(f2)), "mirror images").to.be.below(
				(1 * Math.PI) / 180
			);
		});
	});

	describe("the pieces along the wall stand on the floor, inside the round wall (the user, 2026-11-30)", function () {
		it("stands each off the wall just so far that its back corners meet the curved wall, not pass through it", function () {
			const R = ROOM_GEOMETRY.radius;
			expect(WALL_PIECES.map((w) => w.kind)).to.include.members([
				"desk",
				"bed",
				"kitchen",
				"closet",
			]);

			for (const {kind, half} of WALL_PIECES) {
				const fr = wallPieceFrame(kind);

				for (const a of [-half, half]) {
					const [x, , z] = fr.pt(a, 0, 0);
					// A little clear of the wall (2026-11-30: touching, the desk still read as riding up it).
					expect(Math.hypot(x, z), `${kind}'s back corner at ${a}`).to.be.within(
						R - 0.07,
						R - 0.025
					);
				}
			}
		});

		it('shades the floor under the desk, drawn before the desk (the user: "the desk needs shadow")', function () {
			const at = markup.indexOf('<g class="ps-yt-p-desk">');
			const desk = markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
			// The shade's ellipses (the monitor's screen lines are black too, but flat strips).
			const shade = [
				...desk.matchAll(
					/<polygon points="([^"]*)" class="ps-yt-c-black" opacity="([\d.]+)"/g
				),
			].filter((m) => m[1].trim().split(/\s+/).length >= 16);
			expect(shade.length, "soft, in steps").to.be.at.least(3);
			const first = desk.indexOf('class="ps-yt-c-wood');
			for (const m of shade) {
				expect(m.index, "under the desk").to.be.below(first);
			}
		});
	});

	describe('a table lamp on the chests (the user, 2026-11-30: "either make it a lamp, or if it\'s a candle it needs to animate like fire")', function () {
		const chests = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-chests">');
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();
		const lamp = (/<g class="ps-yt-tablelamp">(.*?)<\/g>/.exec(chests) ?? ["", ""])[1];
		const round = (svg: string, c: string) =>
			[
				...svg.matchAll(new RegExp(`<polygon points="([^"]*)" class="ps-yt-c-${c}"`, "g")),
			].filter((m) => m[1].trim().split(/\s+/).length >= 16).length;

		it("stands a lamp of solids: a foot, a ceramic body, a stem and a fabric shade open at its top", function () {
			expect(lamp, "the lamp").to.not.equal("");
			expect(round(lamp, "cream"), "its shade").to.be.at.least(1);
			expect(lamp, "the shade's opening, its inside in shade").to.include(
				"ps-yt-c-cream ps-yt-f-side"
			);
			expect(round(lamp, "blue"), "its body").to.be.at.least(1);
			expect(lamp, "its brass foot and stem").to.include("ps-yt-c-gold");
		});

		it("lights its shade from within at night, at the lamp's level, with nothing moving", function () {
			const glow = markup.slice(markup.indexOf('<svg class="ps-yt ps-yt-glow"'));
			const lit = (/<g class="ps-yt-glow-lamp">(.*?)<\/g>/.exec(glow) ?? ["", ""])[1];
			const shade = [
				...lit.matchAll(/<polygon points="([^"]*)" fill="#[0-9a-f]+" class="ps-yt-lit"/g),
			].filter((m) => m[1].trim().split(/\s+/).length >= 16);
			expect(shade.length, "the lit shade").to.be.at.least(1);
			// The stove's fire is `ps-ym-flames`; the lamp's moving flame was `ps-ym-flame`.
			expect(markup, "no lamp flame left").to.not.match(/ps-ym-flame(?!s)/);
		});
	});

	describe('curtains at every window (the user, 2026-11-30: "why aren\'t there curtains on all the windows? there should be")', function () {
		for (const side of ["window-left", "window-right"]) {
			it(`hangs a pair of curtains at the ${side.slice(
				7
			)} window, tied back, on a rod with finials`, function () {
				const at = markup.indexOf(`<g class="ps-yt-p-${side}">`);
				expect(at, side).to.be.above(-1);
				let depth = 0;
				let i = at;

				for (; i < markup.length; i++) {
					if (markup.startsWith("<g", i)) {
						depth++;
					}

					if (markup.startsWith("</g>", i) && --depth === 0) {
						break;
					}
				}

				const win = markup.slice(at, i + 4);
				const panels = [
					...win.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-curtain"/g),
				].filter((m) => m[1].trim().split(/\s+/).length >= 12);
				expect(panels.length, "two gathered panels").to.equal(2);
				const golds = [
					...win.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-gold"/g),
				].filter((m) => m[1].trim().split(/\s+/).length >= 8);
				expect(golds.length, "two tiebacks and two finials").to.be.at.least(4);
				expect(win, "the rod").to.include('class="ps-yt-rod"');
			});
		}
	});

	describe('on the chests, no picture of the mountains (the user, 2026-11-30: "Why would there be a picture of the very thing someone could look at out the window?")', function () {
		const chests = (() => {
			const at = markup.indexOf('<g class="ps-yt-p-chests">');
			return markup.slice(at, markup.indexOf('<g class="ps-yt-p-', at + 10));
		})();

		it("takes the framed mountain picture away", function () {
			for (const c of ["photoSky", "photoHill", "photoGrass"]) {
				expect(chests, c).to.not.include(`ps-yt-c-${c}`);
			}
		});

		it("stands a clay vase of dried feather grass on a stack of books in its place", function () {
			const vase = (/<g class="ps-yt-vase">(.*?)<\/g>/.exec(chests) ?? ["", ""])[1];
			expect(vase, "the vase").to.not.equal("");
			const clay = [
				...vase.matchAll(/<polygon points="([^"]*)" class="ps-yt-c-clay/g),
			].filter((m) => m[1].trim().split(/\s+/).length >= 12);
			expect(clay.length, "its round body and neck").to.be.at.least(2);
			expect(
				vase.split('class="ps-yt-s-gold"').length - 1,
				"the grass's stalks, golden"
			).to.be.at.least(4);
			const books = (/<g class="ps-yt-books">(.*?)<\/g>/.exec(chests) ?? ["", ""])[1];
			expect(books.split("ps-yt-c-cream").length - 1, "the books' pages").to.be.at.least(2);
		});
	});

	it("roots the window views' pines on brown trunks too (the user, 2026-11-30)", function () {
		const lit = markup.split('class="ps-l-pine-lit"').length - 1;
		expect(lit, "pines in the windows").to.be.at.least(1);
		expect(markup.split('class="ps-l-pine-trunk"').length - 1, "a trunk each").to.equal(lit);
	});

	describe('the window clouds made cheaper (the user, 2026-11-30: "make them cheaper, then let a few drift")', function () {
		it("draws each moving window cloud as four blobs, no svg each", function () {
			const motion = windowMotion("clear", false);
			const clouds = [...motion.matchAll(/<div class="ps-ym-cloud"[^>]*>(.*?)<\/div>/g)].map(
				(m) => m[1]
			);
			expect(clouds.length, "clouds in the windows").to.be.at.least(2);
			for (const c of clouds) {
				expect(c, "no svg").to.not.include("<svg");
				expect(c.split("<i ").length - 1, "four blobs").to.equal(4);
			}
		});

		it("marks no window's still clouds apart: in calm every window's first cloud drifts (2026-12-01)", function () {
			const still = windowWeather("clear", false);
			expect([...still.matchAll(/ps-yt-still-clouds/g)].length).to.be.at.least(3);
			expect(still).to.not.contain("ps-yt-still-side");
		});
	});
});
