// Translation files no model of this build reads, deleted when the worker
// starts. Settings lists and deletes only the catalog's models
// (models.ts `cacheStates`), so a file an earlier build downloaded for a
// model it no longer ships — a replaced OPUS-MT pair, a library whose name
// carried an old hash, an older WebLLM release's library, weights at a
// revision no build reads — stayed on the device for good, counted against
// the app's storage and listed nowhere. Here every cached file is held to
// what the catalog claims, and one no model claims goes.
//
// What a model claims is what its own cache API would look up: a seq2seq
// copy's repo (seq2seqCache.ts, `/<source>/` in the URL), and for the
// language model every build of every choice (webllmCache.ts deletes every
// build too, so a build this device does not run is still the user's to
// remove from Settings, not this sweep's). A catalog whose language models
// cannot all be resolved claims nothing there and the WebLLM caches are left
// alone: a file kept by mistake costs space, one deleted by mistake costs a
// gigabyte's download.
//
// Vue-free and library-free: the caches arrive from worker-entry.ts.

import type {ModelRef} from "../engine";
import {copyDevices, ModelCatalog} from "../models";
import {modelBaseUrl} from "./splitManifest";
import {appConfigFor, ModelRecord, smallBufferConfig} from "./webllm";

/** One Cache Storage scope, as the URLs it holds. */
export interface LeftoverCache {
	keys(): Promise<string[]>;
	delete(url: string): Promise<void>;
}

export interface LeftoverClaims {
	/** The repos a seq2seq copy reads (`DeviceCopy.source`). */
	seq2seq: string[];
	/**
	 * The directories WebLLM fetches each build's files from, and the
	 * libraries it runs them with; null when a choice could not be resolved.
	 */
	webllm: {models: string[]; libs: string[]} | null;
}

export function leftoverClaims(
	catalog: ModelCatalog,
	prebuilt: ModelRecord[],
	appRoot: string
): LeftoverClaims {
	const seq2seqRefs: ModelRef[] = [catalog.nllb, ...Object.values(catalog.opus)];
	const seq2seq = new Set(
		seq2seqRefs.flatMap((ref) =>
			copyDevices(ref).map((device) => ref.copies[device]?.source ?? ref.id)
		)
	);

	return {seq2seq: [...seq2seq], webllm: webllmClaims(catalog, prebuilt, appRoot)};
}

function webllmClaims(
	catalog: ModelCatalog,
	prebuilt: ModelRecord[],
	appRoot: string
): LeftoverClaims["webllm"] {
	const records: ModelRecord[] = [];

	try {
		for (const ref of catalog.llmChoices) {
			records.push(
				...appConfigFor(ref, prebuilt, {modelBase: catalog.modelBase, lib: ref.lib})
					.model_list
			);

			if (ref.smallBuffer) {
				records.push(
					...smallBufferConfig(ref, ref.smallBuffer, prebuilt, appRoot).model_list
				);
			}
		}
	} catch {
		return null;
	}

	return {
		models: records.map((record) => modelBaseUrl(record.model)),
		libs: records.map((record) => new URL(record.model_lib, appRoot).href),
	};
}

/** Whether `url` is one of `repos`' files, by the rule seq2seqCache.ts looks them up with. */
function inRepo(url: string, repos: string[]): boolean {
	return repos.some((repo) => url.includes(`/${repo}/`));
}

function webllmClaimed(url: string, claims: NonNullable<LeftoverClaims["webllm"]>): boolean {
	return claims.libs.includes(url) || claims.models.some((base) => url.startsWith(base));
}

/** Deletes from `cache` what `claimed` refuses; a cache that cannot be read is skipped. */
async function sweep(cache: LeftoverCache, claimed: (url: string) => boolean): Promise<number> {
	let dropped = 0;

	try {
		for (const url of await cache.keys()) {
			if (!claimed(url)) {
				await cache.delete(url);
				dropped++;
			}
		}
	} catch {
		// What could not be listed or deleted waits for the next start.
	}

	return dropped;
}

/**
 * Delete every cached translation file `claims` does not name: WebLLM's
 * caches (`webllm/model`, `webllm/config`, `webllm/wasm`) and
 * transformers.js's. Resolves to the number of files deleted.
 */
export async function sweepLeftovers(
	claims: LeftoverClaims,
	caches: {webllm?: LeftoverCache[]; seq2seq?: LeftoverCache}
): Promise<number> {
	let dropped = 0;
	const llm = claims.webllm;

	if (llm) {
		for (const cache of caches.webllm ?? []) {
			dropped += await sweep(cache, (url) => webllmClaimed(url, llm));
		}
	}

	if (caches.seq2seq) {
		dropped += await sweep(caches.seq2seq, (url) => inRepo(url, claims.seq2seq));
	}

	return dropped;
}
