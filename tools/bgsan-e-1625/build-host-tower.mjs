#!/usr/bin/env node
/**
 * build-host-tower.mjs — extracts the Tower E Floor-16 host-tower cutout ("Tower E minus E-1625")
 * from the private Block Plan CAD vectors (source/extract/segments.json) and E-1625's outline.
 *
 * Output: public/layouts/bgsan-e-1625/host-tower.json (tiny overlay merged at runtime with
 * public/layouts/bgsan/site.json so campus geometry has a single source of truth).
 */
import fs from 'node:fs';

const segs = JSON.parse(fs.readFileSync('source/extract/segments.json', 'utf8'));
const apt = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/apartment.json', 'utf8'));

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

// Calibrate Block Plan scale identically to tools/bgsan/build-site.mjs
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

function polyArea2D(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

const bndPt = chainClosed(rawBnd);
const K_KP = Math.sqrt(SANCTION_TOTAL_SITE_AREA_M2 / polyArea2D(bndPt));
const K_BP = K_KP / (79.08 / 29.16);

const APT_NE = [9.866, -0.617];
const BP_E_NE = [739.76, 425.8];
const bpX = (x) => r3(APT_NE[0] + (x - BP_E_NE[0]) * K_BP);
const bpZ = (y) => r3(APT_NE[1] + (BP_E_NE[1] - y) * K_BP);

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i],
      [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const inE1625 = (x, z) => {
  if (pointInPoly(x, z, apt.outline)) return true;
  if (x >= 0.85 && z <= 0.05 && z >= -0.7) return true;
  if (x >= 4.85 && z >= 13.05 && z <= 15.2) return true;
  return false;
};

function gridToGeometry(xm, zm, inside) {
  const nx = xm.length - 1,
    ny = zm.length - 1;
  let active = new Map();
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

  const edges = [];
  const isIn = (i, k) => i >= 0 && i < nx && k >= 0 && k < ny && inside[i][k] === 1;
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < ny; k++) {
      if (!inside[i][k]) continue;
      if (!isIn(i, k - 1)) edges.push([[xm[i], zm[k]], [xm[i + 1], zm[k]]]);
      if (!isIn(i + 1, k)) edges.push([[xm[i + 1], zm[k]], [xm[i + 1], zm[k + 1]]]);
      if (!isIn(i, k + 1)) edges.push([[xm[i + 1], zm[k + 1]], [xm[i], zm[k + 1]]]);
      if (!isIn(i - 1, k)) edges.push([[xm[i], zm[k + 1]], [xm[i], zm[k]]]);
    }
  }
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

  const xm = xsPt.map(toX);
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

const towerEHostFloor = extractRectilinearMass(['A-CHAJJA'], [724, 384, 741, 427], bpX, bpZ, inE1625);

const overlay = {
  towerId: 'T-E',
  isHostTower: true,
  hostFloor: {
    polygons: towerEHostFloor.polygons,
    boxes: towerEHostFloor.boxes,
    areaM2: towerEHostFloor.areaM2,
  },
  labels: [{ text: 'Tower E (yours)', at: [2.5, 26.0] }],
};

fs.mkdirSync('public/layouts/bgsan-e-1625', { recursive: true });
fs.writeFileSync('public/layouts/bgsan-e-1625/host-tower.json', JSON.stringify(overlay, null, 2) + '\n');

console.log(
  `Host tower overlay T-E: floor-16 rest area = ${overlay.hostFloor.areaM2.toFixed(1)} m², ${overlay.hostFloor.boxes.length} boxes`,
);
