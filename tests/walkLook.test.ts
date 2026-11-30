import { describe, it, expect, afterEach } from 'vitest';
import {
  CLICK_DRAG_THRESHOLD_PX,
  ESC_COOLDOWN_WINDOW_MS,
  computeWalkHint,
  isWithinEscLockCooldown,
  shouldRequestPointerLockOnCanvasClick,
  type CanvasClickLockCheck,
} from '../src/ui/walkLookState';
import { isCoarsePointer } from '../src/ui/device';
import { MultiTouchTracker } from '../src/ui/touchMath';

function baseClick(overrides: Partial<CanvasClickLockCheck> = {}): CanvasClickLockCheck {
  return {
    mode: 'walk',
    hasDismissedIntro: true,
    isPointerLocked: false,
    interactionLocked: false,
    pointerLockSupported: true,
    down: { pointerId: 1, x: 400, y: 300, pointerType: 'mouse' },
    upX: 400,
    upY: 300,
    suppressors: new Set(),
    ...overrides,
  };
}

describe('Walk mode Pointer Lock re-acquisition (walkLookState)', () => {
  it('requests Pointer Lock on a plain mouse click after intro is dismissed', () => {
    expect(shouldRequestPointerLockOnCanvasClick(baseClick())).toBe(true);
    // Small hand jitter within threshold still counts as a click
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ upX: 400 + CLICK_DRAG_THRESHOLD_PX, upY: 300 }))).toBe(true);
  });

  it('does not request Pointer Lock when the user dragged to glance (> 6 px)', () => {
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ upX: 400 + CLICK_DRAG_THRESHOLD_PX + 1, upY: 300 }))).toBe(false);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ upX: 410, upY: 315 }))).toBe(false);
  });

  it('never requests Pointer Lock for touch pointers, Orbit mode, or unsupported browsers', () => {
    expect(
      shouldRequestPointerLockOnCanvasClick(
        baseClick({ down: { pointerId: 2, x: 400, y: 300, pointerType: 'touch' } }),
      ),
    ).toBe(false);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ mode: 'orbit' }))).toBe(false);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ pointerLockSupported: false }))).toBe(false);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ isPointerLocked: true }))).toBe(false);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ hasDismissedIntro: false }))).toBe(false);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ interactionLocked: true }))).toBe(false);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ down: null }))).toBe(false);
  });

  it('suppresses click-to-lock while Edit Interiors or Tape Measure is active, and resumes once cleared', () => {
    const suppressors = new Set<string>(['interiors-edit']);
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ suppressors }))).toBe(false);

    suppressors.add('measure');
    suppressors.delete('interiors-edit');
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ suppressors }))).toBe(false);

    suppressors.delete('measure');
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ suppressors }))).toBe(true);

    // Help popover suppresses pointer lock until dismissed
    suppressors.add('help-popover');
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ suppressors }))).toBe(false);
    suppressors.delete('help-popover');
    expect(shouldRequestPointerLockOnCanvasClick(baseClick({ suppressors }))).toBe(true);
  });

  it('detects browser post-Esc cooldown window without permanently disabling Pointer Lock', () => {
    expect(isWithinEscLockCooldown(null, 5000)).toBe(false);
    expect(isWithinEscLockCooldown(1000, 1500)).toBe(true);
    expect(isWithinEscLockCooldown(1000, 1000 + ESC_COOLDOWN_WINDOW_MS - 1)).toBe(true);
    expect(isWithinEscLockCooldown(1000, 1000 + ESC_COOLDOWN_WINDOW_MS)).toBe(false);
  });

  it('computes desktop walk-hint visibility cleanly across states', () => {
    const base = {
      mode: 'walk' as const,
      hasDismissedIntro: true,
      isPointerLocked: false,
      pointerLockSupported: true,
      isTouchInteraction: false,
      suppressors: new Set<string>(),
      inCooldownNotice: false,
    };

    expect(computeWalkHint(base)).toBe('ready');
    expect(computeWalkHint({ ...base, inCooldownNotice: true })).toBe('cooldown');
    expect(computeWalkHint({ ...base, isPointerLocked: true })).toBe('hidden');
    expect(computeWalkHint({ ...base, mode: 'orbit' })).toBe('hidden');
    expect(computeWalkHint({ ...base, hasDismissedIntro: false })).toBe('hidden');
    expect(computeWalkHint({ ...base, isTouchInteraction: true })).toBe('hidden');
    expect(computeWalkHint({ ...base, pointerLockSupported: false })).toBe('hidden');
    expect(computeWalkHint({ ...base, suppressors: new Set(['interiors-edit']) })).toBe('hidden');
  });

  it('tracks drag threshold in MultiTouchTracker so plain mouse clicks produce zero camera jitter', () => {
    const t = new MultiTouchTracker();
    t.claimLook(1, 100, 100);
    expect(t.isLookDragged()).toBe(false);
    t.updateLook(1, 102, 102);
    expect(t.isLookDragged()).toBe(false);
    t.updateLook(1, 110, 100);
    expect(t.isLookDragged()).toBe(true);
    t.releaseLook(1);
    expect(t.isLookDragged()).toBe(false);
  });
});

describe('Hybrid touchscreen laptop detection (device.ts)', () => {
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true, writable: true });
  });

  it('returns false on fine-pointer touchscreen laptops (matchMedia pointer:coarse is false even with maxTouchPoints > 0)', () => {
    Object.defineProperty(globalThis, 'window', {
      value: { matchMedia: (q: string) => ({ matches: q === '(pointer: fine)' }) },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { maxTouchPoints: 10 },
      configurable: true,
      writable: true,
    });
    expect(isCoarsePointer()).toBe(false);
  });

  it('returns true on phones/tablets where primary pointer is coarse', () => {
    Object.defineProperty(globalThis, 'window', {
      value: { matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' }) },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { maxTouchPoints: 5 },
      configurable: true,
      writable: true,
    });
    expect(isCoarsePointer()).toBe(true);
  });
});
