// The shared dialog (docs/resources/design-guide.md § Dialogs) as it is
// drawn: on a phone a sheet on the bottom edge with thumb-sized buttons, in
// the middle on a wide window, everything in reach at the biggest text size;
// a dangerous answer is red and the focus starts on Cancel; Escape closes one
// from its own text field. What the names of classes (test/tests/dialogs.ts)
// cannot say.
//
//   pnpm build && python3 -m http.server -d "$PWD/public" 8000 &
//   node tools/browser-drive.mjs tools/scenarios/dialogs.mjs
//   node tools/browser-drive.mjs tools/scenarios/dialogs.mjs --mobile --width=390 --height=844
//   node tools/browser-drive.mjs tools/scenarios/dialogs.mjs --mobile --width=844 --height=390
//
// No ircd needed: lib/tiny-ircd.mjs. `SEANCE_PORT` serves the app from another port.

import {key} from "./lib/input.mjs";
import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRCD_PORT = Number(process.env.SEANCE_IRCD_PORT ?? 9884);
const CHANNEL = "#dialogs";

export const url = `http://localhost:${PORT}/?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=dlg&join=${encodeURIComponent(
	CHANNEL
)}`;

/** The open dialog's geometry, its buttons' and what is out of reach. */
const SHAPE = `(() => {
	const d = document.querySelector(".dialog-overlay.opened > .dialog");
	if (!d) return null;
	const r = d.getBoundingClientRect();
	const buttons = [...d.querySelectorAll(".dialog-actions .btn")];
	return {
		left: r.left, right: innerWidth - r.right, top: r.top, bottom: innerHeight - r.bottom,
		overflowX: d.scrollWidth - d.clientWidth,
		focus: document.activeElement?.className ?? "",
		heights: buttons.map((b) => b.getBoundingClientRect().height),
		reachable: buttons.every((b) => {
			b.scrollIntoView({block: "nearest"});
			const q = b.getBoundingClientRect();
			return q.top >= 0 && q.bottom <= innerHeight && q.left >= 0 && q.right <= innerWidth;
		}),
		danger: (() => {
			const b = d.querySelector(".btn-danger");
			return b && getComputedStyle(b).backgroundColor;
		})(),
		rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
	};
})()`;

export default async function run(page) {
	// Opped in the channel, with somebody there to ban.
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		onLine(line, {send, nick}) {
			if (!line.startsWith("JOIN ")) {
				return false;
			}

			send(`:${nick}!u@tiny JOIN ${CHANNEL}`);
			send(`:tiny.test 353 ${nick} = ${CHANNEL} :@${nick}`);
			send(`:tiny.test 366 ${nick} ${CHANNEL} :End of /NAMES list.`);
			send(`:guest!g@spam.example.net JOIN ${CHANNEL}`);
			send(`:guest!g@spam.example.net PRIVMSG ${CHANNEL} :hello`);
			return true;
		},
	});
	const closed = () =>
		page.waitFor(`!document.querySelector(".dialog-overlay.opened")`, {label: "closed"});

	const check = async (name) => {
		await page.waitFor(`!!document.querySelector(".dialog-overlay.opened > .dialog")`, {
			label: name,
		});
		await page.sleep(300); // the fade
		await page.screenshot(name.replace(/\W+/g, "-"));
		const s = await page.evaluate(SHAPE);
		const phone = await page.evaluate(
			`matchMedia("(max-width: 480px), (max-width: 768px) and (pointer: coarse), (max-height: 500px) and (hover: none) and (pointer: coarse)").matches`
		);

		if (phone) {
			page.check(`${name}: on the bottom edge (${s.bottom})`, Math.abs(s.bottom) < 1);
			page.check(
				`${name}: thumb-sized buttons (${s.heights})`,
				s.heights.every((h) => h >= 44)
			);
		} else {
			page.check(
				`${name}: in the middle (${s.top} over, ${s.bottom} under)`,
				Math.abs(s.top - s.bottom) < 2
			);
		}

		page.check(`${name}: centred across`, Math.abs(s.left - s.right) < 2);
		page.check(`${name}: nothing runs out sideways`, s.overflowX <= 0);
		page.check(`${name}: every button can be reached`, s.reachable);
		return s;
	};

	const clearHistory = async () => {
		await page.evaluate(`document.querySelector("#chat .header button.menu").click()`);
		await page.waitFor(`!!document.querySelector(".context-menu-clear-history")`, {
			label: "the channel menu",
		});
		await page.evaluate(`document.querySelector(".context-menu-clear-history").click()`);
	};

	try {
		await page.goto(page.url, {waitForSelector: "#connect form"});
		await page.evaluate(`document.querySelector("#connect form").requestSubmit()`);
		const item = `.channel-list-item[data-name="${CHANNEL}"]`;
		await page.waitFor(`!!document.querySelector('${item}')`, {label: CHANNEL});
		await page.evaluate(`document.querySelector('${item}').click()`);
		await page.waitFor(`!!document.querySelector("#input")`, {label: "the channel"});

		await clearHistory();
		const confirm = await check("clear history");
		page.check(
			`clear history: the focus is on Cancel (${confirm.focus})`,
			confirm.focus.includes("btn-cancel")
		);
		const [r, g, b] = await page.evaluate(`(() => {
			const c = document.createElement("canvas").getContext("2d");
			c.fillStyle = ${JSON.stringify(confirm.danger)};
			c.fillRect(0, 0, 1, 1);
			return [...c.getImageData(0, 0, 1, 1).data];
		})()`);
		page.check(`clear history: the answer is red (${r}, ${g}, ${b})`, r > g + 40 && r > b + 40);
		await key(page, "Escape", "Escape", 27);
		await closed();

		await page.evaluate(
			`document.querySelector('#chat .msg[data-type="message"] .user').dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 50, clientY: 150}))`
		);
		await page.waitFor(`!!document.querySelector("#context-menu .context-menu-action-ban")`, {
			label: "Ban… in the nick's menu",
		});
		await page.evaluate(`document.querySelector(".context-menu-action-ban").click()`);
		await check("ban");
		await page.evaluate(`(() => {
			const field = document.querySelector("#ban-dialog input.input");
			field.value = "*!*@spam.example.net";
			field.dispatchEvent(new Event("input", {bubbles: true}));
			field.focus();
		})()`);
		await key(page, "Escape", "Escape", 27);
		await closed();
		page.check("ban: Escape closes it from its own field", true);

		await page.evaluate(
			`localStorage.setItem("settings", JSON.stringify({...JSON.parse(localStorage.getItem("settings") ?? "{}"), fontSize: "huge"}))`
		);
		await page.goto(page.url, {waitForSelector: "#viewport"});
		await page.waitFor(`!!document.querySelector("#connect form, #input")`, {label: "loaded"});

		if (await page.count("#connect form")) {
			await page.evaluate(`document.querySelector("#connect form").requestSubmit()`);
		}

		await page.waitFor(`!!document.querySelector('${item}')`, {label: CHANNEL});
		await page.evaluate(`document.querySelector('${item}').click()`);
		await page.waitFor(`!!document.querySelector("#input")`, {label: "the channel"});
		await clearHistory();
		const large = await check("clear history, biggest text");
		page.check(`the text is at its biggest (${large.rem}px)`, large.rem > 24);
		await key(page, "Escape", "Escape", 27);
		await closed();

		page.check("no console errors", page.consoleErrors.length === 0);
	} finally {
		await ircd.close();
	}
}
