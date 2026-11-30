import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { buildAllShellColliders, buildShellBoxes } from '../src/geometry/shell';
import {
  groundFloorYAt,
  hasWalkableTerrace,
  stepWalkPosition,
  type WalkStepResult,
} from '../src/geometry/walkElevation';

const root = resolve(import.meta.dirname, '..');
const jaipurDir = resolve(root, 'public/layouts/jaipur-26x46-west-facing');
const jaipurCfg = JSON.parse(readFileSync(resolve(jaipurDir, 'config.json'), 'utf8')) as LayoutConfig;
const jaipurApt = JSON.parse(readFileSync(resolve(jaipurDir, 'apartment.json'), 'utf8')) as ApartmentData;
const jaipurColliders = buildAllShellColliders(jaipurApt, jaipurCfg.building);

const bgsanDir = resolve(root, 'public/layouts/bgsan-e-1625');
const bgsanCfg = JSON.parse(readFileSync(resolve(bgsanDir, 'config.json'), 'utf8')) as LayoutConfig;
const bgsanApt = JSON.parse(readFileSync(resolve(bgsanDir, 'apartment.json'), 'utf8')) as ApartmentData;

/** Simulate walking straight from `start` toward `(targetX, targetZ)` in small 5 cm increments. */
function walkToward(
  start: WalkStepResult,
  targetX: number,
  targetZ: number,
  stepSize = 0.05,
): WalkStepResult {
  let cur = { ...start };
  const dist = Math.hypot(targetX - cur.x, targetZ - cur.z);
  const steps = Math.max(1, Math.ceil(dist / stepSize));
  for (let i = 1; i <= steps; i++) {
    const remX = targetX - cur.x;
    const remZ = targetZ - cur.z;
    const rem = Math.hypot(remX, remZ);
    if (rem < 1e-4) break;
    const advance = Math.min(stepSize, rem);
    const rawX = cur.x + (remX / rem) * advance;
    const rawZ = cur.z + (remZ / rem) * advance;
    cur = stepWalkPosition(
      cur.x,
      cur.z,
      cur.footY,
      rawX,
      rawZ,
      jaipurApt,
      jaipurCfg.building,
      jaipurColliders,
    );
  }
  return cur;
}

describe('Jaipur 26x46 main door & Porch-to-Hall walkthrough', () => {
  it('configures D-MAIN as openable without a static blocking door leaf', () => {
    const dMain = jaipurApt.openings.find((o) => o.id === 'D-MAIN')!;
    expect(dMain.closed).toBe(false);
    expect(dMain.openable).toBe(true);

    const boxes = buildShellBoxes(jaipurApt, jaipurCfg.building);
    expect(boxes.some((b) => b.id === 'D-MAIN:leaf')).toBe(false);
  });

  it('allows continuous unobstructed walking from Porch -> Entry Steps -> Entry Landing -> D-MAIN -> Living Area (Hall)', () => {
    let pos: WalkStepResult = { x: 1.5, z: 11.0, footY: groundFloorYAt(1.5, 11.0, jaipurApt) };
    expect(pos.footY).toBeCloseTo(-0.3048, 3);

    // Walk up ST-ENTRY onto Porch Entry Landing
    pos = walkToward(pos, 1.5, 8.9);
    expect(pos.z).toBeCloseTo(8.9, 1);
    expect(pos.footY).toBeCloseTo(0.0, 3);

    // Move across Entry Landing in front of D-MAIN (x = 7.625'..11.125' = 2.324..3.391 m)
    pos = walkToward(pos, 2.86, 8.9);
    expect(pos.x).toBeCloseTo(2.86, 1);
    expect(pos.footY).toBeCloseTo(0.0, 3);

    // Walk straight through D-MAIN (z = 8.268..8.382 m) into Living Area (Hall)
    pos = walkToward(pos, 2.86, 7.2);
    expect(pos.z).toBeCloseTo(7.2, 1);
    expect(pos.footY).toBeCloseTo(0.0, 3);

    // And walk straight back out to the Porch
    pos = walkToward(pos, 2.86, 8.9);
    pos = walkToward(pos, 1.5, 8.9);
    pos = walkToward(pos, 1.5, 11.0);
    expect(pos.z).toBeCloseTo(11.0, 1);
    expect(pos.footY).toBeCloseTo(-0.3048, 3);
  });
});

describe('Jaipur 26x46 walkable staircase & Roof Terrace', () => {
  const F2F = jaipurCfg.building.floorToFloorM;

  it('walks continuously from Porch -> Entry -> every stair flight & landing -> Mumty door -> Roof Terrace (3.353 m)', () => {
    let pos: WalkStepResult = { x: 1.5, z: 10.6, footY: groundFloorYAt(1.5, 10.6, jaipurApt) };
    expect(pos.footY).toBeCloseTo(-0.3048, 3);

    // 1. Up entry steps onto ENTRY (y = 0)
    pos = walkToward(pos, 1.5, 8.9);
    expect(pos.z).toBeCloseTo(8.9, 1);
    expect(pos.footY).toBeCloseTo(0.0, 3);

    // 2. Across ENTRY to foot of ST-MAIN-S (x = 2.375..3.391 m)
    pos = walkToward(pos, 2.88, 8.9);
    expect(pos.x).toBeCloseTo(2.88, 1);
    expect(pos.footY).toBeCloseTo(0.0, 3);

    // 3. Climb ST-MAIN-S (11 steps, 0 -> 2.24 m) onto ST-LAND-SW (z = 12.243..13.310 m)
    pos = walkToward(pos, 2.88, 12.75);
    expect(pos.z).toBeCloseTo(12.75, 1);
    expect(pos.footY).toBeCloseTo(2.24, 2);

    // 4. Climb ST-BRIDGE-W (4 steps, 2.24 -> 2.98 m) onto ST-LAND-NW (x = 0.229..1.245 m)
    pos = walkToward(pos, 0.74, 12.75);
    expect(pos.x).toBeCloseTo(0.74, 1);
    expect(pos.footY).toBeCloseTo(2.98, 2);

    // 5. Climb ST-TOP-N (2 steps, 2.98 -> 3.353 m) onto ST-LAND-TOP
    pos = walkToward(pos, 0.74, 11.4);
    expect(pos.z).toBeCloseTo(11.4, 1);
    expect(pos.footY).toBeCloseTo(F2F, 2);

    // 6. Walk along ST-LAND-TOP through Mumty East door (z = 9.22..9.45 m) straight onto solid Roof Terrace!
    pos = walkToward(pos, 0.74, 8.6);
    expect(pos.z).toBeCloseTo(8.6, 1);
    expect(pos.footY).toBeCloseTo(F2F, 2);

    // 7. Walk freely across the entire open Roof Terrace RIGHT OVER ground-floor interior walls!
    pos = walkToward(pos, 4.5, 6.0); // over Living Area & T2 walls
    expect(pos.x).toBeCloseTo(4.5, 1);
    expect(pos.z).toBeCloseTo(6.0, 1);
    expect(pos.footY).toBeCloseTo(F2F, 2);

    pos = walkToward(pos, 4.5, 2.5); // crossing ground-floor W-M1 line into NE/Kitchen terrace zone
    expect(pos.z).toBeCloseTo(2.5, 1);
    expect(pos.footY).toBeCloseTo(F2F, 2);

    pos = walkToward(pos, 5.5, 11.8); // crossing ground-floor W-M2 line onto West front terrace
    expect(pos.x).toBeCloseTo(5.5, 1);
    expect(pos.z).toBeCloseTo(11.8, 1);
    expect(pos.footY).toBeCloseTo(F2F, 2);
  });

  it('keeps walker at Porch level (-0.305 m) when walking underneath high stairs & landings', () => {
    let pos: WalkStepResult = { x: 1.5, z: 10.8, footY: groundFloorYAt(1.5, 10.8, jaipurApt) };
    expect(pos.footY).toBeCloseTo(-0.3048, 3);

    // Walk under ST-LAND-TOP, ST-TOP-N, ST-LAND-NW, ST-BRIDGE-W, and ST-LAND-SW
    pos = walkToward(pos, 1.5, 12.8);
    expect(pos.z).toBeCloseTo(12.8, 1);
    expect(pos.footY).toBeCloseTo(-0.3048, 3);

    pos = walkToward(pos, 2.7, 12.8);
    expect(pos.x).toBeCloseTo(2.7, 1);
    expect(pos.footY).toBeCloseTo(-0.3048, 3);
  });

  it('blocks walking off Terrace parapets, through Mumty walls, or into the Rear SE OTS cutout', () => {
    const start: WalkStepResult = { x: 4.5, z: 6.0, footY: F2F };

    // East parapet (z = 0..0.1524 m)
    const hitEast = walkToward(start, 4.5, -1.0);
    expect(hitEast.z).toBeGreaterThanOrEqual(0.34);
    expect(hitEast.footY).toBeCloseTo(F2F, 2);

    // South parapet (x = 7.772..7.925 m)
    const hitSouth = walkToward(start, 9.0, 6.0);
    expect(hitSouth.x).toBeLessThanOrEqual(7.58);
    expect(hitSouth.footY).toBeCloseTo(F2F, 2);

    // West parapet (z = 13.868..14.021 m)
    const hitWest = walkToward({ x: 5.5, z: 12.0, footY: F2F }, 5.5, 15.0);
    expect(hitWest.z).toBeLessThanOrEqual(13.68);
    expect(hitWest.footY).toBeCloseTo(F2F, 2);

    // Mumty East wall (solid section x = 1.22..3.62 m, z = 9.22..9.45 m)
    const hitMumty = walkToward({ x: 2.5, z: 8.4, footY: F2F }, 2.5, 10.5);
    expect(hitMumty.z).toBeLessThanOrEqual(9.04);

    // Rear SE OTS curb (PR-OTS-W at x = 6.21..6.32 m)
    const hitOts = walkToward({ x: 5.2, z: 0.9, footY: F2F }, 7.0, 0.9);
    expect(hitOts.x).toBeLessThanOrEqual(6.05);
    expect(hitOts.footY).toBeCloseTo(F2F, 2);
  });

  it('prevents stepping sideways off an elevated stair flight into the Porch void', () => {
    const midStair: WalkStepResult = { x: 2.88, z: 11.0, footY: 1.24 };
    const triedFall = walkToward(midStair, 1.2, 11.0);
    expect(triedFall.x).toBeGreaterThanOrEqual(2.35);
    expect(triedFall.footY).toBeGreaterThan(1.0);
  });
});

describe('bgsan-e-1625 compatibility', () => {
  it('keeps D-MAIN closed & colliding and disables terrace surface on high-rise apartment', () => {
    const dMain = bgsanApt.openings.find((o) => o.id === 'D-MAIN')!;
    expect(dMain.closed).toBe(true);

    const boxes = buildShellBoxes(bgsanApt, bgsanCfg.building);
    const leaf = boxes.find((b) => b.id === 'D-MAIN:leaf');
    expect(leaf).toBeDefined();
    expect(leaf!.collide).toBe(true);
    expect(hasWalkableTerrace(bgsanApt)).toBe(false);
  });
});
