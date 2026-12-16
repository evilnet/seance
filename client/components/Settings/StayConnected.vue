<template>
	<div v-if="keepAliveAvailable">
		<h2>{{ t("settings.general.keepAliveHeading") }}</h2>
		<div>
			<label class="opt">
				<input
					v-switch
					:checked="store.state.settings.keepConnected"
					type="checkbox"
					name="keepConnected"
				/>
				{{ t("settings.general.keepAlive") }}
				<span
					class="tooltipped tooltipped-n tooltipped-no-delay"
					:aria-label="keepAliveHelp"
				>
					<button class="extra-help" />
				</span>
			</label>
			<p
				v-if="
					store.state.settings.keepConnected && keepAliveStatus?.notifications === false
				"
				class="keepalive-hint"
			>
				{{ t("settings.general.keepAliveNotificationsOff", {appName}) }}
			</p>
		</div>
	</div>
</template>

<script lang="ts">
// Settings → Notifications, in the Android app: stay connected in the
// background (helpers/keepAlive.ts), so messages notify while it is closed.
import {computed, defineComponent, onMounted, onUnmounted, ref} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import {
	keepAliveAvailable as isKeepAliveAvailable,
	keepAliveStatus as fetchKeepAliveStatus,
	onKeepAliveStatus,
	type KeepAliveStatus,
} from "../../js/helpers/keepAlive";

export default defineComponent({
	name: "StayConnected",
	setup() {
		const store = useStore();
		const {t} = useI18n();
		const appName = computed(() => store.state.branding.appName);
		const keepAliveHelp = computed(() => t("settings.general.keepAliveHelp"));
		const keepAliveAvailable = isKeepAliveAvailable();
		const keepAliveStatus = ref<KeepAliveStatus | null>(null);

		// The status follows every call the shell answers — the toggle's
		// enable resolves only once Android's permission prompt is answered,
		// so the hint below keeps up without polling.
		let stopKeepAlive: (() => void) | null = null;

		onMounted(() => {
			if (keepAliveAvailable) {
				stopKeepAlive = onKeepAliveStatus((status) => {
					keepAliveStatus.value = status;
				});
				void fetchKeepAliveStatus();
			}
		});

		onUnmounted(() => {
			stopKeepAlive?.();
		});

		return {appName, store, t, keepAliveHelp, keepAliveAvailable, keepAliveStatus};
	},
});
</script>
