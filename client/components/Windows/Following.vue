<template>
	<!-- What the followed channels and people say, woven together by time
	     (helpers/followFeed.ts). Laid out to be listened to as well: the
	     conversation is named where it changes, the speaker where they change,
	     and the clock is left out of what a screen reader reads. -->
	<div
		id="following"
		class="window browse-window"
		role="region"
		:aria-label="t('following.title')"
	>
		<PageHeader in-window :title="t('following.title')" @close="leavePage" />
		<div v-if="follows.length" class="browse-chips">
			<button
				v-for="follow in follows"
				:key="`${follow.network} ${follow.type} ${follow.name}`"
				type="button"
				class="browse-chip"
				:aria-label="t('following.stop', {name: follow.name})"
				:title="t('following.stop', {name: follow.name})"
				@click="removeFollow(follow)"
			>
				<bdi>{{ follow.name }}</bdi>
				<span class="browse-icon browse-icon-remove" aria-hidden="true" />
			</button>
		</div>
		<div ref="body" class="browse-body" @scroll.passive="onScroll">
			<p v-if="!runs.length" class="following-empty">
				{{ follows.length ? t("following.quiet") : t("following.empty") }}
			</p>
			<div role="log" aria-live="polite" aria-relevant="additions">
				<section
					v-for="run in runs"
					:key="run.messages[0].id"
					class="following-run"
					:data-name="run.channel.name"
				>
					<h2>
						<button
							type="button"
							:title="t('following.open', {name: run.channel.name})"
							@click="open(run, run.messages[0])"
						>
							<bdi>{{ run.channel.name }}</bdi>
						</button>
						<span v-if="store.state.networks.length > 1" class="browse-dim">{{
							run.network.name
						}}</span>
					</h2>
					<div
						v-for="(message, i) in run.messages"
						:key="message.id"
						class="following-line"
						@click="onLineClick($event, run, message)"
					>
						<div
							v-if="message.from!.nick !== run.messages[i - 1]?.from?.nick"
							class="following-from"
						>
							<Username
								:user="message.from!"
								:network="run.network"
								:channel="run.channel"
							/>
							<span class="browse-dim" aria-hidden="true">{{
								recentTime(message.time, clock)
							}}</span>
						</div>
						<div class="following-text" dir="auto">
							<ParsedMessage :network="run.network" :message="message" />
						</div>
					</div>
				</section>
			</div>
		</div>
	</div>
</template>

<style>
.following-empty {
	margin: 0;
	padding: 2rem 1rem;
	color: var(--body-color-muted);
}

.following-run {
	padding: 0.75rem 1rem 0;
}

.following-run:last-child {
	padding-block-end: 1rem;
}

#following .following-run h2 {
	margin: 0;
	padding: 0;
	border: 0;
	font-size: 0.875rem;
	font-weight: 600;
}

.following-run h2 button {
	min-height: 2rem;
	color: var(--button-ink);
	font: inherit;
}

.following-run h2 .browse-dim,
.following-from .browse-dim {
	margin-inline-start: 0.5rem;
	font-weight: 400;
}

.following-line {
	cursor: pointer;
}

.following-from {
	padding-block-start: 0.25rem;
}

.following-text {
	overflow-wrap: anywhere;
	user-select: text;
}
</style>

<script setup lang="ts">
import {computed, nextTick, onMounted, ref, watch} from "vue";
import PageHeader from "../PageHeader.vue";
import ParsedMessage from "../ParsedMessage.vue";
import Username from "../Username.vue";
import {follows, removeFollow} from "../../js/follows";
import {feedRuns, type FeedRun} from "../../js/helpers/followFeed";
import {recentTime} from "../../js/helpers/messageTime";
import {leavePage, switchToChannel} from "../../js/router";
import {useI18n} from "../../js/i18n";
import {useStore} from "../../js/store";
import type {ClientMessage} from "../../js/types";

const store = useStore();
const {t} = useI18n();
const body = ref<HTMLElement>();
let atBottom = true;

const runs = computed(() => feedRuns(store.state.networks, follows.value));
const clock = computed(() => ({
	use12hClock: store.state.settings.use12hClock,
	showSeconds: store.state.settings.showSeconds,
}));

const toBottom = () => {
	if (body.value && atBottom) {
		body.value.scrollTop = body.value.scrollHeight;
	}
};

const onScroll = () => {
	const el = body.value!;
	atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
};

onMounted(toBottom);
watch(runs, () => nextTick(toBottom));

/** The line in its own conversation, as a mention opens (Mentions.vue). */
const open = (run: FeedRun, message: ClientMessage) => {
	store.commit("jumpTarget", {
		chanId: run.channel.id,
		msgid: message.msgid,
		id: message.id,
	});
	switchToChannel(run.channel);
};

const onLineClick = (event: MouseEvent, run: FeedRun, message: ClientMessage) => {
	// A link, a nick and a selection are their own.
	if (
		!(event.target as HTMLElement).closest("a, button, [role='button']") &&
		window.getSelection()?.isCollapsed !== false
	) {
		open(run, message);
	}
};
</script>
