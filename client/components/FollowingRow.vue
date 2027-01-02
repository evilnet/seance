<template>
	<!-- The Following page's line, above the favorites. A sidebar row in looks,
	     a button in kind, as ChannelBrowserRow.vue is. -->
	<button
		type="button"
		class="channel-list-item browse-channels-row"
		data-type="following"
		:class="{active}"
		:aria-current="active ? 'page' : undefined"
		@click="router.push('/following')"
	>
		<span class="name">{{ t("following.title") }}</span>
	</button>
</template>

<style>
.channel-list-item[data-type="following"]::before {
	content: "\f09e"; /* https://fontawesome.com/icons/rss?style=solid */
}
</style>

<script setup lang="ts">
import {computed} from "vue";
import {useRoute, useRouter} from "vue-router";
import {useI18n} from "../js/i18n";

const {t} = useI18n();
const route = useRoute();
const router = useRouter();
const active = computed(() => route.name === "Following");
</script>
