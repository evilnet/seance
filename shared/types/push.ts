/** One push subscription of an account, as its server lists it (irc/pushList.ts). */
export interface PushSubscriptionRow {
	/** The server's name for it, for removing it. */
	id: string;
	/** Epoch ms of its last REGISTER, which a device repeats each time it connects; 0 when unknown. */
	renewedAt: number;
	/** The push service's URL; undefined when it was too long for the server to say. */
	endpoint?: string;
}
