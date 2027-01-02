import {expect} from "chai";
import {
	deleteScript,
	loadScripts,
	saveScriptData,
	saveScripts,
	STORAGE_PREFIX,
	useStorageBackend,
} from "../../client/js/irc/scripting/storage";
import type {Script, ScriptStorageBackend} from "../../client/js/irc/scripting/types";

class MemoryBackend implements ScriptStorageBackend {
	data = new Map<string, string>();

	get(key: string): string | null {
		return this.data.has(key) ? (this.data.get(key) as string) : null;
	}

	set(key: string, value: string): void {
		this.data.set(key, value);
	}

	remove(key: string): void {
		this.data.delete(key);
	}

	keys(): string[] {
		return [...this.data.keys()];
	}
}

function script(overrides: Partial<Script> = {}): Script {
	return {
		id: "id-a",
		name: "alpha",
		code: "-- nothing",
		enabled: true,
		...overrides,
	};
}

describe("script storage edges (irc/scripting/storage.ts)", function () {
	let backend: MemoryBackend;

	beforeEach(function () {
		backend = new MemoryBackend();
		useStorageBackend(backend);
	});

	afterEach(function () {
		useStorageBackend(null);
	});

	describe("saving the library", function () {
		it("deleting a script keeps the others", function () {
			saveScripts([script({id: "a", name: "a"}), script({id: "b", name: "b"})]);
			saveScriptData("a", {k: "v"});
			deleteScript("a");
			expect(loadScripts().map((s) => s.id)).to.deep.equal(["b"]);
			expect(backend.get(`${STORAGE_PREFIX}a`)).to.equal(null);
		});
	});
});
