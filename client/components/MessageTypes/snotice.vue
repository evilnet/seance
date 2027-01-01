<template>
	<span :class="['content', 'snotice', 'snotice-' + badge.family]">
		<SnoticeText
			v-if="message.snotice"
			:info="message.snotice"
			:text="message.text ?? ''"
			:network="network"
		/>
		<ServerOrigin v-if="message.snotice?.origin" :server="message.snotice.origin" />
		<slot />
	</span>
</template>

<script lang="ts">
import {computed, defineComponent, PropType} from "vue";
import type {ClientMessage, ClientNetwork} from "../../js/types";
import {categoryBadge} from "../../js/helpers/operFormat";
import SnoticeText from "../Oper/SnoticeText.vue";
import ServerOrigin from "../Oper/ServerOrigin.vue";
import {useI18n} from "../../js/i18n";

/**
 * A server notice, classified and routed (irc/snotice.ts): the notice in
 * plain words. Its category badge is the row's `.from`, or the slot after the
 * words in a look without a sender column (Message.vue). A global notice
 * relayed from another server names it at the end (irc/snotice.ts sets
 * `origin` only then).
 */
export default defineComponent({
	name: "MessageTypeSnotice",
	components: {ServerOrigin, SnoticeText},
	props: {
		network: {type: Object as PropType<ClientNetwork>, required: true},
		message: {type: Object as PropType<ClientMessage>, required: true},
	},
	setup(props) {
		const {locale} = useI18n();
		const badge = computed(() => {
			void locale.value; // the badge's word is translated: follow the language
			return categoryBadge(props.message.snotice?.category ?? "OTHER");
		});

		return {badge};
	},
});
</script>
