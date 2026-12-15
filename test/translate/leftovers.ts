import {expect} from "chai";
import {
	type LeftoverCache,
	leftoverClaims,
	sweepLeftovers,
} from "../../client/js/translate/engines/leftovers";
import type {ModelRecord} from "../../client/js/translate/engines/webllm";
import {
	QWEN3_1_7B_ID,
	QWEN3_1_7B_PINNED_MODEL,
	QWEN3_1_7B_SPLIT_LIB,
	QWEN3_4B_ID,
	buildCatalog,
} from "../../client/js/translate/models";

const APP = "https://example.github.io/seance/";
const HF = "https://huggingface.co";
const prebuilt: ModelRecord[] = [
	{
		model_id: QWEN3_1_7B_ID,
		model: `${HF}/mlc-ai/${QWEN3_1_7B_ID}`,
		model_lib:
			"https://raw.githubusercontent.com/x/v0_2_80/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm",
	},
	{
		model_id: QWEN3_4B_ID,
		model: `${HF}/mlc-ai/${QWEN3_4B_ID}`,
		model_lib: "https://raw.githubusercontent.com/x/v0_2_80/Qwen3-4B-q4f16_1_cs1k-webgpu.wasm",
	},
];

function cache(urls: string[]): LeftoverCache & {held: Set<string>} {
	const held = new Set(urls);

	return {
		held,
		keys: () => Promise.resolve([...held]),
		delete(url) {
			held.delete(url);

			return Promise.resolve();
		},
	};
}

const claims = (catalog = buildCatalog()) => leftoverClaims(catalog, prebuilt, APP);

describe("translate/engines/leftovers", () => {
	describe("the language model's files", () => {
		const own = `${HF}/mlc-ai/${QWEN3_1_7B_ID}/resolve/main/`;
		const kept = [
			`${own}params_shard_0.bin`,
			`${own}tensor-cache.json`,
			`${HF}/mlc-ai/${QWEN3_4B_ID}/resolve/main/params_shard_3.bin`,
			`${QWEN3_1_7B_PINNED_MODEL}params_shard_0.bin`,
			`${QWEN3_1_7B_PINNED_MODEL}tensor-cache.json`,
		];

		it("keeps every build of every model the user can choose", async () => {
			const model = cache(kept);

			await sweepLeftovers(claims(), {webllm: [model]});

			expect([...model.held]).to.deep.equal(kept);
		});

		it("deletes a model no choice names, and a revision no build reads", async () => {
			const gone = [
				`${HF}/mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC/resolve/main/params_shard_0.bin`,
				`${HF}/mlc-ai/${QWEN3_1_7B_ID}/resolve/0123456789abcdef/params_shard_0.bin`,
			];
			const model = cache([...kept, ...gone]);

			await sweepLeftovers(claims(), {webllm: [model]});

			expect([...model.held]).to.deep.equal(kept);
		});

		it("keeps the libraries in use and deletes the ones a build replaced", async () => {
			const split = new URL(QWEN3_1_7B_SPLIT_LIB, APP).href;
			const libs = [prebuilt[0].model_lib, prebuilt[1].model_lib, split];
			const wasm = cache([
				...libs,
				"https://raw.githubusercontent.com/x/v0_2_79/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm",
				new URL("models/qwen3-1.7b-q4f16_1-split-00000000.wasm", APP).href,
			]);

			await sweepLeftovers(claims(), {webllm: [wasm]});

			expect([...wasm.held]).to.deep.equal(libs);
		});

		it("keeps a deploy's mirrored model and its library", async () => {
			const mirror = "https://models.example.net/mlc";
			const catalog = buildCatalog({modelBase: mirror});
			const files = [
				`${mirror}/${QWEN3_1_7B_ID}/resolve/main/params_shard_0.bin`,
				`${mirror}/Qwen3-1.7B-q4f16_1_cs1k-webgpu.wasm`,
			];
			const model = cache(files);

			await sweepLeftovers(claims(catalog), {webllm: [model]});

			expect([...model.held]).to.deep.equal(files);
		});

		it("touches none of them when a choice cannot be resolved", async () => {
			const gone = `${HF}/mlc-ai/Old-Model/resolve/main/params_shard_0.bin`;
			const model = cache([gone]);
			const sparse = leftoverClaims(buildCatalog(), [prebuilt[0]], APP);

			expect(sparse.webllm).to.equal(null);
			await sweepLeftovers(sparse, {webllm: [model]});

			expect([...model.held]).to.deep.equal([gone]);
		});
	});

	describe("the seq2seq models' files", () => {
		const host = "https://bot.hextalk.org/models";

		it("keeps the repos the catalog reads and deletes every other", async () => {
			const catalog = buildCatalog();
			const nllb = catalog.nllb.copies.cpu!.source;
			const pair = Object.values(catalog.opus)[0].copies.cpu!.source;
			const kept = [
				`${HF}/${nllb}/resolve/main/onnx/encoder_model_quantized.onnx`,
				`${HF}/${pair}/resolve/main/config.json`,
			];
			const gone = [
				`${host}/seance-mt/marian-ko/resolve/main/onnx/encoder_model_quantized.onnx`,
				`${HF}/Xenova/opus-mt-en-de/resolve/main/onnx/decoder_model_merged_quantized.onnx`,
				`${HF}/Xenova/opus-mt-xx-yy/resolve/main/tokenizer.json`,
			];
			const files = cache([...kept, ...gone]);

			const dropped = await sweepLeftovers(claims(catalog), {seq2seq: files});

			expect([...files.held]).to.deep.equal(kept);
			expect(dropped).to.equal(gone.length);
		});

		it("keeps a repo only a deploy names", async () => {
			const catalog = buildCatalog({cpu: {opus: {"ko-en": {model: "seance-mt/marian-ko"}}}});
			const file = `${host}/seance-mt/marian-ko/resolve/main/onnx/encoder_model_quantized.onnx`;
			const files = cache([file]);

			await sweepLeftovers(claims(catalog), {seq2seq: files});

			expect([...files.held]).to.deep.equal([file]);
		});

		it("does not take a repo for one whose name it begins", async () => {
			const catalog = buildCatalog({cpu: {opus: {"ko-en": {model: "seance-mt/marian-ko"}}}});
			const file = `${host}/seance-mt/marian-ko-old/resolve/main/config.json`;
			const files = cache([file]);

			await sweepLeftovers(claims(catalog), {seq2seq: files});

			expect([...files.held]).to.deep.equal([]);
		});
	});

	it("goes on past a cache that fails", async () => {
		const broken: LeftoverCache = {
			keys: () => Promise.reject(new Error("gone")),
			delete: () => Promise.resolve(),
		};
		const gone = `${HF}/Xenova/opus-mt-xx-yy/resolve/main/tokenizer.json`;
		const files = cache([gone]);

		await sweepLeftovers(claims(), {webllm: [broken], seq2seq: files});

		expect([...files.held]).to.deep.equal([]);
	});
});
