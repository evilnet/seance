// The language identifier detect.ts asks, wired to its library. The only
// module that imports it: mocha never loads it (detect.ts `setIdentifier`
// scripts a result instead), and the app loads it on the first line it has
// to place, in a chunk of its own.
//
// fastText's lid.176 (Facebook's 176-language model, the compressed `.ftz`,
// ~0.9 MB, CC-BY-SA-3.0) runs in its WebAssembly build, both files fetched
// from the app's own origin.

import {getLIDModel} from "fasttext.wasm.js/common";
import wasmUrl from "fasttext.wasm.js/dist/core/fastText.common.wasm?url";
import modelUrl from "fasttext.wasm.js/dist/models/language-identification/assets/lid.176.ftz?url";
import type {Identifier} from "./detect";

/** fastText calls Norwegian Bokmål `no`; the app calls it `nb`. */
const own = (code: string | null | undefined): string | null =>
	!code ? null : code === "no" ? "nb" : code;

export async function makeIdentifier(): Promise<Identifier> {
	const model = await getLIDModel({wasmPath: wasmUrl, modelPath: modelUrl});

	await model.load();

	return async (text) => {
		// lid.176 was trained on lower-cased text: measured on chat lines,
		// lower-casing places more of them.
		const ranked = await model.identify(text.toLowerCase(), 5);

		return ranked
			.map((entry) => ({lang: own(entry.alpha2), p: entry.possibility}))
			.filter((entry): entry is {lang: string; p: number} => entry.lang !== null);
	};
}
