<template>
	<div>
		<h2 id="label-media-previews">{{ t("settings.appearance.mediaHeading") }}</h2>
		<div role="group" aria-labelledby="label-media-previews">
			<div class="settings-pictures">
				<label
					v-for="choice in linkPreviewChoices"
					:key="choice.value"
					class="opt"
					:title="choice.hint"
				>
					<input
						:checked="linkPreviews === choice.value"
						type="radio"
						name="linkPreviews"
						:value="choice.value"
						@change.stop="setLinkPreviews(choice.value)"
					/>
					<OptionPicture kind="preview" :value="choice.value" />
					<span class="settings-picture-label">{{ choice.label }}</span>
				</label>
			</div>
			<!-- The picked choice says what it costs, in words. Every choice's
			     words are laid in the same place, the others hidden, so the
			     page keeps the longest one's height and nothing below jumps as
			     the choice changes. -->
			<p class="settings-hint settings-picked-hint">
				<span
					v-for="choice in linkPreviewChoices"
					:key="choice.value"
					:class="{picked: linkPreviews === choice.value}"
					:aria-hidden="linkPreviews !== choice.value"
					>{{ choice.hint }}</span
				>
			</p>
			<div
				v-if="
					store.state.settings.media &&
					store.state.settings.mediaReveal === 'click' &&
					trustedCount > 0
				"
				class="trusted-hosts"
			>
				<div class="trusted-hosts-head">
					<span class="trusted-hosts-title">{{
						t("settings.appearance.trustedHeading")
					}}</span>
					<button
						v-if="trustedCount > 0"
						type="button"
						class="trusted-hosts-clear"
						@click="clearTrusted()"
					>
						{{ t("settings.appearance.trustedClear") }}
					</button>
				</div>
				<p class="trusted-hosts-help">
					<I18nFrame :text="t('settings.appearance.trustedHelp', {button: KEEP})"
						><template v-slot:button
							><em>{{ t("settings.appearance.trustedButtonName") }}</em></template
						></I18nFrame
					>
				</p>
				<template v-for="group in trustedGroups" :key="group.kind">
					<div v-if="group.entries.length > 0" class="trusted-group">
						<span class="trusted-group-title">{{ group.title }}</span>
						<ul class="trusted-host-list">
							<li
								v-for="entry in group.entries"
								:key="entry.key"
								:class="['trusted-host', 'trusted-' + group.kind]"
							>
								<span class="trusted-host-name">{{ entry.name }}</span>
								<span v-if="entry.network" class="trusted-host-network">{{
									entry.network
								}}</span>
								<button
									type="button"
									class="trusted-host-remove"
									:aria-label="untrustLabel(group.kind, entry.name)"
									:title="untrustLabel(group.kind, entry.name)"
									@click="untrust(group.kind, entry.key)"
								></button>
							</li>
						</ul>
					</div>
				</template>
			</div>
		</div>
	</div>
</template>

<script lang="ts">
// Settings → Privacy: link previews, one choice over `media` and
// `mediaReveal`, and what always shows without asking (helpers/mediaTrust.ts).
import {computed, defineComponent} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import {KEEP} from "../../js/i18n/core";
import I18nFrame from "../I18nFrame.vue";
import OptionPicture from "./OptionPicture.vue";
import {
	clearTrusted,
	splitKey,
	trustedMedia,
	untrust,
	type TrustKind,
} from "../../js/helpers/mediaTrust";

type TrustedEntry = {key: string; name: string; network: string};
type LinkPreviews = "off" | "click" | "always";

export default defineComponent({
	name: "LinkPreviews",
	components: {I18nFrame, OptionPicture},
	setup() {
		const store = useStore();
		const {t} = useI18n();

		/** Remove-button label of the always-shown list: "in" a channel,
		 * "from" a site or a person. */
		const untrustLabel = (kind: TrustKind, name: string) =>
			kind === "channel"
				? t("settings.appearance.untrustIn", {name})
				: t("settings.appearance.untrustFrom", {name});

		// Channel and account keys carry the network uuid; show its name.
		const networkName = (uuid: string) =>
			store.getters.findNetwork(uuid)?.name ?? uuid.slice(0, 8);

		const entriesOf = (kind: TrustKind): TrustedEntry[] =>
			trustedMedia(kind).map((key) => {
				if (kind === "host") {
					return {key, name: key, network: ""};
				}

				const {network, name} = splitKey(key);
				return {key, name, network: network ? networkName(network) : ""};
			});

		const trustedGroups = computed(() => [
			{
				kind: "host" as TrustKind,
				title: t("settings.appearance.trustedSites"),
				entries: entriesOf("host"),
			},
			{
				kind: "account" as TrustKind,
				title: t("settings.appearance.trustedPeople"),
				entries: entriesOf("account"),
			},
			{
				kind: "channel" as TrustKind,
				title: t("settings.appearance.trustedChannels"),
				entries: entriesOf("channel"),
			},
		]);
		const trustedCount = computed(() =>
			trustedGroups.value.reduce((n, g) => n + g.entries.length, 0)
		);

		// Link previews: one choice over `media` (off) and `mediaReveal`
		// (ask first, or automatic). Off leaves mediaReveal as it was.
		const linkPreviews = computed((): LinkPreviews => {
			if (!store.state.settings.media) {
				return "off";
			}

			return store.state.settings.mediaReveal === "always" ? "always" : "click";
		});
		const linkPreviewChoices = computed(() => [
			{
				value: "off" as const,
				label: t("settings.appearance.previewsOff"),
				hint: t("settings.appearance.previewsOffHint"),
			},
			{
				value: "click" as const,
				label: t("settings.appearance.previewsAsk"),
				hint: t("settings.appearance.previewsAskHint"),
			},
			{
				value: "always" as const,
				label: t("settings.appearance.previewsAuto"),
				hint: t("settings.appearance.previewsAutoHint"),
			},
		]);
		const setLinkPreviews = (choice: LinkPreviews) => {
			const media = choice !== "off";

			if (store.state.settings.media !== media) {
				void store.dispatch("settings/update", {name: "media", value: media, sync: true});
			}

			if (media && store.state.settings.mediaReveal !== choice) {
				void store.dispatch("settings/update", {
					name: "mediaReveal",
					value: choice,
					sync: true,
				});
			}
		};

		return {
			store,
			t,
			KEEP,
			untrustLabel,
			linkPreviews,
			linkPreviewChoices,
			setLinkPreviews,
			trustedGroups,
			trustedCount,
			untrust,
			clearTrusted,
		};
	},
});
</script>
