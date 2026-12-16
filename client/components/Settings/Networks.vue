<template>
	<AccountSettings v-if="!editable" />
	<div v-else class="network-settings">
		<div class="network-settings-heading">
			<div>
				<h2>{{ t("settings.networks.heading") }}</h2>
				<p>{{ t("settings.networks.intro") }}</p>
			</div>
			<router-link v-if="canAddNetwork" class="btn" to="/connect">
				{{ t("settings.networks.add") }}
			</router-link>
		</div>

		<p v-if="networks.length === 0" class="network-settings-empty">
			{{ t("settings.networks.empty") }}
		</p>
		<ul v-else class="network-settings-list">
			<li v-for="network in networks" :key="network.uuid" class="network-settings-item">
				<div class="network-settings-summary">
					<strong
						>{{ displayName(network)
						}}<span
							v-if="syncHome === network.uuid"
							class="network-settings-synced"
							role="img"
							:title="t('settings.sync.badge')"
							:aria-label="t('settings.sync.badge')"
						></span
					></strong>
					<span>{{ network.host }}:{{ network.port }}</span>
					<span :class="['network-settings-status', statusClass(network.uuid)]">
						{{ statusLabel(network.uuid) }}
					</span>
				</div>
				<div class="network-settings-actions">
					<button
						type="button"
						class="btn btn-sm"
						:disabled="isConnecting(network.uuid)"
						@click="connect(network)"
					>
						{{ connectLabel(network.uuid) }}
					</button>
					<router-link class="btn btn-sm" :to="`/settings/networks/${network.uuid}`">
						{{ t("settings.networks.edit") }}
					</router-link>
					<button type="button" class="btn btn-sm btn-danger" @click="remove(network)">
						{{ t("settings.networks.delete") }}
					</button>
				</div>
				<router-link
					v-if="live(network.uuid)"
					:to="{name: 'Avatars', query: {network: network.uuid}}"
					class="network-settings-avatar"
					><Avatar
						:uuid="network.uuid"
						:nick="live(network.uuid)?.nick ?? ''"
						:self="true"
						size="list"
					/>{{ t("avatar.change") }}</router-link
				>
			</li>
		</ul>
	</div>
</template>

<style>
/* A live network's row links to its avatar on the Avatar page. */
.network-settings-item {
	flex-wrap: wrap;
}

.network-settings-avatar {
	flex: 1 0 100%;
	display: inline-flex;
	align-items: center;
	gap: 0.5rem;
	font-size: 0.875rem;
	padding-block: 0.25rem;
}

/* The network this device syncs its settings with (sync/index.ts). */
.network-settings-synced {
	margin-inline-start: 0.5rem;
	color: var(--body-color-muted);
}

.network-settings-synced::before {
	font: normal normal normal 0.875em/1 FontAwesome;
	content: "\f021"; /* https://fontawesome.com/icons/sync?style=solid */
}

.network-settings-heading,
.network-settings-item,
.network-settings-actions {
	display: flex;
	align-items: center;
}

.network-settings-heading {
	justify-content: space-between;
	gap: 20px;
}

.network-settings-heading h2 {
	margin-top: 0; /* the tab's first heading (Windows/Settings.vue) */
	margin-bottom: 5px;
}

.network-settings-heading p {
	margin: 0;
	color: var(--body-color-muted);
}

.network-settings-heading > .btn {
	flex-shrink: 0;
}

.network-settings-empty {
	padding: 20px;
	margin-top: 20px;
	text-align: center;
	border: 1px dashed var(--body-color-muted);
	border-radius: 4px;
	color: var(--body-color-muted);
}

.network-settings-list {
	list-style: none;
	padding: 0;
	margin: 20px 0 0;
}

.network-settings-item {
	justify-content: space-between;
	gap: 15px;
	padding: 14px 0;
	border-bottom: 1px solid rgb(128 128 128 / 25%);
}

.network-settings-summary {
	display: grid;
	min-width: 0;
}

.network-settings-summary > span {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--body-color-muted);
}

.network-settings-status::before {
	content: "●";
	margin-inline-end: 5px;
}

.network-settings-status.is-connected::before {
	color: #2ecc40;
}

.network-settings-status.is-connecting::before {
	color: #f39c12;
}

.network-settings-status.is-disconnected::before {
	color: #999;
}

.network-settings-actions {
	gap: 6px;
	flex-shrink: 0;
}

.network-settings-actions .btn {
	margin: 0;
}

@media (max-width: 600px) {
	.network-settings-item {
		align-items: stretch;
		flex-direction: column;
	}

	.network-settings-actions .btn {
		flex: 1;
		text-align: center;
	}
}
</style>

<script lang="ts">
import {computed, defineComponent, ref} from "vue";
import {brandingFeatures} from "../../js/branding";
import AccountSettings from "./Account.vue";
import Avatar from "../Avatar.vue";
import {syncState} from "../../js/sync";
import eventbus from "../../js/eventbus";
import {createNetwork} from "../../js/irc/manager";
import * as saved from "../../js/irc/saved-networks";
import type {SavedNetwork} from "../../js/irc/saved-networks";
import {switchToChannel} from "../../js/router";
import socket from "../../js/socket";
import {useI18n} from "../../js/i18n";
import {useStore} from "../../js/store";
import webpush from "../../js/webpush";
import {providerSignOut} from "../../js/signIn";

export default defineComponent({
	name: "NetworkSettings",
	components: {
		AccountSettings,
		Avatar,
	},
	setup() {
		const store = useStore();
		const {t} = useI18n();
		// A sign-in deploy that keeps its network as it set it shows the
		// Account page instead of the list (`features.editNetworks`).
		const editable = brandingFeatures(store.state.branding).editNetworks;
		const networks = ref(saved.list());
		const live = (uuid: string) => store.getters.findNetwork(uuid);
		const canAddNetwork = computed(
			() =>
				brandingFeatures(store.state.branding).multiNetwork ||
				(store.state.networks.length === 0 && networks.value.length === 0)
		);
		const isConnecting = (uuid: string) => !!live(uuid)?.status.connecting;

		const statusLabel = (uuid: string) => {
			const status = live(uuid)?.status;
			return status?.connected
				? t("settings.networks.connected")
				: status?.connecting
				? t("settings.networks.connecting")
				: t("settings.networks.disconnected");
		};

		const statusClass = (uuid: string) =>
			live(uuid)?.status.connected
				? "is-connected"
				: live(uuid)?.status.connecting
				? "is-connecting"
				: "is-disconnected";

		const connectLabel = (uuid: string) =>
			live(uuid)?.status.connected
				? t("settings.networks.open")
				: live(uuid)?.status.connecting
				? t("settings.networks.connecting")
				: t("settings.networks.connect");

		const connect = (network: SavedNetwork) => {
			const current = live(network.uuid);

			if (!current) {
				createNetwork(network);
				return;
			}

			if (current.status.connected) {
				switchToChannel(current.channels[0]);
				return;
			}

			if (!current.status.connecting) {
				socket.emit("input", {target: current.channels[0].id, text: "/server"});
			}
		};

		const remove = (network: SavedNetwork) => {
			eventbus.emit(
				"confirm-dialog",
				{
					title: t("settings.networks.deleteTitle", {
						name: saved.displayName(network),
					}),
					text: t("settings.networks.deleteText"),
					button: t("settings.networks.deleteButton"),
				},
				async (confirmed: boolean) => {
					if (!confirmed) {
						return;
					}

					await webpush.unsubscribe(network.uuid);
					saved.remove(network.uuid);
					const current = live(network.uuid);

					if (current) {
						socket.emit("input", {target: current.channels[0].id, text: "/quit"});
					}

					networks.value = saved.list();

					// The network the passkey sign-in was for: removing it signs
					// out of the provider too, as the Account page's Sign out does.
					if (network.sasl === "oauthbearer") {
						await providerSignOut();
					}
				}
			);
		};

		/** This device's sync home: its row carries a mark; the switch is on its details (NetworkEdit.vue). */
		const syncHome = computed(() => syncState.value.home);

		return {
			syncHome,
			editable,
			live,
			networks,
			canAddNetwork,
			isConnecting,
			displayName: saved.displayName,
			statusLabel,
			statusClass,
			connectLabel,
			connect,
			remove,
			t,
		};
	},
});
</script>
