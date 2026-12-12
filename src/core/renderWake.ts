export const DEFAULT_WAKE_HOLD_MS = 750;
export const MOTION_SETTLE_HOLD_MS = 450;
const MATRIX_EPSILON = 1e-6;

/** True if any element across two 16-float matrices differs by more than `eps`. */
export function matricesDiffer(a: ArrayLike<number>, b: ArrayLike<number>, eps = MATRIX_EPSILON): boolean {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (Math.abs(a[i] - b[i]) > eps) return true;
  }
  return a.length !== b.length;
}

/**
 * Demand-driven WebGL render scheduler with automatic camera-damping settle detection.
 * Keeps rendering at full frame rate during user input, camera inertia, solar playback, or door swings,
 * then sleeps at 0% GPU once the scene has remained completely stationary past the settle window.
 */
export class RenderWakeTracker {
  private awakeUntilMs: number;
  private lastWorld = new Float64Array(16);
  private lastProj = new Float64Array(16);
  private hasSnapshot = false;
  private sleeping = false;

  constructor(initialNowMs = 0, initialHoldMs = 1400) {
    this.awakeUntilMs = initialNowMs + initialHoldMs;
  }

  /** Wake the render loop for at least `holdMs` from `nowMs`. */
  wake(nowMs: number, holdMs = DEFAULT_WAKE_HOLD_MS): void {
    this.awakeUntilMs = Math.max(this.awakeUntilMs, nowMs + Math.max(16, holdMs));
    this.sleeping = false;
  }

  isSleeping(): boolean {
    return this.sleeping;
  }

  /**
   * Decide whether the current animation frame should update & render WebGL.
   * Automatically extends the wake window whenever camera world/projection matrices are still moving
   * (e.g. OrbitControls damping tail) or any layer reports `continuousActive`.
   */
  shouldRenderFrame(opts: {
    nowMs: number;
    cameraWorldElements: ArrayLike<number>;
    cameraProjectionElements: ArrayLike<number>;
    continuousActive: boolean;
  }): boolean {
    const { nowMs, cameraWorldElements, cameraProjectionElements, continuousActive } = opts;

    if (!this.hasSnapshot) {
      this.copyMatrices(cameraWorldElements, cameraProjectionElements);
      this.hasSnapshot = true;
      this.wake(nowMs, DEFAULT_WAKE_HOLD_MS);
      return true;
    }

    const cameraMoved =
      matricesDiffer(cameraWorldElements, this.lastWorld) ||
      matricesDiffer(cameraProjectionElements, this.lastProj);

    if (cameraMoved) {
      this.copyMatrices(cameraWorldElements, cameraProjectionElements);
      this.wake(nowMs, MOTION_SETTLE_HOLD_MS);
      return true;
    }

    if (continuousActive) {
      this.wake(nowMs, MOTION_SETTLE_HOLD_MS);
      return true;
    }

    if (nowMs <= this.awakeUntilMs) {
      this.sleeping = false;
      return true;
    }

    this.sleeping = true;
    return false;
  }

  private copyMatrices(world: ArrayLike<number>, proj: ArrayLike<number>): void {
    for (let i = 0; i < 16; i++) {
      this.lastWorld[i] = world[i] ?? 0;
      this.lastProj[i] = proj[i] ?? 0;
    }
  }
}
