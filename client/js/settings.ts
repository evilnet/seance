import {readonly, ref} from "vue";
import type {TypedStore} from "./store";
import {mirrorPushPrefs} from "./push-prefs";
import {activate} from "./i18n";
import {setHour12Source} from "./i18n/dates";
import {normalizeFontSize} from "./helpers/fontSize";
import {normalizeOwnMessageStyle} from "./helpers/ownMessages";
import {normalizePsWords} from "./helpers/psWords";
import {messageLayoutFor, type MessageLayout} from "./helpers/messageLayout";
import {prefersTwelveHourClock} from "./helpers/hourCycle";
import storage from "./localStorage";
import {normalizeSceneMotion, themeScene} from "./themeScene";
import {setConversationsEnabled} from "./irc/conversationStore";
import {setClosedQueriesKept} from "./irc/closedQueries";
import {forgetPrivateTerms, loadAll} from "./translate/channelStore";
import {setKeepAlive} from "./helpers/keepAlive";
import {effectiveTheme, heldHalf, pairMedia, themePartner} from "./helpers/themeAppearance";
import {themeHref, themeNameOf} from "./helpers/themeHref";
import {noteTheme} from "./helpers/themeTrace";
import {currentPlatform, PLATFORM_DEFAULTS} from "./helpers/platformDefaults";
import {setMatchSystemTextSize} from "./helpers/systemTextSize";
import {setScriptingEnabled} from "./irc/scripting/enabled";

const defaultSettingConfig = {
	apply() {},
	default: null,
	/**
	 * Whether the setting follows the account to the user's other devices
	 * (settings sync, sync/entries.ts; which do and why:
	 * docs/projects/settings-sync.md § The settings). Only a value the user
	 * chose roams; one still at its default stays each device's own.
	 */
	sync: false,
};

const buildThemeColor =
	document.querySelector('meta[name="theme-color"]')?.getAttribute("content") || "";

const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");

const shownLayout = ref<MessageLayout | null>(null);

/** The look on screen (`data-message-layout`, null where it is left off),
 * for a component that draws something only in one look: Messenger's
 * session times (MessageList.vue). */
export const messageLayoutShown = readonly(shownLayout);

/** Reflect the look the reader chose onto <html>, for the theme on screen:
 * left off where that theme offers no choice (helpers/messageLayout.ts;
 * the looks are style.css's). */
function applyMessageLayout(store: TypedStore, theme: string): void {
	const layout = messageLayoutFor(store.state.settings.messageLayout, theme);
	shownLayout.value = layout;

	const root = document.documentElement;

	if (layout) {
		root.dataset.messageLayout = layout;
	} else {
		delete root.dataset.messageLayout;
	}
}

/** The theme on screen: the chosen one, or its light/dark partner. */
function shownTheme(store: TypedStore): string {
	return effectiveTheme(
		store.state.settings.theme ?? "",
		store.state.settings.matchSystemAppearance,
		darkScheme.matches
	);
}

/** The theme loadTheme last applied, theme-color included. */
let appliedTheme: string | null = null;

/** Load the theme the settings ask for: the chosen one, or its light/dark
 * partner when following the system (helpers/themeAppearance.ts). */
function loadTheme(store: TypedStore): void {
	const chosen = store.state.settings.theme;

	if (!chosen) {
		return;
	}

	const value = shownTheme(store);

	// A theme's own scene, if it has one (client/js/themeScene.ts).
	void themeScene.setTheme(value);

	const themeEl = document.getElementById("theme");

	if (!(themeEl instanceof HTMLLinkElement)) {
		throw new Error("theme element is not a link");
	}

	const hrefAttr = themeEl.attributes.getNamedItem("href");

	if (!hrefAttr) {
		throw new Error("theme is missing href attribute");
	}

	// What the early loader (loading-error-handlers.js) linked, the first
	// time through: recorded when it is neither the chosen theme nor its
	// partner, the one case where the screen and the setting disagree.
	if (appliedTheme === null) {
		const early = themeNameOf(hrefAttr.value);

		if (early && early !== chosen && early !== themePartner(chosen)) {
			noteTheme("early-loader", early, chosen);
		}
	}

	// Following the system with a paired theme, both halves are linked, each
	// under its own media query, and #theme keeps whichever it holds
	// (heldHalf): the browser switches between them in the frame the mode
	// changes, with nothing to load. Otherwise #theme alone, for all media.
	const partner = store.state.settings.matchSystemAppearance ? themePartner(value) : null;
	let linked = value;

	if (partner) {
		linked = heldHalf(themeNameOf(hrefAttr.value), value, partner);
		const other = linked === value ? partner : value;
		const found = document.getElementById("theme-partner");
		const partnerEl = found instanceof HTMLLinkElement ? found : document.createElement("link");

		if (partnerEl !== found) {
			partnerEl.id = "theme-partner";
			partnerEl.rel = "stylesheet";
			themeEl.after(partnerEl);
		}

		themeEl.media = pairMedia(linked) ?? "";

		if (partnerEl.getAttribute("href") !== themeHref(other)) {
			partnerEl.setAttribute("href", themeHref(other));
		}

		partnerEl.media = pairMedia(other) ?? "";
	} else {
		themeEl.removeAttribute("media");
		document.getElementById("theme-partner")?.remove();
	}

	const themeUrl = themeHref(linked);

	// Nothing to do when the theme on screen is already this one: applyAll,
	// the matchSystemAppearance toggle and a mode change that leaves an
	// unpaired theme alone all land here, and rewriting theme-color each time
	// would fight anything that sets it live. The early loader
	// (loading-error-handlers.js) has usually set the href already, so the
	// first call is measured against what this function last applied, not
	// the href: the browser chrome's colour is still this function's to set.
	if (value === appliedTheme && hrefAttr.value === themeUrl) {
		applyMessageLayout(store, value);
		return;
	}

	if (hrefAttr.value !== themeUrl) {
		// The layout follows the stylesheet in: set before it loads, ps's
		// shape would show with the paint already left to a ps.css not there
		// yet. Read again on load, in case the theme changed meanwhile.
		themeEl.addEventListener("load", () => applyMessageLayout(store, shownTheme(store)), {
			once: true,
		});
		hrefAttr.value = themeUrl;
	} else {
		applyMessageLayout(store, value);
	}

	if (!store.state.serverConfiguration) {
		return;
	}

	const newTheme = store.state.serverConfiguration?.themes.filter(
		(theme) => theme.name === value
	)[0];

	const metaSelector = document.querySelector('meta[name="theme-color"]');

	if (!(metaSelector instanceof HTMLMetaElement)) {
		throw new Error("theme meta element is not a meta element");
	}

	// A theme without a colour of its own (day, morning) hands the
	// browser chrome back to the deploy: config.json's themeColor, else
	// the colour the build put in the tag.
	metaSelector.content =
		newTheme?.themeColor || store.state.branding.themeColor || buildThemeColor;
	appliedTheme = value;
}

let followingScheme = false;

/** Swap the theme live when the system's light/dark mode changes. */
function followScheme(store: TypedStore): void {
	if (followingScheme) {
		return;
	}

	followingScheme = true;
	darkScheme.addEventListener("change", () => loadTheme(store));
}

const defaultConfig = {
	autocomplete: {
		sync: true,
		default: true,
	},
	nickPostfix: {
		sync: true,
		default: "",
	},
	coloredNicks: {
		sync: true,
		default: true,
	},
	highlightMessages: {
		sync: true,
		default: true,
	},
	highlights: {
		sync: true,
		default: "",
	},
	highlightExceptions: {
		sync: true,
		default: "",
	},
	// Android shell only (Settings → General → Background connection): the
	// foreground service that keeps the connections through Doze. applyAll
	// re-applies it at every launch — quietly, the permission prompt is the
	// toggle's.
	keepConnected: {
		default: false,
		apply(store: TypedStore, value: boolean, auto?: boolean) {
			void setKeepAlive(value, auto === true);
		},
	},
	// Display language: "auto" (follow the browser) or a locale tag from
	// client/js/i18n/available.ts (generated). apply() resolves, lazy-loads
	// the catalog, sets <html lang>/<html dir> and mirrors the tag to the
	// push worker. Nothing renders before boot's applyAll, and the pre-paint
	// script in index.html covers the direction before that. It is also
	// translation's reading target: one language everywhere (the Settings →
	// Translation select and the dev sidebar globe both write this), which
	// reader.ts `readingLanguage()` reads through `userLanguageRef`.
	locale: {
		sync: true,
		default: "auto",
		apply(store: TypedStore, value: string) {
			void activate(value);
		},
	},
	markdown: {
		sync: true,
		default: true,
		// Mirrored to the service worker (it cannot read localStorage) so a
		// push notification strips Markdown exactly when the page renders it;
		// applyAll runs this at boot too.
		apply(store: TypedStore, value: boolean) {
			void mirrorPushPrefs({markdown: value});
		},
	},
	motd: {
		sync: true,
		default: true,
	},
	notification: {
		default: true,
	},
	notifyAllMessages: {
		sync: true,
		default: false,
	},
	showSeconds: {
		sync: true,
		default: false,
	},
	// Whichever clock the browser's locale writes times in, until the reader
	// says otherwise: en-US opens on "3:04 PM", de-DE on "15:04". Asked once,
	// at load; a stored setting is assigned over it (store-settings.ts).
	use12hClock: {
		sync: true,
		default: prefersTwelveHourClock(),
		// Every timestamp that names no clock (tooltips, ban lists, whois, the
		// oper cards) reads this one through the getter, reactively.
		apply(store: TypedStore) {
			setHour12Source(() => !!store.state.settings.use12hClock);
		},
	},
	statusMessages: {
		sync: true,
		default: "condensed",
	},
	/** A server's push identity (VAPID key) changed: ask | trust | ignore
	 * (client/js/webpush.ts, helpers/pushKeys.ts keyChangePolicy). */
	pushKeyChange: {
		sync: true,
		default: "ask",
	},
	/**
	 * Translate messages on this device (Settings → Translation). Off by
	 * default, for new and existing users alike: translation runs only where
	 * the deploy allows it (config.json `translation.enabled`) and this is on
	 * (translate/switch.ts `translationAllowed`). While off nothing of it
	 * exists — no service, no device probe, no worker, no button — and the
	 * per-channel choices, downloaded models and consents are kept for when
	 * it comes back on. translate/index.ts watches it; nothing to apply here.
	 */
	translationEnabled: {
		default: false,
	},
	/**
	 * The language messages are translated into (Settings → Language,
	 * "Translate into"): any supported language code, or "" -- "Same as the
	 * interface", the default -- for the interface's own (translate/reader.ts
	 * `readingLanguage`). A new key: the retired `translateTo` was moved
	 * into `locale` and deleted (`migrateReadingToLocale`).
	 */
	translateInto: {
		sync: true,
		default: "",
	},
	/**
	 * Languages the user reads besides that one (Settings → Language, "I
	 * also read"): a line detected in one of them is left as it is
	 * (translate/detect.ts `detectionSkip`). Supported codes; empty by default.
	 */
	translateAlsoRead: {
		sync: true,
		default: [] as string[],
	},
	/** auto | formal | casual, one line of the prompt. */
	translateFormality: {
		sync: true,
		default: "auto",
	},
	/** Let the router pick the GPU model / the CPU models. */
	translateLlm: {
		default: true,
	},
	translateCpu: {
		default: true,
	},
	/** NLLB-200 (translate/models.ts). Off until the
	 * user switches it on, for new and existing users alike: its licence is
	 * CC-BY-NC-4.0 (non-commercial use only), so a stored settings object
	 * that never chose (one saved before the setting existed) reads as off.
	 * The OPUS-MT pairs and the language model serve without it. */
	translateNllb: {
		default: false,
	},
	/** The device's own translator first where there is one: Apple's
	 * Translation framework in the iOS shell (translate/engines/apple.ts),
	 * for a pair whose language pack is installed. */
	translateSystem: {
		default: true,
	},
	/** Settings → Advanced's "Prefer": auto | llm | small (translate/router.ts
	 * `EnginePreference`). Automatic takes the cheapest model that measured
	 * well enough, and the language model where it measured ahead once it is
	 * downloaded; the other two put the language model first or last, every
	 * other model kept as a fallback. */
	translatePrefer: {
		default: "auto",
	},
	/** Which device each model runs on: auto | gpu | cpu (translate/models.ts `DeviceChoices`). */
	translateLlmDevice: {
		default: "auto",
	},
	translateOpusDevice: {
		default: "auto",
	},
	translateNllbDevice: {
		default: "auto",
	},
	/** Which GPU model (translate/models.ts LLM_CHOICES, or the deploy's own) the
	 * LLM candidate runs. "" until the user picks one, and a stored id that is no
	 * longer a choice counts as unset: both resolve at read time (models.ts
	 * `llmChoice`) to the deploy's own model, else — on a gpu-tier device — the
	 * one its memory fits (`defaultLlmForAdapter`), else the catalog's default.
	 * Nothing writes a resolved id back here, so a later deploy default, and a
	 * device the probe has since measured, both still reach users who never
	 * chose. */
	translateLlmModel: {
		default: "",
	},
	// UI scale: the root font size everything in style.css is sized off in
	// rem. The scale and its normalization live in helpers/fontSize.ts; the
	// values live in style.css, keyed off <html data-font-size="...">, so
	// themes and the custom stylesheet can override them.
	fontSize: {
		default: "medium",
		apply(store: TypedStore, value: string) {
			document.documentElement.dataset.fontSize = normalizeFontSize(value);
		},
	},
	// In the native shells the system's text size (iOS Text Size, Android's
	// Font size) stands in for the step above, live; off, the step applies as
	// on the web (helpers/systemTextSize.ts). On by default there: Apple's and
	// Google's guidelines both ask an app to follow the system's size.
	matchSystemTextSize: {
		default: PLATFORM_DEFAULTS.matchSystemTextSize(currentPlatform()),
		apply(store: TypedStore, value: boolean) {
			setMatchSystemTextSize(value);
		},
	},
	// How own messages stand out: greyed text (TheLounge's look), a band, or
	// nothing. Applied as <html data-own-messages="...">; the looks are in
	// style.css so every theme gets all three (helpers/ownMessages.ts).
	ownMessages: {
		sync: true,
		default: "muted",
		apply(store: TypedStore, value: string) {
			document.documentElement.dataset.ownMessages = normalizeOwnMessageStyle(value);
		},
	},
	theme: {
		sync: true,
		default: document.getElementById("theme")?.dataset.serverTheme as string,
		apply(store: TypedStore) {
			loadTheme(store);
			followScheme(store);
		},
	},
	// A theme that comes as a light/dark pair follows the system's mode:
	// coffee becomes creama in light mode and back (helpers/themeAppearance.ts).
	// On by default in the native shell, where Apple's guidelines ask an app
	// to honour the system setting; off on the web, where a browser's theme
	// stays the one picked.
	matchSystemAppearance: {
		default: PLATFORM_DEFAULTS.matchSystemAppearance(currentPlatform()),
		apply(store: TypedStore) {
			loadTheme(store);
		},
	},
	// The look: Classic ("lines"), Messenger ("bubbles") or Workspace
	// ("workspace") (helpers/messageLayout.ts), in the themes that offer the
	// choice; applied with the theme, since a theme change can take it away
	// or bring it back.
	messageLayout: {
		sync: true,
		default: "lines",
		apply(store: TypedStore) {
			if (store.state.settings.theme) {
				applyMessageLayout(store, shownTheme(store));
			}
		},
	},
	// The ps theme's own settings (Settings → Appearance shows them under the
	// theme while ps is the theme). How much its scene moves: "auto" (follows the
	// device), "full", "calm" or "still" — themeScene.ts SceneMotion, the
	// scene's psng/tiers.ts. A hidden page and reduced motion still stop it whatever this
	// says.
	psAnimation: {
		default: "auto",
		apply(store: TypedStore, value: string) {
			themeScene.setMotion(normalizeSceneMotion(value));
		},
	},
	// Whether the ps scene rests on a window nobody attends to (themeScene.ts
	// createAttention: 15 s without the focus, 2 minutes without input).
	psPauseWhenAway: {
		default: true,
		apply(store: TypedStore, value: boolean) {
			themeScene.setPauseWhenAway(value !== false);
		},
	},
	// Whether Messenger, Workspace and ps combine a run of one
	// sender's lines under one nick and time (MessageList.vue,
	// helpers/messageRuns.ts). The name is from when ps alone did.
	psGroupMessages: {
		sync: true,
		default: true,
	},
	// Which treatment the words in the message column get over the plains
	// (helpers/psWords.ts; ps.css reads html[data-ps-words], a missing
	// attribute is Bubbles). Reflected like fontSize and ownMessages.
	psWords: {
		sync: true,
		default: "bubbles",
		apply(store: TypedStore, value: string) {
			document.documentElement.dataset.psWords = normalizePsWords(value);
		},
	},
	media: {
		sync: true,
		default: true,
	},
	// "click": media previews show a placeholder until the reader reveals them
	// (or trusts the host, helpers/mediaTrust.ts); "always": load at once.
	mediaReveal: {
		sync: true,
		default: "click",
	},
	// Where others' avatars load from by themselves (avatars/policy.ts):
	// "trusted" (the network's image host, the deploy's and the reader's
	// trusted hosts and people), "any", or "none" (initials only).
	avatarLoad: {
		sync: true,
		default: "trusted",
	},
	// Report own input activity as `+typing` TAGMSGs (IRCv3 typing client tag).
	sendTypingNotifications: {
		sync: true,
		default: true,
	},
	// Keep the recent lines of every conversation, channels and private ones,
	// in this browser so they are there at once after a reload
	// (irc/conversationStore.ts; the key predates channels being kept, and is
	// kept so the user's choice carries over). Off deletes what is kept
	// (the translation terms learnt in queries included) and keeps nothing
	// more; applyAll runs this at boot too, before any
	// network is created, so a page with it off restores nothing.
	keepPrivateConversations: {
		default: true,
		apply(store: TypedStore, value: boolean) {
			setConversationsEnabled(value);
			setClosedQueriesKept(value); // the closed ones' names too, here and shared

			// And the translation terms learnt in queries: whole short lines
			// the user sent in private (translate/writer.ts records none
			// while this is off). The store's copy is what prompts read.
			if (!value && forgetPrivateTerms()) {
				store.commit("translateChannelsLoaded", loadAll());
			}
		},
	},
	userStyles: {
		default: "",
		apply(store: TypedStore, value: string) {
			if (!/[?&]nocss/.test(window.location.search)) {
				const element = document.getElementById("user-specified-css");

				if (element) {
					element.innerHTML = value;
				}
			}
		},
	},
	// Lua scripting (Settings → Scripts → Enable Lua). Off by
	// default: while off the script manager never creates its sandbox, so
	// the Fengari chunk — the Lua parser/interpreter — is never fetched,
	// no script handler or /lua command can run, and the scripts list on Tools shows
	// only the switch. applyAll runs this at boot, before networks dial.
	enableScripting: {
		default: false,
		apply(store: TypedStore, value: boolean) {
			setScriptingEnabled(value === true);
		},
	},
};

export const config = normalizeConfig(defaultConfig);

export function createState() {
	const state = {};

	for (const settingName in config) {
		state[settingName] = config[settingName].default;
	}

	return state;
}

function normalizeConfig(obj: any) {
	const newConfig: Partial<typeof defaultConfig> = {};

	for (const settingName in obj) {
		newConfig[settingName] = {...defaultSettingConfig, ...obj[settingName]};
	}

	return newConfig as typeof defaultConfig;
}

// flatten to type of default
export type SettingsState = {
	[key in keyof typeof defaultConfig]: (typeof defaultConfig)[key]["default"];
};

/**
 * One-time migration for the removed "Read messages in" override
 * (`translateTo`): the interface language and the reading language are one
 * control now, so a user who had pinned a reading override keeps it as their
 * interface language — unless they had already picked one, which wins. The
 * old key is deleted either way, before the settings store's first write can
 * drop it silently. No-op when the override was "auto" or absent.
 */
export function migrateReadingToLocale(): void {
	let raw: string | null;

	try {
		raw = storage.get("settings");
	} catch {
		return;
	}

	let stored: Record<string, unknown>;

	try {
		stored = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
	} catch {
		return; // garbage settings blob: leave it alone
	}

	const override = stored.translateTo;

	if (typeof override !== "string" || override === "auto") {
		return;
	}

	if (stored.locale === undefined || stored.locale === "auto") {
		stored.locale = override;
	}

	delete stored.translateTo;
	storage.set("settings", JSON.stringify(stored));
}
