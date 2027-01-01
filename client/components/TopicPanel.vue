<template>
	<div class="topic-fold">
		<Transition name="topic-fold">
			<div
				v-if="shown"
				ref="panel"
				class="topic-panel"
				role="region"
				:aria-label="t('topic.title', {channel: channel.name})"
				data-escape-close="topic-panel"
			>
				<p class="topic-read" dir="auto" @click="onRead">
					<ParsedMessage :network="network" :text="channel.topic" />
				</p>
				<button v-if="canEdit" type="button" class="topic-panel-edit" @click="edit">
					{{ t("menu.editTopic") }}
				</button>
			</div>
		</Transition>
	</div>
</template>

<style>
/* A line of no height under the header, for the panel to hang from: it lies
 * over the messages, so nothing being read moves. */
.topic-fold {
	position: relative;
	z-index: 5;
	flex: none;
	height: 0;
}

.topic-panel {
	position: absolute;
	top: 0;
	inset-inline: 0;
	box-sizing: border-box;
	max-height: 50vh;
	overflow-y: auto;
	overscroll-behavior: contain;
	padding: 0.75rem 1rem;
	border-bottom: 1px solid rgb(128 128 128 / 30%);
	background: var(--window-bg-color);
	box-shadow: 0 0.75rem 1.25rem -0.5rem rgb(0 0 0 / 35%);
}

.topic-panel .topic-read {
	margin: 0;
	font-size: 1rem;
	line-height: 1.5;
	overflow-wrap: anywhere;
	user-select: text;
}

.topic-panel-edit {
	min-height: 2.75rem;
	margin-bottom: -0.5rem;
	color: var(--button-ink);
	font-weight: 600;
}

.topic-fold-enter-active,
.topic-fold-leave-active {
	transition: opacity 0.15s, transform 0.15s;
}

.topic-fold-enter-from,
.topic-fold-leave-to {
	opacity: 0;
	transform: translateY(-0.5rem);
}

html[data-reduce-motion] :is(.topic-fold-enter-active, .topic-fold-leave-active) {
	transition: none;
}
</style>

<script lang="ts">
import {computed, defineComponent, onMounted, onUnmounted, PropType, ref, watch} from "vue";
import eventbus from "../js/eventbus";
import {canSetTopic, openTopicDialog} from "../js/helpers/topicMenu";
import {useI18n} from "../js/i18n";
import type {ClientChan, ClientNetwork} from "../js/types";
import ParsedMessage from "./ParsedMessage.vue";

/**
 * The whole topic, slid down under the header: from a tap on the channel's
 * name or topic there, or Show topic in the channel's menu (`topic:show`,
 * helpers/topicMenu.ts). Another tap, a tap anywhere else, Escape or another
 * channel puts it away. Edit topic opens TopicDialog.vue.
 */
export default defineComponent({
	name: "TopicPanel",
	components: {ParsedMessage},
	props: {
		network: {type: Object as PropType<ClientNetwork>, required: true},
		channel: {type: Object as PropType<ClientChan>, required: true},
	},
	setup(props) {
		const {t} = useI18n();
		const panel = ref<HTMLElement | null>(null);
		/** The channel it is open for: Show topic may name one still being opened. */
		const openFor = ref<number | null>(null);
		const shown = computed(() => openFor.value === props.channel.id && !!props.channel.topic);
		const canEdit = computed(() => canSetTopic(props.network, props.channel));

		const close = () => {
			openFor.value = null;
		};

		const show = (channel: number) => {
			openFor.value = channel;
		};

		const toggle = () => {
			openFor.value = shown.value ? null : props.channel.id;
		};

		const edit = () => {
			close();
			openTopicDialog(props.network, props.channel);
		};

		// A channel or a nick named in it opens its menu, which takes over.
		const onRead = (event: MouseEvent) => {
			if ((event.target as HTMLElement).closest(".inline-channel, .user")) {
				close();
			}
		};

		// The header's own name and topic close it with their click (toggle).
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target as HTMLElement;

			if (
				shown.value &&
				!panel.value?.contains(target) &&
				!target.closest?.("#chat .header-names")
			) {
				close();
			}
		};

		const onEscape = (layer: string | null) => {
			if (layer === "topic-panel") {
				close();
			}
		};

		watch(
			() => props.channel.id,
			(id) => {
				if (openFor.value !== id) {
					close();
				}
			}
		);

		onMounted(() => {
			document.addEventListener("pointerdown", onPointerDown, true);
			eventbus.on("topic:show", show);
			eventbus.on("escapekey", onEscape);
		});

		onUnmounted(() => {
			document.removeEventListener("pointerdown", onPointerDown, true);
			eventbus.off("topic:show", show);
			eventbus.off("escapekey", onEscape);
		});

		return {t, panel, shown, canEdit, toggle, edit, onRead};
	},
});
</script>
