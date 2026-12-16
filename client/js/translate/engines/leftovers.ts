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
// Cache Storage belongs to the origin, not the page: the release, develop
// and each PR preview on one Pages origin share it. So each build writes
// what it claims to a ledger under its own root (`ClaimLedger`), and a
// file any build seen in the last `LEDGER_DAYS` claims is kept.
//
// Vue-free and library-free: the caches arrive from worker-entry.ts.

import type {ModelRef} from "../engine";
import {copyDevices, ModelCatalog} from "../models";
import {isRepoFile, type UrlStore} from "./seq2seqCache";
import {modelBaseUrl} from "./splitManifest";
import {appConfigFor, ModelRecord, smallBufferConfig} from "./webllm";

/** One Cache Storage scope, as the URLs it holds. */
export type LeftoverCache = UrlStore;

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

		// The directory each file is fetched from: the base resolved as the
		// reader resolves a file's name against it, so a query goes.
		return {
			models: records.map((record) => new URL(".", modelBaseUrl(record.model)).href),
			libs: records.map((record) => new URL(record.model_lib, appRoot).href),
		};
	} catch {
		return null;
	}
}

/** How long a build's claims hold after its last start. */
export const LEDGER_DAYS = 30;

/** What every build on this origin claims, by its root; kept in Cache Storage (webllm.real.ts). */
export interface ClaimLedger {
	/** Every build's claims and when it last started, this one's included. */
	read(): Promise<{root: string; at: number; claims: LeftoverClaims}[]>;
	write(root: string, at: number, claims: LeftoverClaims): Promise<void>;
	forget(root: string): Promise<void>;
}

/**
 * Write this build's claims, forget builds not seen in {@link LEDGER_DAYS},
 * and resolve to what the rest claim with it. A ledger that cannot be read
 * claims everything: nothing is swept.
 */
export async function claimsOnOrigin(
	ledger: ClaimLedger,
	root: string,
	own: LeftoverClaims,
	now: number
): Promise<LeftoverClaims | null> {
	try {
		await ledger.write(root, now, own);
		const all = [own];

		for (const entry of await ledger.read()) {
			if (entry.root === root) {
				continue;
			}

			if (now - entry.at > LEDGER_DAYS * 86_400_000) {
				await ledger.forget(entry.root);
			} else {
				all.push(entry.claims);
			}
		}

		return mergeClaims(all);
	} catch {
		return null;
	}
}

/** Every file any of `all` claims; one whose language models are unknown keeps all of theirs. */
export function mergeClaims(all: LeftoverClaims[]): LeftoverClaims {
	const llm = all.map((claims) => claims.webllm);

	return {
		seq2seq: [...new Set(all.flatMap((claims) => claims.seq2seq))],
		webllm: llm.every((claims) => claims !== null)
			? {
					models: [...new Set(llm.flatMap((claims) => claims!.models))],
					libs: [...new Set(llm.flatMap((claims) => claims!.libs))],
			  }
			: null,
	};
}

/** Whether `url` is one of `repos`' files, by the rule seq2seqCache.ts looks them up with. */
function inRepo(url: string, repos: string[]): boolean {
	return repos.some((repo) => isRepoFile(url, repo));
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
