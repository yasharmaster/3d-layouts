import type { ApartmentData } from '../core/types';
import type { Collider } from '../core/Layer';
import type { LayoutBuildingConfig } from '../config/layoutConfig';
import { pointInPolygon, resolveCircle } from '../geometry/collision';
import { HEAD_CLEARANCE_M, STEP_CLEARANCE_M, hasWalkableTerrace, isInsideRoofCutout } from '../geometry/walkElevation';
import { computeDefaultOrbitFrame, computeTopViewFrame, type OrbitFrame } from './viewControlsMath';

export type ActiveLevel = 'ground' | 'terrace';

/** True when a layout includes an accessible multi-level Roof Terrace & staircase/mumty. */
export function supportsMultiLevel(data?: ApartmentData): boolean {
  return Boolean(data && hasWalkableTerrace(data));
}

/** Infer whether the walker is currently on the Ground/Stair base (`ground`) or Upper Landing/Terrace (`terrace`). */
export function inferLevelFromFootY(footY: number, floorToFloorM: number): ActiveLevel {
  return footY >= floorToFloorM * 0.62 ? 'terrace' : 'ground';
}

/**
 * Determine whether an object registered in `world.hideInOrbit` should be visible for `(mode, level)`.
 * - In `walk` mode: all ceilings, parapets, false ceilings, and rooftop structures are visible.
 * - In `orbit` + `ground`: all `hideInOrbit` objects are hidden to expose the Ground Floor dollhouse cutaway.
 * - In `orbit` + `terrace`: structural roof slab (`shell:slab-above`), terrace parapets (`shell:parapet`),
 *   and rooftop mumties (`shell:rooftop:*`) remain visible, while Ground Floor interior false ceilings stay hidden.
 */
export function shouldShowOrbitHiddenObject(objectName: string, mode: 'walk' | 'orbit', level: ActiveLevel): boolean {
  if (mode === 'walk') return true;
  if (level === 'ground') return false;
  return (
    objectName === 'shell:slab-above' ||
    objectName === 'shell:parapet' ||
    objectName.startsWith('shell:rooftop:')
  );
}

/** Compute an elevated 3/4 Orbit camera frame focused on the Roof Terrace, Mumty, and OTS cutouts. */
export function computeTerraceOrbitFrame(outline: [number, number][], floorToFloorM: number): OrbitFrame {
  const base = computeDefaultOrbitFrame(outline);
  return {
    target: [base.target[0], floorToFloorM + 0.65, base.target[2]],
    position: [base.position[0], base.position[1] + floorToFloorM, base.position[2]],
  };
}

/** Compute an elevated 70°-reference Top Plan camera frame focused on the Roof Terrace slab. */
export function computeTerraceTopViewFrame(outline: [number, number][], floorToFloorM: number): OrbitFrame {
  const base = computeTopViewFrame(outline);
  return {
    target: [base.target[0], floorToFloorM, base.target[2]],
    position: [base.position[0], base.position[1] + floorToFloorM, base.position[2]],
  };
}

/** Validate and collision-resolve a 2D Terrace Minimap click/tap at `(rawX, rawZ)` onto the Roof Terrace. */
export function resolveTerraceMinimapTeleport(
  rawX: number,
  rawZ: number,
  data: ApartmentData,
  building: LayoutBuildingConfig,
  colliders: Collider[],
): { x: number; z: number; footY: number } | null {
  if (!supportsMultiLevel(data)) return null;
  if (!pointInPolygon(rawX, rawZ, data.outline)) return null;
  if (isInsideRoofCutout(rawX, rawZ, data)) return null;

  const terraceY = building.floorToFloorM;
  const bandFootY = terraceY + STEP_CLEARANCE_M;
  const bandHeadY = terraceY + building.eyeHeightM + HEAD_CLEARANCE_M;
  const [x, z] = resolveCircle(rawX, rawZ, building.playerRadiusM, colliders, bandFootY, bandHeadY);
  if (!pointInPolygon(x, z, data.outline)) return null;
  if (isInsideRoofCutout(x, z, data)) return null;
  // Reject clicks deep inside the enclosed Mumty wall box if deflected excessively
  if (Math.hypot(x - rawX, z - rawZ) > 0.65) return null;

  return { x, z, footY: terraceY };
}
