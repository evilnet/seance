import {isPhoneLayout} from "./helpers/device";

import {computed, ref} from "vue";
import {
	createRouter,
	createWebHashHistory,
	type RouteLocationNormalizedLoaded,
	type RouteLocationRaw,
	type RouteRecordName,
} from "vue-router";
import Connect from "../components/Windows/Connect.vue";
import Settings from "../components/Windows/Settings.vue";
import Help from "../components/Windows/Help.vue";
import BanList from "../components/Windows/BanList.vue";
import ChannelBrowser from "../components/Windows/ChannelBrowser.vue";
import Changelog from "../components/Windows/Changelog.vue";
import Following from "../components/Windows/Following.vue";
import NetworkEdit from "../components/Windows/NetworkEdit.vue";
import OperPanel from "../components/Windows/OperPanel.vue";
import BouncerPanel from "../components/Windows/BouncerPanel.vue";
import RoutedChat from "../components/RoutedChat.vue";
import {store} from "./store";
import {forgetImagesOf} from "./helpers/imageCache";
import socket from "./socket";

import AppearanceSettings from "../components/Settings/Appearance.vue";
import AvatarsSettings from "../components/Settings/Avatars.vue";
import NotificationSettings from "../components/Settings/Notifications.vue";
import TranslationSettings from "../components/Settings/Translation.vue";
import AliasesOverlay from "../components/Settings/AliasesOverlay.vue";
import StylesheetOverlay from "../components/Settings/StylesheetOverlay.vue";
import ToolsSettings from "../components/Settings/Tools.vue";
import PrivacySettings from "../components/Settings/Privacy.vue";
import ScriptEdit from "../components/Settings/ScriptEdit.vue";
import NetworkSettings from "../components/Settings/Networks.vue";
import {ClientChan, ClientNetwork} from "./types";
import {brandingFeatures} from "./branding";
import {forgetTranslations} from "./translate/reader";
import * as saved from "./irc/saved-networks";
import {
	clearPendingTarget,
	isChannelTarget,
	isValidTarget,
	setPendingTarget,
} from "./helpers/pendingTarget";
import {fromOwnWorker} from "./helpers/ownWorker";
import {channelByName} from "./helpers/channelByName";

declare module "vue-router" {
	interface RouteMeta {
		/** A page that opens inside a settings tab: the tab it belongs to,
		 * lit while the page is up (helpers/settingsTabs.ts). A child route
		 * inherits its parent's. */
		tab?: string;
	}
}

const router = createRouter({
	history: createWebHashHistory(),
	routes: [
		{
			// Kept so old bookmarks don't 404; there is no sign-in step any more
			path: "/sign-in",
			redirect: {name: "Connect"},
		},
		{
			name: "Connect",
			path: "/connect",
			component: Connect,
			props: (route) => ({queryParams: route.query}),
		},
		{
			path: "/settings",
			component: Settings,
			children: [
				{
					name: "Networks",
					path: "networks",
					component: NetworkSettings,
				},
				{
					name: "NetworkEdit",
					path: "networks/:uuid",
					component: NetworkEdit,
					meta: {tab: "Networks"},
					beforeEnter() {
						// A deploy that keeps its network as it set it has
						// no edit form; its Account page stands there.
						if (!brandingFeatures(store.state.branding).editNetworks) {
							return {name: "Networks"};
						}
					},
				},
				{
					// Six pages since the settings were simplified
					// (docs/resources/client-features.md § Settings pages);
					// every address of the seven tabs before still lands on
					// the page that holds what it showed. General's contents
					// went to Privacy, Notifications and Tools; /settings
					// opens Appearance.
					path: "",
					redirect: {name: "Appearance"},
				},
				{
					name: "Appearance",
					path: "appearance",
					component: AppearanceSettings,
				},
				{
					// Your own avatar on each network: a page of the Account
					// tab, as a network's form is. Whose avatars load is on
					// Privacy.
					name: "Avatars",
					path: "avatar",
					component: AvatarsSettings,
					meta: {tab: "Networks"},
				},
				{
					name: "Notifications",
					path: "notifications",
					component: NotificationSettings,
				},
				{
					name: "Privacy",
					path: "privacy",
					component: PrivacySettings,
				},
				{
					name: "Translation",
					path: "translation",
					component: TranslationSettings,
				},
				{
					// Aliases were a tab of their own before they became the
					// first row of the scripts list.
					path: "aliases",
					redirect: {name: "Aliases"},
				},
				{
					// Scripts were a tab of their own before Tools held them.
					path: "scripts/:rest(.*)*",
					redirect(to) {
						const rest = to.params.rest;
						const tail = Array.isArray(rest) ? rest.join("/") : String(rest ?? "");
						return `/settings/tools${tail ? `/${tail}` : ""}`;
					},
				},
				{
					name: "Tools",
					path: "tools",
					component: ToolsSettings,
					// The aliases and a script's editor open over the page.
					meta: {tab: "Tools"},
					children: [
						{
							// An overlay over the page, as a script's editor is,
							// and open whether Lua is on or not: aliases are not
							// scripts.
							name: "Aliases",
							path: "aliases",
							component: AliasesOverlay,
						},
						{
							// The custom stylesheet, over the page the same way.
							name: "Stylesheet",
							path: "stylesheet",
							component: StylesheetOverlay,
						},
						{
							// An overlay over the settings, the page still under it.
							name: "ScriptEdit",
							path: ":id",
							component: ScriptEdit,
							beforeEnter() {
								if (!store.state.settings.enableScripting) {
									return {name: "Tools"};
								}
							},
						},
					],
				},
			],
		},
		{
			name: "Help",
			path: "/help",
			component: Help,
		},
		{
			// The channel browser (docs/resources/client-features.md § Channel
			// browser): a network's LIST, searched on the device.
			name: "ChannelBrowser",
			path: "/browse/:uuid",
			component: ChannelBrowser,
		},
		{
			// The followed channels and people, woven together (js/follows.ts).
			name: "Following",
			path: "/following",
			component: Following,
		},
		{
			// The Bans window (docs/resources/client-features.md § Channel
			// bans): a channel's bans, searched and changed on the device.
			name: "BanList",
			path: "/bans/:uuid/:channel",
			component: BanList,
		},
		{
			// The oper panel (docs/projects/oper-tools.md): a modal like
			// Settings, opened from the network header's shield.
			name: "OperPanel",
			path: "/oper/:uuid/:tab?",
			component: OperPanel,
		},
		{
			// soju's networks (irc/bouncer.ts), opened from the network header.
			name: "BouncerPanel",
			path: "/bouncer/:uuid",
			component: BouncerPanel,
		},
		{
			name: "Changelog",
			path: "/changelog",
			component: Changelog,
		},
		{
			path: "/edit-network/:uuid",
			redirect: (to) => `/settings/networks/${String(to.params.uuid)}`,
		},
		{
			name: "RoutedChat",
			path: "/chan-:id",
			component: RoutedChat,
		},
		{
			name: "SearchResults",
			path: "/chan-:id/search",
			component: RoutedChat,
		},
		{
			// A conversation by network uuid + channel/nick: the deep link a
			// notification can still follow after the page — and its
			// session-local channel ids — is gone. Resolves to the channel
			// when it exists; otherwise remembers the target and lands on the
			// network (or the connect form, whose autoconnect brings the
			// network up) until the join for it arrives (socket-events/join.ts).
			// A network already registered has no such join coming: see
			// openTarget.
			name: "NetworkTarget",
			path: "/net/:uuid/:target",
			component: RoutedChat,
			beforeEnter(to) {
				const uuid = String(to.params.uuid);
				const target = String(to.params.target);
				const hit = findChannelByName(uuid, target);

				if (hit) {
					// Found: an older link still waiting must not move the
					// view when its own join comes.
					clearPendingTarget();
					return {name: "RoutedChat", params: {id: hit.id}, replace: true};
				}

				const network = store.getters.findNetwork(uuid);

				if (network && network.channels.length > 0) {
					// A private conversation on a network registered already
					// has no join coming: it is opened as openTarget opens it,
					// once this redirect has settled (opening a query switches
					// to it, which must not race the redirect). A channel waits
					// for its join: the burst after a reconnect may not have
					// brought it yet.
					if (network.status.connected && !isChannelTarget(target)) {
						clearPendingTarget();
						setTimeout(() => openTarget(uuid, target));
					} else {
						setPendingTarget(uuid, target);
					}

					return {
						name: "RoutedChat",
						params: {id: network.channels[0].id},
						replace: true,
					};
				}

				setPendingTarget(uuid, target);

				return {name: "Connect", replace: true};
			},
		},
	],
});

/**
 * Every in-app navigation is a replace: the history never grows past the
 * entry the app opened on.
 *
 * iOS hands a swipe from within ~17px of the screen edge to its own
 * back/forward gesture, installed app included, and the page cannot decline
 * it: it is not scroll overscroll, so `overscroll-behavior` and `touch-action`
 * do not reach it, and the sidebar's passive drag cannot `preventDefault`.
 * Both recognisers ran — the pane toggled and the route went back under it —
 * which surfaced as a stale second sidebar and swipes that "opened Settings".
 * The one thing that stops it is having nothing to go back to.
 *
 * Overridden once here rather than at each call site, `<router-link>`
 * included (it calls `router.push` on this instance), so a future push cannot
 * bring the bug back. `replace()` does not go through `push`, so no recursion.
 * The cost is the browser's Back button no longer stepping through
 * conversations; the sidebar is the navigation.
 */
router.push = ((to: RouteLocationRaw) => router.replace(to)) as typeof router.push;

/** A channel on `uuid` by name, case-insensitively (IRC names). */
function findChannelByName(uuid: string, name: string): ClientChan | undefined {
	const network = store.getters.findNetwork(uuid);

	// As the network compares names (helpers/channelByName.ts).
	return network ? channelByName(network, name) : undefined;
}

/**
 * Show the conversation a notification names (network uuid + target), or
 * remember it until its join arrives. On a network that is registered
 * already no join is on its way for a private conversation that is not
 * there (the reconnect's query reopen is past): it is opened as `/query`
 * opens it, and shows itself. A channel is never joined from here (joining
 * is seen by everyone in it); it waits, as before registration, because
 * the join burst after a reconnect may still be on its way.
 */
function openTarget(uuid: string, target: string): void {
	const hit = findChannelByName(uuid, target);

	if (hit) {
		clearPendingTarget();
		switchToChannel(hit);
		return;
	}

	const network = store.getters.findNetwork(uuid);

	if (network?.status.connected && !isChannelTarget(target)) {
		clearPendingTarget();
		openQuery(network, target);
		return;
	}

	setPendingTarget(uuid, target);
}

/**
 * Open the private conversation with `nick` on `network` as `/query` does;
 * its `join` shows it (socket-events/join.ts). `nick` comes from a deep
 * link, a notification or the last page's memory, never from the user's
 * typing, and goes on a command line: anything that is not one name
 * ({@link isValidTarget}) is refused rather than sent.
 */
function openQuery(network: ClientNetwork, nick: string): void {
	if (!isValidTarget(nick) || network.channels.length === 0) {
		return;
	}

	socket.emit("input", {target: network.channels[0].id, text: `/query ${nick}`});
}

router.beforeEach(() => {
	// Wait for boot to finish before allowing any navigation
	if (!store.state.appLoaded) {
		return new Promise<void>((resolve) => {
			store.watch(
				(state) => state.appLoaded,
				() => resolve()
			);
		});
	}
});

router.beforeEach((to, from) => {
	// Disallow navigating to non-existing routes
	if (!to.matched.length) {
		return false;
	}

	// Disallow navigating to invalid channels. Not search: a reload lands there
	// before the channels are back, and the panel waits for its channel.
	if (to.name === "RoutedChat" && !store.getters.findChannel(Number(to.params.id))) {
		return false;
	}

	// The oper panel belongs to a network that is here.
	if (
		(to.name === "OperPanel" || to.name === "BouncerPanel") &&
		!store.getters.findNetwork(String(to.params.uuid))
	) {
		return false;
	}

	// Disallow navigating to invalid networks
	if (
		to.name === "NetworkEdit" &&
		!store.getters.findNetwork(String(to.params.uuid)) &&
		!saved.get(String(to.params.uuid))
	) {
		return false;
	}

	return true;
});

/**
 * The conversation last shown: what "back" means (Escape on Help, the Android
 * back button) now that there is no history to step through.
 */
const lastConversation = ref<number | undefined>(undefined);

/**
 * Leave a page the user opened on purpose (settings, help, a network's form)
 * for the conversation they came from, else the first one there is, else the
 * connect form. Returns whether it went anywhere.
 */
function leavePage(): boolean {
	const previous =
		lastConversation.value === undefined
			? undefined
			: store.getters.findChannel(lastConversation.value);

	if (previous) {
		switchToChannel(previous.channel);
		return true;
	}

	const network = store.state.networks.find((n) => n.channels.length > 0);

	if (network) {
		switchToChannel(network.channels[0]);
		return true;
	}

	if (router.currentRoute.value.name !== "Connect") {
		void navigate("Connect");
		return true;
	}

	return false;
}

router.afterEach((to, from) => {
	if (showsChat(to.name)) {
		lastConversation.value = Number(to.params.id);
	}

	if (store.state.appLoaded) {
		if (isPhoneLayout()) {
			store.commit("sidebarOpen", false);
		}
	}

	// Search opening, closing or asking again beside the same chat leaves it as it is.
	const stays = showsChat(to.name) && showsChat(from.name) && to.params.id === from.params.id;

	// The user list lying over the messages is for the channel it was opened on.
	if (!stays) {
		store.commit("userlistOverlayOpen", false);
	}

	if (store.state.activeChannel && !stays) {
		const channel = store.state.activeChannel.channel;

		if (!showsChat(to.name)) {
			store.commit("activeChannel", undefined);
			// Nobody is reading it now: what arrives is unread, and a mention
			// reaches the inbox. Chat.vue says "open" again on the way back.
			socket.emit("open", 0);
		}

		// When switching out of a channel, mark everything as read
		if (channel.messages?.length > 0 && !channel.readHeld) {
			channel.firstUnread = channel.messages[channel.messages.length - 1].id;
		}

		if (channel.messages?.length > 100) {
			const dropped = channel.messages.splice(0, channel.messages.length - 100);
			channel.moreHistoryAvailable = true;

			if (dropped.length > 0) {
				const droppedIds = dropped.map((m) => m.id);

				store.commit("translationRemoveMany", droppedIds);
				forgetTranslations(droppedIds);
				forgetImagesOf(dropped);
				// The IRC layer must stop counting them as shown (bus-contract § 2).
				socket.emit("history:trim", {target: channel.id, ids: droppedIds});
			}
		}
	}
});

/** The pages drawn as a dialog over the conversation (Windows/Settings.vue's
 * frame): Settings and everything under it, Help, the release notes, the
 * oper panel and soju's networks. */
const DIALOG_PAGES: ReadonlySet<RouteRecordName> = new Set([
	"Help",
	"Changelog",
	"OperPanel",
	"BouncerPanel",
]);

function isDialogPage(route: RouteLocationNormalizedLoaded): boolean {
	return (
		route.matched[0]?.path === "/settings" ||
		(route.name !== undefined && route.name !== null && DIALOG_PAGES.has(route.name))
	);
}

/**
 * The conversation drawn under a dialog page, so Settings and the other
 * dialogs open over the chat instead of in place of it (App.vue). It is the
 * conversation last shown, as its plain RoutedChat route (search closes
 * under a dialog), and the same component instance stays mounted, so
 * closing the dialog shows it as it was. `null` on any other page, or when
 * there is no conversation to show (the page loaded on Settings, or the
 * channel has gone). Nobody reads it meanwhile: the router says "open 0"
 * as it does for any page (below), and RoutedChat says "open" again when
 * the dialog closes.
 */
const chatUnderlay = computed<RouteLocationNormalizedLoaded | null>(() => {
	const id = lastConversation.value;

	if (id === undefined || !isDialogPage(router.currentRoute.value)) {
		return null;
	}

	if (!store.getters.findChannel(id)) {
		return null;
	}

	// A resolved location carries everything a router-view reads to draw it
	// (matched, params, name); it lacks only what a finished navigation adds.
	return router.resolve({
		name: "RoutedChat",
		params: {id: String(id)},
	}) as unknown as RouteLocationNormalizedLoaded;
});

/** The routes that show a conversation: the search panel opens beside it. */
function showsChat(name: RouteRecordName | null | undefined): boolean {
	return name === "RoutedChat" || name === "SearchResults";
}

async function navigate(routeName: string, params: any = {}) {
	// Always a replace (see the `router.push` override); a guard refusing the
	// navigation is not an error here.
	await router.replace({name: routeName, params}).catch(() => {});
}

function switchToChannel(channel: ClientChan) {
	void navigate("RoutedChat", {id: channel.id});
}

/**
 * Whether the view is on a page the user opened on purpose — settings, help,
 * the changelog, a network's edit form, search results — as opposed to the
 * connect form (where the app lands when it has nowhere better to be) or a
 * conversation. A network coming up — the saved networks dialed at boot, a
 * reconnect's `init` — moves the view to a conversation only when it is not:
 * a reload on settings brings the networks back in the sidebar and stays on
 * settings. A route that is not resolved yet counts as nowhere.
 */
function onStandalonePage(): boolean {
	const name = router.currentRoute.value.name;

	return name !== undefined && name !== null && name !== "Connect" && name !== "RoutedChat";
}

if ("serviceWorker" in navigator) {
	navigator.serviceWorker.addEventListener("message", (event) => {
		// Another deploy's notification click is for its own windows.
		if (!event.data || event.data.type !== "open" || !fromOwnWorker(event)) {
			return;
		}

		// A notification click: by network + target when the worker knows
		// them (they outlive this page's channel ids), else by `chan-<id>`.
		if (typeof event.data.network === "string" && typeof event.data.target === "string") {
			openTarget(event.data.network, event.data.target);
			return;
		}

		if (typeof event.data.channel === "string" && event.data.channel.startsWith("chan-")) {
			const id = parseInt(event.data.channel.substring(5), 10); // remove "chan-" prefix
			const channelTarget = store.getters.findChannel(id);

			if (channelTarget) {
				switchToChannel(channelTarget.channel);
			}
		}
	});
}

export {
	router,
	chatUnderlay,
	isDialogPage,
	showsChat,
	navigate,
	switchToChannel,
	onStandalonePage,
	openTarget,
	openQuery,
	findChannelByName,
	leavePage,
};
