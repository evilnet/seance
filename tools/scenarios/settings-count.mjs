// The settings budget, as code: counts the choices each Settings page shows
// on its first view and in its one named group, in each setup below, and
// fails when a count differs from its pin in settings-count.json. CI runs it
// beside the smoke check (tools/smoke.sh). Lowering a count is a one-line
// change to the pins; raising one is a line a reviewer cannot miss, and the
// pull request that does it says why the setting passes the admission test
// (docs/resources/client-features.md § Settings pages). No IRC connection.
//
//   NODE_ENV=production pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/settings-count.mjs --no-ws
//   SEANCE_COUNT_WRITE=1 … rewrites the pins from what it measured.
//
// A choice is one control a person sets: a radio group counts once, a
// switch, select, slider or text field once each; buttons and switched-off
// controls do not count. A
// choice made of several controls marks its box `data-settings-choice`
// (Theme with its Automatic, Light and Dark; the do-not-disturb schedule;
// the row for each network) and counts once.
// "first" is what shows with the page opened, "group" what a <details> on
// the page holds (Appearance's Message details, Language's engines and
// storage). Setups a browser alone cannot make (a deploy that locks sign-in,
// one without uploads, the phone apps) are not counted yet.

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const BASE = process.env.SEANCE_HTTP ?? "http://localhost:8000/";
const PINS = path.join(path.dirname(fileURLToPath(import.meta.url)), "settings-count.json");

export const url = `${BASE}#/settings/appearance`;

const PAGES = ["networks", "appearance", "notifications", "privacy", "translation", "tools"];

/** The stored settings each setup starts from (none: the deploy's defaults). */
const SETUPS = {
	stock: null,
	ps: {theme: "ps"},
};

const COUNT = `(() => {
	const body = document.querySelector("#settings .settings-modal-body .container");
	if (!body) return null;
	const first = new Set();
	const group = new Set();
	let n = 0;
	for (const el of body.querySelectorAll("input, select, textarea")) {
		if (el.type === "hidden" || el.type === "file" || el.classList.contains("sr-only")) continue;
		// A choice this theme or setup does not offer stays in its place,
		// switched off, so that nothing jumps: it is not a choice here.
		if (el.disabled) continue;
		const inGroup = !!el.closest("details");
		// Outside a group, only what is drawn: a control a page hides with CSS is not shown.
		if (!inGroup && el.getClientRects().length === 0) continue;
		// One choice made of several controls (a theme and its light or dark,
		// the do-not-disturb schedule, a row per network) says so on its box.
		const choice = el.closest("[data-settings-choice]")?.dataset.settingsChoice;
		const key = choice
			? "choice:" + choice
			: el.type === "radio"
				? "radio:" + el.name
				: el.name || el.id || "control" + n++;
		(inGroup ? group : first).add(key);
	}
	return {first: first.size, group: group.size};
})()`;

export default async function run(page) {
	const measured = {};
	await page.goto(page.url, {waitForSelector: "#settings .settings-menu"});

	for (const [setup, settings] of Object.entries(SETUPS)) {
		// A fresh load for each setup, its settings in place before the app reads them.
		await page.evaluate(
			settings
				? `localStorage.setItem("settings", ${JSON.stringify(JSON.stringify(settings))})`
				: `localStorage.removeItem("settings")`
		);
		await page.evaluate(`location.hash = "#/settings/appearance"; location.reload()`);
		await page.sleep(500);
		await page.waitFor(`!!document.querySelector("#settings .settings-menu")`, {
			label: `${setup}: settings open`,
		});

		measured[setup] = {};

		for (const name of PAGES) {
			await page.evaluate(`location.hash = "#/settings/${name}"`);
			await page.waitFor(
				`location.hash === "#/settings/${name}" && !!document.querySelector("#settings .settings-modal-body .container > *")`,
				{label: `${setup}: ${name} open`}
			);
			await page.sleep(300);
			measured[setup][name] = await page.evaluate(COUNT);
		}
	}

	console.log(JSON.stringify(measured, null, 1));

	if (process.env.SEANCE_COUNT_WRITE) {
		fs.writeFileSync(PINS, JSON.stringify(measured, null, "\t") + "\n");
		console.log(`wrote ${PINS}`);
		return;
	}

	const pins = JSON.parse(fs.readFileSync(PINS, "utf8"));

	for (const [setup, pages] of Object.entries(measured)) {
		for (const [name, got] of Object.entries(pages)) {
			const want = pins[setup]?.[name];
			page.check(
				`${setup} ${name}: ${got?.first} first, ${got?.group} in its group` +
					(want ? ` (pinned ${want.first} and ${want.group})` : " (no pin)"),
				!!want && !!got && got.first === want.first && got.group === want.group
			);
		}
	}
}
