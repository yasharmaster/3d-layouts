import type { ApartmentData } from '../core/types';
import type { Collider } from '../core/Layer';
import type { LayoutBuildingConfig } from '../config/layoutConfig';
import { pointInPolygon, resolveCircle } from '../geometry/collision';
import {
  HEAD_CLEARANCE_M,
  STEP_CLEARANCE_M,
  isInsideRoofCutout,
  stairElevationAt,
  walkableSurfaceYsAt,
} from '../geometry/walkElevation';

export const MIN_TAP_WALK_DIST_M = 0.35;
export const MAX_TAP_WALK_DIST_M = 18.0;
export const DOUBLE_TAP_MAX_DELAY_MS = 340;
export const DOUBLE_TAP_MAX_DIST_PX = 26;

/** True when a raycasted mesh name belongs to an actual walkable floor, stair, or terrace slab surface. */
export function isWalkableSurfaceMeshName(name: string): boolean {
  if (!name) return false;
  return (
    name.startsWith('floor:') ||
    name === 'shell:floor-slab' ||
    name.startsWith('shell:floor-drop:') ||
    name === 'shell:stair' ||
    name === 'shell:slab-above' ||
    name === 'sun-hours-heatmap' ||
    name === 'plan-overlay'
  );
}

export interface WalkableHitCandidate {
  hitX: number;
  hitY: number;
  hitZ: number;
  normalY: number;
  meshName: string;
}

export interface ResolvedFloorTarget {
  x: number;
  z: number;
  footY: number;
  roomId?: string;
}

/**
 * Validate and collision-resolve a 3D raycast hit into a safe walkable floor target `(x, z, footY)`.
 * - Rejects non-horizontal surfaces (`normalY < 0.72`), furniture/wall tops, OTS voids, and out-of-bounds hits.
 * - In `walk` mode, enforces safe vertical reachability from `currentFootY` so tapping cannot teleport across floor slabs.
 * - In `orbit` mode (Dollhouse double-click/tap entry), accepts any walkable floor, porch, stair, or visible terrace level.
 */
export function resolveFloorTarget(opts: {
  hit: WalkableHitCandidate;
  mode: 'walk' | 'orbit';
  currentX?: number;
  currentZ?: number;
  currentFootY?: number;
  data: ApartmentData;
  building: LayoutBuildingConfig;
  colliders: Collider[];
}): ResolvedFloorTarget | null {
  const { hit, mode, data, building, colliders } = opts;

  if (!isWalkableSurfaceMeshName(hit.meshName)) return null;
  if (hit.normalY < 0.72) return null;

  // Match the raycasted Y against a real walkable surface elevation at (hitX, hitZ)
  const candidateYs = walkableSurfaceYsAt(hit.hitX, hit.hitZ, data, building);
  if (candidateYs.length === 0) return null;

  let matchedY: number | null = null;
  let bestDiff = Infinity;
  for (const cy of candidateYs) {
    const diff = Math.abs(cy - hit.hitY);
    if (diff <= 0.42 && diff < bestDiff) {
      bestDiff = diff;
      matchedY = cy;
    }
  }
  if (matchedY === null) return null;

  // In walk mode, prevent teleporting through ceilings onto an isolated upper floor slab
  if (mode === 'walk' && opts.currentFootY !== undefined) {
    const dy = Math.abs(matchedY - opts.currentFootY);
    const onStair = Boolean(data.stairs?.some((fl) => stairElevationAt(hit.hitX, hit.hitZ, fl) !== null));
    const maxAllowedDy = onStair ? 1.85 : 0.65;
    if (dy > maxAllowedDy) return null;

    if (opts.currentX !== undefined && opts.currentZ !== undefined) {
      const horiz = Math.hypot(hit.hitX - opts.currentX, hit.hitZ - opts.currentZ);
      if (horiz < MIN_TAP_WALK_DIST_M || horiz > MAX_TAP_WALK_DIST_M) return null;
    }
  }

  // Push away from walls, railings, shafts, and placed furniture at the target elevation band
  const bandFootY = matchedY + STEP_CLEARANCE_M;
  const bandHeadY = matchedY + building.eyeHeightM + HEAD_CLEARANCE_M;
  const [rx, rz] = resolveCircle(hit.hitX, hit.hitZ, building.playerRadiusM, colliders, bandFootY, bandHeadY);

  // Reject hits buried deep inside solid furniture/wall footprints (> 0.42 m deflection)
  if (Math.hypot(rx - hit.hitX, rz - hit.hitZ) > 0.42) return null;
  if (!pointInPolygon(rx, rz, data.outline)) return null;

  // If landing on the roof terrace level, ensure the resolved circle centre is not inside an OTS cutout
  if (matchedY > building.floorToFloorM - 0.5 && isInsideRoofCutout(rx, rz, data)) {
    return null;
  }

  // Re-evaluate exact surface Y at the collision-resolved (rx, rz)
  const resolvedYs = walkableSurfaceYsAt(rx, rz, data, building);
  let finalFootY = matchedY;
  let finalDiff = Infinity;
  for (const ry of resolvedYs) {
    const diff = Math.abs(ry - matchedY);
    if (diff <= 0.45 && diff < finalDiff) {
      finalDiff = diff;
      finalFootY = ry;
    }
  }

  const room =
    finalFootY < building.floorToFloorM - 0.5
      ? data.rooms.find((r) => rx >= r.x0 && rx <= r.x1 && rz >= r.z0 && rz <= r.z1)
      : undefined;

  return {
    x: rx,
    z: rz,
    footY: finalFootY,
    roomId: room?.id,
  };
}

/** Compute an intuitive plan heading (deg, 0 = -z, 90 = +x) when swooping from Orbit camera into a room point. */
export function computeOrbitEntryHeadingDeg(
  camPos: [number, number, number],
  targetX: number,
  targetZ: number,
  fallbackHeadingDeg: number,
): number {
  const dx = targetX - camPos[0];
  const dz = targetZ - camPos[2];
  // When entering from a straight-overhead Top view, horizontal vector is tiny -> use layout fallback heading
  if (Math.hypot(dx, dz) < 0.75) {
    return ((fallbackHeadingDeg % 360) + 360) % 360;
  }
  const deg = (Math.atan2(dx, -dz) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

/** Pure double-tap detector for coarse touch devices where native `dblclick` may be suppressed. */
export class DoubleTapDetector {
  private lastTimeMs: number | null = null;
  private lastX = 0;
  private lastY = 0;

  registerTap(x: number, y: number, nowMs: number): boolean {
    if (
      this.lastTimeMs !== null &&
      nowMs - this.lastTimeMs <= DOUBLE_TAP_MAX_DELAY_MS &&
      Math.hypot(x - this.lastX, y - this.lastY) <= DOUBLE_TAP_MAX_DIST_PX
    ) {
      this.lastTimeMs = null;
      return true;
    }
    this.lastTimeMs = nowMs;
    this.lastX = x;
    this.lastY = y;
    return false;
  }

  reset(): void {
    this.lastTimeMs = null;
  }
}
