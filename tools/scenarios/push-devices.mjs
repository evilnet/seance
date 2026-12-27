// The devices that get a network's pushes (Settings → Notifications,
// PushDevices.vue): the account's subscriptions as nefarious2 lists them to a
// connection holding evilnet.github.io/webpush-manage, and removing one.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   SEANCE_SASL_ACCOUNT=… SEANCE_SASL_PASSWORD=… \
//     node tools/browser-drive.mjs tools/scenarios/push-devices.mjs
//
// Needs an ircd with SASL and CAP_draft_webpush (SEANCE_IRC_PORT, plain ws),
// and an account of its own: its subscriptions are removed first. The Push
// API is faked (lib/fake-push.mjs); WEBPUSH on the wire is real.
//
// Claims:
//   1. the list has this device, marked and without a Remove, and the
//      account's other ones by their push service;
//   2. Remove takes one off the server's list, not only off the page;
//   3. closing and opening the fold asks the server again;
//   4. a refused removal says so and keeps the row;
//   5. nothing of it is printed in a window or reads as push being blocked.

import {FAKE_PUSH_API} from "./lib/fake-push.mjs";

const ACCOUNT = process.env.SEANCE_SASL_ACCOUNT;
const PASSWORD = process.env.SEANCE_SASL_PASSWORD;
const PORT = process.env.SEANCE_IRC_PORT ?? "8067";
const ORIGIN = `http://localhost:${process.env.SEANCE_PORT ?? "8000"}`;

export const url =
	`${ORIGIN}/?host=127.0.0.1&port=${PORT}&tls=false&nick=pushdev&join=%23seance` +
	`&sasl=plain&saslAccount=${ACCOUNT}`;

const KEYS = `p256dh=${"B".repeat(87)};auth=${"A".repeat(22)}`;
const OTHERS = [
	"https://web.push.apple.com/old-phone",
	"https://updates.push.services.mozilla.com/wpush/v2/laptop",
];

/** The account's other devices: one plain connection. */
async function other() {
	const ws = new WebSocket(`ws://127.0.0.1:${PORT}/`, ["text.ircv3.net"]);
	const waiting = [];
	ws.onmessage = ({data}) => {
		const line = String(data).trim();

		if (line.startsWith("PING")) {
			ws.send(line.replace("PING", "PONG"));
		}

		for (const w of [...waiting]) {
			if (w.re.test(line)) {
				waiting.splice(waiting.indexOf(w), 1);
				w.resolve(line);
			}
		}
	};
	const saw = (re) =>
		new Promise((resolve, reject) => {
			waiting.push({re, resolve});
			setTimeout(() => reject(new Error(`the other device never saw ${re}`)), 15000);
		});
	const ask = (line, re) => {
		const seen = saw(re);
		ws.send(line);
		return seen;
	};

	await new Promise((resolve, reject) => {
		ws.onopen = resolve;
		ws.onerror = () => reject(new Error("no ircd"));
	});
	ws.send("CAP LS 302");
	ws.send("NICK pushdev2");
	ws.send("USER pushdev2 0 * :another device");
	await ask(
		"CAP REQ :sasl draft/webpush evilnet.github.io/webpush-manage",
		/ACK :.*webpush-manage/
	);
	await ask("AUTHENTICATE PLAIN", /^AUTHENTICATE \+/);
	await ask(`AUTHENTICATE ${btoa(`\0${ACCOUNT}\0${PASSWORD}`)}`, / 903 /);
	await ask("CAP END", / 001 /);
	return {ask, close: () => ws.close()};
}

const FOLD = ".push-devices";
const ROWS = `[...document.querySelectorAll(".push-device")].map((el) => ({
	name: el.querySelector(".push-device-name").textContent,
	when: el.querySelector(".push-device-when").textContent,
	own: !!el.querySelector(".push-device-own"),
	removable: !!el.querySelector("button"),
}))`;

export default async function run(page) {
	if (!ACCOUNT || !PASSWORD) {
		throw new Error("set SEANCE_SASL_ACCOUNT and SEANCE_SASL_PASSWORD");
	}

	const device = await other();

	try {
		await device.ask("WEBPUSH UNREGISTER *", /WEBPUSH UNREGISTER \*/);

		for (const endpoint of OTHERS) {
			await device.ask(`WEBPUSH REGISTER ${endpoint} ${KEYS}`, /WEBPUSH REGISTER https/);
		}

		await page.grantPermissions(["notifications"], ORIGIN);
		await page.addInitScript(FAKE_PUSH_API);
		await page.goto(page.url, {waitForSelector: "#connect form"});
		// A link never carries the password (helpers/linkTarget.ts).
		await page.fill('#connect input[name="saslPassword"]', PASSWORD);
		await page.click('#connect button[type="submit"]');
		await page.waitFor(`localStorage.getItem("thelounge.push")?.includes("push.invalid")`, {
			timeout: 30000,
			label: "this device subscribed",
		});
		await page.sleep(1500);
		await page.evaluate(`location.hash = "#/settings/notifications"`);
		await page.waitFor(`!!document.querySelector("${FOLD}")`, {label: "the devices fold"});
		await page.click(`${FOLD} summary`);
		await page.waitFor(`document.querySelectorAll(".push-device").length === 3`, {
			label: "three devices",
		});

		const rows = await page.evaluate(ROWS);
		const own = rows.filter((row) => row.own);
		page.check(
			"1. this device is marked and has no Remove",
			own.length === 1 && !own[0].removable && own[0].name === "push.invalid"
		);
		page.check(
			"1. the others are named by their push service and can be removed",
			["Apple (Safari, iPhone, iPad)", "Mozilla (Firefox)"].every((name) =>
				rows.some((row) => row.name === name && row.removable && row.when)
			)
		);
		await page.evaluate(`document.querySelector("${FOLD}").scrollIntoView({block: "center"})`);
		await page.screenshot("1-devices");

		await page.click(`${FOLD} button[aria-label*="Apple"]`);
		await page.waitFor(`document.querySelectorAll(".push-device").length === 2`, {
			label: "the row to go",
		});

		await page.click(`${FOLD} summary`);
		await page.click(`${FOLD} summary`);
		await page.waitFor(
			`document.querySelectorAll(".push-device").length === 2 && !document.querySelector("${FOLD} [role=status]")`,
			{label: "the list again"}
		);
		page.check(
			"2 and 3. asked again, the server no longer lists it",
			!(await page.evaluate(ROWS)).some((row) => row.name.startsWith("Apple"))
		);

		// Gone behind the page's back: the server knows no such id any more.
		await device.ask(`WEBPUSH UNREGISTER ${OTHERS[1]}`, /WEBPUSH UNREGISTER https/);
		await page.click(`${FOLD} button[aria-label*="Mozilla"]`);
		await page.waitFor(`!!document.querySelector("${FOLD} [role=alert]")`, {
			label: "the refusal",
		});
		page.check(
			"4. a refused removal keeps the row",
			(await page.evaluate(ROWS)).some((row) => row.name.startsWith("Mozilla"))
		);
		await page.screenshot("2-refused");

		page.check(
			"5. no window shows any of it, and push is not reported blocked",
			await page.evaluate(`(() => {
				const {state} = document.getElementById("app").__vue_app__.config.globalProperties.$store;
				return state.pushNotificationState !== "blocked" &&
					!state.networks.some((n) => n.channels.some((c) => c.messages.some((m) => /WEBPUSH/.test(m.text ?? ""))));
			})()`)
		);
	} finally {
		device.close();
	}
}
