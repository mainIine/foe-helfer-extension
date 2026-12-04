// Manual check of js/web/reminders/js/parts/qrcode.js: renders QR codes of all versions (1-6) and masks as PNG
// and writes a manifest for tools/push/qr-decode.swift, which reads them back with the QR reader of macOS.
// Usage: node tools/push/qr-render.mjs js/web/reminders/js/parts/qrcode.js <dir> && swift tools/push/qr-decode.swift <dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const QrCode = new Function(`${readFileSync(process.argv[2], 'utf8')}\nreturn QrCode;`)();
const out = process.argv[3];
mkdirSync(out, { recursive: true });

function png(dark, file, scale = 6) {
	const n = dark.length + 8, w = n * scale, raw = Buffer.alloc((w + 1) * w, 255);
	for (let y = 0; y < w; y++) {
		raw[y * (w + 1)] = 0;
		for (let x = 0; x < w; x++) {
			const my = Math.floor(y / scale) - 4, mx = Math.floor(x / scale) - 4;
			if (my >= 0 && mx >= 0 && my < dark.length && mx < dark.length && dark[my][mx]) raw[y * (w + 1) + 1 + x] = 0;
		}
	}
	const chunk = (type, data) => {
		const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
		const td = Buffer.concat([Buffer.from(type), data]);
		const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
		return Buffer.concat([len, td, crc]);
	};
	const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 0;
	writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
const text = (len, seed) => Array.from({ length: len }, (_, i) => chars[(i * 7 + seed * 13) % chars.length]).join('');
// lengths at and around the version limits 14/26/42/62/84/106, plus a real ntfy link with umlaut-free topic
const cases = [];
for (const len of [1, 14, 15, 26, 27, 42, 43, 62, 63, 84, 85, 106]) for (let mask = 0; mask < 8; mask++) cases.push({ t: text(len, len + mask), mask });
cases.push({ t: 'ntfy://ntfy.sh/foe-k3j9x0q2m7aa' }, { t: 'ntfy://ntfy.example.com:8443/' + 'x'.repeat(64) }, { t: 'Grüße ✓ äöü' });

const manifest = cases.map((c, i) => {
	const dark = QrCode.encode(c.t, c.mask);
	const file = `${out}/c${i}.png`;
	png(dark, file);
	return { file, text: c.t, version: (dark.length - 17) / 4, mask: c.mask ?? 'auto' };
});
console.log('too long ->', QrCode.encode('y'.repeat(107)), '| svg chars', QrCode.svg('ntfy://ntfy.sh/foe-k3j9x0q2m7aa').length);
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest));
console.log('written', manifest.length);
