/** Pure, DOM-free math & pointer state machine for dual-thumb mobile walk/look controls. */

export interface JoystickConfig {
  /** Maximum thumb displacement in CSS pixels (outer radius minus knob padding). */
  maxRadius: number;
  /** Normalised inner dead-zone [0, 1) below which movement is zero. */
  deadZone: number;
  /** Normalised radial displacement [0, 1] at or above which sprint engages. */
  sprintThreshold: number;
}

export const DEFAULT_JOYSTICK_CONFIG: JoystickConfig = {
  maxRadius: 46,
  deadZone: 0.12,
  sprintThreshold: 0.88,
};

export interface JoystickVector {
  /** Forward (+1 = up on screen) to backward (-1 = down on screen). */
  forward: number;
  /** Right (+1) to left (-1). */
  right: number;
  /** Rescaled radial magnitude [0, 1] after dead-zone removal. */
  magnitude: number;
  /** True when thumb is pushed to the outer sprint ring. */
  sprint: boolean;
  /** Clamped visual knob offset in CSS pixels from joystick centre. */
  knobX: number;
  knobY: number;
}

export const ZERO_JOYSTICK: JoystickVector = {
  forward: 0,
  right: 0,
  magnitude: 0,
  sprint: false,
  knobX: 0,
  knobY: 0,
};

/**
 * Convert pointer offset (dx, dy) from joystick centre into a clamped analog walk vector.
 * Circularly clamped so diagonal movement never exceeds unit speed.
 */
export function computeJoystickVector(
  dx: number,
  dy: number,
  cfg: Partial<JoystickConfig> = {},
): JoystickVector {
  const maxRadius = cfg.maxRadius ?? DEFAULT_JOYSTICK_CONFIG.maxRadius;
  const deadZone = cfg.deadZone ?? DEFAULT_JOYSTICK_CONFIG.deadZone;
  const sprintThreshold = cfg.sprintThreshold ?? DEFAULT_JOYSTICK_CONFIG.sprintThreshold;

  if (maxRadius <= 0 || !Number.isFinite(dx) || !Number.isFinite(dy)) return { ...ZERO_JOYSTICK };

  const dist = Math.hypot(dx, dy);
  if (dist === 0) return { ...ZERO_JOYSTICK };

  const clampedDist = Math.min(dist, maxRadius);
  const ux = dx / dist;
  const uy = dy / dist;
  const knobX = ux * clampedDist;
  const knobY = uy * clampedDist;

  const rawNorm = Math.min(dist / maxRadius, 1);
  if (rawNorm <= deadZone) {
    return { forward: 0, right: 0, magnitude: 0, sprint: false, knobX, knobY };
  }

  const magnitude = Math.min((rawNorm - deadZone) / (1 - deadZone), 1);
  return {
    forward: -uy * magnitude,
    right: ux * magnitude,
    magnitude,
    sprint: rawNorm >= sprintThreshold,
    knobX,
    knobY,
  };
}

/**
 * Tracks independent pointer IDs for walking (left joystick) and looking (right/canvas drag),
 * guaranteeing zero cross-talk during simultaneous multi-touch input.
 */
export class MultiTouchTracker {
  movePointerId: number | null = null;
  lookPointerId: number | null = null;
  private lookStartX = 0;
  private lookStartY = 0;
  private lookLastX = 0;
  private lookLastY = 0;
  private lookDragged = false;

  claimMove(pointerId: number): boolean {
    if (this.movePointerId !== null || this.lookPointerId === pointerId) return false;
    this.movePointerId = pointerId;
    return true;
  }

  isMove(pointerId: number): boolean {
    return this.movePointerId === pointerId;
  }

  releaseMove(pointerId: number): boolean {
    if (this.movePointerId !== pointerId) return false;
    this.movePointerId = null;
    return true;
  }

  claimLook(pointerId: number, x: number, y: number): boolean {
    if (this.lookPointerId !== null || this.movePointerId === pointerId) return false;
    this.lookPointerId = pointerId;
    this.lookStartX = x;
    this.lookStartY = y;
    this.lookLastX = x;
    this.lookLastY = y;
    this.lookDragged = false;
    return true;
  }

  updateLook(pointerId: number, x: number, y: number, dragThresholdPx = 6): { dx: number; dy: number } | null {
    if (this.lookPointerId !== pointerId) return null;
    const dx = x - this.lookLastX;
    const dy = y - this.lookLastY;
    this.lookLastX = x;
    this.lookLastY = y;
    if (!this.lookDragged && Math.hypot(x - this.lookStartX, y - this.lookStartY) > dragThresholdPx) {
      this.lookDragged = true;
    }
    return { dx, dy };
  }

  isLookDragged(): boolean {
    return this.lookDragged;
  }

  releaseLook(pointerId: number): { wasTap: boolean } | null {
    if (this.lookPointerId !== pointerId) return null;
    const wasTap = !this.lookDragged;
    this.lookPointerId = null;
    this.lookDragged = false;
    return { wasTap };
  }

  reset(): void {
    this.movePointerId = null;
    this.lookPointerId = null;
    this.lookDragged = false;
  }
}
