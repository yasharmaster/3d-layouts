import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { rectCenter } from '../src/core/types';
import {
  inferRoomIdAtPoint,
  isEmptyClickDeselect,
  projectAnchorToViewport,
} from '../src/interiors/floatingToolbarMath';
import { mountViewerShell } from '../src/ui/viewerTemplate';

const root = resolve(import.meta.dirname, '..');
const bgsanApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const jaipurApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/apartment.json'), 'utf8'),
) as ApartmentData;
const unitCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;
const campusCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan/config.json'), 'utf8'),
) as LayoutConfig;

describe('Interiors 2.0: Floating 3D on-item toolbar, click-empty deselect & room sync (Feature C4)', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('projects in-frustum 3D anchors to clamped screen coordinates and hides behind-camera or offscreen anchors', () => {
    // Screen center (ndc = 0, 0, 0.4) on 1280×800 viewport -> x = 640, y = 400 - 12 = 388
    const center = projectAnchorToViewport(0, 0, 0.4, 1280, 800);
    expect(center).toEqual({ visible: true, x: 640, y: 388 });

    // Near left & top screen edges -> clamped safely within margins (padX=122, padTop=54)
    const topLeft = projectAnchorToViewport(-0.98, 0.98, 0.5, 1280, 800);
    expect(topLeft.visible).toBe(true);
    expect(topLeft.x).toBeGreaterThanOrEqual(122);
    expect(topLeft.y).toBeGreaterThanOrEqual(54);

    // Near right & bottom edges -> clamped safely within [padX, W - padX] and [padTop, H - padBottom]
    const bottomRight = projectAnchorToViewport(0.98, -0.98, 0.5, 1280, 800);
    expect(bottomRight.visible).toBe(true);
    expect(bottomRight.x).toBeLessThanOrEqual(1280 - 122);
    expect(bottomRight.y).toBeLessThanOrEqual(800 - 72);

    // Behind camera (ndcZ > 1) or far offscreen -> hidden
    expect(projectAnchorToViewport(0, 0, 1.08, 1280, 800).visible).toBe(false);
    expect(projectAnchorToViewport(1.4, 0, 0.5, 1280, 800).visible).toBe(false);
    expect(projectAnchorToViewport(0, 0, 0.5, 0, 0).visible).toBe(false);
  });

  it('infers active room ID from selected/dragged furniture or camera coordinates across layouts', () => {
    for (const apt of [bgsanApt, jaipurApt]) {
      for (const room of apt.rooms) {
        const [cx, cz] = rectCenter(room);
        expect(inferRoomIdAtPoint(cx, cz, apt.rooms)).toBe(room.id);
      }
      expect(inferRoomIdAtPoint(-50, -50, apt.rooms)).toBeNull();
    }
  });

  it('distinguishes short empty-floor clicks/taps from camera orbit/look drags', () => {
    expect(isEmptyClickDeselect(200, 300, 202, 301, 140)).toBe(true);
    expect(isEmptyClickDeselect(200, 300, 206, 300, 400)).toBe(true);
    // Camera drag (> 6 px) -> do not deselect while orbiting
    expect(isEmptyClickDeselect(200, 300, 225, 310, 180)).toBe(false);
    // Long press (> 420 ms) -> do not deselect
    expect(isEmptyClickDeselect(200, 300, 201, 301, 650)).toBe(false);
  });

  it('mounts #interior-item-bar only on unit viewer shells and omits it on standalone campus shells', () => {
    const unitDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = unitDoc;
    mountViewerShell(unitCfg, '../');
    expect(unitDoc.body.innerHTML).toContain('id="interior-item-bar"');

    const campusDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = campusDoc;
    mountViewerShell(campusCfg, '../');
    expect(campusDoc.body.innerHTML).not.toContain('id="interior-item-bar"');
  });
});
