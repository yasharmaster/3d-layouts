/** Plan rectangle in local metres: x → plan right, z → plan down. */
export interface PlanRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface Wall extends PlanRect {
  id: string;
}

export type OpeningKind = 'window' | 'ventilator' | 'door' | 'sliding-door' | 'passage' | 'upstand-gap';

export interface Opening extends PlanRect {
  id: string;
  kind: OpeningKind;
  label: string;
}

export interface Rail extends PlanRect {
  id: string;
  kind: 'railing' | 'upstand';
  label: string;
}

export interface LabeledRect extends PlanRect {
  id: string;
  label: string;
}

export type RoomType = 'room' | 'toilet' | 'balcony' | 'circulation' | 'utility';

export interface Room extends PlanRect {
  id: string;
  name: string;
  type: RoomType;
  /** Dimensions written on the drawing [width along x, depth along z] (m). */
  nominal: [number, number];
  /** Dimensions measured from the CAD vectors (m). */
  measured: [number, number];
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
}

export const rectArea = (r: PlanRect): number => (r.x1 - r.x0) * (r.z1 - r.z0);
export const rectCenter = (r: PlanRect): [number, number] => [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];

// ------------------------------------------------------------------ Site context (public/data/site/sanctuary.json)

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

export interface SiteData {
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
