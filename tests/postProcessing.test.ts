import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData, CampusSiteData } from '../src/core/types';
import {
  GRAPHICS_QUALITY_STORAGE_KEY,
  computeAoClipBounds,
  loadStoredGraphicsQuality,
  recommendedGraphicsQuality,
  saveStoredGraphicsQuality,
  shouldEnableEveningBloom,
  shouldExcludeFromAmbientOcclusion,
} from '../src/core/postProcessing';

const root = resolve(import.meta.dirname, '..');
const e1625Apt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const campusSite = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan/site.json'), 'utf8'),
) as CampusSiteData;

describe('Realistic HD post-processing quality & GTAO filtering (Phase 1B)', () => {
  it('defaults to fast Balanced single-pass MSAA across devices (60+ FPS) and persists HD opt-in overrides', () => {
    expect(recommendedGraphicsQuality(false)).toBe('balanced');
    expect(recommendedGraphicsQuality(true)).toBe('balanced');

    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };

    expect(loadStoredGraphicsQuality(false, fakeStorage)).toBe('balanced');
    expect(loadStoredGraphicsQuality(true, fakeStorage)).toBe('balanced');

    saveStoredGraphicsQuality('hd', fakeStorage);
    expect(mem.get(GRAPHICS_QUALITY_STORAGE_KEY)).toBe('hd');
    expect(loadStoredGraphicsQuality(false, fakeStorage)).toBe('hd');
    expect(loadStoredGraphicsQuality(true, fakeStorage)).toBe('hd');

    saveStoredGraphicsQuality('balanced', fakeStorage);
    expect(loadStoredGraphicsQuality(false, fakeStorage)).toBe('balanced');
  });

  it('excludes transparent glazing, sprites, lines, sky domes, and flagged overlays from GTAO G-buffer', () => {
    // Opaque walls & furniture MUST participate in GTAO contact shadows
    const wallMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 2.85, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.92 }),
    );
    expect(shouldExcludeFromAmbientOcclusion(wallMesh)).toBe(false);

    // Multi-material slab (both opaque) MUST participate
    const slabMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 0.15, 2), [
      new THREE.MeshStandardMaterial({ color: 0xbdb8ae }),
      new THREE.MeshStandardMaterial({ color: 0xe5d9c9 }),
    ]);
    expect(shouldExcludeFromAmbientOcclusion(slabMesh)).toBe(false);

    // Transparent window / balcony glass MUST be excluded so windows don't become solid AO blockers
    const glassMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 1.2, 0.012),
      new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2, depthWrite: false }),
    );
    expect(shouldExcludeFromAmbientOcclusion(glassMesh)).toBe(true);

    // BackSide sky dome & explicit excludeFromAo objects MUST be excluded
    const skyLike = new THREE.Mesh(
      new THREE.BoxGeometry(100, 100, 100),
      new THREE.MeshBasicMaterial({ side: THREE.BackSide }),
    );
    expect(shouldExcludeFromAmbientOcclusion(skyLike)).toBe(true);

    const flagged = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
    flagged.userData.excludeFromAo = true;
    expect(shouldExcludeFromAmbientOcclusion(flagged)).toBe(true);

    // Room label sprites and editor clearance helper lines MUST be excluded
    const sprite = new THREE.Sprite();
    const line = new THREE.Line();
    expect(shouldExcludeFromAmbientOcclusion(sprite)).toBe(true);
    expect(shouldExcludeFromAmbientOcclusion(line)).toBe(true);
  });

  it('computes tight architectural AO clip boxes for unit interiors vs full campus', () => {
    const unitAo = computeAoClipBounds(e1625Apt.outline, 'unit', 2.85);
    expect(unitAo.radiusM).toBeCloseTo(0.38, 3);
    // Covers full E-1625 outline (~0..10 m in X, ~-0.6..15.2 m in Z) with local context margin,
    // while clipping far short of the 3500 m distant ground circle!
    expect(unitAo.min[0]).toBeLessThan(0);
    expect(unitAo.max[0]).toBeGreaterThan(9.866);
    expect(unitAo.max[0] - unitAo.min[0]).toBeLessThan(40);
    expect(unitAo.max[1]).toBeCloseTo(9.35, 3);

    const campusAo = computeAoClipBounds(campusSite.siteBoundary, 'campus', 2.85);
    expect(campusAo.radiusM).toBeGreaterThan(1.0);
    expect(campusAo.max[1]).toBeGreaterThanOrEqual(90);
    expect(campusAo.max[0] - campusAo.min[0]).toBeGreaterThan(200);
  });

  it('disables HDR bloom during daylight to prevent fuzzy sky glare and enables it strictly after sunset with lights on', () => {
    expect(shouldEnableEveningBloom(42, false)).toBe(false);
    expect(shouldEnableEveningBloom(42, true)).toBe(false);
    expect(shouldEnableEveningBloom(5, true)).toBe(false);
    expect(shouldEnableEveningBloom(-6, false)).toBe(false);
    expect(shouldEnableEveningBloom(-6, true)).toBe(true);
  });
});
