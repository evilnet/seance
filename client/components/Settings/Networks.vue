<template>
	<AccountSettings v-if="!editable" />
	<div v-else class="network-settings">
		<!-- You, as the first live network knows you: your avatar, your
		     nick, and the way to change the avatar. -->
		<div v-if="me" class="network-settings-me">
			<Avatar :uuid="me.uuid" :nick="me.nick" :self="true" size="large" />
			<div class="network-settings-me-text">
				<strong dir="auto">{{ me.nick }}</strong>
				<router-link :to="{name: 'Avatars', query: {network: me.uuid}}">{{
					t("avatar.change")
				}}</router-link>
			</div>
		</div>

		<h2 class="network-settings-heading">{{ t("settings.networks.heading") }}</h2>
		<p v-if="networks.length === 0" class="network-settings-empty">
			{{ t("settings.networks.empty") }}
		</p>
		<div class="card settings-list network-settings-list">
			<!-- A row is one link to the network's editor, stretched over the
			     row; Connect, where it is offered, sits above that link. -->
			<div v-for="network in networks" :key="network.uuid" class="network-settings-item">
				<span :class="['network-settings-dot', statusClass(network.uuid)]" />
				<router-link
					class="network-settings-open"
					:to="`/settings/networks/${network.uuid}`"
					:aria-label="t('settings.networks.editAria', {name: displayName(network)})"
				>
					<span class="network-settings-name" dir="auto"
						>{{ displayName(network)
						}}<span
							v-if="syncHome === network.uuid"
							class="network-settings-synced"
							role="img"
							:title="t('settings.sync.badge')"
							:aria-label="t('settings.sync.badge')"
						></span
					></span>
					<span class="network-settings-sub">
						{{ network.host }}:{{ network.port }} ·
						<span :class="['network-settings-status', statusClass(network.uuid)]">{{
							statusLabel(network.uuid)
						}}</span>
					</span>
				</router-link>
				<button
					v-if="!live(network.uuid)?.status.connected"
					type="button"
					class="btn btn-sm network-settings-connect"
					:disabled="isConnecting(network.uuid)"
					@click="connect(network)"
				>
					{{ connectLabel(network.uuid) }}
				</button>
			</div>
			<router-link
				v-if="canAddNetwork"
				class="settings-action network-settings-add"
				to="/connect"
			>
				{{ t("settings.networks.add") }}
			</router-link>
		</div>
		<p class="settings-list-foot">{{ t("settings.networks.intro") }}</p>
	</div>
</template>

<style>
/* Settings → Account: you at the top, then the networks as a grouped list,
 * each row opening its editor. */
.network-settings-me {
	display: flex;
	align-items: center;
	gap: 1rem;
	margin-bottom: 0.5rem;
}

.network-settings-me .avatar,
.network-settings-me > :first-child {
	flex: none;
}

.network-settings-me-text {
	display: grid;
	gap: 0.125rem;
	min-width: 0;
}

.network-settings-me-text strong {
	font-size: 1.25rem;
	overflow: hidden;
	text-overflow: ellipsis;
}

#settings .settings-modal-body .network-settings-heading {
	margin-top: 1.5rem;
}

#settings .settings-modal-body .network-settings > .network-settings-heading:first-child {
	margin-top: 0;
}

.network-settings-item {
	position: relative;
	display: flex;
	align-items: center;
	gap: 0.75rem;
	padding: 0.625rem 2.25rem 0.625rem 1rem;
}

/* The chevron: the row goes on to the network's editor. */
.network-settings-item::after {
	content: "";
	position: absolute;
	inset-inline-end: 1.25rem;
	top: 50%;
	width: 0.45rem;
	height: 0.45rem;
	border-block-start: 2px solid var(--body-color-muted);
	border-inline-end: 2px solid var(--body-color-muted);
	transform: translateY(-50%) rotate(45deg);
	pointer-events: none;
}

[dir="rtl"] .network-settings-item::after {
	transform: translateY(-50%) rotate(-45deg);
}

.network-settings-open {
	display: grid;
	flex: 1 1 auto;
	min-width: 0;
	color: inherit;
	text-decoration: none;
}

.network-settings-open::before {
	content: "";
	position: absolute;
	inset: 0;
	border-radius: inherit;
}

.network-settings-item:hover {
	background: color-mix(in srgb, var(--body-color) 4%, transparent);
}

.network-settings-open:focus-visible {
	outline: none;
}

.network-settings-open:focus-visible::before {
	outline: 2px solid var(--button-color);
	outline-offset: -2px;
}

.network-settings-name {
	font-weight: 600;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.network-settings-sub {
	overflow: hidden;
	color: var(--body-color-muted);
	font-size: 0.875rem;
	text-overflow: ellipsis;
	white-space: nowrap;
}

#settings .settings-modal-body .network-settings-connect {
	position: relative;
	z-index: 1;
	flex: none;
	margin: 0;
	padding: 0.375rem 0.75rem;
	font-size: 0.8125rem;
}

/* Add network lines up with the names above it, a plus where their
 * status dots are. */
#settings .settings-modal-body .settings-list > .network-settings-add {
	position: relative;
	padding-inline-start: calc(1rem + 0.6rem + 0.75rem);
}

#settings .settings-modal-body .settings-list > .network-settings-add::before {
	content: "+";
	position: absolute;
	inset-inline-start: 1rem;
	width: 0.6rem;
	font-weight: 600;
	text-align: center;
}

.network-settings-dot {
	flex: none;
	width: 0.6rem;
	height: 0.6rem;
	border-radius: 50%;
	background: #999;
}

.network-settings-dot.is-connected {
	background: #2ecc40;
}

.network-settings-dot.is-connecting {
	background: #f39c12;
}

#settings .settings-modal-body .settings-list > .network-settings-add {
	text-decoration: none;
}

/* The network this device syncs its settings with (sync/index.ts). */
.network-settings-synced {
	margin-inline-start: 0.5rem;
	color: var(--body-color-muted);
	font-weight: normal;
}

.network-settings-synced::before {
	font: normal normal normal 0.875em/1 FontAwesome;
	content: "\f021"; /* https://fontawesome.com/icons/sync?style=solid */
}

.network-settings-empty {
	margin-top: 0;
	color: var(--body-color-muted);
}
</style>

<script lang="ts">
import {computed, defineComponent} from "vue";
import {brandingFeatures} from "../../js/branding";
import AccountSettings from "./Account.vue";
import Avatar from "../Avatar.vue";
import {syncState} from "../../js/sync";
import {connectSaved} from "../../js/favoriteActions";
import useSavedNetworks from "../../js/hooks/use-saved-networks";
import * as saved from "../../js/irc/saved-networks";
import type {SavedNetwork} from "../../js/irc/saved-networks";
import {switchToChannel} from "../../js/router";
import socket from "../../js/socket";
import {useI18n} from "../../js/i18n";
import {useStore} from "../../js/store";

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
		const networks = useSavedNetworks();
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
			live(uuid)?.status.connecting
				? t("settings.networks.connecting")
				: t("settings.networks.connect");

		const connect = (network: SavedNetwork) => {
			const current = live(network.uuid);

			if (!current) {
				connectSaved(network.uuid);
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

		/** You: the first connected network's nick and avatar. */
		const me = computed(() => {
			const network = store.state.networks.find((n) => n.status.connected);
			return network ? {uuid: network.uuid, nick: network.nick} : null;
		});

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
			me,
			t,
		};
	},
});
</script>
