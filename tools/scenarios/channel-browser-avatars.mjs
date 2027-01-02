// A channel's avatar in the channel browser, from the tag its LIST row
// carries (docs/resources/client-features.md § Channel browser, "Channel
// avatars").
//
//   pnpm build && python3 -m http.server -d public 8020 &
//   SEANCE_PORT=8020 node tools/browser-drive.mjs tools/scenarios/channel-browser-avatars.mjs
//   … --mobile --width=390 --height=844
//
// No ircd needed: two lib/tiny-ircd.mjs servers, one whose 322 rows carry
// `evilnet.github.io/avatar` on some channels and one that sends none.
// The pictures' hosts do not exist, so no picture is drawn: what is
// checked is which rows ask for which URL, and what stands in the others.
//
// Claims:
//   1. a list without the tag leaves the browser as it was: no avatar on
//      any row or card;
//   2. a list with it leads every row with an avatar, so the names stay in
//      one column: a channel without a picture shows its initial (the
//      letter after the `#`);
//   3. a picture on the network's own file host is asked for, by exactly
//      the URL the row carried, tag escapes undone;
//   4. a picture anywhere else is not fetched under the default setting:
//      a veiled tile, and its URL in no request;
//   5. a value that is not an https URL is no picture: the initial;
//   6. a featured channel's card carries the same avatar;
//   7. going from one network's browser straight to the other's asks that
//      network for its list (the window stays mounted);
//   8. no console errors.

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const BASE = `http://localhost:${PORT}/`;
// Outside browser-drive.mjs's DevTools ports (20000–29999), which are picked at random.
const TAGGED_PORT = 9310;
const PLAIN_PORT = 9178;
const TAG = "evilnet.github.io/avatar";

export const url = BASE;

const OWN = "https://files.invalid/avatars/art one.webp";
const ELSEWHERE = "https://elsewhere.invalid/music.png";

/** name, users, topic, the tag's raw value (escaped as on the wire). */
const CHANNELS = [
	["#art", 12, "Share what you made this week", OWN.replace(/ /g, "\\s")],
	["#music", 9, "What are you listening to?", ELSEWHERE],
	["#help", 7, "Questions about the network", ""],
	["#odd", 5, "A value that is no picture", "ftp://files.invalid/x.png"],
	["#lounge", 3, "", ""],
];

const network = (uuid, name, port) => ({
	uuid,
	name,
	host: "127.0.0.1",
	port,
	tls: false,
	nick: "probe",
	join: "#home",
	sasl: "",
	saslAccount: "",
	saslPassword: "",
	autoconnect: true,
});

const TAGGED = network("avatars-0001", "Tagged", TAGGED_PORT);
const PLAIN = network("avatars-0002", "Plain", PLAIN_PORT);

function ircd(port, tagged) {
	return startTinyIrcd({
		port,
		caps: "message-tags",
		isupport: "FEATURED=#art,#help draft/FILEHOST=https://files.invalid/upload",
		onLine(line, {send, nick}) {
			if (!/^LIST\b/i.test(line)) {
				return false;
			}

			send(`:tiny.test 321 ${nick} Channel :Users  Name`);

			for (const [name, users, topic, avatar] of CHANNELS) {
				const tags = tagged && avatar ? `@${TAG}=${avatar} ` : "";
				send(`${tags}:tiny.test 322 ${nick} ${name} ${users} :${topic}`);
			}

			send(`:tiny.test 323 ${nick} :End of /LIST`);
			return true;
		},
	});
}

const rowOf = (name) =>
	`[...document.querySelectorAll("#channel-browser .browse-row")].find((r) => r.querySelector(".browse-row-name bdi")?.textContent === ${JSON.stringify(
		name
	)})`;

/** What the row leads with. */
const lead = (page, name) =>
	page.evaluate(`(() => {
		const row = ${rowOf(name)};
		const a = row?.querySelector(":scope > .avatar");
		if (!a) return null;
		return {
			veiled: a.classList.contains("avatar-veiled"),
			tile: a.classList.contains("avatar-tile"),
			initial: a.querySelector(".avatar-initial")?.dataset.initial ?? null,
			src: a.querySelector("img")?.getAttribute("src") ?? null,
		};
	})()`);

const nameStart = (page, name) =>
	page.evaluate(`(() => {
		const row = ${rowOf(name)};
		const n = row?.querySelector(".browse-row-name");
		return n ? Math.round(n.getBoundingClientRect().left - row.getBoundingClientRect().left) : null;
	})()`);

const fetched = (page, href) =>
	page.evaluate(
		`performance.getEntriesByType("resource").some((e) => e.name === ${JSON.stringify(href)})`
	);

/**
 * Open a network's browser: by its Browse channels line, as a user does,
 * or by its route on a phone, where the sidebar is a drawer.
 */
async function browse(page, net) {
	if (await page.evaluate(`matchMedia("(hover: none) and (pointer: coarse)").matches`)) {
		await page.evaluate(`location.hash = ${JSON.stringify(`#/browse/${net.uuid}`)}`);
	} else {
		const index = await page.evaluate(`[...document.querySelectorAll(
			'#sidebar .channel-list-item[data-type="browse"]'
		)].findIndex((row) => row.closest(".network")?.textContent.includes(${JSON.stringify(net.name)}))`);
		await page.click('#sidebar .channel-list-item[data-type="browse"]', index);
	}

	await page.waitFor(
		`document.querySelector("#channel-browser .page-header-subtitle")?.textContent === ${JSON.stringify(
			net.name
		)} && document.querySelectorAll("#channel-browser .browse-row").length === ${
			CHANNELS.length
		}`,
		{timeout: 15000, label: `${net.name}: the rows arrive`}
	);
	await page.sleep(400);
}

export default async function run(page) {
	const servers = [ircd(TAGGED_PORT, true), ircd(PLAIN_PORT, false)];

	try {
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(
			`localStorage.setItem("thelounge.networks", ${JSON.stringify(
				JSON.stringify([TAGGED, PLAIN])
			)})`
		);
		await page.goto(page.url, {waitForSelector: "#sidebar"});
		await page.waitFor(
			`document.querySelectorAll('#sidebar .channel-list-item[data-name="#home"]').length === 2`,
			{timeout: 20000, label: "both networks joined #home"}
		);

		// 1. No tag, no avatars.
		await browse(page, PLAIN);
		page.check(
			"a list without the tag: no avatar anywhere in the browser",
			(await page.count("#channel-browser .avatar")) === 0
		);
		const plainStart = await nameStart(page, "#art");
		await page.screenshot("1-plain");

		// 2. With it, every row leads with one.
		await browse(page, TAGGED);
		page.check(
			"a list with the tag: every row leads with an avatar",
			(await page.count("#channel-browser .browse-row > .avatar")) === CHANNELS.length
		);

		const starts = {};

		for (const [name] of CHANNELS) {
			starts[name] = await nameStart(page, name);
		}

		page.check(
			`the names start in one column (${JSON.stringify(starts)})`,
			new Set(Object.values(starts)).size === 1
		);
		page.check(
			`…past the avatar (${starts["#art"]} > ${plainStart})`,
			starts["#art"] > plainStart
		);

		const help = await lead(page, "#help");
		page.check(
			`a channel without a picture shows its initial (${JSON.stringify(help)})`,
			help?.tile === true && help.initial === "h" && help.src === null && !help.veiled
		);

		// 3. The network's own file host: asked for, by the row's URL.
		const art = await lead(page, "#art");
		const artAsked = art?.src === OWN || (await fetched(page, new URL(OWN).href));
		page.check(
			`#art's picture is asked for by the URL its row carried (${JSON.stringify(art)})`,
			artAsked
		);

		// 4. Anywhere else: veiled, not fetched.
		const music = await lead(page, "#music");
		page.check(
			`#music's picture, on another host, is a veiled tile (${JSON.stringify(music)})`,
			music?.veiled === true && music.src === null && music.initial === "m"
		);
		page.check("…and its URL is in no request", !(await fetched(page, ELSEWHERE)));

		// 5. Not an https URL: no picture.
		const odd = await lead(page, "#odd");
		page.check(
			`a value that is not an https URL is the initial (${JSON.stringify(odd)})`,
			odd?.tile === true && odd.src === null && !odd.veiled
		);

		// 6. The featured cards.
		const cards = await page.evaluate(`[...document.querySelectorAll(
			"#channel-browser .browse-card"
		)].map((c) => ({
			name: c.querySelector(".browse-card-name bdi")?.textContent,
			avatar: !!c.querySelector(".browse-card-name > .avatar"),
		}))`);
		page.check(
			`both featured cards carry an avatar (${JSON.stringify(cards)})`,
			cards.length === 2 && cards.every((c) => c.avatar)
		);
		await page.screenshot("2-tagged");

		// 7. A picture that could not load is a failed request, which Chromium
		// reports as a console error of its own: only ours count.
		const ours = page.consoleErrors.filter((e) => !/files\.invalid/.test(e.text ?? String(e)));
		page.check(`no console errors (${JSON.stringify(ours)})`, ours.length === 0);
	} finally {
		for (const s of servers) {
			s.close();
		}
	}
}
