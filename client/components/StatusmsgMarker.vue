<template>
	<span v-if="group" :aria-label="markerLabel" class="msg-statusmsg tooltipped tooltipped-e"
		><span>{{ group }}</span></span
	>
</template>

<script setup lang="ts">
import {computed} from "vue";
import {useI18n} from "../js/i18n";

const props = defineProps({
	group: {type: String, required: false, default: undefined},
});

const {t} = useI18n();

// {mode} is the raw mode character (e.g. "+") the message was
// restricted to; it is inserted verbatim.
const markerLabel = computed(() => t("message.statusmsg", {mode: props.group ?? ""}));
</script>
