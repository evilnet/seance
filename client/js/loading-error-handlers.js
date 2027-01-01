"use strict";

/*
 * This is a separate file for two reasons:
 * 1. CSP policy does not allow inline javascript
 * 2. It has to be a small javascript executed before all other scripts,
 *    so that the timeout can be triggered while slow JS is loading
 */

(function () {
	// The splash speaks before the app's catalogs exist: English literals
	// first (the pot is the only source of English copy — these four keys
	// are pinned to this file by test/tests/i18n-toolchain.ts), overlaid
	// best-effort by the locale the pre-paint script wrote into <html lang>.
	// The overlay fetch may never answer (offline, file://, a deploy without
	// that catalog); every path below degrades to the English fallback.
	const I18N_COPY = {
		"loading.starting": "Loading the app…",
		"loading.error": "An error has occurred that prevented the client from loading correctly.",
		"loading.errorDetails": "More details",
		"loading.errorDevtools": "Open the developer tools of your browser for more information.",
	};

	/** @type {Record<string, string> | null} */
	let overlay = null;
	/** @type {string | null} */
	let lastKey = null;

	const tr = (key) => {
		const localized = overlay && overlay[key];
		return typeof localized === "string" && localized.length > 0 ? localized : I18N_COPY[key];
	};

	const splash = document.getElementById("loading");
	const msg = document.getElementById("loading-page-message");

	// What the splash shows (style.css, #loading): "loading" is the logo and
	// the dots, with the message for screen readers only; "slow" adds the
	// connectivity hint and the reload button; "failed" shows the message.
	/** @param {"loading" | "slow" | "failed"} state */
	const show = (state) => {
		if (splash) {
			splash.dataset.state = state;
		}
	};

	show("loading");

	// helpers/systemAccessibility.ts owns this from boot on.
	document.documentElement.toggleAttribute(
		"data-reduce-motion",
		window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
	);

	const say = (key) => {
		lastKey = key;

		if (msg) {
			msg.textContent = tr(key);
		}
	};

	say("loading.starting");

	// Best-effort overlay: the pre-paint script (js/prepaint.js) has already
	// resolved the locale (and the direction); en needs no fetch, and a
	// production build never serves qqx.json, so the 404 just falls through.
	const lang = (document.documentElement.lang || "").trim();

	if (lang && lang !== "en") {
		fetch(new URL(`locales/${lang}.json`, document.baseURI))
			.then((response) => (response.ok ? response.json() : null))
			.then((catalog) => {
				if (catalog && typeof catalog === "object") {
					overlay = catalog;
					say(lastKey ?? "loading.starting"); // re-render in the real language
				}
			})
			.catch(() => {});
	}

	document.getElementById("loading-reload")?.addEventListener("click", () => location.reload());

	const loadingSlowTimeout = setTimeout(() => show("slow"), 5000);

	// The box the first error puts up; later ones add a line to it.
	/** @type {HTMLPreElement | null} */
	let errorList = null;

	/**
	 * @param {ErrorEvent} e
	 **/
	const errorHandler = (e) => {
		if (!msg) {
			return;
		}

		if (errorList) {
			errorList.textContent += `\n${e.message}`;
			return;
		}

		say("loading.error");

		const summary = document.createElement("summary");
		summary.textContent = tr("loading.errorDetails");

		const data = document.createElement("pre");
		data.textContent = e.message; // e is an ErrorEvent
		errorList = data;

		const info = document.createElement("p");
		info.textContent = tr("loading.errorDevtools");

		const details = document.createElement("details");
		details.appendChild(summary);
		details.appendChild(data);
		details.appendChild(info);
		msg.parentNode?.insertBefore(details, msg.nextSibling);

		window.clearTimeout(loadingSlowTimeout);
		show("failed");
	};

	window.addEventListener("error", errorHandler);

	window.g_TheLoungeRemoveLoading = () => {
		delete window.g_TheLoungeRemoveLoading;
		window.clearTimeout(loadingSlowTimeout);
		window.removeEventListener("error", errorHandler);
		document.getElementById("loading")?.remove();
	};

	// The light/dark theme pairs, `[dark, light]` each: the build (vite.config.mts)
	// writes client/js/helpers/themePairs.json over the marker (this file is
	// copied, not bundled, so it cannot import themeAppearance.ts).
	/** @type {unknown} */
	const themePairs = "__THEME_PAIRS__";

	/** The light/dark pair `theme` belongs to, if any. */
	const pairOf = (/** @type {string | undefined} */ theme) =>
		Array.isArray(themePairs)
			? themePairs.find((p) => Array.isArray(p) && p.includes(theme))
			: undefined;

	/** The half of `theme`'s pair that matches the system's mode, or `theme`
	 * itself when it has no partner (effectiveTheme in themeAppearance.ts). */
	const pairedTheme = (/** @type {string | undefined} */ theme) => {
		const pair = pairOf(theme);

		if (!pair) {
			return theme;
		}

		return window.matchMedia("(prefers-color-scheme: dark)").matches ? pair[0] : pair[1];
	};

	// Apply user theme as soon as possible, before any other code loads
	// This prevents flash of white while other code loads and socket connects
	try {
		const parsed = JSON.parse(localStorage.getItem("settings") || "{}");
		// A damaged entry (a number, a string, null) holds no settings.
		const userSettings = typeof parsed === "object" && parsed !== null ? parsed : {};
		const themeEl = document.getElementById("theme");

		if (!themeEl) {
			return;
		}

		// The theme loadTheme (settings.ts) will load, so the page does not
		// open on the chosen theme and swap to its partner a moment later:
		// with matchSystemAppearance on, a paired theme is shown as whichever
		// half matches the system's light or dark mode. The setting defaults
		// to on in the shell (its bridge is injected before any script runs) and off on the web (helpers/platformDefaults.ts). Not
		// stored yet (the first launch after the upgrade that brought it), it
		// is what the migration will decide: off for a stored paired theme
		// other than the default, which following the system would override
		// (overridesChoice in helpers/settingsMigration.ts). The default here
		// is the build's (data-server-theme): config.json has not loaded, so a
		// deploy with a branded paired default may load the wrong half once,
		// until the migration stores its answer.
		// The Mac app's default is the macos theme (boot.ts). Its sidebar is
		// clear over the window's material inside the app, which reads
		// data-platform, so that is set here too rather than at boot
		// (native.ts), or the first frame paints the web's solid sidebar.
		const macApp = window.seanceShell?.platform === "macos";

		if (macApp) {
			document.documentElement.dataset.shell = "desktop";
			document.documentElement.dataset.platform = "macos";
		}

		// A deploy's own theme (config.json) is known only at boot, which
		// lets it win (boot.ts): until then a branded Mac app paints macos,
		// as any branded deploy paints the build's default.
		const serverTheme = themeEl.dataset.serverTheme;
		const defaultTheme = macApp ? "macos" : serverTheme;
		const storedTheme = typeof userSettings.theme === "string" ? userSettings.theme : undefined;
		const chosen = storedTheme ?? defaultTheme;
		// The shell test is platformDefaults.ts currentPlatform's, inlined:
		// this file is copied, not bundled.
		const matchSystem =
			typeof userSettings.matchSystemAppearance === "boolean"
				? userSettings.matchSystemAppearance
				: typeof window.seanceShell?.call === "function" &&
				  !(storedTheme && storedTheme !== serverTheme && pairOf(storedTheme));
		const theme = matchSystem ? pairedTheme(chosen) : chosen;

		// The build's version rides in the query index.html carries
		// (`?v=…`, themeHref in helpers/themeHref.ts), so loadTheme finds the
		// same href and does not load the theme a second time.
		const version = (themeEl.getAttribute("href") ?? "").replace(/^[^?]*/, "");
		const href = `themes/${theme}.css${version}`;

		if (theme && themeEl.getAttribute("href") !== href) {
			themeEl.setAttribute("href", href);
		}

		// Following the system, both halves of a pair are linked, each under
		// its own media query, so the browser shows the right one in the
		// frame the mode changes and never paints the other while it loads:
		// iOS 27.3 starts a home-screen app as light for a moment and then
		// turns it dark. loadTheme (settings.ts, heldHalf in
		// helpers/themeAppearance.ts) keeps the two links from here on.
		const pair = matchSystem ? pairOf(chosen) : undefined;

		if (theme && pair) {
			const other = pair[0] === theme ? pair[1] : pair[0];
			const media = (/** @type {string} */ half) =>
				`(prefers-color-scheme: ${half === pair[0] ? "dark" : "light"})`;
			const partnerEl = document.createElement("link");

			themeEl.setAttribute("media", media(theme));
			partnerEl.id = "theme-partner";
			partnerEl.rel = "stylesheet";
			partnerEl.media = media(other);
			partnerEl.href = `themes/${other}.css${version}`;
			themeEl.after(partnerEl);
		}

		if (
			typeof userSettings.userStyles === "string" &&
			!/[?&]nocss/.test(window.location.search)
		) {
			const userSpecifiedCSSElement = document.getElementById("user-specified-css");

			if (!userSpecifiedCSSElement) {
				return;
			}

			userSpecifiedCSSElement.innerHTML = userSettings.userStyles;
		}
	} catch (e) {
		//
	}

	// Trigger early service worker registration. Browsers only expose
	// navigator.serviceWorker in secure contexts, but be explicit about it and
	// never let a failed registration surface as an unhandled rejection: the
	// app works without the worker, it just is not installable/offline-capable.
	const isAllowedServiceWorkersHost =
		window.isSecureContext === true ||
		location.protocol === "https:" ||
		location.hostname === "localhost" ||
		location.hostname === "127.0.0.1" ||
		location.hostname === "[::1]";

	// A desktop shell (helpers/shell.ts) serves the app from itself and
	// updates it itself: no worker (docs/projects/desktop-shells.md § 4.2).
	const inDesktopShell = typeof window.seanceShell?.call === "function";

	if (isAllowedServiceWorkersHost && !inDesktopShell && "serviceWorker" in navigator) {
		navigator.serviceWorker.register("service-worker.js", {scope: "./"}).catch((e) => {
			// eslint-disable-next-line no-console
			console.error("Service worker registration failed:", e);
		});

		// Handler for messages coming from the service worker

		const messageHandler = (/** @type {MessageEvent} */ event) => {
			if (event.data && event.data.type === "fetch-error") {
				// @ts-expect-error Argument of type '{ message: string; }' is not assignable to parameter of type 'ErrorEvent'.
				errorHandler({
					message: `Service worker failed to fetch an url: ${event.data.message}`,
				});

				// Display only one fetch error
				navigator.serviceWorker.removeEventListener("message", messageHandler);
			}
		};

		navigator.serviceWorker.addEventListener("message", messageHandler);
	}
})();
