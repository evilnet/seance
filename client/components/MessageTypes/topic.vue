<template>
	<span class="content">
		<template v-if="message.from && message.from.nick"
			><bdi><Username :user="message.from!" /></bdi> {{ t("msg.topicChanged") }}</template
		>
		<template v-else>{{ t("msg.topicIs") }}</template>
		<template v-if="message.text"
			>{{ " "
			}}<span class="new-topic"><ParsedMessage :network="network" :message="message" /></span
		></template>
	</span>
</template>

<script setup lang="ts">
import {PropType} from "vue";
import type {ClientMessage, ClientNetwork} from "../../js/types";
import ParsedMessage from "../ParsedMessage.vue";
import Username from "../Username.vue";
import {useI18n} from "../../js/i18n";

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
</script>
