<template>
	<div
		id="connect"
		:class="['window', 'form-cards', {'link-approval': fromLink}]"
		:role="fromLink ? 'dialog' : 'tabpanel'"
		:aria-modal="fromLink ? 'true' : undefined"
		:aria-label="ariaLabel"
	>
		<div v-if="!fromLink" class="header" :data-tauri-drag-region="dragRegion">
			<SidebarToggle />
		</div>
		<form
			v-if="signInMode"
			class="container sign-in"
			method="post"
			action=""
			@submit.prevent="onSubmit"
		>
			<h1 class="title">{{ t("connect.signInTitle") }}</h1>

			<div v-if="linkNotice" class="connect-notice connect-link-notice">
				{{ linkNotice }}
			</div>

			<p v-if="signInIntro" class="sign-in-intro">{{ signInIntro }}</p>

			<div class="card form-group">
				<div class="connect-row">
					<label for="connect:saslAccount">{{ t("connect.account") }}</label>
					<input
						id="connect:saslAccount"
						v-model.trim="form.saslAccount"
						dir="auto"
						class="input"
						name="saslAccount"
						maxlength="100"
						autocomplete="username"
						required
					/>
				</div>
				<div class="connect-row">
					<label for="connect:saslPassword">{{ t("connect.password") }}</label>
					<RevealPassword
						v-slot:default="slotProps"
						class="input-wrap password-container"
					>
						<input
							id="connect:saslPassword"
							ref="passwordInput"
							v-model="form.saslPassword"
							dir="auto"
							class="input"
							:type="slotProps.isVisible ? 'text' : 'password'"
							name="saslPassword"
							maxlength="300"
							autocomplete="current-password"
							required
						/>
					</RevealPassword>
				</div>
				<label v-if="showSavedNetworks" class="opt">
					<input v-model="rememberMe" v-switch type="checkbox" name="rememberMe" />
					{{ t("connect.rememberMe") }}
				</label>
			</div>

			<div v-if="notice" class="connect-notice">{{ notice }}</div>
			<div v-if="submitted" class="connect-notice">
				{{
					t("connect.connectingAs", {
						nick: submitted.nick,
						network: networkLabel,
					})
				}}
			</div>

			<div :class="['form-submit', {'link-approval-buttons': fromLink}]">
				<button v-if="fromLink" type="button" class="btn btn-cancel" @click="cancelLink">
					{{ t("connect.notNow") }}
				</button>
				<button type="submit" class="btn btn-confirm btn-signin">
					{{ t("connect.signInSubmit") }}
				</button>
			</div>

			<template v-if="passkeyOffered">
				<p class="sign-in-or">{{ t("connect.signInOr") }}</p>
				<button
					type="button"
					class="btn btn-cancel btn-passkey"
					:disabled="passkeyBusy"
					@click="onPasskey"
				>
					{{ t("connect.passkeySubmit") }}
				</button>
			</template>

			<p v-if="registerLink" class="sign-in-register">
				<a :href="registerLink" target="_blank" rel="noopener">{{
					t("connect.register")
				}}</a>
			</p>

			<template v-if="guestAccess">
				<h2 class="sign-in-guest">{{ t("connect.guestTitle") }}</h2>
				<div class="card form-group">
					<div class="connect-row">
						<label for="connect:guestNick">{{ t("connect.nick") }}</label>
						<input
							id="connect:guestNick"
							v-model.trim="guestNick"
							dir="auto"
							class="input nick"
							name="guestNick"
							pattern="[^\s:!@]+"
							maxlength="100"
							@keydown.enter.prevent="onGuestEnter"
						/>
					</div>
				</div>

				<button type="button" class="btn btn-cancel btn-guest" @click="onGuest">
					{{ t("connect.guestSubmit") }}
				</button>
			</template>
		</form>
		<form v-else class="container" method="post" action="" @submit.prevent="onSubmit">
			<h1 class="title">
				{{ fromLink ? t("connect.newServerTitle") : t("connect.title") }}
			</h1>

			<div v-if="linkNotice" class="connect-notice connect-link-notice">
				{{ linkNotice }}
			</div>

			<div v-if="linkCleartext" class="connect-notice connect-link-notice">
				{{ t("connect.linkCleartext") }}
			</div>

			<h2 v-if="!hostLocked">{{ t("connect.server") }}</h2>
			<div class="card form-group">
				<div v-if="hostLocked" class="connect-row connect-network">
					<label>{{ t("connect.network") }}</label>
					<div class="input-wrap">
						<strong>{{ networkLabel }}</strong>
					</div>
				</div>
				<!--
				Networks Seance knows (irc/known-networks.ts): picking one fills
				the server fields, and typing another server is still "Another
				server". Not on a link's form, which already names its server.
			-->
				<div v-if="showKnownNetworks" class="connect-row">
					<label for="connect:knownNetwork">{{ t("connect.network") }}</label>
					<div class="input-wrap">
						<select
							id="connect:knownNetwork"
							v-model="knownNetwork"
							class="input"
							name="knownNetwork"
						>
							<option value="">{{ t("connect.knownNetwork.other") }}</option>
							<option
								v-for="known in KNOWN_NETWORKS"
								:key="known.id"
								:value="known.id"
							>
								{{ known.name }}
							</option>
						</select>
					</div>
				</div>
				<div v-if="!hostLocked" class="connect-row">
					<label for="connect:host">{{ t("connect.server") }}</label>
					<div class="input-wrap">
						<input
							id="connect:host"
							v-model.trim="form.host"
							dir="auto"
							class="input"
							name="host"
							:aria-label="serverAddressLabel"
							placeholder="irc.example.org"
							autocapitalize="off"
							:autocorrect.attr="'off'"
							spellcheck="false"
							maxlength="255"
							required
						/>
						<span id="connect:portseparator">:</span>
						<input
							id="connect:port"
							v-model.number="(form.port as number | '')"
							dir="auto"
							class="input"
							type="number"
							min="1"
							max="65535"
							name="port"
							:aria-label="serverPortLabel"
							required
						/>
					</div>
				</div>
				<div v-if="!hostLocked && canUseTcp" class="connect-row">
					<label for="connect:transport">{{ t("connect.connection") }}</label>
					<div class="input-wrap">
						<select
							id="connect:transport"
							v-model="connection"
							class="input"
							name="transport"
						>
							<option value="websocket">
								{{ t("connect.connection.websocket") }}
							</option>
							<option value="tcp">{{ t("connect.connection.tcp") }}</option>
						</select>
					</div>
				</div>
				<label v-if="!hostLocked" class="opt">
					<input v-model="form.tls" v-switch type="checkbox" name="tls" />
					{{ t("connect.useTls") }}
				</label>
			</div>

			<h2>{{ t("connect.user") }}</h2>
			<div class="card form-group">
				<div class="connect-row">
					<label for="connect:nick">{{ t("connect.nick") }}</label>
					<input
						id="connect:nick"
						v-model.trim="form.nick"
						dir="auto"
						class="input nick"
						name="nick"
						pattern="[^\s:!@]+"
						maxlength="100"
						autocapitalize="off"
						:autocorrect.attr="'off'"
						spellcheck="false"
						required
					/>
				</div>
				<div class="connect-row">
					<label for="connect:channels">{{ t("connect.channels") }}</label>
					<input
						id="connect:channels"
						v-model.trim="form.join"
						dir="auto"
						class="input"
						name="join"
						:placeholder="channelsPlaceholder"
						autocapitalize="off"
						:autocorrect.attr="'off'"
						spellcheck="false"
					/>
				</div>
			</div>

			<h2 id="label-auth">{{ t("connect.authentication") }}</h2>
			<div class="card form-group" role="group" aria-labelledby="label-auth">
				<label class="opt">
					<input v-model="showSasl" v-switch type="checkbox" name="sasl" />
					{{ t("connect.saslToggle") }}
				</label>
				<div v-if="passkeyOffered && !showSasl && onDeployServer" class="connect-row">
					<label></label>
					<div class="input-wrap">
						<button
							type="button"
							class="btn btn-cancel btn-passkey"
							:disabled="passkeyBusy"
							@click="onPasskey"
						>
							{{ t("connect.passkeySubmit") }}
						</button>
					</div>
				</div>
				<template v-if="showSasl">
					<div class="connect-row">
						<label for="connect:saslAccount">{{ t("connect.account") }}</label>
						<input
							id="connect:saslAccount"
							v-model.trim="form.saslAccount"
							dir="auto"
							class="input"
							name="saslAccount"
							maxlength="100"
							autocomplete="username"
							autocapitalize="off"
							:autocorrect.attr="'off'"
							spellcheck="false"
							required
						/>
					</div>
					<div class="connect-row">
						<label for="connect:saslPassword">{{ t("connect.password") }}</label>
						<RevealPassword
							v-slot:default="slotProps"
							class="input-wrap password-container"
						>
							<input
								id="connect:saslPassword"
								ref="passwordInput"
								v-model="form.saslPassword"
								dir="auto"
								class="input"
								:type="slotProps.isVisible ? 'text' : 'password'"
								name="saslPassword"
								maxlength="300"
								autocomplete="current-password"
								required
							/>
						</RevealPassword>
					</div>
					<label class="opt">
						<input v-model="pushEnabled" v-switch type="checkbox" name="pushEnabled" />
						{{ t("connect.pushNotifications") }}
					</label>
				</template>

				<!-- PASS before registration: bouncers without client SASL (ZNC).
			     A locked host still shows it for a saved entry that has one. -->
				<template v-if="!hostLocked || showServerPassword">
					<label class="opt">
						<input
							v-model="showServerPassword"
							v-switch
							type="checkbox"
							name="hasServerPassword"
						/>
						{{ t("form.serverPasswordToggle") }}
						<span
							class="tooltipped tooltipped-n tooltipped-no-delay"
							:aria-label="serverPasswordHelp"
						>
							<button class="extra-help" type="button" />
						</span>
					</label>
					<div v-if="showServerPassword" class="connect-row">
						<label for="connect:serverPassword">{{ t("form.serverPassword") }}</label>
						<RevealPassword
							v-slot:default="slotProps"
							class="input-wrap password-container"
						>
							<input
								id="connect:serverPassword"
								ref="serverPasswordInput"
								v-model="form.serverPassword"
								dir="auto"
								class="input"
								:type="slotProps.isVisible ? 'text' : 'password'"
								name="serverPassword"
								maxlength="300"
								autocomplete="off"
								required
							/>
						</RevealPassword>
					</div>
				</template>
				<label v-if="showSavedNetworks && (showSasl || showServerPassword)" class="opt">
					<input
						v-model="rememberPassword"
						v-switch
						type="checkbox"
						name="rememberPassword"
					/>
					{{ t("connect.rememberPassword") }}
				</label>

				<label class="opt">
					<input
						v-model="notifyEnabled"
						v-switch
						type="checkbox"
						name="notifyEnabled"
						@change="onNotifyToggle"
					/>
					{{ t("connect.browserNotifications") }}
				</label>

				<label v-if="showSavedNetworks" class="opt">
					<input v-model="autoconnect" v-switch type="checkbox" name="autoconnect" />
					{{ t("connect.autoconnect") }}
				</label>
			</div>

			<div v-if="notice" class="connect-notice">{{ notice }}</div>
			<div v-if="submitted" class="connect-notice">
				{{
					t("connect.connectingAs", {
						nick: submitted.nick,
						network: `${submitted.host}:${submitted.port}`,
					})
				}}
			</div>

			<div :class="['form-submit', {'link-approval-buttons': fromLink}]">
				<button v-if="fromLink" type="button" class="btn btn-cancel" @click="cancelLink">
					{{ t("connect.notNow") }}
				</button>
				<button type="submit" class="btn btn-confirm">{{ t("connect.submit") }}</button>
			</div>
		</form>
	</div>
</template>

<style>
#connect .connect-notice {
	padding: 10px;
	margin-bottom: 10px;
	border-radius: 2px;
	background-color: #d9edf7;
	color: #31708f;
}

#connect .connect-link-notice {
	background-color: #fcf8e3;
	color: #8a6d3b;
}

#connect.link-approval {
	position: fixed;
	inset: 0;
	z-index: 999;
	background: var(--overlay-bg-color);
	padding: 1.25rem;
}

#connect.link-approval .container {
	width: min(35rem, 100%);
	margin: auto;
	padding: 1.5rem;
	border: 1px solid color-mix(in oklab, var(--body-color) 20%, transparent);
	border-radius: 0.75rem;
	background: var(--window-bg-color);
}

#connect .link-approval-buttons {
	display: flex;
	gap: 0.75rem;
}

#connect .link-approval-buttons .btn {
	flex: 1;
}

/* The sign-in panel: the same rows, with the guest half set apart by a rule
 * so the two ways in read as two choices rather than one long form. */
#connect .sign-in-intro {
	margin: 0 0 1.25rem;
	color: var(--body-color-muted, inherit);
}

/* Sign-up sits under Sign in, for whoever has no account yet: quiet, one
 * line, before the guest half's rule. */
#connect .sign-in-register {
	margin-block: 1rem 0;
}

#connect .sign-in-guest {
	margin-top: 2rem;
}

/* "or" between the password form and the passkey button: the same account,
 * a second way in, so it stays in the account half above the guest rule. */
#connect .sign-in-or {
	margin-block: 0.75rem;
	color: var(--body-color-muted, inherit);
}

/* The language row: a quiet utility at the bottom of the form, not one of
 * the connect fields. Its copy is long (the label carries a gloss), so it
 * takes the full row width instead of the 25% field-label column, muted. */
#connect .connect-locale {
	display: block;
	margin-top: 0.625rem;
}

#connect .connect-locale label {
	width: 100%;
	margin-top: 0;
	margin-bottom: 0.375rem;
	color: var(--body-color-muted, inherit);
}

/* The page around the cards (NetworkForm.vue draws the cards, for this form
 * and for a saved network's): a heading as the settings have it, and the one
 * main button on a bar of its own at the bottom, in view however long the
 * form is. */
#viewport #connect.form-cards .container {
	width: min(35rem, 100%);
	box-sizing: border-box;
	padding-inline: 1rem;
}

#viewport #connect.form-cards h1.title {
	margin-block: 0 1rem;
	font-size: 1.5rem;
}

/* On a phone the title is in the header, beside the menu button, where a
 * channel's name is (the same list as PHONE_LAYOUT_QUERY, helpers/device.ts). */
@media (max-width: 480px),
	(max-width: 768px) and (pointer: coarse),
	(max-height: 500px) and (hover: none) and (pointer: coarse) {
	#viewport #connect.form-cards:not(.link-approval, .network-form-embedded) .header {
		overflow: visible;
	}

	#viewport #connect.form-cards:not(.link-approval, .network-form-embedded) .header .lt {
		--header-button-size: min(2.5rem, 56px);

		font-size: min(1.0625rem, 24px);
		z-index: 1;
	}

	#viewport #connect.form-cards:not(.link-approval, .network-form-embedded) h1.title {
		margin-block: -3rem 0.5rem;
		padding-inline-start: calc(min(2.5rem, 56px) + 12px - 1rem);
		font-size: 1.0625rem;
		line-height: 3rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
}

#viewport #connect.form-cards h2 {
	margin: 1.5rem 0 0.5rem;
	padding: 0;
	border: 0;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
	font-weight: 600;
	letter-spacing: 0.05em;
	text-transform: uppercase;
}

#viewport #connect.form-cards .connect-notice {
	padding: 0.75rem 1rem;
	border-radius: 0.75rem;
}

#viewport #connect.form-cards .btn {
	margin: 0;
	min-height: 3rem;
}

#viewport #connect.form-cards .form-submit {
	position: sticky;
	bottom: 0;
	z-index: 1;
	margin-top: 1rem;
	padding-block: 0.75rem max(0.75rem, var(--inset-inner-bottom, 0px));
	background: var(--window-bg-color);
}

/* A field the browser brings into view (the first one left empty) keeps
 * clear of the bar. */
#connect.form-cards {
	scroll-padding-block: 1rem 6rem;
}

/* With the keyboard up the bar would cover the field being typed in. */
@media (pointer: coarse) {
	#viewport
		#connect.form-cards
		form:has(:is(input:not([type="checkbox"]), select):focus)
		.form-submit {
		position: static;
	}
}

/* On a phone a link's question is the whole screen: the form is too long
 * for a card with a margin round it. */
@media (max-width: 480px) {
	#connect.link-approval {
		padding: 0;
		background: var(--window-bg-color);
	}

	#connect.link-approval .container {
		margin: 0;
		padding: 1.25rem 1rem 0;
		border: 0;
		border-radius: 0;
	}
}
</style>

<script lang="ts">
import {computed, defineComponent, onMounted, reactive, ref, watch} from "vue";

import {useStore} from "../../js/store";
import {brandingFeatures, expandNick, nickFromAccount} from "../../js/branding";
import {autoconnectSavedNetworks, clientForNetwork, createNetwork} from "../../js/irc/manager";
import * as saved from "../../js/irc/saved-networks";
import {defaultPort, isSuggestedPort, SavedNetwork} from "../../js/irc/saved-networks";
import {isShell, macDragRegion} from "../../js/helpers/shell";
import {isImeComposing} from "../../js/helpers/ime";
import {mergeJoinLists} from "../../js/helpers/linkTarget";
import {askNativeAlertPermission, nativeAlertsAvailable} from "../../js/helpers/nativeAlerts";
import {router, switchToChannel} from "../../js/router";
import {useI18n} from "../../js/i18n";
import type {ConnectOptions} from "../../js/irc/types";
import {KNOWN_NETWORKS, knownNetworkById} from "../../js/irc/known-networks";
import {
	beginProviderSignIn,
	providerSignInAvailable,
	providerSignInFor,
	takeSignInFailure,
} from "../../js/signIn";
import {
	pendingSignInRefusal,
	signInServiceDown,
	takeSignInRefusal,
} from "../../js/helpers/signInRefusal";
import type {ConfigNetDefaults} from "../../../shared/types/config";
import RevealPassword from "../RevealPassword.vue";
import SidebarToggle from "../SidebarToggle.vue";

export type {ConnectOptions};

/**
 * URL parameters that pre-fill the form (and so beat the last-used entry).
 * `saslPassword` is deliberately not accepted: a link must not carry secrets
 * (docs/projects/irc-link-new-server-dialog.md).
 */
const CONNECT_PARAMS = [
	"host",
	"port",
	"tls",
	"transport",
	"nick",
	"join",
	"channels",
	"saslAccount",
];

export default defineComponent({
	name: "Connect",
	components: {
		RevealPassword,
		SidebarToggle,
	},
	props: {
		queryParams: Object,
	},
	setup(props) {
		const store = useStore();
		// Branding is loaded before the app renders, so a snapshot is enough.
		const branding = store.state.branding;
		const features = brandingFeatures(branding);
		const network = branding.defaultNetwork;
		const defaults = store.state.serverConfiguration?.defaults as ConfigNetDefaults | undefined;
		// Every label here — including the branding-catalog keys — speaks
		// through useI18n's t: reactive on a locale change, and the deploy's
		// `strings` overrides still win there (useI18n applies them ahead of
		// the catalog lookup, the same rule brandingString applied).
		const {t} = useI18n();
		// Bound attributes read computeds, not inline calls, so the key stays
		// double-quoted for the pot↔call-site check.
		const ariaLabel = computed(() => t("connect.ariaLabel"));
		const serverAddressLabel = computed(() => t("connect.serverAddress"));
		const serverPortLabel = computed(() => t("connect.serverPort"));
		const channelsPlaceholder = computed(() => t("connect.channelsPlaceholder"));
		const serverPasswordHelp = computed(() => t("form.serverPasswordHelp"));
		const tls = network?.tls ?? defaults?.tls ?? true;
		// The server the deploy points at. Pinned when the host is locked.
		const server = {
			host: network?.host || defaults?.host || "",
			port:
				network?.port ??
				// 6697 is TheLounge's plain-IRC default; not meaningful over WebSocket.
				(defaults?.port && defaults.port !== 6697 ? defaults.port : defaultPort(tls)),
			tls,
		};
		const form = reactive<ConnectOptions>({
			...server,
			nick: network?.nick ? expandNick(network.nick) : defaults?.nick || "",
			join: network?.channels?.join(", ") || defaults?.join || "",
			sasl: defaults?.sasl === "plain" ? "plain" : "",
			saslAccount: defaults?.saslAccount || "",
			saslPassword: defaults?.saslPassword || "",
			serverPassword: "",
		});

		// `lockHost` hides the server fields; `allowCustomServer: false` does the
		// same and additionally ignores any other host from saved networks or
		// URL parameters.
		const hostLocked = !!network && (network.lockHost === true || !features.allowCustomServer);
		const networkLabel = network?.name || server.host;
		const showSavedNetworks = features.saveNetworks;

		const pinServer = () => {
			if (hostLocked) {
				Object.assign(form, server);
				form.transport = "websocket"; // the deploy's server is a WebSocket one
			}
		};

		// The one kind of connection with two suggested ports: switching away
		// from wss:// and back returns to 8443 where that is what it was.
		const wssPorts = new Map<string, number>();

		/** The kind of connection changed: a suggested port follows it, the user's own stays. */
		const swapPort = (
			fromTls: boolean,
			from: ConnectOptions["transport"],
			toTls: boolean,
			to: ConnectOptions["transport"]
		) => {
			if (!isSuggestedPort(form.port, fromTls, from)) {
				return;
			}

			if (fromTls && from !== "tcp") {
				wssPorts.set(form.host, form.port);
			}

			const left = toTls && to !== "tcp" ? wssPorts.get(form.host) : undefined;
			form.port = left ?? defaultPort(toTls, to);
		};

		// IRC over TCP: only the app shell can open a raw socket.
		const canUseTcp = isShell();
		const connection = computed({
			get: () => form.transport ?? "websocket",
			set(value: string) {
				const next = value === "tcp" ? "tcp" : "websocket";

				swapPort(form.tls, form.transport, form.tls, next);

				form.transport = next;
			},
		});

		// The known network the server fields name right now, and picking
		// one: the fields are the state, so editing the host by hand reads
		// back as "Another server" with nothing to keep in step.
		const knownNetwork = computed({
			get: () =>
				KNOWN_NETWORKS.find(
					(known) =>
						known.host === form.host.trim().toLowerCase() &&
						known.port === form.port &&
						known.tls === form.tls &&
						(form.transport ?? "websocket") === "websocket"
				)?.id ?? "",
			set(id: string) {
				const known = knownNetworkById(id);

				if (!known) {
					return;
				}

				form.host = known.host;
				form.port = known.port;
				form.tls = known.tls;
				form.transport = "websocket";

				if (known.channels && !form.join?.trim()) {
					form.join = known.channels.join(", ");
				}
			},
		});

		// The sign-in panel replaces the whole form; `brandingFeatures` only
		// reports it when there is a `defaultNetwork` to sign in to, and pins
		// the server when it does.
		const signInMode = features.signIn;
		const guestAccess = features.guestAccess;
		// A computed, not a snapshot: the intro must follow a locale change.
		const signInIntro = computed(() => t("connect.signInIntro"));
		/** The network's sign-up page (`links.register`), if the deploy has one. */
		const registerLink = branding.links?.register;
		/** The guest half's own field, so prefilling an account leaves it be. */
		const guestNick = ref(network?.nick ? expandNick(network.nick) : "");
		/** "Stay signed in": remember the password *and* connect on next load,
		 * which together are what make the sign-in screen a first-run screen. */
		const rememberMe = ref(false);

		const showSasl = ref(false);
		const showServerPassword = ref(false);
		const rememberPassword = ref(false);
		const autoconnect = ref(false);
		/** Push defaults to on for a new network: the flag means "register when
		 * the server supports it", which is what nearly everyone wants. */
		const pushEnabled = ref(true);

		/** Browser notifications default to on for a new network (no
		 * authentication involved, unlike push). */
		const notifyEnabled = ref(true);

		/** The toggle itself is the user gesture for the Notification
		 * permission ask (only while the decision is still open). */
		const onNotifyToggle = () => {
			if (notifyEnabled.value && nativeAlertsAvailable()) {
				void askNativeAlertPermission();
				return;
			}

			if (
				notifyEnabled.value &&
				typeof Notification !== "undefined" &&
				Notification.permission === "default"
			) {
				void Notification.requestPermission().catch(() => undefined);
			}
		};

		/** The saved entry the form was filled from; its uuid is reused on connect. */
		const selectedUuid = ref<string | null>(null);
		const submitted = ref<ConnectOptions | null>(null);
		const notice = ref("");
		const passwordInput = ref<HTMLInputElement | null>(null);
		const serverPasswordInput = ref<HTMLInputElement | null>(null);

		const prefill = (net: SavedNetwork) => {
			form.host = net.host;
			form.port = net.port;
			form.tls = net.tls;

			form.transport = net.transport ?? "websocket";

			form.nick = net.nick;
			form.join = net.join;
			form.sasl = net.sasl;
			form.saslAccount = net.saslAccount;
			form.saslPassword = net.saslPassword;
			showSasl.value = net.sasl === "plain";
			form.serverPassword = net.serverPassword ?? "";
			showServerPassword.value = !!net.hasServerPassword;
			rememberPassword.value = !!net.rememberPassword;
			autoconnect.value = !!net.autoconnect;
			pushEnabled.value = net.pushEnabled !== false;
			notifyEnabled.value = net.notifyEnabled !== false;
			selectedUuid.value = net.uuid;
			notice.value = "";
			pinServer();
		};

		const hasConnectParams = CONNECT_PARAMS.some(
			(key) => props.queryParams && props.queryParams[key] !== undefined
		);

		// boot.ts routes here when a web+irc:// link (or a ?host= URL) names a
		// server that is not approved yet (`fromLink`), was refused by a locked
		// deploy (`linkIgnored`), or matches a saved network that still needs
		// its password typed (`savedLink`). See docs/resources/irc-links.md.
		const savedLinkUuid = firstParam(props.queryParams?.savedLink);
		const savedLink = savedLinkUuid ? saved.get(savedLinkUuid) : undefined;
		const linkIgnored = firstParam(props.queryParams?.linkIgnored);
		const fromLink = isTruthyParam(props.queryParams?.fromLink);
		// A deploy with a network of its own offers that one, not a list.
		const showKnownNetworks = !hostLocked && !fromLink && !network && KNOWN_NETWORKS.length > 0;
		let focusPassword: "sasl" | "server" | false = false;

		if (savedLink) {
			prefill(savedLink);
			const linkJoin = firstParam(props.queryParams?.join);

			if (linkJoin) {
				form.join = mergeJoinLists(form.join, linkJoin);
			}

			if (savedLink.sasl === "plain" && !savedLink.saslPassword) {
				notice.value = t("connect.enterPassword", {account: savedLink.saslAccount});
				focusPassword = "sasl";
			} else if (savedLink.hasServerPassword && !savedLink.serverPassword) {
				notice.value = t("connect.enterServerPassword", {host: savedLink.host});
				focusPassword = "server";
			}
		} else if (hasConnectParams) {
			applyQueryParams(form, props.queryParams, canUseTcp);
			pinServer();
			showSasl.value = form.sasl === "plain" || !!form.saslAccount;
		} else {
			// Pre-fill from the last-used entry only while nothing is live yet;
			// with networks up, this screen is "add another network" and starts
			// blank. Existing entries are managed in Settings → Networks.
			const last =
				showSavedNetworks && store.state.networks.length === 0
					? saved.lastUsed()
					: undefined;

			if (last) {
				prefill(last);

				if (signInMode) {
					rememberMe.value = rememberPassword.value;

					// A returning guest gets their own nick back; a returning
					// account holder gets the account, and the guest field
					// keeps the deploy's pattern.
					if (last.sasl !== "plain" && last.nick) {
						guestNick.value = last.nick;
					}
				}
			} else {
				showSasl.value = form.sasl === "plain" || !!form.saslAccount;
			}
		}

		// What the link asked for, said out loud — the approval step's context.
		// A computed so a locale change re-renders it while the dialog is up.
		const linkNotice = computed(() => {
			if (linkIgnored) {
				return t("connect.linkIgnored", {network: networkLabel, host: linkIgnored});
			}

			if (fromLink && !savedLink && form.host) {
				return form.join
					? t("connect.linkSuggestJoin", {
							host: form.host,
							port: form.port,
							channels: form.join,
					  })
					: t("connect.linkSuggest", {host: form.host, port: form.port});
			}

			return "";
		});

		// A plain irc:// link in the app: say the connection would be
		// cleartext. The TLS switch is right there; nothing tries TLS behind
		// the user's back (some networks have no TLS port).
		const linkCleartext = computed(
			() => fromLink && !savedLink && form.transport === "tcp" && !form.tls
		);

		// Follow the TLS checkbox while the port is still one of the defaults.
		watch(
			() => form.tls,
			(useTls) => {
				swapPort(!useTls, form.transport, useTls, form.transport);
			}
		);

		/**
		 * A sign-in deploy connects to one server, so it keeps one saved
		 * entry: signing in again — as the same account, as someone else, or
		 * as a guest — replaces it instead of leaving a list of
		 * near-identical networks behind (`findMatching` keys on the nick,
		 * and a guest's nick changes every visit).
		 */
		const signInUuid = () =>
			selectedUuid.value ??
			saved.list().find((net) => net.host === server.host && net.port === server.port)?.uuid;

		/** The tail every path on this screen shares. */
		const start = (options: {rememberPassword: boolean; autoconnect: boolean}) => {
			submitted.value = {...form};
			notice.value = "";
			const uuid = (signInMode ? signInUuid() : selectedUuid.value) ?? undefined;
			const live = signInMode && uuid ? clientForNetwork(uuid) : undefined;

			// Signing in over a live session (a guest choosing Sign in on the
			// Account page): the new identity is the point, so end that
			// connection now. Left up, the credentials would only wait for
			// its next reconnect (`applySettings`).
			if (live && live.state !== "disconnected") {
				live.disconnect();
			}

			const client = createNetwork({
				...submitted.value,
				uuid,
				hasServerPassword: !!submitted.value.serverPassword,
				pushEnabled: pushEnabled.value,
				notifyEnabled: notifyEnabled.value,
				...options,
			});
			selectedUuid.value = client.uuid;
			autoconnectSavedNetworks();
		};

		/** Sign in: the account and password are the SASL credentials, and the
		 * account is the nick unless it holds characters a nick may not. */
		const onSignIn = () => {
			form.sasl = "plain";
			// The last resort only comes up for an account with no
			// nick-legal character at all on a deploy that sets no nick
			// pattern; an empty NICK must never reach the wire.
			form.nick = nickFromAccount(
				form.saslAccount,
				guestNick.value || expandNick("guest????")
			);

			const remember = showSavedNetworks && rememberMe.value;
			start({rememberPassword: remember, autoconnect: remember});
		};

		/** Connect as a guest: no SASL, and nothing kept for the next visit. */
		const onGuest = () => {
			const nick = guestNick.value.trim();

			if (!/^[^\s:!@]+$/.test(nick)) {
				notice.value = t("connect.guestNickRequired");
				return;
			}

			form.nick = nick;
			form.sasl = "";
			form.saslAccount = "";
			form.saslPassword = "";
			start({rememberPassword: false, autoconnect: false});
		};

		// The Return that commits an IME candidate is the composition's.
		const onGuestEnter = (event: KeyboardEvent) => {
			if (!isImeComposing(event)) {
				onGuest();
			}
		};

		const onSubmit = () => {
			if (signInMode) {
				onSignIn();
				return;
			}

			// A saved passkey sign-in, prefilled: Connect keeps it (it has no
			// field of its own here), as long as the form still points at
			// the deploy's server.
			const keepOAuth =
				!showSasl.value && form.sasl === "oauthbearer" && providerSignInFor(form);
			form.sasl = showSasl.value ? "plain" : keepOAuth ? "oauthbearer" : "";

			if (!showSasl.value) {
				form.saslPassword = "";

				if (!keepOAuth) {
					form.saslAccount = "";
				}
			}

			if (!showServerPassword.value) {
				form.serverPassword = "";
			}

			start({
				rememberPassword:
					(showSasl.value || showServerPassword.value) && rememberPassword.value,
				autoconnect: autoconnect.value,
			});
		};

		/**
		 * Sign in with the deploy's provider (passkeys): the browser leaves
		 * for its sign-in page, and the network connects when it comes back
		 * (signIn.ts). Only for the deploy's own server, whose ircd takes the
		 * provider's tokens.
		 */
		const passkeyOffered = providerSignInAvailable() && !fromLink;
		const onDeployServer = computed(() => providerSignInFor(form));
		const passkeyBusy = ref(false);
		const onPasskey = async () => {
			passkeyBusy.value = true;
			notice.value = "";
			const uuid = (signInMode ? signInUuid() : selectedUuid.value) ?? undefined;

			try {
				await beginProviderSignIn({
					...form,
					...(signInMode ? server : {}),
					// The panel's nick comes from the account once signed in.
					nick: signInMode ? "" : form.nick,
					uuid,
					pushEnabled: pushEnabled.value,
					notifyEnabled: notifyEnabled.value,
				});
			} catch (e) {
				passkeyBusy.value = false;
				notice.value = t("connect.passkeyUnavailable");
			}
		};
		// A sign-in the server did not take brings the user back here
		// (socket-events/network.ts `network:aborted`): say why, with the
		// account filled in and the password ready to type again. A second
		// try from this panel never left it, hence the watch.
		const showRefusal = (): boolean => {
			const refusal = signInMode ? takeSignInRefusal() : undefined;

			if (!refusal) {
				return false;
			}

			const entry = saved.get(refusal.network);

			if (entry) {
				prefill(entry);
				rememberMe.value = rememberPassword.value;
			}

			form.saslPassword = "";
			submitted.value = null;
			notice.value = signInServiceDown(refusal.cause)
				? t("connect.signInServiceDown")
				: refusal.cause === "unexplained"
				? t("connect.signInWrongLogin")
				: t("connect.signInRefused", {reason: refusal.reason});
			return true;
		};

		if (showRefusal()) {
			focusPassword = "sasl";
		}

		watch(pendingSignInRefusal, () => {
			if (showRefusal()) {
				passwordInput.value?.focus();
			}
		});

		const signInFailure = takeSignInFailure();

		if (signInFailure !== undefined) {
			notice.value = signInFailure
				? t("connect.passkeyFailedReason", {reason: signInFailure})
				: t("connect.passkeyFailed");
		}

		const cancelLink = async () => {
			autoconnectSavedNetworks();

			// createNetwork dispatches its lobby synchronously and normally moves
			// us away from this dialog. If there was nothing to start, return to
			// an existing network or the ordinary blank connect screen.
			if (router.currentRoute.value.name !== "Connect") {
				return;
			}

			const firstChannel = store.state.networks[0]?.channels[0];

			if (firstChannel) {
				switchToChannel(firstChannel);
			} else {
				await router.replace({name: "Connect"});
			}
		};

		onMounted(() => {
			// A link to a saved network whose password was not remembered:
			// everything is filled in but the password, so put the cursor there.
			if (focusPassword === "sasl") {
				passwordInput.value?.focus();
			} else if (focusPassword === "server") {
				serverPasswordInput.value?.focus();
			}
		});

		return {
			dragRegion: macDragRegion(),
			KNOWN_NETWORKS,
			knownNetwork,
			showKnownNetworks,
			form,
			store,
			t,
			canUseTcp,
			connection,
			ariaLabel,
			serverAddressLabel,
			serverPortLabel,
			channelsPlaceholder,
			signInMode,
			guestAccess,
			signInIntro,
			registerLink,
			guestNick,
			rememberMe,
			onGuest,
			onGuestEnter,
			hostLocked,
			networkLabel,
			showSavedNetworks,
			showSasl,
			showServerPassword,
			serverPasswordHelp,
			rememberPassword,
			autoconnect,
			pushEnabled,
			notifyEnabled,
			onNotifyToggle,
			selectedUuid,
			submitted,
			notice,
			linkNotice,
			linkCleartext,
			fromLink,
			passwordInput,
			serverPasswordInput,
			onSubmit,
			cancelLink,
			passkeyOffered,
			onDeployServer,
			passkeyBusy,
			onPasskey,
		};
	},
});

function isTruthyParam(value: unknown): boolean {
	if (Array.isArray(value)) {
		value = value[0];
	}

	return value === "" || value === "1" || value === "true" || value === true;
}

/**
 * Pre-fill the form from `?host=...&nick=...` style URL parameters or the
 * output of `parseIrcUri` for `web+irc://` (and, in the app, `irc://`) links. `channels` is accepted as an
 * alias for `join` for compatibility with other clients.
 */
function applyQueryParams(form: ConnectOptions, params?: Record<string, any>, canUseTcp = false) {
	if (!params) {
		return;
	}

	const host = firstParam(params.host);
	const port = firstParam(params.port);
	const tls = firstParam(params.tls);
	const transport = firstParam(params.transport);
	const nick = firstParam(params.nick);
	const join = firstParam(params.join ?? params.channels);
	const saslAccount = firstParam(params.saslAccount);

	if (host) {
		form.host = host;
	}

	if (port && !Number.isNaN(Number(port))) {
		form.port = Number(port);
	}

	if (tls !== undefined) {
		form.tls = !(tls === "0" || tls === "false");
	}

	// Only the app shell dials TCP; a browser keeps its WebSocket.
	if (transport === "tcp" && canUseTcp) {
		form.transport = "tcp";
	}

	if (nick) {
		form.nick = nick;
	}

	if (join) {
		form.join = join
			.split(",")
			.map((chan) => chan.trim())
			.filter((chan) => chan.length > 0)
			.map((chan) => (chan.match(/^[#&!+]/) ? chan : `#${chan}`))
			.join(", ");
	}

	if (saslAccount) {
		form.saslAccount = saslAccount;
		form.sasl = "plain";
	}
}

/** First value of a possibly-repeated query parameter, as a string. */
function firstParam(value: unknown): string | undefined {
	if (Array.isArray(value)) {
		value = value[0];
	}

	return value === undefined || value === null ? undefined : String(value);
}
</script>
