/**
 * Pure (Three.js-free) 3D occluder boxes for site context:
 * - Campus sites (e.g. Brigade Sanctuary): host tower massing, neighbouring towers, and clubhouse.
 * - Independent plot sites (e.g. Jaipur 26'x46' house): adjacent G+1 neighbour buildings & compound walls.
 * Coordinates are in the unit's local metre frame (y = 0 at unit indoor finished floor).
 */
import type { ApartmentData, CampusSiteData, PlotSiteData, SiteData } from '../core/types';
import type { OccluderBox } from '../core/Layer';
import {
  DEFAULT_BUILDING_CONFIG,
  finishedFloorLevelFor,
  type LayoutBuildingConfig,
} from '../config/layoutConfig';

/** Rooftop parapet height above the top floor's roof slab (m). ⚠️ typical NBC parapet. */
export const ROOF_PARAPET_M = DEFAULT_BUILDING_CONFIG.railingHeightM;

export interface SiteLevelOptions {
  floorNumber?: number;
  floorToFloor?: number;
  groundFloorHeight?: number;
  plinthHeight?: number;
  includeParapet?: boolean;
}

export function towerRoofY(upperFloors: number, opts: SiteLevelOptions = {}): number {
  const f2f = opts.floorToFloor ?? DEFAULT_BUILDING_CONFIG.floorToFloorM;
  const gnd = opts.groundFloorHeight ?? DEFAULT_BUILDING_CONFIG.groundFloorHeightM;
  const plinth = opts.plinthHeight ?? 0;
  const unitFfl = finishedFloorLevelFor(opts.floorNumber ?? DEFAULT_BUILDING_CONFIG.floorNumber, f2f, gnd, plinth);
  const roof = finishedFloorLevelFor(upperFloors, f2f, gnd, plinth) + f2f;
  const parapet = (opts.includeParapet ?? true) ? ROOF_PARAPET_M : 0;
  return roof + parapet - unitFfl;
}

export function groundY(opts: SiteLevelOptions = {}): number {
  const f2f = opts.floorToFloor ?? DEFAULT_BUILDING_CONFIG.floorToFloorM;
  const gnd = opts.groundFloorHeight ?? DEFAULT_BUILDING_CONFIG.groundFloorHeightM;
  const plinth = opts.plinthHeight ?? 0;
  return -finishedFloorLevelFor(opts.floorNumber ?? DEFAULT_BUILDING_CONFIG.floorNumber, f2f, gnd, plinth);
}

export function siteLevelOptionsFromBuilding(b: LayoutBuildingConfig): SiteLevelOptions {
  return {
    floorNumber: b.floorNumber,
    floorToFloor: b.floorToFloorM,
    groundFloorHeight: b.groundFloorHeightM,
    plinthHeight: b.plinthHeightM ?? 0,
    includeParapet: true,
  };
}

export function buildCampusOccluders(
  site: CampusSiteData,
  apt?: ApartmentData,
  opts: SiteLevelOptions = {},
): OccluderBox[] {
  const f2f = opts.floorToFloor ?? DEFAULT_BUILDING_CONFIG.floorToFloorM;
  const yGround = groundY(opts);
  const out: OccluderBox[] = [];

  for (const t of site.towers) {
    const yTop = towerRoofY(t.upperFloors, opts);
    if (t.isHostTower && t.hostFloor && apt) {
      // Other units + central corridor of host tower from ground to roof
      for (const b of t.hostFloor.boxes) {
        out.push({
          min: [b.x0, yGround, b.z0],
          max: [b.x1, yTop, b.z1],
          label: `${t.name} (self-massing)`,
          sourceKind: 'host-tower',
        });
      }
      // Upper floors directly above the subject flat's indoor rooms & walls
      if (yTop > f2f) {
        for (const r of apt.rooms) {
          if (r.type === 'balcony') continue;
          out.push({
            min: [r.x0, f2f, r.z0],
            max: [r.x1, yTop, r.z1],
            label: `${t.name} (upper floors)`,
            sourceKind: 'host-tower',
          });
        }
        for (const w of apt.walls) {
          out.push({
            min: [w.x0, f2f, w.z0],
            max: [w.x1, yTop, w.z1],
            label: `${t.name} (upper floors)`,
            sourceKind: 'host-tower',
          });
        }
      }
    } else {
      for (const b of t.boxes) {
        out.push({
          min: [b.x0, yGround, b.z0],
          max: [b.x1, yTop, b.z1],
          label: t.name,
          sourceKind: 'site-tower',
        });
      }
    }
  }

  for (const b of site.clubhouse.boxes) {
    out.push({
      min: [b.x0, yGround, b.z0],
      max: [b.x1, yGround + site.clubhouse.heightM, b.z1],
      label: site.clubhouse.name,
      sourceKind: 'clubhouse',
    });
  }

  return out;
}

export function buildPlotOccluders(site: PlotSiteData): OccluderBox[] {
  const out: OccluderBox[] = [];
  const y0 = site.roadY;
  for (const n of site.neighbours) {
    if (n.occludes === false) continue;
    out.push({
      min: [n.x0, y0, n.z0],
      max: [n.x1, y0 + n.heightAboveRoadM, n.z1],
      label: n.name,
      sourceKind: 'neighbour',
    });
  }
  if (site.frontGate) {
    for (const w of site.frontGate.wallRects) {
      out.push({
        min: [w.x0, y0, w.z0],
        max: [w.x1, y0 + site.frontGate.wallHeightAboveRoadM, w.z1],
        label: 'Front boundary wall',
        sourceKind: 'gate',
      });
    }
  }
  return out;
}

export function buildSiteOccluders(
  site: SiteData,
  apt?: ApartmentData,
  opts: SiteLevelOptions = {},
): OccluderBox[] {
  if (site.kind === 'plot') return buildPlotOccluders(site);
  return buildCampusOccluders(site, apt, opts);
}
