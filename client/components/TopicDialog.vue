<template>
	<div
		id="topic-overlay"
		v-backdrop="dismiss"
		class="screen-overlay dialog-overlay"
		:class="{opened: !!request}"
		:data-escape-close="request ? 'topic-dialog' : null"
	>
		<form
			v-if="request"
			id="topic-dialog"
			class="dialog"
			role="dialog"
			aria-modal="true"
			aria-labelledby="topic-title"
			@submit.prevent="save"
		>
			<div class="dialog-body">
				<div v-if="!editing" id="topic-title" class="dialog-title">{{ title }}</div>
				<label v-else id="topic-title" class="dialog-title" for="topic-text">{{
					title
				}}</label>
				<p v-if="!editing" class="topic-read" dir="auto" @click="onRead">
					<ParsedMessage :network="network" :text="request.topic" />
				</p>
				<textarea
					v-else
					id="topic-text"
					ref="field"
					v-model="draft"
					class="input mousetrap"
					dir="auto"
					rows="4"
					enterkeyhint="done"
					:placeholder="t('chat.topicPlaceholder')"
					:aria-invalid="!!problem"
					aria-describedby="topic-problem"
					@keydown.enter="onEnter"
				/>
				<p v-if="editing" id="topic-problem" role="status">{{ problem }}</p>
			</div>
			<div v-if="!editing" class="dialog-actions">
				<button v-if="canEdit" type="button" class="btn btn-cancel" @click="edit">
					{{ t("menu.editTopic") }}
				</button>
				<button ref="done" type="button" class="btn btn-confirm" @click="dismiss">
					{{ t("windows.settings.done") }}
				</button>
			</div>
			<div v-else class="dialog-actions">
				<button type="button" class="btn btn-cancel" @click="dismiss">
					{{ t("confirm.cancel") }}
				</button>
				<button type="submit" class="btn btn-confirm" :disabled="!canSave">
					{{ clears ? t("topic.clear") : t("chat.saveTopic") }}
				</button>
			</div>
		</form>
	</div>
</template>

<style>
#topic-dialog textarea.input {
	display: block;
	width: 100%;
	height: auto;
	min-height: 6.5rem;
	max-height: 40vh;
	margin: 0.75rem 0 0.25rem; /* the focus ring, which the body would cut */
	padding: 0.75rem;
	border-radius: 0.75rem;
	line-height: 1.45;
	resize: none;
	/* stylelint-disable-next-line property-no-unknown -- grows with the topic where it is known */
	field-sizing: content;
}

#topic-dialog .topic-read {
	margin: 0.75rem 0 0;
	font-size: 1rem;
	line-height: 1.5;
	overflow-wrap: anywhere;
	user-select: text;
}

#topic-problem {
	margin: 0.5rem 0 0;
	color: var(--danger-color);
	font-size: 0.875rem;
}

#topic-problem:empty {
	display: none;
}
</style>

<script lang="ts">
import {computed, defineComponent, nextTick, onMounted, onUnmounted, ref} from "vue";
import eventbus from "../js/eventbus";
import {isImeComposing} from "../js/helpers/ime";
import {oneLine, topicCommand, topicOverflow} from "../js/helpers/topicEdit";
import {canSetTopic, type TopicDialogRequest} from "../js/helpers/topicMenu";
import {useI18n} from "../js/i18n";
import {clientForNetwork} from "../js/irc/manager";
import socket from "../js/socket";
import {useStore} from "../js/store";
import ParsedMessage from "./ParsedMessage.vue";

/**
 * A channel's topic, all of it, to read: from a tap on the topic in the
 * header, or Show topic in the channel's menu. And its editor: from Edit topic
 * there or here, or a double click in the header (helpers/topicMenu.ts). The topic is held
 * here as it was when the dialog opened, so someone else changing it, or
 * anything else the header shows, leaves what is being typed alone.
 */
export default defineComponent({
	name: "TopicDialog",
	components: {ParsedMessage},
	setup() {
		const store = useStore();
		const {t, tCount} = useI18n();
		const request = ref<TopicDialogRequest | null>(null);
		const draft = ref("");
		const field = ref<HTMLTextAreaElement | null>(null);
		const done = ref<HTMLButtonElement | null>(null);
		const editing = ref(false);
		/** What a dismissed dialog had typed, for the same channel's same topic. */
		let kept: {channel: number; topic: string; text: string} | null = null;

		const network = computed(() =>
			request.value ? store.getters.findNetwork(request.value.network) : undefined
		);
		const canEdit = computed(() => {
			const r = request.value;
			const channel = network.value?.channels.find((chan) => chan.id === r?.channel);
			return !!network.value && !!channel && canSetTopic(network.value, channel);
		});
		const title = computed(() =>
			request.value ? t("topic.title", {channel: request.value.name}) : ""
		);
		const text = computed(() => oneLine(draft.value));
		const clears = computed(() => !!request.value?.topic && text.value.trim() === "");
		const problem = computed(() => {
			if (!request.value) {
				return "";
			}

			const limit = Number(clientForNetwork(request.value.network)?.isupport.get("TOPICLEN"));
			const over = topicOverflow(request.value.name, text.value, limit);
			return over > 0 ? tCount("topic.tooLong", over) : "";
		});
		const canSave = computed(
			() =>
				!!request.value &&
				!problem.value &&
				text.value !== request.value.topic &&
				(text.value.trim() !== "" || clears.value)
		);

		const edit = () => {
			const r = request.value;

			if (!r) {
				return;
			}

			editing.value = true;
			draft.value =
				kept && kept.channel === r.channel && kept.topic === r.topic ? kept.text : r.topic;
			// On a phone as well: the field is all there is here, and the
			// sheet sits above the keyboard (#viewport shrinks for it).
			void nextTick(() => {
				field.value?.focus();
				field.value?.setSelectionRange(draft.value.length, draft.value.length);
			});
		};

		const open = (incoming: TopicDialogRequest) => {
			request.value = incoming;
			editing.value = false;

			if (incoming.edit) {
				edit();
			} else {
				void nextTick(() => done.value?.focus());
			}
		};

		const dismiss = () => {
			const r = request.value;

			if (r && editing.value) {
				kept = {channel: r.channel, topic: r.topic, text: draft.value};
			}

			request.value = null;
		};

		// A channel or a nick named in it opens its menu, which takes over.
		const onRead = (event: MouseEvent) => {
			if ((event.target as HTMLElement).closest(".inline-channel, .user")) {
				dismiss();
			}
		};

		const save = () => {
			const r = request.value;

			if (!r || !canSave.value) {
				return;
			}

			socket.emit("input", {target: r.channel, text: topicCommand(r.name, text.value)});
			kept = null;
			request.value = null;
		};

		// A topic is one line, so Return saves it. At keydown, not keyup: the
		// keyup of the Return that commits an IME candidate comes after the
		// composition ended and looks like any other (helpers/ime.ts).
		const onEnter = (event: KeyboardEvent) => {
			if (!isImeComposing(event)) {
				event.preventDefault();
				save();
			}
		};

		const onEscape = (layer: string | null) => {
			if (layer === "topic-dialog") {
				dismiss();
			}
		};

		onMounted(() => {
			eventbus.on("topic:dialog", open);
			eventbus.on("escapekey", onEscape);
		});

		onUnmounted(() => {
			eventbus.off("topic:dialog", open);
			eventbus.off("escapekey", onEscape);
		});

		return {
			t,
			request,
			network,
			canEdit,
			editing,
			edit,
			done,
			onRead,
			draft,
			field,
			title,
			clears,
			problem,
			canSave,
			dismiss,
			save,
			onEnter,
		};
	},
});
</script>
