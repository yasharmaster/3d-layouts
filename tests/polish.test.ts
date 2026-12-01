import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData, CampusSiteData, HostTowerOverlay, SiteData } from '../src/core/types';
import type { InteriorDesign } from '../src/interiors/types';
import { canvasToPlan, computeMinimapTransform, planToCanvas } from '../src/ui/minimapMath';
import { decodeShareHash, encodeShareHash } from '../src/ui/urlState';
import { computeAnnualSunSummary, type SunSample } from '../src/sun/sunHours';
import { buildShellBoxes } from '../src/geometry/shell';
import { buildSiteOccluders } from '../src/geometry/siteOccluders';
import { SITE } from '../src/config/building';
import { CEILING_HEIGHT_M } from '../src/config/levels';
import { mergeHostTowerOverlay } from '../src/ui/campusExplorerState';

const root = resolve(import.meta.dirname, '..');
const apt = JSON.parse(readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8')) as ApartmentData;
const campusSite = JSON.parse(readFileSync(resolve(root, 'public/layouts/bgsan/site.json'), 'utf8')) as CampusSiteData;
const hostOverlay = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/host-tower.json'), 'utf8'),
) as HostTowerOverlay;
const site: SiteData = mergeHostTowerOverlay(campusSite, hostOverlay);
const warmMinimal = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/interiors/designs/warm-minimal.json'), 'utf8'),
) as InteriorDesign;

describe('Minimap coordinate projection (Phase 7)', () => {
  it('fits entire apartment outline within padded canvas and round-trips plan ↔ canvas', () => {
    const tf = computeMinimapTransform(apt.outline, 148, 216, 10);
    for (const [x, z] of apt.outline) {
      const [px, py] = planToCanvas(x, z, tf);
      expect(px).toBeGreaterThanOrEqual(9.9);
      expect(px).toBeLessThanOrEqual(138.1);
      expect(py).toBeGreaterThanOrEqual(9.9);
      expect(py).toBeLessThanOrEqual(206.1);

      const [rx, rz] = canvasToPlan(px, py, tf);
      expect(rx).toBeCloseTo(x, 6);
      expect(rz).toBeCloseTo(z, 6);
    }
  });
});

describe('Shareable URL hash & deflate-raw custom design codec (Phase 7)', () => {
  it('encodes & decodes a compact walk pose + preset link (< 140 chars)', async () => {
    const hash = await encodeShareHash({
      mode: 'walk',
      x: 9.25,
      z: 9.81,
      h: 90,
      p: -5,
      date: '2026-06-21',
      minutes: 540,
      designId: 'warm-minimal',
      lightsOn: true,
    });
    expect(hash.startsWith('#')).toBe(true);
    expect(hash.length).toBeLessThan(140);

    const decoded = await decodeShareHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.mode).toBe('walk');
    expect(decoded!.x).toBeCloseTo(9.25, 2);
    expect(decoded!.z).toBeCloseTo(9.81, 2);
    expect(decoded!.h).toBeCloseTo(90, 1);
    expect(decoded!.p).toBeCloseTo(-5, 1);
    expect(decoded!.date).toBe('2026-06-21');
    expect(decoded!.minutes).toBe(540);
    expect(decoded!.designId).toBe('warm-minimal');
    expect(decoded!.lightsOn).toBe(true);
    expect(decoded!.customDesign).toBeUndefined();
  });

  it('encodes & decodes orbit mode camera + target cleanly', async () => {
    const hash = await encodeShareHash({
      mode: 'orbit',
      cam: [135, 97, 115],
      target: [-55, -20, -25],
      date: '2026-12-21',
      minutes: 600,
    });
    const decoded = await decodeShareHash(hash);
    expect(decoded?.mode).toBe('orbit');
    expect(decoded?.cam).toEqual([135, 97, 115]);
    expect(decoded?.target).toEqual([-55, -20, -25]);
  });

  it('compresses a full 30-item custom design into a compact URL hash and strips blob: URLs', async () => {
    const custom: InteriorDesign = {
      ...warmMinimal,
      id: 'custom-test',
      name: 'My Custom Option B',
      items: [
        ...warmMinimal.items,
        {
          uid: 'blob-test',
          catalogId: 'custom-glb',
          label: 'Local Sofa',
          x: 5.5,
          z: 9.2,
          rotationDeg: 0,
          width: 1.5,
          depth: 0.8,
          height: 0.8,
          color: '#ccc',
          glbUrl: 'blob:http://localhost/fake',
        },
      ],
    };
    const hash = await encodeShareHash({
      mode: 'walk',
      x: 5.0,
      z: 9.0,
      h: 90,
      designId: custom.id,
      lightsOn: true,
      customDesign: custom,
    });
    expect(hash.length).toBeLessThan(3500);

    const decoded = await decodeShareHash(hash);
    expect(decoded?.customDesign?.name).toBe('My Custom Option B');
    expect(decoded?.customDesign?.items).toHaveLength(custom.items.length);
    const blobItem = decoded?.customDesign?.items.find((i) => i.uid === 'blob-test');
    expect(blobItem?.glbUrl).toBeUndefined();
  });

  it('returns null for empty or unrelated hashes', async () => {
    expect(await decodeShareHash('')).toBeNull();
    expect(await decodeShareHash('#section-top')).toBeNull();
  });
});

describe('12-Month Direct Sun Summary (Phase 7)', () => {
  it('reproduces East balcony year-round morning sun and North balcony summer peak', () => {
    const balN = apt.rooms.findIndex((r) => r.id === 'BALN');
    const balE = apt.rooms.findIndex((r) => r.id === 'BALE');
    const samples: SunSample[] = [];
    for (const idx of [balN, balE]) {
      const r = apt.rooms[idx];
      for (let x = r.x0 + 0.25; x < r.x1 - 0.15; x += 0.35) {
        for (let z = r.z0 + 0.25; z < r.z1 - 0.15; z += 0.35) {
          samples.push({ x, z, region: idx });
        }
      }
    }
    const shellBoxes = buildShellBoxes(apt)
      .filter((b) => b.occlude)
      .map((b) => ({ min: b.min, max: b.max }));
    const siteBoxes = buildSiteOccluders(site, apt);
    const rows = computeAnnualSunSummary(
      2026,
      SITE,
      apt.source.planNorthArrowDeg,
      samples,
      apt.rooms.length,
      [...shellBoxes, ...siteBoxes],
      [{ y: CEILING_HEIGHT_M, polygon: apt.outline }],
      20,
    );

    const eastRow = rows[balE];
    const northRow = rows[balN];
    // East balcony gets direct morning sun in all 12 months (>= 3 h every month)
    expect(Math.min(...eastRow.maxByMonth)).toBeGreaterThanOrEqual(3.0);
    // North balcony (NE corner, open on N & E) peaks sharply in June (> 6 h) vs December (~3.3 h morning ESE sun only)
    expect(northRow.maxByMonth[5]).toBeGreaterThan(6.0);
    expect(northRow.maxByMonth[5]).toBeGreaterThan(northRow.maxByMonth[11] + 2.5);
  });
});
