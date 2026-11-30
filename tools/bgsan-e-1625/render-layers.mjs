// Analysis helper: rasterise selected layers of source/extract/segments.json to a PNG (no deps).
// Usage: node tools/render-layers.mjs out.png x0 y0 x1 y1 scale "Layer A=ff0000" "Layer B=0000ff" ...
import fs from 'node:fs';
import zlib from 'node:zlib';

const [out, x0, y0, x1, y1, scale, ...specs] = process.argv.slice(2);
const X0 = +x0, Y0 = +y0, X1 = +x1, Y1 = +y1, S = +scale;
const W = Math.ceil((X1 - X0) * S), H = Math.ceil((Y1 - Y0) * S);
const img = Buffer.alloc(W * H * 3, 255);
const segs = JSON.parse(fs.readFileSync('source/extract/segments.json', 'utf8'));
const extra = fs.existsSync('source/extract/overlay.json') ? JSON.parse(fs.readFileSync('source/extract/overlay.json', 'utf8')) : [];

const px = (x, y, c) => {
  const X = Math.round((x - X0) * S), Y = Math.round((Y1 - y) * S);
  if (X < 0 || Y < 0 || X >= W || Y >= H) return;
  const i = (Y * W + X) * 3; img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2];
};
const line = (a, b, c, thick = 0) => {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * S * 2));
  for (let i = 0; i <= n; i++) {
    const x = a[0] + ((b[0] - a[0]) * i) / n, y = a[1] + ((b[1] - a[1]) * i) / n;
    px(x, y, c);
    for (let t = 1; t <= thick; t++) { px(x + t / S, y, c); px(x, y + t / S, c); }
  }
};
const hex = (h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
for (const spec of specs) {
  const [name, col] = spec.split('=');
  const c = hex(col);
  for (const s of segs) if (s.L === name) line([s.p[0], s.p[1]], [s.p[2], s.p[3]], c);
}
for (const o of extra) line(o.a, o.b, hex(o.c ?? 'ff00ff'), o.t ?? 1);
// grid ticks every 10 pt
for (let gx = Math.ceil(X0 / 10) * 10; gx <= X1; gx += 10) for (let gy = Y0; gy <= Y1; gy += 0.5) px(gx, gy, gx % 50 === 0 ? [180, 180, 255] : [235, 235, 255]);

// PNG encode
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; img.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3); }
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log(`${out}: ${W}x${H}`);
