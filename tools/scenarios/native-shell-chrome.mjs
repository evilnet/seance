// What the shell on a phone (shells/tauri) changes about the page, checked in
// a browser that is not one: the safe-area tokens on html[data-shell="native"]
// and the `data-escape-close` marker the Android back button looks for.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   tools/nefarious-dev/run.sh -d
//   node tools/browser-drive.mjs tools/scenarios/native-shell-chrome.mjs
//
// The shell is faked the way it really happens — native.ts sets `data-shell`
// and `data-platform` on <html> — and the insets come as `--safe-area-inset-*`
// there, which style.css prefers to env() where a shell publishes them, so
// every rule under those selectors is the real one. One token pair carries the platform difference: --inset-outer-
// bottom is the strip the whole app stops above (Android's button bar) and
// --inset-inner-bottom the strip only the composer and the sidebar's footer
// reserve (iOS's home indicator). Exactly one is ever non-zero.

import {clickBackdrop} from "./lib/backdrop.mjs";

const IRCD = process.env.SEANCE_IRC_URL ?? "wss://localhost:8443/";
const CHANNEL = process.env.SEANCE_IRC_CHANNEL ?? "#seance";
const PORT = process.env.SEANCE_PORT ?? "8000";

const ircd = new URL(IRCD);

if (ircd.hostname === "localhost" || ircd.hostname === "127.0.0.1") {
	process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // dev ircd's self-signed cert
}

const stamp = Math.random().toString(36).slice(2, 6);
const NICK = `inset${stamp}`;
const HOST = ircd.hostname + ircd.pathname.replace(/\/$/, "");
const IRC_PORT = ircd.port || (ircd.protocol === "wss:" ? "443" : "80");

export const url =
	`http://127.0.0.1:${PORT}/?host=${encodeURIComponent(HOST)}&port=${IRC_PORT}` +
	`&tls=${ircd.protocol === "wss:"}&nick=${NICK}&join=${encodeURIComponent(CHANNEL)}`;

/** The insets a phone hands the page, in px, so the numbers are checkable. */
const TOP = 47;
const BOTTOM = 34;

const OPEN_OVERLAYS = `document.querySelectorAll("[data-escape-close]").length`;

/** Shell on, with the platform given; `null` turns it back off. */
function setShell(platform) {
	if (platform === null) {
		return `(() => {
			delete document.documentElement.dataset.shell;
			delete document.documentElement.dataset.platform;
			return "web";
		})()`;
	}

	return `(() => {
		const root = document.documentElement;
		root.dataset.shell = "native";
		root.dataset.platform = ${JSON.stringify(platform)};
		root.style.setProperty("--safe-area-inset-top", "${TOP}px");
		root.style.setProperty("--safe-area-inset-bottom", "${BOTTOM}px");
		return root.dataset.platform;
	})()`;
}

/** px of a computed property, as a number. */
function px(selector, property) {
	return `(() => {
		const el = document.querySelector(${JSON.stringify(selector)});
		return el ? parseFloat(getComputedStyle(el)[${JSON.stringify(property)}]) : NaN;
	})()`;
}

/** The sheet's `bottom`, off an element built for the question. */
const SHEET_BOTTOM = `(() => {
	const el = document.createElement("div");
	el.className = "reaction-picker sheet";
	document.body.append(el);
	const bottom = parseFloat(getComputedStyle(el).bottom);
	el.remove();
	return bottom;
})()`;

/** Escape, the key the same overlays answer on a desktop. */
async function pressEscape(page) {
	const key = {
		key: "Escape",
		code: "Escape",
		windowsVirtualKeyCode: 27,
		nativeVirtualKeyCode: 27,
	};
	await page.send("Input.dispatchKeyEvent", {type: "keyDown", ...key});
	await page.send("Input.dispatchKeyEvent", {type: "keyUp", ...key});
	await page.sleep(100);
}

export default async function run(page) {
	await page.goto(page.url, {waitForSelector: "#connect form"});

	// A link to an unknown server asks first (helpers/linkTarget.ts).
	await page.waitFor(`document.querySelector("#connect button[type=submit]")`, {
		label: "the link approval form",
	});
	await page.click("#connect button[type=submit]");

	await page.waitFor(`document.querySelector("#chat .messages")`, {
		timeout: 30000,
		label: "the channel to open",
	});
	await page.waitFor(`document.querySelectorAll(".userlist .user").length > 0`, {
		label: "the user list",
	});

	// 1. The marker the back button reads is absent until something is open.
	page.check(
		"nothing marked data-escape-close at rest",
		(await page.evaluate(OPEN_OVERLAYS)) === 0
	);

	// A click on a nick in the user list opens the context menu.
	await page.click(".userlist .user");
	await page.waitFor(`document.querySelector("#context-menu-container")`, {
		label: "the user's context menu",
	});
	page.check(
		"an open context menu is marked",
		(await page.evaluate(
			`document.querySelectorAll("#context-menu-container[data-escape-close]").length`
		)) === 1
	);
	await page.screenshot("context-menu-open");

	await clickBackdrop(page, "#context-menu-container");
	await page.waitFor(`document.querySelectorAll("[data-escape-close]").length === 0`, {
		label: "the menu to close",
	});
	page.check("the marker goes with the menu", (await page.evaluate(OPEN_OVERLAYS)) === 0);

	// The reaction picker is teleported to <body> and rendered only while open.
	await page.fill("#input", "inset check");
	await page.evaluate(
		`document.querySelector("#form").dispatchEvent(new Event("submit", {cancelable: true}))`
	);
	await page.waitFor(
		`document.querySelectorAll('#chat .msg.self[data-type="message"]').length > 0`,
		{
			label: "the message to land",
		}
	);
	await page.hover('#chat .msg.self[data-type="message"]');
	await page.click('#chat .msg.self[data-type="message"] .msg-action-react');
	await page.waitFor(`document.querySelector(".reaction-picker")`, {label: "the picker"});
	page.check(
		"an open reaction picker is marked",
		(await page.evaluate(
			`document.querySelectorAll(".reaction-picker[data-escape-close]").length`
		)) === 1
	);
	await page.screenshot("reaction-picker-open");

	await pressEscape(page);
	await page.waitFor(`document.querySelectorAll("[data-escape-close]").length === 0`, {
		label: "the picker to close",
	});
	page.check("the marker goes with the picker", (await page.evaluate(OPEN_OVERLAYS)) === 0);

	// One press closes one layer: a context menu over the search results goes
	// and the search stays; the next press leaves the search.
	const SEARCHING = `!!document.querySelector("#chat .header .title")?.textContent.includes("Searching in")`;
	await page.fill("#input", "/search inset");
	await page.evaluate(
		`document.querySelector("#form").dispatchEvent(new Event("submit", {cancelable: true}))`
	);
	await page.waitFor(SEARCHING, {label: "the search results"});
	await page.waitFor(`document.querySelector("#chat .messages .user")`, {
		label: "a nick in the results",
	});
	// A click on a result jumps to it; the nick's menu is a right-click here.
	await page.evaluate(`(() => {
		const nick = document.querySelector("#chat .messages .user");
		const box = nick.getBoundingClientRect();
		nick.dispatchEvent(new MouseEvent("contextmenu", {
			bubbles: true, cancelable: true, clientX: box.left + 2, clientY: box.top + 2,
		}));
	})()`);
	await page.waitFor(`document.querySelector("#context-menu-container")`, {
		label: "the context menu over the search",
	});
	page.check("the search is open under the menu", await page.evaluate(SEARCHING));
	await pressEscape(page);
	await page.waitFor(`!document.querySelector("#context-menu-container")`, {
		label: "the menu to close",
	});
	page.check("Escape over the search closes the menu only", await page.evaluate(SEARCHING));
	await pressEscape(page);
	await page.waitFor(`!(${SEARCHING})`, {label: "the search to close"});
	page.check("the next Escape leaves the search", !(await page.evaluate(SEARCHING)));

	// 2. The insets, in the shell, on each platform. What the same page is
	// without one is the baseline every check below is read against.
	const webForm = await page.evaluate(px("#form", "paddingBottom"));
	const webViewportTop = await page.evaluate(px("#viewport", "paddingTop"));

	await page.evaluate(setShell("ios"));
	const ios = {
		viewportTop: await page.evaluate(px("#viewport", "paddingTop")),
		viewportBottom: await page.evaluate(px("#viewport", "paddingBottom")),
		form: await page.evaluate(px("#form", "paddingBottom")),
		footer: await page.evaluate(px("#footer", "marginBottom")),
		sheet: await page.evaluate(SHEET_BOTTOM),
	};

	await page.evaluate(setShell("android"));
	const android = {
		viewportTop: await page.evaluate(px("#viewport", "paddingTop")),
		viewportBottom: await page.evaluate(px("#viewport", "paddingBottom")),
		form: await page.evaluate(px("#form", "paddingBottom")),
		footer: await page.evaluate(px("#footer", "marginBottom")),
		sheet: await page.evaluate(SHEET_BOTTOM),
	};

	// The status bar is the same on both: the app starts below it.
	page.check(`iOS starts below the status bar (${ios.viewportTop}px)`, ios.viewportTop === TOP);
	page.check(
		`Android starts below the status bar (${android.viewportTop}px)`,
		android.viewportTop === TOP
	);

	// The bottom is the whole difference, and it lands in one place or the other.
	page.check(`iOS runs to the bottom edge (${ios.viewportBottom}px)`, ios.viewportBottom === 0);
	page.check(`iOS reserves the indicator in the composer (${ios.form}px)`, ios.form === BOTTOM);
	page.check(
		`iOS reserves it under the sidebar's footer (${ios.footer}px)`,
		ios.footer === BOTTOM
	);

	page.check(
		`Android stops above the button bar (${android.viewportBottom}px)`,
		android.viewportBottom === BOTTOM
	);
	page.check(
		`Android's composer keeps its own padding (${android.form}px)`,
		android.form === webForm
	);
	page.check(`Android's footer keeps its own (${android.footer}px)`, android.footer === 0);

	// The sheet is teleported to <body>, so #viewport's padding is not its:
	// on Android it adds the inset itself, on iOS there is nothing to add.
	page.check(
		`the sheet clears Android's button bar (${android.sheet} vs ${ios.sheet})`,
		Number.isFinite(ios.sheet) && android.sheet - ios.sheet === BOTTOM
	);

	// 3. Landscape: the notch is a side inset and the top one is 0. The
	// sidebar and its dimmer are the phone layout's, so the page goes narrow.
	await page.send("Emulation.setDeviceMetricsOverride", {
		width: 390,
		height: 844,
		deviceScaleFactor: 1,
		mobile: true,
	});
	const webSidebar = await page.evaluate(px("#sidebar", "width"));
	await page.evaluate(setShell("ios"));
	await page.evaluate(`(() => {
		const root = document.documentElement.style;
		root.setProperty("--safe-area-inset-top", "0px");
		root.setProperty("--safe-area-inset-left", "${TOP}px");
		root.setProperty("--safe-area-inset-right", "${TOP}px");
	})()`);
	const side = {
		sidebarPad: await page.evaluate(px("#sidebar", "paddingLeft")),
		sidebarWidth: await page.evaluate(px("#sidebar", "width")),
		overlayLeft: await page.evaluate(px("#sidebar-overlay", "left")),
		overlayRight: await page.evaluate(px("#sidebar-overlay", "right")),
	};
	// The viewer's controls exist only while an image is open: probe each.
	const viewerControl = (cls, property) => `(() => {
		const el = document.createElement("button");
		el.className = ${JSON.stringify(cls)};
		document.querySelector("#image-viewer").append(el);
		const value = parseFloat(getComputedStyle(el)[${JSON.stringify(property)}]);
		el.remove();
		return value;
	})()`;
	const viewer = {
		closeRight: await page.evaluate(viewerControl("close-btn", "right")),
		openBottom: await page.evaluate(viewerControl("open-btn", "bottom")),
		previousLeft: await page.evaluate(viewerControl("previous-image-btn", "left")),
		nextRight: await page.evaluate(viewerControl("next-image-btn", "right")),
	};
	await page.send("Emulation.clearDeviceMetricsOverride");
	await page.evaluate(`(() => {
		const root = document.documentElement.style;
		root.removeProperty("--safe-area-inset-left");
		root.removeProperty("--safe-area-inset-right");
	})()`);

	page.check(
		`the sidebar pads the notch and keeps its width (${side.sidebarPad}px, ${side.sidebarWidth} vs ${webSidebar})`,
		side.sidebarPad === TOP && side.sidebarWidth - TOP === webSidebar
	);
	page.check(
		`the dimmer starts beside the notch (${side.overlayLeft}/${side.overlayRight}px)`,
		side.overlayLeft === TOP && side.overlayRight === TOP
	);
	page.check(
		`the image viewer's controls clear the insets (${JSON.stringify(viewer)})`,
		viewer.closeRight === TOP &&
			viewer.openBottom === BOTTOM &&
			viewer.previousLeft === TOP &&
			viewer.nextRight === TOP
	);

	// 4. Everything that covers the screen starts below the status bar and
	// stops above the bars (`.screen-overlay`, one rule): every overlay the
	// page has mounted, then Settings open, its ✕ in reach, on a phone.
	await page.send("Emulation.setDeviceMetricsOverride", {
		width: 390,
		height: 844,
		deviceScaleFactor: 1,
		mobile: true,
	});
	await page.evaluate(setShell("android"));
	const OVERLAY_EDGES = `[...document.querySelectorAll(".screen-overlay")].map((el) => {
		const s = getComputedStyle(el);
		return {id: el.id, top: parseFloat(s.top), bottom: parseFloat(s.bottom)};
	})`;
	const mounted = await page.evaluate(OVERLAY_EDGES);
	page.check(
		`every mounted overlay starts at the insets (${JSON.stringify(mounted)})`,
		mounted.length >= 5 && mounted.every((o) => o.top === TOP && o.bottom === BOTTOM)
	);

	await page.evaluate(`location.hash = "#/settings"`);
	await page.waitFor(`document.querySelector("#settings .settings-modal-close")`, {
		label: "the settings modal",
	});
	const close = await page.evaluate(`(() => {
		const r = document.querySelector("#settings .settings-modal-close").getBoundingClientRect();
		const pane = document.querySelector("#settings").getBoundingClientRect();
		return {close: r.top, top: pane.top, bottom: innerHeight - pane.bottom};
	})()`);
	page.check(
		`Settings' Done is below the status bar (${JSON.stringify(close)})`,
		close.top === TOP && close.close >= TOP && close.bottom === BOTTOM
	);
	await page.screenshot("settings-in-shell");
	await page.click("#settings .settings-modal-close");
	await page.waitFor(`!document.querySelector("#settings")`, {label: "settings to close"});

	// Mentions is a popover, not an overlay: on the phone it starts under the
	// header, which in the shell is under the status bar.
	await page.click("#chat button.mentions");
	await page.waitFor(`document.querySelector(".mentions-popup")`, {label: "the mentions"});
	const mentions = await page.evaluate(`(() => {
		const r = document.querySelector(".mentions-popup").getBoundingClientRect();
		const header = document.querySelector("#chat .header").getBoundingClientRect();
		return {top: r.top, header: header.bottom, bottom: innerHeight - r.bottom};
	})()`);
	page.check(
		`the mentions start under the header (${JSON.stringify(mentions)})`,
		Math.abs(mentions.top - mentions.header) < 1 && mentions.bottom === BOTTOM
	);
	await pressEscape(page);
	await page.send("Emulation.clearDeviceMetricsOverride");

	await page.evaluate(setShell(null));
	page.check(
		"the page is itself again with the shell off",
		(await page.evaluate(px("#viewport", "paddingTop"))) === webViewportTop
	);

	page.check("no console errors", page.consoleErrors.length === 0);
}
