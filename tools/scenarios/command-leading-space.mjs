// A command typed with spaces before its slash is still that command
// (client/js/helpers/commandInput.ts): a phone's keyboard leaves a space at
// the start of the box easily, and ` /msg NickServ identify …` then went to
// the channel as text.
//
//   pnpm build && python3 -m http.server -d "$PWD/public" 8000 &
//   node tools/browser-drive.mjs tools/scenarios/command-leading-space.mjs
//   node tools/browser-drive.mjs tools/scenarios/command-leading-space.mjs --mobile --width=412 --height=900
//
// No ircd needed: lib/tiny-ircd.mjs records what the page sends. What it
// checks, all through the real composer: ` /join`, ` /me` and a command only
// the server knows go out as the commands they are, and nothing of them as a
// PRIVMSG; a command the composer runs itself (` /collapse`) reaches no
// server; indented text and ` //text` are still said as typed; ` /jo` opens
// the command list and a pick leaves `/join ` with no space in front; and
// with the network down, a draft of ` /server` can be sent where plain text
// cannot. `SEANCE_PORT` serves the app from another port.

import {startTinyIrcd} from "./lib/tiny-ircd.mjs";
import {key} from "./lib/input.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRCD_PORT = 9877;
const CHANNEL = "#space";

export const url = `http://localhost:${PORT}/?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=spacer&join=${encodeURIComponent(
	CHANNEL
)}`;

const INPUT = `document.querySelector("#input")`;
const MENU_OPEN = `(() => {
	const menu = document.querySelector(".textcomplete-menu");
	return !!menu && menu.style.display !== "none" && menu.querySelectorAll(".textcomplete-item").length > 0;
})()`;

export default async function run(page) {
	/** Every line the page sent after registration, as the server got it. */
	const lines = [];
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		onLine(line, {send, nick}) {
			if (/^(CAP|NICK|USER|PING|PONG)\b/.test(line)) {
				return false;
			}

			lines.push(line);

			if (line === `JOIN ${CHANNEL}`) {
				send(`:${nick}!u@tiny JOIN ${CHANNEL}`);
				send(`:tiny.test 353 ${nick} = ${CHANNEL} :${nick} alice`);
				send(`:tiny.test 366 ${nick} ${CHANNEL} :End of /NAMES list.`);
			}

			return true;
		},
	});

	/** Type `text` into the composer as a keyboard would, and press Return. */
	const type = async (text) => {
		await page.evaluate(`${INPUT}.focus()`);
		await page.send("Input.insertText", {text});
		await page.sleep(150);
	};
	const submit = async (text) => {
		lines.length = 0;
		await type(text);
		await page.click("#submit");
		await page.sleep(500);
		return [...lines];
	};
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

	try {
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(`document.querySelector("#connect form").requestSubmit()`);
		const item = `document.querySelector('.channel-list-item[data-name="${CHANNEL}"]')`;
		await page.waitFor(item, {label: CHANNEL});
		await page.evaluate(`${item}.click()`);
		await page.waitFor(
			`${INPUT} && document.querySelector("#chat .userlist .names")?.textContent.includes("alice")`,
			{label: "the channel's nicks"}
		);

		let sent = await submit(" /join #other");
		await page.check(
			`" /join #other" is the command (${JSON.stringify(sent)})`,
			same(sent, ["JOIN #other"])
		);

		sent = await submit("   /me waves");
		await page.check(
			`"   /me waves" is an action (${JSON.stringify(sent)})`,
			same(sent, [`PRIVMSG ${CHANNEL} :\x01ACTION waves\x01`])
		);

		sent = await submit(" /cs info #space");
		await page.check(
			`" /cs info #space" goes to the server as typed after the slash (${JSON.stringify(
				sent
			)})`,
			same(sent, ["cs info #space"])
		);

		sent = await submit(" /collapse");
		await page.check(
			`" /collapse" is run by the composer and reaches no server (${JSON.stringify(sent)})`,
			sent.length === 0
		);
		await page.check(
			"the composer is empty after each of them",
			(await page.evaluate(`${INPUT}.value`)) === ""
		);

		sent = await submit("  indented text");
		await page.check(
			`indented text is said as typed (${JSON.stringify(sent)})`,
			same(sent, [`PRIVMSG ${CHANNEL} :  indented text`])
		);

		sent = await submit(" //shrug");
		await page.check(
			`" //shrug" is text, as typed (${JSON.stringify(sent)})`,
			same(sent, [`PRIVMSG ${CHANNEL} : //shrug`])
		);
		await page.screenshot("1-sent");

		// The command list opens behind the spaces, and a pick replaces them.
		await type("  /jo");
		await page.waitFor(MENU_OPEN, {label: "the command menu for '  /jo'"});
		await page.screenshot("2-menu");
		await key(page, "Tab", "Tab", 9);
		const picked = await page.evaluate(`${INPUT}.value`);
		await page.check(
			`a pick leaves the command with no space in front (${JSON.stringify(picked)})`,
			picked.trimEnd() === "/join"
		);
		await page.evaluate(
			`${INPUT}.value = ""; ${INPUT}.dispatchEvent(new Event("input", {bubbles: true}))`
		);

		// Down: plain text stays a draft, a command can still be sent.
		ircd.close();
		await type("hello");
		await page.waitFor(`document.querySelector("#submit").disabled === true`, {
			timeout: 20000,
			label: "the send button disabled for text while the network is down",
		});
		await page.evaluate(
			`${INPUT}.value = ""; ${INPUT}.dispatchEvent(new Event("input", {bubbles: true}))`
		);
		await type(" /server");
		await page.check(
			`the send button takes " /server" while the network is down`,
			(await page.evaluate(`document.querySelector("#submit").disabled`)) === false
		);
		await page.screenshot("3-down");

		await page.check(
			`no console errors (${JSON.stringify(page.consoleErrors)})`,
			page.consoleErrors.filter((e) => !/WebSocket|ERR_CONNECTION/.test(String(e))).length ===
				0
		);
	} finally {
		ircd.close();
	}
}
