/**
 * Sizes the app to the visual viewport on touch devices.
 *
 * iOS does not shrink the layout viewport for the on-screen keyboard:
 * `innerHeight` stays put while `visualViewport.height` drops, so an app at
 * `height: 100%` keeps its composer behind the keyboard. `--viewport-height`
 * publishes the visual viewport and <body> is sized from it (style.css).
 * Touch-primary devices only, so a desktop pinch-zoom leaves the layout
 * alone; a no-op on Android, where the two viewports agree.
 *
 * Two iOS quirks shape the rest. The resize that announces the keyboard
 * carries a mid-animation height, so a measurement is re-read a few times
 * after the event. And an app switch dismisses the keyboard without a
 * `focusout` or a `resize`, after which `visualViewport.height` keeps the
 * keyboard-up value while `innerHeight` is restored: so the page drops its
 * own focus as it goes hidden, and while no text field has focus — the only
 * time the keyboard is down for certain — the larger of the two wins. iOS
 * 27.3 goes further and can leave both at the keyboard-up height once it has
 * gone, so a home-screen app also remembers its full height (restingHeight),
 * and lets go of a field the keyboard left behind (focusStranded), whose form
 * bar would otherwise float over the composer.
 *
 * The same measurement says whether the keyboard is up at all, and that is
 * published as `html[data-keyboard="up"]` for the rules that make room for it
 * (style.css). The caret is not that signal: iOS's shake-to-undo alert takes
 * the keyboard down and, dismissed, hands the field its focus back with the
 * keyboard still down (phone-measured 2026-09-12), so a rule on `:focus`
 * would keep the composer in the home indicator.
 *
 * Vue-free; boot.ts installs it.
 */

import {hasVirtualKeyboard} from "./device";
import {isIOSShell, nativeCall, nativeListen} from "./shell";

/** When a measurement is re-read after its event, in ms. The keyboard animates for ~250 ms. */
export const SETTLE_DELAYS_MS = [50, 150, 300, 600];

/** A visual viewport at least this much shorter than the window is the keyboard (or Safari's form bar) over the page; anything less is rounding. */
export const KEYBOARD_MIN_PX = 8;

/** Whether the keyboard (or Safari's form bar) is up: the window is taller than what it shows, and a text field is why. */
export function keyboardUp(visual: number, inner: number, textFieldFocused: boolean): boolean {
	return textFieldFocused && inner - visual >= KEYBOARD_MIN_PX;
}

/**
 * Whether a text field is left holding focus the keyboard no longer backs: it
 * was up on the last reading and is down on this one, and the field still has
 * the caret. iOS 27.3's home-screen app can take the keyboard down that way
 * and leave its form bar (˄ ˅ ✓) floating over the composer, with nothing
 * focused to step between and its ✓ the only way to clear it; the page lets
 * go of the field instead (installViewportHooks), as the ✓ would.
 */
export function focusStranded(wasUp: boolean, up: boolean, textFieldFocused: boolean): boolean {
	return wasUp && !up && textFieldFocused;
}

/** How long a field must hold the caret with the keyboard gone before the
 * page blurs it, in ms: within the settle re-reads (SETTLE_DELAYS_MS). */
export const STRANDED_CONFIRM_MS = 250;

/** The window's full height, as the last readings with the keyboard down
 * saw it, at the width it was read at. */
export interface RestingHeight {
	width: number;
	height: number;
}

/**
 * The height to size the app to with no text field focused, in a home-screen
 * app: the tallest of this reading and the window's full height before, at
 * the same width. iOS 27.3 can leave both `visualViewport.height` and
 * `innerHeight` at the keyboard-up height after the keyboard has gone, with
 * no event to correct them, and the app sat in the top half of the screen
 * over an empty band. A home-screen app's window does not change height
 * while its width stays (no browser toolbar comes and goes), so a shorter
 * reading there is a stale one. A new width (a rotation, an iPad window
 * resized) starts again from the reading.
 */
export function restingHeight(
	measured: number,
	width: number,
	resting: RestingHeight | null,
	cap = Infinity
): RestingHeight {
	if (!resting || resting.width !== width) {
		return {width, height: Math.min(measured, cap)};
	}

	return {width, height: Math.min(Math.max(measured, resting.height), cap)};
}

/**
 * The most a window `width` wide can be tall on a screen `short` × `long`:
 * the long side while the width fits in the short one (portrait), else the
 * short side. A reading mid-rotation can pair the new width with the old
 * height, and kept as the resting height it would hold the app taller than
 * the screen.
 */
export function heightCap(width: number, short: number, long: number): number {
	return width <= short ? long : short;
}

/** A screen whose short side is below this is a phone's, in CSS px: no
 * window there is resized but by rotating it, and no keyboard floats. */
export const PHONE_SCREEN_MAX_PX = 600;

/** One reading of the viewport, as the trace keeps it (viewportTrace). */
export interface ViewportReading {
	/** ms since the page loaded. */
	t: number;
	/** What asked for the reading. */
	why: string;
	/** The focused element, `tag#id`, or "". */
	focus: string;
	visual: number;
	offsetTop: number;
	inner: number;
	width: number;
	/** A fixed `100dvh` probe, and the root element's clientHeight: CSS's
	 * own idea of the window, to tell a stale reading from a resize. */
	dvh: number;
	client: number;
	/** What the page did with it. */
	published: number;
	up: boolean;
	resting: number | null;
	blurred: boolean;
}

/** The height installViewportHooks last published, or null before it runs. */
let publishedHeight: number | null = null;

/** The last readings, newest last, for `/viewporttrace` (commands/). */
const trace: ViewportReading[] = [];
const TRACE_MAX = 300;

export function viewportTrace(): readonly ViewportReading[] {
	return trace;
}

/** The height to size the app to. */
export function effectiveHeight(visual: number, inner: number, textFieldFocused: boolean): number {
	return textFieldFocused ? visual : Math.max(visual, inner);
}

/** Calls `apply` now and once more at each delay. Returns a function that stops the re-reads. */
export function settle(apply: () => void, delays: number[] = SETTLE_DELAYS_MS): () => void {
	apply();
	const timers = delays.map((ms) => setTimeout(apply, ms));

	return () => timers.forEach((timer) => clearTimeout(timer));
}

function isTextField(el: Element | null): el is HTMLElement {
	return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}

/**
 * The height of the band the user can see, in CSS px — what `--viewport-height`
 * is set to, read live for code that positions against the viewport
 * (`position: fixed` popovers): on iOS `innerHeight` still counts the part
 * under the keyboard. `innerHeight` where the hooks do not apply.
 */
export function visibleHeight(): number {
	const viewport = window.visualViewport;

	if (!viewport || !hasVirtualKeyboard()) {
		return window.innerHeight;
	}

	// What the hooks last published, where they run: in the iPhone's
	// home-screen app that can be the resting height rather than a reading.
	if (publishedHeight !== null) {
		return publishedHeight;
	}

	return effectiveHeight(
		viewport.height,
		window.innerHeight,
		isTextField(document.activeElement)
	);
}

/**
 * How long after the page empties a text field the iOS keyboard is reset, in
 * ms. Past the Return that sent, which iOS applies ~70 ms after the keypress
 * (ChatInput.vue onEnterKey), so the reset sees the field as it ends up.
 */
export const KEYBOARD_RESET_DELAY_MS = 150;

let keyboardResetTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Has the iOS shell's keyboard read the focused field again, once the page's
 * own edits to it have settled. A script's `value = ""` is not told to the
 * keyboard: it keeps its shift and its QuickType suggestions for the text
 * that was there, and the suggestion row can stay up empty, a blank band
 * over the keys. A no-op outside the iOS shell, and in a shell built before
 * the call (nativeCall answers null).
 */
export function resetKeyboardSoon(): void {
	if (!isIOSShell()) {
		return;
	}

	clearTimeout(keyboardResetTimer);
	keyboardResetTimer = setTimeout(() => {
		keyboardResetTimer = undefined;
		void nativeCall("Keyboard", "reset");
	}, KEYBOARD_RESET_DELAY_MS);
}

/**
 * The keyboard's height as the native shell reports it (the Keyboard
 * plugin's keyboardWillShow/WillHide, subscribed below), or null where no shell says.
 * When set it outranks the visual-viewport guess: the number is the
 * keyboard's frame, form bar included, announced before the animation, so no
 * settle re-reads and no mid-animation height.
 */
let nativeKeyboard: number | null = null;

export function installViewportHooks(): void {
	const viewport = window.visualViewport;

	if (!viewport || !hasVirtualKeyboard()) {
		return;
	}

	// Every iOS browser is WebKit; the same probe as style.css's @supports.
	const ios = CSS.supports("-webkit-touch-callout", "none");

	// The keyboard as the last reading saw it, for focusStranded, and the
	// field that has held the caret since the keyboard went, and since when.
	let wasUp = false;
	let stranded: {el: Element; since: number} | null = null;
	// The full height at the window's width, for restingHeight. Only in a
	// home-screen app: in a browser tab the toolbar comes and goes and the
	// window's height with it.
	let resting: RestingHeight | null = null;
	// Both iOS 27.3 workarounds are for the iPhone's home-screen app alone:
	// an iPad window can be made shorter at the same width, and an iPad
	// keyboard can float or give way to a hardware one, either of which reads
	// as the keyboard gone with the caret still in the field.
	const shortSide = Math.min(window.screen.width, window.screen.height);
	const longSide = Math.max(window.screen.width, window.screen.height);
	const phoneHomeApp = () =>
		ios &&
		shortSide < PHONE_SCREEN_MAX_PX &&
		(window.matchMedia("(display-mode: standalone)").matches ||
			window.navigator.standalone === true);

	// CSS's own height for the window, for the trace.
	const probe = document.createElement("div");
	probe.setAttribute("aria-hidden", "true");
	probe.style.cssText =
		"position:fixed;top:0;left:0;width:0;height:100dvh;visibility:hidden;pointer-events:none";
	document.body.appendChild(probe);

	const apply = (why = "settle") => {
		let blurred = false;
		const active = document.activeElement;
		const focused = isTextField(active);
		const root = document.documentElement;
		let height: number;
		let up: boolean;

		if (nativeKeyboard !== null) {
			// The window keeps its size in the shell (Keyboard resize: none),
			// so the band is what the keyboard leaves of it.
			const full = Math.max(viewport.height, window.innerHeight);
			height = nativeKeyboard > 0 ? full - nativeKeyboard : full;
			up = nativeKeyboard > 0;
		} else {
			height = effectiveHeight(viewport.height, window.innerHeight, focused);

			const homeApp = phoneHomeApp();

			if (!homeApp) {
				resting = null;
			} else if (!focused) {
				resting = restingHeight(
					height,
					window.innerWidth,
					resting,
					heightCap(window.innerWidth, shortSide, longSide)
				);
				height = resting.height;
			}

			// The keyboard is measured against the window's full height where
			// that is known, not innerHeight alone: should iOS shrink
			// innerHeight with the keyboard, the two viewports would agree
			// while it is up, and the field below would be blurred under the
			// user's fingers.
			const full =
				resting && resting.width === window.innerWidth
					? Math.max(window.innerHeight, resting.height)
					: window.innerHeight;
			up = keyboardUp(viewport.height, full, focused);

			// The keyboard went and the field kept its focus: blur it, so
			// iOS takes down the form bar it would otherwise leave over the
			// composer. Only once the settled re-reads still say so: a
			// rotation can read "down" for a moment with the keyboard up.
			// The blur's focusout reads again with nothing focused.
			if (homeApp && focused) {
				if (focusStranded(wasUp, up, focused)) {
					stranded = {el: active, since: performance.now()};
					// Read again once it is due: this may have been the
					// last of the settle re-reads. A little late, so the clock
					// has passed the mark when it runs.
					setTimeout(() => apply("stranded"), STRANDED_CONFIRM_MS + 20);
				} else if (up || stranded?.el !== active) {
					// The keyboard is back, or the caret moved to a field
					// the user has just tapped.
					stranded = null;
				}

				if (stranded && performance.now() - stranded.since >= STRANDED_CONFIRM_MS) {
					stranded = null;
					blurred = true;
					active.blur();
				}
			} else {
				stranded = null;
			}
		}

		wasUp = up;

		publishedHeight = Math.round(height);
		root.style.setProperty("--viewport-height", `${publishedHeight}px`);

		trace.push({
			t: Math.round(performance.now()),
			why,
			focus:
				active && active !== document.body
					? `${active.tagName.toLowerCase()}#${active.id}`
					: "",
			visual: Math.round(viewport.height),
			offsetTop: Math.round(viewport.offsetTop),
			inner: window.innerHeight,
			width: window.innerWidth,
			dvh: probe.offsetHeight,
			client: root.clientHeight,
			published: Math.round(height),
			up,
			resting: resting?.height ?? null,
			blurred,
		});

		if (trace.length > TRACE_MAX) {
			trace.shift();
		}

		if (up) {
			root.dataset.keyboard = "up";
		} else {
			delete root.dataset.keyboard;
		}

		// The app fills the visible band, so anything iOS scrolled away is the
		// header. scrollTo(0, 0) at 0 fires no scroll event, so this cannot loop.
		if (viewport.offsetTop > 0 || window.scrollY > 0) {
			window.scrollTo(0, 0);
		}
	};

	let cancel = () => {};

	const applySettled = (why: string) => {
		cancel();
		let n = 0;
		cancel = settle(() => apply(n++ === 0 ? why : `${why}+settle`));
	};

	// The shell's keyboard, rather than the visual viewport's: the plugin says
	// its height before the animation, form bar included, and says when it
	// goes — the two things iOS never tells a page straight.
	// iOS's form accessory bar (˄ ˅ Done) above the keyboard goes with it:
	// nothing in the app for it to step between, and it is the floating pill
	// that covered the composer in the PWA. The keyboard's own Done key does
	// the job.
	// iOS only, both: Android's WebView shrinks for the keyboard like a
	// browser's, so the visual
	// viewport already says everything and the plugin's height on top of it
	// took the keyboard off twice; and the accessory-bar call is not
	// implemented there.
	if (isIOSShell()) {
		void nativeCall("Keyboard", "setAccessoryBarVisible", {isVisible: false});

		nativeListen(
			"Keyboard",
			"keyboardWillShow",
			({keyboardHeight}: {keyboardHeight: number}) => {
				nativeKeyboard = keyboardHeight;
				apply("keyboardWillShow");
			}
		);
		nativeListen("Keyboard", "keyboardWillHide", () => {
			nativeKeyboard = 0;
			apply("keyboardWillHide");
		});
	}

	viewport.addEventListener("resize", () => applySettled("vv-resize"));
	viewport.addEventListener("scroll", () => apply("vv-scroll"));
	window.addEventListener("resize", () => applySettled("resize"));
	// Focus is what summons and dismisses the keyboard, and it is not a resize.
	window.addEventListener("focusin", () => applySettled("focusin"));
	window.addEventListener("focusout", () => applySettled("focusout"));
	window.addEventListener("pageshow", () => applySettled("pageshow"));
	document.addEventListener("visibilitychange", () => {
		const active = document.activeElement;

		if (ios && document.visibilityState === "hidden" && isTextField(active)) {
			active.blur();
		}

		applySettled(`visibility-${document.visibilityState}`);
	});

	applySettled("start");
}
