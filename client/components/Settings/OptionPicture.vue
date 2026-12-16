<template>
	<!-- A small drawing of what a choice does to the chat, so the choices
	     can be told apart at a glance: bars for words, the accent for names,
	     dots for pictures. Decoration only; the label under it is the name. -->
	<div :class="['option-picture', `option-picture-${kind}`, `is-${value}`]" aria-hidden="true">
		<template v-if="kind === 'layout' && value === 'lines'">
			<div v-for="row in classicRows" :key="row.key" class="op-row">
				<i class="op-time" /><i class="op-name" :style="{width: row.name}" /><i
					class="op-text"
					:style="{width: row.text}"
				/>
			</div>
		</template>
		<template v-else-if="kind === 'layout' && value === 'bubbles'">
			<div class="op-run">
				<i class="op-avatar" />
				<div class="op-bubbles">
					<i class="op-bubble" style="width: 70%" />
					<i class="op-bubble" style="width: 45%" />
				</div>
			</div>
			<div class="op-run op-own">
				<div class="op-bubbles">
					<i class="op-bubble" style="width: 60%" />
				</div>
			</div>
			<div class="op-run">
				<i class="op-avatar op-avatar-2" />
				<div class="op-bubbles">
					<i class="op-bubble" style="width: 55%" />
				</div>
			</div>
		</template>
		<template v-else-if="kind === 'layout'">
			<div v-for="run in workspaceRuns" :key="run.key" class="op-run">
				<i :class="['op-avatar', run.avatar]" />
				<div class="op-lines">
					<div class="op-head"><i class="op-name" /><i class="op-time" /></div>
					<i v-for="(width, i) in run.lines" :key="i" class="op-text" :style="{width}" />
				</div>
			</div>
		</template>
		<template v-else-if="kind === 'own'">
			<div class="op-row"><i class="op-name" /><i class="op-text" style="width: 60%" /></div>
			<div class="op-row op-mine">
				<i class="op-name op-name-own" /><i class="op-text" style="width: 50%" />
			</div>
			<div class="op-row"><i class="op-name" /><i class="op-text" style="width: 40%" /></div>
		</template>
		<template v-else-if="kind === 'preview'">
			<div class="op-row"><i class="op-name" /><i class="op-link" /></div>
			<i v-if="value === 'click'" class="op-media op-media-ask"><b /></i>
			<i v-else-if="value === 'always'" class="op-media op-media-shown" />
			<div class="op-row"><i class="op-name" /><i class="op-text" style="width: 45%" /></div>
		</template>
		<template v-else-if="kind === 'avatar'">
			<div v-for="(shows, i) in avatarRows" :key="i" class="op-row">
				<i :class="['op-face', shows ? 'op-face-picture' : 'op-face-initial']" /><i
					class="op-text"
					:style="{width: 40 + i * 12 + '%'}"
				/>
			</div>
		</template>
		<template v-else>
			<div class="op-row"><i class="op-name" /><i class="op-text" style="width: 55%" /></div>
			<template v-if="value === 'shown'">
				<div v-for="n in 3" :key="n" class="op-row op-status">
					<i class="op-arrow" /><i
						class="op-status-text"
						:style="{width: 30 + n * 8 + '%'}"
					/>
				</div>
			</template>
			<div v-else-if="value === 'condensed'" class="op-row op-status">
				<i class="op-arrow" /><i class="op-status-text" style="width: 70%" />
			</div>
			<div class="op-row"><i class="op-name" /><i class="op-text" style="width: 45%" /></div>
		</template>
	</div>
</template>

<style>
/* Everything here is drawn in the theme's own colours: --body-color for
 * words, --button-color (the accent) for names and your own bubbles, so a
 * picture looks right in every theme, light or dark. */
.option-picture {
	--op-word: color-mix(in srgb, var(--body-color) 60%, transparent);
	--op-muted: color-mix(in srgb, var(--body-color) 20%, transparent);
	--op-name: var(--button-color);

	display: flex;
	flex-direction: column;
	justify-content: center;
	gap: 0.3rem;
	box-sizing: border-box;
	height: 4.75rem;
	padding: 0.5rem 0.6rem;
	border-radius: 0.375rem;
	background: color-mix(in srgb, var(--body-color) 5%, var(--window-bg-color));
	overflow: hidden;
}

.option-picture i {
	display: block;
	flex: none;
	height: 0.3rem;
	border-radius: 0.15rem;
}

.option-picture .op-row,
.option-picture .op-head {
	display: flex;
	align-items: center;
	gap: 0.25rem;
}

.option-picture .op-time {
	width: 0.9rem;
	background: var(--op-muted);
}

.option-picture .op-name {
	width: 1.1rem;
	background: var(--op-name);
}

.option-picture .op-text {
	background: var(--op-word);
}

.option-picture .op-avatar {
	width: 0.85rem;
	height: 0.85rem;
	border-radius: 50%;
	background: color-mix(in srgb, var(--op-name) 70%, transparent);
}

.option-picture .op-avatar-2 {
	background: color-mix(in srgb, var(--body-color) 40%, transparent);
}

.option-picture .op-run {
	display: flex;
	align-items: flex-start;
	gap: 0.3rem;
}

/* Messenger: bubbles, yours on the far side in the accent. */
.option-picture .op-bubbles {
	display: flex;
	flex: 1 1 auto;
	flex-direction: column;
	gap: 0.15rem;
}

.option-picture .op-bubble {
	height: 0.55rem;
	border-radius: 0.3rem;
	background: var(--op-muted);
}

.option-picture .op-own .op-bubbles {
	align-items: flex-end;
}

.option-picture .op-own .op-bubble {
	background: color-mix(in srgb, var(--op-name) 55%, transparent);
}

/* Workspace: the name over the run, the words at full width. */
.option-picture .op-lines {
	display: flex;
	flex: 1 1 auto;
	flex-direction: column;
	gap: 0.2rem;
}

/* Your own messages. */
.option-picture-own.is-muted .op-mine .op-text {
	background: var(--op-muted);
}

.option-picture-own.is-band .op-mine {
	margin-inline: -0.6rem;
	padding: 0.2rem 0.6rem;
	background: color-mix(in srgb, var(--body-color) 12%, transparent);
}

/* Link previews: the link, then nothing, a box waiting for a tap, or the
 * picture itself. */
.option-picture .op-link {
	width: 55%;
	height: 0.3rem;
	background: var(--link-color, var(--op-name));
}

.option-picture .op-media {
	display: grid;
	place-items: center;
	width: 55%;
	height: 1.5rem;
	margin-inline-start: 1.35rem;
	border-radius: 0.25rem;
}

.option-picture .op-media-ask {
	border: 1px dashed var(--op-word);
}

.option-picture .op-media-ask b {
	width: 0.9rem;
	height: 0.4rem;
	border-radius: 0.2rem;
	background: var(--op-word);
}

.option-picture .op-media-shown {
	background: linear-gradient(135deg, #f6b26b, #6fa8dc 60%, #93c47d);
}

/* Avatars: a picture, or an initial in a circle. */
.option-picture .op-face {
	width: 0.85rem;
	height: 0.85rem;
	border-radius: 50%;
}

.option-picture .op-face-picture {
	background: linear-gradient(135deg, #f6b26b, #6fa8dc);
}

.option-picture .op-face-initial {
	box-sizing: border-box;
	border: 0.2rem solid var(--op-muted);
	background: var(--op-word);
}

/* Status messages: small muted lines with an arrow. */
.option-picture .op-arrow {
	width: 0.3rem;
	background: var(--op-muted);
}

.option-picture .op-status-text {
	height: 0.22rem;
	background: var(--op-muted);
}
</style>

<script lang="ts">
import {defineComponent, type PropType} from "vue";

export default defineComponent({
	name: "OptionPicture",
	props: {
		kind: {
			type: String as PropType<"layout" | "own" | "status" | "preview" | "avatar">,
			required: true,
		},
		value: {type: String, required: true},
	},
	setup(props) {
		const classicRows = [
			{key: 1, name: "1.1rem", text: "55%"},
			{key: 2, name: "0.8rem", text: "40%"},
			{key: 3, name: "1.1rem", text: "48%"},
			{key: 4, name: "1rem", text: "30%"},
		];
		const workspaceRuns = [
			{key: 1, avatar: "", lines: ["85%", "60%"]},
			{key: 2, avatar: "op-avatar-2", lines: ["70%"]},
		];

		// Which of three people's avatars load: trusted sites only loads
		// two of them, any site all three, nowhere none.
		const avatarRows =
			props.value === "any"
				? [true, true, true]
				: props.value === "none"
				? [false, false, false]
				: [true, false, true];

		return {classicRows, workspaceRuns, avatarRows};
	},
});
</script>
