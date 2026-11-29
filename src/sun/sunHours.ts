/**
 * Direct-sun analysis: for sample points on the floor, cast rays towards the sun and test them against
 * axis-aligned occluder boxes and horizontal slabs. Pure functions (no three.js) → unit-testable and fast.
 */
import type { OccluderBox } from '../core/Layer';
import { pointInPolygon } from '../geometry/collision';
import { solarPosition, sunDirectionPlan, sunTimes } from './solarPosition';

export interface Slab {
  y: number;
  polygon: [number, number][];
}

/** Ray–AABB intersection (slab method). Returns true if the ray origin + t·dir (t > eps) hits the box. */
export function rayHitsBox(o: [number, number, number], d: [number, number, number], b: OccluderBox): boolean {
  let tmin = 1e-6,
    tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < b.min[i] || o[i] > b.max[i]) return false;
    } else {
      let t1 = (b.min[i] - o[i]) / d[i],
        t2 = (b.max[i] - o[i]) / d[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
  }
  return true;
}

/** Is the point lit by the sun coming from direction `d` (unit vector towards the sun)? */
export function isSunlit(o: [number, number, number], d: [number, number, number], boxes: OccluderBox[], slabs: Slab[]): boolean {
  if (d[1] <= 0) return false;
  for (const s of slabs) {
    if (s.y <= o[1]) continue;
    const t = (s.y - o[1]) / d[1];
    if (pointInPolygon(o[0] + d[0] * t, o[2] + d[2] * t, s.polygon)) return false;
  }
  for (const b of boxes) if (rayHitsBox(o, d, b)) return false;
  return true;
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
    // cull boxes that cannot matter for this direction? keep simple – boxes are few.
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
