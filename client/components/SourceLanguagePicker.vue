<template>
	<!-- Teleported to <body>: the scrollback clips its overflow, and the
	     phone's layout is a sheet along the bottom edge of the screen. -->
	<Teleport to="body">
		<div
			ref="root"
			class="source-language-picker"
			:class="{'source-language-picker--sheet': phone, flipped: flipped && !phone}"
			:style="style"
			role="dialog"
			tabindex="-1"
			:aria-label="t('translate.picker.dialog')"
			@keydown.esc.stop.prevent="$emit('close')"
		>
			<label class="source-language-picker-field">
				<span class="source-language-picker-label">{{ t("translate.picker.label") }}</span>
				<select
					ref="select"
					v-model="choice"
					name="translateFrom"
					class="input source-language-picker-control"
				>
					<option v-for="code in languages" :key="code" :value="code">
						{{ name(code) }}
					</option>
				</select>
			</label>
			<!-- Live: the reason appears and changes as the select does. The
			     lead and the reason are two whole sentences. -->
			<div :id="hintId" class="source-language-picker-hint" aria-live="polite">
				<template v-if="blockedLead">
					<p class="source-language-picker-blocked">{{ blockedLead }}</p>
					<p class="source-language-picker-why">{{ blockedWhy }}</p>
				</template>
			</div>
			<div class="source-language-picker-actions">
				<button
					type="button"
					class="btn btn-sm source-language-picker-cancel"
					@click="$emit('close')"
				>
					{{ t("translate.picker.cancel") }}
				</button>
				<button
					type="button"
					class="btn btn-sm source-language-picker-confirm"
					:disabled="!!blockedLead"
					:aria-describedby="blockedLead ? hintId : undefined"
					@click="confirm"
				>
					{{ t("translate.picker.confirm") }}
				</button>
			</div>
		</div>
	</Teleport>
</template>

<script lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, PropType, ref} from "vue";
import {hasVirtualKeyboard} from "../js/helpers/device";
import {useI18n} from "../js/i18n";
import {collator} from "../js/i18n/collation";
import {SUPPORTED_LANGUAGES, languageName} from "../js/translate/languages";
import {liveLlmName, pairVerdict, readingLanguage} from "../js/translate/reader";
import {translateWhyText} from "../js/helpers/translateWhy";
import {besideAnchor, EDGE, GAP, useSheetPopover} from "../js/hooks/use-popover";

let pickers = 0;
</script>

<script setup lang="ts">
const props = defineProps({
	/** The chip the popover hangs off; positioning follows it as you scroll. */
	anchor: {type: Object as PropType<HTMLElement | null>, default: null},
	/** The line's current source ("" when the engine detected it). */
	selected: {type: String, default: ""},
	/** The detector's runners-up, for the preselection when there is no source. */
	candidates: {type: Array as PropType<string[]>, default: () => []},
	/**
	 * The language the line is translated into, so the dialog can say
	 * when the picked source has no engine here. Empty: not checked.
	 */
	to: {type: String, default: ""},
});
const emit = defineEmits(["pick", "close"]);

const {t} = useI18n();
const root = ref<HTMLDivElement | null>(null);
const select = ref<HTMLSelectElement | null>(null);
const name = (code: string) => languageName(code, readingLanguage());
// Every language, named in the language the interface is in -- not in
// itself: a reader who set the app to English is looking for "French",
// not "Français" (TranslationPanel.vue names them the same way).
// Names and order both follow the active locale (i18n/collation.ts).
const languages = computed(() =>
	[...SUPPORTED_LANGUAGES].sort((a, b) => collator().compare(name(a), name(b)))
);
const choice = ref(props.selected || props.candidates[0] || languages.value[0]);

// The pair the confirm would ask for, through the router's own rule
// (reader.ts `pairVerdict`): a pair nothing here can serve -- both
// engines switched off, say -- is offered disabled with its reason,
// never left to fail later.
const verdict = computed(() => (props.to ? pairVerdict(choice.value, props.to) : null));

const hintId = `source-language-picker-hint-${++pickers}`;
const blockedLead = computed(() => {
	const v = verdict.value;

	if (!v || v.route) {
		return "";
	}

	if (v.polish) {
		return t("translate.picker.sameLanguageNeedsGpu");
	}

	return t("translate.pair.unavailable", {from: name(choice.value), to: name(props.to)});
});
const blockedWhy = computed(() => {
	const v = verdict.value;

	return v && !v.route ? translateWhyText(v.why, liveLlmName()) : "";
});

const close = () => emit("close");
const flipped = ref(false);

// Under the chip or, with no room, over it. Scrolled past the message it
// belongs to, it closes rather than float over an unrelated part of the
// conversation (ReactionPicker.vue's rule).
const {phone, style, reposition} = useSheetPopover(
	root,
	() => props.anchor,
	close,
	(rect, el) => {
		const vh = window.innerHeight;

		if (rect.bottom < 0 || rect.top > vh) {
			close();
		}

		const below = vh - rect.bottom - GAP - EDGE;
		flipped.value = below < el.offsetHeight && rect.top - GAP - EDGE > below;
		return besideAnchor(rect, el, rect.left, flipped.value);
	}
);

const confirm = () => {
	emit("pick", choice.value);
	close();
};

// Mousetrap's "escapekey" never fires for a synthetic KeyboardEvent
// (it reads the key code), so the listener is our own — the same one
// TranslationPanel.vue keeps.
const onKey = (event: KeyboardEvent) => {
	if (event.key === "Escape") {
		close();
	}
};

onMounted(() => {
	document.addEventListener("keydown", onKey);
	window.addEventListener("scroll", reposition, true);

	// Focus on the select with a keyboard, so arrows pick at once.
	// Never on a touch screen: there, focusing a select opens the
	// system's wheel or list over the sheet before anyone asked.
	void nextTick(() => {
		reposition();

		if (hasVirtualKeyboard()) {
			root.value?.focus({preventScroll: true});
		} else {
			select.value?.focus();
		}
	});
});

onBeforeUnmount(() => {
	document.removeEventListener("keydown", onKey);
	window.removeEventListener("scroll", reposition, true);
});
</script>
