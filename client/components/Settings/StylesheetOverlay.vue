<template>
	<Teleport to="#viewport">
		<div
			id="stylesheet-overlay"
			v-backdrop="close"
			class="screen-overlay settings-layer"
			data-escape-close="stylesheet"
		>
			<div
				ref="pane"
				class="settings-modal stylesheet-layer"
				role="dialog"
				aria-modal="true"
				:aria-label="t('settings.appearance.customStylesheet')"
				tabindex="-1"
				@keydown.tab="onTab"
			>
				<div class="settings-modal-header">
					<h1>{{ t("settings.appearance.customStylesheet") }}</h1>
					<button
						class="settings-modal-close"
						type="button"
						:aria-label="t('settings.aliases.close')"
						@click="close"
					>
						✕
					</button>
				</div>
				<div class="settings-modal-body">
					<div class="container">
						<label for="user-specified-css-input" class="sr-only">
							{{ t("settings.appearance.customStylesheetHelp") }}
						</label>
						<textarea
							id="user-specified-css-input"
							dir="ltr"
							spellcheck="false"
							:value="store.state.settings.userStyles"
							class="input"
							name="userStyles"
							:placeholder="t('settings.appearance.customStylesheetPlaceholder')"
							@change="save"
						/>
					</div>
				</div>
				<div class="settings-modal-footer">
					<span class="settings-modal-note">{{ t("windows.settings.note") }}</span>
					<button class="btn settings-modal-done" type="button" @click="close">
						{{ t("windows.settings.done") }}
					</button>
				</div>
			</div>
		</div>
	</Teleport>
</template>

<style>
.stylesheet-layer:focus {
	outline: 0;
}

#stylesheet-overlay .settings-modal-body > .container {
	display: flex;
	flex-direction: column;
	height: 100%;
}

#stylesheet-overlay textarea#user-specified-css-input {
	flex: 1 1 auto;
	box-sizing: border-box;
	width: 100%;
	min-height: 12rem;
	padding: 0.75rem;
	font-family: Consolas, Menlo, Monaco, "Lucida Console", "DejaVu Sans Mono", "Courier New",
		monospace;
	font-size: 0.875rem;
	resize: none;
}
</style>

<script lang="ts">
import {defineComponent, onMounted, onUnmounted, ref} from "vue";
import eventbus from "../../js/eventbus";
import {navigate} from "../../js/router";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";
import {useLayerFocus} from "../../js/hooks/use-layer-focus";

/**
 * The custom stylesheet, opened from its row on Settings → Tools: a layer
 * over the settings, as the aliases are, so an empty text area no longer
 * takes a third of the page. It is teleported out of the settings' own
 * container, so it saves its change itself; Done, ✕, Escape and the
 * backdrop just close it (a textarea's change fires as it loses focus,
 * before any of them).
 */
export default defineComponent({
	name: "StylesheetOverlay",
	setup() {
		const store = useStore();
		const {t} = useI18n();
		const pane = ref<HTMLElement>();
		const {onTab} = useLayerFocus(pane, () =>
			document.querySelector<HTMLElement>("#settings .tools-stylesheet")
		);

		const save = (event: Event) =>
			void store.dispatch("settings/update", {
				name: "userStyles",
				value: (event.target as HTMLTextAreaElement).value,
				sync: true,
			});

		const close = () => {
			void navigate("Tools");
		};

		const onEscape = (layer: string | null) => {
			if (layer === "stylesheet") {
				close();
			}
		};

		onMounted(() => {
			eventbus.on("escapekey", onEscape);
		});

		onUnmounted(() => {
			eventbus.off("escapekey", onEscape);
		});

		return {store, t, pane, onTab, save, close};
	},
});
</script>
