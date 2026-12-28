// On a phone the channel list slides over the chat, so opening it must not
// change the chat's width: a pixel is enough to wrap a message anew. The
// macOS theme's separator beside the sidebar was such a pixel. Beside the
// chat, on a wide screen, the separator is still there.
//
// No ircd needed: lib/tiny-ircd.mjs answers the JOIN with lines of every
// length, so some of them only just fit.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/sidebar-over-chat.mjs
//
// `SEANCE_PORT` serves the app from another port.

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRCD_PORT = 9882;
const CHANNEL = "#phone";
const LINES = 60;
const THEMES = ["macos", "coffee", "bourbaki", "ps"];

export const url = `http://localhost:${PORT}/?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=thumb&join=${encodeURIComponent(
	CHANNEL
)}`;

const LAYOUT = `(() => ({
	width: document.querySelector("#chat .chat").clientWidth,
	heights: [...document.querySelectorAll("#chat .msg")].map((el) => el.getBoundingClientRect().height).join(),
}))()`;
const OPEN = `document.querySelector("#viewport").classList.contains("menu-open")`;

const screen = (page, width, height, mobile) =>
	page.send("Emulation.setDeviceMetricsOverride", {width, height, deviceScaleFactor: 1, mobile});

export default async function run(page) {
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		onLine(line, {send, nick}) {
			if (!line.startsWith("JOIN ")) {
				return false;
			}

			send(`:${nick}!u@tiny JOIN ${CHANNEL}`);
			send(`:tiny.test 353 ${nick} = ${CHANNEL} :${nick} alice`);
			send(`:tiny.test 366 ${nick} ${CHANNEL} :End of /NAMES list.`);

			for (let i = 1; i <= LINES; i++) {
				send(`:alice!a@tiny PRIVMSG ${CHANNEL} :${"il ".repeat(8 + i)}`);
			}

			return true;
		},
	});

	try {
		await screen(page, 393, 852, true);

		for (const theme of THEMES) {
			await page.goto(page.url, {waitForSelector: "body"});
			await page.evaluate(
				`localStorage.clear(); localStorage.setItem("settings", ${JSON.stringify(
					JSON.stringify({theme})
				)})`
			);
			await page.goto(page.url, {waitForSelector: "#connect form"});
			await page.click('#connect button[type="submit"]');
			await page.waitFor(`document.querySelectorAll("#chat .msg").length >= ${LINES}`, {
				timeout: 20000,
				label: "scrollback",
			});
			await page.waitFor(
				`document.getElementById("theme").getAttribute("href").includes("${theme}.css")`,
				{label: `the ${theme} theme`}
			);
			await page.sleep(800);

			if (await page.evaluate(OPEN)) {
				await page.evaluate(`document.querySelector("#sidebar-overlay").click()`);
				await page.waitFor(`!${OPEN}`, {label: "the list to close"});
				await page.sleep(400);
			}

			const closed = await page.evaluate(LAYOUT);
			await page.click("#chat .header .lt");
			await page.waitFor(OPEN, {label: "the list to open"});
			await page.sleep(400);
			const open = await page.evaluate(LAYOUT);
			page.check(
				`${theme}: the chat keeps its width under the list (${closed.width}, ${open.width})`,
				closed.width === open.width
			);
			page.check(
				`${theme}: no message changes height`,
				closed.heights === open.heights && closed.heights !== ""
			);

			if (theme === "macos") {
				await screen(page, 1280, 800, false);
				await page.sleep(400);
				page.check(
					"macos: beside the chat the separator is there",
					await page.evaluate(
						`${OPEN} && getComputedStyle(document.querySelector("#viewport > .window")).borderInlineStartWidth === "1px"`
					)
				);
				await screen(page, 393, 852, true);
			}
		}
	} finally {
		await ircd.close();
	}
}
