import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import * as THREE from 'three';
import type { CampusSiteData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import {
  allowsBiomeFoliage,
  computeCampusShadowBounds,
  isExcludedFromGenericTrees,
  sampleBicycleOccupancy,
  sampleParkingOccupancy,
  validateClubhouseUpgrades,
} from '../src/layers/site/amenities/amenityMath';
import { createCampusMaterials } from '../src/layers/site/amenities/sharedMaterials';
import { buildClubhouseExtras } from '../src/layers/site/CampusSiteRenderer';

const site: CampusSiteData = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/site.json', 'utf8'));
const cfg: LayoutConfig = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/config.json', 'utf8'));

describe('Phase 2: Campus terrain exclusion, shadow frustum & Clubhouse upgrades', () => {
  it('excludes generic procedural trees from RWH Pond, Amphitheatre, Play Areas, Courts, Parking, Walkways & Clubhouse while permitting Wooded Area', () => {
    const pond = site.amenities!.find((a) => a.number === 26)!;
    const amp = site.amenities!.find((a) => a.number === 15)!;
    const kidsPlay = site.amenities!.find((a) => a.number === 16)!;
    const cricket = site.courts.find((c) => c.kind === 'cricket')!;
    const skating = site.courts.find((c) => c.kind === 'skating')!;
    const park = site.parkingClusters![0];
    const walkPt = site.walkways![0].points[1];
    const wooded = site.amenities!.find((a) => a.number === 27)!;

    expect(isExcludedFromGenericTrees(pond.center![0], pond.center![1], site)).toBe(true);
    expect(isExcludedFromGenericTrees(amp.center![0], amp.center![1], site)).toBe(true);
    expect(isExcludedFromGenericTrees(kidsPlay.center![0], kidsPlay.center![1], site)).toBe(true);
    expect(isExcludedFromGenericTrees((cricket.x0 + cricket.x1) / 2, (cricket.z0 + cricket.z1) / 2, site)).toBe(true);
    expect(isExcludedFromGenericTrees((skating.x0 + skating.x1) / 2, (skating.z0 + skating.z1) / 2, site)).toBe(true);
    expect(isExcludedFromGenericTrees((park.x0 + park.x1) / 2, (park.z0 + park.z1) / 2, site)).toBe(true);
    expect(isExcludedFromGenericTrees(walkPt[0], walkPt[1], site)).toBe(true);
    expect(isExcludedFromGenericTrees(site.clubhouse.labelAt[0], site.clubhouse.labelAt[1], site)).toBe(true);

    // Wooded Area (#27) remains open for natural woodland tree scatter
    expect(isExcludedFromGenericTrees(wooded.center![0], wooded.center![1], site)).toBe(false);
    expect(allowsBiomeFoliage('wooded-area')).toBe(true);
    expect(allowsBiomeFoliage('orchard')).toBe(true);
    expect(allowsBiomeFoliage('tropical-island')).toBe(true);
    expect(allowsBiomeFoliage('amphitheatre')).toBe(false);
  });

  it('computes wide-campus shadow camera bounds covering every vertex of the 14.9-acre siteBoundary', () => {
    const bounds = computeCampusShadowBounds(site.siteBoundary, -24);
    const [cx, , cz] = bounds.target;
    for (const [x, z] of site.siteBoundary) {
      expect(x).toBeGreaterThanOrEqual(cx - bounds.half);
      expect(x).toBeLessThanOrEqual(cx + bounds.half);
      expect(z).toBeGreaterThanOrEqual(cz - bounds.half);
      expect(z).toBeLessThanOrEqual(cz + bounds.half);
    }
    expect(bounds.half).toBeGreaterThanOrEqual(230);
  });

  it('validates Clubhouse Kid Pool clearance, Rooftop Party Terrace containment, and builds 3D Clubhouse extras in Node', () => {
    const check = validateClubhouseUpgrades(site.clubhouse);
    expect(check.kidsPoolClearOfMainPool).toBe(true);
    expect(check.kidsPoolClearOfBuilding).toBe(true);
    expect(check.partyTerraceInsideRoof).toBe(true);

    const mats = createCampusMaterials(cfg.exteriorPalette!);
    const yGnd = -48;
    const extras = buildClubhouseExtras(site.clubhouse, yGnd, mats);
    expect(extras.children.length).toBeGreaterThanOrEqual(4);
    const box = new THREE.Box3().setFromObject(extras);
    expect(box.isEmpty()).toBe(false);
    // Rooftop Party Terrace pergola should reach ~3.2 m above the 14.95 m Clubhouse roof
    expect(box.max.y).toBeGreaterThan(yGnd + site.clubhouse.heightM + 3.0);
    expect(box.min.y).toBeGreaterThanOrEqual(yGnd - 0.1);
  });

  it('samples ~30% sparse vehicle and bicycle occupancy deterministically inside parking clusters and bike hubs', () => {
    const cars = sampleParkingOccupancy(site.parkingClusters!, 0.3, 404);
    expect(cars.totalStalls).toBeGreaterThan(100);
    const carRatio = cars.vehicles.length / cars.totalStalls;
    expect(carRatio).toBeGreaterThanOrEqual(0.25);
    expect(carRatio).toBeLessThanOrEqual(0.35);

    const bikeAmenity = site.amenities!.find((a) => a.number === 24)!;
    const bays = (bikeAmenity.meta?.instances ?? []) as {
      cx: number;
      cz: number;
      w: number;
      d: number;
      rotDeg?: number;
      racks: number;
    }[];
    const bikes = sampleBicycleOccupancy(bays, 0.3, 2404);
    expect(bikes.totalRacks).toBe(30);
    expect(bikes.bikes.length).toBe(9);
  });
});
