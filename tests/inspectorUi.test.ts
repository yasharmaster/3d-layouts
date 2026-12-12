import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ApartmentData, CampusSiteData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import {
  bearingToCardinal,
  buildArchitecturalSpecs,
  buildCampusSpecs,
  clampMobileSheetDragOffset,
  formatOrdinal,
  initialInspectorVisibility,
  nextMobileSheetState,
  resolveMobileSheetSwipe,
  shouldCollapseInspectorOnNavigate,
} from '../src/ui/inspectorState';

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

describe('Inspector ordinal & bearing helpers (Phase 4)', () => {
  it('formats English floor ordinals accurately without 21th/22th/23th bugs', () => {
    expect(formatOrdinal(1)).toBe('1st');
    expect(formatOrdinal(2)).toBe('2nd');
    expect(formatOrdinal(3)).toBe('3rd');
    expect(formatOrdinal(4)).toBe('4th');
    expect(formatOrdinal(11)).toBe('11th');
    expect(formatOrdinal(12)).toBe('12th');
    expect(formatOrdinal(13)).toBe('13th');
    expect(formatOrdinal(16)).toBe('16th');
    expect(formatOrdinal(21)).toBe('21st');
    expect(formatOrdinal(22)).toBe('22nd');
    expect(formatOrdinal(23)).toBe('23rd');
    expect(formatOrdinal(27)).toBe('27th');
  });

  it('converts azimuth bearings to 8-point cardinal labels', () => {
    expect(bearingToCardinal(0)).toBe('N');
    expect(bearingToCardinal(8.871)).toBe('N');
    expect(bearingToCardinal(90)).toBe('E');
    expect(bearingToCardinal(270)).toBe('W');
    expect(bearingToCardinal(355)).toBe('N');
  });
});

describe('Architectural spec card builder (Phase 4)', () => {
  it('builds high-rise floor height, carpet, saleable, and orientation specs for Brigade Sanctuary', () => {
    const specs = buildArchitecturalSpecs(bgsanCfg, bgsanApt, bgsanApt.source.planNorthArrowDeg);
    const byLabel = new Map(specs.map((s) => [s.label, s.value]));
    expect(byLabel.get('Floor height')).toContain('16th');
    expect(byLabel.get('Clear ceiling')).toBe('2.85 m');
    expect(byLabel.get('Carpet area')).toBe('102.7 m²');
    expect(byLabel.get('Saleable area')).toContain('sq ft');
    expect(byLabel.get('Plan-up faces')).toContain('8.9° N');
  });

  it('builds ground-floor plinth, plot area, and due-East bearing specs for Jaipur Residence', () => {
    const specs = buildArchitecturalSpecs(jaipurCfg, jaipurApt, jaipurApt.source.planNorthArrowDeg);
    const byLabel = new Map(specs.map((s) => [s.label, s.value]));
    expect(byLabel.get('Plinth level')).toContain('Ground');
    expect(byLabel.get('Plinth level')).toContain('0.76 m');
    expect(byLabel.get('Plot area')).toBe('1,196 sq ft');
    expect(byLabel.get('Plan-up faces')).toBe('90.0° E');
  });

  it('builds standalone campus specs for Brigade Sanctuary (bgsan) without unit-specific fields', () => {
    const campusCfg = JSON.parse(readFileSync(resolve(root, 'public/layouts/bgsan/config.json'), 'utf8')) as LayoutConfig;
    const campusSite = JSON.parse(readFileSync(resolve(root, 'public/layouts/bgsan/site.json'), 'utf8')) as CampusSiteData;
    const specs = buildCampusSpecs(campusCfg, campusSite, campusSite.calibration.planNorthArrowDeg);
    const byLabel = new Map(specs.map((s) => [s.label, s.value]));
    expect(byLabel.get('Site area')).toContain('60,399');
    expect(byLabel.get('Site area')).toContain('14.9 ac');
    expect(byLabel.get('Towers')).toContain('8');
    expect(byLabel.get('Tower height')).toBe('83.7 m');
    expect(byLabel.get('Amenities')).toBe('31 Master Plan');
    expect(byLabel.get('Plan-up faces')).toContain('8.9° N');
  });
});

describe('Inspector desktop & mobile bottom-sheet state machine (Phase 4)', () => {
  it('opens on desktop/landscape tablet and starts collapsed on mobile & narrow portrait tablet', () => {
    expect(initialInspectorVisibility(false)).toEqual({ desktopOpen: true, mobileSheet: 'collapsed' });
    expect(initialInspectorVisibility(false, false)).toEqual({ desktopOpen: true, mobileSheet: 'collapsed' });
    expect(initialInspectorVisibility(false, true)).toEqual({ desktopOpen: false, mobileSheet: 'collapsed' });
    expect(initialInspectorVisibility(true)).toEqual({ desktopOpen: false, mobileSheet: 'collapsed' });
  });

  it('auto-collapses mobile sheets on navigation and tablet drawers when stepping inside', () => {
    expect(
      shouldCollapseInspectorOnNavigate({ isMobile: true, isTouch: true, isNarrowTablet: false, action: 'walk' }),
    ).toBe('mobile-sheet');
    expect(
      shouldCollapseInspectorOnNavigate({ isMobile: true, isTouch: true, isNarrowTablet: false, action: 'orbit' }),
    ).toBe('mobile-sheet');
    // iPad landscape (touch, not narrow) collapses drawer when stepping inside, stays open in orbit
    expect(
      shouldCollapseInspectorOnNavigate({ isMobile: false, isTouch: true, isNarrowTablet: false, action: 'walk' }),
    ).toBe('desktop-drawer');
    expect(
      shouldCollapseInspectorOnNavigate({ isMobile: false, isTouch: true, isNarrowTablet: false, action: 'orbit' }),
    ).toBe('none');
    // iPad portrait (narrow tablet) collapses drawer on both walk and orbit view jumps
    expect(
      shouldCollapseInspectorOnNavigate({ isMobile: false, isTouch: true, isNarrowTablet: true, action: 'orbit' }),
    ).toBe('desktop-drawer');
    // Laptop (fine pointer, wide) keeps Inspector open
    expect(
      shouldCollapseInspectorOnNavigate({ isMobile: false, isTouch: false, isNarrowTablet: false, action: 'walk' }),
    ).toBe('none');
  });

  it('cycles mobile sheet states cleanly across toggle, openTab, expand, and collapse', () => {
    expect(nextMobileSheetState('collapsed', 'toggle')).toBe('half');
    expect(nextMobileSheetState('half', 'toggle')).toBe('full');
    expect(nextMobileSheetState('full', 'toggle')).toBe('collapsed');
    expect(nextMobileSheetState('collapsed', 'openTab')).toBe('half');
    expect(nextMobileSheetState('half', 'openTab')).toBe('half');
    expect(nextMobileSheetState('full', 'openTab')).toBe('full');
    expect(nextMobileSheetState('half', 'expand')).toBe('full');
    expect(nextMobileSheetState('full', 'collapse')).toBe('collapsed');
  });

  it('resolves vertical touch-swipe gestures across collapsed, half, and full snap states', () => {
    // Moderate swipe up expands one step; fast flick or long drag jumps collapsed -> full
    expect(resolveMobileSheetSwipe('collapsed', -52, -0.15)).toBe('half');
    expect(resolveMobileSheetSwipe('collapsed', -20, -0.45)).toBe('half');
    expect(resolveMobileSheetSwipe('collapsed', -210, -0.3)).toBe('full');
    expect(resolveMobileSheetSwipe('collapsed', -65, -1.1)).toBe('full');
    expect(resolveMobileSheetSwipe('half', -48, -0.2)).toBe('full');
    expect(resolveMobileSheetSwipe('full', -80, -0.5)).toBe('full');

    // Moderate swipe down shrinks one step; fast flick or long drag collapses full -> collapsed
    expect(resolveMobileSheetSwipe('full', 55, 0.15)).toBe('half');
    expect(resolveMobileSheetSwipe('full', 20, 0.45)).toBe('half');
    expect(resolveMobileSheetSwipe('full', 210, 0.3)).toBe('collapsed');
    expect(resolveMobileSheetSwipe('full', 70, 1.05)).toBe('collapsed');
    expect(resolveMobileSheetSwipe('half', 48, 0.2)).toBe('collapsed');
    expect(resolveMobileSheetSwipe('collapsed', 60, 0.4)).toBe('collapsed');

    // Small, slow micro-drags snap back to current state
    expect(resolveMobileSheetSwipe('collapsed', -16, -0.05)).toBe('collapsed');
    expect(resolveMobileSheetSwipe('half', 18, 0.08)).toBe('half');
    expect(resolveMobileSheetSwipe('full', 22, 0.1)).toBe('full');
  });

  it('rubber-bands overscroll drag offsets smoothly at top and bottom bounds', () => {
    expect(clampMobileSheetDragOffset('full', -200)).toBe(-24);
    expect(clampMobileSheetDragOffset('full', 120)).toBe(120);
    expect(clampMobileSheetDragOffset('collapsed', 200)).toBe(16);
    expect(clampMobileSheetDragOffset('collapsed', -100)).toBeCloseTo(-55, 5);
    expect(clampMobileSheetDragOffset('half', 90)).toBe(90);
    expect(clampMobileSheetDragOffset('half', -100)).toBeCloseTo(-55, 5);
  });

  it('enforces WCAG 2.2 >= 24x24px close button targets and touch-action: none on mobile sheet drag handle', () => {
    const mainCss = readFileSync(resolve(root, 'src/styles/main.css'), 'utf8');
    const insCss = readFileSync(resolve(root, 'src/styles/inspector.css'), 'utf8');
    expect(insCss).toContain('touch-action: none');
    expect(insCss).toContain('.inspector.is-dragging');
    expect(mainCss).not.toContain('width: 20px;\n  height: 20px;');
    expect(mainCss).toContain('min-width: 34px');
  });
});
