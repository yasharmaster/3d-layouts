import { ceilingHeightM, unitFflM, type LayoutConfig } from '../config/layoutConfig';
import type { ApartmentData, CampusSiteData } from '../core/types';
import { buildCampusAmenityEntries } from './campusExplorerState';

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
): ArchitecturalSpec[] {
  const b = config.building;
  const ceilH = ceilingHeightM(b);
  const ffl = unitFflM(b);

  const levelSpec: ArchitecturalSpec =
    b.floorNumber > 0
      ? { label: 'Floor height', value: `${formatOrdinal(b.floorNumber)} · ${ffl.toFixed(1)} m` }
      : { label: 'Plinth level', value: `Ground · ${(b.plinthHeightM ?? 0).toFixed(2)} m` };

  const specs: ArchitecturalSpec[] = [
    levelSpec,
    { label: 'Clear ceiling', value: `${ceilH.toFixed(2)} m` },
    { label: 'Carpet area', value: `${data.schedule.carpetM2.toFixed(1)} m²` },
    {
      label: b.floorNumber > 0 ? 'Saleable area' : 'Plot area',
      value: `${Math.round(data.schedule.superBuiltUpSqft).toLocaleString('en-US')} sq ft`,
    },
  ];

  if (data.schedule.balconyCarpetM2 > 0) {
    specs.push({ label: 'Outdoor / balc.', value: `${data.schedule.balconyCarpetM2.toFixed(1)} m²` });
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
): ArchitecturalSpec[] {
  const areaM2 = site.calibration.sanctionTotalSiteAreaM2;
  const acres = areaM2 / 4046.8564224;
  const towerLabelCount = site.towers.reduce((sum, t) => sum + Math.max(1, t.labels.length), 0);
  const maxHeightM = Math.max(...site.towers.map((t) => t.sanctionHeightM));
  const amenityCount = buildCampusAmenityEntries(site).length;

  return [
    { label: 'Site area', value: `${Math.round(areaM2).toLocaleString('en-US')} m² (${acres.toFixed(1)} ac)` },
    { label: 'Towers', value: `${towerLabelCount} (2B+G+${config.building.totalFloors})` },
    { label: 'Tower height', value: `${maxHeightM.toFixed(1)} m` },
    { label: 'Clubhouse', value: `G+2 · ${site.clubhouse.heightM.toFixed(1)} m` },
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
