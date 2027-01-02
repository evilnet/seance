// The Following page's lines (components/Windows/Following.vue): what the
// followed channels and people (js/follows.ts) said, from every conversation
// this page holds, oldest first. Read from the conversations themselves, so an
// edit or a deletion there shows here. Vue-free.

import type {Follow} from "../follows";
import type {ClientChan, ClientMessage, ClientNetwork} from "../types";
import {ChanType} from "../../../shared/types/chan";
import {MessageType} from "../../../shared/types/msg";
import {namesEqual} from "../irc/casemap";

/** The most lines the page draws. */
export const MAX_FEED_LINES = 300;

export interface FeedRun {
	network: ClientNetwork;
	channel: ClientChan;
	messages: ClientMessage[];
}

const SAID: ReadonlySet<MessageType | undefined> = new Set([
	undefined,
	MessageType.MESSAGE,
	MessageType.ACTION,
	MessageType.NOTICE,
]);

const timeOf = (message: ClientMessage) => new Date(message.time).getTime();

/** The followed lines, one run for each stretch from the same conversation. */
export function feedRuns(
	networks: readonly ClientNetwork[],
	follows: readonly Follow[],
	limit = MAX_FEED_LINES
): FeedRun[] {
	const lines: {network: ClientNetwork; channel: ClientChan; message: ClientMessage}[] = [];

	for (const network of networks) {
		const mapping = network.serverOptions.CASEMAPPING;
		const here = follows.filter((f) => f.network === network.uuid);
		const people = here.filter((f) => f.type === "person");

		if (here.length === 0) {
			continue;
		}

		for (const channel of network.channels) {
			if (channel.type !== ChanType.CHANNEL && channel.type !== ChanType.QUERY) {
				continue;
			}

			// A followed person's private conversation is followed whole.
			const whole = here.some(
				(f) =>
					(f.type === "channel") === (channel.type === ChanType.CHANNEL) &&
					namesEqual(f.name, channel.name, mapping)
			);

			for (const message of channel.messages) {
				const nick = message.from?.nick;

				if (
					!nick ||
					!SAID.has(message.type) ||
					message.redacted ||
					message.showInActive ||
					message.supersededBy !== undefined
				) {
					continue;
				}

				// By account where both are known: a nick can pass to someone else.
				if (
					whole ||
					people.some((f) =>
						f.account && message.fromAccount
							? f.account === message.fromAccount
							: namesEqual(f.name, nick, mapping)
					)
				) {
					lines.push({network, channel, message});
				}
			}
		}
	}

	lines.sort((a, b) => timeOf(a.message) - timeOf(b.message) || a.message.id - b.message.id);

	const runs: FeedRun[] = [];

	for (const {network, channel, message} of lines.slice(-limit)) {
		const last = runs[runs.length - 1];

		if (last?.channel === channel) {
			last.messages.push(message);
		} else {
			runs.push({network, channel, messages: [message]});
		}
	}

	return runs;
}
