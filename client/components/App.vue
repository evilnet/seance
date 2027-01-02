<template>
	<div id="viewport" :class="viewportClasses" role="tablist">
		<Sidebar v-if="store.state.appLoaded" :overlay="overlay" />
		<div
			id="sidebar-overlay"
			ref="overlay"
			class="screen-overlay"
			aria-hidden="true"
			@click="store.commit('sidebarOpen', false)"
		/>
		<!-- Connect reads its query once, as it is set up: a link handed to
		     the running app (a shell's appUrlOpen, a PWA launch) while it is
		     open, or Cancel on a link back to the plain form, has to mount a
		     new one. Every other route keeps its component. -->
		<!-- A dialog page (Settings, Help, …) opens over the conversation:
		     the first view keeps the conversation last shown, the same
		     instance, inert under the dialog (router.ts chatUnderlay), and the
		     second draws the dialog. Anywhere else the first is the page. -->
		<router-view
			v-if="chatUnderlay || !onDialogPage"
			v-slot:default="{Component, route}"
			:route="chatUnderlay ?? undefined"
		>
			<component
				:is="Component"
				ref="loungeWindow"
				:key="route.name === 'Connect' ? route.fullPath : undefined"
				v-bind="chatUnderlay ? {covered: true} : {}"
			/>
		</router-view>
		<router-view v-if="onDialogPage" />
		<Mentions />
		<ImageViewer ref="imageViewer" />
		<ContextMenu ref="contextMenu" />
		<UserCard />
		<ChannelAvatarDialog />
		<ConfirmDialog ref="confirmDialog" />
		<UploadPreview />
		<InvestigateCard />
		<AlertBuilder />
		<OperActionDialog />
		<BanDialog />
		<TopicDialog />
		<PushPrompt />
		<InstallGuide />
		<div id="upload-overlay" class="screen-overlay"></div>
	</div>
</template>

<script lang="ts">
import {isPhoneLayout} from "../js/helpers/device";
import {emitEscape, topEscapeLayer} from "../js/helpers/escapeLayer";
import eventbus from "../js/eventbus";
import Mousetrap, {ExtendedKeyboardEvent} from "mousetrap";
import {throttle} from "../js/helpers/throttle";
import storage from "../js/localStorage";
import isIgnoredKeybind from "../js/helpers/isIgnoredKeybind";

import {useRoute} from "vue-router";
import {chatUnderlay, isDialogPage} from "../js/router";
import Sidebar from "./Sidebar.vue";
import ImageViewer from "./ImageViewer.vue";
import UserCard from "./UserCard.vue";
import ChannelAvatarDialog from "./ChannelAvatarDialog.vue";
import ContextMenu from "./ContextMenu.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import UploadPreview from "./UploadPreview.vue";
import BanDialog from "./BanDialog.vue";
import TopicDialog from "./TopicDialog.vue";
import OperActionDialog from "./Oper/ActionDialog.vue";
import InvestigateCard from "./Oper/InvestigateCard.vue";
import AlertBuilder from "./Oper/AlertBuilder.vue";
import Mentions from "./Mentions.vue";
import PushPrompt from "./PushPrompt.vue";
import InstallGuide from "./InstallGuide.vue";
import {
	computed,
	provide,
	defineComponent,
	onBeforeUnmount,
	onMounted,
	ref,
	watch,
	Ref,
	InjectionKey,
} from "vue";
import {useStore} from "../js/store";
import {themeScene} from "../js/themeScene";
import {ChanType} from "../../shared/types/chan";

export const imageViewerKey = Symbol() as InjectionKey<Ref<typeof ImageViewer | null>>;
const contextMenuKey = Symbol() as InjectionKey<Ref<typeof ContextMenu | null>>;
const confirmDialogKey = Symbol() as InjectionKey<Ref<typeof ConfirmDialog | null>>;

export default defineComponent({
	name: "App",
	components: {
		Sidebar,
		ImageViewer,
		UserCard,
		ChannelAvatarDialog,
		ContextMenu,
		ConfirmDialog,
		UploadPreview,
		OperActionDialog,
		BanDialog,
		TopicDialog,
		InvestigateCard,
		AlertBuilder,
		Mentions,
		PushPrompt,
		InstallGuide,
	},
	setup() {
		const route = useRoute();
		const onDialogPage = computed(() => isDialogPage(route));
		const store = useStore();
		const overlay = ref(null);
		const loungeWindow = ref(null);
		const imageViewer = ref(null);
		const contextMenu = ref(null);
		const confirmDialog = ref(null);

		provide(imageViewerKey, imageViewer);
		provide(contextMenuKey, contextMenu);
		provide(confirmDialogKey, confirmDialog);

		const viewportClasses = computed(() => {
			return {
				notified: store.getters.mentionCount > 0,
				"menu-open": store.state.appLoaded && store.state.sidebarOpen,
				"menu-dragging": store.state.sidebarDragging,
				"userlist-open": store.state.userlistOverlays
					? store.state.userlistOverlayOpen
					: store.state.userlistOpen,
			};
		});

		const debouncedResize = ref<() => void>();
		const dayChangeTimeout = ref<any>();

		const escapeKey = (e: ExtendedKeyboardEvent) => {
			// An overlay takes this press, and keybinds.ts must not also leave
			// the page under it: the overlay can be gone from the DOM by the
			// time that listener runs (its close resolves in microtasks).
			if (topEscapeLayer() !== null) {
				e.preventDefault();
			}

			emitEscape(e.repeat);
		};

		const toggleSidebar = (e: ExtendedKeyboardEvent) => {
			if (isIgnoredKeybind(e)) {
				return true;
			}

			store.commit("toggleSidebar");

			return false;
		};

		const toggleUserList = (e: ExtendedKeyboardEvent) => {
			if (isIgnoredKeybind(e)) {
				return true;
			}

			store.commit("toggleUserlist");

			return false;
		};

		const toggleMentions = () => {
			const layer = topEscapeLayer();

			// Under a dialog the pane would take the keys, out of sight.
			if (store.state.networks.length !== 0 && (layer === null || layer === "mentions")) {
				eventbus.emit("mentions:toggle");
			}

			// As below: without it ⌥M types µ on an Apple keyboard.
			return false;
		};

		const toggleMarkdown = () => {
			void store.dispatch("settings/update", {
				name: "markdown",
				value: !store.state.settings.markdown,
				sync: true,
			});

			// Mousetrap only calls `preventDefault` when the handler says false;
			// without it ⌥K types ˚ on an Apple keyboard.
			return false;
		};

		const msUntilNextDay = () => {
			// Compute how many milliseconds are remaining until the next day starts
			const today = new Date();
			const tommorow = new Date(
				today.getFullYear(),
				today.getMonth(),
				today.getDate() + 1
			).getTime();

			return tommorow - today.getTime();
		};

		const prepareOpenStates = () => {
			let isUserlistOpen = storage.get("thelounge.state.userlist");

			if (!isPhoneLayout()) {
				store.commit("sidebarOpen", storage.get("thelounge.state.sidebar") !== "false");
			}

			// If The Lounge is opened on a small screen (less than 1024px), and we don't have stored
			// user list state, close it by default
			if (
				window.innerWidth >= 1024 &&
				isUserlistOpen !== "true" &&
				isUserlistOpen !== "false"
			) {
				isUserlistOpen = "true";
			}

			store.commit("userlistOpen", isUserlistOpen === "true");
		};

		prepareOpenStates();

		// What kind of conversation a theme's scene sits behind (client/js/themeScene.ts).
		watch(
			() => store.state.activeChannel?.channel.type,
			(type) =>
				themeScene.setView(type === ChanType.QUERY ? "query" : type ? "channel" : "other"),
			{immediate: true}
		);

		onMounted(() => {
			Mousetrap.bind("esc", escapeKey);
			Mousetrap.bind("alt+u", toggleUserList);
			Mousetrap.bind("alt+s", toggleSidebar);
			Mousetrap.bind("alt+m", toggleMentions);
			Mousetrap.bind("alt+k", toggleMarkdown);

			debouncedResize.value = throttle(() => {
				eventbus.emit("resize");
			}, 100);

			window.addEventListener("resize", debouncedResize.value, {passive: true});

			// Emit a daychange event every time the day changes so date markers know when to update themselves
			const emitDayChange = () => {
				eventbus.emit("daychange");
				// This should always be 24h later but re-computing exact value just in case
				dayChangeTimeout.value = setTimeout(emitDayChange, msUntilNextDay());
			};

			dayChangeTimeout.value = setTimeout(emitDayChange, msUntilNextDay());
		});

		onBeforeUnmount(() => {
			Mousetrap.unbind("esc");
			Mousetrap.unbind("alt+u");
			Mousetrap.unbind("alt+s");
			Mousetrap.unbind("alt+m");
			Mousetrap.unbind("alt+k");

			if (debouncedResize.value) {
				window.removeEventListener("resize", debouncedResize.value);
			}

			if (dayChangeTimeout.value) {
				clearTimeout(dayChangeTimeout.value);
			}
		});

		return {
			viewportClasses,
			escapeKey,
			toggleSidebar,
			toggleUserList,
			toggleMentions,
			toggleMarkdown,
			store,
			overlay,
			loungeWindow,
			imageViewer,
			contextMenu,
			confirmDialog,
			chatUnderlay,
			onDialogPage,
		};
	},
});
</script>
