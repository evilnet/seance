/* eslint-disable no-console */
// The reading pipeline's language identification (client/js/translate/
// detect.ts `detectLanguage`, with its per-speaker memory) on real IRC
// logs, one channel at a time and interleaved into mixed channels.
//
//   pnpm exec tsx tools/translate-eval/logs.mts <dir>
//
// <dir> holds irclogs.ubuntu.com days saved as <channel>-<date>.txt, where
// <channel> is what follows "#ubuntu-" ("en" for #ubuntu itself):
//
//   curl -o es-2013-03-12.txt https://irclogs.ubuntu.com/2013/03/12/%23ubuntu-es.txt
//
// A line's language is taken to be its channel's, so the English pasted
// into a foreign channel counts as a miss and the foreign speakers who
// wander into #ubuntu count as English translated: both overstate the
// errors. Results: results/2027-01-02-speakers.md.

import {readdirSync, readFileSync} from "fs";
import * as path from "path";
import {getLIDModel} from "fasttext.wasm.js";
import {LanguagePrior, detectLanguage, setIdentifier} from "../../client/js/translate/detect.ts";
import {plainTextOf} from "../../client/js/translate/eligibility.ts";

const LANG: Record<string, string> = {
	...{de: "de", es: "es", it: "it", ru: "ru", br: "pt", pl: "pl", nl: "nl", se: "sv"},
	...{tr: "tr", ko: "ko", cn: "zh", no: "nb", jp: "ja", fi: "fi", uk: "en", en: "en"},
};

interface Line {
	file: string;
	nick: string;
	want: string;
	plain: string;
}

const own = (code: string | null) => (code === "no" || code === "da" ? "nb" : code);
const model = await getLIDModel();

await model.load();
setIdentifier(async (text) =>
	(
		(await model.identify(text.toLowerCase(), 5)) as unknown as {
			alpha2: string | null;
			possibility: number;
		}[]
	)
		.map((entry) => ({lang: own(entry.alpha2), p: entry.possibility}))
		.filter((entry): entry is {lang: string; p: number} => entry.lang !== null)
);

const dir = process.argv[2];
const channels = new Map<string, Line[]>();

for (const file of readdirSync(dir).sort()) {
	const chan = file.split("-")[0];
	const rows = readFileSync(path.join(dir, file), "utf8")
		.split("\n")
		.map((line) => /^\[\d\d:\d\d\] <([^>]+)> (.*)$/.exec(line))
		.filter((match): match is RegExpExecArray => match !== null);
	const nicks = [...new Set(rows.map((match) => match[1]))];

	if (!LANG[chan]) {
		continue;
	}

	for (const [, nick, text] of rows) {
		const plain = plainTextOf(text, nicks);

		if (/[\p{L}\p{N}]/u.test(plain)) {
			const lines = channels.get(chan) ?? [];

			channels.set(chan, lines);
			lines.push({file, nick: `${chan}:${nick}`, want: LANG[chan], plain});
		}
	}
}

let seed = 42;
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** Channels interleaved in runs of one to four lines, by weight, as one channel. */
function mix(parts: [string, number][], length: number): Line[] {
	const at = parts.map(() => 0);
	const total = parts.reduce((sum, [, weight]) => sum + weight, 0);
	const out: Line[] = [];

	while (out.length < length) {
		let pick = random() * total;
		let i = 0;

		while (pick > parts[i][1]) {
			pick -= parts[i++][1];
		}

		const lines = channels.get(parts[i][0]) ?? [];

		if (at[i] >= lines.length) {
			break;
		}

		for (let run = 1 + Math.floor(random() * 4); run > 0 && at[i] < lines.length; run--) {
			out.push({...lines[at[i]++], file: "mix"});
		}
	}

	return out;
}

/** English and Spanish halves where every Spanish speaker is also an English one. */
function bilingual(): Line[] {
	const lines = mix(
		[
			["uk", 1],
			["es", 1],
		],
		1400
	);
	const english = [...new Set(lines.filter((l) => l.want === "en").map((l) => l.nick))];
	const spanish = [...new Set(lines.filter((l) => l.want !== "en").map((l) => l.nick))];

	return lines.map((l) => ({
		...l,
		nick: l.want === "en" ? l.nick : english[spanish.indexOf(l.nick) % english.length],
	}));
}

const scenarios: [string, Line[]][] = [
	...[...channels].map(([chan, lines]): [string, Line[]] => [`#ubuntu-${chan}`, lines]),
	[
		"English + 15% Spanish",
		mix(
			[
				["uk", 85],
				["es", 15],
			],
			1500
		),
	],
	[
		"English + 15% Polish",
		mix(
			[
				["en", 85],
				["pl", 15],
			],
			3000
		),
	],
	[
		"English / German",
		mix(
			[
				["uk", 1],
				["de", 1],
			],
			2000
		),
	],
	[
		"Spanish / Portuguese / English",
		mix(
			[
				["es", 1],
				["br", 1],
				["uk", 1],
			],
			2000
		),
	],
	[
		"Italian / Russian / Dutch / English",
		mix(
			[
				["it", 1],
				["ru", 1],
				["nl", 1],
				["en", 1],
			],
			2800
		),
	],
	["English / Spanish, same speakers", bilingual()],
];
const pct = (n: number, of: number) => (of ? ((100 * n) / of).toFixed(1) : "-").padStart(6);
const sum = [0, 0, 0, 0, 0];

console.log(`${"".padEnd(36)} lines   foreign: right  wrong  missed   English translated`);

for (const [name, lines] of [...scenarios, ["all", []] as [string, Line[]]]) {
	const n = name === "all" ? sum : [0, 0, 0, 0, 0];
	let prior = new LanguagePrior();
	let file = "";

	for (const line of lines) {
		// A day's log is a channel joined with nothing known.
		if (line.file !== file) {
			file = line.file;
			prior = new LanguagePrior();
		}

		const lang = own((await detectLanguage(line.plain, prior, line.nick)).lang);

		if (line.want === "en") {
			n[3]++;
			n[4] += lang && lang !== "en" ? 1 : 0;
		} else {
			n[0]++;
			n[1] += lang === line.want ? 1 : 0;
			n[2] += lang && lang !== "en" && lang !== line.want ? 1 : 0;
		}
	}

	n.forEach((value, i) => (sum[i] += name === "all" ? 0 : value));
	console.log(
		`${name.padEnd(36)} ${String(n[0] + n[3]).padStart(5)}          ${pct(n[1], n[0])} ${pct(
			n[2],
			n[0]
		)}  ${pct(n[0] - n[1] - n[2], n[0])}   ${pct(n[4], n[3])}`
	);
}
