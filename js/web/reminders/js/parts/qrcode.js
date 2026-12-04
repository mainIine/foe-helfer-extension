/*
 * **************************************************************************************
 * Copyright (C) 2026 FoE-Helper team - All Rights Reserved
 * You may use, distribute and modify this code under the
 * terms of the AGPL license.
 *
 * See file LICENSE.md or go to
 * https://github.com/mainIine/foe-helfer-extension/blob/master/LICENSE.md
 * for full license details.
 *
 * **************************************************************************************
 */

/**
 * Minimal QR code encoder (ISO/IEC 18004): byte mode, error correction level M,
 * versions 1 to 6, i.e. up to 106 bytes - enough for links such as ntfy://ntfy.sh/<topic>.
 * Versions 7+ would need version information blocks and mixed block sizes.
 */
const QrCode = (() => {
	"use strict";

	// error correction level M per version 1-6: [codewords in all, ec codewords per block, blocks]
	const levelM = [null, [26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4]];

	// GF(256) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1
	const exp = new Uint8Array(512), log = new Uint8Array(256);
	for (let i = 0, x = 1; i < 255; i++, x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)) {
		exp[i] = exp[i + 255] = x;
		log[x] = i;
	}
	const mul = (a, b) => a && b ? exp[log[a] + log[b]] : 0;


	/**
	 * Reed-Solomon error correction codewords of a block
	 * @param {number[]} data data codewords
	 * @param {number} degree number of error correction codewords
	 * @returns {number[]}
	 */
	function reedSolomon(data, degree) {
		// generator polynomial (x - a^0)(x - a^1)...(x - a^(degree-1)), highest coefficient dropped
		let gen = [1];
		for (let i = 0; i < degree; i++) {
			gen = [...gen, 0].map((c, j) => c ^ (j > 0 ? mul(gen[j - 1], exp[i]) : 0));
		}
		gen = gen.slice(1);

		const rest = new Array(degree).fill(0);
		for (const byte of data) {
			const factor = byte ^ rest.shift();
			rest.push(0);
			gen.forEach((g, i) => rest[i] ^= mul(g, factor));
		}
		return rest;
	}


	/**
	 * data and error correction codewords of a text, interleaved
	 * @param {Uint8Array} bytes
	 * @param {number} version
	 * @returns {number[]}
	 */
	function codewords(bytes, version) {
		const [total, ecLen, blocks] = levelM[version],
			dataLen = total - ecLen * blocks,
			bits = [];
		const put = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };

		put(0b0100, 4);
		put(bytes.length, 8);
		bytes.forEach(b => put(b, 8));
		put(0, Math.min(4, dataLen * 8 - bits.length));
		put(0, (8 - bits.length % 8) % 8);

		const data = [];
		for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
		for (let pad = 0xec; data.length < dataLen; pad ^= 0xec ^ 0x11) data.push(pad);

		// versions 1-6 at level M only have blocks of equal size
		const size = dataLen / blocks,
			split = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size)),
			ecc = split.map(block => reedSolomon(block, ecLen)),
			result = [];

		for (let i = 0; i < size; i++) split.forEach(block => result.push(block[i]));
		for (let i = 0; i < ecLen; i++) ecc.forEach(block => result.push(block[i]));
		return result;
	}


	/**
	 * @param {number} mask 0-7
	 * @returns {function(number, number): boolean} true where the mask inverts a module
	 */
	function maskFn(mask) {
		return [
			(x, y) => (x + y) % 2 === 0,
			(x, y) => y % 2 === 0,
			(x, y) => x % 3 === 0,
			(x, y) => (x + y) % 3 === 0,
			(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
			(x, y) => x * y % 2 + x * y % 3 === 0,
			(x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
			(x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
		][mask];
	}


	/**
	 * builds the module matrix for a version and mask
	 * @param {number[]} data interleaved codewords
	 * @param {number} version
	 * @param {number} mask
	 * @returns {boolean[][]} dark modules by row and column
	 */
	function matrix(data, version, mask) {
		const size = version * 4 + 17,
			dark = Array.from({ length: size }, () => new Array(size).fill(false)),
			fixed = Array.from({ length: size }, () => new Array(size).fill(false));
		const set = (x, y, on) => {
			if (x < 0 || y < 0 || x >= size || y >= size) return;
			dark[y][x] = on;
			fixed[y][x] = true;
		};

		for (let i = 0; i < size; i++) {
			set(6, i, i % 2 === 0);
			set(i, 6, i % 2 === 0);
		}
		for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
			for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
				const d = Math.max(Math.abs(dx), Math.abs(dy));
				set(cx + dx, cy + dy, d !== 2 && d !== 4);
			}
		}
		// versions 2-6 have a single alignment pattern
		if (version > 1) {
			const c = size - 7;
			for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
		}

		// format information: level M (00) and mask, BCH code, both copies, plus the dark module
		let rem = mask;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const format = ((mask << 10) | rem) ^ 0x5412,
			bit = (i) => ((format >>> i) & 1) === 1;

		for (let i = 0; i <= 5; i++) set(8, i, bit(i));
		set(8, 7, bit(6));
		set(8, 8, bit(7));
		set(7, 8, bit(8));
		for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
		for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
		for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
		set(8, size - 8, true);

		// data in two-column zigzag from the bottom right, skipping the vertical timing line
		const invert = maskFn(mask);
		let i = 0;
		for (let right = size - 1; right >= 1; right -= 2) {
			if (right === 6) right = 5;
			const upward = ((right + 1) & 2) === 0;
			for (let v = 0; v < size; v++) {
				const y = upward ? size - 1 - v : v;
				for (let x = right; x > right - 2; x--) {
					if (fixed[y][x]) continue;
					const on = i < data.length * 8 && ((data[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
					dark[y][x] = on !== invert(x, y);
					i++;
				}
			}
		}
		return dark;
	}


	/**
	 * penalty score of a matrix, the mask with the lowest one is used
	 * @param {boolean[][]} dark
	 * @returns {number}
	 */
	function penalty(dark) {
		const size = dark.length,
			lines = [...dark.map(row => row.map(Number).join('')), ...dark.map((_, x) => dark.map(row => Number(row[x])).join(''))];
		let score = 0;

		// runs of five or more modules of one colour, finder-like patterns
		for (const line of lines) {
			for (const run of line.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
			score += 40 * ((line.match(/(?=10111010000|00001011101)/g) || []).length);
		}
		// 2x2 blocks of one colour
		for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
			const c = dark[y][x];
			if (c === dark[y][x + 1] && c === dark[y + 1][x] && c === dark[y + 1][x + 1]) score += 3;
		}
		// balance of dark and light modules
		const darkCount = dark.flat().filter(Boolean).length;
		score += 10 * Math.floor(Math.abs(darkCount * 20 - size * size * 10) / (size * size));

		return score;
	}


	/**
	 * module matrix of a text
	 * @param {string} text
	 * @param {number} [forceMask] fixed mask 0-7 instead of the best one (for tests)
	 * @returns {boolean[][]|null} dark modules by row and column, null if the text is too long
	 */
	function encode(text, forceMask) {
		const bytes = new TextEncoder().encode(text),
			version = levelM.findIndex((v, i) => v && bytes.length <= Math.floor(((v[0] - v[1] * v[2]) * 8 - 12) / 8) && i > 0);
		if (version < 1) return null;

		const data = codewords(bytes, version);
		if (forceMask != null) return matrix(data, version, forceMask);

		return [0, 1, 2, 3, 4, 5, 6, 7]
			.map(mask => {
				const m = matrix(data, version, mask);
				return { m, score: penalty(m) };
			})
			.reduce((best, c) => c.score < best.score ? c : best).m;
	}


	/**
	 * SVG of a QR code with a quiet zone of four modules
	 * @param {string} text
	 * @param {number} [pixels] width and height in pixels
	 * @returns {string} '' if the text is too long
	 */
	function svg(text, pixels = 160) {
		const dark = encode(text);
		if (!dark) return '';

		const size = dark.length + 8,
			path = dark.flatMap((row, y) => row.map((on, x) => on ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('');

		return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${pixels}" height="${pixels}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
	}

	return { encode, svg };
})();
