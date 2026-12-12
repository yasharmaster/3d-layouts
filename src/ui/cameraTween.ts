/**
 * Pure (Three.js-free) camera tween & quaternion slerp math with WCAG `prefers-reduced-motion` support.
 * Used by both `WalkLayer` (Dollhouse ↔ Walk swoops, room jumps, compass snaps, zoom steps)
 * and `CampusOrbitLayer` (campus zone chips, 31 amenity fly-tos, top-plan transitions).
 */

export const DEFAULT_SWOOP_DURATION_MS = 820;
export const DEFAULT_ORBIT_FLY_DURATION_MS = 760;
export const DEFAULT_COMPASS_SNAP_DURATION_MS = 420;
export const DEFAULT_ZOOM_STEP_DURATION_MS = 220;

export type Vec3Tuple = [number, number, number];
export type QuatTuple = [number, number, number, number];

/** Cubic ease-in-out curve (`[0, 1] -> [0, 1]`) for natural acceleration and gentle deceleration. */
export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Check system `prefers-reduced-motion: reduce` accessibility preference safely. */
export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

/** Linearly interpolate two 3D vectors with an optional parabolic vertical arc (`sin(π·u) * arcLiftM`). */
export function lerpVec3WithArc(a: Vec3Tuple, b: Vec3Tuple, u: number, arcLiftM = 0): Vec3Tuple {
  const lift = arcLiftM !== 0 ? Math.sin(Math.PI * Math.max(0, Math.min(1, u))) * arcLiftM : 0;
  return [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u + lift,
    a[2] + (b[2] - a[2]) * u,
  ];
}

/** Spherical linear interpolation (shortest-arc slerp) between two unit quaternions `[x, y, z, w]`. */
export function slerpQuat(a: QuatTuple, b: QuatTuple, u: number): QuatTuple {
  const t = Math.max(0, Math.min(1, u));
  let bx = b[0],
    by = b[1],
    bz = b[2],
    bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;

  // Ensure shortest rotational path
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  if (dot > 0.9995) {
    const rx = a[0] + (bx - a[0]) * t;
    const ry = a[1] + (by - a[1]) * t;
    const rz = a[2] + (bz - a[2]) * t;
    const rw = a[3] + (bw - a[3]) * t;
    const len = Math.hypot(rx, ry, rz, rw) || 1;
    return [rx / len, ry / len, rz / len, rw / len];
  }

  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)));
  const theta = theta0 * t;
  const sinTheta = Math.sin(theta);
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0;
  const s1 = sinTheta / sinTheta0;

  return [
    s0 * a[0] + s1 * bx,
    s0 * a[1] + s1 * by,
    s0 * a[2] + s1 * bz,
    s0 * a[3] + s1 * bw,
  ];
}

/** Compute a subtle vertical parabolic lift (m) for cross-campus or cross-house camera flights. */
export function computeFlightArcLift(fromPos: Vec3Tuple, toPos: Vec3Tuple, maxLiftM = 26): number {
  const horiz = Math.hypot(toPos[0] - fromPos[0], toPos[2] - fromPos[2]);
  if (horiz < 12) return 0;
  return Math.min(maxLiftM, horiz * 0.11);
}

export interface OrbitTweenSpec {
  kind: 'orbit';
  durationMs: number;
  fromPos: Vec3Tuple;
  toPos: Vec3Tuple;
  fromTarget: Vec3Tuple;
  toTarget: Vec3Tuple;
  fromFov: number;
  toFov: number;
  arcLiftM?: number;
}

export interface WalkTweenSpec {
  kind: 'walk';
  durationMs: number;
  fromPos: Vec3Tuple;
  toPos: Vec3Tuple;
  fromQuat: QuatTuple;
  toQuat: QuatTuple;
  fromFov: number;
  toFov: number;
  arcLiftM?: number;
  /** Optional ceiling Y threshold below which `hideInOrbit` ceilings should re-appear during a Dollhouse → Walk swoop. */
  revealCeilingsBelowY?: number;
}

export type CameraTweenSpec = OrbitTweenSpec | WalkTweenSpec;

export interface OrbitTweenSample {
  kind: 'orbit';
  progress: number;
  eased: number;
  done: boolean;
  position: Vec3Tuple;
  target: Vec3Tuple;
  fov: number;
}

export interface WalkTweenSample {
  kind: 'walk';
  progress: number;
  eased: number;
  done: boolean;
  position: Vec3Tuple;
  quaternion: QuatTuple;
  fov: number;
  shouldShowCeilings: boolean;
}

export type CameraTweenSample = OrbitTweenSample | WalkTweenSample;

/** Stateful lightweight controller advancing a single active `CameraTweenSpec` via frame `dt` seconds. */
export class CameraTweenRunner {
  private spec: CameraTweenSpec | null = null;
  private elapsedMs = 0;

  start(spec: CameraTweenSpec, reducedMotion = prefersReducedMotion()): CameraTweenSample | null {
    if (reducedMotion || spec.durationMs <= 0) {
      this.spec = null;
      this.elapsedMs = 0;
      return this.evaluate(spec, 1);
    }
    this.spec = spec;
    this.elapsedMs = 0;
    return null;
  }

  isActive(): boolean {
    return this.spec !== null;
  }

  getActiveSpec(): CameraTweenSpec | null {
    return this.spec;
  }

  cancel(): void {
    this.spec = null;
    this.elapsedMs = 0;
  }

  step(dtSeconds: number): CameraTweenSample | null {
    if (!this.spec) return null;
    this.elapsedMs += Math.max(0, dtSeconds) * 1000;
    const rawProgress = Math.min(1, this.elapsedMs / Math.max(1, this.spec.durationMs));
    const sample = this.evaluate(this.spec, rawProgress);
    if (sample.done) {
      this.spec = null;
      this.elapsedMs = 0;
    }
    return sample;
  }

  private evaluate(spec: CameraTweenSpec, progress: number): CameraTweenSample {
    const p = Math.max(0, Math.min(1, progress));
    const u = easeInOutCubic(p);
    const done = p >= 1;
    const fov = spec.fromFov + (spec.toFov - spec.fromFov) * u;

    if (spec.kind === 'orbit') {
      return {
        kind: 'orbit',
        progress: p,
        eased: u,
        done,
        position: done ? [...spec.toPos] : lerpVec3WithArc(spec.fromPos, spec.toPos, u, spec.arcLiftM ?? 0),
        target: done ? [...spec.toTarget] : lerpVec3WithArc(spec.fromTarget, spec.toTarget, u, 0),
        fov,
      };
    }

    const position: Vec3Tuple = done
      ? [...spec.toPos]
      : lerpVec3WithArc(spec.fromPos, spec.toPos, u, spec.arcLiftM ?? 0);
    const shouldShowCeilings =
      done ||
      p >= 0.8 ||
      (spec.revealCeilingsBelowY !== undefined ? position[1] <= spec.revealCeilingsBelowY : true);

    return {
      kind: 'walk',
      progress: p,
      eased: u,
      done,
      position,
      quaternion: done ? [...spec.toQuat] : slerpQuat(spec.fromQuat, spec.toQuat, u),
      fov,
      shouldShowCeilings,
    };
  }
}
