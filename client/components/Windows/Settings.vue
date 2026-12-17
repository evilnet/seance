<template>
	<div
		id="settings"
		v-backdrop="close"
		class="window screen-overlay"
		role="dialog"
		aria-modal="true"
		:aria-label="dialogLabel"
	>
		<div class="settings-modal">
			<div class="settings-frame">
				<div class="settings-side">
					<div class="settings-side-title" aria-hidden="true">
						{{ t("windows.settings.title") }}
					</div>
					<Navigation />
				</div>
				<div class="settings-modal-header">
					<h1>
						<span v-if="!activeTab" class="settings-title-plain">{{
							t("windows.settings.title")
						}}</span>
						<span v-if="activeTab" class="settings-title-in">
							<I18nFrame :text="t('windows.settings.titleIn', {section: KEEP})"
								><template v-slot:section
									><span class="settings-title-section">{{
										activeTab.label
									}}</span></template
								></I18nFrame
							>
						</span>
						<span v-if="activeTab" class="settings-title-only">{{
							activeTab.label
						}}</span>
					</h1>
					<button
						class="settings-modal-close settings-modal-done"
						type="button"
						@click="close"
					>
						{{ t("windows.settings.done") }}
					</button>
				</div>
				<div class="settings-modal-body">
					<div class="container" @change="onChange">
						<router-view></router-view>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>

<style>
/* Settings' pane is wider than the other dialogs': its page list takes 14rem. */
#settings .settings-modal {
	width: min(60rem, 100%);
	height: min(46rem, 100%);
}

/* The pages themselves, in the settings mockups' style (every theme's own
 * colours: the button colour is the accent, rgb(128 128 128 / x) the lines
 * and fills, so light and dark themes both read). Section labels in small
 * capitals; an on/off setting a row with its switch at the end; a choice of
 * a few a stack of cards, or, marked .settings-segmented, one row of them;
 * the page's one named group a card that unfolds. */
#settings .settings-modal-body > .container {
	width: min(42rem, 100%);
	padding: 1.25rem 1.5rem 2rem;
	margin: 0;
}

@container settings (min-width: 44rem) {
	#settings .settings-modal-body > .container {
		align-self: flex-start;
		padding-inline: 2rem;
	}
}

#settings .settings-modal-body h2 {
	margin: 2rem 0 0.5rem;
	padding: 0;
	border: 0;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
	font-weight: 600;
	letter-spacing: 0.05em;
	text-transform: uppercase;
}

#settings .settings-modal-body > .container > :first-child > h2:first-child,
#settings .settings-modal-body > .container > :first-child > :first-child > h2:first-child,
#settings .settings-modal-body .network-settings-heading h2 {
	margin-top: 0;
}

/* Help under a setting, in the muted colour and a size smaller. */
#settings .settings-modal-body .container p:not([role="alert"]) {
	color: var(--body-color-muted);
	font-size: 0.875rem;
	line-height: 1.5;
}

/* Buttons inside a page are actions beside a setting, not the page's
 * verdict: sentence case and a size smaller than the header's Done. */
#settings .settings-modal-body .btn {
	margin-bottom: 0;
	padding: 0.5rem 0.9rem;
	border-width: 1px;
	border-radius: 0.5rem;
	font-size: 0.875rem;
	font-weight: 600;
	letter-spacing: normal;
	word-spacing: normal;
	text-transform: none;
}

#settings .settings-modal-body input[type="time"],
#settings .settings-modal-body input.input,
#settings .settings-modal-body textarea.input {
	border-radius: 0.5rem;
}

/* A problem with notifications is a callout, not a run of red text. */
#settings .settings-modal-body .error {
	margin-block: 0.75rem;
	padding: 0.625rem 0.875rem;
	border-radius: 0.625rem;
	background: rgb(231 76 60 / 12%);
	font-size: 0.875rem;
	line-height: 1.45;
}

/* Diagnostics are for support, so they stay a quiet line until opened. */
#settings .push-diagnostics > summary {
	color: var(--body-color-muted);
	font-size: 0.875rem;
}

/* The do-not-disturb hours: bordered fields like every other input here. */
#settings .dnd-times label {
	display: inline-flex;
	align-items: center;
	gap: 0.5rem;
}

#settings .dnd-times input[type="time"] {
	height: 2.5rem;
	padding: 0 0.625rem;
	border: 1px solid rgb(127 127 127 / 35%);
	background: transparent;
	color: inherit;
	font: inherit;
}

/* Its days are chips: the checkbox stays for the keyboard and screen
 * readers but is drawn as the chip's fill. */
#settings .dnd-days label {
	position: relative;
	display: inline-flex;
	align-items: center;
	padding: 0.375rem 0.75rem;
	border: 1px solid rgb(127 127 127 / 35%);
	border-radius: 999px;
	font-size: 0.875rem;
	cursor: pointer;
}

#settings .dnd-days label:has(> input:checked) {
	border-color: var(--button-color);
	background: color-mix(in srgb, var(--button-color) 15%, transparent);
	font-weight: 600;
}

#settings .dnd-days label:has(> input:focus-visible) {
	outline: 2px solid var(--button-color);
	outline-offset: 2px;
}

#settings .dnd-days input {
	position: absolute;
	inset: 0;
	margin: 0;
	opacity: 0;
	cursor: pointer;
}

#settings .dnd-days {
	gap: 0.5rem;
}

/* The sound switch shares its row, and its hairline, with Play sound. */
#settings .notification-sound {
	flex-wrap: nowrap;
	border-block-end: 1px solid rgb(128 128 128 / 16%);
}

#settings .notification-sound .opt:has(> input[type="checkbox"]) {
	flex: 1 1 auto;
	border-block-end: 0;
}

#settings .notification-sound .btn {
	flex-shrink: 0;
	padding-block: 0.375rem;
}

#settings .settings-modal-body h3 {
	margin: 1.25rem 0 0.5rem;
	color: var(--body-color);
	font-size: 0.9375rem;
	font-weight: 600;
}

#settings .settings-hint,
#settings .opt-hint,
#settings .own-messages-hint {
	display: block;
	margin: 0.25rem 0 0;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
	line-height: 1.45;
}

/* An on/off setting: the words at the start, the switch at the end, a
 * hairline between rows. A float, not flex: the label's words are bare text
 * beside a help button and a hint. */
#settings .opt:has(> input[type="checkbox"]) {
	display: flow-root;
	padding-block: 0.75rem;
	border-block-end: 1px solid rgb(128 128 128 / 16%);
	cursor: pointer;
}

#settings .opt > input[type="checkbox"] {
	float: inline-end;
	margin-block: 0.05em 0;
	margin-inline: 1rem 0;
}

/* A choice among a few: each a card, the chosen one in the accent. */
#settings .opt:has(> input[type="radio"]) {
	display: block;
	margin-block: 0.375rem;
	padding: 0.625rem 0.875rem;
	border: 1px solid rgb(128 128 128 / 28%);
	border-radius: 0.625rem;
	cursor: pointer;
	transition: border-color 0.15s, background-color 0.15s;
}

#settings .opt:has(> input[type="radio"]:hover) {
	border-color: rgb(128 128 128 / 50%);
}

#settings .opt:has(> input[type="radio"]:checked) {
	border-color: var(--button-color);
	background: color-mix(in srgb, var(--button-color) 10%, transparent);
}

#settings .opt > input[type="radio"] {
	margin-inline-end: 0.6em;
}

/* A short choice of a few words each sits in one row, the radio itself
 * hidden (still the focus and what a screen reader reads). */
#settings .settings-segmented {
	display: flex;
	flex-wrap: wrap;
	gap: 0.375rem;
	margin-block: 0.5rem 0;
}

#settings .settings-segmented .opt:has(> input[type="radio"]) {
	flex: 1 1 0;
	min-width: max-content;
	margin: 0;
	padding: 0.55rem 0.75rem;
	text-align: center;
}

#settings .settings-segmented .opt > input[type="radio"] {
	position: absolute;
	opacity: 0;
	pointer-events: none;
}

#settings .opt:has(> input[type="radio"]:focus-visible) {
	outline: 2px solid var(--button-color);
	outline-offset: 2px;
}

#settings .settings-modal-body .input {
	border-radius: 0.5rem;
}

#settings .settings-modal-body select.input,
#settings .settings-modal-body input.input {
	height: 2.75rem;
}

/* A page's one named group (docs/resources/client-features.md § Settings
 * pages): the settings few change, in a card that unfolds, its summary
 * saying what it holds. One level down, never two. */
#settings .settings-group {
	margin-block: 2rem 0.5rem;
	border: 1px solid rgb(128 128 128 / 28%);
	border-radius: 0.75rem;
	overflow: hidden;
	overflow: clip;
}

#settings .settings-group > summary {
	position: relative;
	padding: 0.875rem 3rem 0.875rem 1.125rem;
	list-style: none;
	background: rgb(128 128 128 / 7%);
	cursor: pointer;
}

#settings .settings-group > summary::-webkit-details-marker {
	display: none;
}

#settings .settings-group > summary::after {
	content: "";
	position: absolute;
	inset-inline-end: 1.25rem;
	top: 50%;
	width: 0.5rem;
	height: 0.5rem;
	border-inline-end: 2px solid var(--body-color-muted);
	border-block-end: 2px solid var(--body-color-muted);
	transform: translateY(-70%) rotate(45deg);
	transition: transform 0.15s;
}

#settings .settings-group[open] > summary::after {
	transform: translateY(-30%) rotate(-135deg);
}

#settings .settings-group-title {
	display: block;
	font-size: 1rem;
	font-weight: 600;
}

#settings .settings-group-hint {
	display: block;
	margin-block-start: 0.125rem;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
}

#settings .settings-group > :not(summary) {
	box-sizing: border-box;
	margin-inline: 1.125rem;
}

#settings .settings-group[open] > summary {
	box-shadow: inset 0 -1px 0 rgb(128 128 128 / 22%);
}

#settings .settings-group > :last-child {
	margin-block-end: 1rem;
}

/* A label with its control at the row's end (time format, nick postfix),
 * on the same hairline as the switch rows. */
#settings .settings-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	margin: 0;
	padding-block: 0.5rem;
	border-block-end: 1px solid rgb(128 128 128 / 16%);
}

#settings .settings-row > label {
	flex: 1 1 auto;
	margin: 0;
}

#settings .settings-row > .input {
	flex: 0 0 auto;
	width: auto;
	max-width: 55%;
	margin: 0;
}

#settings .nick-postfix > .input {
	width: 5rem;
	text-align: center;
}

/* Choices you see rather than read: a row of pictures (OptionPicture.vue),
 * each with its name under it. The radio covers the whole card, unseen, so
 * a tap anywhere picks it and the keyboard still moves between them. */
#settings .settings-pictures {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 0.5rem;
	margin-block: 0.5rem;
}

#settings .settings-pictures .opt:has(> input[type="radio"]) {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 0.375rem;
	margin: 0;
	padding: 0.375rem;
	border: 1px solid rgb(128 128 128 / 28%);
	border-radius: 0.625rem;
	background: none;
	text-align: center;
}

#settings .settings-pictures .opt:has(> input[type="radio"]:checked) {
	border-color: var(--button-color);
	box-shadow: 0 0 0 1px var(--button-color);
	background: color-mix(in srgb, var(--button-color) 10%, transparent);
}

#settings .settings-pictures .opt > input[type="radio"] {
	position: absolute;
	inset: 0;
	z-index: 1;
	width: 100%;
	height: 100%;
	margin: 0;
	opacity: 0;
	cursor: pointer;
}

/* At big text sizes the pane is narrow in rem: each picture goes beside
 * its name, one choice a row, rather than three squeezed side by side. The
 * theme row keeps scrolling sideways. */
@container settings (max-width: 21rem) {
	#settings .settings-pictures:not(.theme-swatches) {
		grid-template-columns: minmax(0, 1fr);
	}

	#settings .settings-pictures:not(.theme-swatches) .opt:has(> input[type="radio"]) {
		flex-direction: row;
		align-items: center;
		gap: 0.75rem;
		text-align: start;
	}

	#settings .settings-pictures:not(.theme-swatches) .option-picture {
		flex: 0 0 4.75rem;
		height: 3.25rem;
	}

	#settings .settings-row {
		flex-wrap: wrap;
	}

	#settings .settings-row > .input {
		max-width: 100%;
	}
}

#settings .settings-picture-label {
	overflow-wrap: break-word;
	hyphens: auto;
}

#settings .settings-picture-tag {
	display: block;
	color: var(--body-color-muted);
	font-size: 0.75rem;
	font-weight: normal;
}

/* Under a row of pictures whose choice has a cost, that cost in words. */
#settings .settings-picked-hint {
	min-height: 2.6em;
	margin-block-start: 0.25rem;
}

#settings .settings-picture-label {
	font-size: 0.875rem;
	line-height: 1.25;
}

#settings .settings-pictures .opt:has(> input:checked) .settings-picture-label {
	font-weight: 600;
}

/* A choice's one-line description starts with a capital, like a sentence,
 * whatever the catalog's case. */
#settings .settings-picked-hint::first-letter,
#settings .opt-hint::first-letter,
#settings .own-messages-hint::first-letter {
	text-transform: uppercase;
}

#settings .settings-group h3 {
	margin-block: 1.25rem 0;
}

/* The settings window is a modal (and the oper panel, Windows/OperPanel.vue,
 * Help and the release notes, Windows/Help.vue and Windows/Changelog.vue,
 * borrow the same frame): a dimmed backdrop over the whole app
 * (sidebar included — absolute within #viewport, above the sidebar's
 * z-index 10, so it never fights the hamburger or the swipe) with the
 * settings in their own pane on top. The route is still /settings/…, so
 * deep links, reloads and leavePage() behave exactly as before; only the
 * rendering is an overlay, and the conversation stays drawn under it
 * (App.vue, router.ts chatUnderlay). */
#settings.window,
#oper.window,
#help.window,
#changelog.window,
#bouncer.window,
.settings-layer {
	position: absolute;
	inset: 0;
	z-index: 20;
	background: var(--overlay-bg-color);
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 1.5rem;
	/* clip, not hidden: a hidden box still scrolls when something inside it
	 * is scrolled into view — focus moving to a field as the keyboard opens,
	 * VoiceOver or TalkBack stepping through, scrollIntoView — and the pane
	 * slid up off a strip of empty backdrop it could not scroll back from.
	 * Only .settings-modal-body scrolls. hidden first, for a browser without
	 * clip (Safari 15 and older), which drops the declaration it cannot read. */
	overflow: hidden;
	overflow: clip;
}

/* A layer over the settings modal, for a page opened from one of its tabs
 * (the script editor, Settings/ScriptEdit.vue; the aliases,
 * Settings/AliasesOverlay.vue): the same frame, its own .settings-modal
 * pane over a backdrop that dims the settings under it, one step above
 * them (20) and below the confirm dialog and the menus (999 and up), so a
 * question asked from it shows over it. */
.settings-layer {
	z-index: 30;
}

/* A fixed height, not content-driven: the pane holds still when tabs of
 * different lengths come and go, and the body scrolls inside. The pane is
 * the size container the tab strip asks for its icons-only switch
 * (Navigation.vue), replacing the old container on #settings. */
.settings-modal {
	display: flex;
	flex-direction: column;
	width: min(52rem, 100%);
	height: min(44rem, 100%);
	background: var(--window-bg-color);
	border-radius: 0.875rem;
	box-shadow: 0 1.5rem 4rem rgb(0 0 0 / 50%);
	overflow: hidden;
	overflow: clip;
	/* stylelint-disable-next-line property-no-unknown */
	container-type: inline-size;
	/* stylelint-disable-next-line property-no-unknown */
	container-name: settings;
}

.settings-modal-header {
	display: flex;
	align-items: center;
	padding: 0.75rem 1rem 0;
}

.settings-modal-header h1 {
	flex: 1 1 auto;
	margin: 0;
	font-size: 1.375em;
}

/* Settings' own layout (the other dialogs borrow only the pane): the page
 * list down the start side and the open page's name over the body when the
 * pane is wide enough, as in the settings mockups; on a narrow pane the list
 * is an icon strip under a "Settings › Appearance" title. The grid is on a
 * child of the pane because the pane is the size container it asks. */
.settings-frame {
	display: grid;
	grid-template:
		"head" auto
		"nav" auto
		"body" 1fr / minmax(0, 1fr);
	height: 100%;
	min-height: 0;
}

.settings-frame > .settings-side {
	grid-area: nav;
	min-width: 0;
}

.settings-frame > .settings-modal-header {
	grid-area: head;
}

.settings-frame > .settings-modal-body {
	grid-area: body;
	min-height: 0;
}

.settings-side-title {
	display: none;
}

/* The title names the open page: "Settings › Appearance", the "Settings ›"
 * muted; at the biggest text sizes on a phone, "Appearance" alone. */
.settings-title-only {
	display: none;
}

.settings-title-in {
	color: var(--body-color-muted);
	font-weight: normal;
}

.settings-title-section {
	color: var(--body-color);
	font-weight: bold;
}

@container settings (min-width: 44rem) {
	.settings-frame {
		grid-template:
			"nav head" auto
			"nav body" 1fr / 14rem minmax(0, 1fr);
	}

	.settings-frame > .settings-side {
		display: flex;
		flex-direction: column;
		background: rgb(128 128 128 / 7%);
		box-shadow: inset -1px 0 0 rgb(128 128 128 / 22%);
		overflow-y: auto;
	}

	.settings-side-title {
		display: block;
		padding: 1.25rem 1.5rem 0.75rem;
		font-size: 1.25rem;
		font-weight: 600;
	}

	.settings-frame > .settings-modal-header {
		padding-block: 0.75rem;
		padding-inline: 2rem 1rem;
		box-shadow: inset 0 -1px 0 rgb(128 128 128 / 22%);
	}

	.settings-title-in {
		display: none;
	}

	.settings-title-only {
		display: inline;
		font-weight: 600;
	}
}

@container settings (max-width: 16rem) {
	.settings-title-in {
		display: none;
	}

	.settings-title-only {
		display: inline;
	}
}

/* Settings closes with Done at the header's end, where iOS and Android put
 * it; changes save as they are made, so there is nothing to confirm. */
#settings .settings-modal-header .settings-modal-done {
	flex-shrink: 0;
	padding: 0.5rem 0.75rem;
	border-radius: 0.5rem;
	color: var(--button-color);
	font-size: 1rem;
	font-weight: 600;
}

#settings .settings-modal-header .settings-modal-done:hover,
#settings .settings-modal-header .settings-modal-done:focus-visible {
	background: color-mix(in srgb, var(--button-color) 12%, transparent);
}

.settings-modal-close {
	color: var(--body-color-muted);
	font-size: 1.125rem;
	line-height: 1;
	padding: 0.35em 0.5em;
}

.settings-modal-close:hover,
.settings-modal-close:focus {
	color: var(--body-color);
}

.settings-modal-body {
	flex: 1 1 auto;
	display: flex;
	flex-direction: column;
	overflow-y: auto;
	scrollbar-width: thin;
	overscroll-behavior: contain;
	-webkit-overflow-scrolling: touch;
	padding-top: 1rem;
}

/* A heading's top margin parts it from the section above; a tab's first
 * heading has none, so it sits the body's padding below the tab strip. */
.settings-modal-body > .container > :first-child > h2:first-child,
.settings-modal-body > .container > :first-child > :first-child > h2:first-child {
	margin-top: 0;
}

.settings-modal-footer {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	padding: 0.6rem 1rem;
	/* An inset hairline, like the tab strip's, not a border: no box growth. */
	box-shadow: inset 0 1px 0 rgb(128 128 128 / 30%);
}

.settings-modal-note {
	color: var(--body-color-muted);
	font-size: 0.875em;
}

.settings-modal-footer .btn {
	margin: 0;
}

/* On a phone the modal is the page: no backdrop margin, no rounding. The
 * breakpoint matches the sidebar's overlay mode. */
@media (max-width: 768px) {
	#settings.window,
	#oper.window,
	#help.window,
	#changelog.window,
	#bouncer.window,
	.settings-layer {
		padding: 0;
	}

	.settings-modal,
	#settings .settings-modal {
		width: 100%;
		height: 100%;
		border-radius: 0;
	}
}
</style>

<script lang="ts">
import {defineComponent, computed} from "vue";
import {useRoute} from "vue-router";
import Navigation from "../Settings/Navigation.vue";
import I18nFrame from "../I18nFrame.vue";
import {useI18n} from "../../js/i18n";
import {KEEP} from "../../js/i18n/core";
import {useSettingsTabs} from "../../js/hooks/use-settings-tabs";
import {useStore} from "../../js/store";
import {leavePage} from "../../js/router";

export default defineComponent({
	name: "Settings",
	components: {
		Navigation,
		I18nFrame,
	},
	setup() {
		const store = useStore();
		const route = useRoute();
		const {t} = useI18n();
		const dialogLabel = computed(() => t("windows.settings.title"));
		const {active: activeTab} = useSettingsTabs();

		const onChange = (event: Event) => {
			// NetworkEdit has its own form and persistence contract; its fields
			// are not global client settings.
			if (route.name === "NetworkEdit") {
				return;
			}

			const ignore = ["old_password", "new_password", "verify_password"];

			const name = (event.target as HTMLInputElement).name;

			if (ignore.includes(name)) {
				return;
			}

			let value: boolean | string;

			if ((event.target as HTMLInputElement).type === "checkbox") {
				value = (event.target as HTMLInputElement).checked;
			} else {
				value = (event.target as HTMLInputElement).value;
			}

			void store.dispatch("settings/update", {name, value, sync: true});
		};

		const close = () => {
			leavePage();
		};

		return {
			t,
			KEEP,
			activeTab,
			dialogLabel,
			onChange,
			close,
		};
	},
});
</script>
