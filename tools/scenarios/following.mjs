// The Following page: followed channels and people woven together by time
// (client/js/follows.ts, docs/resources/client-features.md § Following).
//
//   pnpm build && python3 -m http.server -d public 8020 &
//   SEANCE_PORT=8020 node tools/browser-drive.mjs tools/scenarios/following.mjs
//   … --mobile --width=390 --height=844
//
// No ircd needed (lib/tiny-ircd.mjs). Claims:
//   1. no Following line in the sidebar until something is followed;
//   2. a channel followed from its menu, and a person from their nick's menu,
//      show there, and the rest of the person's channel does not;
//   3. a line arriving while the page is up is added, and stays unread in its channel;
//   4. a click on a line opens its conversation;
//   5. a chip stops following;
//   6. Read aloud starts at the messages with an offline voice, names the
//      channel and the speaker only where they change, goes on with a line that
//      arrives, and Pause stops it (a fake voice: headless Chromium has none);
//   7. the messages come before the buttons in the page's own order, which is
//      what a phone's read-aloud and a screen reader follow;
//   8. no console errors.

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRCD_PORT = 9189;

export const url = `http://localhost:${PORT}/`;

const MENU = "#context-menu";
const row = (name) => `#sidebar .channel-list-item[data-name="${name}"]`;
const FOLLOWING = `#sidebar [data-type="following"]`;
const exists = (sel) => `!!document.querySelector(${JSON.stringify(sel)})`;
const has = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;

async function openSidebar(page) {
	if (
		await page.evaluate(`innerWidth <= 768 && !document.querySelector("#viewport.menu-open")`)
	) {
		await page.sleep(500);
		await page.click("#viewport .lt");
		await page.waitFor(exists("#viewport.menu-open"), {label: "drawer open"});
		await page.sleep(500);
	}
}

async function follow(page, selector) {
	const r = await page.rect(selector);
	const at = {x: r.x + Math.min(30, r.width / 2), y: r.y + r.height / 2, button: "right"};

	for (const type of ["mousePressed", "mouseReleased"]) {
		await page.send("Input.dispatchMouseEvent", {type, ...at, clickCount: 1});
	}

	await page.waitFor(exists(`${MENU} .context-menu-follow`), {label: `menu on ${selector}`});
	await page.click(`${MENU} .context-menu-follow`);
	await page.waitFor(`!${exists(MENU)}`, {label: "menu closed"});
}

const feed = (page) =>
	page.evaluate(
		`[...document.querySelectorAll(".following-run")].map((r) => r.dataset.name + ": " + [...r.querySelectorAll(".following-text")].map((l) => l.textContent.trim()).join(" | "))`
	);

export default async function run(page) {
	let say;
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		onLine(line, {send}) {
			say = (nick, chan, text) => send(`:${nick}!u@tiny PRIVMSG ${chan} :${text}`);
			return false;
		},
	});

	try {
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(
			`localStorage.setItem("thelounge.networks", ${JSON.stringify(
				JSON.stringify([
					{
						uuid: "alpha-0000",
						name: "Alpha",
						host: "127.0.0.1",
						port: IRCD_PORT,
						tls: false,
						nick: "me",
						join: "#quiet,#loud",
						sasl: "",
						saslAccount: "",
						saslPassword: "",
						autoconnect: true,
					},
				])
			)})`
		);
		await page.goto(page.url, {waitForSelector: row("#loud")});
		await openSidebar(page);
		page.check("1. no Following line before a follow", (await page.count(FOLLOWING)) === 0);

		await follow(page, row("#quiet"));
		await page.waitFor(exists(FOLLOWING), {label: "the Following line"});
		await page.click(row("#loud"));
		say("rubin", "#loud", "the server is back");
		await page.waitFor(has("the server is back"), {label: "rubin's line"});
		await page.sleep(500);
		await follow(page, `#chat .msg .user[data-name="rubin"]`);
		say("spammer", "#loud", "BUY NOW");
		say("kat", "#quiet", "morning all");
		await page.waitFor(has("BUY NOW"), {label: "the spam"});

		await openSidebar(page);
		await page.click(FOLLOWING);
		await page.waitFor(exists("#following"), {label: "the page"});
		await page.sleep(500);
		const first = await feed(page);
		page.check(
			`2. the channel and the person, not the spam: ${JSON.stringify(first)}`,
			JSON.stringify(first) ===
				JSON.stringify(["#loud: the server is back", "#quiet: morning all"])
		);

		say("spammer", "#loud", "BUY AGAIN");
		say("rubin", "#loud", "try it again now");
		say("rubin", "#loud", "it picked up the new certificate");
		await page.waitFor(has("new certificate"), {label: "a live line"});
		const live = await feed(page);
		page.check(
			`3. live lines are added: ${JSON.stringify(live)}`,
			live.length === 3 &&
				live[2] === "#loud: try it again now | it picked up the new certificate"
		);
		page.check(
			"3. and stay unread in their channel",
			await page.evaluate(
				`Number(document.querySelector(${JSON.stringify(
					row("#loud")
				)} + " .badge")?.textContent) === 3`
			)
		);

		await page.evaluate(`(() => {
			window.said = [];
			let now;
			window.SpeechSynthesisUtterance = function (text) { this.text = text; };
			Object.defineProperty(window, "speechSynthesis", {value: {
				getVoices: () => [
					{name: "Cloud", lang: "en-US", localService: false, default: true},
					{name: "Here", lang: "en-US", localService: true, default: false},
				],
				get speaking() { return !!now; },
				cancel() { now = undefined; },
				speak(u) {
					now = u;
					window.said.push(u.voice.name + ": " + u.text);
					setTimeout(() => { if (now === u) { now = undefined; u.onend(); } }, 100);
				},
			}});
		})()`);
		await page.click(".following-play");
		await page.waitFor(`window.said.length === 4`, {label: "four lines read"});
		await page.sleep(300);
		say("rubin", "#loud", "see https://example.org/a?b=1 for more");
		say("spammer", "#loud", "BUY MORE");
		await page.waitFor(`window.said.length === 5`, {label: "the new line read"});
		const said = await page.evaluate(`window.said`);
		page.check(
			`6. reads the messages and goes on: ${JSON.stringify(said)}`,
			JSON.stringify(said) ===
				JSON.stringify([
					"Here: In loud. rubin says: the server is back",
					"Here: In quiet. kat says: morning all",
					"Here: In loud. rubin says: try it again now",
					"Here: it picked up the new certificate",
					"Here: see a link for more",
				])
		);
		await page.screenshot("following");
		await page.click(".following-play");
		say("rubin", "#loud", "after the pause");
		await page.waitFor(has("after the pause"), {label: "the line after the pause"});
		await page.sleep(300);
		page.check(
			"7. the messages come first in the page, and below the chips on screen",
			await page.evaluate(`(() => {
				const body = document.querySelector("#following > .browse-body");
				return body.previousElementSibling === null &&
					body.getBoundingClientRect().top >=
						document.querySelector("#following > .browse-chips").getBoundingClientRect().bottom;
			})()`)
		);
		page.check("6. Pause stops it", (await page.evaluate(`window.said.length`)) === 5);

		await page.click(".following-run:last-child .following-text");
		await page.waitFor(exists(`#chat [data-type="channel"]`), {label: "the conversation"});
		page.check("4. a click opens its conversation", await page.evaluate(has("BUY AGAIN")));

		await openSidebar(page);
		await page.click(FOLLOWING);
		await page.waitFor(exists("#following"), {label: "the page again"});
		await page.sleep(500);
		await page.click("#following .browse-chip:last-child");
		await page.waitFor(
			`document.querySelectorAll("#following .browse-chip:not(.following-play)").length === 1`,
			{
				label: "one chip",
			}
		);
		page.check(
			"5. a chip stops following",
			JSON.stringify(await feed(page)) === JSON.stringify(["#quiet: morning all"])
		);
		page.check("8. no console errors", page.consoleErrors.length === 0);
	} finally {
		await ircd.close?.();
	}
}
