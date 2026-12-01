import { describe, it, expect } from 'vitest';
import { computeJoystickVector, DEFAULT_JOYSTICK_CONFIG, MultiTouchTracker } from '../src/ui/touchMath';
import { classifyDeviceLayout, recommendedPixelRatio, recommendedShadowMapSize } from '../src/ui/device';

describe('Virtual joystick math (Phase 5)', () => {
  const maxR = DEFAULT_JOYSTICK_CONFIG.maxRadius;

  it('returns zero movement at origin and inside dead-zone', () => {
    const zero = computeJoystickVector(0, 0);
    expect(zero.forward).toBe(0);
    expect(zero.right).toBe(0);
    expect(zero.magnitude).toBe(0);
    expect(zero.sprint).toBe(false);

    // 10% deflection is inside the 12% dead-zone
    const inside = computeJoystickVector(maxR * 0.1, 0);
    expect(inside.forward).toBe(0);
    expect(inside.right).toBe(0);
    expect(inside.magnitude).toBe(0);
    expect(inside.sprint).toBe(false);
    // Knob still responds visually by small pixel offset
    expect(inside.knobX).toBeCloseTo(maxR * 0.1, 5);
  });

  it('maps screen-up (-y) to +forward and screen-right (+x) to +right', () => {
    const up = computeJoystickVector(0, -maxR);
    expect(up.forward).toBeCloseTo(1, 6);
    expect(up.right).toBeCloseTo(0, 6);
    expect(up.magnitude).toBeCloseTo(1, 6);
    expect(up.sprint).toBe(true);
    expect(up.knobY).toBeCloseTo(-maxR, 6);

    const right = computeJoystickVector(maxR * 0.56, 0);
    expect(right.right).toBeCloseTo(0.5, 6); // (0.56 - 0.12) / 0.88 = 0.5
    expect(right.forward).toBeCloseTo(0, 6);
    expect(right.sprint).toBe(false);
  });

  it('clamps diagonal and out-of-bounds drags to unit speed and maxRadius', () => {
    const diag = computeJoystickVector(200, -200);
    expect(Math.hypot(diag.right, diag.forward)).toBeCloseTo(1, 6);
    expect(diag.right).toBeCloseTo(Math.SQRT1_2, 6);
    expect(diag.forward).toBeCloseTo(Math.SQRT1_2, 6);
    expect(Math.hypot(diag.knobX, diag.knobY)).toBeCloseTo(maxR, 6);
    expect(diag.sprint).toBe(true);
  });

  it('engages sprint only at or above sprintThreshold', () => {
    const justBelow = computeJoystickVector(0, -maxR * 0.85);
    expect(justBelow.sprint).toBe(false);

    const atEdge = computeJoystickVector(0, -maxR * 0.9);
    expect(atEdge.sprint).toBe(true);
  });

  it('handles non-finite inputs safely', () => {
    const nan = computeJoystickVector(Number.NaN, 10);
    expect(nan.magnitude).toBe(0);
    expect(nan.forward).toBe(0);
  });
});

describe('MultiTouchTracker pointer isolation (Phase 5)', () => {
  it('tracks independent move and look pointers simultaneously without cross-talk', () => {
    const t = new MultiTouchTracker();

    // Left thumb claims move (id=1), right thumb claims look (id=2)
    expect(t.claimMove(1)).toBe(true);
    expect(t.claimLook(1, 50, 50)).toBe(false); // same pointer cannot claim both
    expect(t.claimLook(2, 300, 400)).toBe(true);
    expect(t.claimMove(3)).toBe(false); // second move pointer ignored while first is active
    expect(t.claimLook(3, 250, 300)).toBe(false); // second look pointer ignored

    // Moving look pointer returns exact deltas; moving move pointer does not affect look
    expect(t.updateLook(1, 60, 60)).toBeNull();
    expect(t.updateLook(2, 315, 392)).toEqual({ dx: 15, dy: -8 });
    expect(t.updateLook(2, 325, 390)).toEqual({ dx: 10, dy: -2 });

    // Releasing move keeps look alive
    expect(t.releaseMove(2)).toBe(false);
    expect(t.releaseMove(1)).toBe(true);
    expect(t.movePointerId).toBeNull();
    expect(t.lookPointerId).toBe(2);

    // Releasing look reports it was a drag (not a tap)
    expect(t.releaseLook(2)).toEqual({ wasTap: false });
    expect(t.lookPointerId).toBeNull();
  });

  it('distinguishes short taps from drags on look pointer', () => {
    const t = new MultiTouchTracker();
    expect(t.claimLook(7, 100, 100)).toBe(true);
    expect(t.updateLook(7, 102, 103)).toEqual({ dx: 2, dy: 3 });
    expect(t.releaseLook(7)).toEqual({ wasTap: true });
  });

  it('resets both pointers cleanly on reset()', () => {
    const t = new MultiTouchTracker();
    t.claimMove(1);
    t.claimLook(2, 0, 0);
    t.reset();
    expect(t.movePointerId).toBeNull();
    expect(t.lookPointerId).toBeNull();
    expect(t.claimMove(2)).toBe(true);
  });
});

describe('Mobile GPU tuning helpers (Phase 5)', () => {
  it('caps pixel ratio at 1.5 on mobile and 2.0 on desktop', () => {
    expect(recommendedPixelRatio(3, true)).toBe(1.5);
    expect(recommendedPixelRatio(1, true)).toBe(1);
    expect(recommendedPixelRatio(3, false)).toBe(2);
    expect(recommendedPixelRatio(1.5, false)).toBe(1.5);
  });

  it('uses 2048 shadow map on mobile and 4096 on desktop', () => {
    expect(recommendedShadowMapSize(true)).toBe(2048);
    expect(recommendedShadowMapSize(false)).toBe(4096);
  });

  it('classifies mobile, Apple iPad tablet, and desktop/laptop viewports accurately including 500px boundary', () => {
    // Portrait and short landscape phones (including exact 500px CSS media-query boundary)
    expect(classifyDeviceLayout(390, 844, true)).toBe('mobile');
    expect(classifyDeviceLayout(844, 390, true)).toBe('mobile');
    expect(classifyDeviceLayout(900, 500, false)).toBe('mobile');
    expect(classifyDeviceLayout(767, 900, true)).toBe('mobile');

    // Apple iPads (portrait and landscape, coarse touch pointer)
    expect(classifyDeviceLayout(768, 1024, true)).toBe('tablet');
    expect(classifyDeviceLayout(820, 1180, true)).toBe('tablet');
    expect(classifyDeviceLayout(1024, 666, true)).toBe('tablet');
    expect(classifyDeviceLayout(1180, 820, true)).toBe('tablet');
    expect(classifyDeviceLayout(1366, 1024, true)).toBe('tablet');
    // Narrow 768–1023px window even with fine pointer behaves as tablet width
    expect(classifyDeviceLayout(820, 900, false)).toBe('tablet');

    // Laptops & desktops (wide fine pointer)
    expect(classifyDeviceLayout(1024, 768, false)).toBe('desktop');
    expect(classifyDeviceLayout(1280, 800, false)).toBe('desktop');
    expect(classifyDeviceLayout(1440, 900, false)).toBe('desktop');
  });
});
