<template>
	<div>
		<LinkPreviews />
		<AvatarLoad />
		<h2>{{ t("settings.general.typingHeading") }}</h2>
		<div class="card settings-list">
			<label class="opt">
				<input
					v-switch
					:checked="store.state.settings.sendTypingNotifications"
					type="checkbox"
					name="sendTypingNotifications"
				/>
				{{ t("settings.general.sendTyping") }}
			</label>
		</div>
		<p class="settings-list-foot">{{ sendTypingHelp }}</p>
		<h2>{{ t("settings.general.privateHeading") }}</h2>
		<div class="card settings-list">
			<label class="opt">
				<input
					v-switch
					:checked="store.state.settings.keepPrivateConversations"
					type="checkbox"
					name="keepPrivateConversations"
				/>
				{{ t("settings.general.keepPrivate") }}
			</label>
		</div>
		<p class="settings-list-foot">{{ keepPrivateHelp }}</p>
	</div>
</template>

<script lang="ts">
// Settings → Privacy: what loads from other sites (link previews, others'
// avatars, and what always shows without asking), whether people see you
// typing, and what this device keeps.
import {computed, defineComponent} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import {MAX_LINES} from "../../js/irc/conversationStore";
import LinkPreviews from "./LinkPreviews.vue";
import AvatarLoad from "./AvatarLoad.vue";

export default defineComponent({
	name: "PrivacySettings",
	components: {LinkPreviews, AvatarLoad},
	setup() {
		const store = useStore();
		const {t} = useI18n();
		const sendTypingHelp = computed(() => t("settings.general.sendTypingHelp"));
		const keepPrivateHelp = computed(() =>
			t("settings.general.keepPrivateHelp", {lines: MAX_LINES})
		);

		return {store, t, sendTypingHelp, keepPrivateHelp};
	},
});
</script>
