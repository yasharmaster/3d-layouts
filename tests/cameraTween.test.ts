import { afterEach, describe, expect, it } from 'vitest';
import {
  CameraTweenRunner,
  computeFlightArcLift,
  easeInOutCubic,
  lerpVec3WithArc,
  prefersReducedMotion,
  slerpQuat,
  type QuatTuple,
} from '../src/ui/cameraTween';

describe('Smooth camera swoop transitions & reduced-motion safety (cameraTween)', () => {
  const origWindow = globalThis.window;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
  });

  it('evaluates easeInOutCubic monotonically from 0 -> 0.5 -> 1', () => {
    expect(easeInOutCubic(-0.2)).toBe(0);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(1.5)).toBe(1);
    expect(easeInOutCubic(0.25)).toBeLessThan(0.25);
    expect(easeInOutCubic(0.75)).toBeGreaterThan(0.75);
  });

  it('adds gentle parabolic arc lift at midpoint while landing exactly on start and end coordinates', () => {
    const a: [number, number, number] = [0, 10, 0];
    const b: [number, number, number] = [100, 20, 0];
    const lift = computeFlightArcLift(a, b, 24);
    expect(lift).toBeGreaterThan(8);
    expect(lift).toBeLessThanOrEqual(24);

    expect(lerpVec3WithArc(a, b, 0, lift)).toEqual(a);
    expect(lerpVec3WithArc(a, b, 1, lift)).toEqual(b);
    const mid = lerpVec3WithArc(a, b, 0.5, lift);
    expect(mid[0]).toBeCloseTo(50, 5);
    expect(mid[1]).toBeCloseTo(15 + lift, 5);
  });

  it('slerps unit quaternions along the shortest rotational arc even across antipodal sign flips', () => {
    const q0: QuatTuple = [0, 0, 0, 1];
    // 90° yaw stored with negated quaternion components (-q represents identical 3D rotation to +q)
    const s = Math.SQRT1_2;
    const q90Neg: QuatTuple = [0, -s, 0, -s];

    const half = slerpQuat(q0, q90Neg, 0.5);
    const norm = Math.hypot(...half);
    expect(norm).toBeCloseTo(1, 5);
    // Midpoint should be 45° yaw (sin(22.5°) ≈ 0.3827, cos(22.5°) ≈ 0.9239)
    expect(Math.abs(half[1])).toBeCloseTo(Math.sin(Math.PI / 8), 3);
    expect(Math.abs(half[3])).toBeCloseTo(Math.cos(Math.PI / 8), 3);
  });

  it('swoops Dollhouse -> Walk cleanly and delays ceiling reveal until descending below ceiling threshold', () => {
    const runner = new CameraTweenRunner();
    const immediate = runner.start(
      {
        kind: 'walk',
        durationMs: 800,
        fromPos: [14, 16, 18],
        toPos: [4, 1.6, 8],
        fromQuat: [0, 0, 0, 1],
        toQuat: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
        fromFov: 70,
        toFov: 70,
        revealCeilingsBelowY: 2.75,
      },
      false,
    );
    expect(immediate).toBeNull();
    expect(runner.isActive()).toBe(true);

    // At 200 ms (25%), camera is still high above roof -> ceilings remain hidden
    const s1 = runner.step(0.2)!;
    expect(s1.kind).toBe('walk');
    if (s1.kind === 'walk') {
      expect(s1.done).toBe(false);
      expect(s1.position[1]).toBeGreaterThan(10);
      expect(s1.shouldShowCeilings).toBe(false);
    }

    // At 800 ms (100%), camera lands cleanly at target eye height with ceilings revealed
    const sEnd = runner.step(0.65)!;
    expect(sEnd.kind).toBe('walk');
    if (sEnd.kind === 'walk') {
      expect(sEnd.done).toBe(true);
      expect(sEnd.position).toEqual([4, 1.6, 8]);
      expect(sEnd.shouldShowCeilings).toBe(true);
    }
    expect(runner.isActive()).toBe(false);
  });

  it('honours WCAG prefers-reduced-motion by returning the final destination pose immediately', () => {
    Object.defineProperty(globalThis, 'window', {
      value: { matchMedia: (q: string) => ({ matches: q === '(prefers-reduced-motion: reduce)' }) },
      configurable: true,
      writable: true,
    });
    expect(prefersReducedMotion()).toBe(true);

    const runner = new CameraTweenRunner();
    const instant = runner.start({
      kind: 'orbit',
      durationMs: 800,
      fromPos: [0, 20, 20],
      toPos: [10, 40, 10],
      fromTarget: [0, 0, 0],
      toTarget: [10, 0, 10],
      fromFov: 70,
      toFov: 70,
    });
    expect(instant).not.toBeNull();
    expect(instant?.done).toBe(true);
    if (instant?.kind === 'orbit') {
      expect(instant.position).toEqual([10, 40, 10]);
      expect(instant.target).toEqual([10, 0, 10]);
    }
    expect(runner.isActive()).toBe(false);
  });
});
