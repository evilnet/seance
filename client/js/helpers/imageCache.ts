// Image previews the page has already loaded, kept loaded.
//
// A preview is an `<img>` in a message row, and the rows of a conversation
// are unmounted when another one is opened. The browser then holds the
// picture only until its garbage collector runs: after that the `<img>` a
// return builds starts over, and whether that costs a download is up to the
// host's cache headers (`no-store`, `no-cache`, or none at all: a download).
//
// An `Image` of the same URL kept alive here keeps the picture in the
// document's list of available images, so a new `<img>` of it is complete
// the moment it is created, whatever the host's headers say. Nothing is
// fetched for it: the copy is made when the preview's own `<img>` has
// loaded, from what the browser already holds.
//
// What one play of an animation lasts (LinkPreview.vue `probePlay`) is kept
// beside it, so a return does not read the file again either.
//
// Page lifetime only, and only recent history: a picture goes when its
// message is trimmed out of its conversation's loaded lines
// (`forgetImagesOf`), and past the bounds below the least recently shown go
// first.

/** What is held of an image: only that it stays referenced. */
export type KeptImage = {
	src: string;
	naturalWidth: number;
	naturalHeight: number;
};

export type ImageCacheOptions = {
	/** At most this many pictures. */
	maxEntries?: number;
	/** At most this many pixels in all: what they cost decoded, at 4 bytes each. */
	maxPixels?: number;
	/** Makes the kept copy; the default is an `Image`. */
	make?: (url: string) => KeptImage;
};

/** `null`: a still. A number: one play in ms. `undefined` as a value: could not be read. */
export type PlayTiming = number | null | undefined;

type Entry = {
	image: KeptImage;
	pixels: number;
	play?: {timing: PlayTiming};
};

export const MAX_KEPT_IMAGES = 60;
/**
 * 100 megapixels, some eight phone photos at full size: a stand-in for the
 * bytes held, which a page cannot read of another site's picture.
 */
export const MAX_KEPT_PIXELS = 100_000_000;

export type ImageCache = {
	/** `loaded` is the preview's `<img>`, loaded: keep its picture. */
	keep(url: string, loaded: {naturalWidth: number; naturalHeight: number}): void;
	has(url: string): boolean;
	/** The picture failed or is not wanted any more. */
	forget(url: string): void;
	/** The play timing kept with a picture, `{timing}` once it is known. */
	playOf(url: string): {timing: PlayTiming} | undefined;
	setPlay(url: string, timing: PlayTiming): void;
	clear(): void;
	readonly size: number;
	readonly pixels: number;
};

export function createImageCache(options: ImageCacheOptions = {}): ImageCache {
	const maxEntries = options.maxEntries ?? MAX_KEPT_IMAGES;
	const maxPixels = options.maxPixels ?? MAX_KEPT_PIXELS;
	const make =
		options.make ??
		((url: string): KeptImage => {
			const image = new Image();
			image.decoding = "async";
			image.src = url;
			return image;
		});
	// A Map iterates in insertion order: the first key is the oldest.
	const entries = new Map<string, Entry>();
	let pixels = 0;

	const drop = (url: string) => {
		const entry = entries.get(url);

		if (entry) {
			pixels -= entry.pixels;
			entries.delete(url);
		}
	};

	return {
		keep(url, loaded) {
			const size = Math.max(0, loaded.naturalWidth) * Math.max(0, loaded.naturalHeight);

			// Nothing decoded (a broken file), or one picture over the whole
			// budget: not worth the others.
			if (!url || size === 0 || size > maxPixels) {
				return;
			}

			const known = entries.get(url);

			if (known) {
				// Shown again: the newest now.
				entries.delete(url);
				entries.set(url, known);
				return;
			}

			entries.set(url, {image: make(url), pixels: size});
			pixels += size;

			for (const oldest of entries.keys()) {
				if (entries.size <= maxEntries && pixels <= maxPixels) {
					break;
				}

				drop(oldest);
			}
		},
		has: (url) => entries.has(url),
		forget: drop,
		playOf: (url) => entries.get(url)?.play,
		setPlay(url, timing) {
			const entry = entries.get(url);

			if (entry) {
				entry.play = {timing};
			}
		},
		clear() {
			entries.clear();
			pixels = 0;
		},
		get size() {
			return entries.size;
		},
		get pixels() {
			return pixels;
		},
	};
}

/** The page's own. */
export const imageCache = createImageCache();

/** These messages left a conversation's loaded lines: their pictures go with them. */
export function forgetImagesOf(
	messages: readonly {previews?: readonly {thumb?: string}[]}[],
	cache: ImageCache = imageCache
): void {
	for (const message of messages) {
		for (const preview of message.previews ?? []) {
			if (preview.thumb) {
				cache.forget(preview.thumb);
			}
		}
	}
}
