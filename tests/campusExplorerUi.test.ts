import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { CampusSiteData, PlanRect } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import {
  CAMPUS_AMENITY_GROUPS,
  CAMPUS_CATEGORY_FILTERS,
  buildCampusAmenityEntries,
  buildCampusBuildingEntries,
  buildCampusInfoCardModel,
  buildCampusZonePresets,
  groupCampusAmenities,
  groupTitleForKey,
  matchesCampusAmenityFilter,
  resolveWorldCameraFrame,
  shouldShowAmenityPins,
} from '../src/ui/campusExplorerState';
import { mountViewerShell } from '../src/ui/viewerTemplate';

const site: CampusSiteData = JSON.parse(fs.readFileSync('public/layouts/bgsan/site.json', 'utf8'));
const yGnd = 0;

/** Slab intersection test: returns true if segment P→Q passes through axis-aligned 3D building box. */
function segmentHitsBox(
  p: [number, number, number],
  q: [number, number, number],
  b: PlanRect,
  yMin: number,
  yMax: number,
): boolean {
  const x0 = Math.min(b.x0, b.x1);
  const x1 = Math.max(b.x0, b.x1);
  const z0 = Math.min(b.z0, b.z1);
  const z1 = Math.max(b.z0, b.z1);
  const mins = [x0, yMin, z0];
  const maxs = [x1, yMax, z1];
  let tMin = 0.02;
  let tMax = 0.98;
  for (let a = 0; a < 3; a++) {
    const d = q[a] - p[a];
    if (Math.abs(d) < 1e-8) {
      if (p[a] < mins[a] || p[a] > maxs[a]) return false;
    } else {
      let t1 = (mins[a] - p[a]) / d;
      let t2 = (maxs[a] - p[a]) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return false;
    }
  }
  return tMin <= tMax;
}

describe('Phase 5: Campus Explorer UI state, badges & orbit presets', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('groups all 31 Master Plan amenities across the 5 Inspector sections with zero duplicates or gaps', () => {
    const entries = buildCampusAmenityEntries(site);
    expect(entries).toHaveLength(31);
    expect(entries.map((e) => e.number)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));

    const groups = groupCampusAmenities(site);
    expect(groups).toHaveLength(CAMPUS_AMENITY_GROUPS.length);

    const seen = new Set<number>();
    for (const grp of groups) {
      expect(grp.items.length).toBeGreaterThan(0);
      for (const item of grp.items) {
        expect(seen.has(item.number)).toBe(false);
        seen.add(item.number);
        expect(item.badgeLabel).toBe(`#${item.number}`);
        expect(item.badgeColor).toMatch(/^#[0-9a-f]{6}$/i);
        expect(item.pinHeightAboveGroundM).toBeGreaterThan(5);
      }
    }
    expect(seen.size).toBe(31);
  });

  it('produces valid downward-looking world-space orbit camera frames above ground for every amenity and zone preset', () => {
    const entries = buildCampusAmenityEntries(site);
    for (const item of entries) {
      const world = resolveWorldCameraFrame(item.cameraFrame, yGnd);
      expect(world.target.every(Number.isFinite)).toBe(true);
      expect(world.position.every(Number.isFinite)).toBe(true);
      expect(world.target[1]).toBeGreaterThanOrEqual(yGnd);
      expect(world.position[1]).toBeGreaterThan(world.target[1] + 5);
    }

    const presets = buildCampusZonePresets();
    expect(presets.length).toBeGreaterThanOrEqual(6);
    for (const p of presets) {
      const world = resolveWorldCameraFrame(p.cameraFrame, yGnd);
      expect(world.position[1]).toBeGreaterThan(world.target[1] + 15);
    }
  });

  it('keeps camera sightlines clear of all 8 residential towers for every zone preset and all 31 amenities', () => {
    const towerBoxes = site.towers.flatMap((t) =>
      t.boxes.map((rect) => ({ name: t.name, rect, yMin: yGnd, yMax: yGnd + t.sanctionHeightM + 1.5 })),
    );

    for (const preset of buildCampusZonePresets()) {
      const world = resolveWorldCameraFrame(preset.cameraFrame, yGnd);
      for (const tb of towerBoxes) {
        expect(
          segmentHitsBox(world.position, world.target, tb.rect, tb.yMin, tb.yMax),
          `Zone preset "${preset.label}" ray occluded by ${tb.name}`,
        ).toBe(false);
      }
    }

    for (const item of buildCampusAmenityEntries(site)) {
      const world = resolveWorldCameraFrame(item.cameraFrame, yGnd);
      for (const tb of towerBoxes) {
        expect(
          segmentHitsBox(world.position, world.target, tb.rect, tb.yMin, tb.yMax),
          `Amenity #${item.number} (${item.name}) camera ray occluded by ${tb.name}`,
        ).toBe(false);
      }
    }
  });

  it('shows compact #1–#31 amenity pins in campus-only mode at any distance and gates unit mode by far-orbit', () => {
    expect(shouldShowAmenityPins({ pinsEnabled: true, mode: 'orbit', distFromAptM: 120 })).toBe(true);
    expect(shouldShowAmenityPins({ pinsEnabled: true, mode: 'orbit', distFromAptM: 40 })).toBe(true);
    expect(shouldShowAmenityPins({ pinsEnabled: true, mode: 'orbit', distFromAptM: 25 })).toBe(false);
    expect(shouldShowAmenityPins({ pinsEnabled: true, mode: 'orbit', distFromAptM: 10, campusOnly: true })).toBe(true);
    expect(shouldShowAmenityPins({ pinsEnabled: false, mode: 'orbit', distFromAptM: 120, campusOnly: true })).toBe(false);
    expect(shouldShowAmenityPins({ pinsEnabled: true, mode: 'walk', distFromAptM: 120 })).toBe(false);
    expect(shouldShowAmenityPins({ pinsEnabled: false, mode: 'orbit', distFromAptM: 120 })).toBe(false);
  });

  it('opens standalone bgsan in Campus mode while keeping bgsan-e-1625 and Jaipur in 3D unit cutaway', () => {
    const campusCfg = JSON.parse(fs.readFileSync('public/layouts/bgsan/config.json', 'utf8')) as LayoutConfig;
    const unitCfg = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/config.json', 'utf8')) as LayoutConfig;
    const jaipurCfg = JSON.parse(
      fs.readFileSync('public/layouts/jaipur-26x46-west-facing/config.json', 'utf8'),
    ) as LayoutConfig;
    expect(campusCfg.viewerMode).toBe('campus');
    expect(campusCfg.defaultOrbitView).toBe('campus');
    expect(unitCfg.defaultOrbitView).toBeUndefined();
    expect(unitCfg.siteMode).toBe('context-only');
    expect(unitCfg.siteSourceLayoutId).toBe('bgsan');
    expect(jaipurCfg.defaultOrbitView).toBeUndefined();
  });

  it('filters amenities accurately across category chips and search queries (Feature C1)', () => {
    expect(CAMPUS_CATEGORY_FILTERS).toHaveLength(CAMPUS_AMENITY_GROUPS.length + 1);
    const entries = buildCampusAmenityEntries(site);

    // 'all' with empty query matches all 31
    expect(entries.filter((e) => matchesCampusAmenityFilter(e, 'all', ''))).toHaveLength(31);

    // Sum of disjoint category filters equals 31
    let sumByCat = 0;
    for (const grp of CAMPUS_AMENITY_GROUPS) {
      const matched = entries.filter((e) => matchesCampusAmenityFilter(e, grp.key, ''));
      expect(matched.length).toBeGreaterThan(0);
      expect(matched.every((m) => m.groupKey === grp.key)).toBe(true);
      sumByCat += matched.length;
    }
    expect(sumByCat).toBe(31);

    // Combined category + search query
    const sportsTennis = entries.filter((e) => matchesCampusAmenityFilter(e, 'sports', 'tennis'));
    expect(sportsTennis.length).toBeGreaterThanOrEqual(1);
    expect(sportsTennis[0].name.toLowerCase()).toContain('tennis');
    expect(entries.filter((e) => matchesCampusAmenityFilter(e, 'arrival-eco', 'tennis'))).toHaveLength(0);
  });

  it('builds unobstructed 3D building frames & strictly decoupled Imperial/Metric info cards for Towers A–H and Clubhouse (Feature C1)', () => {
    const buildings = buildCampusBuildingEntries(site);
    expect(buildings).toHaveLength(site.towers.length + 1); // 8 towers + Clubhouse

    const towerBoxes = site.towers.map((t) => ({
      id: t.id,
      name: t.name,
      rects: t.boxes.map((rect) => ({ rect, yMin: yGnd, yMax: yGnd + t.sanctionHeightM + 1.5 })),
    }));

    for (const b of buildings) {
      const world = resolveWorldCameraFrame(b.cameraFrame, yGnd);
      expect(world.position[1]).toBeGreaterThan(world.target[1] + 15);

      // Sightline must not pass through any other tower
      for (const other of towerBoxes) {
        if (b.kind === 'tower' && other.id === b.id) continue;
        for (const box of other.rects) {
          expect(
            segmentHitsBox(world.position, world.target, box.rect, box.yMin, box.yMax),
            `Building "${b.name}" camera ray occluded by ${other.name}`,
          ).toBe(false);
        }
      }

      // Check Imperial (default) & Metric formatting and strict unit decoupling
      const impCard = buildCampusInfoCardModel({ kind: 'building', building: b }, 'imperial');
      const metCard = buildCampusInfoCardModel({ kind: 'building', building: b }, 'metric');
      expect(impCard.specs.some((s) => s.value.includes('′') || s.value.includes('sq ft'))).toBe(true);
      expect(metCard.specs.some((s) => s.value.includes(' m') || s.value.includes('m²'))).toBe(true);

      const serialized = JSON.stringify({ impCard, metCard });
      expect(serialized).not.toMatch(/e-1625|e1625|yours|hostFloor|apartment\.json/i);
    }

    // Amenity info card model
    const am = buildCampusAmenityEntries(site)[13]; // #14
    const amCard = buildCampusInfoCardModel(
      { kind: 'amenity', entry: am, groupTitle: groupTitleForKey(am.groupKey) },
      'imperial',
    );
    expect(amCard.badge).toBe(`#${am.number}`);
    expect(amCard.title).toBe(am.name);
    expect(amCard.ring.radiusM).toBeGreaterThan(5);
  });

  it('renders campus 3D hover tooltip and selection info card overlays only on campus shells', () => {
    const campusCfg = JSON.parse(fs.readFileSync('public/layouts/bgsan/config.json', 'utf8')) as LayoutConfig;
    const unitCfg = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/config.json', 'utf8')) as LayoutConfig;

    const campusDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = campusDoc;
    mountViewerShell(campusCfg, '../');
    expect(campusDoc.body.innerHTML).toContain('id="campus-hover-tip"');
    expect(campusDoc.body.innerHTML).toContain('id="campus-info-card"');

    const unitDoc = { title: '', body: { innerHTML: '' } };
    (globalThis as { document?: unknown }).document = unitDoc;
    mountViewerShell(unitCfg, '../');
    expect(unitDoc.body.innerHTML).not.toContain('id="campus-hover-tip"');
    expect(unitDoc.body.innerHTML).not.toContain('id="campus-info-card"');
  });
});
