// An upload belongs to the conversation it was started in, whatever is open
// when it finishes (client/js/upload.ts). Needs no server: two tiny ircds
// advertise a `draft/FILEHOST` each, and one small HTTP server stands in for
// both hosts and keeps every reply until the scenario lets it go.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/upload-switch.mjs
//
// Claims:
//   1. a link that arrives after switching channel goes to the draft of the
//      channel the file was dropped in, and not to the open one's;
//   2. files still queued when the user goes to another network go to the
//      first one's host, with the token of the channel they were dropped in;
//   3. a link that arrives while Settings is open is in the draft afterwards;
//   4. a link that arrives while no chat is open (the connect page) is too;
//   5. an image this browser cannot read, which is sent with its metadata,
//      says so in the dialog;
//   6. a photo too large for the browser's canvas is made smaller rather than
//      sent with its metadata.

import http from "node:http";
import {startTinyIrcd} from "./lib/tiny-ircd.mjs";
import {MAKE_FILES} from "./upload-preview.mjs";

const BASE = `http://localhost:${process.env.SEANCE_PORT ?? "8000"}/`;
const HTTP_PORT = 9187;
const PORTS = {a: 9185, b: 9186};
const HOST = `http://127.0.0.1:${HTTP_PORT}`;

export const url = BASE;

/** Uploads received, oldest first: {to, auth, name, body}, and the held replies. */
const uploads = [];
const held = [];

const cors = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "*, Authorization, Content-Type, Content-Disposition",
	"Access-Control-Expose-Headers": "Location",
};

const fileServer = http.createServer((req, res) => {
	if (req.method === "OPTIONS") {
		res.writeHead(204, cors).end();
		return;
	}

	const parts = [];
	req.on("data", (part) => parts.push(part));
	req.on("end", () => {
		const name = /filename="([^"]*)"/.exec(req.headers["content-disposition"] ?? "")?.[1];
		uploads.push({
			to: req.url,
			auth: req.headers.authorization,
			name,
			body: Buffer.concat(parts),
		});
		held.push(() => res.writeHead(201, {...cors, Location: `${HOST}/f/${name}`}).end());
	});
});

const network = (id) => ({
	uuid: `net-${id}`,
	name: id,
	host: "127.0.0.1",
	port: PORTS[id],
	tls: false,
	nick: `up${id}`,
	username: "up",
	realname: "up",
	join: `#one-${id},#two-${id}`,
	sasl: "",
	saslAccount: "",
	saslPassword: "",
	autoconnect: true,
});

const item = (name) => `.channel-list-item[data-name="${name}"]`;
const DRAFT = `document.querySelector("#input")?.value`;
const ERROR = `document.querySelector("#user-visible-error")?.textContent.trim() ?? ""`;
const DIALOG_OPEN = `(() => {
	const overlay = document.querySelector("#upload-preview-overlay.opened");
	return !!overlay && getComputedStyle(overlay).opacity === "1";
})()`;
const DIALOG_CLOSED = `getComputedStyle(document.querySelector("#upload-preview-overlay")).visibility === "hidden"`;
const IDLE = `!document.querySelector("#form .upload-bar")`;

export default async function run(page) {
	const ircds = ["a", "b"].map((id) =>
		startTinyIrcd({
			port: PORTS[id],
			caps: "batch draft/authtoken",
			isupport: `draft/FILEHOST=${HOST}/${id}`,
			onLine(line, {send}) {
				if (!line.startsWith("TOKEN GENERATE")) {
					return false;
				}

				send(`:tiny.test TOKEN GENERATE FILEHOST :${id}/${line.split(" ")[3]}`);
				return true;
			},
		})
	);
	await new Promise((resolve) => fileServer.listen(HTTP_PORT, "127.0.0.1", resolve));

	const open = async (name) => {
		await page.click(item(name));
		await page.waitFor(`document.querySelector('${item(name)}.active')`, {label: name});
	};

	/** Drop files (page expressions) on the open chat; the dialog is left open. */
	const drop = async (...files) => {
		await page.evaluate(`(() => {
			const dt = new DataTransfer();
			for (const file of [${files.join(",")}]) dt.items.add(file);
			document.dispatchEvent(new DragEvent("drop", {dataTransfer: dt, bubbles: true, cancelable: true}));
		})()`);
		await page.waitFor(DIALOG_OPEN, {label: "the dialog"});
	};
	const confirm = async () => {
		await page.click("#upload-preview-confirm");
		await page.waitFor(DIALOG_CLOSED, {label: "the dialog gone"});
	};
	const text = (name) => `new File(["hello"], "${name}", {type: "text/plain"})`;

	/** Wait for the `count`th upload, and answer it. */
	const arrived = async (count) => {
		for (let waited = 0; uploads.length < count; waited += 50) {
			if (waited > 10000) {
				throw new Error(`upload ${count} never arrived`);
			}

			await page.sleep(50);
		}
	};
	const answer = async () => {
		held.shift()();
		await page.sleep(400);
	};

	try {
		await page.goto(BASE, {waitForSelector: "#connect form"});
		await page.evaluate(
			`localStorage.setItem("thelounge.networks", ${JSON.stringify(
				JSON.stringify([network("a"), network("b")])
			)})`
		);
		await page.goto(BASE, {waitForSelector: item("#two-b")});
		await page.sleep(1500);
		await page.evaluate(MAKE_FILES);

		// 1
		await open("#one-a");
		await page.fill("#input", "look at");
		await drop(text("1.txt"));
		await confirm();
		await arrived(1);
		await open("#two-a");
		await answer();
		page.check("1. the open channel's draft is untouched", (await page.evaluate(DRAFT)) === "");
		await open("#one-a");
		const first = await page.evaluate(DRAFT);
		page.check(
			`1. the link is in the draft of the channel the file was dropped in (${first})`,
			first === `look at ${HOST}/f/1.txt `
		);

		// 2
		await page.fill("#input", "");
		await drop(text("2.txt"), text("3.txt"));
		await confirm();
		await arrived(2);
		await open("#one-b");
		await answer();
		await arrived(3);
		await answer();
		page.check(
			`2. both files went to the first network's host, for its channel (${uploads
				.slice(1)
				.map((u) => `${u.to} ${u.auth}`)
				.join(", ")})`,
			uploads.slice(1).every((u) => u.to === "/a" && u.auth === "Bearer a/#one-a")
		);
		page.check("2. the other network's draft is empty", (await page.evaluate(DRAFT)) === "");
		await open("#one-a");
		page.check(
			"2. both links are in the first channel's draft",
			(await page.evaluate(DRAFT)) === `${HOST}/f/2.txt ${HOST}/f/3.txt `
		);

		// 3
		await page.fill("#input", "");
		await drop(text("4.txt"));
		await confirm();
		await arrived(4);
		await page.click("#footer .settings");
		await page.waitFor(`document.querySelector("#settings")`, {label: "Settings"});
		await answer();
		await page.click(".settings-modal-done");
		await page.waitFor(`!document.querySelector("#settings")`, {label: "Settings closed"});
		page.check(
			"3. the link that arrived under Settings is in the draft",
			(await page.evaluate(DRAFT)) === `${HOST}/f/4.txt `
		);

		// 4
		await page.fill("#input", "");
		await drop(text("5.txt"));
		await confirm();
		await arrived(5);
		await page.evaluate(`location.hash = "#/connect"`);
		await page.waitFor(`document.querySelector("#connect form") && !(${DRAFT})`, {
			label: "the connect page",
		});
		await answer();
		await open("#one-a");
		page.check(
			"4. the link that arrived with no chat open is in the draft",
			(await page.evaluate(DRAFT)) === `${HOST}/f/5.txt `
		);
		page.check("4. and nothing was reported as an error", (await page.evaluate(ERROR)) === "");

		// 5
		await page.fill("#input", "");
		await drop(`new File(["not a picture"], "photo.heic", {type: "image/heic"})`);
		await page.sleep(300);
		const note = await page.evaluate(
			`document.querySelector("#upload-preview .upload-preview-note")?.textContent.trim() ?? ""`
		);
		page.check(`5. an unreadable image says it is sent as it is ("${note}")`, note !== "");
		await page.click("#upload-preview .btn-cancel");
		await page.waitFor(DIALOG_CLOSED, {label: "the dialog gone"});

		// 6: a canvas over 2,000 pixels gives nothing back, as a phone's does
		// over its own limit (iOS: 16,777,216).
		await page.evaluate(`(() => {
			const toBlob = HTMLCanvasElement.prototype.toBlob;
			HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
				if (this.width * this.height > 2000) done(null);
				else toBlob.call(this, done, ...rest);
			};
		})()`);
		await drop("window.__fixtures.photo");
		await confirm();
		await arrived(6);
		await answer();
		const photo = uploads[5].body;
		page.check(
			`6. a photo over the canvas limit goes without its metadata (${photo.length} bytes)`,
			photo.length > 0 && !photo.includes("Exif")
		);
		await page.waitFor(IDLE, {label: "nothing left uploading"});
	} finally {
		fileServer.closeAllConnections();
		fileServer.close();
		await Promise.all(ircds.map((ircd) => ircd.close()));
	}
}
