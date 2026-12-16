import {expect} from "chai";
import {createImageCache, forgetImagesOf, type KeptImage} from "../../client/js/helpers/imageCache";

const sized = (w: number, h: number) => ({naturalWidth: w, naturalHeight: h});

function cacheOf(options: {maxEntries?: number; maxPixels?: number} = {}) {
	const made: string[] = [];
	const cache = createImageCache({
		...options,
		make(url): KeptImage {
			made.push(url);
			return {src: url, naturalWidth: 0, naturalHeight: 0};
		},
	});

	return {cache, made};
}

describe("imageCache", function () {
	it("keeps one copy of a loaded picture", function () {
		const {cache, made} = cacheOf();

		cache.keep("https://a/1.png", sized(10, 10));
		cache.keep("https://a/1.png", sized(10, 10));

		expect(cache.has("https://a/1.png")).to.equal(true);
		expect(made).to.deep.equal(["https://a/1.png"]);
		expect(cache.size).to.equal(1);
		expect(cache.pixels).to.equal(100);
	});

	it("does not keep a picture that decoded to nothing, or has no URL", function () {
		const {cache, made} = cacheOf();

		cache.keep("https://a/broken.png", sized(0, 0));
		cache.keep("", sized(10, 10));

		expect(cache.size).to.equal(0);
		expect(made).to.deep.equal([]);
	});

	it("lets the least recently shown go past the count", function () {
		const {cache} = cacheOf({maxEntries: 2});

		cache.keep("a", sized(1, 1));
		cache.keep("b", sized(1, 1));
		cache.keep("a", sized(1, 1)); // shown again: b is the oldest now
		cache.keep("c", sized(1, 1));

		expect(cache.has("a")).to.equal(true);
		expect(cache.has("b")).to.equal(false);
		expect(cache.has("c")).to.equal(true);
		expect(cache.pixels).to.equal(2);
	});

	it("lets the oldest go past the pixel budget", function () {
		const {cache} = cacheOf({maxPixels: 250});

		cache.keep("a", sized(10, 10));
		cache.keep("b", sized(10, 10));
		cache.keep("c", sized(10, 10));

		expect(cache.has("a")).to.equal(false);
		expect(cache.has("b")).to.equal(true);
		expect(cache.has("c")).to.equal(true);
		expect(cache.pixels).to.equal(200);
	});

	it("does not empty itself for one picture over the whole budget", function () {
		const {cache, made} = cacheOf({maxPixels: 250});

		cache.keep("a", sized(10, 10));
		cache.keep("huge", sized(100, 100));

		expect(cache.has("a")).to.equal(true);
		expect(cache.has("huge")).to.equal(false);
		expect(made).to.deep.equal(["a"]);
	});

	it("forgets a picture and its pixels", function () {
		const {cache} = cacheOf();

		cache.keep("a", sized(10, 10));
		cache.forget("a");
		cache.forget("never kept");

		expect(cache.has("a")).to.equal(false);
		expect(cache.pixels).to.equal(0);
	});

	it("keeps the play timing with the picture, a failed read included", function () {
		const {cache} = cacheOf();

		expect(cache.playOf("a")).to.equal(undefined);
		cache.setPlay("a", 1500); // not kept: nowhere to put it
		expect(cache.playOf("a")).to.equal(undefined);

		cache.keep("a", sized(1, 1));
		expect(cache.playOf("a")).to.equal(undefined);
		cache.setPlay("a", 1500);
		expect(cache.playOf("a")).to.deep.equal({timing: 1500});

		cache.keep("still", sized(1, 1));
		cache.setPlay("still", null);
		expect(cache.playOf("still")).to.deep.equal({timing: null});

		cache.keep("unread", sized(1, 1));
		cache.setPlay("unread", undefined);
		expect(cache.playOf("unread")).to.deep.equal({timing: undefined});

		cache.forget("a");
		expect(cache.playOf("a")).to.equal(undefined);
	});

	it("forgets the pictures of messages that left the loaded lines", function () {
		const {cache} = cacheOf();

		cache.keep("a", sized(1, 1));
		cache.keep("b", sized(1, 1));
		cache.keep("c", sized(1, 1));

		forgetImagesOf(
			[{previews: [{thumb: "a"}, {thumb: ""}]}, {}, {previews: [{thumb: "c"}]}],
			cache
		);

		expect(cache.has("a")).to.equal(false);
		expect(cache.has("b")).to.equal(true);
		expect(cache.has("c")).to.equal(false);
	});
});
