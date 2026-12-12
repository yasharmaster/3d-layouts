import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import type { LightFixture } from '../src/interiors/types';
import { computePortalPhotometry, computeWindowPortals } from '../src/core/windowPortals';
import { selectActiveLightFixtures } from '../src/interiors/finishes';

const root = resolve(import.meta.dirname, '..');
const e1625Apt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const e1625Cfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;

describe('Window sky-portal daylight lights & evening interior lighting (Phase 1C)', () => {
  it('detects all 6 E-1625 exterior/balcony/utility daylight openings and excludes interior doors', () => {
    const portals = computeWindowPortals(e1625Apt, e1625Cfg.building, 8);
    const ids = portals.map((p) => p.id);

    expect(ids).toContain('O-LIV-SLD');
    expect(ids).toContain('O-MBR-SLD');
    expect(ids).toContain('O-BR1-WIN');
    expect(ids).toContain('O-BR2-WIN');
    expect(ids).toContain('O-MBR-WIN');
    expect(ids).toContain('O-UTIL-WIN');

    // Interior doors, main corridor door, and internal kitchen passage MUST NOT spawn sky portals
    expect(ids).not.toContain('D-MAIN');
    expect(ids).not.toContain('D-MBR');
    expect(ids).not.toContain('D-BR1');
    expect(ids).not.toContain('O-KIT');

    // Verify inward normals point strictly into their indoor rooms
    const byId = new Map(portals.map((p) => [p.id, p]));
    expect(byId.get('O-BR2-WIN')!.inwardNormal).toEqual([0, 0, 1]); // North façade -> +Z into BR2
    expect(byId.get('O-MBR-SLD')!.inwardNormal).toEqual([0, 0, 1]); // North balcony -> +Z into MBR
    expect(byId.get('O-LIV-SLD')!.inwardNormal).toEqual([-1, 0, 0]); // East balcony -> -X into LIV
    expect(byId.get('O-BR1-WIN')!.inwardNormal).toEqual([-1, 0, 0]); // East façade -> -X into BR1
    expect(byId.get('O-UTIL-WIN')!.indoorRoomId).toBe('KIT'); // Utility east light -> -X into Kitchen
  });

  it('boosts & warms east window portals under morning east sun and dims cleanly at night', () => {
    const portals = computeWindowPortals(e1625Apt, e1625Cfg.building, 8);
    const livSlider = portals.find((p) => p.id === 'O-LIV-SLD')!;

    // Morning sun shining from +X (East)
    const morningEast = computePortalPhotometry(livSlider, 28, [0.88, 0.47, 0.05]);
    // Afternoon sun shining from -X (West) — East balcony only receives diffuse sky fill
    const afternoonWest = computePortalPhotometry(livSlider, 28, [-0.88, 0.47, 0.05]);
    // Deep night (-22 deg)
    const deepNight = computePortalPhotometry(livSlider, -22, [-0.5, -0.37, 0.1]);

    expect(morningEast.intensity).toBeGreaterThan(afternoonWest.intensity + 0.22);
    expect(morningEast.intensity).toBeLessThan(0.85); // gentle fill without window-edge glare
    expect(afternoonWest.intensity).toBeGreaterThan(0.22);
    expect(deepNight.intensity).toBe(0);
  });

  it('balances PointLight budget across distinct rooms first and enables shadows only on desktop hero fixtures', () => {
    const fixtures: LightFixture[] = [
      { uid: 'liv-a', roomId: 'LIV', kind: 'downlight', x: 5, z: 9, lumens: 1200, cctK: 2700 },
      { uid: 'liv-b', roomId: 'LIV', kind: 'downlight', x: 6, z: 9, lumens: 1180, cctK: 2700 },
      { uid: 'liv-c', roomId: 'LIV', kind: 'downlight', x: 5, z: 10, lumens: 1160, cctK: 2700 },
      { uid: 'din-p', roomId: 'DIN', kind: 'pendant', x: 2, z: 8, lumens: 1100, cctK: 2700 },
      { uid: 'kit-a', roomId: 'KIT', kind: 'downlight', x: 6, z: 6, lumens: 1300, cctK: 3500 },
      { uid: 'mbr-a', roomId: 'MBR', kind: 'downlight', x: 8, z: 3, lumens: 1050, cctK: 2700 },
      { uid: 'br1-a', roomId: 'BR1', kind: 'downlight', x: 3, z: 13, lumens: 950, cctK: 3000 },
      { uid: 'br2-a', roomId: 'BR2', kind: 'downlight', x: 2.5, z: 2, lumens: 900, cctK: 3000 },
    ];

    // On mobile (cap = 6), every single one of the 6 rooms gets 1 light instead of LIV hogging 3 slots!
    const mobileSel = selectActiveLightFixtures(fixtures, { mobileGpu: true });
    expect(mobileSel.activeUids.size).toBe(6);
    expect(mobileSel.shadowUids.size).toBe(0);
    for (const heroUid of ['liv-a', 'din-p', 'kit-a', 'mbr-a', 'br1-a', 'br2-a']) {
      expect(mobileSel.activeUids.has(heroUid)).toBe(true);
    }

    // On desktop (cap = 14), all 8 fixtures activate and 2 hero fixtures (including dining pendant) cast shadows
    const desktopSel = selectActiveLightFixtures(fixtures, { mobileGpu: false });
    expect(desktopSel.activeUids.size).toBe(8);
    expect(desktopSel.shadowUids.size).toBe(2);
    expect(desktopSel.shadowUids.has('din-p')).toBe(true);
    expect(desktopSel.shadowUids.has('liv-a')).toBe(true);
  });
});
