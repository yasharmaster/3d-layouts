#!/usr/bin/env node
/**
 * build-site.mjs — extracts Brigade Sanctuary site context (all 8 residential towers, clubhouse,
 * swimming pool + kid's pool, site boundary, Whitefield–Sarjapur main road, internal driveways,
 * all 31 Master Plan amenities, sports courts, parking clusters, service yards, walkways, and NE water body)
 * from the CAD vector layers of the private layout PDF (source/extract/segments.json).
 *
 * Output: public/layouts/bgsan-e-1625/site.json (derived geometric coordinates only; no PDF/images).
 *
 * Coordinate frame: identical to public/layouts/bgsan-e-1625/apartment.json:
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
const apt = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/apartment.json', 'utf8'));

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

// ------------------------------------------------------------------ 4. Clubhouse, 25m x 9m Swimming Pool, Kid's Pool & Party Terrace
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
// Kid's pool labeled in $0$arch-text @ kp(708.56, 514.48), immediately south-west of main pool deck
const kidsPool = {
  name: "Kid's Pool",
  x0: r2(kpX(707.1)),
  x1: r2(kpX(709.4)),
  z0: r2(kpZ(515.0)),
  z1: r2(kpZ(513.1)),
};
// Café outdoor seating spill-out along SW clubhouse terrace (labeled in $0$arch-text)
const outdoorSeating = {
  x0: r2(kpX(707.2)),
  x1: r2(kpX(709.4)),
  z0: r2(kpZ(512.2)),
  z1: r2(kpZ(509.0)),
};
// Rooftop Party Terrace on the north wing slab (official Brigade Sanctuary website amenity)
const partyTerrace = {
  x0: r2(kpX(710.2)),
  x1: r2(kpX(718.2)),
  z0: r2(kpZ(529.9)),
  z1: r2(kpZ(521.0)),
};
// Sweeping curved western pool veranda & south grand entry portico canopies (from Master Plan & arch-e_0.10)
const verandaPolygons = [
  [
    kpPt([709.76, 521.2]),
    kpPt([707.4, 520.8]),
    kpPt([706.0, 519.0]),
    kpPt([705.6, 516.6]),
    kpPt([706.3, 514.0]),
    kpPt([707.8, 512.4]),
    kpPt([709.76, 512.2]),
  ],
  [
    kpPt([711.2, 505.72]),
    kpPt([717.8, 505.72]),
    kpPt([717.4, 504.4]),
    kpPt([711.8, 504.4]),
  ],
];

// ------------------------------------------------------------------ 5. Roads, Water Body, Sports Courts, Parking, Services & All 31 Amenities
const siteBoundaryM = bndPt.map(kpPt);
const allTowerAndClubBoxes = [...towers.flatMap((t) => t.boxes), ...clubhouseBoxes];
function rectsOverlap(a, b, pad = 0) {
  const ax0 = Math.min(a.x0, a.x1) - pad,
    ax1 = Math.max(a.x0, a.x1) + pad;
  const az0 = Math.min(a.z0, a.z1) - pad,
    az1 = Math.max(a.z0, a.z1) + pad;
  const bx0 = Math.min(b.x0, b.x1),
    bx1 = Math.max(b.x0, b.x1);
  const bz0 = Math.min(b.z0, b.z1),
    bz1 = Math.max(b.z0, b.z1);
  return Math.min(ax1, bx1) - Math.max(ax0, bx0) > 0.05 && Math.min(az1, bz1) - Math.max(az0, bz0) > 0.05;
}

/** Build a downward-looking orbit camera frame relative to campus ground level (`y` above `yGnd`). */
function frameFor(cx, cz, dist = 42, elev = 34, dx = 0.65, dz = 0.76) {
  const norm = Math.hypot(dx, dz) || 1;
  return {
    target: [r2(cx), 2, r2(cz)],
    position: [r2(cx + (dx / norm) * dist), r2(elev), r2(cz + (dz / norm) * dist)],
  };
}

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

// Sports courts & Skating Rink (exact CAD vectors + Master Plan Legend #17, #18, #19, #20, #22, #25)
const courts = [
  {
    id: 'futsal',
    number: 20,
    name: 'Futsal Court (5-a-side)',
    kind: 'futsal',
    x0: kpX(771.08),
    x1: kpX(774.68),
    z0: kpZ(498.76),
    z1: kpZ(491.92),
    cameraFrame: frameFor(35.4, 29.6, 36, 28, 0.85, 0.52),
  },
  {
    id: 'beach-volleyball',
    number: 19,
    name: 'Beach Volleyball Court',
    kind: 'beach-volleyball',
    x0: kpX(776.24),
    x1: kpX(779.12),
    z0: kpZ(498.04),
    z1: kpZ(492.52),
    cameraFrame: frameFor(53.0, 29.8, 32, 24, 0.85, 0.52),
  },
  {
    id: 'tennis',
    number: 17,
    name: 'Tennis Court',
    kind: 'tennis',
    x0: kpX(746.72),
    x1: kpX(751.64),
    z0: kpZ(486.76),
    z1: kpZ(477.04),
    cameraFrame: frameFor(-51.6, 78.9, 44, 34, 0.45, 0.89),
  },
  {
    id: 'basketball',
    number: 18,
    name: 'Basketball Court',
    kind: 'basketball',
    x0: kpX(752.96),
    x1: kpX(758.24),
    z0: kpZ(487.6),
    z1: kpZ(479.56),
    cameraFrame: frameFor(-28.0, 72.7, 42, 32, 0.55, 0.83),
  },
  {
    id: 'cricket',
    number: 22,
    name: 'Cricket Practice Nets',
    kind: 'cricket',
    // Diagonal SE boundary strip south of Tennis Court (CAD L-ELE 2: 22.4 × 5.8 m rotated -35.2°)
    x0: -62.2,
    x1: -39.8,
    z0: 103.6,
    z1: 109.4,
    rotationDeg: -35.2,
    cameraFrame: frameFor(-51.0, 106.5, 34, 24, 0.4, 0.92),
  },
  {
    id: 'skating',
    number: 25,
    name: 'Skating Rink',
    kind: 'skating',
    // South of Tower E, east of Basketball Court (CAD L-ELE 2: 21.2 × 9.3 m)
    x0: kpX(758.5),
    x1: kpX(764.2),
    z0: kpZ(485.8),
    z1: kpZ(483.3),
    cameraFrame: frameFor(-6.9, 69.2, 34, 24, 0.65, 0.76),
  },
];

// Auto-extract CAD surface visitor Car Parking clusters from A-PARKING (#4)
const parkingClusters = (() => {
  const pSegs = segs.filter((s) => s.L === 'A-PARKING');
  const pPts = pSegs.map((s) => [(s.p[0] + s.p[2]) / 2, (s.p[1] + s.p[3]) / 2, s.p[0], s.p[1], s.p[2], s.p[3]]);
  const visited = new Uint8Array(pPts.length);
  const out = [];
  for (let i = 0; i < pPts.length; i++) {
    if (visited[i]) continue;
    visited[i] = 1;
    const q = [i];
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    while (q.length) {
      const idx = q.pop();
      const p = pPts[idx];
      x0 = Math.min(x0, p[2], p[4]);
      x1 = Math.max(x1, p[2], p[4]);
      y0 = Math.min(y0, p[3], p[5]);
      y1 = Math.max(y1, p[3], p[5]);
      for (let j = 0; j < pPts.length; j++) {
        if (!visited[j] && Math.hypot(pPts[j][0] - p[0], pPts[j][1] - p[1]) < 1.2) {
          visited[j] = 1;
          q.push(j);
        }
      }
    }
    const rect = { x0: kpX(x0), x1: kpX(x1), z0: kpZ(y1), z1: kpZ(y0) };
    // Skip any indoor/stilt symbol that falls inside a tower or clubhouse footprint
    if (allTowerAndClubBoxes.some((tb) => rectsOverlap(rect, tb))) continue;
    const w = rect.x1 - rect.x0;
    const d = rect.z1 - rect.z0;
    const orientation = w >= d ? 'E-W' : 'N-S';
    const span = Math.max(w, d);
    const stalls = Math.max(1, Math.round(span / 2.65));
    out.push({ id: `park-${out.length + 1}`, ...rect, stalls, orientation });
  }
  return out;
})();

// CAD-extracted electrical/DG utility yards + NW Civic Services Reserve + North Gas Bank (#5)
const serviceYards = [
  {
    id: 'svc-nw-reserve',
    name: 'Provision for Services (NW Reserve)',
    kind: 'civic-reserve',
    x0: kpX(699.2),
    x1: kpX(707.8),
    z0: kpZ(534.2),
    z1: kpZ(527.2),
  },
  {
    id: 'svc-club-dg',
    name: 'Clubhouse DG & Transformer Yard',
    kind: 'dg',
    x0: kpX(708.3),
    x1: kpX(712.4),
    z0: kpZ(534.8),
    z1: kpZ(533.3),
  },
  {
    id: 'svc-trafo-1',
    name: 'Transformer Yard 1 (Towers A, B & H)',
    kind: 'transformer',
    x0: kpX(719.5),
    x1: kpX(724.3),
    z0: kpZ(534.8),
    z1: kpZ(532.8),
  },
  {
    id: 'svc-gas-bank',
    name: 'Gas Bank (North Service Bay)',
    kind: 'gas-bank',
    x0: kpX(747.8),
    x1: kpX(752.4),
    z0: kpZ(534.4),
    z1: kpZ(532.6),
  },
  {
    id: 'svc-trafo-2',
    name: 'Transformer Yard 2 (Towers B & C)',
    kind: 'transformer',
    x0: kpX(773.1),
    x1: kpX(774.3),
    z0: kpZ(519.5),
    z1: kpZ(517.6),
  },
  {
    id: 'svc-trafo-3',
    name: 'Transformer Yard 3 (Towers D & E)',
    kind: 'transformer',
    x0: kpX(770.1),
    x1: kpX(772.3),
    z0: kpZ(489.4),
    z1: kpZ(487.6),
  },
];

// Rainwater Harvesting Pond outer organic polygon & central oval island (CAD L-ELE 2 west of Clubhouse)
const rwhPondPolygon = [
  kpPt([697.8, 516.8]),
  kpPt([700.6, 515.4]),
  kpPt([702.6, 512.2]),
  kpPt([703.2, 508.2]),
  kpPt([702.4, 504.4]),
  kpPt([699.4, 502.8]),
  kpPt([695.4, 503.0]),
  kpPt([692.6, 505.2]),
  kpPt([691.8, 508.8]),
  kpPt([692.6, 513.0]),
  kpPt([694.8, 516.0]),
];
const rwhIslandPolygon = [
  kpPt([695.3, 509.1]),
  kpPt([696.9, 508.9]),
  kpPt([698.6, 510.7]),
  kpPt([698.5, 512.2]),
  kpPt([696.9, 512.3]),
  kpPt([695.2, 510.6]),
];

// All remaining 25 Master Plan Legend amenities (together with 6 courts = complete 1..31 coverage)
const amenities = [
  {
    id: 'arrival-plaza',
    number: 1,
    name: 'Arrival Plaza',
    category: 'entry',
    kind: 'arrival-plaza',
    rect: { x0: -308.0, x1: -286.0, z0: -2.0, z1: 18.0 },
    center: [-297.5, 10.2],
    dimensions: { widthM: 22.0, depthM: 20.0, heightM: 2.6 },
    labelAt: [-297.5, 10.2],
    cameraFrame: frameFor(-294.0, 9.0, 44, 28, -0.78, 0.62),
    meta: { roundaboutRadiusM: 6.2, boulevardEndX: -206.0 },
  },
  {
    id: 'security-cabin',
    number: 2,
    name: 'Security Cabin',
    category: 'entry',
    kind: 'security-cabin',
    rect: { x0: -292.0, x1: -285.5, z0: 2.5, z1: 17.5 },
    center: [-288.5, 10.5],
    dimensions: { widthM: 6.5, depthM: 15.0, heightM: 4.5 },
    labelAt: [-287.5, 15.5],
    cameraFrame: frameFor(-288.5, 10.5, 32, 20, -0.6, 0.8),
    meta: {
      northCabin: { x0: -291.5, x1: -286.2, z0: 2.8, z1: 6.4 },
      southCabin: { x0: -290.5, x1: -286.3, z0: 14.2, z1: 17.4 },
    },
  },
  {
    id: 'clock-tower',
    number: 3,
    name: 'Clock Tower',
    category: 'entry',
    kind: 'clock-tower',
    rect: { x0: -295.4, x1: -290.6, z0: 1.6, z1: 6.4 },
    center: [-293.0, 4.0],
    dimensions: { widthM: 4.8, depthM: 4.8, heightM: 12.0 },
    labelAt: [-293.0, 4.0],
    cameraFrame: frameFor(-293.0, 4.0, 30, 18, -0.65, 0.76),
  },
  {
    id: 'car-parking',
    number: 4,
    name: 'Car Parking',
    category: 'utility',
    kind: 'car-parking',
    rect: parkingClusters[1]
      ? { x0: parkingClusters[1].x0, x1: parkingClusters[1].x1, z0: parkingClusters[1].z0, z1: parkingClusters[1].z1 }
      : { x0: -160.6, x1: -154.9, z0: -82.6, z1: -32.8 },
    dimensions: { widthM: 5.7, depthM: 49.8, heightM: 1.5 },
    labelAt: [-157.8, -57.5],
    cameraFrame: frameFor(-157.8, -57.5, 42, 30, 0.0, 1.0),
    meta: { occupancyRatio: 0.3 },
  },
  {
    id: 'services',
    number: 5,
    name: 'Services',
    category: 'utility',
    kind: 'services',
    rect: {
      x0: serviceYards[2].x0,
      x1: serviceYards[2].x1,
      z0: serviceYards[2].z0,
      z1: serviceYards[2].z1,
    },
    dimensions: { widthM: 17.6, depthM: 7.5, heightM: 2.6 },
    labelAt: [r2((serviceYards[2].x0 + serviceYards[2].x1) / 2), r2((serviceYards[2].z0 + serviceYards[2].z1) / 2)],
    cameraFrame: frameFor(-151.8, -111.8, 36, 26, -0.35, -0.93),
  },
  {
    id: 'tropical-island',
    number: 6,
    name: 'Tropical Island',
    category: 'nature',
    kind: 'tropical-island',
    rect: { x0: -152.5, x1: -120.5, z0: -30.5, z1: 3.5 },
    polygon: [
      [-147.0, -30.5],
      [-126.0, -30.5],
      [-120.5, -24.5],
      [-120.5, -2.5],
      [-126.5, 3.5],
      [-146.5, 3.5],
      [-152.5, -2.5],
      [-152.5, -24.5],
    ],
    center: [-136.5, -13.5],
    dimensions: { widthM: 32.0, depthM: 34.0, heightM: 7.5 },
    labelAt: [-136.5, -13.5],
    cameraFrame: frameFor(-136.5, -13.5, 46, 32, 0.35, 0.93),
  },
  {
    id: 'senior-court',
    number: 7,
    name: 'Senior Citizen Court',
    category: 'leisure',
    kind: 'senior-court',
    rect: { x0: -104.5, x1: -88.5, z0: -67.0, z1: -47.0 },
    center: [-96.5, -57.0],
    dimensions: { widthM: 16.0, depthM: 20.0, heightM: 3.0 },
    labelAt: [-96.5, -57.0],
    // View along the open spine corridor from the east (clear of Tower B&C and Tower H)
    cameraFrame: frameFor(-96.5, -57.0, 28, 30, 0.96, 0.28),
  },
  {
    id: 'reflexology',
    number: 8,
    name: 'Reflexology Walkway',
    category: 'leisure',
    kind: 'reflexology',
    rect: { x0: -88.0, x1: -69.0, z0: -62.5, z1: -53.5 },
    center: [-78.5, -58.0],
    dimensions: { widthM: 19.0, depthM: 9.0, heightM: 1.0 },
    labelAt: [-78.5, -58.0],
    cameraFrame: frameFor(-78.5, -58.0, 28, 28, 0.96, 0.28),
  },
  {
    id: 'leisure-pavilions',
    number: 9,
    name: 'Leisure Pavilions',
    category: 'leisure',
    kind: 'leisure-pavilion',
    rect: { x0: -98.0, x1: -24.0, z0: -68.5, z1: -62.5 },
    center: [-76.0, -65.5],
    dimensions: { widthM: 7.5, depthM: 3.8, heightM: 3.2 },
    labelAt: [-76.0, -65.5],
    cameraFrame: frameFor(-72.0, -63.0, 32, 30, 0.93, 0.36),
    meta: {
      instances: [
        { cx: -92.0, cz: -65.5, w: 7.2, d: 3.6, rotDeg: 0 },
        { cx: -75.0, cz: -65.5, w: 7.5, d: 3.8, rotDeg: 0 },
        { cx: -52.0, cz: -65.5, w: 7.5, d: 3.8, rotDeg: 0 },
        { cx: -32.0, cz: -65.5, w: 7.2, d: 3.6, rotDeg: 0 },
        { cx: -18.5, cz: -31.5, w: 7.0, d: 3.6, rotDeg: 90 },
        { cx: -18.5, cz: -18.0, w: 7.0, d: 3.6, rotDeg: 90 },
      ],
    },
  },
  {
    id: 'butterfly-garden',
    number: 10,
    name: 'Butterfly Park / Aromatic Garden',
    category: 'nature',
    kind: 'butterfly-garden',
    rect: { x0: -42.0, x1: -15.5, z0: -44.0, z1: -9.0 },
    center: [-28.5, -26.5],
    dimensions: { widthM: 26.5, depthM: 35.0, heightM: 2.8 },
    labelAt: [-28.5, -26.5],
    cameraFrame: frameFor(-28.5, -26.5, 34, 34, 0.05, 0.99),
  },
  {
    id: 'tot-lot',
    number: 11,
    name: 'Tot Lot Play Area',
    category: 'play',
    kind: 'tot-lot',
    rect: { x0: -53.5, x1: -36.5, z0: -63.5, z1: -48.5 },
    center: [-45.0, -56.0],
    dimensions: { widthM: 17.0, depthM: 15.0, heightM: 2.0 },
    labelAt: [-45.0, -56.0],
    cameraFrame: frameFor(-45.0, -56.0, 28, 28, 0.65, 0.76),
  },
  {
    id: 'cognitive-play',
    number: 12,
    name: 'Cognitive Play Area',
    category: 'play',
    kind: 'cognitive-play',
    rect: { x0: -35.5, x1: -16.5, z0: -62.5, z1: -44.5 },
    center: [-26.0, -53.5],
    dimensions: { widthM: 19.0, depthM: 18.0, heightM: 2.2 },
    labelAt: [-26.0, -53.5],
    cameraFrame: frameFor(-26.0, -53.5, 28, 28, -0.08, 0.99),
  },
  {
    id: 'flag-post',
    number: 13,
    name: 'Flag Post',
    category: 'community',
    kind: 'flag-post',
    rect: { x0: -67.5, x1: -56.0, z0: -58.5, z1: -47.5 },
    center: [-61.8, -53.0],
    dimensions: { widthM: 11.5, depthM: 11.0, heightM: 9.5 },
    labelAt: [-61.8, -53.0],
    cameraFrame: frameFor(-61.8, -53.0, 26, 26, 0.94, 0.34),
  },
  {
    id: 'community-gathering',
    number: 14,
    name: 'Community Gathering',
    category: 'community',
    kind: 'community-gathering',
    rect: { x0: -46.5, x1: -23.5, z0: 25.0, z1: 48.0 },
    center: [-35.0, 36.5],
    dimensions: { widthM: 23.0, depthM: 23.0, heightM: 4.5 },
    labelAt: [-35.0, 36.5],
    cameraFrame: frameFor(-35.0, 36.5, 38, 28, 0.45, 0.89),
  },
  {
    id: 'amphitheatre',
    number: 15,
    name: 'Amphitheatre',
    category: 'community',
    kind: 'amphitheatre',
    rect: { x0: -49.5, x1: -19.0, z0: -2.0, z1: 23.5 },
    center: [-34.2, 10.8],
    dimensions: { widthM: 30.5, depthM: 25.5, heightM: 3.6 },
    labelAt: [-34.2, 10.8],
    cameraFrame: frameFor(-34.2, 10.8, 44, 30, 0.35, 0.94),
  },
  {
    id: 'childrens-play',
    number: 16,
    name: "Children's Play Area",
    category: 'play',
    kind: 'childrens-play',
    rect: { x0: -67.5, x1: -47.5, z0: 9.5, z1: 50.5 },
    center: [-57.5, 30.0],
    dimensions: { widthM: 20.0, depthM: 41.0, heightM: 4.2 },
    labelAt: [-57.5, 30.0],
    cameraFrame: frameFor(-57.5, 30.0, 44, 30, 0.65, 0.76),
  },
  {
    id: 'gazebo',
    number: 21,
    name: 'Gazebo',
    category: 'leisure',
    kind: 'gazebo',
    rect: { x0: 59.5, x1: 64.5, z0: 23.5, z1: 28.5 },
    center: [62.0, 26.0],
    dimensions: { widthM: 4.6, depthM: 4.6, heightM: 3.9 },
    labelAt: [62.0, 26.0],
    cameraFrame: frameFor(62.0, 26.0, 28, 18, 0.75, 0.66),
    meta: {
      instances: [
        { cx: 62.0, cz: 26.0, sizeM: 4.6 }, // East of Beach Volleyball Court
        { cx: -57.5, cz: 100.2, sizeM: 4.6 }, // South of Tennis Court beside Cricket Nets
        { cx: -61.5, cz: 54.8, sizeM: 4.6 }, // Between Children's Play Area & Tennis Court
      ],
    },
  },
  {
    id: 'outdoor-gym',
    number: 23,
    name: 'Outdoor Gym',
    category: 'sports',
    kind: 'outdoor-gym',
    rect: { x0: -38.5, x1: -26.5, z0: 50.2, z1: 56.2 },
    center: [-32.5, 53.2],
    dimensions: { widthM: 12.0, depthM: 6.0, heightM: 2.5 },
    labelAt: [-32.5, 53.2],
    cameraFrame: frameFor(-32.5, 53.2, 26, 18, 0.45, 0.89),
  },
  {
    id: 'bicycle-parking',
    number: 24,
    name: 'Bicycle Parking Lots',
    category: 'utility',
    kind: 'bicycle-parking',
    rect: { x0: -67.5, x1: -61.0, z0: 2.0, z1: 4.8 },
    center: [-64.2, 3.4],
    dimensions: { widthM: 6.5, depthM: 2.8, heightM: 2.4 },
    labelAt: [-64.2, 3.4],
    cameraFrame: frameFor(-64.2, 3.4, 24, 16, 0.5, 0.86),
    meta: {
      occupancyRatio: 0.3,
      instances: [
        { cx: -64.2, cz: 3.4, w: 6.5, d: 2.6, rotDeg: 0, racks: 10 }, // North of Children's Play / Tower G
        { cx: -64.5, cz: 57.2, w: 6.5, d: 2.6, rotDeg: 0, racks: 10 }, // Near Tennis Court / Tower F&G
        { cx: 5.5, cz: -99.5, w: 6.5, d: 2.6, rotDeg: 0, racks: 10 }, // NE Plaza near Tower C&D
      ],
    },
  },
  {
    id: 'rwh-pond',
    number: 26,
    name: 'Rainwater Harvesting Pond',
    category: 'nature',
    kind: 'rwh-pond',
    rect: { x0: -262.0, x1: -218.0, z0: -49.5, z1: 1.5 },
    polygon: rwhPondPolygon,
    center: [-240.0, -24.0],
    dimensions: { widthM: 44.0, depthM: 51.0, heightM: 6.5 },
    labelAt: [-237.0, -23.0],
    cameraFrame: frameFor(-240.0, -24.0, 62, 40, -0.5, 0.86),
    meta: {
      islandPolygon: rwhIslandPolygon,
      bridgeFrom: [-258.5, -16.0],
      bridgeTo: [-245.5, -24.5],
    },
  },
  {
    id: 'wooded-area',
    number: 27,
    name: 'Wooded Area',
    category: 'nature',
    kind: 'wooded-area',
    rect: { x0: -233.0, x1: -206.0, z0: -92.0, z1: -53.0 },
    center: [-219.5, -72.5],
    dimensions: { widthM: 27.0, depthM: 39.0, heightM: 11.5 },
    labelAt: [-219.5, -72.5],
    cameraFrame: frameFor(-224.0, -76.0, 56, 38, -0.55, 0.83),
  },
  {
    id: 'camping-site',
    number: 28,
    name: 'Outdoor Camping Site',
    category: 'nature',
    kind: 'camping-site',
    rect: { x0: -268.0, x1: -246.0, z0: -111.0, z1: -86.0 },
    center: [-257.0, -98.5],
    dimensions: { widthM: 22.0, depthM: 25.0, heightM: 2.2 },
    labelAt: [-257.0, -98.5],
    cameraFrame: frameFor(-257.0, -98.5, 40, 26, -0.6, 0.8),
    meta: {
      pads: [
        [-261.5, -104.5],
        [-252.5, -102.0],
        [-261.0, -94.0],
        [-252.5, -91.0],
      ],
    },
  },
  {
    id: 'hammock-garden',
    number: 29,
    name: 'Hammock Garden',
    category: 'leisure',
    kind: 'hammock-garden',
    rect: { x0: -265.0, x1: -245.0, z0: -83.5, z1: -61.5 },
    center: [-255.0, -72.5],
    dimensions: { widthM: 20.0, depthM: 22.0, heightM: 2.5 },
    labelAt: [-255.0, -72.5],
    cameraFrame: frameFor(-255.0, -72.5, 36, 24, -0.6, 0.8),
  },
  {
    id: 'pet-park',
    number: 30,
    name: 'Pet Park',
    category: 'play',
    kind: 'pet-park',
    rect: { x0: -244.0, x1: -233.5, z0: -79.0, z1: -62.0 },
    center: [-238.8, -70.5],
    dimensions: { widthM: 10.5, depthM: 17.0, heightM: 1.6 },
    labelAt: [-238.8, -70.5],
    cameraFrame: frameFor(-238.8, -70.5, 30, 20, -0.45, 0.89),
  },
  {
    id: 'orchard',
    number: 31,
    name: 'Orchard',
    category: 'nature',
    kind: 'orchard',
    rect: { x0: -300.0, x1: -263.5, z0: -34.0, z1: 1.5 },
    center: [-281.8, -16.2],
    dimensions: { widthM: 36.5, depthM: 35.5, heightM: 4.5 },
    labelAt: [-281.8, -16.2],
    cameraFrame: frameFor(-281.8, -16.2, 50, 32, -0.7, 0.71),
  },
];

// Campus landscaped walkways & woodland trails connecting all amenity zones
const walkways = [
  {
    id: 'walk-north-spine-top',
    kind: 'spine',
    widthM: 2.6,
    points: [
      [-108.0, -71.5],
      [-86.0, -69.5],
      [-64.0, -71.5],
      [-40.0, -69.5],
      [-14.0, -71.5],
    ],
  },
  {
    id: 'walk-north-spine-bot',
    kind: 'spine',
    widthM: 2.6,
    points: [
      [-108.0, -42.0],
      [-82.0, -44.2],
      [-56.0, -41.8],
      [-32.0, -43.8],
      [-14.0, -40.5],
    ],
  },
  {
    id: 'walk-courtyard-link',
    kind: 'spine',
    widthM: 2.4,
    points: [
      [-18.0, -42.0],
      [-16.0, -14.0],
      [-17.5, 16.0],
      [-18.0, 50.0],
    ],
  },
  {
    id: 'walk-pond-loop',
    kind: 'trail',
    widthM: 2.2,
    points: [
      [-286.0, 3.0],
      [-264.0, 4.5],
      [-220.0, 3.5],
      [-214.0, -25.0],
      [-226.0, -52.0],
      [-256.0, -55.0],
      [-266.0, -28.0],
      [-264.0, 4.5],
    ],
  },
  {
    id: 'walk-wooded-loop',
    kind: 'trail',
    widthM: 2.0,
    points: [
      [-256.0, -55.0],
      [-267.0, -76.0],
      [-266.0, -104.0],
      [-255.0, -112.0],
      [-245.0, -96.0],
      [-244.0, -66.0],
      [-228.0, -56.0],
    ],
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
    name: 'Arrival Plaza & Eco-Park',
    kind: 'garden',
    polygon: [kpPt([688.5, 534.0]), kpPt([706.5, 534.0]), kpPt([706.5, 500.0]), kpPt([682.5, 500.0])],
  },
  {
    id: 'sw-wooded',
    name: 'South-West Green Buffer',
    kind: 'forest',
    polygon: [kpPt([695.0, 497.5]), kpPt([730.0, 497.5]), kpPt([731.5, 466.0]), kpPt([705.0, 466.0])],
  },
  // Fire-driveway asphalt rings around towers + Western Arrival Boulevard (6m–12m driveways)
  {
    id: 'driveway-entry',
    name: 'Main Arrival Boulevard',
    kind: 'driveway',
    polygon: [
      [-288.0, 4.0],
      [-154.0, -3.5],
      [-154.0, 14.0],
      [-288.0, 16.5],
    ],
  },
  {
    id: 'driveway-east',
    name: '6 m Fire Driveway',
    kind: 'driveway',
    polygon: [
      kpPt([732.0, 532.0]),
      kpPt([771.2, 532.0]),
      kpPt([771.2, 483.5]),
      kpPt([758.5, 476.0]),
      kpPt([743.5, 469.5]),
      kpPt([734.5, 469.5]),
      kpPt([734.5, 506.0]),
      kpPt([720.5, 506.0]),
      kpPt([720.5, 528.5]),
      kpPt([732.0, 528.5]),
    ],
  },
];

const siteData = {
  kind: 'campus',
  project: 'Brigade Sanctuary',
  units: 'metres (same coordinate frame as apartment.json)',
  calibration: {
    keyPlanScaleMPerPt: r3(K_KP),
    blockPlanScaleMPerPt: r3(K_BP),
    sanctionTotalSiteAreaM2: SANCTION_TOTAL_SITE_AREA_M2,
    anchorAptMetres: APT_NE,
    anchorKeyPlanPt: KP_E_NE,
    anchorBlockPlanPt: BP_E_NE,
    planNorthArrowDeg: apt.source.planNorthArrowDeg,
  },
  siteBoundary: siteBoundaryM,
  towers,
  clubhouse: {
    id: 'CLUB',
    name: 'Clubhouse (G+2)',
    heightM: 14.95,
    polygon: clubhousePolygon,
    boxes: clubhouseBoxes.map((b) => ({ x0: r2(b.x0), x1: r2(b.x1), z0: r2(b.z0), z1: r2(b.z1) })),
    labelAt: kpPt([714.5, 523.5]),
    swimmingPool,
    kidsPool,
    outdoorSeating,
    partyTerrace,
    verandaPolygons,
  },
  mainRoad,
  waterBody,
  courts,
  zones,
  amenities,
  parkingClusters,
  serviceYards,
  walkways,
};

fs.mkdirSync('public/layouts/bgsan-e-1625', { recursive: true });
fs.writeFileSync('public/layouts/bgsan-e-1625/site.json', JSON.stringify(siteData, null, 2) + '\n');

console.log(`Site boundary: ${siteData.siteBoundary.length} vertices, area = ${polyArea2D(siteData.siteBoundary).toFixed(1)} m²`);
for (const t of towers) {
  console.log(
    `${t.id.padEnd(6)} ${t.name.padEnd(13)} loops=${t.polygons.length} boxes=${String(t.boxes.length).padStart(2)} area=${t.areaM2.toFixed(1)} m²` +
      (t.hostFloor ? ` (floor 16 rest: ${t.hostFloor.areaM2.toFixed(1)} m², ${t.hostFloor.boxes.length} boxes)` : ''),
  );
}
console.log(`Courts (${courts.length}): ${courts.map((c) => `#${c.number} ${c.name} ${(c.x1 - c.x0).toFixed(1)}×${(c.z1 - c.z0).toFixed(1)}m`).join(' | ')}`);
console.log(`Amenities: ${amenities.length} + Courts: ${courts.length} = ${amenities.length + courts.length} Master Plan items | Parking clusters: ${parkingClusters.length} (${parkingClusters.reduce((s, c) => s + c.stalls, 0)} stalls) | Service yards: ${serviceYards.length} | Walkways: ${walkways.length}`);
