import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import type { CatalogItem, PlacedItem } from '../src/interiors/types';
import { checkClearances } from '../src/interiors/placement';
import { mountViewerShell } from '../src/ui/viewerTemplate';
import {
  DEFAULT_UNIT_SYSTEM,
  UNIT_STORAGE_KEY,
  editableDimToMetres,
  formatArea,
  formatClearanceDistance,
  formatFeetInches,
  formatMeasureDistance,
  formatMeasureReadout,
  formatRoomDims,
  loadStoredUnitSystem,
  localizeCatalogItemName,
  metresToEditableDim,
  saveStoredUnitSystem,
} from '../src/ui/units';

const root = resolve(import.meta.dirname, '..');

describe('Imperial default & Metric unit formatting system', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('defaults to Imperial when storage is empty or unavailable and persists explicit choices', () => {
    expect(DEFAULT_UNIT_SYSTEM).toBe('imperial');
    expect(loadStoredUnitSystem(null)).toBe('imperial');

    const map = new Map<string, string>();
    const memStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    expect(loadStoredUnitSystem(memStorage)).toBe('imperial');
    saveStoredUnitSystem('metric', memStorage);
    expect(map.get(UNIT_STORAGE_KEY)).toBe('metric');
    expect(loadStoredUnitSystem(memStorage)).toBe('metric');
  });

  it('formats feet & inches cleanly without 11′ 12″ rollover bugs', () => {
    expect(formatFeetInches(3.6576)).toBe('12′ 0″');
    expect(formatFeetInches(3.6576, { compact: true })).toBe('12′0″');
    expect(formatFeetInches(3.6572)).toBe('12′ 0″');
    expect(formatFeetInches(2.85)).toBe('9′ 4″');
    expect(formatFeetInches(0.762)).toBe('2′ 6″');
    expect(formatFeetInches(0.1524, { omitZeroFeet: true })).toBe('6″');
  });

  it('formats room dimensions, areas, tape-measure distances, and furniture edits in both systems', () => {
    expect(formatRoomDims(3.6576, 4.2672, 'imperial')).toBe('12′0″ × 14′0″');
    expect(formatRoomDims(3.6576, 4.2672, 'metric')).toBe('3.66 × 4.27 m');

    expect(formatArea(102.73, 'imperial')).toBe('1,106 sq ft');
    expect(formatArea(102.73, 'metric')).toBe('102.7 m²');
    expect(formatArea(2.0, 'imperial')).toBe('21.5 sq ft');

    expect(formatMeasureDistance(3.429, 'imperial')).toBe('11′ 3″');
    expect(formatMeasureDistance(0.127, 'imperial')).toBe('5″');
    expect(formatMeasureDistance(3.429, 'metric')).toBe('3429 mm');
    expect(formatMeasureReadout(3.429, 3.429, 0, 0.127, 'imperial')).toBe(
      'Distance 11′ 3″ (Δx 11′ 3″, Δz 5″, Δy 0″)',
    );
    expect(formatMeasureReadout(3.42, 3.42, 0, 0.12, 'metric')).toBe(
      'Distance 3420 mm (Δx 3420, Δz 120, Δy 0 mm)',
    );

    expect(formatClearanceDistance(0.6096, 'imperial')).toBe('24″');
    expect(formatClearanceDistance(0.6, 'metric')).toBe('600 mm');

    expect(localizeCatalogItemName('King Bed (1.83 × 2.03 m)', [1.83, 2.03, 1.05], 'imperial')).toBe(
      'King Bed (6′0″ × 6′8″)',
    );
    expect(localizeCatalogItemName('King Bed (1.83 × 2.03 m)', [1.83, 2.03, 1.05], 'metric')).toBe(
      'King Bed (1.83 × 2.03 m)',
    );

    const ft = metresToEditableDim(1.8288, 'imperial');
    expect(ft).toBeCloseTo(6.0, 4);
    expect(editableDimToMetres(ft, 'imperial')).toBeCloseTo(1.8288, 4);
  });

  it('formats interior clearance warning messages in inches when Imperial is active', () => {
    const apt = JSON.parse(fs.readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8')) as ApartmentData;
    const catalog = JSON.parse(fs.readFileSync(resolve(root, 'public/shared/interiors/catalog.json'), 'utf8')) as CatalogItem[];
    const catMap = new Map(catalog.map((c) => [c.id, c]));
    const tightBed: PlacedItem = {
      uid: 'tight-bed',
      catalogId: 'bed-king',
      label: 'Tight Bed',
      x: 8.66,
      z: 1.98,
      rotationDeg: 90,
      width: 1.83,
      depth: 2.03,
      height: 1.05,
      color: '#ddd',
    };
    const impWarnings = checkClearances([tightBed], catMap, apt, 'imperial');
    const metWarnings = checkClearances([tightBed], catMap, apt, 'metric');
    expect(impWarnings.some((w) => w.message.includes('″'))).toBe(true);
    expect(metWarnings.some((w) => w.message.includes('mm'))).toBe(true);
  });

  it('renders Imperial-default unit toggle controls in both Campus and Unit viewer shells', () => {
    for (const id of ['bgsan', 'bgsan-e-1625', 'jaipur-26x46-west-facing'] as const) {
      const cfg = JSON.parse(fs.readFileSync(resolve(root, `public/layouts/${id}/config.json`), 'utf8')) as LayoutConfig;
      const fakeDoc = { title: '', body: { innerHTML: '' } };
      (globalThis as { document?: unknown }).document = fakeDoc;
      mountViewerShell(cfg, '../');
      expect(fakeDoc.body.innerHTML).toContain('id="ins-unit-toggle"');
      expect(fakeDoc.body.innerHTML).toContain('data-unit-btn="imperial" class="is-active"');
      expect(fakeDoc.body.innerHTML).toContain('id="vc-units-btn"');
    }
  });
});
