import {expect} from "chai";
import sinon from "sinon";
import type {Capability} from "../../client/js/translate/capability";
import {
	BATCH_REFUSED,
	emptyContext,
	gpuLost,
	type Device,
	type ModelRef,
} from "../../client/js/translate/engine";
import {
	APPLE_REF,
	QWEN3_1_7B_ID,
	QWEN3_4B_ID,
	buildCatalog,
	type CacheApi,
	type DeviceChoices,
	type ModelCatalog,
} from "../../client/js/translate/models";
import {ABORTED, WRITE_TIMEOUT_MS, translateDraft} from "../../client/js/translate/outgoing";
import {createPortPair} from "../../client/js/translate/protocol";
import {mergeRoutes, type RouteTable} from "../../client/js/translate/router";
import {DEFAULT_ROUTES} from "../../client/js/translate/routes.default";
import {TranslateClient, WORKER_DISPOSED} from "../../client/js/translate/client";
import {
	CACHE_WAIT_MS,
	COVERED_SWEEP_MS,
	CPU_IDLE_UNLOAD_MS,
	GPU_IDLE_UNLOAD_MS,
	QUIET_DOWNLOAD_BYTES,
	TRANSLATION_DOWN,
	TRANSLATION_UNAVAILABLE,
	TranslateService,
	applePackError,
	downloadBytes,
	parseApplePack,
	loadNote,
	type CpuFallbackAnswer,
	type CpuFallbackInfo,
	type ModelView,
	type ServiceDeps,
} from "../../client/js/translate/service";
import {serveEngines} from "../../client/js/translate/worker";
import {
	CPU_REQUEST_TIMEOUT_MS,
	PAUSE_AFTER_FAILURES,
	REQUEST_TIMEOUT_MS,
	TranslateQueue,
	type QueueUpdate,
} from "../../client/js/translate/queue";
import {protect} from "../../client/js/translate/spans";
import {
	memoryConsent,
	needsDownloadError,
	parseNeedsDownload,
} from "../../client/js/translate/consent";
import {TranslationSwitch} from "../../client/js/translate/switch";
import {FakeEngine} from "./fakeEngine";
import {fakeBridge} from "./apple";
import {AppleTranslator} from "../../client/js/translate/engines/apple";

// sinon 15 and later fake queueMicrotask and process.nextTick as well, and the
// in-memory port pair (protocol.ts createPortPair) delivers through
// queueMicrotask: both stay real, as they were under the older sinon.
const fakeTimers = () => sinon.useFakeTimers({toNotFake: ["nextTick", "queueMicrotask"]});

const AUTO: DeviceChoices = {llm: "auto", opus: "auto", nllb: "auto"};

// OPUS-MT and NLLB-200 with their GPU copies (off in the shipped catalog,
// models.ts CatalogOptions `seq2seqGpu`), so the per-device logic is covered.
const catalog = buildCatalog({seq2seqGpu: true});

// The service's mechanics are tested on de-en through the language model, so
// the tests' table keeps that pair's LLM-first order; the shipped table puts
// the OPUS-MT pair first (routes.default.ts), which "the shipped table takes
// an OPUS-MT pair first" checks.
const ROUTES: RouteTable = Object.fromEntries(
	Object.entries(DEFAULT_ROUTES).map(([to, row]) => [to, {...row}])
);

// The pairs the mechanics tests run on, in their old order.
ROUTES.en.de = [["llm", "opus:de-en"], "nllb"];
ROUTES.en.fr = [["llm", "opus:fr-en"], "nllb"];
ROUTES.fr.en = [["llm", "opus:en-fr"], "nllb"];
ROUTES.en.es = ["llm", "opus:es-en", "nllb"];

/**
 * A service whose workers never answer: `dies` fires each one's `error`
 * (client.ts `workerError`) as a script that will not load does, shortly
 * after it is created; otherwise it is a worker that started and hangs.
 * Workers from `healthyFrom` on (counting from 0) are served and answer.
 */
function deadWorkerRig(dies: boolean, healthyFrom = Infinity) {
	const clock = fakeTimers();
	const created: {client: TranslateClient; terminated: boolean}[] = [];
	const errors: (string | null)[] = [];
	const service = new TranslateService(
		{
			createClient() {
				const [mainPort, workerPort] = createPortPair();
				const client = new TranslateClient(mainPort);
				const entry = {client, terminated: false};
				const healthy = created.length >= healthyFrom;

				created.push(entry);

				if (healthy) {
					serveEngines(
						workerPort,
						{
							llm: new FakeEngine("llm", (req) => [req.text]),
							seq2seq: new FakeEngine("seq2seq", (req) => [req.text]),
						},
						{
							cache: {
								has: () => Promise.resolve(false),
								delete: () => Promise.resolve(),
							},
							configure() {},
						}
					);
				} else if (dies) {
					setTimeout(() => client.workerError(""), 5);
				}

				return {
					client,
					terminate() {
						entry.terminated = true;
					},
				};
			},
			probe: () => Promise.resolve(capability("gpu")),
			setTimeout: (fn, ms) => setTimeout(fn, ms),
			clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
		},
		{
			catalog,
			selectedLlm: QWEN3_1_7B_ID,
			ortBase: "https://app.test/js/ort/",
			enabled: true,
			routesFor: () => ROUTES,
		},
		{switches: {llm: true, opus: true, nllb: true}, devices: AUTO}
	);

	service.onWorkerError((message) => errors.push(message));

	return {clock, service, created, errors};
}

function capability(tier: Capability["tier"]): Capability {
	return {
		tier,
		reasons: tier === "gpu" ? [] : ["NO_WEBGPU" as const],
		f16: tier === "gpu",
		// A desktop Chrome adapter: Chrome clamps the binding to ~2 GiB.
		maxBufferBytes: tier === "gpu" ? 2147483644 : 0,
		deviceMemoryGiB: 8,
		storageQuotaBytes: null,
		mobile: false,
	};
}

function rig(
	tier: Capability["tier"] = "gpu",
	enabled = true,
	routes: RouteTable = ROUTES,
	consent: Pick<
		ServiceDeps,
		| "askDownload"
		| "consent"
		| "askCpuFallback"
		| "saveLlmDevice"
		| "apple"
		| "metered"
		| "onApplePack"
	> = {},
	shape: {
		catalog?: ModelCatalog;
		maxBufferBytes?: number;
		/** Fields laid over the probe's answer (an iPhone, no Memory64). */
		capability?: Partial<Capability>;
		/** Null: no choice, resolved against the probe. */
		selectedLlm?: string | null;
	} = {}
) {
	const clock = fakeTimers();
	const workers: {terminated: boolean}[] = [];
	const cached = new Set<string>();
	let failDelete: Error | null = null;
	let failConfigure: Error | null = null;
	let hangDelete = false;
	let tidied: Promise<void> = Promise.resolve();
	let probes = 0;
	/** Every copy delete the worker was asked for, as `<id>@<device>`. */
	const deleted: string[] = [];
	// `cached` holds a plain id (every copy of the model is on the device)
	// or `<id>@<device>` (that copy alone).
	const cache: CacheApi = {
		has(ref, device) {
			// By download, as the real cache answers (seq2seqCache.ts): pairs
			// on one repo share it.
			const id = ref.engine === "seq2seq" ? ref.copies[device]?.source ?? ref.id : ref.id;

			return Promise.resolve(cached.has(id) || cached.has(`${id}@${device}`));
		},
		delete(ref, device) {
			deleted.push(`${ref.id}@${device}`);

			if (hangDelete) {
				return new Promise<void>(() => {});
			}

			if (failDelete) {
				const error = failDelete;

				failDelete = null;

				return Promise.reject(error);
			}

			if (cached.delete(ref.id)) {
				for (const other of ["gpu", "cpu"] as const) {
					if (other !== device && ref.copies[other]) {
						cached.add(`${ref.id}@${other}`);
					}
				}
			}

			cached.delete(`${ref.id}@${device}`);

			return Promise.resolve();
		},
	};
	const llm = new FakeEngine("llm", (req) => [`llm:${req.text}`]);
	const seq2seq = new FakeEngine("seq2seq", (req) => [`seq:${req.text}`]);
	const deps: ServiceDeps = {
		createClient() {
			const [mainPort, workerPort] = createPortPair();
			const entry = {terminated: false};

			workers.push(entry);
			const stop = serveEngines(
				workerPort,
				{llm, seq2seq},
				{
					cache,
					tidied: () => tidied,
					configure() {
						if (failConfigure) {
							const error = failConfigure;

							failConfigure = null;

							throw error;
						}
					},
				}
			);

			return {
				client: new TranslateClient(mainPort),
				terminate() {
					entry.terminated = true;
					stop();
				},
			};
		},
		probe() {
			probes += 1;
			const probed = {...capability(tier), ...shape.capability};

			return Promise.resolve(
				shape.maxBufferBytes === undefined
					? probed
					: {...probed, maxBufferBytes: shape.maxBufferBytes}
			);
		},
		setTimeout: (fn, ms) => setTimeout(fn, ms),
		clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
		...consent,
	};
	const service = new TranslateService(
		deps,
		{
			catalog: shape.catalog ?? catalog,
			// A chosen model, so the probe's own default (an unset choice
			// resolves against the device) leaves these rigs alone.
			selectedLlm: shape.selectedLlm === undefined ? QWEN3_1_7B_ID : shape.selectedLlm,
			routesFor: () => routes,
			ortBase: "https://app.test/js/ort/",
			enabled,
		},
		{switches: {llm: true, opus: true, nllb: true}, devices: AUTO}
	);

	return {
		service,
		workers,
		cached,
		deleted,
		clock,
		llm,
		seq2seq,
		/** How many times the device probe ran. */
		get probes() {
			return probes;
		},
		failNextDelete(error: Error) {
			failDelete = error;
		},
		failNextConfigure(error: Error) {
			failConfigure = error;
		},
		hangNextDelete() {
			hangDelete = true;
		},
		/** The worker is deleting files no model reads until the returned function is called. */
		tidy(): () => void {
			let done!: () => void;

			tidied = new Promise((resolve) => (done = resolve));

			return done;
		},
	};
}

/** Hold the rig's first LLM request before its first chunk until the returned function is called. */
function gateLlm(r: ReturnType<typeof rig>): () => void {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	const original = r.llm.translate.bind(r.llm);
	let first = true;

	r.llm.translate = async function* (req, signal) {
		if (first) {
			first = false;
			await gate;
		}

		yield* original(req, signal);
	};

	return release;
}

/** Hold the rig's first seq2seq request before its first chunk until the returned function is called. */
function gateSeq(r: ReturnType<typeof rig>): () => void {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	const original = r.seq2seq.translate.bind(r.seq2seq);
	let first = true;

	r.seq2seq.translate = async function* (req, signal) {
		if (first) {
			first = false;
			await gate;
		}

		yield* original(req, signal);
	};

	return release;
}

/** Hold the rig's LLM load of `id` until `release` is called; `asked` records every load asked for. */
function gateLlmLoad(
	r: ReturnType<typeof rig>,
	id: string
): {release: () => void; asked: string[]} {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	const original = r.llm.load.bind(r.llm);
	const asked: string[] = [];

	r.llm.load = async (ref, device, onProgress) => {
		asked.push(ref.id);

		if (ref.id === id) {
			await gate;
		}

		return original(ref, device, onProgress);
	};

	return {release: () => release(), asked};
}

async function text(iterable: AsyncIterable<{text: string; done: boolean}>) {
	let last = "";

	for await (const chunk of iterable) {
		last = chunk.text;
	}

	return last;
}

const base = {
	text: "Hallo",
	from: "de",
	to: "en",
	purpose: "read" as const,
	context: emptyContext(),
};

describe("translate/service", () => {
	let clock: sinon.SinonFakeTimers | null = null;

	afterEach(() => {
		clock?.restore();
		clock = null;
	});

	it("routes to the LLM on a gpu device and to a CPU model otherwise", async () => {
		const gpu = rig("gpu");
		clock = gpu.clock;
		expect((await gpu.service.route("de", "en"))?.candidate).to.equal("llm");
		expect(await text(gpu.service.translate(base))).to.equal("llm:Hallo");
		expect(gpu.llm.calls.load.map((r) => r.id)).to.deep.equal([catalog.llm.id]);
		gpu.service.dispose();
		gpu.clock.restore();

		const cpu = rig("cpu");
		clock = cpu.clock;
		expect((await cpu.service.route("de", "en"))?.candidate).to.equal("opus:de-en");
		expect(await text(cpu.service.translate(base))).to.equal("seq:Hallo");
		cpu.service.dispose();
	});

	// Least to most resource-intensive (routes.default.ts): on a GPU, with
	// nothing downloaded, an OPUS-MT pair takes the line before the LLM, and
	// a pair without one still goes to the LLM.
	it("the shipped table takes an OPUS-MT pair first, even on a GPU", async () => {
		const r = rig("gpu", true, DEFAULT_ROUTES);
		clock = r.clock;

		for (const from of ["de", "es", "fr", "it", "nl", "ru"]) {
			expect((await r.service.route(from, "en"))?.candidate, from).to.equal(
				`opus:${from}-en`
			);
			expect((await r.service.route("en", from))?.candidate, from).to.equal(
				`opus:en-${from}`
			);
		}

		expect((await r.service.route("ja", "en"))?.candidate).to.equal("llm");
		expect(await text(r.service.translate(base))).to.equal("seq:Hallo");
		expect(r.llm.calls.load).to.deep.equal([]);
	});

	it("a seq2seq route takes the source hint as its source; the LLM keeps from: null", async () => {
		const hinted = {...base, from: null, context: {...emptyContext(), sourceHint: "de"}};
		const cpu = rig("cpu");
		clock = cpu.clock;

		expect((await cpu.service.route(null, "en", "de"))?.candidate).to.equal("opus:de-en");
		expect(await text(cpu.service.translate(hinted))).to.equal("seq:Hallo");
		expect(cpu.seq2seq.calls.translate[0].from).to.equal("de");
		cpu.service.dispose();
		cpu.clock.restore();

		const gpu = rig("gpu");
		clock = gpu.clock;

		expect(await text(gpu.service.translate(hinted))).to.equal("llm:Hallo");
		expect(gpu.llm.calls.translate[0].from).to.equal(null);
		gpu.service.dispose();
	});

	it("a pair model's target token travels on the request; a plain pair sends none", async () => {
		const withToken = buildCatalog({
			cpu: {opus: {"de-en": {model: "net/mt-de", token: ">>eng<<"}}},
		});
		const cpu = rig("cpu", true, ROUTES, {}, {catalog: withToken});
		clock = cpu.clock;

		expect(await text(cpu.service.translate(base))).to.equal("seq:Hallo");
		expect(cpu.seq2seq.calls.translate[0]).to.include({
			model: withToken.opus["de-en"].id,
			token: ">>eng<<",
		});
		cpu.service.dispose();
		cpu.clock.restore();

		// A caller's token never reaches a route whose model has none.
		const plain = rig("cpu");
		clock = plain.clock;

		expect(await text(plain.service.translate({...base, token: ">>eng<<"}))).to.equal(
			"seq:Hallo"
		);
		expect(plain.seq2seq.calls.translate[0]).to.not.have.property("token");
		plain.service.dispose();
	});

	it("a fallback from a token pair to NLLB sends NLLB no token", async () => {
		const withToken = buildCatalog({
			seq2seqGpu: true,
			cpu: {opus: {"de-en": {model: "net/mt-de", token: ">>eng<<"}}},
		});
		const r = rig("cpu", true, ROUTES, {}, {catalog: withToken});
		clock = r.clock;
		r.seq2seq.failLoad = new Error("quota exceeded");

		expect(await text(r.service.translate(base))).to.equal("seq:Hallo");
		const sent = r.seq2seq.calls.translate;
		expect(sent.map((req) => req.model)).to.deep.equal([withToken.nllb.id]);
		expect(sent[0]).to.not.have.property("token");
		r.service.dispose();
	});

	it("the request's routing hint wins over the context's and never changes the prompt context", async () => {
		const r = rig("cpu");
		clock = r.clock;
		const request = {
			...base,
			from: null,
			hint: "de",
			context: {...emptyContext(), sourceHint: "fr"},
		};

		expect(await text(r.service.translate(request))).to.equal("seq:Hallo");
		expect(r.seq2seq.calls.translate[0].from).to.equal("de");
		expect(r.seq2seq.calls.translate[0].context.sourceHint).to.equal("fr");
		r.service.dispose();
	});

	it("a download started from Settings does not move loadTicks on its own", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const ticks = r.service.loadTicks();

		await r.service.download(catalog.nllb, "gpu");

		expect(r.service.loadTicks()).to.equal(ticks);
		r.service.dispose();
	});

	it("the first route knows what is downloaded without Settings having asked", async () => {
		const r = rig("gpu", true, {en: {de: [["llm", "opus:de-en"]]}});
		clock = r.clock;
		r.cached.add(catalog.opus["de-en"].copies.cpu?.source ?? "");

		expect((await r.service.route("de", "en"))?.candidate).to.equal("opus:de-en");
		r.service.dispose();
	});

	it("a better class is downloaded on demand rather than skipped for a downloaded worse one", async () => {
		const r = rig("gpu", true, {en: {sw: ["nllb", "llm"]}});
		clock = r.clock;
		r.cached.add(catalog.llm.id);
		const seen: string[] = [];

		r.service.onModels((views) => {
			const nllb = views.find((v) => v.ref.id === catalog.nllb.id);

			if (nllb) {
				seen.push(nllb.status);
			}
		});

		const ticks = r.service.loadTicks();

		expect(await text(r.service.translate({...base, from: "sw"}))).to.equal("seq:Hallo");
		expect(r.seq2seq.calls.load.map((ref) => ref.id)).to.deep.equal([catalog.nllb.id]);
		expect(r.llm.calls.load).to.deep.equal([]);
		expect(seen).to.include("downloading");
		// The deadlines of the queue and the composer watch this counter.
		expect(r.service.loadTicks()).to.be.greaterThan(ticks);
		r.service.dispose();
	});

	it("a better class whose download fails falls to the next class, the reason kept", async () => {
		const r = rig("gpu", true, {en: {sw: ["nllb", "llm"]}});
		clock = r.clock;
		// NLLB-200 on one device: its one copy failing takes it out.
		r.service.setSettings({
			switches: {llm: true, opus: true, nllb: true},
			devices: {...AUTO, nllb: "cpu"},
		});
		r.seq2seq.failLoad = new Error("quota exceeded");

		expect(await text(r.service.translate({...base, from: "sw"}))).to.equal("llm:Hallo");
		expect((await r.service.route("sw", "en"))?.candidate).to.equal("llm");

		const views = await r.service.models();
		const cpu = views.find((v) => v.ref.id === catalog.nllb.id && v.device === "cpu");

		expect(cpu?.error).to.equal("quota exceeded");
		r.service.dispose();
	});

	it("loadNote reports the phase, the model and how far it has got", () => {
		const view = {
			ref: catalog.nllb,
			cached: false,
			status: "downloading" as const,
			fraction: 0.424,
			error: null,
		};

		// Data, not copy: the phrase is helpers/modelLabel.ts's.
		expect(loadNote(view)).to.deep.equal({
			phase: "downloading",
			ref: catalog.nllb,
			percent: 42,
		});
		// Already on this device: loaded back into memory, not downloaded again.
		expect(loadNote({...view, cached: true})).to.deep.equal({
			phase: "loading",
			ref: catalog.nllb,
			percent: 42,
		});
	});

	it("downloadBytes is the route's copy size until that copy is cached", () => {
		const route = {ref: catalog.nllb, device: "cpu" as const};
		const size = catalog.nllb.copies.cpu?.sizeBytes ?? 0;

		expect(size).to.be.above(0);
		expect(downloadBytes(route, [])).to.equal(size);
		expect(downloadBytes(route, [{ref: catalog.nllb, device: "cpu", cached: false}])).to.equal(
			size
		);
		expect(downloadBytes(route, [{ref: catalog.nllb, device: "cpu", cached: true}])).to.equal(
			0
		);
		// Another device's copy being cached says nothing about this one.
		expect(downloadBytes(route, [{ref: catalog.nllb, device: "gpu", cached: true}])).to.equal(
			size
		);
	});

	it("marks a candidate down when its model fails to load and takes the next", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.capabilities();
		// the worker exists only after the first request; create it, then break the LLM
		expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
		await r.llm.unload();
		r.llm.failLoad = new Error("device lost");
		expect(await text(r.service.translate({...base, text: "Zwei"}))).to.equal("seq:Zwei");
		expect((await r.service.route("de", "en"))?.candidate).to.equal("opus:de-en");
		r.service.dispose();
	});

	it("a load failure lands on the model view and travels with the error", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.models();
		r.llm.failLoad = new Error("device lost");
		// failLoad is one-shot; both seq2seq candidates (the OPUS pair, then
		// NLLB) have to refuse for the loop to run out of route.
		r.seq2seq.load = () => Promise.reject(new Error("Can't create a session"));

		let message = "";

		try {
			await text(r.service.translate(base));
		} catch (e) {
			message = (e as Error).message;
		}

		// The generic message would say nothing about why the tier is dead;
		// the last candidate's model and reason ride with it.
		expect(message).to.equal(
			`${TRANSLATION_UNAVAILABLE}: ${catalog.nllb.id}: Can't create a session`
		);

		const views = await r.service.models();

		expect(views.find((v) => v.ref.id === catalog.llm.id)).to.include({
			status: "failed",
			error: "device lost",
		});
		expect(views.find((v) => v.ref.id === catalog.opus["de-en"].id)).to.include({
			status: "failed",
			error: "Can't create a session",
		});
		r.service.dispose();
	});

	it("a later request says what is down and why, not a bare 'no engine'", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.models();
		r.llm.failLoad = new Error("device lost");
		r.seq2seq.load = () => Promise.reject(new Error("Can't create a session"));

		const failure = async (request: typeof base) => {
			try {
				await text(r.service.translate(request));
			} catch (e) {
				return (e as Error).message;
			}

			return "";
		};

		// The first request tries every model and reports its own last load.
		expect(await failure(base)).to.equal(
			`${TRANSLATION_UNAVAILABLE}: ${catalog.nllb.id}: Can't create a session`
		);
		// The next finds them all down for the session: it names the model
		// the table would take, the language model here, and its reason.
		expect(await failure({...base, text: "Zwei"})).to.equal(
			`${TRANSLATION_DOWN}: ${catalog.llm.id}: device lost`
		);
		expect(r.llm.calls.load.length).to.equal(1);

		// A cache answer resets a failed copy to downloaded (Settings said
		// "Downloaded" for the model that would not load); the down reason
		// outlives it, on each down copy and only there.
		r.cached.add(catalog.llm.id);
		const views = await r.service.models();
		const copy = (id: string, device: "gpu" | "cpu") =>
			views.find((v) => v.ref.id === id && v.device === device);

		expect(copy(catalog.llm.id, "gpu")).to.include({
			status: "ready",
			error: null,
			downError: "device lost",
		});
		expect(copy(catalog.nllb.id, "gpu")?.downError).to.equal("Can't create a session");
		// Never tried: no reason.
		expect(copy(catalog.llm.id, "cpu")?.downError).to.equal(null);
		r.service.dispose();
	});

	it("a request the model cannot serve is reported, not blamed on the model", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.llm.failTranslate = new Error("no NLLB code for xx");

		let message = "";

		try {
			await text(r.service.translate(base));
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal("no NLLB code for xx");
		// not retried on the next candidate, and the LLM is still the route
		expect(r.seq2seq.calls.translate.length).to.equal(0);
		expect((await r.service.route("de", "en"))?.candidate).to.equal("llm");
		r.service.dispose();
	});

	// The reading queue batches lines for the GPU model when they are
	// queued, and the route is resolved again when the batch runs: the model
	// switched off, or down after a failed load, sends it to a seq2seq
	// candidate, which cannot take it. Said before anything is loaded, in
	// the one message the queue knows to split the batch on.
	it("a batch routed to a seq2seq candidate is refused before its model loads", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await text(r.service.translate(base));
		await r.llm.unload();
		r.llm.failLoad = new Error("device lost");

		let message = "";

		try {
			await text(r.service.translate({...base, text: "", lines: ["Eins", "Zwei"]}));
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal(BATCH_REFUSED);
		expect(r.seq2seq.calls.load).to.deep.equal([]);
		expect(r.seq2seq.calls.translate).to.deep.equal([]);

		r.service.setSettings({switches: {llm: false, opus: true, nllb: true}, devices: AUTO});
		message = "";

		try {
			await text(r.service.translate({...base, text: "", lines: ["Eins", "Zwei"]}));
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal(BATCH_REFUSED);
		expect(r.seq2seq.calls.load).to.deep.equal([]);
		r.service.dispose();
	});

	it("downloading a model that failed puts its candidate back in the route", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.llm.failLoad = new Error("device lost");

		expect(await text(r.service.translate(base))).to.equal("seq:Hallo");
		expect((await r.service.route("de", "en"))?.candidate).to.equal("opus:de-en");

		await r.service.download(catalog.llm, "gpu");

		expect((await r.service.route("de", "en"))?.candidate).to.equal("llm");
		r.service.dispose();
	});

	it("a download and a translation of the same model share one load", async () => {
		const r = rig("gpu");
		clock = r.clock;
		// long enough that the translation certainly arrives while Settings'
		// download is still running: it must join that load, not start a second
		r.llm.loadTicks = 50;

		const [, translated] = await Promise.all([
			r.service.download(catalog.llm, "gpu"),
			text(r.service.translate(base)),
		]);

		expect(translated).to.equal("llm:Hallo");
		expect(r.llm.calls.load.length).to.equal(1);
		r.service.dispose();
	});

	it("gives up when no candidate is left", async () => {
		const r = rig("none");
		clock = r.clock;
		let message = "";

		try {
			await text(r.service.translate(base));
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal(TRANSLATION_UNAVAILABLE);
		r.service.dispose();
	});

	it("a copy whose load fails is down alone: Auto goes on to the model's other copy", async () => {
		const r = rig("gpu", true, {en: {sw: ["nllb", "llm"]}});
		clock = r.clock;
		// A computer: NLLB-200's GPU copy first under Auto.
		expect(await r.service.route("sw", "en")).to.deep.include({
			candidate: "nllb",
			device: "gpu",
		});
		r.seq2seq.failLoad = new Error("device lost");

		expect(await text(r.service.translate({...base, from: "sw"}))).to.equal("seq:Hallo");
		expect(r.seq2seq.calls.load.map((ref) => ref.id)).to.deep.equal([
			catalog.nllb.id,
			catalog.nllb.id,
		]);
		// The GPU copy, then the CPU copy: loads are keyed by device.
		expect(r.seq2seq.calls.devices).to.deep.equal(["gpu", "cpu"]);
		expect(await r.service.route("sw", "en")).to.deep.include({
			candidate: "nllb",
			device: "cpu",
		});
		r.service.dispose();
	});

	it("the engine settings narrow the route", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.service.setSettings({switches: {llm: false, opus: true, nllb: true}, devices: AUTO});
		expect((await r.service.route("de", "en"))?.candidate).to.equal("opus:de-en");
		// NLLB-200 has its own switch: OPUS-MT's off leaves it serving.
		r.service.setSettings({switches: {llm: false, opus: false, nllb: true}, devices: AUTO});
		expect((await r.service.route("de", "en"))?.candidate).to.equal("nllb");
		r.service.setSettings({switches: {llm: false, opus: false, nllb: false}, devices: AUTO});
		expect(await r.service.route("de", "en")).to.equal(null);
		r.service.dispose();
	});

	it("a GPU model switch unloads the old model and routes the next LLM request to the new one", async () => {
		const r = rig("gpu");
		clock = r.clock;
		expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
		expect(r.llm.calls.load.map((ref) => ref.id)).to.deep.equal([QWEN3_1_7B_ID]);

		r.service.setLlmModel(QWEN3_4B_ID);
		await r.clock.tickAsync(0);
		expect(r.llm.calls.unload).to.equal(1);
		expect(r.service.catalog.llm.id).to.equal(QWEN3_4B_ID);
		expect((await r.service.route("de", "en"))?.ref.id).to.equal(QWEN3_4B_ID);

		expect(await text(r.service.translate({...base, text: "Welt"}))).to.equal("llm:Welt");
		expect(r.llm.calls.load.map((ref) => ref.id)).to.deep.equal([QWEN3_1_7B_ID, QWEN3_4B_ID]);
		expect(r.llm.calls.translate.map((req) => req.model)).to.deep.equal([
			QWEN3_1_7B_ID,
			QWEN3_4B_ID,
		]);
		// No worker was torn down for it.
		expect(r.workers.length).to.equal(1);
		expect(r.workers[0].terminated).to.equal(false);
		r.service.dispose();
	});

	it("a switch to the model already selected changes nothing; an id that is no choice follows the device", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await text(r.service.translate(base));
		const before = r.service.catalog;

		r.service.setLlmModel(QWEN3_1_7B_ID);
		await r.clock.tickAsync(0);
		expect(r.service.catalog).to.equal(before);
		expect(r.llm.calls.unload).to.equal(0);

		// A stored id a later deploy no longer offers is no choice at all:
		// it resolves like an unset one, against the device (8 GiB here).
		r.service.setLlmModel("gone-model-q4f16_1-MLC");
		await r.clock.tickAsync(0);
		expect(r.service.catalog.llm.id).to.equal(QWEN3_4B_ID);
		r.service.dispose();
	});

	it("a switch with nothing loaded yet creates no worker", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.service.setLlmModel(QWEN3_4B_ID);
		await r.clock.tickAsync(0);
		expect(r.workers.length).to.equal(0);
		expect((await r.service.route("de", "en"))?.ref.id).to.equal(QWEN3_4B_ID);
		r.service.dispose();
	});

	it("a request in flight finishes on the old model; the switch waits for it", async () => {
		const r = rig("gpu");
		clock = r.clock;
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const original = r.llm.translate.bind(r.llm);
		let started = 0;

		r.llm.translate = async function* (req, signal) {
			started++;

			if (started === 1) {
				await gate;
			}

			yield* original(req, signal);
		};

		const running = text(r.service.translate(base));

		await r.clock.tickAsync(0);
		expect(started).to.equal(1);

		r.service.setLlmModel(QWEN3_4B_ID);
		const next = text(r.service.translate({...base, text: "Welt"}));

		await r.clock.tickAsync(0);
		// Neither unloaded under the running request nor replaced by the new load.
		expect(r.llm.calls.unload).to.equal(0);
		expect(r.llm.calls.load.map((ref) => ref.id)).to.deep.equal([QWEN3_1_7B_ID]);
		expect(started).to.equal(1);

		release();
		expect(await running).to.equal("llm:Hallo");
		expect(await next).to.equal("llm:Welt");
		expect(r.llm.calls.unload).to.equal(1);
		expect(r.llm.calls.load.map((ref) => ref.id)).to.deep.equal([QWEN3_1_7B_ID, QWEN3_4B_ID]);
		expect(r.llm.calls.translate.map((req) => req.model)).to.deep.equal([
			QWEN3_1_7B_ID,
			QWEN3_4B_ID,
		]);
		r.service.dispose();
	});

	it("an unset GPU choice follows the device once the probe lands", async () => {
		// "" is no choice: the service resolves it against the probe's
		// answer, and the resolution happens when that answer arrives — the
		// catalog starts on the shipped default and moves to the 4B because
		// the rig's device reports 8 GiB.
		const r = rig("gpu");

		clock = r.clock;
		r.service.setLlmModel("");
		expect(r.service.catalog.llm.id).to.equal(QWEN3_1_7B_ID);
		expect(await r.service.capabilities()).to.include({tier: "gpu"});
		expect(r.service.catalog.llm.id).to.equal(QWEN3_4B_ID);
		// A choice of the user's outranks it, and survives the probe.
		r.service.setLlmModel(QWEN3_1_7B_ID);
		expect(r.service.catalog.llm.id).to.equal(QWEN3_1_7B_ID);
		r.service.dispose();
	});

	it("an unset choice resolves to a model with a CPU copy while the language model is pinned to the CPU", async () => {
		const r = rig("gpu");
		const on = {llm: true, opus: true, nllb: true};

		clock = r.clock;
		r.service.setLlmModel("");
		await r.service.capabilities();
		expect(r.service.catalog.llm.id).to.equal(QWEN3_4B_ID);
		// The 4B has no CPU copy: pinned there, the unset choice is the 1.7B.
		r.service.setSettings({switches: on, devices: {...AUTO, llm: "cpu"}});
		expect(r.service.catalog.llm.id).to.equal(QWEN3_1_7B_ID);
		r.service.setSettings({switches: on, devices: AUTO});
		expect(r.service.catalog.llm.id).to.equal(QWEN3_4B_ID);
		// A chosen 4B stands: the router says it cannot run there.
		r.service.setLlmModel(QWEN3_4B_ID);
		r.service.setSettings({switches: on, devices: {...AUTO, llm: "cpu"}});
		expect(r.service.catalog.llm.id).to.equal(QWEN3_4B_ID);
		r.service.dispose();
	});

	it("a Settings download of the other GPU model holds a request for the selected one until it is done", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const large = catalog.llmChoices.find((ref) => ref.id === QWEN3_4B_ID) as ModelRef;
		const load = gateLlmLoad(r, QWEN3_4B_ID);
		const jaFr = {...base, from: "ja", to: "fr"};
		const downloading = r.service.download(large, "gpu");

		await r.clock.tickAsync(0);
		expect(load.asked).to.deep.equal([QWEN3_4B_ID]);

		const running = text(r.service.translate(jaFr));

		await r.clock.tickAsync(0);
		// The 1.7B load does not start under the 4B one.
		expect(load.asked).to.deep.equal([QWEN3_4B_ID]);
		expect(r.llm.calls.translate).to.deep.equal([]);

		load.release();
		await downloading;
		expect(await running).to.equal("llm:Hallo");
		expect(load.asked).to.deep.equal([QWEN3_4B_ID, QWEN3_1_7B_ID]);
		expect(r.llm.calls.translate.map((req) => req.model)).to.deep.equal([QWEN3_1_7B_ID]);
		// Nothing was marked down on the way.
		expect((await r.service.route("ja", "fr"))?.candidate).to.equal("llm");
		r.service.dispose();
	});

	it("a switch waits for the old model's download before unloading it and loading the new one", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const small = catalog.llmChoices.find((ref) => ref.id === QWEN3_1_7B_ID) as ModelRef;
		const load = gateLlmLoad(r, QWEN3_1_7B_ID);
		const jaFr = {...base, from: "ja", to: "fr"};
		const downloading = r.service.download(small, "gpu");

		await r.clock.tickAsync(0);
		expect(load.asked).to.deep.equal([QWEN3_1_7B_ID]);

		r.service.setLlmModel(QWEN3_4B_ID);

		const running = text(r.service.translate(jaFr));

		await r.clock.tickAsync(0);
		expect(r.llm.calls.unload).to.equal(0);
		expect(load.asked).to.deep.equal([QWEN3_1_7B_ID]);

		load.release();
		await downloading;
		expect(await running).to.equal("llm:Hallo");
		expect(r.llm.calls.unload).to.equal(1);
		expect(load.asked).to.deep.equal([QWEN3_1_7B_ID, QWEN3_4B_ID]);
		expect(r.llm.calls.translate.map((req) => req.model)).to.deep.equal([QWEN3_4B_ID]);
		expect((await r.service.route("ja", "fr"))?.ref.id).to.equal(QWEN3_4B_ID);
		r.service.dispose();
	});

	it("deleting the unselected GPU model leaves the selected one's request and idle clock alone", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const large = catalog.llmChoices.find((ref) => ref.id === QWEN3_4B_ID) as ModelRef;
		const release = gateLlm(r);
		const running = text(r.service.translate(base));

		await r.clock.tickAsync(0);
		await r.service.remove(large, "gpu");
		expect(r.llm.calls.unload).to.equal(0);

		release();
		expect(await running).to.equal("llm:Hallo");
		expect(r.llm.isLoaded(QWEN3_1_7B_ID)).to.equal(true);
		expect(r.llm.calls.unload).to.equal(0);

		// The idle unload still fires: 1.7B is the only engine loaded, so the
		// worker goes with it.
		await r.clock.tickAsync(GPU_IDLE_UNLOAD_MS);
		expect(r.workers[0].terminated).to.equal(true);
		r.service.dispose();
	});

	it("deleting the loaded GPU model waits for its request, then unloads it", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const small = catalog.llmChoices.find((ref) => ref.id === QWEN3_1_7B_ID) as ModelRef;
		const release = gateLlm(r);
		const running = text(r.service.translate(base));

		await r.clock.tickAsync(0);

		const deleting = r.service.remove(small, "gpu");

		await r.clock.tickAsync(0);
		expect(r.llm.calls.unload).to.equal(0);

		release();
		expect(await running).to.equal("llm:Hallo");
		await deleting;
		expect(r.llm.calls.unload).to.equal(1);
		expect(r.llm.isLoaded(QWEN3_1_7B_ID)).to.equal(false);
		r.service.dispose();
	});

	// The GPU path has waited for its model's work since the switch landed;
	// the CPU path unloaded the engine under whatever was running on it, so
	// deleting a model from Settings killed a translation in flight.
	it("deleting a CPU model waits for the request running on it, then unloads it", async () => {
		const r = rig("cpu");
		clock = r.clock;
		r.cached.add(catalog.nllb.id);

		const release = gateSeq(r);
		const running = text(r.service.translate(base));

		await r.clock.tickAsync(0);

		const deleting = r.service.remove(catalog.nllb, "cpu");

		await r.clock.tickAsync(0);
		expect(r.seq2seq.calls.unload).to.equal(0);

		release();
		expect(await running).to.equal("seq:Hallo");
		await deleting;

		expect(r.seq2seq.calls.unload).to.equal(1);
		expect(r.cached.has(catalog.nllb.id)).to.equal(false);
		r.service.dispose();
	});

	it("a switch lifts the old model's down-mark; the new model failing marks it down as today", async () => {
		const r = rig("gpu");
		clock = r.clock;
		// Japanese into French: the LLM strictly first, NLLB the next class.
		const jaFr = {...base, from: "ja", to: "fr"};

		r.llm.failLoad = new Error("out of memory");
		expect(await text(r.service.translate(jaFr))).to.equal("seq:Hallo");
		expect((await r.service.route("ja", "fr"))?.candidate).to.equal("nllb");

		r.service.setLlmModel(QWEN3_4B_ID);
		await r.clock.tickAsync(0);
		expect((await r.service.route("ja", "fr"))?.ref.id).to.equal(QWEN3_4B_ID);

		r.llm.failLoad = new Error("no adapter memory");
		expect(await text(r.service.translate(jaFr))).to.equal("seq:Hallo");
		const view = (await r.service.models()).find((v) => v.ref.id === QWEN3_4B_ID);

		expect(view).to.include({status: "failed", error: "no adapter memory"});
		expect((await r.service.route("ja", "fr"))?.candidate).to.equal("nllb");
		r.service.dispose();
	});

	it("builds its table from the selected model's routes with the deploy's merged over them", async () => {
		const asked: string[] = [];
		clock = fakeTimers();
		const service = new TranslateService(
			{
				// No worker: the cache question fails and every model counts as absent.
				createClient() {
					throw new Error("no worker in this test");
				},
				probe: () => Promise.resolve(capability("gpu")),
				setTimeout: (fn, ms) => setTimeout(fn, ms),
				clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
			},
			{
				catalog,
				selectedLlm: QWEN3_1_7B_ID,
				routesFor(id) {
					asked.push(id);
					return id === QWEN3_4B_ID ? {"*": {"*": ["nllb"]}} : {"*": {"*": ["llm"]}};
				},
				routes: {en: {de: ["opus:de-en"]}},
				ortBase: "",
				enabled: true,
			},
			{switches: {llm: true, opus: true, nllb: true}, devices: AUTO}
		);

		expect((await service.route("fr", "ja"))?.candidate).to.equal("llm");
		expect((await service.route("de", "en"))?.candidate).to.equal("opus:de-en");

		service.setLlmModel(QWEN3_4B_ID);
		expect(asked).to.deep.equal([QWEN3_1_7B_ID, QWEN3_4B_ID]);
		expect((await service.route("fr", "ja"))?.candidate).to.equal("nllb");
		// The deploy's override survives the switch.
		expect((await service.route("de", "en"))?.candidate).to.equal("opus:de-en");
		service.dispose();
	});

	it("a GPU model unloads after three idle minutes and a CPU model after five", async () => {
		const r = rig("gpu", true, {en: {de: ["llm"], fr: ["nllb"]}});
		clock = r.clock;
		// The idle wait follows the device: NLLB-200 on the CPU copy.
		r.service.setSettings({
			switches: {llm: true, opus: true, nllb: true},
			devices: {...AUTO, nllb: "cpu"},
		});
		expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
		expect(await text(r.service.translate({...base, from: "fr"}))).to.equal("seq:Hallo");

		await r.clock.tickAsync(GPU_IDLE_UNLOAD_MS - 1);
		expect(r.llm.calls.unload).to.equal(0);
		await r.clock.tickAsync(1);
		expect(r.llm.calls.unload).to.equal(1);
		expect(r.seq2seq.calls.unload).to.equal(0);
		expect(r.workers[0].terminated).to.equal(false);

		await r.clock.tickAsync(CPU_IDLE_UNLOAD_MS - GPU_IDLE_UNLOAD_MS - 1);
		expect(r.workers[0].terminated).to.equal(false);
		await r.clock.tickAsync(1);
		// The last model going takes the worker with it.
		expect(r.workers[0].terminated).to.equal(true);

		// A model that unloaded loads again on the next request.
		expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
		expect(r.llm.calls.load.length).to.equal(2);
		expect(r.workers.length).to.equal(2);
		r.service.dispose();
	});

	it("a request keeps its model's idle clock from starting", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const release = gateLlm(r);
		const running = text(r.service.translate(base));

		await r.clock.tickAsync(CPU_IDLE_UNLOAD_MS * 2);
		expect(r.llm.calls.unload).to.equal(0);
		expect(r.workers[0].terminated).to.equal(false);

		release();
		expect(await running).to.equal("llm:Hallo");
		await r.clock.tickAsync(GPU_IDLE_UNLOAD_MS - 1);
		expect(r.workers[0].terminated).to.equal(false);
		await r.clock.tickAsync(1);
		expect(r.workers[0].terminated).to.equal(true);
		r.service.dispose();
	});

	it("unloads everything at once when translation is not in use and nothing is in flight", async () => {
		const r = rig("gpu");
		clock = r.clock;
		let inUse = true;

		r.service.setInUse(() => inUse);
		expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
		await r.clock.tickAsync(0);
		expect(r.workers[0].terminated).to.equal(false);

		inUse = false;
		r.service.usageChanged();
		await r.clock.tickAsync(0);
		expect(r.workers[0].terminated).to.equal(true);

		// And it comes back when asked: a fresh worker (the rig's engines
		// outlive their workers, so the load itself is not counted here).
		inUse = true;
		expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
		expect(r.workers.length).to.equal(2);
		r.service.dispose();
	});

	it("translation not in use waits for the request in flight, then unloads", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const release = gateLlm(r);

		r.service.setInUse(() => false);

		const running = text(r.service.translate(base));

		await r.clock.tickAsync(0);
		r.service.usageChanged();
		await r.clock.tickAsync(0);
		expect(r.workers[0].terminated).to.equal(false);

		release();
		expect(await running).to.equal("llm:Hallo");
		await r.clock.tickAsync(0);
		expect(r.workers[0].terminated).to.equal(true);
		r.service.dispose();
	});

	it("a tier switched off in Settings unloads that tier at once", async () => {
		const r = rig("gpu", true, {en: {de: ["llm"], fr: ["nllb"]}});
		clock = r.clock;
		await text(r.service.translate(base));
		await text(r.service.translate({...base, from: "fr"}));

		r.service.setSettings({switches: {llm: false, opus: true, nllb: true}, devices: AUTO});
		await r.clock.tickAsync(0);
		expect(r.llm.calls.unload).to.equal(1);
		expect(r.seq2seq.calls.unload).to.equal(0);
		expect(r.workers[0].terminated).to.equal(false);

		// OPUS-MT's switch is not NLLB-200's: the loaded NLLB stays.
		r.service.setSettings({switches: {llm: false, opus: false, nllb: true}, devices: AUTO});
		await r.clock.tickAsync(0);
		expect(r.seq2seq.calls.unload).to.equal(0);
		expect(r.workers[0].terminated).to.equal(false);

		r.service.setSettings({switches: {llm: false, opus: false, nllb: false}, devices: AUTO});
		await r.clock.tickAsync(0);
		// The last loaded tier going takes the worker with it.
		expect(r.workers[0].terminated).to.equal(true);
		r.service.dispose();
	});

	it("a loaded OPUS-MT pair unloads with OPUS-MT's switch, not NLLB-200's", async () => {
		const r = rig("gpu", true, {en: {fr: ["opus:fr-en"]}});
		clock = r.clock;
		await text(r.service.translate({...base, from: "fr"}));

		r.service.setSettings({switches: {llm: true, opus: true, nllb: false}, devices: AUTO});
		await r.clock.tickAsync(0);
		expect(r.seq2seq.calls.unload).to.equal(0);
		expect(r.workers[0].terminated).to.equal(false);

		r.service.setSettings({switches: {llm: true, opus: false, nllb: false}, devices: AUTO});
		await r.clock.tickAsync(0);
		// The only engine loaded: the worker goes with it.
		expect(r.workers[0].terminated).to.equal(true);
		r.service.dispose();
	});

	it("an NLLB-200 request with OPUS-MT switched off keeps NLLB-200 loaded", async () => {
		const r = rig("gpu", true, {en: {fr: ["nllb"]}});
		clock = r.clock;
		r.service.setSettings({switches: {llm: true, opus: false, nllb: true}, devices: AUTO});

		expect(await text(r.service.translate({...base, from: "fr"}))).to.equal("seq:Hallo");
		await r.clock.tickAsync(0);
		expect(r.seq2seq.calls.unload).to.equal(0);
		expect(r.workers[0].terminated).to.equal(false);
		expect(await text(r.service.translate({...base, from: "fr"}))).to.equal("seq:Hallo");
		expect(r.seq2seq.calls.unload).to.equal(0);
		expect(r.workers).to.have.length(1);
		r.service.dispose();
	});

	it("a tier switched off while its request runs unloads when the request ends", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const release = gateLlm(r);
		const running = text(r.service.translate(base));

		await r.clock.tickAsync(0);
		r.service.setSettings({switches: {llm: false, opus: true, nllb: true}, devices: AUTO});
		await r.clock.tickAsync(0);
		// Not under the running request.
		expect(r.llm.calls.unload).to.equal(0);
		expect(r.workers[0].terminated).to.equal(false);

		release();
		expect(await running).to.equal("llm:Hallo");
		await r.clock.tickAsync(0);
		expect(r.llm.calls.unload).to.equal(1);
		r.service.dispose();
	});

	it("pagehide unloads at once", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await text(r.service.translate(base));
		r.service.pagehide();
		expect(r.workers[0].terminated).to.equal(true);
		r.service.dispose();
	});

	it("models() lists the catalog with cached flags and download/delete move them", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const seen: string[][] = [];

		r.service.onModels((views) =>
			seen.push(views.map((v) => `${v.ref.id}@${v.device}:${v.status}:${v.cached}`))
		);
		const views = await r.service.models();
		// One row per copy, the GPU copy first.
		const copies = (ref: ModelRef) =>
			(["gpu", "cpu"] as const).filter((d) => ref.copies[d]).map((d) => `${ref.id}@${d}`);

		expect(views.map((v) => `${v.ref.id}@${v.device}`)).to.deep.equal([
			...catalog.llmChoices.flatMap(copies),
			...copies(catalog.nllb),
			...Object.values(catalog.opus).flatMap(copies),
		]);
		expect(views.every((v) => !v.cached && v.status === "idle")).to.equal(true);

		await r.service.download(catalog.nllb, "gpu");
		r.cached.add(catalog.nllb.id);
		const after = await r.service.models();
		const nllb = after.find((v) => v.ref.id === catalog.nllb.id);

		expect(nllb).to.include({cached: true, status: "ready", fraction: 1});
		expect(seen.some((s) => s.includes(`${catalog.nllb.id}@gpu:downloading:false`))).to.equal(
			true
		);

		await r.service.remove(catalog.nllb, "gpu");
		const gone = (await r.service.models()).find((v) => v.ref.id === catalog.nllb.id);

		expect(gone).to.include({cached: false, status: "idle"});
		r.service.dispose();
	});

	it("two pairs on one repo: one download serves both rows, one removal clears both", async () => {
		const shared = buildCatalog({
			cpu: {
				opus: {
					"en-pt": {model: "net/mt-pt", token: ">>por<<"},
					"pt-en": {model: "net/mt-pt", token: ">>eng<<"},
				},
			},
		});
		const r = rig("cpu", true, ROUTES, {}, {catalog: shared});
		clock = r.clock;
		let latest: ModelView[] = [];

		r.service.onModels((views) => (latest = views));
		const row = (pair: string) =>
			latest.find((v) => v.ref.id === shared.opus[pair].id && v.device === "cpu");

		// Its own row each, by pair: one id per pair, one repo underneath.
		expect(shared.opus["en-pt"].id).to.not.equal(shared.opus["pt-en"].id);
		expect(shared.opus["pt-en"].copies.cpu?.source).to.equal("net/mt-pt");

		await r.service.download(shared.opus["en-pt"], "cpu");
		expect(row("en-pt")).to.include({cached: true, status: "ready"});
		expect(row("pt-en")).to.include({cached: true, status: "ready"});
		expect(row("pt-en")?.ref.label).to.include({from: "pt", to: "en"});

		// The worker's own answer agrees: it asks by the repo.
		r.cached.add("net/mt-pt@cpu");
		await r.service.models();
		expect(row("pt-en")).to.include({cached: true, status: "ready"});

		await r.service.remove(shared.opus["pt-en"], "cpu");
		r.cached.delete("net/mt-pt@cpu");
		expect(row("en-pt")).to.include({cached: false, status: "idle"});
		expect(row("pt-en")).to.include({cached: false, status: "idle"});
		r.service.dispose();
	});

	it("a failed download is reported on the view", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.models();
		r.llm.failLoad = new Error("out of memory");
		let message = "";

		try {
			await r.service.download(catalog.llm, "gpu");
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal("out of memory");
		const view = (await r.service.models()).find((v) => v.ref.id === catalog.llm.id);

		expect(view).to.include({status: "failed", error: "out of memory"});
		r.service.dispose();
	});

	it("onModels hands the new listener the rows as they are now", () => {
		const r = rig("gpu");
		clock = r.clock;
		const seen: string[][] = [];

		r.service.onModels((views) => seen.push(views.map((v) => `${v.ref.id}:${v.status}`)));

		expect(seen.length).to.equal(1);
		expect(seen[0][0]).to.equal(`${catalog.llm.id}:idle`);
		expect(seen[0].length).to.equal(
			// one row per copy: every language model choice, nllb and the pairs
			[...catalog.llmChoices, catalog.nllb, ...Object.values(catalog.opus)].reduce(
				(n, ref) => n + Object.keys(ref.copies).length,
				0
			)
		);
		r.service.dispose();
	});

	it("a worker error of its own reaches the onWorkerError listeners", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const seen: string[] = [];

		r.service.onWorkerError((message) => seen.push(message));
		r.failNextConfigure(new Error("no WebAssembly"));
		await r.service.models();

		expect(seen).to.deep.equal(["no WebAssembly"]);
		r.service.dispose();
	});

	// A translate-worker.js that will not load (a 404 mid-deploy, a CSP) or
	// throws at its top level answers nothing; its only word is the Worker's
	// `error` event. What it was asked fails as unavailable -- a failure the
	// reading queue counts toward its pause, so a dead script is tried a few
	// times and then left for a minute rather than a fresh worker a second.
	it("a worker that never starts fails what it was asked, and the queue pauses on it", async () => {
		const r = deadWorkerRig(true);
		clock = r.clock;
		const updates: [number, QueueUpdate][] = [];
		const paused: string[] = [];
		const queue = new TranslateQueue({
			route: (from, to, hint) =>
				r.service
					.route(from, to, hint)
					.then((route) =>
						route ? {engine: route.ref.engine, device: route.device} : null
					),
			translate: (req, signal) => r.service.translate(req, signal),
			priority: () => 0,
			arrivals: () => 0,
			onUpdate: (id, update) => updates.push([id, update]),
			onPause: (engine) => paused.push(engine),
		});

		for (let i = 1; i <= PAUSE_AFTER_FAILURES + 1; i++) {
			const p = protect(`Zeile ${i}`);

			queue.enqueue({
				id: i,
				chanId: 1,
				text: p.text,
				spans: p.spans,
				meta: p.meta,
				from: "de",
				to: "en",
				context: emptyContext(),
				arrivalsAtEnqueue: 0,
				// One request each, so each failure is one count.
				single: true,
			});
		}

		await r.clock.tickAsync(10 * 1000);

		const failed = updates.filter(([, u]) => u.status === "failed");

		expect(failed.map(([id]) => id)).to.deep.equal([1, 2, 3]);
		expect(failed[0][1]).to.include({error: TRANSLATION_UNAVAILABLE});
		expect(paused).to.deep.equal(["llm"]);
		// The cache question's worker, then one per request -- not one a
		// second through a requeue loop.
		expect(r.created.length).to.equal(PAUSE_AFTER_FAILURES + 1);
		expect(r.created.every((w) => w.terminated)).to.equal(true);
		expect(r.errors[0]).to.equal(TRANSLATION_UNAVAILABLE);
		queue.cancelAll();
		r.service.dispose();
	});

	it("Settings' word about a worker that never started clears once a fresh one answers", async () => {
		const r = deadWorkerRig(true, 1);
		clock = r.clock;
		const first = r.service.models().catch((e: Error) => e.message);

		await r.clock.tickAsync(10);
		expect(await first).to.equal(TRANSLATION_UNAVAILABLE);
		expect(r.errors).to.deep.equal([TRANSLATION_UNAVAILABLE]);

		await r.service.models();
		expect(r.created.length).to.equal(2);
		expect(r.errors).to.deep.equal([TRANSLATION_UNAVAILABLE, null]);

		// Only once: a healthy worker's answers say nothing more.
		await r.service.models();
		expect(r.errors).to.deep.equal([TRANSLATION_UNAVAILABLE, null]);
		r.service.dispose();
	});

	it("a worker that started but never answers holds no route past CACHE_WAIT_MS", async () => {
		const r = deadWorkerRig(false);
		clock = r.clock;
		let route: string | null | undefined;

		void r.service.route("de", "en").then((found) => (route = found?.candidate ?? null));
		await r.clock.tickAsync(CACHE_WAIT_MS - 1);
		expect(route).to.equal(undefined);
		await r.clock.tickAsync(1);
		expect(route).to.equal("llm");
		r.service.dispose();
	});

	it("a disabled deploy has no worker and no route", async () => {
		const r = rig("gpu", false);
		clock = r.clock;
		expect(r.service.enabled).to.equal(false);
		expect(await r.service.route("de", "en")).to.equal(null);
		expect(await r.service.models()).to.deep.equal([]);
		expect(r.workers.length).to.equal(0);
		r.service.dispose();
	});

	it("a disabled deploy never probes the device", async () => {
		const r = rig("gpu", false);
		clock = r.clock;
		expect(await r.service.capabilities()).to.include({tier: "none"});
		expect(r.probes).to.equal(0);
		r.service.dispose();
		r.clock.restore();

		const on = rig("gpu");
		clock = on.clock;
		expect(await on.service.capabilities()).to.include({tier: "gpu"});
		expect(on.probes).to.equal(1);
		on.service.dispose();
	});

	it("a teardown during a translation aborts it without marking the candidate down", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.llm.loadTicks = 50;
		let intervened = false;

		r.service.onModels((views) => {
			const llmView = views.find((v) => v.ref.id === catalog.llm.id);

			if (!intervened && llmView?.status === "downloading") {
				intervened = true;
				r.service.pagehide();
			}
		});

		let message = "";

		try {
			await text(r.service.translate(base));
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal(WORKER_DISPOSED);
		expect(r.workers.length).to.equal(1);
		expect((await r.service.route("de", "en"))?.candidate).to.equal("llm");
		r.service.dispose();
	});

	it("an implicit download during a translation shows on the views", async () => {
		const r = rig("gpu");
		clock = r.clock;
		const seen: {status: string; cached: boolean}[] = [];

		r.service.onModels((views) => {
			const llmView = views.find((v) => v.ref.id === catalog.llm.id);

			if (llmView) {
				seen.push({status: llmView.status, cached: llmView.cached});
			}
		});

		expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
		expect(seen.some((s) => s.status === "downloading")).to.equal(true);
		expect(seen[seen.length - 1]).to.deep.equal({status: "ready", cached: true});
		r.service.dispose();
	});

	it("models() clears a failed view once the model is cached", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.seq2seq.failLoad = new Error("boom");
		let message = "";

		try {
			await r.service.download(catalog.nllb, "gpu");
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal("boom");
		r.cached.add(catalog.nllb.id);
		const view = (await r.service.models()).find((v) => v.ref.id === catalog.nllb.id);

		expect(view).to.include({status: "ready", error: null, cached: true});
		r.service.dispose();
	});

	it("a failed delete is recorded on the view", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.failNextDelete(new Error("locked"));
		let message = "";

		try {
			await r.service.remove(catalog.nllb, "gpu");
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal("locked");
		const view = (await r.service.models()).find((v) => v.ref.id === catalog.nllb.id);

		expect(view).to.include({status: "failed", error: "locked"});
		r.service.dispose();
	});

	it("dispose is terminal", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await text(r.service.translate(base));
		expect(r.workers.length).to.equal(1);
		r.service.dispose();

		let message = "";

		try {
			await text(r.service.translate(base));
		} catch (e) {
			message = (e as Error).message;
		}

		expect(message).to.equal(TRANSLATION_UNAVAILABLE);
		expect(r.workers.length).to.equal(1);
	});

	it("a teardown during a delete leaves the view as it was", async () => {
		const r = rig("gpu");
		clock = r.clock;
		r.hangNextDelete();

		let message = "";
		const pending = r.service.remove(catalog.nllb, "gpu").catch((e: Error) => {
			message = e.message;
		});

		r.service.pagehide();
		await pending;

		expect(message).to.equal(WORKER_DISPOSED);
		const view = (await r.service.models()).find((v) => v.ref.id === catalog.nllb.id);

		expect(view).to.include({status: "idle", error: null});
	});

	it("an abandoned translation does not leave its view downloading", async () => {
		const r = rig("gpu");
		clock = r.clock;
		let last: {status: string; fraction: number} | null = null;

		r.service.onModels((views) => {
			const llmView = views.find((v) => v.ref.id === catalog.llm.id);

			if (llmView) {
				last = {status: llmView.status, fraction: llmView.fraction};
			}
		});

		for await (const chunk of r.service.translate(base)) {
			expect(chunk.text).to.equal("llm:Hallo");
			break;
		}

		expect(last).to.deep.equal({status: "idle", fraction: 0});
		r.service.dispose();
	});

	it("an abort during a download leaves the model neither ready nor cached", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.capabilities();

		let release: (() => void) | null = null;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});

		// A load that reports progress and then hangs: the view is
		// "downloading" when the abort arrives.
		r.llm.load = async (ref, device, onProgress) => {
			onProgress({fraction: 0.4, text: "part 1"});
			await gate;
		};

		let last: {status: string; fraction: number; cached: boolean} | null = null;

		r.service.onModels((views) => {
			const llmView = views.find((v) => v.ref.id === catalog.llm.id);

			if (llmView) {
				last = {
					status: llmView.status,
					fraction: llmView.fraction,
					cached: llmView.cached,
				};
			}
		});

		const controller = new AbortController();
		const chunks: string[] = [];
		const iteration = (async () => {
			for await (const chunk of r.service.translate(base, controller.signal)) {
				chunks.push(chunk.text);
			}
		})();

		for (let i = 0; i < 100 && last?.status !== "downloading"; i++) {
			await Promise.resolve();
		}

		expect(last?.status).to.equal("downloading");

		controller.abort();
		await iteration;
		release?.();

		expect(chunks).to.deep.equal([]);
		expect(last).to.deep.equal({status: "idle", fraction: 0, cached: false});
		r.service.dispose();
	});

	it("an abort signal cancels the client stream at once, before any chunk arrives", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.capabilities();

		let release: (() => void) | null = null;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});

		// A translate that never yields until released: proves the cancel
		// does not wait on the engine, rather than racing its usual speed.
		r.llm.translate = (req, signal) => {
			r.llm.calls.translate.push(req);

			return (async function* () {
				await gate;

				if (!signal.aborted) {
					yield {id: req.id, text: "too late", done: true};
				}
			})();
		};

		const controller = new AbortController();
		const chunks: string[] = [];
		const iteration = (async () => {
			for await (const chunk of r.service.translate(base, controller.signal)) {
				chunks.push(chunk.text);
			}
		})();

		while (r.llm.calls.translate.length === 0) {
			await Promise.resolve();
		}

		controller.abort();
		await iteration;
		release?.();

		expect(chunks).to.deep.equal([]);
		expect(r.llm.calls.translate.length).to.equal(1);
		r.service.dispose();
	});

	it("one abort listener serves the whole call, whichever candidate ends up running", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.capabilities();
		// the first candidate (llm) fails to load and falls through to the
		// second (opus): the abort must still reach whichever one is current,
		// not a listener left behind closing over the abandoned llm id.
		r.llm.failLoad = new Error("device lost");

		let release: (() => void) | null = null;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});

		r.seq2seq.translate = (req, signal) => {
			r.seq2seq.calls.translate.push(req);

			return (async function* () {
				await gate;

				if (!signal.aborted) {
					yield {id: req.id, text: "too late", done: true};
				}
			})();
		};

		const controller = new AbortController();
		const chunks: string[] = [];
		const iteration = (async () => {
			for await (const chunk of r.service.translate(base, controller.signal)) {
				chunks.push(chunk.text);
			}
		})();

		while (r.seq2seq.calls.translate.length === 0) {
			await Promise.resolve();
		}

		controller.abort();
		await iteration;
		release?.();

		expect(chunks).to.deep.equal([]);
		expect(r.seq2seq.calls.translate.length).to.equal(1);
		expect(r.llm.calls.translate.length).to.equal(0);
		expect((await r.service.route("de", "en"))?.candidate).to.equal("opus:de-en");
		r.service.dispose();
	});

	it("an abort after a teardown creates no worker", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.capabilities();

		const controller = new AbortController();
		let message = "";
		const iteration = (async () => {
			for await (const chunk of r.service.translate(base, controller.signal)) {
				void chunk; // unreachable: torn down before anything is ever yielded
			}
		})().catch((e: Error) => {
			message = e.message;
		});

		while (r.workers.length === 0) {
			await Promise.resolve();
		}

		// pagehide tears the worker down synchronously (this.worker = null);
		// the abort that follows, in the same tick, must not go through
		// this.client() (which would create a fresh one just to cancel).
		r.service.pagehide();
		controller.abort();
		await iteration;

		expect(message).to.equal(WORKER_DISPOSED);
		expect(r.workers.length).to.equal(1);
	});

	// The wait phase is everything before the request is posted: the route
	// (whose first call asks the worker what is downloaded), a GPU model
	// switch settling, another model's work finishing. An abort there used to
	// cancel nothing -- the listener was registered `{once: true}` while the
	// request had no id yet -- and the request was then sent to the worker,
	// model download included, long after the queue had moved on.
	it("an abort while the route is still being resolved never reaches the worker", async () => {
		const r = rig("gpu");
		clock = r.clock;
		await r.service.capabilities();

		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const route = r.service.route.bind(r.service);

		r.service.route = async (from, to, hint) => {
			await gate;
			return route(from, to, hint);
		};

		const controller = new AbortController();
		let message = "";
		const iteration = (async () => {
			for await (const chunk of r.service.translate(base, controller.signal)) {
				void chunk; // unreachable: aborted before the request is posted
			}
		})().catch((e: Error) => {
			message = e.message;
		});

		await Promise.resolve();
		controller.abort();
		release();
		await iteration;

		expect(message).to.equal(ABORTED);
		expect(r.llm.calls.translate).to.deep.equal([]);
		r.service.dispose();
	});

	describe("download consent", () => {
		// A metered connection: no download is quiet (QUIET_DOWNLOAD_BYTES),
		// so OPUS-MT asks like the rest. The quiet ones: "quiet downloads".
		const consentRig = (...args: Parameters<typeof rig>) =>
			rig(args[0], args[1], args[2], {metered: () => true, ...args[3]}, ...args.slice(4));
		/** A dialog the test answers: every question it was asked, and how to answer the next. */
		function dialog() {
			const asked: string[] = [];
			const devices: Device[] = [];
			const answers: ((yes: boolean) => void)[] = [];

			const askDownload = (ref: ModelRef, device: Device) => {
				asked.push(ref.id);
				devices.push(device);

				return new Promise<boolean>((resolve) => answers.push(resolve));
			};

			const answer = (yes: boolean) => {
				const next = answers.shift();

				expect(next, "a question is open").to.not.equal(undefined);
				next!(yes);
			};

			return {
				asked,
				devices,
				askDownload,
				answer,
				get open() {
					return answers.length;
				},
			};
		}

		function line(i: number, from = "de") {
			const p = protect(`Zeile ${i}`);

			return {
				id: i,
				chanId: 1,
				text: p.text,
				spans: p.spans,
				meta: p.meta,
				from,
				to: "en",
				context: emptyContext(),
				arrivalsAtEnqueue: 0,
				single: true,
			};
		}

		/** The reading queue as reader.ts builds it: a declined download fails the line. */
		function queueOn(service: TranslateService) {
			const updates: [number, QueueUpdate][] = [];
			const paused: string[] = [];
			const queue = new TranslateQueue({
				route: (from, to, hint) =>
					service.resolve(from, to, hint, {quiet: true}).then(({route, refused}) => {
						if (!route && refused) {
							throw new Error(needsDownloadError(refused));
						}

						return route ? {engine: route.ref.engine, device: route.device} : null;
					}),
				translate: (req, signal) => service.translate(req, signal),
				priority: () => 0,
				arrivals: () => 0,
				onUpdate: (id, update) => updates.push([id, update]),
				onPause: (engine) => paused.push(engine),
			});

			return {queue, updates, paused};
		}

		it("asks once for many requests waiting on the same model, and remembers the yes", async () => {
			const ask = dialog();
			const store = memoryConsent();
			const r = consentRig("gpu", true, ROUTES, {
				askDownload: ask.askDownload,
				consent: store,
			});
			clock = r.clock;
			const routes = Array.from({length: 8}, () => r.service.route("de", "en"));

			await r.clock.tickAsync(10);
			expect(ask.asked).to.deep.equal([catalog.llm.id]);
			ask.answer(true);

			for (const route of await Promise.all(routes)) {
				expect(route?.candidate).to.equal("llm");
			}

			expect(store.has(catalog.llm.id)).to.equal(true);
			// Agreed to: the next request is not asked about it.
			expect((await r.service.route("de", "en"))?.candidate).to.equal("llm");
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(ask.asked).to.have.length(1);
			r.service.dispose();
		});

		it("a pair on a repo already agreed to for its other pair is not asked about", async () => {
			const shared = buildCatalog({
				cpu: {
					opus: {
						"en-pt": {model: "net/mt-pt", token: ">>por<<"},
						"pt-en": {model: "net/mt-pt", token: ">>eng<<"},
					},
				},
			});
			const routes: RouteTable = {
				...ROUTES,
				en: {...ROUTES.en, pt: ["opus:pt-en"]},
				pt: {en: ["opus:en-pt"]},
			};
			const ask = dialog();
			const store = memoryConsent();
			const r = consentRig(
				"cpu",
				true,
				routes,
				{askDownload: ask.askDownload, consent: store},
				{catalog: shared}
			);
			clock = r.clock;
			const first = r.service.route("en", "pt");

			await r.clock.tickAsync(10);
			expect(ask.asked).to.deep.equal([shared.opus["en-pt"].id]);
			ask.answer(true);
			expect((await first)?.candidate).to.equal("opus:en-pt");

			// The other direction reads the same download: no second question.
			expect((await r.service.route("pt", "en"))?.candidate).to.equal("opus:pt-en");
			expect(ask.asked).to.have.length(1);
			r.service.dispose();
		});

		it("a yes the storage cannot keep still routes, with one question", async () => {
			const ask = dialog();
			const deaf = {has: () => false, grant() {}, revoke() {}};
			const r = consentRig("gpu", true, ROUTES, {
				askDownload: ask.askDownload,
				consent: deaf,
			});
			clock = r.clock;
			const routed = r.service.route("de", "en");

			await r.clock.tickAsync(10);
			ask.answer(true);
			expect((await routed)?.candidate).to.equal("llm");
			expect(ask.asked).to.have.length(1);
			expect(ask.open).to.equal(0);
			r.service.dispose();
		});

		it("never asks about a model on the device, or one agreed to before", async () => {
			const ask = dialog();
			const store = memoryConsent();

			store.grant(catalog.opus["en-fr"].id);

			const r = consentRig("gpu", true, ROUTES, {
				askDownload: ask.askDownload,
				consent: store,
			});
			clock = r.clock;
			r.cached.add(catalog.llm.id);

			expect((await r.service.route("de", "en"))?.candidate).to.equal("llm");
			// The GPU model switched off: English to French falls to the OPUS pair.
			r.service.setSettings({
				switches: {llm: false, opus: true, nllb: true},
				devices: {...AUTO, opus: "cpu"},
			});
			expect((await r.service.route("en", "fr"))?.candidate).to.equal("opus:en-fr");
			expect(ask.asked).to.deep.equal([]);
			r.service.dispose();
		});

		it("not now: a cached model takes the request, and no second model is asked about", async () => {
			const ask = dialog();
			const r = consentRig("gpu", true, ROUTES, {askDownload: ask.askDownload});
			clock = r.clock;
			// Spanish to English: the LLM is a better class than the OPUS pair,
			// which is the one on the device.
			r.cached.add(catalog.opus["es-en"].copies.cpu?.source ?? "");

			const routed = r.service.route("es", "en");

			await r.clock.tickAsync(10);
			expect(ask.asked).to.deep.equal([catalog.llm.id]);
			ask.answer(false);
			expect((await routed)?.candidate).to.equal("opus:es-en");
			expect(await text(r.service.translate({...base, from: "es"}))).to.equal("seq:Hallo");
			expect(r.llm.calls.load).to.deep.equal([]);
			expect(ask.open).to.equal(0);
			expect(ask.asked).to.have.length(1);
			r.service.dispose();
		});

		it("not now with nothing on the device: the request fails naming the model, and nothing loads", async () => {
			const ask = dialog();
			const r = consentRig("gpu", true, ROUTES, {askDownload: ask.askDownload});
			clock = r.clock;
			const failed = text(r.service.translate({...base, purpose: "write"})).catch(
				(e: Error) => e.message
			);

			await r.clock.tickAsync(10);
			ask.answer(false);

			const message = await failed;

			expect(parseNeedsDownload(message)).to.deep.equal({
				id: catalog.llm.id,
				sizeBytes: catalog.llm.copies.gpu!.sizeBytes,
				label: catalog.llm.label,
				device: "gpu",
			});
			// The rest of the session: no question, the same answer, for any pair.
			expect(await r.service.resolve("fr", "en")).to.deep.include({route: null});
			// Each names the model its best class would download: Swahili is NLLB-first.
			expect((await r.service.resolve("en", "sw")).refused?.id).to.equal(catalog.nllb.id);
			expect(ask.asked).to.have.length(1);
			expect(r.llm.calls.load).to.deep.equal([]);
			expect(r.seq2seq.calls.load).to.deep.equal([]);
			r.service.dispose();
		});

		it("names the declined model even where a switch further down blocks the rest", async () => {
			const ask = dialog();
			const r = consentRig("gpu", true, ROUTES, {askDownload: ask.askDownload});
			clock = r.clock;
			// NLLB-200 off, as it ships: the walk's own last reason is that switch.
			r.service.setSettings({switches: {llm: true, opus: true, nllb: false}, devices: AUTO});

			const resolved = r.service.resolve("de", "en");

			await r.clock.tickAsync(10);
			ask.answer(false);
			expect((await resolved).refused?.id).to.equal(catalog.llm.id);
			r.service.dispose();
		});

		it("a reading queue of many lines asks nothing, fails them all with the reason, and pauses nothing", async () => {
			const ask = dialog();
			const r = consentRig("gpu", true, ROUTES, {askDownload: ask.askDownload});
			clock = r.clock;
			const {queue, updates, paused} = queueOn(r.service);

			for (let i = 1; i <= 2 * PAUSE_AFTER_FAILURES + 2; i++) {
				queue.enqueue(line(i, i % 2 ? "de" : "fr"));
			}

			await r.clock.tickAsync(10);
			expect(ask.asked).to.deep.equal([]);

			const failed = updates.filter(([, u]) => u.status === "failed");

			expect(failed).to.have.length(2 * PAUSE_AFTER_FAILURES + 2);

			for (const [, update] of failed) {
				expect(
					parseNeedsDownload(update.status === "failed" ? update.error : "")?.id
				).to.equal(catalog.llm.id);
			}

			expect(paused).to.deep.equal([]);
			expect(queue.paused("llm")).to.equal(false);
			expect(queue.paused("seq2seq")).to.equal(false);
			expect(ask.asked).to.have.length(0);
			queue.cancelAll();
			r.service.dispose();
		});

		it("a declined download reported by translate() counts toward no pause either", async () => {
			const updates: [number, QueueUpdate][] = [];
			const paused: string[] = [];
			const refusal = needsDownloadError(catalog.llm);
			const queue = new TranslateQueue({
				route: () => Promise.resolve({engine: "llm" as const, device: "gpu" as const}),
				async *translate() {
					await Promise.resolve();

					if (refusal) {
						throw new Error(refusal);
					}

					yield {id: 0, text: "", done: true};
				},
				priority: () => 0,
				arrivals: () => 0,
				onUpdate: (id, update) => updates.push([id, update]),
				onPause: (engine) => paused.push(engine),
			});

			for (let i = 1; i <= PAUSE_AFTER_FAILURES + 1; i++) {
				queue.enqueue(line(i));
			}

			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(updates.filter(([, u]) => u.status === "failed")).to.have.length(
				PAUSE_AFTER_FAILURES + 1
			);
			expect(paused).to.deep.equal([]);
			queue.cancelAll();
		});

		it("asks about one model at a time, and a no answers the one waiting behind it", async () => {
			const ask = dialog();
			const r = consentRig("gpu", true, ROUTES, {askDownload: ask.askDownload});
			clock = r.clock;
			const llm = r.service.resolve("de", "en");
			// Swahili is NLLB-first: a second model, asked about after the first.
			const nllb = r.service.resolve("en", "sw");

			await r.clock.tickAsync(10);
			// One dialog open, the second question waiting its turn.
			expect(ask.asked).to.deep.equal([catalog.llm.id]);
			ask.answer(false);
			await r.clock.tickAsync(10);
			expect((await llm).route).to.equal(null);
			expect((await nllb).refused?.id).to.equal(catalog.nllb.id);
			expect(ask.asked).to.have.length(1);
			r.service.dispose();
		});

		it("a Retry asks again; Settings' Download is a yes, and a delete takes it back", async () => {
			const ask = dialog();
			const store = memoryConsent();
			const r = consentRig("gpu", true, ROUTES, {
				askDownload: ask.askDownload,
				consent: store,
			});
			clock = r.clock;
			const first = r.service.resolve("de", "en");

			await r.clock.tickAsync(10);
			ask.answer(false);
			expect((await first).route).to.equal(null);

			r.service.forgetDeclines();

			const again = r.service.resolve("de", "en");

			await r.clock.tickAsync(10);
			expect(ask.asked).to.deep.equal([catalog.llm.id, catalog.llm.id]);
			ask.answer(false);
			await again;

			// Settings' Download: agreed to, downloaded, and the decline is over.
			await r.service.download(catalog.nllb, "cpu");
			expect(store.has(catalog.nllb.id)).to.equal(true);
			expect(store.has(`${catalog.nllb.id}@gpu`)).to.equal(false);
			await r.service.remove(catalog.nllb, "cpu");
			expect(store.has(catalog.nllb.id)).to.equal(false);
			r.service.dispose();
		});

		it("the CPU copy is asked about under <id>@cpu, and its yes does not cover the GPU copy", async () => {
			const ask = dialog();
			const store = memoryConsent();
			const r = consentRig("gpu", true, ROUTES, {
				askDownload: ask.askDownload,
				consent: store,
			});
			clock = r.clock;
			r.service.setSettings({
				switches: {llm: true, opus: true, nllb: true},
				devices: {...AUTO, llm: "cpu"},
			});
			const cpu = r.service.route("de", "en");

			await r.clock.tickAsync(10);
			expect(ask.asked).to.deep.equal([`${catalog.llm.id}@cpu`]);
			expect(ask.devices).to.deep.equal(["cpu"]);
			ask.answer(true);
			expect(await cpu).to.deep.include({candidate: "llm", device: "cpu"});
			expect(store.has(`${catalog.llm.id}@cpu`)).to.equal(true);
			expect(store.has(catalog.llm.id)).to.equal(false);

			r.service.setSettings({switches: {llm: true, opus: true, nllb: true}, devices: AUTO});
			const gpu = r.service.route("de", "en");

			await r.clock.tickAsync(10);
			// A GPU copy keeps the id it always had: existing yeses stand.
			expect(ask.asked).to.deep.equal([`${catalog.llm.id}@cpu`, catalog.llm.id]);
			ask.answer(true);
			expect(await gpu).to.deep.include({candidate: "llm", device: "gpu"});

			// Deleting the CPU copy takes back its yes alone.
			await r.service.remove(catalog.llm, "cpu");
			expect(store.has(`${catalog.llm.id}@cpu`)).to.equal(false);
			expect(store.has(catalog.llm.id)).to.equal(true);
			r.service.dispose();
		});

		it("a yes given before devices covers the seq2seq copy it was for, not the GPU copy", async () => {
			const ask = dialog();
			const store = memoryConsent();

			// NLLB-200 downloaded (and agreed to) when it ran on the CPU alone.
			store.grant(catalog.nllb.id);

			const r = consentRig(
				"gpu",
				true,
				{en: {sw: ["nllb", "llm"]}},
				{
					askDownload: ask.askDownload,
					consent: store,
				}
			);
			clock = r.clock;
			// Nothing on the device (a downloaded CPU copy would answer under
			// Auto without asking: router.ts `walkDevices`).
			const routed = r.service.route("sw", "en");

			await r.clock.tickAsync(10);
			// Auto on a computer wants the GPU copy first: a new download, asked about.
			expect(ask.asked).to.deep.equal([`${catalog.nllb.id}@gpu`]);
			expect(ask.devices).to.deep.equal(["gpu"]);
			ask.answer(false);
			// Not now: the CPU copy the old yes was for serves, unasked.
			expect(await routed).to.deep.include({candidate: "nllb", device: "cpu"});

			await r.service.remove(catalog.nllb, "cpu");
			expect(store.has(catalog.nllb.id)).to.equal(false);
			r.service.dispose();
		});

		it("the shipped catalog runs OPUS-MT and NLLB-200 on the CPU under Auto, never asking for a GPU copy", async () => {
			const ask = dialog();
			const shipped = buildCatalog();
			// A computer whose GPU binds 1 GiB with f16: either GPU copy would
			// fit it, were there one (translation-devices.md § Not in this build).
			const r = consentRig(
				"gpu",
				true,
				{en: {de: ["opus:de-en"], sw: ["nllb"]}},
				{askDownload: ask.askDownload},
				{catalog: shipped, maxBufferBytes: 1024 * 1024 * 1024}
			);
			clock = r.clock;

			const opus = r.service.route("de", "en");

			await r.clock.tickAsync(10);
			expect(ask.devices).to.deep.equal(["cpu"]);
			expect(ask.asked).to.deep.equal([shipped.opus["de-en"].id]);
			ask.answer(true);
			expect(await opus).to.deep.include({candidate: "opus:de-en", device: "cpu"});

			const nllb = r.service.route("sw", "en");

			await r.clock.tickAsync(10);
			expect(ask.devices).to.deep.equal(["cpu", "cpu"]);
			expect(ask.asked).to.deep.equal([shipped.opus["de-en"].id, shipped.nllb.id]);
			ask.answer(true);
			expect(await nllb).to.deep.include({candidate: "nllb", device: "cpu"});
			r.service.dispose();
		});

		it("without a dialog wired, every download goes ahead unasked", async () => {
			const r = consentRig("gpu");
			clock = r.clock;

			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			r.service.dispose();
		});
	});

	describe("quiet downloads", () => {
		function asker() {
			const asked: string[] = [];
			const askDownload = (ref: ModelRef) => {
				asked.push(ref.id);
				return Promise.resolve(false);
			};

			return {asked, askDownload};
		}

		it("downloads a small copy unasked", async () => {
			expect(catalog.opus["de-en"].copies.cpu!.sizeBytes).to.be.at.most(QUIET_DOWNLOAD_BYTES);

			const ask = asker();
			const r = rig("cpu", true, ROUTES, {askDownload: ask.askDownload});
			clock = r.clock;

			expect((await r.service.route("de", "en"))?.ref.engine).to.equal("seq2seq");
			expect(ask.asked).to.deep.equal([]);
			r.service.dispose();
		});

		it("a small copy the user removed stays removed: reading offers it, a yes brings it back", async () => {
			const ask = asker();
			const removed = memoryConsent();
			const r = rig("cpu", true, ROUTES, {askDownload: ask.askDownload, removed});
			clock = r.clock;
			const opus = catalog.opus["de-en"];

			expect((await r.service.route("de", "en"))?.ref.id).to.equal(opus.id);
			await r.service.remove(opus, "cpu");
			expect(removed.has(opus.id)).to.equal(true);

			// Reading never fetches it back quietly, small as it is: the
			// line is refused naming it, and nobody was asked.
			r.service.setSettings({switches: {llm: false, opus: true, nllb: false}, devices: AUTO});

			const quiet = await r.service.resolve("de", "en", null, {quiet: true});

			expect(quiet.route).to.equal(null);
			expect(quiet.refused?.id).to.equal(opus.id);
			expect(ask.asked).to.deep.equal([]);

			// The line's Download asks for it again: routed, and no longer removed.
			r.service.allowDownload(opus.id, "cpu");
			expect(removed.has(opus.id)).to.equal(false);
			expect(
				(await r.service.resolve("de", "en", null, {quiet: true})).route?.ref.id
			).to.equal(opus.id);
			r.service.dispose();
		});

		it("asks before a small copy on a metered connection", async () => {
			const metered = asker();
			const m = rig("cpu", true, ROUTES, {
				askDownload: metered.askDownload,
				metered: () => true,
			});
			clock = m.clock;

			await m.service.route("de", "en");
			expect(metered.asked).to.have.length.above(0);
			m.service.dispose();
		});

		it("never asks for a line read: it fails naming the model, and the line's yes routes it", async () => {
			const ask = asker();
			const r = rig("gpu", true, ROUTES, {askDownload: ask.askDownload});
			clock = r.clock;

			const quiet = await r.service.resolve("de", "en", null, {quiet: true});

			expect(quiet.route?.ref.engine ?? null).to.not.equal("llm");
			expect(ask.asked).to.deep.equal([]);

			// Every quiet route refused: the line names the language model.
			r.service.setSettings({switches: {llm: true, opus: false, nllb: false}, devices: AUTO});

			const refused = await r.service.resolve("de", "en", null, {quiet: true});

			expect(refused.route).to.equal(null);
			expect(refused.refused?.id).to.equal(catalog.llm.id);
			expect(ask.asked).to.deep.equal([]);

			// The line's Download is the yes.
			r.service.allowDownload(catalog.llm.id, refused.refusedDevice ?? undefined);
			expect(
				(await r.service.resolve("de", "en", null, {quiet: true})).route?.ref.id
			).to.equal(catalog.llm.id);
			expect(ask.asked).to.deep.equal([]);
			r.service.dispose();
		});
	});

	describe("per device", () => {
		const ON = {llm: true, opus: true, nllb: true};

		it("a request routed to the CPU copy loads that copy and carries the device", async () => {
			const r = rig("gpu");
			clock = r.clock;
			r.service.setSettings({switches: ON, devices: {...AUTO, llm: "cpu"}});

			expect(await r.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "cpu",
			});
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(r.llm.calls.devices).to.deep.equal(["cpu"]);
			expect(r.llm.calls.translate[0].device).to.equal("cpu");

			// Settings' Download of the GPU copy posts that copy's load.
			await r.service.download(catalog.llm, "gpu");
			expect(r.llm.calls.devices).to.deep.equal(["cpu", "gpu"]);
			r.service.dispose();
		});

		it("deleting the CPU copy leaves the GPU copy", async () => {
			const r = rig("gpu");
			clock = r.clock;
			r.cached.add(catalog.llm.id);
			r.service.setSettings({switches: ON, devices: {...AUTO, llm: "cpu"}});
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(r.llm.loadedOn()).to.equal("cpu");

			await r.service.remove(catalog.llm, "cpu");

			expect(r.deleted).to.deep.equal([`${catalog.llm.id}@cpu`]);
			// Loaded on the CPU: unloaded before its files went.
			expect(r.llm.calls.unload).to.equal(1);

			const views = await r.service.models();
			const copy = (device: string) =>
				views.find((v) => v.ref.id === catalog.llm.id && v.device === device);

			expect(copy("gpu")).to.include({cached: true, status: "ready"});
			expect(copy("cpu")).to.include({cached: false, status: "idle"});
			r.service.dispose();
		});

		it("deleting the CPU copy does not unload the GPU copy in memory", async () => {
			const r = rig("gpu");
			clock = r.clock;
			r.cached.add(catalog.llm.id);
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(r.llm.loadedOn()).to.equal("gpu");

			await r.service.remove(catalog.llm, "cpu");

			expect(r.deleted).to.deep.equal([`${catalog.llm.id}@cpu`]);
			expect(r.llm.calls.unload).to.equal(0);
			expect(r.llm.isLoaded(catalog.llm.id, "gpu")).to.equal(true);
			r.service.dispose();
		});

		it("a GPU load failure marks llm@gpu down; a CPU-pinned request still routes", async () => {
			// Two classes: a downloaded OPUS pair does not win over the language model's CPU copy.
			const r = rig("gpu", true, {en: {de: ["llm", "opus:de-en"]}});
			clock = r.clock;
			r.llm.failLoad = new Error("device lost");

			expect(await text(r.service.translate(base))).to.equal("seq:Hallo");
			expect((await r.service.route("de", "en"))?.candidate).to.equal("opus:de-en");

			r.service.setSettings({switches: ON, devices: {...AUTO, llm: "cpu"}});
			expect(await r.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "cpu",
			});
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(r.llm.calls.devices).to.deep.equal(["gpu", "cpu"]);

			// Back on Auto the GPU copy is still down for the session, and the
			// CPU copy the pinned request downloaded answers: a downloaded
			// copy joins Auto's walk (router.ts `walkDevices`).
			r.service.setSettings({switches: ON, devices: AUTO});
			expect(await r.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "cpu",
			});
			r.service.dispose();
		});

		it("Settings' download of one copy lifts that copy's down-mark alone", async () => {
			const r = rig("gpu", true, {en: {sw: ["nllb", "llm"]}});
			clock = r.clock;
			const original = r.seq2seq.load.bind(r.seq2seq);

			r.seq2seq.load = (ref, device, onProgress) =>
				ref.id === catalog.nllb.id
					? Promise.reject(new Error(`no ${device}`))
					: original(ref, device, onProgress);

			// Both copies fail: the next class takes it.
			expect(await text(r.service.translate({...base, from: "sw"}))).to.equal("llm:Hallo");
			r.seq2seq.load = original;

			await r.service.download(catalog.nllb, "cpu");

			// The CPU copy is back; the GPU copy's loss stands.
			expect(await r.service.route("sw", "en")).to.deep.include({
				candidate: "nllb",
				device: "cpu",
			});
			r.service.dispose();
		});

		it("a better class whose download fails on both copies under Auto falls to the next class", async () => {
			const r = rig("gpu", true, {en: {sw: ["nllb", "llm"]}});
			clock = r.clock;
			const devices: string[] = [];

			r.seq2seq.load = (ref, device) => {
				devices.push(device);

				return Promise.reject(new Error(`quota exceeded on ${device}`));
			};

			expect(await text(r.service.translate({...base, from: "sw"}))).to.equal("llm:Hallo");
			// The GPU copy, then the other device's copy, then the next class.
			expect(devices).to.deep.equal(["gpu", "cpu"]);
			expect((await r.service.route("sw", "en"))?.candidate).to.equal("llm");

			const views = await r.service.models();
			const copy = (device: string) =>
				views.find((v) => v.ref.id === catalog.nllb.id && v.device === device);

			expect(copy("gpu")?.error).to.equal("quota exceeded on gpu");
			expect(copy("cpu")?.error).to.equal("quota exceeded on cpu");
			r.service.dispose();
		});

		it("an idle CPU-loaded language model unloads after CPU_IDLE_UNLOAD_MS", async () => {
			const r = rig("gpu", true, {en: {de: ["llm"]}});
			clock = r.clock;
			r.service.setSettings({switches: ON, devices: {...AUTO, llm: "cpu"}});
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");

			await r.clock.tickAsync(GPU_IDLE_UNLOAD_MS);
			expect(r.workers[0].terminated).to.equal(false);
			expect(r.llm.calls.unload).to.equal(0);
			await r.clock.tickAsync(CPU_IDLE_UNLOAD_MS - GPU_IDLE_UNLOAD_MS - 1);
			expect(r.workers[0].terminated).to.equal(false);
			await r.clock.tickAsync(1);
			expect(r.workers[0].terminated).to.equal(true);
			r.service.dispose();
		});

		it("the model views list one row per copy", async () => {
			const r = rig("gpu");
			clock = r.clock;
			r.cached.add(`${catalog.nllb.id}@cpu`);
			const views = await r.service.models();
			const nllb = views.filter((v) => v.ref.id === catalog.nllb.id);

			expect(nllb.map((v) => [v.device, v.cached])).to.deep.equal([
				["gpu", false],
				["cpu", true],
			]);
			// The 4B has no CPU copy, so no CPU row.
			expect(
				views.filter((v) => v.ref.id === QWEN3_4B_ID).map((v) => v.device)
			).to.deep.equal(["gpu"]);
			r.service.dispose();
		});
	});

	// The language model fails on the GPU under Auto: the user is asked
	// whether to carry on on the CPU (translation-devices.md § Auto, the
	// amendment of 2026-11-01).
	describe("the GPU stopped: carry on on the CPU?", () => {
		const ON = {llm: true, opus: true, nllb: true};
		/** The language model alone serves German to English: no other class to fall to. */
		const LLM_ONLY: RouteTable = {en: {de: ["llm"]}};
		const LOST = gpuLost("Device was lost: out of memory", "generate failed");

		/** The question the test answers: what it was asked, and how to answer the next. */
		function question() {
			const asked: {ref: ModelRef; info: CpuFallbackInfo}[] = [];
			const answers: ((answer: CpuFallbackAnswer) => void)[] = [];
			const saved: string[] = [];

			const askCpuFallback = (ref: ModelRef, info: CpuFallbackInfo) => {
				asked.push({ref, info});

				return new Promise<CpuFallbackAnswer>((resolve) => answers.push(resolve));
			};

			const saveLlmDevice = (device: "cpu") => {
				saved.push(device);
			};

			const answer = (choice: CpuFallbackAnswer) => {
				const next = answers.shift();

				expect(next, "a question is open").to.not.equal(undefined);
				next!(choice);
			};

			return {
				asked,
				saved,
				askCpuFallback,
				saveLlmDevice,
				answer,
				get open() {
					return answers.length;
				},
			};
		}

		/** Every GPU load of the language model fails as a lost device does. */
		function gpuAlwaysFails(r: ReturnType<typeof rig>) {
			const original = r.llm.load.bind(r.llm);

			r.llm.load = (ref, device, onProgress) => {
				if (device === "gpu") {
					r.llm.calls.load.push(ref);
					r.llm.calls.devices.push(device);

					return Promise.reject(new Error(LOST));
				}

				return original(ref, device, onProgress);
			};
		}

		/** The reading queue as reader.ts builds it, deadline and all; `updates` by line id. */
		function readingQueue(
			r: ReturnType<typeof rig>,
			options: {lines?: string[]; staleGpuRoute?: boolean} = {}
		) {
			const updates: [number, QueueUpdate][] = [];
			const queue = new TranslateQueue({
				// `staleGpuRoute`: every line was routed to the GPU before the
				// answer (the queue keeps the device it was routed for).
				route: (from, to, hint) =>
					options.staleGpuRoute
						? Promise.resolve({engine: "llm" as const, device: "gpu" as const})
						: r.service
								.route(from, to, hint)
								.then((route) =>
									route ? {engine: route.ref.engine, device: route.device} : null
								),
				translate: (req, signal) => r.service.translate(req, signal),
				priority: () => 0,
				arrivals: () => 0,
				onUpdate: (id, update) => updates.push([id, update]),
				loadTicks: () => r.service.loadTicks(),
			});
			const texts = options.lines ?? ["Hallo"];

			texts.forEach((line, i) => {
				const p = protect(line);

				queue.enqueue({
					id: i + 1,
					chanId: 1,
					text: p.text,
					spans: p.spans,
					meta: p.meta,
					from: "de",
					to: "en",
					context: emptyContext(),
					arrivalsAtEnqueue: 0,
					single: texts.length === 1,
				});
			});

			const lastOf = (id: number) => updates.filter(([n]) => n === id).pop()?.[1];

			return {last: () => lastOf(1), lastOf};
		}

		/**
		 * The language model on the CPU keeps its first chunk back for `ms`;
		 * `once`, only on its first request (a cold start, then warm).
		 */
		function slowCpuStart(r: ReturnType<typeof rig>, ms: number, once = false) {
			const original = r.llm.translate.bind(r.llm);
			let held = false;

			r.llm.translate = async function* (req, signal) {
				if (req.device === "cpu" && !(once && held)) {
					held = true;
					await new Promise<void>((resolve) => setTimeout(resolve, ms));
				}

				yield* original(req, signal);
			};
		}

		async function failure(iterable: AsyncIterable<{text: string; done: boolean}>) {
			try {
				await text(iterable);
			} catch (e) {
				return (e as Error).message;
			}

			return null;
		}

		it("asks once, and Use the CPU this time carries the same request on to the CPU", async () => {
			const q = question();
			const downloads: string[] = [];
			const store = memoryConsent();
			const r = rig("gpu", true, LLM_ONLY, {
				askCpuFallback: q.askCpuFallback,
				saveLlmDevice: q.saveLlmDevice,
				askDownload(ref) {
					downloads.push(ref.id);

					return Promise.resolve(true);
				},
				consent: store,
			});
			clock = r.clock;
			// The GPU copy is on the device; the CPU copy is not.
			r.cached.add(`${catalog.llm.id}@gpu`);
			r.llm.failLoad = new Error(LOST);

			const result = text(r.service.translate(base));

			await r.clock.tickAsync(10);
			expect(q.asked).to.have.length(1);
			expect(q.asked[0].ref.id).to.equal(catalog.llm.id);
			expect(q.asked[0].info).to.deep.equal({
				cached: false,
				sizeBytes: catalog.llm.copies.cpu!.sizeBytes,
				reason: "Device was lost: out of memory",
			});
			q.answer("once");

			expect(await result).to.equal("llm:Hallo");
			expect(r.llm.calls.devices).to.deep.equal(["gpu", "cpu"]);
			// A yes is the CPU copy's download consent: no second question.
			expect(downloads).to.deep.equal([]);
			expect(store.has(`${catalog.llm.id}@cpu`)).to.equal(true);
			expect(q.saved).to.deep.equal([]);
			// For the rest of the session Auto takes the CPU after the GPU.
			expect(await r.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "cpu",
			});
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(q.asked).to.have.length(1);
			r.service.dispose();
		});

		it("says nothing of a reason the failure did not carry", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			// The GPU copy on the device: a plain failure of it asks.
			r.cached.add(`${catalog.llm.id}@gpu`);
			r.llm.failLoad = new Error("shader compilation failed");

			const result = text(r.service.translate(base));

			await r.clock.tickAsync(10);
			expect(q.asked[0].info).to.deep.include({cached: false, reason: null});
			q.answer("once");
			expect(await result).to.equal("llm:Hallo");
			r.service.dispose();
		});

		it("asks nothing when the CPU copy is on the device: Auto carries on there", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			// Both copies on the device (a tester's phone had the CPU copy from
			// Settings): the GPU copy runs first, and when it stops the
			// downloaded CPU copy takes the request without a full-screen
			// question.
			r.cached.add(catalog.llm.id);
			r.llm.failLoad = new Error(LOST);
			const ticks = r.service.loadTicks();

			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(q.asked).to.deep.equal([]);
			// Recorded as a yes: the carried-over request's deadline gets the
			// answer's fresh period, as after the question.
			expect(r.service.loadTicks()).to.be.above(ticks);
			expect(r.llm.calls.devices).to.deep.equal(["gpu", "cpu"]);
			r.service.dispose();
		});

		it("keeps the CPU's deadline moving after a GPU attempt that asked nothing", async () => {
			// A GPU download cut short asks nothing (it is not the GPU
			// stopping), and the downloaded CPU copy takes over: the caller
			// armed the GPU's deadline, so the attempt still ticks.
			const r = rig("gpu", true, LLM_ONLY);
			clock = r.clock;
			r.cached.add(`${catalog.llm.id}@cpu`);
			r.llm.failLoad = new Error("the download broke off");
			r.llm.loadTicks = 0;
			const ticks = r.service.loadTicks();

			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(r.llm.calls.devices).to.deep.equal(["gpu", "cpu"]);
			expect(r.service.loadTicks()).to.be.above(ticks);
			r.service.dispose();
		});

		it("remembers a lost GPU for the next page load, and Try the GPU again forgets it", async () => {
			let remembered = false;
			const gpuMemory = {
				lost: () => remembered,
				remember() {
					remembered = true;
				},
				forget() {
					remembered = false;
				},
			};
			const q = question();
			const first = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback, gpuMemory});
			clock = first.clock;
			first.llm.failLoad = new Error(LOST);

			const result = text(first.service.translate(base));

			await first.clock.tickAsync(10);
			q.answer("no");
			await result.catch(() => "");
			expect(remembered).to.equal(true);
			first.service.dispose();
			first.clock.restore();

			// The next load: the GPU is off, the tier with it, and Auto's
			// way in is the language model's CPU copy, after the table.
			const next = rig("gpu", true, LLM_ONLY, {gpuMemory});
			clock = next.clock;
			const masked = await next.service.capabilities();

			expect(masked.reasons).to.include("GPU_LOST");
			expect(masked.tier).to.equal("cpu");
			expect(await next.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "cpu",
			});

			const retried = await next.service.retryGpu();

			expect(retried.reasons).to.not.include("GPU_LOST");
			expect(retried.tier).to.equal("gpu");
			expect(remembered).to.equal(false);
			expect(await next.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "gpu",
			});
			next.service.dispose();
		});

		it("remembers a GPU lost while generating, not only while loading", async () => {
			let remembered = false;
			const gpuMemory = {
				lost: () => remembered,
				remember() {
					remembered = true;
				},
				forget() {
					remembered = false;
				},
			};
			const r = rig("gpu", true, LLM_ONLY, {gpuMemory});
			clock = r.clock;
			// A tester's phone: the device lost under the first generation,
			// which WebLLM reports as the request failing.
			r.llm.failTranslate = new Error(LOST);

			await text(r.service.translate(base)).catch(() => "");
			expect(remembered).to.equal(true);
			r.service.dispose();
		});

		it("a load that fails without the GPU being lost is not remembered", async () => {
			let remembered = false;
			const gpuMemory = {
				lost: () => remembered,
				remember() {
					remembered = true;
				},
				forget() {
					remembered = false;
				},
			};
			const r = rig("gpu", true, {en: {de: ["llm", "opus:de-en"]}}, {gpuMemory});
			clock = r.clock;
			r.llm.failLoad = new Error("the download broke off");

			await text(r.service.translate(base)).catch(() => "");
			expect(remembered).to.equal(false);
			r.service.dispose();
		});

		it("Always use the CPU here pins the setting through the store glue", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {
				askCpuFallback: q.askCpuFallback,
				saveLlmDevice: q.saveLlmDevice,
			});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			const result = text(r.service.translate(base));

			await r.clock.tickAsync(10);
			q.answer("always");
			expect(await result).to.equal("llm:Hallo");
			expect(q.saved).to.deep.equal(["cpu"]);
			expect(await r.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "cpu",
			});
			r.service.dispose();
		});

		it("Always with no model chosen keeps the model the device defaults to and its CPU load", async () => {
			const q = question();
			const r = rig(
				"gpu",
				true,
				LLM_ONLY,
				{askCpuFallback: q.askCpuFallback, saveLlmDevice: q.saveLlmDevice},
				// A device whose default is the 1.7B (the 4B needs 6 GiB reported).
				{selectedLlm: null, capability: {deviceMemoryGiB: 4}}
			);
			clock = r.clock;
			await r.service.capabilities();
			expect(r.service.catalog.llm.id).to.equal(QWEN3_1_7B_ID);
			r.llm.failLoad = new Error(LOST);

			const result = text(r.service.translate(base));

			await r.clock.tickAsync(10);
			q.answer("always");
			expect(await result).to.equal("llm:Hallo");
			expect(r.service.catalog.llm.id).to.equal(QWEN3_1_7B_ID);
			expect(r.llm.calls.devices).to.deep.equal(["gpu", "cpu"]);
			expect(r.llm.calls.unload).to.equal(0);
			r.service.dispose();
		});

		it("Not now fails the request as before, and the question is not asked again this session", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			const result = failure(r.service.translate(base));

			await r.clock.tickAsync(10);
			q.answer("no");
			expect(await result).to.match(new RegExp(`^${TRANSLATION_UNAVAILABLE}`));
			expect(r.llm.calls.devices).to.deep.equal(["gpu"]);

			// Settings' Download lifts the GPU copy's down-mark; it fails again.
			await r.service.download(catalog.llm, "gpu");
			r.llm.failLoad = new Error(LOST);
			r.llm.calls.devices.length = 0;
			// The download loaded it: unload so the next request loads again.
			await r.llm.unload();

			expect(await failure(r.service.translate(base))).to.match(
				new RegExp(`^${TRANSLATION_UNAVAILABLE}`)
			);
			expect(r.llm.calls.devices).to.deep.equal(["gpu"]);
			expect(q.asked).to.have.length(1);
			expect(q.open).to.equal(0);
			r.service.dispose();
		});

		it("a failed download of the GPU copy does not ask: the GPU never ran", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			// Not on the device, and the download fails short of done.
			r.llm.failLoad = new Error("QuotaExceededError: the cache is full");

			expect(await failure(r.service.translate(base))).to.match(
				new RegExp(`^${TRANSLATION_UNAVAILABLE}`)
			);
			expect(q.asked).to.deep.equal([]);
			r.service.dispose();
		});

		it("a GPU-loss reason asks even before the copy is on the device", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			const result = text(r.service.translate(base));

			await r.clock.tickAsync(10);
			expect(q.asked).to.have.length(1);
			q.answer("no");
			await failure(result);
			r.service.dispose();
		});

		it("a first generation failure (request-class) marks nothing down and asks nothing", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.cached.add(catalog.llm.id);
			r.llm.failTranslate = new Error("generation failed once");

			expect(await failure(r.service.translate(base))).to.equal("generation failed once");
			expect(q.asked).to.deep.equal([]);
			expect(await r.service.route("de", "en")).to.deep.include({
				candidate: "llm",
				device: "gpu",
			});
			r.service.dispose();
		});

		it("the composer's deadline does not run out while the question is open", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			const result = translateDraft(
				{
					translate: (req, signal) => r.service.translate(req, signal),
					setTimeout: (fn, ms) => setTimeout(fn, ms),
					clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
					loadTicks: () => r.service.loadTicks(),
				},
				{
					text: "Hallo",
					from: "de",
					to: "en",
					purpose: "write",
					context: emptyContext(),
					batches: false,
					device: "gpu",
					engine: "llm",
				},
				new AbortController().signal,
				() => {}
			);

			result.catch(() => {});
			await r.clock.tickAsync(10);
			expect(q.asked).to.have.length(1);
			await r.clock.tickAsync(WRITE_TIMEOUT_MS * 3);
			q.answer("once");
			await r.clock.tickAsync(10);
			expect(await result).to.equal("llm:Hallo");
			r.service.dispose();
		});

		it("a request carried on to the CPU outlives its GPU deadline until its first chunk", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);
			// A cold CPU start: the first token after 200 s, past the
			// two minutes the reading queue armed for the GPU.
			slowCpuStart(r, 200 * 1000);

			const line = readingQueue(r);

			// Answered just before the deadline would have expired: the
			// answer's own tick buys one period, which a cold start outlasts.
			await r.clock.tickAsync(REQUEST_TIMEOUT_MS - 50);
			expect(q.open).to.equal(1);
			q.answer("once");
			await r.clock.tickAsync(200 * 1000 + 100);
			expect(line.last()).to.deep.include({status: "done", text: "llm:Hallo"});
			r.service.dispose();
		});

		it("a carried-over request still times out within CPU_REQUEST_TIMEOUT_MS of the answer", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);
			slowCpuStart(r, CPU_REQUEST_TIMEOUT_MS + 60 * 1000);

			const line = readingQueue(r);

			await r.clock.tickAsync(REQUEST_TIMEOUT_MS - 50);
			q.answer("once");
			await r.clock.tickAsync(CPU_REQUEST_TIMEOUT_MS + 1000);
			expect(line.last()).to.deep.include({status: "failed"});
			r.service.dispose();
		});

		it("about four minutes, even answered a minute before a deadline check and with timers late", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);
			slowCpuStart(r, 225 * 1000);

			const line = readingQueue(r);

			// The queue armed its deadline at about 0; answered 61 s before
			// its first check, so the check right after the half-period tick
			// is the one that must still see a fresh tick.
			await r.clock.tickAsync(REQUEST_TIMEOUT_MS - 61 * 1000);
			q.answer("once");
			await r.clock.tickAsync(0);
			// Timers in a page fire late: every tick's own clock reading runs
			// a little ahead of the moment it was scheduled for.
			r.clock.setSystemTime(Date.now() + 5);
			await r.clock.tickAsync(225 * 1000 + 100);
			expect(line.last()).to.deep.include({status: "done", text: "llm:Hallo"});
			r.service.dispose();
		});

		it("a line routed to the GPU before the answer, run after it on a cold CPU, is kept alive", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			// The carried-over batch is refused before the CPU model loads.
			const batch = failure(
				r.service.translate({...base, text: "", lines: ["1", "2", "3", "4", "5", "6"]})
			);

			await r.clock.tickAsync(10);
			q.answer("once");
			expect(await batch).to.equal(BATCH_REFUSED);

			// A 2-line group the queue routed to the GPU: a GPU deadline,
			// and its first chunk 150 s into a cold CPU start whose load
			// reports no progress (none to re-arm the deadline with).
			slowCpuStart(r, 150 * 1000, true);
			r.llm.loadTicks = 0;

			const group = readingQueue(r, {lines: ["Eins", "Zwei"], staleGpuRoute: true});

			await r.clock.tickAsync(150 * 1000 + 1000);
			expect(group.lastOf(1)).to.deep.include({status: "done"});
			expect(group.lastOf(2)).to.deep.include({status: "done"});
			r.service.dispose();
		});

		it("a warm CPU request under the yes still moves the counter with each chunk", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			const first = text(r.service.translate(base));

			await r.clock.tickAsync(10);
			q.answer("once");
			await first;

			const ticks = r.service.loadTicks();

			expect(await text(r.service.translate({...base, text: "Welt"}))).to.equal("llm:Welt");
			expect(r.service.loadTicks()).to.be.greaterThan(ticks);
			r.service.dispose();
		});

		it("is never asked while the language model is pinned to the GPU", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.service.setSettings({switches: ON, devices: {...AUTO, llm: "gpu"}});
			r.llm.failLoad = new Error(LOST);

			expect(await failure(r.service.translate(base))).to.match(
				new RegExp(`^${TRANSLATION_UNAVAILABLE}`)
			);
			expect(q.asked).to.deep.equal([]);
			r.service.dispose();
		});

		for (const [name, over] of [
			["on an iPhone or iPad", {appleMobile: true}],
			["without Memory64", {reasons: ["NO_MEMORY64"]}],
		] as [string, Partial<Capability>][]) {
			it(`is never asked where the CPU copy cannot run: ${name}`, async () => {
				const q = question();
				const r = rig(
					"gpu",
					true,
					LLM_ONLY,
					{askCpuFallback: q.askCpuFallback},
					{capability: over}
				);
				clock = r.clock;
				r.llm.failLoad = new Error(LOST);

				expect(await failure(r.service.translate(base))).to.match(
					new RegExp(`^${TRANSLATION_UNAVAILABLE}`)
				);
				expect(q.asked).to.deep.equal([]);
				r.service.dispose();
			});
		}

		it("is never asked for the 4B, which has no CPU copy", async () => {
			const q = question();
			const r = rig(
				"gpu",
				true,
				LLM_ONLY,
				{askCpuFallback: q.askCpuFallback},
				{catalog: buildCatalog({seq2seqGpu: true}, QWEN3_4B_ID), selectedLlm: QWEN3_4B_ID}
			);
			clock = r.clock;
			expect(r.service.catalog.llm.id).to.equal(QWEN3_4B_ID);
			r.llm.failLoad = new Error(LOST);

			expect(await failure(r.service.translate(base))).to.match(
				new RegExp(`^${TRANSLATION_UNAVAILABLE}`)
			);
			expect(q.asked).to.deep.equal([]);
			r.service.dispose();
		});

		it("without the hook nothing is asked and the request fails as before", async () => {
			const r = rig("gpu", true, LLM_ONLY);
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			expect(await failure(r.service.translate(base))).to.match(
				new RegExp(`^${TRANSLATION_UNAVAILABLE}`)
			);
			expect(r.llm.calls.devices).to.deep.equal(["gpu"]);
			r.service.dispose();
		});

		it("two requests failing at once share one question, and both carry on", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			gpuAlwaysFails(r);

			const first = text(r.service.translate(base));
			const second = text(r.service.translate({...base, text: "Welt"}));

			await r.clock.tickAsync(10);
			expect(q.asked).to.have.length(1);
			// A request routed while the question is open waits for it too.
			const third = text(r.service.translate({...base, text: "Drei"}));

			await r.clock.tickAsync(10);
			expect(q.asked).to.have.length(1);
			q.answer("once");

			expect(await Promise.all([first, second, third])).to.deep.equal([
				"llm:Hallo",
				"llm:Welt",
				"llm:Drei",
			]);
			expect(q.asked).to.have.length(1);
			r.service.dispose();
		});

		it("a batch made for the GPU is refused on the CPU, for the queue to send line by line", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			const lines = ["Eins", "Zwei", "Drei", "Vier", "Fünf", "Sechs"];
			const result = failure(r.service.translate({...base, text: "", lines}));

			await r.clock.tickAsync(10);
			q.answer("once");
			expect(await result).to.equal(BATCH_REFUSED);
			expect(r.llm.calls.translate.filter((req) => req.device === "cpu")).to.deep.equal([]);

			// One line at a time, it runs on the CPU.
			expect(await text(r.service.translate({...base, text: "Eins"}))).to.equal("llm:Eins");
			r.service.dispose();
		});

		it("the request's deadline does not run out while the question is open", async () => {
			const q = question();
			const r = rig("gpu", true, LLM_ONLY, {askCpuFallback: q.askCpuFallback});
			clock = r.clock;
			r.llm.failLoad = new Error(LOST);

			const updates: [number, QueueUpdate][] = [];
			const queue = new TranslateQueue({
				route: (from, to, hint) =>
					r.service
						.route(from, to, hint)
						.then((route) =>
							route ? {engine: route.ref.engine, device: route.device} : null
						),
				translate: (req, signal) => r.service.translate(req, signal),
				priority: () => 0,
				arrivals: () => 0,
				onUpdate: (id, update) => updates.push([id, update]),
				loadTicks: () => r.service.loadTicks(),
			});
			const p = protect("Hallo");

			queue.enqueue({
				id: 1,
				chanId: 1,
				text: p.text,
				spans: p.spans,
				meta: p.meta,
				from: "de",
				to: "en",
				context: emptyContext(),
				arrivalsAtEnqueue: 0,
				single: true,
			});
			await r.clock.tickAsync(10);
			expect(q.asked).to.have.length(1);

			// The user takes their time.
			await r.clock.tickAsync(REQUEST_TIMEOUT_MS * 3);
			q.answer("once");
			await r.clock.tickAsync(10);

			const last = updates.filter(([id]) => id === 1).pop()?.[1];

			expect(last).to.deep.include({status: "done", text: "llm:Hallo"});
			r.service.dispose();
		});
	});

	describe("NLLB-200 opt-in", () => {
		it("off: a pair NLLB would lead goes to the GPU model, and none goes to NLLB", async () => {
			const r = rig("gpu", true, {en: {sw: ["nllb", "llm"]}, "*": {"*": ["nllb"]}});
			clock = r.clock;
			r.service.setSettings({switches: {llm: true, opus: true, nllb: false}, devices: AUTO});

			expect(await text(r.service.translate({...base, from: "sw"}))).to.equal("llm:Hallo");
			expect((await r.service.route("ja", "ko"))?.candidate ?? null).to.equal(null);
			expect(r.seq2seq.calls.load).to.deep.equal([]);

			r.service.setSettings({switches: {llm: true, opus: true, nllb: true}, devices: AUTO});
			expect((await r.service.route("sw", "en"))?.candidate).to.equal("nllb");
			r.service.dispose();
		});
	});

	describe("switched off by the user (translate/switch.ts)", () => {
		function line(i: number) {
			const p = protect(`Zeile ${i}`);

			return {
				id: i,
				chanId: 1,
				text: p.text,
				spans: p.spans,
				meta: p.meta,
				from: "de",
				to: "en",
				context: emptyContext(),
				arrivalsAtEnqueue: 0,
				single: true,
			};
		}

		/**
		 * The app's wiring (translate/index.ts and reader.ts) over a rig's
		 * service: the switch hands it out while `on` says so, the reader's
		 * stop cancels its queue when it goes off, and the switch then
		 * disposes it.
		 */
		function switched(r: ReturnType<typeof rig>) {
			const state = {on: true};
			const updates: [number, QueueUpdate][] = [];
			const paused: string[] = [];
			let queue: TranslateQueue | null = null;
			const sw = new TranslationSwitch<TranslateService>({
				on: () => state.on,
				create: () => r.service,
				destroy: (service) => service.dispose(),
			});

			sw.onChange((on) => {
				if (!on) {
					queue?.cancelAll();
					queue = null;
				}
			});

			const queueFor = () => {
				const service = sw.service();

				if (!service) {
					return null;
				}

				queue ??= new TranslateQueue({
					route: (from, to, hint) =>
						service
							.route(from, to, hint)
							.then((route) =>
								route ? {engine: route.ref.engine, device: route.device} : null
							),
					translate: (req, signal) => service.translate(req, signal),
					priority: () => 0,
					arrivals: () => 0,
					onUpdate: (id, update) => updates.push([id, update]),
					onPause: (engine) => paused.push(engine),
				});

				return queue;
			};

			return {state, sw, updates, paused, queueFor};
		}

		it("off drops every line the queue holds, in flight or waiting, counts no failure, and terminates the worker", async () => {
			const r = rig("gpu");
			clock = r.clock;
			const release = gateLlm(r);
			const s = switched(r);

			for (let i = 1; i <= 4; i++) {
				s.queueFor()!.enqueue(line(i));
			}

			await r.clock.tickAsync(50);
			// The first line is with the engine (its model loaded, its request
			// held at the gate); the others wait behind it.
			expect(r.llm.calls.load).to.have.length(1);
			expect(r.workers.some((w) => !w.terminated)).to.equal(true);

			s.state.on = false;
			s.sw.sync();
			release();
			await r.clock.tickAsync(REQUEST_TIMEOUT_MS * 2);

			// Each line's last word is "dropped", and none was ever failed or done.
			const last = new Map<number, string>();

			for (const [id, update] of s.updates) {
				last.set(id, update.status);
			}

			expect([...last.entries()].sort(([a], [b]) => a - b)).to.deep.equal([
				[1, "dropped"],
				[2, "dropped"],
				[3, "dropped"],
				[4, "dropped"],
			]);
			expect(
				s.updates.filter(([, u]) => u.status === "failed" || u.status === "done")
			).to.deep.equal([]);
			expect(s.paused).to.deep.equal([]);
			// Nothing waiting was handed to the engine after the stop.
			expect(r.llm.calls.translate.length).to.be.at.most(1);
			expect(r.workers.every((w) => w.terminated)).to.equal(true);
			// Nothing is handed out while off, so nothing can be queued.
			expect(s.queueFor()).to.equal(null);
		});

		it("a disposed service routes nothing, probes nothing and asks no question", async () => {
			const asked: string[] = [];
			const r = rig("gpu", true, ROUTES, {
				askDownload(ref) {
					asked.push(ref.id);
					return Promise.resolve(true);
				},
				consent: memoryConsent(),
			});
			clock = r.clock;
			r.service.dispose();

			const resolution = await r.service.resolve("de", "en");

			expect(resolution.route).to.equal(null);
			expect(asked).to.deep.equal([]);
			expect(r.probes).to.equal(0);
			expect(r.workers).to.have.length(0);
		});

		it("a service disposed while its route waits asks no question once the wait is over", async () => {
			const asked: string[] = [];
			const r = rig("gpu", true, ROUTES, {
				askDownload(ref) {
					asked.push(ref.id);
					return Promise.resolve(true);
				},
				consent: memoryConsent(),
			});
			clock = r.clock;

			const resolving = r.service.resolve("de", "en");

			r.service.dispose();
			await r.clock.tickAsync(CACHE_WAIT_MS + 10);

			expect((await resolving).route).to.equal(null);
			expect(asked).to.deep.equal([]);
		});
	});

	it("a worker nothing needs any more finishes deleting the files no model reads first", async () => {
		const r = rig();

		clock = r.clock;
		r.service.setInUse(() => false);
		const done = r.tidy();
		const asked = r.service.models();

		await r.clock.tickAsync(1000);
		expect(r.workers[0].terminated).to.equal(false);
		done();
		await asked;
		await r.clock.tickAsync(10);
		expect(r.workers[0].terminated).to.equal(true);
	});

	describe("system translator", () => {
		// The language model's download needs a yes (it is 1 GB, far past a
		// quiet download), which this rig gives whenever it is asked: what
		// it counts is whether the table or the system's sheet came first.
		function appleRig(
			status: Record<string, "installed" | "supported" | "unsupported">,
			deps: Pick<ServiceDeps, "onApplePack" | "onApplePackInstalled"> = {}
		) {
			const bridge = fakeBridge(status);
			const asked: string[] = [];
			// German without its OPUS pair: only downloads that need a yes.
			const r = rig(
				"gpu",
				true,
				{...ROUTES, en: {...ROUTES.en, de: ["llm", "nllb"]}},
				{
					apple: new AppleTranslator(bridge.deps),
					askDownload(ref: ModelRef, device: Device) {
						asked.push(`${ref.id}@${device}`);

						return Promise.resolve(true);
					},
					...deps,
				}
			);

			clock = r.clock;

			return {...r, bridge, asked};
		}

		function appleRigWith(
			routes: RouteTable,
			status: Record<string, "installed" | "supported" | "unsupported">
		) {
			const bridge = fakeBridge(status);
			const r = rig("gpu", true, routes, {
				apple: new AppleTranslator(bridge.deps),
				askDownload: () => Promise.resolve(true),
			});

			clock = r.clock;

			return {...r, bridge};
		}

		it("takes a pair whose pack is installed ahead of the route table, loading no model", async () => {
			const r = appleRig({"de>en": "installed"});

			expect((await r.service.route("de", "en"))?.candidate).to.equal("apple");
			expect(await text(r.service.translate(base))).to.equal("[Hallo]");
			expect(r.llm.calls.load).to.deep.equal([]);
			expect(r.workers).to.have.length(0);
			r.service.dispose();
		});

		it("the language model preferred comes ahead of it, which then takes what the model cannot", async () => {
			const r = appleRig({"de>en": "installed"});

			r.service.setSettings({
				switches: {llm: true, opus: true, nllb: true},
				devices: AUTO,
				prefer: "llm",
			});
			expect((await r.service.route("de", "en"))?.candidate).to.equal("llm");
			expect(r.bridge.calls.filter((c) => c.method === "translate")).to.have.length(0);

			// The language model switched off: the system translator, as before.
			r.service.setSettings({
				switches: {llm: false, opus: true, nllb: true},
				devices: AUTO,
				prefer: "llm",
			});
			expect((await r.service.route("de", "en"))?.candidate).to.equal("apple");
			r.service.dispose();
		});

		const write = {...base, purpose: "write" as const};

		it("offers a missing pack once: downloaded, the pair is Apple's", async () => {
			const r = appleRig({"de>en": "supported"});

			expect(await text(r.service.translate(write))).to.equal("[Hallo]");
			expect(r.bridge.calls.filter((c) => c.method === "prepare")).to.have.length(1);
			r.service.dispose();
		});

		it("leaves a declined pack, and a polish, to the table", async () => {
			const r = appleRig({"de>en": "supported", "en>en": "installed"});

			r.bridge.sheet = "decline";
			expect(await text(r.service.translate(write))).to.equal("llm:Hallo");
			expect(await text(r.service.translate(write))).to.equal("llm:Hallo");
			expect(r.bridge.calls.filter((c) => c.method === "prepare")).to.have.length(1);
			expect((await r.service.route("en", "en"))?.candidate).to.equal("llm");
			r.service.dispose();
		});

		it("never opens the sheet for a line read: a model on the device translates it, and the pair is reported", async () => {
			const noted: string[] = [];
			const r = appleRig(
				{"de>en": "supported"},
				{onApplePack: (from, to) => noted.push(`${from}>${to}`)}
			);

			r.cached.add(r.service.catalog.llm.id);
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(r.bridge.calls.filter((c) => c.method === "prepare")).to.have.length(0);
			expect(noted).to.deep.equal(["de>en"]);
			expect(r.asked).to.deep.equal([]);
			r.service.dispose();
		});

		it("offers the pack on a line read, ahead of a download that needs a yes", async () => {
			const r = appleRig({"de>en": "supported"});

			expect(await text(r.service.translate(base)).catch((e: Error) => e.message)).to.equal(
				applePackError("de", "en")
			);
			expect(parseApplePack(applePackError("de", "en"))).to.deep.equal({
				from: "de",
				to: "en",
			});
			expect(r.asked, "nothing asked while reading").to.deep.equal([]);
			expect(r.bridge.calls.filter((c) => c.method === "prepare")).to.have.length(0);
			r.service.dispose();
		});

		it("offers the sheet ahead of a download that needs a yes, and no question while it is installed", async () => {
			const r = appleRig({"de>en": "supported"});

			expect(await text(r.service.translate(write))).to.equal("[Hallo]");
			expect(r.asked).to.deep.equal([]);
			r.service.dispose();
		});

		it("a small model that downloads unasked comes ahead of the sheet", async () => {
			const opusFirst: RouteTable = {en: {de: ["opus:de-en", "llm"]}};
			const s = appleRigWith(opusFirst, {"de>en": "supported"});

			expect(await text(s.service.translate(write))).to.equal("seq:Hallo");
			expect(s.bridge.calls.filter((c) => c.method === "prepare")).to.have.length(0);
			s.service.dispose();
		});

		describe("the small models its installed packs cover", () => {
			const marian = buildCatalog({
				cpu: {opus: {"en-fr": {model: "x/marian-fr"}, "fr-en": {model: "x/marian-fr"}}},
			});

			function coveredRig(
				status: Record<string, "installed" | "supported" | "unsupported">,
				cached: string[],
				shape: {catalog?: ModelCatalog} = {},
				routes: RouteTable = ROUTES
			) {
				const bridge = fakeBridge(status);
				const consent = memoryConsent();
				const removed = memoryConsent();
				const r = rig(
					"gpu",
					true,
					routes,
					{
						apple: new AppleTranslator(bridge.deps),
						askDownload: () => Promise.resolve(true),
						consent,
						removed,
					} as Partial<ServiceDeps>,
					shape
				);

				clock = r.clock;
				cached.forEach((id) => r.cached.add(id));

				return {...r, bridge, consent, removed};
			}

			const opus = (pairKey: string) => catalog.opus[pairKey];
			const copy = (pairKey: string) =>
				`${opus(pairKey).copies.cpu?.source ?? opus(pairKey).id}@cpu`;

			it("go a while after the page starts, before anything was translated", async () => {
				const r = coveredRig({"de>en": "installed"}, [copy("de-en")]);

				expect(r.workers).to.have.length(0);
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.deleted).to.deep.equal([`${opus("de-en").id}@cpu`]);
				r.service.dispose();
			});

			it("stay where the pack is only downloadable, or there is none", async () => {
				const r = coveredRig(
					{"de>en": "installed", "fr>en": "supported", "es>en": "unsupported"},
					[copy("fr-en"), copy("es-en")]
				);

				await text(r.service.translate(base));
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.workers).to.have.length(1);
				expect(r.deleted).to.deep.equal([]);
				r.service.dispose();
			});

			it("start no worker with the system translator switched off", async () => {
				const r = coveredRig({"de>en": "installed"}, [copy("de-en")]);

				r.service.setSettings({
					switches: {llm: true, opus: true, nllb: true},
					devices: AUTO,
					system: false,
				});
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.workers).to.have.length(0);
				r.service.dispose();
			});

			it("never take the language model or NLLB-200 with them", async () => {
				const r = coveredRig({"de>en": "installed"}, [QWEN3_1_7B_ID, catalog.nllb.id]);

				await text(r.service.translate(base));
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.deleted).to.deep.equal([]);
				r.service.dispose();
			});

			it("a repo that serves both directions stays until both are covered", async () => {
				const one = coveredRig({"fr>en": "installed"}, ["x/marian-fr"], {catalog: marian});

				await text(one.service.translate({...base, from: "fr"}));
				await one.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(one.deleted).to.deep.equal([]);
				one.service.dispose();
				one.clock.restore();

				const both = coveredRig(
					{"fr>en": "installed", "en>fr": "installed"},
					["x/marian-fr"],
					{catalog: marian}
				);

				await text(both.service.translate({...base, from: "fr"}));
				await both.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(both.deleted).to.have.length(1);
				both.service.dispose();
			});

			for (const [what, settings] of [
				["the system translator is switched off", {system: false}],
				["the language model is preferred", {prefer: "llm" as const}],
			] as const) {
				it(`stay when ${what} before the sweep`, async () => {
					const r = coveredRig({"de>en": "installed"}, [copy("de-en")]);

					await text(r.service.translate(base));
					r.service.setSettings({
						switches: {llm: true, opus: true, nllb: true},
						devices: AUTO,
						...settings,
					});
					await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
					expect(r.deleted).to.deep.equal([]);
					r.service.dispose();
				});
			}

			it("are asked about before they download again, as after a Remove", async () => {
				const r = coveredRig({"de>en": "installed"}, [copy("de-en")]);
				const id = opus("de-en").id;

				r.consent.grant(id);
				await text(r.service.translate(base));
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.deleted).to.have.length(1);
				expect(r.consent.has(id)).to.equal(false);
				expect(r.removed.has(id)).to.equal(true);
				r.service.dispose();
			});

			it("stay when Settings downloaded them on this page load", async () => {
				const r = coveredRig({"de>en": "installed"}, []);

				await r.service.download(opus("de-en"), "cpu");
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.deleted).to.deep.equal([]);
				r.service.dispose();
			});

			it("stay when a route names them for another pair", async () => {
				const routes: RouteTable = {...ROUTES, en: {...ROUTES.en, gsw: ["opus:de-en"]}};
				const r = coveredRig({"de>en": "installed"}, [copy("de-en")], {}, routes);

				await text(r.service.translate(base));
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.deleted).to.deep.equal([]);
				r.service.dispose();
			});

			it("ask the system translator afresh: a pack deleted since stays a fallback", async () => {
				const r = coveredRig({"de>en": "installed"}, [copy("de-en")]);

				await text(r.service.translate(base));
				r.bridge.status["de>en"] = "supported";
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.deleted).to.deep.equal([]);
				r.service.dispose();
			});

			it("a service disposed before the sweep starts no worker", async () => {
				const r = coveredRig({"de>en": "installed"}, [copy("de-en")]);

				await text(r.service.translate(base));
				r.service.dispose();
				await r.clock.tickAsync(COVERED_SWEEP_MS + 10);
				expect(r.workers).to.have.length(0);
				expect(r.deleted).to.deep.equal([]);
			});
		});

		it("an installed pack tells whatever offered it", async () => {
			const installed: string[] = [];
			const r = appleRig(
				{"de>en": "installed"},
				{onApplePackInstalled: (from, to) => installed.push(`${from}>${to}`)}
			);

			expect(await text(r.service.translate(base))).to.equal("[Hallo]");
			expect(installed).to.deep.equal(["de>en"]);
			r.service.dispose();
		});

		it("takes the source hint as the source, and leaves a request with neither to the table", async () => {
			const r = appleRig({"de>en": "installed"});
			const hinted = {...base, from: null, context: {...emptyContext(), sourceHint: "de"}};

			expect(await text(r.service.translate(hinted))).to.equal("[Hallo]");
			expect(r.bridge.calls.at(-1)?.options.from).to.equal("de");
			expect((await r.service.route(null, "en"))?.candidate).to.equal("llm");
			r.service.dispose();
		});

		it("a failed translation falls through to the table and takes the engine out for the session", async () => {
			const r = appleRig({"de>en": "installed"});

			// On the device: the line read takes it with no question.
			r.cached.add(r.service.catalog.llm.id);

			r.bridge.reject = "failed";
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect((await r.service.route("de", "en"))?.candidate).to.equal("llm");
			r.service.dispose();
		});

		it("a pack gone since its status was asked routes elsewhere, without taking the engine out", async () => {
			const r = appleRig({"de>en": "installed", "fr>en": "installed"});

			// On the device: the line read takes it with no question.
			r.cached.add(r.service.catalog.llm.id);

			await r.service.route("de", "en");
			r.bridge.status["de>en"] = "supported";
			r.bridge.reject = "notInstalled";
			// Offered again, and declined this time.
			r.bridge.sheet = "decline";
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect((await r.service.route("fr", "en"))?.candidate).to.equal("apple");
			r.service.dispose();
		});

		it("switched off, the table routes every request", async () => {
			const r = appleRig({"de>en": "installed"});

			// On the device: the line read takes it with no question.
			r.cached.add(r.service.catalog.llm.id);

			r.service.setSettings({
				switches: {llm: true, opus: true, nllb: true},
				devices: AUTO,
				system: false,
			});
			expect(await text(r.service.translate(base))).to.equal("llm:Hallo");
			expect(r.bridge.calls).to.deep.equal([]);
			r.service.dispose();
		});

		it("switched off while a sheet waits its turn, the sheet is never shown", async () => {
			const r = appleRig({"de>en": "supported", "fr>en": "supported"});
			let close = () => {};
			const invoke = r.bridge.deps.invoke.bind(r.bridge.deps);

			r.bridge.deps.invoke = <T>(method: string, options: Record<string, unknown>) =>
				method === "prepare" && options.from === "de"
					? new Promise<void>((resolve) => (close = resolve)).then(() =>
							invoke<T>(method, options)
					  )
					: invoke<T>(method, options);

			const de = r.service.route("de", "en");
			const fr = r.service.route("fr", "en");

			for (let i = 0; i < 50; i++) {
				await Promise.resolve();
			}
			r.service.setSettings({
				switches: {llm: true, opus: true, nllb: true},
				devices: AUTO,
				system: false,
			});
			close();
			expect((await de)?.candidate).to.equal("llm");
			expect((await fr)?.candidate).to.not.equal("apple");
			expect(r.bridge.calls.filter((c) => c.method === "prepare")).to.have.length(1);
			r.service.dispose();
		});

		it("disposed while a sheet waits its turn, the sheet is never shown", async () => {
			const r = appleRig({"de>en": "supported", "fr>en": "supported"});
			let close = () => {};
			const invoke = r.bridge.deps.invoke.bind(r.bridge.deps);

			r.bridge.deps.invoke = <T>(method: string, options: Record<string, unknown>) =>
				method === "prepare" && options.from === "de"
					? new Promise<void>((resolve) => (close = resolve)).then(() =>
							invoke<T>(method, options)
					  )
					: invoke<T>(method, options);

			const de = r.service.route("de", "en");
			const fr = r.service.route("fr", "en");

			for (let i = 0; i < 50; i++) {
				await Promise.resolve();
			}
			r.service.dispose();
			close();
			await Promise.allSettled([de, fr]);
			expect(r.bridge.calls.filter((c) => c.method === "prepare")).to.have.length(1);
		});

		// The ladder's Apple steps (translation.md § The ladder, steps 1
		// to 3), enumerated: installed, the system's;
		// downloadable, whatever is on the device or downloads unasked
		// first, then the pack (offered on the line read, the sheet asked
		// by name), then the table's downloads; not offered, the table.
		// The router's own steps after it are routingMatrix.ts's.
		describe("the ladder's Apple steps, every case", () => {
			const afternetPairs = ["ko-en", "en-ko"];
			const afternetOptions = {
				cpu: {
					opus: Object.fromEntries(
						afternetPairs.map((pair) => [
							pair,
							{
								model: "seance-mt/marian-ko",
								token: pair === "en-ko" ? ">>kor<<" : ">>eng<<",
								name: "AfterNET MT",
								sizeBytes: 30_000_000,
							},
						])
					),
				},
			};
			const deploys = [
				{
					name: "shipped",
					catalog: buildCatalog({seq2seqGpu: true}),
					routes: DEFAULT_ROUTES,
				},
				{
					name: "AfterNET",
					catalog: buildCatalog({...afternetOptions, seq2seqGpu: true}),
					routes: mergeRoutes(DEFAULT_ROUTES, {
						en: {ko: [["opus:ko-en", "llm"], "nllb"]},
						ko: {en: [["opus:en-ko", "llm"], "nllb"]},
					}),
				},
			];
			type Outcome = "apple" | "seq" | "llm" | "pack" | "needsDownload" | "none";

			interface AppleCase {
				deploy: (typeof deploys)[number];
				from: string;
				status: "installed" | "supported" | "unsupported";
				llmOn: boolean;
				llmCached: boolean;
				purpose: "read" | "write";
				sheet: "install" | "decline";
			}

			function expected(c: AppleCase): Outcome {
				const pair = `${c.from}-en`;
				const small =
					// Every build ships OPUS-MT's pairs and AfterNET MT's (ko among them).
					["de-en", "fr-en", "es-en", "it-en", "nl-en", "ru-en", "ko-en"].includes(
						pair
					) ||
					(c.deploy.name === "AfterNET" && afternetPairs.includes(pair));
				// On the device, or a download nobody is asked about. AfterNET's
				// pairs share a class with the language model: a downloaded
				// one answers first.
				const tied = c.deploy.name === "AfterNET" && afternetPairs.includes(pair);
				const llmThere = c.llmOn && c.llmCached;
				const ready: Outcome | null =
					tied && llmThere ? "llm" : small ? "seq" : llmThere ? "llm" : null;

				if (c.status === "installed") {
					return "apple";
				}

				if (ready) {
					return ready;
				}

				if (c.status === "supported") {
					if (c.purpose === "read") {
						return "pack";
					}

					if (c.sheet === "install") {
						return "apple";
					}
				}

				// The table's downloads: asked for by name, refused while reading.
				if (!c.llmOn) {
					return "none";
				}

				return c.purpose === "read" ? "needsDownload" : "llm";
			}

			async function outcome(
				c: AppleCase
			): Promise<{got: Outcome; asked: number; sheets: number}> {
				const bridge = fakeBridge({[`${c.from}>en`]: c.status});
				let asked = 0;
				const r = rig(
					"gpu",
					true,
					c.deploy.routes,
					{
						apple: new AppleTranslator(bridge.deps),
						askDownload() {
							asked++;

							return Promise.resolve(true);
						},
					},
					{catalog: c.deploy.catalog}
				);

				clock = r.clock;
				bridge.sheet = c.sheet;
				r.service.setSettings({
					switches: {llm: c.llmOn, opus: true, nllb: false},
					devices: AUTO,
				});

				if (c.llmCached) {
					r.cached.add(r.service.catalog.llm.id);
				}

				let got: Outcome;

				try {
					const out = await text(
						r.service.translate({...base, from: c.from, purpose: c.purpose})
					);

					got = out.startsWith("[") ? "apple" : out.startsWith("llm:") ? "llm" : "seq";
				} catch (e) {
					const message = (e as Error).message;

					got = parseApplePack(message)
						? "pack"
						: message.startsWith("translation needs a model download")
						? "needsDownload"
						: message.startsWith(TRANSLATION_UNAVAILABLE)
						? "none"
						: (message as Outcome);
				}

				r.service.dispose();
				r.clock.restore();
				clock = null;

				return {
					got,
					asked,
					sheets: bridge.calls.filter((call) => call.method === "prepare").length,
				};
			}

			it("routes as the ladder says, and reading never asks or opens a sheet", async () => {
				const misses: string[] = [];

				for (const deploy of deploys) {
					for (const from of ["de", "ko", "ja"]) {
						for (const status of ["installed", "supported", "unsupported"] as const) {
							for (const llmOn of [true, false]) {
								for (const llmCached of [false, true]) {
									for (const purpose of ["read", "write"] as const) {
										for (const sheet of ["install", "decline"] as const) {
											const c = {
												deploy,
												from,
												status,
												llmOn,
												llmCached,
												purpose,
												sheet,
											};
											const want = expected(c);
											const {got, asked, sheets} = await outcome(c);
											const name = `${
												deploy.name
											} ${from}>en, pack ${status}, llm ${
												llmOn ? "on" : "off"
											}${
												llmCached ? " on the device" : ""
											}, ${purpose}, sheet ${sheet}`;

											if (got !== want) {
												misses.push(`${name}: want ${want}, got ${got}`);
											}

											if (purpose === "read" && (asked > 0 || sheets > 0)) {
												misses.push(
													`${name}: reading asked ${asked}, sheets ${sheets}`
												);
											}

											// The sheet only where the pack is the next step.
											const sheetDue =
												purpose === "write" &&
												status === "supported" &&
												(want === "apple" || sheet === "decline") &&
												expected({...c, sheet: "install"}) === "apple";

											if (sheets !== (sheetDue ? 1 : 0)) {
												misses.push(`${name}: ${sheets} sheets`);
											}
										}
									}
								}
							}
						}
					}
				}

				expect(misses).to.deep.equal([]);
			});
		});

		it("is never downloaded or deleted through the worker", async () => {
			const r = appleRig({});

			expect(
				await r.service.download(APPLE_REF, "cpu").catch((e: Error) => e.message)
			).to.match(/system/);
			expect(
				await r.service.remove(APPLE_REF, "cpu").catch((e: Error) => e.message)
			).to.match(/system/);
			r.service.dispose();
		});
	});
});
