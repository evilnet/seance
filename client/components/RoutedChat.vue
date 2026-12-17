<template>
	<Chat
		v-if="activeChannel"
		:network="activeChannel.network"
		:channel="activeChannel.channel"
		:focused="parseInt(String(route.query.focused), 10)"
		:covered="covered"
	/>
	<!-- Search sits beside the chat it jumps (Windows/SearchResults.vue); the
	     same instance stays while a hit moves the route to another channel. -->
	<SearchResults v-if="activeChannel && route.name === 'SearchResults'" />
</template>

<script lang="ts">
import {watch, computed, defineComponent, inject, onMounted} from "vue";
import {routerViewLocationKey, useRoute} from "vue-router";
import {useStore} from "../js/store";
import socket from "../js/socket";
import {searchCovers, searchTucked} from "../js/searchPanel";

// Temporary component for routing channels and lobbies
import Chat from "./Chat.vue";
import SearchResults from "./Windows/SearchResults.vue";

export default defineComponent({
	name: "RoutedChat",
	components: {
		Chat,
		SearchResults,
	},
	props: {
		/** Drawn under a dialog page (Settings, Help, …; router.ts
		 * chatUnderlay): shown, inert, and not the conversation being read. */
		covered: {type: Boolean, default: false},
	},
	setup(props) {
		// The route this view draws, which under a dialog page is the
		// conversation's own (App.vue hands it to the router-view), not the
		// dialog's: useRoute() would answer with the dialog.
		const current = useRoute();
		const shown = inject(routerViewLocationKey, null);
		const route = computed(() => shown?.value ?? current);
		const store = useStore();

		const activeChannel = computed(() => {
			const chanId = parseInt(String(route.value.params.id || ""), 10);
			const channel = store.getters.findChannel(chanId);
			return channel;
		});

		const setActiveChannel = () => {
			if (activeChannel.value) {
				store.commit("activeChannel", activeChannel.value);
			}
		};

		watch(activeChannel, () => {
			if (!props.covered) {
				setActiveChannel();
			}
		});

		// Back from a dialog page: this is the conversation again (the
		// router cleared it on the way out, router.ts afterEach).
		watch(
			() => props.covered,
			(covered) => {
				if (!covered) {
					setActiveChannel();
				}
			}
		);

		// On a phone, or in a window too narrow for both, the panel covers the
		// chat: nobody reads it meanwhile, so what arrives is unread and a
		// mention reaches the inbox, as on any other page.
		// Chat.vue says "open" when it mounts; this follows the panel after that.
		const chatCovered = computed(
			() =>
				props.covered ||
				(route.value.name === "SearchResults" && searchCovers.value && !searchTucked.value)
		);

		watch(chatCovered, (covered) => {
			socket.emit(
				"open",
				covered || !activeChannel.value ? 0 : activeChannel.value.channel.id
			);
		});

		// Any way out of search ends the tucked state with it.
		watch(
			() => route.value.name,
			(name) => {
				if (name !== "SearchResults") {
					searchTucked.value = false;
				}
			}
		);

		onMounted(() => {
			setActiveChannel();

			if (chatCovered.value) {
				socket.emit("open", 0);
			}
		});

		return {
			route,
			activeChannel,
		};
	},
});
</script>
