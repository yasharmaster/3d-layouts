import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import { ceilingHeightM, type LayoutConfig } from '../src/config/layoutConfig';
import {
  computeLightingEnvironmentParams,
  isCameraIndoors,
  stepAdaptiveValue,
} from '../src/core/lightingRealism';

const root = resolve(import.meta.dirname, '..');
const e1625Apt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const e1625Cfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;
const jaipurApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/apartment.json'), 'utf8'),
) as ApartmentData;

describe('Dynamic IBL environment & indoor auto-exposure (Phase 1A)', () => {
  const ceilH = ceilingHeightM(e1625Cfg.building);

  it('identifies covered indoor rooms vs open balconies, roof terraces, and OTS cutouts', () => {
    const liv = e1625Apt.rooms.find((r) => r.id === 'LIV')!;
    const foy = e1625Apt.rooms.find((r) => r.id === 'FOY')!;
    const bale = e1625Apt.rooms.find((r) => r.id === 'BALE')!;
    const baln = e1625Apt.rooms.find((r) => r.id === 'BALN')!;

    // Standing at 1.6 m eye height inside Living Room & Foyer = indoors
    expect(
      isCameraIndoors({ x: (liv.x0 + liv.x1) / 2, y: 1.6, z: (liv.z0 + liv.z1) / 2 }, e1625Apt, ceilH),
    ).toBe(true);
    expect(
      isCameraIndoors({ x: (foy.x0 + foy.x1) / 2, y: 1.6, z: (foy.z0 + foy.z1) / 2 }, e1625Apt, ceilH),
    ).toBe(true);

    // Standing out on East Balcony or North Balcony = semi-outdoor (false)
    expect(
      isCameraIndoors({ x: (bale.x0 + bale.x1) / 2, y: 1.6, z: (bale.z0 + bale.z1) / 2 }, e1625Apt, ceilH),
    ).toBe(false);
    expect(
      isCameraIndoors({ x: (baln.x0 + baln.x1) / 2, y: 1.6, z: (baln.z0 + baln.z1) / 2 }, e1625Apt, ceilH),
    ).toBe(false);

    // Standing on an open Roof Terrace above ceiling height = outdoor (false)
    expect(
      isCameraIndoors({ x: (liv.x0 + liv.x1) / 2, y: ceilH + 1.6, z: (liv.z0 + liv.z1) / 2 }, e1625Apt, ceilH),
    ).toBe(false);

    // Campus mode (no ApartmentData) or outside unit outline = outdoor (false)
    expect(isCameraIndoors({ x: 0, y: 1.6, z: 0 }, undefined, ceilH)).toBe(false);
    expect(isCameraIndoors({ x: -12, y: 1.6, z: -12 }, e1625Apt, ceilH)).toBe(false);

    // Open-to-sky OTS cutout on Jaipur layout = outdoor (false)
    if (jaipurApt.roofCutouts && jaipurApt.roofCutouts.length > 0) {
      const ots = jaipurApt.roofCutouts[0];
      expect(
        isCameraIndoors({ x: (ots.x0 + ots.x1) / 2, y: 1.6, z: (ots.z0 + ots.z1) / 2 }, jaipurApt, 3.2),
      ).toBe(false);
    }
  });

  it('boosts exposure for shaded indoor Walk views in daylight and resets cleanly on balconies/Orbit', () => {
    const orbitDay = computeLightingEnvironmentParams({
      sunElevationDeg: 42,
      sunPlanDirection: [0.7, 0.6, 0.3],
      viewMode: 'orbit',
      isIndoors: true,
      interiorLightsOn: false,
    });
    expect(orbitDay.outdoorExposure).toBeCloseTo(0.6, 5);
    expect(orbitDay.indoorExposureBoost).toBe(0);
    expect(orbitDay.targetExposure).toBeCloseTo(0.6, 5);
    expect(orbitDay.envVariant).toBe('day');
    expect(orbitDay.envIntensity).toBeCloseTo(0.45, 5);

    const walkIndoorsDay = computeLightingEnvironmentParams({
      sunElevationDeg: 42,
      sunPlanDirection: [0.7, 0.6, 0.3],
      viewMode: 'walk',
      isIndoors: true,
      interiorLightsOn: false,
    });
    expect(walkIndoorsDay.targetExposure).toBeGreaterThan(orbitDay.targetExposure + 0.02);
    expect(walkIndoorsDay.targetExposure).toBeLessThanOrEqual(0.65); // glare-free window & sky ceiling
    expect(walkIndoorsDay.skyMaxLum).toBeLessThan(orbitDay.skyMaxLum); // softer sky luminance indoors
    expect(walkIndoorsDay.indoorHemiBoost).toBeGreaterThan(0.15); // gentle ambient indoor fill
    expect(walkIndoorsDay.envIntensity).toBeLessThan(orbitDay.envIntensity);
    expect(walkIndoorsDay.envRotationY).toBeCloseTo(Math.atan2(0.7, 0.3), 6);

    const walkBalconyDay = computeLightingEnvironmentParams({
      sunElevationDeg: 42,
      sunPlanDirection: [0.7, 0.6, 0.3],
      viewMode: 'walk',
      isIndoors: false,
      interiorLightsOn: false,
    });
    expect(walkBalconyDay.targetExposure).toBeCloseTo(0.6, 5);
  });

  it('switches to warm evening IBL probe after sunset and lifts exposure when interior lights are on', () => {
    const nightUnlit = computeLightingEnvironmentParams({
      sunElevationDeg: -18,
      sunPlanDirection: [-0.5, -0.3, 0.2],
      viewMode: 'walk',
      isIndoors: true,
      interiorLightsOn: false,
    });
    const nightLit = computeLightingEnvironmentParams({
      sunElevationDeg: -18,
      sunPlanDirection: [-0.5, -0.3, 0.2],
      viewMode: 'walk',
      isIndoors: true,
      interiorLightsOn: true,
    });

    expect(nightUnlit.envVariant).toBe('evening');
    expect(nightLit.envVariant).toBe('evening');
    expect(nightLit.targetExposure).toBeGreaterThan(nightUnlit.targetExposure + 0.1);
    expect(nightLit.envIntensity).toBeGreaterThan(nightUnlit.envIntensity);
  });

  it('smoothly converges adaptive exposure boost and settles cleanly within ~1 second', () => {
    let val = 0;
    let settled = false;
    for (let i = 0; i < 90; i++) {
      const next = stepAdaptiveValue(val, 0.16, 1 / 60);
      val = next.value;
      settled = next.settled;
      if (settled) break;
    }
    expect(settled).toBe(true);
    expect(val).toBeCloseTo(0.16, 6);
  });
});
