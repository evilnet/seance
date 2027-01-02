// Language identification for the reading pipeline and the composer. A
// line's script, else fastText's lid.176 (a 176-language model in
// WebAssembly, lid.real.ts, its own chunk) places a line it is sure of; a
// line it is not sure of takes the language its speaker has been writing
// here, or the channel's for a speaker not yet heard (`LanguagePrior`).
// Measured on 24,000 lines of public IRC logs (tools/translate-eval/
// logs.mts, results/2027-01-02-speakers.md): 98% of foreign lines placed
// right, where two identifiers agreeing on each line alone placed 77%.
// Vue-free.

import {isSupported} from "./languages";

export interface Detection {
	lang: string | null;
	confidence: number;
	/**
	 * The languages the identifiers ranked highest, best first (at most
	 * `DETECT_CANDIDATES`), whatever the verdict: the menu offers them as
	 * one-click corrections when detection got the source wrong. `lang` may
	 * be null while these still name the contenders.
	 */
	candidates: string[];
}

/** fastText's ranking of one line, best first, probabilities (lid.real.ts). */
export type Identifier = (text: string) => Promise<{lang: string; p: number}[]>;

/** fastText's probability a line needs to be placed by itself. */
export const LINE_MIN = 0.7;
/** The confidence of a language taken from the speaker, the channel or a tag. */
export const INHERITED = 0.3;
/** The share of a speaker's or channel's lines a language needs to be theirs. */
export const KNOWN_SHARE = 0.6;
/** Up to this many words, a verdict new to the speaker loses to their language. */
export const SHORT_WORDS = 4;
export const PRIOR_WINDOW = 200;
export const SPEAKER_WINDOW = 20;
/** How many contenders a `Detection` carries. */
export const DETECT_CANDIDATES = 3;
/** Shorter than this and a verdict is no evidence about its speaker. */
export const DETECT_MIN_LENGTH = 10;

/**
 * Scripts only one supported language writes: a line mostly in one of them
 * is placed by its letters, which no short-line statistics can beat
 * ("谢谢", "고마워"). Han without kana is Chinese; kana is Japanese, and a
 * Japanese line's Han counts toward it. A few such letters in a line of
 * another script ("the variable λ is unset") settle nothing: the line goes
 * to the identifiers.
 */
const SCRIPTS: [RegExp, string][] = [
	[/[぀-ヿ]/gu, "ja"],
	[/[가-힯ᄀ-ᇿ]/gu, "ko"],
	[/\p{Script=Han}/gu, "zh"],
	[/\p{Script=Thai}/gu, "th"],
	[/\p{Script=Hebrew}/gu, "he"],
	[/\p{Script=Greek}/gu, "el"],
	[/\p{Script=Bengali}/gu, "bn"],
	[/\p{Script=Tamil}/gu, "ta"],
];

const LETTERS = /\p{L}/gu;
const HAN = /\p{Script=Han}/gu;

const countOf = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;

/** The language a line's script alone settles, or null. */
export function scriptLanguage(text: string): string | null {
	const letters = countOf(text, LETTERS);

	if (letters === 0) {
		return null;
	}

	for (const [script, lang] of SCRIPTS) {
		let own = countOf(text, script);

		if (own === 0) {
			continue;
		}

		if (lang === "ja") {
			own += countOf(text, HAN);
		}

		// The first script found decides, and only for a line mostly in it.
		return own * 2 >= letters ? lang : null;
	}

	return null;
}

/**
 * Why the reading pipeline leaves a detected line alone, or null when it
 * translates it: `same` when the detector placed it in the reading language
 * `to` or in one the user also reads (`alsoRead`, Settings → Language's "I
 * also read"), `unsure` when it could not place it at all. An unplaced line might
 * be readable as it is ("lol", "brb", "mmm tweaking"): handed to an engine
 * with no source named, such lines came back "from Polish". The toolbar's
 * Translate still translates it.
 */
export type DetectionSkip = "same" | "unsure" | null;

export function detectionSkip(
	detection: Detection,
	to: string,
	alsoRead: readonly string[] = []
): DetectionSkip {
	if (detection.lang === to || (detection.lang !== null && alsoRead.includes(detection.lang))) {
		return "same";
	}

	if (detection.lang === null) {
		return "unsure";
	}

	return null;
}

/**
 * What the reader translates a line *from*, whether the source is left to
 * the engine, and what the router may still be told.
 *
 * `source` is a source someone chose (the menu, a retry) as it stands, even
 * when it is the reading language -- they asked for that translation -- or
 * else the detector's verdict when it named a language that is not the one
 * being read. `unsure` says the prompt names no source, so an LLM places
 * the line itself (only a forced line gets there unplaced).
 *
 * `routeHint` is routing only (`QueueItem.routeHint` →
 * `TranslateRequest.hint`, never the prompt): a seq2seq model has no prompt
 * to detect a source in, so a request with no source at all cannot be
 * routed to one (router.ts). The channel's prior steers it then.
 */
export function sourceFor(
	detection: Detection,
	from: string | null,
	to: string,
	priorTop: string | null = null
): {source: string | null; unsure: boolean; routeHint: string | null} {
	if (from) {
		return {source: from, unsure: false, routeHint: from};
	}

	if (detection.lang === null) {
		return {source: null, unsure: true, routeHint: null};
	}

	const source = detection.lang === to ? null : detection.lang;

	return {source, unsure: false, routeHint: source ?? priorTop};
}

/**
 * How sure the detector must be to overrule the language the sender's
 * client named (`+draft/language`, irc/langtag.ts). Above `LINE_MIN`: a
 * tag is the sender's own word, so only a verdict close to certain
 * outweighs it.
 */
export const SENDER_OVERRULE_MIN = 0.9;

/**
 * The detection with the sender's language (`sender`, a supported code
 * from the message's `+draft/language`) taken as a strong prior, never an
 * order: an unplaced or weak verdict becomes the sender's language, an
 * agreeing one stands, and only a verdict at `SENDER_OVERRULE_MIN` or more
 * for another language overrules it -- the sender's language then stays on
 * the menu as a one-click correction. A tag cannot make a line the
 * detector is sure of look like the reader's own, nor send a line it is
 * sure of to an engine from the wrong source.
 */
export function withSenderLanguage(detection: Detection, sender: string | undefined): Detection {
	if (!sender || !isSupported(sender)) {
		return detection;
	}

	const others = detection.candidates.filter((code) => code !== sender);

	if (detection.lang !== null && detection.lang !== sender) {
		if (detection.confidence >= SENDER_OVERRULE_MIN) {
			return {
				...detection,
				candidates: [
					detection.lang,
					sender,
					...others.filter((c) => c !== detection.lang),
				].slice(0, DETECT_CANDIDATES),
			};
		}
	}

	return {
		lang: sender,
		confidence: detection.lang === sender ? detection.confidence : INHERITED,
		candidates: [sender, ...others].slice(0, DETECT_CANDIDATES),
	};
}

/** The most common language of `list`, if it holds `share` of it. */
function most(list: readonly string[], share = 0): string | null {
	const counts = new Map<string, number>();
	let top: string | null = null;

	for (const lang of list) {
		const count = (counts.get(lang) ?? 0) + 1;

		counts.set(lang, count);

		if (count > (top ? counts.get(top)! : 0)) {
			top = lang;
		}
	}

	return top && counts.get(top)! / list.length >= share ? top : null;
}

/** What a channel's recent lines, and each speaker's, were written in. */
export class LanguagePrior {
	private recent: string[] = [];
	private seen: string[] = [];
	private speakers = new Map<string, string[]>();

	/** A line's own verdict, once: a line read again (a requeue, a rejoin) is not a second line. */
	note(lang: string, nick = "", text = ""): void {
		const line = `${nick} ${text}`;

		if (text && this.seen.includes(line)) {
			return;
		}

		this.seen = [...this.seen, line].slice(-PRIOR_WINDOW);
		this.recent = [...this.recent, lang].slice(-PRIOR_WINDOW);

		if (nick) {
			this.speakers.set(
				nick,
				[...(this.speakers.get(nick) ?? []), lang].slice(-SPEAKER_WINDOW)
			);
		}
	}

	/** The reader's correction: what `nick` writes, whatever was heard. */
	teach(nick: string, lang: string): void {
		this.speakers.set(nick, Array<string>(SPEAKER_WINDOW).fill(lang));
	}

	/** The speaker's lines, or the channel's for one not yet heard. */
	of(nick?: string): readonly string[] {
		return (nick && this.speakers.get(nick)) || this.recent;
	}

	/** The languages `nick` placed two lines in by themselves. */
	wrote(nick: string): string[] {
		const lines = this.speakers.get(nick) ?? [];

		return [...new Set(lines.filter((lang, i) => lines.indexOf(lang) !== i))];
	}

	top(): string | null {
		return most(this.recent);
	}
}

let identifier: Identifier | null = null;
let loading: Promise<Identifier> | null = null;

/** Tests: a scripted identifier; `null` restores the real one. */
export function setIdentifier(next: Identifier | null): void {
	identifier = next;
	loading = null;
}

export function loadIdentifier(): Promise<Identifier> {
	if (identifier) {
		return Promise.resolve(identifier);
	}

	if (!loading) {
		loading = import("./lid.real")
			.then((module) => module.makeIdentifier())
			.then((made) => {
				identifier = made;
				return made;
			})
			.catch((error) => {
				loading = null;
				throw error;
			});
	}

	return loading;
}

/**
 * A line's script or fastText at `LINE_MIN` places it by itself. Otherwise,
 * and for a short line placed in a language its speaker has never written
 * ("sus" is Spanish to fastText, "nas" Portuguese), it is in the language
 * most of the speaker's lines were (`nick`; the channel's for a speaker not
 * yet heard), if there is one. The prior learns the verdict of a line
 * placed by itself, from `DETECT_MIN_LENGTH` up. The writer passes no prior: a draft
 * is the user's own.
 */
export async function detectLanguage(
	text: string,
	prior: LanguagePrior | null = null,
	nick?: string
): Promise<Detection> {
	const byScript = scriptLanguage(text);
	const ranked = byScript
		? [{lang: byScript, p: 1}]
		: (await (await loadIdentifier())(text)).filter((entry) => isSupported(entry.lang));
	const own = ranked[0]?.p >= LINE_MIN ? ranked[0].lang : null;
	const lines = prior?.of(nick) ?? [];
	const known = most(lines, KNOWN_SHARE);
	const inherit =
		known &&
		!byScript &&
		(!own || (text.split(/\s+/).length <= SHORT_WORDS && !lines.includes(own)));
	const lang = inherit ? known : own;

	if (prior && own && !inherit && text.length >= DETECT_MIN_LENGTH) {
		prior.note(own, nick, text);
	}

	return {
		lang,
		confidence: inherit ? INHERITED : own ? Math.round(ranked[0].p * 1000) / 1000 : 0,
		candidates: [
			...new Set([...(lang ? [lang] : []), ...ranked.map((entry) => entry.lang)]),
		].slice(0, DETECT_CANDIDATES),
	};
}
