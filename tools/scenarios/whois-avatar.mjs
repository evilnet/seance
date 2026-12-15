// A WHOIS shows what the user set on themselves (draft/metadata-2, the 760
// lines nefarious2 puts in the reply): their avatar under the nick, and the
// display name, pronouns, status and homepage under "Set by {nick}", in the
// chat's whois and in the profile card, for someone we share no channel with
// too (docs/resources/client-features.md § Avatars).
//
//   pnpm build && python3 -m http.server -d public 8020 &
//   SEANCE_PORT=8020 node tools/browser-drive.mjs tools/scenarios/whois-avatar.mjs \
//     --chrome-arg='--host-resolver-rules=MAP img.test:443 127.0.0.1:9178'
//
// No ircd needed: lib/tiny-ircd.mjs registers the connection and this file
// answers WHOIS (labeled or not) with 760 lines. The pictures come from an
// https server on 9178 (a throwaway self-signed certificate; `openssl` on
// the PATH), which the --chrome-arg above makes https://img.test/.
//
// Claims:
//   1. /whois of a stranger draws their avatar under the nick, veiled (its
//      host is not trusted) and not fetched; none of the 760 lines is
//      printed raw;
//   2. the rows they set are under "Set by carol"; the bot key, an unknown
//      key and a private key are not shown; the homepage is a link;
//   3. the avatar opens the profile, which has the same picture and rows;
//      "Show avatar" loads it, in the card and in the whois, from the URL
//      with `{size}` filled in;
//   4. a whois with no metadata has no avatar and no "Set by" heading;
//   5. no console errors.

import {execFileSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import https from "node:https";
import {tmpdir} from "node:os";
import {join} from "node:path";
import zlib from "node:zlib";
import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const THEME = process.env.SEANCE_THEME ?? "";
const LOOK = process.env.SEANCE_LOOK ?? "";
const BASE = `http://localhost:${PORT}/`;
// Outside browser-drive.mjs's DevTools ports (9222–10221), which are picked at random.
const IRCD_PORT = 9177;
const IMG_PORT = 9178;
const IMG = "https://img.test";

export const url = BASE;

const NETWORK = {
	uuid: "whoav-0000",
	name: "Whois",
	host: "127.0.0.1",
	port: IRCD_PORT,
	tls: false,
	nick: "probe",
	join: "#seance",
	sasl: "",
	saslAccount: "",
	saslPassword: "",
	autoconnect: true,
};

/** Who a WHOIS finds, and the 760 lines each has (key, visibility, value). */
const PEOPLE = {
	carol: {
		account: "carolacct",
		metadata: [
			["avatar", "*", `${IMG}/{size}/carol.png`],
			["display-name", "*", "Carol of the Hills"],
			["pronouns", "*", "she/her"],
			["status", "*", "Working from home"],
			["homepage", "*", "https://carol.example/"],
			["bot", "*", "PacketBot v1.2"],
			["made-up", "*", "nobody shows this"],
			["seance/sync", "private", "secret-pointer"],
		],
	},
	dave: {account: "", metadata: []},
};

/** A w × h PNG: a diagonal blend of two colours, so it reads as a picture. */
function png(w, h, from, to) {
	const raw = Buffer.alloc((w * 3 + 1) * h);

	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const t = (x + y) / (w + h - 2);
			const o = y * (w * 3 + 1) + 1 + x * 3;

			for (let c = 0; c < 3; c++) {
				raw[o + c] = Math.round(from[c] + (to[c] - from[c]) * t);
			}
		}
	}

	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(zlib.crc32(body));
		return Buffer.concat([len, body, crc]);
	};

	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // truecolour
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", ihdr),
		chunk("IDAT", zlib.deflateSync(raw)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

const PICTURES = {"/256/carol.png": png(64, 64, [233, 84, 32], [142, 68, 173])};

/** The image host: https with a throwaway self-signed certificate. */
function startImageHost() {
	const dir = mkdtempSync(join(tmpdir(), "seance-whois-avatar-"));
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-subj",
			"/CN=img.test",
			"-days",
			"1",
			"-keyout",
			join(dir, "key.pem"),
			"-out",
			join(dir, "cert.pem"),
		],
		{stdio: "ignore"}
	);
	const fetched = [];
	const server = https.createServer(
		{key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem"))},
		(req, res) => {
			fetched.push(req.url);
			const body = PICTURES[req.url ?? ""];
			res.writeHead(body ? 200 : 404, {"content-type": "image/png"});
			res.end(body);
		}
	);
	server.listen(IMG_PORT, "127.0.0.1");
	return {
		fetched,
		close: () =>
			new Promise((resolve) => {
				server.close(resolve);
				server.closeAllConnections();
				rmSync(dir, {recursive: true, force: true});
			}),
	};
}

const exists = (sel) => `!!document.querySelector(${JSON.stringify(sel)})`;
const WHOIS = `#chat .msg[data-type="whois"]`;
const CARD = "#user-card";

/** The whois message about `nick`: its avatar, its rows, its text. */
const whoisOf = (page, nick) =>
	page.evaluate(`(() => {
		const msg = [...document.querySelectorAll(${JSON.stringify(WHOIS)})]
			.filter((el) => el.querySelector(".content .user")?.textContent.trim() === ${JSON.stringify(nick)})
			.at(-1);
		if (!msg) return null;
		const avatar = msg.querySelector(".whois-avatar .avatar");
		const img = avatar?.querySelector("img");
		const lists = [...msg.querySelectorAll("dl.whois")];
		const rows = (dl) => [...(dl?.querySelectorAll(":scope > div") ?? [])].map(
			(div) => div.querySelector("dt").textContent.trim() + " " + div.querySelector("dd").textContent.trim()
		);
		return {
			avatar: avatar ? [...avatar.classList].join(" ") : null,
			loaded: !!img && img.complete && img.naturalWidth > 0,
			src: img?.getAttribute("src") ?? null,
			label: msg.querySelector(".whois-avatar button")?.getAttribute("aria-label") ?? null,
			server: rows(lists[0]),
			heading: msg.querySelector(".whois-set-by")?.textContent.trim() ?? null,
			set: rows(lists[1]),
			link: msg.querySelector("dl.whois + .whois-set-by + dl.whois a")?.getAttribute("href") ?? null,
			text: msg.textContent,
		};
	})()`);

const cardOf = (page) =>
	page.evaluate(`(() => {
		const card = document.querySelector(${JSON.stringify(CARD)});
		if (!card) return null;
		const avatar = card.querySelector(".user-card-avatar .avatar");
		const img = avatar?.querySelector("img");
		const about = card.querySelector(".user-card-about");
		return {
			avatar: avatar ? [...avatar.classList].join(" ") : null,
			loaded: !!img && img.complete && img.naturalWidth > 0,
			src: img?.getAttribute("src") ?? null,
			veiled: !!card.querySelector(".user-card-veiled"),
			heading: about?.querySelector("h2")?.textContent.trim() ?? null,
			rows: [...(about?.querySelectorAll("dt") ?? [])].map(
				(dt) => dt.textContent.trim() + ": " + dt.nextElementSibling.textContent.trim()
			),
			link: about?.querySelector("a")?.getAttribute("href") ?? null,
		};
	})()`);

async function say(page, text) {
	await page.fill("#input", text);
	await page.evaluate(`document.querySelector("#form").requestSubmit()`);
}

export default async function run(page) {
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		caps: "batch labeled-response draft/metadata-2",
		onLine(raw, {send, nick}) {
			const label = /^@(?:\S*;)?label=([^ ;]+)/.exec(raw)?.[1];
			const line = raw.startsWith("@") ? raw.slice(raw.indexOf(" ") + 1) : raw;
			const [cmd, target, sub, key] = line.split(" ");

			if (cmd.toUpperCase() === "JOIN") {
				for (const chan of target.split(",").filter(Boolean)) {
					send(`:${nick}!u@tiny JOIN ${chan}`);
					send(`:tiny.test 353 ${nick} = ${chan} :@${nick} bob`);
					send(`:tiny.test 366 ${nick} ${chan} :End of /NAMES list.`);
				}

				return true;
			}

			if (cmd.toUpperCase() === "METADATA") {
				if (sub === "GET" && key === "avatar") {
					send(`:tiny.test 766 ${nick} ${target} avatar :key not set`);
				}

				return true;
			}

			if (cmd.toUpperCase() !== "WHOIS") {
				return false;
			}

			const who = target.toLowerCase();
			const person = PEOPLE[who];
			const lines = person
				? [
						`:tiny.test 311 ${nick} ${who} ${who} host.example * :${who} the person`,
						`:tiny.test 312 ${nick} ${who} tiny.test :A tiny server`,
						...(person.account
							? [`:tiny.test 330 ${nick} ${who} ${person.account} :is logged in as`]
							: []),
						...person.metadata.map(
							([k, visibility, value]) =>
								`:tiny.test 760 ${nick} ${who} ${k} ${visibility} :${value}`
						),
						`:tiny.test 318 ${nick} ${who} :End of /WHOIS list.`,
				  ]
				: [
						`:tiny.test 401 ${nick} ${who} :No such nick`,
						`:tiny.test 318 ${nick} ${who} :End of /WHOIS list.`,
				  ];

			if (label) {
				send(`@label=${label} :tiny.test BATCH +w labeled-response`);
				lines.forEach((l) => send(`@batch=w ${l}`));
				send(":tiny.test BATCH -w");
			} else {
				lines.forEach(send);
			}

			return true;
		},
	});
	const images = startImageHost();

	try {
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(
			`localStorage.setItem("thelounge.networks", ${JSON.stringify(
				JSON.stringify([NETWORK])
			)})`
		);

		const settings = {...(THEME ? {theme: THEME} : {}), ...(LOOK ? {messageLayout: LOOK} : {})};

		if (Object.keys(settings).length) {
			await page.evaluate(
				`localStorage.setItem("settings", ${JSON.stringify(JSON.stringify(settings))})`
			);
		}

		await page.goto(page.url, {waitForSelector: "#sidebar"});
		const row = `#sidebar .channel-list-item[data-name="#seance"]`;
		await page.waitFor(exists(row), {label: "#seance joined"});
		await page.click(row);
		await page.waitFor(exists("#input"), {label: "the input box"});
		await page.sleep(500);

		// 1–2. A stranger's whois: the avatar, veiled, and what they set.
		await say(page, "/whois carol");
		await page.waitFor(exists(WHOIS), {label: "carol's whois"});
		await page.sleep(300);
		const carol = await whoisOf(page, "carol");
		page.check(
			`carol's avatar is under the nick, veiled (${carol?.avatar})`,
			/avatar-card/.test(carol?.avatar ?? "") && /avatar-veiled/.test(carol?.avatar ?? "")
		);
		page.check(
			`nothing fetched before it is trusted (${images.fetched.join(", ")})`,
			images.fetched.length === 0
		);
		page.check(
			`the avatar is named (${carol?.label})`,
			carol?.label === "Open carol's profile"
		);
		page.check(`the heading (${carol?.heading})`, carol?.heading === "Set by carol");
		page.check(
			`the rows they set (${JSON.stringify(carol?.set)})`,
			JSON.stringify(carol?.set) ===
				JSON.stringify([
					"Display name: Carol of the Hills",
					"Pronouns: she/her",
					"Status: Working from home",
					"Homepage: https://carol.example/",
				])
		);
		page.check(
			`the homepage is a link (${carol?.link})`,
			carol?.link === "https://carol.example/"
		);
		page.check(
			"no bot, unknown or private key, and no raw 760",
			!/PacketBot|nobody shows this|secret-pointer|760/.test(carol?.text ?? "")
		);
		page.check(
			`the server's rows stay apart (${JSON.stringify(carol?.server)})`,
			(carol?.server ?? []).some((r) => r.includes("carolacct")) &&
				!(carol?.server ?? []).some((r) => /Pronouns|Status/.test(r))
		);
		await page.screenshot("whois-veiled", {selector: WHOIS});

		// 3. The avatar opens the profile; Show avatar loads it in both.
		await page.click(`${WHOIS} .whois-avatar button`);
		await page.waitFor(exists(`${CARD} .user-card-about`), {label: "carol's profile"});
		const before = await cardOf(page);
		page.check(
			`the profile has the picture, veiled (${before?.avatar})`,
			/avatar-veiled/.test(before?.avatar ?? "") && before?.veiled === true
		);
		page.check(
			`the profile's heading (${before?.heading})`,
			before?.heading === "Set by carol"
		);
		page.check(
			`the profile's rows (${JSON.stringify(before?.rows)})`,
			JSON.stringify(before?.rows) ===
				JSON.stringify([
					"Display name: Carol of the Hills",
					"Pronouns: she/her",
					"Status: Working from home",
					"Homepage: https://carol.example/",
				])
		);
		page.check(`the profile's homepage is a link (${before?.link})`, !!before?.link);
		await page.screenshot("card-veiled", {selector: CARD});

		await page.click(`${CARD} .user-card-veiled .btn`);
		await page.waitFor(
			`(() => { const i = document.querySelector("${CARD} .user-card-avatar img"); return !!i && i.complete && i.naturalWidth > 0; })()`,
			{label: "the profile's picture loaded"}
		);
		const after = await cardOf(page);
		page.check(`the size is filled in (${after?.src})`, after?.src === `${IMG}/256/carol.png`);
		page.check(
			`one fetch, of the sized URL (${images.fetched.join(", ")})`,
			images.fetched.length >= 1 && images.fetched.every((u) => u === "/256/carol.png")
		);
		await page.screenshot("card-shown", {selector: CARD});
		await page.click(`${CARD} .user-card-close`);
		await page.waitFor(`!document.querySelector("${CARD}")`, {label: "profile closed"});
		await page.sleep(300);
		const shown = await whoisOf(page, "carol");
		page.check(
			`the whois draws the picture now (${shown?.avatar}, ${shown?.src})`,
			shown?.loaded === true && /avatar-image/.test(shown?.avatar ?? "")
		);
		await page.screenshot("whois-shown", {selector: WHOIS});

		// 4. Someone who set nothing.
		await say(page, "/whois dave");
		await page.waitFor(`document.querySelectorAll(${JSON.stringify(WHOIS)}).length === 2`, {
			label: "dave's whois",
		});
		const dave = await whoisOf(page, "dave");
		page.check(
			`dave: no avatar, no heading (${dave?.avatar}, ${dave?.heading})`,
			dave?.avatar === null && dave?.heading === null && dave?.set.length === 0
		);
		await page.screenshot("chat", {selector: "#chat"});

		page.check(
			`no console errors${
				page.consoleErrors.length ? `: ${page.consoleErrors.join(" | ")}` : ""
			}`,
			page.consoleErrors.length === 0
		);
	} finally {
		await ircd.close();
		await images.close();
	}
}
