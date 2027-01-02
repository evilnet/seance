// A picture the reader has seen is still there when they come back to its
// conversation: nothing is downloaded again, whatever the host's cache
// headers say, and it is on screen at once, not behind "Loading image…"
// (helpers/imageCache.ts, LinkPreview.vue).
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/image-cache.mjs
//
// No ircd needed (lib/tiny-ircd.mjs). The scenario serves its own pictures
// on SEANCE_MEDIA_PORT (default 8033) and counts the requests for each:
// `/nostore.png` (`Cache-Control: no-store`), `/bare.png` (no cache headers
// at all), `/cors.gif` (no-store, readable: its play is timed from the file)
// and `/plain.gif` (no-store, no CORS: the timing read fails).
//
// Between leaving the conversation and coming back the browser's garbage
// collector is run, which is what makes an unkept picture download again
// (without it Chromium still holds the unmounted <img>'s picture, and the
// run would pass with no cache at all).
//
// Claims:
//   1. each picture is downloaded at most twice when revealed: the <img>,
//      then the timing read of a file that may animate (PNG and GIF both),
//      which the HTTP cache answers where the host's headers let it;
//   2. after two trips to another conversation and back, with a collection
//      each time, not one more request was made;
//   3. on the way back no veil was ever in the conversation: the pictures
//      were complete when their rows were built;
//   4. a picture nobody revealed is still not fetched;
//   5. no console errors but the CORS one `/plain.gif` is there to cause.

import http from "node:http";
import {animatedGif} from "./lib/gif.mjs";
import {png} from "./lib/png.mjs";
import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const MEDIA_PORT = Number(process.env.SEANCE_MEDIA_PORT ?? "8033");
// Outside browser-drive.mjs's DevTools ports (20000–29999), which are picked at random.
const IRCD_PORT = 9177;
const RUN = Date.now().toString(36).slice(-5);

export const url = `http://localhost:${PORT}/`;

const NETWORK = {
	uuid: "imgcache-0000",
	name: "Pictures",
	host: "127.0.0.1",
	port: IRCD_PORT,
	tls: false,
	nick: "probe",
	join: "#pictures,#elsewhere",
	sasl: "",
	saslAccount: "",
	saslPassword: "",
	autoconnect: true,
};

const SHOWN = ["/nostore.png", "/bare.png", "/cors.gif", "/plain.gif"];
const HIDDEN = "/unrevealed.png";

function serveMedia(hits) {
	const picture = png(96, 64, (x, y) => (x > y ? [214, 120, 40] : [40, 110, 200]));
	const gif = animatedGif();
	const server = http.createServer((req, res) => {
		const path = new URL(req.url, "http://x").pathname;
		hits[path] = (hits[path] ?? 0) + 1;

		if (path === "/bare.png") {
			res.writeHead(200, {"Content-Type": "image/png"}).end(picture);
		} else if (path.endsWith(".png")) {
			res.writeHead(200, {"Content-Type": "image/png", "Cache-Control": "no-store"}).end(
				picture
			);
		} else if (path === "/cors.gif") {
			res.writeHead(200, {
				"Content-Type": "image/gif",
				"Cache-Control": "no-store",
				"Access-Control-Allow-Origin": "*",
			}).end(gif);
		} else if (path === "/plain.gif") {
			res.writeHead(200, {"Content-Type": "image/gif", "Cache-Control": "no-store"}).end(gif);
		} else {
			res.writeHead(404).end();
		}
	});

	return new Promise((resolve) => server.listen(MEDIA_PORT, "127.0.0.1", () => resolve(server)));
}

const row = (name) => `#sidebar .channel-list-item[data-name="${name}"]`;

/** How many of the shown pictures are on screen, loaded. */
const loadedCount = `Array.from(document.querySelectorAll("#chat .preview .toggle-thumbnail img"))
	.filter((img) => img.complete && img.naturalWidth > 0 &&
		getComputedStyle(img.closest(".media-frame")).display !== "none").length`;

export default async function run(page) {
	const hits = {};
	const media = (path) => `http://127.0.0.1:${MEDIA_PORT}${path}?run=${RUN}`;
	const server = await serveMedia(hits);
	let push = null;
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		caps: "message-tags server-time",
		onLine(_line, {send}) {
			push = send;
			return false;
		},
	});

	try {
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(
			`localStorage.setItem("thelounge.networks", ${JSON.stringify(
				JSON.stringify([NETWORK])
			)})`
		);
		await page.goto(page.url, {waitForSelector: "#sidebar"});
		await page.waitFor(`!!document.querySelector(${JSON.stringify(row("#elsewhere"))})`, {
			timeout: 30000,
			label: "channels joined",
		});
		await page.click(row("#pictures"));
		await page.sleep(300);

		for (const path of [...SHOWN, HIDDEN]) {
			push(`:bob!u@tiny PRIVMSG #pictures :look ${media(path)}`);
		}

		push(`:bob!u@tiny PRIVMSG #pictures :and that is all of them`);
		await page.waitFor(
			`document.querySelectorAll("#chat .media-veil-main").length === ${SHOWN.length + 1}`,
			{timeout: 10000, label: "five veiled previews"}
		);
		await page.check(
			`nothing is fetched before a reveal (${JSON.stringify(hits)})`,
			Object.keys(hits).length === 0
		);

		// 1. Reveal four of the five; each reveal takes its veil away, so
		//    the first one left is always the next.
		for (let i = 0; i < SHOWN.length; i++) {
			await page.click("#chat .media-veil-main", 0);
			await page.waitFor(`${loadedCount} === ${i + 1}`, {
				timeout: 10000,
				label: `${SHOWN[i]} loaded`,
			});
		}

		await page.sleep(1500); // the GIFs' timing reads
		const first = {...hits};
		await page.check(
			`revealed: each picture and its timing read, nothing more (${JSON.stringify(first)})`,
			first["/nostore.png"] === 2 &&
				first["/bare.png"] <= 2 &&
				first["/cors.gif"] === 2 &&
				first["/plain.gif"] === 2 &&
				first[HIDDEN] === undefined
		);
		await page.screenshot("1-revealed", {selector: "#chat .chat-content"});

		// 2 and 3. Away and back, twice, with a collection while away.
		for (const trip of [1, 2]) {
			await page.click(row("#elsewhere"));
			await page.waitFor(`document.querySelectorAll("#chat .preview").length === 0`, {
				label: "the other conversation is open",
			});

			for (let i = 0; i < 3; i++) {
				await page.send("HeapProfiler.collectGarbage");
				await page.sleep(300);
			}

			// Every veil that appears in the conversation from now on is counted.
			await page.evaluate(`(() => {
				window.__veils = 0;
				window.__veilWatch?.disconnect();
				window.__veilWatch = new MutationObserver((records) => {
					for (const record of records) {
						for (const node of record.addedNodes) {
							if (node.nodeType !== 1) continue;
							if (node.matches(".media-veil.loading")) window.__veils++;
							window.__veils += node.querySelectorAll(".media-veil.loading").length;
						}
					}
				});
				window.__veilWatch.observe(document.querySelector("#viewport"), {
					childList: true,
					subtree: true,
				});
			})()`);

			await page.click(row("#pictures"));
			await page.waitFor(`${loadedCount} === ${SHOWN.length}`, {
				timeout: 10000,
				label: `trip ${trip}: the pictures are back`,
			});
			await page.sleep(1500);

			const veils = await page.evaluate(`window.__veils`);
			await page.check(
				`trip ${trip}: no "Loading image…" veil on the way back (${veils})`,
				veils === 0
			);
			await page.check(
				`trip ${trip}: nothing was downloaded again (${JSON.stringify(hits)})`,
				SHOWN.every((path) => hits[path] === first[path])
			);
		}

		await page.screenshot("2-back", {selector: "#chat .chat-content"});

		// 4. The one nobody revealed is still veiled, and still unfetched.
		await page.check(
			`the unrevealed picture is still veiled and unfetched (${hits[HIDDEN] ?? 0} requests)`,
			hits[HIDDEN] === undefined && (await page.count("#chat .media-veil-main")) === 1
		);

		// 5. `/plain.gif` sends no CORS headers: its timing read fails on the console, once.
		const errors = page.consoleErrors.filter((e) => !/CORS|plain\.gif|Failed to fetch/.test(e));
		await page.check(`no console errors (${errors.join(" | ")})`, errors.length === 0);
	} finally {
		server.close();
		await ircd.close();
	}
}
