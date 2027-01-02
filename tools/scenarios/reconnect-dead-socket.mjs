// Coming back to a page whose socket died without a close (a phone's app
// after a while in the background): the foreground poke's PING gets no
// answer, and a session the server keeps redials after 1.5 s rather than
// 4 s (IrcClient.foregroundProbeMs). Prints how long each step
// took. docs/projects/seamless-reconnect.md § Round eleven.
//
// Needs what reconnect-quiet.mjs needs: an ircd with SASL and the bouncer
// hold, and an account of its own.
//
//   SEANCE_URL=http://localhost:8031/ SEANCE_IRC_PORT=18067 \
//   SEANCE_SASL_ACCOUNT=… SEANCE_SASL_PASSWORD=… \
//     node tools/browser-drive.mjs tools/scenarios/reconnect-dead-socket.mjs

import {startProxy} from "./lib/irc-proxy.mjs";

const ACCOUNT = process.env.SEANCE_SASL_ACCOUNT;
const PASSWORD = process.env.SEANCE_SASL_PASSWORD;
const BASE = process.env.SEANCE_URL ?? "http://localhost:8000/";
const IRC_HOST = process.env.SEANCE_IRC_HOST ?? "127.0.0.1";
const IRC_PORT = Number(process.env.SEANCE_IRC_PORT ?? 8067);
const PROXY_PORT = Number(process.env.SEANCE_PROXY_PORT ?? 18171);

export const url = BASE;
export const allowWsFrameErrors = true;

const NET = `document.getElementById("app").__vue_app__.config.globalProperties.$store.state.networks[0]`;
const JOINED = `(() => { try { return ${NET}.status.connected === true && ${NET}.channels.some((c) => c.name === "#seance" && c.state === 1); } catch (e) { return false; } })()`;

// When each socket was dialled, and when it was welcomed.
const WATCH = `(() => {
	const dials = (window.__dials = []);
	const Orig = window.WebSocket;
	window.WebSocket = class extends Orig {
		constructor(...args) {
			super(...args);
			const dial = {at: Date.now(), welcomed: 0, joined: 0, nick: ""};
			dials.push(dial);
			this.addEventListener("message", (e) => {
				// Our own nick, from the 001: another user's JOIN is not ours.
				const line = String(e.data).replace(/^@\\S+ /, "");
				const [source, command, target] = line.trim().split(" ");
				if (command === "001") {
					dial.welcomed = Date.now();
					dial.nick = target;
				} else if (
					command === "JOIN" &&
					source.split("!")[0] === ":" + dial.nick &&
					target.replace(":", "").split(",").includes("#seance")
				) {
					dial.joined = Date.now();
				}
			});
		}
	};
})();`;

export default async function run(page) {
	if (!ACCOUNT || !PASSWORD) {
		throw new Error("set SEANCE_SASL_ACCOUNT and SEANCE_SASL_PASSWORD");
	}

	const proxy = startProxy({port: PROXY_PORT, target: {host: IRC_HOST, port: IRC_PORT}});
	await proxy.listen();
	page.expectWsErrors = true;

	await page.addInitScript(WATCH);
	await page.goto(BASE, {waitForSelector: "#app"});
	const saved = [
		{
			uuid: "dead-socket",
			name: "dead",
			host: "127.0.0.1",
			port: PROXY_PORT,
			tls: false,
			nick: ACCOUNT,
			join: "#seance",
			sasl: "plain",
			saslAccount: ACCOUNT,
			saslPassword: PASSWORD,
			rememberPassword: true,
			autoconnect: true,
		},
	];
	await page.evaluate(
		`localStorage.setItem("thelounge.networks", ${JSON.stringify(JSON.stringify(saved))}), 1`
	);
	await page.send("Page.reload", {});
	await page.waitFor(JOINED, {timeout: 30000, label: "joined #seance (SASL)"});
	await page.sleep(46000); // the short deadline is for a connection that lasted

	proxy.stall();
	const start = await page.evaluate(
		`window.__dials.length = 0, window.dispatchEvent(new Event("focus")), Date.now()`
	);
	// The store still says joined from before: the new socket's own JOIN counts.
	await page.waitFor("window.__dials.some((d) => d.joined)", {
		timeout: 15000,
		label: "back in #seance on a new socket",
	});
	const dials = await page.evaluate("window.__dials");
	const dial = dials.find((d) => d.joined);
	const dialled = dials[0].at - start;

	console.log(
		`focus → dial ${dialled} ms, 001 ${dial.welcomed - start} ms, in the channel ${
			dial.joined - start
		} ms`
	);
	page.check(`redials after 1.5 s (${dialled} ms)`, dialled >= 1400 && dialled < 2500);
	page.expectWsErrors = true; // it dials again once the proxy is gone
	proxy.close();
}
