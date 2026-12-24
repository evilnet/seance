// The phone moves between Wi-Fi and mobile data (App.networkChange, from a
// faked phone shell): a socket that still answers is kept, one that went
// silent is dialled again.
//
//   pnpm build && python3 -m http.server -d public 8000 &
//   tools/nefarious-dev/run.sh -d
//   node tools/browser-drive.mjs tools/scenarios/network-change.mjs --no-ws

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRC_PORT = process.env.SEANCE_IRC_PORT ?? "8067";
const NICK = `netch${Math.random().toString(36).slice(2, 6)}`;

export const url =
	`http://localhost:${PORT}/?host=127.0.0.1&port=${IRC_PORT}` +
	`&tls=false&nick=${NICK}&join=%23seance`;

const FAKES = `(() => {
	const heard = (window.__heard = {});
	window.seanceShell = {
		platform: "ios",
		call: () => Promise.reject({code: "unimplemented", message: "fake"}),
		listen: (plugin, event, cb) => (heard[plugin + "." + event] = cb),
	};
	const wire = (window.__wire = {dials: 0, probes: 0, pongs: 0, dead: null});
	const Orig = window.WebSocket;
	window.WebSocket = class extends Orig {
		constructor(...args) {
			super(...args);
			wire.dials++;
			wire.last = this;
			this.addEventListener("message", (e) => {
				const line = String(e.data);
				if (/ PONG .*probe/.test(line)) wire.pongs++;
				if (/ JOIN :?#seance( |$)/.test(line.trim())) this.joined = true;
			});
		}
		send(data) {
			if (data === "PING :probe") wire.probes++;
			// A socket left on the old network: what it is given goes nowhere.
			if (wire.dead !== this) super.send(data);
		}
	};
})();`;

const JOINED = `(() => { try {
	const net = document.getElementById("app").__vue_app__.config.globalProperties.$store.state.networks[0];
	return net.status.connected && net.channels.some((c) => c.name === "#seance" && c.state === 1);
} catch (e) { return false; } })()`;

export default async function run(page) {
	await page.addInitScript(FAKES);
	await page.goto(page.url, {waitForSelector: "#connect"});
	await page.click("#connect button[type=submit]");
	await page.waitFor(JOINED, {timeout: 30000, label: "joined #seance"});
	await page.sleep(1500); // past the pokes of the page's own arrival

	const wire = () =>
		page.evaluate(`(({dials, probes, pongs}) => ({dials, probes, pongs}))(window.__wire)`);
	const change = `window.__heard["App.networkChange"]({})`;

	const before = await wire();
	await page.evaluate(change);
	await page.sleep(5000);
	const kept = await wire();
	page.check("the open socket is asked for an answer", kept.probes === before.probes + 1);
	page.check("it answered", kept.pongs === before.pongs + 1);
	page.check("so it is kept", kept.dials === before.dials);

	await page.evaluate(`window.__wire.dead = window.__wire.last, ${change}`);
	await page.waitFor(`window.__wire.dials === ${kept.dials + 1}`, {
		timeout: 6000,
		label: "a silent socket is dialled again",
	});
	await page.waitFor(`window.__wire.last.joined && ${JOINED}`, {
		timeout: 15000,
		label: "back in #seance on the new socket",
	});
}
