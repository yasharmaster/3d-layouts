// Analysis helper: print wall rectangles and door/window symbol clusters in local metres.
import fs from 'node:fs';
const K = 33.1645 / 1000; // metres per PDF point (from the drawing's /Measure viewport dictionary)
const segs = JSON.parse(fs.readFileSync('source/extract/segments.json', 'utf8'));
const inPlan = (s) => Math.min(s.p[0], s.p[2]) > 200 && Math.max(s.p[0], s.p[2]) < 520 && Math.min(s.p[1], s.p[3]) > 75 && Math.max(s.p[1], s.p[3]) < 560;
const hatch = segs.filter((s) => s.L === 'A-WALL HATCH' && inPlan(s));
const byId = new Map();
for (const s of hatch) (byId.get(s.id) ?? byId.set(s.id, []).get(s.id)).push(s);
const rects = [];
for (const arr of byId.values()) {
  const xs = arr.flatMap((s) => [s.p[0], s.p[2]]), ys = arr.flatMap((s) => [s.p[1], s.p[3]]);
  rects.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
}
const minX = Math.min(...rects.map((r) => r.x0)), maxY = Math.max(...rects.map((r) => r.y1));
const mx = (x) => (x - minX) * K, mz = (y) => (maxY - y) * K;
console.log(`origin pt: x=${minX} y=${maxY}; rects=${rects.length}`);
rects.sort((a, b) => b.y1 - a.y1 || a.x0 - b.x0);
for (const r of rects) {
  console.log(`R x[${mx(r.x0).toFixed(3)}, ${mx(r.x1).toFixed(3)}] z[${mz(r.y1).toFixed(3)}, ${mz(r.y0).toFixed(3)}]  w=${((r.x1 - r.x0) * K).toFixed(3)} d=${((r.y1 - r.y0) * K).toFixed(3)}`);
}
// cluster other layers
for (const L of (process.argv[2] ?? 'A-DWV').split(',')) {
  const ss = segs.filter((s) => s.L === L && inPlan(s));
  const cl = [];
  for (const s of ss) {
    const b = { x0: Math.min(s.p[0], s.p[2]), x1: Math.max(s.p[0], s.p[2]), y0: Math.min(s.p[1], s.p[3]), y1: Math.max(s.p[1], s.p[3]), n: 1 };
    let merged = null;
    for (const c of cl) {
      if (b.x0 <= c.x1 + 0.3 && b.x1 >= c.x0 - 0.3 && b.y0 <= c.y1 + 0.3 && b.y1 >= c.y0 - 0.3) {
        if (!merged) { c.x0 = Math.min(c.x0, b.x0); c.x1 = Math.max(c.x1, b.x1); c.y0 = Math.min(c.y0, b.y0); c.y1 = Math.max(c.y1, b.y1); c.n++; merged = c; }
        else { merged.x0 = Math.min(merged.x0, c.x0); merged.x1 = Math.max(merged.x1, c.x1); merged.y0 = Math.min(merged.y0, c.y0); merged.y1 = Math.max(merged.y1, c.y1); merged.n += c.n; c.dead = true; }
      }
    }
    if (!merged) cl.push(b);
    for (let i = cl.length - 1; i >= 0; i--) if (cl[i].dead) cl.splice(i, 1);
  }
  console.log(`\n${L}: ${cl.length} clusters`);
  cl.sort((a, b) => b.y1 - a.y1 || a.x0 - b.x0);
  for (const c of cl) console.log(`C x[${mx(c.x0).toFixed(3)}, ${mx(c.x1).toFixed(3)}] z[${mz(c.y1).toFixed(3)}, ${mz(c.y0).toFixed(3)}] n=${c.n}  size ${((c.x1 - c.x0) * K).toFixed(3)} x ${((c.y1 - c.y0) * K).toFixed(3)}`);
}
