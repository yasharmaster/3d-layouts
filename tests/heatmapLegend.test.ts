import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import type { SunHoursResult, SunSample } from '../src/sun/sunHours';
import {
  HEATMAP_STOPS,
  buildSampleIndexGrid,
  formatHeatmapTicks,
  heatmapColorRgba,
  heatmapGradientCss,
  lookupHeatmapProbe,
} from '../src/sun/heatmapLegend';
import { mountViewerShell } from '../src/ui/viewerTemplate';

const root = resolve(import.meta.dirname, '..');

function srgbToLinear(c255: number): number {
  const c = c255 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance (0..1) to verify monotonic perceptual brightness for colorblind safety. */
function relativeLuminance(rgb: readonly [number, number, number]): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
}

describe('Floating sun-hours heatmap legend, perceptual ramp & hover probe', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('keeps 0 hours transparent and increases perceptual luminance monotonically across positive hours', () => {
    expect(heatmapColorRgba(0, 4)).toEqual([0, 0, 0, 0]);
    expect(heatmapColorRgba(-1, 4)).toEqual([0, 0, 0, 0]);

    let prevLum = -1;
    for (const h of [0.1, 0.8, 1.6, 2.4, 3.2, 4.0]) {
      const [r, g, b, a] = heatmapColorRgba(h, 4.0);
      expect(a).toBeGreaterThan(180);
      const lum = relativeLuminance([r, g, b]);
      expect(lum).toBeGreaterThan(prevLum);
      prevLum = lum;
    }

    // Above maxHours clamps cleanly to the brightest peak-sun stop
    const peak = heatmapColorRgba(9.5, 4.0);
    const lastStop = HEATMAP_STOPS[HEATMAP_STOPS.length - 1];
    expect(peak.slice(0, 3)).toEqual([...lastStop]);
  });

  it('generates matching CSS gradient stops and clean scale tick labels', () => {
    const css = heatmapGradientCss();
    expect(css.startsWith('linear-gradient(90deg,')).toBe(true);
    for (const [r, g, b] of HEATMAP_STOPS) {
      expect(css).toContain(`rgb(${r}, ${g}, ${b})`);
    }

    expect(formatHeatmapTicks(4)).toEqual(['0 h', '2 h', '4+ h']);
    expect(formatHeatmapTicks(5)).toEqual(['0 h', '2.5 h', '5+ h']);
    expect(formatHeatmapTicks(3.5)).toEqual(['0 h', '1.8 h', '3.5+ h']);
  });

  it('performs O(1) floor cell hover/tap probe lookup and returns null outside rooms', () => {
    const apt = JSON.parse(fs.readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8')) as ApartmentData;
    const livIdx = apt.rooms.findIndex((r) => r.id === 'LIV');
    const liv = apt.rooms[livIdx];
    const cx = (liv.x0 + liv.x1) / 2;
    const cz = (liv.z0 + liv.z1) / 2;

    const grid = { x0: 0, z0: 0, nx: 120, nz: 160, cell: 0.1 };
    const sampleX = Math.floor(cx / 0.1) * 0.1 + 0.05;
    const sampleZ = Math.floor(cz / 0.1) * 0.1 + 0.05;
    const samples: SunSample[] = [{ x: sampleX, z: sampleZ, region: livIdx }];
    const sampleIndexGrid = buildSampleIndexGrid(samples, grid);

    const tStart = Date.UTC(2026, 5, 21, 3, 0, 0);
    const tEnd = Date.UTC(2026, 5, 21, 5, 30, 0);
    const result: SunHoursResult = {
      hours: new Float32Array([2.5]),
      first: new Float64Array([tStart]),
      last: new Float64Array([tEnd]),
      stepMinutes: 10,
      sunrise: new Date(tStart),
      sunset: new Date(tEnd),
    };

    const hit = lookupHeatmapProbe({
      x: sampleX,
      z: sampleZ,
      grid,
      sampleIndexGrid,
      samples,
      result,
      rooms: apt.rooms,
    });
    expect(hit).not.toBeNull();
    expect(hit!.roomName).toBe(liv.name);
    expect(hit!.hours).toBeCloseTo(2.5, 5);
    expect(hit!.firstMs).toBe(tStart - 5 * 60000);
    expect(hit!.lastMs).toBe(tEnd + 5 * 60000);

    // Outside any room sample returns null
    expect(
      lookupHeatmapProbe({
        x: -3,
        z: -3,
        grid,
        sampleIndexGrid,
        samples,
        result,
        rooms: apt.rooms,
      }),
    ).toBeNull();
  });

  it('mounts #sun-heatmap-legend on unit layouts and omits it on standalone campus shell', () => {
    const unitCfg = JSON.parse(fs.readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8')) as LayoutConfig;
    const campusCfg = JSON.parse(fs.readFileSync(resolve(root, 'public/layouts/bgsan/config.json'), 'utf8')) as LayoutConfig;

    const unitDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = unitDoc;
    mountViewerShell(unitCfg, '../');
    expect(unitDoc.body.innerHTML).toContain('id="sun-heatmap-legend"');
    expect(unitDoc.body.innerHTML).toContain('id="sun-legend-close"');

    const campusDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = campusDoc;
    mountViewerShell(campusCfg, '../', { showHubLink: false });
    expect(campusDoc.body.innerHTML).not.toContain('id="sun-heatmap-legend"');
  });
});
