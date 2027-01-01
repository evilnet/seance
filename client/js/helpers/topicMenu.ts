/**
 * What opens a channel's topic (TopicDialog.vue), and who may change it. Apart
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
	/** Opens in the field; otherwise it shows the topic to read. */
	edit: boolean;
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

/** Opens it to read, or with `edit` straight in the field. */
export function openTopicDialog(
	network: {uuid: string},
	channel: {id: number; name: string; topic: string},
	edit: boolean
): void {
	const request: TopicDialogRequest = {
		network: network.uuid,
		channel: channel.id,
		name: channel.name,
		topic: channel.topic,
		edit,
	};
	eventbus.emit("topic:dialog", request);
}
