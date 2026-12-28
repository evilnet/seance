/**
 * The push subscriptions an account has on its server, whichever device made
 * them: nefarious2's `WEBPUSH LIST` and `WEBPUSH UNREGISTER <id>`, which it
 * answers only for a connection that holds `evilnet.github.io/webpush-manage`
 * (any other is refused with the FAIL of an unknown subcommand). Settings →
 * Notifications shows them (components/Settings/PushDevices.vue). The answers
 * are read here and never reach handlers/webpush.ts, which is about this
 * device's own subscription: a refusal must not read as push being blocked.
 */

import type {PushSubscriptionRow} from "../../../shared/types/push";
import type {IrcClient} from "./client";
import {canRequest, request, type ReplyUnit} from "./request";

export const WEBPUSH_MANAGE_CAP = "evilnet.github.io/webpush-manage";

/** Whether the account's subscriptions can be listed and removed over `client`. */
export function canManagePush(client: IrcClient): boolean {
	return client.caps.hasCapability(WEBPUSH_MANAGE_CAP) && canRequest(client);
}

/**
 * The rows of a `LIST` answer, the most recently renewed first: a line
 * `LIST <id> <renewed> <endpoint>` each, the endpoint `*` when it was too long
 * for one, then `LIST *`. Undefined without that last line: a list that did
 * not finish is not a list.
 */
export function parsePushList({lines}: ReplyUnit): PushSubscriptionRow[] | undefined {
	const rows: PushSubscriptionRow[] = [];
	let ended = false;

	for (const {command, params} of lines) {
		if (command !== "WEBPUSH" || params[0]?.toUpperCase() !== "LIST") {
			continue;
		}

		const [, id = "", renewed = "", endpoint = "*"] = params;

		if (id === "*") {
			ended = true;
		} else if (id) {
			rows.push({
				id,
				renewedAt: (Number(renewed) || 0) * 1000,
				endpoint: endpoint === "*" ? undefined : endpoint,
			});
		}
	}

	return ended ? rows.sort((a, b) => b.renewedAt - a.renewedAt) : undefined;
}

/** The account's subscriptions; undefined when they could not be read. */
export async function listPush(client: IrcClient): Promise<PushSubscriptionRow[] | undefined> {
	return canManagePush(client) ? parsePushList(await request(client, "WEBPUSH LIST")) : undefined;
}

/** Remove the subscription `LIST` showed as `id`; whether the server did. */
export async function removePush(client: IrcClient, id: string): Promise<boolean> {
	// An id from the server, but the line must stay one command, and `*`
	// would remove them all.
	if (!canManagePush(client) || !/^[0-9a-f]+$/i.test(id)) {
		return false;
	}

	const {lines} = await request(client, `WEBPUSH UNREGISTER ${id}`);
	return lines.some(
		({command, params}) => command === "WEBPUSH" && params[0]?.toUpperCase() === "UNREGISTER"
	);
}
