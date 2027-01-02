// ⌘M belongs to the window on a Mac (Minimize), so the composer's monospace
// shortcut is ⌃M there and Ctrl+M everywhere else (ChatInput.vue
// `formattingHotkeys`); ⌘B is still bold.
//
//   pnpm build && python3 -m http.server -d "$PWD/public" 8000 &
//   node tools/browser-drive.mjs tools/scenarios/monospace-shortcut.mjs
//
// No ircd needed (lib/tiny-ircd.mjs). `SEANCE_PORT` serves the app from
// another port.

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRCD_PORT = 9884;
const CTRL = 2;
const META = 4;

export const url = `http://localhost:${PORT}/?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=mono&join=${encodeURIComponent(
	"#mono"
)}`;

const INPUT = `document.querySelector("#input")`;

export default async function run(page) {
	const ircd = startTinyIrcd({port: IRCD_PORT});

	/** What the composer holds after the chord, and whether the page left the key alone. */
	const press = async (letter, modifiers) => {
		await page.evaluate(`(() => {
			${INPUT}.value = "";
			${INPUT}.focus();
			window.__left = false;
			window.addEventListener("keydown", (e) => (window.__left = !e.defaultPrevented), {once: true});
		})()`);
		const base = {
			key: letter,
			code: `Key${letter.toUpperCase()}`,
			windowsVirtualKeyCode: letter.toUpperCase().charCodeAt(0),
			modifiers,
		};
		await page.send("Input.dispatchKeyEvent", {type: "rawKeyDown", ...base});
		await page.send("Input.dispatchKeyEvent", {type: "keyUp", ...base});
		await page.sleep(100);
		return page.evaluate(`JSON.stringify([${INPUT}.value, window.__left])`);
	};
	const expect = async (label, got, value, left) =>
		page.check(`${label} (${got})`, got === JSON.stringify([value, left]));

	const open = async (platform) => {
		await page.send("Emulation.setUserAgentOverride", {
			userAgent: await page.evaluate("navigator.userAgent"),
			platform,
		});
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(`document.querySelector("#connect form").requestSubmit()`);
		await page.waitFor(INPUT, {label: `the composer on ${platform}`});
	};

	try {
		await open("MacIntel");
		await expect("Mac: ⌘M is left to the window", await press("m", META), "", true);
		await expect("Mac: ⌃M is monospace", await press("m", CTRL), "\x11", false);
		await expect("Mac: ⌘B is bold", await press("b", META), "\x02", false);

		await page.evaluate("localStorage.clear()");
		await open("Win32");
		await expect("Windows: Ctrl+M is monospace", await press("m", CTRL), "\x11", false);
	} finally {
		ircd.close();
	}
}
