/** Data model for Phase 6 customisable interiors (kept strictly separate from the RCC shell). */

export type CatalogCategory =
  | 'bedroom'
  | 'living'
  | 'dining'
  | 'kitchen'
  | 'bathroom'
  | 'balcony'
  | 'builtin';

export type ModelKind =
  | 'bed'
  | 'nightstand'
  | 'wardrobe'
  | 'kitchen-base'
  | 'kitchen-hob'
  | 'kitchen-sink'
  | 'kitchen-wall'
  | 'kitchen-tall'
  | 'fridge'
  | 'washer'
  | 'sofa'
  | 'l-sofa'
  | 'armchair'
  | 'coffee-table'
  | 'side-table'
  | 'pouf'
  | 'tv-unit'
  | 'tv'
  | 'dining-table'
  | 'desk'
  | 'shoe-rack'
  | 'vanity'
  | 'wc'
  | 'balcony-chair'
  | 'balcony-table'
  | 'rug'
  | 'curtain'
  | 'plant'
  | 'wall-art'
  | 'mirror'
  | 'glb';

export interface CatalogItem {
  id: string;
  name: string;
  category: CatalogCategory;
  model: ModelKind;
  /** Default dimensions [width (local X), depth (local Z), height (Y)] in metres. */
  size: [number, number, number];
  /** Default base elevation above FFL in metres (e.g. 1.05 m for wall-mounted TV, 1.45 m for upper kitchen cabinets). */
  elevationM?: number;
  /** Whether width/depth/height can be customised live in the inspector. */
  parametric?: boolean;
  /** Wall-mounted or elevated items do not block floor walking or floor-level furniture collision. */
  wallMounted?: boolean;
  /** Flat floor coverings (e.g. area rugs) that allow walking across and placing floor furniture atop without overlap errors. */
  walkThrough?: boolean;
  /** Optional default .glb model path relative to `public/shared/` (hot-swaps procedural placeholder once loaded). */
  defaultGlb?: string;
  /** Minimum recommended clear walk space around sides/front (e.g. 0.60 m beside beds). */
  clearanceM?: number;
  /** Default primary & secondary hex colours. */
  color: string;
  secondaryColor?: string;
}

export interface PlacedItem {
  uid: string;
  catalogId: string;
  label?: string;
  /** Plan centre X (m) in apartment coordinates. */
  x: number;
  /** Plan centre Z (m) in apartment coordinates. */
  z: number;
  /** Base elevation above FFL (m). Defaults to catalog item's elevationM or 0. */
  y?: number;
  /** Clockwise rotation on plan in degrees: 0 = front faces +Z (south), 90 = faces -X (west), 180 = faces -Z (north), 270 = faces +X (east). */
  rotationDeg: number;
  /** Active dimensions (m) — overrideable for parametric built-ins & custom furniture. */
  width: number;
  depth: number;
  height: number;
  color: string;
  secondaryColor?: string;
  /** Optional URL (or data/blob URL) to a custom .glb / .gltf 3D model. */
  glbUrl?: string;
  /** For L-shaped sectionals: which side (looking from front) the chaise wing extends on. Defaults to 'left' (-X). */
  chaiseSide?: 'left' | 'right';
}

export type FloorMaterialId =
  | 'default'
  | 'vitrified-ivory'
  | 'vitrified-grey'
  | 'oak-wood'
  | 'walnut-wood'
  | 'terrazzo'
  | 'antiskid-slate'
  | 'wood-deck';

export type WallSide = 'N' | 'S' | 'E' | 'W';

export interface RoomFinish {
  floor?: FloorMaterialId;
  /** Base wall paint hex for all walls of this room (optional). */
  wallColor?: string;
  /** Single accent wall colour on one face of the room. */
  accentWall?: {
    side: WallSide;
    color: string;
  };
  /** Gypsum false ceiling with optional recessed warm LED cove strip. */
  falseCeiling?: {
    dropM: number;
    cove: boolean;
    coveColor?: string;
  };
}

export type LightFixtureKind = 'downlight' | 'pendant' | 'cove';

export interface LightFixture {
  uid: string;
  roomId: string;
  kind: LightFixtureKind;
  x: number;
  z: number;
  lumens: number;
  cctK: number;
}

export interface InteriorLighting {
  enabled: boolean;
  /** Colour temperature in Kelvin applied globally unless overridden per fixture. */
  cctK: number;
  /** Master dimmer multiplier [0..1.5]. */
  intensity: number;
  fixtures: LightFixture[];
}

export interface InteriorDesign {
  id: string;
  name: string;
  description: string;
  /** True for built-in shipped presets loaded from public/data/interiors/designs/. */
  builtin?: boolean;
  /** Monotonic built-in preset revision; when bumped, stale localStorage snapshots of older revisions are refreshed. */
  revision?: number;
  items: PlacedItem[];
  finishes: Record<string, RoomFinish>;
  lighting: InteriorLighting;
}

export interface DesignIndexEntry {
  id: string;
  name: string;
  file: string;
}

export type ClearanceSeverity = 'error' | 'warning';

export interface ClearanceWarning {
  severity: ClearanceSeverity;
  code: 'wall-overlap' | 'out-of-bounds' | 'item-overlap' | 'door-swing' | 'bed-clearance';
  itemUid: string;
  itemLabel: string;
  message: string;
}
