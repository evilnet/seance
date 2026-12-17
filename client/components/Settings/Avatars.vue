<template>
	<div class="avatars-settings">
		<h2>{{ t("settings.avatars.yours") }}</h2>
		<p v-if="networks.length === 0" class="avatar-load-help">
			{{ t("settings.avatars.connectFirst") }}
		</p>
		<div
			v-for="network in networks"
			:key="network.uuid"
			class="avatars-settings-network"
			:data-network="network.uuid"
		>
			<AvatarSettings :uuid="network.uuid" :heading="network.name" />
		</div>
	</div>
</template>

<style>
.avatars-settings-network + .avatars-settings-network {
	margin-block-start: 1.25rem;
	padding-block-start: 1rem;
	border-block-start: 1px solid rgb(128 128 128 / 25%);
}
</style>

<script lang="ts">
// Your own avatar on each connected network (AvatarSettings.vue), a page
// under Settings → Account (its tab stays lit). The network open in the
// chat comes first; `?network=<uuid>` puts that one first instead (the user
// card's and the Account page's "Change your avatar"). Whose avatars load is
// on the Privacy page (AvatarLoad.vue).
import {computed, defineComponent} from "vue";
import {useRoute} from "vue-router";
import {useI18n} from "../../js/i18n";
import {useStore} from "../../js/store";
import AvatarSettings from "./AvatarSettings.vue";

export default defineComponent({
	name: "AvatarsSettings",
	components: {AvatarSettings},
	setup() {
		const store = useStore();
		const route = useRoute();
		const {t} = useI18n();

		const networks = computed(() => {
			const first =
				(typeof route.query.network === "string" ? route.query.network : undefined) ??
				store.state.activeChannel?.network.uuid;
			const list = [...store.state.networks];
			const index = list.findIndex((n) => n.uuid === first);

			if (index > 0) {
				list.unshift(...list.splice(index, 1));
			}

			return list;
		});

		return {t, networks};
	},
});
</script>
