// The only import of @mlc-ai/web-llm. Loaded by worker-entry.ts, never by
// a test. WebLLM keeps its weights in Cache Storage under its own keys and
// offers the two helpers the cache API needs.

import {
	type AppConfig,
	type ChatOptions,
	MLCEngine,
	deleteModelAllInfoInCache,
	hasModelInCache,
	prebuiltAppConfig,
} from "@mlc-ai/web-llm";
import {CacheApi, GpuBudget, ModelCatalog} from "../models";
import {MlcLike, ModelRecord, ReloadOptions, WebLlmDeps} from "./webllm";
import {webllmCacheApi} from "./webllmCache";
import {installBufferLimits} from "./gpuLimits";
import {SeedDeps, seedSplitManifest} from "./splitManifest";
import {
	type ClaimLedger,
	claimsOnOrigin,
	type LeftoverClaims,
	type LeftoverCache,
	leftoverClaims,
} from "./leftovers";

// Before any reload: WebLLM's device asks for what the adapter can give
// (gpuLimits.ts). A worker without WebGPU has no GPUAdapter at all.
installBufferLimits(
	(globalThis as {GPUAdapter?: {prototype: Parameters<typeof installBufferLimits>[0]}}).GPUAdapter
		?.prototype
);

const prebuilt = prebuiltAppConfig.model_list as ModelRecord[];

// The engine reaches MLCEngine through `MlcLike` behind a cast (its chat API
// is overloaded past what the interface spells out), so the reload options
// are held to the library here: `reload(id, {context_window_size})` (a
// phone's window, webllm.ts) is WebLLM's own `reload(modelId, chatOpts)`,
// whose options override the record's `overrides` at load.
const reloadOptionsFit: ReloadOptions extends ChatOptions ? true : never = true;

void reloadOptionsFit;

/**
 * The app's root: this worker is js/translate-worker.js under it, wherever
 * the deploy serves it from (https://host/seance/develop/ on Pages).
 */
const appRoot = new URL("..", self.location.href).href;

/**
 * The Cache API backend, said outright rather than left to WebLLM's
 * default: the small-buffer build's manifest is seeded into Cache Storage
 * (splitManifest.ts), and a backend that never reads it there (OPFS, the
 * cross-origin extension) would load the stock manifest into the split
 * library.
 */
const CACHE_BACKEND = {cacheBackend: "cache" as const};

const seedDeps: SeedDeps = {
	fetch: (url) => fetch(url),
	openCache: (name) => caches.open(name),
	response: (body) => new Response(body, {headers: {"Content-Type": "application/json"}}),
};

/** Whether the "internals changed" warning has been given (once per worker). */
let prefillWarned = false;

/**
 * Lowers a loaded pipeline's prefill chunk (webllm.ts `setPrefillChunk`,
 * models.ts `prefillChunkFor`). WebLLM 0.2.85 reads it from the library's
 * metadata into `LLMChatPipeline.prefillChunkSize` at load and chunks every
 * prefill by it; the compiled kernels and the KV cache are sized for the
 * library's value, so any smaller one is safe. Not public API: reached
 * through `MLCEngine.loadedModelIdToPipeline`, and a library that no longer
 * has it is told once on the console and keeps its own chunk.
 */
function setPrefillChunk(mlc: MlcLike, modelId: string, tokens: number): boolean {
	try {
		const pipelines = (mlc as unknown as {loadedModelIdToPipeline?: unknown})
			.loadedModelIdToPipeline;
		const pipeline =
			pipelines instanceof Map
				? (pipelines.get(modelId) as {prefillChunkSize?: unknown} | undefined)
				: undefined;
		const current = pipeline?.prefillChunkSize;

		if (pipeline && typeof current === "number" && current > 0) {
			pipeline.prefillChunkSize = Math.min(tokens, current);
			return true;
		}
	} catch {
		// Fall through to the warning: whatever threw is the internals changing.
	}

	if (!prefillWarned) {
		prefillWarned = true;
		// eslint-disable-next-line no-console -- the only trace a changed library leaves
		console.warn("WebLLM internals changed: prefill chunk not set");
	}

	return false;
}

export const realWebLlmDeps: WebLlmDeps = {
	prebuilt,
	appRoot,
	setPrefillChunk,
	seedSplit: (build) => seedSplitManifest({model: build.model, split: build.split}, seedDeps),
	create(appConfig, onProgress) {
		return new MLCEngine({
			appConfig: {...prebuiltAppConfig, ...CACHE_BACKEND, model_list: appConfig.model_list},
			initProgressCallback: (report) =>
				onProgress({progress: report.progress, text: report.text}),
			logLevel: "WARN",
		}) as unknown as MlcLike;
	},
};

/** `has` / `delete` for the LLM (webllmCache.ts), over WebLLM's own two helpers. */
export function webllmCache(
	getCatalog: () => ModelCatalog | null,
	getGpu: () => GpuBudget | null
): CacheApi {
	return webllmCacheApi({
		has: (id, config) => hasModelInCache(id, config as unknown as AppConfig),
		deleteAll: (id, config) => deleteModelAllInfoInCache(id, config as unknown as AppConfig),
		baseConfig: {...prebuiltAppConfig, ...CACHE_BACKEND},
		prebuilt,
		appRoot,
		seed: seedDeps,
		getCatalog,
		getGpu,
	});
}

/** WebLLM's Cache Storage scopes: the weights, tokenizer and manifest; the model config; the library. */
const WEBLLM_CACHES = ["webllm/model", "webllm/config", "webllm/wasm"];

/** The ledger of what each build on this origin claims (leftovers.ts), one entry a root. */
const LEDGER_CACHE = "seance/model-claims";

const ledger: ClaimLedger = {
	async read() {
		const cache = await caches.open(LEDGER_CACHE);
		const entries: Awaited<ReturnType<ClaimLedger["read"]>> = [];

		for (const request of await cache.keys()) {
			const response = await cache.match(request);
			const body = response
				? ((await response.json()) as {at: number; claims: LeftoverClaims})
				: null;

			if (body) {
				entries.push({root: request.url, at: body.at, claims: body.claims});
			}
		}

		return entries;
	},
	async write(root, at, claims) {
		await (
			await caches.open(LEDGER_CACHE)
		).put(root, new Response(JSON.stringify({at, claims})));
	},
	async forget(root) {
		await (await caches.open(LEDGER_CACHE)).delete(root);
	},
};

/**
 * What every build on this origin seen lately claims, `catalog`'s models
 * resolved against this library's records and the app's root among them;
 * null when the ledger cannot be read.
 */
export function claimsOf(catalog: ModelCatalog): Promise<LeftoverClaims | null> {
	return claimsOnOrigin(ledger, appRoot, leftoverClaims(catalog, prebuilt, appRoot), Date.now());
}

/** WebLLM's caches as the URLs they hold, for the sweep of files no model reads (leftovers.ts). */
export function webllmStores(): LeftoverCache[] {
	return WEBLLM_CACHES.map((name) => ({
		async keys() {
			return (await (await caches.open(name)).keys()).map((request) => request.url);
		},
		async delete(url) {
			await (await caches.open(name)).delete(url);
		},
	}));
}
