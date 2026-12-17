// The themes this build ships, one entry each (docs/resources/themes.md §
// The theme registry): everything the app knows about a theme apart from its
// stylesheet, client/themes/<name>.css. The Settings list and the browser
// chrome colour (configuration.ts), the looks (helpers/messageLayout.ts)
// and the scenes (themeScene.ts) all read it, and test/tests/themeRegistry.ts
// holds it to client/themes/*.css both ways. Adding a theme is its CSS file
// and its entry here (and a line in helpers/themePairs.json, which the
// early loader needs as a file of its own, if it is half of a light/dark pair).
//
// Data only, free of the store and the DOM, so mocha loads it. A scene is a loader, so its code stays a
// chunk of its own, fetched only when that theme is applied.

import type {SceneLoader} from "./themeScene";

export interface ThemeManifest {
	/** The stylesheet's name, client/themes/<name>.css, and the stored setting's value. */
	readonly name: string;
	/** What Settings → Appearance calls it. */
	readonly displayName: string;
	/** The browser chrome colour (`<meta name="theme-color">`), or null to
	 * leave it to the deploy (config.json's themeColor, else the build's). */
	readonly themeColor: string | null;
	/**
	 * Whether it offers the reader the choice of look (helpers/messageLayout.ts):
	 * Classic, Messenger or Workspace. Absent, no look is applied: the theme
	 * draws its own rows (Classic, or ps's own).
	 */
	readonly looks?: true;
	/** Page elements of its own (themeScene.ts), mounted while it is applied. */
	readonly scene?: SceneLoader;
	/**
	 * Its chat's colours for the picture Settings → Appearance draws of it:
	 * the background, the words and the accent, as the theme computes them
	 * (--window-bg-color, --body-color, --button-color, or the link colour
	 * where the button's is TheLounge's green).
	 */
	readonly swatch: ThemeSwatch;
}

export interface ThemeSwatch {
	readonly bg: string;
	readonly fg: string;
	readonly accent: string;
}

/** Every theme, in the order Settings lists them. */
export const THEMES: readonly ThemeManifest[] = [
	// The four handoff themes (Ink & Amber, Cobalt Frost) carry their
	// titlebar tone as the browser chrome colour.
	{
		name: "coffee",
		displayName: "Coffee",
		themeColor: "#1a1816",
		looks: true,
		swatch: {bg: "#1c1a18", fg: "#ece6dc", accent: "#e0a340"},
	},
	{
		name: "creama",
		displayName: "Creama",
		themeColor: "#efe9de",
		looks: true,
		swatch: {bg: "#fdfbf7", fg: "#2a2521", accent: "#9d6514"},
	},
	{
		name: "cobalt",
		displayName: "Cobalt",
		themeColor: "#101720",
		looks: true,
		swatch: {bg: "#0f151d", fg: "#e2eaf4", accent: "#63b3ff"},
	},
	{
		name: "frost",
		displayName: "Frost",
		themeColor: "#eef2f7",
		looks: true,
		swatch: {bg: "#f8fafc", fg: "#16202c", accent: "#2166e0"},
	},
	{
		name: "molokai",
		displayName: "Molokai",
		themeColor: "#1b1d1e",
		looks: true,
		swatch: {bg: "#1b1d1e", fg: "#f8f8f2", accent: "#ff3d80"},
	},
	{
		name: "princess",
		displayName: "Princess",
		themeColor: "#f2f7fc",
		looks: true,
		swatch: {bg: "#ffffff", fg: "#333333", accent: "#1b69ed"},
	},
	{
		name: "princess_",
		displayName: "Princess_",
		themeColor: "#000000",
		looks: true,
		swatch: {bg: "#000000", fg: "#d8d8d8", accent: "#2993ff"},
	},
	{
		name: "keeki",
		displayName: "Keeki",
		themeColor: "#22143a",
		looks: true,
		swatch: {bg: "#1a1022", fg: "#f6ecf4", accent: "#e9b6a6"},
	},
	{
		name: "keekiblush",
		displayName: "Keeki Blush",
		themeColor: "#f1d6e4",
		looks: true,
		swatch: {bg: "#f6e1ec", fg: "#2e1a33", accent: "#962a5e"},
	},
	// The period themes keep the look of the client they copy: no choice of look.
	{
		name: "sandrof",
		displayName: "Sandrof",
		themeColor: "#020402",
		swatch: {bg: "#050905", fg: "#33ff66", accent: "#66ff99"},
	},
	{
		name: "oikarinen",
		displayName: "Oikarinen",
		themeColor: "#040301",
		swatch: {bg: "#090604", fg: "#ffb000", accent: "#ffc84d"},
	},
	{
		name: "bourbaki",
		displayName: "Bourbaki",
		themeColor: "#000000",
		swatch: {bg: "#000000", fg: "#ffffff", accent: "#ffff55"},
	},
	{
		name: "gates",
		displayName: "Gates",
		themeColor: "#0000aa",
		swatch: {bg: "#0000aa", fg: "#ffffff", accent: "#ffff55"},
	},
	{
		name: "mardam",
		displayName: "Mardam",
		themeColor: "#d4d0c8",
		swatch: {bg: "#ffffff", fg: "#000000", accent: "#0000cc"},
	},
	{
		name: "zelenzy",
		displayName: "Zelenzy",
		themeColor: "#ece9d8",
		swatch: {bg: "#000000", fg: "#33ff33", accent: "#66ff99"},
	},
	{
		name: "panasync",
		displayName: "Panasync",
		themeColor: "#000000",
		swatch: {bg: "#000000", fg: "#c0c0c0", accent: "#55ffff"},
	},
	// TheLounge's originals, kept as they were: no colour of their own, no choice of look.
	{
		name: "day",
		displayName: "Day",
		themeColor: null,
		swatch: {bg: "#ffffff", fg: "#222222", accent: "#50a656"},
	},
	{
		name: "morning",
		displayName: "Morning",
		themeColor: null,
		swatch: {bg: "#303e4a", fg: "#f3f3f3", accent: "#77abd9"},
	},
	// Its colour is the daylight fallback's canvas until the scene writes the
	// sky's (themes.md § The ps theme).
	{
		name: "ps",
		displayName: "ps",
		themeColor: "#3f8fe6",
		scene: () => import("./scenes/psng/scene"),
		swatch: {bg: "#121827", fg: "#e9eef7", accent: "#feae8a"},
	},
	// Light or dark with the system on its own (one file, no pair), and the
	// Mac app's default (boot.ts). Named "System" for what it is anywhere:
	// the system's font and accent, light or dark with it.
	{
		name: "macos",
		displayName: "System",
		themeColor: null,
		looks: true,
		swatch: {bg: "#ffffff", fg: "#1d1d1f", accent: "#0068da"},
	},
];
