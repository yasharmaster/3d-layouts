import type {
  CampusSiteData,
  PlanRect,
  SiteAmenityKind,
  SiteClubhouse,
  SiteParkingCluster,
} from '../../../core/types';
import { pointInPolygon } from '../../../geometry/collision';

/** Deterministic Mulberry32 PRNG for reproducible foliage & ~30% vehicle placement. */
export function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalizeRect(r: PlanRect): PlanRect {
  return {
    x0: Math.min(r.x0, r.x1),
    x1: Math.max(r.x0, r.x1),
    z0: Math.min(r.z0, r.z1),
    z1: Math.max(r.z0, r.z1),
  };
}

export function pointInRect(x: number, z: number, r: PlanRect, pad = 0): boolean {
  const n = normalizeRect(r);
  return x >= n.x0 - pad && x <= n.x1 + pad && z >= n.z0 - pad && z <= n.z1 + pad;
}

/** Point-in-rectangle check supporting arbitrary clockwise plan rotation (`rotationDeg`) about rect centre. */
export function pointInRotatedRect(
  x: number,
  z: number,
  r: PlanRect,
  rotationDeg = 0,
  pad = 0,
): boolean {
  const n = normalizeRect(r);
  if (Math.abs(rotationDeg) < 1e-4) return pointInRect(x, z, n, pad);
  const cx = (n.x0 + n.x1) / 2;
  const cz = (n.z0 + n.z1) / 2;
  const hw = (n.x1 - n.x0) / 2 + pad;
  const hd = (n.z1 - n.z0) / 2 + pad;
  const rad = (-rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = x - cx;
  const dz = z - cz;
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;
  return Math.abs(lx) <= hw && Math.abs(lz) <= hd;
}

/** Distance from point (px, pz) to segment AB in plan X–Z. */
export function distToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

export function pointNearPolyline(
  x: number,
  z: number,
  points: [number, number][],
  halfWidth: number,
): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    if (distToSegment2D(x, z, ax, az, bx, bz) <= halfWidth) return true;
  }
  return false;
}

/** Whether an amenity kind hosts custom intentional biome foliage (orchard rows, palms, woodland canopy, floral beds). */
export function allowsBiomeFoliage(kind: SiteAmenityKind): boolean {
  return (
    kind === 'wooded-area' ||
    kind === 'orchard' ||
    kind === 'tropical-island' ||
    kind === 'butterfly-garden'
  );
}

/**
 * Returns `true` when generic procedural trees must NOT spawn at `(x, z)` — protecting all buildings,
 * pools, sports courts, driveways, parking clusters, service yards, walkways, and active/hardscape amenities.
 * Leaves intentional open lawn margins and the wooded reserve open for natural scatter.
 */
export function isExcludedFromGenericTrees(
  x: number,
  z: number,
  site: CampusSiteData,
  pad = 2.5,
): boolean {
  for (const t of site.towers) {
    for (const bx of t.boxes) {
      if (pointInRect(x, z, bx, pad + 1.0)) return true;
    }
  }
  for (const bx of site.clubhouse.boxes) {
    if (pointInRect(x, z, bx, pad + 1.0)) return true;
  }
  if (pointInRect(x, z, site.clubhouse.swimmingPool.deck, pad + 0.5)) return true;
  if (site.clubhouse.kidsPool && pointInRect(x, z, site.clubhouse.kidsPool, pad + 0.5)) return true;
  if (site.clubhouse.outdoorSeating && pointInRect(x, z, site.clubhouse.outdoorSeating, pad)) return true;

  for (const c of site.courts) {
    if (pointInRotatedRect(x, z, c, c.rotationDeg ?? 0, pad + 0.5)) return true;
  }
  for (const p of site.parkingClusters ?? []) {
    if (pointInRect(x, z, p, pad * 0.7)) return true;
  }
  for (const s of site.serviceYards ?? []) {
    if (pointInRect(x, z, s, pad * 0.8)) return true;
  }
  for (const w of site.walkways ?? []) {
    if (pointNearPolyline(x, z, w.points, w.widthM * 0.5 + 1.8)) return true;
  }
  for (const zZone of site.zones) {
    if (zZone.kind === 'driveway' && pointInPolygon(x, z, zZone.polygon)) return true;
  }

  for (const a of site.amenities ?? []) {
    // Wooded Area allows natural tree fill; all other dedicated amenities (including custom-planted
    // Orchard, Tropical Island, RWH Pond, Amphitheatre, Play Areas, Camping, Hammock, Pet Park, etc.)
    // are protected from random generic scatter so their curated 3D layouts stay crisp.
    if (a.kind === 'wooded-area') continue;
    if (a.polygon && pointInPolygon(x, z, a.polygon)) return true;
    if (a.rect && pointInRotatedRect(x, z, a.rect, a.rotationDeg ?? 0, 1.4)) return true;
  }

  return false;
}

export interface CampusShadowBounds {
  target: [number, number, number];
  half: number;
}

/**
 * Computes wide-orbit directional shadow frustum bounds covering the entire high-rise campus
 * (from the western Arrival Plaza & Orchard at x ≈ -319 m to the eastern sports courts at x ≈ +94 m).
 */
export function computeCampusShadowBounds(
  siteBoundary?: [number, number][],
  yRef = -24,
): CampusShadowBounds {
  if (!siteBoundary || siteBoundary.length < 3) {
    return { target: [-110, yRef, 15], half: 250 };
  }
  let xMin = Infinity;
  let xMax = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const [x, z] of siteBoundary) {
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (z < zMin) zMin = z;
    if (z > zMax) zMax = z;
  }
  const cx = Math.round(((xMin + xMax) / 2) * 10) / 10;
  const cz = Math.round(((zMin + zMax) / 2) * 10) / 10;
  const span = Math.max(xMax - xMin, zMax - zMin);
  const half = Math.max(240, Math.ceil(span / 2 + 25));
  return { target: [cx, yRef, cz], half };
}

export interface ParkedVehiclePose {
  x: number;
  z: number;
  yawRad: number;
  colorIndex: number;
  clusterId: string;
}

/**
 * Generates individual bay slots across all CAD parking clusters and deterministically selects
 * `Math.round(totalStalls * targetRatio)` (~30%) stalls for neutral-tone instanced parked cars.
 */
export function sampleParkingOccupancy(
  clusters: SiteParkingCluster[],
  targetRatio = 0.3,
  seed = 404,
): { totalStalls: number; vehicles: ParkedVehiclePose[] } {
  const slots: { x: number; z: number; yawRad: number; clusterId: string }[] = [];
  for (const c of clusters) {
    const n = normalizeRect(c);
    const w = n.x1 - n.x0;
    const d = n.z1 - n.z0;
    const count = Math.max(1, c.stalls);
    for (let i = 0; i < count; i++) {
      const frac = (i + 0.5) / count;
      if (c.orientation === 'E-W') {
        // Stalls arrayed along X, cars parked facing N/S
        slots.push({
          x: n.x0 + frac * w,
          z: (n.z0 + n.z1) / 2,
          yawRad: i % 2 === 0 ? 0 : Math.PI,
          clusterId: c.id,
        });
      } else {
        // Stalls arrayed along Z, cars parked facing E/W
        slots.push({
          x: (n.x0 + n.x1) / 2,
          z: n.z0 + frac * d,
          yawRad: i % 2 === 0 ? Math.PI / 2 : -Math.PI / 2,
          clusterId: c.id,
        });
      }
    }
  }

  const rand = mulberry32(seed);
  const indices = slots.map((_, i) => i);
  // Deterministic Fisher-Yates shuffle so exact ~30% ratio is hit cleanly
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const desired = Math.round(slots.length * Math.max(0, Math.min(1, targetRatio)));
  const vehicles: ParkedVehiclePose[] = indices.slice(0, desired).map((idx, k) => ({
    ...slots[idx],
    colorIndex: k % 6,
  }));

  return { totalStalls: slots.length, vehicles };
}

export interface BicycleBaySpec {
  cx: number;
  cz: number;
  w: number;
  d: number;
  rotDeg?: number;
  racks: number;
}

export interface ParkedBikePose {
  x: number;
  z: number;
  yawRad: number;
  colorIndex: number;
}

/** Deterministically populates ~30% of bicycle parking racks across all campus bike hubs. */
export function sampleBicycleOccupancy(
  bays: BicycleBaySpec[],
  targetRatio = 0.3,
  seed = 2404,
): { totalRacks: number; bikes: ParkedBikePose[] } {
  const slots: { x: number; z: number; yawRad: number }[] = [];
  for (const bay of bays) {
    const rad = ((bay.rotDeg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const count = Math.max(1, bay.racks);
    const usableW = Math.max(1, bay.w - 0.8);
    for (let i = 0; i < count; i++) {
      const lx = -usableW / 2 + ((i + 0.5) / count) * usableW;
      const lz = 0;
      slots.push({
        x: bay.cx + lx * cos - lz * sin,
        z: bay.cz + lx * sin + lz * cos,
        yawRad: rad + (i % 2 === 0 ? 0.08 : -0.08),
      });
    }
  }
  const rand = mulberry32(seed);
  const indices = slots.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const desired = Math.round(slots.length * Math.max(0, Math.min(1, targetRatio)));
  const bikes: ParkedBikePose[] = indices.slice(0, desired).map((idx, k) => ({
    ...slots[idx],
    colorIndex: k % 5,
  }));
  return { totalRacks: slots.length, bikes };
}

function rectsIntersect(a: PlanRect, b: PlanRect): boolean {
  const na = normalizeRect(a);
  const nb = normalizeRect(b);
  return Math.min(na.x1, nb.x1) - Math.max(na.x0, nb.x0) > 0.05 && Math.min(na.z1, nb.z1) - Math.max(na.z0, nb.z0) > 0.05;
}

/** Validates upgraded Clubhouse geometric features (Kid's Pool clearance & Rooftop Party Terrace containment). */
export function validateClubhouseUpgrades(clubhouse: SiteClubhouse): {
  kidsPoolClearOfMainPool: boolean;
  kidsPoolClearOfBuilding: boolean;
  partyTerraceInsideRoof: boolean;
} {
  const kp = clubhouse.kidsPool;
  const kidsPoolClearOfMainPool = kp ? !rectsIntersect(kp, clubhouse.swimmingPool) : true;
  const kidsPoolClearOfBuilding = kp ? clubhouse.boxes.every((b) => !rectsIntersect(kp, b)) : true;
  const pt = clubhouse.partyTerrace;
  const partyTerraceInsideRoof = pt
    ? clubhouse.boxes.some((b) => {
        const nb = normalizeRect(b);
        const np = normalizeRect(pt);
        return np.x0 >= nb.x0 - 0.1 && np.x1 <= nb.x1 + 0.1 && np.z0 >= nb.z0 - 0.1 && np.z1 <= nb.z1 + 0.1;
      })
    : true;
  return { kidsPoolClearOfMainPool, kidsPoolClearOfBuilding, partyTerraceInsideRoof };
}
