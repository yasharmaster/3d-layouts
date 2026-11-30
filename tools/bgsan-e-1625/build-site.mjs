#!/usr/bin/env node
/**
 * build-site.mjs — extracts Brigade Sanctuary site context (all 8 residential towers, clubhouse,
 * swimming pool, site boundary, Whitefield–Sarjapur main road, internal driveways, sports courts,
 * and NE water body) from the CAD vector layers of the private layout PDF (source/extract/segments.json).
 *
 * Output: public/data/site/sanctuary.json (derived geometric coordinates only; no PDF/images).
 *
 * Coordinate frame: identical to public/data/apartment/e1625.json:
 *   - metres, x → plan right (~98.9° E), z → plan down (~188.9° S)
 *   - anchored at the outer north-east corner of Tower E = outer NE corner of E-1625 (x = 9.866, z = -0.617).
 *
 * Scale calibration:
 *   - Key Plan: K_KP = sqrt(60399.33 m² / 4480.661 pt²) = 3.671513 m/pt from the official Sanction Plan
 *     Total Site Area (60,399.33 m²) and the 43-segment closed SITE-REVENUE BOUNDARY polygon.
 *   - Block Plan: K_BP = K_KP / (79.080 / 29.160) = 1.353835 m/pt from the Block F&G CAD span ratio.
 */
import fs from 'node:fs';

const segs = JSON.parse(fs.readFileSync('source/extract/segments.json', 'utf8'));
const apt = JSON.parse(fs.readFileSync('public/data/apartment/e1625.json', 'utf8'));

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ 1. Chain SITE-REVENUE BOUNDARY & calibrate K_KP
const SANCTION_TOTAL_SITE_AREA_M2 = 60399.33;
const rawBnd = segs
  .filter((s) => s.L === 'SITE-REVENUE BOUNDARY')
  .map((s) => [
    [s.p[0], s.p[1]],
    [s.p[2], s.p[3]],
  ]);

function chainClosed(edges, tol = 2.0) {
  const pts = [edges[0][0], edges[0][1]];
  const used = new Set([0]);
  while (used.size < edges.length) {
    const cur = pts[pts.length - 1];
    let best = -1,
      bestD = Infinity,
      rev = false;
    for (let i = 0; i < edges.length; i++) {
      if (used.has(i)) continue;
      const d0 = Math.hypot(edges[i][0][0] - cur[0], edges[i][0][1] - cur[1]);
      const d1 = Math.hypot(edges[i][1][0] - cur[0], edges[i][1][1] - cur[1]);
      if (d0 < bestD) {
        bestD = d0;
        best = i;
        rev = false;
      }
      if (d1 < bestD) {
        bestD = d1;
        best = i;
        rev = true;
      }
    }
    if (best < 0 || bestD > tol) throw new Error(`Boundary gap ${bestD.toFixed(3)} at ${cur}`);
    used.add(best);
    pts.push(rev ? edges[best][0] : edges[best][1]);
  }
  if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < tol) pts.pop();
  return pts;
}

const bndPt = chainClosed(rawBnd);
function polyArea2D(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}
const bndAreaPt2 = polyArea2D(bndPt);
const K_KP = Math.sqrt(SANCTION_TOTAL_SITE_AREA_M2 / bndAreaPt2);

// Block Plan scale from F&G height ratio (79.080 pt in Block Plan vs 29.160 pt in Key Plan)
const K_BP = K_KP / (79.08 / 29.16);

// Anchor: outer NE corner of Tower E = outer NE corner of E-1625
const APT_NE = [9.866, -0.617]; // max x and min z of E-1625 (north & east balcony outer faces)
const KP_E_NE = [765.92, 503.56];
const BP_E_NE = [739.76, 425.8];

const kpX = (x) => r2(APT_NE[0] + (x - KP_E_NE[0]) * K_KP);
const kpZ = (y) => r2(APT_NE[1] + (KP_E_NE[1] - y) * K_KP);
const kpPt = ([x, y]) => [kpX(x), kpZ(y)];

const bpX = (x) => r3(APT_NE[0] + (x - BP_E_NE[0]) * K_BP);
const bpZ = (y) => r3(APT_NE[1] + (BP_E_NE[1] - y) * K_BP);

// ------------------------------------------------------------------ 2. Watertight rectilinear flood-fill + polygon & box extraction
function extractRectilinearMass(layers, bboxPt, toX, toZ, extraExcludeFn = null) {
  const [bx0, by0, bx1, by1] = bboxPt;
  const ss = segs.filter(
    (s) =>
      layers.includes(s.L) &&
      s.p[0] >= bx0 &&
      s.p[2] >= bx0 &&
      s.p[0] <= bx1 &&
      s.p[2] <= bx1 &&
      s.p[1] >= by0 &&
      s.p[3] >= by0 &&
      s.p[1] <= by1 &&
      s.p[3] <= by1,
  );
  const uniq = (arr, eps = 0.04) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const out = [sorted[0]];
    for (const v of sorted) if (v - out[out.length - 1] > eps) out.push(v);
    return out;
  };
  const xsPt = uniq([bx0 - 1, ...ss.flatMap((s) => [s.p[0], s.p[2]]), bx1 + 1]);
  const ysPt = uniq([by0 - 1, ...ss.flatMap((s) => [s.p[1], s.p[3]]), by1 + 1]);
  const nx = xsPt.length - 1,
    ny = ysPt.length - 1;

  const vWall = (i, j) => {
    const x = xsPt[i],
      ym = (ysPt[j] + ysPt[j + 1]) / 2;
    return ss.some(
      (s) =>
        Math.abs(s.p[0] - x) < 0.05 &&
        Math.abs(s.p[2] - x) < 0.05 &&
        Math.min(s.p[1], s.p[3]) <= ym + 0.02 &&
        Math.max(s.p[1], s.p[3]) >= ym - 0.02,
    );
  };
  const hWall = (i, j) => {
    const y = ysPt[j],
      xm = (xsPt[i] + xsPt[i + 1]) / 2;
    return ss.some(
      (s) =>
        Math.abs(s.p[1] - y) < 0.05 &&
        Math.abs(s.p[3] - y) < 0.05 &&
        Math.min(s.p[0], s.p[2]) <= xm + 0.02 &&
        Math.max(s.p[0], s.p[2]) >= xm - 0.02,
    );
  };

  const outside = Array.from({ length: nx }, () => new Uint8Array(ny));
  const q = [[0, 0]];
  outside[0][0] = 1;
  while (q.length) {
    const [i, j] = q.pop();
    if (i > 0 && !outside[i - 1][j] && !vWall(i, j)) {
      outside[i - 1][j] = 1;
      q.push([i - 1, j]);
    }
    if (i + 1 < nx && !outside[i + 1][j] && !vWall(i + 1, j)) {
      outside[i + 1][j] = 1;
      q.push([i + 1, j]);
    }
    if (j > 0 && !outside[i][j - 1] && !hWall(i, j)) {
      outside[i][j - 1] = 1;
      q.push([i, j - 1]);
    }
    if (j + 1 < ny && !outside[i][j + 1] && !hWall(i, j + 1)) {
      outside[i][j + 1] = 1;
      q.push([i, j + 1]);
    }
  }

  // Convert grid coordinates to metric X (increasing) and metric Z (increasing as yPt decreases!)
  const xm = xsPt.map(toX);
  // Reverse Y index so z increases with index k = 0..ny
  const zm = [...ysPt].reverse().map(toZ);
  const inside = Array.from({ length: nx }, (_, i) =>
    Uint8Array.from({ length: ny }, (_, k) => {
      const j = ny - 1 - k;
      if (outside[i][j]) return 0;
      if (extraExcludeFn) {
        const cx = (xm[i] + xm[i + 1]) / 2,
          cz = (zm[k] + zm[k + 1]) / 2;
        if (extraExcludeFn(cx, cz)) return 0;
      }
      return 1;
    }),
  );

  return gridToGeometry(xm, zm, inside);
}

/** Merge grid `inside[i][k]` into maximal rectangles + clean boundary polygon loops. */
function gridToGeometry(xm, zm, inside) {
  const nx = xm.length - 1,
    ny = zm.length - 1;
  // 1) Greedy maximal rectangle merge: first merge contiguous runs along X per row k, then merge identical X-intervals along Z
  let active = new Map(); // "x0,x1" -> { i0, i1, k0, k1 }
  const boxes = [];
  for (let k = 0; k < ny; k++) {
    const next = new Map();
    let i = 0;
    while (i < nx) {
      if (!inside[i][k]) {
        i++;
        continue;
      }
      let i1 = i + 1;
      while (i1 < nx && inside[i1][k]) i1++;
      const key = `${i},${i1}`;
      if (active.has(key)) {
        const prev = active.get(key);
        prev.k1 = k + 1;
        next.set(key, prev);
        active.delete(key);
      } else {
        next.set(key, { i0: i, i1, k0: k, k1: k + 1 });
      }
      i = i1;
    }
    for (const r of active.values()) boxes.push({ x0: xm[r.i0], x1: xm[r.i1], z0: zm[r.k0], z1: zm[r.k1] });
    active = next;
  }
  for (const r of active.values()) boxes.push({ x0: xm[r.i0], x1: xm[r.i1], z0: zm[r.k0], z1: zm[r.k1] });

  // 2) Directed boundary half-edges around inside cells (CW in (x, z) so Three.js Shape in (x, -z) is CCW)
  const edges = [];
  const isIn = (i, k) => i >= 0 && i < nx && k >= 0 && k < ny && inside[i][k] === 1;
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < ny; k++) {
      if (!inside[i][k]) continue;
      if (!isIn(i, k - 1)) edges.push([[xm[i], zm[k]], [xm[i + 1], zm[k]]]); // top (-z)
      if (!isIn(i + 1, k)) edges.push([[xm[i + 1], zm[k]], [xm[i + 1], zm[k + 1]]]); // right (+x)
      if (!isIn(i, k + 1)) edges.push([[xm[i + 1], zm[k + 1]], [xm[i], zm[k + 1]]]); // bottom (+z)
      if (!isIn(i - 1, k)) edges.push([[xm[i], zm[k + 1]], [xm[i], zm[k]]]); // left (-x)
    }
  }
  // Chain directed edges into loops and drop collinear vertices
  const used = new Uint8Array(edges.length);
  const loops = [];
  for (let s = 0; s < edges.length; s++) {
    if (used[s]) continue;
    used[s] = 1;
    const loop = [edges[s][0], edges[s][1]];
    while (true) {
      const cur = loop[loop.length - 1];
      if (Math.abs(cur[0] - loop[0][0]) < 1e-6 && Math.abs(cur[1] - loop[0][1]) < 1e-6) {
        loop.pop();
        break;
      }
      let found = -1;
      for (let e = 0; e < edges.length; e++) {
        if (!used[e] && Math.abs(edges[e][0][0] - cur[0]) < 1e-6 && Math.abs(edges[e][0][1] - cur[1]) < 1e-6) {
          found = e;
          break;
        }
      }
      if (found < 0) break;
      used[found] = 1;
      loop.push(edges[found][1]);
    }
    // Simplify collinear vertices
    const simp = [];
    for (let idx = 0; idx < loop.length; idx++) {
      const a = loop[(idx - 1 + loop.length) % loop.length];
      const b = loop[idx];
      const c = loop[(idx + 1) % loop.length];
      const collinear =
        (Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(b[0] - c[0]) < 1e-5) ||
        (Math.abs(a[1] - b[1]) < 1e-5 && Math.abs(b[1] - c[1]) < 1e-5);
      if (!collinear) simp.push([r3(b[0]), r3(b[1])]);
    }
    if (simp.length >= 4) loops.push(simp);
  }
  const areaM2 = r2(boxes.reduce((sum, b) => sum + (b.x1 - b.x0) * (b.z1 - b.z0), 0));
  return { polygons: loops, boxes, areaM2 };
}

// Point-in-polygon for subtracting E-1625's footprint on Floor 16 of Tower E
function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i],
      [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
// E-1625 envelope for carving Floor 16 of Tower E (include 0.15 m margin around E-1625's outline & north/east balconies so no wall z-fights)
const inE1625 = (x, z) => {
  if (pointInPoly(x, z, apt.outline)) return true;
  // Also keep clear of E-1625's north window/chajja band (x >= 0.90, z <= 0.05) and SE bedroom 1 window alcove (x >= 4.85, z <= 15.20)
  if (x >= 0.85 && z <= 0.05 && z >= -0.7) return true;
  if (x >= 4.85 && z >= 13.05 && z <= 15.2) return true;
  return false;
};

// ------------------------------------------------------------------ 3. Extract all towers
const towerEFull = extractRectilinearMass(['A-CHAJJA'], [724, 384, 741, 427], bpX, bpZ);
const towerEHostFloor = extractRectilinearMass(['A-CHAJJA'], [724, 384, 741, 427], bpX, bpZ, inE1625);

const towerDefs = [
  { id: 'T-A', name: 'Tower A', bbox: [722, 512, 731, 527], labels: [{ text: 'Tower A', pt: [726.7, 519.4] }] },
  {
    id: 'T-BC',
    name: 'Tower B & C',
    bbox: [733, 522, 766, 531],
    labels: [
      { text: 'Tower B', pt: [741.8, 526.7] },
      { text: 'Tower C', pt: [757.0, 526.7] },
    ],
  },
  { id: 'T-D', name: 'Tower D', bbox: [761, 507, 770, 521], labels: [{ text: 'Tower D', pt: [765.5, 513.9] }] },
  { id: 'T-H', name: 'Tower H', bbox: [733, 507, 751, 515], labels: [{ text: 'Tower H', pt: [742.2, 511.2] }] },
  {
    id: 'T-FG',
    name: 'Tower F & G',
    bbox: [736, 471, 744, 503],
    labels: [
      { text: 'Tower G', pt: [739.8, 494.0] },
      { text: 'Tower F', pt: [739.8, 479.5] },
    ],
  },
];

const towers = [
  {
    id: 'T-E',
    name: 'Tower E',
    isHostTower: true,
    upperFloors: 27,
    sanctionHeightM: 83.7,
    sanctionTypicalBuaM2: 898.18,
    ...towerEFull,
    hostFloor: {
      polygons: towerEHostFloor.polygons,
      boxes: towerEHostFloor.boxes,
      areaM2: towerEHostFloor.areaM2,
    },
    labels: [{ text: 'Tower E (yours)', at: [2.5, 26.0] }],
  },
  ...towerDefs.map((d) => {
    const geom = extractRectilinearMass(['A-CHAJJA', 'R C WALL', 'RC WALL'], d.bbox, kpX, kpZ);
    return {
      id: d.id,
      name: d.name,
      isHostTower: false,
      upperFloors: 27,
      sanctionHeightM: 83.7,
      ...geom,
      labels: d.labels.map((l) => ({ text: l.text, at: kpPt(l.pt) })),
    };
  }),
];

// ------------------------------------------------------------------ 4. Clubhouse & 25m x 9m Swimming Pool
// Clubhouse building mass from Key Plan CAD walls (x [709.76, 718.76], y [505.72, 530.56]; G+2 floors, height 14.95 m on Sanction Plan)
const clubhouseBoxes = [
  { x0: kpX(709.76), x1: kpX(718.76), z0: kpZ(530.56), z1: kpZ(520.2) }, // north wing (MPH, AV room, cafeteria)
  { x0: kpX(715.6), x1: kpX(718.76), z0: kpZ(520.2), z1: kpZ(514.72) }, // central lobby / gym bridge (east of pool)
  { x0: kpX(709.76), x1: kpX(718.76), z0: kpZ(514.72), z1: kpZ(505.72) }, // south wing (creche, clinic, convenience store)
];
const clubhousePolygon = [
  kpPt([709.76, 530.56]),
  kpPt([718.76, 530.56]),
  kpPt([718.76, 505.72]),
  kpPt([709.76, 505.72]),
  kpPt([709.76, 514.72]),
  kpPt([715.6, 514.72]),
  kpPt([715.6, 520.2]),
  kpPt([709.76, 520.2]),
];
const swimmingPool = {
  name: 'Swimming Pool (25 × 9 m)',
  x0: kpX(708.2),
  x1: kpX(715.04),
  z0: kpZ(519.28),
  z1: kpZ(516.76),
  deck: { x0: kpX(706.8), x1: kpX(715.4), z0: kpZ(520.0), z1: kpZ(515.2) },
};

// ------------------------------------------------------------------ 5. Roads, Water Body & Sports Courts / Landscape Zones
// Whitefield–Sarjapur Main Road: fit direction from SITE-MEDIAN endpoints (666.08,528.76) -> (698.66,450.94)
// and build clean extended highway carriageway + median strips (~1.2 km long so horizon view looks continuous)
const roadA = kpPt([666.26, 528.82]); // NW ("To Gunjur / Whitefield")
const roadB = kpPt([698.66, 450.94]); // SE ("To Dommasandra / Sarjapur")
const rdx = roadB[0] - roadA[0],
  rdz = roadB[1] - roadA[1];
const rlen = Math.hypot(rdx, rdz);
const ux = rdx / rlen,
  uz = rdz / rlen; // along road (NW -> SE)
const nxRoad = -uz,
  nzRoad = ux; // perpendicular (towards site = ENE)
function roadStrip(tStart, tEnd, off0, off1) {
  const p = (t, o) => [r2(roadA[0] + ux * t + nxRoad * o), r2(roadA[1] + uz * t + nzRoad * o)];
  return [p(tStart, off0), p(tEnd, off0), p(tEnd, off1), p(tStart, off1)];
}
const mainRoad = {
  name: 'Whitefield–Sarjapur Main Road',
  carriageway: roadStrip(-500, rlen + 500, -16, 16),
  median: roadStrip(-500, rlen + 500, -1.0, 1.0),
  wideningCorridor: roadStrip(-500, rlen + 500, 16, 36),
  labels: [
    { text: '← Whitefield / Varthur', at: [r2(roadA[0] - ux * 80), r2(roadA[1] - uz * 80)] },
    { text: 'Sarjapur / Dommasandra →', at: [r2(roadB[0] + ux * 80), r2(roadB[1] + uz * 80)] },
  ],
};

// NE Water Body / Tank (from SITE-WATER BODY outer & inner loops)
const waterBody = {
  name: 'Lake / Tank (NE)',
  outer: [kpPt([767.72, 553.2]), kpPt([795.44, 553.84]), kpPt([791.12, 525.16]), kpPt([767.72, 525.16])],
  water: [kpPt([770.2, 550.8]), kpPt([792.6, 551.3]), kpPt([788.9, 527.6]), kpPt([770.2, 527.6])],
};

// Sports courts & key landscape zones (from CAD L-ELE 1 / L-ELE 3 / master plan legend)
const courts = [
  {
    id: 'futsal',
    name: 'Futsal Court (5-a-side)',
    kind: 'futsal',
    x0: kpX(771.08),
    x1: kpX(774.68),
    z0: kpZ(498.76),
    z1: kpZ(491.92),
  },
  {
    id: 'cricket',
    name: 'Cricket Practice Nets',
    kind: 'cricket',
    x0: kpX(776.24),
    x1: kpX(779.12),
    z0: kpZ(498.04),
    z1: kpZ(492.52),
  },
  {
    id: 'tennis',
    name: 'Tennis Court',
    kind: 'tennis',
    x0: kpX(746.72),
    x1: kpX(751.64),
    z0: kpZ(486.76),
    z1: kpZ(477.04),
  },
  {
    id: 'basketball',
    name: 'Basketball Court',
    kind: 'basketball',
    x0: kpX(752.96),
    x1: kpX(758.24),
    z0: kpZ(487.6),
    z1: kpZ(479.56),
  },
];

// Internal 6m fire-driveway & podium loops + green park zones
const zones = [
  {
    id: 'central-courtyard',
    name: 'Central Courtyard & Amphitheatre',
    kind: 'lawn',
    polygon: [kpPt([744.2, 503.0]), kpPt([759.2, 503.0]), kpPt([759.2, 473.0]), kpPt([744.2, 473.0])],
  },
  {
    id: 'north-courtyard',
    name: 'Spine Park & Reflexology Lawn',
    kind: 'lawn',
    polygon: [kpPt([734.6, 522.2]), kpPt([760.5, 522.2]), kpPt([760.5, 515.4]), kpPt([734.6, 515.4])],
  },
  {
    id: 'east-park',
    name: 'East Sports & POS Park',
    kind: 'lawn',
    polygon: [kpPt([768.2, 500.4]), kpPt([787.5, 497.4]), kpPt([768.2, 485.0])],
  },
  {
    id: 'ne-pos',
    name: 'NE Park (POS-03)',
    kind: 'lawn',
    polygon: [kpPt([766.5, 534.0]), kpPt([776.2, 533.2]), kpPt([774.6, 520.5]), kpPt([766.5, 520.5])],
  },
  {
    id: 'arrival-garden',
    name: 'Arrival Plaza & Tropical Island',
    kind: 'garden',
    polygon: [kpPt([688.5, 534.0]), kpPt([706.5, 534.0]), kpPt([706.5, 500.0]), kpPt([682.5, 500.0])],
  },
  {
    id: 'sw-wooded',
    name: 'Wooded Reserve & Orchard',
    kind: 'forest',
    polygon: [kpPt([695.0, 497.5]), kpPt([730.0, 497.5]), kpPt([731.5, 466.0]), kpPt([705.0, 466.0])],
  },
  // Fire-driveway asphalt rings around towers (6m driveways from Sanction Plan)
  {
    id: 'driveway-east',
    name: '6 m Fire Driveway',
    kind: 'driveway',
    polygon: [kpPt([732.0, 532.0]), kpPt([771.2, 532.0]), kpPt([771.2, 483.5]), kpPt([758.5, 476.0]), kpPt([743.5, 469.5]), kpPt([734.5, 469.5]), kpPt([734.5, 506.0]), kpPt([720.5, 506.0]), kpPt([720.5, 528.5]), kpPt([732.0, 528.5])],
  },
];

const siteData = {
  project: 'Brigade Sanctuary',
  units: 'metres (same coordinate frame as e1625.json)',
  calibration: {
    keyPlanScaleMPerPt: r3(K_KP),
    blockPlanScaleMPerPt: r3(K_BP),
    sanctionTotalSiteAreaM2: SANCTION_TOTAL_SITE_AREA_M2,
    anchorAptMetres: APT_NE,
    anchorKeyPlanPt: KP_E_NE,
    anchorBlockPlanPt: BP_E_NE,
    planNorthArrowDeg: apt.source.planNorthArrowDeg,
  },
  siteBoundary: bndPt.map(kpPt),
  towers,
  clubhouse: {
    id: 'CLUB',
    name: 'Clubhouse (G+2)',
    heightM: 14.95,
    polygon: clubhousePolygon,
    boxes: clubhouseBoxes.map((b) => ({ x0: r2(b.x0), x1: r2(b.x1), z0: r2(b.z0), z1: r2(b.z1) })),
    labelAt: kpPt([714.5, 523.5]),
    swimmingPool,
  },
  mainRoad,
  waterBody,
  courts,
  zones,
};

fs.mkdirSync('public/data/site', { recursive: true });
fs.writeFileSync('public/data/site/sanctuary.json', JSON.stringify(siteData, null, 2) + '\n');

console.log(`Site boundary: ${siteData.siteBoundary.length} vertices, area = ${polyArea2D(siteData.siteBoundary).toFixed(1)} m²`);
for (const t of towers) {
  console.log(
    `${t.id.padEnd(6)} ${t.name.padEnd(13)} loops=${t.polygons.length} boxes=${String(t.boxes.length).padStart(2)} area=${t.areaM2.toFixed(1)} m²` +
      (t.hostFloor ? ` (floor 16 rest: ${t.hostFloor.areaM2.toFixed(1)} m², ${t.hostFloor.boxes.length} boxes)` : ''),
  );
}
console.log(`Courts: ${courts.map((c) => `${c.name} ${(c.x1 - c.x0).toFixed(1)}×${(c.z1 - c.z0).toFixed(1)}m`).join(' | ')}`);
