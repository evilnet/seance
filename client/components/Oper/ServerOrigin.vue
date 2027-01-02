<template>
	<span class="snotice-origin" :title="t('oper.snotice.relayedFrom', {server})"
		>{{ via[0] }}<bdi class="snotice-origin-server">{{ server }}</bdi
		>{{ via[1] }}</span
	>
</template>

<script setup lang="ts">
import {computed} from "vue";
import {useI18n} from "../../js/i18n";
import {frameSegments, KEEP} from "../../js/i18n/core";

/** "via {server}" at the end of a server's line: the server it came from. */
defineProps({
	server: {type: String, required: true},
});

const {t} = useI18n();

// One phrase; the server name keeps its own style.
const via = computed(() => frameSegments(t("oper.snotice.via", {server: KEEP}), ["server"]));
</script>
