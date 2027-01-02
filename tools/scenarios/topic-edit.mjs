// Editing a channel's topic in its dialog (TopicDialog.vue), and the menu of a
// channel named in a line. Needs no server: a tiny ircd keeps what it is sent.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/topic-edit.mjs
//
// Claims:
//   1. what has been typed survives whatever else arrives: a mention
//      in another channel, and someone else changing the topic;
//   2. a topic that begins with a channel's name is this channel's topic, and
//      not a command about the other one;
//   3. emptying the field takes the topic off;
//   5. a tap slides the whole topic down and another puts it away, and Edit is
//      offered only to who can: not to us under +t, and again once we are
//      opped; a tap elsewhere puts it away too;
//   4. a channel we are in, named in a line in another case, is one to go to.

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const BASE = `http://localhost:${process.env.SEANCE_PORT ?? "8000"}/`;
const IRCD_PORT = 9188;
const NICK = "topical";

export const url = `${BASE}?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=${NICK}&join=%23one,%23two`;

const item = (name) => `.channel-list-item[data-name="${name}"]`;
const FIELD = "#topic-text";

export default async function run(page) {
	const sent = [];
	let say;
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		onLine(line, {send}) {
			say = send;

			if (!line.startsWith("TOPIC")) {
				return false;
			}

			sent.push(line);
			return true;
		},
	});

	const edit = async () => {
		await page.evaluate(
			`document.querySelector("#chat .topic").dispatchEvent(new MouseEvent("dblclick", {bubbles: true}))`
		);
		await page.waitFor(`document.activeElement?.matches("${FIELD}")`, {label: "the field"});
	};
	const save = async () => {
		sent.length = 0;
		await page.click("#topic-dialog .btn-confirm");
		await page.sleep(300);
		return sent.join(" / ");
	};

	try {
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.click("#connect button[type=submit]");
		await page.waitFor(`document.querySelector('${item("#two")}')`, {label: "joined"});
		await page.sleep(500);
		await page.click(item("#one"));
		say(":ann!a@tiny TOPIC #one :the old topic");
		await page.waitFor(
			`document.querySelector("#chat .topic")?.textContent.includes("the old topic")`,
			{label: "the topic"}
		);

		// 5
		const tap = (selector) =>
			page.evaluate(
				`document.querySelector("${selector}").dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, pointerType: "touch"})); document.querySelector("${selector}").click()`
			);
		const read = async (away) => {
			await tap("#chat .topic");
			await page.waitFor(`document.querySelector(".topic-panel .topic-read")`, {
				label: "the topic to read",
			});
			const seen = await page.evaluate(
				`document.querySelector(".topic-read").textContent.trim() + " / " + document.querySelectorAll(".topic-panel button").length`
			);
			await tap(away);
			await page.sleep(400);
			page.check(
				`5. a tap on ${away} puts it away`,
				(await page.count(".topic-panel")) === 0
			);
			return seen;
		};
		say(`:tiny MODE #one +t`);
		say(`:tiny MODE #one -o ${NICK}`);
		await page.sleep(300);
		const locked = await read("#chat .topic");
		page.check(
			`5. under +t the topic is there to read only (${locked})`,
			locked === "the old topic / 0"
		);
		say(`:tiny MODE #one +o ${NICK}`);
		await page.sleep(300);
		const opped = await read("#chat .messages");
		page.check(`5. an op is offered the editor (${opped})`, opped === "the old topic / 1");

		// 1
		await edit();
		await page.fill(FIELD, "half a new to");
		say(`:ann!a@tiny PRIVMSG #two :${NICK}: hello`);
		await page.waitFor(`document.querySelector("#chat .mentions-badge")`, {label: "a mention"});
		const typed = await page.evaluate(`document.querySelector("${FIELD}").value`);
		page.check(
			`1. a mention elsewhere leaves the typed topic alone (${typed})`,
			typed === "half a new to"
		);
		await page.fill(FIELD, "half a new to");
		say(":ann!a@tiny TOPIC #one :ann's topic");
		await page.waitFor(
			`document.querySelector("#chat .messages").textContent.includes("ann's topic")`,
			{label: "their change"}
		);
		const kept = await page.evaluate(`document.querySelector("${FIELD}").value`);
		page.check(`1. so does someone else's change (${kept})`, kept === "half a new to");

		// 2
		await page.fill(FIELD, "#two is where the talk is");
		const named = await save();
		page.check(
			`2. a topic beginning with a channel's name is this channel's (${named})`,
			named === "TOPIC #one :#two is where the talk is"
		);

		// 3
		await edit();
		await page.fill(FIELD, "");
		const emptied = await save();
		page.check(
			`3. an emptied field takes the topic off (${emptied})`,
			emptied === "TOPIC #one :"
		);

		// 4
		say(":ann!a@tiny PRIVMSG #one :come to #Two now");
		await page.waitFor(`document.querySelector("#chat .inline-channel")`, {label: "the name"});
		await page.click("#chat .messages .inline-channel");
		await page.waitFor(`document.querySelector("#context-menu")`, {label: "its menu"});
		page.check(
			"4. the menu goes to the channel we are in, whatever the case it was typed in",
			await page.evaluate(`!!document.querySelector("#context-menu .context-menu-chan")`)
		);
	} finally {
		await ircd.close();
	}
}
