<template>
	<div
		id="push-prompt-overlay"
		v-backdrop="backdropNo"
		@pointerdown="onBackdropPress"
		class="screen-overlay"
		:class="{opened: webpush.pushPrompt.visible}"
		:data-escape-close="webpush.pushPrompt.visible ? 'push-prompt' : null"
	>
		<div
			v-if="webpush.pushPrompt.visible"
			id="push-prompt"
			ref="dialog"
			:class="webpush.pushPrompt.kind"
			:data-network="webpush.pushPrompt.network"
			:data-armed="webpush.pushPrompt.armed ? '' : null"
			role="dialog"
			aria-modal="true"
		>
			<div v-if="webpush.pushPrompt.kind === 'renew'" class="confirm-text">
				<div class="confirm-text-title">{{ t("push.renewTitle") }}</div>
				<p class="push-prompt-target">
					<strong>{{ target.name }}</strong>
					<span v-if="target.server"> · {{ target.server }}</span>
					<span v-if="target.account"> · {{ target.account }}</span>
				</p>
				<p>
					{{ t("push.renewBody") }}
				</p>
				<label class="opt push-prompt-auto">
					<input v-model="renewAuto" v-switch type="checkbox" />
					{{ t("push.renewAuto") }}
				</label>
			</div>
			<div v-else class="confirm-text">
				<div class="confirm-text-title">{{ t("push.enableTitle") }}</div>
				<p class="push-prompt-target">
					<strong>{{ target.name }}</strong>
					<span v-if="target.server"> · {{ target.server }}</span>
					<span v-if="target.account"> · {{ target.account }}</span>
				</p>
				<p>
					{{ t("push.enableBody") }}
				</p>
			</div>
			<div class="confirm-buttons">
				<button id="pushPromptNever" type="button" class="btn" @click.prevent="never">
					{{ t("push.never") }}
				</button>
				<button id="pushPromptNo" type="button" class="btn btn-cancel" @click.prevent="no">
					{{ t("push.no") }}
				</button>
				<button id="pushPromptYes" type="button" class="btn" @click.prevent="yes">
					{{ t("push.yes") }}
				</button>
			</div>
		</div>
	</div>
</template>

<style>
#push-prompt {
	background: var(--body-bg-color);
	color: #fff;
	margin: 10px;
	border-radius: 5px;
	max-width: 500px;
}

#push-prompt .confirm-text {
	padding: 15px;
	user-select: text;
}

#push-prompt .confirm-text-title {
	font-size: 1.25rem;
	font-weight: 700;
	margin-bottom: 10px;
}

#push-prompt .push-prompt-target {
	opacity: 0.85;
	margin-bottom: 10px;
}

#push-prompt .confirm-buttons {
	display: flex;
	justify-content: flex-end;
	padding: 15px;
	background: rgba(0, 0, 0, 0.3);
}

#push-prompt .confirm-buttons .btn {
	margin-bottom: 0;
	margin-inline-start: 10px;
}

#push-prompt .confirm-buttons .btn-cancel {
	border-color: transparent;
}
</style>

<script lang="ts">
import {computed, defineComponent, onMounted, onUnmounted, ref, watch} from "vue";
import eventbus from "../js/eventbus";
import {useI18n} from "../js/i18n";
import {useStore} from "../js/store";
import webpush from "../js/webpush";
import * as saved from "../js/irc/saved-networks";

/**
 * The connect-time push prompt (yes / no / never), in two variants:
 * "enable push notifications?" when nothing is subscribed, and "renew?"
 * when the stored subscription was made against a VAPID key the server no
 * longer announces (a rotation — the browser refuses to re-subscribe until
 * the old subscription is dropped, and doing that silently would leave a
 * device that stopped receiving pushes without a word). webpush.ts decides
 * when to show which — once per connection that logged in with SASL on a
 * push-capable network, unless this device answered "never" to that
 * question. "Yes" runs the subscribe flow, so the button click doubles as
 * the permission user gesture. Both variants name the network that asked
 * (display name, server, account): a deploy may span several networks, and
 * a renewal concerns one server's key.
 */
export default defineComponent({
	name: "PushPrompt",
	setup() {
		const store = useStore();
		const {t} = useI18n();

		// The network whose connect opened the prompt: its live name (ISUPPORT
		// NETWORK when the entry has none), the server it dials, the account
		// the push registration belongs to.
		const target = computed(() => {
			const uuid = webpush.pushPrompt.network;
			const entry = uuid ? saved.get(uuid) : undefined;
			const live = uuid ? store.getters.findNetwork(uuid) : null;

			return {
				name: live?.name || entry?.name || entry?.host || t("push.fallbackNetwork"),
				server: entry ? `${entry.host}:${entry.port}` : "",
				account: entry?.saslAccount ?? "",
			};
		});

		const dialog = ref<HTMLElement | null>(null);

		// An answer is for the prompt on screen: the network its rendered
		// dialog names, not whatever the state says by the time the event is
		// handled. webpush.ts ignores it when that is no longer the open one,
		// and in the prompt's first moments (a double-click's second click,
		// a tap aimed at what was there before: PROMPT_ARM_MS).
		const answer = (kind: "yes" | "no" | "never") =>
			webpush.answerPrompt(kind, dialog.value?.dataset.network);

		const no = () => answer("no");

		// Which prompt this is: one network's prompt can close and the next
		// one's open under a press held on the backdrop (the same element
		// throughout), and the release must not answer a question the press
		// was not aimed at.
		let shown = 0;
		let pressedOn = -1;

		// A closed prompt's card goes at once and its backdrop fades for
		// 0.2 s, taking no pointer events meanwhile (style.css). The second
		// click of a double-click that answered it would land on the app
		// behind, still dimmed: swallowed for the fade, by the clock rather
		// than the fade's frames, which a throttled page can hold.
		const FADE_MS = 250;
		let swallowUntil = 0;

		watch(
			() => webpush.pushPrompt.visible,
			(visible, was) => {
				if (visible) {
					shown++;
				} else if (was) {
					swallowUntil = performance.now() + FADE_MS;
				}
			}
		);

		const swallowClick = (event: MouseEvent) => {
			if (performance.now() < swallowUntil) {
				event.preventDefault();
				event.stopPropagation();
			}
		};

		const onBackdropPress = () => {
			pressedOn = shown;
		};

		/** A tap on the backdrop is "not now", for the prompt it was pressed on. */
		const backdropNo = () => {
			if (pressedOn === shown) {
				no();
			}

			pressedOn = -1;
		};
		const never = () => answer("never");

		// "Renew without asking next time": the `pushKeyChange` setting's
		// trust, chosen where the question comes up (the Notifications page
		// shows it once chosen, with a way back to asking).
		const renewAuto = ref(false);

		watch(
			() => webpush.pushPrompt.visible,
			(visible) => {
				if (visible) {
					renewAuto.value = false;
				}
			}
		);

		const yes = () => {
			const {kind, visible, armed} = webpush.pushPrompt;

			if (kind === "renew" && visible && armed && renewAuto.value) {
				void store.dispatch("settings/update", {
					name: "pushKeyChange",
					value: "trust",
					sync: true,
				});
			}

			answer("yes");
		};

		// One press answers one prompt: a held Escape's auto-repeats would
		// decline each network's prompt as it comes up, unseen.
		const onEscape = (layer: string | null, repeat?: boolean) => {
			if (layer === "push-prompt" && webpush.pushPrompt.visible && !repeat) {
				answer("no");
			}
		};

		onMounted(() => {
			eventbus.on("escapekey", onEscape);
			document.addEventListener("click", swallowClick, true);
		});

		onUnmounted(() => {
			eventbus.off("escapekey", onEscape);
			document.removeEventListener("click", swallowClick, true);
		});

		return {
			t,
			webpush,
			dialog,
			target,
			no,
			backdropNo,
			onBackdropPress,
			never,
			yes,
			renewAuto,
		};
	},
});
</script>
