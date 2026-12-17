<template>
	<div class="word-chips">
		<span v-for="word in words" :key="word" class="translation-panel-chip word-chip" dir="auto">
			{{ word }}
			<button
				type="button"
				class="translation-panel-chip-remove"
				:aria-label="t('settings.notifications.wordRemove', {word})"
				:title="t('settings.notifications.wordRemove', {word})"
				@click="remove(word)"
			>
				✕
			</button>
		</span>
		<input
			:id="inputId"
			v-model="draft"
			dir="auto"
			type="text"
			class="word-chips-add"
			autocomplete="off"
			enterkeyhint="done"
			:aria-label="label"
			:placeholder="t('settings.notifications.wordAdd')"
			@keydown="onKeydown"
			@blur="commit"
			@change.stop
		/>
	</div>
</template>

<script lang="ts">
// A comma-separated setting (highlights, their exceptions) shown as chips:
// each entry a chip with its remove button, then a field that adds what is
// typed on Enter, a comma or leaving it. The stored value stays the same
// comma-separated string, so whatever reads it is unchanged.
import {computed, defineComponent, ref} from "vue";
import {useStore} from "../../js/store";
import {useI18n} from "../../js/i18n";

/** The entries of a comma-separated list, trimmed, empty ones and repeats
 * left out. */
export function splitWords(value: string): string[] {
	const seen = new Set<string>();

	for (const part of value.split(",")) {
		const word = part.trim();

		if (word) {
			seen.add(word);
		}
	}

	return [...seen];
}

export default defineComponent({
	name: "WordChips",
	props: {
		/** The settings key the list is stored under. */
		name: {type: String, required: true},
		inputId: {type: String, required: true},
		label: {type: String, required: true},
	},
	setup(props) {
		const store = useStore();
		const {t} = useI18n();
		const draft = ref("");

		const stored = computed(() => {
			const value = (store.state.settings as unknown as Record<string, unknown>)[props.name];
			return typeof value === "string" ? value : "";
		});
		const words = computed(() => splitWords(stored.value));

		const save = (list: string[]) =>
			void store.dispatch("settings/update", {
				name: props.name,
				value: list.join(", "),
				sync: true,
			});

		const commit = () => {
			const added = splitWords(draft.value);
			draft.value = "";

			if (added.length === 0) {
				return;
			}

			save(splitWords([...words.value, ...added].join(",")));
		};

		const remove = (word: string) => save(words.value.filter((w) => w !== word));

		const onKeydown = (event: KeyboardEvent) => {
			// Enter that confirms an input method's composition is not an add.
			if (event.isComposing) {
				return;
			}

			if (event.key === "Enter" || event.key === ",") {
				event.preventDefault();
				commit();
			} else if (event.key === "Backspace" && draft.value === "" && words.value.length) {
				remove(words.value[words.value.length - 1]);
			}
		};

		return {t, draft, words, commit, remove, onKeydown};
	},
});
</script>
