<template>
	<div>
		<ScriptSettings />
		<SettingsBackup />
		<AppLinks />
	</div>
</template>

<script setup lang="ts">
// Settings → Tools: tools rather than preferences. Scripts and aliases
// (Scripts.vue, whose editor and aliases open over the page through its
// router-view), the custom stylesheet, backup and restore, and installing
// the app and which app opens IRC links.
import ScriptSettings from "./Scripts.vue";
import SettingsBackup from "./Backup.vue";
import AppLinks from "./AppLinks.vue";
</script>
