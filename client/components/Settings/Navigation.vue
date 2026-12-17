<template>
	<aside class="settings-menu">
		<ul role="navigation" :aria-label="tabsAria" @keydown="onKeydown">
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
	content: "\f53f"; /* https://fontawesome.com/icons/palette?style=solid */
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
	content: "\f3ed"; /* https://fontawesome.com/icons/shield-halved?style=solid */
}

.settings-menu .networks::before {
	content: "\f2bd"; /* https://fontawesome.com/icons/circle-user?style=solid */
}

.settings-menu .tools::before {
	content: "\f552"; /* https://fontawesome.com/icons/toolbox?style=solid */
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

/* A narrow pane's strip: the pages share its width evenly, each a tall
 * target with a bigger icon, so a thumb finds one without aiming; the
 * open one is underlined and tinted. A swipe on the page moves to the page
 * beside it too (Windows/Settings.vue). */
@container settings (max-width: 43.99rem) {
	.settings-menu ul {
		flex-wrap: nowrap;
		padding: 0 0.5rem;
	}

	.settings-menu li {
		flex: 1 1 0;
		min-width: 0;
	}

	.settings-menu button {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		min-height: 3.25rem;
		padding: 0.5rem 0;
		border-bottom-width: 3px;
		font-size: 1.3rem;
	}

	.settings-menu button .tab-label {
		display: none;
	}

	.settings-menu button::before {
		margin-inline-end: 0;
		text-align: center;
	}

	.settings-menu button.active {
		color: var(--button-color);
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

		// The arrow keys move between the pages, as in any tab strip: along
		// it (left and right, swapped right to left) on a narrow pane, down
		// it (up and down) where it is a list; Home and End go to the ends.
		const onKeydown = (event: KeyboardEvent) => {
			const list = event.currentTarget as HTMLElement;
			const buttons = [...list.querySelectorAll<HTMLButtonElement>("button")];
			const index = buttons.indexOf(document.activeElement as HTMLButtonElement);

			if (index < 0) {
				return;
			}

			const rtl = getComputedStyle(list).direction === "rtl";
			const steps: Record<string, number> = {
				ArrowRight: rtl ? -1 : 1,
				ArrowLeft: rtl ? 1 : -1,
				ArrowDown: 1,
				ArrowUp: -1,
				Home: -index,
				End: buttons.length - 1 - index,
			};
			const step = steps[event.key];

			if (step === undefined) {
				return;
			}

			const target = buttons[Math.min(Math.max(index + step, 0), buttons.length - 1)];
			event.preventDefault();
			target.focus();
			target.click();
		};

		return {
			tabsAria,
			tabs,
			onKeydown,
		};
	},
});
</script>
