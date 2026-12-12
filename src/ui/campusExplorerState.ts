import type {
  CampusCameraFrame,
  CampusSiteData,
  HostTowerOverlay,
  PlanRect,
  SiteAmenity,
  SiteCourt,
} from '../core/types';
import { formatArea, formatElevation, type UnitSystem } from './units';

export type CampusAmenityGroupKey =
  | 'arrival-eco'
  | 'spine-clubhouse'
  | 'courtyard-play'
  | 'sports'
  | 'parking-services';

export type CampusCategoryFilter = 'all' | CampusAmenityGroupKey;

export interface CampusAmenityGroupMeta {
  key: CampusAmenityGroupKey;
  title: string;
  shortLabel: string;
  color: string;
}

export const CAMPUS_AMENITY_GROUPS: CampusAmenityGroupMeta[] = [
  { key: 'arrival-eco', title: 'Arrival & Eco-Park', shortLabel: 'Arrival & Eco', color: '#0f766e' },
  { key: 'spine-clubhouse', title: 'Clubhouse & North Spine', shortLabel: 'Club & Spine', color: '#b45309' },
  { key: 'courtyard-play', title: 'Central Courtyard & Play', shortLabel: 'Courtyard & Play', color: '#c2410c' },
  { key: 'sports', title: 'Sports & Fitness', shortLabel: 'Sports', color: '#15803d' },
  { key: 'parking-services', title: 'Parking & Services', shortLabel: 'Parking & Civic', color: '#475569' },
];

export interface CampusCategoryChipMeta {
  key: CampusCategoryFilter;
  label: string;
  color?: string;
}

export const CAMPUS_CATEGORY_FILTERS: CampusCategoryChipMeta[] = [
  { key: 'all', label: 'All' },
  ...CAMPUS_AMENITY_GROUPS.map((g) => ({ key: g.key, label: g.shortLabel, color: g.color })),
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

export interface CampusBuildingEntry {
  kind: 'tower' | 'clubhouse';
  id: string;
  name: string;
  badgeLabel: string;
  badgeColor: string;
  center: [number, number];
  heightM: number;
  floorsLabel: string;
  footprintM2: number;
  typicalFloorBuaM2?: number;
  wingCount: number;
  cameraFrame: CampusCameraFrame;
}

export type CampusSelection =
  | { kind: 'amenity'; entry: CampusAmenityEntry; groupTitle: string }
  | { kind: 'building'; building: CampusBuildingEntry };

export interface CampusInfoCardSpec {
  label: string;
  value: string;
}

export interface CampusInfoCardModel {
  badge: string;
  badgeColor: string;
  title: string;
  subtitle: string;
  specs: CampusInfoCardSpec[];
  cameraFrame: CampusCameraFrame;
  ring: {
    x: number;
    z: number;
    radiusM: number;
    color: string;
  };
}

const GROUP_COLOR: Record<CampusAmenityGroupKey, string> = Object.fromEntries(
  CAMPUS_AMENITY_GROUPS.map((g) => [g.key, g.color]),
) as Record<CampusAmenityGroupKey, string>;

const GROUP_TITLE: Record<CampusAmenityGroupKey, string> = Object.fromEntries(
  CAMPUS_AMENITY_GROUPS.map((g) => [g.key, g.title]),
) as Record<CampusAmenityGroupKey, string>;

export function groupKeyForAmenityNumber(num: number): CampusAmenityGroupKey {
  if (num === 4 || num === 5 || num === 24) return 'parking-services';
  if (num <= 3 || num >= 26) return 'arrival-eco';
  if (num >= 6 && num <= 13) return 'spine-clubhouse';
  if (num === 14 || num === 15 || num === 16 || num === 21) return 'courtyard-play';
  return 'sports';
}

export function groupTitleForKey(key: CampusAmenityGroupKey): string {
  return GROUP_TITLE[key];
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

/** Evaluates whether a campus amenity matches the active category chip + search query. */
export function matchesCampusAmenityFilter(
  entry: CampusAmenityEntry,
  category: CampusCategoryFilter,
  query: string,
): boolean {
  if (category !== 'all' && entry.groupKey !== category) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = `${entry.number} #${entry.number} ${entry.name} ${GROUP_TITLE[entry.groupKey]}`.toLowerCase();
  return haystack.includes(q);
}

function polygonSignedAreaM2(poly: [number, number][]): number {
  let acc = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    acc += x0 * z1 - x1 * z0;
  }
  return Math.abs(acc) * 0.5;
}

function boxesCentroid(boxes: PlanRect[], fallback: [number, number]): [number, number] {
  if (boxes.length === 0) return fallback;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x0, b.x1);
    maxX = Math.max(maxX, b.x0, b.x1);
    minZ = Math.min(minZ, b.z0, b.z1);
    maxZ = Math.max(maxZ, b.z0, b.z1);
  }
  return [Math.round(((minX + maxX) / 2) * 100) / 100, Math.round(((minZ + maxZ) / 2) * 100) / 100];
}

function segmentHitsTowerBox(
  p: [number, number, number],
  q: [number, number, number],
  b: PlanRect,
  yMax: number,
): boolean {
  const mins = [Math.min(b.x0, b.x1), 0, Math.min(b.z0, b.z1)];
  const maxs = [Math.max(b.x0, b.x1), yMax, Math.max(b.z0, b.z1)];
  let tMin = 0.02;
  let tMax = 0.98;
  for (let a = 0; a < 3; a++) {
    const d = q[a] - p[a];
    if (Math.abs(d) < 1e-8) {
      if (p[a] < mins[a] || p[a] > maxs[a]) return false;
    } else {
      let t1 = (mins[a] - p[a]) / d;
      let t2 = (maxs[a] - p[a]) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return false;
    }
  }
  return tMin <= tMax;
}

function chooseClearBuildingCameraFrame(
  center: [number, number],
  targetY: number,
  camHeight: number,
  radius: number,
  otherObstacles: { rect: PlanRect; yMax: number }[],
): CampusCameraFrame {
  const target: [number, number, number] = [center[0], Math.round(targetY * 10) / 10, center[1]];
  // Prefer a warm 3/4 SW-to-SE elevation angle (~55° azimuth from +Z toward +X/-X)
  const preferredAngle = Math.atan2(0.45, 0.89);
  let bestPos: [number, number, number] = [
    Math.round((center[0] + Math.sin(preferredAngle) * radius) * 10) / 10,
    Math.round(camHeight * 10) / 10,
    Math.round((center[1] + Math.cos(preferredAngle) * radius) * 10) / 10,
  ];
  let bestScore = -Infinity;

  for (let step = 0; step < 24; step++) {
    const angle = (step / 24) * Math.PI * 2;
    const cand: [number, number, number] = [
      Math.round((center[0] + Math.sin(angle) * radius) * 10) / 10,
      Math.round(camHeight * 10) / 10,
      Math.round((center[1] + Math.cos(angle) * radius) * 10) / 10,
    ];
    let hits = 0;
    for (const obs of otherObstacles) {
      if (segmentHitsTowerBox(cand, target, obs.rect, obs.yMax)) hits++;
    }
    const align = Math.cos(angle - preferredAngle);
    const score = (hits === 0 ? 1000 : -hits * 100) + align * 10;
    if (score > bestScore) {
      bestScore = score;
      bestPos = cand;
    }
  }

  return { target, position: bestPos };
}

/**
 * Collects interactive 3D campus buildings (all 8 residential towers A–H + Clubhouse) with
 * clear unobstructed Orbit camera frames and strictly generic Sanction Plan massing specs.
 */
export function buildCampusBuildingEntries(site: CampusSiteData): CampusBuildingEntry[] {
  const allTowerBoxes = site.towers.map((t) => ({
    id: t.id,
    boxes: t.boxes.map((rect) => ({ rect, yMax: t.sanctionHeightM + 1.5 })),
  }));

  const entries: CampusBuildingEntry[] = [];

  for (const t of site.towers) {
    const fallback = t.labels[0]?.at ?? [0, 0];
    const center = boxesCentroid(t.boxes, fallback);
    const otherBoxes = allTowerBoxes.filter((o) => o.id !== t.id).flatMap((o) => o.boxes);
    const cameraFrame = chooseClearBuildingCameraFrame(
      center,
      t.sanctionHeightM * 0.42,
      Math.max(68, t.sanctionHeightM * 0.92),
      128,
      otherBoxes,
    );
    entries.push({
      kind: 'tower',
      id: t.id,
      name: t.name,
      badgeLabel: `2B+G+${t.upperFloors}`,
      badgeColor: '#1e293b',
      center,
      heightM: t.sanctionHeightM,
      floorsLabel: `2B + G + ${t.upperFloors} Floors`,
      footprintM2: t.areaM2,
      typicalFloorBuaM2: t.sanctionTypicalBuaM2,
      wingCount: Math.max(1, t.labels.length),
      cameraFrame,
    });
  }

  const club = site.clubhouse;
  const clubCenter = boxesCentroid(club.boxes, club.labelAt);
  const clubArea =
    club.polygon.length >= 3
      ? polygonSignedAreaM2(club.polygon)
      : club.boxes.reduce((s, b) => s + Math.abs((b.x1 - b.x0) * (b.z1 - b.z0)), 0);
  const allObstacles = allTowerBoxes.flatMap((o) => o.boxes);
  entries.push({
    kind: 'clubhouse',
    id: club.id,
    name: club.name,
    badgeLabel: 'G+2',
    badgeColor: '#b45309',
    center: clubCenter,
    heightM: club.heightM,
    floorsLabel: 'G + 2 Floors · Pool & Decks',
    footprintM2: Math.round(clubArea * 10) / 10,
    wingCount: 1,
    cameraFrame: chooseClearBuildingCameraFrame(clubCenter, club.heightM * 0.45, 52, 76, allObstacles),
  });

  return entries;
}

/** Formats a selected campus amenity or building into a unit-aware floating info card model. */
export function buildCampusInfoCardModel(selection: CampusSelection, units: UnitSystem): CampusInfoCardModel {
  if (selection.kind === 'amenity') {
    const { entry, groupTitle } = selection;
    return {
      badge: entry.badgeLabel,
      badgeColor: entry.badgeColor,
      title: entry.name,
      subtitle: `${groupTitle} · Master Plan ${entry.badgeLabel}`,
      specs: [],
      cameraFrame: entry.cameraFrame,
      ring: {
        x: entry.labelAt[0],
        z: entry.labelAt[1],
        radiusM: 9.5,
        color: entry.badgeColor,
      },
    };
  }

  const { building } = selection;
  const specs: CampusInfoCardSpec[] = [
    { label: 'Levels', value: building.floorsLabel },
    { label: 'Sanction height', value: formatElevation(building.heightM, units, 'feet-inches') },
  ];
  if (building.typicalFloorBuaM2) {
    specs.push({ label: 'Typical floor BUA', value: formatArea(building.typicalFloorBuaM2, units) });
  } else {
    specs.push({ label: 'Footprint', value: formatArea(building.footprintM2, units) });
  }

  return {
    badge: building.badgeLabel,
    badgeColor: building.badgeColor,
    title: building.name,
    subtitle:
      building.kind === 'tower'
        ? 'Residential Tower · Sanction Plan Massing'
        : 'Campus Social Hub · Lap & Kids’ Pools',
    specs,
    cameraFrame: building.cameraFrame,
    ring: {
      x: building.center[0],
      z: building.center[1],
      radiusM: building.kind === 'tower' ? 23 : 25,
      color: building.kind === 'tower' ? '#d97706' : '#0284c7',
    },
  };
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
 * Merges a unit-specific host-tower overlay (e.g. a tower's single-floor cutout) into canonical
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
