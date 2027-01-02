<template>
	<!-- "Wrong language…": one tap on a language retranslates the line from
	     it and teaches the reader what this person writes in (reader.ts
	     `retranslate`). The translation sheet's parts (`.language-sheet`):
	     a popover at its anchor, a sheet on a phone. -->
	<Teleport to="body">
		<div
			ref="root"
			class="language-sheet source-language-picker"
			:class="{'language-sheet--phone': phone}"
			:style="style"
			role="dialog"
			tabindex="-1"
			aria-labelledby="source-language-picker-title"
			@keydown.esc.stop.prevent="close"
		>
			<div class="language-sheet-head">
				<span id="source-language-picker-title" class="language-sheet-title">{{
					nick ? t("translate.picker.who", {nick}) : t("translate.picker.dialog")
				}}</span>
				<button
					type="button"
					class="language-sheet-close"
					:aria-label="t('translate.sheet.close')"
					:title="t('translate.sheet.close')"
					@click="close"
				>
					✕
				</button>
			</div>
			<input
				ref="search"
				v-model="query"
				type="search"
				name="translateFromSearch"
				class="input language-sheet-search"
				autocomplete="off"
				:placeholder="t('translate.sheet.search')"
				:aria-label="t('translate.sheet.search')"
				@keydown.enter.prevent="rows[0] && pick(rows[0])"
			/>
			<ul class="language-sheet-list">
				<li v-for="code in rows" :key="code">
					<button
						type="button"
						class="language-sheet-row"
						:class="{blocked: blocked(code)}"
						:aria-current="code === selected ? 'true' : undefined"
						:data-code="code"
						@click="pick(code)"
					>
						<span class="language-sheet-name">{{ name(code) }}</span>
						<span
							v-if="code === selected"
							class="language-sheet-check"
							aria-hidden="true"
							>✓</span
						>
					</button>
				</li>
				<li v-if="!rows.length" class="language-sheet-empty">
					{{ t("translate.sheet.noMatch", {query: query.trim()}) }}
				</li>
			</ul>
			<!-- Live: why the language last tapped cannot run here, else what
			     a tap does. -->
			<div class="language-sheet-hint" aria-live="polite">
				<template v-if="refused">
					<p class="language-sheet-blocked">{{ refusedLead }}</p>
					<p>{{ refusedWhy }}</p>
				</template>
				<p v-else-if="nick">{{ t("translate.picker.note", {nick}) }}</p>
			</div>
		</div>
	</Teleport>
</template>

<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, PropType, ref} from "vue";
import {hasVirtualKeyboard} from "../js/helpers/device";
import {useI18n} from "../js/i18n";
import {collator} from "../js/i18n/collation";
import {SUPPORTED_LANGUAGES, fold, languageName} from "../js/translate/languages";
import {liveLlmName, pairVerdict, readingLanguage} from "../js/translate/reader";
import {translateWhyText} from "../js/helpers/translateWhy";
import {besideAnchor, EDGE, GAP, useSheetPopover} from "../js/hooks/use-popover";

const props = defineProps({
	/** The button the popover hangs off; positioning follows it as you scroll. */
	anchor: {type: Object as PropType<HTMLElement | null>, default: null},
	/** Who wrote the line; empty for the user's own. */
	nick: {type: String, default: ""},
	/** The line's current source ("" when it has none). */
	selected: {type: String, default: ""},
	/** The likely languages, listed first. */
	candidates: {type: Array as PropType<string[]>, default: () => []},
	/** The language the line is translated into. */
	to: {type: String, required: true},
});
const emit = defineEmits(["pick", "close"]);

const {t} = useI18n();
const root = ref<HTMLDivElement | null>(null);
const search = ref<HTMLInputElement | null>(null);
const query = ref("");
// Named in the interface's language and sorted by it, the likely ones first.
const name = (code: string) => languageName(code, readingLanguage());
const rows = computed(() => {
	const wanted = fold(query.value.trim());
	const sorted = [...SUPPORTED_LANGUAGES].sort((a, b) => collator().compare(name(a), name(b)));

	return [...new Set([...props.candidates, ...sorted])].filter(
		(code) => fold(name(code)).includes(wanted) || code === wanted
	);
});

// A pair nothing here can serve (reader.ts `pairVerdict`) stays up with
// its reason instead of failing a moment later.
const blocked = (code: string) => !pairVerdict(code, props.to).route;
const refused = ref("");
const refusedLead = computed(() =>
	pairVerdict(refused.value, props.to).polish
		? t("translate.picker.sameLanguageNeedsGpu")
		: t("translate.pair.unavailable", {from: name(refused.value), to: name(props.to)})
);
const refusedWhy = computed(() => {
	const why = pairVerdict(refused.value, props.to).why;

	return why ? translateWhyText(why, liveLlmName()) : "";
});

const close = () => emit("close");
const pick = (code: string) => {
	if (blocked(code)) {
		refused.value = code;
		return;
	}

	emit("pick", code);
	close();
};

// Under the button or, with no room, over it. Scrolled past the message it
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

		return besideAnchor(
			rect,
			el,
			rect.left,
			below < el.offsetHeight && rect.top - GAP - EDGE > below
		);
	}
);

onMounted(() => {
	window.addEventListener("scroll", reposition, true);

	// The search takes the keyboard on a desktop. Never on a touch
	// screen: the keyboard would come up over the list unasked.
	void nextTick(() => {
		reposition();
		(hasVirtualKeyboard() ? root.value : search.value)?.focus({preventScroll: true});
	});
});

onBeforeUnmount(() => window.removeEventListener("scroll", reposition, true));
</script>
