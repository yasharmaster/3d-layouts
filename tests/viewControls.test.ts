import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import {
  DEFAULT_ORBIT_FOV_DEG,
  TOP_PLAN_FOV_DEG,
  clampOrbitDistance,
  computeCompassSnap,
  computeDefaultOrbitFrame,
  computeTelephotoTopFrame,
  computeTopViewFrame,
  computeViewCaption,
  dollyZoomScale,
  effectivePerspectiveDistance,
  formatRailClock,
  isOverheadTopPose,
  rescaleCameraOffsetForFov,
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

  it('computes zero-parallax telephoto dolly-zoom Top Plan frames with invariant viewport framing and cutaway distance', () => {
    for (const apt of [bgsanApt, jaipurApt]) {
      const baseTop = computeTopViewFrame(apt.outline);
      const tele = computeTelephotoTopFrame(baseTop);
      expect(tele.fov).toBe(TOP_PLAN_FOV_DEG);
      expect(tele.frame.target).toEqual(baseTop.target);

      // Pinhole framing invariant: height * tan(fov / 2) is identical before and after dolly-zoom
      const baseExtent = (baseTop.position[1] - baseTop.target[1]) * Math.tan((DEFAULT_ORBIT_FOV_DEG * Math.PI) / 360);
      const teleExtent = (tele.frame.position[1] - tele.frame.target[1]) * Math.tan((tele.fov * Math.PI) / 360);
      expect(teleExtent).toBeCloseTo(baseExtent, 6);

      // Effective perspective distance matches the base 70° height (< 48 m so unit cutaway stays open!)
      const rawDist = Math.hypot(
        tele.frame.position[0] - tele.frame.target[0],
        tele.frame.position[1] - tele.frame.target[1],
        tele.frame.position[2] - tele.frame.target[2],
      );
      const effDist = effectivePerspectiveDistance(rawDist, tele.fov);
      expect(effDist).toBeCloseTo(baseTop.position[1] - baseTop.target[1], 4);
      expect(effDist).toBeLessThan(48);

      // Round-tripping back to 70° (for URL share export or exiting Top view on 3D tilt) restores exact base position
      const roundTrip = rescaleCameraOffsetForFov(tele.frame.position, tele.frame.target, tele.fov, DEFAULT_ORBIT_FOV_DEG);
      expect(roundTrip[0]).toBeCloseTo(baseTop.position[0], 5);
      expect(roundTrip[1]).toBeCloseTo(baseTop.position[1], 5);
      expect(roundTrip[2]).toBeCloseTo(baseTop.position[2], 5);

      // Overhead detection distinguishes pure pan/zoom Top Plan from oblique 3D cutaway
      expect(isOverheadTopPose(tele.frame.position, tele.frame.target)).toBe(true);
      const oblique = computeDefaultOrbitFrame(apt.outline);
      expect(isOverheadTopPose(oblique.position, oblique.target)).toBe(false);
    }
    expect(dollyZoomScale(70, 12)).toBeGreaterThan(6.5);
  });
});
