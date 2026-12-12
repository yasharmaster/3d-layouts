import { ceilingHeightM, unitFflM, type LayoutConfig } from '../config/layoutConfig';
import type { ApartmentData, CampusSiteData } from '../core/types';
import { buildCampusAmenityEntries } from './campusExplorerState';
import {
  DEFAULT_UNIT_SYSTEM,
  SQFT_PER_M2,
  formatArea,
  formatElevation,
  type UnitSystem,
} from './units';

export type InspectorTab = 'explore' | 'sun' | 'interiors' | 'layers';
export type SheetState = 'collapsed' | 'half' | 'full';

export interface ArchitecturalSpec {
  label: string;
  value: string;
}

/** Safe English ordinal formatter (1st, 2nd, 3rd, 11th, 12th, 13th, 16th, 21st, 22nd, 23rd). */
export function formatOrdinal(n: number): string {
  const abs = Math.abs(Math.trunc(n));
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = abs % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

/** Convert a true azimuth bearing in degrees into an 8-point compass direction. */
export function bearingToCardinal(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(norm / 45) % 8];
}

/**
 * Derive a compact 2-column architectural telemetry spec grid for any layout
 * (supporting both high-rise campus floors and independent ground-floor plots).
 */
export function buildArchitecturalSpecs(
  config: LayoutConfig,
  data: ApartmentData,
  planUpAzimuth: number,
  units: UnitSystem = DEFAULT_UNIT_SYSTEM,
): ArchitecturalSpec[] {
  const b = config.building;
  const ceilH = ceilingHeightM(b);
  const ffl = unitFflM(b);

  const levelSpec: ArchitecturalSpec =
    b.floorNumber > 0
      ? { label: 'Floor height', value: `${formatOrdinal(b.floorNumber)} · ${formatElevation(ffl, units, 'feet-decimal')}` }
      : { label: 'Plinth level', value: `Ground · ${formatElevation(b.plinthHeightM ?? 0, units, 'feet-inches')}` };

  const superBuiltUpM2 = data.schedule.superBuiltUpSqft / SQFT_PER_M2;
  const saleableValue =
    units === 'imperial'
      ? `${Math.round(data.schedule.superBuiltUpSqft).toLocaleString('en-US')} sq ft`
      : formatArea(superBuiltUpM2, 'metric');

  const specs: ArchitecturalSpec[] = [
    levelSpec,
    { label: 'Clear ceiling', value: formatElevation(ceilH, units, 'feet-inches') },
    { label: 'Carpet area', value: formatArea(data.schedule.carpetM2, units) },
    {
      label: b.floorNumber > 0 ? 'Saleable area' : 'Plot area',
      value: saleableValue,
    },
  ];

  if (data.schedule.balconyCarpetM2 > 0) {
    specs.push({ label: 'Outdoor / balc.', value: formatArea(data.schedule.balconyCarpetM2, units) });
  }
  specs.push({
    label: 'Plan-up faces',
    value: `${planUpAzimuth.toFixed(1)}° ${bearingToCardinal(planUpAzimuth)}`,
  });

  return specs;
}

/**
 * Derive a compact 2-column architectural telemetry spec grid for a standalone campus explorer.
 */
export function buildCampusSpecs(
  config: LayoutConfig,
  site: CampusSiteData,
  planUpAzimuth: number,
  units: UnitSystem = DEFAULT_UNIT_SYSTEM,
): ArchitecturalSpec[] {
  const areaM2 = site.calibration.sanctionTotalSiteAreaM2;
  const acres = areaM2 / 4046.8564224;
  const towerLabelCount = site.towers.reduce((sum, t) => sum + Math.max(1, t.labels.length), 0);
  const maxHeightM = Math.max(...site.towers.map((t) => t.sanctionHeightM));
  const amenityCount = buildCampusAmenityEntries(site).length;

  const siteAreaValue =
    units === 'imperial'
      ? `${acres.toFixed(1)} ac (${Math.round(areaM2 * SQFT_PER_M2).toLocaleString('en-US')} sq ft)`
      : `${Math.round(areaM2).toLocaleString('en-US')} m² (${acres.toFixed(1)} ac)`;

  return [
    { label: 'Site area', value: siteAreaValue },
    { label: 'Towers', value: `${towerLabelCount} (2B+G+${config.building.totalFloors})` },
    { label: 'Tower height', value: formatElevation(maxHeightM, units, 'feet-decimal') },
    { label: 'Clubhouse', value: `G+2 · ${formatElevation(site.clubhouse.heightM, units, 'feet-decimal')}` },
    { label: 'Amenities', value: `${amenityCount} Master Plan` },
    { label: 'Plan-up faces', value: `${planUpAzimuth.toFixed(1)}° ${bearingToCardinal(planUpAzimuth)}` },
  ];
}

/** Initial desktop/tablet/mobile drawer visibility: open on wide desktop/landscape tablet, collapsed on mobile & narrow portrait tablet. */
export function initialInspectorVisibility(
  isMobile: boolean,
  isNarrowTablet = false,
): { desktopOpen: boolean; mobileSheet: SheetState } {
  return isMobile || isNarrowTablet
    ? { desktopOpen: false, mobileSheet: 'collapsed' }
    : { desktopOpen: true, mobileSheet: 'collapsed' };
}

/** Decide whether navigating to a view/room should auto-collapse an obstructing overlay drawer/sheet. */
export function shouldCollapseInspectorOnNavigate(opts: {
  isMobile: boolean;
  isTouch: boolean;
  isNarrowTablet: boolean;
  action: 'walk' | 'orbit';
}): 'mobile-sheet' | 'desktop-drawer' | 'none' {
  if (opts.isMobile) return 'mobile-sheet';
  if (opts.action === 'walk' && (opts.isTouch || opts.isNarrowTablet)) return 'desktop-drawer';
  if (opts.action === 'orbit' && opts.isNarrowTablet) return 'desktop-drawer';
  return 'none';
}

/** Pure transition table for the mobile bottom sheet snap states. */
export function nextMobileSheetState(
  current: SheetState,
  action: 'toggle' | 'expand' | 'collapse' | 'openTab',
): SheetState {
  if (action === 'collapse') return 'collapsed';
  if (action === 'openTab') return current === 'collapsed' ? 'half' : current;
  if (action === 'expand') return current === 'collapsed' ? 'half' : 'full';
  // toggle cycle: collapsed -> half -> full -> collapsed
  if (current === 'collapsed') return 'half';
  if (current === 'half') return 'full';
  return 'collapsed';
}

const SHEET_SWIPE_DIST_PX = 36;
const SHEET_LONG_SWIPE_DIST_PX = 180;
const SHEET_SWIPE_VEL_PX_PER_MS = 0.35;
const SHEET_FLICK_FULL_VEL_PX_PER_MS = 0.9;

/**
 * Resolve the destination mobile bottom-sheet snap state after a vertical drag/swipe gesture.
 * `dyPx` and `velocityPxPerMs` follow screen coordinates (negative = swipe up, positive = swipe down).
 */
export function resolveMobileSheetSwipe(
  current: SheetState,
  dyPx: number,
  velocityPxPerMs = 0,
): SheetState {
  const swipedUp = dyPx <= -SHEET_SWIPE_DIST_PX || velocityPxPerMs <= -SHEET_SWIPE_VEL_PX_PER_MS;
  const swipedDown = dyPx >= SHEET_SWIPE_DIST_PX || velocityPxPerMs >= SHEET_SWIPE_VEL_PX_PER_MS;

  if (swipedUp && !swipedDown) {
    if (current === 'collapsed') {
      const fastOrLong =
        dyPx <= -SHEET_LONG_SWIPE_DIST_PX || velocityPxPerMs <= -SHEET_FLICK_FULL_VEL_PX_PER_MS;
      return fastOrLong ? 'full' : 'half';
    }
    return 'full';
  }

  if (swipedDown && !swipedUp) {
    if (current === 'full') {
      const fastOrLong =
        dyPx >= SHEET_LONG_SWIPE_DIST_PX || velocityPxPerMs >= SHEET_FLICK_FULL_VEL_PX_PER_MS;
      return fastOrLong ? 'collapsed' : 'half';
    }
    return 'collapsed';
  }

  return current;
}

/**
 * Compute a damped / rubber-banded live vertical `translateY` preview offset (in CSS px)
 * while the user is actively dragging the mobile bottom sheet.
 */
export function clampMobileSheetDragOffset(current: SheetState, dyPx: number): number {
  if (current === 'full') {
    return dyPx < 0 ? Math.max(-24, dyPx * 0.18) : Math.min(480, dyPx);
  }
  if (current === 'half') {
    return dyPx < 0 ? Math.max(-180, dyPx * 0.55) : Math.min(340, dyPx);
  }
  // collapsed
  return dyPx < 0 ? Math.max(-140, dyPx * 0.55) : Math.min(16, dyPx * 0.18);
}
