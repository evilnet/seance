/**
 * Editing a channel's topic: what opens the dialog (TopicDialog.vue) and what
 * it sends. Vue-free for test/helpers/topicEdit.ts.
 */

import eventbus from "../eventbus";
import {utf8ByteLength} from "../irc/message";
import {trailingLine} from "../irc/wire";
import {lineBudget} from "./operLine";

/** The `topic:dialog` eventbus event: a channel and its topic as it stands. */
export interface TopicDialogRequest {
	/** The network's uuid. */
	network: string;
	/** The channel's id and name. */
	channel: number;
	name: string;
	topic: string;
}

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

/** A topic is one line: a pasted line break becomes a space. */
export function oneLine(text: string): string {
	return text.replace(/\s*[\r\n]+\s*/g, " ");
}

/**
 * The command that sets it. The channel is named, or a topic beginning with a
 * channel's name would be set there; an empty /topic only asks.
 */
export function topicCommand(channel: string, topic: string): string {
	return topic.trim() ? `/topic ${channel} ${topic}` : "/cleartopic";
}

/** Bytes over what the line, or the server's TOPICLEN when it says one, takes. */
export function topicOverflow(channel: string, topic: string, limit: number): number {
	return Math.max(
		lineBudget(trailingLine("TOPIC", [channel, topic])).over,
		limit > 0 ? utf8ByteLength(topic) - limit : 0
	);
}
