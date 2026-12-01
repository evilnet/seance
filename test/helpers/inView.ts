import {expect} from "chai";
import {boxInView, makeInView, type Box, type InViewEnv} from "../../client/js/helpers/inView";

const box = (top: number, left: number, bottom: number, right: number): Box => ({
	top,
	left,
	bottom,
	right,
	width: right - left,
	height: bottom - top,
});

/** A page with no DOM: frames run when told, scrolls and size changes fired by hand. */
function fakePage() {
	const frames: Array<() => void> = [];
	const pageListeners = new Set<() => void>();
	const sizeListeners = new Map<Element, Set<() => void>>();
	const shown = new Map<Element, boolean>();
	let measures = 0;
	const env: InViewEnv = {
		frame: (run) => void frames.push(run),
		listen(onAny) {
			pageListeners.add(onAny);
			return () => pageListeners.delete(onAny);
		},
		sizes(el, onAny) {
			const set = sizeListeners.get(el) ?? new Set();
			set.add(onAny);
			sizeListeners.set(el, set);
			return () => set.delete(onAny);
		},
		measure(target) {
			measures++;
			return shown.get(target) ?? false;
		},
	};
	return {
		env,
		frames,
		pageListeners,
		show: (el: Element, on: boolean) => shown.set(el, on),
		scroll: () => [...pageListeners].forEach((f) => f()),
		resize: (el: Element) => [...(sizeListeners.get(el) ?? [])].forEach((f) => f()),
		sizeWatchers: (el: Element) => sizeListeners.get(el)?.size ?? 0,
		runFrames() {
			for (const run of frames.splice(0)) {
				run();
			}
		},
		measures: () => measures,
	};
}

const el = (name: string) => ({name} as unknown as Element);

describe("whether an element is in view, without an IntersectionObserver (helpers/inView.ts)", function () {
	it("tells where it starts, once, a frame later", function () {
		const page = fakePage();
		const button = el("button");
		page.show(button, true);
		const told: boolean[] = [];
		makeInView(page.env)(button, (v) => told.push(v));
		expect(told, "not before the frame").to.deep.equal([]);
		page.runFrames();
		expect(told).to.deep.equal([true]);
	});

	it("tells a change, and not a scroll that changes nothing", function () {
		const page = fakePage();
		const button = el("button");
		const told: boolean[] = [];
		makeInView(page.env)(button, (v) => told.push(v));
		page.runFrames();
		page.scroll();
		page.runFrames();
		expect(told, "still out of view").to.deep.equal([false]);
		page.show(button, true);
		page.scroll();
		page.runFrames();
		expect(told).to.deep.equal([false, true]);
	});

	it("looks once a frame, however many scrolls came, for every watch at once", function () {
		const page = fakePage();
		const watch = makeInView(page.env);
		watch(el("a"), () => {});
		watch(el("b"), () => {});
		page.runFrames();
		const before = page.measures();
		page.scroll();
		page.scroll();
		page.scroll();
		expect(page.frames, "one frame asked").to.have.length(1);
		page.runFrames();
		expect(page.measures() - before, "one look per watch").to.equal(2);
	});

	it("looks again when the element or its root changes size", function () {
		const page = fakePage();
		const button = el("button");
		const root = el("root");
		const told: boolean[] = [];
		makeInView(page.env)(button, (v) => told.push(v), root);
		page.runFrames();
		page.show(button, true);
		page.resize(button);
		page.runFrames();
		page.show(button, false);
		page.resize(root);
		page.runFrames();
		expect(told).to.deep.equal([false, true, false]);
	});

	it("tells the state again on a recheck, changed or not; a check tells only a change", function () {
		const page = fakePage();
		const button = el("button");
		page.show(button, true);
		const told: boolean[] = [];
		const w = makeInView(page.env)(button, (v) => told.push(v));
		page.runFrames();
		w.check();
		page.runFrames();
		expect(told, "a check, nothing changed").to.deep.equal([true]);
		w.recheck();
		page.runFrames();
		expect(told, "a recheck").to.deep.equal([true, true]);
	});

	it("tells nothing once disconnected, and stops listening to the page with the last watch", function () {
		const page = fakePage();
		const watch = makeInView(page.env);
		const a = el("a");
		const told: boolean[] = [];
		const first = watch(a, (v) => told.push(v));
		const second = watch(el("b"), () => {});
		expect(page.pageListeners.size, "one listener for the page").to.equal(1);
		page.show(a, true);
		first.disconnect();
		page.runFrames();
		expect(told, "its first frame came after").to.deep.equal([]);
		expect(page.sizeWatchers(a), "its size no longer watched").to.equal(0);
		expect(page.pageListeners.size, "the other still listens").to.equal(1);
		second.disconnect();
		expect(page.pageListeners.size).to.equal(0);
	});

	describe("the box test", function () {
		const clip = box(0, 0, 100, 100);

		it("counts a box inside, or only touching the edge, as in view (as isIntersecting does)", function () {
			expect(boxInView(box(10, 10, 20, 20), [clip])).to.equal(true);
			expect(boxInView(box(100, 10, 120, 20), [clip]), "touching the bottom").to.equal(true);
			expect(boxInView(box(101, 10, 120, 20), [clip]), "below").to.equal(false);
		});

		it("needs the box inside every clip, and a box at all", function () {
			expect(boxInView(box(10, 10, 20, 20), [clip, box(50, 0, 100, 100)])).to.equal(false);
			expect(boxInView(box(0, 0, 0, 0), [clip]), "display: none").to.equal(false);
		});
	});
});
