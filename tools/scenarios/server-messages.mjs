// What a server says, in the network's own window: a NOTICE of the server's,
// a numeric (the user counts), the enabled capabilities and a classified
// server notice are drawn as one kind of line, at one size, in one ink, their
// words starting at one edge in Messenger and Workspace. A person's notice
// keeps its sender. Capability names are not links.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/server-messages.mjs
//   node tools/browser-drive.mjs tools/scenarios/server-messages.mjs --mobile --width=390 --height=844
//
// No ircd: lib/tiny-ircd.mjs scripts the lines. `SEANCE_PORT` serves the app
// from another port; `SEANCE_THEME` draws it in another theme.

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const THEME = process.env.SEANCE_THEME ?? "keeki";
const IRCD_PORT = 9884;
const NICK = "alice";
const US = "hub.tiny.test";

export const url = `http://localhost:${PORT}/?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=${NICK}&join=%23tiny`;

const STORE = `document.querySelector("[data-v-app]").__vue_app__.config.globalProperties.$store`;
const setting = (name, value) =>
	`${STORE}.dispatch("settings/update", {name: ${JSON.stringify(name)}, value: ${JSON.stringify(
		value
	)}})`;
const LOBBY = '.channel-list-item[data-type="lobby"]';

const AFTER_JOIN = [
	`:${US} 004 ${NICK} ${US} u2.10.12.14+Nefarious(2.0.0) dioswkgxRXInP biklmnopstvrDcCNuMT bklov`,
	`:${US} NOTICE ${NICK} :You are connected with TLSv1.3-TLS_AES_256_GCM_SHA384-256bits`,
	`:${US} 251 ${NICK} :There are 237 users and 101 invisible on 11 servers`,
	`:${US} 252 ${NICK} 27 :operator(s) online`,
	`:${US} 254 ${NICK} 172 :channels formed`,
	`:${US} 255 ${NICK} :I have 14 clients and 3 servers`,
	`:${US} NOTICE ${NICK} :Highest connection count: 24 (21 clients)`,
	`:${NICK} MODE ${NICK} :+owsgxz`,
	`:${US} 008 ${NICK} 982975 :: Server notice mask (0xeffbf)`,
	`:${US} NOTICE ${NICK} :Previous disconnect: Read error: Connection reset by peer`,
	`:leaf.tiny.test NOTICE ${NICK} :A line from another server`,
	`:${US} NOTICE * :*** Notice -- Deleting client from hash tables`,
	`:${US} NOTICE * :*** Notice -- IAuth: New iauth statistics.`,
	`:leaf.tiny.test NOTICE * :*** Notice -- A relayed notice that is long enough to take more than one line on a phone`,
	`:${US} WALLOPS :* Remote CONNECT leaf.tiny.test 4400 from alice`,
	`:bob!bob@tiny.test NOTICE ${NICK} :a notice from a person`,
];

/** The row with `text`: its look, its words' start, its sender and links. */
const ROW = (text) => `(() => {
	const row = [...document.querySelectorAll("#chat .chat .messages > .msg")].find((m) => m.textContent.includes(${JSON.stringify(
		text
	)}));
	if (!row) return null;
	const content = row.querySelector(":scope > .content");
	const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
	let node = walker.nextNode();
	while (node && !node.textContent.trim()) node = walker.nextNode();
	const range = document.createRange();
	range.selectNodeContents(node);
	return {
		start: Math.round(range.getClientRects()[0].left),
		size: getComputedStyle(content).fontSize,
		ink: getComputedStyle(content).color,
		background: getComputedStyle(row).backgroundColor,
		sender: row.querySelector(":scope > .from .user")?.textContent ?? null,
		links: row.querySelectorAll(".content a").length,
		badge: !!row.querySelector(".snotice-badge"),
		text: content.textContent,
	};
})()`;

const LINES = [
	"TLS_AES_256",
	"There are 237 users",
	"Highest connection count",
	"soju.im/search",
	"Server notice mask",
	"Previous disconnect",
	"from another server",
	"Deleting client",
	"New iauth statistics",
	"A relayed notice",
];

export default async function run(page) {
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		name: US,
		caps: "server-time message-tags batch standard-replies soju.im/search",
		onLine(line, ctx) {
			if (line.startsWith("JOIN ")) {
				AFTER_JOIN.forEach((out) => ctx.send(out));
			}

			return false;
		},
	});

	try {
		await page.goto(url, {waitForSelector: "#connect form"});
		await page.click("#connect button[type=submit]");
		await page.waitFor(`document.querySelector('.channel-list-item[data-name="#tiny"]')`, {
			label: "the channel in the sidebar",
		});
		await page.evaluate(setting("theme", THEME));
		await page.evaluate(`document.querySelector('${LOBBY}').click()`);
		await page.waitFor(ROW("a notice from a person"), {label: "the lines"});

		for (const look of ["bubbles", "workspace", "lines"]) {
			await page.evaluate(setting("messageLayout", look));
			await page.sleep(500);
			await page.evaluate(
				`(() => { const c = document.querySelector("#chat .chat"); c.scrollTop = c.scrollHeight; })()`
			);
			await page.sleep(200);
			await page.screenshot(`server-messages-${look}`);

			const rows = [];
			const badgeFirst = await page.evaluate(
				`!["bubbles", "workspace"].includes(document.documentElement.dataset.messageLayout)`
			);

			for (const text of LINES) {
				rows.push([text, await page.evaluate(ROW(text))]);
			}

			for (const key of ["start", "size", "ink", "background"]) {
				// Classic, and a theme without looks, keep the badge before the
				// words, where a sender stands.
				const values = rows
					.filter(([, row]) => !(key === "start" && badgeFirst && row?.badge))
					.map(([, row]) => row?.[key]);
				page.check(
					`${look}: every server line has one ${key} (${[...new Set(values)].join(
						" | "
					)})`,
					values.every((value) => value !== undefined && value === values[0])
				);
			}

			const row = Object.fromEntries(rows);
			page.check(
				`${look}: no server line has a sender`,
				rows.every(([, r]) => r?.sender === null)
			);
			page.check(
				`${look}: a capability's name is no link`,
				row["soju.im/search"]?.links === 0
			);
			page.check(
				`${look}: another server is named, ours is not`,
				!!row["from another server"]?.text.includes("leaf.tiny.test") &&
					!row["Previous disconnect"]?.text.includes(US)
			);
			page.check(
				`${look}: a classified notice keeps its badge`,
				!!row["Deleting client"]?.badge
			);

			const person = await page.evaluate(ROW("a notice from a person"));
			page.check(
				`${look}: a person's notice keeps its sender`,
				!!person?.sender?.includes("bob")
			);
		}

		page.check("no console errors", page.consoleErrors.length === 0);
	} finally {
		await ircd.close();
	}
}
