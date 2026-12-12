import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { resolve } from 'node:path';
import type { LayoutConfig } from '../src/config/layoutConfig';
import {
  DEFAULT_WAKE_HOLD_MS,
  MOTION_SETTLE_HOLD_MS,
  RenderWakeTracker,
  matricesDiffer,
} from '../src/core/renderWake';
import { mountViewerShell } from '../src/ui/viewerTemplate';

const root = resolve(import.meta.dirname, '..');

function makeIdentity16(tx = 0, ty = 0, tz = 0): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, ty, tz, 1];
}

describe('Demand-driven rendering & idle GPU battery sleep (RenderWakeTracker)', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('detects 4x4 camera matrix changes above floating-point epsilon', () => {
    const a = makeIdentity16(5, 1.6, 8);
    const b = makeIdentity16(5, 1.6, 8);
    const c = makeIdentity16(5.001, 1.6, 8);
    expect(matricesDiffer(a, b)).toBe(false);
    expect(matricesDiffer(a, c)).toBe(true);
  });

  it('stays awake through initial hold and OrbitControls damping motion, then sleeps at 0% GPU when idle', () => {
    const tracker = new RenderWakeTracker(0, 500);
    const proj = makeIdentity16();

    // Frame 0: initial snapshot renders
    expect(
      tracker.shouldRenderFrame({
        nowMs: 16,
        cameraWorldElements: makeIdentity16(0, 10, 20),
        cameraProjectionElements: proj,
        continuousActive: false,
      }),
    ).toBe(true);
    expect(tracker.isSleeping()).toBe(false);

    // Camera still damping at t = 650 ms -> extends wake window by MOTION_SETTLE_HOLD_MS
    expect(
      tracker.shouldRenderFrame({
        nowMs: 650,
        cameraWorldElements: makeIdentity16(0.05, 10, 20),
        cameraProjectionElements: proj,
        continuousActive: false,
      }),
    ).toBe(true);

    // Within settle window (t = 650 + MOTION_SETTLE_HOLD_MS - 20) -> still rendering
    expect(
      tracker.shouldRenderFrame({
        nowMs: 650 + MOTION_SETTLE_HOLD_MS - 20,
        cameraWorldElements: makeIdentity16(0.05, 10, 20),
        cameraProjectionElements: proj,
        continuousActive: false,
      }),
    ).toBe(true);

    // Past settle window with stationary camera and no active animations -> enters GPU sleep!
    expect(
      tracker.shouldRenderFrame({
        nowMs: 650 + DEFAULT_WAKE_HOLD_MS + 100,
        cameraWorldElements: makeIdentity16(0.05, 10, 20),
        cameraProjectionElements: proj,
        continuousActive: false,
      }),
    ).toBe(false);
    expect(tracker.isSleeping()).toBe(true);

    // Explicit wake() (e.g. UI toggle, EventBus emit, or async GLB load) immediately resumes rendering
    tracker.wake(2000, 400);
    expect(tracker.isSleeping()).toBe(false);
    expect(
      tracker.shouldRenderFrame({
        nowMs: 2016,
        cameraWorldElements: makeIdentity16(0.05, 10, 20),
        cameraProjectionElements: proj,
        continuousActive: false,
      }),
    ).toBe(true);
  });

  it('never sleeps while a layer reports continuousActive (sun playback, door swing, or walk input)', () => {
    const tracker = new RenderWakeTracker(0, 100);
    const cam = makeIdentity16();
    const proj = makeIdentity16();

    tracker.shouldRenderFrame({
      nowMs: 0,
      cameraWorldElements: cam,
      cameraProjectionElements: proj,
      continuousActive: true,
    });

    // Even 10 seconds later with identical camera matrices, continuousActive keeps frames rendering
    expect(
      tracker.shouldRenderFrame({
        nowMs: 10000,
        cameraWorldElements: cam,
        cameraProjectionElements: proj,
        continuousActive: true,
      }),
    ).toBe(true);
    expect(tracker.isSleeping()).toBe(false);
  });

  it('documents openable door controls (F / click / tap) and swipe sheet in Help popover', () => {
    const unitCfg = JSON.parse(fs.readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/config.json'), 'utf8')) as LayoutConfig;
    const fakeDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = fakeDoc;
    mountViewerShell(unitCfg, '../');

    expect(fakeDoc.body.innerHTML).toContain('<kbd>F</kbd> open/close door');
    expect(fakeDoc.body.innerHTML).toContain('tap doors to open/close');
    expect(fakeDoc.body.innerHTML).toContain('tap or swipe bar');
  });
});
