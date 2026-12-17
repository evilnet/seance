// Settings → Appearance's Time format: one choice over the two stored
// switches it stands for, `use12hClock` and `showSeconds`, which stay the
// stored and synced settings: a device on an older build reads the same
// keys. Vue-free: test/helpers/timeFormat.ts.

export const TIME_FORMATS = ["24h", "12h", "24h-seconds", "12h-seconds"] as const;

export type TimeFormat = (typeof TIME_FORMATS)[number];

/** The two switches a format writes. */
export function clockOf(format: TimeFormat): {use12hClock: boolean; showSeconds: boolean} {
	return {use12hClock: format.startsWith("12h"), showSeconds: format.endsWith("-seconds")};
}

/** The format the two switches make. */
export function timeFormatOf(use12hClock: boolean, showSeconds: boolean): TimeFormat {
	return `${use12hClock ? "12h" : "24h"}${showSeconds ? "-seconds" : ""}` as TimeFormat;
}
