import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData, PlanRect } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { buildArchitecturalTrim, SKIRTING_HEIGHT_M } from '../src/geometry/architecturalTrim';

const root = resolve(import.meta.dirname, '..');
const e1625Apt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const e1625Cfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;

function boxesOverlapXZ(
  a: { min: [number, number, number]; max: [number, number, number] },
  r: PlanRect,
  eps = 0.01,
): boolean {
  return a.max[0] > r.x0 + eps && a.min[0] < r.x1 - eps && a.max[2] > r.z0 + eps && a.min[2] < r.z1 - eps;
}

describe('Architectural shell trim: skirting, door architraves, mullions & railing clamps (Phase 2A)', () => {
  const trims = buildArchitecturalTrim(e1625Apt, e1625Cfg.building);

  it('generates skirting boards, door frames, main-door pull hardware, window mullions, and balcony railing clamps', () => {
    const byKind = new Map<string, number>();
    for (const t of trims) {
      byKind.set(t.kind, (byKind.get(t.kind) ?? 0) + 1);
      expect(t.max[0]).toBeGreaterThan(t.min[0]);
      expect(t.max[1]).toBeGreaterThan(t.min[1]);
      expect(t.max[2]).toBeGreaterThan(t.min[2]);
    }

    expect(byKind.get('skirting') ?? 0).toBeGreaterThanOrEqual(20);
    expect(byKind.get('door-frame') ?? 0).toBeGreaterThanOrEqual(24); // 8+ doors × 3 pieces
    expect(byKind.get('door-panel') ?? 0).toBeGreaterThanOrEqual(4); // D-MAIN veneer panels
    expect(byKind.get('door-hardware') ?? 0).toBeGreaterThanOrEqual(2); // D-MAIN pull handles
    expect(byKind.get('window-frame') ?? 0).toBeGreaterThanOrEqual(30); // windows + sliders + ventilators
    expect(byKind.get('rail-clamp') ?? 0).toBeGreaterThanOrEqual(12); // balcony posts & spigots
  });

  it('clips 80 mm skirting cleanly across full-height doorways, sliding doors, passages, toilets, and balconies', () => {
    const skirtings = trims.filter((t) => t.kind === 'skirting');
    const floorOpenings = e1625Apt.openings.filter(
      (o) => o.kind === 'door' || o.kind === 'sliding-door' || o.kind === 'passage',
    );
    const wetOrOutdoor = e1625Apt.rooms.filter((r) => r.type === 'toilet' || r.type === 'balcony');

    for (const sk of skirtings) {
      expect(sk.max[1] - sk.min[1]).toBeCloseTo(SKIRTING_HEIGHT_M, 4);
      // Skirting must NEVER cross the clear passage of a door, balcony slider, or kitchen opening
      for (const op of floorOpenings) {
        expect(
          boxesOverlapXZ(sk, op, 0.015),
          `skirting ${sk.id} crosses floor opening ${op.id}`,
        ).toBe(false);
      }
      // Skirting must NEVER protrude into tiled wet toilets or outdoor balconies
      for (const rm of wetOrOutdoor) {
        expect(
          boxesOverlapXZ(sk, rm, 0.002),
          `skirting ${sk.id} protrudes into ${rm.type} ${rm.id}`,
        ).toBe(false);
      }
    }
  });

  it('adds central interlock meeting stiles on sliding balcony doors and intermediate mullions on wide windows', () => {
    const ids = new Set(trims.map((t) => t.id));
    expect(ids.has('trim:O-LIV-SLD:interlock')).toBe(true);
    expect(ids.has('trim:O-MBR-SLD:interlock')).toBe(true);
    expect(ids.has('trim:O-BR1-WIN:mul-1')).toBe(true);
    expect(ids.has('trim:O-BR2-WIN:mul-1')).toBe(true);
    expect(ids.has('trim:D-MAIN:head')).toBe(true);
  });
});
