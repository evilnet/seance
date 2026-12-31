import socket from "../socket";
import {getPendingTarget, isChannelTarget, takePendingTarget} from "../helpers/pendingTarget";
import {beginLanding, cancelLanding, pendingLanding, takeLanding} from "../helpers/lastChannel";
import {store} from "../store";
import {findChannelByName, navigate, onStandalonePage, openQuery, switchToChannel} from "../router";
import {brandingFeatures} from "../branding";
import {noteSignInRefusal} from "../helpers/signInRefusal";
import {get as savedNetwork, onDeployServer} from "../irc/saved-networks";
import {toClientChan} from "../chan";
import {ClientNetwork} from "../types";
import {ChanState, ChanType} from "../../../shared/types/chan";
import {applyStoredChannelOrder, applyStoredNetworkOrder} from "../sort";
import {collator} from "../i18n/collation";
import {applyStoredMuteStatus} from "../mute";

socket.on("network", function (data) {
	const network: ClientNetwork = {
		...data.network,
		channels: data.network.channels.map(toClientChan),
		isCollapsed: false,
	};

	applyStoredChannelOrder(network, collator());
	applyStoredMuteStatus(network);
	store.commit("networks", [...store.state.networks, network]);
	applyStoredNetworkOrder(collator());

	openOnAnnounce(network);
});

/** A network announced just now opened a deep link or the remembered conversation. */
let askedForOpened = false;

/**
 * Where the view goes while the network connects. In order: the conversation
 * a notification deep link is waiting for on it, the one the last page had
 * open on it (helpers/lastChannel.ts), else — as always — the last channel
 * of the join list. The autojoin channels are already here as placeholders,
 * so a deep link or a remembered channel that is one of them is shown at
 * once. One that is not (a private conversation, a channel a held session
 * will restore) is waited for in the lobby: the `network:status` handler
 * below reopens a query once registered, and socket-events/join.ts lands on
 * the join when it comes. Waiting in the lobby rather than on a placeholder
 * matters — what is shown is what gets remembered, and an automatic stop
 * must not overwrite the memory.
 *
 * None of that on a page the user opened on purpose (settings, help, …): the
 * networks boot dials there come up in the sidebar and the view stays put —
 * the remembered conversation is left for them to open, and no landing is
 * begun for it. A deep link is different: the user asked for it.
 *
 * Nor once another network has opened the conversation it was asked for: boot
 * announces every autoconnect network in one go (`autoconnectSavedNetworks`),
 * and the ones after a deep link's or a remembered conversation's network
 * used to move the view on to their own last channel — the last announce won.
 */
function openOnAnnounce(network: ClientNetwork): void {
	const pending = getPendingTarget();
	const fromDeepLink = pending !== null && pending.network === network.uuid;

	if (!fromDeepLink && (onStandalonePage() || askedForOpened)) {
		return;
	}

	const waitingFor = fromDeepLink ? pending : beginLanding(network.uuid);

	if (!waitingFor) {
		// The last of the join list — not a window the device
		// brought back, which sorts in among them (irc/conversationStore.ts).
		const joinList = network.channels.filter((c) => c.type === ChanType.CHANNEL);
		switchToChannel(joinList[joinList.length - 1] ?? network.channels[0]);
		return;
	}

	// For the rest of this burst of announces; a network connected later
	// (the connect form) opens as before.
	askedForOpened = true;
	queueMicrotask(() => (askedForOpened = false));

	const hit = findChannelByName(network.uuid, waitingFor.target);

	if (!hit) {
		switchToChannel(network.channels[0]);
		return;
	}

	if (fromDeepLink) {
		takePendingTarget();
	} else {
		takeLanding();
	}

	switchToChannel(hit);
}

socket.on("network:options", function (data) {
	const network = store.getters.findNetwork(data.network);

	if (network) {
		network.serverOptions = data.serverOptions;
	}
});

/**
 * The connect was dropped before it registered and the lobby says why. The
 * connect flow lands on the last autojoin channel (`openOnAnnounce`), so
 * without this the user sits on an empty channel with the explanation a
 * badge away. Move to the lobby when the view is on that network or on
 * nothing in particular; leave a page opened on purpose alone, as the
 * announce does. A landing still pending on this network is called off:
 * there is no conversation coming to land on. One on another network is
 * not: that network is still connecting.
 *
 * A deploy with a sign-in panel (`features.signIn`) is one network's own
 * client, and a login it did not take is the panel's to report: the view
 * goes back there with the reason (helpers/signInRefusal.ts), where the
 * user can try again, instead of to the lobby of a network that never
 * came up. The lobby keeps its report all the same. Any other network such
 * a deploy holds (`/server <host>`, an entry from before it had a panel)
 * reports in its lobby, as everywhere else.
 */
socket.on("network:aborted", function (data) {
	const network = store.getters.findNetwork(data.network);

	if (!network || network.channels.length === 0) {
		return;
	}

	if (pendingLanding(data.network)) {
		cancelLanding();
	}

	const active = store.state.activeChannel?.network;

	if (onStandalonePage() || (active && active.uuid !== data.network)) {
		return;
	}

	// Only the deploy's own network: the panel signs in to that one and no
	// other, so another network's refusal shown there would fill the panel
	// with that network's account, and a sign-in from it would overwrite
	// that network's saved entry with the deploy's server.
	const entry = savedNetwork(data.network);

	if (data.sasl && brandingFeatures().signIn && entry && onDeployServer(entry)) {
		noteSignInRefusal({network: data.network, cause: data.sasl, reason: data.reason});
		void navigate("Connect");
		return;
	}

	switchToChannel(network.channels[0]);
});

socket.on("network:presence", function (data) {
	const network = store.getters.findNetwork(data.network);

	if (network) {
		network.presence = data.presence;
	}
});

socket.on("network:status", function (data) {
	const network = store.getters.findNetwork(data.network);

	if (!network) {
		return;
	}

	if (data.connected) {
		delete network.status.downSince;
	} else if (network.status.downSince === undefined) {
		network.status.downSince = Date.now();
	}

	network.status.connected = data.connected;
	network.status.connecting = data.connecting;
	network.status.secure = data.secure;

	// Only while a retry is pending; the key goes with the wait.
	if (data.retryAt !== undefined) {
		network.status.retryAt = data.retryAt;
	} else {
		delete network.status.retryAt;
	}

	// And why that wait: the server's throttle, or no network here.
	if (data.retryReason) {
		network.status.retryReason = data.retryReason;
	} else {
		delete network.status.retryReason;
	}

	// A private conversation to reopen now that we are registered: the one
	// a notification deep link names, or the one the last page had open.
	// Channels arrive with the join burst, a query window only when opened —
	// do that now (the resulting `join` lands on it).
	const pending = getPendingTarget();
	const waitingFor =
		pending !== null && pending.network === data.network
			? pending
			: pendingLanding(data.network);

	if (data.connected && waitingFor && !isChannelTarget(waitingFor.target)) {
		openQuery(network, waitingFor.target);
	}

	if (!data.connected) {
		network.channels.forEach((channel) => {
			channel.users = []; // TODO: untangle this
			channel.state = ChanState.PARTED;
		});
	}
});

socket.on("channel:state", function (data) {
	const channel = store.getters.findChannel(data.chan);

	if (channel) {
		channel.channel.state = data.state;
	}
});

socket.on("network:info", function (data) {
	const network = store.getters.findNetwork(data.uuid);

	if (!network) {
		return;
	}

	for (const key in data) {
		network[key] = data[key];
	}
});

socket.on("network:name", function (data) {
	const network = store.getters.findNetwork(data.uuid);

	if (network) {
		network.name = network.channels[0].name = data.name;
	}
});
