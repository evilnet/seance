/**
 * The yurt's room as one static picture (docs/projects/ps-yurt.md §5, plan 1
 * task 4): every piece of the approved mockup
 * (docs/resources/themes/ps-yurt/mockup.html, `interior` and `PIECES`) drawn
 * through yurt.ts's camera into the design frame, coloured by class
 * (indoor.ts `roomCss` shades them by the minute) and the windows by the
 * plains' own custom properties. What the mockup did with masks, blend-mode
 * rectangles and a brightened copy of the stove is left out: the classes'
 * night mix does it. The light (the glows, the low sun, the stars,
 * the moon) is drawn once and driven by opacity from the minute's levels; the
 * fire, the lamp's flame and the night screen are the only literal colours
 * (`ps-yt-lit`). The windows' weather is a slot (`.ps-yt-weather`) the scene
 * fills for the day (task 5). Pure and Vue-free: mocha loads it directly.
 */
import {rainTiles} from "../psng/rain";
import {WEATHERS, type Weather} from "./engine";
import {FLAME_CORE, FLAME_LAYERS, FLAME_POSES, FLAME_SPACE, flameShape, flameSvg} from "./flames";
import {FIREBOX_BURNING, type RoomColour} from "./indoor";
import {rangesIn} from "./peaks";
import {
	abox,
	arc,
	box,
	circle3,
	hull,
	cylinderSide,
	DESIGN_FRAME,
	depthOf,
	fill,
	freeFrame,
	line3,
	n,
	onWall,
	poly3,
	polyRuns,
	project,
	pts,
	quadratic,
	roundedOutline,
	roofHeightAt,
	ROOM_GEOMETRY,
	softBox,
	sprite,
	strokeAt,
	surface,
	wallFrame,
	wallPt,
	type Frame,
	type P3,
	type Painter,
} from "./yurt";

const {
	radius: R,
	wallHeight: WALL_H,
	crownHeight: CROWN_H,
	crownRadius: CROWN_R,
	near: NEAR,
} = ROOM_GEOMETRY;
const FOCAL = ROOM_GEOMETRY.focal;

/** The pieces along the wall, by angle from the back (0°), + to the right. */
const ROOM: ReadonlyArray<readonly [Piece, number]> = [
	["hooks", -120],
	["washstand", -102],
	["closet", -82],
	["desk", -60],
	["chests", -38],
	["bed", 45],
	["kitchen", 86],
];
/**
 * Each piece along the wall with its half-width, the reach of its widest part from its middle. The
 * wall is round and a piece straight: set square to the wall at its middle, its back corners passed
 * through the wall (2026-11-30: the desk "partly placed on the wall and not squarely on the floor", the
 * bed's far foot post standing in it), so each stands off the wall just so far that they meet it.
 */
export const WALL_PIECES: ReadonlyArray<{kind: Piece; th: number; half: number}> = (
	[
		["hooks", 0.3],
		["washstand", 0.35],
		["closet", 0.48],
		["desk", 0.65],
		["chests", 0.5],
		["bed", 1.17],
		["kitchen", 0.6],
	] as const
).map(([kind, half]) => ({kind, th: ROOM.find(([k]) => k === kind)![1], half}));

/** How far clear of the round wall each piece's back corners stand. */
const WALL_CLEAR = 0.04;

/** A piece's frame along the wall, stood off it so its back corners clear the round wall. */
export function wallPieceFrame(kind: Piece): Frame {
	const {th, half} = WALL_PIECES.find((w) => w.kind === kind)!;
	const fr = wallFrame(th);
	// And a little more, so it reads clear of the wall (2026-11-30: touching, the desk "is still sitting a
	// little bit on the wall").
	const off = R - Math.sqrt(R * R - half * half) + WALL_CLEAR;
	return {...fr, pt: (a, b, c) => fr.pt(a, b + off, c)};
}

/**
 * A soft shade on the floor under a piece, in a frame: `steps` ellipses of black, each `each` opaque,
 * from radii (ra, rb) about (a, b) shrinking by (da, db), so it is darkest at its heart and has no edge.
 */
function underShade(
	fr: Frame,
	[a, b]: readonly [number, number],
	[ra, rb]: readonly [number, number],
	[da, db]: readonly [number, number],
	steps = 4,
	each = 0.1
): string {
	const Under = surface((s, t) => fr.pt(s, t, 0.007));
	let out = "";

	for (let k = 0; k < steps; k++) {
		out += Under.ellipse(
			a,
			b,
			ra - k * da,
			rb - k * db,
			`${cls("black")} opacity="${each}"`,
			40
		);
	}

	return out;
}

const SIDE_WINDOWS = [-60, 69] as const;
const RUG_R = 2.5;
/** The dining table (the user, 2026-11-27): at the middle of the big rug, a little behind the posts. */
export const TABLE = [0, 0.8] as const;
/**
 * Its four legs' angles in the room's xz, from +x (2026-12-01: its four boxes in a cross "just look like
 * cheap cross beam wood"): curved legs splayed from a turned plinth, turned 45° off the eye's line so
 * each shows its curve.
 */
export const TABLE_LEGS: readonly number[] = [0, 1, 2, 3].map(
	(k) =>
		Math.atan2(ROOM_GEOMETRY.eye[2] - TABLE[1], ROOM_GEOMETRY.eye[0] - TABLE[0]) +
		Math.PI / 4 +
		(k * Math.PI) / 2
);
/**
 * Its two chairs, on the table's far side either way, facing it, so the eye sees their seats and backs
 * between the posts (beside them, the posts hid the chairs).
 */
export const CHAIRS = [
	{x: -0.45, z: 1.35, nx: 0.45, nz: -0.55},
	{x: 0.45, z: 1.35, nx: -0.45, nz: -0.55},
] as const;
/**
 * The stereo where the bench stood (the user, 2026-11-28: "replace it with a cool stereo system"): a low
 * walnut console on the rug, turned 30° from the eye toward the room's middle, so its face shows (the
 * footboard and the stove's door both failed seen edge-on).
 */
const STEREO_AT = [-1.65, 0] as const;
const STEREO_FACE =
	Math.atan2(ROOM_GEOMETRY.eye[2] - STEREO_AT[1], ROOM_GEOMETRY.eye[0] - STEREO_AT[0]) +
	(30 * Math.PI) / 180;
export const STEREO = {
	x: STEREO_AT[0],
	z: STEREO_AT[1],
	length: 1.0,
	nx: Math.cos(STEREO_FACE),
	nz: Math.sin(STEREO_FACE),
} as const;
/**
 * The kitchen made a kitchenette and a wet bar (the user, 2026-11-28: "I rather like the idea of both"),
 * along the wall (a, from the kitchen's middle; + toward the door, where a window crops it first) and out
 * from it (b): the bar's bottles on the upper shelf, its glasses hanging under it and tumblers below, a
 * shaker on the counter; the basin with its tap behind it, toward the wall. All short of a = 0.2, which a
 * 1440-wide window still shows; the plates and the cutting board past it.
 */
export const BAR = {
	bottles: [-0.48, -0.385, -0.29, -0.195, -0.1],
	hanging: [-0.5, -0.42, -0.34, -0.26],
	tumblers: [-0.5, -0.43, -0.36],
	shaker: [-0.47, 0.3],
	basin: [0.06, 0.37],
	tap: [0.06, 0.08],
} as const;
/** The back window: 3.1 m wide, from 0.45 m to 1.9 m, flat in the curved wall. */
const WX = 1.55;
const WY0 = 0.45;
const WY1 = 1.9;
const FR = 0.08;
const ZW = Math.sqrt(R * R - WX * WX) - 0.02;

/**
 * The back curtains' rod (the user, 2026-11-19: it floated): across the curtains' heads, under the
 * lattice's top on screen, a finial just past each curtain, on two brackets to the wall. The wall curves
 * forward of the window's plane past the window, so the rod stands forward enough to clear it there.
 */
export const CURTAIN_ROD = {height: 1.95, end: 1.95, depth: 3.45} as const;
/**
 * The stove (the user, 2026-11-27): on the right, between the bed and the kitchen, as the outside yurt's
 * pipe stands on its roof's right slope; on its hearth plate wholly on the big rug (the user's rule for
 * the table, 2026-11-14), so as far right as that allows. Its pipe rises through the roof, not the crown.
 */
export const STOVE = {x: 1.75, z: 0.5, r: 0.38, plate: 0.6} as const;
/**
 * The way the stove faces: its door to the room's middle (the user, 2026-11-30: turned to the eye, it
 * "faces the viewer too much - it's the wrong angle for the front of the stove"), about 50° from the eye,
 * so its door and fire show on its side toward the room.
 */
export const STOVE_FACE = Math.atan2(0 - STOVE.z, 0 - STOVE.x);
/**
 * The wood basket, beside the stove on its side toward the eye (the user, 2026-11-30: before the stove
 * turned, it stood in its door's way), square to the way the door faces, off the hearth plate and on
 * the rug; clear of the stove on screen as well, since the stove is drawn again over its glow and would
 * cover it.
 */
export const BASKET = (() => {
	const t = STOVE_FACE + Math.PI / 2;
	return [STOVE.x + 0.92 * Math.cos(t), STOVE.z + 0.92 * Math.sin(t)] as const;
})();
/** The way to the eye from the stove: what of it is nearest the eye, for its place among what stands. */
const STOVE_TO_EYE = Math.atan2(ROOM_GEOMETRY.eye[2] - STOVE.z, ROOM_GEOMETRY.eye[0] - STOVE.x);
/** A point on the stove: `a` to its right as the eye sees it, `b` toward the eye, at height `y`. */
const onStove = (a: number, y: number, b: number): P3 => [
	STOVE.x - a * Math.sin(STOVE_FACE) + b * Math.cos(STOVE_FACE),
	y,
	STOVE.z + a * Math.cos(STOVE_FACE) + b * Math.sin(STOVE_FACE),
];
/** The bed's half-length along the wall. */
const BED_L = 1.08;
/** The quilt's top, where the pillows lie. */
const QUILT_TOP = 0.575;
/**
 * The bed's measures (2026-11-27/29): a four-poster's head posts over its headboard; the wall rug centred
 * over it; a slim mattress (not drawn: the quilt covers it), the quilt over it and the pillows lying on
 * the quilt; the quilt's pattern centred on the part that shows, between the pillows and the throw.
 */
export const BED = {
	headPost: 1.52,
	headPeak: 1.42,
	rugOffset: 0,
	mattressBottom: 0.36,
	mattressTop: 0.54,
	quiltTop: QUILT_TOP,
	// The frame's foot, where the head- and footboards start too: below it the posts stand free as legs
	// (2026-11-30: the footboard down to the floor read as "a strange connector shape between the bed feet").
	railFoot: 0.16,
	boardFoot: 0.16,
	// The quilt covers the mattress whole (2026-11-29: "I can see the mattress under the pillows through
	// the blanket/comforter"): from the headboard, under the pillows, and over its sides to below its foot.
	quiltHem: 0.33,
	quiltStart: -BED_L + 0.03,
	pillowStart: -BED_L + 0.08,
	pillowEnd: -BED_L + 0.46,
	pillowBottom: QUILT_TOP,
	throwStart: BED_L - 0.44,
	patternCentre: (-BED_L + 0.46 + BED_L - 0.44) / 2,
} as const;
/**
 * The stove's four feet, turned with it: two either side of its door, two behind (they stood at the
 * angles they had facing the door from the middle, so its base and its door faced different ways).
 */
export const STOVE_FEET: ReadonlyArray<readonly [number, number]> = [-2.4, -0.75, 0.9, 2.55].map(
	(a) => {
		const t = a + STOVE_FACE + Math.PI / 2;
		return [STOVE.x + Math.cos(t) * 0.3, STOVE.z + Math.sin(t) * 0.3] as const;
	}
);
/** The stove's pipe: a little behind its middle, rising to the roof above it. */
export const PIPE = (() => {
	const [x, , z] = onStove(0, 0, -0.1);
	// It ends at the roof's lowest point round it (the roof slopes down away from the crown), so it never
	// pokes through the roof; the trim plate covers the rest (2026-11-30).
	return {x, z, top: roofHeightAt(Math.hypot(x, z) + 0.075)} as const;
})();

/** The clips of the three windows' panes, which the windows' weather (task 5) is clipped to. */
export const WINDOW_CLIPS = ["ps-yt-win-back", "ps-yt-win-left", "ps-yt-win-right"] as const;

type Piece = "closet" | "bed" | "chests" | "desk" | "kitchen" | "washstand" | "hooks";

/** Every piece's class, in the markup as `ps-yt-p-<name>`. */
export const ROOM_PIECES: readonly string[] = [
	"closet",
	"desk",
	"chests",
	"bed",
	"kitchen",
	"washstand",
	"hooks",
	"stove",
	"table",
	"chair",
	"stereo",
	"rug",
	"crown",
	"window-back",
	"window-left",
	"window-right",
	"curtains",
].map((p) => `ps-yt-p-${p}`);

/** A class for a fill colour, a stroke colour, or both, and any further classes. */
function cls(fillKey?: RoomColour, strokeKey?: RoomColour, more = ""): string {
	return `class="${[fillKey && `ps-yt-c-${fillKey}`, strokeKey && `ps-yt-s-${strokeKey}`, more]
		.filter(Boolean)
		.join(" ")}"`;
}

const piece = (name: string, body: string) => `<g class="ps-yt-p-${name}">${body}</g>`;
const LIT = 'class="ps-yt-lit"';

/* ---------- small round things, drawn flat at their place ---------- */
const PLANT = {
	pot: "M-9,0 L-7,-12 L7,-12 L9,0 Z",
	leaves: "M0,-12 C-12,-20 -14,-30 -6,-34 C-2,-26 0,-20 0,-12 C2,-24 8,-32 14,-30 C12,-22 6,-16 0,-12",
};
const SPR = {
	bowl: `<path d="M-8,-5 a8,5 0 0 0 16,0 Z" ${cls("china")}/>`,
	mug: `<rect x="-7" y="-14" width="14" height="14" rx="2" ${cls(
		"cream"
	)}/><path d="M7,-11 a4,4 0 0 1 0,8" fill="none" ${cls(
		undefined,
		"cream"
	)} stroke-width="2.4"/>`,
	plant: `<path d="${PLANT.pot}" ${cls("clay")}/><path d="${PLANT.leaves}" ${cls("leaf")}/>`,
	// The bar's bottles (2026-11-28): a wine, a whisky, a gin, a liqueur and a rum, each with its label.
	wine: `<path d="M-3.4,0 L-3.4,-11 C-3.4,-14 -1.3,-14.5 -1.3,-17 L-1.3,-21 L1.3,-21 L1.3,-17 C1.3,-14.5 3.4,-14 3.4,-11 L3.4,0 Z" ${cls(
		"green"
	)}/><rect x="-3.4" y="-8.5" width="6.8" height="4.5" ${cls(
		"cream"
	)}/><rect x="-1.5" y="-21.5" width="3" height="3" ${cls("rug")}/>`,
	whisky: `<path d="M-4.2,0 L-4.2,-11 L-2.6,-13 L-1.2,-13 L-1.2,-17 L1.2,-17 L1.2,-13 L2.6,-13 L4.2,-11 L4.2,0 Z" ${cls(
		"jarAmber"
	)}/><rect x="-3.2" y="-8.5" width="6.4" height="4.5" ${cls(
		"cream"
	)}/><rect x="-1.6" y="-19.5" width="3.2" height="2.6" ${cls("woodD")}/>`,
	gin: `<path d="M-3.6,0 L-3.6,-12 C-3.6,-14.5 -1.2,-15 -1.2,-17.5 L-1.2,-20 L1.2,-20 L1.2,-17.5 C1.2,-15 3.6,-14.5 3.6,-12 L3.6,0 Z" ${cls(
		"mirror"
	)}/><rect x="-2.6" y="-8" width="5.2" height="4" ${cls(
		"blue"
	)}/><rect x="-1.4" y="-21" width="2.8" height="1.6" ${cls("tin")}/>`,
	liqueur: `<path d="M-4,0 C-5,-4.5 -4.6,-9 -1.3,-11 L-1.3,-16 L1.3,-16 L1.3,-11 C4.6,-9 5,-4.5 4,0 Z" ${cls(
		"thermos"
	)}/><rect x="-1.5" y="-17.5" width="3" height="2" ${cls("gold")}/>`,
	rum: `<path d="M-3.8,0 L-3.8,-10 L-1.4,-12.5 L-1.4,-16 L1.4,-16 L1.4,-12.5 L3.8,-10 L3.8,0 Z" ${cls(
		"woodRed"
	)}/><rect x="-3.8" y="-7.5" width="7.6" height="3.5" ${cls(
		"gold"
	)}/><rect x="-1.6" y="-17.5" width="3.2" height="2" ${cls("woodD")}/>`,
	// A wine glass hanging upside down from the rack, its foot at the anchor; a tumbler; one with a drink.
	glassHang: `<path d="M-2.6,0 L2.6,0 L0.4,0.7 L0.4,5 C2.8,5.6 3.4,8 3.2,12 L-3.2,12 C-3.4,8 -2.8,5.6 -0.4,5 L-0.4,0.7 Z" ${cls(
		"mirror"
	)} opacity=".8"/>`,
	tumbler: `<rect x="-2.6" y="-7" width="5.2" height="7" rx=".6" ${cls(
		"mirror"
	)} opacity=".85"/>`,
	drink: `<rect x="-2.8" y="-7.5" width="5.6" height="7.5" rx=".7" ${cls(
		"mirror"
	)} opacity=".8"/><rect x="-2.3" y="-4.6" width="4.6" height="4.2" ${cls("jarAmber")}/>`,
	shaker: `<path d="M-3.2,0 L-4,-11 L4,-11 L3.2,0 Z" ${cls(
		"tin"
	)}/><path d="M-3.4,-11 L-2.4,-15 L2.4,-15 L3.4,-11 Z" ${cls(
		"tinL"
	)}/><rect x="-1.2" y="-17" width="2.4" height="2" rx=".6" ${cls("tin")}/>`,
	lemon: `<ellipse cx="0" cy="-2.2" rx="3.2" ry="2.4" ${cls("gold")}/>`,
	// The sink's tap: a gooseneck, its spout over the basin (toward the room), a lever on its side.
	tap: `<path d="M0,0 L0,-17 C0,-23 -7,-23 -7,-17 L-7,-15" fill="none" ${cls(
		undefined,
		"tin"
	)} stroke-width="1.6" stroke-linecap="round"/><path d="M0,-9 L3.5,-11" fill="none" ${cls(
		undefined,
		"tin"
	)} stroke-width="1.2" stroke-linecap="round"/><rect x="-2" y="-1.5" width="4" height="1.5" ${cls(
		"tin"
	)}/>`,
	bowls: `<path d="M-12,-10 h24 l-3,10 h-18 Z" ${cls(
		"china"
	)}/><path d="M-9,-18 h18 l-2,8 h-14 Z" ${cls("chinaB")}/>`,
	cups: `<rect x="-8" y="-14" width="16" height="14" rx="3" ${cls(
		"blue"
	)}/><rect x="10" y="-14" width="16" height="14" rx="3" ${cls(
		"cream"
	)}/><rect x="28" y="-14" width="14" height="14" rx="3" ${cls("green")}/>`,
	basin: `<path d="M-22,-12 h44 l-6,12 h-32 Z" ${cls(
		"tin"
	)}/><ellipse cx="0" cy="-12" rx="22" ry="4" ${cls("tinL")}/>`,
	jug: `<path d="M-7,0 L-9,-20 Q0,-26 9,-20 L7,0 Z" ${cls(
		"cream"
	)}/><path d="M9,-18 q7,4 0,12" ${cls(undefined, "cream")} stroke-width="2.5" fill="none"/>`,
	finial: `<circle cx="0" cy="-6" r="6" ${cls("gold")}/><circle cx="-2" cy="-8" r="2" ${cls(
		"white"
	)} opacity=".4"/>`,
	kettle: `<g transform="translate(0,-15)"><path d="M18,-2 C30,-6 34,-14 38,-16 L36,-12 C32,-6 26,2 18,4 Z" ${cls(
		"copper"
	)}/><ellipse cx="0" cy="0" rx="23" ry="15" ${cls(
		"copper"
	)}/><ellipse cx="-6" cy="-5" rx="10" ry="4" ${cls(
		"white"
	)} opacity=".2"/><ellipse cx="0" cy="-13" rx="11" ry="3.5" ${cls(
		"copperD"
	)}/><circle cx="0" cy="-17" r="3" ${cls(
		"iron"
	)}/><path d="M-16,-8 Q0,-34 16,-8" fill="none" ${cls(
		undefined,
		"iron"
	)} stroke-width="2.5"/></g>`,
	pot: `<g transform="translate(0,-28)"><rect x="-24" y="0" width="48" height="28" rx="4" ${cls(
		"potIron"
	)}/><rect x="-24" y="3" width="48" height="3" ${cls(
		"white"
	)} opacity=".12"/><ellipse cx="0" cy="0" rx="25" ry="5" ${cls(
		"potIronL"
	)}/><rect x="-31" y="6" width="7" height="4" rx="2" ${cls(
		"potIron"
	)}/><rect x="24" y="6" width="7" height="4" rx="2" ${cls("potIron")}/></g>`,
	steam: `<g fill="none" ${cls(
		undefined,
		"white"
	)} stroke-width="2" stroke-linecap="round" opacity=".45"><path d="M-6,-34 q-6,-12 2,-22 q8,-10 0,-22"/><path d="M6,-36 q6,-12 -2,-22 q-6,-9 2,-18"/></g>`,
	teapot: `<g transform="translate(0,-11)"><path d="M12,-4 C20,-6 24,-14 27,-15" ${cls(
		undefined,
		"blue"
	)} stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M-12,-6 a7,8 0 0 0 0,12" ${cls(
		undefined,
		"blue"
	)} stroke-width="3" fill="none"/><ellipse cx="0" cy="0" rx="14" ry="11" ${cls(
		"blue"
	)}/><ellipse cx="-4" cy="-4" rx="6" ry="3" ${cls(
		"white"
	)} opacity=".25"/><ellipse cx="0" cy="-10" rx="7" ry="2.5" ${cls(
		"blueD"
	)}/><circle cx="0" cy="-13" r="2.4" ${cls("cream")}/></g>`,
	dumplings:
		`<g transform="translate(0,-3)"><ellipse cx="0" cy="0" rx="24" ry="6" ${cls("dough")}/>` +
		[
			[-9, -3],
			[2, -4],
			[12, -3],
			[-3, -7],
			[8, -7],
		]
			.map(
				([x, y]) =>
					`<ellipse cx="${x}" cy="${y}" rx="6" ry="3.5" ${cls("doughL", "doughEdge")}/>`
			)
			.join("") +
		`<path d="M-4,-14 q-4,-8 2,-14 M6,-14 q4,-8 -2,-14" ${cls(
			undefined,
			"white"
		)} stroke-width="1.8" fill="none" opacity=".5"/></g>`,
	tbowl: `<g transform="translate(0,-3)"><path d="M-10,-4 a10,7 0 0 0 20,0 Z" ${cls(
		"china"
	)}/><path d="M-10,-4 h20" ${cls(undefined, "blue")} stroke-width="2"/></g>`,
};

/** Where the lit things stand, found while the pieces are drawn. */
interface Lights {
	lamp?: P3;
	screen?: P3;
	/** The table lamp's shade lit from within, for the night (in the lamp's glow, at its level). */
	lampLit?: string;
	screenFace?: string;
}

/** A chair in a frame turned toward what it serves (b toward it): legs, seat, and a back away from it. */
type Span = readonly [number, number];

/** A part of a piece built of boxes in its own frame: along it (a), toward where it faces (b), up (c). */
interface Part {
	part: string;
	a: Span;
	b: Span;
	c: Span;
	colour: RoomColour;
}

/**
 * The parts drawn from the ground up, by the height each starts at (the legs, then the seat, then what
 * stands on it), and far to near among those that start alike, so the nearer covers the farther and
 * nothing that stands on a part is hidden under it.
 */
function partsInFrame(fr: Frame, parts: readonly Part[]): string {
	const mid = (q: Span) => (q[0] + q[1]) / 2;
	const depth = (p: Part) => depthOf(fr.pt(mid(p.a), mid(p.b), mid(p.c)));
	return [...parts]
		.sort((p, q) => p.c[0] - q.c[0] || depth(q) - depth(p))
		.map((p) => box(fr, p.a, p.b, p.c, p.colour))
		.join("");
}

/**
 * A chair, whole (the user, 2026-11-27: "the backs of chairs missing"): four legs, a seat with its
 * thickness, a back of two posts, a top rail and two slats, its back away from where it faces.
 */
export const CHAIR_PARTS: readonly Part[] = [
	...(
		[
			[-0.19, -0.19],
			[0.15, -0.19],
			[-0.19, 0.15],
			[0.15, 0.15],
		] as const
	).map(
		([a, b]): Part => ({
			part: "leg",
			a: [a, a + 0.04],
			b: [b, b + 0.04],
			c: [0, 0.45],
			colour: "wood",
		})
	),
	{part: "seat", a: [-0.21, 0.21], b: [-0.21, 0.21], c: [0.45, 0.495], colour: "woodL"},
	{part: "post", a: [-0.2, -0.16], b: [-0.21, -0.17], c: [0.495, 0.97], colour: "wood"},
	{part: "post", a: [0.16, 0.2], b: [-0.21, -0.17], c: [0.495, 0.97], colour: "wood"},
	{part: "rail", a: [-0.16, 0.16], b: [-0.205, -0.175], c: [0.86, 0.95], colour: "woodL"},
	{part: "slat", a: [-0.09, -0.05], b: [-0.2, -0.18], c: [0.495, 0.86], colour: "wood"},
	{part: "slat", a: [0.05, 0.09], b: [-0.2, -0.18], c: [0.495, 0.86], colour: "wood"},
];

function chair(fr: Frame): string {
	return piece("chair", partsInFrame(fr, CHAIR_PARTS));
}

/**
 * A turned cast-iron foot of the stove (2026-11-30: "work on the look of the stove feet", square blocks
 * standing square to the room however the stove turned): a bun pad on the floor, a slim shaft with a
 * brass ring like the body's bands, and a flange meeting the body; round, so right from every side.
 */
function stoveFoot(x: number, z: number): string {
	const iron = 'fill="url(#ps-yt-iron)"';
	return (
		`<g class="ps-yt-stovefoot">` +
		cylinderSide(x, z, 0.046, 0, 0.035, iron) +
		poly3(circle3(x, 0.035, z, 0.046, 16), cls("ironTopL")) +
		cylinderSide(x, z, 0.026, 0.035, 0.13, iron) +
		cylinderSide(x, z, 0.033, 0.075, 0.092, 'fill="url(#ps-yt-brass)"') +
		cylinderSide(x, z, 0.05, 0.13, 0.15, iron) +
		`</g>`
	);
}

/**
 * One of the dining table's legs at angle `a` (TABLE_LEGS): from the plinth it sweeps out and down to a
 * toe that turns up a little, thinning as it goes, on a turned pad; a carved bead runs along its top. Its
 * faces are drawn far to near: the far side, the toe's end when it faces the eye, the top, the near side.
 */
function tableLeg(a: number): string {
	const [tx, tz] = TABLE;
	const [dx, dz] = [Math.cos(a), Math.sin(a)];
	const K = 14;
	const ts = Array.from({length: K + 1}, (_, i) => i / K);
	const smooth = (e0: number, e1: number, t: number) => {
		const k = Math.min(1, Math.max(0, (t - e0) / (e1 - e0)));
		return k * k * (3 - 2 * k);
	};
	const r = (t: number) => 0.075 + 0.255 * t;
	const top = (t: number) => 0.05 + 0.2 * (1 - t) ** 1.5 + 0.012 * smooth(0.8, 1, t);
	const bottom = (t: number) => 0.024 + 0.106 * (1 - t) ** 2.2;
	const w = (t: number) => 0.056 - 0.02 * t;
	const at = (t: number, y: number, side: number): P3 => [
		tx + dx * r(t) - dz * side * (w(t) / 2),
		y,
		tz + dz * r(t) + dx * side * (w(t) / 2),
	];
	const sideFace = (side: number) =>
		poly3(
			[
				...ts.map((t) => at(t, top(t), side)),
				...[...ts].reverse().map((t) => at(t, bottom(t), side)),
			],
			fill("furnD", "side")
		);
	const [far, near] = [-1, 1].sort(
		(p, q) => depthOf(at(0.5, top(0.5), q)) - depthOf(at(0.5, top(0.5), p))
	);
	const toe = at(1, top(1), 0);
	const eye = ROOM_GEOMETRY.eye;
	const endFaces = dx * (eye[0] - toe[0]) + dz * (eye[2] - toe[2]) > 0;
	const [px, pz] = [tx + dx * r(0.94), tz + dz * r(0.94)];
	const pad = hull([
		...circle3(px, 0, pz, 0.026, 20).map(project),
		...circle3(px, 0.026, pz, 0.03, 20).map(project),
	]);
	return (
		'<g class="ps-yt-tableleg">' +
		`<polygon points="${pts(pad)}" class="ps-yt-c-furnD ps-yt-f-side ps-yt-toe"/>` +
		sideFace(far) +
		(endFaces
			? poly3(
					[
						at(1, top(1), -1),
						at(1, top(1), 1),
						at(1, bottom(1), 1),
						at(1, bottom(1), -1),
					],
					fill("furnD")
			  )
			: "") +
		poly3(
			[
				...ts.map((t) => at(t, top(t), -1)),
				...[...ts].reverse().map((t) => at(t, top(t), 1)),
			],
			fill("furnD", "top")
		) +
		sideFace(near) +
		polyRuns(
			ts.filter((t) => t > 0.08 && t < 0.92).map((t) => at(t, top(t) + 0.002, 0)),
			`fill="none" ${cls(undefined, "furnL")} opacity=".55"`,
			0.007
		) +
		"</g>"
	);
}

/** The turned plinth at the foot of the table's column, where its legs meet: a solid, its top shaded. */
function tablePlinth(): string {
	const [tx, tz] = TABLE;
	const rings: Array<[number, number]> = [
		[0.0, 0.1],
		[0.12, 0.104],
		[0.18, 0.096],
		[0.24, 0.082],
		[0.27, 0.074],
	];
	const body = hull(rings.flatMap(([y, rr]) => circle3(tx, y, tz, rr, 28).map(project)));
	// Its bead runs round the half that faces the eye; the solid hides the rest.
	const toEye = Math.atan2(ROOM_GEOMETRY.eye[2] - tz, ROOM_GEOMETRY.eye[0] - tx);
	return (
		`<polygon points="${pts(body)}" class="ps-yt-c-furnD ps-yt-f-side ps-yt-plinth"/>` +
		poly3(circle3(tx, 0.27, tz, 0.074, 28), fill("furnD", "top")) +
		polyRuns(
			Array.from({length: 17}, (_, i): P3 => {
				const ph = toEye - Math.PI / 2 + (Math.PI * i) / 16;
				return [tx + 0.097 * Math.cos(ph), 0.18, tz + 0.097 * Math.sin(ph)];
			}),
			`fill="none" ${cls(undefined, "furnL")} opacity=".5"`,
			0.006
		)
	);
}

/**
 * The table lamp on the chests (2026-11-30: the oil lamp's flame, flickering only, read as a candle that
 * did not burn): a brass foot, a blue ceramic body, a brass stem and a cream fabric shade, a truncated cone
 * open at its top, its inside in shade, as solids drawn from the foot up; and, for the night, its shade
 * lit from within and its opening brighter, drawn in the lamp's glow at its level. Nothing of it moves.
 */
function tableLamp(fr: Frame, a: number, b: number, c0: number): {svg: string; lit: string} {
	const [x, , z] = fr.pt(a, b, 0);
	const ring = (y: number, r: number) => circle3(x, y, z, r, 24).map(project);
	const low = c0 + 0.17;
	const high = c0 + 0.31;
	const shade = pts(hull([...ring(low, 0.105), ...ring(high, 0.068)]));
	const opening = poly3(circle3(x, high, z, 0.068, 24), fill("cream", "side"));
	return {
		svg:
			`<g class="ps-yt-tablelamp">` +
			cylinderSide(x, z, 0.06, c0, c0 + 0.018, cls("gold")) +
			poly3(circle3(x, c0 + 0.018, z, 0.06, 20), fill("gold", "top")) +
			cylinderSide(x, z, 0.05, c0 + 0.018, c0 + 0.12, cls("blue")) +
			poly3(circle3(x, c0 + 0.12, z, 0.05, 20), fill("blue", "top")) +
			cylinderSide(x, z, 0.009, c0 + 0.12, low + 0.02, cls("gold")) +
			`<polygon points="${shade}" class="ps-yt-c-cream"/>` +
			opening +
			`</g>`,
		lit:
			`<polygon points="${shade}" fill="#ffd894" class="ps-yt-lit" opacity=".88"/>` +
			poly3(circle3(x, high, z, 0.068, 24), 'fill="#fff3d0" class="ps-yt-lit"'),
	};
}

/**
 * A wine bottle lying on its side on a plane square to the eye's view of the cooler (metres along it,
 * height), its base at s0, its neck toward `dir` (2026-11-30): its outline whole (a body with a rounded
 * base, a shoulder, a neck), its lower half in its glass's shade, a label, its foil and a glint along it;
 * one further back is shaded whole.
 */
function bottleSide(
	P: Painter,
	s0: number,
	t0: number,
	dir: 1 | -1,
	glass: RoomColour,
	foil: RoomColour,
	behind = false
): string {
	const r = 0.034;
	const body = 0.17;
	const neckR = 0.012;
	const tip = body + 0.045 + 0.07;
	const at = (u: number) => s0 + dir * u;
	const span = (u0: number, u1: number): [number, number] => [
		Math.min(at(u0), at(u1)),
		Math.max(at(u0), at(u1)),
	];
	const upper: Array<[number, number]> = [
		[at(0), t0 + r * 0.6],
		[at(0.006), t0 + r * 0.92],
		[at(0.016), t0 + r],
		[at(body), t0 + r],
		...quadratic(
			[at(body), t0 + r],
			[at(body + 0.036), t0 + r],
			[at(body + 0.045), t0 + neckR]
		),
		[at(tip), t0 + neckR],
	];
	const outline = [
		...upper,
		...[...upper].reverse().map(([u, t]): [number, number] => [u, 2 * t0 - t]),
	];
	const [l0, l1] = span(0.02, body - 0.02);
	const [f0, f1] = span(tip - 0.035, tip);
	const [g0, g1] = span(0.03, body - 0.012);
	// Rounded (2026-11-30: "can you make the wine bottles more 3d?"): the label and the foil, then a shade
	// across the whole bottle from a highlight along its top to shadow beneath (ps-yt-bottle-round, its
	// stops in the hour's light), over them so they wrap round it; a glint; its base's round end.
	return (
		`<g class="ps-yt-winebottle">` +
		P.poly(outline, behind ? fill(glass, "side") : cls(glass)) +
		P.rect(l0 + 0.02, t0 - 0.022, l1 - 0.03, t0 + 0.022, cls(behind ? "rugB" : "cream")) +
		P.rect(f0, t0 - neckR - 0.002, f1, t0 + neckR + 0.002, cls(foil)) +
		P.poly(outline, `fill="url(#ps-yt-bottle-round)" opacity="${behind ? 0.7 : 1}"`) +
		P.rect(
			g0,
			t0 + r * 0.5,
			g1,
			t0 + r * 0.66,
			`${cls("white")} opacity="${behind ? 0.12 : 0.34}"`
		) +
		P.ellipse(at(0.004), t0, 0.006, r * 0.86, fill(glass, "side"), 16) +
		`</g>`
	);
}

/**
 * A clay vase of dried feather grass, the steppe's (2026-11-30: in place of a picture of the mountains the
 * window already shows): its round body, shoulder and neck, its mouth dark, and five stalks rising from it,
 * fanned, each with its plume.
 */
function featherVase(fr: Frame, a: number, b: number, c0: number): string {
	const [x, , z] = fr.pt(a, b, 0);
	const P = surface((s, t) => fr.pt(a + s, b, t));
	const mouth = c0 + 0.15;
	let grass = "";

	for (const [dx, h, lean] of [
		[-0.02, 0.34, -0.11],
		[-0.01, 0.41, -0.05],
		[0, 0.45, 0.01],
		[0.01, 0.39, 0.07],
		[0.02, 0.32, 0.13],
	] as const) {
		const top: [number, number] = [dx + lean, mouth + h];
		grass += P.line(
			[[dx, mouth], ...quadratic([dx, mouth], [dx + lean * 0.2, mouth + h * 0.6], top)],
			`fill="none" ${cls(undefined, "gold")} stroke-width="${strokeAt(
				P,
				0,
				mouth + 0.2,
				0.004
			)}"`
		);
		grass += P.ellipse(top[0] - lean * 0.12, top[1] - 0.045, 0.012, 0.05, cls("rugB"));
	}

	return (
		`<g class="ps-yt-vase">` +
		cylinderSide(x, z, 0.042, c0, c0 + 0.1, cls("clay")) +
		poly3(circle3(x, c0 + 0.1, z, 0.042, 18), fill("clay", "top")) +
		cylinderSide(x, z, 0.02, c0 + 0.1, mouth, cls("clay")) +
		poly3(circle3(x, mouth, z, 0.02, 14), fill("clay", "side")) +
		grass +
		`</g>`
	);
}

/** The logs standing in the wood basket: [x, z] from its middle, radius, height of the top. */
const BASKET_LOGS: ReadonlyArray<readonly [number, number, number, number]> = [
	[-0.065, 0.06, 0.044, 0.4],
	[0.06, 0.065, 0.04, 0.43],
	[0, -0.01, 0.05, 0.37],
	[-0.06, -0.07, 0.042, 0.34],
	[0.07, -0.05, 0.044, 0.41],
];

/**
 * The wood basket in the round (2026-11-30: the flat picture "looks unusually 2D"): a wicker body
 * 0.18 m in radius and 0.26 m high, its stakes and three woven bands, a rim, its inside dark through
 * the opening; five logs standing in it, their pale ends up, drawn far to near, the body's front over
 * their feet.
 */
function woodBasket(): string {
	const [bx, bz] = BASKET;
	const BR = 0.18;
	const H = 0.26;
	const eye = ROOM_GEOMETRY.eye;
	const face = Math.atan2(eye[2] - bz, eye[0] - bx);
	// The body's surface, s along it from the side facing the eye, at height t.
	const Side = surface((sa, t): P3 => {
		const ph = face + sa / BR;
		return [bx + (BR + 0.002) * Math.cos(ph), t, bz + (BR + 0.002) * Math.sin(ph)];
	});
	const logs = BASKET_LOGS.map(([dx, dz, r, h]) => ({x: bx + dx, z: bz + dz, r, h}))
		.sort((p, q) => depthOf([q.x, q.h, q.z]) - depthOf([p.x, p.h, p.z]))
		.map(
			(l) =>
				cylinderSide(l.x, l.z, l.r, 0.05, l.h, cls("log")) +
				poly3(circle3(l.x, l.h, l.z, l.r, 16), cls("logEnd")) +
				poly3(
					circle3(l.x, l.h + 0.001, l.z, l.r * 0.55, 12),
					`fill="none" ${cls(undefined, "log")} stroke-width="0.8"`
				)
		)
		.join("");
	let weave = "";

	for (let sa = -0.21; sa <= 0.215; sa += 0.06) {
		weave += Side.rect(sa - 0.006, 0, sa + 0.006, H - 0.02, cls("wickerD"));
	}

	for (const t of [0.06, 0.13, 0.2]) {
		weave += cylinderSide(bx, bz, BR + 0.003, t, t + 0.016, cls("wickerD"));
	}

	return (
		poly3(circle3(bx, H + 0.015, bz, BR + 0.01, 24), cls("wicker")) +
		poly3(circle3(bx, H + 0.016, bz, BR - 0.01, 24), cls("wickerD")) +
		logs +
		cylinderSide(bx, bz, BR, 0, H, cls("wicker")) +
		weave +
		cylinderSide(bx, bz, BR + 0.01, H - 0.015, H + 0.015, cls("wickerD"))
	);
}

/** The sleeves' spines on the stereo's shelves, in turn. */
const SPINES: readonly RoomColour[] = [
	"rug",
	"cream",
	"blue",
	"gold",
	"green",
	"curtain",
	"rugB",
	"woodL",
];

/**
 * The stereo (2026-11-28): a walnut console, its front a shelf of records either side
 * of a receiver (a brushed face, two amber meters with their needles, a row of knobs) over a tape deck;
 * on its top a turntable, a record on its platter and its arm across it, between two speakers, each a
 * cone in its surround and a tweeter on a dark grille; it rolls on four casters. What stands on the top
 * is drawn far to near.
 * Drawn at four fifths of the measures below (a whole size, it outweighed the stove).
 */
function stereo(at: Frame): string {
	const SCALE = 0.8;
	const fr: Frame = {...at, pt: (a, b, c) => at.pt(SCALE * a, SCALE * b, SCALE * c)};
	const thin = (S: Painter, a: number, t: number, w: number) =>
		`stroke-width="${strokeAt(S, a, t, w)}"`;
	const shelf = (S: Painter, a0: number, a1: number) => {
		let out = S.rect(a0, 0.14, a1, 0.48, cls("woodD"));
		let k = 0;

		for (let a = a0 + 0.012; a + 0.02 <= a1 - 0.008; a += 0.024) {
			const h = 0.26 + ((k * 7) % 5) * 0.013;
			out += S.rect(a, 0.15, a + 0.02, 0.15 + h, cls(SPINES[(k * 3) % SPINES.length]));
			k++;
		}

		return out;
	};
	const front = (S: Painter) =>
		shelf(S, -0.56, -0.22) +
		shelf(S, 0.22, 0.56) +
		S.rect(-0.19, 0.3, 0.19, 0.48, cls("tin")) +
		[-0.09, 0.09]
			.map(
				(m) =>
					S.rect(m - 0.065, 0.39, m + 0.065, 0.455, cls("jarAmber")) +
					S.line(
						[
							[m, 0.395],
							[m + 0.03, 0.447],
						],
						`${cls(undefined, "ironD")} ${thin(S, m, 0.42, 0.006)}`
					)
			)
			.join("") +
		[-0.14, -0.07, 0, 0.07, 0.14].map((a) => S.circle(a, 0.34, 0.016, cls("ironD"))).join("") +
		S.rect(-0.19, 0.15, 0.19, 0.28, cls("ironD")) +
		S.rect(-0.12, 0.18, 0.12, 0.25, cls("ironMid")) +
		S.circle(-0.05, 0.215, 0.018, cls("tin")) +
		S.circle(0.05, 0.215, 0.018, cls("tin"));
	const speaker = (a0: number, a1: number) => {
		const m = (a0 + a1) / 2;
		return box(fr, [a0, a1], [-0.17, 0.17], [0.55, 0.93], "woodD", {
			front: (S) =>
				S.rect(a0 + 0.02, 0.57, a1 - 0.02, 0.91, cls("monitor")) +
				S.circle(m, 0.69, 0.105, cls("ironRing")) +
				S.circle(m, 0.69, 0.092, cls("ironMid")) +
				S.circle(m, 0.69, 0.032, cls("ironRing")) +
				S.circle(m, 0.84, 0.036, cls("ironMid")) +
				S.circle(m, 0.84, 0.013, cls("tin")),
		});
	};
	// The turntable (2026-11-30: its arm "looks unusually flat", a line painted on the deck): a plinth;
	// the platter a low cylinder with the record and its label on it; the arm raised over the record on
	// a pivot post, a counterweight behind it and the headshell at its tip, its shadow on the record.
	const plinth = box(fr, [-0.22, 0.22], [-0.16, 0.16], [0.55, 0.6], "woodL");
	const y = (c: number) => c * SCALE;
	const [px, , pz] = fr.pt(-0.04, 0, 0);
	const pr = 0.125 * SCALE;
	const platter =
		cylinderSide(px, pz, pr, y(0.6), y(0.615), cls("ironD")) +
		poly3(circle3(px, y(0.615), pz, pr, 32), cls("monitor")) +
		poly3(
			circle3(px, y(0.6155), pz, 0.09 * SCALE, 28),
			`fill="none" ${cls(undefined, "ironMid")} stroke-width="0.6"`
		) +
		poly3(circle3(px, y(0.616), pz, 0.04 * SCALE, 16), cls("rug")) +
		poly3(circle3(px, y(0.6165), pz, 0.007 * SCALE, 8), cls("tinL"));
	// The arm runs across the eye's view, from a pivot right of the platter: running toward the eye it
	// foreshortened to a stub.
	const pivot = fr.pt(0.185, 0.02, 0);
	const tip = fr.pt(0.06, -0.02, 0);
	const len = Math.hypot(tip[0] - pivot[0], tip[2] - pivot[2]);
	// A frame whose `a` runs from the pivot to the tip.
	const along = freeFrame(
		pivot[0],
		pivot[2],
		(tip[2] - pivot[2]) / len,
		-(tip[0] - pivot[0]) / len
	);
	const Deck = surface((a, b) => fr.pt(a, b, 0.6165));
	const arm =
		Deck.line(
			[
				[0.185, 0.02],
				[0.06, -0.02],
			],
			`${cls(undefined, "black")} opacity=".3" ${thin(Deck, 0.12, 0, 0.012)}`
		) +
		box(along, [-0.035, -0.008], [-0.011, 0.011], [y(0.627), y(0.649)], "ironD") +
		cylinderSide(pivot[0], pivot[2], 0.016, y(0.6), y(0.645), cls("tin")) +
		poly3(circle3(pivot[0], y(0.645), pivot[2], 0.016, 16), cls("tinL")) +
		box(along, [len - 0.008, len + 0.02], [-0.009, 0.009], [y(0.622), y(0.637)], "tin") +
		box(along, [0, len], [-0.005, 0.005], [y(0.636), y(0.646)], "tinL");
	const deck = plinth + platter + arm;
	const onTop = [
		{at: -0.46, svg: speaker(-0.6, -0.32)},
		{at: 0, svg: deck},
		{at: 0.46, svg: speaker(0.32, 0.6)},
	]
		.sort((p, q) => depthOf(fr.pt(q.at, 0, 0.7)) - depthOf(fr.pt(p.at, 0, 0.7)))
		.map((t) => t.svg)
		.join("");
	// Four casters (2026-11-30: "should be on casters, not just legs"): under each corner a mount plate, and
	// a thick wheel on an axle along the cabinet, its far face in shade and a hub on its near, held by the
	// fork's near arm; drawn far to near.
	const eye = ROOM_GEOMETRY.eye;
	const gap = (q: P3) => Math.hypot(q[0] - eye[0], q[1] - eye[1], q[2] - eye[2]);
	const caster = (a: number, b: number): string => {
		const r = 0.04;
		const half = 0.014;
		const sign = gap(fr.pt(a + half, b, r)) < gap(fr.pt(a - half, b, r)) ? 1 : -1;
		const face = (fa: number) => surface((bb, cc) => fr.pt(fa, bb, cc));
		const near = a + sign * half;
		return (
			box(fr, [a - 0.035, a + 0.035], [b - 0.035, b + 0.035], [0.085, 0.1], "tin") +
			face(a - sign * half).circle(b, r, r, 'class="ps-yt-c-iron ps-yt-f-side"') +
			face(near).circle(b, r, r, cls("iron")) +
			face(near + sign * 0.001).circle(b, r, 0.013, cls("tinL")) +
			box(
				fr,
				sign > 0 ? [near, near + 0.006] : [near - 0.006, near],
				[b - 0.009, b + 0.009],
				[r, 0.085],
				"tin"
			)
		);
	};
	const casters = (
		[
			[-0.5, -0.14],
			[0.5, -0.14],
			[-0.5, 0.14],
			[0.5, 0.14],
		] as const
	)
		.map(([a, b]) => ({at: fr.pt(a, b, 0.05), svg: caster(a, b)}))
		.sort((p, q) => depthOf(q.at) - depthOf(p.at))
		.map((c) => c.svg)
		.join("");
	return piece(
		"stereo",
		casters +
			box(fr, [-0.6, 0.6], [-0.21, 0.21], [0.1, 0.52], "wood", {front}) +
			box(fr, [-0.62, 0.62], [-0.22, 0.22], [0.52, 0.55], "woodL") +
			onTop
	);
}

/**
 * The painted furniture's medallion (the user, 2026-11-27: the plain blue discs read as nonsense): a blue
 * lozenge edged in cream, a cream lozenge inside it with a gold heart, and a cream dot past each side tip.
 */
function paintedMedallion(S: Painter, s0: number, t0: number, r: number): string {
	return (
		S.diamond(
			s0,
			t0,
			r * 0.95,
			r * 1.3,
			`${cls("blue", "cream")} stroke-width="${strokeAt(S, s0, t0, 0.012)}"`
		) +
		S.diamond(s0, t0, r * 0.42, r * 0.6, cls("cream")) +
		S.circle(s0, t0, r * 0.14, cls("gold")) +
		S.circle(s0 - r * 1.35, t0, r * 0.16, cls("cream")) +
		S.circle(s0 + r * 1.35, t0, r * 0.16, cls("cream"))
	);
}

/* ---------- the furniture along the round wall: each gives how far it stands out, and its markup ---------- */
const PIECES: Record<Piece, (fr: Frame, lights: Lights) => {d: number; svg: string}> = {
	closet(fr) {
		const front = (S: Painter) => {
			const orn = (s: number) => paintedMedallion(S, s, 1.08, 0.1);
			return (
				S.rect(-0.4, 0.42, -0.02, 1.74, cls("furnL")) +
				S.rect(0.02, 0.42, 0.4, 1.74, cls("furnL")) +
				orn(-0.21) +
				orn(0.21) +
				[
					[-0.36, -0.06],
					[0.06, 0.36],
				]
					.map(
						([a, b]) =>
							S.rect(a, 1.65, b, 1.675, cls("green")) +
							S.rect(a, 0.5, b, 0.525, cls("green"))
					)
					.join("") +
				S.circle(-0.05, 1.0, 0.018, cls("gold")) +
				S.circle(0.05, 1.0, 0.018, cls("gold")) +
				S.rect(-0.38, 0.14, 0.38, 0.34, cls("furnL")) +
				S.rect(-0.07, 0.23, 0.07, 0.255, cls("gold"))
			);
		};
		return {
			d: 0.62,
			svg:
				box(fr, [-0.42, 0.42], [0.04, 0.52], [0, 0.08], "furnD") +
				box(fr, [-0.45, 0.45], [0, 0.58], [0.08, 1.82], "furn", {front}) +
				box(fr, [-0.48, 0.48], [0, 0.62], [1.82, 1.9], "furnD"),
		};
	},

	/* A painted four-poster: shaped head- and footboards with thickness, turned posts with brass
	 * finials, the head posts over the headboard, an orange frame with cream line-work; the bedding as
	 * solids in its own colours (2026-11-28/29) — a blue quilt over the mattress whole, its pattern
	 * centred, two pillows lying on it at the head, and a mustard throw across the foot; the rug on the
	 * wall above it, centred, below the roof line. */
	bed(fr) {
		const Wl = surface((s, t) => onWall(fr, s, t));
		const kw = Wl.px(0, 1.4);
		// The wall rug, centred over the bed (hung toward its head it read as an offset pattern, 2026-11-28).
		const RA = BED.rugOffset;
		let s =
			Wl.rect(RA - 0.7, 0.98, RA + 0.7, 1.8, cls("rug"), 8) +
			Wl.rect(
				RA - 0.63,
				1.05,
				RA + 0.63,
				1.73,
				`fill="none" ${cls(undefined, "rugB")} stroke-width="${n(0.028 * kw)}"`,
				8
			) +
			Wl.diamond(RA, 1.39, 0.18, 0.26, cls("rugP")) +
			Wl.diamond(RA, 1.39, 0.1, 0.15, cls("rugB")) +
			[
				[-0.48, 1.18],
				[0.48, 1.18],
				[-0.48, 1.6],
				[0.48, 1.6],
			]
				.map(([a, c]) => Wl.diamond(RA + a, c, 0.06, 0.09, cls("rugB")))
				.join("");

		for (let a = RA - 0.65; a <= RA + 0.66; a += 0.1) {
			s += Wl.line(
				[
					[a, 0.98],
					[a, 0.92],
				],
				`${cls(undefined, "rugB")} stroke-width="${n(0.012 * kw)}"`
			);
		}

		const L = BED_L;
		const D = 1.42;
		const HEAD = -L;
		const FOOT = L;
		const T = 0.07;
		// The floor under the bed in its shade (2026-11-30: its boards, seen under the frame, read as rails
		// joining the legs): four soft steps, darkest under its front half, fading just past its front.
		s += underShade(fr, [0, D - 0.32], [L + 0.04, 0.4], [0.08, 0.07], 4, 0.12);

		const eye = ROOM_GEOMETRY.eye;
		const across = (A: number) => surface((b, c) => fr.pt(A, b, c));
		const seesPlus = (A: number) => {
			const p = fr.pt(A, D / 2, 0.6);
			return fr.u[0] * (eye[0] - p[0]) + fr.u[2] * (eye[2] - p[2]) > 0;
		};
		const archOutline = (
			s0: number,
			s1: number,
			t0: number,
			tSide: number,
			tPeak: number,
			k = 18
		) => {
			const l: Array<[number, number]> = [
				[s0, t0],
				[s1, t0],
				[s1, tSide],
			];

			for (let i = 1; i < k; i++) {
				l.push([
					s1 + ((s0 - s1) * i) / k,
					tSide + (tPeak - tSide) * Math.sin((Math.PI * i) / k),
				]);
			}

			l.push([s0, tSide]);
			return l;
		};
		/** A shaped board across the bed: its far face as a rim, then the near face painted. */
		const board = (
			A0: number,
			A1: number,
			outline: Array<[number, number]>,
			inset: Array<[number, number]>,
			orn: (S: Painter) => string
		) => {
			const [far, near] = seesPlus(A1) ? [A0, A1] : [A1, A0];
			const N = across(near);
			return (
				across(far).poly(outline, fill("furn", "side")) +
				N.poly(outline, fill("furn")) +
				N.poly(
					inset,
					`${cls("furnL", "cream")} stroke-width="${strokeAt(N, D / 2, 0.6, 0.014)}"`
				) +
				orn(N)
			);
		};
		/** A corner post to the floor with a brass finial: four of them, at the wall and at the front; they are its legs. */
		const wood = 'fill="url(#ps-yt-wood)"';
		/** A ring round a post: its band, and its top ledge. */
		const ring = (px: number, pz: number, y0: number, y1: number, r: number) =>
			cylinderSide(px, pz, r, y0, y1, cls("furnD")) +
			poly3(circle3(px, y1, pz, r, 18), fill("furnD", "top"));
		const post = (a0: number, a1: number, b0: number, h: number) => {
			// Turned round (the user, 2026-11-27: the square posts read as flat slabs), with two rings.
			const [px, , pz] = fr.pt((a0 + a1) / 2, b0 + 0.05, 0);
			return (
				`<g class="ps-yt-bedpost">` +
				// In three lengths with two rings between, each ring with its top ledge, so the length above
				// a ring covers its far side and it goes round (2026-11-30: "no apparent backside to them").
				cylinderSide(px, pz, 0.048, 0, h * 0.32, wood) +
				ring(px, pz, h * 0.32, h * 0.32 + 0.05, 0.062) +
				cylinderSide(px, pz, 0.048, h * 0.32 + 0.05, h - 0.1, wood) +
				ring(px, pz, h - 0.1, h - 0.06, 0.06) +
				cylinderSide(px, pz, 0.048, h - 0.06, h, wood) +
				// Its top, where the ball sits (2026-11-30: open, the post "seemed hollow").
				poly3(circle3(px, h, pz, 0.048, 16), cls("furnL")) +
				sprite(fr.pt((a0 + a1) / 2, b0 + 0.05, h), SPR.finial, 0.008) +
				`</g>`
			);
		};
		const headboard =
			board(
				HEAD - T,
				HEAD,
				archOutline(0, D, BED.boardFoot, 1.12, BED.headPeak),
				archOutline(0.12, D - 0.12, 0.64, 1.04, 1.28),
				// Above the pillows' tops (0.96), where it shows whole (it sat behind them, its discs peeking out).
				(S) => paintedMedallion(S, D / 2, 1.12, 0.085)
			) +
			post(HEAD - 0.09, HEAD + 0.02, 0, BED.headPost) +
			post(HEAD - 0.09, HEAD + 0.02, D - 0.1, BED.headPost);
		const footboard =
			// A plain panel with a straight top (2026-11-28): seen nearly edge-on from here, the arch and its
			// medallion read lopsided.
			board(
				FOOT,
				FOOT + T,
				[
					[0, BED.boardFoot],
					[D, BED.boardFoot],
					[D, 0.7],
					[0, 0.7],
				],
				[
					[0.12, BED.boardFoot + 0.1],
					[D - 0.12, BED.boardFoot + 0.1],
					[D - 0.12, 0.6],
					[0.12, 0.6],
				],
				() => ""
			) +
			post(FOOT - 0.02, FOOT + 0.09, 0, 0.86) +
			post(FOOT - 0.02, FOOT + 0.09, D - 0.1, 0.86);
		// Seen from the side the bed faces, a board is behind the bedding; seen from beyond it, in front.
		const headBehind = seesPlus(HEAD);
		const footBehind = !seesPlus(FOOT + T);

		if (headBehind) {
			s += headboard;
		}

		if (footBehind) {
			s += footboard;
		}

		// The frame between the posts, which are its legs (two leg boxes beside the posts stood out as stubs).
		s += box(fr, [HEAD, FOOT], [0.02, D], [BED.railFoot, BED.mattressBottom], "furn", {
			front: (S) =>
				S.rect(
					HEAD + 0.07,
					0.19,
					FOOT - 0.07,
					0.33,
					`fill="none" ${cls(undefined, "cream")} stroke-width="${strokeAt(
						S,
						0,
						0.26,
						0.012
					)}"`
				),
		});
		// The bedding, as solids that rest on one another (2026-11-28: the tilted cards read in a perspective
		// of their own): the quilt over the mattress whole, from the headboard to the foot and down its sides
		// over the frame's rail (2026-11-29: the mattress showing under the pillows and under the quilt's hem
		// read as seen through the quilt), so the mattress is not drawn; two pillows lying on the quilt at
		// the head; the throw across the foot.
		const QA = BED.quiltStart;
		const QF = FOOT - 0.03;
		const QB = D + 0.03;
		const QT = BED.quiltTop;
		const HEM = BED.quiltHem;
		const PC = BED.patternCentre;
		const MB = (0.02 + QB) / 2;
		const QR = 0.04;
		s += softBox(fr, [QA, QF], [0.02, QB], [HEM, QT], "blue", QR, {
			topColour: "quiltTop",
			top: (S) =>
				S.poly(
					roundedOutline(PC - 0.42, 0.18, PC + 0.42, QB - 0.16, 0.05),
					`fill="none" ${cls(undefined, "cream")} stroke-width="${strokeAt(
						S,
						PC,
						MB,
						0.016
					)}"`
				) +
				S.diamond(PC, MB, 0.1, 0.18, cls("gold")) +
				[
					[-0.26, -0.32],
					[0.26, -0.32],
					[-0.26, 0.32],
					[0.26, 0.32],
				]
					.map(([da, db]) => S.circle(PC + da, MB + db, 0.035, cls("gold")))
					.join(""),
		});

		for (const [b0, b1] of [
			[0.1, 0.68],
			[0.74, 1.32],
		]) {
			s += softBox(
				fr,
				[BED.pillowStart, BED.pillowEnd],
				[b0, b1],
				[BED.pillowBottom, BED.pillowBottom + 0.14],
				"pillow",
				0.065
			);
		}

		const TA = BED.throwStart;
		const TB = FOOT - 0.12;
		const stripes = (S: Painter, t0: number, t1: number) =>
			S.rect(TA + 0.06, t0, TA + 0.1, t1, cls("rug")) +
			S.rect(TB - 0.1, t0, TB - 0.06, t1, cls("rug"));
		const TR = 0.015;
		s += softBox(fr, [TA, TB], [0, QB + 0.02], [HEM + 0.04, QT + 0.02], "gold", TR, {
			top: (S) => stripes(S, TR, QB + 0.02 - TR),
			front(S) {
				let fringe = stripes(S, HEM + 0.04 + TR, QT + 0.02 - TR);

				for (let a = TA + 0.02; a < TB; a += 0.035) {
					fringe += S.line(
						[
							[a, HEM + 0.04],
							[a, HEM],
						],
						`${cls(undefined, "gold")} stroke-width="${strokeAt(
							S,
							a,
							HEM + 0.02,
							0.008
						)}"`
					);
				}

				return fringe;
			},
		});

		if (!headBehind) {
			s += headboard;
		}

		if (!footBehind) {
			s += footboard;
		}

		return {d: D + 0.06, svg: s};
	},

	chests(fr, lights) {
		const deco = (w: number, c0: number, h: number) => (S: Painter) => {
			const k = S.px(0, c0 + h / 2);
			const m = c0 + h / 2;
			const scroll = (a: number) =>
				S.line(
					[
						[a, m],
						[a + 0.04, m + 0.05],
						[a + 0.08, m + 0.065],
						[a + 0.12, m + 0.05],
						[a + 0.16, m],
					],
					`${cls(undefined, "green")} stroke-width="${n(0.022 * k)}"`
				);
			return (
				S.rect(
					-w + 0.05,
					c0 + 0.05,
					w - 0.05,
					c0 + h - 0.05,
					`fill="none" ${cls(undefined, "cream")} stroke-width="${n(0.012 * k)}"`
				) +
				paintedMedallion(S, 0, m, h * 0.24) +
				scroll(-w + 0.1) +
				scroll(w - 0.26)
			);
		};
		let s = box(fr, [-0.48, 0.48], [0.02, 0.5], [0, 0.06], "furnD");
		s += box(fr, [-0.5, 0.5], [0, 0.52], [0.06, 0.6], "furn", {front: deco(0.5, 0.06, 0.54)});
		s += box(fr, [-0.45, 0.45], [0, 0.46], [0.6, 1.05], "furn", {front: deco(0.45, 0.6, 0.45)});
		// In the picture's place (2026-11-30: a picture of the mountains the window shows): a stack of two
		// books lying flat, their pages' edges toward the room, and on them a clay vase of dried feather grass.
		s +=
			`<g class="ps-yt-books">` +
			box(fr, [0.04, 0.3], [0.06, 0.27], [1.05, 1.085], "rug", {
				front: (S) => S.rect(0.055, 1.057, 0.285, 1.078, cls("cream")),
			}) +
			box(fr, [0.07, 0.28], [0.08, 0.25], [1.085, 1.115], "green", {
				front: (S) => S.rect(0.085, 1.092, 0.265, 1.108, cls("cream")),
			}) +
			`</g>`;
		s += featherVase(fr, 0.17, 0.165, 1.115);
		const lamp = tableLamp(fr, -0.25, 0.24, 1.05);
		s += lamp.svg + sprite(fr.pt(0.36, 0.3, 1.05), SPR.bowl);
		lights.lamp = fr.pt(-0.25, 0.24, 1.29);
		lights.lampLit = lamp.lit;
		return {d: 0.52, svg: s};
	},

	desk(fr, lights) {
		const screen = (S: Painter, attrs: string) => S.rect(-0.29, 0.95, 0.29, 1.27, attrs);
		// The floor under the desk in its shade (2026-11-30: "the desk needs shadow").
		let s = underShade(fr, [0, 0.32], [0.7, 0.38], [0.09, 0.07], 4, 0.1);
		s += box(fr, [0.56, 0.62], [0.04, 0.1], [0, 0.71], "wood");
		s += box(fr, [-0.62, -0.22], [0.02, 0.6], [0.02, 0.71], "woodL", {
			front: (S) =>
				S.rect(-0.58, 0.4, -0.26, 0.66, cls("wood")) +
				S.rect(-0.58, 0.08, -0.26, 0.34, cls("wood")) +
				S.circle(-0.42, 0.53, 0.016, cls("gold")) +
				S.circle(-0.42, 0.21, 0.016, cls("gold")),
		});
		s += box(fr, [0.56, 0.62], [0.52, 0.6], [0, 0.71], "wood");
		s += box(fr, [-0.65, 0.65], [0, 0.62], [0.71, 0.75], "wood");
		s +=
			box(fr, [-0.12, 0.12], [0.12, 0.3], [0.75, 0.77], "stand") +
			box(fr, [-0.03, 0.03], [0.18, 0.22], [0.77, 0.95], "stand");
		s += box(fr, [-0.32, 0.32], [0.16, 0.2], [0.92, 1.3], "monitor", {
			front: (S) =>
				screen(S, cls("screenDay")) +
				S.rect(-0.26, 0.98, -0.15, 1.24, `${cls("black")} opacity=".12"`) +
				[1.2, 1.15, 1.1]
					.map((c, i) =>
						S.rect(
							-0.12,
							c,
							[0.12, 0.06, 0.18][i],
							c + 0.025,
							`${cls("black")} opacity=".2"`
						)
					)
					.join("") +
				S.rect(-0.12, 0.99, 0.24, 1.03, `${cls("black")} opacity=".14"`),
		});
		s += box(fr, [-0.22, 0.12], [0.36, 0.5], [0.75, 0.765], "keys");
		s += sprite(fr.pt(0.36, 0.42, 0.75), SPR.mug) + sprite(fr.pt(0.53, 0.14, 0.75), SPR.plant);
		// The chair, pushed in: its back is to the room.
		const seat = fr.pt(0.02, 0.95, 0);
		s += chair(freeFrame(seat[0], seat[2], -fr.n[0], -fr.n[2]));
		lights.screen = fr.pt(0, 0.2, 1.11);
		lights.screenFace = screen(
			surface((a, c) => fr.pt(a, 0.201, c)),
			`fill="#a9c6ff" class="ps-yt-lit" opacity=".85"`
		);
		return {d: 1.14, svg: s};
	},

	kitchen(fr) {
		let s =
			box(fr, [-0.575, -0.545], [0, 0.32], [0.9, 1.9], "wood") +
			box(fr, [0.545, 0.575], [0, 0.32], [0.9, 1.9], "wood");

		for (const c of [1.24, 1.56]) {
			s += box(fr, [-0.545, 0.545], [0, 0.3], [c, c + 0.03], "wood");
		}

		s += box(fr, [-0.575, 0.575], [0, 0.34], [1.87, 1.9], "woodD");

		// The bar's glass rack under the upper shelf, the glasses hanging from it upside down.
		s += box(fr, [-0.55, -0.21], [0.12, 0.18], [1.54, 1.56], "woodD");
		// Three plates stood on the upper shelf against the wall, facing the room: china discs with a rim and
		// a well, past the bar's bottles.
		const Rack = surface((a, c) => fr.pt(a, 0.05, c));

		for (let i = 0; i < 3; i++) {
			const a = 0.12 + i * 0.16;
			s +=
				Rack.circle(
					a,
					1.665,
					0.075,
					`${cls("china", "chinaB")} stroke-width="${strokeAt(Rack, a, 1.665, 0.008)}"`
				) + Rack.circle(a, 1.665, 0.042, cls("chinaB"));
		}

		const BOTTLES = [SPR.wine, SPR.whisky, SPR.gin, SPR.liqueur, SPR.rum];
		s += BAR.bottles
			.map((a, k) => sprite(fr.pt(a, 0.17, 1.59), BOTTLES[k % BOTTLES.length]))
			.join("");
		s += BAR.hanging.map((a) => sprite(fr.pt(a, 0.15, 1.54), SPR.glassHang)).join("");
		s += BAR.tumblers.map((a) => sprite(fr.pt(a, 0.15, 1.27), SPR.tumbler)).join("");
		s += sprite(fr.pt(0.02, 0.15, 1.27), SPR.bowls) + sprite(fr.pt(0.2, 0.15, 1.27), SPR.cups);
		s += box(fr, [-0.55, 0.55], [0.02, 0.56], [0, 0.06], "furnD");
		// Two doors: a wine cooler's, dark glass with bottles lying in its racks and a long steel bar; a
		// cupboard's, a raised panel in its frame with a brass pull.
		s += box(fr, [-0.575, 0.575], [0, 0.58], [0.06, 0.86], "furn", {
			front(S) {
				const cooler =
					S.rect(-0.53, 0.12, -0.03, 0.8, cls("furnL")) +
					S.rect(-0.48, 0.17, -0.1, 0.75, cls("monitor"));

				return (
					cooler +
					S.rect(-0.075, 0.3, -0.058, 0.62, cls("handle")) +
					S.rect(0.03, 0.12, 0.53, 0.8, cls("furnL")) +
					S.rect(0.09, 0.18, 0.47, 0.74, cls("furn")) +
					S.rect(0.055, 0.4, 0.075, 0.54, cls("handle"))
				);
			},
		});
		// The wine cooler's inside, behind its dark glass (2026-11-30: its bottles "just appear as circles",
		// then, as discs at three depths that slid apart, "look super weird"): four wire racks, each with a
		// bottle lying on its side square to the glass and another behind it, their necks turned alternately;
		// then the glass over them, dark.
		const glass = surface((a, c) => fr.pt(a, 0.572, c));
		const BOTTLE_GLASS: readonly RoomColour[] = ["green", "woodD", "woodRed", "green"];
		const FOIL: readonly RoomColour[] = ["rug", "gold", "curtain", "gold"];
		let inside = "";

		for (const [row, c] of [0.25, 0.38, 0.51, 0.64].entries()) {
			const dir = row % 2 === 0 ? 1 : -1;
			const k = row % BOTTLE_GLASS.length;
			const back = surface((a, cc) => fr.pt(a, 0.46, cc));
			const front = surface((a, cc) => fr.pt(a, 0.52, cc));
			inside += back.rect(-0.47, c - 0.044, -0.13, c - 0.038, cls("tin"));
			inside += bottleSide(
				back,
				dir > 0 ? -0.2 : -0.45,
				c + 0.012,
				-dir as 1 | -1,
				BOTTLE_GLASS[(k + 1) % 4],
				FOIL[(k + 1) % 4],
				true
			);
			inside += bottleSide(
				front,
				dir > 0 ? -0.465 : -0.18,
				c,
				dir as 1 | -1,
				BOTTLE_GLASS[k],
				FOIL[k]
			);
		}

		// Clipped to the glass: the inside shows only through it, never on the door's frame.
		const pane = [
			[-0.48, 0.17],
			[-0.1, 0.17],
			[-0.1, 0.75],
			[-0.48, 0.75],
		].map(([a, c]) => project(fr.pt(a, 0.58, c)));
		s +=
			`<clipPath id="ps-yt-cooler"><polygon points="${pts(pane)}"/></clipPath>` +
			`<g clip-path="url(#ps-yt-cooler)">${inside}</g>` +
			glass.rect(
				-0.48,
				0.17,
				-0.1,
				0.75,
				'class="ps-yt-c-monitor ps-yt-coolerglass" opacity=".38"'
			) +
			glass.poly(
				[
					[-0.44, 0.75],
					[-0.36, 0.75],
					[-0.46, 0.4],
					[-0.48, 0.4],
				],
				`${cls("white")} opacity=".05"`
			);
		// The counter, its top thick and overhanging the doors, the basin set into it, its tap behind it.
		s += box(fr, [-0.6, 0.6], [0, 0.63], [0.86, 0.91], "woodL");
		const Top = surface((a, b) => fr.pt(a, b, 0.911));
		const [ba, bb] = BAR.basin;
		s +=
			Top.ellipse(
				ba,
				bb,
				0.18,
				0.14,
				`${cls("china", "chinaB")} stroke-width="${strokeAt(Top, ba, bb, 0.01)}"`
			) + Top.ellipse(ba, bb, 0.14, 0.1, cls("chinaB"));
		s += sprite(fr.pt(BAR.tap[0], BAR.tap[1], 0.91), SPR.tap);
		// A cutting board past the sink, its knife on it.
		s += box(fr, [0.3, 0.52], [0.2, 0.44], [0.91, 0.93], "woodL", {
			top: (S) =>
				S.line(
					[
						[0.34, 0.26],
						[0.47, 0.38],
					],
					`${cls(undefined, "tin")} stroke-width="${strokeAt(S, 0.4, 0.32, 0.012)}"`
				),
		});
		// The bar's end of the counter: the shaker, two drinks poured, a lemon.
		s +=
			sprite(fr.pt(BAR.shaker[0], BAR.shaker[1], 0.91), SPR.shaker) +
			sprite(fr.pt(-0.36, 0.42, 0.91), SPR.drink) +
			sprite(fr.pt(-0.28, 0.3, 0.91), SPR.drink) +
			sprite(fr.pt(-0.42, 0.5, 0.91), SPR.lemon);
		return {d: 0.62, svg: s};
	},

	washstand(fr) {
		const Wl = surface((s, t) => onWall(fr, s, t));
		let s =
			Wl.circle(0, 1.38, 0.24, cls("wood")) +
			Wl.circle(0, 1.38, 0.2, cls("mirror")) +
			Wl.poly(
				[
					[-0.1, 1.3],
					[-0.02, 1.52],
					[0.04, 1.5],
					[-0.04, 1.28],
				],
				`${cls("white")} opacity=".35"`
			);
		s += box(fr, [-0.3, 0.3], [0.02, 0.43], [0, 0.06], "furnD");
		s += box(fr, [-0.32, 0.32], [0, 0.45], [0.06, 0.78], "furn", {
			front: (S) =>
				S.rect(-0.26, 0.14, 0.26, 0.72, cls("furnL")) +
				paintedMedallion(S, 0, 0.43, 0.09) +
				S.rect(0.19, 0.38, 0.21, 0.5, cls("handle")),
		});
		s += box(fr, [-0.35, 0.35], [0, 0.48], [0.78, 0.82], "woodL");
		s +=
			sprite(fr.pt(-0.06, 0.24, 0.82), SPR.basin, 0.009) +
			sprite(fr.pt(0.24, 0.2, 0.82), SPR.jug, 0.009);
		return {d: 0.48, svg: s};
	},

	hooks(fr) {
		const Wl = surface((s, t) => onWall(fr, s, t));
		const robe: Array<[number, number]> = [
			[-0.38, 1.62],
			[-0.22, 1.62],
			[0.0, 1.5],
			[-0.04, 1.36],
			[-0.12, 1.42],
			[-0.08, 0.5],
			[-0.52, 0.5],
			[-0.48, 1.42],
			[-0.56, 1.36],
			[-0.6, 1.5],
		];
		let s = Wl.rect(-0.6, 1.62, 0.5, 1.68, cls("wood"), 6);
		s +=
			Wl.poly(robe, cls("blue")) +
			Wl.rect(-0.5, 1.02, -0.1, 1.09, cls("gold"), 3) +
			Wl.line(
				[
					[-0.36, 1.6],
					[-0.18, 1.3],
				],
				`${cls(undefined, "cream")} stroke-width="${strokeAt(Wl, -0.3, 1.4, 0.014)}"`
			);
		s +=
			Wl.ellipse(0.2, 1.52, 0.15, 0.09, cls("rug")) +
			Wl.rect(0.03, 1.47, 0.37, 1.5, cls("gold"), 3);
		s +=
			box(fr, [0.0, 0.13], [0.05, 0.36], [0, 0.32], "boots") +
			box(fr, [0.17, 0.3], [0.05, 0.36], [0, 0.32], "boots");
		return {d: 0.36, svg: s};
	},
};

/* ---------- the windows ---------- */
type Quad = Array<[number, number, number]>;
const quadPath = (q: Quad) => "M" + q.map((p) => n(p[0]) + "," + n(p[1])).join(" L") + " Z";

/** `q`'s points pushed `d` design units out from its centre: a clip that overdraws its opening (plan 2). */
function grow(q: ReadonlyArray<readonly number[]>, d: number): number[][] {
	const cx = q.reduce((t, p) => t + p[0], 0) / q.length;
	const cy = q.reduce((t, p) => t + p[1], 0) / q.length;
	return q.map((p) => {
		const l = Math.hypot(p[0] - cx, p[1] - cy) || 1;
		return [p[0] + ((p[0] - cx) / l) * d, p[1] + ((p[1] - cy) / l) * d, ...p.slice(2)];
	});
}

function bbox(q: Quad) {
	const xs = q.map((p) => p[0]);
	const ys = q.map((p) => p[1]);
	return {
		x: Math.min(...xs),
		y: Math.min(...ys),
		w: Math.max(...xs) - Math.min(...xs),
		h: Math.max(...ys) - Math.min(...ys),
	};
}

/** Seeded so every device draws the same stars. */
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** The moon in the back window: the plains' moon with its own ids; publish.ts sets its phase on every `.ps-m-ell`. */
function windowMoon(cx: number, cy: number, r: number): string {
	const size = (r / 30) * 120;
	return (
		`<g class="ps-yt-moon"><svg x="${n(cx - size / 2)}" y="${n(cy - size / 2)}" width="${n(
			size
		)}" height="${n(size)}" viewBox="-60 -60 120 120">` +
		`<defs><radialGradient id="ps-yt-m-halo"><stop offset="0" stop-color="#e3e9ff" stop-opacity=".42"/><stop offset=".55" stop-color="#c7d2ff" stop-opacity=".12"/><stop offset="1" stop-color="#c7d2ff" stop-opacity="0"/></radialGradient>` +
		`<radialGradient id="ps-yt-m-disc" cx=".42" cy=".4" r=".7"><stop offset="0" stop-color="#fdfaf0"/><stop offset=".62" stop-color="#ece5cf"/><stop offset="1" stop-color="#c9c0a6"/></radialGradient>` +
		`<mask id="ps-yt-m-phase" maskUnits="userSpaceOnUse" x="-60" y="-60" width="120" height="120"><rect x="-60" y="-60" width="120" height="120" fill="#000" ${LIT}/>` +
		`<g class="ps-m-shape"><path d="M0,-30 A30,30 0 0 1 0,30 Z" fill="#fff" ${LIT}/><ellipse class="ps-m-ell ps-yt-lit" rx="0" ry="30" fill="#000"/></g></mask></defs>` +
		`<circle r="60" fill="url(#ps-yt-m-halo)"/><circle r="30" fill="#39426a" opacity=".32" ${LIT}/>` +
		`<g mask="url(#ps-yt-m-phase)"><circle r="30" fill="url(#ps-yt-m-disc)"/></g></svg></g>`
	);
}

/**
 * A small pine in a window's view, in the plains' pine colours: a lit and a shaded half, on a brown trunk
 * that rises into its lowest tier, as the plains' pines (2026-11-30).
 */
function viewPine(x: number, foot: number, h: number): string {
	const w = h * 0.5;
	const p = (dx: number, dy: number) => `${n(x + dx)},${n(foot - dy)}`;
	const trunk = `M${p(-h * 0.04, 0)} L${p(h * 0.04, 0)} L${p(h * 0.03, h * 0.22)} L${p(
		-h * 0.03,
		h * 0.22
	)} Z`;
	let lit = "";
	let shade = "";

	for (let k = 0; k < 3; k++) {
		const base = h * 0.12 + k * h * 0.24;
		const apex = k === 2 ? h : base + h * 0.42;
		const half = (w / 2) * (1 - k * 0.24);
		lit += `M${p(0, apex)} L${p(-half, base)} L${p(0, base + h * 0.04)} Z`;
		shade += ` M${p(0, apex)} L${p(0, base + h * 0.04)} L${p(half, base)} Z`;
	}

	return `<path class="ps-l-pine-trunk" d="${trunk}"/><path class="ps-l-pine-lit" d="${lit}"/><path class="ps-l-pine-sh" d="${shade.trim()}"/>`;
}

/** The view out of one window: the sky and the land in the plains' own colours, the stars, and (the back window) the moon and the low sun. */
function windowView(q: Quad, clip: string, side: boolean, seed: number): string {
	const {x: ix, y: iy, w: iw, h: ih} = bbox(q);
	const r = rng(seed);
	let s = `<g clip-path="url(#${clip})"><rect x="${n(ix)}" y="${n(iy)}" width="${n(
		iw
	)}" height="${n(ih)}" fill="url(#ps-yt-sky)"/>`;
	let stars = "";

	for (let i = 0; i < 14; i++) {
		stars += `<circle cx="${n(ix + r() * iw)}" cy="${n(iy + r() * ih * 0.5)}" r="${n(
			0.5 + r() * 0.9
		)}" fill="#fff" opacity="${n(0.5 + r() * 0.5)}" ${LIT}/>`;
	}

	s += `<g class="ps-yt-star">${stars}</g>`;

	// The land outside, as the plains draw it (2026-11-27): low hills on the horizon to the sides and the
	// outside's own three ranges out the back, the far plain with its pines, the near hill.
	const plain = iy + ih * 0.64;
	const hill = `<path style="fill: var(--ps-hill2)" d="M${n(ix)},${n(iy + ih * 0.86)} Q${n(
		ix + iw * 0.5
	)},${n(iy + ih * 0.76)} ${n(ix + iw)},${n(iy + ih * 0.84)} V${n(iy + ih)} H${n(ix)} Z"/>`;
	const far = `<rect x="${n(ix)}" y="${n(plain)}" width="${n(iw)}" height="${n(
		ih - (plain - iy)
	)}" style="fill: var(--ps-far)"/>`;
	const stand = (xs: readonly number[], sizes: readonly number[]) =>
		xs
			.map((fx, k) =>
				viewPine(
					ix + iw * fx,
					plain + ih * (0.05 + 0.04 * (k % 2)),
					ih * sizes[k % sizes.length]
				)
			)
			.join("");

	if (side) {
		const left = clip === WINDOW_CLIPS[1];
		s +=
			`<path class="ps-m-far" d="M${n(ix)},${n(iy + ih * 0.6)} Q${n(ix + iw * 0.3)},${n(
				iy + ih * 0.5
			)} ${n(ix + iw * 0.6)},${n(iy + ih * 0.58)} T${n(ix + iw)},${n(iy + ih * 0.55)} V${n(
				iy + ih
			)} H${n(ix)} Z"/>` +
			far +
			(left
				? // The river, carrying the sky, out to the left as on the plains.
				  `<path class="ps-yt-view-river" fill="url(#ps-yt-sky)" d="M${n(
						ix + iw * 0.55
				  )},${n(plain)} C${n(ix + iw * 0.4)},${n(plain + ih * 0.06)} ${n(
						ix + iw * 0.75
				  )},${n(plain + ih * 0.12)} ${n(ix + iw * 0.45)},${n(iy + ih)} L${n(
						ix + iw * 0.7
				  )},${n(iy + ih)} C${n(ix + iw * 0.95)},${n(plain + ih * 0.12)} ${n(
						ix + iw * 0.55
				  )},${n(plain + ih * 0.06)} ${n(ix + iw * 0.62)},${n(plain)} Z"/>` +
				  stand([0.08, 0.2, 0.3, 0.86], [0.22, 0.3, 0.18])
				: stand([0.12, 0.62, 0.74, 0.88], [0.2, 0.3, 0.24])) +
			hill;
	} else {
		s += windowMoon(ix + iw * 0.24, iy + ih * 0.2, 8);
		s += `<g class="ps-yt-window-sun"><circle cx="${n(ix + iw * 0.78)}" cy="${n(
			iy + ih * 0.5
		)}" r="36" fill="url(#ps-yt-sun-glow)"/><circle cx="${n(ix + iw * 0.78)}" cy="${n(
			iy + ih * 0.5
		)}" r="9" fill="#fff3cf" ${LIT}/></g>`;
		s +=
			rangesIn(ix, plain + ih * 0.02, iw, {from: 200, to: 1400}) +
			far +
			stand([0.1, 0.26, 0.47, 0.66, 0.9], [0.06, 0.09, 0.07]) +
			hill;
	}

	s += `<polygon points="${n(ix + iw * 0.1)},${n(iy)} ${n(ix + iw * 0.32)},${n(iy)} ${n(
		ix + iw * 0.02
	)},${n(iy + ih)} ${n(ix - iw * 0.2)},${n(iy + ih)}" fill="#ffffff" opacity=".07" ${LIT}/>`;
	return s + `</g>`;
}

/** The curtain left of the back window, in the window's plane (metres); the right one is its mirror. */
function curtainOutline(m: number): Array<[number, number]> {
	const o = WX - 1.1;
	const P0: [number, number] = [-1.42 - o, 2.0];
	const P1: [number, number] = [-0.92 - o, 2.0];
	const tieIn: [number, number] = [-1.14 - o, 1.15];
	const botIn: [number, number] = [-1.06 - o, 0.36];
	const botOut: [number, number] = [-1.5 - o, 0.36];
	const tieOut: [number, number] = [-1.3 - o, 1.15];
	const l: Array<[number, number]> = [
		P0,
		P1,
		...quadratic(P1, [-0.98 - o, 1.6], tieIn),
		...quadratic(tieIn, [-1.2 - o, 0.8], botIn),
		botOut,
		...quadratic(botOut, [-1.44 - o, 0.8], tieOut),
		...quadratic(tieOut, [-1.5 - o, 1.6], P0),
	];
	return l.map(([s, t]) => [s * m, t]);
}

/**
 * A side window's curtain, left of it, on a plane just before its sill (metres along the wall, height);
 * the right one is its mirror (2026-11-30: "why aren't there curtains on all the windows?"). Gathered at
 * a tieback, falling to just below the sill.
 */
function sideCurtainOutline(m: number): Array<[number, number]> {
	const P0: [number, number] = [-0.8, 1.95];
	const P1: [number, number] = [-0.46, 1.95];
	const tieIn: [number, number] = [-0.6, 1.4];
	const botIn: [number, number] = [-0.56, 0.9];
	const botOut: [number, number] = [-0.82, 0.9];
	const tieOut: [number, number] = [-0.74, 1.4];
	const l: Array<[number, number]> = [
		P0,
		P1,
		...quadratic(P1, [-0.48, 1.66], tieIn),
		...quadratic(tieIn, [-0.62, 1.12], botIn),
		botOut,
		...quadratic(botOut, [-0.8, 1.12], tieOut),
		...quadratic(tieOut, [-0.82, 1.66], P0),
	];
	return l.map(([s, t]) => [s * m, t]);
}

/**
 * A side window's curtains and their rod, as the back window has: two panels with their folds and gold
 * tiebacks, before the sill; the rod over them with gold finials, on brackets back to the round wall.
 */
function sideCurtains(fr: Frame): string {
	const C = surface((a, c) => fr.pt(a, 0.14, c));
	const wallAt = (a: number) => R - Math.sqrt(R * R - a * a);
	let s = "";

	for (const m of [1, -1]) {
		s += C.poly(sideCurtainOutline(m), cls("curtain"));
		s += (
			[
				[
					[-0.7, 1.93],
					[-0.69, 1.66],
					[-0.67, 1.42],
				],
				[
					[-0.55, 1.93],
					[-0.57, 1.66],
					[-0.64, 1.42],
				],
				[
					[-0.66, 1.38],
					[-0.7, 1.12],
					[-0.72, 0.94],
				],
			] as const
		)
			.map(([a, c, b]) =>
				C.line(
					[a, ...quadratic(a, c, b)].map(([x, y]) => [x * m, y] as [number, number]),
					`${cls(undefined, "cream")} stroke-width="${strokeAt(
						C,
						-0.66 * m,
						1.4,
						0.01
					)}" opacity=".55"`
				)
			)
			.join("");
		s += C.ellipse(-0.67 * m, 1.4, 0.075, 0.03, cls("gold"));
	}

	const Rd = surface((a, c) => fr.pt(a, 0.15, c));
	return (
		s +
		`<g class="ps-yt-rod">` +
		[-1, 1]
			.map((m) =>
				box(
					fr,
					[m * 0.8 - 0.012, m * 0.8 + 0.012],
					[wallAt(0.8), 0.15],
					[1.945, 1.985],
					"woodD"
				)
			)
			.join("") +
		line3(
			fr.pt(-0.88, 0.15, 1.97),
			fr.pt(0.88, 0.15, 1.97),
			`${cls(undefined, "woodD")} stroke-linecap="round"`,
			0.03
		) +
		[-1, 1].map((m) => Rd.circle(m * 0.88, 1.97, 0.024, cls("gold"))).join("") +
		`</g>`
	);
}

/** The back window's pane, projected. */
function backPane(): Quad {
	return (
		[
			[-WX + FR, WY0 + FR],
			[WX - FR, WY0 + FR],
			[WX - FR, WY1 - FR],
			[-WX + FR, WY1 - FR],
		] as const
	).map(([s, t]) => project([s, t, ZW]));
}

/** A side window's pane, projected: 1.06 m wide, from 1.07 m to 1.78 m. */
function sidePane(fr: Frame): Quad {
	return (
		[
			[-0.528, 1.07],
			[0.528, 1.07],
			[0.528, 1.78],
			[-0.528, 1.78],
		] as const
	).map(([a, c]) => project(fr.pt(a, 0.03, c)));
}

/** The panes the weather shows in: the back window's, and each side window's while it is in front of the eye. */
function windowPanes(): Array<{clip: string; inner: Quad}> {
	const out = [{clip: WINDOW_CLIPS[0] as string, inner: backPane()}];

	SIDE_WINDOWS.forEach((th, i) => {
		const fr = wallFrame(th);

		if ([-0.6, 0.6].some((a) => [1.0, 1.85].some((c) => depthOf(fr.pt(a, 0.03, c)) < NEAR))) {
			return;
		}

		out.push({clip: WINDOW_CLIPS[i + 1], inner: sidePane(fr)});
	});

	return out;
}

/** A cloud in the plains' own cloud colour. */
/** A cloud's four ellipses, about its middle: 47 × 23 design units at scale 1. */
const CLOUD_SHAPE =
	'<ellipse cx="0" cy="4" rx="22" ry="6"/><ellipse cx="-8" cy="0" rx="9" ry="7"/><ellipse cx="5" cy="-2" rx="11" ry="9"/><ellipse cx="15" cy="2" rx="8" ry="6"/>';

function cloud(
	x: number,
	y: number,
	k: number,
	style = "fill: var(--ps-cloud)",
	extra = ""
): string {
	return `<g class="ps-yt-cloud${
		extra ? ` ${extra}` : ""
	}" style="${style}" transform="translate(${n(x)},${n(y)}) scale(${
		Math.round(k * 100) / 100
	})">${CLOUD_SHAPE}</g>`;
}

/**
 * A moving window cloud's blobs (2026-11-30: an svg each cost more to move than the plains' blob clouds,
 * so calm rested them): CLOUD_SHAPE's four ellipses as boxes of its 47 × 23 box, left, top, width and
 * height in %, each a rounded `<i>` (room-motion.ts).
 */
const WINDOW_CLOUD_BLOBS = [
	[3.2, 41.3, 93.6, 52.2],
	[13.8, 19.6, 38.3, 60.9],
	[37.2, 2.2, 46.8, 78.3],
	[64.9, 32.6, 34, 52.2],
]
	.map(([l, t, w, h]) => `<i style="left:${l}%;top:${t}%;width:${w}%;height:${h}%"></i>`)
	.join("");

/** How many of a pane's `k` (the back window's count) it draws: by its width, halved on a phone. */
const paneCount = (k: number, width: number, backWidth: number, phone: boolean) =>
	Math.max(1, Math.round(k * (width / backWidth) * (phone ? 0.5 : 1)));

/** The crown's opening, as the eye sees it. */
const crownOpening = () => circle3(0, CROWN_H, 0, CROWN_R - 0.06).map(project);

/** How many clouds the back window shows in each fair weather. */
const FAIR_CLOUDS: Partial<Record<Weather, number>> = {clear: 2, wind: 4, heat: 1};

/**
 * The day's weather in the windows (docs/projects/ps-yurt.md §7), still: the
 * contents of `.ps-yt-weather`, rebuilt when the day's weather changes. Each
 * window is veiled as the plains are on a wet day (their own --ps-veil);
 * counts are the back window's, scaled by each window's width and halved on a
 * phone, from fixed seeds so every device draws the same.
 */
export function windowWeather(weather: Weather, phone: boolean): string {
	const windows = windowPanes();
	const backWidth = bbox(windows[0].inner).w;
	// The crown's opening too (2026-12-02: "why doesn't weather show (like rain or snow or wind) in the top
	// glass skylight"): the sky overhead, its clouds lower in the opening, a wet day's deck over all of it,
	// no sill for snow to drift on; its veil is drawn with its sky (roomMarkup).
	const panes = [
		...windows.map((w) => ({inner: w.inner, clip: w.clip, crown: false})),
		{inner: crownOpening() as unknown as Quad, clip: "ps-yt-crown-out", crown: true},
	];
	let out = `<g data-weather="${weather}">`;

	panes.forEach((pane, i) => {
		const {x: ix, y: iy, w: iw, h: ih} = bbox(pane.inner);
		const r = rng(211 + i * 17 + WEATHERS.indexOf(weather) * 101);
		const count = (k: number) => paneCount(k, iw, backWidth, phone);
		let s = `<g clip-path="url(#${pane.clip})">`;

		if (!pane.crown) {
			s += `<rect x="${n(ix)}" y="${n(iy)}" width="${n(iw)}" height="${n(
				ih
			)}" style="fill: var(--ps-veil-c); opacity: var(--ps-veil)"/>`;
		}

		const fair = FAIR_CLOUDS[weather];

		if (fair !== undefined) {
			for (let k = 0; k < count(fair); k++) {
				s += cloud(
					ix + iw * (0.15 + 0.7 * r()),
					iy + ih * (pane.crown ? 0.25 + 0.35 * r() : 0.1 + 0.25 * r()),
					(0.55 + 0.35 * r()) * (iw / backWidth) ** 0.3,
					undefined,
					"ps-yt-still-clouds"
				);
			}
		} else {
			const deck =
				weather === "storm"
					? "color-mix(in oklab, var(--ps-cloud), #000 30%)"
					: weather === "rain"
					? "color-mix(in oklab, var(--ps-cloud), #000 10%)"
					: "color-mix(in oklab, var(--ps-cloud), #fff 30%)";
			s += `<rect class="ps-yt-deck" x="${n(ix)}" y="${n(iy)}" width="${n(iw)}" height="${n(
				ih * (pane.crown ? 1 : 0.4)
			)}" style="fill: ${deck}" opacity=".85"/>`;
			s +=
				cloud(ix + iw * 0.25, iy + ih * 0.32, 1.3, `fill: ${deck}`) +
				cloud(ix + iw * 0.7, iy + ih * 0.36, 1.5, `fill: ${deck}`);
		}

		if (weather === "rain" || weather === "storm") {
			for (let k = 0; k < count(weather === "storm" ? 60 : 34); k++) {
				const x = ix + r() * (iw + 10);
				const y = iy + r() * ih;
				s += `<line class="ps-yt-rain ps-yt-still-weather" x1="${n(x)}" y1="${n(
					y
				)}" x2="${n(x - 3)}" y2="${n(
					y + 9
				)}" style="stroke: color-mix(in oklab, var(--ps-sky-hor), #fff 45%)" stroke-width="1" opacity=".6"/>`;
			}

			for (let k = 0; k < count(14); k++) {
				s += `<circle class="ps-yt-drop ps-yt-lit" cx="${n(
					ix + 4 + r() * (iw - 8)
				)}" cy="${n(iy + 4 + r() * (ih - 8))}" r="${n(
					1 + r() * 1.2
				)}" fill="#ffffff" opacity=".32"/>`;
			}
		}

		if (weather === "snow") {
			for (let k = 0; k < count(44); k++) {
				s += `<circle class="ps-yt-flake ps-yt-still-weather" cx="${n(
					ix + r() * iw
				)}" cy="${n(iy + r() * ih)}" r="${n(
					0.7 + r() * 1.2
				)}" style="fill: color-mix(in oklab, var(--ps-cloud), #fff 60%)"/>`;
			}

			s += pane.crown
				? ""
				: `<path class="ps-yt-drift" style="fill: color-mix(in oklab, var(--ps-cloud), #fff 70%)" d="M${n(
						ix
				  )},${n(iy + ih)} L${n(ix)},${n(iy + ih - 5)} Q${n(ix + iw * 0.2)},${n(
						iy + ih - 9
				  )} ${n(ix + iw * 0.42)},${n(iy + ih - 6)} Q${n(ix + iw * 0.7)},${n(
						iy + ih - 3
				  )} ${n(ix + iw)},${n(iy + ih - 8)} L${n(ix + iw)},${n(iy + ih)} Z"/>`;
		}

		out += s + `</g>`;
	});

	return out + `</g>`;
}

/**
 * The windows' motion (plan 2, docs/projects/ps-yurt.md §8): one HTML pane over each window and the
 * crown's opening, placed in the room's design frame (room-motion.ts reads --x/--y/--w/--h) and clipped
 * to the glass, holding what moves in the day's weather: the fair weathers' clouds, drifting; the
 * plains' rain tiles (rain.ts); snow; the storm's flash; and stars that twinkle. As many as the still
 * windows draw (windowWeather), halved on a phone; built on the same weather trigger.
 */
export function windowMotion(weather: Weather, phone: boolean): string {
	const windows = windowPanes();
	const backWidth = bbox(windows[0].inner).w;
	const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
	const panes: Array<{name: string; q: ReadonlyArray<readonly number[]>; window: boolean}> = [
		...windows.map((w) => ({name: w.clip.replace("ps-yt-win-", ""), q: w.inner, window: true})),
		{name: "crown", q: crownOpening(), window: false},
	];
	const fair = FAIR_CLOUDS[weather];

	return panes
		.map((pane, i) => {
			const {x, y, w, h} = bbox(pane.q as Quad);
			const r = rng(611 + i * 17 + WEATHERS.indexOf(weather) * 101);
			const count = (k: number) => paneCount(k, w, backWidth, phone);
			const clip = pane.q
				.map((p) => `${pct((p[0] - x) / w)} ${pct((p[1] - y) / h)}`)
				.join(",");
			let s = "";
			// Stars first: the farthest thing in a pane.
			const stars = pane.window ? (pane.name === "back" ? 6 : 4) : 5;
			s += `<div class="ps-ym-stars">`;

			for (let k = 0; k < stars; k++) {
				const tw = 3 + 3 * r();
				s += `<i class="ps-ym-tw" style="left:${pct(r())};top:${pct(
					r() * (pane.window ? 0.55 : 1)
				)};--tw:${tw.toFixed(2)}s;--twl:${(-r() * 6).toFixed(2)}s"></i>`;
			}

			s += `</div>`;

			// The crown's pane holds the day's weather too (2026-12-02), its clouds lower in the opening.
			if (fair !== undefined) {
				for (let k = 0; k < count(fair); k++) {
					const kk = (0.55 + 0.35 * r()) * (w / backWidth) ** 0.3;
					const top = pane.window ? 0.1 + 0.25 * r() : 0.25 + 0.35 * r();
					const cd =
						(70 + 30 * r()) * Math.sqrt(w / backWidth) * (weather === "wind" ? 0.5 : 1);
					const d = Number(cd.toFixed(1));
					const dl = Number((-r() * cd).toFixed(1));
					// --cp: where the delay puts it in its loop, its place at rest (plains.ts; the red team's C1).
					s += `<div class="ps-ym-cloud" style="top:${pct(top)};width:${pct(
						(47 * kk) / w
					)};--cd:${d}s;--cdl:${dl}s;--cp:${Number(
						(-dl / d).toFixed(4)
					)}">${WINDOW_CLOUD_BLOBS}</div>`;
				}
			}

			if (weather === "rain" || weather === "storm") {
				s += rainTiles(count(weather === "storm" ? 60 : 34), {width: w, height: h});
			}

			if (weather === "snow") {
				let flakes = "";

				for (let k = 0; k < count(44); k++) {
					flakes += `<i style="left:${(r() * 105).toFixed(1)}%;--fs:${(
						(2 + 3.4 * r()) /
						16
					).toFixed(3)}rem;--fd:${(3 + 3 * r()).toFixed(2)}s;--fdl:${(-r() * 6).toFixed(
						2
					)}s;--fx:${(-30 + 50 * r()).toFixed(1)}cqw;opacity:${(0.5 + 0.5 * r()).toFixed(
						2
					)}"></i>`;
				}

				s += `<div class="ps-snow">${flakes}</div>`;
			}

			if (weather === "storm") {
				s += `<div class="ps-flash"></div>`;
			}

			return `<div class="ps-ym-pane" data-pane="${pane.name}" style="--x:${n(x)};--y:${n(
				y
			)};--w:${n(w)};--h:${n(h)};clip-path:polygon(${clip})">${s}</div>`;
		})
		.join("");
}

/** The room, as the page shows it. */
export function roomMarkup(): string {
	// The walls and the roof.
	const top = arc(WALL_H);
	const base = arc(0);
	const wallPoly = pts([...top, ...base.slice().reverse()]);
	const roofPoly = pts([...top, [top[top.length - 1][0], -9000], [top[0][0], -9000]]);
	const ribbon = (h0: number, h1: number, r: number, attrs: string) =>
		`<polygon points="${pts([...arc(h0, r), ...arc(h1, r).reverse()])}" ${attrs}/>`;
	let lattice = "";

	for (let th0 = -180; th0 < 180; th0 += 5) {
		for (const dir of [1, -1]) {
			const l: P3[] = [];

			for (let k = 0; k <= 10; k++) {
				l.push(wallPt(th0 + (dir * 28.6 * k) / 10, (WALL_H * k) / 10, R - 0.03));
			}

			lattice += polyRuns(l, cls(undefined, "lattice"), 0.028);
		}
	}

	let poles = "";

	for (let th = 0; th < 360; th += 5) {
		poles += line3(
			wallPt(th, WALL_H - 0.02, R - 0.06),
			wallPt(th, CROWN_H - 0.04, CROWN_R + 0.06),
			`${cls(undefined, "pole")} stroke-linecap="round"`,
			0.04,
			7
		);
	}

	let boards = "";

	for (let x = -R; x <= R; x += 0.22) {
		const zz = Math.sqrt(Math.max(0, R * R - x * x));
		boards += line3([x, 0, -zz], [x, 0, zz], cls(undefined, "board"), 0.012);
	}

	// The crown: its ring, the sky through it, its bent ribs.
	const opening = crownOpening();
	const openingPts = pts(opening);
	const openingOut = pts(grow(opening, 2));
	const arch = (f: number, alongX: boolean) => {
		const l: P3[] = [];
		const rr = CROWN_R - 0.06;

		for (let k = 0; k <= 12; k++) {
			const u = -rr + (2 * rr * k) / 12;
			const h = CROWN_H + 0.22 * (1 - (u / rr) ** 2);
			l.push(alongX ? [u, h, f] : [f, h, u]);
		}

		return l;
	};
	const ribs = [arch(-0.28, true), arch(0.28, true), arch(-0.28, false), arch(0.28, false)]
		.map((l) => polyRuns(l, cls(undefined, "crown"), 0.045))
		.join("");
	let crownStars = "";
	const r = rng(31);

	for (let i = 0; i < 7; i++) {
		const a = r() * 2 * Math.PI;
		const d = Math.sqrt(r()) * 0.55;
		const p = project([Math.cos(a) * d, CROWN_H + 0.5, Math.sin(a) * d]);
		crownStars += `<circle cx="${n(p[0])}" cy="${n(p[1])}" r="${n(
			0.8 + r()
		)}" fill="#fff" opacity=".85" ${LIT}/>`;
	}

	// The windows: the wide back one with curtains, and one on each side.
	const W = surface((s, t) => [s, t, ZW]);
	const Cp = surface((s, t) => [s, t, ZW - 0.05]);
	const backInner = backPane();
	const backOuter: Quad = (
		[
			[-WX, WY0],
			[WX, WY0],
			[WX, WY1],
			[-WX, WY1],
		] as const
	).map(([s, t]) => project([s, t, ZW]));
	const views: Array<{inner: Quad; clip: string; side: boolean; seed: number}> = [
		{inner: backInner, clip: WINDOW_CLIPS[0], side: false, seed: 77},
	];
	let back = `<path ${cls("wood")} fill-rule="evenodd" d="${quadPath(backOuter)} ${quadPath(
		backInner
	)}"/>`;

	for (const x of [-WX / 2, 0, WX / 2]) {
		back += W.rect(x - 0.025, WY0 + FR, x + 0.025, WY1 - FR, cls("wood"));
	}

	back += W.rect(-WX + FR, 1.36, WX - FR, 1.41, cls("wood"));
	back += `<polygon points="${pts(backInner)}" fill="none" ${cls(
		undefined,
		"woodD"
	)} stroke-width="1.5"/>`;
	back += abox([-WX - 0.12, WX + 0.12], [WY0 - 0.06, WY0], [ZW - 0.16, ZW + 0.02], "woodL");
	back +=
		sprite([-WX + 0.32, WY0, ZW - 0.08], SPR.plant, 0.0085) +
		sprite([WX - 0.4, WY0, ZW - 0.08], SPR.jug, 0.0075);
	let curtains = "";

	for (const m of [1, -1]) {
		const o = WX - 1.1;
		curtains += Cp.poly(curtainOutline(m), cls("curtain"));
		curtains += (
			[
				[
					[-1.25 - o, 1.98],
					[-1.24 - o, 1.6],
					[-1.22 - o, 1.17],
				],
				[
					[-1.05 - o, 1.98],
					[-1.08 - o, 1.6],
					[-1.18 - o, 1.17],
				],
				[
					[-1.2 - o, 1.13],
					[-1.26 - o, 0.8],
					[-1.3 - o, 0.44],
				],
			] as const
		)
			.map(([a, c, b]) =>
				Cp.line(
					[a, ...quadratic(a, c, b)].map(([x, y]) => [x * m, y] as [number, number]),
					`${cls(undefined, "cream")} stroke-width="${strokeAt(
						Cp,
						(-1.2 - o) * m,
						1.2,
						0.012
					)}" opacity=".55"`
				)
			)
			.join("");
		curtains += Cp.ellipse((-1.22 - o) * m, 1.15, 0.1, 0.04, cls("gold"));
	}

	// The rod, in front of the curtains' heads: its brackets back to the wall, the rod, its finials.
	const {height: RH, end: RE, depth: RZ} = CURTAIN_ROD;
	const Rd = surface((s, t) => [s, t, RZ]);
	curtains +=
		`<g class="ps-yt-rod">` +
		[-1, 1]
			.map((m) =>
				abox(
					[m * 1.9 - 0.015, m * 1.9 + 0.015],
					[RH - 0.035, RH + 0.01],
					[RZ, Math.sqrt(R * R - 1.9 * 1.9)],
					"woodD"
				)
			)
			.join("") +
		line3(
			[-RE, RH, RZ],
			[RE, RH, RZ],
			`${cls(undefined, "woodD")} stroke-linecap="round"`,
			0.035
		) +
		[-1, 1].map((m) => Rd.circle(m * RE, RH, 0.028, cls("gold"))).join("") +
		`</g>`;

	let sideWindows = "";

	SIDE_WINDOWS.forEach((th, i) => {
		const fr = wallFrame(th);
		const S = surface((a, c) => fr.pt(a, 0.03, c));
		const corners: Array<[number, number]> = [
			[-0.6, 1.0],
			[0.6, 1.0],
			[0.6, 1.85],
			[-0.6, 1.85],
		];

		if (corners.some(([a, c]) => depthOf(fr.pt(a, 0.03, c)) < NEAR)) {
			return;
		}

		const innerQ = sidePane(fr);
		const outer: Quad = corners.map(([a, c]) => project(fr.pt(a, 0.03, c)));
		views.push({inner: innerQ, clip: WINDOW_CLIPS[i + 1], side: true, seed: 101 + i});
		sideWindows += piece(
			i === 0 ? "window-left" : "window-right",
			`<path ${cls("wood")} fill-rule="evenodd" d="${quadPath(outer)} ${quadPath(
				innerQ
			)}"/>` +
				S.rect(-0.022, 1.07, 0.022, 1.78, cls("wood")) +
				S.rect(-0.53, 1.42, 0.53, 1.46, cls("wood")) +
				`<polygon points="${pts(innerQ)}" fill="none" ${cls(
					undefined,
					"woodD"
				)} stroke-width="1.2"/>` +
				box(fr, [-0.68, 0.68], [0, 0.12], [0.94, 1.0], "woodL") +
				sideCurtains(fr)
		);
	});

	// The round stove and its pipe through the roof.
	const doorMap = (s: number, t: number): P3 => {
		const ph = STOVE_FACE + s / STOVE.r;
		return [
			STOVE.x + (STOVE.r + 0.003) * Math.cos(ph),
			t,
			STOVE.z + (STOVE.r + 0.003) * Math.sin(ph),
		];
	};
	const Dr = surface(doorMap);
	// The pipe stands a little behind the stove's middle and rises to the roof above it.
	const {x: pipeX, z: pipeZ, top: pipeTop} = PIPE;
	/** A ring round the pipe lying on the roof, `out` from its axis. */
	const onRoof = (out: number): P3[] =>
		Array.from({length: 28}, (_, i) => {
			const t = (i / 28) * 2 * Math.PI;
			const x = pipeX + out * Math.cos(t);
			const z = pipeZ + out * Math.sin(t);
			return [x, roofHeightAt(Math.hypot(x, z)), z];
		});
	// The stove, drawn twice: once in its place among what stands, once over the glows (body, below).
	const stoveBody =
		[...STOVE_FEET]
			.sort((p, q) => depthOf([q[0], 0.08, q[1]]) - depthOf([p[0], 0.08, p[1]]))
			.map(([fx, fz]) => stoveFoot(fx, fz))
			.join("") +
		// The body stands on its feet (2026-11-28: a skirt a little wider than it, uncapped, showed the
		// hearth between them and read as a loose ring).
		cylinderSide(STOVE.x, STOVE.z, STOVE.r, 0.15, 0.72, 'fill="url(#ps-yt-iron)"') +
		cylinderSide(STOVE.x, STOVE.z, STOVE.r + 0.008, 0.22, 0.25, 'fill="url(#ps-yt-brass)"') +
		cylinderSide(STOVE.x, STOVE.z, STOVE.r + 0.008, 0.64, 0.67, 'fill="url(#ps-yt-brass)"') +
		Dr.arched(
			-0.17,
			0.17,
			0.29,
			0.5,
			0.08,
			`${cls("ironD", "doorEdge")} stroke-width="${strokeAt(Dr, 0, 0.4, 0.012)}"`
		) +
		Dr.rect(-0.11, 0.26, 0.11, 0.28, cls("ironD")) +
		Dr.circle(0.148, 0.42, 0.017, cls("gold")) +
		cylinderSide(STOVE.x, STOVE.z, STOVE.r + 0.04, 0.72, 0.76, cls("ironTop")) +
		poly3(circle3(STOVE.x, 0.76, STOVE.z, STOVE.r + 0.04), cls("ironTopL")) +
		poly3(
			circle3(STOVE.x, 0.762, STOVE.z, STOVE.r - 0.06),
			`fill="none" ${cls(undefined, "ironRing")} stroke-width="1.2"`
		) +
		cylinderSide(pipeX, pipeZ, 0.11, 0.76, 0.84, cls("collar")) +
		poly3(circle3(pipeX, 0.84, pipeZ, 0.11, 24), cls("collarTop")) +
		// Where it passes through the roof's felt, a trim plate lying in the roof's slope, in the metal of the
		// pipe's bands, behind the pipe that rises into it (2026-11-30: a collar hanging below the roof read
		// as a hollow tube seen from below; a darker ring round the pipe, as a hole).
		poly3(onRoof(0.15), cls("pipeBand", undefined, "ps-yt-roofplate")) +
		cylinderSide(pipeX, pipeZ, 0.075, 0.84, pipeTop, cls("pipe")) +
		[1.1, 1.6, 2.1]
			.filter((h) => h + 0.04 < pipeTop - 0.1)
			.map((h) => cylinderSide(pipeX, pipeZ, 0.088, h, h + 0.04, cls("pipeBand")))
			.join("") +
		sprite(onStove(-0.17, 0.76, 0.1), SPR.pot, 0.0055) +
		sprite(onStove(0.18, 0.76, 0.12), SPR.kettle, 0.0055);
	const stove = piece("stove", stoveBody);
	// The pot's still steam, drawn once, over the stove's second drawing: the first is covered by the
	// second, and two .45 strokes read as 0.70 (the red team's D3).
	const potSteam = sprite(
		onStove(-0.17, 0.76, 0.1),
		`<g class="ps-yt-still-steam ps-yt-burn">${SPR.steam}</g>`,
		0.0055
	);
	// The door's opening: its sides, its foot and the arch's rise, on the door's surface; and its outline,
	// the foot sampled as it curves round the stove.
	const OPEN = {s0: -0.125, s1: 0.125, t0: 0.33, t1: 0.48, rise: 0.06};
	const doorOutline: Array<[number, number]> = [];

	for (let i = 0; i <= 4; i++) {
		doorOutline.push([OPEN.s0 + ((OPEN.s1 - OPEN.s0) * i) / 4, OPEN.t0]);
	}

	doorOutline.push([OPEN.s1, OPEN.t1]);

	for (let i = 1; i < 12; i++) {
		const u = i / 12;
		doorOutline.push([
			OPEN.s1 + (OPEN.s0 - OPEN.s1) * u,
			OPEN.t1 + OPEN.rise * Math.sin(Math.PI * u),
		]);
	}

	doorOutline.push([OPEN.s0, OPEN.t1]);
	// The still fire (still, reduced motion, the drawer): one frame of the moving fire (flames.ts), the flat
	// flame space stretched over the opening's box on screen and clipped to the opening.
	const doorOnScreen = doorOutline.map(([s, t]) => project(doorMap(s, t)));
	const doorXs = doorOnScreen.map((q) => q[0]);
	const doorYs = doorOnScreen.map((q) => q[1]);
	const ob = {
		x: Math.min(...doorXs),
		y: Math.min(...doorYs),
		w: Math.max(...doorXs) - Math.min(...doorXs),
		h: Math.max(...doorYs) - Math.min(...doorYs),
	};
	const cb = FLAME_CORE.box;
	const coreStill =
		`<radialGradient id="ps-yt-sfl-core">${FLAME_CORE.stops
			.map(([o, c, op]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${op}"/>`)
			.join("")}</radialGradient>` +
		`<ellipse cx="${(cb.x0 + cb.x1) / 2}" cy="${(cb.y0 + cb.y1) / 2}" rx="${
			(cb.x1 - cb.x0) / 2
		}" ry="${(cb.y1 - cb.y0) / 2}" fill="url(#ps-yt-sfl-core)"/>`;
	const fire =
		`<clipPath id="ps-yt-door"><polygon points="${pts(doorOnScreen)}"/></clipPath>` +
		`<g clip-path="url(#ps-yt-door)"><svg x="${n(ob.x)}" y="${n(ob.y)}" width="${n(
			ob.w
		)}" height="${n(ob.h)}" viewBox="0 0 ${FLAME_SPACE.width} ${
			FLAME_SPACE.height
		}" preserveAspectRatio="none">` +
		FLAME_LAYERS.map(
			(L, li) => (li === 1 ? coreStill : "") + flameShape(L, 0, `ps-yt-sfl-${L.name}`)
		).join("") +
		`</svg></g>`;
	// The firebox behind the door and its coal bed at the foot (§16), room colours the legibility sweep sees
	// (indoor.ts): dull embers, always drawn, the fire burning over them; by day, with the stove out, the dark
	// door and a few embers are all it shows, and by night the hour's shade darkens it behind the flames.
	const embers =
		Dr.arched(OPEN.s0, OPEN.s1, OPEN.t0, OPEN.t1, OPEN.rise, cls("firebox")) +
		Dr.arched(
			OPEN.s0,
			OPEN.s1,
			OPEN.t0,
			OPEN.t1,
			OPEN.rise,
			`fill="${FIREBOX_BURNING}" class="ps-yt-lit ps-yt-cavity"`
		) +
		Dr.rect(-0.12, 0.33, 0.12, 0.356, cls("coalBed")) +
		Dr.circle(-0.075, 0.345, 0.018, `fill="#b5401c" opacity=".75" ${LIT}`) +
		Dr.circle(-0.015, 0.342, 0.022, `fill="#d2582a" opacity=".7" ${LIT}`) +
		Dr.circle(0.045, 0.346, 0.017, `fill="#9c2f1a" opacity=".8" ${LIT}`) +
		Dr.circle(0.09, 0.343, 0.014, `fill="#c04a20" opacity=".7" ${LIT}`);
	const door = project(doorMap(0, 0.42));

	// The dining table on its pedestal and four feet, all of it on the rug: its top with a thick edge.
	const table = () => {
		const [tx, tz] = TABLE;
		// The legs behind the column first, those in front after it (2026-12-01: no collar round the
		// column, which showed no back; curved legs from a turned plinth in place of a cross of boxes).
		const mid = depthOf([tx, 0.05, tz]);
		const legs = TABLE_LEGS.map((a) => ({
			a,
			d: depthOf([tx + 0.3 * Math.cos(a), 0.05, tz + 0.3 * Math.sin(a)]),
		})).sort((p, q) => q.d - p.d);
		let s = legs
			.filter((l) => l.d > mid)
			.map((l) => tableLeg(l.a))
			.join("");
		s +=
			tablePlinth() +
			cylinderSide(tx, tz, 0.065, 0.27, 0.71, 'fill="url(#ps-yt-wood)"') +
			cylinderSide(tx, tz, 0.12, 0.66, 0.7, cls("furnD"));
		s += legs
			.filter((l) => l.d <= mid)
			.map((l) => tableLeg(l.a))
			.join("");
		s +=
			cylinderSide(tx, tz, 0.52, 0.7, 0.755, cls("furnD")) +
			poly3(circle3(tx, 0.755, tz, 0.52), cls("furn"));
		const T = surface((a, b) => [tx + a, 0.756, tz + b]);
		s +=
			T.ellipse(
				0,
				0,
				0.38,
				0.38,
				`fill="none" ${cls(undefined, "cream")} stroke-width="${strokeAt(T, 0, 0, 0.012)}"`
			) +
			T.ellipse(
				0,
				0,
				0.46,
				0.46,
				`fill="none" ${cls(undefined, "blue")} stroke-width="${strokeAt(
					T,
					0,
					0,
					0.012
				)}" stroke-dasharray="${strokeAt(T, 0, 0, 0.05)} ${strokeAt(T, 0, 0, 0.05)}"`
			);
		s +=
			sprite([tx + 0.08, 0.755, tz + 0.2], SPR.teapot, 0.006) +
			sprite([tx - 0.1, 0.755, tz - 0.05], SPR.dumplings, 0.006) +
			sprite([tx + 0.24, 0.755, tz - 0.14], SPR.tbowl, 0.006);
		return piece("table", s);
	};

	// The pieces along the wall, then everything standing, far to near.
	const lights: Lights = {};
	/** Each piece along the wall: its frame and how far it stands out, for its shadow on the floor. */
	const footprints: Array<{fr: Frame; d: number}> = [];
	const things: Array<{z: number; svg: string}> = ROOM.map(([kind]) => {
		const fr = wallPieceFrame(kind);
		const p = PIECES[kind](fr, lights);
		footprints.push({fr, d: p.d});
		return {z: depthOf(fr.pt(0, p.d, 0.6)), svg: piece(kind, p.svg)};
	});
	things.push({
		z: depthOf([
			STOVE.x + STOVE.r * Math.cos(STOVE_TO_EYE),
			0.4,
			STOVE.z + STOVE.r * Math.sin(STOVE_TO_EYE),
		]),
		svg: stove,
	});
	things.push({z: depthOf([TABLE[0], 0.4, TABLE[1]]), svg: table()});

	for (const c of CHAIRS) {
		things.push({z: depthOf([c.x, 0.5, c.z]), svg: chair(freeFrame(c.x, c.z, c.nx, c.nz))});
	}

	things.push({
		z: depthOf([STEREO.x, 0.4, STEREO.z]),
		svg: stereo(freeFrame(STEREO.x, STEREO.z, STEREO.nx, STEREO.nz)),
	});

	things.push({
		z: depthOf([BASKET[0], 0.3, BASKET[1]]),
		svg: piece("basket", woodBasket()),
	});
	const standing = things
		.filter((t) => t.z > NEAR)
		.sort((a, b) => b.z - a.z)
		.map((t) => t.svg)
		.join("");

	// The floor's things: the rug, the hearth, the light that falls there.
	const Fl = surface((a, b) => [a, 0.005, b]);
	// Soft contact shadows under what stands on the floor (2026-11-27): each a soft-edged ellipse on its
	// footprint, the whole set light (a fifth black at most), drawn under the standing pieces.
	const SH = 'fill="url(#ps-yt-shadow)"';
	const Fs = surface((a, b) => [a, 0.006, b]);
	const shadows =
		`<g class="ps-yt-shadows" opacity=".18">` +
		Fs.ellipse(STOVE.x, STOVE.z, STOVE.r + 0.12, STOVE.r + 0.12, SH) +
		Fs.ellipse(TABLE[0], TABLE[1], 0.5, 0.5, SH) +
		CHAIRS.map((c) => Fs.ellipse(c.x, c.z, 0.28, 0.28, SH)).join("") +
		surface((a, b) =>
			freeFrame(STEREO.x, STEREO.z, STEREO.nx, STEREO.nz).pt(a, b, 0.006)
		).ellipse(0, 0, 0.56, 0.22, SH) +
		Fs.ellipse(BASKET[0], BASKET[1], 0.2, 0.2, SH) +
		footprints
			.map(({fr, d}) =>
				surface((a, b) => fr.pt(a, b, 0.006)).ellipse(0, d / 2, 0.62, d / 2 + 0.08, SH)
			)
			.join("") +
		`</g>`;
	const rug =
		Fl.ellipse(0, 0.1, RUG_R, RUG_R, cls("rug"), 72) +
		Fl.ellipse(
			0,
			0.1,
			RUG_R - 0.14,
			RUG_R - 0.14,
			`fill="none" ${cls(undefined, "rugB")} stroke-width="${strokeAt(Fl, 0, 0.1, 0.05)}"`,
			72
		) +
		Fl.ellipse(
			0,
			0.1,
			RUG_R - 0.64,
			RUG_R - 0.64,
			`fill="none" ${cls(undefined, "rugB")} stroke-width="${strokeAt(Fl, 0, 0.1, 0.015)}"`,
			72
		);
	const lamp = lights.lamp && depthOf(lights.lamp) > NEAR ? project(lights.lamp) : null;
	const screenAt = lights.screen && depthOf(lights.screen) > NEAR ? project(lights.screen) : null;
	const backBox = bbox(backInner);

	const defs =
		`<defs>` +
		`<linearGradient id="ps-yt-roof" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="380"><stop offset="0" ${cls(
			"roofA",
			undefined,
			"ps-yt-stop"
		)}/><stop offset="1" ${cls("roofB", undefined, "ps-yt-stop")}/></linearGradient>` +
		`<linearGradient id="ps-yt-wall" gradientUnits="userSpaceOnUse" x1="0" y1="300" x2="0" y2="700"><stop offset="0" ${cls(
			"wallA",
			undefined,
			"ps-yt-stop"
		)}/><stop offset="1" ${cls("wallB", undefined, "ps-yt-stop")}/></linearGradient>` +
		`<linearGradient id="ps-yt-floor" gradientUnits="userSpaceOnUse" x1="0" y1="470" x2="0" y2="820"><stop offset="0" ${cls(
			"floorA",
			undefined,
			"ps-yt-stop"
		)}/><stop offset="1" ${cls("floorB", undefined, "ps-yt-stop")}/></linearGradient>` +
		`<linearGradient id="ps-yt-iron" x1="0" y1="0" x2="1" y2="0"><stop offset="0" ${cls(
			"ironD",
			undefined,
			"ps-yt-stop"
		)}/><stop offset=".38" ${cls("ironLit", undefined, "ps-yt-stop")}/><stop offset=".62" ${cls(
			"ironMid",
			undefined,
			"ps-yt-stop"
		)}/><stop offset="1" ${cls("ironShadow", undefined, "ps-yt-stop")}/></linearGradient>` +
		`<linearGradient id="ps-yt-brass" x1="0" y1="0" x2="1" y2="0"><stop offset="0" ${cls(
			"brassA",
			undefined,
			"ps-yt-stop"
		)}/><stop offset=".38" ${cls("brassB", undefined, "ps-yt-stop")}/><stop offset=".62" ${cls(
			"brassC",
			undefined,
			"ps-yt-stop"
		)}/><stop offset="1" ${cls("brassD", undefined, "ps-yt-stop")}/></linearGradient>` +
		// Across a bottle lying on its side (2026-11-30): a highlight along its top, its glass's own colour,
		// then shadow beneath, in the hour's light.
		`<linearGradient id="ps-yt-bottle-round" x1="0" y1="0" x2="0" y2="1">` +
		`<stop offset="0" stop-opacity=".34" ${cls("white", undefined, "ps-yt-stop")}/>` +
		`<stop offset=".3" stop-opacity=".08" ${cls("white", undefined, "ps-yt-stop")}/>` +
		`<stop offset=".5" stop-opacity="0" ${cls("black", undefined, "ps-yt-stop")}/>` +
		`<stop offset=".82" stop-opacity=".32" ${cls("black", undefined, "ps-yt-stop")}/>` +
		`<stop offset="1" stop-opacity=".5" ${cls(
			"black",
			undefined,
			"ps-yt-stop"
		)}/></linearGradient>` +
		`<linearGradient id="ps-yt-wood" x1="0" y1="0" x2="1" y2="0"><stop offset="0" ${cls(
			"woodRed",
			undefined,
			"ps-yt-stop"
		)}/><stop offset=".4" ${cls("furnL", undefined, "ps-yt-stop")}/><stop offset="1" ${cls(
			"woodRed",
			undefined,
			"ps-yt-stop"
		)}/></linearGradient>` +
		`<linearGradient id="ps-yt-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color: var(--ps-sky-top)"/><stop offset=".55" style="stop-color: var(--ps-sky-mid)"/><stop offset="1" style="stop-color: var(--ps-sky-hor)"/></linearGradient>` +
		`<radialGradient id="ps-yt-sun-glow"><stop offset="0" stop-color="#ffe2a0" stop-opacity=".9"/><stop offset="1" stop-color="#ffb060" stop-opacity="0"/></radialGradient>` +
		`<radialGradient id="ps-yt-g-fire"><stop offset="0" stop-color="#ffa040" stop-opacity=".85"/><stop offset=".45" stop-color="#ff7a2a" stop-opacity=".32"/><stop offset="1" stop-color="#ff6a20" stop-opacity="0"/></radialGradient>` +
		`<radialGradient id="ps-yt-g-lamp"><stop offset="0" stop-color="#ffd08a" stop-opacity=".8"/><stop offset="1" stop-color="#ffb060" stop-opacity="0"/></radialGradient>` +
		`<radialGradient id="ps-yt-g-screen"><stop offset="0" stop-color="#9fbaff" stop-opacity=".55"/><stop offset="1" stop-color="#7f9fff" stop-opacity="0"/></radialGradient>` +
		`<radialGradient id="ps-yt-shadow"><stop offset="0" stop-color="#000"/><stop offset=".6" stop-color="#000" stop-opacity=".7"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>` +
		`<radialGradient id="ps-yt-g-golden"><stop offset="0" stop-color="#ffb070" stop-opacity=".9"/><stop offset="1" stop-color="#ffb070" stop-opacity="0"/></radialGradient>` +
		`<clipPath id="ps-yt-roof-clip"><polygon points="${roofPoly}"/></clipPath>` +
		`<clipPath id="ps-yt-wall-clip"><polygon points="${wallPoly}"/></clipPath>` +
		// The views out and their weather overdraw their openings by 2 units (the frames cover it).
		views
			.map(
				(v) =>
					`<clipPath id="${v.clip}"><polygon points="${pts(
						grow(v.inner, 2)
					)}"/></clipPath>`
			)
			.join("") +
		`<clipPath id="ps-yt-crown"><polygon points="${openingPts}"/></clipPath>` +
		`<clipPath id="ps-yt-crown-out"><polygon points="${openingOut}"/></clipPath>` +
		// The front's holes: exactly the openings, where the back shows through. A clip, not a mask: a
		// mask re-rasters its whole svg off the pixel grid at a fractional scale.
		`<clipPath id="ps-yt-openings"><path clip-rule="evenodd" d="M-3000,-3000H5000V5000H-3000Z${[
			...views.map((v) => v.inner),
			opening,
		]
			.map((q) => `M${q.map((p) => `${n(p[0])},${n(p[1])}`).join("L")}Z`)
			.join("")}"/></clipPath>` +
		`</defs>`;

	// What is seen through the openings (plan 2, task 2): the views out, their weather (the scene fills
	// it for the day), the crown's sky, its veil and its still stars, each overdrawing its opening.
	const behind =
		views.map((v) => windowView(v.inner, v.clip, v.side, v.seed)).join("") +
		piece(
			"crown",
			`<polygon points="${openingOut}" style="fill: color-mix(in oklab, var(--ps-sky-top), var(--ps-sky-mid) 35%)"/>` +
				`<polygon points="${openingOut}" style="fill: var(--ps-veil-c); opacity: var(--ps-veil)"/>` +
				`<g clip-path="url(#ps-yt-crown-out)"><g class="ps-yt-star">${crownStars}</g></g>`
		) +
		// The day's weather over the views and the crown's sky alike (2026-12-02: the crown has it too).
		`<g class="ps-yt-weather" data-weather=""></g>`;

	// Everything else, with holes at the openings for the back to show through; nothing in it blends.
	const inFront =
		`<g clip-path="url(#ps-yt-openings)">` +
		// The floor first: everything else stands on it or rises from its edge.
		`<rect x="-3000" y="-3000" width="8000" height="8000" fill="url(#ps-yt-floor)"/>` +
		`<g opacity=".5">${boards}</g>` +
		// The roof and its poles, the crown's ring.
		`<polygon points="${roofPoly}" fill="url(#ps-yt-roof)"/>` +
		`<g clip-path="url(#ps-yt-roof-clip)">${poles}</g>` +
		poly3(circle3(0, CROWN_H, 0, CROWN_R + 0.1), cls("crown")) +
		// The wall: lining, lattice, the band under the roof and the skirt.
		`<polygon points="${wallPoly}" fill="url(#ps-yt-wall)"/>` +
		`<g clip-path="url(#ps-yt-wall-clip)" opacity=".9">${lattice}</g>` +
		ribbon(WALL_H - 0.09, WALL_H, R - 0.04, cls("band")) +
		ribbon(0, 0.1, R - 0.04, cls("skirt")) +
		// The wall's foot a little darker above its skirt, where the floor and the wall meet (2026-11-27).
		ribbon(0.1, 0.32, R - 0.045, `${cls("woodD", undefined, "ps-yt-wallfoot")} opacity=".12"`) +
		`</g>` +
		// The crown's bent ribs and its rim, over its sky.
		`<g class="ps-yt-ribs"><g clip-path="url(#ps-yt-crown)">${ribs}</g>` +
		poly3(
			circle3(0, CROWN_H, 0, CROWN_R - 0.03),
			`fill="none" ${cls(undefined, "poleEdge")} stroke-width="2"`
		) +
		`</g>` +
		// The windows' frames.
		piece("window-back", back) +
		piece("curtains", curtains) +
		sideWindows +
		// On the floor: the rug, the hearth, the light that falls there.
		piece("rug", rug) +
		Fl.ellipse(STOVE.x, STOVE.z, STOVE.plate, STOVE.plate, cls("hearth")) +
		Fl.ellipse(STOVE.x, STOVE.z, STOVE.plate - 0.08, STOVE.plate - 0.08, cls("hearthL")) +
		shadows +
		`<g class="ps-yt-golden">${Fl.ellipse(
			0.15,
			2.4,
			0.9,
			0.5,
			`fill="#ffc070" opacity=".6" ${LIT}`
		)}<ellipse cx="${n(backBox.x + backBox.w / 2)}" cy="${n(
			backBox.y + backBox.h / 2
		)}" rx="${n(backBox.w * 0.8)}" ry="${n(
			backBox.h * 1.2
		)}" fill="url(#ps-yt-g-golden)"/></g>` +
		// Everything standing, far to near.
		standing;

	// The glows light the walls, the floor and everything standing: layers of their own that ps.css
	// screen-blends over the room (the mockup's order); the fire's sits in a box that can flicker.
	// The fire's glow is thrown forward from the door, in the air and on the floor, never behind the stove
	// (2026-11-30: "the glow should face one direction from the stove ... light can't project through the
	// back of the stove"): the air's centred before the door, the floor's an ellipse along the way it faces.
	const airGlow = project(onStove(0, 0.45, 1.15));
	const ahead = freeFrame(STOVE.x, STOVE.z, Math.cos(STOVE_FACE), Math.sin(STOVE_FACE));
	const fireGlow =
		`<circle class="ps-yt-glow-fire" cx="${n(airGlow[0])}" cy="${n(airGlow[1])}" r="${n(
			(FOCAL * 1.15) / airGlow[2]
		)}" fill="url(#ps-yt-g-fire)"/>` +
		`<g class="ps-yt-glow-fire">${surface((a, b) => ahead.pt(a, b, 0.005)).ellipse(
			0,
			1.3,
			1.15,
			0.95,
			'fill="url(#ps-yt-g-fire)" class="ps-yt-firefan"'
		)}</g>`;
	const otherGlows =
		(lamp
			? `<circle class="ps-yt-glow-lamp" cx="${n(lamp[0])}" cy="${n(lamp[1])}" r="${n(
					(FOCAL * 0.75) / lamp[2]
			  )}" fill="url(#ps-yt-g-lamp)"/>`
			: "") +
		(screenAt
			? `<circle class="ps-yt-glow-screen" cx="${n(screenAt[0])}" cy="${n(
					screenAt[1]
			  )}" r="${n((FOCAL * 0.45) / screenAt[2])}" fill="url(#ps-yt-g-screen)"/>`
			: "");

	// Over the glows: the stove drawn again, so its iron stays dark against its own glow; and what
	// stays bright in the dark. (The sun's beam through the crown, drawn over everything it crossed,
	// washed the furniture out; it went, with its pool on the floor, 2026-11-27.)
	const over =
		`<g class="ps-yt-stove-over">${stoveBody}${potSteam}</g>` +
		`<g class="ps-yt-embers">${embers}</g>` +
		`<g class="ps-yt-still-hearth ps-yt-burn">${fire}</g>` +
		(lights.lampLit ? `<g class="ps-yt-glow-lamp">${lights.lampLit}</g>` : "") +
		(lights.screenFace ? `<g class="ps-yt-glow-screen">${lights.screenFace}</g>` : "");

	// What moves over it all (plan 2, task 4; plan 3): the fire's flames in the door, the lamp's flame, and
	// the pot's steam; each in a box in the design frame (room-motion.ts), drawn in its own svg.
	const place = (b: {x: number; y: number; w: number; h: number}) =>
		`--x:${n(b.x)};--y:${n(b.y)};--w:${n(b.w)};--h:${n(b.h)}`;
	const viewBox = (b: {x: number; y: number; w: number; h: number}) =>
		`${n(b.x)} ${n(b.y)} ${n(b.w)} ${n(b.h)}`;
	const fireBox = bbox(
		[doorMap(-0.14, 0.31), doorMap(0.14, 0.31), doorMap(-0.14, 0.57), doorMap(0.14, 0.57)].map(
			project
		) as Quad
	);
	// The door's opening in percent of the box: the flames' clip, sampled finer than the still fire's
	// outline (its foot curves round the stove).
	const inBox = (s: number, t: number) => {
		const [x, y] = project(doorMap(s, t));
		return [((x - fireBox.x) / fireBox.w) * 100, ((y - fireBox.y) / fireBox.h) * 100];
	};
	const clip = doorOutline
		.map(([s, t]) =>
			inBox(s, t)
				.map((v) => `${n(v)}%`)
				.join(" ")
		)
		.join(",");

	// The fire (§16; the user, 2026-11-21: "soft firelight, flowing"): the firebox's glow and the embers'
	// pulse behind three blurred layers of flame, each six poses that fade into one another (room-motion.ts),
	// the white-hot core between the outer flame and the two that add their light to it. The flat flame
	// space is stretched over the opening's box, in percent of the fire's box.
	const corners = doorOutline.map(([s, t]) => inBox(s, t));
	const aL = Math.min(...corners.map((c) => c[0]));
	const aT = Math.min(...corners.map((c) => c[1]));
	const aW = Math.max(...corners.map((c) => c[0])) - aL;
	const aH = Math.max(...corners.map((c) => c[1])) - aT;
	const inSpace = (x0: number, y0: number, x1: number, y1: number) =>
		`left:${n(aL + (aW * x0) / FLAME_SPACE.width)}%;top:${n(
			aT + (aH * y0) / FLAME_SPACE.height
		)}%;width:${n((aW * (x1 - x0)) / FLAME_SPACE.width)}%;height:${n(
			(aH * (y1 - y0)) / FLAME_SPACE.height
		)}%`;
	const whole = inSpace(0, 0, FLAME_SPACE.width, FLAME_SPACE.height);
	const flames =
		`<div class="ps-ym-fback" style="${whole}"></div>` +
		`<div class="ps-ym-fembers" style="${inSpace(
			0,
			45,
			FLAME_SPACE.width,
			FLAME_SPACE.height
		)}"></div>` +
		FLAME_LAYERS.map(
			(L, li) =>
				(li === 1
					? `<div class="ps-ym-hotcore" style="${inSpace(
							cb.x0,
							cb.y0,
							cb.x1,
							cb.y1
					  )}"></div>`
					: "") +
				`<div class="ps-ym-fl ps-ym-fl-${L.name}" style="${whole}">` +
				Array.from(
					{length: FLAME_POSES},
					(_, k) =>
						`<div class="ps-ym-fpose" style="--fk:${k}">${flameSvg(
							L,
							k,
							`ps-yt-fl-${L.name}-${k}`
						)}</div>`
				).join("") +
				`</div>`
		).join("");
	let moving =
		`<div class="ps-ym-fire" style="${place(fireBox)};clip-path:polygon(${clip})">` +
		`<div class="ps-ym-flames">${flames}</div>` +
		`</div>`;

	const potRim = project(onStove(-0.17, 0.84, 0.1));
	moving +=
		`<div class="ps-ym-steam" style="--x:${n(potRim[0])};--y:${n(potRim[1])};--w:0;--h:0">` +
		[0, -1.2, -2.4].map((d) => `<i style="--sd:3.6s;--sdl:${d}s"></i>`).join("") +
		`</div>`;

	const layer = (names: string, content: string) =>
		`<svg class="${names}" viewBox="${DESIGN_FRAME.x} ${DESIGN_FRAME.y} ${DESIGN_FRAME.width} ${DESIGN_FRAME.height}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${content}</svg>`;

	return (
		`<div class="ps-indoor">` +
		layer("ps-yt", defs + behind) +
		`<div class="ps-ym-panes" data-weather=""></div>` +
		layer("ps-yt ps-yt-front", inFront) +
		`<div class="ps-ym-fireglow">${layer("ps-yt", fireGlow)}</div>` +
		layer("ps-yt ps-yt-glow", otherGlows) +
		layer("ps-yt ps-yt-over", over) +
		`<div class="ps-ym-top">${moving}</div>` +
		`</div>`
	);
}
