import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData, CampusSiteData, HostTowerOverlay, SiteData } from '../src/core/types';
import type { OccluderBox } from '../src/core/Layer';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { buildShellBoxes } from '../src/geometry/shell';
import { buildSiteOccluders, siteLevelOptionsFromBuilding } from '../src/geometry/siteOccluders';
import { ceilingHeightM } from '../src/config/layoutConfig';
import { mergeHostTowerOverlay } from '../src/ui/campusExplorerState';
import {
  buildDefaultSpaceProbes,
  buildIntervalsFromSteps,
  computeSpaceShadeReports,
  rayBoxDistance,
  traceSunRay,
} from '../src/sun/sunHours';

const root = resolve(import.meta.dirname, '..');
const bgsanApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const bgsanCampusSite = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan/site.json'), 'utf8'),
) as CampusSiteData;
const bgsanHostOverlay = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/host-tower.json'), 'utf8'),
) as HostTowerOverlay;
const bgsanSite: SiteData = mergeHostTowerOverlay(bgsanCampusSite, bgsanHostOverlay);
const bgsanCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;

const jaipurApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/apartment.json'), 'utf8'),
) as ApartmentData;
const jaipurSite = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/site.json'), 'utf8'),
) as SiteData;
const jaipurCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/config.json'), 'utf8'),
) as LayoutConfig;

describe('Ray distance & nearest-blocker shade attribution (Phase 2)', () => {
  it('picks the nearest occluder box regardless of array order', () => {
    const farTower: OccluderBox = {
      min: [18, 0, -2],
      max: [22, 30, 2],
      label: 'Tower Far',
      sourceKind: 'site-tower',
    };
    const nearWall: OccluderBox = {
      min: [4, 0, -2],
      max: [5, 10, 2],
      label: 'Near Wall',
      sourceKind: 'shell',
    };
    const origin: [number, number, number] = [0, 1, 0];
    const dir: [number, number, number] = [Math.SQRT1_2, Math.SQRT1_2 * 0.5, 0];

    expect(rayBoxDistance(origin, dir, nearWall)).toBeLessThan(rayBoxDistance(origin, dir, farTower)!);
    // Even when farTower appears first in the array, Near Wall must win
    const res = traceSunRay(origin, dir, [farTower, nearWall], []);
    expect(res.sunlit).toBe(false);
    if (!res.sunlit) {
      expect(res.blockerLabel).toBe('Near Wall');
      expect(res.sourceKind).toBe('shell');
    }
  });

  it('passes through OTS slab cutout holes and reports roof slab outside holes', () => {
    const slab = {
      y: 3.0,
      polygon: [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ] as [number, number][],
      holes: [
        [
          [4, 4],
          [6, 4],
          [6, 6],
          [4, 6],
        ] as [number, number][],
      ],
    };
    const throughHole = traceSunRay([5, 1, 5], [0, 1, 0], [], [slab]);
    expect(throughHole.sunlit).toBe(true);

    const hitsRoof = traceSunRay([1, 1, 1], [0, 1, 0], [], [slab]);
    expect(hitsRoof.sunlit).toBe(false);
    if (!hitsRoof.sunlit) {
      expect(hitsRoof.sourceKind).toBe('slab');
      expect(hitsRoof.blockerLabel).toBe('Roof slab');
    }
  });

  it('splits non-contiguous sunlit steps into multiple time windows', () => {
    const stepMs = 5 * 60000;
    const base = Date.UTC(2026, 5, 21, 3, 0, 0);
    const steps = [base, base + stepMs, base + 2 * stepMs, base + 10 * stepMs, base + 11 * stepMs];
    const intervals = buildIntervalsFromSteps(steps, stepMs);
    expect(intervals).toHaveLength(2);
    expect(intervals[0].endMs - intervals[0].startMs).toBe(3 * stepMs);
    expect(intervals[1].endMs - intervals[1].startMs).toBe(2 * stepMs);
  });
});

describe('Named site occluder tagging & shade-loss deltas on real layouts', () => {
  it('tags Brigade Sanctuary site occluders and computes balcony shade reports & deltas', () => {
    const siteBoxes = buildSiteOccluders(bgsanSite, bgsanApt, siteLevelOptionsFromBuilding(bgsanCfg.building));
    expect(siteBoxes.length).toBeGreaterThan(0);
    expect(siteBoxes.every((b) => Boolean(b.label && b.sourceKind))).toBe(true);
    expect(siteBoxes.some((b) => b.sourceKind === 'site-tower')).toBe(true);
    expect(siteBoxes.some((b) => b.sourceKind === 'host-tower')).toBe(true);
    expect(siteBoxes.some((b) => b.sourceKind === 'clubhouse')).toBe(true);

    const shellBoxes: OccluderBox[] = buildShellBoxes(bgsanApt, bgsanCfg.building)
      .filter((b) => b.occlude)
      .map((b) => ({ min: b.min, max: b.max, label: 'Unit walls', sourceKind: 'shell' }));
    const probes = buildDefaultSpaceProbes(bgsanApt);
    expect(probes.some((p) => p.id === 'BALN')).toBe(true);
    expect(probes.some((p) => p.id === 'BALE')).toBe(true);

    // 21 June 09:00 IST (03:30 UTC)
    const dt = new Date(Date.UTC(2026, 5, 21, 3, 30, 0));
    const reports = computeSpaceShadeReports({
      date: dt,
      site: bgsanCfg.site,
      planUpAzimuth: bgsanApt.source.planNorthArrowDeg,
      probes,
      shellBoxes,
      siteBoxes,
      slabs: [{ y: ceilingHeightM(bgsanCfg.building), polygon: bgsanApt.outline }],
      includeSite: true,
      stepMinutes: 10,
    });

    const eastBal = reports.find((r) => r.id === 'BALE')!;
    const northBal = reports.find((r) => r.id === 'BALN')!;
    expect(eastBal.sunHours).toBeGreaterThan(2);
    expect(northBal.sunHours).toBeGreaterThan(4);
    expect(eastBal.sunHoursWithoutSite).toBeGreaterThanOrEqual(eastBal.sunHours);
    expect(eastBal.siteLossMinutes).toBeGreaterThanOrEqual(0);
    expect(eastBal.intervals.length).toBeGreaterThan(0);
  });

  it('tags Jaipur plot neighbours and attributes real shadow loss on ground-floor spaces', () => {
    const siteBoxes = buildSiteOccluders(jaipurSite, jaipurApt, siteLevelOptionsFromBuilding(jaipurCfg.building));
    expect(siteBoxes.length).toBeGreaterThan(0);
    expect(siteBoxes.every((b) => Boolean(b.label && b.sourceKind))).toBe(true);
    expect(siteBoxes.some((b) => b.sourceKind === 'neighbour')).toBe(true);

    const shellBoxes: OccluderBox[] = buildShellBoxes(jaipurApt, jaipurCfg.building)
      .filter((b) => b.occlude)
      .map((b) => ({ min: b.min, max: b.max, label: 'Unit walls', sourceKind: 'shell' }));
    const probes = buildDefaultSpaceProbes(jaipurApt);
    expect(probes.some((p) => p.kind === 'porch')).toBe(true);
    expect(probes.some((p) => p.kind === 'balcony')).toBe(true);

    // 21 Dec 10:00 IST (04:30 UTC) — low winter sun casts clear neighbour shadows on ground floor
    const dt = new Date(Date.UTC(2026, 11, 21, 4, 30, 0));
    const holes = (jaipurApt.roofCutouts ?? []).map(
      (c): [number, number][] => [
        [c.x0, c.z0],
        [c.x1, c.z0],
        [c.x1, c.z1],
        [c.x0, c.z1],
      ],
    );
    const reports = computeSpaceShadeReports({
      date: dt,
      site: jaipurCfg.site,
      planUpAzimuth: jaipurApt.source.planNorthArrowDeg,
      probes,
      shellBoxes,
      siteBoxes,
      slabs: [{ y: ceilingHeightM(jaipurCfg.building), polygon: jaipurApt.outline, holes }],
      includeSite: true,
      stepMinutes: 10,
    });

    // At least one balcony/porch loses measurable winter direct sun to adjacent neighbours
    const totalLoss = reports.reduce((sum, r) => sum + r.siteLossMinutes, 0);
    expect(totalLoss).toBeGreaterThan(0);
    const blamed = reports.flatMap((r) => r.siteBlockers);
    expect(blamed.some((b) => b.sourceKind === 'neighbour' && b.minutesLost > 0)).toBe(true);
  });
});
