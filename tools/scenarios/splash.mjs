// The loading splash: a normal start shows the logo and no words, from the
// first script to the end of boot (the JavaScript-required notice used to
// come back once the app had started), and a script error still says so.
//
//   NODE_ENV=production pnpm build && python3 -m http.server -d public 8000 &
//   node tools/browser-drive.mjs tools/scenarios/splash.mjs --no-ws

const BASE = process.env.SEANCE_HTTP ?? "http://localhost:8000/";

export const url = BASE;

export default async function run(page) {
	// Every text the splash message holds, and whether any of the splash's
	// words could be seen, up to the moment boot removes it.
	await page.addInitScript(`
		window.__splash = {said: [], seen: [], removed: false};
		new MutationObserver(() => {
			const splash = document.getElementById("loading");
			if (!splash) {
				window.__splash.removed ||= window.__splash.said.length > 0;
				return;
			}
			const text = document.getElementById("loading-page-message").textContent;
			if (text && !window.__splash.said.includes(text)) window.__splash.said.push(text);
			for (const el of splash.querySelectorAll("p, button")) {
				if (el.getClientRects().length && el.offsetWidth > 1) window.__splash.seen.push(el.textContent.trim());
			}
		}).observe(document, {childList: true, subtree: true, characterData: true});
	`);
	await page.goto(page.url, {waitForSelector: "#connect"});
	await page.waitFor("window.__splash.removed", {label: "the splash is removed"});

	const {said, seen} = await page.evaluate("window.__splash");
	page.check(
		`the message only ever said the app is loading (${said.join(" | ")})`,
		said.length === 1 && said[0] === "Loading the app…"
	);
	page.check(`no words were on screen (${seen.join(" | ")})`, seen.length === 0);

	// An error before the app is up.
	await page.addInitScript(`
		new MutationObserver((_, observer) => {
			if (!window.g_TheLoungeRemoveLoading) return;
			observer.disconnect();
			window.g_TheLoungeRemoveLoading = undefined;
			window.dispatchEvent(new ErrorEvent("error", {message: "first failure"}));
			window.dispatchEvent(new ErrorEvent("error", {message: "second failure"}));
		}).observe(document, {childList: true, subtree: true, attributes: true});
	`);
	await page.goto(page.url, {waitForSelector: "#loading[data-state=failed]"});
	await page.sleep(1500);
	page.check(
		"an error is readable, and the app's start does not overwrite it",
		await page.evaluate(`(() => {
			const message = document.getElementById("loading-page-message");
			return message.offsetWidth > 1 && message.textContent.startsWith("An error has occurred");
		})()`)
	);
	page.check(
		"several errors share one details box",
		await page.evaluate(`(() => {
			const boxes = document.querySelectorAll("#loading details");
			boxes[0].open = true;
			return boxes.length === 1 &&
				boxes[0].querySelector("pre").textContent === "first failure\\nsecond failure";
		})()`)
	);
	await page.screenshot("splash-error");
}
