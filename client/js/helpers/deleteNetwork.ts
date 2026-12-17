// Deleting a saved network, from the end of its editor (Windows/NetworkEdit.vue):
// asked once, then its push subscription goes, the saved entry goes, a live
// connection quits, and a passkey sign-in network signs out of the
// provider too, as the Account page's Sign out does.
import eventbus from "../eventbus";
import socket from "../socket";
import webpush from "../webpush";
import * as saved from "../irc/saved-networks";
import type {SavedNetwork} from "../irc/saved-networks";
import {providerSignOut} from "../signIn";
import type {TypedStore} from "../store";

export function confirmDeleteNetwork(
	store: TypedStore,
	t: (key: string, vars?: Record<string, string | number>) => string,
	network: SavedNetwork,
	onDeleted: () => void
): void {
	eventbus.emit(
		"confirm-dialog",
		{
			title: t("settings.networks.deleteTitle", {name: saved.displayName(network)}),
			text: t("settings.networks.deleteText"),
			button: t("settings.networks.deleteButton"),
		},
		async (confirmed: boolean) => {
			if (!confirmed) {
				return;
			}

			await webpush.unsubscribe(network.uuid);
			saved.remove(network.uuid);
			const current = store.getters.findNetwork(network.uuid);

			if (current) {
				socket.emit("input", {target: current.channels[0].id, text: "/quit"});
			}

			if (network.sasl === "oauthbearer") {
				await providerSignOut();
			}

			onDeleted();
		}
	);
}
