// The yurt's room behind a private conversation, in a real browser
// (docs/projects/ps-yurt.md §5, the changes of 2026-11-27):
//
// - the clock pinned (a Date shim, in UTC) to days whose weather is known, the
//   room remounted at each by a theme round trip;
// - the stove stands whole in view (on a phone at its right edge), and at
//   night the fire overlay stands in its door;
// - the back window's peaks carry their caps exactly as the plains do (on in
//   January, off in July), pale on a snowy day;
// - in calm, the first cloud of every window drifts, at noon and at night, and no still cloud shows;
//   on a rain or a snow day a little falls in every window, and outdoors stays still;
// - screenshots of a winter and a summer noon, a snowy noon, a winter night, a calm noon and a calm night.
//
//   node tools/browser-drive.mjs tools/scenarios/ps-room.mjs
//   node tools/browser-drive.mjs tools/scenarios/ps-room.mjs --mobile --width=390 --height=844
//
// Serve a production build first (CLAUDE.md); SEANCE_PORT picks the port.
import {startTinyIrcd} from "./lib/tiny-ircd.mjs";

const PORT = process.env.SEANCE_PORT ?? "8000";
const IRCD_PORT = Number(process.env.IRCD_PORT ?? 9943);
const NICK = "seer";
const CHANNEL = "#plains";
const PEER = "bob";
export const url = `http://localhost:${PORT}/?host=127.0.0.1&port=${IRCD_PORT}&tls=false&nick=${NICK}&join=${encodeURIComponent(
	CHANNEL
)}`;

const STORE = `document.querySelector("[data-v-app]").__vue_app__.config.globalProperties.$store`;
const update = (name, value) =>
	`${STORE}.dispatch("settings/update", {name: ${JSON.stringify(name)}, value: ${JSON.stringify(
		value
	)}})`;

/** theme-ps.mjs's movable clock: `window.__setClock(ms)` puts the page at `ms`, running on. */
const CLOCK_SHIM = `(() => {
	const RealDate = Date;
	const realNow = RealDate.now.bind(RealDate);
	let offset = 0;
	function ShimDate(...a) {
		if (!new.target) return RealDate();
		return a.length ? new RealDate(...a) : new RealDate(realNow() + offset);
	}
	ShimDate.prototype = RealDate.prototype;
	ShimDate.now = () => realNow() + offset;
	ShimDate.UTC = RealDate.UTC;
	ShimDate.parse = RealDate.parse;
	window.Date = ShimDate;
	window.__setClock = (ms) => { offset = ms === null ? 0 : ms - realNow(); };
})()`;

/** Days whose weather the engine draws (UTC), as in ps-scenery.mjs. */
const AT = {
	winterNoon: "2027-01-10T12:30", // clear
	summerNoon: "2026-07-10T12:30", // clear
	snowNoon: "2027-01-05T12:30", // snow
	rainNoon: "2026-06-01T12:30", // rain
	winterNight: "2027-01-10T22:00", // clear
};

/** What the room shows now: the stove's box, the fire's, the window caps against the plains' level. */
const READ = `JSON.stringify((() => {
	const s = document.getElementById("theme-scene");
	const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return {l: b.left, r: b.right, t: b.top, b: b.bottom}; };
	const lum = (rgb) => {
		const [r, g, b] = (rgb.match(/[\\d.]+/g) || []).slice(0, 3).map((v) => {
			const c = Number(v) / 255;
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const caps = [...s.querySelectorAll(".ps-indoor .ps-m-snow")].map((g) => Number(getComputedStyle(g).opacity));
	const near = s.querySelector(".ps-indoor .ps-m-near");
	return {
		private: s.classList.contains("ps-private"),
		stove: box(s.querySelector(".ps-indoor svg.ps-yt .ps-yt-p-stove")),
		fire: box(s.querySelector(".ps-indoor .ps-ym-fire")),
		width: innerWidth,
		capsLevel: Number(getComputedStyle(s).getPropertyValue("--ps-peak-snow-op")),
		caps,
		nearLum: near ? lum(getComputedStyle(near).fill) : null,
		weather: document.querySelector("[data-weather]")?.dataset.weather,
	};
})())`;

export default async function run(page) {
	const ircd = startTinyIrcd({
		port: IRCD_PORT,
		caps: "server-time message-tags echo-message batch",
		onLine(line, ctx) {
			if (line.startsWith("JOIN ")) {
				ctx.send(`:${NICK}!${NICK}@t JOIN ${CHANNEL}`);
				ctx.send(`@msgid=q1 :${PEER}!b@t PRIVMSG ${NICK} :come inside, the stove is lit`);
				return true;
			}
			return line.startsWith("PRIVMSG ") || line.startsWith("TAGMSG ");
		},
	});
	let phone = false;
	const at = async (iso) => {
		await page.evaluate(`window.__setClock(Date.parse(${JSON.stringify(iso + ":00Z")}))`);
		await page.evaluate(update("theme", "coffee"));
		await page.sleep(300);
		await page.evaluate(update("theme", "ps"));
		await page.sleep(2500);
		return JSON.parse(await page.evaluate(READ));
	};
	const tag = (name) => `${name}${phone ? "-phone" : ""}`;

	try {
		await page.send("Emulation.setTimezoneOverride", {timezoneId: "Etc/UTC"});
		await page.addInitScript(CLOCK_SHIM);
		await page.goto(page.url, {waitForSelector: "#connect form"});
		phone = (await page.evaluate("innerWidth")) < 600;
		await page.evaluate(`document.querySelector("#connect form").requestSubmit()`);
		const item = `.channel-list-item[data-name="${PEER}"]`;
		await page.waitFor(`!!document.querySelector(${JSON.stringify(item)})`, {
			label: "the query",
		});
		await page.evaluate(`document.querySelector(${JSON.stringify(item)}).click()`);
		if (phone)
			await page.evaluate(
				`document.querySelector("#viewport")?.classList.remove("menu-open")`
			);
		await page.evaluate(update("theme", "ps"));
		await page.evaluate(update("psAnimation", "auto"));

		const winter = await at(AT.winterNoon);
		page.check(
			`a private conversation shows the room, the stove whole in view (${JSON.stringify(
				winter.stove
			)} in ${winter.width})`,
			winter.private && winter.stove && winter.stove.l >= 0 && winter.stove.r <= winter.width
		);
		page.check(
			`a clear January noon: the back window's peaks carry the plains' caps (${
				winter.capsLevel
			}; ${JSON.stringify(winter.caps)})`,
			winter.capsLevel > 0.9 &&
				winter.caps.length === 3 &&
				winter.caps.every((o) => Math.abs(o - winter.capsLevel) < 0.01)
		);
		await page.screenshot(tag("room-winter-noon"));

		const summer = await at(AT.summerNoon);
		page.check(
			`a clear July noon: no caps on the window's peaks (${
				summer.capsLevel
			}; ${JSON.stringify(summer.caps)})`,
			summer.capsLevel === 0 && summer.caps.every((o) => o === 0)
		);
		await page.screenshot(tag("room-summer-noon"));

		const snow = await at(AT.snowNoon);
		page.check(
			`a snowy noon: the window's near range pale under the snow, as outside (${snow.nearLum})`,
			snow.weather === "snow" && snow.nearLum > 0.45
		);
		await page.screenshot(tag("room-snow-noon"));

		const night = await at(AT.winterNight);
		const fx = night.fire && (night.fire.l + night.fire.r) / 2;
		page.check(
			`a winter night: the fire stands in the stove's door (fire centre ${fx?.toFixed(
				1
			)}, stove ${JSON.stringify(night.stove)})`,
			night.fire && night.stove && fx > night.stove.l && fx < night.stove.r
		);
		await page.screenshot(tag("room-winter-night"));

		// Calm (2026-12-01: "the clouds are only moving in one of the windows inside. not all"): every
		// window's first cloud drifts, day and night, beside the stove's fire too, and no window shows a
		// still cloud beside it.
		await page.evaluate(update("psAnimation", "calm"));
		const CALM_CLOUDS = `JSON.stringify((() => {
				const shown = (el) => getComputedStyle(el).display !== "none";
				const windows = [...document.querySelectorAll(".ps-ym-pane")].filter((p) => p.querySelector(".ps-ym-cloud"));
				return {
					calm: document.getElementById("theme-scene").classList.contains("psng-calm"),
					windows: windows.map((p) => {
						const clouds = [...p.querySelectorAll(".ps-ym-cloud")];
						return [
							p.dataset.pane,
							clouds.filter(shown).length,
							clouds.filter((el) => shown(el) && el.getAnimations().some((a) => a.playState === "running")).length,
						];
					}),
					still: [...document.querySelectorAll(".ps-yt-still-clouds")].filter(shown).length,
				};
			})())`;
		const everyWindowDrifts = (c) =>
			c.calm &&
			c.windows.length >= 3 &&
			c.windows.every(([, shown, moving]) => shown === 1 && moving === 1) &&
			c.still === 0;
		await at(AT.summerNoon);
		const calm = JSON.parse(await page.evaluate(CALM_CLOUDS));
		page.check(
			`calm at noon: one cloud drifts in every window, no still cloud beside it (${JSON.stringify(
				calm
			)})`,
			everyWindowDrifts(calm)
		);
		await page.screenshot(tag("room-calm-noon"));
		await at(AT.winterNight);
		const calmNight = JSON.parse(await page.evaluate(CALM_CLOUDS));
		page.check(
			`calm at night, the stove lit: one cloud drifts in every window too (${JSON.stringify(
				calmNight
			)})`,
			everyWindowDrifts(calmNight)
		);
		await page.screenshot(tag("room-calm-night"));

		// Calm on a wet day (2026-12-01: "let rain and snow fall in the windows in calm"): in every window a
		// little falls, one rain sheet or twelve flakes at most, the still drawing gone; outdoors stays still.
		const CALM_WET = `JSON.stringify((() => {
				const shown = (el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
				const running = (el) => el.getAnimations().some((a) => a.playState === "running");
				// Every window and the crown (2026-12-02: the crown has the day's weather too).
				const windows = [...document.querySelectorAll(".ps-ym-pane")];
				return {
					calm: document.getElementById("theme-scene").classList.contains("psng-calm"),
					windows: windows.map((p) => {
						const falling = [...p.querySelectorAll(".psng-rain-tile, .ps-snow i")];
						return [p.dataset.pane, p.querySelectorAll(".psng-rain-sheet").length ? [...p.querySelectorAll(".psng-rain-sheet")].filter(shown).length : -1, falling.filter((el) => shown(el) && running(el)).length];
					}),
					still: [...document.querySelectorAll(".ps-yt-still-weather")].filter(shown).length,
					outdoors: [...document.querySelectorAll("#theme-scene .ps-rain, #theme-scene .ps-snow")].filter((el) => !el.closest(".ps-ym-pane") && getComputedStyle(el).display !== "none").length,
				};
			})())`;
		for (const [name, iso, max] of [
			["rain", AT.rainNoon, 2],
			["snow", AT.snowNoon, 12],
		]) {
			await at(iso);
			const wet = JSON.parse(await page.evaluate(CALM_WET));
			page.check(
				`calm on a ${name} day: a little falls in every window (at most ${max}), no still ${name} beside it, still outdoors (${JSON.stringify(
					wet
				)})`,
				wet.calm &&
					wet.windows.length >= 4 &&
					wet.windows.every(
						([, sheets, n]) => n > 0 && n <= max && (sheets === -1 || sheets === 1)
					) &&
					wet.still === 0 &&
					wet.outdoors === 0
			);
			await page.screenshot(tag(`room-calm-${name}`));
		}

		page.check(
			`no console errors (${JSON.stringify(page.consoleErrors)})`,
			page.consoleErrors.length === 0
		);
	} finally {
		// Closing the stand-in ircd sends the page reconnecting; that refused dial is ours, not a defect.
		page.expectWsErrors = true;
		await ircd.close();
	}
}
