import {expect} from "chai";
import {MAX_PROBE_BYTES, readPlay} from "../../client/js/helpers/playProbe";

describe("helpers/playProbe readPlay", function () {
	const realFetch = globalThis.fetch;
	let seen: RequestInit | undefined;

	afterEach(function () {
		globalThis.fetch = realFetch;
		seen = undefined;
	});

	function serve(body: Uint8Array, headers: Record<string, string> = {}) {
		globalThis.fetch = (_url: string | URL | Request, init?: RequestInit) => {
			seen = init;
			return Promise.resolve(new Response(body, {headers}));
		};
	}

	it("reads a still as a still, and sends no referrer", async function () {
		serve(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));

		expect(await readPlay("https://img.example/a.png")).to.equal(null);
		expect(seen?.referrerPolicy).to.equal("no-referrer");
	});

	it("gives up on a body past the cap a host sent no length for", async function () {
		serve(new Uint8Array(MAX_PROBE_BYTES + 1));

		expect(await readPlay("https://img.example/big.gif")).to.equal(undefined);
	});
});
