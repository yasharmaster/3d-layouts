/**
 * Direct-sun analysis: for sample points on the floor and named space probes, cast rays towards
 * the sun and test them against axis-aligned occluder boxes and horizontal slabs.
 * Pure functions (no three.js) → unit-testable and fast.
 */
import type { OccluderBox, OccluderSourceKind } from '../core/Layer';
import type { ApartmentData, Room } from '../core/types';
import { pointInPolygon } from '../geometry/collision';
import { solarPosition, sunDirectionPlan, sunTimes } from './solarPosition';

export interface Slab {
  y: number;
  polygon: [number, number][];
  /** Optional open-to-sky (OTS) or stairwell cutout polygons inside the slab. */
  holes?: [number, number][][];
}

/**
 * Ray–AABB intersection (slab method). Returns the nearest hit distance `t > 1e-6`
 * along `origin + t·dir`, or `null` if the ray misses the box.
 */
export function rayBoxDistance(o: [number, number, number], d: [number, number, number], b: OccluderBox): number | null {
  let tmin = 1e-6,
    tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < b.min[i] || o[i] > b.max[i]) return null;
    } else {
      let t1 = (b.min[i] - o[i]) / d[i],
        t2 = (b.max[i] - o[i]) / d[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

/** Ray–AABB intersection (slab method). Returns true if the ray origin + t·dir (t > eps) hits the box. */
export function rayHitsBox(o: [number, number, number], d: [number, number, number], b: OccluderBox): boolean {
  return rayBoxDistance(o, d, b) !== null;
}

/** Is the point lit by the sun coming from direction `d` (unit vector towards the sun)? */
export function isSunlit(o: [number, number, number], d: [number, number, number], boxes: OccluderBox[], slabs: Slab[]): boolean {
  if (d[1] <= 0) return false;
  for (const s of slabs) {
    if (s.y <= o[1]) continue;
    const t = (s.y - o[1]) / d[1];
    const hx = o[0] + d[0] * t;
    const hz = o[2] + d[2] * t;
    if (pointInPolygon(hx, hz, s.polygon)) {
      const inHole = s.holes?.some((h) => pointInPolygon(hx, hz, h)) ?? false;
      if (!inHole) return false;
    }
  }
  for (const b of boxes) if (rayHitsBox(o, d, b)) return false;
  return true;
}

export type SunRayResult =
  | { sunlit: true }
  | {
      sunlit: false;
      blockerLabel: string;
      sourceKind: OccluderSourceKind | 'slab' | 'horizon';
      distanceM: number;
    };

/**
 * Cast a ray towards the sun and identify the NEAREST blocking structure (slab or named occluder box).
 */
export function traceSunRay(
  o: [number, number, number],
  d: [number, number, number],
  boxes: OccluderBox[],
  slabs: Slab[],
): SunRayResult {
  if (d[1] <= 0) {
    return { sunlit: false, blockerLabel: 'Sun below horizon', sourceKind: 'horizon', distanceM: 0 };
  }
  let bestT = Infinity;
  let bestLabel = '';
  let bestKind: OccluderSourceKind | 'slab' = 'shell';

  for (const s of slabs) {
    if (s.y <= o[1]) continue;
    const t = (s.y - o[1]) / d[1];
    if (t <= 1e-6 || t >= bestT) continue;
    const hx = o[0] + d[0] * t;
    const hz = o[2] + d[2] * t;
    if (pointInPolygon(hx, hz, s.polygon)) {
      const inHole = s.holes?.some((h) => pointInPolygon(hx, hz, h)) ?? false;
      if (!inHole) {
        bestT = t;
        bestLabel = 'Roof slab';
        bestKind = 'slab';
      }
    }
  }

  for (const b of boxes) {
    const t = rayBoxDistance(o, d, b);
    if (t !== null && t < bestT) {
      bestT = t;
      bestLabel = b.label ?? 'Building structure';
      bestKind = b.sourceKind ?? 'shell';
    }
  }

  if (bestT < Infinity) {
    return { sunlit: false, blockerLabel: bestLabel, sourceKind: bestKind, distanceM: bestT };
  }
  return { sunlit: true };
}

export interface SunSample {
  x: number;
  z: number;
  /** index of the region (room) this sample belongs to */
  region: number;
}

export interface SunHoursResult {
  /** hours of direct sun per sample */
  hours: Float32Array;
  /** first and last lit time per sample (UTC ms), NaN if never lit */
  first: Float64Array;
  last: Float64Array;
  stepMinutes: number;
  sunrise: Date | null;
  sunset: Date | null;
}

/**
 * Integrate direct-sun hours over one civil day for the given samples.
 * Time-stepped from sunrise to sunset; each lit step counts stepMinutes.
 */
export function computeSunHours(
  date: Date,
  site: { latitude: number; longitude: number; utcOffsetHours: number },
  planUpAzimuth: number,
  samples: SunSample[],
  boxes: OccluderBox[],
  slabs: Slab[],
  stepMinutes = 10,
  sampleHeight = 0.02,
): SunHoursResult {
  const t = sunTimes(date, site.latitude, site.longitude, site.utcOffsetHours);
  const hours = new Float32Array(samples.length);
  const first = new Float64Array(samples.length).fill(NaN);
  const last = new Float64Array(samples.length).fill(NaN);
  if (!t.sunrise || !t.sunset) return { hours, first, last, stepMinutes, sunrise: t.sunrise, sunset: t.sunset };
  const stepMs = stepMinutes * 60000;
  // centre each step in its interval
  for (let ms = t.sunrise.getTime() + stepMs / 2; ms < t.sunset.getTime(); ms += stepMs) {
    const p = solarPosition(new Date(ms), site.latitude, site.longitude);
    if (p.elevation <= 0) continue;
    const d = sunDirectionPlan(p.elevation, p.azimuth, planUpAzimuth);
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (isSunlit([s.x, sampleHeight, s.z], d, boxes, slabs)) {
        hours[i] += stepMinutes / 60;
        if (Number.isNaN(first[i])) first[i] = ms;
        last[i] = ms;
      }
    }
  }
  return { hours, first, last, stepMinutes, sunrise: t.sunrise, sunset: t.sunset };
}

export interface MonthlySunSummaryRow {
  region: number;
  /** Max direct-sun hours at a point in this space on the 21st of each month [Jan..Dec]. */
  maxByMonth: number[];
  /** Average across all 12 months. */
  annualAvg: number;
}

/**
 * Compute a 12-month direct-sun summary (21st of Jan..Dec) per room/balcony.
 * Pure & fast: uses coarse grid + 20-min steps (~150 ms total for the full year).
 */
export function computeAnnualSunSummary(
  year: number,
  site: { latitude: number; longitude: number; utcOffsetHours: number },
  planUpAzimuth: number,
  samples: SunSample[],
  regionCount: number,
  boxes: OccluderBox[],
  slabs: Slab[],
  stepMinutes = 20,
): MonthlySunSummaryRow[] {
  const maxGrid: number[][] = Array.from({ length: regionCount }, () => new Array<number>(12).fill(0));
  for (let m = 0; m < 12; m++) {
    // 21st of month m at local noon UTC
    const dt = new Date(Date.UTC(year, m, 21, 12) - site.utcOffsetHours * 3600000);
    const res = computeSunHours(dt, site, planUpAzimuth, samples, boxes, slabs, stepMinutes);
    for (let i = 0; i < samples.length; i++) {
      const r = samples[i].region;
      if (res.hours[i] > maxGrid[r][m]) maxGrid[r][m] = res.hours[i];
    }
  }
  return maxGrid.map((maxByMonth, region) => ({
    region,
    maxByMonth,
    annualAvg: maxByMonth.reduce((a, b) => a + b, 0) / 12,
  }));
}

// ------------------------------------------------------------------ Named Shade Attribution & Delta

export interface SpaceProbe {
  id: string;
  name: string;
  kind: 'balcony' | 'porch' | 'ots' | 'window';
  /** Representative 3D point in local plan metres [x, y, z]. */
  probe: [number, number, number];
}

export interface SunInterval {
  startMs: number;
  endMs: number;
}

export interface BlockerLoss {
  label: string;
  sourceKind: OccluderSourceKind;
  minutesLost: number;
}

export interface SpaceShadeReport {
  id: string;
  name: string;
  kind: SpaceProbe['kind'];
  probe: [number, number, number];
  /** Live sun/shade status at the currently selected timestamp. */
  live: SunRayResult;
  /** Total sunlit hours on this date with current site-shadow setting. */
  sunHours: number;
  /** Total sunlit hours on this date WITHOUT site/neighbour occluders. */
  sunHoursWithoutSite: number;
  /** Minutes of direct sun lost due to surrounding site/neighbour buildings. */
  siteLossMinutes: number;
  /** Contiguous direct-sun windows under active occluders (supports split windows). */
  intervals: SunInterval[];
  /** Contiguous direct-sun windows without surrounding site occluders. */
  intervalsWithoutSite: SunInterval[];
  /** Per-blocker breakdown of site shadow loss (sorted descending by minutesLost). */
  siteBlockers: BlockerLoss[];
}

function pointInRect(x: number, z: number, r: Room, pad = 0): boolean {
  return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
}

/**
 * Automatically select representative sun probes for a layout's key daylit spaces:
 * 1. Every balcony & porch (at railing/chest height 1.15 m above floor).
 * 2. Any OTS roof cutout not already inside an included balcony/porch.
 * 3. Exterior windows of primary indoor rooms (probed at sill + 0.35 m inside the glass).
 */
export function buildDefaultSpaceProbes(data: ApartmentData): SpaceProbe[] {
  const probes: SpaceProbe[] = [];
  const coveredRooms = new Set<string>();

  // 1. Balconies and porches
  for (const r of data.rooms) {
    if (r.type !== 'balcony' && r.type !== 'porch') continue;
    probes.push({
      id: r.id,
      name: r.name,
      kind: r.type,
      probe: [(r.x0 + r.x1) / 2, (r.floorOffsetM ?? 0) + 1.15, (r.z0 + r.z1) / 2],
    });
    coveredRooms.add(r.id);
  }

  // 2. OTS cutouts not already covered by a balcony/porch
  for (const cut of data.roofCutouts ?? []) {
    const cx = (cut.x0 + cut.x1) / 2;
    const cz = (cut.z0 + cut.z1) / 2;
    const host = data.rooms.find((r) => pointInRect(cx, cz, r, 0.05));
    if (host && coveredRooms.has(host.id)) continue;
    probes.push({
      id: cut.id,
      name: cut.label,
      kind: 'ots',
      probe: [cx, (host?.floorOffsetM ?? 0) + 0.5, cz],
    });
    if (host) coveredRooms.add(host.id);
  }

  // 3. Exterior windows of uncovered primary rooms (longest window per room)
  const bestWindowByRoom = new Map<string, { room: Room; x: number; y: number; z: number; span: number }>();
  for (const o of data.openings) {
    if (o.kind !== 'window' && o.kind !== 'sliding-door') continue;
    const cx = (o.x0 + o.x1) / 2;
    const cz = (o.z0 + o.z1) / 2;
    const touching = data.rooms.filter((r) => pointInRect(cx, cz, r, 0.32));
    // Exterior opening touches exactly 1 indoor room (not between two rooms, not already covered)
    if (touching.length !== 1) continue;
    const room = touching[0];
    if (room.type !== 'room' || coveredRooms.has(room.id)) continue;
    const span = Math.max(o.x1 - o.x0, o.z1 - o.z0);
    const prev = bestWindowByRoom.get(room.id);
    if (prev && prev.span >= span) continue;
    // Step 0.25 m from the window centre towards the room centre so the probe sits cleanly inside
    const rcx = (room.x0 + room.x1) / 2;
    const rcz = (room.z0 + room.z1) / 2;
    const vx = rcx - cx;
    const vz = rcz - cz;
    const len = Math.hypot(vx, vz) || 1;
    const inset = Math.min(0.25, len * 0.4);
    const y = (room.floorOffsetM ?? 0) + (o.sillM ?? 0.9) + 0.35;
    bestWindowByRoom.set(room.id, {
      room,
      x: cx + (vx / len) * inset,
      y,
      z: cz + (vz / len) * inset,
      span,
    });
  }

  for (const entry of bestWindowByRoom.values()) {
    probes.push({
      id: entry.room.id,
      name: `${entry.room.name} window`,
      kind: 'window',
      probe: [entry.x, entry.y, entry.z],
    });
  }

  return probes;
}

/** Merge contiguous lit timestamps (each representing `stepMs`) into start/end intervals. */
export function buildIntervalsFromSteps(litTimesMs: number[], stepMs: number): SunInterval[] {
  if (litTimesMs.length === 0) return [];
  const half = stepMs / 2;
  const out: SunInterval[] = [];
  let start = litTimesMs[0] - half;
  let prev = litTimesMs[0];
  for (let i = 1; i < litTimesMs.length; i++) {
    const cur = litTimesMs[i];
    if (cur - prev > stepMs * 1.25) {
      out.push({ startMs: start, endMs: prev + half });
      start = cur - half;
    }
    prev = cur;
  }
  out.push({ startMs: start, endMs: prev + half });
  return out;
}

/** Fast single-timestamp live shade evaluation for all probes (~0.1 ms). */
export function evaluateLiveShade(
  currentDate: Date,
  site: { latitude: number; longitude: number },
  planUpAzimuth: number,
  probes: SpaceProbe[],
  activeBoxes: OccluderBox[],
  slabs: Slab[],
): Map<string, SunRayResult> {
  const p = solarPosition(currentDate, site.latitude, site.longitude);
  const d = sunDirectionPlan(p.elevation, p.azimuth, planUpAzimuth);
  const out = new Map<string, SunRayResult>();
  for (const sp of probes) {
    out.set(sp.id, traceSunRay(sp.probe, d, activeBoxes, slabs));
  }
  return out;
}

export interface SpaceShadeOptions {
  date: Date;
  site: { latitude: number; longitude: number; utcOffsetHours: number };
  planUpAzimuth: number;
  probes: SpaceProbe[];
  shellBoxes: OccluderBox[];
  siteBoxes: OccluderBox[];
  slabs: Slab[];
  includeSite: boolean;
  stepMinutes?: number;
}

/**
 * Compute per-space direct-sun intervals, live shade attribution, and exact per-blocker
 * site shadow-loss deltas (comparing with vs. without surrounding site/neighbour boxes).
 */
export function computeSpaceShadeReports(opts: SpaceShadeOptions): SpaceShadeReport[] {
  const stepMinutes = opts.stepMinutes ?? 5;
  const stepMs = stepMinutes * 60000;
  const t = sunTimes(opts.date, opts.site.latitude, opts.site.longitude, opts.site.utcOffsetHours);
  const activeBoxes = opts.includeSite ? [...opts.shellBoxes, ...opts.siteBoxes] : opts.shellBoxes;
  const liveMap = evaluateLiveShade(opts.date, opts.site, opts.planUpAzimuth, opts.probes, activeBoxes, opts.slabs);

  interface Accum {
    litWithoutSite: number[];
    litWithSite: number[];
    losses: Map<string, { sourceKind: OccluderSourceKind; minutes: number }>;
  }
  const accs: Accum[] = opts.probes.map(() => ({
    litWithoutSite: [],
    litWithSite: [],
    losses: new Map(),
  }));

  if (t.sunrise && t.sunset) {
    for (let ms = t.sunrise.getTime() + stepMs / 2; ms < t.sunset.getTime(); ms += stepMs) {
      const p = solarPosition(new Date(ms), opts.site.latitude, opts.site.longitude);
      if (p.elevation <= 0) continue;
      const d = sunDirectionPlan(p.elevation, p.azimuth, opts.planUpAzimuth);

      for (let i = 0; i < opts.probes.length; i++) {
        const probe = opts.probes[i].probe;
        const shellHit = traceSunRay(probe, d, opts.shellBoxes, opts.slabs);
        if (!shellHit.sunlit) continue;

        const acc = accs[i];
        acc.litWithoutSite.push(ms);

        if (opts.siteBoxes.length === 0) {
          acc.litWithSite.push(ms);
          continue;
        }
        const siteHit = traceSunRay(probe, d, opts.siteBoxes, []);
        if (siteHit.sunlit) {
          acc.litWithSite.push(ms);
        } else if (siteHit.sourceKind !== 'slab' && siteHit.sourceKind !== 'horizon') {
          const prev = acc.losses.get(siteHit.blockerLabel);
          if (prev) prev.minutes += stepMinutes;
          else acc.losses.set(siteHit.blockerLabel, { sourceKind: siteHit.sourceKind, minutes: stepMinutes });
        }
      }
    }
  }

  return opts.probes.map((sp, i) => {
    const acc = accs[i];
    const activeSteps = opts.includeSite ? acc.litWithSite : acc.litWithoutSite;
    const siteBlockers: BlockerLoss[] = Array.from(acc.losses.entries())
      .map(([label, v]) => ({ label, sourceKind: v.sourceKind, minutesLost: v.minutes }))
      .sort((a, b) => b.minutesLost - a.minutesLost);
    const siteLossMinutes = (acc.litWithoutSite.length - acc.litWithSite.length) * stepMinutes;
    return {
      id: sp.id,
      name: sp.name,
      kind: sp.kind,
      probe: sp.probe,
      live: liveMap.get(sp.id) ?? { sunlit: false, blockerLabel: 'Sun below horizon', sourceKind: 'horizon', distanceM: 0 },
      sunHours: (activeSteps.length * stepMinutes) / 60,
      sunHoursWithoutSite: (acc.litWithoutSite.length * stepMinutes) / 60,
      siteLossMinutes,
      intervals: buildIntervalsFromSteps(activeSteps, stepMs),
      intervalsWithoutSite: buildIntervalsFromSteps(acc.litWithoutSite, stepMs),
      siteBlockers,
    };
  });
}
