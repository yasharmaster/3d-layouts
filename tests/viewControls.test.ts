import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import {
  clampOrbitDistance,
  computeCompassSnap,
  computeDefaultOrbitFrame,
  computeTopViewFrame,
  computeViewCaption,
  formatRailClock,
} from '../src/ui/viewControlsMath';

const root = resolve(import.meta.dirname, '..');
const bgsanApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const jaipurApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/apartment.json'), 'utf8'),
) as ApartmentData;

describe('3D Orbit cutaway framing & View Controls math (Phase 3)', () => {
  it('frames both Brigade Sanctuary and Jaipur layouts from an elevated 3/4 cutaway angle', () => {
    for (const apt of [bgsanApt, jaipurApt]) {
      const frame = computeDefaultOrbitFrame(apt.outline);
      expect(frame.position[1]).toBeGreaterThan(10);
      expect(frame.position[0]).toBeGreaterThan(frame.target[0]);
      expect(frame.position[2]).toBeGreaterThan(frame.target[2]);
      expect(frame.target[1]).toBeCloseTo(0.9, 2);

      const top = computeTopViewFrame(apt.outline);
      expect(top.position[1]).toBeGreaterThanOrEqual(16);
      expect(top.position[0]).toBeCloseTo(top.target[0], 5);
      expect(Math.abs(top.position[2] - top.target[2])).toBeLessThan(0.05);
    }
  });

  it('snaps Compass to True North first and toggles to Plan-Up when already aligned North', () => {
    // Facing East (90° true) on a layout with planUp = 8.871° -> snaps to True North (-8.871° = 351.129° plan heading)
    const snapNorth = computeCompassSnap(90, 8.871);
    expect(snapNorth.label).toBe('True North');
    expect(snapNorth.targetPlanHeadingDeg).toBeCloseTo(351.129, 2);

    // Already within 6° of True North -> toggles back to Plan-Up (0° plan heading)
    const snapPlan = computeCompassSnap(2, 8.871);
    expect(snapPlan.label).toBe('Plan-Up');
    expect(snapPlan.targetPlanHeadingDeg).toBe(0);

    // Jaipur has planUp = 90° (due East) -> True North is 270° plan heading
    const jaipurNorth = computeCompassSnap(180, 90);
    expect(jaipurNorth.label).toBe('True North');
    expect(jaipurNorth.targetPlanHeadingDeg).toBeCloseTo(270, 5);
  });

  it('clamps Orbit zoom distances within safe floor and ceiling limits', () => {
    expect(clampOrbitDistance(20, 0.78)).toBeCloseTo(15.6, 5);
    expect(clampOrbitDistance(4, 0.5, 3.5, 450)).toBe(3.5);
    expect(clampOrbitDistance(400, 1.5, 3.5, 450)).toBe(450);
  });

  it('produces clean view captions and compact 24h rail clock labels', () => {
    expect(computeViewCaption('orbit', false)).toBe('3D cutaway');
    expect(computeViewCaption('orbit', false, true)).toBe('Campus view');
    expect(computeViewCaption('orbit', true)).toBe('Top view');
    expect(computeViewCaption('walk', false)).toBe('Inside');
    expect(formatRailClock(9 * 60)).toBe('09:00');
    expect(formatRailClock(17 * 60 + 45)).toBe('17:45');
    expect(formatRailClock(-30)).toBe('23:30');
  });
});
