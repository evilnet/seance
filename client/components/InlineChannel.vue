<template>
	<span
		class="inline-channel"
		dir="auto"
		role="button"
		tabindex="0"
		@click.prevent="openContextMenu"
		@contextmenu.prevent="openContextMenu"
		@keydown.enter.self.prevent="openContextMenu"
		@keydown.space.self.prevent="openContextMenu"
		><slot></slot
	></span>
</template>

<script setup lang="ts">
import {PropType} from "vue";
import eventbus from "../js/eventbus";
import type {ClientNetwork} from "../js/types";

const props = defineProps({
	channel: String,
	network: {type: Object as PropType<ClientNetwork>, required: false},
});

const openContextMenu = (event: MouseEvent | KeyboardEvent) => {
	eventbus.emit("contextmenu:inline-channel", {
		event: event,
		channel: props.channel,
		network: props.network,
	});
};
</script>
