import type { CampusCameraFrame, CampusSiteData, HostTowerOverlay, SiteAmenity, SiteCourt } from '../core/types';

export type CampusAmenityGroupKey =
  | 'arrival-eco'
  | 'spine-clubhouse'
  | 'courtyard-play'
  | 'sports'
  | 'parking-services';

export interface CampusAmenityGroupMeta {
  key: CampusAmenityGroupKey;
  title: string;
  color: string;
}

export const CAMPUS_AMENITY_GROUPS: CampusAmenityGroupMeta[] = [
  { key: 'arrival-eco', title: 'Arrival & Eco-Park', color: '#0f766e' },
  { key: 'spine-clubhouse', title: 'Clubhouse & North Spine', color: '#b45309' },
  { key: 'courtyard-play', title: 'Central Courtyard & Play', color: '#c2410c' },
  { key: 'sports', title: 'Sports & Fitness', color: '#15803d' },
  { key: 'parking-services', title: 'Parking & Services', color: '#475569' },
];

export interface CampusAmenityEntry {
  id: string;
  number: number;
  badgeLabel: string;
  name: string;
  groupKey: CampusAmenityGroupKey;
  badgeColor: string;
  labelAt: [number, number];
  pinHeightAboveGroundM: number;
  cameraFrame: CampusCameraFrame;
}

export interface CampusAmenityGroup {
  meta: CampusAmenityGroupMeta;
  items: CampusAmenityEntry[];
}

export interface CampusZonePreset {
  id: string;
  label: string;
  cameraFrame: CampusCameraFrame;
}

const GROUP_COLOR: Record<CampusAmenityGroupKey, string> = Object.fromEntries(
  CAMPUS_AMENITY_GROUPS.map((g) => [g.key, g.color]),
) as Record<CampusAmenityGroupKey, string>;

export function groupKeyForAmenityNumber(num: number): CampusAmenityGroupKey {
  if (num === 4 || num === 5 || num === 24) return 'parking-services';
  if (num <= 3 || num >= 26) return 'arrival-eco';
  if (num >= 6 && num <= 13) return 'spine-clubhouse';
  if (num === 14 || num === 15 || num === 16 || num === 21) return 'courtyard-play';
  return 'sports';
}

function defaultFrameAt(cx: number, cz: number): CampusCameraFrame {
  return {
    target: [cx, 2, cz],
    position: [cx + 26, 28, cz + 30],
  };
}

function pinHeightForNumber(num: number): number {
  if (num === 3) return 14.5; // Clock Tower (12 m)
  if (num === 13) return 11.5; // Flag Post (9.5 m)
  if (num === 27) return 12.5; // Wooded Area tall canopy
  if (num === 6) return 10.0; // Tropical Island palms
  if (num === 17 || num === 18 || num === 20) return 9.5; // Floodlit sports courts
  return 6.8;
}

/** Collects and sorts all 31 numbered Master Plan items from `site.amenities` and `site.courts`. */
export function buildCampusAmenityEntries(site: CampusSiteData): CampusAmenityEntry[] {
  const entries: CampusAmenityEntry[] = [];

  for (const a of site.amenities ?? []) {
    const groupKey = groupKeyForAmenityNumber(a.number);
    entries.push({
      id: a.id,
      number: a.number,
      badgeLabel: `#${a.number}`,
      name: a.name,
      groupKey,
      badgeColor: GROUP_COLOR[groupKey],
      labelAt: a.labelAt,
      pinHeightAboveGroundM: pinHeightForNumber(a.number),
      cameraFrame: a.cameraFrame ?? defaultFrameAt(a.labelAt[0], a.labelAt[1]),
    });
  }

  for (const c of site.courts) {
    if (typeof c.number !== 'number') continue;
    const cx = Math.round(((c.x0 + c.x1) / 2) * 100) / 100;
    const cz = Math.round(((c.z0 + c.z1) / 2) * 100) / 100;
    const groupKey = groupKeyForAmenityNumber(c.number);
    entries.push({
      id: c.id,
      number: c.number,
      badgeLabel: `#${c.number}`,
      name: c.name,
      groupKey,
      badgeColor: GROUP_COLOR[groupKey],
      labelAt: [cx, cz],
      pinHeightAboveGroundM: pinHeightForNumber(c.number),
      cameraFrame: c.cameraFrame ?? defaultFrameAt(cx, cz),
    });
  }

  entries.sort((a, b) => a.number - b.number);
  return entries;
}

/** Groups all campus amenities into the 5 geographical Inspector sections. */
export function groupCampusAmenities(site: CampusSiteData): CampusAmenityGroup[] {
  const entries = buildCampusAmenityEntries(site);
  const byKey = new Map<CampusAmenityGroupKey, CampusAmenityEntry[]>();
  for (const g of CAMPUS_AMENITY_GROUPS) byKey.set(g.key, []);
  for (const item of entries) {
    byKey.get(item.groupKey)?.push(item);
  }
  return CAMPUS_AMENITY_GROUPS.map((meta) => ({
    meta,
    items: byKey.get(meta.key) ?? [],
  })).filter((g) => g.items.length > 0);
}

/** Curated campus zone camera presets (ground-relative Y, guaranteed clear of all 84 m towers). */
export function buildCampusZonePresets(): CampusZonePreset[] {
  return [
    {
      id: 'full-campus',
      label: 'Full Campus',
      cameraFrame: { target: [-95, 12, -12], position: [-165, 195, 225] },
    },
    {
      id: 'eco-park',
      label: 'Eco-Park & Pond',
      cameraFrame: { target: [-260, 4, -36], position: [-332, 66, 46] },
    },
    {
      id: 'clubhouse-pools',
      label: 'Clubhouse & Pools',
      cameraFrame: { target: [-186, 6, -48], position: [-252, 54, -52] },
    },
    {
      id: 'north-spine',
      label: 'North Spine',
      cameraFrame: { target: [-64, 2, -56], position: [-24, 58, -42] },
    },
    {
      id: 'courtyard-sports',
      label: 'Courtyard & Sports',
      cameraFrame: { target: [-36, 3, 52], position: [34, 66, 122] },
    },
    {
      id: 'east-courts',
      label: 'East Courts',
      cameraFrame: { target: [42, 3, 29], position: [96, 44, 58] },
    },
  ];
}

/** Converts a ground-relative `CampusCameraFrame` into world-space orbit `{ target, position }`. */
export function resolveWorldCameraFrame(
  frame: CampusCameraFrame,
  yGnd: number,
): { target: [number, number, number]; position: [number, number, number] } {
  return {
    target: [frame.target[0], yGnd + frame.target[1], frame.target[2]],
    position: [frame.position[0], yGnd + frame.position[1], frame.position[2]],
  };
}

/**
 * Merges a unit-specific host-tower overlay (e.g. Tower E's Floor-16 cutout) into canonical
 * CampusSiteData without mutating the shared input object.
 */
export function mergeHostTowerOverlay(site: CampusSiteData, overlay: HostTowerOverlay): CampusSiteData {
  return {
    ...site,
    towers: site.towers.map((t) =>
      t.id === overlay.towerId
        ? {
            ...t,
            isHostTower: overlay.isHostTower,
            hostFloor: overlay.hostFloor,
            labels: overlay.labels ?? t.labels,
          }
        : t,
    ),
  };
}

/**
 * Visibility state rule for compact `#1–#31` numbered campus amenity pins:
 * - In standalone campus mode (`campusOnly: true`), pins follow the user toggle at every zoom level.
 * - In unit+campus mode, visible only when enabled AND viewing in Orbit mode from >= 40 m away.
 */
export function shouldShowAmenityPins(opts: {
  pinsEnabled: boolean;
  mode: 'walk' | 'orbit';
  distFromAptM: number;
  campusOnly?: boolean;
}): boolean {
  if (opts.campusOnly) return opts.pinsEnabled;
  return opts.pinsEnabled && opts.mode === 'orbit' && opts.distFromAptM >= 40;
}

export type { SiteAmenity, SiteCourt };
