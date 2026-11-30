import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import * as THREE from 'three';
import type { CampusSiteData, PlanRect } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { createCampusMaterials } from '../src/layers/site/amenities/sharedMaterials';
import {
  buildArrivalPlaza,
  buildBicycleParking,
  buildCarParking,
  buildClockTower,
  buildSecurityCabin,
  buildServicesYards,
} from '../src/layers/site/amenities/entryAndUtilityBuilders';
import {
  buildButterflyGarden,
  buildCampingSite,
  buildHammockGarden,
  buildOrchard,
  buildPetPark,
  buildRwhPond,
  buildTropicalIsland,
  buildWoodedArea,
} from '../src/layers/site/amenities/natureBuilders';
import { buildCampusAmenities } from '../src/layers/site/amenities/index';
import { pointInRect, sampleParkingOccupancy } from '../src/layers/site/amenities/amenityMath';

const site: CampusSiteData = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/site.json', 'utf8'));
const cfg: LayoutConfig = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/config.json', 'utf8'));
const yGnd = -48;

function boxOf(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(obj);
  expect(b.isEmpty()).toBe(false);
  return b;
}

describe('Phase 4: Entry, utility, eco-park builders & performance budget', () => {
  const mats = createCampusMaterials(cfg.exteriorPalette!);
  const byNum = (n: number) => site.amenities!.find((a) => a.number === n)!;

  it('builds #1 Arrival Plaza, #2 Security Cabins & 4.5 m portal, and #3 Clock Tower (~12 m)', () => {
    const arrBox = boxOf(buildArrivalPlaza(byNum(1), yGnd, mats));
    expect(arrBox.max.y - yGnd).toBeGreaterThan(2.3);

    const secBox = boxOf(buildSecurityCabin(byNum(2), yGnd, mats));
    expect(secBox.max.y - yGnd).toBeGreaterThan(4.5);

    const clkBox = boxOf(buildClockTower(byNum(3), yGnd, mats));
    expect(clkBox.max.y - yGnd).toBeGreaterThan(11.7);
    expect(clkBox.max.y - yGnd).toBeLessThan(12.6);
  });

  it('builds #4 Car Parking (~30% instanced cars clear of towers), #5 Services (6 yards) & #24 Bicycle Parking (~30% bikes)', () => {
    const carGrp = buildCarParking(site.parkingClusters!, yGnd, mats, 0.3);
    const bodyInst = carGrp.getObjectByName('site:parking:cars-body') as THREE.InstancedMesh;
    expect(bodyInst).toBeInstanceOf(THREE.InstancedMesh);

    const sampled = sampleParkingOccupancy(site.parkingClusters!, 0.3, 404);
    expect(bodyInst.count).toBe(sampled.vehicles.length);
    const ratio = bodyInst.count / sampled.totalStalls;
    expect(ratio).toBeGreaterThanOrEqual(0.25);
    expect(ratio).toBeLessThanOrEqual(0.35);

    // Every parked vehicle sits clear of all tower & clubhouse boxes
    const buildings: PlanRect[] = [...site.towers.flatMap((t) => t.boxes), ...site.clubhouse.boxes];
    for (const v of sampled.vehicles) {
      for (const b of buildings) {
        expect(pointInRect(v.x, v.z, b)).toBe(false);
      }
    }

    const svcBox = boxOf(buildServicesYards(site.serviceYards!, yGnd, mats));
    expect(svcBox.max.y - yGnd).toBeGreaterThan(3.0); // Clubhouse DG exhaust flue

    const bikeGrp = buildBicycleParking(byNum(24), yGnd, mats);
    const bikeInst = bikeGrp.getObjectByName('site:bicycle-parking:bikes') as THREE.InstancedMesh;
    expect(bikeInst).toBeInstanceOf(THREE.InstancedMesh);
    expect(bikeInst.count).toBe(9); // 30% of 30 racks across 3 hubs
  });

  it('builds all eco-park & nature amenities (#6 Tropical Island, #10 Butterfly Garden, #26 RWH Pond, #27 Wooded, #28 Camping, #29 Hammock, #30 Pet Park, #31 Orchard)', () => {
    const tropGrp = buildTropicalIsland(byNum(6), yGnd, mats);
    const palmInst = tropGrp.getObjectByName('site:tropical-island:palms-crown') as THREE.InstancedMesh;
    expect(palmInst.count).toBe(14);
    expect(boxOf(tropGrp).max.y - yGnd).toBeGreaterThan(6.0);

    expect(boxOf(buildButterflyGarden(byNum(10), yGnd, mats)).max.y - yGnd).toBeGreaterThan(2.6);

    const pondGrp = buildRwhPond(byNum(26), yGnd, mats);
    expect(pondGrp.getObjectByName('site:rwh-pond:water')).toBeDefined();
    expect(pondGrp.getObjectByName('site:rwh-pond:island')).toBeDefined();
    // Timber bridge + island trees rise well above water
    expect(boxOf(pondGrp).max.y - yGnd).toBeGreaterThan(5.0);

    const woodedGrp = buildWoodedArea(byNum(27), yGnd, mats);
    const woodedCrowns = woodedGrp.getObjectByName('site:wooded-area:crowns') as THREE.InstancedMesh;
    expect(woodedCrowns.count).toBe(28);
    expect(boxOf(woodedGrp).max.y - yGnd).toBeGreaterThan(8.5);

    expect(boxOf(buildCampingSite(byNum(28), yGnd, mats)).max.y - yGnd).toBeGreaterThan(1.7);
    expect(boxOf(buildHammockGarden(byNum(29), yGnd, mats)).max.y - yGnd).toBeGreaterThan(1.5);
    expect(boxOf(buildPetPark(byNum(30), yGnd, mats)).max.y - yGnd).toBeGreaterThan(1.3);

    const orchGrp = buildOrchard(byNum(31), yGnd, mats);
    const orchCrowns = orchGrp.getObjectByName('site:orchard:crowns') as THREE.InstancedMesh;
    expect(orchCrowns.count).toBe(48);
  });

  it('batches all 31 amenities cleanly within the performance budget (< 65 draw calls, < 80,000 triangles)', () => {
    const { group, stats } = buildCampusAmenities(site, yGnd, mats);
    expect(group.children.length).toBeGreaterThan(10);
    expect(stats.drawCalls).toBeLessThan(65);
    expect(stats.triangles).toBeLessThan(80_000);
    expect(stats.triangles).toBeGreaterThan(4_000);
  });
});
