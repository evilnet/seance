/**
 * Services the client→server side of the event bus (`socket.emit(...)`) by
 * routing each emit to the {@link IrcClient} that owns the channel. Kept free
 * of store imports so it can run under mocha; `manager.ts` wires it up with
 * the real registry.
 */

import type {EventBus} from "../socket";
import {t} from "../i18n/core";
import {bouncerRequest} from "./bouncer";
import type {IrcClient} from "./client";
import {listPush, removePush} from "./pushList";
import {requestFill, requestMore} from "./history";
import {requestReplyParent, requestSearch, requestSearchContext} from "./historysearch";
import {changeBans} from "./banList";
import {refreshOper, setSnomask} from "./oper";
import {request} from "./request";
import * as saved from "./saved-networks";
import {effectiveServices} from "./known-networks";
import {forgetLogin} from "./saslTrust";
import {checkServices, servicesBan} from "./services";
import type {ConnectOptions} from "./types";
import type {NetworkMode} from "../helpers/dnd";
import {replyTags} from "./wire";
import {MARKREAD_CONFIRM_MS} from "./handlers/markread";

export interface ClientRegistry {
	clientForChannel(chanId: number): IrcClient | undefined;
	clientForNetwork(uuid: string): IrcClient | undefined;
	allClients(): IrcClient[];
	createNetwork(options: ConnectOptions): IrcClient;
	remove(uuid: string): void;
}

/**
 * What `network:info` carries: the saved entry (what the next connect will
 * use) merged over the live client's view, with the live nick and connection
 * state on top. `undefined` when the uuid is unknown on both sides.
 */
export function networkInfo(
	registry: ClientRegistry,
	uuid: string
): (Record<string, unknown> & {uuid: string}) | undefined {
	const client = registry.clientForNetwork(uuid);
	const stored = saved.get(uuid);

	if (!client && !stored) {
		return undefined;
	}

	return {
		...(client?.editableInfo ?? {}),
		...(stored ?? {}),
		uuid,
		name: stored?.name || client?.name || "",
		nick: client?.nick ?? stored?.nick ?? "",
		connected: client?.isConnected ?? false,
		// Always present, so a store network set back to None loses it too.
		// What the list says of the host stands in where the oper set nothing.
		services: client ? client.services : effectiveServices(stored),
	};
}

export function registerBusHandlers(bus: EventBus, registry: ClientRegistry): void {
	bus.handle("input", ({target, text, reply, edit, language, machineTranslated}) => {
		const client = registry.clientForChannel(target);

		if (client) {
			client.input(target, text, {reply, edit, language, machineTranslated});
		} else {
			// eslint-disable-next-line no-console
			console.warn("[irc] input for unknown channel", target, text);
		}
	});

	// By network + target name rather than channel id: what a notification
	// can still name after the page is gone (the worker's relayed reply, the
	// outbox). Only over a connected client — a reconnecting one would throw.
	bus.handle("send", ({network, target, text, replyTo}) => {
		const client = registry.clientForNetwork(network);

		if (client && client.isConnected) {
			// A notification's reply answers the message it was shown for.
			client.sendMessage(target, text, replyTo ? {tags: replyTags(replyTo)} : {});
		} else {
			// eslint-disable-next-line no-console
			console.warn("[irc] send to a network that is not connected", network, target);
		}
	});

	// The same road for a notification's Mark read: the account's marker
	// for a target the worker names, at the notification's newest message.
	// The worker's relay carries an `id` and is answered once by
	// `markread:sent`, ok only on the server's echo (markReadConfirmed); the
	// outbox drain carries none and is sent as before.
	bus.handle("markread", ({network, target, time, id, timeoutMs}) => {
		const client = registry.clientForNetwork(network);

		if (id === undefined) {
			if (client && client.isConnected) {
				client.markRead(target, time);
			}

			return;
		}

		const answer = (ok: boolean) => bus.dispatch("markread:sent", {network, id, ok});

		if (!client) {
			answer(false);
			return;
		}

		client.markReadConfirmed(target, time, timeoutMs ?? MARKREAD_CONFIRM_MS, answer);
	});

	bus.handle("msg:react", ({target, msgid, text, remove}) => {
		const client = registry.clientForChannel(target);
		const chan = client?.channelById(target);

		if (client && chan) {
			client.react(chan, msgid, text, remove ?? false);
		}
	});

	bus.handle("typing", ({target, state}) => {
		const client = registry.clientForChannel(target);
		const chan = client?.channelById(target);

		if (client && chan) {
			client.typing(chan, state);
		}
	});

	bus.handle("msg:redact", ({target, msgid, reason}) => {
		const client = registry.clientForChannel(target);
		const chan = client?.channelById(target);

		if (client && chan) {
			client.redact(chan, msgid, reason);
		}
	});

	// Web Push (draft/webpush): the browser subscription lives in
	// client/js/webpush.ts; these hand it to the network's server. The
	// echoes / FAILs come back as `webpush:state` (handlers/webpush.ts).
	bus.handle("webpush:register", ({network, endpoint, keys, renewal}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			client.webpushRegister(endpoint, keys, {renewal});
		}
	});

	bus.handle("webpush:unregister", ({network, endpoint}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			client.webpushUnregister(endpoint);
		}
	});

	// Every device's subscription on the account (irc/pushList.ts), answered
	// as `webpush:list` and `webpush:list:removed`.
	bus.handle("webpush:list:ask", ({network}) => {
		const client = registry.clientForNetwork(network);
		void (client ? listPush(client) : Promise.resolve(undefined)).then((subscriptions) =>
			bus.dispatch("webpush:list", {network, subscriptions})
		);
	});

	bus.handle("webpush:list:remove", ({network, id}) => {
		const client = registry.clientForNetwork(network);
		void (client ? removePush(client, id) : Promise.resolve(false)).then((ok) =>
			bus.dispatch("webpush:list:removed", {network, id, ok})
		);
	});

	// Account metadata writes for webpush settings (the payload tier; the
	// mute list is pushMute.ts's). Written private: a public key is listed in
	// everyone's WHOIS of us (nefarious2 m_whois.c), which told the world we
	// are subscribed to push. The server reads the tier whatever its
	// visibility. SET with an empty value deletes the key.
	bus.handle("webpush:metadata", ({network, key, value}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			client.writePayloadTier(key, value);
		}
	});

	// Session visibility (draft/persistence): the Settings panel lists the
	// account's bouncer session(s) (PERSISTENCE LIST) and can end the current
	// one (PERSISTENCE DETACH). The SESSION/ENDOFLIST lines come back as
	// `persistence:sessions` (handlers/persistence.ts). The network uuid is
	// optional — any connected client shows the same account session.
	const persistenceClient = ({network}: {network?: string}) =>
		(network ? registry.clientForNetwork(network) : registry.allClients()[0]) ?? undefined;

	bus.handle("persistence:sessions:list", (params) => {
		persistenceClient(params)?.send("PERSISTENCE LIST");
	});

	// The channel browser (Windows/ChannelBrowser.vue): one LIST per ask,
	// answered as `channel:list` (handlers/list.ts).
	bus.handle("channel:list:ask", ({network, args}) => {
		registry.clientForNetwork(network)?.requestChannelList(args);
	});

	// The user profile (UserCard.vue): a quiet WHOIS, answered as `whois:profile`.
	bus.handle("whois:profile:ask", ({network, nick, fresh}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			client.requestProfile(nick, fresh);
		} else {
			bus.dispatch("whois:profile", {network, nick, status: "unavailable", at: Date.now()});
		}
	});

	// The Bans window and the ban dialog (irc/banList.ts): the list, answered
	// as `channel:bans`, and every change to it.
	bus.handle("channel:bans:ask", ({network, channel}) => {
		registry.clientForNetwork(network)?.requestBanList(channel);
	});

	bus.handle("channel:bans:change", ({network, id, change}) => {
		const client = registry.clientForNetwork(network);

		if (!client) {
			bus.dispatch("channel:bans:changed", {network, id, outcome: "closed"});
			return;
		}

		void changeBans(client, change).then((result) => {
			bus.dispatch("channel:bans:changed", {network, id, ...result});
		});
	});

	bus.handle("persistence:sessions:logout", (params) => {
		persistenceClient(params)?.send("PERSISTENCE DETACH");
	});

	// Oper tools (oper.ts, request.ts): a labeled request whose whole answer
	// comes back raw as `oper:reply` (the UI parses it with the profile), the
	// snomask, a refresh of what OperState holds, and the notice log.
	bus.handle("oper:request", ({network, id, line, untagged, end}) => {
		const client = registry.clientForNetwork(network);

		if (!client) {
			bus.dispatch("oper:reply", {network, id, lines: [], outcome: "closed"});
			return;
		}

		void request(client, line, {untagged, end}).then((reply) => {
			bus.dispatch("oper:reply", {
				network,
				id,
				lines: reply.lines.map((msg) => msg.raw),
				outcome: reply.outcome,
			});
		});
	});

	bus.handle("oper:snomask", ({network, mask}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			void setSnomask(client, mask);
		}
	});

	bus.handle("oper:refresh", ({network}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			void refreshOper(client);
		}
	});

	bus.handle("oper:notices:get", ({network}) => {
		const client = registry.clientForNetwork(network);

		bus.dispatch("oper:notices", {network, entries: client ? client.noticeLog.all() : []});
	});

	// A bouncer's networks (bouncer.ts): the bouncer panel adds, changes or
	// deletes one, labeled, on the control connection.
	bus.handle("bouncer:request", ({network, id, subcommand, netid, attrs}) => {
		const client = registry.clientForNetwork(network);

		if (!client) {
			bus.dispatch("bouncer:replied", {
				network,
				id,
				ok: false,
				error: t("bouncer.cannotChange"),
			});
			return;
		}

		void bouncerRequest(client, subcommand, netid, attrs).then((reply) => {
			bus.dispatch("bouncer:replied", {network, id, ...reply});
		});
	});

	// Services support (services.ts): the edit form's liveness check on the
	// bots, and a G-line or shun asked of the oper service.
	bus.handle("services:check", ({network, id, services}) => {
		const client = registry.clientForNetwork(network);

		if (!client) {
			bus.dispatch("services:checked", {network, id, results: [], failure: "closed"});
			return;
		}

		void checkServices(client, services).then((result) => {
			bus.dispatch("services:checked", {network, id, ...result});
		});
	});

	bus.handle("services:ban", ({network, id, type, mask, seconds, reason}) => {
		const client = registry.clientForNetwork(network);

		if (!client) {
			bus.dispatch("services:banned", {network, id, outcome: "closed"});
			return;
		}

		void servicesBan(client, {type, mask, seconds, reason}).then((reply) => {
			bus.dispatch("services:banned", {network, id, ...reply});
		});
	});

	bus.handle("open", (id) => {
		for (const client of registry.allClients()) {
			client.open(client.channelById(id) ? id : 0);
		}
	});

	bus.handle("read:hold", ({chan, held}) => {
		const channel = registry.clientForChannel(chan)?.channelById(chan);

		if (channel) {
			channel.readHeld = held;
		}
	});

	bus.handle("names", ({target}) => {
		const client = registry.clientForChannel(target);
		const chan = client?.channelById(target);

		if (client && chan) {
			bus.dispatch("names", {
				id: target,
				users: chan.sortedUsers((symbol) => client.prefixRank(symbol)),
			});
		}
	});

	bus.handle("more", ({target, lastId}) => {
		const client = registry.clientForChannel(target);
		const chan = client?.channelById(target);

		// With draft/chathistory the reply follows when the batch closes (or
		// on FAIL / timeout, history.ts). Otherwise answer now, or the channel
		// stays in `historyLoading`.
		if (client && chan && requestMore(client, chan, lastId)) {
			return;
		}

		bus.dispatch("more", {
			chan: target,
			messages: [],
			totalMessages: chan?.shared.totalMessages ?? 0,
		});
	});

	bus.handle("search:request", ({network, requestId, attrs}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			requestSearch(client, requestId, attrs);
		} else {
			bus.dispatch("search:results", {network, requestId, status: "offline", hits: []});
		}
	});

	bus.handle("search:context", ({network, requestId, target, direction, msgid, limit}) => {
		const client = registry.clientForNetwork(network);

		if (client) {
			requestSearchContext(client, requestId, target, direction, msgid, limit);
		} else {
			bus.dispatch("search:context", {network, requestId, status: "offline", messages: []});
		}
	});

	bus.handle("reply:parent", ({chan, msgid}) => {
		const client = registry.clientForChannel(chan);
		const channel = client?.channelById(chan);

		if (client && channel) {
			requestReplyParent(client, channel, msgid);
		}
	});

	bus.handle("history:trim", ({target, ids}) => {
		registry.clientForChannel(target)?.channelById(target)?.forget(ids);
	});

	bus.handle("history:clear", ({target}) => {
		const client = registry.clientForChannel(target);
		const chan = client?.channelById(target);

		if (client && chan) {
			client.clearHistory(chan);
		}
	});

	bus.handle("history:fill", ({target, id}) => {
		const client = registry.clientForChannel(target);
		const chan = client?.channelById(target);

		// Nothing could be asked (offline, refused): the divider's control
		// is released as it was.
		if (client && chan && !requestFill(client, chan, id)) {
			client.setGap(chan, id, !!chan.msgRefs.get(id)?.gap);
		}
	});

	bus.handle("network:get", (uuid) => {
		const info = networkInfo(registry, uuid);

		if (info) {
			bus.dispatch("network:info", info);
		}
	});

	bus.handle("network:edit", (data) => {
		const uuid = String(data.uuid ?? "");
		const client = registry.clientForNetwork(uuid);
		const existing = saved.get(uuid);

		if (!uuid || (!client && !existing)) {
			return;
		}

		// Unsaved live network (e.g. `/server host`): seed from its options,
		// and the mode the lobby dot set (the form posts none it was not given).
		// A password that is not remembered is stored blank, but the client
		// still holds it, and a blank field keeps it (fromForm). save() keeps
		// it off disk unless Remember is on.
		const base = existing
			? {
					...existing,
					saslPassword: existing.saslPassword || client?.nextOptions.saslPassword || "",
			  }
			: saved.normalize({
					...(client?.editableInfo ?? {}),
					uuid,
					presenceMode: client?.presenceMode,
			  });
		const next = saved.fromForm(data, base);
		// A different mode from the form is a choice made now (shared,
		// irc/presenceShare.ts); the same mode posted again is not.
		const was = client?.presenceMode ?? saved.presenceModeOf(existing);
		const modeChosen = saved.presenceModeOf(next) !== was;

		// The time is never the form's: its defaults may be from before a
		// choice made since (another device's, adopted, or the dot's).
		const kept = client?.presenceAt ?? existing?.presenceAt;
		next.presenceAt = modeChosen ? Date.now() : kept;

		saved.save(next);

		// Edited credentials have not proved themselves (saslTrust.ts); the
		// client, when there is one, forgets them again in applySettings.
		if (next.saslAccount !== base?.saslAccount || next.saslPassword !== base?.saslPassword) {
			forgetLogin(uuid);
		}

		if (client) {
			// Host, port, TLS, channels and SASL: applied on the next connect,
			// or right away when the client is idle / waiting to reconnect.
			client.applySettings(saved.toConnectOptions(next));

			// Live-applicable fields: the nick (NICK when connected, local
			// otherwise — `/nick` does both) and the display name.
			if (next.nick && next.nick !== client.nick) {
				client.input(client.lobby.id, `/nick ${next.nick}`);
			}

			if (next.name && next.name !== client.name) {
				client.setNetworkName(next.name);
			}

			// Services support applies at once: the feed and the ban path read it live.
			client.setServices(effectiveServices(next));
			client.setPresenceMode(
				saved.presenceModeOf(next),
				modeChosen ? next.presenceAt : undefined
			);
		}

		const info = networkInfo(registry, uuid);

		if (info) {
			bus.dispatch("network:info", info);
		}
	});

	// The lobby row's presence dot (NetworkLobby.vue), the network form and
	// another device's DND Off: a choice made on this device, applied at
	// once, stamped with its time and shared (irc/presenceShare.ts), and
	// saved when the network is a saved one.
	const setPresenceMode = (network: string, mode: NetworkMode): void => {
		const client = registry.clientForNetwork(network);
		const existing = saved.get(network);
		const at = Date.now();

		if (existing) {
			saved.save({
				...existing,
				presenceMode: mode === "global" ? undefined : mode,
				presenceAt: at,
			});
		}

		client?.setPresenceMode(mode, at);
	};

	bus.handle("network:presence-mode", ({network, mode}) => setPresenceMode(network, mode));

	// `dnd:cleared` (another device's DND Off, irc/pushMute.ts) leaves the
	// network modes alone: a mode is the shared choice (irc/presenceShare.ts),
	// and a device that leaves mode dnd sends its new mode itself. Turning it
	// to auto here stamped a newer choice than the one that cleared the mute,
	// and every device adopted auto. client/js/dnd.ts turns this device's own
	// DND off on it.

	// A newer choice from another device, adopted (irc/presenceShare.ts):
	// saved, so the next load declares it.
	bus.on("network:presence-shared", ({network, mode, at}) => {
		const existing = saved.get(network);

		if (existing) {
			saved.save({
				...existing,
				presenceMode: mode === "global" ? undefined : mode,
				presenceAt: at,
			});
		}
	});

	bus.handle("network:new", (data) => {
		registry.createNetwork(data as ConnectOptions);
	});

	bus.on("quit", ({network}) => {
		registry.remove(network);
	});
}
