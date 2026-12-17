<template>
	<div>
		<ScriptSettings />
		<div>
			<h2>{{ t("settings.appearance.customStylesheet") }}</h2>
			<label for="user-specified-css-input" class="sr-only">
				{{ t("settings.appearance.customStylesheetHelp") }}
			</label>
			<textarea
				id="user-specified-css-input"
				dir="auto"
				:value="store.state.settings.userStyles"
				class="input"
				name="userStyles"
				:placeholder="customStylesheetPlaceholder"
			/>
		</div>
		<SettingsBackup />
		<AppLinks />
	</div>
</template>

<style>
textarea#user-specified-css-input {
	height: 6.25rem;
}
</style>

<script lang="ts">
// Settings → Tools: tools rather than preferences. Scripts and aliases
// (Scripts.vue, whose editor and aliases open over the page through its
// router-view), the custom stylesheet, backup and restore, and installing
// the app and which app opens IRC links.
import {computed, defineComponent} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import ScriptSettings from "./Scripts.vue";
import SettingsBackup from "./Backup.vue";
import AppLinks from "./AppLinks.vue";

export default defineComponent({
	name: "ToolsSettings",
	components: {ScriptSettings, SettingsBackup, AppLinks},
	setup() {
		const store = useStore();
		const {t} = useI18n();
		const customStylesheetPlaceholder = computed(() =>
			t("settings.appearance.customStylesheetPlaceholder")
		);

		return {store, t, customStylesheetPlaceholder};
	},
});
</script>
