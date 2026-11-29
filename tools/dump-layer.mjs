// Quick analysis helper (not part of the app): dumps segments of a layer, grouped by path id.
import fs from 'node:fs';
const segs = JSON.parse(fs.readFileSync('source/extract/segments.json', 'utf8'));
const layer = process.argv[2];
const sel = segs.filter((s) => s.L === layer);
const byId = new Map();
for (const s of sel) (byId.get(s.id) ?? byId.set(s.id, []).get(s.id)).push(s);
for (const [id, arr] of byId) {
  console.log(`#${id} ${arr[0].k} w=${arr[0].w} n=${arr.length}: ` + arr.map((s) => {
    const len = Math.hypot(s.p[2] - s.p[0], s.p[3] - s.p[1]);
    return `(${s.p[0].toFixed(2)},${s.p[1].toFixed(2)})-(${s.p[2].toFixed(2)},${s.p[3].toFixed(2)})[${len.toFixed(2)}]`;
  }).join(' '));
}
