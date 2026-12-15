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
	resting: RestingHeight | null
): RestingHeight {
	if (!resting || resting.width !== width) {
		return {width, height: measured};
	}

	return {width, height: Math.max(measured, resting.height)};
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
	const standalone = () =>
		window.matchMedia("(display-mode: standalone)").matches ||
		window.navigator.standalone === true;

	const apply = () => {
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

			if (!focused && standalone()) {
				resting = restingHeight(height, window.innerWidth, resting);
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
			if (ios && focused) {
				if (focusStranded(wasUp, up, focused)) {
					stranded = {el: active, since: performance.now()};
					// Read again once it is due: this may have been the
					// last of the settle re-reads. A little late, so the clock
					// has passed the mark when it runs.
					setTimeout(apply, STRANDED_CONFIRM_MS + 20);
				} else if (up || stranded?.el !== active) {
					// The keyboard is back, or the caret moved to a field
					// the user has just tapped.
					stranded = null;
				}

				if (stranded && performance.now() - stranded.since >= STRANDED_CONFIRM_MS) {
					stranded = null;
					active.blur();
				}
			} else {
				stranded = null;
			}
		}

		wasUp = up;

		root.style.setProperty("--viewport-height", `${Math.round(height)}px`);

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

	const applySettled = () => {
		cancel();
		cancel = settle(apply);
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
				apply();
			}
		);
		nativeListen("Keyboard", "keyboardWillHide", () => {
			nativeKeyboard = 0;
			apply();
		});
	}

	viewport.addEventListener("resize", applySettled);
	viewport.addEventListener("scroll", apply);
	window.addEventListener("resize", applySettled);
	// Focus is what summons and dismisses the keyboard, and it is not a resize.
	window.addEventListener("focusin", applySettled);
	window.addEventListener("focusout", applySettled);
	window.addEventListener("pageshow", applySettled);
	document.addEventListener("visibilitychange", () => {
		const active = document.activeElement;

		if (ios && document.visibilityState === "hidden" && isTextField(active)) {
			active.blur();
		}

		applySettled();
	});

	applySettled();
}
