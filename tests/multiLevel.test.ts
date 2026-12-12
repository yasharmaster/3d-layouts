import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import type { Collider } from '../src/core/Layer';
import {
  computeTerraceOrbitFrame,
  computeTerraceTopViewFrame,
  inferLevelFromFootY,
  resolveTerraceMinimapTeleport,
  shouldShowOrbitHiddenObject,
  supportsMultiLevel,
} from '../src/ui/levelState';
import { computeDefaultOrbitFrame, computeTopViewFrame, computeViewCaption } from '../src/ui/viewControlsMath';
import { mountViewerShell } from '../src/ui/viewerTemplate';

const root = resolve(import.meta.dirname, '..');
const bgsanApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const bgsanCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;
const jaipurApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/apartment.json'), 'utf8'),
) as ApartmentData;
const jaipurCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/config.json'), 'utf8'),
) as LayoutConfig;
const campusCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan/config.json'), 'utf8'),
) as LayoutConfig;

describe('GF / Terrace multi-level switcher & Terrace minimap (Feature B4)', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('identifies multi-level terrace support only on layouts with walkable terrace stairs/mumty', () => {
    expect(supportsMultiLevel(jaipurApt)).toBe(true);
    expect(supportsMultiLevel(bgsanApt)).toBe(false);
    expect(supportsMultiLevel(undefined)).toBe(false);
  });

  it('infers active floor level from walker foot elevation across porch, ground, stairs, and terrace', () => {
    const f2f = jaipurCfg.building.floorToFloorM; // 3.3528 m (11'-0")
    expect(inferLevelFromFootY(-0.3048, f2f)).toBe('ground'); // Porch (-1'-0")
    expect(inferLevelFromFootY(0, f2f)).toBe('ground'); // Ground Floor (0'-0")
    expect(inferLevelFromFootY(1.2, f2f)).toBe('ground'); // Lower stair flight
    expect(inferLevelFromFootY(2.24, f2f)).toBe('terrace'); // Upper landing / flight into Mumty
    expect(inferLevelFromFootY(f2f, f2f)).toBe('terrace'); // Roof Terrace slab
  });

  it('selectively reveals terrace slab, parapets, and mumty in Orbit Terrace view while keeping GF false ceilings hidden', () => {
    const names = [
      'shell:slab-above',
      'shell:parapet',
      'shell:rooftop:MUMTY',
      'interiors:false-ceiling:LIV',
    ];

    // Walk mode shows everything regardless of level
    for (const name of names) {
      expect(shouldShowOrbitHiddenObject(name, 'walk', 'ground')).toBe(true);
      expect(shouldShowOrbitHiddenObject(name, 'walk', 'terrace')).toBe(true);
    }

    // Orbit + Ground Floor cutaway hides all roof/ceiling/parapet objects
    for (const name of names) {
      expect(shouldShowOrbitHiddenObject(name, 'orbit', 'ground')).toBe(false);
    }

    // Orbit + Terrace shows terrace slab, parapets, and mumty, while keeping GF interior false ceilings hidden
    expect(shouldShowOrbitHiddenObject('shell:slab-above', 'orbit', 'terrace')).toBe(true);
    expect(shouldShowOrbitHiddenObject('shell:parapet', 'orbit', 'terrace')).toBe(true);
    expect(shouldShowOrbitHiddenObject('shell:rooftop:MUMTY', 'orbit', 'terrace')).toBe(true);
    expect(shouldShowOrbitHiddenObject('interiors:false-ceiling:LIV', 'orbit', 'terrace')).toBe(false);
  });

  it('elevates Terrace Orbit and Terrace Top Plan camera frames by floorToFloorM', () => {
    const f2f = jaipurCfg.building.floorToFloorM;
    const baseOrbit = computeDefaultOrbitFrame(jaipurApt.outline);
    const terraceOrbit = computeTerraceOrbitFrame(jaipurApt.outline, f2f);

    expect(terraceOrbit.target[0]).toBeCloseTo(baseOrbit.target[0], 5);
    expect(terraceOrbit.target[2]).toBeCloseTo(baseOrbit.target[2], 5);
    expect(terraceOrbit.target[1]).toBeCloseTo(f2f + 0.65, 5);
    expect(terraceOrbit.position[1]).toBeCloseTo(baseOrbit.position[1] + f2f, 5);

    const baseTop = computeTopViewFrame(jaipurApt.outline);
    const terraceTop = computeTerraceTopViewFrame(jaipurApt.outline, f2f);
    expect(terraceTop.target[1]).toBeCloseTo(f2f, 5);
    expect(terraceTop.position[1]).toBeCloseTo(baseTop.position[1] + f2f, 5);
  });

  it('validates and collision-resolves Terrace minimap teleports while rejecting OTS cutouts, outside points, and single-level units', () => {
    const f2f = jaipurCfg.building.floorToFloorM;
    const parapetColliders: Collider[] = [
      { id: 'parapet:PR-S', x0: 7.7724, x1: 7.9248, z0: 0.1524, z1: 13.8684, yMin: f2f, yMax: f2f + 1.0 },
      { id: 'mumty-solid', x0: 1.3, x1: 3.4, z0: 10.5, z1: 13.4, yMin: f2f, yMax: f2f + 2.5 },
    ];

    // Open terrace deck -> valid teleport at terrace elevation
    const valid = resolveTerraceMinimapTeleport(4.5, 6.0, jaipurApt, jaipurCfg.building, parapetColliders);
    expect(valid).not.toBeNull();
    expect(valid!.x).toBeCloseTo(4.5, 3);
    expect(valid!.z).toBeCloseTo(6.0, 3);
    expect(valid!.footY).toBeCloseTo(f2f, 4);

    // Near south parapet -> nudged inward by playerRadiusM (0.20 m) while staying on terrace
    const nudged = resolveTerraceMinimapTeleport(7.72, 6.0, jaipurApt, jaipurCfg.building, parapetColliders);
    expect(nudged).not.toBeNull();
    expect(nudged!.x).toBeLessThanOrEqual(7.7724 - jaipurCfg.building.playerRadiusM + 1e-4);
    expect(nudged!.footY).toBeCloseTo(f2f, 4);

    // Inside Rear SE OTS cutout (x: 6.32..7.70, z: 0.23..1.33) -> rejected
    expect(resolveTerraceMinimapTeleport(7.0, 0.8, jaipurApt, jaipurCfg.building, parapetColliders)).toBeNull();

    // Outside building outline -> rejected
    expect(resolveTerraceMinimapTeleport(-1.0, 5.0, jaipurApt, jaipurCfg.building, parapetColliders)).toBeNull();

    // Deep inside an enclosed solid rooftop volume (deflection > 0.65 m) -> rejected
    expect(resolveTerraceMinimapTeleport(2.35, 11.95, jaipurApt, jaipurCfg.building, parapetColliders)).toBeNull();

    // Single-level apartment without walkable terrace -> returns null
    expect(resolveTerraceMinimapTeleport(5.0, 5.0, bgsanApt, bgsanCfg.building, [])).toBeNull();
  });

  it('produces level-aware view captions for Terrace walk, 3D terrace view, and Terrace plan', () => {
    expect(computeViewCaption('walk', false, false, 'terrace')).toBe('Terrace');
    expect(computeViewCaption('orbit', false, false, 'terrace')).toBe('Terrace view');
    expect(computeViewCaption('orbit', true, false, 'terrace')).toBe('Terrace plan');
    expect(computeViewCaption('orbit', false, false, 'ground')).toBe('3D cutaway');
    expect(computeViewCaption('orbit', true, false, 'ground')).toBe('Top view');
  });

  it('renders #vc-level-switch GF/Terrace buttons on unit shells and omits them on campus shells', () => {
    const unitDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = unitDoc;
    mountViewerShell(jaipurCfg, '../');
    expect(unitDoc.body.innerHTML).toContain('id="vc-level-switch"');
    expect(unitDoc.body.innerHTML).toContain('data-level-btn="ground"');
    expect(unitDoc.body.innerHTML).toContain('data-level-btn="terrace"');

    const campusDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = campusDoc;
    mountViewerShell(campusCfg, '../');
    expect(campusDoc.body.innerHTML).not.toContain('id="vc-level-switch"');
  });
});
