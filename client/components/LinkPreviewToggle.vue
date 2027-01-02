<template>
	<button
		v-if="link.type !== 'loading'"
		:class="['toggle-button', 'toggle-preview', {opened: link.shown}]"
		:aria-label="ariaLabel"
		@click="onClick"
	/>
</template>

<script setup lang="ts">
import {computed, PropType} from "vue";
import {useI18n} from "../js/i18n";
import {ClientLinkPreview} from "../js/types";

const props = defineProps({
	link: {type: Object as PropType<ClientLinkPreview>, required: true},
});

const {t} = useI18n();
const ariaLabel = computed(() => {
	return props.link.shown ? t("link.collapse") : t("link.expand");
});

const onClick = () => {
	props.link.shown = !props.link.shown;
};
</script>
