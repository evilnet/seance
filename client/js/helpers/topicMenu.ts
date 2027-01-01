/**
 * What shows a channel's topic (TopicPanel.vue) and edits it (TopicDialog.vue),
 * and who may change it. Apart
 * from topicEdit.ts, which runs without the store.
 */

import eventbus from "../eventbus";
import {clientForNetwork} from "../irc/manager";
import type {ClientNetwork} from "../types";
import {ChanState} from "../../../shared/types/chan";
import {canSetBans} from "./banMenu";

/** The `topic:dialog` eventbus event: a channel and its topic as it stands. */
export interface TopicDialogRequest {
	/** The network's uuid. */
	network: string;
	/** The channel's id and name. */
	channel: number;
	name: string;
	topic: string;
}

/**
 * Whether the server would take a topic from us: a channel without `+t` takes
 * it from anyone in it. Until its modes are in, yes: the server has the last
 * word either way.
 */
export function canSetTopic(
	network: ClientNetwork,
	channel: {name: string; state: ChanState}
): boolean {
	const locked = clientForNetwork(network.uuid)?.findChannel(channel.name)?.topicLocked;
	return channel.state === ChanState.JOINED && (!locked || canSetBans(network, channel.name));
}

/** Slides the topic of a channel on screen, or about to be, down under the header. */
export function showTopic(channel: {id: number}): void {
	eventbus.emit("topic:show", channel.id);
}

/** Opens the editor. */
export function openTopicDialog(
	network: {uuid: string},
	channel: {id: number; name: string; topic: string}
): void {
	const request: TopicDialogRequest = {
		network: network.uuid,
		channel: channel.id,
		name: channel.name,
		topic: channel.topic,
	};
	eventbus.emit("topic:dialog", request);
}
