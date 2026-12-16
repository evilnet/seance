// The main-thread orchestrator (spec § service, § Lifecycle): probes once,
// routes a request, loads the model on demand, marks a candidate down for
// the session when its model cannot load or translate, and takes the next.
// The worker is created lazily. A loaded GPU model with nothing to do is
// unloaded after GPU_IDLE_UNLOAD_MS and a CPU model after
// CPU_IDLE_UNLOAD_MS; a tier switched off in Settings unloads at once;
// everything goes at once when translation is not in use anywhere
// (`setInUse`) and nothing is in flight, and on pagehide. The last model
// going takes the worker with it. Model views feed Settings. A model that
// is not downloaded yet is downloaded only once the user has agreed to it
// (consent.ts, asked through `ServiceDeps.askDownload` when the route is
// resolved); Settings' own Download is that agreement. The language model
// failing on the GPU under Auto asks once a session whether to carry on on
// the CPU (`ServiceDeps.askCpuFallback`). Vue-free: index.ts wires the real
// worker, the store, the settings and the dialogs.

import {Capability} from "./capability";
import {
	ConsentStore,
	type DownloadAbout,
	DownloadConsent,
	carryRemovals,
	consentId,
	memoryConsent,
	needsDownloadError,
} from "./consent";
import {TranslateClient, TranslateError, WORKER_DISPOSED} from "./client";
import {
	BATCH_REFUSED,
	Device,
	EngineName,
	WorkerEngineName,
	LoadProgress,
	ModelRef,
	TranslateChunk,
	TranslateRequest,
	parseGpuLost,
} from "./engine";
import {AppleError, type AppleStatus, AppleTranslator} from "./engines/apple";
import {ABORTED} from "./outgoing";
import {
	APPLE_REF,
	Candidate,
	DeviceChoices,
	EngineSwitches,
	GpuBudget,
	ModelCatalog,
	candidateOf,
	catalogModels,
	choiceFor,
	copyDevices,
	listedSize,
	modelBlock,
	selectLlm,
} from "./models";
import {CPU_BATCH_MAX_LINES, CPU_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS} from "./queue";
import {
	DownKey,
	EnginePreference,
	Route,
	RouteTable,
	classesOf,
	explainRoute,
	mergeRoutes,
	routeInput,
} from "./router";
import {routesFor as shippedRoutesFor} from "./routes.default";

/** A loaded GPU model with no request for this long gives its memory back. */
export const GPU_IDLE_UNLOAD_MS = 3 * 60 * 1000;
/** A loaded CPU model with no request for this long gives its memory back. */
export const CPU_IDLE_UNLOAD_MS = 5 * 60 * 1000;
export const APPLE_NOT_A_DOWNLOAD =
	"the system translator's language packs are managed by the system";
export const TRANSLATION_UNAVAILABLE = "no translation engine can take this request";
/**
 * Nothing routes because what would serve the request failed to load
 * earlier this session (`down`): the reason travels after a colon, the
 * one that model's load gave, so a later request does not say a bare
 * "no translation engine" while Settings shows every model able to run.
 */
export const TRANSLATION_DOWN = "the model for this failed to load earlier";
/**
 * A copy this size or smaller downloads without asking (a pair model, the
 * deploy's per-language models), unless the connection says it is metered
 * (`ServiceDeps.metered`): asking costs the reader more than the download
 * does. The language models and NLLB-200 are far over it.
 */
export const QUIET_DOWNLOAD_BYTES = 128_000_000;
/**
 * How long a route waits for the worker to say what is downloaded
 * (`cacheOrDeadline`). Generous on purpose: past it the router no longer
 * prefers a downloaded model inside its class, and a first, uncached start
 * of the multi-MiB worker on a slow phone line can take a while.
 */
export const CACHE_WAIT_MS = 60 * 1000;

/**
 * How long after the service is made the small models the system translator
 * covers are looked for (`removeCovered`): past the page's own start, since
 * the look starts the worker, which the system translator alone never does.
 */
export const COVERED_SWEEP_MS = 30 * 1000;
/**
 * How far before the latest moment `keepAlive` aims its last tick: a timer
 * fires late, and a tick past that moment is not given.
 */
export const KEEP_ALIVE_SLACK_MS = 5 * 1000;

/** The answers to `askCpuFallback`. */
export type CpuFallbackAnswer = "once" | "always" | "no";

/** What the GPU fallback question says. */
export interface CpuFallbackInfo {
	/** The CPU copy is on the device already: nothing to download. */
	cached: boolean;
	/** The CPU copy's download size. */
	sizeBytes: number;
	/** The browser's own words for the GPU loss (engine.ts `parseGpuLost`), verbatim; null without one. */
	reason: string | null;
}

export interface ServiceDeps {
	createClient(): {client: TranslateClient; terminate(): void};
	probe(): Promise<Capability>;
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
	/**
	 * The question before a model's copy nobody downloaded by name is
	 * downloaded (consent.ts): true to download it, false for "not now".
	 * `device` is the copy's, for its size. Absent, every download goes
	 * ahead unasked (the tests that are not about consent).
	 */
	askDownload?(ref: ModelRef, device: Device, about?: DownloadAbout): Promise<boolean>;
	/** Where the yeses are remembered; in memory when absent. */
	consent?: ConsentStore;
	/** Where the copies the user removed are remembered (consent.ts `REMOVED_KEY`); in memory when absent. */
	removed?: ConsentStore;
	/**
	 * The question once the language model's GPU copy has stopped (a load
	 * failure, or the second failed generation in a row) while its device
	 * choice is Auto and its CPU copy can run here: "once" carries on on the
	 * CPU for the session, "always" also pins the setting
	 * (`saveLlmDevice`), "no" fails as before and is not asked again this
	 * session. Absent, nothing is asked.
	 */
	askCpuFallback?(ref: ModelRef, info: CpuFallbackInfo): Promise<CpuFallbackAnswer>;
	/** "Always use the CPU here": the store glue writes `translateLlmDevice`. */
	saveLlmDevice?(device: "cpu"): void;
	/**
	 * The iOS shell's system translator, on the main thread (the worker has
	 * no shell bridge). Absent everywhere else.
	 */
	apple?: AppleTranslator;
	/** The connection says it is metered (cellular, data saver): no download is quiet. */
	metered?(): boolean;
	/**
	 * A reading route found the system translator could take this pair once
	 * its language pack is downloaded, and did not open the system's sheet
	 * for it (`ResolveOptions.quiet`): the reader offers it on the line.
	 */
	onApplePack?(from: string, to: string): void;
	/**
	 * The GPU lost under a translation on this device, remembered across
	 * page loads (translate/index.ts keeps it in localStorage): while it
	 * says lost, the probe's answer carries `GPU_LOST` and no model is
	 * routed to the GPU (models.ts `modelBlock`). Absent, nothing is kept.
	 */
	gpuMemory?: {lost(): boolean; remember(): void; forget(): void};
	/** The pair's pack is installed now: whatever offered it stops (applePacks.ts). */
	onApplePackInstalled?(from: string, to: string): void;
}

/**
 * How a route is resolved. `quiet` is the reading pipeline's: nothing a
 * reader did not ask for interrupts them, so a download that needs a yes
 * is not asked about (the request fails naming it, and the line offers
 * it) and the system translator's sheet is not opened (`onApplePack`).
 */
/** The system translator's route: it runs outside the page, so its device is nominal. */
const APPLE_ROUTE: Route = {candidate: "apple", ref: APPLE_REF, device: "cpu"};

/**
 * A request no route could take but the system translator would, once the
 * pair's language pack is installed: `${APPLE_PACK_NEEDED}: <from>><to>`
 * (`applePackError`). The line offers the pack instead of an error.
 */
export const APPLE_PACK_NEEDED = "apple language pack needed";

export function applePackError(from: string, to: string): string {
	return `${APPLE_PACK_NEEDED}: ${from}>${to}`;
}

/** The pair an `applePackError` names, or null for any other error. */
export function parseApplePack(error: string): {from: string; to: string} | null {
	const match = error.match(/^apple language pack needed: ([^>]+)>(.+)$/);

	return match ? {from: match[1], to: match[2]} : null;
}

export interface ResolveOptions {
	quiet?: boolean;
}

/**
 * A route, or why there is none that needs no declined download: `refused`
 * is the model the best route would have downloaded, when "not now" is
 * what left the request without one, and `refusedDevice` that copy's device.
 */
export interface RouteResolution {
	route: Route | null;
	refused: ModelRef | null;
	refusedDevice: Device | null;
	/**
	 * No route here takes the pair without a download the user has not
	 * agreed to, and the system translator would once its language pack is
	 * installed: the pack is the fix to offer (`APPLE_PACK_NEEDED`), ahead of
	 * any model of ours.
	 */
	applePack?: boolean;
	/**
	 * No route because the copy that would serve is down for the session:
	 * that copy and the reason its load gave (`Service.downReasons`), when
	 * one was kept.
	 */
	down?: {key: DownKey; reason: string | null} | null;
}

export interface ServiceOptions {
	/** Its `llm` is the selected GPU model; `setLlmModel` changes it. */
	catalog: ModelCatalog;
	/**
	 * The `translateLlmModel` setting as stored — "" (or null) is no choice,
	 * and resolves against the device probe once it lands (models.ts
	 * `llmChoice`). Kept as given so the resolution can be redone; nothing
	 * writes a resolved id back to the settings.
	 */
	selectedLlm?: string | null;
	/** The deploy's `translation.routes`, merged over the selected model's table. */
	routes?: RouteTable;
	/** The shipped table for a GPU model id; `routes.default.ts` `routesFor` unless a test swaps it. */
	routesFor?: (llmModelId: string) => RouteTable;
	ortBase: string;
	enabled: boolean;
}

export interface ServiceSettings {
	/** The switch per model family; NLLB-200's is opt-in (its licence is non-commercial). */
	switches: EngineSwitches;
	/** The device setting per model family (`translate*Device`). */
	devices: DeviceChoices;
	/** The system translator, where there is one (`ServiceDeps.apple`); absent is on. */
	system?: boolean;
	/**
	 * Settings → Advanced's "Prefer" (`translatePrefer`; router.ts
	 * `RouteInput.prefer`). The language model preferred also comes ahead of
	 * the system translator, which then serves only what it cannot take.
	 * Absent is Automatic.
	 */
	prefer?: EnginePreference;
}

export type ModelStatus = "idle" | "downloading" | "ready" | "failed";

/** One copy of a model: its download state on this device and its load state. */
export interface ModelView {
	ref: ModelRef;
	device: Device;
	cached: boolean;
	status: ModelStatus;
	fraction: number;
	error: string | null;
	/**
	 * Why this copy is down for the session: its load's own error, kept
	 * after `error` is reset (`applyCached` turns a failed copy whose files
	 * are there back into "ready", which read as "Downloaded" in Settings
	 * while nothing would route to it). Null when the copy is not down.
	 */
	downError?: string | null;
}

/** What `loadNote` reports; the phrase itself is the component's (helpers/modelLabel.ts). */
export interface LoadNote {
	phase: "downloading" | "loading";
	ref: ModelRef;
	/** 0-100, already rounded. */
	percent: number;
}

/**
 * What a strip or a reading line says while its model loads, as data. A model
 * not yet on this device is being downloaded; one already downloaded
 * (`cached`, known before the load from the worker's cache state) is being
 * loaded back into memory -- after an idle unload, a GPU model switch or a
 * page reload -- which the user should not mistake for another download.
 * This module is Vue-free and has no copy of its own.
 */
export function loadNote(view: ModelView): LoadNote {
	return {
		phase: view.cached ? "loading" : "downloading",
		ref: view.ref,
		percent: Math.round(view.fraction * 100),
	};
}

/**
 * What a route still has to download before it can run: its copy's size, on
 * the device it runs on, unless that copy's view says it is already in this
 * device's cache. 0 when nothing is left to fetch or the size is unknown
 * (a deploy's own model, Apple's system translation).
 */
export function downloadBytes(
	route: Pick<Route, "ref" | "device">,
	views: readonly Pick<ModelView, "ref" | "device" | "cached">[]
): number {
	const view = views.find((v) => v.ref.id === route.ref.id && v.device === route.device);

	return view?.cached ? 0 : route.ref.copies[route.device]?.sizeBytes ?? 0;
}

/** What a copy's view is kept under. */
/** A copy's files arrived or went: its view says so, as the worker's answer would. */
function applyCached(view: ModelView, cached: boolean): void {
	view.cached = cached;

	if (cached && (view.status === "idle" || view.status === "failed")) {
		view.status = "ready";
		view.fraction = 1;
		view.error = null;
	}

	if (!cached && view.status === "ready") {
		view.status = "idle";
		view.fraction = 0;
	}
}

function copyKey(ref: Pick<ModelRef, "id">, device: Device): string {
	return `${ref.id}@${device}`;
}

export class TranslateService {
	private worker: {client: TranslateClient; terminate(): void} | null = null;
	private capability: Promise<Capability> | null = null;
	/** The probe's answer once it has one; the GPU default follows it. */
	private probed: Capability | null = null;
	private selectedLlm: string | null = null;
	private down = new Set<DownKey>();
	/** The probe's own answer, before a remembered GPU loss was laid over it (`retryGpu`). */
	private unmasked: Capability | null = null;
	/** Why each down copy went down: its load error, "<model id>: <reason>". */
	private downReasons = new Map<DownKey, string>();
	private idleTimer: unknown = null;
	private inFlight = 0;
	private nextId = 1;
	/** By copy (`copyKey`). */
	private views = new Map<string, ModelView>();
	private listeners = new Set<(views: ModelView[]) => void>();
	private workerErrorListeners = new Set<(message: string | null) => void>();
	/** `workerDied` reported a worker that never started; a later answer clears it. */
	private deadReported = false;
	private generation = 0;
	private disposed = false;
	/** Once per service: which models are downloaded, for the router's in-class preference. */
	private cacheKnown: Promise<void> | null = null;
	/** Moves on every download progress event (`loadTicks`). */
	private ticks = 0;
	/** The selected GPU model's table with the deploy's overrides merged in. */
	private table: RouteTable;
	/** Running LLM streams by model id: a model is unloaded only once its own are done. */
	private llmRunning = new Map<string, number>();
	private llmWaiters: {ready: () => boolean; resolve: () => void}[] = [];
	/** Bumped on every GPU request or download claimed; per model, the last one's number. */
	private llmStartSeq = 0;
	private llmLastStart = new Map<string, number>();
	/**
	 * A GPU model switch still settling: the old model's running requests
	 * finishing, then its unload. LLM work waits for it, since loading
	 * another model into WebLLM tears down the engine a request is still
	 * generating on.
	 */
	private llmSwitch: Promise<void> | null = null;
	/** Requests and downloads running per engine: an engine is never unloaded under one. */
	private engineRunning: Record<WorkerEngineName, number> = {llm: 0, seq2seq: 0};
	/** Waiting for an engine to fall idle: a delete that must not unload under a request. */
	private engineWaiters: {engine: WorkerEngineName; resolve: () => void}[] = [];
	/** Engines given a model since they were last unloaded. */
	private loadedEngines = new Set<WorkerEngineName>();
	/**
	 * The device each slot was last given work on: the slot holds one
	 * device's models at a time (engines/onDevice.ts), so this is the device
	 * its models are on. It picks the idle wait and whether deleting a copy
	 * has to unload it first.
	 */
	private engineDevice: Record<WorkerEngineName, Device | null> = {llm: null, seq2seq: null};
	/**
	 * The families the seq2seq engine has held since it was last loaded
	 * (OPUS-MT, NLLB-200): its unload follows their own switches.
	 */
	private seq2seqFamilies = new Set<ModelRef["family"]>();
	private engineTimers: Record<WorkerEngineName, unknown> = {llm: null, seq2seq: null};
	/** Whether translation is wanted anywhere (reader.ts `translationInUse`); unset, it always is. */
	private inUse: (() => boolean) | null = null;
	private usageTimer: unknown = null;
	/** The sweep of models the system translator covers, waiting its turn. */
	private coveredTimer: unknown = null;
	/** The copies Settings downloaded on this page load: never removed as covered. */
	private downloadedHere = new Set<string>();
	/** The download question (consent.ts); null when no dialog was wired. */
	private consent: DownloadConsent | null;
	/** Settings (or a route) has asked the worker what is downloaded: asked again once the probe lands. */
	private modelsAsked = false;
	/**
	 * The CPU engine has been given work in the current worker. ONNX
	 * Runtime's WebAssembly heap grows and never shrinks, so unloading its
	 * models gives none of it back: on a phone the GPU model is only loaded
	 * into a fresh worker once it has (`makeRoom`).
	 */
	private cpuHeapUsed = false;
	/** An engine's unload `makeRoom` posted, until the worker answers: every caller waits on it. */
	private evicting: Record<WorkerEngineName, Promise<void> | null> = {llm: null, seq2seq: null};
	/**
	 * The GPU fallback question this session (`askCpuFallback`): not asked
	 * yet, a yes (the language model's Auto takes the CPU after the GPU), or
	 * "not now" (never asked again). No stored state: a reload starts over.
	 */
	private cpuFallback: "unasked" | "yes" | "declined" = "unasked";
	/** The fallback question while it is open: every failure and every route waits on this one. */
	private cpuQuestion: Promise<CpuFallbackAnswer> | null = null;
	/** How many times the fallback question was answered: a request that saw it change was carried over. */
	private cpuAnswers = 0;
	/** When the last answer came (`Date.now()`): a carried-over request's extension is counted from it. */
	private cpuAnsweredAt = 0;
	/**
	 * The language model on the CPU has answered since its slot was last
	 * loaded: an attempt that finds it so is warm, one that does not may
	 * take a cold start (`keepAlive`).
	 */
	private cpuLlmWarm = false;

	constructor(
		private deps: ServiceDeps,
		private options: ServiceOptions,
		private settings: ServiceSettings
	) {
		for (const ref of catalogModels(options.catalog)) {
			for (const device of copyDevices(ref)) {
				this.view(ref, device);
			}
		}

		this.selectedLlm = options.selectedLlm ?? null;
		this.table = this.buildTable();
		// The catalog was built without the device setting: a language model
		// pinned to the CPU resolves an unset choice differently.
		this.applyLlmSelection();
		this.consent = deps.askDownload
			? new DownloadConsent(
					(ref, device, about) => deps.askDownload!(ref, device, about),
					deps.consent ?? memoryConsent(),
					deps.removed ?? memoryConsent()
			  )
			: null;

		if (deps.removed) {
			carryRemovals(deps.removed, options.catalog);
		}

		if (deps.apple && options.enabled) {
			this.sweepCoveredSoon();
		}
	}

	get enabled(): boolean {
		return this.options.enabled;
	}

	/** The catalog as it stands: `catalog.llm` is the selected GPU model. */
	get catalog(): ModelCatalog {
		return this.options.catalog;
	}

	/**
	 * The route table for the selected GPU model, deploy overrides merged:
	 * what the UI asks `explainRoute` against before it offers an action.
	 */
	get routeTable(): RouteTable {
		return this.table;
	}

	/**
	 * Selects the GPU model (an id that is not a choice selects the default).
	 * Nothing in flight is cancelled or failed: a running LLM request
	 * finishes on the old model, which is unloaded after it, and every LLM
	 * request routed from now on — a queued reading line included — goes to
	 * the new one. The LLM candidate's down-mark is lifted: it was the old
	 * model's.
	 */
	setLlmModel(id: string | null): void {
		this.selectedLlm = id;
		this.applyLlmSelection();
	}

	/** Re-resolve the stored selection (a change, or the probe landing). */
	private applyLlmSelection(): void {
		const next = selectLlm(
			this.options.catalog,
			this.selectedLlm,
			this.probed,
			this.settings.devices.llm
		);

		if (next === this.options.catalog) {
			return;
		}

		const previous = this.options.catalog.llm.id;

		this.options = {...this.options, catalog: next};
		this.table = this.buildTable();
		this.forgetDown("llm");
		this.retireLlm(previous);
	}

	private buildTable(): RouteTable {
		const shipped = (this.options.routesFor ?? shippedRoutesFor)(this.options.catalog.llm.id);

		return mergeRoutes(shipped, this.options.routes ?? {});
	}

	/** Unload `id` once its running requests are done, unless it is selected again by then. */
	private retireLlm(id: string): void {
		const worker = this.worker;

		if (!worker) {
			// No worker, nothing loaded.
			return;
		}

		const gen = this.generation;
		const before = this.llmSwitch ?? Promise.resolve();
		const settling: Promise<void> = before
			.then(() => this.whenLlm(() => !this.llmRunning.get(id)))
			.then(async () => {
				if (
					this.generation !== gen ||
					this.worker !== worker ||
					this.options.catalog.llm.id === id
				) {
					return;
				}

				const status = await worker.client.status();

				if (status.llm.models.includes(id)) {
					await worker.client.unload("llm");
				}
			})
			.catch(() => {
				// A worker torn down meanwhile unloaded everything anyway.
			})
			.then(() => {
				if (this.llmSwitch === settling) {
					this.llmSwitch = null;
				}
			});

		this.llmSwitch = settling;
	}

	private whenLlm(ready: () => boolean): Promise<void> {
		if (ready()) {
			return Promise.resolve();
		}

		return new Promise((resolve) => this.llmWaiters.push({ready, resolve}));
	}

	/**
	 * GPU work claimed on model `id`: a request or a download. WebLLM holds one
	 * model, and loading another tears down the engine this work runs on, so
	 * work on another model waits until every claim on this one is released.
	 * Claim synchronously after checking `otherLlmWork`, with no await between.
	 */
	private llmStarted(id: string): void {
		this.llmRunning.set(id, (this.llmRunning.get(id) ?? 0) + 1);
		this.llmLastStart.set(id, ++this.llmStartSeq);
	}

	/** GPU work (a request or a download) running on a model other than `id`. */
	private otherLlmWork(id: string): boolean {
		return [...this.llmRunning.keys()].some((running) => running !== id);
	}

	/** Whether work on another GPU model was claimed after claim number `seq`. */
	private otherLlmStartedSince(id: string, seq: number): boolean {
		for (const [model, started] of this.llmLastStart) {
			if (model !== id && started > seq) {
				return true;
			}
		}

		return false;
	}

	private llmEnded(id: string): void {
		const left = (this.llmRunning.get(id) ?? 1) - 1;

		if (left > 0) {
			this.llmRunning.set(id, left);
		} else {
			this.llmRunning.delete(id);
		}

		const waiting = this.llmWaiters;

		this.llmWaiters = [];

		for (const waiter of waiting) {
			if (waiter.ready()) {
				waiter.resolve();
			} else {
				this.llmWaiters.push(waiter);
			}
		}
	}

	capabilities(): Promise<Capability> {
		// A deploy that switched translation off never asks the GPU or the
		// storage anything: the probe starts adapter enumeration in the GPU
		// process, and a channel view reads availability on every load.
		// Nothing shows the capability while disabled (Settings says so and
		// stops there; models.ts `modelBlock` answers "disabled" first).
		if (!this.capability && !this.options.enabled) {
			this.capability = Promise.resolve({
				tier: "none",
				reasons: [],
				f16: false,
				maxBufferBytes: 0,
				deviceMemoryGiB: null,
				storageQuotaBytes: null,
				mobile: false,
			});
		}

		if (!this.capability) {
			this.capability = this.deps
				.probe()
				.catch(
					(): Capability => ({
						tier: "none",
						reasons: ["PROBE_FAILED"],
						f16: false,
						maxBufferBytes: 0,
						deviceMemoryGiB: null,
						storageQuotaBytes: null,
						mobile: false,
					})
				)
				.then((probed) => {
					// A GPU this device lost under a translation before is
					// kept off, as if the probe had refused it, until
					// Settings tries it again (`retryGpu`).
					// The tier goes with it: no GPU model is picked for a GPU
					// nothing runs on (models.ts `llmChoice`), so Auto's CPU
					// copy is a model that has one.
					this.unmasked = probed;

					const capability: Capability =
						this.deps.gpuMemory?.lost() && !probed.reasons.includes("GPU_LOST")
							? {
									...probed,
									tier: probed.tier === "gpu" ? "cpu" : probed.tier,
									reasons: [...probed.reasons, "GPU_LOST"],
							  }
							: probed;

					this.probed = capability;
					// An unset choice is the device's: now that the device
					// has answered, the selection is resolved again.
					this.applyLlmSelection();
					this.probeLanded();
					return capability;
				});
		}

		return this.capability;
	}

	/**
	 * Settings' "Try the GPU again": the remembered GPU loss is forgotten
	 * and the probe's answer stands again, GPU and all, for this page load
	 * too: the language model's GPU copy marked down after the loss is
	 * tried again, and Auto's way back to the GPU is the router's. Resolves
	 * with the capability now, which the store is told (translate/index.ts).
	 */
	async retryGpu(): Promise<Capability> {
		this.deps.gpuMemory?.forget();

		const before = await this.capabilities();

		if (this.disposed || !before.reasons.includes("GPU_LOST") || !this.unmasked) {
			return before;
		}

		const capability = this.unmasked;

		this.probed = capability;
		this.capability = Promise.resolve(capability);

		for (const key of [...this.down]) {
			if (key.endsWith("@gpu")) {
				this.down.delete(key);
			}
		}

		this.applyLlmSelection();
		this.probeLanded();
		this.publish();

		return capability;
	}

	/**
	 * What the worker is told about the GPU (models.ts `GpuBudget`): which
	 * build of a GPU model loads follows the probe's binding limit, so a
	 * worker started before the probe answered is told again once it has
	 * (`probeLanded`). Undefined until then.
	 */
	private gpuBudget(): GpuBudget | undefined {
		return this.probed
			? {
					maxBufferBytes: this.probed.maxBufferBytes,
					capBytes: this.probed.bufferCapBytes ?? null,
					// The phone's smaller context window (models.ts
					// `contextWindowFor`); a computer's message is unchanged.
					...(this.probed.mobile ? {mobile: true} : {}),
					// The prefill chunk test switch (models.ts `prefillChunkFor`).
					...(this.probed.prefillChunk !== undefined
						? {prefillChunk: this.probed.prefillChunk}
						: {}),
			  }
			: undefined;
	}

	/**
	 * One engine in memory at a time, on a phone or tablet: WebKit counts
	 * the GPU model's memory against the page's own process, which also
	 * holds the worker's ONNX Runtime heap (NLLB-200 ~900 MB, an OPUS-MT
	 * pair ~110 MB), and past about 2.1 GB the page is killed. A computer
	 * keeps both, and runs them side by side.
	 */
	private oneEngineAtATime(): boolean {
		return this.probed?.mobile === true;
	}

	/**
	 * What has to happen before `engine` may load or run here: null when
	 * nothing (a computer; or the other engine idle and out of memory), else
	 * a wait, after which the caller checks again. Never claims anything
	 * itself, so a caller claims (`engineStarted`) right after a null, with
	 * no await between — and nobody ever waits while holding a claim, so two
	 * callers on the two engines cannot wait on each other. The other
	 * engine running: wait for it. The GPU model wanted in a worker the CPU
	 * engine has used: a fresh worker (`recycleWorker`), since that heap does
	 * not shrink. The other engine loaded: unload it.
	 */
	private makeRoom(engine: WorkerEngineName): Promise<void> | null {
		if (!this.oneEngineAtATime()) {
			return null;
		}

		const other: WorkerEngineName = engine === "llm" ? "seq2seq" : "llm";

		if (this.engineRunning[other] > 0) {
			return this.whenEngineIdle(other);
		}

		if (this.evicting[other]) {
			return this.evicting[other];
		}

		if (engine === "llm" && this.cpuHeapUsed && this.engineRunning.llm === 0) {
			this.recycleWorker();
			return Promise.resolve();
		}

		const worker = this.worker;

		if (worker && this.loadedEngines.has(other)) {
			this.clearEngineTimer(other);
			this.loadedEngines.delete(other);

			const evicting = worker.client
				.unload(other)
				.catch(() => {
					// A worker torn down meanwhile unloaded it anyway.
				})
				.then(() => {
					if (this.evicting[other] === evicting) {
						this.evicting[other] = null;
					}
				});

			this.evicting[other] = evicting;
			return evicting;
		}

		return null;
	}

	/**
	 * A fresh worker in place of this one, everything it held gone with it,
	 * without the teardown's generation step: nothing runs on it (`makeRoom`
	 * checks), and the request that asked carries on in the next one.
	 */
	private recycleWorker(): void {
		const worker = this.worker;

		if (!worker) {
			return;
		}

		this.worker = null;
		this.cpuHeapUsed = false;
		this.clearEngineTimer("llm");
		this.clearEngineTimer("seq2seq");
		this.loadedEngines.clear();
		worker.client.dispose();
		worker.terminate();
	}

	/**
	 * The probe has answered. A worker already running was configured
	 * without it and may have answered "is it downloaded" for the wrong
	 * build: tell it, and ask again (Settings mounts before the probe lands).
	 */
	private probeLanded(): void {
		const worker = this.worker;

		if (!worker) {
			return;
		}

		worker.client.configure(this.options.catalog, this.options.ortBase, this.gpuBudget());

		if (this.modelsAsked) {
			this.models().catch(() => {
				// The next ask reports it; a refresh nobody waits for has no one to tell.
			});
		}
	}

	/** The id a copy's consent is kept under (consent.ts `consentId`). */
	private consentId(ref: ModelRef, device: Device): string {
		return consentId(ref, device, this.probed?.maxBufferBytes);
	}

	/** A tier switched off gives its memory back at once, once nothing runs on it. */
	setSettings(settings: ServiceSettings): void {
		const before = this.settings;

		this.settings = settings;

		if (before.switches.llm && !settings.switches.llm) {
			this.afterEngineIdle("llm");
		}

		if (
			(before.switches.opus && !settings.switches.opus) ||
			(before.switches.nllb && !settings.switches.nllb)
		) {
			this.afterEngineIdle("seq2seq");
		}

		// Pinned to the CPU, an unset choice resolves to a model with a CPU
		// copy (models.ts `llmChoice`), and back again when it is not.
		if (before.devices.llm !== settings.devices.llm) {
			this.applyLlmSelection();
		}
	}

	/**
	 * Lifts the session's down-mark off `candidate`'s copy for `device`, or
	 * off every copy when no device is named (another model now answers
	 * for the candidate).
	 */
	private forgetDown(candidate: Candidate, device?: Device): void {
		for (const d of device ? [device] : (["gpu", "cpu"] as const)) {
			this.down.delete(`${candidate}@${d}`);
			this.downReasons.delete(`${candidate}@${d}`);
		}
	}

	/**
	 * What says translation is wanted anywhere — a channel reading or writing
	 * through it, a queued line, an open composer strip. Once it says no and
	 * nothing is in flight, every model is unloaded at once.
	 */
	setInUse(inUse: (() => boolean) | null): void {
		this.inUse = inUse;
		this.usageChanged();
	}

	/**
	 * Something the usage reads has changed (a channel switched off, a strip
	 * closed, a queue drained). Checked on the next tick rather than now, so
	 * a queue or a composer about to start its next request has done so.
	 */
	usageChanged(): void {
		if (!this.inUse || !this.worker || this.usageTimer !== null) {
			return;
		}

		this.usageTimer = this.deps.setTimeout(() => {
			this.usageTimer = null;

			if (this.worker && this.inFlight === 0 && this.inUse && !this.inUse()) {
				this.teardown();
			}
		}, 0);
	}

	/**
	 * The route for a pair. `hint` is the request's source hint: it picks the
	 * table row when `from` is null and lets a seq2seq candidate run with it
	 * as the source (router.ts). The first call asks the worker what is
	 * downloaded, once: without that every model counts as absent until
	 * Settings is opened, and the router could not prefer a downloaded one.
	 */
	async route(
		from: string | null,
		to: string,
		hint: string | null = null
	): Promise<Route | null> {
		return (await this.resolve(from, to, hint)).route;
	}

	/**
	 * `route`, with the model a declined download left the request without
	 * (`RouteResolution.refused`). A route whose model is not on the device
	 * and was never agreed to asks first (`ServiceDeps.askDownload`), once
	 * per model however many requests wait on it; after a "not now" the
	 * walk takes only what needs no download -- a downloaded model, one
	 * agreed to, one downloading already -- for this request and every
	 * later one this session, so a channel's queued lines ask once and the
	 * fallback never asks about a second model. Every caller routes through
	 * here before its request deadline is armed (the queue's `enqueueAt`,
	 * the composer's `route`), so an unanswered dialog times nothing out.
	 */
	async resolve(
		from: string | null,
		to: string,
		hint: string | null = null,
		options: ResolveOptions = {}
	): Promise<RouteResolution> {
		const none: RouteResolution = {route: null, refused: null, refusedDevice: null};

		// A disposed service (translation switched off, translate/switch.ts)
		// routes nothing: no probe, no cache question, no download question
		// -- here, and after every wait below, which a switch-off may land in.
		if (!this.options.enabled || this.disposed) {
			return none;
		}

		// Ahead of the table, and of the worker's cache probe: the system
		// translator needs no download, no consent and no worker -- unless the
		// user prefers the language model and it can take this pair
		// (`llmTakes`), when the table, which then starts with it, goes first.
		const prefer = this.settings.prefer ?? "auto";
		const llmFirst = prefer === "llm" && (await this.llmTakes(from, to, hint));

		if (this.disposed) {
			return none;
		}

		if (llmFirst) {
			return this.tableRoute(from, to, hint, options, prefer);
		}

		const apple = await this.appleStatus(from, to, hint);

		if (this.disposed) {
			return none;
		}

		if (apple === "installed") {
			// Installed since a line offered it: no line offers it any more.
			this.deps.onApplePackInstalled?.((from ?? hint) as string, to);

			return {route: APPLE_ROUTE, refused: null, refusedDevice: null};
		}

		if (apple !== "supported") {
			return this.tableRoute(from, to, hint, options, prefer);
		}

		// The pack is downloadable (translation.md § The ladder, steps
		// 2 and 3): what is on the device, or downloads
		// without a question (a small CPU model), comes first; then the
		// pack, ahead of any download that needs a yes (the language
		// model's 1 GB). Reading never opens the system's sheet: a line the
		// table translated offers the pack under it, and one it could not
		// says the pack is what it needs (`applePack`). Anything else asked
		// by name opens the sheet once (engines/apple.ts `offer`), and a
		// declined sheet leaves the table, its download questions and all.
		const source = (from ?? hint) as string;
		const ready = await this.tableRoute(from, to, hint, {quiet: true}, prefer);

		if (this.disposed || ready.route) {
			if (ready.route && options.quiet) {
				this.deps.onApplePack?.(source, to);
			}

			return ready;
		}

		if (options.quiet) {
			return {...ready, applePack: true};
		}

		const allowed = () => !this.disposed && this.settings.system !== false;

		if ((await this.deps.apple!.offer(source, to, allowed)) && allowed()) {
			return {route: APPLE_ROUTE, refused: null, refusedDevice: null};
		}

		return this.tableRoute(from, to, hint, options, prefer);
	}

	/**
	 * Could the language model take this pair now -- its copy able to run,
	 * not down, not a download the user declined this session? What decides
	 * whether a preferred language model comes ahead of the system translator.
	 */
	private async llmTakes(from: string | null, to: string, hint: string | null): Promise<boolean> {
		const capability = await this.capabilities();

		if (this.disposed || capability.tier === "none") {
			return false;
		}

		await this.cacheOrDeadline();

		if (this.disposed) {
			return false;
		}

		const declined = !!this.consent?.anyDeclined;
		const route = explainRoute(this.table, this.options.catalog, {
			...routeInput(
				capability,
				this.settings.switches,
				this.settings.devices,
				{from, to, hint},
				this.down
			),
			llmCpuAfterGpu: this.cpuFallback === "yes",
			prefer: "llm",
			refuse: declined
				? (ref: ModelRef, device: Device) => this.needsConsent(ref, device)
				: undefined,
		}).route;

		return route?.candidate === "llm";
	}

	/** `resolve`'s walk of the route table, after the system translator. */
	private async tableRoute(
		from: string | null,
		to: string,
		hint: string | null,
		options: ResolveOptions,
		prefer: EnginePreference
	): Promise<RouteResolution> {
		const none: RouteResolution = {route: null, refused: null, refusedDevice: null};

		const capability = await this.capabilities();

		if (this.disposed) {
			return none;
		}

		if (capability.tier !== "none") {
			await this.cacheOrDeadline();

			if (this.disposed) {
				return none;
			}
		}

		const consent = this.consent;
		let cachedOnly = !!consent?.anyDeclined;

		const input = (refuse: boolean) => ({
			...routeInput(
				capability,
				this.settings.switches,
				this.settings.devices,
				{from, to, hint},
				this.down
			),
			llmCpuAfterGpu: this.cpuFallback === "yes",
			prefer,
			// Per copy: one device's download, or its yes, says nothing of
			// the other's.
			cached: (ref: ModelRef, device: Device) =>
				this.views.get(copyKey(ref, device))?.cached === true,
			refuse: refuse
				? (ref: ModelRef, device: Device) => this.needsConsent(ref, device)
				: undefined,
		});

		for (;;) {
			// The GPU fallback question is open: what it answers decides where
			// the language model runs, and a download question raised
			// meanwhile would wait behind it. Checked on every pass: a
			// download question answered while it opened routes again here.
			while (this.cpuQuestion) {
				await this.cpuQuestion;
			}

			if (this.disposed) {
				return none;
			}

			const route = explainRoute(this.table, this.options.catalog, input(cachedOnly)).route;

			if (!route) {
				// What the request was left without: the route it would have
				// taken with the download allowed. Not the walk's own reason,
				// which may name a switch further down (NLLB-200 off) while
				// the model the user declined is what would have served.
				const refused = cachedOnly
					? explainRoute(this.table, this.options.catalog, input(false)).route
					: null;
				// Nothing declined: the route the table would take were nothing
				// down. One that is down is why there is none.
				const wouldBe = refused
					? null
					: explainRoute(this.table, this.options.catalog, {
							...input(false),
							down: new Set(),
					  }).route;
				const downKey: DownKey | null = wouldBe
					? `${wouldBe.candidate}@${wouldBe.device}`
					: null;

				return {
					route: null,
					refused: refused?.ref ?? null,
					refusedDevice: refused?.device ?? null,
					down:
						downKey && this.down.has(downKey)
							? {key: downKey, reason: this.downReasons.get(downKey) ?? null}
							: null,
				};
			}

			if (!consent || !this.needsConsent(route.ref, route.device)) {
				return {route, refused: null, refusedDevice: null};
			}

			// Not asked: this request takes only what needs no download, and
			// a later one that is not quiet still asks.
			if (options.quiet) {
				cachedOnly = true;
				continue;
			}

			const yes = await consent.ask(
				{...route.ref, id: this.consentId(route.ref, route.device)},
				route.device,
				() => this.needsConsent(route.ref, route.device),
				{from, to, hint}
			);

			if (this.disposed) {
				return none;
			}

			// Yes: route again, the model now agreed to (the selection or the
			// cache may have moved meanwhile). Not now: again, taking only
			// what needs no download.
			if (!yes) {
				cachedOnly = true;
			}
		}
	}

	/**
	 * The system translator's word on this pair: null where it cannot take
	 * it at all -- none here, switched off or down, no source, or a request
	 * in one language (a polish is the language model's alone, router.ts) --
	 * else whether its language pack is installed, downloadable or not
	 * offered for the pair. The route it gives runs outside the page, so its
	 * `device` is only what the route type asks for.
	 */
	private async appleStatus(
		from: string | null,
		to: string,
		hint: string | null
	): Promise<AppleStatus | null> {
		const apple = this.deps.apple;
		const source = from ?? hint;

		if (!apple || this.settings.system === false || this.down.has("apple@cpu")) {
			return null;
		}

		if (!source || source === to) {
			return null;
		}

		const status = await apple.status(source, to);
		// Asked again after the wait: the switch, or translation as a whole,
		// may have gone off since.
		const allowed = () => !this.disposed && this.settings.system !== false;

		return allowed() ? status : null;
	}

	/**
	 * Whether the download of `ref`'s copy for `device` needs the user's yes
	 * first: not on the device, not downloading already (a Settings download
	 * in flight is joined, not started), and never agreed to.
	 */
	private needsConsent(ref: ModelRef, device: Device): boolean {
		if (!this.consent) {
			return false;
		}

		const sizeBytes = ref.copies[device]?.sizeBytes ?? listedSize(ref);
		// A copy the user removed is asked for again whatever its size
		// (consent.ts `REMOVED_KEY`): reading never fetches it back quietly.
		const removed = this.consent.removed(this.consentId(ref, device));

		if (
			!removed &&
			sizeBytes > 0 &&
			sizeBytes <= QUIET_DOWNLOAD_BYTES &&
			!this.deps.metered?.()
		) {
			return false;
		}

		// A pair that shares its repo is covered by the repo's download:
		// another pair's copy on the device, downloading, or agreed to.
		return [ref, ...this.sharers(ref, device)].every((each) => {
			const view = this.views.get(copyKey(each, device));

			return (
				!view?.cached &&
				view?.status !== "downloading" &&
				!this.consent?.granted(this.consentId(each, device))
			);
		});
	}

	/**
	 * A line's Download (TranslationLine.vue), the yes to the copy its
	 * failure named (consent.ts `needsDownloadError`): every copy of the
	 * model when it named none.
	 */
	allowDownload(id: string, device?: Device): void {
		const ref = catalogModels(this.options.catalog).find((model) => model.id === id);

		if (!ref) {
			return;
		}

		for (const copy of device ? [device] : copyDevices(ref)) {
			this.consent?.grant(this.consentId(ref, copy));
		}
	}

	/**
	 * A Retry on a line, an explicit act: the session's "not now" is over,
	 * and the next route that needs a download asks again.
	 */
	forgetDeclines(): void {
		this.consent?.forgetDeclines();
	}

	/**
	 * A counter that moves on every progress event of a load a translation
	 * is waiting for. The reading queue and the composer re-arm a request
	 * deadline that runs out while it is still moving (outgoing.ts
	 * `armDeadline`): the router sends a request to the best class whether
	 * its model is downloaded or not, and a request waiting for a 620 MB
	 * download must not time out while the download progresses. A download
	 * started from Settings does not move it on its own (a translation that
	 * joins that download does, through its own progress callback: client.ts
	 * hands every joined load the same events), so a request stuck on an
	 * engine is kept alive at most as long as another request's download.
	 */
	loadTicks(): number {
		// The GPU fallback question is open: a request waiting on the answer
		// must not time out meanwhile, so the counter moves on every read.
		if (this.cpuQuestion) {
			this.ticks++;
		}

		return this.ticks;
	}

	/**
	 * Whether the language model's GPU copy stopping is the moment to ask
	 * about the CPU: the hook is wired, the question has not been answered
	 * "not now" (or yes) this session, the device choice is Auto, and the
	 * CPU copy can run here and is not down itself.
	 */
	private cpuFallbackDue(ref: ModelRef): boolean {
		return (
			!!this.deps.askCpuFallback &&
			this.cpuFallback === "unasked" &&
			ref.family === "llm" &&
			choiceFor(ref, this.settings.devices) === "auto" &&
			!!this.probed &&
			modelBlock(ref, "cpu", this.probed, this.settings.switches) === null &&
			!this.down.has(`${candidateOf(ref)}@cpu`)
		);
	}

	/**
	 * After the language model's GPU copy was marked down: true when the
	 * request may carry on on the CPU. Asks once; a failure while the
	 * question is open waits on the same one, and one after the answer
	 * takes it.
	 */
	private carryOnOnCpu(ref: ModelRef, error: string): Promise<boolean> {
		// Switched off meanwhile (translate/switch.ts): nothing carries on,
		// and nobody is asked.
		if (this.disposed) {
			return Promise.resolve(false);
		}

		if (!this.cpuQuestion) {
			// The CPU copy is already on the device: under Auto the router
			// takes it once the GPU copy is down (router.ts `walkDevices`),
			// so there is nothing to ask. The full-screen question over a
			// copy the user had downloaded read as the app ignoring it.
			// Recorded as a "this time" yes, unasked, so the carried-over
			// request keeps the CPU's deadline bookkeeping (`fellBack`, the
			// answer's fresh period) and Auto takes the CPU after the GPU for
			// the session, as after a yes. No consent is granted: the copy
			// is already there.
			if (this.cpuFallbackDue(ref) && this.views.get(copyKey(ref, "cpu"))?.cached === true) {
				this.ticks++;
				this.cpuAnswers++;
				this.cpuAnsweredAt = Date.now();
				this.cpuFallback = "yes";

				return Promise.resolve(true);
			}

			if (!this.cpuFallbackDue(ref)) {
				return Promise.resolve(this.cpuFallback === "yes");
			}

			const deps = this.deps;
			const info: CpuFallbackInfo = {
				cached: this.views.get(copyKey(ref, "cpu"))?.cached === true,
				sizeBytes: ref.copies.cpu?.sizeBytes ?? 0,
				reason: parseGpuLost(error)?.reason ?? null,
			};

			this.cpuQuestion = Promise.resolve()
				.then(() => deps.askCpuFallback!(ref, info))
				.catch((): CpuFallbackAnswer => "no")
				.then((answer) => {
					this.cpuQuestion = null;
					this.answerCpuFallback(ref, answer);

					return answer;
				});
		}

		return this.cpuQuestion.then((answer) => answer !== "no");
	}

	/**
	 * Keeps the deadline counter moving for an attempt on the CPU whose
	 * deadline may be the GPU's, until its first chunk (`started`): a tick
	 * about every half of the GPU's deadline, and the last one at
	 * `since + CPU_REQUEST_TIMEOUT_MS - 2 x REQUEST_TIMEOUT_MS -
	 * KEEP_ALIVE_SLACK_MS`, so every deadline check up to about four minutes
	 * after `since` sees a fresh tick and none lets it live past
	 * CPU_REQUEST_TIMEOUT_MS (a deadline re-armed by a tick runs out at most
	 * two of its periods later). `since` is the answer for the request that
	 * was carried over, the attempt's start for a later one, and moves to
	 * the attempt's last load progress when a download runs after it (a
	 * download moves the counter itself, and the cold start comes after it).
	 */
	private keepAlive(started: () => boolean, from: number): {progressed(): void; stop(): void} {
		const period = REQUEST_TIMEOUT_MS / 2;
		let since = from;
		let handle: unknown = null;
		// The latest a tick may land: two of the GPU deadline's periods short of the CPU's.
		const latest = () => since + CPU_REQUEST_TIMEOUT_MS - 2 * REQUEST_TIMEOUT_MS;

		const schedule = () => {
			// The last tick is aimed a little before the latest, since a
			// timer fires late; between, every half period.
			const aim = latest() - KEEP_ALIVE_SLACK_MS - Date.now();

			handle = this.deps.setTimeout(
				() => {
					handle = null;

					if (started()) {
						return;
					}

					if (Date.now() <= latest()) {
						this.ticks++;
					}

					schedule();
				},
				aim > 0 ? Math.min(period, aim) : period
			);
		};

		schedule();

		return {
			progressed() {
				since = Math.max(since, Date.now());
			},
			stop: () => {
				if (handle !== null) {
					this.deps.clearTimeout(handle);
					handle = null;
				}
			},
		};
	}

	private answerCpuFallback(ref: ModelRef, answer: CpuFallbackAnswer): void {
		// The deadlines that waited on the question get a fresh period.
		this.ticks++;
		this.cpuAnswers++;
		this.cpuAnsweredAt = Date.now();

		if (answer === "no") {
			this.cpuFallback = "declined";
			return;
		}

		this.cpuFallback = "yes";
		// The question named the download: either yes is its consent.
		this.consent?.grant(this.consentId(ref, "cpu"));

		if (answer === "always") {
			this.setSettings({
				...this.settings,
				devices: {...this.settings.devices, llm: "cpu"},
			});
			this.deps.saveLlmDevice?.("cpu");
		}
	}

	/**
	 * Tries the candidates in route order; a candidate that fails is down for
	 * the session. A model that is not downloaded is downloaded here, its
	 * progress on the model views; one that fails to download is down, and
	 * the next class takes the request with the reason kept for the error.
	 */
	async *translate(
		request: Omit<TranslateRequest, "id" | "model">,
		signal?: AbortSignal
	): AsyncIterable<TranslateChunk> {
		if (signal?.aborted) {
			return;
		}

		this.inFlight++;
		this.clearIdle();

		let attemptedView: ModelView | null = null;
		let completed = false;
		// "<model id>: <reason>" of the last candidate whose model would not
		// load in this call. Every candidate failing that way is still
		// TRANSLATION_UNAVAILABLE to the caller, but a bare "no translation
		// engine can take this request" is what a broken CPU tier looked like
		// for a whole live test: the reason has to travel with it.
		let lastLoadError: string | null = null;
		// One listener for the whole call, whichever candidate is currently
		// running: a candidate that fails to load falls through to the next,
		// which would otherwise register another listener on the caller's
		// signal every time, each closing over an id already abandoned.
		let currentId = 0;
		const hint = request.hint ?? request.context.sourceHint ?? null;
		// The fallback question answered during this call: an attempt on the
		// CPU after it was carried over, its deadline armed for the GPU.
		const answersAtStart = this.cpuAnswers;
		// The language model's GPU copy failed earlier in this call, and the
		// walk went on to its CPU copy: the caller armed the deadline for
		// the GPU, whatever the fallback question says (a GPU download cut
		// short asks nothing, and a downloaded CPU copy then takes over).
		let leftGpu = false;
		// A teardown (pagehide, unload all) while the route was still being
		// resolved -- the first route asks the worker what is downloaded --
		// ends this call like one during the translation itself, rather than
		// creating a new worker to carry on.
		const startGeneration = this.generation;

		const onAbort = () => {
			if (currentId) {
				this.worker?.client.cancel(currentId);
			}
		};

		// Not `{once: true}`: the listener has to survive every candidate this
		// call tries, and an abort before the request has an id is re-read
		// after each await below rather than fired and forgotten.
		signal?.addEventListener("abort", onAbort);

		// Every await before the request is posted is a wait the caller may
		// abort: the route (whose first call asks the worker what is
		// downloaded), a GPU model switch settling, another model's work
		// finishing. Without this the queue had already given the line up
		// while the request went to the worker, model download and all.
		const checkAborted = () => {
			if (signal?.aborted) {
				throw new Error(ABORTED);
			}
		};

		try {
			for (;;) {
				const {route, refused, refusedDevice, applePack, down} = await this.resolve(
					request.from,
					request.to,
					hint,
					{quiet: request.purpose === "read"}
				);

				// After the teardown check: a worker torn down while the route
				// resolved is the truer report of the two.
				if (this.generation !== startGeneration) {
					throw new Error(WORKER_DISPOSED);
				}

				checkAborted();

				// "Not now" to the download this request needed: the reason
				// names the model and its size (helpers/translateErrors.ts).
				// Apple's pack would take it, ahead of the download any model
				// of ours needs: the line offers the pack (TranslationLine.vue).
				if (!route && applePack) {
					throw new Error(applePackError((request.from ?? hint) as string, request.to));
				}

				if (!route && refused) {
					throw new Error(needsDownloadError(refused, refusedDevice ?? undefined));
				}

				// Down for the session, and not by this call (whose own load
				// error is the truer report): say so, with the reason it went.
				if (!route && down && !lastLoadError) {
					throw new Error(
						down.reason ? `${TRANSLATION_DOWN}: ${down.reason}` : TRANSLATION_DOWN
					);
				}

				if (!route) {
					throw new Error(
						lastLoadError
							? `${TRANSLATION_UNAVAILABLE}: ${lastLoadError}`
							: TRANSLATION_UNAVAILABLE
					);
				}

				if (route.ref.engine === "apple") {
					const id = this.nextId++;
					// appleRoute only answers with a source.
					const from = (request.from ?? hint) as string;
					let text: string;

					try {
						text = await (this.deps.apple as AppleTranslator).translate(
							request.text,
							from,
							request.to
						);
					} catch (e) {
						// A pack deleted since the status was asked has already
						// been forgotten (engines/apple.ts) and routes elsewhere
						// now; anything else takes the engine out for the
						// session, like any candidate that fails.
						const error = e instanceof AppleError ? e : null;

						if (error?.code !== "notInstalled") {
							this.down.add("apple@cpu");
						}

						lastLoadError = `${APPLE_REF.id}: ${
							e instanceof Error ? e.message : String(e)
						}`;
						checkAborted();
						continue;
					}

					// A system translation cannot be cancelled: an abort drops it.
					if (signal?.aborted) {
						return;
					}

					completed = true;
					yield {id, text, done: true, model: APPLE_REF.id};

					return;
				}

				// A GPU model switch is settling: the old model's requests
				// are still generating, and loading the new one would tear
				// their engine down. Wait, then route again, since the
				// selection may have moved on meanwhile.
				if (route.ref.engine === "llm" && this.llmSwitch) {
					await this.llmSwitch;
					checkAborted();
					continue;
				}

				// Another GPU model's work is running — a Settings download of the
				// unselected model, say: loading this one now would tear that
				// load down. Wait for it, then route again.
				if (route.ref.engine === "llm" && this.otherLlmWork(route.ref.id)) {
					const waitingFor = route.ref.id;

					await this.whenLlm(() => !this.otherLlmWork(waitingFor));
					checkAborted();
					continue;
				}

				// A batch made for the GPU model that now routes elsewhere (the
				// model switched off, or down after a failed load): say so
				// before posting, rather than loading a seq2seq model only to
				// have it refuse. The caller sends the lines one at a time.
				if (request.lines && route.ref.engine !== "llm") {
					throw new TranslateError(BATCH_REFUSED, "request");
				}

				// Nor does the language model on the CPU take a batch larger than
				// its own (queue.ts `CPU_BATCH_MAX_LINES`): one made for the GPU
				// before its copy stopped and the user chose the CPU.
				if (
					request.lines &&
					route.device === "cpu" &&
					request.lines.length > CPU_BATCH_MAX_LINES
				) {
					throw new TranslateError(BATCH_REFUSED, "request");
				}

				// On a phone the other engine goes first (`makeRoom`); then
				// route again, since the wait may have moved things.
				const room = this.makeRoom(route.ref.engine);

				if (room) {
					await room;
					checkAborted();
					continue;
				}

				const client = this.client();

				if (route.ref.engine === "seq2seq") {
					this.cpuHeapUsed = true;
				}

				const gen = this.generation;
				const id = this.nextId++;
				// A seq2seq model has no prompt to detect a source in: it takes
				// the hint as its source. The LLM keeps `from: null`.
				const from = request.from ?? (route.ref.engine === "seq2seq" ? hint : null);
				const {token: _callerToken, ...asked} = request;
				const req: TranslateRequest = {
					...asked,
					from,
					id,
					model: route.ref.id,
					device: route.device,
					...(route.ref.token && {token: route.ref.token}),
				};
				const view = this.view(route.ref, route.device);
				let yielded = false;

				attemptedView = view;
				currentId = id;

				const llmId = route.ref.engine === "llm" ? route.ref.id : null;
				// Whether the language model is loaded on the CPU and has
				// answered there: read before this attempt counts the slot as
				// loaded. A slot unloaded since is cold, whatever it said.
				const cpuLlmLoaded =
					this.loadedEngines.has("llm") && this.engineDevice.llm === "cpu";

				if (!cpuLlmLoaded) {
					this.cpuLlmWarm = false;
				}

				const cpuColdStart = !(cpuLlmLoaded && this.cpuLlmWarm);

				this.engineStarted(route.ref, route.device);

				if (llmId) {
					this.llmStarted(llmId);
				}

				const llmSeq = this.llmStartSeq;
				// The language model's GPU copy stopped in this attempt: the
				// fallback question comes after the attempt's bookkeeping.
				let stopped: string | null = null;
				// The language model on the CPU under the fallback's yes: its
				// caller may have armed the deadline for the GPU (two minutes,
				// where a cold CPU start takes about three) -- the request that
				// was carried over, or a reading line routed to the GPU before
				// the answer and run after it. Every chunk moves the counter;
				// until the first one, an attempt carried over or starting the
				// model cold is kept alive (`keepAlive`).
				const fellBack =
					llmId !== null &&
					route.device === "cpu" &&
					(this.cpuFallback === "yes" || leftGpu);
				const carriedOver = fellBack && this.cpuAnswers !== answersAtStart;
				const alive =
					fellBack && (carriedOver || cpuColdStart || leftGpu)
						? this.keepAlive(
								() => yielded,
								carriedOver ? this.cpuAnsweredAt : Date.now()
						  )
						: null;

				try {
					for await (const chunk of client.translate(
						req,
						route.ref,
						(progress: LoadProgress) => {
							this.ticks++;
							alive?.progressed();
							view.status = "downloading";
							view.fraction = progress.fraction;
							this.publish();
						}
					)) {
						yielded = true;

						if (llmId !== null && route.device === "cpu") {
							this.cpuLlmWarm = true;
						}

						if (fellBack) {
							this.ticks++;
						}

						yield {...chunk, model: route.ref.id};
					}

					// A cancel ends the stream normally (client.ts closes it at
					// once, without waiting for the engine), so arriving here is
					// no proof the model did: leave the view to the `finally`,
					// which puts a half-downloaded one back to idle.
					if (signal?.aborted) {
						return;
					}

					if (view.status === "downloading") {
						view.status = "ready";
						view.fraction = 1;
						view.cached = true;
						this.shareCached(route.ref, route.device, true);
						this.publish();
					}

					completed = true;

					return;
				} catch (e) {
					if (this.generation !== gen) {
						throw e;
					}

					// The browser said the GPU was lost, whenever it happened:
					// loading, before the first chunk or in the middle of the
					// stream (WebLLM reports one under generation as the
					// request failing, not the load). The next page load keeps
					// the models off it (`ServiceDeps.gpuMemory`); this one has
					// the down mark and the question below.
					if (
						route.device === "gpu" &&
						parseGpuLost(e instanceof Error ? e.message : String(e)) !== null
					) {
						this.deps.gpuMemory?.remember();
					}

					if (yielded) {
						throw e;
					}

					// Only the model failing takes the candidate out of the
					// session: a request this model cannot serve (an unknown
					// pair, a batch a seq2seq engine will not take) is the
					// caller's to see, and the next candidate would refuse it
					// the same way.
					if (!(e instanceof TranslateError) || e.cause !== "load") {
						throw e;
					}

					// The same record `download()` keeps, so Settings' model row
					// says why this one is out and the caller's error carries
					// the reason of the last candidate that would not load.
					const message = e instanceof Error ? e.message : String(e);

					view.status = "failed";
					view.error = message;
					this.publish();

					lastLoadError = `${route.ref.id}: ${message}`;

					// A GPU model that was switched away from while it loaded
					// is no longer what the candidate runs: its failure does
					// not take the new model down with it. Nor does a load that
					// another GPU model's load may have torn down.
					if (
						!llmId ||
						(llmId === this.options.catalog.llm.id &&
							!this.otherLlmStartedSince(llmId, llmSeq))
					) {
						this.down.add(`${route.candidate}@${route.device}`);
						this.downReasons.set(`${route.candidate}@${route.device}`, lastLoadError);

						if (llmId && route.device === "gpu") {
							leftGpu = true;
						}

						// The GPU ran it and stopped: the copy was on the device
						// (or its download had finished), or the browser said
						// the GPU was lost. A download that broke off short of
						// done -- the network, the quota, the cache -- is not
						// the GPU stopping, and asks nothing.
						if (
							llmId &&
							route.device === "gpu" &&
							(view.cached || view.fraction >= 1 || parseGpuLost(message) !== null)
						) {
							stopped = message;
						}
					}
				} finally {
					alive?.stop();

					if (llmId) {
						this.llmEnded(llmId);
					}

					this.engineEnded(route.ref.engine);
				}

				// Asked with nothing held: the dialog may stay open a while. A
				// yes routes the same request again, now to the CPU; a no
				// routes it as before. The loop's own checks see a teardown
				// or an abort meanwhile.
				if (stopped !== null) {
					await this.carryOnOnCpu(route.ref, stopped);
				}
			}
		} finally {
			signal?.removeEventListener("abort", onAbort);

			if (attemptedView && attemptedView.status === "downloading" && !completed) {
				attemptedView.status = "idle";
				attemptedView.fraction = 0;
				this.publish();
			}

			this.inFlight--;
			this.scheduleIdle();
		}
	}

	async models(): Promise<ModelView[]> {
		if (!this.options.enabled) {
			return [];
		}

		this.inFlight++;
		this.clearIdle();
		this.modelsAsked = true;

		try {
			const states = await this.client().models();

			// A fresh worker answered after one that never started (the deploy
			// finished, the page came back online): what Settings says about
			// the dead one is over. Null clears it.
			if (this.deadReported) {
				this.deadReported = false;
				this.reportWorkerError(null);
			}

			for (const state of states) {
				const view = this.views.get(copyKey(state.ref, state.device));

				if (view) {
					applyCached(view, state.cached);
				}
			}

			this.publish();

			return this.snapshot();
		} finally {
			this.inFlight--;
			this.scheduleIdle();
		}
	}

	/**
	 * The cache question, waited for at most CACHE_WAIT_MS: a worker that
	 * started but never answers would otherwise hold every route -- the
	 * reading lines and the composer's strip before its own deadline is
	 * armed -- for good. Past it the route counts every model as absent, and
	 * the request's own deadline is what fails it.
	 */
	private async cacheOrDeadline(): Promise<void> {
		let handle: unknown = null;
		const deadline = new Promise<void>((resolve) => {
			handle = this.deps.setTimeout(resolve, CACHE_WAIT_MS);
		});

		try {
			await Promise.race([this.primeCache(), deadline]);
		} finally {
			this.deps.clearTimeout(handle);
		}
	}

	private primeCache(): Promise<void> {
		if (!this.cacheKnown) {
			this.cacheKnown = this.models().then(
				() => undefined,
				(e: unknown) => {
					// Torn down mid-question: ask again next time. Any other
					// failure is left alone, and every model counts as absent.
					if (e instanceof Error && e.message === WORKER_DISPOSED) {
						this.cacheKnown = null;
					}
				}
			);
		}

		return this.cacheKnown;
	}

	/** The listener is called at once with what the rows look like now. */
	onModels(listener: (views: ModelView[]) => void): () => void {
		this.listeners.add(listener);
		listener(this.snapshot());

		return () => this.listeners.delete(listener);
	}

	/**
	 * Errors the worker reports for itself: a configure that threw, a
	 * handler that did, a worker that never started. Null: the last of
	 * those is over (a fresh worker answered).
	 */
	onWorkerError(listener: (message: string | null) => void): () => void {
		this.workerErrorListeners.add(listener);

		return () => this.workerErrorListeners.delete(listener);
	}

	/** Settings' Download of `ref`'s copy for `device`. */
	async download(ref: ModelRef, device: Device): Promise<void> {
		// The system translator's packs are the system's: downloaded from
		// its own sheet (engines/apple.ts `prepare`), never by the worker.
		if (ref.engine === "apple") {
			throw new Error(APPLE_NOT_A_DOWNLOAD);
		}

		const view = this.view(ref, device);

		// Settings' Download, which shows the size: the user's yes.
		this.consent?.grant(this.consentId(ref, device));
		this.downloadedHere.add(copyKey(ref, device));

		view.status = "downloading";
		view.fraction = 0;
		view.error = null;
		this.publish();
		this.inFlight++;
		this.clearIdle();

		const startGeneration = this.generation;
		let llmClaimed = false;
		let engineClaimed = false;

		try {
			// On a phone the other engine goes first (`makeRoom`), waited
			// out before this download claims its own engine — the last
			// check and the claim with no await between them. Whether this
			// is a phone is the probe's to say (it has usually answered by
			// the time Settings offers a Download).
			await this.capabilities();

			if (this.generation !== startGeneration) {
				throw new Error(WORKER_DISPOSED);
			}

			for (let wait = this.makeRoom(ref.engine); wait; wait = this.makeRoom(ref.engine)) {
				await wait;

				if (this.generation !== startGeneration) {
					throw new Error(WORKER_DISPOSED);
				}
			}

			this.engineStarted(ref, device);
			engineClaimed = true;

			if (ref.engine === "llm") {
				// WebLLM holds one model: loading this one while a request or a
				// download runs on another would end that work. Wait until none
				// does, then claim this download as work on its model at once,
				// so a request for another model waits for it in turn.
				for (;;) {
					if (this.llmSwitch) {
						await this.llmSwitch;
						continue;
					}

					if (this.otherLlmWork(ref.id)) {
						await this.whenLlm(() => !this.otherLlmWork(ref.id));
						continue;
					}

					break;
				}

				// Torn down (a page hide) while it waited: start no new worker.
				if (this.generation !== startGeneration) {
					throw new Error(WORKER_DISPOSED);
				}

				this.llmStarted(ref.id);
				llmClaimed = true;
			}

			const client = this.client();

			if (ref.engine === "seq2seq") {
				this.cpuHeapUsed = true;
			}

			await client.load(ref, device, (progress: LoadProgress) => {
				// On a phone a request for the other engine waits for this
				// download (`makeRoom`): its deadline is kept alive while the
				// download moves, as a request's own download keeps it.
				if (this.oneEngineAtATime()) {
					this.ticks++;
				}

				view.fraction = progress.fraction;
				this.publish();
			});
			view.status = "ready";
			view.fraction = 1;
			view.cached = true;
			// This copy loads again: whatever took it out of the session (a
			// download that failed, a device that was lost) is over. The
			// other device's copy keeps its own mark.
			this.forgetDown(candidateOf(ref), device);
			this.shareCached(ref, device, true);
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);

			if (message === WORKER_DISPOSED) {
				view.status = "idle";
				view.fraction = 0;
				view.error = null;
			} else {
				view.status = "failed";
				view.error = message;
			}

			throw e;
		} finally {
			if (llmClaimed) {
				this.llmEnded(ref.id);
			}

			if (engineClaimed) {
				this.engineEnded(ref.engine);
			}

			this.inFlight--;
			this.scheduleIdle();
			this.publish();
		}
	}

	/**
	 * Settings' Remove of `ref`'s copy for `device`: unloaded first when that
	 * copy is the one in memory, then its files deleted. The other device's
	 * copy -- its files, and the model in memory when it runs there -- is
	 * left alone.
	 */
	/**
	 * `still`, when given, is asked once the copy is free to delete, after
	 * the waits: false leaves it (the automatic removal of `removeCovered`).
	 */
	async remove(ref: ModelRef, device: Device, still?: () => Promise<boolean>): Promise<void> {
		// The system translator's packs are the system's: downloaded from
		// its own sheet (engines/apple.ts `prepare`), never by the worker.
		if (ref.engine === "apple") {
			throw new Error(APPLE_NOT_A_DOWNLOAD);
		}

		const view = this.view(ref, device);

		this.inFlight++;
		this.clearIdle();

		try {
			if (ref.engine === "llm") {
				await this.releaseLlmForDelete(ref.id, device);
			} else {
				await this.releaseEngineForDelete(ref.engine, device);
			}

			if (still && !(await still())) {
				return;
			}

			await this.client().deleteModel(ref, device);

			// Deleted on purpose: downloading this copy again is a new
			// question; the other copy's yes is its own. The worker deletes
			// every build of the language model's GPU copy, so every build's
			// yes goes.
			this.consent?.revoke(this.consentId(ref, device));

			if (ref.engine === "llm" && device === "gpu") {
				this.consent?.revoke(ref.id);

				if (ref.smallBuffer) {
					this.consent?.revoke(ref.smallBuffer.id);
				}
			}

			view.cached = false;
			view.status = "idle";
			view.fraction = 0;
			view.error = null;

			for (const other of this.sharers(ref, device)) {
				this.consent?.revoke(this.consentId(other, device));
			}

			this.shareCached(ref, device, false);
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);

			if (message === WORKER_DISPOSED) {
				view.error = null;
			} else {
				view.status = "failed";
				view.error = message;
			}

			throw e;
		} finally {
			this.inFlight--;
			this.scheduleIdle();
			this.publish();
		}
	}

	/** Once a page load, a while after its start. */
	private sweepCoveredSoon(): void {
		this.coveredTimer = this.deps.setTimeout(() => {
			this.coveredTimer = null;

			// What could not be deleted waits for the next page load.
			if (this.settings.system !== false && this.settings.prefer !== "llm") {
				void this.removeCovered().catch(() => undefined);
			}
		}, COVERED_SWEEP_MS);
	}

	/**
	 * Delete the downloaded OPUS-MT pairs the system translator covers:
	 * `resolve` takes it ahead of them wherever its pack is installed, so
	 * their files serve no route. A repo several pairs read goes only when
	 * every one is covered. Gone as if the user had removed it (`remove`): one
	 * line the system translator fails takes it out for the session, and the
	 * table would otherwise fetch every pair back unasked, for the next page
	 * load to delete again. With the language model preferred they stay: it
	 * goes ahead of the system translator, and falls back on the table they
	 * are in. NLLB-200 and the language model serve far more than one pair
	 * and are the user's to remove.
	 */
	private async removeCovered(): Promise<void> {
		// A pack the user deleted in the system's settings since it was
		// last asked about is no longer kept as installed.
		this.deps.apple?.forget();
		await this.models();

		for (const ref of Object.values(this.options.catalog.opus)) {
			for (const device of copyDevices(ref)) {
				const view = this.view(ref, device);
				// Downloaded in Settings on this page load: the user wants it.
				const wanted = () =>
					view.status === "downloading" || this.downloadedHere.has(copyKey(ref, device));

				// Asked again after the wait: removing a sharer marks this one gone.
				if (view.cached && !wanted() && (await this.covered(ref, device)) && view.cached) {
					// And once more when the delete is ready, after the waits.
					await this.remove(
						ref,
						device,
						async () => !wanted() && this.covered(ref, device)
					);
				}
			}
		}
	}

	/**
	 * Whether the system translator takes every pair `ref`'s copy for
	 * `device` serves, now, and no route names it for another pair.
	 */
	private async covered(ref: ModelRef, device: Device): Promise<boolean> {
		const users = [ref, ...this.sharers(ref, device)];
		const candidates = new Set(users.map(candidateOf));

		for (const [to, froms] of Object.entries(this.table)) {
			for (const [from, entry] of Object.entries(froms)) {
				const named = classesOf(entry)
					.flat()
					.some((candidate) => candidates.has(candidate));
				const own = users.some(({pair}) => pair?.[0] === from && pair[1] === to);

				if (named && !own) {
					return false;
				}
			}
		}

		for (const {pair} of users) {
			if (!pair || (await this.appleStatus(pair[0], pair[1], null)) !== "installed") {
				return false;
			}
		}

		// The settings may have changed while the system translator answered.
		return this.settings.system !== false && this.settings.prefer !== "llm";
	}

	/**
	 * Before a language model's copy is deleted: once no request or download
	 * runs on the model, unload the slot only if it holds that model on that
	 * copy's device. Deleting the unselected model, or the copy of the other
	 * device, never touches the model another request is using, and the
	 * slot's idle clock is left to that work.
	 */
	private async releaseLlmForDelete(id: string, device: Device): Promise<void> {
		if (this.llmSwitch) {
			await this.llmSwitch;
		}

		await this.whenLlm(() => !this.llmRunning.get(id));

		if (this.engineDevice.llm !== device) {
			return;
		}

		const client = this.client();
		const status = await client.status();

		// Work on it started again while the worker answered: it is in use.
		if (
			!status.llm.models.includes(id) ||
			this.llmRunning.get(id) ||
			this.engineDevice.llm !== device
		) {
			return;
		}

		await client.unload("llm");
		this.loadedEngines.delete("llm");
	}

	/**
	 * Before a seq2seq copy's files are deleted: the slot holds every seq2seq
	 * model of its device at once, so it is unloaded when it is on that
	 * copy's device — but not out from under a request still generating on
	 * it, the way the language model's path waits in `releaseLlmForDelete`.
	 * `engineRunning` counts downloads too, so a delete also waits behind
	 * another seq2seq download, exactly as that path does. Only the unload
	 * waits: the files go either way. A slot on the other device holds none
	 * of this copy and stays.
	 *
	 * Not `async`: with nothing running the unload is posted in the caller's
	 * own tick, so a teardown in that same tick rejects it as a disposal
	 * rather than leaving it posted to a worker that will never answer.
	 */
	private releaseEngineForDelete(engine: WorkerEngineName, device: Device): Promise<void> {
		const onDevice = () =>
			this.engineDevice[engine] === null || this.engineDevice[engine] === device;

		if (this.engineRunning[engine] === 0) {
			return onDevice() ? this.unloadForDelete(engine) : Promise.resolve();
		}

		const worker = this.worker;

		return this.whenEngineIdle(engine).then(() => {
			// Work on it started again while we waited, or the worker went
			// with a teardown that unloaded everything anyway.
			if (
				this.engineRunning[engine] > 0 ||
				this.worker !== worker ||
				!this.worker ||
				!onDevice()
			) {
				return;
			}

			return this.unloadForDelete(engine);
		});
	}

	private unloadForDelete(engine: WorkerEngineName): Promise<void> {
		return this.client()
			.unload(engine)
			.then(() => {
				this.loadedEngines.delete(engine);
			});
	}

	/** Resolves once nothing runs on `engine`; at once when nothing does. */
	private whenEngineIdle(engine: WorkerEngineName): Promise<void> {
		if (this.engineRunning[engine] === 0) {
			return Promise.resolve();
		}

		return new Promise((resolve) => this.engineWaiters.push({engine, resolve}));
	}

	/** Drop every loaded model and the worker with them. */
	unloadAll(): Promise<void> {
		this.teardown();

		return Promise.resolve();
	}

	pagehide(): void {
		this.teardown();
	}

	dispose(): void {
		this.disposed = true;
		this.inUse = null;

		if (this.usageTimer !== null) {
			this.deps.clearTimeout(this.usageTimer);
			this.usageTimer = null;
		}

		if (this.coveredTimer !== null) {
			this.deps.clearTimeout(this.coveredTimer);
			this.coveredTimer = null;
		}

		this.teardown();
		this.listeners.clear();
		this.workerErrorListeners.clear();
	}

	private client(): TranslateClient {
		if (this.disposed || !this.options.enabled) {
			throw new Error(TRANSLATION_UNAVAILABLE);
		}

		if (!this.worker) {
			const worker = this.deps.createClient();

			this.worker = worker;
			this.cpuHeapUsed = false;
			worker.client.onWorkerError = (message: string) => this.reportWorkerError(message);
			worker.client.onDead = (detail: string) => this.workerDied(worker, detail);
			worker.client.configure(this.options.catalog, this.options.ortBase, this.gpuBudget());
		}

		return this.worker.client;
	}

	private reportWorkerError(message: string | null): void {
		for (const listener of this.workerErrorListeners) {
			listener(message);
		}
	}

	/**
	 * A worker that never started (client.ts `workerError`). What it was
	 * asked fails as unavailable -- a real failure, which the reading queue
	 * counts toward a pause, not the WORKER_DISPOSED it puts back and
	 * retries a second later, which against a script that will not load
	 * was a fresh worker every second -- and the worker is dropped without
	 * the teardown's generation step (nothing ran on it), so the next call
	 * asks for a fresh one: a deploy that finishes, or a page back online,
	 * is picked up without a reload. Settings says so too.
	 */
	private workerDied(worker: {client: TranslateClient; terminate(): void}, detail: string): void {
		if (this.worker !== worker) {
			return;
		}

		const message = detail ? `${TRANSLATION_UNAVAILABLE}: ${detail}` : TRANSLATION_UNAVAILABLE;

		this.worker = null;
		this.clearIdle();
		this.clearEngineTimer("llm");
		this.clearEngineTimer("seq2seq");
		this.loadedEngines.clear();
		worker.client.fail(new Error(message));
		worker.terminate();
		this.deadReported = true;
		this.reportWorkerError(message);
	}

	private teardown(): void {
		this.clearIdle();
		this.clearEngineTimer("llm");
		this.clearEngineTimer("seq2seq");
		this.loadedEngines.clear();
		this.generation++;

		if (this.worker) {
			this.worker.client.dispose();
			this.worker.terminate();
			this.worker = null;
		}
	}

	/**
	 * Nothing in flight any more. The models themselves go by their own
	 * engine's timer (`afterEngineIdle`); a worker holding none (Settings only
	 * asked what is downloaded) goes after the longer wait. And translation
	 * may no longer be in use at all.
	 */
	private scheduleIdle(): void {
		this.clearIdle();

		if (!this.worker || this.inFlight !== 0) {
			return;
		}

		this.usageChanged();

		if (this.loadedEngines.size === 0) {
			this.idleTimer = this.deps.setTimeout(() => {
				this.idleTimer = null;

				if (this.inFlight === 0 && this.loadedEngines.size === 0) {
					this.teardown();
				}
			}, CPU_IDLE_UNLOAD_MS);
		}
	}

	private engineStarted(ref: ModelRef, device: Device): void {
		const engine = ref.engine;

		// The system translator holds nothing in the page to unload.
		if (engine === "apple") {
			return;
		}

		this.engineDevice[engine] = device;

		if (engine === "seq2seq") {
			if (!this.loadedEngines.has("seq2seq")) {
				this.seq2seqFamilies.clear();
			}

			this.seq2seqFamilies.add(ref.family);
		}

		this.engineRunning[engine]++;
		// Counted as loaded from the first request on: unloading an engine
		// whose load then failed costs nothing, missing one costs its memory.
		this.loadedEngines.add(engine);
		this.clearEngineTimer(engine);
	}

	private engineEnded(engine: WorkerEngineName): void {
		this.engineRunning[engine] = Math.max(0, this.engineRunning[engine] - 1);

		if (this.engineRunning[engine] === 0) {
			const waiting = this.engineWaiters;

			this.engineWaiters = waiting.filter((w) => w.engine !== engine);

			for (const waiter of waiting) {
				if (waiter.engine === engine) {
					waiter.resolve();
				}
			}
		}

		this.afterEngineIdle(engine);
	}

	/**
	 * An engine with nothing running: unloaded at once when its tier is
	 * switched off, otherwise after its idle wait unless a request arrives
	 * first -- by the device its models are on, 3 minutes on the GPU and 5 on
	 * the CPU.
	 */
	private afterEngineIdle(engine: WorkerEngineName): void {
		if (this.engineRunning[engine] > 0 || !this.loadedEngines.has(engine)) {
			return;
		}

		if (!this.engineAllowed(engine)) {
			this.unloadEngine(engine);
			return;
		}

		this.clearEngineTimer(engine);
		this.engineTimers[engine] = this.deps.setTimeout(
			() => {
				this.engineTimers[engine] = null;

				if (this.engineRunning[engine] === 0) {
					this.unloadEngine(engine);
				}
			},
			(this.engineDevice[engine] ?? (engine === "llm" ? "gpu" : "cpu")) === "gpu"
				? GPU_IDLE_UNLOAD_MS
				: CPU_IDLE_UNLOAD_MS
		);
	}

	/**
	 * Whether the user's switches still want what `engine` holds: the
	 * language model's switch, or for the seq2seq engine the switch of a
	 * family it has loaded (NLLB-200 needs no OPUS-MT switch, nor the other
	 * way round). The engine unloads whole, so it stays while any of its
	 * families is still on.
	 */
	private engineAllowed(engine: WorkerEngineName): boolean {
		const switches = this.settings.switches;

		if (engine === "llm") {
			return switches.llm;
		}

		if (this.seq2seqFamilies.size === 0) {
			return switches.opus || switches.nllb;
		}

		return [...this.seq2seqFamilies].some((family) => switches[family]);
	}

	/** The engine's models out of memory; the last engine going takes the worker. */
	private unloadEngine(engine: WorkerEngineName): void {
		this.clearEngineTimer(engine);

		const worker = this.worker;

		if (!worker || !this.loadedEngines.has(engine)) {
			return;
		}

		this.loadedEngines.delete(engine);

		if (this.loadedEngines.size === 0 && this.inFlight === 0) {
			this.teardown();
			return;
		}

		worker.client.unload(engine).catch(() => {
			// A worker torn down meanwhile unloaded it anyway.
		});
	}

	private clearEngineTimer(engine: WorkerEngineName): void {
		if (this.engineTimers[engine] !== null) {
			this.deps.clearTimeout(this.engineTimers[engine]);
			this.engineTimers[engine] = null;
		}
	}

	private clearIdle(): void {
		if (this.idleTimer !== null) {
			this.deps.clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
	}

	/**
	 * The other pairs whose copy for `device` is `ref`'s download: a deploy's
	 * repo that serves several pairs (models.ts `sharedPairId`).
	 */
	private sharers(ref: ModelRef, device: Device): ModelRef[] {
		const source = ref.copies[device]?.source;

		if (ref.engine !== "seq2seq" || !source) {
			return [];
		}

		// By the entry, not its id: both directions may name one bare repo.
		return catalogModels(this.options.catalog).filter(
			(other) =>
				other !== ref &&
				other.engine === "seq2seq" &&
				other.copies[device]?.source === source
		);
	}

	/**
	 * A shared download arrived or went: the pairs that read it say so too,
	 * as the worker's own answer would (`models`), and one that arrived
	 * lifts their down-marks as it lifts its own.
	 */
	private shareCached(ref: ModelRef, device: Device, cached: boolean): void {
		for (const other of this.sharers(ref, device)) {
			applyCached(this.view(other, device), cached);

			if (cached) {
				this.forgetDown(candidateOf(other), device);
			}
		}
	}

	private view(ref: ModelRef, device: Device): ModelView {
		const key = copyKey(ref, device);
		let view = this.views.get(key);

		if (!view) {
			view = {ref, device, cached: false, status: "idle", fraction: 0, error: null};
			this.views.set(key, view);
		}

		return view;
	}

	/** One row per copy, in catalog order, a model's GPU copy first. */
	private snapshot(): ModelView[] {
		return catalogModels(this.options.catalog).flatMap((ref) =>
			copyDevices(ref).map((device) => {
				const view: ModelView = this.views.get(copyKey(ref, device)) ?? {
					ref,
					device,
					cached: false,
					status: "idle",
					fraction: 0,
					error: null,
				};

				return {...view, downError: this.downErrorOf(ref, device)};
			})
		);
	}

	/**
	 * The load error that took this copy down, or null: `downReasons` is
	 * kept per candidate, and a candidate's key names whichever model ran it
	 * (the language model's GPU copy is either Qwen), so only the model the
	 * reason names gets it.
	 */
	private downErrorOf(ref: ModelRef, device: Device): string | null {
		const key: DownKey = `${candidateOf(ref)}@${device}`;
		const reason = this.down.has(key) ? this.downReasons.get(key) : undefined;
		const prefix = `${ref.id}: `;

		return reason?.startsWith(prefix) ? reason.slice(prefix.length) : null;
	}

	private publish(): void {
		const views = this.snapshot();

		for (const listener of this.listeners) {
			listener(views);
		}
	}
}
