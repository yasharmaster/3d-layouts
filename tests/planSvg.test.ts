import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { PLAN_PALETTE, roomFillColor } from '../src/ui/planPalette';
import { renderFloorPlanSvg } from '../src/ui/planSvg';

const root = resolve(import.meta.dirname, '..');
const bgsanApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;
const bgsanCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/config.json'), 'utf8'),
) as LayoutConfig;
const jaipurApt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/apartment.json'), 'utf8'),
) as ApartmentData;
const jaipurCfg = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/jaipur-26x46-west-facing/config.json'), 'utf8'),
) as LayoutConfig;

describe('Shared architectural floor-plan palette', () => {
  it('distinguishes living, bedrooms, kitchen, toilets, balconies, and porch', () => {
    expect(roomFillColor({ id: 'LIV', name: 'Living / Dining', type: 'room' })).toBe(PLAN_PALETTE.rooms.living);
    expect(roomFillColor({ id: 'MBR', name: 'Master Bedroom', type: 'room' })).toBe(PLAN_PALETTE.rooms.bedroom);
    expect(roomFillColor({ id: 'BR-NE', name: 'Bedroom NE', type: 'room' })).toBe(PLAN_PALETTE.rooms.bedroom);
    expect(roomFillColor({ id: 'KIT', name: 'Kitchen', type: 'room' })).toBe(PLAN_PALETTE.rooms.kitchen);
    expect(roomFillColor({ id: 'T1', name: 'Toilet 1', type: 'toilet' })).toBe(PLAN_PALETTE.rooms.toilet);
    expect(roomFillColor({ id: 'BALN', name: 'North Balcony', type: 'balcony' })).toBe(PLAN_PALETTE.rooms.balcony);
    expect(roomFillColor({ id: 'PORCH', name: 'Porch', type: 'porch' })).toBe(PLAN_PALETTE.rooms.porch);
  });
});

describe('Procedural SVG floor-plan generator (Phase 1)', () => {
  it('renders a valid bounded SVG with rooms, walls, shafts, railings, and rotated North for Brigade Sanctuary', () => {
    const svg = renderFloorPlanSvg(bgsanApt, {
      width: 340,
      height: 212,
      padPx: 14,
      shortLabels: bgsanCfg.minimapShortLabels,
    });
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('viewBox="0 0 340 212"');
    expect(svg).toContain('class="plan-outline"');
    expect(svg).toContain('class="plan-room"');
    expect(svg).toContain('class="plan-wall"');
    expect(svg).toContain('class="plan-shaft"');
    expect(svg).toContain('class="plan-rail"');
    expect(svg).toContain('class="plan-north"');
    expect(svg).toContain(`rotate(${(-bgsanApt.source.planNorthArrowDeg).toFixed(2)})`);
    expect(svg).toContain(PLAN_PALETTE.rooms.balcony);
    expect(svg).toContain(PLAN_PALETTE.rooms.bedroom);

    // Every outline polygon coordinate lies strictly inside the SVG viewBox
    const ptsMatch = svg.match(/points="([^"]+)"/);
    expect(ptsMatch).not.toBeNull();
    for (const pair of ptsMatch![1].split(' ')) {
      const [x, y] = pair.split(',').map(Number);
      expect(x).toBeGreaterThanOrEqual(13.5);
      expect(x).toBeLessThanOrEqual(326.5);
      expect(y).toBeGreaterThanOrEqual(13.5);
      expect(y).toBeLessThanOrEqual(198.5);
    }
  });

  it('renders OTS cutouts and stair treads for Jaipur 26×46 independent house', () => {
    const svg = renderFloorPlanSvg(jaipurApt, {
      width: 340,
      height: 212,
      padPx: 14,
      shortLabels: jaipurCfg.minimapShortLabels,
    });
    expect(svg).toContain('class="plan-ots"');
    expect(svg).toContain('class="plan-stair"');
    expect(svg).toContain(`rotate(${(-jaipurApt.source.planNorthArrowDeg).toFixed(2)})`);
    expect(svg).toContain(PLAN_PALETTE.rooms.porch);
  });

  it('respects showLabels=false and showNorth=false options', () => {
    const svg = renderFloorPlanSvg(bgsanApt, { showLabels: false, showNorth: false });
    expect(svg).not.toContain('class="plan-label"');
    expect(svg).not.toContain('class="plan-north"');
  });
});
