import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { CampusSiteData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { computeCampusTopViewFrame } from '../src/ui/viewControlsMath';
import { renderCampusPlanSvg } from '../src/ui/planSvg';

const campusCfgRaw = fs.readFileSync('public/layouts/bgsan/config.json', 'utf8');
const campusSiteRaw = fs.readFileSync('public/layouts/bgsan/site.json', 'utf8');
const campusCfg = JSON.parse(campusCfgRaw) as LayoutConfig;
const campusSite = JSON.parse(campusSiteRaw) as CampusSiteData;

describe('Standalone bgsan campus decoupling & privacy guarantees', () => {
  it('keeps public/layouts/bgsan/{config,site}.json completely free of E-1625 unit references', () => {
    const forbidden = [/e-1625/i, /e1625/i, /Tower E \(yours\)/i, /"hostFloor"/, /anchorAptMetres/, /apartment\.json/i];
    for (const pat of forbidden) {
      expect(pat.test(campusCfgRaw), `bgsan/config.json matched ${pat}`).toBe(false);
      expect(pat.test(campusSiteRaw), `bgsan/site.json matched ${pat}`).toBe(false);
    }

    expect(campusCfg.id).toBe('bgsan');
    expect(campusCfg.viewerMode).toBe('campus');
    expect(campusCfg.building.floorNumber).toBe(0);
    expect(campusCfg.storageKey).toBeUndefined();
    expect(campusCfg.startRoomId).toBeUndefined();

    for (const t of campusSite.towers) {
      expect(t.isHostTower).toBe(false);
      expect(t.hostFloor).toBeUndefined();
      for (const lbl of t.labels) {
        expect(lbl.text.toLowerCase()).not.toContain('yours');
      }
    }
  });

  it('computes a valid overhead top-down master plan frame covering the full 14.9-acre campus', () => {
    const top = computeCampusTopViewFrame(campusSite.siteBoundary, 0);
    expect(top.target[1]).toBe(0);
    expect(top.position[1]).toBeGreaterThanOrEqual(350);
    expect(top.position[0]).toBeCloseTo(top.target[0], 4);
    expect(Math.abs(top.position[2] - top.target[2])).toBeLessThan(0.05);
  });

  it('renders a valid procedural SVG campus master plan thumbnail for the hub directory', () => {
    const svg = renderCampusPlanSvg(campusSite);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('class="campus-boundary"');
    expect(svg).toContain('class="campus-clubhouse"');
    expect(svg).toContain('class="campus-tower"');
    expect(svg).toContain('>E</text>');
    expect(svg).not.toContain('yours');
  });
});
