<template>
	<div>
		<LinkPreviews />
		<AvatarLoad />
		<div>
			<h2>{{ t("settings.general.typingHeading") }}</h2>
			<div>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.sendTypingNotifications"
						type="checkbox"
						name="sendTypingNotifications"
					/>
					{{ t("settings.general.sendTyping") }}
					<span
						class="tooltipped tooltipped-n tooltipped-no-delay"
						:aria-label="sendTypingHelp"
					>
						<button class="extra-help" />
					</span>
				</label>
			</div>
		</div>
		<div>
			<h2>{{ t("settings.general.privateHeading") }}</h2>
			<div>
				<label class="opt">
					<input
						v-switch
						:checked="store.state.settings.keepPrivateConversations"
						type="checkbox"
						name="keepPrivateConversations"
					/>
					{{ t("settings.general.keepPrivate") }}
					<span
						class="tooltipped tooltipped-n tooltipped-no-delay"
						:aria-label="keepPrivateHelp"
					>
						<button class="extra-help" />
					</span>
				</label>
			</div>
		</div>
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
