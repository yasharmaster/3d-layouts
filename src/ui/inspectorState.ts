import { ceilingHeightM, unitFflM, type LayoutConfig } from '../config/layoutConfig';
import type { ApartmentData } from '../core/types';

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

/** Initial desktop/mobile drawer visibility: open on desktop, collapsed pill on mobile so 3D stays unobstructed. */
export function initialInspectorVisibility(isMobile: boolean): { desktopOpen: boolean; mobileSheet: SheetState } {
  return isMobile
    ? { desktopOpen: false, mobileSheet: 'collapsed' }
    : { desktopOpen: true, mobileSheet: 'collapsed' };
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
