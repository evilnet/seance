// The app's type (client/css/typefaces.css, docs/resources/themes.md
// § Typefaces): the five Monaspace faces load and each voice is set in its
// own — the chrome in Neon, a message in Argon, names in Xenon, the server's
// lines and the time column in Krypton, an action and a quit's reason in
// Radon — with contextual alternates (texture healing) on and the common
// ligatures off, and colour emoji left to the system. With SEANCE_THEME set
// to a theme that keeps its own type (ps, gates, macos, …) it checks the
// opposite: no Monaspace face is used anywhere in the chat.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   tools/nefarious-dev/run.sh -d
//   node tools/browser-drive.mjs tools/scenarios/typefaces.mjs
//   SEANCE_THEME=ps node tools/browser-drive.mjs tools/scenarios/typefaces.mjs

import {observe} from "./lib/irc-observer.mjs";

const RUN = Date.now().toString(36).slice(-5);
const NICK = `face${RUN}`;
const OTHER = `mimi${RUN}`;
const LEAVER = `will${RUN}`;
const BASE = process.env.SEANCE_BASE ?? "http://localhost:8000/";
const IRC = process.env.SEANCE_IRC_WS ?? "ws://127.0.0.1:8067/";
const THEME = process.env.SEANCE_THEME ?? "";
const OWN_TYPE = [
	"ps",
	"macos",
	"gates",
	"bourbaki",
	"panasync",
	"sandrof",
	"oikarinen",
	"mardam",
	"zelenzy",
];

export const url = `${BASE}?host=127.0.0.1&port=8067&tls=false&nick=${NICK}&join=%23seance`;

// The first family of an element's computed font-family, unquoted.
const FACE = (selector) => `(() => {
	const all = [...document.querySelectorAll(${JSON.stringify(selector)})];
	const el = all[all.length - 1];
	return el ? getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^"|"$/g, "") : null;
})()`;

const VOICES = [
	["the chrome", "#sidebar", "Monaspace Neon"],
	["a message's text", '#chat .msg[data-type="message"] .content', "Monaspace Argon"],
	["the composer", "#form #input", "Monaspace Argon"],
	["a sender's nick", '#chat .msg[data-type="message"] .from .user', "Monaspace Xenon"],
	["a channel's name in the sidebar", ".channel-list-item .name", "Monaspace Xenon"],
	["the time column", '#chat .msg[data-type="message"] .time', "Monaspace Krypton"],
	["a quit line", '#chat .msg[data-type="quit"] .content', "Monaspace Krypton"],
	["a quit's nick", '#chat .msg[data-type="quit"] .content .user', "Monaspace Xenon"],
	["a quit's reason", '#chat .msg[data-type="quit"] .quit-reason', "Monaspace Radon"],
	["an action", '#chat .msg[data-type="action"] .content', "Monaspace Radon"],
	[
		"inline code",
		'#chat .msg[data-type="message"] .content :is(code, .irc-monospace)',
		"Monaspace Krypton",
	],
];

export default async function run(page) {
	if (THEME) {
		await page.addInitScript(
			`localStorage.setItem("settings", JSON.stringify({theme: ${JSON.stringify(THEME)}}))`
		);
	}

	await page.goto(page.url, {waitForSelector: "#connect form"});
	await page.click('#connect button[type="submit"]');
	await page.waitFor(`!!document.querySelector("#form #input")`, {
		timeout: 20000,
		label: "chat input up",
	});
	await page.sleep(1500);

	const other = await observe(IRC, OTHER, {join: "#seance"});
	const leaver = await observe(IRC, LEAVER, {join: "#seance"});
	await page.sleep(1500);

	for (const line of [
		`PRIVMSG #seance :a minimum of filming will fill a million mimics, ${NICK}`,
		"PRIVMSG #seance :it's != not ... and https://example.org/a//b stays plain; `mimic --will` is code",
		"PRIVMSG #seance :emoji keep their colour: 🔒 ⚠️ 🇫🇷 ❤️ 🕐 and a tick ✓",
		"PRIVMSG #seance :\u0001ACTION files the minimum of William's illuminated manuscripts\u0001",
	]) {
		other.send(line);
		await page.sleep(2200);
	}

	leaver.send("QUIT :gone filming, will mimic you all tomorrow");
	await page.fill("#input", "my own line: william's minimum is still a million");
	await page.evaluate(`document.querySelector("#form").requestSubmit()`);
	await page.waitFor(`!!document.querySelector('#chat .msg[data-type="quit"] .quit-reason')`, {
		timeout: 15000,
		label: "the quit shown",
	});
	await page.waitFor(`!!document.querySelector('#chat .msg[data-type="action"]')`, {
		label: "the action shown",
	});
	await page.evaluate(`document.fonts.ready.then(() => true)`);
	await page.sleep(1500);

	const loaded = await page.evaluate(
		`[...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""))`
	);

	if (OWN_TYPE.includes(THEME)) {
		for (const [what, selector] of VOICES) {
			const face = await page.evaluate(FACE(selector));
			page.check(
				`${THEME}: ${what} is not Monaspace (${face})`,
				!!face && !/Monaspace/.test(face)
			);
		}

		page.check(
			`${THEME}: no Monaspace file loaded (${loaded.join(", ")})`,
			!loaded.some((family) => /Monaspace/.test(family))
		);
	} else {
		for (const [what, selector, want] of VOICES) {
			const face = await page.evaluate(FACE(selector));
			page.check(`${what} is ${want} (${face})`, face === want);
		}

		for (const family of ["Neon", "Argon", "Xenon", "Radon", "Krypton"]) {
			page.check(`Monaspace ${family} loaded`, loaded.includes(`Monaspace ${family}`));
		}

		const ligatures = await page.evaluate(
			`getComputedStyle(document.querySelector('#chat .msg[data-type="message"] .content')).fontVariantLigatures`
		);
		page.check(
			`common ligatures off, contextual on (${ligatures})`,
			ligatures === "no-common-ligatures"
		);

		// Every face is on the same grid: one advance for every voice.
		const advances = await page.evaluate(`(() => {
			const out = {};
			for (const face of ["Neon", "Argon", "Xenon", "Radon", "Krypton"]) {
				const e = document.createElement("span");
				e.textContent = "mimic will million";
				e.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:16px 'Monaspace " + face + "'";
				document.body.appendChild(e);
				out[face] = e.getBoundingClientRect().width;
				e.remove();
			}
			return out;
		})()`);
		const widths = Object.values(advances);
		page.check(
			`the five faces share one grid (${JSON.stringify(advances)})`,
			Math.max(...widths) - Math.min(...widths) < 0.01
		);

		// For the eye: the same words healed and not.
		await page.evaluate(`(() => {
			const box = document.createElement("div");
			box.id = "healing-sample";
			box.style.cssText = "position:fixed;z-index:99999;inset-inline-start:1rem;top:1rem;padding:1rem;background:#fff;color:#000;font:2.5rem 'Monaspace Argon';line-height:1.3";
			for (const calt of [1, 0]) {
				const row = document.createElement("div");
				row.textContent = "minimum william mimic  " + (calt ? "healed" : "calt off");
				row.style.fontFeatureSettings = '"calt" ' + calt;
				box.appendChild(row);
			}
			document.body.appendChild(box);
		})()`);
		await page.sleep(300);
		await page.screenshot("healing", {selector: "#healing-sample"});
		await page.evaluate(`document.querySelector("#healing-sample").remove()`);
	}

	await page.screenshot(`chat${THEME ? "-" + THEME : ""}`);
	other.close?.();
	page.check("no console errors", page.consoleErrors.length === 0);
}
