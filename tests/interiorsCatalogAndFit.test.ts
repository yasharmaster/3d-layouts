import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { CatalogItem, PlacedItem } from '../src/interiors/types';
import { itemFootprint, rectsOverlap } from '../src/interiors/placement';
import {
  CATALOG_FILTER_TABS,
  FIT_COLOR_ERR,
  FIT_COLOR_OK,
  FIT_COLOR_WARN,
  evaluateItemLiveFit,
  filterCatalogItems,
  findSmartSpawnPosition,
  formatCatalogCardDims,
  renderCatalogItemSvg,
  stripCatalogBaseName,
} from '../src/interiors/catalogUi';

const root = resolve(import.meta.dirname, '..');
const apt = JSON.parse(readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8')) as ApartmentData;
const catalog = JSON.parse(readFileSync(resolve(root, 'public/shared/interiors/catalog.json'), 'utf8')) as CatalogItem[];
const catMap = new Map(catalog.map((c) => [c.id, c]));

describe('Interiors 2.0: Visual catalog cards, smart placement & live drag-fit feedback (Feature C3)', () => {
  it('partitions all standard catalog items cleanly across category pills with zero orphans or duplicates', () => {
    const allStandard = filterCatalogItems(catalog, 'all');
    expect(allStandard.length).toBe(catalog.length - 1); // excludes custom-glb
    expect(allStandard.some((c) => c.id === 'custom-glb')).toBe(false);

    const domainTabs = CATALOG_FILTER_TABS.filter((t) => t.key !== 'all');
    const seen = new Set<string>();
    let totalAcrossDomains = 0;
    for (const tab of domainTabs) {
      const items = filterCatalogItems(catalog, tab.key);
      expect(items.length).toBeGreaterThan(0);
      totalAcrossDomains += items.length;
      for (const it of items) {
        expect(seen.has(it.id)).toBe(false);
        seen.add(it.id);
      }
    }
    expect(totalAcrossDomains).toBe(allStandard.length);
  });

  it('renders valid top-down SVG plan silhouettes and Imperial/Metric card dimensions for every catalog item', () => {
    for (const item of filterCatalogItems(catalog, 'all')) {
      const svg = renderCatalogItemSvg(item);
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);

      const baseName = stripCatalogBaseName(item.name);
      expect(baseName.length).toBeGreaterThan(1);
      expect(baseName.endsWith(')')).toBe(false);

      const impDims = formatCatalogCardDims(item, 'imperial');
      const metDims = formatCatalogCardDims(item, 'metric');
      expect(impDims).toMatch(/[′″]/);
      expect(metDims).toContain('m');
    }
  });

  it('evaluates live green/amber/red fit colors, symmetric item collisions, and nearest-wall guides', () => {
    // 1. Clear coffee table in Living Room -> green (FIT_COLOR_OK) + wall clearance distance
    const table: PlacedItem = {
      uid: 'tbl-1',
      catalogId: 'coffee-table',
      label: 'Coffee Table',
      x: 5.5,
      z: 9.2,
      rotationDeg: 0,
      width: 1.1,
      depth: 0.6,
      height: 0.42,
      color: '#8a6747',
    };
    const okImp = evaluateItemLiveFit('tbl-1', [table], catMap, apt, 'imperial')!;
    expect(okImp.status).toBe('ok');
    expect(okImp.boxHex).toBe(FIT_COLOR_OK);
    expect(okImp.wallGuide).not.toBeNull();
    expect(okImp.summary).toContain('Clear fit');
    expect(okImp.summary).toMatch(/[′″]/);

    const okMet = evaluateItemLiveFit('tbl-1', [table], catMap, apt, 'metric')!;
    expect(okMet.summary).toContain('mm from wall');

    // 2. Symmetric collision: second item `chair-2` dragged onto `tbl-1` -> red (FIT_COLOR_ERR) on BOTH items
    const collidingChair: PlacedItem = {
      uid: 'chair-2',
      catalogId: 'armchair',
      label: 'Accent Armchair',
      x: 5.55,
      z: 9.25,
      rotationDeg: 0,
      width: 0.75,
      depth: 0.75,
      height: 0.82,
      color: '#8c7a6b',
    };
    const errSecond = evaluateItemLiveFit('chair-2', [table, collidingChair], catMap, apt, 'imperial')!;
    expect(errSecond.status).toBe('error');
    expect(errSecond.boxHex).toBe(FIT_COLOR_ERR);
    expect(errSecond.summary).toContain('collides with Coffee Table');

    // 3. Door swing block -> amber (FIT_COLOR_WARN)
    const doorBlocker: PlacedItem = {
      uid: 'door-blk',
      catalogId: 'shoe-rack',
      label: 'Shoe Rack',
      x: 1.4,
      z: 10.55,
      rotationDeg: 0,
      width: 0.8,
      depth: 0.35,
      height: 0.95,
      color: '#a88660',
    };
    const warnFit = evaluateItemLiveFit('door-blk', [doorBlocker], catMap, apt, 'imperial')!;
    expect(warnFit.status).toBe('warning');
    expect(warnFit.boxHex).toBe(FIT_COLOR_WARN);
  });

  it('spawns sequential catalog items into adjacent clear floor positions without stacking on top of each other', () => {
    const livRoom = apt.rooms.find((r) => r.id === 'LIV')!;
    const chairCat = catMap.get('armchair')!;

    const pos1 = findSmartSpawnPosition(chairCat, livRoom, [], catMap, apt);
    const first: PlacedItem = {
      uid: 'c1',
      catalogId: chairCat.id,
      label: 'Armchair 1',
      x: pos1.x,
      z: pos1.z,
      rotationDeg: 0,
      width: chairCat.size[0],
      depth: chairCat.size[1],
      height: chairCat.size[2],
      color: chairCat.color,
    };

    const pos2 = findSmartSpawnPosition(chairCat, livRoom, [first], catMap, apt);
    const fp1 = itemFootprint(first);
    const fp2 = itemFootprint({ x: pos2.x, z: pos2.z, width: chairCat.size[0], depth: chairCat.size[1], rotationDeg: 0 });
    expect(rectsOverlap(fp1, fp2, 0.02)).toBe(false);
  });
});
