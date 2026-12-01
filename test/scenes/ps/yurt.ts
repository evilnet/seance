import {expect} from "chai";
import {
	box,
	clipPolygon,
	depthOf,
	fill,
	freeFrame,
	project,
	ROOM_GEOMETRY,
	softBox,
	sprite,
	wallFrame,
} from "../../../client/js/scenes/ps/yurt";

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

describe("ps yurt: the room's geometry (yurt.ts, docs/projects/ps-yurt.md §5)", function () {
	it("projects the mockup's anchors in the design frame", function () {
		const near = (got: number[], want: number[]) =>
			want.forEach((w, i) => expect(got[i]).to.be.closeTo(w, 0.01));
		near(project([0, 0, 0]), [640, 669.85, 2.98]); // the stove's base
		near(project([0, 3.2, 0]), [640, 129.16]); // the crown's middle
		near(project([0, 0, 4]), [640, 518.78]); // the back wall's foot
		near(project([0.63, 0, 0]), [747.15, 669.85]); // the right post's base
	});

	it("cuts a polygon where it passes behind the eye", function () {
		const cut = clipPolygon([
			[-1, 0, -3.5],
			[1, 0, -3.5],
			[1, 0, 0],
			[-1, 0, 0],
		]);
		expect(cut).to.have.length(4);
		cut.forEach((q) => expect(depthOf(q)).to.be.at.least(ROOM_GEOMETRY.near - 1e-9));
		expect(
			clipPolygon([
				[-1, 0, -3.5],
				[1, 0, -3.5],
				[0, 0, -3.4],
			])
		).to.deep.equal([]);
	});

	it("draws only the faces turned to the eye", function () {
		const count = (s: string) => (s.match(/<polygon /g) ?? []).length;
		// Front and top.
		expect(count(box(wallFrame(0), [-0.5, 0.5], [0, 0.5], [0, 0.6], "furn"))).to.equal(2);
		// Left, top and front.
		const desk = box(wallFrame(-60), [-0.65, 0.65], [0, 0.62], [0.71, 0.75], "wood");
		expect(count(desk)).to.equal(3);
		expect(desk)
			.to.contain("ps-yt-f-left")
			.and.contain("ps-yt-f-top")
			.and.not.contain("ps-yt-f-right");
		// Left and front.
		expect(count(box(wallFrame(-82), [-0.45, 0.45], [0, 0.58], [0.08, 1.82], "furn"))).to.equal(
			2
		);
	});

	it("names colours by class, never by literal", function () {
		expect(box(wallFrame(0), [-0.5, 0.5], [0, 0.5], [0, 0.6], "furn")).to.not.match(/fill="#/);
		expect(fill("furn")).to.equal('class="ps-yt-c-furn"');
		expect(fill("furn", "top")).to.equal('class="ps-yt-c-furn ps-yt-f-top"');
	});

	it("leaves out a sprite behind the eye", function () {
		expect(sprite([0, 1, -3.2], "<i/>")).to.equal("");
	});

	it("draws a box's back when it turns toward the eye, shaded as a side: a chair seen from behind keeps its back (2026-11-27)", function () {
		const away = box(freeFrame(0, 2, 0, 1), [-0.2, 0.2], [-0.03, 0.03], [0.5, 1], "wood");
		expect(away).to.include('class="ps-yt-c-wood ps-yt-f-back"');
		expect(away).to.not.include('class="ps-yt-c-wood"');
		const facing = box(freeFrame(0, 2, 0, -1), [-0.2, 0.2], [-0.03, 0.03], [0.5, 1], "wood");
		expect(facing).to.include('class="ps-yt-c-wood"');
		expect(facing).to.not.include("ps-yt-f-back");
	});

	it("draws a soft box: a rounded silhouette and a rounded top, in its colour, for bedding (2026-11-28)", function () {
		const soft = softBox(
			freeFrame(1, 2, 0, -1),
			[-0.3, 0.3],
			[-0.2, 0.2],
			[0.5, 0.65],
			"pillow",
			0.06
		);
		const polys = [...soft.matchAll(/<polygon points="([^"]*)" class="([^"]*)"/g)].map((m) => ({
			n: m[1].trim().split(/\s+/).length,
			cls: m[2],
		}));
		expect(polys.length).to.be.at.least(2);
		expect(polys[0].cls, "the silhouette").to.equal("ps-yt-c-pillow");
		expect(polys[0].n, "rounded, not four corners").to.be.at.least(16);
		const top = polys.find((p) => p.cls === "ps-yt-c-pillow ps-yt-f-top");
		expect(top, "the top").to.not.equal(undefined);
		expect(top!.n, "its rounded corners").to.be.at.least(16);
		// Its top lies on its rounded edge, inside its outline: no plate overhanging it (the user,
		// 2026-11-28: "a weird flat layer on top of the rounded bed objects").
		const pts = (l: string) =>
			l
				.trim()
				.split(/\s+/)
				.map((q) => q.split(",").map(Number));
		const all = [...soft.matchAll(/<polygon points="([^"]*)" class="([^"]*)"/g)];
		const outline = pts(all[0][1]);
		const inside = (q: number[]) => inPolygon(outline, q);
		for (const m of all.slice(1)) {
			pts(m[1]).forEach((q) =>
				expect(inside(q), `${m[2]}: ${q.join(",")} inside the outline`).to.equal(true)
			);
		}
	});
});
