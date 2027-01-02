<template>
	<span class="content">
		<ParsedMessage v-if="message.self" :network="network" :message="message" />
		<template v-else>
			{{ parts[0] }}<bdi><Username :user="message.from!" /></bdi>{{ parts[1] }}
		</template>
	</span>
</template>

<script setup lang="ts">
import {computed, PropType} from "vue";
import {ClientNetwork, ClientMessage} from "../../js/types";
import ParsedMessage from "../ParsedMessage.vue";
import Username from "../Username.vue";
import {useI18n} from "../../js/i18n";
import {frameSegments, KEEP} from "../../js/i18n/core";

defineProps({
	network: {
		type: Object as PropType<ClientNetwork>,
		required: true,
	},
	message: {
		type: Object as PropType<ClientMessage>,
		required: true,
	},
});

const {t} = useI18n();
const parts = computed(() => frameSegments(t("system.back", {nick: KEEP}), ["nick"]));
</script>
