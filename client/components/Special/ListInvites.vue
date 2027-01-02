<template>
	<table class="invite-list">
		<thead>
			<tr>
				<th class="hostmask">{{ t("special.invites.invited") }}</th>
				<th class="invitened_by">{{ t("special.invites.invitedBy") }}</th>
				<th class="invitened_at">{{ t("special.invites.invitedAt") }}</th>
			</tr>
		</thead>
		<tbody>
			<tr v-for="invite in channel.data" :key="invite.hostmask">
				<td class="hostmask">
					<bdi dir="ltr">{{ invite.hostmask }}</bdi>
				</td>
				<td class="invitened_by">{{ invite.invited_by }}</td>
				<td class="invitened_at">{{ fullTime(invite.invited_at) }}</td>
			</tr>
		</tbody>
	</table>
</template>

<script setup lang="ts">
import {formatDateTime} from "../../js/i18n/dates";
import {PropType} from "vue";
import type {ClientNetwork, ClientChan} from "../../js/types";
import {useI18n} from "../../js/i18n";

defineProps({
	network: {type: Object as PropType<ClientNetwork>, required: true},
	channel: {type: Object as PropType<ClientChan>, required: true},
});

const {t} = useI18n();
const fullTime = (date: number | Date | undefined) => (date ? formatDateTime(date) : undefined);
</script>
