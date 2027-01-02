<template>
	<span class="content">{{ message.text }}</span>
</template>

<script setup lang="ts">
import {PropType} from "vue";
import {ClientNetwork, ClientMessage} from "../../js/types";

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
</script>
