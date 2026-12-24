// App-shell glue: everything the page does *because* it is running inside a
// shell. Every shell, phone or desktop, hands the page links (the launch link
// and those opened while it runs) and notification taps; on the phones it
// adds the status bar, the splash, the system text size and
// Android's back button. The bridge itself is `helpers/shell.ts`, which
// imports nothing and is what the leaf helpers (haptics, keepAlive, appBadge,
// viewport) talk to; this file is free to pull in the store and the router.

import {leavePage, onStandalonePage, openTarget, router} from "./router";
import {followSystemTextSize} from "./helpers/systemTextSize";
import {reconnectAll} from "./irc/manager";
import {isPhoneLayout} from "./helpers/device";
import {
	nativeCall,
	nativeListen,
	nativePlatform,
	isAndroidShell,
	isDesktopShell,
	isShell,
} from "./helpers/shell";
import {emitEscape, topEscapeLayer} from "./helpers/escapeLayer";
import {onNativePushTap} from "./helpers/nativePush";
import {onNativeAlertTap} from "./helpers/nativeAlerts";
import {store} from "./store";

// A link the OS handed the app — `irc:`, `ircs:`, `web+irc:` or `web+ircs:`, the
// schemes Info.plist claims (a desktop shell claims the `web+` two alone). Cold, it is the launch URL (`getLaunchUrl`), which
// boot.ts awaits before it routes, the way a browser page reads `?uri=`.
// While running it comes through `appUrlOpen`, and so does a tap on such a
// link in a message.
//
// The bridge outlives a reload (Settings' restore reloads the page) and keeps
// answering `getLaunchUrl` with the newest link it was handed (src/lib.rs).
// The last link this page acted on is noted in sessionStorage, which a reload
// keeps and a cold start does not, so the next boot does not act on it again.
const HANDLED_LINK_KEY = "thelounge.launchLink";

function linkHandled(href: string): boolean {
	try {
		return window.sessionStorage.getItem(HANDLED_LINK_KEY) === href;
	} catch {
		return false;
	}
}

function noteLinkHandled(href: string): void {
	try {
		window.sessionStorage.setItem(HANDLED_LINK_KEY, href);
	} catch {
		// Storage refused: a reload acts on the link again, nothing worse.
	}
}

let launchUrl: Promise<string | null> = Promise.resolve(null);
let urlHandler: ((href: string) => void) | null = null;
let pendingHref: string | null = null;

/** The link the app was opened with, or null (at once, in a browser). */
export function nativeLaunchUrl(): Promise<string | null> {
	return launchUrl;
}

/** Links handed to the running app. One that arrives first waits here. */
export function onNativeUrl(handler: (href: string) => void): void {
	urlHandler = handler;

	if (pendingHref !== null) {
		const href = pendingHref;
		pendingHref = null;
		handler(href);
	}
}

// The native launch image (where the shell keeps one up until told) comes
// down as soon as the page can paint in the user's theme — the theme
// stylesheet's load — so the page's own loading screen, the logo tile on
// that theme, takes over from the launch image (the logo on its own tile;
// iOS draws it before any code runs and cannot know the theme). Two frames
// first, so the hide reveals a painted page, never a blank one.
let splashHidden = false;

function hideSplash(): void {
	if (splashHidden) {
		return;
	}

	splashHidden = true;
	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			void nativeCall("SplashScreen", "hide");
		});
	});
}

/**
 * The page has booted and dropped its own loading screen: the launch image
 * goes now if the theme's load did not take it down already.
 */
export function nativeAppReady(): void {
	// A desktop shell has no launch image to take down.
	if (!isDesktopShell()) {
		hideSplash();
	}
}

// Input types that hold no text to correct, cut or paste.
const NON_TEXT_INPUTS = new Set([
	"button",
	"checkbox",
	"color",
	"file",
	"image",
	"radio",
	"range",
	"reset",
	"submit",
]);

/**
 * A desktop web view's own right-click menu belongs over text the user can
 * act on: a text field (where it carries the spelling guesses) or a
 * selection (Copy). Anywhere else it offers Reload, Back or Inspect, which
 * an app has no use for; the page's own menus (nicks, channels, messages)
 * cancel the event themselves and are unaffected.
 */
function wantsNativeMenu(target: EventTarget | null): boolean {
	if (target instanceof HTMLTextAreaElement) {
		return true;
	}

	if (target instanceof HTMLInputElement) {
		return !NON_TEXT_INPUTS.has(target.type);
	}

	if (target instanceof HTMLElement && target.isContentEditable) {
		return true;
	}

	return Boolean(window.getSelection()?.toString().trim());
}

export function installNativeHooks(): void {
	if (!isShell()) {
		return;
	}

	// Android: a tapped push notification (PushService.java) opens its
	// conversation, now or once the network has joined it — the same path a
	// service worker's notification click takes. An "activity" notification
	// names no conversation and only brings the app up.
	onNativePushTap((network, target) => {
		if (target) {
			openTarget(network, target);
		}
	});

	// iOS: a tapped message notification (helpers/nativeAlerts.ts) opens
	// its conversation, as Android's above.
	onNativeAlertTap((network, target) => openTarget(network, target));

	launchUrl = nativeCall<{url?: string}>("App", "getLaunchUrl").then((result) => {
		const href = result?.url || null;

		if (!href || linkHandled(href)) {
			return null;
		}

		noteLinkHandled(href);
		return href;
	});

	nativeListen("App", "appUrlOpen", ({url}: {url?: string}) => {
		if (!url) {
			return;
		}

		// After the launch URL is known, never before: the two bridge calls
		// are in flight together, and the link noted last must be the newest.
		void launchUrl.then(() => {
			noteLinkHandled(url);

			if (urlHandler) {
				urlHandler(url);
			} else {
				pendingHref = url;
			}
		});
	});

	// A desktop window is a window like a browser's: the page's own
	// visibility and focus events (foreground.ts) see it come back, it has
	// no status bar, no splash and no back button, and its text size is the
	// page's setting. It says which shell it is, and that is all.
	if (isDesktopShell()) {
		document.documentElement.dataset.shell = "desktop";
		document.documentElement.dataset.platform = nativePlatform();

		if (nativePlatform() === "macos") {
			// The menu bar's own items (shells/tauri/src-tauri/src/lib.rs
			// install_mac_menu): Settings… ⌘,, Toggle Sidebar ⌃⌘S, Help ⌘?.
			nativeListen("App", "menuAction", ({action}: {action?: string}) => {
				if (action === "settings") {
					void router.push("/settings");
				} else if (action === "help") {
					void router.push("/help");
				} else if (action === "toggleSidebar") {
					store.commit("toggleSidebar");
				}
			});
		}

		document.addEventListener("contextmenu", (event) => {
			if (!wantsNativeMenu(event.target)) {
				event.preventDefault();
			}
		});
		return;
	}

	// iOS/Android drop the WebSocket while backgrounded: retry on foreground.
	// (No build check: a new build of the shell is a new app from the store.)
	nativeListen("App", "appStateChange", ({isActive}: {isActive?: boolean}) => {
		if (isActive) {
			reconnectAll();
		}
	});

	// The phone moved between Wi-Fi and mobile data: a socket opened on the
	// old network is often dead without a close, and the web view need not
	// say `online` (foreground.ts) when it never saw itself offline.
	nativeListen("App", "networkChange", () => reconnectAll({networkBack: true}));

	// The system's text size (iOS's Dynamic Type, Android's Font size)
	// scales the whole interface (helpers/systemTextSize.ts).
	followSystemTextSize();

	// Android: the "stay connected" notification's Turn off button stops the
	// service; the setting follows so Settings shows the truth and the next
	// launch does not start it again (helpers/keepAlive.ts).
	if (isAndroidShell()) {
		nativeListen("KeepAlive", "stopped", () => {
			void store.dispatch("settings/update", {name: "keepConnected", value: false});
		});
	}

	// The WebView fills the screen (edge to edge), so the page draws
	// under the status bar: `viewport-fit=cover` makes env(safe-area-inset-top)
	// real and style.css pads #viewport by it in the theme's canvas colour.
	// The bar's text follows that colour's luminance, at boot and again
	// whenever a theme stylesheet finishes loading.
	document.documentElement.dataset.shell = "native";
	document.documentElement.dataset.platform = nativePlatform();

	const viewport = document.querySelector('meta[name="viewport"]');
	const content = viewport?.getAttribute("content") ?? "";

	if (viewport && !content.includes("viewport-fit")) {
		viewport.setAttribute("content", `${content}, viewport-fit=cover`);
	}

	let barStyle: string | undefined;

	const styleStatusBar = () => {
		const rgb = getComputedStyle(document.documentElement).backgroundColor;
		const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb);

		if (!m) {
			return;
		}

		const [r, g, b] = [m[1], m[2], m[3]].map(Number);
		// Style names the bar's text: DARK is light text for a dark page.
		const style = (r * 299 + g * 587 + b * 114) / 1000 < 128 ? "DARK" : "LIGHT";

		if (style === barStyle) {
			return;
		}

		barStyle = style;
		void nativeCall("StatusBar", "setStyle", {style});

		// Android's navigation bar draws its buttons over the page too, and
		// only the core SystemBars plugin styles that one (both bars, no
		// `bar` given).
		if (isAndroidShell()) {
			void nativeCall("SystemBars", "setStyle", {style});
		}
	};

	styleStatusBar();

	const theme = document.getElementById("theme") as HTMLLinkElement | null;
	theme?.addEventListener("load", styleStatusBar);

	// Following the system with a paired theme, both halves stay linked and
	// a change of mode loads nothing (loadTheme in settings.ts): the bar is
	// restyled on the change itself, and when the other half's link
	// (#theme-partner, added after this) finishes loading.
	window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", styleStatusBar);
	document.addEventListener(
		"load",
		(event) => {
			if ((event.target as Element | null)?.id === "theme-partner") {
				styleStatusBar();
			}
		},
		true
	);

	// A theme with a scene recolours the page as the hours pass: ps writes
	// the sky's colour into --canvas-bg-color on <html> every minute, so a
	// bar styled once at load kept dark text on a sky that had turned to
	// night. Inline style on <html> is where such a colour lands; the check
	// above sends nothing unless the answer changes.
	new MutationObserver(styleStatusBar).observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["style"],
	});

	// The stylesheet the settings chose (boot.ts, before this runs) may be in
	// already — `sheet` is null while a swapped href is still loading.
	if (theme?.sheet) {
		hideSplash();
	} else {
		theme?.addEventListener("load", hideSplash, {once: true});
	}

	// Android back button: whatever is open on top goes first — anything that
	// closes on Escape, the image viewer included (every such overlay marks
	// itself `data-escape-close` while it is up, and the topmost goes), then
	// the phone's sidebar or
	// user-list overlay — then a standalone page gives way to the
	// conversation it came from, and with nothing left to close the app
	// minimizes (overrides the default). Not `router.back()`: the history is
	// kept one deep (router.ts). Without the middle steps a back press meant
	// to close a menu backgrounded the app, menu and all.
	if (isAndroidShell()) {
		void nativeCall("App", "handleBack").catch(() => {});
	}

	nativeListen("App", "backButton", () => {
		// The topmost one only (helpers/escapeLayer.ts).
		if (topEscapeLayer() !== null) {
			emitEscape();
			return;
		}

		if (isPhoneLayout()) {
			if (store.state.sidebarOpen) {
				store.commit("sidebarOpen", false);
				return;
			}

			if (
				store.state.userlistOpen &&
				document.querySelector("#viewport.userlist-open #chat .userlist")
			) {
				store.commit("toggleUserlist");
				return;
			}
		}

		if (onStandalonePage() && leavePage()) {
			return;
		}

		void nativeCall("App", "minimizeApp");
	});
}
