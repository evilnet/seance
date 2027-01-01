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
				<div
					class="settings-modal-body"
					@touchstart.passive="onSwipeStart"
					@touchend.passive="onSwipeEnd"
					@touchcancel.passive="onSwipeCancel"
				>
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
:is(#settings, #help, #changelog, #bouncer, #oper, .settings-layer)
	.settings-modal-body
	> .container {
	width: min(42rem, 100%);
	padding: 1.25rem var(--page-inset) 2rem;
	margin: 0;
}

/* How far a page's content sits from the pane's sides, its title and the
 * cards under it alike. */
:is(.settings-modal-header, .settings-modal-body, .settings-modal-footer) {
	--page-inset: 1.5rem;
}

@container settings (max-width: 30rem) {
	:is(.settings-modal-header, .settings-modal-body, .settings-modal-footer) {
		--page-inset: 1rem;
	}
}

@container settings (min-width: 44rem) {
	:is(.settings-modal-header, .settings-modal-body, .settings-modal-footer) {
		--page-inset: 2rem;
	}

	:is(#settings, #help, #changelog, #bouncer, #oper, .settings-layer)
		.settings-modal-body
		> .container {
		align-self: flex-start;
	}
}

:is(#settings, #help, #changelog, #bouncer, #oper, .settings-layer) .settings-modal-body h2 {
	margin: 2rem 0 0.5rem;
	padding: 0;
	border: 0;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
	font-weight: 600;
	letter-spacing: 0.05em;
	text-transform: uppercase;
}

:is(#settings, #help, #changelog, #bouncer, .settings-layer)
	.settings-modal-body
	> .container
	> :first-child
	> h2:first-child,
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
#settings .settings-modal-body .btn:not(.dialog .btn) {
	margin-bottom: 0;
	padding: 0.6rem 1rem;
	border-width: 1px;
	border-color: color-mix(in srgb, var(--button-color) 45%, transparent);
	border-radius: 0.75rem;
	background: color-mix(in srgb, var(--button-color) 14%, transparent);
	font-size: 0.875rem;
	font-weight: 600;
	letter-spacing: normal;
	word-spacing: normal;
	text-transform: none;
}

/* The tint above outranks style.css's solid hover, whose text colour is for
 * that solid: on the tint it was dark on dark. */
#settings .settings-modal-body .btn:not(.dialog .btn):is(:hover, :focus, :disabled) {
	border-color: var(--button-color);
	color: var(--button-ink);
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
	display: flex;
	flex-wrap: nowrap;
	padding-block: 0.5rem;
}

#settings .notification-sound .opt:has(> input[type="checkbox"]) {
	flex: 1 0 auto;
	margin: 0;
	padding: 0.375rem 0;
	border: 0;
	background: none;
}

#settings .settings-modal-body .notification-sound .btn {
	flex-shrink: 0;
	margin-inline-start: 0.75rem;
	padding: 0.375rem 0.75rem;
	font-size: 0.8125rem;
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

/* Every control on a page sits on the same card as the pictures: a soft
 * fill a step off the page, a hairline border, round corners. */
:is(#settings, #help, #changelog, #bouncer, #connect, #oper, .oper-investigate, .settings-layer) {
	--settings-card-bg: color-mix(in srgb, var(--body-color) 5%, var(--window-bg-color));
	--settings-card-line: rgb(128 128 128 / 26%);
}

/* A ? button's help is laid over its own card (or row, or heading), from
 * edge to edge just above it, rather than centred on the button: centred
 * on a button near the end of a phone's card it ran off the screen's start
 * edge. Primer's arrow is left out, since it no longer points at the
 * button. */
:is(#settings, #connect) :is(.opt, .settings-row, .connect-row, h2):has(.tooltipped > .extra-help) {
	position: relative;
}

:is(#settings, #connect) .tooltipped:has(> .extra-help) {
	position: static;
}

:is(#settings, #connect) .tooltipped:has(> .extra-help)::after {
	inset-inline: 0;
	bottom: calc(100% + 0.375rem);
	width: auto;
	max-width: none;
	margin: 0;
	padding: 0.75rem 1rem;
	border-radius: 0.75rem;
	font-size: 0.875rem;
	font-weight: normal;
	text-align: start;
	transform: none;
	box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 35%);
}

:is(#settings, #connect) .tooltipped:has(> .extra-help)::before {
	display: none;
}

/* An on/off setting: a card, the words at the start, the switch at the end.
 * A float, not flex: the label's words are bare text beside a help button
 * and a hint. */
#settings .opt:has(> input[type="checkbox"]) {
	display: flow-root;
	margin-block: 0.5rem;
	padding: 0.875rem 1rem;
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background: var(--settings-card-bg);
	cursor: pointer;
}

/* A field with its name above it (a language, a model): a card, the name,
 * then the control the card's width, then any line about it. */
#settings .settings-field {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	margin-block: 0.5rem;
	padding: 0.875rem 1rem;
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background: var(--settings-card-bg);
}

#settings .settings-field > .input {
	width: 100%;
	max-width: none;
	margin: 0;
	background-color: var(--window-bg-color);
}

#settings .settings-field-hint {
	color: var(--body-color-muted);
	font-size: 0.875rem;
}

/* A row that holds a switch beside a button, or a label beside a field,
 * is the same card (laid out by its own rule). */
#settings .settings-row,
#settings .notification-sound {
	margin-block: 0.5rem;
	padding-inline: 1rem;
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background: var(--settings-card-bg);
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
	gap: 0.25rem;
	margin-block: 0.5rem 0;
	padding: 0.25rem;
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background: var(--settings-card-bg);
}

#settings .settings-segmented .opt:has(> input[type="radio"]) {
	flex: 1 1 0;
	min-width: max-content;
	margin: 0;
	padding: 0.6rem 0.75rem;
	border-color: transparent;
	border-radius: 0.5rem;
	text-align: center;
}

#settings .settings-segmented .opt:has(> input[type="radio"]:checked) {
	border-color: var(--button-color);
	background: color-mix(in srgb, var(--button-color) 22%, transparent);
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
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background-color: var(--settings-card-bg);
	color: var(--body-color);
}

#settings .settings-modal-body .input:focus {
	border-color: var(--button-color);
	box-shadow: 0 0 0 3px color-mix(in srgb, var(--button-color) 30%, transparent);
}

#settings .settings-modal-body select.input,
#settings .settings-modal-body input.input {
	height: 3rem;
	padding-inline: 1rem;
}

/* A list draws its own chevron, the same on every system. */
#settings .settings-modal-body select.input {
	padding-inline-end: 2.5rem;
	appearance: none;
	background-image: linear-gradient(45deg, transparent 50%, var(--body-color-muted) 50%),
		linear-gradient(-45deg, transparent 50%, var(--body-color-muted) 50%);
	background-position: calc(100% - 1.25rem) 50%, calc(100% - 0.95rem) 50%;
	background-size: 0.3rem 0.3rem;
	background-repeat: no-repeat;
}

[dir="rtl"] #settings .settings-modal-body select.input {
	background-position: 1rem 50%, 1.3rem 50%;
}

/* A page's one named group (docs/resources/client-features.md § Settings
 * pages): the settings few change, in a card that unfolds, its summary
 * saying what it holds. One level down, never two. */
:is(#settings, #help) .settings-group {
	margin-block: 2rem 0.5rem;
}

:is(#settings, #help) .settings-group > summary {
	position: relative;
	padding: 0.875rem 3rem 0.875rem 1rem;
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	list-style: none;
	background: var(--settings-card-bg);
	cursor: pointer;
}

:is(#settings, #help) .settings-group > summary::-webkit-details-marker {
	display: none;
}

:is(#settings, #help) .settings-group > summary::after {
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

:is(#settings, #help) .settings-group[open] > summary::after {
	transform: translateY(-30%) rotate(-135deg);
}

:is(#settings, #help) .settings-group-title {
	display: block;
	font-size: 1rem;
	font-weight: 600;
}

:is(#settings, #help) .settings-group-hint {
	display: block;
	margin-block-start: 0.125rem;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
}

/* Open, its settings follow under it as cards of their own, set in a
 * little so they read as its contents. */
:is(#settings, #help) .settings-group > :not(summary) {
	box-sizing: border-box;
	margin-inline-start: 0.75rem;
}

:is(#settings, #help) .settings-group[open] > summary {
	margin-block-end: 0.75rem;
	border-color: color-mix(in srgb, var(--button-color) 45%, transparent);
}

/* A label with its control at the row's end (time format, nick postfix),
 * on the same hairline as the switch rows. */
#settings .settings-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	padding-block: 0.5rem;
	cursor: default;
}

#settings .settings-row > label {
	flex: 1 1 auto;
	margin: 0;
}

#settings .settings-row > .input {
	flex: 0 0 auto;
	width: auto;
	max-width: 55%;
	height: 2.5rem;
	margin: 0;
}

#settings .nick-postfix > .input {
	width: 3.5rem;
	text-align: center;
}

/* A grouped list (the network editor's look, every page's): one card per
 * section, its rows on hairlines, each row a label at the start and its
 * value or switch at the end. Help that needs saying goes under the card
 * (.settings-list-foot), not between its rows. The card does not clip, so
 * a row's help popup can spill over it; the first and last rows round
 * their own corners instead. */
#settings .settings-list {
	margin-block: 0.5rem;
	border: 1px solid var(--settings-card-line);
	border-radius: 0.75rem;
	background: var(--settings-card-bg);
}

/* Its rows lose their own card (the :is() only lifts the rule above the
 * card rules for a chosen radio and a switch). */
#settings .settings-list.settings-list > :is(*, .opt:has(> input[type="radio"]:checked)) {
	box-sizing: border-box;
	min-height: 3rem;
	margin: 0;
	border: 0;
	border-radius: 0;
}

#settings .settings-list.settings-list > * + :is(*, .opt:has(> input[type="radio"]:checked)) {
	border-block-start: 1px solid var(--settings-card-line);
}

#settings
	.settings-list.settings-list
	> :is(*, .opt:has(> input[type="radio"]:checked)):first-child {
	border-start-start-radius: calc(0.75rem - 1px);
	border-start-end-radius: calc(0.75rem - 1px);
}

#settings
	.settings-list.settings-list
	> :is(*, .opt:has(> input[type="radio"]:checked)):last-child {
	border-end-start-radius: calc(0.75rem - 1px);
	border-end-end-radius: calc(0.75rem - 1px);
}

#settings .settings-list > .opt:has(> input[type="checkbox"]) {
	padding: 0.8rem 1rem;
	background: none;
}

/* A choice in a list is a row with a tick, not a radio: the radio stays
 * for the keyboard and screen readers, out of sight. */
#settings .settings-list > .opt:has(> input[type="radio"]) {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	padding: 0.75rem 1rem;
}

#settings .settings-list > .opt > input[type="radio"] {
	position: absolute;
	opacity: 0;
	pointer-events: none;
}

#settings .settings-list > .opt:has(> input[type="radio"]:hover) {
	background: color-mix(in srgb, var(--body-color) 4%, transparent);
}

#settings .settings-list > .opt:has(> input[type="radio"]:checked) {
	background: transparent;
}

#settings .settings-list > .opt:has(> input[type="radio"])::after {
	content: "";
	flex: none;
	width: 0.4rem;
	height: 0.8rem;
	margin-inline: auto 0.25rem;
	border-block-end: 2px solid transparent;
	border-inline-end: 2px solid transparent;
	transform: translateY(-0.1rem) rotate(45deg);
}

[dir="rtl"] #settings .settings-list > .opt:has(> input[type="radio"])::after {
	transform: translateY(-0.1rem) rotate(-45deg);
}

#settings .settings-list > .opt:has(> input[type="radio"]:checked)::after {
	border-color: var(--button-color);
}

#settings .settings-list > .opt:has(> input:focus-visible) {
	outline: 2px solid var(--button-color);
	outline-offset: -2px;
}

/* A field in a list: its name at the start, its value at the end, the
 * list itself unboxed (the system's own picker opens on a tap). Anything
 * else in the field (chips, a note) takes a line of its own under them. */
#settings .settings-list > .settings-field {
	flex-flow: row wrap;
	align-items: center;
	gap: 0.25rem 1rem;
	padding: 0.25rem 0.5rem 0.25rem 1rem;
}

#settings .settings-list > .settings-field > :first-child {
	flex: 1 1 0;
	min-width: 5rem;
}

#settings .settings-list > .settings-field > select.input {
	flex: 0 1 auto;
	width: auto;
	max-width: 50%;
	height: 2.75rem;
	padding-inline: 0.5rem 2rem;
	border-color: transparent;
	background-color: transparent;
	color: var(--body-color-muted);
	text-align: end;
	text-overflow: ellipsis;
}

#settings .settings-list > .settings-field > select.input:focus {
	border-color: var(--button-color);
}

#settings .settings-list > .settings-field > :not(:first-child, select) {
	flex: 1 0 100%;
	order: 3;
}

#settings .settings-list > .settings-field > .settings-field-hint {
	padding-block-end: 0.5rem;
}

#settings .settings-list > .settings-row {
	padding-inline: 1rem;
}

/* An action in a list: a row in the accent colour, the whole row the
 * button. A link that goes on to another page has a chevron. */
#settings .settings-modal-body .settings-list > .settings-action {
	display: flex;
	align-items: center;
	width: 100%;
	padding: 0.75rem 1rem;
	border: 0;
	background: none;
	color: var(--button-ink);
	font: inherit;
	font-weight: 500;
	text-align: start;
	cursor: pointer;
}

#settings .settings-modal-body .settings-list > .settings-action:hover {
	background: color-mix(in srgb, var(--body-color) 4%, transparent);
}

#settings .settings-modal-body .settings-list > .settings-action:disabled {
	color: var(--body-color-muted);
	cursor: default;
}

#settings .settings-modal-body .settings-list > .settings-action.danger {
	justify-content: center;
	color: #e5674f;
}

#settings .settings-modal-body .settings-list > .settings-action:focus-visible {
	outline: 2px solid var(--button-color);
	outline-offset: -2px;
}

#settings .settings-list > .settings-link::after,
#settings .settings-list > .settings-action.settings-link::after {
	content: "";
	flex: none;
	width: 0.45rem;
	height: 0.45rem;
	margin-inline: auto 0.25rem;
	border-block-start: 2px solid var(--body-color-muted);
	border-inline-end: 2px solid var(--body-color-muted);
	transform: rotate(45deg);
}

[dir="rtl"] #settings .settings-list > .settings-link::after {
	transform: rotate(-45deg);
}

#settings .settings-modal-body .settings-list > .settings-action.settings-link {
	color: var(--body-color);
	font-weight: normal;
}

/* Delete at the end of a network's editor, apart from the rest. */
#settings .settings-list.network-delete {
	margin-top: 2rem;
}

/* A list after another list's note keeps the gap a section would. */
#settings .settings-list-foot + .settings-list {
	margin-top: 1rem;
}

/* What a list's card needs explaining, under it in a smaller muted line. */
#settings .settings-modal-body .container .settings-list-foot {
	margin: 0.375rem 0 0;
	color: var(--body-color-muted);
	font-size: 0.8125rem;
	line-height: 1.45;
}

/* A problem that stops a page working (notifications blocked) is a banner
 * at the top of the page, before its settings. */
#settings .settings-banner > .error {
	margin-block: 0 1rem;
	border: 1px solid rgb(231 76 60 / 35%);
}

#settings .settings-banner:empty {
	display: none;
}

#settings .settings-modal-body .settings-banner:empty + h2 {
	margin-top: 0;
}

/* Notifications: the sound's row is its words, a round play button, then
 * its switch. The label is laid out as contents so the button can sit
 * between them; a tap on the words still flips the switch. */
#settings .settings-list > .notification-sound {
	display: flex;
	flex-wrap: nowrap;
	align-items: center;
	gap: 0.75rem;
	padding: 0.5rem 1rem;
}

#settings .settings-list > .notification-sound > .opt {
	display: contents;
}

#settings .settings-list > .notification-sound > .opt > input {
	order: 2;
	float: none;
	margin: 0;
}

#settings .settings-modal-body .settings-list > .notification-sound > #play {
	order: 1;
	display: grid;
	flex: none;
	place-items: center;
	width: 2rem;
	height: 2rem;
	margin-inline-start: auto;
	padding: 0;
	border: 1px solid var(--button-color);
	border-radius: 50%;
	background: none;
	color: var(--button-ink);
	font-size: 0.875rem;
}

#settings .settings-list > .notification-sound > #play::before {
	content: "\f04b"; /* http://fontawesome.io/icon/play/ */
	margin: 0 0 0 0.125rem;
}

/* The schedule's switch is a row of the list like the others; its hours
 * and days unfold under it, inside the same row. */
#settings .settings-list > .dnd-schedule {
	padding: 0 1rem;
}

#settings .settings-list > .dnd-schedule > .opt:has(> input[type="checkbox"]) {
	margin: 0 -1rem;
	padding: 0.8rem 1rem;
	border: 0;
	background: none;
}

#settings .settings-list > .dnd-schedule > .dnd-schedule-hint {
	margin: 0 0 0.75rem;
}

/* Each network's switches: its name a small heading over its list. */
#settings .network-alerts {
	margin-block: 0.75rem 1rem;
}

#settings .network-alerts-name {
	margin: 0 0 0.375rem;
	color: var(--body-color);
	font-size: 0.9375rem;
}

#settings .push-devices {
	margin: 0.5rem 1rem 0;
	font-size: 0.875rem;
}

#settings .push-devices-list {
	margin-inline: -1rem;
}

#settings .settings-list > .push-device {
	padding: 0.625rem 1rem;
}

#settings .settings-list > .network-alerts-stale {
	padding: 0.625rem 1rem;
	font-size: 0.875rem;
}

/* Highlight words: a field's name over its chips and the field that adds
 * one. */
#settings .settings-list > .word-chips-field {
	flex-direction: column;
	align-items: stretch;
	gap: 0.5rem;
	padding: 0.75rem 1rem;
}

#settings .settings-list > .word-chips-field > :first-child {
	flex: none;
}

#settings .word-chips {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0.375rem;
}

#settings .word-chips .word-chip {
	border: 1px solid color-mix(in srgb, var(--button-color) 45%, transparent);
	background: color-mix(in srgb, var(--button-color) 12%, transparent);
}

#settings .word-chips-add {
	flex: 1 1 8rem;
	min-width: 6rem;
	height: 2rem;
	padding: 0 0.25rem;
	border: 0;
	background: none;
	color: var(--body-color);
	font: inherit;
}

#settings .word-chips-add:focus {
	outline: none;
}

#settings .word-chips-field:has(.word-chips-add:focus-visible) {
	box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--button-color) 60%, transparent);
}

/* Diagnostics, for support, are a quiet fold at the end of the page. */
#settings .push-diagnostics {
	margin-top: 2rem;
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
	display: grid;
	margin-block-start: 0.25rem;
}

#settings .settings-picked-hint > span {
	grid-area: 1 / 1;
	visibility: hidden;
}

#settings .settings-picked-hint > span.picked {
	visibility: visible;
}

#settings .settings-picture-label {
	font-size: 0.875rem;
	line-height: 1.25;
}

/* The chosen picture is marked by its card (the accent border and fill),
 * never by a bolder name: bold is wider, so a name that just fitted
 * wrapped onto a second line and the whole row grew as it was picked. */

/* A choice's one-line description starts with a capital, like a sentence,
 * whatever the catalog's case. */
#settings .settings-picked-hint > span::first-letter,
#settings .opt-hint::first-letter,
#settings .own-messages-hint::first-letter {
	text-transform: uppercase;
}

:is(#settings, #help) .settings-group h3 {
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

/* A full page's is as tall as the chat's header, so its title and Done sit on
 * the line the chat's title and buttons do. */
.settings-modal-header:has(> .settings-modal-done) {
	box-sizing: border-box;
	min-height: 3rem;
	padding-block: 0;
	padding-inline-start: var(--page-inset);
}

.settings-modal-header h1 {
	flex: 1 1 auto;
	min-width: 0;
	margin: 0;
	font-size: 1.375em;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

/* Settings' own layout (the other dialogs borrow only the pane): the page
 * list down the start side and the open page's name over the body when the
 * pane is wide enough, as in the settings mockups; on a narrow pane the list
 * is an icon strip under the page's name. The grid is on a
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
 * muted, where there is room; on a phone, "Appearance" alone. */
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

/* A phone's pane: the page's name alone, on one line. "Settings ›" before
 * it wrapped the title onto two lines in the wider themes' fonts and at
 * the bigger text sizes, and the icon strip under it already says where
 * this is. */
@container settings (max-width: 30rem) {
	.settings-title-in {
		display: none;
	}

	.settings-title-only {
		display: inline;
	}

	/* Done ends where the chat's last button does. */
	.settings-modal-header:has(> .settings-modal-done) {
		padding-inline-end: 6px;
	}

	/* At the biggest text sizes the name shrinks to the pane's width
	 * rather than lose its end to the ellipsis. */
	.settings-modal-header h1 {
		font-size: min(1.375em, 7cqi);
	}
}

/* Every full page closes with Done at the header's end, where iOS and Android put
 * it; changes save as they are made, so there is nothing to confirm. */
:is(.settings-modal-header, .browse-head) .settings-modal-done {
	flex-shrink: 0;
	min-height: 2.75rem;
	padding: 0.5rem 0.75rem;
	border-radius: 0.5rem;
	color: var(--button-ink);
	/* As the title, the pane's width caps it at the biggest text sizes. */
	font-size: min(1rem, 5cqi);
	font-weight: 600;
}

:is(.settings-modal-header, .browse-head) .settings-modal-done:hover,
:is(.settings-modal-header, .browse-head) .settings-modal-done:focus-visible {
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
	padding: 0.6rem var(--page-inset);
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
import {useRoute, useRouter} from "vue-router";
import Navigation from "../Settings/Navigation.vue";
import I18nFrame from "../I18nFrame.vue";
import {useI18n} from "../../js/i18n";
import {KEEP} from "../../js/i18n/core";
import {useSettingsTabs} from "../../js/hooks/use-settings-tabs";
import {useStore} from "../../js/store";
import {leavePage} from "../../js/router";
import {scrollerTakesSwipe} from "../../js/helpers/sidewaysSwipe";

/** A swipe that changes the page: this far sideways, mostly sideways, and
 * quick, so a slow drag while reading or a diagonal scroll is not one. */
const SWIPE_MIN_PX = 64;
const SWIPE_MAX_MS = 700;

/** Where a sideways drag is the control's own (a slider, a text field), or
 * belongs to a layer over the page (the script editor, the aliases). */
const NO_SWIPE = "input, textarea, select, [contenteditable], .settings-layer";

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
		const router = useRouter();
		const {tabs, active: activeTab} = useSettingsTabs();

		// A sideways swipe on the page moves to the page beside it in the
		// strip: towards the end (a swipe to the left, or the right in a
		// right-to-left language) is the next. Only on a page itself, not a
		// form under one (a network's edit form), and never one a sideways
		// scroller under the finger (the theme row) can still take.
		let swipe: {x: number; y: number; at: number; target: Element} | null = null;

		const onSwipeStart = (event: TouchEvent) => {
			const target = event.target;

			if (
				event.touches.length !== 1 ||
				!(target instanceof Element) ||
				target.closest(NO_SWIPE)
			) {
				swipe = null;
				return;
			}

			const touch = event.touches[0];
			swipe = {x: touch.clientX, y: touch.clientY, at: Date.now(), target};
		};

		const onSwipeCancel = () => {
			swipe = null;
		};

		const onSwipeEnd = (event: TouchEvent) => {
			const start = swipe;
			swipe = null;
			const touch = event.changedTouches[0];
			const current = activeTab.value;

			if (!start || !touch || !current || route.name !== current.name) {
				return;
			}

			const dx = touch.clientX - start.x;
			const dy = touch.clientY - start.y;

			if (
				Math.abs(dx) < SWIPE_MIN_PX ||
				Math.abs(dx) < 2 * Math.abs(dy) ||
				Date.now() - start.at > SWIPE_MAX_MS
			) {
				return;
			}

			const rtl = document.documentElement.dir === "rtl";

			if (scrollerTakesSwipe(start.target, dx > 0 !== rtl)) {
				return;
			}

			const list = tabs.value;
			const index = list.findIndex((tab) => tab.name === current.name);
			const next = list[index + (dx < 0 !== rtl ? 1 : -1)];

			if (next) {
				void router.push("/settings/" + next.to);
			}
		};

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
			onSwipeStart,
			onSwipeEnd,
			onSwipeCancel,
			close,
		};
	},
});
</script>
