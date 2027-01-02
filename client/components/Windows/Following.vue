<template>
	<!-- What the followed channels and people say, woven together by time
	     (helpers/followFeed.ts). Laid out to be listened to as well: the
	     conversation is named where it changes, the speaker where they change,
	     and the clock is left out of what a screen reader reads. The messages
	     come before the header and the chips, which CSS puts above them: a
	     phone's own read-aloud goes through the page in this order. -->
	<div
		id="following"
		class="window browse-window"
		role="region"
		:aria-label="t('following.title')"
	>
		<div ref="body" class="browse-body" @scroll.passive="onScroll">
			<p v-if="!runs.length" class="following-empty">
				{{ follows.length ? t("following.quiet") : t("following.empty") }}
			</p>
			<div role="log" :aria-live="playing ? 'off' : 'polite'" aria-relevant="additions">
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
						:class="{reading: playing && message.id === at}"
						:data-line="message.id"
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
		<PageHeader in-window :title="t('following.title')" @close="leavePage" />
		<div v-if="follows.length" class="browse-chips">
			<button
				v-if="supported"
				type="button"
				class="browse-chip on following-play"
				@click="play"
			>
				<span
					class="browse-icon"
					:class="playing ? 'following-icon-pause' : 'following-icon-play'"
					aria-hidden="true"
				/>
				{{ playing ? t("following.pause") : t("following.play") }}
			</button>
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
		<p v-if="failed" class="following-empty" role="status">{{ t("following.noVoice") }}</p>
	</div>
</template>

<style>
#following > .browse-body {
	order: 1;
}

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

.following-icon-play::before {
	content: "\f04b";
}

.following-icon-pause::before {
	content: "\f04c";
}

.following-line.reading {
	background: var(--highlight-bg-color);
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
import useReadAloud from "../../js/hooks/use-read-aloud";
import {leavePage, switchToChannel} from "../../js/router";
import {useI18n} from "../../js/i18n";
import {useStore} from "../../js/store";
import type {ClientMessage} from "../../js/types";

const store = useStore();
const {t} = useI18n();
const body = ref<HTMLElement>();
let atBottom = true;

const runs = computed(() => feedRuns(store.state.networks, follows.value));
const {supported, playing, failed, at, toggle} = useReadAloud(
	computed(() =>
		runs.value.flatMap((run) =>
			run.messages.map((message) => ({name: run.channel.name, message}))
		)
	)
);

/** From where the last reading stopped if that is on screen, else from the
 * first line on screen. */
const play = () => {
	const view = body.value!.getBoundingClientRect();
	const shown = [...body.value!.querySelectorAll<HTMLElement>("[data-line]")]
		.filter((el) => {
			const row = el.getBoundingClientRect();
			return row.bottom > view.top + 8 && row.top < view.bottom;
		})
		.map((el) => Number(el.dataset.line));

	toggle(at.value !== undefined && shown.includes(at.value) ? at.value : shown[0]);
};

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
watch(at, (id) =>
	body.value?.querySelector(`[data-line="${id}"]`)?.scrollIntoView({block: "nearest"})
);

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
