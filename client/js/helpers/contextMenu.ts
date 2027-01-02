import {t} from "../i18n/core";
import socket from "../socket";
import {clearHistory} from "../history";
import {setMuteStatus} from "../mute";
import eventbus from "../eventbus";
import type {ClientChan, ClientNetwork, ClientUser} from "../types";
import {switchToChannel} from "../router";
import {
	requestTranslationSheet,
	translationAvailable,
	translationOffByUser,
} from "../translate/reader";
import {store as rootStore, type TypedStore} from "../store";
import useCloseChannel from "../hooks/use-close-channel";
import {ChanState, ChanType} from "../../../shared/types/chan";
import {banItem, holdsChannelPower} from "./banMenu";
import {isOperOn, operChannelItems, operUserItems} from "./operMenu";
import {ignoreListFor} from "../ignore";
import {brandingFeatures} from "../branding";
import {namesEqual, type CaseMapping} from "../irc/casemap";
import {accountFor, viewFor} from "../avatars/view";
import {
	avatarsEnabled,
	isPersonTrusted,
	loadOnce,
	personKey,
	trustPerson,
	untrustPerson,
} from "../avatars/prefs";
import {clientForNetwork} from "../irc/manager";
import {canSetChannelAvatar} from "../irc/avatars";
import {trustHost} from "./mediaTrust";
import {
	addFavorite,
	favorites,
	removeFavorite,
	type Favorite,
	type FavoriteType,
} from "../favorites";
import {addFollow, findFollow, removeFollow, type Follow} from "../follows";
import {channelByName} from "./channelByName";
import {favoriteRows} from "./sidebarOrder";
import {canSetTopic, openTopicDialog, showTopic} from "./topicMenu";

type BaseContextMenuItem = {
	label: string;
	type: string;
	class: string;
	/**
	 * A choice that can be the current one: rendered as `menuitemradio`
	 * (`menuitemcheckbox` with `toggle`) with `aria-checked`, the check mark
	 * drawn by CSS. Left out for a plain action.
	 */
	checked?: boolean;
	toggle?: boolean;
};

type ContextMenuItemWithAction = BaseContextMenuItem & {
	action: () => void;
};

type ContextMenuItemWithLink = BaseContextMenuItem & {
	link?: string;
};

type ContextMenuDividerItem = {
	type: "divider";
};

/**
 * A line of quiet text at the menu's foot, nothing to choose: what the
 * entries above act on (the model that translated a line). Skipped by the
 * keyboard and the pointer.
 */
type ContextMenuNoteItem = {
	type: "note";
	label: string;
	class: string;
};

export type ContextMenuItem =
	| ContextMenuItemWithAction
	| ContextMenuItemWithLink
	| ContextMenuDividerItem
	| ContextMenuNoteItem;

/** Not something to choose: the keyboard and the pointer pass over it. */
export function inertMenuItem(item: ContextMenuItem | undefined): boolean {
	return !!item && "type" in item && (item.type === "divider" || item.type === "note");
}

export function generateChannelContextMenu(
	channel: ClientChan,
	network: ClientNetwork
): ContextMenuItem[] {
	const closeChannel = useCloseChannel(channel);

	const typeMap = {
		lobby: "network",
		channel: "chan",
		query: "query",
		special: "chan",
	};

	const closeMap = {
		lobby: t("menu.closeLobby"),
		channel: t("menu.closeChannel"),
		query: t("menu.closeQuery"),
		special: t("menu.closeQuery"),
	};

	let items: ContextMenuItem[] = [
		{
			label: channel.name,
			type: "item",
			class: typeMap[channel.type],
			link: `/chan-${channel.id}`,
		},
		{
			type: "divider",
		},
	];

	// A sign-in deploy that keeps its network as it set it: no edit form,
	// and no Remove (Settings/Account.vue signs out instead).
	const editable = brandingFeatures().editNetworks;

	// Add menu items for lobbies
	if (channel.type === ChanType.LOBBY) {
		items = [
			...items,
			...(editable
				? [
						{
							label: t("menu.editNetwork"),
							type: "item" as const,
							class: "edit",
							link: `/settings/networks/${network.uuid}`,
						},
				  ]
				: []),
			...(isOperOn(network)
				? [
						{
							label: t("menu.operPanel"),
							type: "item",
							class: "oper-panel",
							link: `/oper/${network.uuid}/notices`,
						},
				  ]
				: []),
			{
				label: t("menu.listChannels"),
				type: "item",
				class: "list",
				// The channel browser asks the server itself when it opens.
				link: `/browse/${network.uuid}`,
			},
			{
				label: t("menu.listIgnored"),
				type: "item",
				class: "list",
				action: () =>
					socket.emit("input", {
						target: channel.id,
						text: "/ignorelist",
					}),
			},
			network.status.connected
				? {
						label: t("menu.disconnect"),
						type: "item",
						class: "disconnect",
						action: () =>
							socket.emit("input", {
								target: channel.id,
								text: "/disconnect",
							}),
				  }
				: {
						label: t("menu.connect"),
						type: "item",
						class: "connect",
						action: () =>
							socket.emit("input", {
								target: channel.id,
								text: "/server",
							}),
				  },
		];
	}

	// Add menu items for channels
	if (channel.type === ChanType.CHANNEL) {
		// A picture not loaded goes first: the row just showed its tile.
		items.push(...avatarChannelItems(network, channel.name));
		items.push(...operChannelItems(network, channel.name));

		const canEdit = canSetTopic(network, channel);

		if (canEdit || channel.topic) {
			items.push({
				label: canEdit ? t("menu.editTopic") : t("menu.showTopic"),
				type: "item",
				class: canEdit ? "edit" : "list",
				action() {
					if (canEdit) {
						openTopicDialog(network, channel);
					} else {
						switchToChannel(channel);
						showTopic(channel);
					}
				},
			});
		}

		items.push({
			label: t("menu.listBanned"),
			type: "item",
			class: "list",
			// The Bans window asks the server itself when it opens.
			link: `/bans/${network.uuid}/${encodeURIComponent(channel.name)}`,
		});

		if (canChangeChannelAvatar(network, channel)) {
			items.push({
				label: t("menu.channelAvatar"),
				type: "item",
				class: "channel-avatar",
				action: () =>
					eventbus.emit("channel-avatar:open", {
						network: network.uuid,
						channel: channel.name,
					}),
			});
		}
	}

	// Add menu items for queries
	if (channel.type === ChanType.QUERY) {
		items.push(
			{
				label: t("menu.whois"),
				type: "item",
				class: "action-whois",
				action() {
					switchToChannel(channel);
					socket.emit("input", {
						target: channel.id,
						text: "/whois " + channel.name,
					});
				},
			},
			ignoreItem(network, channel, channel.name)
		);
	}

	if (channel.type === ChanType.CHANNEL || channel.type === ChanType.QUERY) {
		items.push({
			label: t("menu.clearHistory"),
			type: "item",
			class: "clear-history",
			action() {
				eventbus.emit(
					"confirm-dialog",
					{
						title: t("menu.clearHistory"),
						text: t("menu.clearHistoryText", {channel: channel.name}),
						button: t("menu.clearHistory"),
					},
					(result) => {
						if (!result) {
							return;
						}

						clearHistory(channel.id);
					}
				);
			},
		});

		// Where translation can actually run, and where it is off by the
		// user's own setting (its default): the panel then opens as the one
		// button that switches it on, so translation is found in the
		// conversation, never only in Settings (spec § Finding it). A deploy
		// with the feature off, or a device whose probe found neither a GPU
		// nor WASM SIMD, offers nothing (translate/reader.ts
		// translationAvailable).
		if (translationAvailable() || translationOffByUser()) {
			items.push({
				label: t("translate.menu.panel"),
				type: "item",
				class: "translate",
				action() {
					// The panel belongs to the open conversation, so the menu
					// opens the channel first and leaves the ask in the store:
					// Chat.vue takes it once it shows that channel.
					switchToChannel(channel);
					requestTranslationSheet(channel);
				},
			});
		}
	}

	// Star it: the favorites block at the top of the sidebar (favorites.ts).
	if (channel.type === ChanType.CHANNEL || channel.type === ChanType.QUERY) {
		const row = favoriteRows(favorites.value, [network], []).find(
			(r) => r.kind === "live" && r.channel.id === channel.id
		);
		items.push(
			favoriteItem(
				network.uuid,
				channel.name,
				channel.type === ChanType.QUERY ? "query" : "channel",
				row?.favorite ?? null,
				network.serverOptions.CASEMAPPING
			),
			followItem(
				network,
				channel.name,
				channel.type === ChanType.QUERY ? "person" : "channel"
			)
		);
	}

	const humanFriendlyChanTypeMap: Record<string, string> = {
		lobby: t("menu.chanTypeNetwork"),
		channel: t("menu.chanTypeChannel"),
		query: t("menu.chanTypeQuery"),
	};

	// We don't allow the muting of ChanType.SPECIAL channels
	const mutableChanTypes = Object.keys(humanFriendlyChanTypeMap);

	if (mutableChanTypes.includes(channel.type)) {
		const chanType = humanFriendlyChanTypeMap[channel.type];

		items.push({
			label: channel.muted
				? t("menu.unmuteType", {type: chanType})
				: t("menu.muteType", {type: chanType}),
			type: "item",
			class: "mute",
			action() {
				setMuteStatus(channel.id, !channel.muted);
			},
		});
	}

	// Add close menu item
	if (channel.type !== ChanType.LOBBY || editable) {
		items.push({
			label: closeMap[channel.type],
			type: "item",
			class: "close",
			action() {
				closeChannel();
			},
		});
	}

	return items;
}

export function generateInlineChannelContextMenu(
	store: TypedStore,
	chan: string,
	network: ClientNetwork
): ContextMenuItem[] {
	const join = () => {
		// Sent on the network the channel was named on: the active channel
		// when it is there, else that network's lobby.
		const active = store.state.activeChannel;

		socket.emit("input", {
			target:
				active?.network.uuid === network.uuid ? active.channel.id : network.channels[0].id,
			text: "/join " + chan,
		});
	};

	const channel = channelByName(network, chan);

	if (channel) {
		return [
			{
				label: t("menu.goToChannel"),
				type: "item",
				class: "chan",
				link: `/chan-${channel.id}`,
			},
			...operChannelItems(network, chan),
		];
	}

	return [
		{
			label: t("menu.joinInline"),
			type: "item",
			class: "join",
			action: join,
		},
		...operChannelItems(network, chan),
	];
}

/**
 * Add to favorites, or Remove from favorites for one starred already: the
 * channel menu's entry, and a favorite placeholder's (FavoritePlaceholder.vue).
 * `starred` is the favorite the row stands for, found as the sidebar finds
 * it (helpers/sidebarOrder.ts), so the menu never unstars another
 * conversation than the one it was opened on; `mapping` is the network's,
 * for the new favorite's duplicate check.
 */
export function favoriteItem(
	uuid: string,
	name: string,
	type: FavoriteType,
	starred: Favorite | null,
	mapping?: CaseMapping
): ContextMenuItem {
	return {
		label: starred ? t("menu.favoriteRemove") : t("menu.favoriteAdd"),
		type: "item",
		class: starred ? "unfavorite" : "favorite",
		action() {
			if (starred) {
				removeFavorite(starred);
			} else {
				addFavorite(uuid, name, type, mapping);
			}
		},
	};
}

/** Follow a channel or a person on the Following page, or stop (follows.ts). */
function followItem(network: ClientNetwork, name: string, type: Follow["type"]): ContextMenuItem {
	const mapping = network.serverOptions.CASEMAPPING;
	const account = type === "person" && accountFor({uuid: network.uuid, nick: name, self: false});
	const follow: Follow = {network: network.uuid, name, type, ...(account ? {account} : {})};
	const followed = findFollow(follow, mapping);

	return {
		label: followed ? t("menu.unfollow") : t("menu.follow"),
		type: "item",
		class: followed ? "unfollow" : "follow",
		action: () => (followed ? removeFollow(followed) : addFollow(follow, mapping)),
	};
}

/** Ignore, or Unignore for a nick already on the network's ignore list
 * (`IgnoreList.ignoresNick`: the entries `/unignore <nick>` removes). */
function ignoreItem(network: ClientNetwork, channel: ClientChan, nick: string): ContextMenuItem {
	const ignored = ignoreListFor(network.uuid).ignoresNick(nick);

	return {
		label: ignored ? t("menu.unignore") : t("menu.ignore"),
		type: "item",
		class: ignored ? "action-unignore" : "action-ignore",
		action() {
			socket.emit("input", {
				target: channel.id,
				text: (ignored ? "/unignore " : "/ignore ") + nick,
			});
		},
	};
}

/**
 * The avatar's entries in a user's menu (avatars/policy.ts): a picture not
 * loaded can be shown once, always for this person (their account, at the
 * host it is on now), or always from its host; a person trusted can be
 * untrusted again.
 */
function avatarUserItems(
	store: TypedStore,
	network: ClientNetwork,
	nick: string
): ContextMenuItem[] {
	const subject = {uuid: network.uuid, nick, self: namesEqual(nick, network.nick)};
	const view = viewFor(store, subject);
	const account = accountFor(subject);

	if (view.kind === "veiled") {
		const items: ContextMenuItem[] = [
			{type: "divider"},
			{
				label: t("avatar.showOnce"),
				type: "item",
				class: "action-avatar",
				action: () => loadOnce(view.href),
			},
		];

		if (account) {
			items.push({
				label: t("avatar.alwaysPerson", {nick}),
				type: "item",
				class: "action-avatar",
				action: () => trustPerson(network.uuid, account, view.host),
			});
		}

		items.push({
			label: t("avatar.alwaysHost", {host: view.host}),
			type: "item",
			class: "action-avatar",
			action: () => trustHost(view.host),
		});
		return items;
	}

	if (view.kind === "image" && account && isPersonTrusted(network.uuid, account, view.host)) {
		return [
			{type: "divider"},
			{
				label: t("avatar.stopPerson", {nick}),
				type: "item",
				class: "action-avatar",
				action: () => untrustPerson(personKey(network.uuid, account, view.host)),
			},
		];
	}

	return [];
}

/**
 * Whether the channel's menu offers "Channel avatar…" (ChannelAvatarDialog.vue):
 * avatars are on for the network, we are in the channel, and the server
 * would take the change from us (irc/avatars.ts `canSetChannelAvatar`:
 * draft/metadata-2, half-op and up, or an IRC operator). Asked of the IRC
 * client, not the store: the store holds a channel's users only once it
 * has been opened, and the menu is also a closed channel's row's.
 */
function canChangeChannelAvatar(network: ClientNetwork, channel: ClientChan): boolean {
	const client = clientForNetwork(network.uuid);
	return (
		!!client &&
		network.status.connected &&
		channel.state === ChanState.JOINED &&
		avatarsEnabled(network.uuid) &&
		canSetChannelAvatar(client, channel.name)
	);
}

/**
 * A channel's avatar not loaded (avatars/policy.ts) can be shown once, or
 * always from its host, as a person's can; there is no person to trust.
 * Right under the menu's heading, with a divider of their own.
 */
function avatarChannelItems(network: ClientNetwork, channel: string): ContextMenuItem[] {
	const view = viewFor(rootStore, {uuid: network.uuid, nick: channel});

	if (view.kind !== "veiled") {
		return [];
	}

	return [
		{
			label: t("avatar.channelShowOnce"),
			type: "item",
			class: "action-avatar",
			action: () => loadOnce(view.href),
		},
		{
			label: t("avatar.alwaysHost", {host: view.host}),
			type: "item",
			class: "action-avatar",
			action: () => trustHost(view.host),
		},
		{type: "divider"},
	];
}

/**
 * Whois `nick` on `network`: its query, when one is open, shows the reply.
 * Shared by the user menu and the user card (UserCard.vue).
 */
export function whoisUser(network: ClientNetwork, channel: ClientChan, nick: string): void {
	const chan = network.channels.find((c) =>
		namesEqual(c.name, nick, network.serverOptions.CASEMAPPING)
	);

	if (chan) {
		switchToChannel(chan);
	}

	socket.emit("input", {target: channel.id, text: "/whois " + nick});
}

/** Open (or switch to) a query with `nick` on this network, not the active one. */
export function queryUser(network: ClientNetwork, channel: ClientChan, nick: string): void {
	const chan = network.channels.find((c) =>
		namesEqual(c.name, nick, network.serverOptions.CASEMAPPING)
	);

	if (chan) {
		switchToChannel(chan);
	}

	socket.emit("input", {target: channel.id, text: "/query " + nick});
}

/** Open the user card (UserCard.vue) for `nick`. */
export function openUserCard(
	network: ClientNetwork,
	channel: ClientChan,
	nick: string,
	address?: string
): void {
	eventbus.emit("usercard:open", {network, channel, nick, address});
}

export function generateUserContextMenu(
	store: TypedStore,
	channel: ClientChan,
	network: ClientNetwork,
	user: Pick<ClientUser, "nick" | "modes">,
	/** `ident@host` when the nick was clicked in a line that shows it. */
	address?: string
): ContextMenuItem[] {
	// Names as the server folds them: after a case-only nick change, or on a
	// stored or replayed row, the case can differ from the user list's.
	const same = (a: string, b: string) => namesEqual(a, b, network.serverOptions.CASEMAPPING);
	const currentChannelUser: ClientUser | Record<string, never> = channel
		? channel.users.find((u) => same(u.nick, network.nick)) || {}
		: {};

	const whois = () => whoisUser(network, channel, user.nick);

	const items: ContextMenuItem[] = [
		{
			// The nick heads the menu and opens the user card (UserCard.vue).
			label: user.nick,
			type: "item",
			class: "user",
			action: () => openUserCard(network, channel, user.nick, address),
		},
		{
			type: "divider",
		},
		{
			label: t("menu.profile"),
			type: "item",
			class: "action-profile",
			action: () => openUserCard(network, channel, user.nick, address),
		},
		{
			label: t("menu.whois"),
			type: "item",
			class: "action-whois",
			action: whois,
		},
		ignoreItem(network, channel, user.nick),
		{
			label: t("menu.directMessages"),
			type: "item",
			class: "action-query",
			action: () => queryUser(network, channel, user.nick),
		},
	];

	if (!same(user.nick, network.nick)) {
		items.push(followItem(network, user.nick, "person"));
	}

	items.push(...avatarUserItems(store, network, user.nick));

	// An opered network's oper actions close every user menu.
	const operItems = operUserItems(network, channel.id, user.nick);

	// Bail because we're in a query or we don't have a special mode.
	if (!currentChannelUser.modes || currentChannelUser.modes.length < 1) {
		return [...items, ...operItems];
	}

	// Names of the standard modes we are able to change
	const modeCharToName = {
		"~": t("menu.modeOwner"),
		"&": t("menu.modeAdmin"),
		"@": t("menu.modeOperator"),
		"%": t("menu.modeHalfOp"),
		"+": t("menu.modeVoice"),
	};

	// Labels for the mode changes.  For example .rev({mode: "a", symbol: "&"}) => 'Revoke admin (-a)'
	const modeTextTemplate = {
		revoke(m: {symbol: string; mode: string}) {
			const name = modeCharToName[m.symbol];

			if (typeof name !== "string") {
				return "";
			}

			const res = name
				? t("menu.revokeMode", {name, mode: m.mode})
				: t("menu.revokeModeUnknown", {mode: m.mode});
			return res;
		},
		give(m: {symbol: string; mode: string}) {
			const name = modeCharToName[m.symbol];

			if (typeof name !== "string") {
				return "";
			}

			const res = name
				? t("menu.giveMode", {name, mode: m.mode})
				: t("menu.giveModeUnknown", {mode: m.mode});
			return res;
		},
	};

	const networkModeSymbols = network.serverOptions.PREFIX.symbols;

	/**
	 * Determine whether the prefix of mode p1 has access to perform actions on p2.
	 *
	 * EXAMPLE:
	 *    compare('@', '@') => true
	 *    compare('&', '@') => true
	 *    compare('+', '~') => false
	 * @param {string} p1 The mode performing an action
	 * @param {string} p2 The target mode
	 *
	 * @return {boolean} whether p1 can perform an action on p2
	 */
	function compare(p1: string, p2: string): boolean {
		// The modes ~ and @ can perform actions on their own mode.  The others on modes below.
		return "~@".indexOf(p1) > -1
			? networkModeSymbols.indexOf(p1) <= networkModeSymbols.indexOf(p2)
			: networkModeSymbols.indexOf(p1) < networkModeSymbols.indexOf(p2);
	}

	network.serverOptions.PREFIX.prefix.forEach((mode) => {
		if (!compare(currentChannelUser.modes[0], mode.symbol)) {
			// Our highest mode is below the current mode.  Bail.
			return;
		}

		if (!user.modes.includes(mode.symbol)) {
			// The target doesn't already have this mode, therefore we can set it.
			items.push({
				label: modeTextTemplate.give(mode),
				type: "item",
				class: "action-set-mode",
				action() {
					socket.emit("input", {
						target: channel.id,
						text: "/mode +" + mode.mode + " " + user.nick,
					});
				},
			});
		} else {
			items.push({
				label: modeTextTemplate.revoke(mode),
				type: "item",
				class: "action-revoke-mode",
				action() {
					socket.emit("input", {
						target: channel.id,
						text: "/mode -" + mode.mode + " " + user.nick,
					});
				},
			});
		}
	});

	if (holdsChannelPower(networkModeSymbols, currentChannelUser.modes)) {
		// Check if the target user has no mode or a mode lower than ours.
		if (user.modes.length === 0 || compare(currentChannelUser.modes[0], user.modes[0])) {
			items.push({
				label: t("menu.kick"),
				type: "item",
				class: "action-kick",
				action() {
					socket.emit("input", {
						target: channel.id,
						text: "/kick " + user.nick,
					});
				},
			});
		}

		if (channel.type === ChanType.CHANNEL && !same(user.nick, network.nick)) {
			const target = {nick: user.nick, address};
			items.push(banItem(network, channel.name, t("menu.ban"), target));
		}
	}

	return [...items, ...operItems];
}
