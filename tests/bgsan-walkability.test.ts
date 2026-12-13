import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { ceilingHeightM } from '../src/config/layoutConfig';
import type { CatalogItem, InteriorDesign } from '../src/interiors/types';
import { buildShellBoxes } from '../src/geometry/shell';
import { resolveCircle, pointInPolygon } from '../src/geometry/collision';
import { stepWalkPosition } from '../src/geometry/walkElevation';
import type { Collider } from '../src/core/Layer';
import { checkClearances, itemColliderRects, itemFootprint, rectsOverlap } from '../src/interiors/placement';
import { ceilingSurfaceYAt } from '../src/interiors/finishes';

const root = resolve(import.meta.dirname, '..');
const apt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const config = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;
const catalog = JSON.parse(
  readFileSync(resolve(root, 'public/shared/interiors/catalog.json'), 'utf8'),
) as CatalogItem[];
const catMap = new Map(catalog.map((c) => [c.id, c]));

const PRESET_FILES = ['bare-shell.json', 'schedule-c.json', 'warm-minimal.json'] as const;

function loadPreset(file: string): InteriorDesign {
  return JSON.parse(
    readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/interiors/designs', file), 'utf8'),
  ) as InteriorDesign;
}

function buildAllColliders(design: InteriorDesign): Collider[] {
  const shellBoxes = buildShellBoxes(apt, config.building);
  const colliders: Collider[] = [];
  for (const bx of shellBoxes) {
    if (bx.collide) {
      colliders.push({
        id: bx.id,
        x0: bx.min[0],
        x1: bx.max[0],
        z0: bx.min[2],
        z1: bx.max[2],
        yMin: bx.min[1],
        yMax: bx.max[1],
      });
    }
  }
  for (const item of design.items) {
    const cat = catMap.get(item.catalogId);
    const y0 = item.y ?? cat?.elevationM ?? 0;
    if (cat?.wallMounted || cat?.walkThrough || y0 >= 0.9) continue;
    const rects = itemColliderRects(item, cat?.model);
    rects.forEach((fp, idx) => {
      colliders.push({
        id: rects.length === 1 ? `interior:${item.uid}` : `interior:${item.uid}:${idx}`,
        x0: fp.x0,
        x1: fp.x1,
        z0: fp.z0,
        z1: fp.z1,
        yMin: y0,
        yMax: y0 + item.height,
      });
    });
  }
  return colliders;
}

function isWalkable(x: number, z: number, radius: number, colliders: Collider[]): boolean {
  if (!pointInPolygon(x, z, apt.outline)) return false;
  const [rx, rz] = resolveCircle(x, z, radius, colliders);
  return Math.hypot(rx - x, rz - z) < 1e-4;
}

interface WalkGridResult {
  minX: number;
  minZ: number;
  step: number;
  nx: number;
  nz: number;
  free: Uint8Array;
  visited: Uint8Array;
  roomStats: { id: string; name: string; freeCells: number; reachCells: number }[];
}

function floodFillWalkability(colliders: Collider[], radius: number, step = 0.05): WalkGridResult {
  const minX = -0.2;
  const maxX = 10.1;
  const minZ = -0.8;
  const maxZ = 15.4;
  const nx = Math.ceil((maxX - minX) / step);
  const nz = Math.ceil((maxZ - minZ) / step);
  const free = new Uint8Array(nx * nz);

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * step;
    for (let ix = 0; ix < nx; ix++) {
      const x = minX + ix * step;
      if (isWalkable(x, z, radius, colliders)) free[iz * nx + ix] = 1;
    }
  }

  // Start flood-fill from a free point inside Living / Hall (LIV)
  const liv = apt.rooms.find((r) => r.id === 'LIV')!;
  let startIdx = -1;
  for (let iz = 0; iz < nz && startIdx === -1; iz++) {
    const z = minZ + iz * step;
    if (z < liv.z0 || z > liv.z1) continue;
    for (let ix = 0; ix < nx && startIdx === -1; ix++) {
      const x = minX + ix * step;
      if (x < liv.x0 || x > liv.x1) continue;
      if (free[iz * nx + ix]) startIdx = iz * nx + ix;
    }
  }

  const visited = new Uint8Array(nx * nz);
  const q: number[] = [];
  if (startIdx !== -1) {
    visited[startIdx] = 1;
    q.push(startIdx);
  }
  let head = 0;
  const dirs = [-1, 1, -nx, nx];
  while (head < q.length) {
    const cur = q[head++];
    const cx = cur % nx;
    const cz = (cur / nx) | 0;
    for (const d of dirs) {
      const nxt = cur + d;
      if (nxt < 0 || nxt >= nx * nz) continue;
      const nxx = nxt % nx;
      const nzz = (nxt / nx) | 0;
      if (Math.abs(nxx - cx) + Math.abs(nzz - cz) !== 1) continue;
      if (free[nxt] && !visited[nxt]) {
        visited[nxt] = 1;
        q.push(nxt);
      }
    }
  }

  const roomStats = apt.rooms.map((r) => {
    let freeCells = 0;
    let reachCells = 0;
    for (let iz = 0; iz < nz; iz++) {
      const z = minZ + iz * step;
      if (z < r.z0 + 0.05 || z > r.z1 - 0.05) continue;
      for (let ix = 0; ix < nx; ix++) {
        const x = minX + ix * step;
        if (x < r.x0 + 0.05 || x > r.x1 - 0.05) continue;
        if (free[iz * nx + ix]) freeCells++;
        if (visited[iz * nx + ix]) reachCells++;
      }
    }
    return { id: r.id, name: r.name, freeCells, reachCells };
  });

  return { minX, minZ, step, nx, nz, free, visited, roomStats };
}

describe('E-1625 walkability, clearances & finishes audit', () => {
  const ceilH = ceilingHeightM(config.building);
  const roomById = new Map(apt.rooms.map((r) => [r.id, r]));

  for (const file of PRESET_FILES) {
    describe(`preset: ${file}`, () => {
      const design = loadPreset(file);
      const colliders = buildAllColliders(design);

      it('passes checkClearances with zero errors and zero warnings', () => {
        expect(checkClearances(design.items, catMap, apt)).toEqual([]);
      });

      it('allows unobstructed walking from Living/Hall to EVERY room (r = 0.20 m, 0.22 m, 0.25 m)', () => {
        for (const radius of [config.building.playerRadiusM, 0.22, 0.25]) {
          const grid = floodFillWalkability(colliders, radius, 0.05);
          for (const stat of grid.roomStats) {
            expect(
              stat.reachCells,
              `${file} (r=${radius}m): room ${stat.id} (${stat.name}) is unreachable from Living/Hall`,
            ).toBeGreaterThan(0);

            // Ensure no significant walkable zone inside any room is sealed off (e.g. north side of bed or balcony railing)
            const reachRatio = stat.reachCells / stat.freeCells;
            expect(
              reachRatio,
              `${file} (r=${radius}m): room ${stat.id} has disconnected walkable area (${stat.reachCells}/${stat.freeCells})`,
            ).toBeGreaterThanOrEqual(0.95);
          }
        }
      });

      it('keeps start room center and all featured viewpoints unobstructed and reachable', () => {
        const radius = config.building.playerRadiusM;
        const grid = floodFillWalkability(colliders, radius, 0.05);
        const startRoom = roomById.get(config.startRoomId!)!;
        const sx = (startRoom.x0 + startRoom.x1) / 2;
        const sz = (startRoom.z0 + startRoom.z1) / 2;
        expect(isWalkable(sx, sz, radius, colliders)).toBe(true);

        for (const vp of config.featuredViewpoints ?? []) {
          expect(
            isWalkable(vp.x, vp.z, radius, colliders),
            `${file}: featured viewpoint "${vp.name}" (${vp.x}, ${vp.z}) collides with furniture/shell`,
          ).toBe(true);
          const ix = Math.round((vp.x - grid.minX) / grid.step);
          const iz = Math.round((vp.z - grid.minZ) / grid.step);
          expect(
            grid.visited[iz * grid.nx + ix],
            `${file}: featured viewpoint "${vp.name}" is disconnected from Living/Hall`,
          ).toBe(1);
        }
      });

      it('places every item within its room ceiling height with no chair/wall or chair/furniture clipping', () => {
        for (const it of design.items) {
          const cat = catMap.get(it.catalogId);
          expect(cat, `unknown catalogId ${it.catalogId}`).toBeDefined();

          const fp = itemFootprint(it);
          const y0 = it.y ?? cat?.elevationM ?? 0;
          const y1 = y0 + it.height;
          if (!cat?.wallMounted && y0 < 0.9) {
            expect(
              apt.walls.some((w) => rectsOverlap(fp, w, 0.02)) ||
                apt.shafts.some((s) => rectsOverlap(fp, s, 0.02)) ||
                apt.rails.some((r) => rectsOverlap(fp, r, 0.02)),
              `${it.uid} overlaps structural obstacle`,
            ).toBe(false);
          }
          const room = apt.rooms.find(
            (r) => it.x >= r.x0 && it.x <= r.x1 && it.z >= r.z0 && it.z <= r.z1,
          );
          expect(room, `${it.uid} center is outside all rooms`).toBeDefined();

          const fcDrop = room ? (design.finishes[room.id]?.falseCeiling?.dropM ?? 0) : 0;
          expect(
            y1,
            `${it.uid} top (${y1.toFixed(2)} m) exceeds ceiling/false-ceiling height (${(ceilH - fcDrop).toFixed(2)} m)`,
          ).toBeLessThanOrEqual(ceilH - fcDrop);

          // Check tucked dining chairs do not clip walls or other furniture
          if (cat?.model === 'dining-table') {
            const rad = (it.rotationDeg * Math.PI) / 180;
            const c = Math.abs(Math.cos(rad));
            const s = Math.abs(Math.sin(rad));
            const hx = (it.width * c + (it.depth + 0.72) * s) / 2;
            const hz = (it.width * s + (it.depth + 0.72) * c) / 2;
            const chairFp = { x0: it.x - hx, x1: it.x + hx, z0: it.z - hz, z1: it.z + hz };
            expect(apt.walls.some((w) => rectsOverlap(chairFp, w, 0.01))).toBe(false);
          }

          // Check tucked desk chair does not clip walls or other floor items
          if (cat?.model === 'desk') {
            const rotRad = -(it.rotationDeg * Math.PI) / 180;
            const fx = Math.sin(rotRad);
            const fz = Math.cos(rotRad);
            const cx = it.x + fx * (it.depth / 2 + 0.18);
            const cz = it.z + fz * (it.depth / 2 + 0.18);
            const chairFp = { x0: cx - 0.22, x1: cx + 0.22, z0: cz - 0.22, z1: cz + 0.22 };
            expect(apt.walls.some((w) => rectsOverlap(chairFp, w, 0.01))).toBe(false);
            for (const other of design.items) {
              if (other.uid === it.uid) continue;
              const oCat = catMap.get(other.catalogId);
              if (oCat?.wallMounted || oCat?.walkThrough || (other.y ?? oCat?.elevationM ?? 0) >= 0.9) continue;
              expect(
                rectsOverlap(chairFp, itemFootprint(other), 0.01),
                `${it.uid} desk chair clips ${other.uid}`,
              ).toBe(false);
            }
          }
        }
      });

      it('references only valid room IDs in finishes and places all light fixtures inside their rooms', () => {
        for (const rid of Object.keys(design.finishes)) {
          expect(roomById.has(rid), `${file}: unknown finish roomId "${rid}"`).toBe(true);
        }
        for (const fx of design.lighting.fixtures) {
          const room = roomById.get(fx.roomId);
          expect(room, `${file}: fixture ${fx.uid} has unknown roomId "${fx.roomId}"`).toBeDefined();
          expect(fx.x).toBeGreaterThanOrEqual(room!.x0);
          expect(fx.x).toBeLessThanOrEqual(room!.x1);
          expect(fx.z).toBeGreaterThanOrEqual(room!.z0);
          expect(fx.z).toBeLessThanOrEqual(room!.z1);
        }
      });
    });
  }

  it('keeps Living room center unobstructed and allows direct stepWalkPosition traversal to Kitchen and Master Bedroom in Option A — Warm Minimal', () => {
    const wm = loadPreset('warm-minimal.json');
    const colliders = buildAllColliders(wm);
    const liv = roomById.get('LIV')!;
    const cx = (liv.x0 + liv.x1) / 2;
    const cz = (liv.z0 + liv.z1) / 2;
    expect(isWalkable(cx, cz, config.building.playerRadiusM, colliders)).toBe(true);
    expect(isWalkable(cx, cz, 0.25, colliders)).toBe(true);

    // Simulate walking in 5 cm steps from Living center → west around sofa → Passage → Kitchen & Master Bedroom
    const walkWaypoints = (waypoints: [number, number][]) => {
      let [x, z] = waypoints[0];
      let footY = 0;
      for (let i = 1; i < waypoints.length; i++) {
        const [tx, tz] = waypoints[i];
        const dist = Math.hypot(tx - x, tz - z);
        const steps = Math.max(1, Math.ceil(dist / 0.05));
        for (let s = 1; s <= steps; s++) {
          const nx = x + ((tx - x) * s) / steps;
          const nz = z + ((tz - z) * s) / steps;
          const res = stepWalkPosition(x, z, footY, nx, nz, apt, config.building, colliders);
          x = res.x;
          z = res.z;
          footY = res.footY;
        }
      }
      return { x, z, footY };
    };

    const toKitchen = walkWaypoints([
      [cx, cz],
      [3.5, 9.2],
      [3.5, 6.4],
      [5.5, 6.4],
    ]);
    const kit = roomById.get('KIT')!;
    expect(toKitchen.x).toBeGreaterThanOrEqual(kit.x0);
    expect(toKitchen.x).toBeLessThanOrEqual(kit.x1);
    expect(toKitchen.z).toBeGreaterThanOrEqual(kit.z0);
    expect(toKitchen.z).toBeLessThanOrEqual(kit.z1);

    const toMbr = walkWaypoints([
      [cx, cz],
      [3.5, 9.2],
      [3.5, 4.5],
      [6.5, 4.5],
      [6.5, 3.0],
    ]);
    const mbr = roomById.get('MBR')!;
    expect(toMbr.x).toBeGreaterThanOrEqual(mbr.x0);
    expect(toMbr.x).toBeLessThanOrEqual(mbr.x1);
    expect(toMbr.z).toBeGreaterThanOrEqual(mbr.z0);
    expect(toMbr.z).toBeLessThanOrEqual(mbr.z1);
  });

  it('mounts ceiling fixtures flush against recessed center trays vs perimeter false-ceiling soffits', () => {
    const din = roomById.get('DIN')!;
    const wm = loadPreset('warm-minimal.json');
    const dinFin = wm.finishes.DIN;
    // Center of DIN is inside the recessed tray → full ceiling height (no floating pendant!)
    expect(ceilingSurfaceYAt(din, dinFin, 1.68, 7.98, ceilH)).toBeCloseTo(ceilH, 6);
    // Point near perimeter wall is under the dropped gypsum soffit → ceilH - dropM
    expect(ceilingSurfaceYAt(din, dinFin, din.x0 + 0.2, 7.98, ceilH)).toBeCloseTo(
      ceilH - dinFin.falseCeiling!.dropM,
      6,
    );
  });
});
