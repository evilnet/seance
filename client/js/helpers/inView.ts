/**
 * Whether an element is in view, told as an IntersectionObserver tells it (where
 * it starts, then each change) without one. While a page holds any
 * IntersectionObserver, Chromium makes every frame with a transform animation
 * a main-thread one that restyles every running animation, even an observer
 * on a button nobody scrolls to: a theme's drifting cloud then costs the
 * main thread every frame (docs/resources/client-features.md § In view
 * without an IntersectionObserver; measured in headless Chromium, unverified
 * in headed Chrome and in Safari). This looks after a scroll anywhere in
 * the page, a resize of the window, or a size change of the element or its
 * root, at most once a frame, and only then.
 *
 * DOM-free until a watch starts, so mocha loads it.
 */

/** A box on the screen, as getBoundingClientRect gives it. */
export interface Box {
	top: number;
	right: number;
	bottom: number;
	left: number;
	width: number;
	height: number;
}

/**
 * Whether a box shows within every one of its clips. Touching an edge counts, as
 * it does for isIntersecting; a box with no size (display: none) does not.
 */
export function boxInView(target: Box, clips: readonly Box[]): boolean {
	if (target.width === 0 && target.height === 0) {
		return false;
	}

	return clips.every(
		(clip) =>
			target.bottom >= clip.top &&
			target.top <= clip.bottom &&
			target.right >= clip.left &&
			target.left <= clip.right
	);
}

/** What a watch needs of the page; the browser's below, a fake one in the tests. */
export interface InViewEnv {
	/** Run once at the next frame. */
	frame(run: () => void): void;
	/** Call on any scroll in the page or resize of the window; returns how to stop. */
	listen(onAny: () => void): () => void;
	/** Call when the element's size changes; returns how to stop. */
	sizes(el: Element, onAny: () => void): () => void;
	/** Whether the element shows, within its root when it has one. */
	measure(target: Element, root: Element | null): boolean;
}

export interface InViewWatch {
	/** Look again at the next frame; tell only a change. */
	check(): void;
	/** Look again at the next frame and tell the state, changed or not (an observer's unobserve and observe). */
	recheck(): void;
	/** Tell nothing more. */
	disconnect(): void;
}

interface Watch {
	target: Element;
	root: Element | null;
	onChange: (inView: boolean) => void;
	last: boolean | undefined;
	stops: Array<() => void>;
}

/** A watcher over one page: one listener for the page, one look a frame for every watch. */
export function makeInView(env: InViewEnv) {
	const watches = new Set<Watch>();
	/** The watches to look at next frame, and whether to tell even an unchanged state. */
	const due = new Map<Watch, boolean>();
	let framed = false;
	let stopPage: (() => void) | null = null;

	const look = () => {
		framed = false;
		const now = [...due];
		due.clear();

		for (const [w, fresh] of now) {
			if (!watches.has(w)) {
				continue;
			}

			const inView = env.measure(w.target, w.root);

			if (fresh || inView !== w.last) {
				w.last = inView;
				w.onChange(inView);
			}
		}
	};

	const schedule = (w: Watch, fresh: boolean) => {
		due.set(w, fresh || (due.get(w) ?? false));

		if (!framed) {
			framed = true;
			env.frame(look);
		}
	};

	const onPage = () => {
		for (const w of watches) {
			schedule(w, false);
		}
	};

	return function watch(
		target: Element,
		onChange: (inView: boolean) => void,
		root: Element | null = null
	): InViewWatch {
		const w: Watch = {target, root, onChange, last: undefined, stops: []};
		watches.add(w);
		stopPage ??= env.listen(onPage);
		w.stops.push(env.sizes(target, () => schedule(w, false)));

		if (root) {
			w.stops.push(env.sizes(root, () => schedule(w, false)));
		}

		schedule(w, true);
		return {
			check: () => watches.has(w) && schedule(w, false),
			recheck: () => watches.has(w) && schedule(w, true),
			disconnect() {
				if (!watches.delete(w)) {
					return;
				}

				due.delete(w);
				w.stops.forEach((stop) => stop());

				if (watches.size === 0 && stopPage) {
					stopPage();
					stopPage = null;
				}
			},
		};
	};
}

const viewport = (): Box => ({
	top: 0,
	left: 0,
	right: window.innerWidth,
	bottom: window.innerHeight,
	width: window.innerWidth,
	height: window.innerHeight,
});

const browser: InViewEnv = {
	frame: (run) => void window.requestAnimationFrame(run),
	listen(onAny) {
		// Scroll events do not bubble; caught on the way down, one listener hears every scroller.
		document.addEventListener("scroll", onAny, {capture: true, passive: true});
		window.addEventListener("resize", onAny, {passive: true});
		return () => {
			document.removeEventListener("scroll", onAny, {capture: true});
			window.removeEventListener("resize", onAny);
		};
	},
	sizes(el, onAny) {
		const observer = new ResizeObserver(() => onAny());
		observer.observe(el);
		return () => observer.disconnect();
	},
	measure(target, root) {
		if (!target.isConnected) {
			return false;
		}

		const clips = [viewport()];

		if (root) {
			clips.push(root.getBoundingClientRect());
		}

		return boxInView(target.getBoundingClientRect(), clips);
	},
};

let pageWatch: ReturnType<typeof makeInView> | null = null;

/** Watch an element in the page, within `root` (its scroller) when given. */
export function watchInView(
	target: Element,
	onChange: (inView: boolean) => void,
	root: Element | null = null
): InViewWatch {
	pageWatch ??= makeInView(browser);
	return pageWatch(target, onChange, root);
}
