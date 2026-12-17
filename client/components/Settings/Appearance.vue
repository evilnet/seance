<template>
	<div>
		<!-- What every choice on this page does, at once: a few lines of
		     chat in the theme, look, text size and status messages chosen,
		     held at the top while the page scrolls under it. -->
		<div class="appearance-preview-wrap">
			<div
				:class="[
					'appearance-preview',
					`preview-${previewLayout}`,
					`preview-own-${ownMessages}`,
				]"
				:style="{fontSize: sampleFontSize}"
				aria-hidden="true"
			>
				<template v-for="line in previewLines" :key="line.key">
					<div v-if="line.status" class="preview-status">{{ line.text }}</div>
					<div
						v-else
						:class="[
							'preview-msg',
							{'preview-self': line.self, 'preview-continued': line.continued},
						]"
					>
						<span :class="['preview-avatar', nickColor(line.color)]">{{
							line.from[0]
						}}</span>
						<span class="preview-body">
							<span class="preview-head">
								<span class="time">{{ line.time }}</span>
								<span class="from user" :class="nickColor(line.color)">{{
									line.from
								}}</span>
							</span>
							<span class="text">{{ line.text }}</span>
						</span>
					</div>
				</template>
			</div>
		</div>
		<h2>{{ t("settings.appearance.theme") }}</h2>
		<!-- Always here, so that choosing a theme never moves the swatches
		     under the finger: a theme with no light/dark partner shows it
		     switched off, none chosen. -->
		<div
			role="group"
			:aria-label="themeModeLabel"
			:title="themeModesAvailable ? undefined : themeModeFixed"
			:class="[
				'theme-modes settings-segmented theme-modes-first',
				{'is-disabled': !themeModesAvailable},
			]"
			data-settings-choice="theme"
		>
			<label v-for="mode in themeModes" :key="mode.value" class="opt">
				<input
					:checked="themeModesAvailable && themeMode === mode.value"
					:disabled="!themeModesAvailable"
					type="radio"
					name="themeMode"
					:value="mode.value"
					@change.stop="setThemeMode(mode.value)"
				/>
				{{ mode.label }}
			</label>
		</div>
		<div data-settings-choice="theme">
			<!-- Each theme as a small picture of its chat in its own colours,
			     a pair (while following the system) as its dark and light
			     halves side by side. The row scrolls sideways on a phone. -->
			<!-- More themes past either edge: the edge fades and an arrow
			     button there scrolls the row a screen's width. -->
			<div :class="['theme-swatch-scroller', {'more-start': moreStart, 'more-end': moreEnd}]">
				<button
					v-if="moreStart"
					type="button"
					class="theme-swatch-more theme-swatch-more-start"
					:aria-label="t('settings.appearance.themesEarlier')"
					@click="scrollSwatches(-1)"
				/>
				<button
					v-if="moreEnd"
					type="button"
					class="theme-swatch-more theme-swatch-more-end"
					:aria-label="t('settings.appearance.themesLater')"
					@click="scrollSwatches(1)"
				/>
				<div
					ref="swatchRow"
					class="theme-swatches settings-pictures"
					role="radiogroup"
					:aria-label="t('settings.appearance.theme')"
					@scroll.passive="updateSwatchEdges"
				>
					<label
						v-for="choice in themeChoiceList"
						:key="choice.value"
						class="opt theme-swatch"
						:data-theme-choice="choice.value"
					>
						<input
							:checked="store.state.settings.theme === choice.value"
							type="radio"
							name="theme"
							:value="choice.value"
						/>
						<span class="theme-swatch-art" aria-hidden="true">
							<span
								v-for="half in swatchHalves(choice.value)"
								:key="half.name"
								class="theme-swatch-half"
								:style="half.style"
								><i /><i /><i
							/></span>
						</span>
						<span class="settings-picture-label">{{ choice.label }}</span>
					</label>
				</div>
			</div>
			<!-- The same choice as a list, out of sight and out of the tab
			     order: the browser scenarios read and set the theme through
			     it (tools/scenarios/themes.mjs and others). -->
			<select
				id="theme-select"
				:value="store.state.settings.theme"
				name="theme"
				class="sr-only"
				tabindex="-1"
				aria-hidden="true"
			>
				<option v-for="choice in themeChoiceList" :key="choice.value" :value="choice.value">
					{{ choice.label }}
				</option>
			</select>
		</div>

		<!-- The look (Classic, Messenger or Workspace), in the themes that
		     offer the choice (helpers/messageLayout.ts). Always here, switched
		     off in a theme that keeps its own (ps lays out its own rows, its
		     words are Words over the plains, below), so that choosing a theme
		     never adds or takes away a section; the combining switch likewise,
		     on wherever messages run together (ps, and the two looks with runs). -->
		<h2 id="label-message-layout">{{ t("settings.appearance.psLayoutHeading") }}</h2>
		<div role="group" aria-labelledby="label-message-layout" class="scene-motion-options">
			<div :class="['settings-pictures', {'is-disabled': !offersLooks}]">
				<label
					v-for="layout in messageLayouts"
					:key="layout"
					class="opt"
					:title="messageLayoutHints[layout]"
				>
					<input
						:checked="previewLayout === layout"
						:disabled="!offersLooks"
						type="radio"
						name="messageLayout"
						:value="layout"
					/>
					<OptionPicture kind="layout" :value="layout" />
					<span class="settings-picture-label">{{ messageLayoutLabels[layout] }}</span>
				</label>
			</div>
			<p class="settings-hint settings-picked-hint look-note">
				<span
					v-for="note in lookNotes"
					:key="note.key"
					:class="{picked: note.key === lookNoteKey}"
					:aria-hidden="note.key !== lookNoteKey"
					>{{ note.text }}</span
				>
			</p>
			<label :class="['opt', {'is-disabled': !groupingApplies}]">
				<input
					v-switch
					:checked="groupingApplies && store.state.settings.psGroupMessages"
					:disabled="!groupingApplies"
					type="checkbox"
					name="psGroupMessages"
				/>
				{{ t("settings.appearance.psGroupMessages") }}
				<span class="opt-hint">{{ t("settings.appearance.psGroupMessagesHint") }}</span>
			</label>
		</div>
		<h2 id="label-font-size">{{ t("settings.appearance.fontSizeHeading") }}</h2>
		<div v-if="systemTextSize">
			<label class="opt">
				<input
					v-switch
					:checked="store.state.settings.matchSystemTextSize"
					type="checkbox"
					name="matchSystemTextSize"
				/>
				{{ t("settings.appearance.matchSystemTextSize") }}
			</label>
			<p v-if="store.state.settings.matchSystemTextSize" class="theme-pair-hint">
				{{ systemTextSizeHint }}
			</p>
		</div>
		<div
			ref="fontSizeRow"
			role="group"
			aria-labelledby="label-font-size"
			:class="['font-size-setting', {'is-disabled': matchingSystemTextSize}]"
		>
			<!-- No `name`: the window's generic @change handler would store the
			     raw slider index. While the slider moves only the sample below
			     follows it; the setting is applied when it is let go. -->
			<span class="font-size-end font-size-end-small" aria-hidden="true">A</span>
			<span class="font-size-slider">
				<input
					type="range"
					min="0"
					:max="fontSizes.length - 1"
					step="1"
					list="font-size-stops"
					:value="shownIndex"
					:aria-valuetext="shownLabel"
					:aria-label="fontSizeAriaLabel"
					:disabled="matchingSystemTextSize"
					@input="onFontSizeInput"
					@change="onFontSizeChange"
				/>
			</span>
			<span class="font-size-end font-size-end-large" aria-hidden="true">A</span>
			<datalist id="font-size-stops">
				<option
					v-for="(size, index) in fontSizes"
					:key="size"
					:value="index"
					:label="fontSizeLabels[size]"
				></option>
			</datalist>
		</div>

		<h2 id="label-status-messages">
			{{ t("settings.appearance.statusHeading") }}
			<span class="tooltipped tooltipped-n tooltipped-no-delay" :aria-label="statusHelpLabel">
				<button class="extra-help" />
			</span>
		</h2>
		<div
			role="group"
			aria-labelledby="label-status-messages"
			class="settings-pictures"
			data-settings-choice="status-messages"
		>
			<label class="opt">
				<input
					:checked="store.state.settings.statusMessages === 'shown'"
					type="radio"
					name="statusMessages"
					value="shown"
				/>
				<OptionPicture kind="status" value="shown" />
				<span class="settings-picture-label">{{
					t("settings.appearance.statusShownShort")
				}}</span>
			</label>
			<label class="opt">
				<input
					:checked="store.state.settings.statusMessages === 'condensed'"
					type="radio"
					name="statusMessages"
					value="condensed"
				/>
				<OptionPicture kind="status" value="condensed" />
				<span class="settings-picture-label">{{
					t("settings.appearance.statusCondensedShort")
				}}</span>
			</label>
			<label class="opt">
				<input
					:checked="store.state.settings.statusMessages === 'hidden'"
					type="radio"
					name="statusMessages"
					value="hidden"
				/>
				<OptionPicture kind="status" value="hidden" />
				<span class="settings-picture-label">{{
					t("settings.appearance.statusHiddenShort")
				}}</span>
			</label>
		</div>
		<!-- A theme's own settings, shown while it is the theme. Only ps has
		     any; another theme would add its block here, keyed by its name.
		     Last of the page's own sections, so that choosing or leaving the
		     theme moves nothing above it. -->
		<template v-if="isPs">
			<h2 id="label-ps-animation">{{ t("settings.appearance.psAnimationHeading") }}</h2>
			<div role="group" aria-labelledby="label-ps-animation" class="scene-motion-options">
				<label v-for="level in sceneMotions" :key="level" class="opt">
					<input
						:checked="psAnimation === level"
						type="radio"
						name="psAnimation"
						:value="level"
					/>
					{{ sceneMotionLabels[level] }}
					<span class="opt-hint">{{ sceneMotionHints[level] }}</span>
				</label>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.psPauseWhenAway"
						type="checkbox"
						name="psPauseWhenAway"
					/>
					{{ t("settings.appearance.psPauseWhenAway") }}
					<span class="opt-hint">{{ t("settings.appearance.psPauseWhenAwayHint") }}</span>
				</label>
			</div>
			<h2 id="label-ps-words">{{ t("settings.appearance.psWordsHeading") }}</h2>
			<div role="group" aria-labelledby="label-ps-words" class="scene-motion-options">
				<label v-for="w in psWords" :key="w" class="opt">
					<input :checked="psWordsValue === w" type="radio" name="psWords" :value="w" />
					{{ psWordsLabels[w] }}
					<span class="opt-hint">{{ psWordsHints[w] }}</span>
				</label>
			</div>
		</template>
		<!-- Message details: the settings few change, one level down
		     (docs/resources/client-features.md § Settings pages). -->
		<details class="settings-group">
			<summary>
				<span class="settings-group-title">{{
					t("settings.appearance.detailsHeading")
				}}</span>
				<span class="settings-group-hint">{{
					t("settings.appearance.detailsSummary")
				}}</span>
			</summary>
			<div class="time-format settings-row">
				<label for="time-format">{{ t("settings.appearance.timeFormat") }}</label>
				<select
					id="time-format"
					class="input"
					:value="timeFormat"
					@change.stop="setTimeFormat"
				>
					<option v-for="format in timeFormats" :key="format.value" :value="format.value">
						{{ format.label }}
					</option>
				</select>
			</div>
			<h3 id="label-own-messages">{{ t("settings.appearance.ownMessagesHeading") }}</h3>
			<div
				role="group"
				aria-labelledby="label-own-messages"
				class="own-messages-options settings-pictures"
			>
				<label
					v-for="style in ownMessageStyles"
					:key="style"
					class="opt"
					:title="ownMessageHints[style]"
				>
					<input
						:checked="ownMessages === style"
						type="radio"
						name="ownMessages"
						:value="style"
					/>
					<OptionPicture kind="own" :value="style" />
					<span class="settings-picture-label">{{ ownMessageStyleLabels[style] }}</span>
				</label>
			</div>
			<div>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.highlightMessages"
						type="checkbox"
						name="highlightMessages"
					/>
					{{ t("settings.appearance.emphasizeHighlights") }}
				</label>
			</div>
			<div>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.coloredNicks"
						type="checkbox"
						name="coloredNicks"
					/>
					{{ t("settings.appearance.coloredNicksSwitch") }}
				</label>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.autocomplete"
						type="checkbox"
						name="autocomplete"
					/>
					{{ t("settings.appearance.autocompleteSwitch") }}
				</label>
			</div>
			<div class="nick-postfix settings-row">
				<label for="nickPostfix">
					{{ t("settings.appearance.nickPostfixRow") }}
					<span
						class="tooltipped tooltipped-n tooltipped-no-delay"
						:aria-label="nickPostfixHelp"
					>
						<button class="extra-help" />
					</span>
				</label>
				<input
					id="nickPostfix"
					dir="auto"
					:value="store.state.settings.nickPostfix"
					type="text"
					name="nickPostfix"
					class="input"
				/>
			</div>
			<div>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.markdown"
						type="checkbox"
						name="markdown"
					/>
					{{ t("settings.appearance.markdownSwitch") }}
				</label>
			</div>
			<div>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.motd"
						type="checkbox"
						name="motd"
					/>{{ " "
					}}<I18nFrame :text="t('settings.appearance.showMotd', {motd: KEEP})"
						><template v-slot:motd
							><abbr :title="motdTitle">MOTD</abbr></template
						></I18nFrame
					>
				</label>
			</div>
		</details>
	</div>
</template>

<style>
.own-messages-options .own-messages-hint,
.scene-motion-options .opt-hint {
	display: block;
	color: var(--body-color-muted);
	font-size: 0.875rem;
}

/* Themes: a sideways row of small chat windows in each theme's colours. */
#settings .theme-swatches {
	display: flex;
	gap: 0.5rem;
	overflow-x: auto;
	scroll-snap-type: x proximity;
	scrollbar-width: thin;
	padding-block-end: 0.375rem;
}

#settings .theme-swatches .theme-swatch {
	flex: 0 0 6.5rem;
	scroll-snap-align: start;
}

/* Every name gets two lines' room: following the system names a pair
 * ("Coffee / Creama"), which wraps, and the row grew taller than the
 * single names a held light or dark half shows. */
#settings .theme-swatches .settings-picture-label {
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: 2.5em;
}

.theme-swatch-scroller {
	position: relative;
}

/* The edge with more past it fades out, so a cut-off theme reads as "more
 * this way" rather than as the end. */
.theme-swatch-scroller.more-end .theme-swatches {
	mask-image: linear-gradient(to var(--swatch-end, right), #000 calc(100% - 3rem), transparent);
}

.theme-swatch-scroller.more-start .theme-swatches {
	mask-image: linear-gradient(to var(--swatch-start, left), #000 calc(100% - 3rem), transparent);
}

.theme-swatch-scroller.more-start.more-end .theme-swatches {
	mask-image: linear-gradient(
		to right,
		transparent,
		#000 3rem,
		#000 calc(100% - 3rem),
		transparent
	);
}

[dir="rtl"] .theme-swatch-scroller {
	--swatch-end: left;
	--swatch-start: right;
}

/* A round arrow at each edge with more behind it. */
.theme-swatch-more {
	position: absolute;
	top: 1.4rem;
	z-index: 2;
	display: grid;
	place-items: center;
	width: 2rem;
	height: 2rem;
	padding: 0;
	border: 1px solid rgb(128 128 128 / 35%);
	border-radius: 50%;
	background: var(--window-bg-color);
	box-shadow: 0 0.125rem 0.5rem rgb(0 0 0 / 30%);
	color: var(--body-color);
	cursor: pointer;
}

.theme-swatch-more::before {
	content: "";
	width: 0.45rem;
	height: 0.45rem;
	border-block-start: 2px solid currentcolor;
	border-inline-end: 2px solid currentcolor;
	transform: translateX(-0.1rem) rotate(45deg);
}

.theme-swatch-more-start::before {
	transform: translateX(0.1rem) rotate(-135deg);
}

[dir="rtl"] .theme-swatch-more::before {
	transform: translateX(0.1rem) rotate(-135deg);
}

[dir="rtl"] .theme-swatch-more-start::before {
	transform: translateX(-0.1rem) rotate(45deg);
}

.theme-swatch-more-start {
	inset-inline-start: -0.25rem;
}

.theme-swatch-more-end {
	inset-inline-end: -0.25rem;
}

.theme-swatch-more:hover,
.theme-swatch-more:focus-visible {
	border-color: var(--button-color);
}

.theme-swatch-art {
	display: flex;
	height: 3.75rem;
	border-radius: 0.375rem;
	overflow: hidden;
	box-shadow: inset 0 0 0 1px rgb(128 128 128 / 30%);
}

.theme-swatch-half {
	--sw-bg: var(--window-bg-color);
	--sw-fg: var(--body-color);
	--sw-accent: var(--button-color);

	display: flex;
	flex: 1 1 0;
	flex-direction: column;
	justify-content: center;
	gap: 0.3rem;
	padding: 0.4rem 0.5rem;
	background: var(--sw-bg);
}

.theme-swatch-half i {
	display: block;
	height: 0.3rem;
	border-radius: 0.15rem;
	background: color-mix(in srgb, var(--sw-fg) 70%, transparent);
}

.theme-swatch-half i:first-child {
	width: 40%;
	background: var(--sw-accent);
}

.theme-swatch-half i:nth-child(2) {
	width: 85%;
}

.theme-swatch-half i:nth-child(3) {
	width: 60%;
}

.theme-pair-hint {
	color: var(--body-color-muted);
	margin: 0.25rem 0 0;
}

.font-size-setting {
	display: flex;
	flex-wrap: nowrap;
	align-items: center;
	gap: 10px;
}

/*
 * The one deliberate px island in the chrome: the slider is the control that
 * changes the scale, so it must not change size with it. Nothing else moves
 * while it is dragged either — only the sample below renders the new step,
 * and the page takes the scale when the slider is let go.
 */
.font-size-setting .font-size-slider {
	flex: 1 1 160px;
	min-width: 0;
	height: 24px;
}

.font-size-setting input[type="range"] {
	display: block;
	accent-color: var(--button-color);
	width: 100%;
	height: 100%;
	margin: 0;
	font-size: 16px;
}

/* The preview at the top of the page: a few lines of chat in the theme,
 * look, size and status messages chosen. Everything in it is em, so the
 * inline font-size (the text size step's percentage of the browser default,
 * whatever the page is at) scales the whole of it. It stays at the top of
 * the pane while the page scrolls, where the pane is tall enough to spare
 * the room. */
.appearance-preview-wrap {
	z-index: 2;
	margin: -1.25rem -1.5rem 0;
	padding: 1.25rem 1.5rem 0.5rem;
	background: var(--window-bg-color);
}

@container settings (min-width: 44rem) {
	.appearance-preview-wrap {
		margin-inline: -2rem;
		padding-inline: 2rem;
	}
}

@media (min-height: 40rem) {
	.appearance-preview-wrap {
		position: sticky;
		top: -1.25rem;
	}
}

/* One height whatever is chosen (in rem, so a drag of the text size
 * slider does not move the slider under the finger): the newest line at
 * the bottom, as in a chat, and an older one that does not fit fades out
 * at the top. */
.appearance-preview {
	display: flex;
	flex-direction: column;
	justify-content: flex-end;
	gap: 0.3em;
	position: relative;
	box-sizing: border-box;
	height: 12.5rem;
	padding: 0.6em 0.75em;
	border: 1px solid var(--settings-card-line, rgb(127 127 127 / 30%));
	border-radius: 0.75rem;
	background: var(--chat-bg, var(--window-bg-color));
	color: var(--body-color);
	line-height: 1.4;
	overflow: hidden;
}

.appearance-preview::before {
	content: "";
	position: absolute;
	inset: 0 0 auto;
	z-index: 1;
	height: 1.5rem;
	background: linear-gradient(var(--chat-bg, var(--window-bg-color)), transparent);
	pointer-events: none;
}

.appearance-preview .time {
	color: var(--body-color-muted);
	font-variant-numeric: tabular-nums;
}

.appearance-preview .from {
	font-weight: bold;
}

.appearance-preview .text {
	overflow-wrap: normal;
}

.appearance-preview .preview-status {
	color: var(--body-color-muted);
	font-size: 0.85em;
}

.appearance-preview .preview-status::before {
	content: "→ ";
}

.appearance-preview .preview-avatar {
	display: none;
}

/* A line run on from the one before (Combine messages): no name, time or
 * picture again, tucked closer under it. */
.appearance-preview .preview-continued {
	margin-block-start: -0.2em;
}

.appearance-preview .preview-continued .preview-head {
	display: none;
}

.appearance-preview .preview-continued .preview-avatar {
	visibility: hidden;
}

/* Classic: time, name and words on one line. */
.preview-lines .preview-body,
.preview-lines .preview-head {
	display: inline;
}

.preview-lines .preview-head > * {
	margin-inline-end: 0.5em;
}

.preview-own-muted.preview-lines .preview-self .text {
	color: var(--body-color-muted);
}

.preview-own-band.preview-lines .preview-self {
	margin-inline: -0.75em;
	padding-inline: 0.75em;
	background: color-mix(in srgb, var(--button-color) 10%, transparent);
}

/* Messenger: bubbles, a round avatar beside others', yours at the end. */
.preview-bubbles .preview-msg {
	display: flex;
	align-items: flex-end;
	gap: 0.4em;
}

.preview-bubbles .preview-avatar,
.preview-workspace .preview-avatar {
	display: grid;
	flex: none;
	place-items: center;
	width: 1.6em;
	height: 1.6em;
	border-radius: 50%;
	background: color-mix(in srgb, var(--button-color) 35%, transparent);
	color: var(--body-color);
	font-size: 0.85em;
	font-weight: bold;
	text-transform: uppercase;
}

.preview-bubbles .preview-body {
	display: grid;
	max-width: 80%;
	padding: 0.3em 0.65em;
	border-radius: 1em;
	background: color-mix(in srgb, var(--body-color) 9%, transparent);
}

.preview-bubbles .preview-head {
	font-size: 0.8em;
}

.preview-bubbles .preview-head .time {
	display: none;
}

.preview-bubbles .preview-self {
	justify-content: flex-end;
}

.preview-bubbles .preview-self .preview-avatar,
.preview-bubbles .preview-self .preview-head {
	display: none;
}

.preview-bubbles .preview-self .preview-body {
	background: color-mix(in srgb, var(--button-color) 24%, transparent);
}

.preview-bubbles .preview-status {
	text-align: center;
}

/* Workspace: an avatar, then the name and time over the words. */
.preview-workspace .preview-msg {
	display: flex;
	align-items: flex-start;
	gap: 0.6em;
}

.preview-workspace .preview-avatar {
	border-radius: 0.4em;
}

.preview-workspace .preview-body {
	display: grid;
}

.preview-workspace .preview-head {
	display: flex;
	flex-direction: row-reverse;
	justify-content: flex-end;
	gap: 0.5em;
}

.preview-workspace .preview-head .time {
	font-size: 0.8em;
	align-self: center;
}

/* The text size slider: a small A at its start and a large one at its end. */
.font-size-setting .font-size-end {
	flex: none;
	color: var(--body-color-muted);
	font-weight: 600;
	line-height: 1;
}

.font-size-setting .font-size-end-small {
	font-size: 0.75rem;
}

.font-size-setting .font-size-end-large {
	font-size: 1.375rem;
}

/* A choice this theme does not offer stays in its place, switched off. */
#settings .is-disabled {
	opacity: 0.45;
}

#settings .is-disabled,
#settings .is-disabled .opt {
	cursor: default;
}

.look-note {
	margin-block-end: 0.75rem;
}

/* The light/dark choice first: it decides which colours the themes show. */
.theme-modes-first {
	margin-block: 0 0.75rem;
}
</style>

<script lang="ts">
import {computed, defineComponent, nextTick, onMounted, onUnmounted, ref} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import {KEEP} from "../../js/i18n/core";
import I18nFrame from "../I18nFrame.vue";
import OptionPicture from "./OptionPicture.vue";
import {THEMES} from "../../js/themeRegistry";
import {normalizeSceneMotion, SCENE_MOTIONS, type SceneMotion} from "../../js/themeScene";
import {normalizePsWords, psWords, type PsWords} from "../../js/helpers/psWords";
import {themeAppearance, themeChoices, themePartner} from "../../js/helpers/themeAppearance";
import {clockTime} from "../../js/helpers/messageTime";
import {clockOf, TIME_FORMATS, timeFormatOf, type TimeFormat} from "../../js/helpers/timeFormat";
import {isIOSShell} from "../../js/helpers/shell";
import {systemTextSizeAvailable} from "../../js/helpers/systemTextSize";
import {
	fontSizeScale,
	fontSizes,
	normalizeFontSize,
	type FontSize,
} from "../../js/helpers/fontSize";
import {
	normalizeOwnMessageStyle,
	ownMessageStyles,
	OwnMessageStyle,
} from "../../js/helpers/ownMessages";
import {
	messageLayouts,
	normalizeMessageLayout,
	themeOffersLooks,
	type MessageLayout,
} from "../../js/helpers/messageLayout";
type ThemeMode = "auto" | "light" | "dark";

export default defineComponent({
	name: "AppearanceSettings",
	components: {I18nFrame, OptionPicture},
	setup() {
		const store = useStore();
		const {t} = useI18n();

		const motdTitle = computed(() => t("settings.appearance.motdTitle"));
		const statusHelpLabel = computed(() => t("settings.appearance.statusHelp"));
		const nickPostfixHelp = computed(() => t("settings.appearance.nickPostfixHelp"));
		const fontSizeAriaLabel = computed(() => t("settings.appearance.fontSizeAria"));

		const fontSize = computed(() => normalizeFontSize(store.state.settings.fontSize));

		const ownMessages = computed(() =>
			normalizeOwnMessageStyle(store.state.settings.ownMessages)
		);
		// Labels and hints translate here, at the render site, like the font
		// size steps below: the module is Vue-free.
		const ownMessageStyleLabels = computed<Record<OwnMessageStyle, string>>(() => ({
			muted: t("settings.appearance.ownMessagesMuted"),
			band: t("settings.appearance.ownMessagesBand"),
			plain: t("settings.appearance.ownMessagesPlain"),
		}));
		const ownMessageHints = computed<Record<OwnMessageStyle, string>>(() => ({
			muted: t("settings.appearance.ownMessagesMutedHint"),
			band: t("settings.appearance.ownMessagesBandHint"),
			plain: t("settings.appearance.ownMessagesPlainHint"),
		}));

		// The ps theme's Scene animation levels (themeScene.ts SceneMotion).
		const psAnimation = computed(() => normalizeSceneMotion(store.state.settings.psAnimation));
		const sceneMotionLabels = computed<Record<SceneMotion, string>>(() => ({
			auto: t("settings.appearance.psMotionAuto"),
			full: t("settings.appearance.psMotionFull"),
			calm: t("settings.appearance.psMotionCalm"),
			still: t("settings.appearance.psMotionStill"),
		}));
		const sceneMotionHints = computed<Record<SceneMotion, string>>(() => ({
			auto: t("settings.appearance.psMotionAutoHint"),
			full: t("settings.appearance.psMotionFullHint"),
			calm: t("settings.appearance.psMotionCalmHint"),
			still: t("settings.appearance.psMotionStillHint"),
		}));
		// The look (helpers/messageLayout.ts). A light/dark pair offers the
		// choice in both halves or neither, so the chosen theme decides.
		const offersLooks = computed(() => themeOffersLooks(store.state.settings.theme));
		const isPs = computed(() => store.state.settings.theme === "ps");
		const messageLayout = computed(() =>
			normalizeMessageLayout(store.state.settings.messageLayout)
		);
		const messageLayoutLabels = computed<Record<MessageLayout, string>>(() => ({
			lines: t("settings.appearance.messageLayoutLines"),
			bubbles: t("settings.appearance.messageLayoutBubbles"),
			workspace: t("settings.appearance.messageLayoutWorkspace"),
		}));
		const messageLayoutHints = computed<Record<MessageLayout, string>>(() => ({
			lines: t("settings.appearance.messageLayoutLinesHint"),
			bubbles: t("settings.appearance.messageLayoutBubblesHint"),
			workspace: t("settings.appearance.messageLayoutWorkspaceHint"),
		}));
		// Under the looks, every note laid in one place and the one that
		// applies shown (.settings-picked-hint): what the chosen look is, or
		// that this theme keeps its own; the longest keeps the height.
		const lookNotes = computed(() => [
			...messageLayouts.map((layout) => ({
				key: layout,
				text: messageLayoutHints.value[layout],
			})),
			{key: "fixed", text: t("settings.appearance.looksFixed")},
		]);
		const lookNoteKey = computed(() => (offersLooks.value ? messageLayout.value : "fixed"));
		// Messages run together in ps and in the two looks with runs.
		const groupingApplies = computed(
			() => isPs.value || (offersLooks.value && messageLayout.value !== "lines")
		);
		// The ps theme's Words over the plains (helpers/psWords.ts; docs/projects/ps-words.md).
		const psWordsValue = computed(() => normalizePsWords(store.state.settings.psWords));
		const psWordsLabels = computed<Record<PsWords, string>>(() => ({
			bubbles: t("settings.appearance.psWordsBubbles"),
			glass: t("settings.appearance.psWordsGlass"),
			scrim: t("settings.appearance.psWordsScrim"),
			outline: t("settings.appearance.psWordsOutline"),
			rim: t("settings.appearance.psWordsRim"),
			glow: t("settings.appearance.psWordsGlow"),
		}));
		const psWordsHints = computed<Record<PsWords, string>>(() => ({
			bubbles: t("settings.appearance.psWordsBubblesHint"),
			glass: t("settings.appearance.psWordsGlassHint"),
			scrim: t("settings.appearance.psWordsScrimHint"),
			outline: t("settings.appearance.psWordsOutlineHint"),
			rim: t("settings.appearance.psWordsRimHint"),
			glow: t("settings.appearance.psWordsGlowHint"),
		}));

		// The step under the slider while it is being dragged. Applying every
		// step live re-laid out the whole page (rem chrome) under the pointer
		// and moved the slider with it, so a drag only renders the sample
		// below; `change` — the pointer let go, or a keyboard step, which
		// fires both events — applies it and the page follows in one move.
		const draggedTo = ref<FontSize | null>(null);
		const shown = computed(() => draggedTo.value ?? fontSize.value);
		const shownIndex = computed(() => fontSizes.indexOf(shown.value));
		// The steps' labels translate here, at the render site: the module is
		// Vue-free and the pot is the only source of English copy.
		const fontSizeLabels = computed<Record<FontSize, string>>(() => ({
			tiny: t("settings.appearance.fontSizeTiny"),
			small: t("settings.appearance.fontSizeSmall"),
			medium: t("settings.appearance.fontSizeMedium"),
			large: t("settings.appearance.fontSizeLarge"),
			xlarge: t("settings.appearance.fontSizeXlarge"),
			huge: t("settings.appearance.fontSizeHuge"),
		}));
		const shownLabel = computed(() => fontSizeLabels.value[shown.value]);
		// The sample at the shown step: its percentage of the browser default,
		// through whatever the page is at now (1rem = the applied step).
		const sampleFontSize = computed(
			() => `${fontSizeScale[shown.value] / fontSizeScale[fontSize.value]}rem`
		);
		// The sample conversation speaks through the pot like everything else;
		// the sample nicks and clock times stand in for user content and
		// render verbatim.
		const sampleLines = computed(() => [
			{
				time: "12:34",
				from: "grandma",
				color: "color-4",
				text: t("settings.appearance.sampleGlasses"),
			},
			{
				time: "12:35",
				from: "you",
				color: "color-10",
				text: t("settings.appearance.sampleSlide"),
			},
			{
				time: "12:35",
				from: "you",
				color: "color-10",
				text: t("settings.appearance.sampleEnds"),
			},
		]);

		// The preview at the top: the sample conversation in the look chosen
		// (Classic where the theme offers no choice), a join and a part
		// between its lines as the status messages setting shows them, your
		// two lines in a row combined or not, and its names coloured or not.
		const previewLayout = computed<MessageLayout>(() =>
			offersLooks.value ? messageLayout.value : "lines"
		);
		const previewLines = computed(() => {
			const [first, second, third] = sampleLines.value;
			const joined = t("settings.appearance.sampleJoined", {nick: "grandpa"});
			const left = t("settings.appearance.sampleLeft", {nick: "bob"});
			const status = store.state.settings.statusMessages;
			const between =
				status === "shown"
					? [
							{key: "joined", status: true, text: joined},
							{key: "left", status: true, text: left},
					  ]
					: status === "condensed"
					? [{key: "both", status: true, text: `${joined} · ${left}`}]
					: [];

			return [
				{key: "first", status: false, self: false, ...first},
				...between,
				{key: "second", status: false, self: true, ...second},
				// Your second line in a row: with Combine messages on, it
				// runs on under the first, without your name again.
				{
					key: "third",
					status: false,
					self: true,
					continued: groupingApplies.value && store.state.settings.psGroupMessages,
					...third,
				},
			];
		});

		// A sample nick's colour, while names are coloured.
		const nickColor = (color: string) => (store.state.settings.coloredNicks ? color : "");

		const stepOf = (event: Event) =>
			fontSizes[Number((event.target as HTMLInputElement).value)];

		const onFontSizeInput = (event: Event) => {
			draggedTo.value = stepOf(event) ?? null;
		};

		// The whole page is sized in rem, so a new text size moves everything
		// on it: the slider is held where it was, under the finger, by
		// scrolling the page by as much as the size moved it.
		const fontSizeRow = ref<HTMLElement | null>(null);
		const scrollerOf = (element: HTMLElement): HTMLElement | null => {
			for (let node = element.parentElement; node; node = node.parentElement) {
				const overflow = getComputedStyle(node).overflowY;

				if (
					(overflow === "auto" || overflow === "scroll") &&
					node.scrollHeight > node.clientHeight
				) {
					return node;
				}
			}

			return null;
		};

		const onFontSizeChange = (event: Event) => {
			const value = stepOf(event);
			draggedTo.value = null;

			if (!value) {
				return;
			}

			const row = fontSizeRow.value?.querySelector("input") ?? null;
			const before = row?.getBoundingClientRect().top;
			void store.dispatch("settings/update", {name: "fontSize", value, sync: true});

			if (row && before !== undefined) {
				// The size applies at once (settings.ts sets an attribute),
				// so the page is held before it paints, again once Vue has
				// redrawn what follows the setting, and once more after the
				// sheet, sized in rem too, has settled into its new height.
				const hold = () => {
					const scroller = scrollerOf(row);

					if (scroller) {
						scroller.scrollTop += row.getBoundingClientRect().top - before;
					}
				};

				hold();
				void nextTick(() => {
					hold();
					requestAnimationFrame(hold);
				});
			}
		};

		// The list: one entry per light/dark pair while following the system,
		// every theme on its own otherwise (helpers/themeAppearance.ts).
		// A theme's picture: its own colours (themeRegistry.ts `swatch`); a
		// light/dark pair listed as one choice shows both halves, dark first.
		// A deploy's theme the registry does not know draws in the page's.
		const swatchHalves = (value: string) => {
			const pairs = store.state.settings.matchSystemAppearance ? themePartner(value) : null;
			const names = pairs
				? themeAppearance(value) === "dark"
					? [value, pairs]
					: [pairs, value]
				: [value];

			return names.map((name) => {
				const swatch = THEMES.find((theme) => theme.name === name)?.swatch;

				return {
					name,
					style: swatch
						? {"--sw-bg": swatch.bg, "--sw-fg": swatch.fg, "--sw-accent": swatch.accent}
						: {},
				};
			});
		};

		// The chosen theme in sight when the page opens, however far along
		// the row it sits.
		const swatchRow = ref<HTMLElement | null>(null);
		const moreStart = ref(false);
		const moreEnd = ref(false);

		// Whether themes lie past either edge. scrollLeft runs negative in a
		// right-to-left page, so its size is what counts.
		const updateSwatchEdges = () => {
			const row = swatchRow.value;

			if (!row) {
				return;
			}

			const along = Math.abs(row.scrollLeft);
			moreStart.value = along > 2;
			moreEnd.value = along + row.clientWidth < row.scrollWidth - 2;
		};

		/** A screen's width of themes towards the end (1) or the start (-1). */
		const scrollSwatches = (toward: 1 | -1) => {
			const row = swatchRow.value;

			if (!row) {
				return;
			}

			const rtl = getComputedStyle(row).direction === "rtl" ? -1 : 1;
			row.scrollBy({left: toward * rtl * row.clientWidth * 0.8, behavior: "smooth"});
		};

		onMounted(() => {
			const chosen = swatchRow.value?.querySelector<HTMLElement>(
				".theme-swatch:has(> input:checked)"
			);
			chosen?.scrollIntoView({block: "nearest", inline: "center"});
			updateSwatchEdges();
			window.addEventListener("resize", updateSwatchEdges);
		});

		onUnmounted(() => window.removeEventListener("resize", updateSwatchEdges));

		const themeChoiceList = computed(() =>
			themeChoices(
				store.state.serverConfiguration?.themes ?? [],
				store.state.settings.matchSystemAppearance,
				store.state.settings.theme
			)
		);

		// A light/dark pair's three ways to show: following the system
		// (matchSystemAppearance), or one half held. They write today's two
		// keys; a theme with no partner listed has no choice to make.
		const themeModeLabel = computed(() => t("settings.appearance.themeModeGroup"));
		const themeMode = computed((): ThemeMode => {
			if (store.state.settings.matchSystemAppearance) {
				return "auto";
			}

			return themeAppearance(store.state.settings.theme) ?? "auto";
		});
		const themeModesAvailable = computed(() => {
			const partner = themePartner(store.state.settings.theme);
			const listed = store.state.serverConfiguration?.themes ?? [];
			return !!partner && listed.some((theme) => theme.name === partner);
		});
		const themeModeFixed = computed(() => t("settings.appearance.themeModeFixed"));
		const themeModes = computed(() => [
			{value: "auto" as const, label: t("settings.appearance.themeModeAuto")},
			{value: "light" as const, label: t("settings.appearance.themeModeLight")},
			{value: "dark" as const, label: t("settings.appearance.themeModeDark")},
		]);
		const setThemeMode = (mode: ThemeMode) => {
			if (mode === "auto") {
				void store.dispatch("settings/update", {
					name: "matchSystemAppearance",
					value: true,
					sync: true,
				});
				return;
			}

			const chosen = store.state.settings.theme;
			const half = themeAppearance(chosen) === mode ? chosen : themePartner(chosen);
			void store.dispatch("settings/update", {
				name: "matchSystemAppearance",
				value: false,
				sync: true,
			});

			if (half && half !== chosen) {
				void store.dispatch("settings/update", {name: "theme", value: half, sync: true});
			}
		};

		// Time format: one choice over today's two switches (use12hClock,
		// showSeconds), each shown as the clock it gives.
		const timeFormats = computed(() => {
			const sample = new Date(2026, 0, 1, 14, 5, 9);
			return TIME_FORMATS.map((value) => ({
				value,
				label: clockTime(sample, clockOf(value)),
			}));
		});
		const timeFormat = computed(() =>
			timeFormatOf(store.state.settings.use12hClock, store.state.settings.showSeconds)
		);
		const setTimeFormat = (event: Event) => {
			const clock = clockOf((event.target as HTMLSelectElement).value as TimeFormat);

			for (const name of ["use12hClock", "showSeconds"] as const) {
				if (store.state.settings[name] !== clock[name]) {
					void store.dispatch("settings/update", {name, value: clock[name], sync: true});
				}
			}
		};

		// In the native shells the system's text size can stand in for the
		// slider (helpers/systemTextSize.ts); while it does, the slider and
		// its sample are hidden and the hint says where the size is set.
		const systemTextSize = systemTextSizeAvailable();
		const matchingSystemTextSize = computed(
			() => systemTextSize && store.state.settings.matchSystemTextSize
		);
		const iosShell = isIOSShell();
		const systemTextSizeHint = computed(() =>
			iosShell
				? t("settings.appearance.systemTextSizeIos")
				: t("settings.appearance.systemTextSizeAndroid")
		);

		return {
			KEEP,
			sceneMotions: SCENE_MOTIONS,
			psAnimation,
			sceneMotionLabels,
			sceneMotionHints,
			psWords,
			psWordsValue,
			offersLooks,
			isPs,
			messageLayout,
			messageLayouts,
			messageLayoutLabels,
			messageLayoutHints,
			psWordsLabels,
			psWordsHints,
			store,
			t,
			motdTitle,
			statusHelpLabel,
			nickPostfixHelp,
			fontSizeAriaLabel,
			systemTextSize,
			matchingSystemTextSize,
			systemTextSizeHint,
			themeModeLabel,
			themeMode,
			themeModes,
			themeModesAvailable,
			themeModeFixed,
			lookNotes,
			lookNoteKey,
			groupingApplies,
			fontSizeRow,
			setThemeMode,
			timeFormats,
			timeFormat,
			setTimeFormat,
			themeChoiceList,
			swatchHalves,
			swatchRow,
			moreStart,
			moreEnd,
			updateSwatchEdges,
			scrollSwatches,
			fontSizes,
			fontSizeLabels,
			ownMessages,
			ownMessageStyles,
			ownMessageStyleLabels,
			ownMessageHints,
			shownIndex,
			shownLabel,
			sampleFontSize,
			previewLayout,
			previewLines,
			nickColor,
			onFontSizeInput,
			onFontSizeChange,
		};
	},
});
</script>
