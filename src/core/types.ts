/** Plan rectangle in local metres: x → plan right, z → plan down. */
export interface PlanRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Wall extends PlanRect {
  id: string;
  /** Optional custom base elevation above unit FFL (m). Defaults to 0. */
  y0?: number;
  /** Optional custom top elevation above unit FFL (m). Defaults to ceiling height. */
  y1?: number;
}

export type OpeningKind = 'window' | 'ventilator' | 'door' | 'sliding-door' | 'passage' | 'upstand-gap';

export interface Opening extends PlanRect {
  id: string;
  kind: OpeningKind;
  label: string;
  /** Render a static closed door leaf (e.g. main exterior entrance door when corridor isn't modelled). */
  closed?: boolean;
  /** Render an interactive swinging door leaf that opens smoothly when approached or toggled. */
  openable?: boolean;
  /** Hinge end along the opening's long axis ('min' = x0/z0 jamb, 'max' = x1/z1 jamb). Defaults to 'min'. */
  hingeSide?: 'min' | 'max';
  /** Swing rotation direction sign around +Y (+1 or -1). Defaults to +1. */
  swingSign?: 1 | -1;
  /** Optional custom sill height above FFL (m). */
  sillM?: number;
  /** Optional custom head height above FFL (m). */
  headM?: number;
}

export interface Rail extends PlanRect {
  id: string;
  kind: 'railing' | 'upstand' | 'parapet';
  label: string;
  /** Optional base elevation above FFL (m). Defaults to 0. */
  y0?: number;
  /** Optional height above y0 (m). */
  heightM?: number;
}

export interface LabeledRect extends PlanRect {
  id: string;
  label: string;
}

export type RoomType = 'room' | 'toilet' | 'balcony' | 'circulation' | 'utility' | 'porch';

export interface Room extends PlanRect {
  id: string;
  name: string;
  type: RoomType;
  /** Dimensions written on the drawing [width along x, depth along z] (m). */
  nominal: [number, number];
  /** Dimensions measured from the CAD vectors (m). */
  measured: [number, number];
  /** Optional floor height offset relative to indoor FFL (m), e.g. -0.305 for a 2-step-down porch. */
  floorOffsetM?: number;
}

/** A rectangular straight flight of stairs or flat landing in local plan metres. */
export interface StairFlight extends PlanRect {
  id: string;
  label: string;
  /** Cardinal direction the stairs climb towards on plan ('+x' | '-x' | '+z' | '-z'), or 'landing' for a flat platform. */
  direction: '+x' | '-x' | '+z' | '-z' | 'landing';
  /** Start elevation above unit FFL (m). */
  y0: number;
  /** End elevation above unit FFL (m). Equal to y0 for landings. */
  y1: number;
  /** Number of risers (steps) in this flight. 0 for landings. */
  steps: number;
  /** Waist slab / platform thickness (m). Defaults to 0.14. */
  slabThicknessM?: number;
  /** Optional handrail side ('N' | 'S' | 'E' | 'W' | 'none'). */
  handrailSide?: 'N' | 'S' | 'E' | 'W' | 'none';
}

/** Enclosed rooftop structure above the roof slab (e.g. staircase mumty opening onto the terrace). */
export interface RooftopStructure {
  id: string;
  label: string;
  /** Footprint rectangle on plan. */
  rect: PlanRect;
  /** Base elevation (typically roof slab top = floorToFloorM). */
  y0: number;
  /** Clear wall height above y0 (m), e.g. 2.4 m. */
  heightM: number;
  /** Wall thickness (m), e.g. 0.2286 m (9"). */
  wallThicknessM: number;
  /** Roof slab thickness (m), e.g. 0.12 m. */
  roofThicknessM?: number;
  /** Optional terrace door cutout on one face of the mumty. */
  door?: {
    side: 'N' | 'S' | 'E' | 'W';
    /** Offset along the face from its min coordinate (m). */
    offsetM: number;
    widthM: number;
    heightM: number;
  };
}

export interface ApartmentData {
  unit: string;
  project: string;
  units: 'metres';
  coordinateSystem: string;
  source: {
    drawing: string;
    scaleMetresPerPoint: number;
    scaleSource: string;
    originPdfPoints: [number, number];
    planNorthArrowDeg: number;
    planNorthNote: string;
    generatedBy: string;
  };
  schedule: { superBuiltUpM2: number; carpetM2: number; balconyCarpetM2: number; superBuiltUpSqft: number };
  outline: [number, number][];
  walls: Wall[];
  openings: Opening[];
  rails: Rail[];
  sunshades: LabeledRect[];
  shafts: LabeledRect[];
  rooms: Room[];
  /** Optional open-to-sky (OTS) or stairwell cutouts punched through the roof/ceiling slab. */
  roofCutouts?: LabeledRect[];
  /** Optional stair flights and landings (e.g. porch stairs up to terrace, entry steps). */
  stairs?: StairFlight[];
  /** Optional rooftop structures above the roof slab (e.g. staircase mumty). */
  rooftopStructures?: RooftopStructure[];
  /** Optional perimeter parapet wall height above the roof slab for ground-floor / terrace houses (m). */
  roofParapetHeightM?: number;
}

export const rectArea = (r: PlanRect): number => (r.x1 - r.x0) * (r.z1 - r.z0);
export const rectCenter = (r: PlanRect): [number, number] => [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];

// ------------------------------------------------------------------ Site context (campus or independent plot)

export interface SiteLabel {
  text: string;
  at: [number, number];
}

export interface SiteTower {
  id: string;
  name: string;
  isHostTower: boolean;
  upperFloors: number;
  sanctionHeightM: number;
  sanctionTypicalBuaM2?: number;
  polygons: [number, number][][];
  boxes: PlanRect[];
  areaM2: number;
  hostFloor?: {
    polygons: [number, number][][];
    boxes: PlanRect[];
    areaM2: number;
  };
  labels: SiteLabel[];
}

export interface SiteClubhouse {
  id: string;
  name: string;
  heightM: number;
  polygon: [number, number][];
  boxes: PlanRect[];
  labelAt: [number, number];
  swimmingPool: PlanRect & { name: string; deck: PlanRect };
}

export interface SiteCourt extends PlanRect {
  id: string;
  name: string;
  kind: 'futsal' | 'cricket' | 'tennis' | 'basketball';
}

export interface SiteZone {
  id: string;
  name: string;
  kind: 'lawn' | 'garden' | 'forest' | 'driveway';
  polygon: [number, number][];
}

export interface CampusSiteData {
  kind?: 'campus';
  project: string;
  units: string;
  calibration: {
    keyPlanScaleMPerPt: number;
    blockPlanScaleMPerPt: number;
    sanctionTotalSiteAreaM2: number;
    anchorAptMetres: [number, number];
    anchorKeyPlanPt: [number, number];
    anchorBlockPlanPt: [number, number];
    planNorthArrowDeg: number;
  };
  siteBoundary: [number, number][];
  towers: SiteTower[];
  clubhouse: SiteClubhouse;
  mainRoad: {
    name: string;
    carriageway: [number, number][];
    median: [number, number][];
    wideningCorridor: [number, number][];
    labels: SiteLabel[];
  };
  waterBody: {
    name: string;
    outer: [number, number][];
    water: [number, number][];
  };
  courts: SiteCourt[];
  zones: SiteZone[];
}

export interface PlotNeighbour extends PlanRect {
  id: string;
  name: string;
  /** Number of storeys above ground (e.g. 2 for G+1). */
  storeys: number;
  /** Total height above road level including plinth and parapet (m). */
  heightAboveRoadM: number;
  /** Optional wall colour hex string. */
  color?: string;
  /** Whether this neighbour casts shadows on the subject plot (true for N/E/S & close opposite houses). */
  occludes?: boolean;
}

export interface PlotRoad extends PlanRect {
  name: string;
  widthM: number;
  /** Optional footpath strips along road edges. */
  footpaths?: PlanRect[];
}

export interface PlotSiteData {
  kind: 'plot';
  project: string;
  units: 'metres';
  /** Plot outer rectangle in local plan metres. */
  plotRect: PlanRect;
  /** Road surface elevation relative to unit indoor FFL (m), e.g. -0.762 for 2'-6" plinth. */
  roadY: number;
  /** Optional porch driveway ramp rect connecting road to porch. */
  drivewayRamp?: {
    rect: PlanRect;
    /** Direction sloping UP towards the porch ('-z' means south/west road up into north/east porch). */
    upDir: '+x' | '-x' | '+z' | '-z';
    yBottom: number;
    yTop: number;
  };
  /** Optional front boundary wall / gate opening along the road edge. */
  frontGate?: {
    wallRects: PlanRect[];
    gateRect: PlanRect;
    wallHeightAboveRoadM: number;
    gateHeightAboveRoadM: number;
  };
  road: PlotRoad;
  neighbours: PlotNeighbour[];
  /** Optional camera frame for the "Plot / Street" overview button. */
  overviewCamera?: {
    target: [number, number, number];
    position: [number, number, number];
  };
}

export type SiteData = CampusSiteData | PlotSiteData;
