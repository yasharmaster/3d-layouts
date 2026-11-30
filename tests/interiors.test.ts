import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { CatalogItem, InteriorDesign, PlacedItem } from '../src/interiors/types';
import { cctToHex, checkClearances, itemFootprint, snapPosition } from '../src/interiors/placement';
import { parseImportedDesign } from '../src/interiors/storage';

const root = resolve(import.meta.dirname, '..');
const apt = JSON.parse(readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8')) as ApartmentData;
const catalog = JSON.parse(readFileSync(resolve(root, 'public/shared/interiors/catalog.json'), 'utf8')) as CatalogItem[];
const catMap = new Map(catalog.map((c) => [c.id, c]));

const loadPreset = (file: string) =>
  JSON.parse(readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/interiors/designs', file), 'utf8')) as InteriorDesign;

describe('Interior catalog & shipped presets (Phase 6)', () => {
  it('loads valid catalog entries with positive dimensions', () => {
    expect(catalog.length).toBeGreaterThanOrEqual(20);
    for (const c of catalog) {
      expect(c.size[0]).toBeGreaterThan(0);
      expect(c.size[1]).toBeGreaterThan(0);
      expect(c.size[2]).toBeGreaterThan(0);
    }
  });

  it('keeps Bare shell empty with lights off', () => {
    const bare = loadPreset('bare-shell.json');
    expect(bare.items).toHaveLength(0);
    expect(bare.lighting.enabled).toBe(false);
    expect(checkClearances(bare.items, catMap, apt)).toHaveLength(0);
  });

  it('has zero fit or clearance warnings in Schedule C starter layout', () => {
    const sch = loadPreset('schedule-c.json');
    expect(sch.items.length).toBeGreaterThanOrEqual(30);
    for (const it of sch.items) expect(catMap.has(it.catalogId)).toBe(true);
    expect(checkClearances(sch.items, catMap, apt)).toEqual([]);
  });

  it('has zero fit or clearance warnings in Option A — Warm Minimal', () => {
    const wm = loadPreset('warm-minimal.json');
    expect(wm.items.length).toBeGreaterThanOrEqual(20);
    for (const it of wm.items) expect(catMap.has(it.catalogId)).toBe(true);
    expect(checkClearances(wm.items, catMap, apt)).toEqual([]);
  });
});

describe('Placement, snapping, and clearance rules (Phase 6)', () => {
  it('computes rotated AABB footprints accurately', () => {
    const fp0 = itemFootprint({ x: 5, z: 9, width: 2.0, depth: 1.0, rotationDeg: 0 });
    expect(fp0.x1 - fp0.x0).toBeCloseTo(2.0, 6);
    expect(fp0.z1 - fp0.z0).toBeCloseTo(1.0, 6);

    const fp90 = itemFootprint({ x: 5, z: 9, width: 2.0, depth: 1.0, rotationDeg: 90 });
    expect(fp90.x1 - fp90.x0).toBeCloseTo(1.0, 6);
    expect(fp90.z1 - fp90.z0).toBeCloseTo(2.0, 6);
  });

  it('snaps to 5 cm grid and pulls flush to nearby wall faces', () => {
    const free = snapPosition(5.83, 9.42, 1.0, 0.6, 0, apt.walls);
    expect(free.snappedToWall).toBe(false);
    expect(free.x).toBeCloseTo(5.85, 3);
    expect(free.z).toBeCloseTo(9.4, 3);

    // Living north wall face is at z = 7.836; placing a 0.90 m deep sofa near z = 8.34 snaps flush!
    const nearWall = snapPosition(6.2, 8.35, 2.15, 0.9, 0, apt.walls);
    expect(nearWall.snappedToWall).toBe(true);
    expect(nearWall.z - 0.45).toBeCloseTo(7.836 + 0.012, 2);
  });

  it('detects wall overlap, item collision, door-swing block, and < 600 mm bedside clearance', () => {
    // 1. Shoe rack pushed into Main door swing (D-MAIN x1=1.063, z=10.037..11.088)
    const blockedDoor: PlacedItem = {
      uid: 'bad-shoe',
      catalogId: 'shoe-rack',
      label: 'Test Shoe Rack',
      x: 1.4,
      z: 10.55,
      rotationDeg: 0,
      width: 0.8,
      depth: 0.35,
      height: 0.95,
      color: '#a88660',
    };
    const wDoor = checkClearances([blockedDoor], catMap, apt);
    expect(wDoor.some((w) => w.code === 'door-swing')).toBe(true);

    // 2. Bed pushed 0.30 m from north wall in MBR (z0 = 0.768) → < 0.60 m warning
    const tightBed: PlacedItem = {
      uid: 'tight-bed',
      catalogId: 'bed-king',
      label: 'Tight Bed',
      x: 8.66,
      z: 1.98, // north edge at 1.065 → 297 mm from wall z=0.768
      rotationDeg: 90,
      width: 1.83,
      depth: 2.03,
      height: 1.05,
      color: '#ddd',
    };
    const wBed = checkClearances([tightBed], catMap, apt);
    expect(wBed.some((w) => w.code === 'bed-clearance')).toBe(true);

    // 3. Wall-mounted TV above TV unit must NOT trigger item-overlap (different Y)
    const tvUnit: PlacedItem = {
      uid: 'u1',
      catalogId: 'tv-unit',
      x: 6.15,
      z: 10.96,
      rotationDeg: 180,
      width: 2.2,
      depth: 0.42,
      height: 0.48,
      color: '#999',
    };
    const tv65: PlacedItem = {
      uid: 'tv1',
      catalogId: 'tv-65',
      x: 6.15,
      z: 11.14,
      y: 1.0,
      rotationDeg: 180,
      width: 1.44,
      depth: 0.06,
      height: 0.81,
      color: '#111',
    };
    expect(checkClearances([tvUnit, tv65], catMap, apt)).toHaveLength(0);

    // 4. Two overlapping sofas DO trigger item-overlap
    const sofaA: PlacedItem = {
      uid: 's1',
      catalogId: 'sofa-3',
      x: 6.0,
      z: 9.0,
      rotationDeg: 0,
      width: 2.0,
      depth: 0.9,
      height: 0.84,
      color: '#bbb',
    };
    const sofaB: PlacedItem = { ...sofaA, uid: 's2', x: 6.4, z: 9.1 };
    expect(checkClearances([sofaA, sofaB], catMap, apt).some((w) => w.code === 'item-overlap')).toBe(true);
  });

  it('converts Kelvin CCT to warmer hex at 2700K than 6000K and validates imported design JSON', () => {
    const warm = cctToHex(2700);
    const cool = cctToHex(6000);
    const warmBlue = warm & 0xff;
    const coolBlue = cool & 0xff;
    expect(coolBlue).toBeGreaterThan(warmBlue);

    const parsed = parseImportedDesign(
      JSON.stringify({
        name: 'My Option B',
        items: [{ catalogId: 'sofa-3', x: 6.0, z: 9.0, rotationDeg: 0, width: 2.1, depth: 0.9, height: 0.84, color: '#ccc' }],
      }),
    );
    expect(parsed.name).toBe('My Option B');
    expect(parsed.items).toHaveLength(1);
    expect(() => parseImportedDesign('{"name":"bad"}')).toThrow();
  });
});
