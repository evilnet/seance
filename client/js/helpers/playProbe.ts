// How long one play of an animated picture lasts, read from its file.
//
// The read is a `fetch` of a URL an `<img>` on the page is showing, and it
// is made in a worker for that reason: a `fetch` of the same URL from the
// page itself replaces the picture in the document's memory cache, after
// which the next `<img>` of it downloads it again, a kept copy or not
// (helpers/imageCache.ts; measured in Chromium, tools/scenarios/image-cache.mjs).
// A worker's fetch leaves the page's pictures alone.
//
// Where the worker cannot start, the page reads the file itself as it used
// to; the caller keeps its copy after the read either way.

import {animationInfo, isAnimatedImageBytes} from "./animatedImage";
import type {PlayTiming} from "./imageCache";

/** One play when the file animates but its timing is not read (an AVIF sequence). */
export const FALLBACK_PLAY_MS = 6000;
/** Past this the file is not read for its timing. */
export const MAX_PROBE_BYTES = 16 * 1024 * 1024;

/** `null`: a still. A number: one play in ms. */
export function playOfBytes(bytes: Uint8Array): number | null {
	const info = animationInfo(bytes);

	if (info) {
		return info.frames > 1 ? info.durationMs : null;
	}

	// An AVIF sequence animates, but its timing is not read here.
	return isAnimatedImageBytes(bytes) ? FALLBACK_PLAY_MS : null;
}

/**
 * Reads the file at `url` where its host allows a CORS read (mostly a cache
 * hit: the `<img>` has just fetched it). `undefined` when it could not be read.
 */
export async function readPlay(url: string): Promise<PlayTiming> {
	try {
		const response = await fetch(url, {
			mode: "cors",
			credentials: "omit",
			cache: "force-cache",
			// A worker has its own referrer policy, not the page's no-referrer.
			referrerPolicy: "no-referrer",
		});
		const length = Number(response.headers.get("content-length") ?? 0);

		if (!response.ok || length > MAX_PROBE_BYTES) {
			return undefined;
		}

		const bytes = await readCapped(response);
		return bytes ? playOfBytes(bytes) : undefined;
	} catch {
		return undefined;
	}
}

/** The body, or null past {@link MAX_PROBE_BYTES}: a host may send no length. */
async function readCapped(response: Response): Promise<Uint8Array | null> {
	const reader = response.body?.getReader();

	if (!reader) {
		return new Uint8Array(await response.arrayBuffer());
	}

	const chunks: Uint8Array[] = [];
	let total = 0;

	for (;;) {
		const {done, value} = await reader.read();

		if (done) {
			break;
		}

		total += value.byteLength;

		if (total > MAX_PROBE_BYTES) {
			await reader.cancel();
			return null;
		}

		chunks.push(value);
	}

	const bytes = new Uint8Array(total);
	let at = 0;

	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}

	return bytes;
}

export type ProbeRequest = {id: number; url: string};
export type ProbeReply = {id: number; timing: PlayTiming};

let worker: Worker | null | undefined;
let nextId = 1;
/** A read the worker has not answered: the URL, for the page to read if it fails. */
const waiting = new Map<number, {url: string; settle: (timing: PlayTiming) => void}>();
/** A read the worker sits on longer than this counts as unreadable. */
const PROBE_WAIT_MS = 30_000;

function startWorker(): Worker | null {
	try {
		const started = new Worker(new URL("./playProbeWorker.ts", import.meta.url), {
			type: "module",
		});

		started.onmessage = (event: MessageEvent<ProbeReply>) => {
			waiting.get(event.data.id)?.settle(event.data.timing);
			waiting.delete(event.data.id);
		};
		// It did not load (a deploy's Content-Security-Policy, a missing
		// file): every read under way, and every later one, is the page's.
		started.onerror = () => {
			worker = null;
			started.terminate();

			for (const [id, {url, settle}] of waiting) {
				waiting.delete(id);
				void readPlay(url).then(settle);
			}
		};

		return started;
	} catch {
		return null;
	}
}

/** How long one play of the picture at `url` lasts (`PlayTiming`). */
export function probePlay(url: string): Promise<PlayTiming> {
	if (worker === undefined) {
		worker = startWorker();
	}

	const probe = worker;

	if (!probe) {
		return readPlay(url);
	}

	return new Promise<PlayTiming>((resolve) => {
		const id = nextId++;
		const timer = setTimeout(() => {
			waiting.delete(id);
			resolve(undefined);
		}, PROBE_WAIT_MS);

		waiting.set(id, {
			url,
			settle(timing) {
				clearTimeout(timer);
				resolve(timing);
			},
		});
		probe.postMessage({id, url} satisfies ProbeRequest);
	});
}
