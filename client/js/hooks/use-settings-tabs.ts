import {computed, type ComputedRef} from "vue";
import {useRoute} from "vue-router";
import {useI18n} from "../i18n";
import {useStore} from "../store";
import {brandingFeatures} from "../branding";
import {settingsTabFor} from "../helpers/settingsTabs";

export interface SettingsTab {
	/** The route name, and the tab's identity; never the label. */
	name: string;
	/** What the tab strip (and, on a narrow pane, the title) calls it. */
	label: string;
	/** The tab button's class: its icon, and the hook scenarios click. */
	className: string;
	/** The path under /settings/. */
	to: string;
}

/**
 * The Settings modal's six pages, in strip order
 * (docs/resources/client-features.md § Settings pages), labelled in the interface
 * language, and the one the current route belongs to. One list for the tab
 * strip (Settings/Navigation.vue) and the title above it
 * (Windows/Settings.vue), which names the open tab while the strip shows
 * icons alone.
 */
export function useSettingsTabs(): {
	tabs: ComputedRef<SettingsTab[]>;
	active: ComputedRef<SettingsTab | undefined>;
} {
	const store = useStore();
	const route = useRoute();
	const {t} = useI18n();
	const features = brandingFeatures(store.state.branding);
	// A sign-in deploy that locks its network shows an Account page there
	// instead (Settings/Account.vue); the route stays Networks.
	const showNetworks = features.saveNetworks || !features.editNetworks;

	const tabs = computed<SettingsTab[]>(() => {
		const list: SettingsTab[] = [];

		if (showNetworks) {
			list.push({
				name: "Networks",
				// Your networks (or, where the deploy locks them, sign-in)
				// and your avatar on each.
				label: t("settings.tabs.account"),
				className: "networks",
				to: "networks",
			});
		}

		list.push(
			{
				name: "Appearance",
				label: t("settings.tabs.appearance"),
				className: "appearance",
				to: "appearance",
			},
			{
				name: "Notifications",
				label: t("settings.tabs.notifications"),
				className: "notifications",
				to: "notifications",
			},
			{
				// What loads from other sites, typing, what the device keeps.
				name: "Privacy",
				label: t("settings.tabs.privacy"),
				className: "privacy",
				to: "privacy",
			},
			{
				// The interface language and translation. Route, path and
				// class stay "translation", so an older link or a scenario
				// finds it.
				name: "Translation",
				label: t("settings.tabs.language"),
				className: "translation",
				to: "translation",
			},
			{
				// Scripts and aliases, the custom stylesheet, backup, links.
				name: "Tools",
				label: t("settings.tabs.tools"),
				className: "tools",
				to: "tools",
			}
		);

		return list;
	});

	const active = computed(() => {
		const name = settingsTabFor(route);
		return tabs.value.find((tab) => tab.name === name);
	});

	return {tabs, active};
}
