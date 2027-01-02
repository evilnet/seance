<template>
	<span class="content report">
		<ReportView v-if="message.report" :report="message.report" :network="network" />
	</span>
</template>

<script setup lang="ts">
import {PropType} from "vue";
import type {ClientMessage, ClientNetwork} from "../../js/types";
import ReportView from "../Oper/ReportView.vue";

/** A structured answer to an oper command (`/stats`, `/check`, `/privs`): irc/commands/oper.ts. */
defineProps({
	network: {type: Object as PropType<ClientNetwork>, required: true},
	message: {type: Object as PropType<ClientMessage>, required: true},
});
</script>
