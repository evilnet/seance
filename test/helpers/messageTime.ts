import {expect} from "chai";
import {
	clockTime,
	dayLabel,
	datedTime,
	recentTime,
	shortDay,
} from "../../client/js/helpers/messageTime";

/** Noon, `daysAgo` days back. */
function noon(daysAgo = 0, seconds = 0): Date {
	const now = new Date();
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 12, 0, seconds);
}

describe("helpers/messageTime.ts", function () {
	it("names today and yesterday, and the date before that", function () {
		expect(dayLabel(noon())).to.equal("Today");
		expect(dayLabel(noon(1))).to.equal("Yesterday");

		const older = noon(9);
		expect(dayLabel(older)).to.equal(shortDay(older));
	});

	it("gives a recent time its clock, and an older one its day", function () {
		const settings = {use12hClock: false, showSeconds: false};
		expect(recentTime(noon(), settings)).to.equal("12:00");
		expect(recentTime(noon(1), settings)).to.equal("Yesterday 12:00");

		const older = noon(9);
		expect(recentTime(older, settings)).to.equal(shortDay(older));
	});

	it("gives the year only when it is not this one", function () {
		// Intl's, in the interface language (i18n/dates.ts): en here.
		const lastYear = new Date(new Date().getFullYear() - 1, 10, 2);
		expect(shortDay(lastYear)).to.equal(`Nov 2, ${lastYear.getFullYear()}`);

		const thisYear = new Date(new Date().getFullYear(), 10, 2);
		expect(shortDay(thisYear)).to.equal("Nov 2");
	});

	it("follows the clock settings", function () {
		const time = new Date(2026, 10, 4, 21, 58, 7);
		const clock = (use12hClock: boolean, showSeconds: boolean) =>
			clockTime(time, {use12hClock, showSeconds});

		expect(clock(false, false)).to.equal("21:58");
		expect(clock(false, true)).to.equal("21:58:07");
		// Intl's 12-hour clock, which writes a (narrow) space before the PM.
		expect(clock(true, false)).to.match(/^9:58\sPM$/);
		expect(clock(true, true)).to.match(/^9:58:07\sPM$/);
	});

	it("gives a search hit its day beside its clock", function () {
		const settings = {use12hClock: false, showSeconds: false};
		const at = (days: number) => datedTime(noon(days), settings);

		expect(at(0)).to.equal("Today 12:00");
		expect(at(1)).to.equal("Yesterday 12:00");
		// A server clock ahead of this device's still reads as today.
		expect(at(-1)).to.equal("Today 12:00");

		const weekday = noon(3).toLocaleDateString("en", {weekday: "short"});
		expect(at(3)).to.equal(`${weekday}, 12:00`);

		const older = noon(9);
		expect(at(9)).to.equal(`${shortDay(older)}, 12:00`);
	});

	it("keeps the clock settings beside the day", function () {
		expect(datedTime(noon(0, 5), {use12hClock: true, showSeconds: true})).to.match(
			/^Today 12:00:05\sPM$/
		);
	});
});
