/**
 * Pure state machine governing desktop Pointer Lock re-acquisition vs drag-to-look
 * in Walk mode, so interacting with UI controls (lil-gui, sun bar, minimap) never
 * permanently traps desktop users in drag-only mode.
 */

export const CLICK_DRAG_THRESHOLD_PX = 6;
export const ESC_COOLDOWN_WINDOW_MS = 2000;

export interface CanvasPointerDown {
  pointerId: number;
  x: number;
  y: number;
  pointerType: string;
}

export interface CanvasClickLockCheck {
  mode: 'walk' | 'orbit';
  hasDismissedIntro: boolean;
  isPointerLocked: boolean;
  interactionLocked: boolean;
  pointerLockSupported: boolean;
  down: CanvasPointerDown | null;
  upX: number;
  upY: number;
  /** Active tool sources (e.g. 'interiors-edit', 'measure') suppressing auto-lock. */
  suppressors: ReadonlySet<string>;
}

/**
 * Return true when a canvas click should request Pointer Lock to resume free mouse-look.
 * Touch events, drags (> 6 px), Orbit mode, and active cursor tools (Edit Interiors / Measure)
 * stay unlocked without interfering.
 */
export function shouldRequestPointerLockOnCanvasClick(input: CanvasClickLockCheck): boolean {
  if (input.mode !== 'walk') return false;
  if (!input.hasDismissedIntro) return false;
  if (input.isPointerLocked) return false;
  if (input.interactionLocked) return false;
  if (!input.pointerLockSupported) return false;
  if (input.suppressors.size > 0) return false;
  if (!input.down) return false;
  if (input.down.pointerType === 'touch') return false;
  const dist = Math.hypot(input.upX - input.down.x, input.upY - input.down.y);
  return dist <= CLICK_DRAG_THRESHOLD_PX;
}

/**
 * True when a Pointer Lock rejection occurred shortly after an unlock (typically Esc),
 * matching Chromium/Firefox's mandatory ~1.25 s anti-lock-trapping cooldown.
 */
export function isWithinEscLockCooldown(lastUnlockAtMs: number | null, nowMs: number): boolean {
  if (lastUnlockAtMs === null) return false;
  const elapsed = nowMs - lastUnlockAtMs;
  return elapsed >= 0 && elapsed < ESC_COOLDOWN_WINDOW_MS;
}

export type WalkHintKind = 'hidden' | 'ready' | 'cooldown';

export interface WalkHintCheck {
  mode: 'walk' | 'orbit';
  hasDismissedIntro: boolean;
  isPointerLocked: boolean;
  pointerLockSupported: boolean;
  isTouchInteraction: boolean;
  suppressors: ReadonlySet<string>;
  inCooldownNotice: boolean;
}

/** Determine whether the subtle non-blocking desktop mouse-look hint pill should be shown. */
export function computeWalkHint(input: WalkHintCheck): WalkHintKind {
  if (input.mode !== 'walk') return 'hidden';
  if (!input.hasDismissedIntro) return 'hidden';
  if (input.isPointerLocked) return 'hidden';
  if (!input.pointerLockSupported) return 'hidden';
  if (input.isTouchInteraction) return 'hidden';
  if (input.suppressors.size > 0) return 'hidden';
  return input.inCooldownNotice ? 'cooldown' : 'ready';
}
