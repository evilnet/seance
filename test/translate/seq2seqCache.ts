import {expect} from "chai";
import {
	isRepoFile,
	onnxDtype,
	seq2seqCacheApi,
} from "../../client/js/translate/engines/seq2seqCache";
import {buildCatalog, cacheStates} from "../../client/js/translate/models";

// OPUS-MT and NLLB-200 with their GPU copies (off in the shipped catalog,
// models.ts CatalogOptions `seq2seqGpu`), so the per-device logic is covered.
const catalog = buildCatalog({seq2seqGpu: true});
const repo = "https://huggingface.co/Xenova/opus-mt-en-nl/resolve/main";
const other = "https://huggingface.co/Xenova/opus-mt-nl-en/resolve/main";

function store(urls: string[]) {
	const held = new Set(urls);

	return {
		held,
		keys: () => Promise.resolve([...held]),
		delete(url: string) {
			held.delete(url);
			return Promise.resolve();
		},
	};
}

/** `s`, whose listings answer (with what was held when asked) only on `release`. */
function gated(s: ReturnType<typeof store>) {
	const waiting: (() => void)[] = [];

	return {
		store: {
			...s,
			keys() {
				const snapshot = [...s.held];
				return new Promise<string[]>((resolve) => waiting.push(() => resolve(snapshot)));
			},
		},
		release() {
			waiting.splice(0).forEach((answer) => answer());
		},
	};
}

describe("translate/engines/seq2seqCache", () => {
	it("reads a weights file's dtype from transformers.js's suffix", () => {
		expect(onnxDtype(`${repo}/onnx/encoder_model_quantized.onnx`)).to.equal("q8");
		expect(onnxDtype(`${repo}/onnx/decoder_model_merged_fp16.onnx`)).to.equal("fp16");
		expect(onnxDtype(`${repo}/onnx/encoder_model_q4f16.onnx_data`)).to.equal("q4f16");
		expect(onnxDtype(`${repo}/onnx/encoder_model_q4.onnx`)).to.equal("q4");
		expect(onnxDtype(`${repo}/onnx/encoder_model.onnx`)).to.equal("fp32");
		expect(onnxDtype(`${repo}/tokenizer.json`)).to.equal(null);
		expect(onnxDtype(`${repo}/config.json?download=1`)).to.equal(null);
	});

	it("knows a repo's files by where the repo sits in the URL, not by its name anywhere", () => {
		const mirror = "https://example.test/models/example/oped-en";

		expect(
			isRepoFile(`${repo}/onnx/encoder_model_quantized.onnx`, "Xenova/opus-mt-en-nl")
		).to.equal(true);
		expect(isRepoFile(`${mirror}/example/oped-en/config.json`, "example/oped-en")).to.equal(
			true
		);
		expect(
			isRepoFile(
				`${mirror}/example/nllb/onnx/encoder_model_quantized.onnx`,
				"example/oped-en"
			)
		).to.equal(false);
		expect(isRepoFile(`${repo}/config.json`, "Xenova/opus-mt-en")).to.equal(false);
	});

	it("which models are downloaded is one listing, however many pairs ask", async () => {
		const s = store([`${repo}/onnx/encoder_model_quantized.onnx`]);
		let listings = 0;
		const api = seq2seqCacheApi({
			...s,
			keys() {
				listings++;
				return s.keys();
			},
		});
		const states = await cacheStates(catalog, api);

		expect(states.filter((state) => state.cached)).to.have.length(1);
		expect(listings).to.equal(1);
		await cacheStates(catalog, api);
		expect(listings).to.equal(2);
	});

	it("a delete lists afresh: a listing under way may predate a download's last file", async () => {
		const weights = `${other}/onnx/encoder_model_quantized.onnx`;
		const s = store([`${other}/config.json`]);
		const gate = gated(s);
		const api = seq2seqCacheApi(gate.store);
		const ref = catalog.opus["nl-en"];
		const listing = api.has(ref, "cpu");

		s.held.add(weights);
		const removed = api.delete(ref, "cpu");
		gate.release();
		await listing;
		await removed;

		expect([...s.held]).to.deep.equal([]);
	});

	it("a listing started before a delete is not the answer after it", async () => {
		const s = store([`${repo}/onnx/encoder_model_quantized.onnx`, `${repo}/config.json`]);
		const gate = gated(s);
		const api = seq2seqCacheApi(gate.store);
		const ref = catalog.opus["en-nl"];
		const before = api.has(ref, "cpu");
		const removed = api.delete(ref, "cpu");

		gate.release();
		await removed;
		const after = api.has(ref, "cpu");
		gate.release();

		expect(await before).to.equal(true);
		expect(await after).to.equal(false);
	});

	it("a listing that failed is asked again", async () => {
		const s = store([`${repo}/onnx/encoder_model_quantized.onnx`]);
		let fail = true;
		const api = seq2seqCacheApi({
			...s,
			keys() {
				return fail ? Promise.reject(new Error("gone")) : s.keys();
			},
		});
		const ref = catalog.opus["en-nl"];

		expect(await api.has(ref, "cpu").catch((e: Error) => e.message)).to.equal("gone");
		fail = false;
		expect(await api.has(ref, "cpu")).to.equal(true);
	});

	it("a pair that shares its repo is answered from the repo, not its catalog id", async () => {
		const shared = buildCatalog({
			cpu: {opus: {"en-pt": {model: "net/mt-pt"}, "pt-en": {model: "net/mt-pt"}}},
		});
		const base = "https://models.example.test/net/mt-pt";
		const s = store([`${base}/config.json`, `${base}/onnx/encoder_model_quantized.onnx`]);
		const api = seq2seqCacheApi(s);

		expect(await api.has(shared.opus["en-pt"], "cpu")).to.equal(true);
		expect(await api.has(shared.opus["pt-en"], "cpu")).to.equal(true);

		await api.delete(shared.opus["pt-en"], "cpu");

		expect(await api.has(shared.opus["en-pt"], "cpu")).to.equal(false);
		expect([...s.held]).to.deep.equal([]);
	});

	it("answers per copy, and deleting one copy leaves the other's files", async () => {
		const ref = catalog.opus["en-nl"];
		const s = store([
			`${repo}/config.json`,
			`${repo}/tokenizer.json`,
			`${repo}/onnx/encoder_model_quantized.onnx`,
			`${repo}/onnx/decoder_model_merged_quantized.onnx`,
			`${repo}/onnx/encoder_model_fp16.onnx`,
			`${repo}/onnx/decoder_model_merged_fp16.onnx`,
			`${other}/onnx/encoder_model_quantized.onnx`,
		]);
		const api = seq2seqCacheApi(s);

		expect(await api.has(ref, "cpu")).to.equal(true);
		expect(await api.has(ref, "gpu")).to.equal(true);

		await api.delete(ref, "cpu");

		expect(await api.has(ref, "cpu")).to.equal(false);
		expect(await api.has(ref, "gpu")).to.equal(true);
		expect([...s.held]).to.have.members([
			`${repo}/config.json`,
			`${repo}/tokenizer.json`,
			`${repo}/onnx/encoder_model_fp16.onnx`,
			`${repo}/onnx/decoder_model_merged_fp16.onnx`,
			`${other}/onnx/encoder_model_quantized.onnx`,
		]);

		// The last copy takes the shared files with it; another model is untouched.
		await api.delete(ref, "gpu");

		expect([...s.held]).to.deep.equal([`${other}/onnx/encoder_model_quantized.onnx`]);
	});

	it("a device with no copy has nothing downloaded", async () => {
		const ref = {...catalog.nllb, copies: {cpu: catalog.nllb.copies.cpu}};
		const api = seq2seqCacheApi(
			store([`https://huggingface.co/${ref.id}/resolve/main/onnx/encoder_model_q4f16.onnx`])
		);

		expect(await api.has(ref, "gpu")).to.equal(false);
	});
});
