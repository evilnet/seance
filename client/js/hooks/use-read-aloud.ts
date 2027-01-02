import {onBeforeUnmount, onMounted, ref, watch, type Ref} from "vue";
import {t} from "../i18n/core";
import {notificationText} from "../push/strip";
import {store} from "../store";
import type {ClientMessage} from "../types";
import {MessageType} from "../../../shared/types/msg";

export interface SpokenLine {
	/** The conversation's name. */
	name: string;
	message: ClientMessage;
}

/** One of the device's own voices, in the interface's language where there is
 * one. Never a network voice: Chrome's send the words to Google. */
function localVoice(): SpeechSynthesisVoice | undefined {
	const voices = speechSynthesis.getVoices().filter((v) => v.localService);
	const language = (document.documentElement.lang || navigator.language).split("-")[0];
	const ours = voices.filter((v) => v.lang.split(/[-_]/)[0] === language);
	const pool = ours.length ? ours : voices;
	return pool.find((v) => v.default) ?? pool[0];
}

/**
 * Read `lines` aloud, one at a time, and go on with each that is added.
 * The platforms' own read-aloud starts with the page's buttons and ends at
 * the last line on it, and a page can change neither. Only while the page
 * that uses this is up.
 */
export default function useReadAloud(lines: Ref<SpokenLine[]>) {
	const supported = "speechSynthesis" in window;
	const playing = ref(false);
	const failed = ref(false);
	/** The id of the line being read, or last read. */
	const at = ref<number>();
	let index = -1;
	let before: SpokenLine | undefined;
	// Held here: Chrome drops an utterance nobody holds, and its `end` with it.
	let current: SpeechSynthesisUtterance | undefined;

	const words = ({name, message}: SpokenLine): string => {
		const nick = message.from!.nick!;
		const text = notificationText(message.text ?? "", {
			markdown: store.state.settings.markdown,
		}).replace(/\bhttps?:\/\/\S+/g, () => t("following.sayLink"));
		const moved = before?.name !== name;
		const line =
			message.type === MessageType.ACTION
				? `${nick} ${text}`
				: moved || before?.message.from?.nick !== nick
				? t("following.says", {nick, text})
				: text;

		return moved ? `${t("following.sayIn", {name: name.replace(/^[#&]+/, "")})} ${line}` : line;
	};

	const hush = () => {
		current = undefined;
		speechSynthesis.cancel();
	};

	const stop = () => {
		playing.value = false;
		hush();
	};

	/** A line read to its end: on to the next (set below). */
	let ended = () => {};

	const say = () => {
		const line = lines.value[index];
		const voice = localVoice();

		if (!voice) {
			failed.value = true;
			stop();
			return;
		}

		const utterance = new SpeechSynthesisUtterance(words(line));
		utterance.voice = voice;
		utterance.lang = voice.lang;
		utterance.onend = () => {
			if (current === utterance) {
				current = undefined;
				before = line;
				ended();
			}
		};
		utterance.onerror = () => {
			if (current === utterance) {
				failed.value = true;
				stop();
			}
		};
		at.value = line.message.id;
		current = utterance;
		speechSynthesis.speak(utterance);
	};

	/** The line after the one last read, if it is here yet. */
	const next = () => {
		const last = lines.value.findIndex((l) => l.message.id === at.value);
		const after = before ? new Date(before.message.time).getTime() : 0;
		// The last one read may have been deleted or edited: go on by time.
		index =
			last >= 0
				? last + 1
				: lines.value.findIndex((l) => new Date(l.message.time).getTime() > after);

		if (playing.value && !current && lines.value[index]) {
			say();
		}
	};

	ended = next;

	/** Play from `id`, or from the line a pause interrupted; or pause. */
	const toggle = (id?: number) => {
		if (playing.value) {
			stop();
			return;
		}

		failed.value = false;
		playing.value = true;
		before = undefined;
		index = lines.value.findIndex((l) => l.message.id === id);

		if (index >= 0) {
			hush();
			say();
		} else {
			next();
		}
	};

	// iOS stops speech when the app is left and never ends the utterance.
	const onVisible = () => {
		if (document.visibilityState === "visible" && current && !speechSynthesis.speaking) {
			hush();
			index = lines.value.findIndex((l) => l.message.id === at.value);

			if (index >= 0) {
				say();
			} else {
				next();
			}
		}
	};

	watch(lines, () => {
		if (playing.value && !current) {
			next();
		}
	});

	onMounted(() => {
		if (supported) {
			speechSynthesis.getVoices(); // Chrome loads the list on the first ask.
			document.addEventListener("visibilitychange", onVisible);
		}
	});

	onBeforeUnmount(() => {
		if (supported) {
			document.removeEventListener("visibilitychange", onVisible);
			stop();
		}
	});

	return {supported, playing, failed, at, toggle};
}
