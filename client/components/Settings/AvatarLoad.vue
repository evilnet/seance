<template>
	<div>
		<h2 id="label-avatars">{{ t("settings.appearance.avatarsHeading") }}</h2>
		<div role="group" aria-labelledby="label-avatars" class="avatar-load-options">
			<p class="avatar-load-help">{{ t("settings.appearance.avatarsHelp") }}</p>
			<label class="opt">
				<input
					:checked="avatarLoad === 'trusted'"
					type="radio"
					name="avatarLoad"
					value="trusted"
				/>
				<span>
					{{ t("settings.appearance.avatarsTrusted") }}
					<span class="avatar-load-hint">{{
						t("settings.appearance.avatarsTrustedHint")
					}}</span>
				</span>
			</label>
			<label class="opt">
				<input :checked="avatarLoad === 'any'" type="radio" name="avatarLoad" value="any" />
				<span>
					{{ t("settings.appearance.avatarsAny") }}
					<span class="avatar-load-hint">{{
						t("settings.appearance.avatarsAnyHint")
					}}</span>
				</span>
			</label>
			<label class="opt">
				<input
					:checked="avatarLoad === 'none'"
					type="radio"
					name="avatarLoad"
					value="none"
				/>
				<span>
					{{ t("settings.appearance.avatarsNone") }}
					<span class="avatar-load-hint">{{
						t("settings.appearance.avatarsNoneHint")
					}}</span>
				</span>
			</label>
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
/* Avatars: the three choices carry a line each on what they mean. */
.avatar-load-help,
.avatar-load-hint {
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

export default defineComponent({
	name: "AvatarLoad",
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

		return {t, avatarLoad, trustedAvatarPeople, untrustPerson};
	},
});
</script>
