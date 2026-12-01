import type { OpeningKind } from '../core/types';

export interface SiteLocation {
  latitude: number;
  longitude: number;
  /** Offset from UTC in hours (e.g. 5.5 for IST). */
  utcOffsetHours: number;
  /** Human-readable city/site label. */
  label: string;
}

export interface LayoutBuildingConfig {
  /** Floor-to-floor height (m). */
  floorToFloorM: number;
  /** Ground-floor height from ground/plinth to 1st-floor FFL (m). */
  groundFloorHeightM: number;
  /** Plinth height above road/ground level (m). 0 for high-rise units whose ground is derived from floorNumber. */
  plinthHeightM?: number;
  /** Floor number of this unit (0 = ground floor, 16 = 16th floor). */
  floorNumber: number;
  /** Total upper floors in the host building (0 = ground floor only, 27 = G+27). */
  totalFloors: number;
  /** Structural slab thickness (m). Clear ceiling height = floorToFloorM - slabThicknessM. */
  slabThicknessM: number;
  /** Head height of doors, sliding doors, and windows above FFL (m). */
  doorHeadM: number;
  /** Sill height of windows above FFL (m). */
  windowSillM: number;
  /** Sill height of toilet ventilators above FFL (m). */
  ventilatorSillM: number;
  /** Height of non-structural upstands/kerbs at balcony or shaft edges (m). */
  upstandHeightM: number;
  /** Top of balcony/ledge handrails above FFL (m). */
  railingHeightM: number;
  /** Rooftop terrace parapet height above the roof slab (m), when applicable. */
  parapetHeightM?: number;
  /** Standing eye height used by the walk camera (m). */
  eyeHeightM: number;
  /** Player body radius used for collision (m). */
  playerRadiusM: number;
}

export interface FeaturedViewpoint {
  name: string;
  x: number;
  z: number;
  /** Optional floor elevation above unit FFL (m), e.g. floorToFloorM for a roof terrace viewpoint. */
  y?: number;
  /** Heading on plan: 0 = plan-up (-z), 90 = plan-right (+x). */
  heading: number;
}

export interface OverlayConfig {
  /** Filename inside layouts/<id>/ (e.g. "plan.png"). */
  image: string;
  /** Crop rectangle in source PDF points (optional if planBoundsM is provided). */
  cropPt?: { x0: number; x1: number; y0: number; y1: number };
  /** Explicit bounds in plan metres (takes precedence over cropPt if set). */
  planBoundsM?: { x0: number; x1: number; z0: number; z1: number };
}

export interface ExteriorPaletteConfig {
  /** Primary light exterior wall / pier / slab-band plaster colour (hex). */
  wallPrimary: string;
  /** Secondary slightly shaded horizontal slab / spandrel / upstand colour (hex). */
  wallSecondary: string;
  /** Signature warm accent cladding for vertical fins, corner returns & sunshades (hex). */
  accentPrimary: string;
  /** Deeper shaded accent / fin recess / shadow-line tone (hex). */
  accentDark: string;
  /** Dark architectural trim for roof crown, vertical reveals, mullions & handrails (hex). */
  trimDark: string;
  /** Roof terrace / deck cap colour (hex). */
  roofCap: string;
  /** Clubhouse / low-rise amenity building wall colour (hex). */
  clubhouseWall: string;
  /** Exterior window glazing deep tone (hex). */
  glassDark: string;
  /** Exterior window / balcony railing sky-reflection glass tone (hex). */
  glassHighlight: string;
}

export interface LayoutConfig {
  id: string;
  /** Viewer mode: 'unit' (walkable apartment/house + cutaway) or 'campus' (standalone campus explorer). */
  viewerMode?: 'unit' | 'campus';
  title: string;
  subtitle: string;
  controlsTitle: string;
  /** Short label for screenshots & share defaults. */
  slug: string;
  /** localStorage key for saved custom interior designs (unit layouts). */
  storageKey?: string;
  /** Fallback plan-up azimuth clockwise from true north (deg). */
  planUpAzimuthFallbackDeg: number;
  /** Site coordinates & timezone for NOAA solar positioning. */
  site: SiteLocation;
  /** Fixed architectural & structural vertical dimensions. */
  building: LayoutBuildingConfig;
  /** Starting room id and heading on load (unit layouts). */
  startRoomId?: string;
  startHeadingDeg?: number;
  /** Preferred camera heading when jumping to a room id. */
  roomHeadings?: Record<string, number>;
  /** Optional short labels on the 2D minimap keyed by room id. */
  minimapShortLabels?: Record<string, string>;
  /** Optional hand-placed featured viewpoints shown at the top of "Go to". */
  featuredViewpoints?: FeaturedViewpoint[];
  /** Label for the exterior/site overview button (e.g. "Campus", "Plot"). */
  exteriorViewLabel?: string;
  /** Full GUI label for the exterior/site overview button. */
  exteriorViewGuiLabel?: string;
  /** Initial Orbit view when opening this layout without a shared URL hash ('cutaway' by default, or 'campus'). */
  defaultOrbitView?: 'cutaway' | 'campus';
  /** Optional floor-plan drawing overlay alignment. */
  overlay?: OverlayConfig;
  /** Whether a site.json file exists (or is shared via siteSourceLayoutId). */
  hasSite?: boolean;
  /** Site rendering detail: 'full' (all amenities/explorer) or 'context-only' (lightweight skyline & sun occluders). */
  siteMode?: 'full' | 'context-only';
  /** Optional layout id whose public/layouts/<id>/site.json is shared by this layout. */
  siteSourceLayoutId?: string;
  /** Optional filename inside public/layouts/<id>/ holding a unit-specific HostTowerOverlay JSON. */
  hostTowerOverlay?: string;
  /** Optional description for the sun-hours site occluders note. */
  siteOccludersNote?: string;
  /** Optional distant ground plane colour hex (e.g. 0x6c8256 for greenery, 0x9c9281 for Jaipur). */
  groundColor?: string;
  /** Optional distance fog hex & density. */
  fogColor?: string;
  fogDensity?: number;
  /** Optional architectural exterior colour palette (towers, clubhouse, unit exterior faces). */
  exteriorPalette?: ExteriorPaletteConfig;
}

export const DEFAULT_BUILDING_CONFIG: LayoutBuildingConfig = {
  floorToFloorM: 3.0,
  groundFloorHeightM: 3.0,
  plinthHeightM: 0,
  floorNumber: 16,
  totalFloors: 27,
  slabThicknessM: 0.15,
  doorHeadM: 2.1,
  windowSillM: 0.9,
  ventilatorSillM: 1.5,
  upstandHeightM: 0.15,
  railingHeightM: 1.2,
  parapetHeightM: 1.0,
  eyeHeightM: 1.6,
  playerRadiusM: 0.2,
};

/** Finished floor level of a given floor above ground level (m). Ground floor = plinthHeightM (default 0). */
export function finishedFloorLevelFor(
  floor: number,
  f2f = DEFAULT_BUILDING_CONFIG.floorToFloorM,
  ground = DEFAULT_BUILDING_CONFIG.groundFloorHeightM,
  plinth = 0,
): number {
  if (floor <= 0) return plinth;
  return plinth + ground + (floor - 1) * f2f;
}

/** Unit finished floor elevation above road/ground level (m). */
export function unitFflM(b: LayoutBuildingConfig): number {
  return finishedFloorLevelFor(b.floorNumber, b.floorToFloorM, b.groundFloorHeightM, b.plinthHeightM ?? 0);
}

/** Clear floor-to-ceiling height inside the unit (m). */
export function ceilingHeightM(b: LayoutBuildingConfig): number {
  return b.floorToFloorM - b.slabThicknessM;
}

/** Roof slab top elevation above road/ground level (m). */
export function roofLevelM(b: LayoutBuildingConfig): number {
  return finishedFloorLevelFor(b.totalFloors, b.floorToFloorM, b.groundFloorHeightM, b.plinthHeightM ?? 0) + b.floorToFloorM;
}

/** Sill / head heights per opening kind (m above finished floor). */
export function openingHeightsFor(
  kind: OpeningKind,
  b: LayoutBuildingConfig = DEFAULT_BUILDING_CONFIG,
): { sill: number; head: number } {
  const ceil = ceilingHeightM(b);
  switch (kind) {
    case 'window':
      return { sill: b.windowSillM, head: b.doorHeadM };
    case 'ventilator':
      return { sill: b.ventilatorSillM, head: b.doorHeadM };
    case 'door':
    case 'sliding-door':
    case 'passage':
      return { sill: 0, head: b.doorHeadM };
    case 'upstand-gap':
      return { sill: 0, head: ceil };
  }
}

/**
 * Resolve the site root URL (the directory containing `index.html`, `layouts/`, and `shared/`)
 * from any layout page URL, handling both trailing-slash (`/bgsan-e-1625/`) and bare (`/bgsan-e-1625`) paths.
 */
export function resolveRootBaseUrl(href: string, layoutId: string): URL {
  const u = new URL(href);
  u.search = '';
  u.hash = '';
  const suffixes = [`/${layoutId}/index.html`, `/${layoutId}/`, `/${layoutId}`];
  for (const s of suffixes) {
    if (u.pathname.endsWith(s)) {
      u.pathname = u.pathname.slice(0, -s.length) + '/';
      return u;
    }
  }
  return new URL('./', u);
}

export interface AssetUrlResolvers {
  rootBase: URL;
  hubUrl: string;
  layoutUrl: (relPath: string) => URL;
  layoutUrlFor: (targetLayoutId: string, relPath: string) => URL;
  sharedUrl: (relPath: string) => URL;
}

export function createAssetResolvers(href: string, layoutId: string): AssetUrlResolvers {
  const rootBase = resolveRootBaseUrl(href, layoutId);
  const layoutUrlFor = (targetLayoutId: string, relPath: string) =>
    new URL(`layouts/${targetLayoutId}/${relPath.replace(/^\/+/, '')}`, rootBase);
  return {
    rootBase,
    hubUrl: rootBase.href,
    layoutUrl: (relPath: string) => layoutUrlFor(layoutId, relPath),
    layoutUrlFor,
    sharedUrl: (relPath: string) => new URL(`shared/${relPath.replace(/^\/+/, '')}`, rootBase),
  };
}
