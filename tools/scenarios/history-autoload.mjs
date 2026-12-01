// The chat's older history comes by itself when "Show older messages" comes
// into view, and a reply's missing parent is asked for once its quote is on
// screen, both told without an IntersectionObserver (helpers/inView.ts): while
// a page holds one, Chromium makes every frame with a transform animation a
// main-thread one that restyles every running animation.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/history-autoload.mjs
//
// No ircd needed: lib/tiny-ircd.mjs answers CHATHISTORY. #long's first page
// fills the list, with a reply near its top and one next to its last line, both to
// lines the server does not send; #short's holds three lines. DEBUG_LINES=1
// prints what the client sends.
//
// Claims:
//   1. at #long's bottom nothing older is asked, and the reply near the
//      bottom has its parent asked, the one near the top not;
//   2. the page builds no IntersectionObserver;
//   3. a transform animation on the page costs no restyle a frame with the
//      chat open (about 60 a second while an observer was live);
//   4. scrolled up to the far reply, its parent is asked;
//   5. scrolled to the top, the older page is asked by itself and comes;
//   6. #short, opened, asks its older page unasked (its button is in view);
//   7. no console errors;
//   8. back in #long through the sidebar, it opens at its bottom and asks for
//      nothing more (a look taken before the list reached its bottom would).

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRCD_PORT = 9883;
const NICK = `auto${Date.now().toString(36).slice(-5)}`;
const LONG = "#long";
const SHORT = "#short";

export const url = `http://localhost:${PORT}/?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=${NICK}&join=${encodeURIComponent(
	`${LONG},${SHORT}`
)}`;

const T0 = Date.now() - 7_200_000;
const at = (seconds) => new Date(T0 + seconds * 1000).toISOString();
const say = (chan, n, text, reply) =>
	`@time=${at(n)};msgid=${chan.slice(1)}${n}${
		reply ? `;+draft/reply=${reply}` : ""
	} :bob!b@tiny PRIVMSG ${chan} :${text}`;

const asked = {before: {[LONG]: 0, [SHORT]: 0}, parents: []};

// A history batch, its request's label on its start (labeled-response: a reply's
// parent is only asked of a server that labels).
function chathistory(send, label, target, lines, end = false) {
	const tags = [label && `label=${label}`, end && "draft/chathistory-end"].filter(Boolean);
	send(`${tags.length ? `@${tags.join(";")} ` : ""}:tiny.test BATCH +h chathistory ${target}`);

	for (const line of lines) {
		send(`@batch=h;${line.slice(1)}`);
	}

	send(":tiny.test BATCH -h");
}

function script(line, {send: raw}) {
	if (process.env.DEBUG_LINES && !/^(PING|PONG)/.test(line)) {
		console.log("IRCD< " + line.slice(0, 160));
	}

	const label = /^@\S*?\blabel=([^; ]+)/.exec(line)?.[1];
	const [cmd, ...args] = line.replace(/^@\S+ /, "").split(" ");
	const send = raw;

	if (cmd !== "CHATHISTORY") {
		return cmd === "MODE" || cmd === "WHO";
	}

	const [sub, chan] = args;

	if (sub === "LATEST" && chan === LONG) {
		const lines = [];

		for (let n = 1001; n <= 1050; n++) {
			const reply = n === 1003 ? "gone-far" : n === 1049 ? "gone-near" : undefined;
			lines.push(say(LONG, n, reply ? `a reply, line ${n}` : `line ${n}`, reply));
		}

		chathistory(send, label, LONG, lines);
	} else if (sub === "LATEST" && chan === SHORT) {
		chathistory(
			send,
			label,
			SHORT,
			[1, 2, 3].map((n) => say(SHORT, 2000 + n, `short ${n}`))
		);
	} else if (sub === "BEFORE") {
		asked.before[chan] = (asked.before[chan] ?? 0) + 1;

		if (chan === LONG && asked.before[chan] === 1) {
			const older = [];

			for (let n = 951; n <= 1000; n++) {
				older.push(say(LONG, n, `older ${n}`));
			}

			chathistory(send, label, LONG, older);
		} else {
			chathistory(send, label, chan, [], true);
		}
	} else if (sub === "AROUND") {
		asked.parents.push(args[2]);
		chathistory(send, label, chan, [], true);
	} else {
		chathistory(send, label, chan, [], true);
	}

	return true;
}

// Every IntersectionObserver the page builds, counted.
const COUNT_OBSERVERS = `(() => {
	const IO = window.IntersectionObserver;
	window.__observers = 0;
	window.IntersectionObserver = class extends IO {
		constructor(...args) {
			super(...args);
			window.__observers++;
		}
	};
})()`;

const item = (name) => `.channel-list-item[data-name="${name}"]`;
const TEXTS = `[...document.querySelectorAll("#chat .messages .msg[data-type=message] .content")].map((el) => el.textContent.trim())`;

// A conversation opened as a person opens it: a click on its row, through the
// menu button where the sidebar is slid away (a phone).
async function open(page, name) {
	const shown = await page.evaluate(
		`(() => {
		const r = document.querySelector('${item("__NAME__")}')?.getBoundingClientRect();
		return !!r && r.width > 0 && r.right > 0 && r.left < innerWidth;
	})()`.replace("__NAME__", name)
	);

	if (!shown) {
		await page.click("#chat .header .lt");
		await page.sleep(500);
	}

	await page.click(item(name));
	await page.sleep(500);
}

async function restylesPerSecond(page) {
	const read = async () => {
		const {metrics} = await page.send("Performance.getMetrics");
		const get = (name) => metrics.find((m) => m.name === name).value;
		return {styles: get("RecalcStyleCount"), at: get("Timestamp")};
	};
	const a = await read();
	await page.sleep(2000);
	const b = await read();
	return (b.styles - a.styles) / (b.at - a.at);
}

export default async function run(page) {
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		caps: "batch server-time message-tags labeled-response draft/chathistory",
		isupport: "CHATHISTORY=100 MSGREFTYPES=timestamp,msgid",
		onLine: script,
	});

	try {
		await page.send("Performance.enable");
		await page.addInitScript(COUNT_OBSERVERS);
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(`document.querySelector("#connect form").requestSubmit()`);
		await page.waitFor(`!!document.querySelector('${item(SHORT)}')`, {label: "joined"});
		await open(page, LONG);
		await page.waitFor(`${TEXTS}.includes("line 1050")`, {label: "#long's first page"});
		// The parent request is background work, behind the joins' own: up to 10 s.
		for (let i = 0; i < 20 && !asked.parents.includes("msgid=gone-near"); i++) {
			await page.sleep(500);
		}

		// 1
		const nearInView = await page.evaluate(`(() => {
			const quotes = [...document.querySelectorAll("#chat .msg-reply-quote")];
			const q = quotes[quotes.length - 1].getBoundingClientRect();
			const c = document.querySelector("#chat .chat").getBoundingClientRect();
			return q.top >= c.top && q.bottom <= c.bottom;
		})()`);
		page.check(
			`1. at the bottom, nothing older asked (${
				asked.before[LONG]
			}); the near reply, in view (${nearInView}), has its parent asked, the far one not (${JSON.stringify(
				asked.parents
			)})`,
			asked.before[LONG] === 0 &&
				nearInView &&
				asked.parents.includes("msgid=gone-near") &&
				!asked.parents.includes("msgid=gone-far")
		);

		// 2
		const observers = await page.evaluate(`window.__observers`);
		page.check(`2. no IntersectionObserver built (${observers})`, observers === 0);

		// 3
		await page.evaluate(`(() => {
			const s = document.createElement("style");
			s.textContent = "@keyframes probe-slide { to { transform: translateX(200px); } } #probe { position: fixed; top: 0; left: 0; width: 2rem; height: 2rem; background: red; animation: probe-slide 4s linear infinite; }";
			document.head.append(s);
			const d = document.createElement("div");
			d.id = "probe";
			document.body.append(d);
		})()`);
		await page.sleep(500);
		const restyles = await restylesPerSecond(page);
		await page.evaluate(`document.getElementById("probe").remove()`);
		page.check(
			`3. a sliding square restyles ${restyles.toFixed(1)} times a second with the chat open`,
			restyles < 5
		);

		// 4
		await page.evaluate(
			`[...document.querySelectorAll("#chat .msg-reply-quote")][0]?.scrollIntoView({block: "center"})`
		);
		for (let i = 0; i < 20 && !asked.parents.includes("msgid=gone-far"); i++) {
			await page.sleep(500);
		}
		page.check(
			`4. scrolled to the far reply, its parent is asked (${JSON.stringify(asked.parents)})`,
			asked.parents.includes("msgid=gone-far")
		);

		// 5
		await page.sleep(1500); // past the re-arm after a user's scroll
		await page.evaluate(`document.querySelector("#chat .chat").scrollTop = 0`);
		await page.waitFor(`${TEXTS}.includes("older 951")`, {
			timeout: 15000,
			label: "the older page, unasked",
		});
		page.check(
			`5. scrolled to the top, the older page is asked by itself (${asked.before[LONG]}) and comes`,
			asked.before[LONG] >= 1
		);

		// 6
		await open(page, SHORT);
		for (let i = 0; i < 20 && asked.before[SHORT] === 0; i++) {
			await page.sleep(500);
		}
		page.check(
			`6. #short, opened, asks its older page unasked (${asked.before[SHORT]})`,
			asked.before[SHORT] === 1
		);
		// 8
		const asked8 = asked.before[LONG];
		await open(page, LONG);
		await page.sleep(2500);
		const atBottom = await page.evaluate(
			`(() => { const c = document.querySelector("#chat .chat"); return c.scrollHeight - c.scrollTop - c.clientHeight < 40; })()`
		);
		page.check(
			`8. back in #long through the sidebar: at its bottom (${atBottom}), nothing more asked (${asked8} -> ${asked.before[LONG]})`,
			atBottom && asked.before[LONG] === asked8
		);
		await page.screenshot("history-autoload");

		// 7
		page.check(
			`7. no console errors (${JSON.stringify(page.consoleErrors)})`,
			page.consoleErrors.length === 0
		);
	} finally {
		// Closing the stand-in ircd sends the page reconnecting; that refused dial is ours.
		page.expectWsErrors = true;
		await ircd.close();
	}
}
