<template>
	<details class="push-devices" @toggle="onToggle">
		<summary>{{ t("push.devices.heading") }}</summary>
		<p v-if="state === 'loading'" class="push-networks-hint" role="status">
			{{ t("push.devices.loading") }}
		</p>
		<p v-else-if="state === 'failed'" class="push-networks-hint" role="alert">
			{{ t("push.devices.failed") }}
			<button type="button" class="btn" @click.prevent="load">
				{{ t("push.devices.retry") }}
			</button>
		</p>
		<p v-else-if="rows.length === 0" class="push-networks-hint">
			{{ t("push.devices.none") }}
		</p>
		<template v-else>
			<ul class="card settings-list push-devices-list">
				<li v-for="row in rows" :key="row.id" class="push-device">
					<span class="push-device-text">
						<span class="push-device-name"
							><bdi>{{ row.name }}</bdi></span
						>
						<span class="push-device-when">{{ row.when }}</span>
					</span>
					<span v-if="row.own" class="push-device-own">{{
						t("push.devices.thisDevice")
					}}</span>
					<button
						v-else
						type="button"
						class="btn"
						:aria-label="t('push.devices.removeLabel', {device: row.name})"
						:disabled="removing.has(row.id)"
						@click.prevent="remove(row.id)"
					>
						{{ t("push.devices.remove") }}
					</button>
				</li>
			</ul>
			<p v-if="removeFailed" class="push-networks-hint" role="alert">
				{{ t("push.devices.removeFailed") }}
			</p>
			<p class="push-networks-hint">{{ t("push.devices.note") }}</p>
		</template>
	</details>
</template>

<script lang="ts">
// The devices that get a network's pushes: every subscription the account has
// on its server (irc/pushList.ts), which keeps one until a device takes it
// back, so an old phone's stays. Asked for when the fold opens. This device's
// own has no Remove: the switch above it is that, and does the rest as well.
import {computed, defineComponent, onBeforeUnmount, onMounted, reactive, ref} from "vue";
import type {PushSubscriptionRow} from "../../../shared/types/push";
import {sinceTime} from "../../js/helpers/operFormat";
import {pushServiceName} from "../../js/helpers/pushService";
import {useI18n} from "../../js/i18n";
import socket from "../../js/socket";
import webpush from "../../js/webpush";

export default defineComponent({
	name: "PushDevices",
	props: {
		uuid: {type: String, required: true},
	},
	setup(props) {
		const {t} = useI18n();
		const state = ref<"idle" | "loading" | "failed" | "ready">("idle");
		const subscriptions = ref<PushSubscriptionRow[]>([]);
		const removing = reactive(new Set<string>());
		const removeFailed = ref(false);

		const rows = computed(() => {
			const own = webpush.ownEndpoint(props.uuid);

			return subscriptions.value.map((sub) => ({
				id: sub.id,
				own: own !== undefined && sub.endpoint === own,
				name: pushServiceName(sub.endpoint) || t("push.devices.unknown"),
				when: sub.renewedAt
					? t("push.devices.renewed", {when: sinceTime(sub.renewedAt)})
					: "",
			}));
		});

		const load = () => {
			state.value = "loading";
			removeFailed.value = false;
			socket.emit("webpush:list:ask", {network: props.uuid});
		};

		const onToggle = (event: Event) => {
			if ((event.target as HTMLDetailsElement).open) {
				load();
			}
		};

		const remove = (id: string) => {
			removing.add(id);
			removeFailed.value = false;
			socket.emit("webpush:list:remove", {network: props.uuid, id});
		};

		const onList = (data: {network: string; subscriptions?: PushSubscriptionRow[]}) => {
			if (data.network !== props.uuid) {
				return;
			}

			subscriptions.value = data.subscriptions ?? [];
			state.value = data.subscriptions ? "ready" : "failed";
		};

		const onRemoved = (data: {network: string; id: string; ok: boolean}) => {
			if (data.network !== props.uuid || !removing.delete(data.id)) {
				return;
			}

			if (data.ok) {
				subscriptions.value = subscriptions.value.filter(({id}) => id !== data.id);
			} else {
				removeFailed.value = true;
			}
		};

		onMounted(() => {
			socket.on("webpush:list", onList);
			socket.on("webpush:list:removed", onRemoved);
		});

		onBeforeUnmount(() => {
			socket.off("webpush:list", onList);
			socket.off("webpush:list:removed", onRemoved);
		});

		return {t, state, rows, removing, removeFailed, load, onToggle, remove};
	},
});
</script>
