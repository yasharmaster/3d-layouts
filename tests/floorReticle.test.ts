import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { buildAllShellColliders } from '../src/geometry/shell';
import {
  DoubleTapDetector,
  computeOrbitEntryHeadingDeg,
  isWalkableSurfaceMeshName,
  resolveFloorTarget,
} from '../src/ui/floorReticleMath';

const root = resolve(import.meta.dirname, '..');
const jaipurDir = resolve(root, 'public/layouts/jaipur-26x46-west-facing');
const jaipurCfg = JSON.parse(readFileSync(resolve(jaipurDir, 'config.json'), 'utf8')) as LayoutConfig;
const jaipurApt = JSON.parse(readFileSync(resolve(jaipurDir, 'apartment.json'), 'utf8')) as ApartmentData;
const jaipurColliders = buildAllShellColliders(jaipurApt, jaipurCfg.building);

describe('Tap-to-walk 3D floor reticle & Dollhouse room entry math (floorReticleMath)', () => {
  it('accepts walkable floor, stair, and terrace slab mesh names while rejecting walls and furniture', () => {
    expect(isWalkableSurfaceMeshName('floor:LIV')).toBe(true);
    expect(isWalkableSurfaceMeshName('shell:floor-slab')).toBe(true);
    expect(isWalkableSurfaceMeshName('shell:floor-drop:PORCH')).toBe(true);
    expect(isWalkableSurfaceMeshName('shell:stair')).toBe(true);
    expect(isWalkableSurfaceMeshName('shell:slab-above')).toBe(true);
    expect(isWalkableSurfaceMeshName('sun-hours-heatmap')).toBe(true);

    expect(isWalkableSurfaceMeshName('shell:wall')).toBe(false);
    expect(isWalkableSurfaceMeshName('shell:door-leaf:D-MAIN')).toBe(false);
    expect(isWalkableSurfaceMeshName('interiors:items')).toBe(false);
    expect(isWalkableSurfaceMeshName('')).toBe(false);
  });

  it('resolves valid walkable room hits and pushes target safely clear of adjacent walls', () => {
    const liv = jaipurApt.rooms.find((r) => r.id === 'LIV')!;
    const cx = (liv.x0 + liv.x1) / 2;
    const cz = (liv.z0 + liv.z1) / 2;

    const target = resolveFloorTarget({
      hit: { hitX: cx, hitY: 0.001, hitZ: cz, normalY: 1, meshName: 'floor:LIV' },
      mode: 'walk',
      currentX: cx,
      currentZ: cz + 2.0,
      currentFootY: 0,
      data: jaipurApt,
      building: jaipurCfg.building,
      colliders: jaipurColliders,
    });
    expect(target).not.toBeNull();
    expect(target?.roomId).toBe('LIV');
    expect(target?.footY).toBeCloseTo(0, 3);
    expect(target?.x).toBeCloseTo(cx, 3);
    expect(target?.z).toBeCloseTo(cz, 3);
  });

  it('prevents tap-to-walk from teleporting vertically through ceilings onto the Roof Terrace, while allowing Orbit double-click entry', () => {
    const f2f = jaipurCfg.building.floorToFloorM;
    const terraceHit = {
      hitX: 4.5,
      hitY: f2f,
      hitZ: 6.0,
      normalY: 1,
      meshName: 'shell:slab-above',
    };

    // From Ground Floor (currentFootY = 0) in Walk mode -> blocked (> 0.65 m vertical jump)
    const blockedWalk = resolveFloorTarget({
      hit: terraceHit,
      mode: 'walk',
      currentX: 4.0,
      currentZ: 7.5,
      currentFootY: 0,
      data: jaipurApt,
      building: jaipurCfg.building,
      colliders: jaipurColliders,
    });
    expect(blockedWalk).toBeNull();

    // Already on Roof Terrace (currentFootY = f2f) in Walk mode -> allowed!
    const terraceWalk = resolveFloorTarget({
      hit: terraceHit,
      mode: 'walk',
      currentX: 4.5,
      currentZ: 8.5,
      currentFootY: f2f,
      data: jaipurApt,
      building: jaipurCfg.building,
      colliders: jaipurColliders,
    });
    expect(terraceWalk).not.toBeNull();
    expect(terraceWalk?.footY).toBeCloseTo(f2f, 3);

    // From Dollhouse Orbit mode double-click -> allowed on any visible walkable level!
    const orbitEntry = resolveFloorTarget({
      hit: terraceHit,
      mode: 'orbit',
      data: jaipurApt,
      building: jaipurCfg.building,
      colliders: jaipurColliders,
    });
    expect(orbitEntry).not.toBeNull();
    expect(orbitEntry?.footY).toBeCloseTo(f2f, 3);
  });

  it('preserves user viewing direction when swooping from oblique Dollhouse into a room and uses fallback heading from Top view', () => {
    // Camera south of room looking due north (-z) -> heading 0°
    expect(computeOrbitEntryHeadingDeg([4, 14, 18], 4, 6, 180)).toBeCloseTo(0, 4);
    // Camera west of room (-x) looking due east (+x) -> heading 90°
    expect(computeOrbitEntryHeadingDeg([-8, 14, 6], 4, 6, 180)).toBeCloseTo(90, 4);
    // Camera straight overhead (Top Plan) -> uses layout fallback heading (180°)
    expect(computeOrbitEntryHeadingDeg([4, 140, 6.02], 4, 6, 180)).toBe(180);
  });

  it('detects touch double-taps within time and distance thresholds without false positives', () => {
    const det = new DoubleTapDetector();
    expect(det.registerTap(200, 300, 1000)).toBe(false);
    // Second tap 210 ms later within 10 px -> triggers double-tap and resets
    expect(det.registerTap(206, 305, 1210)).toBe(true);
    // Immediate third tap starts a fresh sequence rather than double-firing
    expect(det.registerTap(206, 305, 1320)).toBe(false);
    // Far tap (> 26 px) or slow tap (> 340 ms) does not trigger
    expect(det.registerTap(280, 305, 1450)).toBe(false);
    expect(det.registerTap(280, 305, 1950)).toBe(false);
  });
});
