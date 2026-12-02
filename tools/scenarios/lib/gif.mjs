// An animated GIF made on the spot, for scenarios that serve their own:
// `size`×`size`, three frames (red, green, blue) of `delayCs` centiseconds
// each, looping. At the defaults one play is 1.5 s.
//
//   import {animatedGif} from "./lib/gif.mjs";

/**
 * A `size`×`size` frame of one palette index, LZW-coded the "uncompressed"
 * way: minimum code size 2, a clear code every two pixels so codes stay
 * 3 bits wide and the dictionary never grows.
 */
function frameData(size, index) {
	const codes = [];

	for (let i = 0; i < size * size; i += 2) {
		codes.push(4, index, index); // clear, pixel, pixel
	}

	codes.push(5); // end of information
	const out = [];
	let acc = 0;
	let bits = 0;

	for (const code of codes) {
		acc |= code << bits;
		bits += 3;

		while (bits >= 8) {
			out.push(acc & 255);
			acc >>= 8;
			bits -= 8;
		}
	}

	if (bits > 0) {
		out.push(acc & 255);
	}

	const blocks = [2]; // LZW minimum code size

	for (let i = 0; i < out.length; i += 255) {
		const chunk = out.slice(i, i + 255);
		blocks.push(chunk.length, ...chunk);
	}

	blocks.push(0);
	return blocks;
}

export function animatedGif(size = 64, delayCs = 50) {
	const le16 = (n) => [n & 255, n >> 8];
	const palette = [255, 60, 60, 60, 200, 60, 60, 60, 255, 255, 255, 255]; // red, green, blue, white
	const netscape = [0x21, 0xff, 0x0b, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0];
	const frames = [0, 1, 2].flatMap((index) => [
		...[0x21, 0xf9, 0x04, 0x00, ...le16(delayCs), 0x00, 0x00],
		...[0x2c, 0, 0, 0, 0, ...le16(size), ...le16(size), 0x00],
		...frameData(size, index),
	]);
	return Buffer.from([
		...Buffer.from("GIF89a"),
		...le16(size),
		...le16(size),
		0x81, // global table of 4 colours
		0,
		0,
		...palette,
		...netscape,
		...frames,
		0x3b,
	]);
}
