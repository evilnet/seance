// Application boot sequence.
//
// TheLounge drove this from a chain of server events (`auth:start` ->
// `auth:success` -> `configuration` -> `init`). With no server, boot is
// purely local: fetch the deployment branding (`config.json`), install the
// static configuration, apply stored settings, mark the app loaded, drop the
// loading splash and put the router on a sensible route (the connect form
// unless the URL says otherwise).

import configuration from "./configuration";
import {brandingFeatures, DEFAULT_UPLOAD_MAX_BYTES, loadBranding} from "./branding";
import {router, navigate, switchToChannel} from "./router";
import type {LocationQueryRaw} from "vue-router";
import {store} from "./store";
import {migrateReadingToLocale} from "./settings";
import parseIrcUri from "./helpers/parseIrcUri";
import {
	decideLinkTarget,
	linkSuggestion,
	sanitizeLinkParams,
	type LinkSuggestion,
} from "./helpers/linkTarget";
import {preloadConversations} from "./irc/conversationStore";
import * as saved from "./irc/saved-networks";
import type {SavedNetwork} from "./irc/saved-networks";
import {parseJoinList} from "./irc/client";
import {ChanState} from "../../shared/types/chan";
import socket from "./socket";
import {loadMentions} from "./mentions";
import {cancelLanding} from "./helpers/lastChannel";
import storage from "./localStorage";
import {installNativeHooks, nativeAppReady, nativeLaunchUrl, onNativeUrl} from "./native";
import {installForegroundHooks} from "./foreground";
import {installViewportHooks} from "./helpers/viewport";
import {installThemeSceneHooks} from "./themeScene";
import {installInputModality} from "./helpers/inputModality";
import {hasVirtualKeyboard} from "./helpers/device";
import {followSystemAccessibility} from "./helpers/systemAccessibility";
import {lowerStatusBarTintAfterLaunch} from "./helpers/statusBarTint";
import {onLaunch, openInstallGuideAtStart} from "./pwa";
import {DEV_I18N} from "./i18n/core";
import dnd from "./dnd";
import {startSettingsSync} from "./sync";
import {setContextProvider, scriptManager} from "./irc/scripting/manager";
import {MessageType} from "../../shared/types/msg";
import {takeTestSwitches} from "./translate/testSwitches";
import {startIsolationMirror} from "./translate";
import {isShell, nativePlatform} from "./helpers/shell";
import {connectSignedIn, finishProviderSignIn, initSignIn, noteSignInFailure} from "./signIn";
// Also registers the IRC layer's bus handlers (input, names, more, network:*).
import {
	allClients,
	autoconnectSavedNetworks,
	clientForNetwork,
	createNetwork,
	endAutoconnectWait,
} from "./irc/manager";

declare global {
	interface Window {
		g_TheLoungeRemoveLoading?: () => void;
	}
}

// The URL the page was opened with, before handleQueryParams() strips it: the
// Launch Handler API replays the initial launch too, and it must not be
// applied twice.
const initialHref = document.location.href;

export async function boot(): Promise<void> {
	// The GPU test switches given as URL parameters (?gpuPrefillChunk=,
	// ?gpuTestLimitMiB=; translate/testSwitches.ts): stored before
	// translation ever probes the device, and taken out of the address bar
	// before the link handling below reads it.
	applyTestSwitches();

	// Reduce Motion and Increase Contrast before anything renders: the
	// stylesheet reads them as attributes on <html>.
	followSystemAccessibility();
	lowerStatusBarTintAfterLaunch();

	// Branding first: it decides the default theme and the document title,
	// and the connect form reads its defaults from it.
	const branding = await loadBranding();
	store.commit("branding", branding);
	document.title = branding.appName;

	// The provider sign-in (passkeys): set up, and when this load is the
	// provider sending the browser back, finished before the query string
	// below is read as a link. Its network connects once the rest is read.
	initSignIn(branding);
	const signedIn = await finishProviderSignIn();

	const deployTheme =
		branding.theme && configuration.themes.some((t) => t.name === branding.theme)
			? branding.theme
			: undefined;

	if (deployTheme) {
		configuration.defaultTheme = deployTheme;
	}

	// The default a stored theme was chosen against, for the migration below:
	// the deploy's, as before the Mac app had a default of its own. Measured
	// against "macos", a Mac user's stored coffee would count as a choice and
	// lose following the system's light or dark mode.
	const migrationDefault = configuration.defaultTheme;

	// The Mac app looks like a Mac app unless the deploy names a theme of
	// its own; loading-error-handlers.js makes the same choice before boot.
	if (nativePlatform() === "macos" && !deployTheme) {
		configuration.defaultTheme = "macos";
	}

	// Uploads exist only when the deploy names an uploader endpoint.
	configuration.fileUpload = branding.uploads !== undefined;
	configuration.fileUploadMaxFileSize =
		branding.uploads?.maxSizeBytes ?? DEFAULT_UPLOAD_MAX_BYTES;

	store.commit("serverConfiguration", configuration);

	// Before the settings store's first write (which would drop the old key):
	// the removed "Read messages in" override stamps itself onto the interface
	// language (one control now), and the removed global "Enable browser
	// notifications" checkbox, when it was off, stamps notifyEnabled: false
	// onto every saved network.
	migrateReadingToLocale();
	saved.migrateGlobalNotify();

	// Needs the deploy's default theme, which a stored theme is measured
	// against, and has to come before the settings are applied.
	void store.dispatch("settings/migrate", {defaultTheme: migrationDefault});

	// 'theme' setting depends on serverConfiguration.themes so
	// settings cannot be applied before this point
	void store.dispatch("settings/applyAll");
	// From here on, a settings change made in another tab is applied here as
	// it lands; not earlier, for the same reason as applyAll.
	void store.dispatch("settings/watch");

	// The conversations kept on this device, read while the rest of the
	// boot goes on: every window shows its lines the moment its network is
	// made, before any connection (irc/conversationStore.ts). After the
	// settings: with keeping switched off there is nothing to read.
	const conversationsRead = preloadConversations(() => saved.list().map((entry) => entry.uuid));

	// The root service worker isolates the app's documents only while
	// translation is on (translate/index.ts startIsolationMirror): told now,
	// with the branding and the stored settings in, and on every change.
	startIsolationMirror();

	// The branded default theme applies until the user picks one themselves.
	if (configuration.defaultTheme !== store.state.settings.theme && !hasStoredSetting("theme")) {
		void store.dispatch("settings/update", {
			name: "theme",
			value: configuration.defaultTheme,
		});
	}

	// If localStorage contains a theme that does not exist in this build, switch
	// back to the default theme.
	const currentTheme = configuration.themes.find((t) => t.name === store.state.settings.theme);

	if (currentTheme === undefined) {
		void store.dispatch("settings/update", {
			name: "theme",
			value: configuration.defaultTheme,
		});
	}

	loadMentions();
	installNativeHooks();
	installForegroundHooks();
	installThemeSceneHooks();
	installInputModality(document.documentElement, hasVirtualKeyboard() ? "touch" : "pointer");
	installViewportHooks();

	// Development only: the bundler folds DEV_I18N (core.ts), so a
	// production bundle never ships the diagnostics.
	if (DEV_I18N) {
		/* eslint-disable no-console -- the dev console must say the
		 * diagnostics exist, not sit silent while they watch. */
		console.warn(
			"[seance i18n] developer diagnostics armed — dynamic-label and coverage warnings active (window.seanceI18n)"
		);
		/* eslint-enable no-console */
	}

	// After the stored settings, before any network dials: the first AWAY *
	// decision already knows about do-not-disturb.
	dnd.start();
	// Settings that follow the account (sync/index.ts): after the stored
	// settings are applied, before any network reads the account's pointer.
	startSettingsSync();

	setContextProvider({
		getContext() {
			const active = store.state.activeChannel;
			return {
				channel: active?.channel.name ?? "",
				network: active?.network.name ?? "",
				nick: active?.network.nick ?? "",
			};
		},
		clientFor(networkUuid) {
			if (networkUuid !== undefined) {
				return clientForNetwork(networkUuid);
			}

			const active = store.state.activeChannel;
			return (active ? clientForNetwork(active.network.uuid) : undefined) ?? allClients()[0];
		},
		clients: allClients,
		print(text) {
			const active = store.state.activeChannel;

			if (!active) {
				return;
			}

			const client = clientForNetwork(active.network.uuid);

			if (!client) {
				return;
			}

			const chan = client.findChannel(active.channel.name) ?? client.lobby;
			client.pushMessage(chan, {
				type: MessageType.MESSAGE,
				text,
				from: {nick: "lua", mode: ""},
			});
		},
	});

	void scriptManager.init();

	store.commit("appLoaded");

	try {
		await router.isReady();
	} catch (e: any) {
		// if the router throws an error, it means the route isn't matched,
		// so we can continue on.
	}

	// Before anything below can make a network (a link, the autoconnect).
	// Never rejects, and gives up by itself when the read is slow.
	await conversationsRead;

	if (window.g_TheLoungeRemoveLoading) {
		window.g_TheLoungeRemoveLoading();
	}

	nativeAppReady();

	// Installed app (manifest `launch_handler: focus-existing`): later
	// launches — web+irc:// links, ?uri= URLs — land here instead of reloading
	// the window, which would drop the IRC connection.
	onLaunch((url) => {
		if (url.href !== initialHref) {
			void handleQueryParams(url.search, false);
		}
	});

	// The native shell: a link handed to the running app (irc:, ircs:,
	// web+irc:) is the same suggestion as a `?uri=` launch, and the link the
	// app was opened with stands in for the page URL below, so it is decided
	// before the route and the autoconnect, like a page URL is.
	onNativeUrl((href) => {
		void handleQueryParams(linkQuery(href), false);
	});
	const launchHref = await nativeLaunchUrl();

	if (signedIn?.ok) {
		connectSignedIn(signedIn);
	} else if (signedIn) {
		noteSignInFailure(signedIn.error);
		await navigate("Connect");
	}

	const handled = launchHref
		? await handleQueryParams(linkQuery(launchHref), false)
		: await handleQueryParams();

	if (handled) {
		// The URL's web+irc:// link or connect parameters have been acted on:
		// a saved network is connecting, or the connect form is pre-filled
		// waiting for the user's approval. Until then the autoconnect
		// networks are not connected, and the sidebar says so.
		endAutoconnectWait();
		return;
	}

	// If we are on an unknown route, open the last known channel, or the
	// connect form if there is none.
	if (!router.currentRoute.value.name) {
		if (store.state.networks.length > 0) {
			await navigate("RoutedChat", {id: store.state.networks[0].channels[0].id});
		} else {
			await navigate("Connect");
		}
	}

	// The install guide, over whatever page opened: it is a modal, so it
	// goes up before a network's announce can move the view under it.
	openInstallGuideAtStart();

	// Startup owns autoconnect. Navigating to a screen must never create a
	// connection as a side effect (the old Connect-screen hook did exactly
	// that). Unknown-server links return above and resume this only after the
	// user accepts or declines their blocking prompt. Last, once the page has
	// its route: a network's announce moves the view to the remembered
	// conversation but leaves a page the user opened alone
	// (socket-events/network.ts), and it needs to know which it is on — and
	// the unknown-route fallback above must not run after it and override
	// the landing with the lobby.
	autoconnectSavedNetworks();
}

/**
 * Act on `?uri=web+irc://...` or plain `?host=...` connection parameters in
 * the URL. A link is a *suggestion*: when it names a server (host + port) the
 * user has saved before, connect to (or focus) that network and open the
 * channels it asks for; anything unknown pre-fills the connect form and waits
 * for the user — nothing connects and nothing is persisted until they approve
 * it there (docs/projects/irc-link-new-server-dialog.md). Secrets and
 * autoconnect flags are never taken from a URL. Returns true when there was
 * something to apply.
 *
 * @param search   the query string to read (defaults to the page URL's)
 * @param clean    strip the query from the address bar afterwards (only
 *                 meaningful for the page's own URL)
 */
async function handleQueryParams(
	search: string = document.location.search,
	clean: boolean = true
): Promise<boolean> {
	if (!("URLSearchParams" in window) || !search) {
		return false;
	}

	const params = new URLSearchParams(search);
	// The app shell dials raw TCP, so an irc:// or ircs:// link means what it
	// says there; a browser reads only its host and channels.
	const tcp = isShell();
	const raw = params.has("uri")
		? (parseIrcUri(String(params.get("uri"))) as Record<string, unknown>)
		: (Object.fromEntries(params.entries()) as Record<string, unknown>);

	if (clean) {
		removeQueryParams();
	}

	const suggestion = linkSuggestion(raw, {tcp});

	if (!suggestion) {
		// No server named: the leftover parameters (nick, join, ...) still
		// pre-fill the connect form like they always did — minus secrets.
		await router.push({name: "Connect", query: sanitizeLinkParams(raw)});
		return true;
	}

	const branding = store.state.branding;
	const pinned = branding.defaultNetwork;
	const locked =
		!!pinned && (pinned.lockHost === true || !brandingFeatures(branding).allowCustomServer);
	const decision = decideLinkTarget(suggestion, {
		saved: saved.list(),
		lockedHost: locked ? pinned?.host : undefined,
	});

	if (decision.kind === "locked") {
		// This deploy connects to its own server only; say so instead of
		// silently offering an unrelated form.
		await router.push({
			name: "Connect",
			query: {linkIgnored: saved.hostnameOf(suggestion.host)},
		});
		return true;
	}

	if (decision.kind === "saved") {
		const entry = decision.network;
		const live = clientForNetwork(entry.uuid);

		// The connection would need a password nobody stored: back to the
		// form, pre-filled from the saved entry, to type it.
		if (!live?.isConnected && saved.needsPassword(entry)) {
			await router.push({
				name: "Connect",
				query: {savedLink: entry.uuid, join: suggestion.join, fromLink: "1"},
			});
			return true;
		}

		openSavedTarget(entry, suggestion.join);
		// The link named one saved network; the others flagged autoconnect
		// come up as they would have without it (Connect.vue does the same
		// after its form). The target already exists, so it is skipped.
		autoconnectSavedNetworks();
		return true;
	}

	// An unknown server: the "add server" dialog, nothing saved until the
	// user chooses to connect.
	await router.push({name: "Connect", query: suggestionQuery(decision.suggestion)});
	return true;
}

/** A link as the `?uri=` query `handleQueryParams` reads. */
function linkQuery(href: string): string {
	return `?uri=${encodeURIComponent(href)}`;
}

/** The Connect-route query for a link the user still has to approve. */
function suggestionQuery(suggestion: LinkSuggestion): LocationQueryRaw {
	const query: LocationQueryRaw = {
		fromLink: "1",
		host: suggestion.host,
		port: String(suggestion.port),
		tls: suggestion.tls ? "1" : "0",
	};

	if (suggestion.transport === "tcp") {
		query.transport = "tcp";
	}

	if (suggestion.join) {
		query.join = suggestion.join;
	}

	if (suggestion.nick) {
		query.nick = suggestion.nick;
	}

	if (suggestion.saslAccount) {
		query.saslAccount = suggestion.saslAccount;
	}

	return query;
}

/**
 * A link named a server the user already approved: reuse the live connection
 * or dial it again, then open the channels the link asked for. Channels we
 * are not in yet are JOINed — the server's confirmation focuses them
 * (socket-events/join.ts) — and one we are already in is focused directly.
 */
function openSavedTarget(entry: SavedNetwork, join: string): void {
	const wanted = parseJoinList(join);
	const live = clientForNetwork(entry.uuid);
	const client = live?.isConnected ? live : createNetwork(entry);

	const openChannels = () => {
		const missing = wanted.filter((chan) => {
			const known = client.findChannel(chan.name);
			return !known || (known.state !== ChanState.JOINED && !known.autoJoin);
		});

		if (missing.length > 0) {
			const names = missing.map((chan) => chan.name).join(",");
			const keys = missing
				.map((chan) => chan.key)
				.join(",")
				.replace(/,+$/, "");
			client.input(client.lobby.id, keys ? `/join ${names} ${keys}` : `/join ${names}`);
		}

		const focus =
			wanted.map((chan) => client.findChannel(chan.name)).find((chan) => chan) ??
			(wanted.length === 0 ? client.lobby : undefined);
		const stored = focus && store.getters.findChannel(focus.id);

		// The link is where the user asked to go: a remembered conversation
		// on another network that has not joined yet must not land later.
		cancelLanding();

		if (stored) {
			switchToChannel(stored.channel);
		}
	};

	if (client.isConnected) {
		openChannels();
		return;
	}

	// Wait out the (re)connect; `init` has populated the store by the time
	// `network:status` reports the registration.
	const onStatus = ({network, connected}: {network: string; connected: boolean}) => {
		if (network !== entry.uuid || !connected) {
			return;
		}

		socket.off("network:status", onStatus);
		openChannels();
	};

	socket.on("network:status", onStatus);
}

function hasStoredSetting(name: string): boolean {
	try {
		const stored: unknown = JSON.parse(storage.get("settings") || "{}");
		return typeof stored === "object" && stored !== null && name in stored;
	} catch (e) {
		return false;
	}
}

function applyTestSwitches(): void {
	let localStore: Storage | null = null;

	try {
		localStore = window.localStorage;
	} catch {
		// A private window: the switches cannot be kept.
	}

	const clean = takeTestSwitches(window.location.href, localStore);

	if (clean !== null) {
		window.history.replaceState(window.history.state, "", clean);
	}
}

// Remove query parameters from url without reloading the page
function removeQueryParams(): void {
	const cleanUri = window.location.origin + window.location.pathname + window.location.hash;
	window.history.replaceState(null, "", cleanUri);
}
