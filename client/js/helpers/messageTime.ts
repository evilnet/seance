// How a message's time reads: on its clock in the chat, and with its day
// where no date marker shows it (the search results, the inbox). Intl's,
// in the interface language (client/js/i18n/dates.ts); only the words
// around it ("Today", "Yesterday {time}") are catalog keys.

import {startOfDay} from "./days";
import {t} from "../i18n/core";
import {formatShortDay, formatTime, formatWeekday} from "../i18n/dates";

type ClockSettings = {use12hClock: boolean; showSeconds: boolean};

const ms = (value: string | Date) => new Date(value).getTime();

/** The year only when it is not this one. */
export function shortDay(value: string | Date): string {
	return formatShortDay(ms(value), new Date(value).getFullYear() !== new Date().getFullYear());
}

const daysAgo = (time: string | Date) =>
	Math.round((startOfDay(Date.now()).getTime() - startOfDay(time).getTime()) / 86400000);

export function dayLabel(time: string | Date): string {
	const days = daysAgo(time);

	if (days === 0) {
		return t("dates.today");
	}

	return days === 1 ? t("dates.yesterday") : shortDay(time);
}

/** In the clock the settings ask for. */
export function clockTime(time: string | Date, settings: ClockSettings): string {
	return formatTime(ms(time), settings.showSeconds, settings.use12hClock);
}

/** The clock today, "Yesterday" and the clock, and before that the day alone. */
export function recentTime(time: string | Date, settings: ClockSettings): string {
	const days = daysAgo(time);

	if (days === 0) {
		return clockTime(time, settings);
	}

	return days === 1 ? t("dates.yesterdayAt", {time: clockTime(time, settings)}) : shortDay(time);
}

/** A search hit's day and clock together: "Today 14:47", "Yesterday 22:08",
 * the weekday within the last week ("Tue, 09:41"), then the date ("Oct 19,
 * 18:02", with the year when it is not this one). A time past this device's
 * midnight (a server clock that runs ahead) is still today. */
export function datedTime(time: string | Date, settings: ClockSettings): string {
	const days = daysAgo(time);
	const clock = clockTime(time, settings);

	if (days <= 0) {
		return t("dates.todayAt", {time: clock});
	}

	if (days === 1) {
		return t("dates.yesterdayAt", {time: clock});
	}

	const day = days < 7 ? formatWeekday(ms(time)) : shortDay(time);
	return t("search.window.dayAndTime", {day, time: clock});
}
