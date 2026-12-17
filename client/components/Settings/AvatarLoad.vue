<template>
	<div>
		<h2 id="label-avatars">{{ t("settings.appearance.avatarsHeading") }}</h2>
		<div role="group" aria-labelledby="label-avatars" class="avatar-load-options">
			<div class="settings-pictures">
				<label
					v-for="choice in choices"
					:key="choice.value"
					class="opt"
					:title="choice.hint"
				>
					<input
						:checked="avatarLoad === choice.value"
						type="radio"
						name="avatarLoad"
						:value="choice.value"
					/>
					<OptionPicture kind="avatar" :value="choice.value" />
					<span class="settings-picture-label"
						>{{ choice.label
						}}<span v-if="choice.recommended" class="settings-picture-tag">{{
							t("settings.appearance.recommended")
						}}</span></span
					>
				</label>
			</div>
			<!-- The picked choice says what it costs, in words. Every choice's
			     words are laid in the same place, the others hidden, so the
			     page keeps the longest one's height and nothing below jumps as
			     the choice changes. -->
			<p class="settings-hint settings-picked-hint">
				<span
					v-for="choice in choices"
					:key="choice.value"
					:class="{picked: avatarLoad === choice.value}"
					:aria-hidden="avatarLoad !== choice.value"
					>{{ choice.hint }}</span
				>
			</p>
			<div
				v-if="avatarLoad === 'trusted' && trustedAvatarPeople.length > 0"
				class="trusted-hosts"
			>
				<div class="trusted-hosts-head">
					<span class="trusted-hosts-title">{{
						t("settings.appearance.avatarsPeople")
					}}</span>
				</div>
				<ul class="trusted-host-list">
					<li
						v-for="person in trustedAvatarPeople"
						:key="person.key"
						class="trusted-host trusted-account"
					>
						<span class="trusted-host-name">{{ person.account }}</span>
						<span class="trusted-host-network">{{ person.where }}</span>
						<button
							type="button"
							class="trusted-host-remove"
							:aria-label="
								t('settings.appearance.untrustFrom', {name: person.account})
							"
							:title="t('settings.appearance.untrustFrom', {name: person.account})"
							@click="untrustPerson(person.key)"
						></button>
					</li>
				</ul>
			</div>
		</div>
	</div>
</template>

<style>
/* The hint under a Privacy page's empty state (Avatars.vue). */
.avatar-load-help {
	display: block;
	font-size: 0.8125rem;
	color: var(--body-color-muted);
	line-height: 1.4;
}

.avatar-load-help {
	margin: 0 0 0.5rem;
}
</style>

<script lang="ts">
// Settings → Privacy: whose avatars load (avatars/policy.ts), and the people
// whose avatar always does.
import {computed, defineComponent} from "vue";
import {normalizeAvatarLoad} from "../../js/avatars/policy";
import {splitPersonKey, trustedPeople, untrustPerson} from "../../js/avatars/prefs";
import {useI18n} from "../../js/i18n";
import {useStore} from "../../js/store";
import OptionPicture from "./OptionPicture.vue";

export default defineComponent({
	name: "AvatarLoad",
	components: {OptionPicture},
	setup() {
		const store = useStore();
		const {t} = useI18n();

		const avatarLoad = computed(() => normalizeAvatarLoad(store.state.settings.avatarLoad));

		const networkName = (uuid: string) =>
			store.getters.findNetwork(uuid)?.name ?? uuid.slice(0, 8);

		// The people whose avatar always loads: account at the host it was on.
		const trustedAvatarPeople = computed(() =>
			trustedPeople().map((key) => {
				const {network, account, host} = splitPersonKey(key);
				const name = network ? networkName(network) : "";
				return {
					key,
					account,
					where: name
						? t("settings.appearance.avatarsPersonWhere", {network: name, host})
						: host,
				};
			})
		);

		const choices = computed(() => [
			{
				value: "trusted",
				label: t("settings.appearance.avatarsTrustedShort"),
				recommended: true,
				hint: t("settings.appearance.avatarsTrustedHint"),
			},
			{
				value: "any",
				recommended: false,
				label: t("settings.appearance.avatarsAny"),
				hint: t("settings.appearance.avatarsAnyHint"),
			},
			{
				value: "none",
				recommended: false,
				label: t("settings.appearance.avatarsNone"),
				hint: t("settings.appearance.avatarsNoneHint"),
			},
		]);

		return {t, avatarLoad, trustedAvatarPeople, untrustPerson, choices};
	},
});
</script>
