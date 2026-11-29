import { describe, expect, it } from 'vitest';
import { rayHitsBox, isSunlit } from '../src/sun/sunHours';
import { resolveCircle, pointInPolygon } from '../src/geometry/collision';

describe('ray casting', () => {
  const box = { min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] };
  it('hits a box in front and misses one behind', () => {
    expect(rayHitsBox([-1, 0.5, 0.5], [1, 0, 0], box)).toBe(true);
    expect(rayHitsBox([2, 0.5, 0.5], [1, 0, 0], box)).toBe(false);
    expect(rayHitsBox([-1, 1.5, 0.5], [1, 0, 0], box)).toBe(false);
  });
  it('slab above blocks unless the ray leaves the footprint first', () => {
    const slab = { y: 2.85, polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] as [number, number][] };
    const up45 = [Math.SQRT1_2, Math.SQRT1_2, 0] as [number, number, number];
    expect(isSunlit([5, 0, 5], up45, [], [slab])).toBe(false); // reaches y=2.85 at x=7.85 – under slab
    expect(isSunlit([8, 0, 5], up45, [], [slab])).toBe(true); // reaches y=2.85 at x=10.85 – outside
    expect(isSunlit([8, 0, 5], [0, -1, 0], [], [slab])).toBe(false); // sun below horizon
  });
});

describe('collision', () => {
  const walls = [{ id: 'w', x0: 0, x1: 0.16, z0: -5, z1: 5, yMin: 0, yMax: 2.85 }];
  it('keeps the player body out of a wall', () => {
    const [x] = resolveCircle(0.25, 0, 0.2, walls);
    expect(x).toBeCloseTo(0.36, 9);
  });
  it('ignores low kerbs and high lintels', () => {
    const low = [{ id: 'k', x0: 0, x1: 0.16, z0: -5, z1: 5, yMin: 0, yMax: 0.15 }];
    const high = [{ id: 'l', x0: 0, x1: 0.16, z0: -5, z1: 5, yMin: 2.1, yMax: 2.85 }];
    expect(resolveCircle(0.1, 0, 0.2, low)[0]).toBe(0.1);
    expect(resolveCircle(0.1, 0, 0.2, high)[0]).toBe(0.1);
  });
  it('point in polygon', () => {
    const sq: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    expect(pointInPolygon(0.5, 0.5, sq)).toBe(true);
    expect(pointInPolygon(1.5, 0.5, sq)).toBe(false);
  });
});
