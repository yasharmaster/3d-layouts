import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { ApartmentData } from '../src/core/types';
import { rectArea } from '../src/core/types';
import { finishedFloorLevel, UNIT_FFL_M, CEILING_HEIGHT_M } from '../src/config/levels';
import { FLOOR_TO_FLOOR_M, GROUND_FLOOR_HEIGHT_M, FLOOR_NUMBER, SLAB_THICKNESS_M } from '../src/config/building';

const data: ApartmentData = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/apartment.json', 'utf8'));

describe('apartment geometry vs Schedule C', () => {
  it('has all 15 spaces of the drawing', () => {
    expect(data.rooms).toHaveLength(15);
  });

  for (const r of data.rooms) {
    it(`${r.name} (${r.nominal.join(' x ')}) is within ±10 mm of the written size`, () => {
      expect(Math.abs(r.x1 - r.x0 - r.nominal[0])).toBeLessThanOrEqual(0.0105);
      expect(Math.abs(r.z1 - r.z0 - r.nominal[1])).toBeLessThanOrEqual(0.0105);
    });
  }

  it('indoor net area matches the written dimensions within 0.5 %', () => {
    const rooms = data.rooms.filter((r) => r.type !== 'balcony');
    const measured = rooms.reduce((s, r) => s + rectArea(r), 0);
    const nominal = rooms.reduce((s, r) => s + r.nominal[0] * r.nominal[1], 0);
    expect(nominal).toBeCloseTo(94.574, 3);
    expect(Math.abs(measured - nominal) / nominal).toBeLessThan(0.005);
  });

  it('carpet area (102.73 m²) lies between net room area and room + wall + residual floor area', () => {
    const rooms = data.rooms.filter((r) => r.type !== 'balcony').reduce((s, r) => s + rectArea(r), 0);
    const walls = data.walls.reduce((s, w) => s + rectArea(w), 0);
    expect(data.schedule.carpetM2).toBeGreaterThan(rooms);
    expect(data.schedule.carpetM2).toBeLessThan(rooms + walls);
  });

  it('walls do not overlap each other', () => {
    const W = data.walls;
    for (let i = 0; i < W.length; i++)
      for (let j = i + 1; j < W.length; j++) {
        const a = W[i],
          b = W[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
        expect(ox > 0.002 && oz > 0.002, `${a.id} overlaps ${b.id}`).toBe(false);
      }
  });

  it('every opening sits in a gap of the wall line (no wall inside an opening)', () => {
    for (const o of data.openings) {
      for (const w of data.walls) {
        const ox = Math.min(o.x1, w.x1) - Math.max(o.x0, w.x0);
        const oz = Math.min(o.z1, w.z1) - Math.max(o.z0, w.z0);
        expect(ox > 0.002 && oz > 0.002, `${o.id} intersects ${w.id}`).toBe(false);
      }
    }
  });

  it('main door is 1.05 m and internal doors 0.8–0.95 m wide', () => {
    const w = (id: string) => {
      const o = data.openings.find((x) => x.id === id)!;
      return Math.max(o.x1 - o.x0, o.z1 - o.z0);
    };
    expect(w('D-MAIN')).toBeCloseTo(1.05, 2);
    for (const id of ['D-BR1', 'D-BR2', 'D-MBR', 'D-T1', 'D-T2', 'D-T3']) {
      expect(w(id)).toBeGreaterThan(0.8);
      expect(w(id)).toBeLessThan(0.95);
    }
  });

  it('north arrow puts plan-up ~9° east of true north', () => {
    expect(data.source.planNorthArrowDeg).toBeGreaterThan(8);
    expect(data.source.planNorthArrowDeg).toBeLessThan(10);
  });
});

describe('building levels', () => {
  it('derives levels from the constants', () => {
    expect(finishedFloorLevel(0)).toBe(0);
    expect(finishedFloorLevel(1)).toBe(GROUND_FLOOR_HEIGHT_M);
    expect(UNIT_FFL_M).toBeCloseTo(GROUND_FLOOR_HEIGHT_M + (FLOOR_NUMBER - 1) * FLOOR_TO_FLOOR_M, 9);
    expect(CEILING_HEIGHT_M).toBeCloseTo(FLOOR_TO_FLOOR_M - SLAB_THICKNESS_M, 9);
  });
  it('gives 48.00 m for floor 16 at 3.00 m and 50.25 m at 3.15 m', () => {
    expect(finishedFloorLevel(16, 3.0, 3.0)).toBeCloseTo(48.0, 9);
    expect(finishedFloorLevel(16, 3.15, 3.0)).toBeCloseTo(50.25, 9);
  });
});
