/**
 * Pure (three.js-free) vertical elevation and elevation-aware walking step solver.
 * Handles ground-floor rooms (with dropped porches), multi-flight stairs & landings,
 * and walkable roof terraces (excluding OTS/stairwell roof cutouts).
 */
import type { ApartmentData, StairFlight } from '../core/types';
import type { Collider } from '../core/Layer';
import type { LayoutBuildingConfig } from '../config/layoutConfig';
import { pointInPolygon, resolveCircle } from './collision';

/** Maximum vertical step up the walker can transition to in a single move (m). */
export const MAX_STEP_UP_M = 0.45;
/** Maximum vertical step down allowed without treating it as an unsafe drop (m). */
export const MAX_STEP_DOWN_M = 0.55;
/** Obstacles at or below footY + STEP_CLEARANCE_M are stepped over (stairs, low kerbs). */
export const STEP_CLEARANCE_M = 0.4;
/** Extra vertical headroom above eyeHeightM when testing overhead obstacles (m). */
export const HEAD_CLEARANCE_M = 0.15;
/** Seam tolerance (m) for smooth transitions between adjacent flights, landings, and slabs. */
const SURFACE_EPS_M = 0.02;

/** True when this layout has an accessible rooftop terrace (mumty or terrace parapet). */
export function hasWalkableTerrace(data: ApartmentData): boolean {
  return Boolean(data.rooftopStructures?.length || (data.roofParapetHeightM && data.roofParapetHeightM > 0));
}

/** Ground-floor finished elevation at (x, z) (m above unit FFL). */
export function groundFloorYAt(x: number, z: number, data: ApartmentData): number {
  let matched = false;
  let best = -Infinity;
  for (const r of data.rooms) {
    if (x >= r.x0 - 1e-4 && x <= r.x1 + 1e-4 && z >= r.z0 - 1e-4 && z <= r.z1 + 1e-4) {
      matched = true;
      const y = r.floorOffsetM ?? 0;
      if (y > best) best = y;
    }
  }
  return matched ? best : 0;
}

/** Interpolated elevation on a stair flight or landing at (x, z), or null if outside its plan footprint. */
export function stairElevationAt(x: number, z: number, fl: StairFlight): number | null {
  if (
    x < fl.x0 - SURFACE_EPS_M ||
    x > fl.x1 + SURFACE_EPS_M ||
    z < fl.z0 - SURFACE_EPS_M ||
    z > fl.z1 + SURFACE_EPS_M
  ) {
    return null;
  }
  if (fl.direction === 'landing' || fl.steps <= 0) {
    return fl.y0;
  }
  let t: number;
  if (fl.direction === '+x') {
    t = (x - fl.x0) / Math.max(1e-6, fl.x1 - fl.x0);
  } else if (fl.direction === '-x') {
    t = (fl.x1 - x) / Math.max(1e-6, fl.x1 - fl.x0);
  } else if (fl.direction === '+z') {
    t = (z - fl.z0) / Math.max(1e-6, fl.z1 - fl.z0);
  } else {
    t = (fl.z1 - z) / Math.max(1e-6, fl.z1 - fl.z0);
  }
  const clamped = Math.max(0, Math.min(1, t));
  return fl.y0 + clamped * (fl.y1 - fl.y0);
}

/** True when (x, z) sits strictly inside a roof slab cutout (OTS / stairwell opening). */
export function isInsideRoofCutout(x: number, z: number, data: ApartmentData): boolean {
  if (!data.roofCutouts?.length) return false;
  for (const cut of data.roofCutouts) {
    if (
      x > cut.x0 + SURFACE_EPS_M &&
      x < cut.x1 - SURFACE_EPS_M &&
      z > cut.z0 + SURFACE_EPS_M &&
      z < cut.z1 - SURFACE_EPS_M
    ) {
      return true;
    }
  }
  return false;
}

/** All walkable surface elevations (m above FFL) existing at plan coordinate (x, z). */
export function walkableSurfaceYsAt(
  x: number,
  z: number,
  data: ApartmentData,
  building: LayoutBuildingConfig,
): number[] {
  const ys: number[] = [];

  // 1. Stair flights & landings
  if (data.stairs?.length) {
    for (const fl of data.stairs) {
      const sy = stairElevationAt(x, z, fl);
      if (sy !== null) ys.push(sy);
    }
  }

  // 2. Ground-floor rooms (or indoor FFL for wall-thickness doorway thresholds inside outline)
  let matchedRoom = false;
  for (const r of data.rooms) {
    if (x >= r.x0 - 1e-4 && x <= r.x1 + 1e-4 && z >= r.z0 - 1e-4 && z <= r.z1 + 1e-4) {
      matchedRoom = true;
      ys.push(r.floorOffsetM ?? 0);
    }
  }
  const insideOutline = pointInPolygon(x, z, data.outline);
  if (!matchedRoom && insideOutline) {
    ys.push(0);
  }

  // 3. Roof terrace slab (when layout has terrace access and point is not over a roof cutout)
  if (hasWalkableTerrace(data) && insideOutline && !isInsideRoofCutout(x, z, data)) {
    ys.push(building.floorToFloorM);
  }

  return ys;
}

/**
 * Pick the reachable walkable surface elevation at (x, z) from currentFootY.
 * Returns null when no surface lies within [-MAX_STEP_DOWN_M, +MAX_STEP_UP_M] (e.g. a stair edge drop or OTS opening).
 */
export function resolveWalkElevation(
  x: number,
  z: number,
  currentFootY: number,
  data: ApartmentData,
  building: LayoutBuildingConfig,
): number | null {
  const candidates = walkableSurfaceYsAt(x, z, data, building);
  let best: number | null = null;
  for (const y of candidates) {
    if (y <= currentFootY + MAX_STEP_UP_M && y >= currentFootY - MAX_STEP_DOWN_M) {
      if (best === null || y > best) best = y;
    }
  }
  return best;
}

export interface WalkStepResult {
  x: number;
  z: number;
  footY: number;
}

/**
 * Resolve one walking move from (prevX, prevZ, prevFootY) towards (rawX, rawZ):
 * - Elevation-aware 3D circle collision against colliders overlapping [prevFootY + STEP_CLEARANCE_M, prevFootY + eyeHeight + HEAD_CLEARANCE_M]
 * - Keeps player within data.outline
 * - Smoothly climbs/descends reachable surfaces and slides cleanly along unsafe vertical drops
 */
export function stepWalkPosition(
  prevX: number,
  prevZ: number,
  prevFootY: number,
  rawX: number,
  rawZ: number,
  data: ApartmentData,
  building: LayoutBuildingConfig,
  colliders: Collider[],
): WalkStepResult {
  const bandFootY = prevFootY + STEP_CLEARANCE_M;
  const bandHeadY = prevFootY + building.eyeHeightM + HEAD_CLEARANCE_M;

  const tryMove = (cx: number, cz: number): WalkStepResult | null => {
    const [rx, rz] = resolveCircle(cx, cz, building.playerRadiusM, colliders, bandFootY, bandHeadY);
    if (!pointInPolygon(rx, rz, data.outline)) return null;
    const nextY = resolveWalkElevation(rx, rz, prevFootY, data, building);
    if (nextY === null) return null;
    return { x: rx, z: rz, footY: nextY };
  };

  return (
    tryMove(rawX, rawZ) ??
    tryMove(prevX, rawZ) ??
    tryMove(rawX, prevZ) ?? {
      x: prevX,
      z: prevZ,
      footY: prevFootY,
    }
  );
}
