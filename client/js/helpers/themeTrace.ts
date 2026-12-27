// The last few changes of theme on this origin, and where each came from:
// for a "came up in the wrong theme" report, which no one has reproduced
// (a tester's Android app showed Keeki once after an update, and a relaunch
// put Coffee back). Read in Settings → Notifications → Diagnostics, whose
// report can be copied.
//
// Raw localStorage on purpose: the app's wrapper (localStorage.ts) wakes
// settings sync on every write, and this must not change what it records.

import {BUILD} from "../build";

const KEY = "thelounge.diag.theme";
const KEEP = 20;

interface ThemeTraceEntry {
	at: string;
	build: string;
	path: string;
	source: string;
	from: unknown;
	to: unknown;
	stack?: string;
}

function read(): ThemeTraceEntry[] {
	try {
		const list: unknown = JSON.parse(window.localStorage.getItem(KEY) || "[]");
		return Array.isArray(list) ? (list as ThemeTraceEntry[]) : [];
	} catch {
		return [];
	}
}

/** Notes a change of the theme setting (`update`, `other-tab`) or of the
 * theme put on screen (`shown`). */
export function noteTheme(source: string, from: unknown, to: unknown): void {
	try {
		const list = read();
		list.push({
			at: new Date().toISOString(),
			build: BUILD,
			path: window.location.pathname,
			source,
			from,
			to,
			stack: new Error().stack?.split("\n").slice(2, 8).join(" | "),
		});
		window.localStorage.setItem(KEY, JSON.stringify(list.slice(-KEEP)));
	} catch {
		// Diagnostics only: never in the way.
	}
}

/** The record as text, newest last, for the diagnostics report. */
export function themeTraceText(): string {
	const list = read();

	if (list.length === 0) {
		return "Theme changes: none recorded";
	}

	return [
		"Theme changes (newest last):",
		...list.map(
			(e) =>
				`${e.at} ${e.build} ${e.path} ${e.source}: ${String(e.from)} -> ${String(e.to)}` +
				(e.stack ? `\n    ${e.stack}` : "")
		),
	].join("\n");
}
