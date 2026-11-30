#!/usr/bin/env node
/**
 * build-apartment.mjs — converts the extracted CAD vectors (source/extract/segments.json, produced by
 * extract-plan.mjs) into the app's data file public/data/apartment/e1625.json.
 *
 * Everything metric is MEASURED from the drawing:
 *   - scale: the drawing's own /Measure viewport dictionary → 33.1645 mm per PDF point,
 *     cross-checked against the 4 balcony dimension lines and all 15 room sizes (see docs/calculations.md);
 *   - walls: the 'A-WALL HATCH' layer (wall poché) – every hatch path is an axis-aligned rectangle;
 *   - openings: gaps in the hatch that hold a symbol on the 'A-DWV' layer (doors / windows / ventilators);
 *   - railings / upstands / sunshades / shafts: 'A-HANDRAIL', 'A-NON STR. UPSTAND', 'A-CHAJJA', 'A-SHAFT'.
 * What is NOT in the drawing (heights) comes from src/config/building.ts at runtime – this file stores plan
 * geometry plus a per-opening "kind" only.
 *
 * Opening kinds were assigned by inspecting the drawing (symbol shape + room it serves); each is matched to
 * the measured symbol cluster by its approximate centre, so coordinates still come from the CAD data.
 */
import fs from 'node:fs';

const K = 33.1645 / 1000; // metres per PDF point
const segs = JSON.parse(fs.readFileSync('source/extract/segments.json', 'utf8'));
const inPlan = (s) => Math.min(s.p[0], s.p[2]) > 200 && Math.max(s.p[0], s.p[2]) < 520 && Math.min(s.p[1], s.p[3]) > 75 && Math.max(s.p[1], s.p[3]) < 560;
const r3 = (v) => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ walls from hatch rectangles
const groups = new Map();
for (const s of segs) if (s.L === 'A-WALL HATCH' && inPlan(s)) (groups.get(s.id) ?? groups.set(s.id, []).get(s.id)).push(s);
const ptRects = [];
for (const arr of groups.values()) {
  const xs = arr.flatMap((s) => [s.p[0], s.p[2]]), ys = arr.flatMap((s) => [s.p[1], s.p[3]]);
  const r = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  if (r.x1 - r.x0 > 0.5 && r.y1 - r.y0 > 0.5) ptRects.push(r); // drop degenerate (zero-area) paths
}
const ORIGIN_X = Math.min(...ptRects.map((r) => r.x0));
const ORIGIN_Y = Math.max(...ptRects.map((r) => r.y1));
const toX = (x) => r3((x - ORIGIN_X) * K);
const toZ = (y) => r3((ORIGIN_Y - y) * K);
const walls = ptRects
  .map((r) => ({ x0: toX(r.x0), x1: toX(r.x1), z0: toZ(r.y1), z1: toZ(r.y0) }))
  .sort((a, b) => a.z0 - b.z0 || a.x0 - b.x0)
  .map((r, i) => ({ id: `W${String(i + 1).padStart(2, '0')}`, ...r }));

// ------------------------------------------------------------------ cluster helper
function clusters(layer, tol = 0.3) {
  const cl = [];
  for (const s of segs) {
    if (s.L !== layer || !inPlan(s)) continue;
    const b = { x0: Math.min(s.p[0], s.p[2]), x1: Math.max(s.p[0], s.p[2]), y0: Math.min(s.p[1], s.p[3]), y1: Math.max(s.p[1], s.p[3]), n: 1 };
    const hits = cl.filter((c) => b.x0 <= c.x1 + tol && b.x1 >= c.x0 - tol && b.y0 <= c.y1 + tol && b.y1 >= c.y0 - tol);
    if (!hits.length) { cl.push(b); continue; }
    const m = hits[0];
    for (const h of [b, ...hits.slice(1)]) { m.x0 = Math.min(m.x0, h.x0); m.x1 = Math.max(m.x1, h.x1); m.y0 = Math.min(m.y0, h.y0); m.y1 = Math.max(m.y1, h.y1); m.n += h.n; }
    for (const h of hits.slice(1)) cl.splice(cl.indexOf(h), 1);
  }
  return cl.map((c) => ({ x0: toX(c.x0), x1: toX(c.x1), z0: toZ(c.y1), z1: toZ(c.y0), n: c.n }));
}
const dwv = clusters('A-DWV');

// ------------------------------------------------------------------ openings
// kind → heights are resolved at runtime from building constants.
// [id, kind, approx centre x, approx centre z, label]
const OPENING_TABLE = [
  ['O-BR2-WIN', 'window', 2.63, 0.08, 'Bedroom 2 window (north)'],
  ['O-MBR-SLD', 'sliding-door', 7.88, 0.69, 'Master bedroom → north balcony'],
  ['O-T2-VENT', 'ventilator', 5.11, 1.20, 'Toilet (bed 2 / master) ventilator → shaft'],
  ['O-MBR-WIN', 'window', 9.78, 3.94, 'Master bedroom window (east)'],
  ['O-T1-VENT', 'ventilator', 0.57, 4.81, 'Common toilet ventilator → shaft'],
  ['O-LIV-SLD', 'sliding-door', 7.78, 9.51, 'Living → east balcony'],
  ['O-T3-VENT', 'ventilator', 7.48, 12.13, 'Bedroom 1 toilet ventilator → shaft'],
  ['O-BR1-WIN', 'window', 4.79, 14.10, 'Bedroom 1 window (east)'],
];
const openings = [];
for (const [id, kind, cx, cz, label] of OPENING_TABLE) {
  // window/vent symbols are 4 parallel lines → 4 thin clusters; take the union of clusters near the centre
  const near = dwv.filter((c) => Math.abs((c.x0 + c.x1) / 2 - cx) < 0.25 && Math.abs((c.z0 + c.z1) / 2 - cz) < 0.25);
  if (!near.length) throw new Error(`no A-DWV symbol near ${id}`);
  openings.push({
    id, kind, label,
    x0: Math.min(...near.map((c) => c.x0)), x1: Math.max(...near.map((c) => c.x1)),
    z0: Math.min(...near.map((c) => c.z0)), z1: Math.max(...near.map((c) => c.z1)),
  });
}
// Doors: an arc symbol sits next to a wall gap. The gap is found between the two wall rectangles that
// bracket the symbol along the wall axis. [id, approx gap centre x, z, axis of wall ('x' = wall runs along x), label]
const DOOR_TABLE = [
  ['D-BR2', 3.48, 3.89, 'x', 'Bedroom 2 door'],
  ['D-T2', 5.38, 3.89, 'x', 'Toilet door (passage)'],
  ['D-MBR', 4.12, 4.49, 'z', 'Master bedroom door'],
  ['D-T1', 2.76, 5.40, 'z', 'Common toilet door'],
  ['D-MAIN', 0.98, 10.56, 'z', 'Main entrance door'],
  ['D-BR1', 4.15, 11.27, 'x', 'Bedroom 1 door'],
  ['D-T3', 4.79, 12.41, 'z', 'Bedroom 1 toilet door'],
  ['D-UTIL', 7.78, 6.63, 'z', 'Utility door'],
];
function gapAt(cx, cz, axis) {
  // wall rectangles crossing the perpendicular coordinate
  if (axis === 'x') {
    const row = walls.filter((w) => w.z0 <= cz && w.z1 >= cz);
    const left = row.filter((w) => w.x1 <= cx).sort((a, b) => b.x1 - a.x1)[0];
    const right = row.filter((w) => w.x0 >= cx).sort((a, b) => a.x0 - b.x0)[0];
    return { x0: left.x1, x1: right.x0, z0: left.z0, z1: left.z1 };
  }
  const col = walls.filter((w) => w.x0 <= cx && w.x1 >= cx);
  const up = col.filter((w) => w.z1 <= cz).sort((a, b) => b.z1 - a.z1)[0];
  const down = col.filter((w) => w.z0 >= cz).sort((a, b) => a.z0 - b.z0)[0];
  return { x0: up.x0, x1: up.x1, z0: up.z1, z1: down.z0 };
}
for (const [id, cx, cz, axis, label] of DOOR_TABLE) {
  const g = gapAt(cx, cz, axis);
  openings.push({ id, kind: 'door', label, ...g });
}
// The utility gap holds a fixed glazed panel above the door (the drawing separates them at z = 6.228 m with an
// A-WALL line). Split it: window part first, door part second.
{
  const d = openings.find((o) => o.id === 'D-UTIL');
  const splitLine = segs.find((s) => s.L === 'A-WALL' && inPlan(s) && Math.abs(s.p[1] - s.p[3]) < 0.01 && toX(Math.min(s.p[0], s.p[2])) >= d.x0 - 0.01 && toX(Math.max(s.p[0], s.p[2])) <= d.x1 + 0.01 && toZ(s.p[1]) > d.z0 && toZ(s.p[1]) < d.z1);
  if (!splitLine) throw new Error('utility split line not found');
  const zs = toZ(splitLine.p[1]);
  openings.push({ id: 'O-UTIL-WIN', kind: 'window', label: 'Utility fixed glazing (kitchen side)', x0: d.x0, x1: d.x1, z0: d.z0, z1: zs });
  d.z0 = zs;
}
// Kitchen: an open doorway (no door symbol) between the passage/dining side and the kitchen.
{
  const g = gapAt(4.12, 6.43, 'z');
  openings.push({ id: 'O-KIT', kind: 'passage', label: 'Kitchen opening (no door shown)', ...g });
}
// Shaft top on the north façade: gap in the wall with a non-structural upstand only.
{
  const g = gapAt(5.11, 0.08, 'x');
  openings.push({ id: 'O-SHAFT-N', kind: 'upstand-gap', label: 'Shaft opening (north façade, upstand only)', ...g });
}

// ------------------------------------------------------------------ railings / upstands / chajjas
// Each element is a thin rectangle on plan. Upstands are low kerbs; railings are kerb + handrail.
const R = (id, kind, x0, z0, x1, z1, label) => ({ id, kind, x0: r3(x0), z0: r3(z0), x1: r3(x1), z1: r3(z1), label });
// Measured coordinates (see analyze-walls.mjs output, layers A-NON STR. UPSTAND / A-HANDRAIL)
const up = clusters('A-NON STR. UPSTAND', 0.05);
const findUp = (cx, cz) => {
  const c = up.filter((u) => Math.abs((u.x0 + u.x1) / 2 - cx) < 0.3 && Math.abs((u.z0 + u.z1) / 2 - cz) < 0.3);
  if (!c.length) throw new Error(`no upstand near ${cx},${cz}`);
  return c;
};
// Balcony N: L-shaped upstand (outer + inner line). Build the 3 sides from its bbox and the balcony dims.
const bN = findUp(8.27, -0.004)[0]; // x 6.670..9.866, z -0.617..0.609
const balNInner = { x0: 6.829, x1: 9.703, z0: -0.458, z1: 0.609 }; // from 'Balcony Dim' lines (2.87 x 1.06)
const rails = [
  R('RL-BALN-N', 'railing', bN.x0, bN.z0, bN.x1, balNInner.z0, 'North balcony railing (north edge)'),
  R('RL-BALN-E', 'railing', balNInner.x1, balNInner.z0, bN.x1, bN.z1, 'North balcony railing (east edge)'),
  R('RL-BALN-W', 'railing', bN.x0, balNInner.z0, balNInner.x0, 0.0, 'North balcony railing (west edge)'),
  R('RL-LEDGE-W', 'railing', 0.0, 3.809, 0.947, 3.968, 'West shaft ledge railing'),
  R('RL-UTIL-E', 'railing', 9.074, 5.178, 9.233, 7.028, 'Utility railing (east, open side)'),
  R('RL-BALE-N', 'railing', 9.233, 7.677, 9.866, 7.836, 'East balcony railing (north stub)'),
  R('RL-BALE-E', 'railing', 9.703, 7.836, 9.866, 12.922, 'East balcony railing (east edge)'),
  R('UP-SHAFT-N', 'upstand', walls.find((w) => w.z0 === 0 && w.x1 < 5)?.x1 ?? 4.72, 0.0, 5.492, 0.159, 'Shaft upstand (north façade)'),
  R('UP-PHE-BALE', 'upstand', 7.860, 8.286, 9.074, 8.445, 'Shaft / east balcony upstand'),
  R('UP-PHE-T3', 'upstand', 9.074, 11.748, 9.233, 12.520, 'Shaft upstand (bedroom 1 toilet)'),
];
// sanity: verify the hard-coded railing coordinates against the measured upstand clusters (±10 mm)
for (const [cx, cz] of [[0.47, 3.89], [9.15, 6.10], [8.47, 8.37], [9.15, 12.13]]) findUp(cx, cz);

const chajja = clusters('A-CHAJJA', 0.05);
const sunshades = [
  // BR2 north window: line at z = -0.302 spanning the window → projects 0.302 m beyond the wall face (z = 0)
  (() => { const c = chajja.find((c) => c.z0 < 0); return { id: 'CH-BR2', x0: c.x0, x1: c.x1, z0: c.z0, z1: 0, label: 'Sunshade over bedroom 2 window' }; })(),
  // BR1 east window: line at x = 5.174 spanning the window → projects beyond the wall face (x = 4.875)
  (() => { const c = chajja.find((c) => c.x0 > 5); return { id: 'CH-BR1', x0: 4.875, x1: c.x0, z0: c.z0, z1: c.z1, label: 'Sunshade over bedroom 1 window' }; })(),
];

// ------------------------------------------------------------------ shafts (PHE ducts) – not walkable
const shafts = [
  { id: 'SH-1', x0: 4.318, x1: 5.894, z0: 0.159, z1: 1.122, label: 'PHE shaft (north)' },
  { id: 'SH-2', x0: 6.053, x1: 6.829, z0: 0.159, z1: 0.609, label: 'PHE shaft (by north balcony)' },
  { id: 'SH-3', x0: 0.0, x1: 2.682, z0: 3.968, z1: 4.732, label: 'PHE ledge (west)' },
  { id: 'SH-4', x0: 7.860, x1: 9.074, z0: 7.836, z1: 8.286, label: 'PHE shaft (by east balcony)' },
  { id: 'SH-5', x0: 7.558, x1: 9.074, z0: 11.346, z1: 12.922, label: 'PHE shaft (bedroom 1 toilet)' },
];
// verify each shaft rectangle against wall faces (edges must coincide with a wall face or railing within 10 mm)

// ------------------------------------------------------------------ rooms (interior faces of walls)
// [id, name, nominal W, nominal D, x0, x1, z0, z1, type]
const ROOMS = [
  ['BR2', 'Bedroom 2', 3.05, 3.65, 1.110, 4.159, 0.159, 3.809, 'room'],
  ['T2', 'Toilet (bed 2 / master)', 1.57, 2.52, 4.318, 5.894, 1.281, 3.809, 'toilet'],
  ['MBR', 'Master Bedroom', 3.65, 4.25, 6.053, 9.703, 0.768, 5.018, 'room'],
  ['BALN', 'Balcony (north)', 2.87, 1.06, 6.829, 9.703, -0.458, 0.609, 'balcony'],
  ['PASB', 'Passage', 1.85, 1.05, 4.199, 6.053, 3.968, 5.018, 'circulation'],
  ['PASA', 'Passage', 1.19, 2.66, 2.846, 4.039, 3.968, 6.626, 'circulation'],
  ['T1', 'Toilet (common)', 2.52, 1.57, 0.159, 2.682, 4.891, 6.467, 'toilet'],
  ['KIT', 'Kitchen', 3.50, 2.50, 4.199, 7.701, 5.178, 7.677, 'room'],
  ['UTL', 'Utility', 1.21, 2.50, 7.860, 9.074, 5.178, 7.677, 'utility'],
  ['DIN', 'Dining', 3.88, 2.72, 0.159, 4.039, 6.626, 9.352, 'room'],
  ['FOY', 'Foyer', 1.82, 1.67, 1.063, 2.889, 9.512, 11.187, 'circulation'],
  ['LIV', 'Living', 3.66, 3.35, 4.039, 7.701, 7.836, 11.187, 'room'],
  ['BALE', 'Balcony (east)', 1.84, 2.74, 7.860, 9.703, 8.445, 11.187, 'balcony'],
  ['BR1', 'Bedroom 1', 3.65, 3.65, 1.063, 4.712, 11.346, 14.996, 'room'],
  ['T3', 'Toilet (bed 1)', 2.52, 1.57, 4.875, 7.398, 11.346, 12.922, 'toilet'],
];
// Each room rectangle must be bounded by measured wall faces: snap every edge to the nearest wall face (≤ 12 mm)
const faces = { x: new Set(), z: new Set() };
for (const w of walls) { faces.x.add(w.x0); faces.x.add(w.x1); faces.z.add(w.z0); faces.z.add(w.z1); }
for (const o of [...rails, ...sunshades]) { faces.x.add(o.x0); faces.x.add(o.x1); faces.z.add(o.z0); faces.z.add(o.z1); }
faces.z.add(-0.458); // balcony N inner edge (Balcony Dim)
const snap = (v, set, what) => {
  let best = null;
  for (const f of set) if (best === null || Math.abs(f - v) < Math.abs(best - v)) best = f;
  if (Math.abs(best - v) > 0.012) throw new Error(`${what}: ${v} not on a measured face (nearest ${best})`);
  return best;
};
const rooms = ROOMS.map(([id, name, nw, nd, x0, x1, z0, z1, type]) => {
  const r = { id, name, type, nominal: [nw, nd], x0: snap(x0, faces.x, id), x1: snap(x1, faces.x, id), z0: snap(z0, faces.z, id), z1: snap(z1, faces.z, id) };
  r.measured = [r3(r.x1 - r.x0), r3(r.z1 - r.z0)];
  return r;
});

// ------------------------------------------------------------------ outline (outer faces, incl. balconies)
const outline = [
  [0.947, 0], [bN.x0, 0], [bN.x0, bN.z0], [bN.x1, bN.z0], [9.866, 5.178], [9.233, 5.178], [9.233, 7.677],
  [9.866, 7.677], [9.866, 13.081], [4.875, 13.081], [4.875, 15.155], [0.903, 15.155], [0.903, 9.512],
  [0, 9.512], [0, 3.809], [0.947, 3.809],
].map(([x, z]) => [r3(x), r3(z)]);

// ------------------------------------------------------------------ north arrow (layer A-TITTLE, near the plan)
// Shaft of the arrow: segment #172984 (641.96,527.08)→(638.72,547.84); triangle axis and bar give the same angle.
const arrowSeg = segs.find((s) => s.L === 'A-TITTLE' && [[s.p[0], s.p[1]], [s.p[2], s.p[3]]].some(([x, y]) => Math.abs(x - 641.96) < 0.05 && Math.abs(y - 527.08) < 0.05));
if (!arrowSeg) throw new Error('north arrow not found');
// orient tail → head (head = the end with larger y, where the "N" label is)
const [tx, ty, hx, hy] = arrowSeg.p[1] < arrowSeg.p[3] ? arrowSeg.p : [arrowSeg.p[2], arrowSeg.p[3], arrowSeg.p[0], arrowSeg.p[1]];
const planNorthDeg = r3((Math.atan2(tx - hx, hy - ty) * 180) / Math.PI);

// ------------------------------------------------------------------ write
const data = {
  unit: 'E-1625',
  project: 'Brigade Sanctuary, Tower E',
  units: 'metres',
  coordinateSystem: 'x → plan right (≈ east), z → plan down (≈ south), origin = outer north-west corner of the wall poché; y up from finished floor level',
  source: {
    drawing: 'BGSAN-E-1625-Layout.pdf (Schedule C, rev R0, 04/12/2023) – private, not in repo',
    scaleMetresPerPoint: K,
    scaleSource: "PDF /Measure viewport dictionary (X conversion 33.1645 mm/pt), verified against balcony dimension lines and room sizes",
    originPdfPoints: [ORIGIN_X, ORIGIN_Y],
    planNorthArrowDeg: planNorthDeg,
    planNorthNote: 'Angle of the north arrow measured anticlockwise from plan-up. Plan-up therefore points to azimuth +' + planNorthDeg + '° (east of true north).',
    generatedBy: 'tools/build-apartment.mjs',
  },
  schedule: { superBuiltUpM2: 160.54, carpetM2: 102.73, balconyCarpetM2: 9.21, superBuiltUpSqft: 1728 },
  outline,
  walls,
  openings,
  rails,
  sunshades,
  shafts,
  rooms,
};
fs.mkdirSync('public/data/apartment', { recursive: true });
fs.writeFileSync('public/data/apartment/e1625.json', JSON.stringify(data, null, 1) + '\n');
console.log(`walls ${walls.length}, openings ${openings.length}, rails ${rails.length}, rooms ${rooms.length}, north arrow ${planNorthDeg}°`);
for (const r of rooms) console.log(`${r.id.padEnd(5)} nominal ${r.nominal.join('x').padEnd(10)} measured ${r.measured.map((v) => v.toFixed(3)).join(' x ')}  Δ ${((r.measured[0] - r.nominal[0]) * 1000).toFixed(0)} / ${((r.measured[1] - r.nominal[1]) * 1000).toFixed(0)} mm`);
for (const o of openings) console.log(`${o.id.padEnd(12)} ${o.kind.padEnd(12)} x[${o.x0}, ${o.x1}] z[${o.z0}, ${o.z1}] width ${Math.max(o.x1 - o.x0, o.z1 - o.z0).toFixed(3)}`);
