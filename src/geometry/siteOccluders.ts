/**
 * Pure (Three.js-free) 3D occluder boxes for the rest of Tower E, neighbouring towers A–H, and the Clubhouse.
 * Coordinates are in E-1625's local metre frame (y = 0 at E-1625's finished floor).
 */
import type { ApartmentData, SiteData } from '../core/types';
import type { OccluderBox } from '../core/Layer';
import { FLOOR_NUMBER, FLOOR_TO_FLOOR_M, GROUND_FLOOR_HEIGHT_M, RAILING_HEIGHT_M } from '../config/building';
import { finishedFloorLevel } from '../config/levels';

/** Rooftop parapet height above the top floor's roof slab (m). ⚠️ typical NBC parapet. */
export const ROOF_PARAPET_M = RAILING_HEIGHT_M;

export interface SiteLevelOptions {
  floorNumber?: number;
  floorToFloor?: number;
  groundFloorHeight?: number;
  includeParapet?: boolean;
}

export function towerRoofY(upperFloors: number, opts: SiteLevelOptions = {}): number {
  const f2f = opts.floorToFloor ?? FLOOR_TO_FLOOR_M;
  const gnd = opts.groundFloorHeight ?? GROUND_FLOOR_HEIGHT_M;
  const unitFfl = finishedFloorLevel(opts.floorNumber ?? FLOOR_NUMBER, f2f, gnd);
  const roof = finishedFloorLevel(upperFloors, f2f, gnd) + f2f;
  const parapet = (opts.includeParapet ?? true) ? ROOF_PARAPET_M : 0;
  return roof + parapet - unitFfl;
}

export function groundY(opts: SiteLevelOptions = {}): number {
  const f2f = opts.floorToFloor ?? FLOOR_TO_FLOOR_M;
  const gnd = opts.groundFloorHeight ?? GROUND_FLOOR_HEIGHT_M;
  return -finishedFloorLevel(opts.floorNumber ?? FLOOR_NUMBER, f2f, gnd);
}

export function buildSiteOccluders(
  site: SiteData,
  apt: ApartmentData,
  opts: SiteLevelOptions = {},
): OccluderBox[] {
  const f2f = opts.floorToFloor ?? FLOOR_TO_FLOOR_M;
  const yGround = groundY(opts);
  const out: OccluderBox[] = [];

  for (const t of site.towers) {
    const yTop = towerRoofY(t.upperFloors, opts);
    if (t.isHostTower && t.hostFloor) {
      // Other 7 units + central corridor of Tower E from ground to roof
      for (const b of t.hostFloor.boxes) {
        out.push({ min: [b.x0, yGround, b.z0], max: [b.x1, yTop, b.z1] });
      }
      // Upper floors (Floors 17..27) of stack 25 directly above E-1625's indoor rooms & walls
      if (yTop > f2f) {
        for (const r of apt.rooms) {
          if (r.type === 'balcony') continue;
          out.push({ min: [r.x0, f2f, r.z0], max: [r.x1, yTop, r.z1] });
        }
        for (const w of apt.walls) {
          out.push({ min: [w.x0, f2f, w.z0], max: [w.x1, yTop, w.z1] });
        }
      }
    } else {
      for (const b of t.boxes) {
        out.push({ min: [b.x0, yGround, b.z0], max: [b.x1, yTop, b.z1] });
      }
    }
  }

  for (const b of site.clubhouse.boxes) {
    out.push({ min: [b.x0, yGround, b.z0], max: [b.x1, yGround + site.clubhouse.heightM, b.z1] });
  }

  return out;
}
