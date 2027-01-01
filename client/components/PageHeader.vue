<!-- The head of every full page: its title, and Done at the end. A page in the
     window, beside the sidebar (`in-window`), starts with the menu button and
     is the chat header's bar; a pane over the window is not. The default slot
     replaces a plain title. -->
<template>
	<div :class="['page-header', inWindow ? 'browse-head' : 'settings-modal-header']">
		<SidebarToggle v-if="inWindow" />
		<h1>
			<slot>{{ title }}</slot>
		</h1>
		<span v-if="subtitle" class="page-header-subtitle"
			><bdi>{{ subtitle }}</bdi></span
		>
		<button
			v-if="closable"
			class="settings-modal-close settings-modal-done"
			type="button"
			@click="$emit('close')"
		>
			{{ t("windows.settings.done") }}
		</button>
	</div>
</template>

<style>
.page-header {
	display: flex;
	align-items: center;
}

.page-header h1 {
	flex: 0 1 auto;
	min-width: 0;
	margin: 0;
	font-size: 1.375rem;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.page-header.browse-head h1 {
	margin-inline-start: 6px;
	font-size: min(1.0625rem, 7cqi);
}

.page-header-subtitle {
	flex: 0 99 auto; /* gives way before the title does */
	min-width: 0;
	margin-inline-start: 0.5rem;
	color: var(--body-color-muted);
	font-size: min(0.9375rem, 6cqi);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

/* Every full page closes with Done at the header's end, where iOS and Android put
 * it; changes save as they are made, so there is nothing to confirm. */
.page-header .settings-modal-done {
	flex-shrink: 0;
	min-height: 2.75rem;
	padding: 0.5rem 0.75rem;
	border-radius: 0.5rem;
	color: var(--button-ink);
	/* As the title, the pane's width caps it at the biggest text sizes. */
	font-size: min(1rem, 5cqi);
	font-weight: 600;
}

.page-header .settings-modal-done:hover,
.page-header .settings-modal-done:focus-visible {
	background: color-mix(in srgb, var(--button-color) 12%, transparent);
}

.page-header .settings-modal-done {
	margin-inline-start: auto;
}
</style>

<script lang="ts">
import {defineComponent} from "vue";
import {useI18n} from "../js/i18n";
import SidebarToggle from "./SidebarToggle.vue";

export default defineComponent({
	name: "PageHeader",
	components: {SidebarToggle},
	props: {
		title: {type: String, default: ""},
		/** What the page is about (a network, a channel), muted after the title. */
		subtitle: {type: String, default: ""},
		inWindow: Boolean,
		/** False only for a form, whose foot has Cancel instead. */
		closable: {type: Boolean, default: true},
	},
	emits: ["close"],
	setup() {
		const {t} = useI18n();

		return {t};
	},
});
</script>
