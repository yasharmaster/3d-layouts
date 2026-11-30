import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData, PlotSiteData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { ceilingHeightM } from '../src/config/layoutConfig';
import type { CatalogItem, InteriorDesign } from '../src/interiors/types';
import { buildShellBoxes } from '../src/geometry/shell';
import { buildSiteOccluders } from '../src/geometry/siteOccluders';
import { computeSunHours, isSunlit } from '../src/sun/sunHours';
import { sunDirectionPlan } from '../src/sun/solarPosition';
import { checkClearances } from '../src/interiors/placement';

const root = resolve(import.meta.dirname, '..');
const dir = resolve(root, 'public/layouts/jaipur-26x46-west-facing');
const cfg = JSON.parse(readFileSync(resolve(dir, 'config.json'), 'utf8')) as LayoutConfig;
const apt = JSON.parse(readFileSync(resolve(dir, 'apartment.json'), 'utf8')) as ApartmentData;
const site = JSON.parse(readFileSync(resolve(dir, 'site.json'), 'utf8')) as PlotSiteData;
const catalog = JSON.parse(readFileSync(resolve(root, 'public/shared/interiors/catalog.json'), 'utf8')) as CatalogItem[];
const catMap = new Map(catalog.map((c) => [c.id, c]));
const indicative = JSON.parse(readFileSync(resolve(dir, 'interiors/designs/indicative-plan.json'), 'utf8')) as InteriorDesign;

const FT = 0.3048;

describe('Jaipur 26x46 West-Facing geometry & config', () => {
  it('matches exact 26 ft x 46 ft plot footprint and confirmed Jaipur coordinates/heights', () => {
    const xs = apt.outline.map((p) => p[0]);
    const zs = apt.outline.map((p) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(26 * FT, 3);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(46 * FT, 3);
    expect(cfg.site.latitude).toBeCloseTo(26.990111, 5);
    expect(cfg.site.longitude).toBeCloseTo(75.735944, 5);
    expect(apt.source.planNorthArrowDeg).toBe(90.0);
    expect(cfg.building.floorToFloorM).toBeCloseTo(11 * FT, 3);
    expect(cfg.building.plinthHeightM).toBeCloseTo(2.5 * FT, 3);
    expect(site.road.widthM).toBeCloseTo(30 * FT, 3);
  });

  it('has non-overlapping walls and clean openings', () => {
    for (let i = 0; i < apt.walls.length; i++) {
      for (let j = i + 1; j < apt.walls.length; j++) {
        const a = apt.walls[i], b = apt.walls[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
        expect(ox > 0.002 && oz > 0.002, `${a.id} overlaps ${b.id}`).toBe(false);
      }
    }
    for (const o of apt.openings) {
      for (const w of apt.walls) {
        const ox = Math.min(o.x1, w.x1) - Math.max(o.x0, w.x0);
        const oz = Math.min(o.z1, w.z1) - Math.max(o.z0, w.z0);
        expect(ox > 0.002 && oz > 0.002, `${o.id} intersects ${w.id}`).toBe(false);
      }
    }
  });

  it('includes both OTS roof-slab cutouts, 2-step porch drop, porch stairs, and terrace mumty', () => {
    expect(apt.roofCutouts).toHaveLength(2);
    const rearOts = apt.roofCutouts!.find((c) => c.id === 'OTS-REAR')!;
    expect(rearOts.x1 - rearOts.x0).toBeCloseTo(4.5 * FT, 3);
    expect(rearOts.z1 - rearOts.z0).toBeCloseTo(3.625 * FT, 3);

    const porchOts = apt.roofCutouts!.find((c) => c.id === 'OTS-PORCH')!;
    expect(porchOts.x1 - porchOts.x0).toBeCloseTo(10.375 * FT, 3);
    expect(porchOts.z1 - porchOts.z0).toBeCloseTo((12 + 8 / 12) * FT, 3);

    const porch = apt.rooms.find((r) => r.id === 'PORCH')!;
    expect(porch.floorOffsetM).toBeCloseTo(-1 * FT, 3);
    expect(apt.stairs!.length).toBeGreaterThanOrEqual(7);
    expect(apt.rooftopStructures!.some((rs) => rs.id === 'MUMTY')).toBe(true);
  });

  it('models all adjacent and street neighbour buildings as Ground Floor only (no G+1)', () => {
    expect(site.neighbours.length).toBeGreaterThanOrEqual(4);
    for (const n of site.neighbours) {
      expect(n.storeys, `${n.id} should be single-storey Ground Floor only`).toBe(1);
      expect(n.heightAboveRoadM, `${n.id} height should match Ground Floor (~4.1-4.5 m)`).toBeGreaterThanOrEqual(4.0);
      expect(n.heightAboveRoadM, `${n.id} height should not be G+1`).toBeLessThan(5.0);
      expect(n.name).not.toMatch(/G\+1/i);
    }
    expect(cfg.exteriorViewGuiLabel ?? '').not.toMatch(/G\+1/i);
    expect(cfg.siteOccludersNote ?? '').not.toMatch(/G\+1/i);
  });
});

describe('Jaipur 26x46 OTS sun penetration & Ground Floor neighbour shading', () => {
  const ceilH = ceilingHeightM(cfg.building);
  const shellBoxes = buildShellBoxes(apt, cfg.building).filter((b) => b.occlude).map((b) => ({ min: b.min, max: b.max }));
  const siteBoxes = buildSiteOccluders(site, apt);
  const holes = (apt.roofCutouts ?? []).map(
    (c) =>
      [
        [c.x0, c.z0],
        [c.x1, c.z0],
        [c.x1, c.z1],
        [c.x0, c.z1],
      ] as [number, number][],
  );
  const slabs = [{ y: ceilH, polygon: apt.outline, holes }];

  it('lets overhead June midday sun reach the floor directly under the Rear SE OTS while blocking the indoor Living floor', () => {
    const otsCenter: [number, number, number] = [23 * FT, 0.02, 2.5 * FT];
    const livingCenter: [number, number, number] = [16 * FT, 0.02, 20 * FT];
    const highSun = sunDirectionPlan(84, 180, apt.source.planNorthArrowDeg);

    expect(isSunlit(otsCenter, highSun, [...shellBoxes, ...siteBoxes], slabs)).toBe(true);
    expect(isSunlit(livingCenter, highSun, [...shellBoxes, ...siteBoxes], slabs)).toBe(false);
  });

  it('Ground Floor East/South neighbours & perimeter walls block low morning sun into the Rear SE OTS while West balcony receives afternoon West sun', () => {
    const otsCenter: [number, number, number] = [23 * FT, 0.02, 2.5 * FT];
    const lowEast = sunDirectionPlan(25, 95, apt.source.planNorthArrowDeg);
    expect(isSunlit(otsCenter, lowEast, [...shellBoxes, ...siteBoxes], slabs)).toBe(false);

    // West balcony receives > 2 hours of direct afternoon sun in June with opposite Ground Floor houses across 30' road
    const balW = apt.rooms.find((r) => r.id === 'BAL-W')!;
    const sample = [{ x: (balW.x0 + balW.x1) / 2, z: balW.z1 - 0.3, region: 0 }];
    const jun21 = new Date('2026-06-21T12:00:00+05:30');
    const res = computeSunHours(jun21, cfg.site, apt.source.planNorthArrowDeg, sample, [...shellBoxes, ...siteBoxes], slabs, 10);
    expect(res.hours[0]).toBeGreaterThan(2.0);
  });
});

describe('Jaipur 26x46 indicative interior preset', () => {
  it('passes fit & clearance checks with zero errors or warnings', () => {
    expect(indicative.items.length).toBeGreaterThanOrEqual(18);
    for (const it of indicative.items) expect(catMap.has(it.catalogId)).toBe(true);
    expect(checkClearances(indicative.items, catMap, apt)).toEqual([]);
  });
});
