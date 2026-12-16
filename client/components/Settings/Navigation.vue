<template>
	<aside class="settings-menu">
		<ul role="navigation" :aria-label="tabsAria">
			<SettingTabItem
				v-for="tab in tabs"
				:key="tab.name"
				:name="tab.name"
				:label="tab.label"
				:class-name="tab.className"
				:to="tab.to"
			/>
		</ul>
	</aside>
</template>

<style>
/* The settings menu is a tab strip across the top of the settings modal
 * (Windows/Settings.vue): icon + label tabs, the active one underlined in
 * the theme's accent. When the pane is too narrow for every label (the
 * modal is the `settings` size container), every tab drops to its icon and
 * the modal's title names the open one ("Settings › Appearance"). Tabs that
 * still do not fit (the big text sizes on a phone) wrap onto another row:
 * a strip that scrolled sideways hid them past the edge with nothing to
 * say they were there. */
.settings-menu {
	flex: 0 0 auto;
	width: 100%;
}

.settings-menu ul {
	display: flex;
	flex-wrap: wrap;
	margin: 0;
	padding: 0 0.75rem;
	/* An inset hairline rather than a border: the underline of the active
	 * tab paints over it. */
	box-shadow: inset 0 -1px 0 rgb(128 128 128 / 30%);
}

.settings-menu li {
	flex: 0 0 auto;
	font-size: 1rem;
	list-style: none;
}

.settings-menu button {
	color: var(--body-color-muted);
	white-space: nowrap;
	padding: 0.55em 0.6em;
	border-bottom: 2px solid transparent;
}

/* The icon box and its gap are em: at the big scales an 18px box put the
 * glyph on top of the label. */
.settings-menu button::before {
	width: 1em;
	height: 1em;
	display: inline-block;
	content: "";
	margin-inline-end: 0.45em;
}

.settings-menu .appearance::before {
	content: "\f108"; /* http://fontawesome.io/icon/desktop/ */
}

.settings-menu .messages::before {
	content: "\f0e0"; /* http://fontawesome.io/icon/envelope/ */
}

.settings-menu .notifications::before {
	content: "\f0f3"; /* http://fontawesome.io/icon/bell/ */
}

.settings-menu .translation::before {
	content: "\f1ab"; /* https://fontawesome.com/icons/language?style=solid */
}

.settings-menu .privacy::before {
	content: "\f023"; /* https://fontawesome.com/icons/lock?style=solid */
}

.settings-menu .networks::before {
	content: "\f2bd"; /* https://fontawesome.com/icons/circle-user?style=solid */
}

.settings-menu .tools::before {
	content: "\f0ad"; /* https://fontawesome.com/icons/wrench?style=solid */
}

.settings-menu button:hover,
.settings-menu button.active {
	color: var(--body-color);
}

.settings-menu button.active {
	border-bottom-color: var(--button-color);
	cursor: default;
}

/* A wide pane lists the pages down its start side, labels and all
 * (Windows/Settings.vue lays it out); a narrow one keeps the strip of
 * icons, the names staying as aria-label and title while the title over it
 * names the open page. */
@container settings (min-width: 44rem) {
	.settings-menu ul {
		flex-direction: column;
		flex-wrap: nowrap;
		gap: 0.125rem;
		padding: 0.25rem 0.75rem 1rem;
		box-shadow: none;
	}

	.settings-menu button {
		display: flex;
		align-items: center;
		width: 100%;
		padding: 0.6rem 0.75rem;
		border-bottom: 0;
		border-radius: 0.5rem;
		text-align: start;
	}

	.settings-menu button::before {
		margin-inline-end: 0.75em;
		text-align: center;
	}

	.settings-menu button:hover {
		background: rgb(128 128 128 / 12%);
	}

	.settings-menu button.active {
		background: color-mix(in srgb, var(--button-color) 18%, transparent);
		color: var(--body-color);
		font-weight: 600;
	}
}

@container settings (max-width: 43.99rem) {
	.settings-menu button .tab-label {
		display: none;
	}

	.settings-menu button::before {
		margin-inline-end: 0;
	}
}
</style>

<script lang="ts">
import SettingTabItem from "./SettingTabItem.vue";
import {computed, defineComponent} from "vue";
import {useI18n} from "../../js/i18n";
import {useSettingsTabs} from "../../js/hooks/use-settings-tabs";

export default defineComponent({
	name: "SettingsTabs",
	components: {
		SettingTabItem,
	},
	setup() {
		const {t} = useI18n();
		// The labels are the tabs' visible names; `name` keeps the route
		// identity (SettingTabItem's active-tab detection), never these.
		const {tabs} = useSettingsTabs();
		const tabsAria = computed(() => t("settings.tabs.aria"));

		return {
			tabsAria,
			tabs,
		};
	},
});
</script>
