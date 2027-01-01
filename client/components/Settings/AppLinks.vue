<template>
	<div
		v-if="
			canRegisterProtocol ||
			store.state.installPromptAvailable ||
			canShowGuide ||
			ircLinks !== null
		"
	>
		<h2>{{ t("settings.general.nativeApp") }}</h2>
		<div class="card settings-list">
			<button
				v-if="store.state.installPromptAvailable"
				type="button"
				class="settings-action settings-link"
				@click.prevent="nativeInstallPrompt"
			>
				{{ t("settings.general.installApp", {appName}) }}
			</button>
			<button
				v-if="canRegisterProtocol"
				type="button"
				class="settings-action settings-link"
				@click.prevent="registerProtocol"
			>
				{{ t("settings.general.openLinks", {appName}) }}
			</button>
			<label v-if="ircLinks !== null" class="opt">
				<input
					v-switch
					:checked="ircLinks"
					:disabled="ircLinksBusy"
					type="checkbox"
					name="ircLinks"
					@change="toggleIrcLinks"
				/>
				{{ t("settings.general.ircLinks", {appName}) }}
			</label>
			<button
				v-if="canShowGuide"
				id="show-install-guide"
				type="button"
				class="settings-action settings-link"
				@click.prevent="showInstallGuide"
			>
				{{ t("settings.general.installGuide", {appName}) }}
			</button>
		</div>
	</div>
</template>

<script lang="ts">
// Settings → Tools: installing the app and which app opens IRC links.
import {computed, defineComponent, onMounted, ref} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import {canDescribeInstall, openInstallGuide, promptInstall} from "../../js/pwa";
import {isShell, nativeCall, nativePlatform} from "../../js/helpers/shell";

export default defineComponent({
	name: "AppLinks",
	setup() {
		const store = useStore();
		const {t} = useI18n();
		const appName = computed(() => store.state.branding.appName);
		const canRegisterProtocol = ref(false);

		onMounted(() => {
			// Enable protocol handler registration if supported, in a browser
			// (the OS hands a shell its links), and the network configuration
			// is not locked
			canRegisterProtocol.value =
				!isShell() &&
				!!window.navigator.registerProtocolHandler &&
				!store.state.serverConfiguration?.lockNetwork;
		});

		// The guide re-opens from here after "don't show this again".
		const canShowGuide = ref(false);

		onMounted(() => {
			canShowGuide.value = canDescribeInstall();
		});

		const showInstallGuide = () => {
			openInstallGuide();
		};

		const nativeInstallPrompt = () => {
			// The store flag (and so the button) clears as soon as the prompt
			// is shown; Chrome fires a new beforeinstallprompt if dismissed.
			void promptInstall();
		};

		// `web+irc:` and `web+ircs:`, not `irc:`/`ircs:`: those promise a TCP connection we
		// cannot make, and a web app may only claim `web+…` schemes anyway
		// (docs/resources/irc-links.md).
		const registerProtocol = () => {
			const uri = document.location.origin + document.location.pathname + "?uri=%s";

			for (const scheme of ["web+irc", "web+ircs"]) {
				// @ts-expect-error
				// the third argument is deprecated but recommended for compatibility: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/registerProtocolHandler
				window.navigator.registerProtocolHandler(scheme, uri, appName.value);
			}
		};

		// irc: and ircs: in the Windows and Linux apps: theirs only when the
		// user says so, since HexChat or Konversation may have them (the
		// shell's `App.ircLinks`, shells/tauri/README.md). The switch shows
		// what the system says now, so a client that took them back since
		// reads as off. null: no switch (a browser, macOS, an older shell).
		const ircLinks = ref<boolean | null>(null);
		const ircLinksBusy = ref(false);

		const askIrcLinks = async (options: {enable?: boolean} = {}) => {
			const platform = nativePlatform();

			if (platform !== "windows" && platform !== "linux") {
				return;
			}

			ircLinksBusy.value = true;

			if (options.enable !== undefined) {
				await nativeCall("App", "ircLinks", options);
			}

			// Whatever the change did, show where things stand now.
			const answer = await nativeCall<{enabled?: unknown}>("App", "ircLinks");
			ircLinksBusy.value = false;

			if (answer && typeof answer.enabled === "boolean") {
				ircLinks.value = answer.enabled;
			}
		};
		const toggleIrcLinks = async (event: Event) => {
			const box = event.target as HTMLInputElement;
			await askIrcLinks({enable: box.checked});
			box.checked = ircLinks.value === true;
		};

		onMounted(() => {
			void askIrcLinks();
		});

		return {
			appName,
			store,
			t,
			ircLinks,
			ircLinksBusy,
			toggleIrcLinks,
			canRegisterProtocol,
			canShowGuide,
			showInstallGuide,
			nativeInstallPrompt,
			registerProtocol,
		};
	},
});
</script>
