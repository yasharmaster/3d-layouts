import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BaseLayerContext } from '../../core/Layer';
import type { CampusSiteData, SiteWalkway } from '../../core/types';
import { roofLevelM, unitFflM, type ExteriorPaletteConfig } from '../../config/layoutConfig';
import { buildCampusOccluders, ROOF_PARAPET_M, siteLevelOptionsFromBuilding } from '../../geometry/siteOccluders';
import { pointInPolygon } from '../../geometry/collision';
import { isExcludedFromGenericTrees, mulberry32, normalizeRect } from './amenities/amenityMath';
import { createCampusMaterials, type CampusMaterialLibrary } from './amenities/sharedMaterials';
import { buildCampusAmenities } from './amenities/index';
import {
  buildCampusAmenityEntries,
  buildCampusZonePresets,
  resolveWorldCameraFrame,
  shouldShowAmenityPins,
} from '../../ui/campusExplorerState';
import { DEFAULT_ORBIT_FOV_DEG, dollyZoomScale, effectivePerspectiveDistance } from '../../ui/viewControlsMath';

export interface SitePickTarget {
  kind: 'amenity' | 'building';
  number?: number;
  id?: string;
}

export interface SiteSelectionRingSpec {
  x: number;
  z: number;
  radiusM: number;
  color: string;
}

export interface SiteRendererHandle {
  group: THREE.Group;
  labelsGroup: THREE.Group;
  amenityPinsGroup?: THREE.Group;
  buildingPickables?: THREE.Object3D[];
  setAmenityPinsEnabled?: (enabled: boolean) => void;
  setAmenityPinFilter?: (visibleNumbers: ReadonlySet<number> | null) => void;
  setHoveredPin?: (num: number | null) => void;
  setSelectedRing?: (ring: SiteSelectionRingSpec | null) => void;
  update?: () => void;
}

const DEFAULT_EXTERIOR_PALETTE: ExteriorPaletteConfig = {
  wallPrimary: '#e7e2d8',
  wallSecondary: '#c8c1b4',
  accentPrimary: '#c8c1b4',
  accentDark: '#afa799',
  trimDark: '#4a4d52',
  roofCap: '#c9c3b8',
  clubhouseWall: '#eae2d3',
  glassDark: '#3b4a59',
  glassHighlight: '#53697d',
};

const TOWER_MAIN_TILE_WIDTH_M = 12.0;
const TOWER_ACCENT_TILE_WIDTH_M = 6.0;
const SHORT_RETURN_EDGE_MAX_M = 2.4;

/** Procedural architectural main façade texture: 1 U-repeat = 12 m (2 bays + accent pier), 1 V-repeat = 1 storey. */
function createTowerFacadeTexture(palette: ExteriorPaletteConfig): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;

  // Warm sandstone-cream primary facade plaster
  g.fillStyle = palette.wallPrimary;
  g.fillRect(0, 0, 512, 256);

  // Subtle horizontal balcony soffit shadow under slab above (canvas top = ceiling of storey)
  g.fillStyle = palette.wallSecondary;
  g.fillRect(0, 0, 512, 18);
  g.fillStyle = 'rgba(42, 30, 22, 0.16)';
  g.fillRect(0, 18, 512, 5);

  // Continuous warm terracotta vertical accent pilaster on left side of module (signature Brigade Sanctuary vertical fin)
  g.fillStyle = palette.accentPrimary;
  g.fillRect(0, 0, 32, 256);
  g.fillStyle = palette.accentDark;
  g.fillRect(28, 0, 6, 256);
  g.fillStyle = palette.trimDark;
  g.fillRect(34, 0, 3, 256);

  // Central dark espresso vertical wing-joint reveal & slim terracotta accent rib
  g.fillStyle = palette.trimDark;
  g.fillRect(249, 0, 7, 256);
  g.fillStyle = palette.accentPrimary;
  g.fillRect(256, 0, 10, 256);
  g.fillStyle = palette.accentDark;
  g.fillRect(266, 0, 3, 256);

  // Two recessed balcony + window bays framed by warm sandstone-cream piers
  const bays: [number, number][] = [
    [54, 178],
    [286, 186],
  ];
  for (const [bx, bw] of bays) {
    // Deep recessed balcony alcove shadow
    g.fillStyle = palette.wallSecondary;
    g.fillRect(bx - 4, 24, bw + 8, 184);

    // Glazed sliding door / window opening
    g.fillStyle = palette.glassDark;
    g.fillRect(bx, 32, bw, 174);

    // Sky reflection on upper glass panes
    g.fillStyle = palette.glassHighlight;
    g.fillRect(bx + 5, 37, bw * 0.46 - 6, 84);
    g.fillRect(bx + bw * 0.52 + 2, 37, bw * 0.44 - 6, 72);

    // Dark espresso-bronze outer frame & vertical mullions
    g.strokeStyle = palette.trimDark;
    g.lineWidth = 5;
    g.strokeRect(bx + 2, 34, bw - 4, 170);
    g.fillStyle = palette.trimDark;
    g.fillRect(bx + Math.round(bw * 0.5) - 2, 32, 5, 174);
    g.fillRect(bx, 118, bw, 4);

    // Translucent cool-tinted glass balcony railing across lower bay
    g.fillStyle = 'rgba(130, 158, 182, 0.34)';
    g.fillRect(bx - 2, 144, bw + 4, 62);
    g.fillStyle = 'rgba(230, 240, 248, 0.18)';
    g.fillRect(bx + 2, 148, bw - 4, 14);

    // Crisp dark bronze handrail & slim balusters
    g.fillStyle = palette.trimDark;
    g.fillRect(bx - 4, 140, bw + 8, 6);
    for (let px = bx + 28; px < bx + bw - 12; px += 44) {
      g.fillRect(px, 146, 3, 60);
    }

    // Balcony upstand kerb at base of railing
    g.fillStyle = palette.wallPrimary;
    g.fillRect(bx - 4, 198, bw + 8, 12);
  }

  // Warm sandstone-cream continuous horizontal floor slab edge (bottom of canvas = floor line)
  g.fillStyle = palette.wallPrimary;
  g.fillRect(37, 210, 212, 28);
  g.fillRect(269, 210, 243, 28);

  // Shaded slab drip underside & crisp horizontal floor-line shadow across entire elevation
  g.fillStyle = palette.wallSecondary;
  g.fillRect(37, 238, 212, 12);
  g.fillRect(269, 238, 243, 12);
  g.fillStyle = 'rgba(54, 38, 28, 0.30)';
  g.fillRect(0, 250, 512, 6);

  // Subtle horizontal storey groove across terracotta fin so floor levels still read cleanly
  g.fillStyle = palette.accentDark;
  g.fillRect(0, 240, 32, 10);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Procedural warm terracotta vertical cladding texture for side returns, corner fins & projecting cheeks. */
function createTerracottaCladdingTexture(palette: ExteriorPaletteConfig): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;

  g.fillStyle = palette.accentPrimary;
  g.fillRect(0, 0, 256, 256);

  // Subtle vertical architectural terracotta panel tonal variation
  g.fillStyle = 'rgba(255, 235, 218, 0.08)';
  g.fillRect(16, 0, 52, 256);
  g.fillRect(136, 0, 56, 256);
  g.fillStyle = 'rgba(60, 32, 18, 0.09)';
  g.fillRect(88, 0, 32, 256);
  g.fillRect(208, 0, 32, 256);

  // Fine horizontal architectural plaster / stone courses
  g.fillStyle = 'rgba(65, 36, 20, 0.08)';
  for (let y = 32; y < 236; y += 32) {
    g.fillRect(0, y, 256, 2);
  }

  // Storey slab shadow groove & thin warm-cream slab reveal line
  g.fillStyle = palette.accentDark;
  g.fillRect(0, 234, 256, 16);
  g.fillStyle = palette.wallPrimary;
  g.fillRect(0, 232, 256, 3);
  g.fillStyle = 'rgba(46, 30, 22, 0.28)';
  g.fillRect(0, 250, 256, 6);

  // Crisp edge shadow seams
  g.fillStyle = palette.trimDark;
  g.fillRect(0, 0, 4, 256);
  g.fillRect(252, 0, 4, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Procedural terracotta + sandstone cornice facade texture for the low-rise Clubhouse. */
function createClubhouseFacadeTexture(palette: ExteriorPaletteConfig): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;

  g.fillStyle = palette.clubhouseWall;
  g.fillRect(0, 0, 256, 256);

  // Subtle horizontal architectural banding
  g.fillStyle = 'rgba(255, 235, 215, 0.08)';
  for (let y = 20; y < 240; y += 28) g.fillRect(0, y, 256, 6);

  // Dark bronze roof fascia trim & warm sandstone cornice at top
  g.fillStyle = palette.trimDark;
  g.fillRect(0, 0, 256, 16);
  g.fillStyle = palette.wallPrimary;
  g.fillRect(0, 16, 256, 10);

  // Two-storey clubhouse architectural glazing bays
  for (const rowY of [48, 148]) {
    g.fillStyle = palette.accentDark;
    g.fillRect(0, rowY + 74, 256, 8);
    g.fillStyle = palette.wallPrimary;
    g.fillRect(0, rowY + 82, 256, 6);
    for (const bx of [22, 138]) {
      g.fillStyle = palette.glassDark;
      g.fillRect(bx, rowY, 96, 66);
      g.fillStyle = palette.glassHighlight;
      g.fillRect(bx + 5, rowY + 5, 40, 32);
      g.strokeStyle = palette.trimDark;
      g.lineWidth = 4;
      g.strokeRect(bx + 1, rowY + 1, 94, 64);
      g.fillStyle = palette.trimDark;
      g.fillRect(bx + 46, rowY, 4, 66);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function buildWalkwayRibbons(walkways: SiteWalkway[], yGnd: number, mats: CampusMaterialLibrary): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'site:walkways';
  const spineGeos: THREE.BufferGeometry[] = [];
  const trailGeos: THREE.BufferGeometry[] = [];

  for (const w of walkways) {
    const target = w.kind === 'spine' || w.kind === 'plaza' ? spineGeos : trailGeos;
    const y = yGnd + (w.kind === 'spine' ? 0.13 : 0.06);
    for (let i = 0; i < w.points.length - 1; i++) {
      const [x0, z0] = w.points[i];
      const [x1, z1] = w.points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const seg = new THREE.PlaneGeometry(len + w.widthM * 0.45, w.widthM).toNonIndexed();
      seg.rotateX(-Math.PI / 2);
      seg.rotateY(-Math.atan2(dz, dx));
      seg.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
      target.push(seg);
    }
  }

  if (spineGeos.length > 0) {
    const m = new THREE.Mesh(mergeGeometries(spineGeos), mats.walkwaySpine);
    m.receiveShadow = true;
    grp.add(m);
  }
  if (trailGeos.length > 0) {
    const m = new THREE.Mesh(mergeGeometries(trailGeos), mats.walkwayTrail);
    m.receiveShadow = true;
    grp.add(m);
  }
  return grp;
}

/** Clubhouse architectural upgrades: curved west pool veranda, Kid's Pool, poolside loungers & Rooftop Party Terrace. */
export function buildClubhouseExtras(
  club: CampusSiteData['clubhouse'],
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'site:clubhouse-extras';

  const bronzeGeos: THREE.BufferGeometry[] = [];
  const deckGeos: THREE.BufferGeometry[] = [];
  const timberGeos: THREE.BufferGeometry[] = [];
  const canvasGeos: THREE.BufferGeometry[] = [];
  const greenGeos: THREE.BufferGeometry[] = [];

  const pushBox = (arr: THREE.BufferGeometry[], w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(x, y, z);
    arr.push(g);
  };

  // 1. Curved western pool veranda & south portico canopy slabs + slender support columns
  for (const poly of club.verandaPolygons ?? []) {
    const slab = new THREE.ExtrudeGeometry(shapeFromPlan(poly), { depth: 0.35, bevelEnabled: false });
    slab.rotateX(-Math.PI / 2);
    slab.translate(0, yGnd + 4.2, 0);
    const slabMesh = new THREE.Mesh(slab, mats.sandstone);
    slabMesh.castShadow = true;
    slabMesh.receiveShadow = true;
    grp.add(slabMesh);

    for (let i = 0; i < poly.length; i += 2) {
      const [px, pz] = poly[i];
      pushBox(bronzeGeos, 0.28, 4.2, 0.28, px, yGnd + 2.1, pz);
    }
  }

  // 2. Poolside deck kerb, loungers & umbrellas along the 25 × 9 m main swimming pool
  const sp = normalizeRect(club.swimmingPool);
  const deck = normalizeRect(club.swimmingPool.deck);
  for (let i = 0; i < 6; i++) {
    const lx = sp.x0 + 2.5 + i * 3.8;
    const lz = sp.z0 - 1.4;
    if (lx < deck.x1 - 1.5) {
      pushBox(timberGeos, 0.85, 0.32, 1.9, lx, yGnd + 0.34, lz);
      if (i % 2 === 0) {
        pushBox(bronzeGeos, 0.08, 2.35, 0.08, lx + 1.1, yGnd + 1.34, lz);
        const cone = new THREE.ConeGeometry(1.45, 0.55, 6).toNonIndexed();
        cone.translate(lx + 1.1, yGnd + 2.55, lz);
        canvasGeos.push(cone);
      }
    }
  }

  // 3. Kid's Pool adjacent south-west of main swimming pool
  if (club.kidsPool) {
    const kp = normalizeRect(club.kidsPool);
    const kw = kp.x1 - kp.x0;
    const kd = kp.z1 - kp.z0;
    const kcx = (kp.x0 + kp.x1) / 2;
    const kcz = (kp.z0 + kp.z1) / 2;
    pushBox(deckGeos, kw + 2.2, 0.2, kd + 2.2, kcx, yGnd + 0.1, kcz);
    const waterMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(kw, kd).rotateX(-Math.PI / 2),
      mats.waterKidsPool,
    );
    waterMesh.position.set(kcx, yGnd + 0.23, kcz);
    waterMesh.receiveShadow = true;
    waterMesh.name = 'site:clubhouse:kids-pool';
    grp.add(waterMesh);
  }

  // 4. Outdoor café seating terrace
  if (club.outdoorSeating) {
    const os = normalizeRect(club.outdoorSeating);
    const ow = os.x1 - os.x0;
    const od = os.z1 - os.z0;
    const ocx = (os.x0 + os.x1) / 2;
    const ocz = (os.z0 + os.z1) / 2;
    pushBox(deckGeos, ow, 0.18, od, ocx, yGnd + 0.09, ocz);
    for (let i = 0; i < 3; i++) {
      const tz = os.z0 + 2.0 + i * ((od - 4.0) / 2);
      pushBox(timberGeos, 1.3, 0.75, 1.3, ocx, yGnd + 0.55, tz);
      pushBox(bronzeGeos, 0.07, 2.3, 0.07, ocx, yGnd + 1.33, tz);
      const umb = new THREE.ConeGeometry(1.3, 0.45, 6).toNonIndexed();
      umb.translate(ocx, yGnd + 2.52, tz);
      canvasGeos.push(umb);
    }
  }

  // 5. Rooftop Party Terrace (pergola lounge, timber deck & planters on Clubhouse roof slab)
  if (club.partyTerrace) {
    const pt = normalizeRect(club.partyTerrace);
    const yRoof = yGnd + club.heightM;
    const pw = pt.x1 - pt.x0;
    const pd = pt.z1 - pt.z0;
    const pcx = (pt.x0 + pt.x1) / 2;
    const pcz = (pt.z0 + pt.z1) / 2;
    pushBox(timberGeos, pw, 0.14, pd, pcx, yRoof + 0.07, pcz);

    // Slatted open-air party pergola covering northern half of terrace
    const pergW = Math.min(18, pw - 4);
    const pergD = Math.min(12, pd * 0.48);
    const pergZ = pt.z0 + pergD / 2 + 2.0;
    const postH = 3.2;
    for (const sx of [-1, 0, 1]) {
      for (const sz of [-1, 1]) {
        pushBox(bronzeGeos, 0.24, postH, 0.24, pcx + sx * (pergW / 2), yRoof + postH / 2, pergZ + sz * (pergD / 2));
      }
    }
    pushBox(bronzeGeos, pergW + 0.6, 0.24, 0.28, pcx, yRoof + postH, pergZ - pergD / 2);
    pushBox(bronzeGeos, pergW + 0.6, 0.24, 0.28, pcx, yRoof + postH, pergZ + pergD / 2);
    for (let s = -4; s <= 4; s++) {
      pushBox(timberGeos, 0.18, 0.16, pergD + 0.5, pcx + (s * pergW) / 9, yRoof + postH + 0.16, pergZ);
    }

    // Perimeter parapet planters + rooftop lounge seating
    for (const side of [-1, 1]) {
      pushBox(deckGeos, 1.1, 0.65, pd - 2.0, pcx + side * (pw / 2 - 0.6), yRoof + 0.42, pcz);
      pushBox(greenGeos, 0.85, 0.55, pd - 2.4, pcx + side * (pw / 2 - 0.6), yRoof + 0.9, pcz);
    }
    // Counter bar & lounge benches
    pushBox(timberGeos, 5.0, 1.05, 1.0, pcx, yRoof + 0.62, pt.z1 - 4.0);
  }

  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true) => {
    if (geos.length === 0) return;
    const m = new THREE.Mesh(mergeGeometries(geos), mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    grp.add(m);
  };
  addMerged(deckGeos, mats.concreteDeck, false);
  addMerged(bronzeGeos, mats.bronzeSteel, true);
  addMerged(timberGeos, mats.timberTeak, true);
  addMerged(canvasGeos, mats.canvasCream, true);
  addMerged(greenGeos, mats.epdmSage, false);

  return grp;
}

function shapeFromPlan(poly: [number, number][]): THREE.Shape {
  return new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
}

function signedAreaXZ(poly: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % poly.length];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}

interface QuadBuffer {
  pos: number[];
  norm: number[];
  uv: number[];
}

function makeQuadBuffer(): QuadBuffer {
  return { pos: [], norm: [], uv: [] };
}

function pushSideQuad(
  buf: QuadBuffer,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  by0: number,
  by1: number,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 1e-5 || by1 - by0 < 1e-5) return;
  const nx = dz / len;
  const nz = -dx / len;
  // Two outward-facing CCW triangles: (p0, p3, p2) and (p0, p2, p1)
  buf.pos.push(
    x0, by0, z0, x0, by1, z0, x1, by1, z1,
    x0, by0, z0, x1, by1, z1, x1, by0, z1,
  );
  for (let i = 0; i < 6; i++) buf.norm.push(nx, 0, nz);
  buf.uv.push(
    u0, v0, u0, v1, u1, v1,
    u0, v0, u1, v1, u1, v0,
  );
}

function quadBufferToGeometry(buf: QuadBuffer): THREE.BufferGeometry | null {
  if (buf.pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  return g;
}

interface BuildingMassMaterials {
  roof: THREE.Material;
  main: THREE.Material;
  accent: THREE.Material;
  crown: THREE.Material;
}

/**
 * Build a multi-material architectural mass from plan polygons:
 * - Main wide faces (> accentMaxLen) get the multi-bay facade texture with corner-aligned U & storey-aligned V.
 * - Short projecting returns / fins (<= accentMaxLen) get warm terracotta accent cladding.
 * - Optional top crown band (crownY..y1) gets the dark espresso-bronze roofline trim.
 */
function buildBuildingMass(
  polys: [number, number][][],
  y0: number,
  y1: number,
  opts: {
    yGnd: number;
    vScaleM: number;
    vOrigin?: number;
    tileWMain: number;
    tileWAccent: number;
    accentMaxLen: number;
    crownY: number | null;
    includeBottomCap?: boolean;
  },
  mats: BuildingMassMaterials,
): THREE.Mesh {
  const mainBuf = makeQuadBuffer();
  const accentBuf = makeQuadBuffer();
  const crownBuf = makeQuadBuffer();
  const capGeos: THREE.BufferGeometry[] = [];

  const bodyTop = opts.crownY !== null ? Math.min(y1, opts.crownY) : y1;
  const hasCrown = opts.crownY !== null && y1 > opts.crownY + 1e-4;
  const vRef = opts.vOrigin ?? opts.yGnd;

  for (const rawPoly of polys) {
    const poly = signedAreaXZ(rawPoly) >= 0 ? rawPoly : [...rawPoly].reverse();

    const topCap = new THREE.ShapeGeometry(shapeFromPlan(poly)).toNonIndexed();
    topCap.rotateX(-Math.PI / 2);
    topCap.translate(0, y1, 0);
    capGeos.push(topCap);

    if (opts.includeBottomCap) {
      const botShape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, z)));
      const botCap = new THREE.ShapeGeometry(botShape).toNonIndexed();
      botCap.rotateX(Math.PI / 2);
      botCap.translate(0, y0, 0);
      capGeos.push(botCap);
    }

    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 1e-4) continue;

      if (bodyTop > y0 + 1e-4) {
        const isAccent = len <= opts.accentMaxLen;
        const target = isAccent ? accentBuf : mainBuf;
        const tileW = isAccent ? opts.tileWAccent : opts.tileWMain;
        pushSideQuad(
          target,
          x0,
          z0,
          x1,
          z1,
          y0,
          bodyTop,
          0,
          len / tileW,
          (y0 - vRef) / opts.vScaleM,
          (bodyTop - vRef) / opts.vScaleM,
        );
      }

      if (hasCrown && opts.crownY !== null) {
        pushSideQuad(crownBuf, x0, z0, x1, z1, opts.crownY, y1, 0, len / 4, 0, 1);
      }
    }
  }

  const groupGeos: THREE.BufferGeometry[] = [];
  const groupMats: THREE.Material[] = [];

  if (capGeos.length > 0) {
    groupGeos.push(capGeos.length === 1 ? capGeos[0] : mergeGeometries(capGeos));
    groupMats.push(mats.roof);
  }
  const mainGeo = quadBufferToGeometry(mainBuf);
  if (mainGeo) {
    groupGeos.push(mainGeo);
    groupMats.push(mats.main);
  }
  const accentGeo = quadBufferToGeometry(accentBuf);
  if (accentGeo) {
    groupGeos.push(accentGeo);
    groupMats.push(mats.accent);
  }
  const crownGeo = quadBufferToGeometry(crownBuf);
  if (crownGeo) {
    groupGeos.push(crownGeo);
    groupMats.push(mats.crown);
  }

  const merged = mergeGeometries(groupGeos, true);
  const mesh = new THREE.Mesh(merged, groupMats);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function flatPlanMesh(poly: [number, number][], y: number, mat: THREE.Material): THREE.Mesh {
  const g = new THREE.ShapeGeometry(shapeFromPlan(poly));
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.y = y;
  m.receiveShadow = true;
  return m;
}

function makeLabel(text: string, x: number, y: number, z: number, bg: string, scale = 1): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(8, 12, 496, 72, 18);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = '600 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 49, 476);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(22 * scale, 4.1 * scale, 1);
  s.position.set(x, y, z);
  s.renderOrder = 6;
  return s;
}

/** Compact color-coded circular numbered badge (`#1`..`#31`) for clutter-free Campus Overview pins. */
function makeAmenityPin(num: number, x: number, y: number, z: number, bg: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  // Soft drop halo
  g.fillStyle = 'rgba(15, 23, 42, 0.28)';
  g.beginPath();
  g.arc(64, 68, 50, 0, Math.PI * 2);
  g.fill();
  // Colored circular badge with crisp white border
  g.fillStyle = bg;
  g.beginPath();
  g.arc(64, 62, 48, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 7;
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = '700 44px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(num), 64, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(7.2, 7.2, 1);
  s.position.set(x, y, z);
  s.renderOrder = 7;
  s.name = `site:pin:${num}`;
  s.userData = { campusPick: { kind: 'amenity', number: num } satisfies SitePickTarget };
  return s;
}

/** Multi-tower residential campus renderer (e.g. Brigade Sanctuary Towers A–H, Clubhouse, courts, lake, main road). */
export function buildCampusSite(ctx: BaseLayerContext, site: CampusSiteData): SiteRendererHandle {
  const b = ctx.config.building;
  const isCampusOnly = ctx.config.viewerMode === 'campus' || !ctx.data;
  const contextOnly = ctx.config.siteMode === 'context-only';
  const group = new THREE.Group();
  const labelsGroup = new THREE.Group();
  const amenityPinsGroup = new THREE.Group();
  group.name = 'site';
  labelsGroup.name = 'site:labels';
  amenityPinsGroup.name = 'site:amenity-pins';
  amenityPinsGroup.visible = isCampusOnly && !contextOnly;
  group.add(labelsGroup, amenityPinsGroup);

  const fogColor = ctx.config.fogColor ? new THREE.Color(ctx.config.fogColor) : new THREE.Color(0xcbd9e6);
  ctx.scene.fog = new THREE.FogExp2(fogColor, ctx.config.fogDensity ?? 0.00018);

  ctx.world.siteOccluders.push(...buildCampusOccluders(site, ctx.data, siteLevelOptionsFromBuilding(b)));
  ctx.world.campusBoundary = site.siteBoundary;

  const yGnd = -unitFflM(b);
  const yRoof = roofLevelM(b) - unitFflM(b);
  const yParapetTop = yRoof + ROOF_PARAPET_M;

  // Ensure a distant ground disc exists when running without ShellLayer (standalone campus mode)
  if (!ctx.scene.getObjectByName('ground')) {
    const groundColor = ctx.config.groundColor ? new THREE.Color(ctx.config.groundColor) : new THREE.Color(0x6c8256);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(3500, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: groundColor, roughness: 1 }),
    );
    ground.position.set(ctx.planCenter[0], yGnd - 0.35, ctx.planCenter[1]);
    ground.receiveShadow = true;
    ground.name = 'ground';
    ctx.scene.add(ground);
  }

  const extPalette = ctx.config.exteriorPalette ?? DEFAULT_EXTERIOR_PALETTE;
  const campusMats = createCampusMaterials(extPalette);
  const facadeTex = createTowerFacadeTexture(extPalette);
  const accentTex = createTerracottaCladdingTexture(extPalette);
  const clubTex = createClubhouseFacadeTexture(extPalette);

  const roofCapMat = new THREE.MeshStandardMaterial({ color: extPalette.roofCap, roughness: 0.92 });
  const crownMat = new THREE.MeshStandardMaterial({ color: extPalette.trimDark, roughness: 0.76 });
  const facadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, roughness: 0.82 });
  const accentMat = new THREE.MeshStandardMaterial({ map: accentTex, roughness: 0.84 });
  const hostFacadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, color: 0xffffff, roughness: 0.8 });
  const hostAccentMat = new THREE.MeshStandardMaterial({ map: accentTex, color: 0xffffff, roughness: 0.82 });

  const towerMats: BuildingMassMaterials = { roof: roofCapMat, main: facadeMat, accent: accentMat, crown: crownMat };
  const hostMats: BuildingMassMaterials = { roof: roofCapMat, main: hostFacadeMat, accent: hostAccentMat, crown: crownMat };
  const towerMassOpts = {
    yGnd,
    vScaleM: b.floorToFloorM,
    tileWMain: TOWER_MAIN_TILE_WIDTH_M,
    tileWAccent: TOWER_ACCENT_TILE_WIDTH_M,
    accentMaxLen: SHORT_RETURN_EDGE_MAX_M,
  };

  let stackAbove: THREE.Object3D | null = null;
  let unitBeacon: THREE.Object3D | null = null;
  let mode: 'walk' | 'orbit' = isCampusOnly ? 'orbit' : 'walk';
  const aptCenter = new THREE.Vector3(ctx.planCenter[0], 0, ctx.planCenter[1]);
  const buildingPickables: THREE.Object3D[] = [];
  const pinSprites = new Map<number, THREE.Sprite>();

  for (const t of site.towers) {
    if (t.isHostTower && t.hostFloor && ctx.data) {
      const restMesh = buildBuildingMass(
        t.hostFloor.polygons,
        yGnd,
        yParapetTop,
        { ...towerMassOpts, crownY: yRoof },
        hostMats,
      );
      restMesh.name = 'site:tower-E-rest';
      group.add(restMesh);

      const belowMesh = buildBuildingMass(
        [ctx.data.outline],
        yGnd,
        -b.slabThicknessM,
        { ...towerMassOpts, crownY: null },
        hostMats,
      );
      belowMesh.name = 'site:tower-E-below';
      group.add(belowMesh);

      const aboveMesh = buildBuildingMass(
        [ctx.data.outline],
        b.floorToFloorM,
        yParapetTop,
        { ...towerMassOpts, crownY: yRoof, includeBottomCap: true },
        hostMats,
      );
      aboveMesh.name = 'site:tower-E-above';
      stackAbove = aboveMesh;
      group.add(aboveMesh);
    } else {
      const towerMesh = buildBuildingMass(
        t.polygons,
        yGnd,
        yParapetTop,
        { ...towerMassOpts, crownY: yRoof },
        towerMats,
      );
      towerMesh.name = `site:tower:${t.id}`;
      towerMesh.userData = { campusPick: { kind: 'building', id: t.id } satisfies SitePickTarget };
      buildingPickables.push(towerMesh);
      group.add(towerMesh);
    }

    for (const lbl of t.labels) {
      labelsGroup.add(
        makeLabel(
          lbl.text,
          lbl.at[0],
          yParapetTop + 6,
          lbl.at[1],
          t.isHostTower && !isCampusOnly ? '#b45309' : '#1e293b',
        ),
      );
    }
  }

  // Highlight ribbon around the unit on its floor (only in combined unit+campus mode, never in standalone campus or context-only unit mode)
  if (ctx.data && !isCampusOnly && !contextOnly && site.towers.some((t) => t.isHostTower)) {
    const pts = [...ctx.data.outline, ctx.data.outline[0]].map(([x, z]) => new THREE.Vector3(x, b.floorToFloorM * 0.5, z));
    const loop = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xf59e0b }),
    );
    const badge = makeLabel(`★ ${ctx.data.unit} (${b.floorNumber}F · NE)`, 8.5, 4.5, -0.6, '#d97706');
    const beacon = new THREE.Group();
    beacon.add(loop, badge);
    beacon.visible = false;
    unitBeacon = beacon;
    group.add(beacon);
  }

  const addRectPlane = (r: { x0: number; x1: number; z0: number; z1: number }, y: number, mat: THREE.Material) => {
    const xMin = Math.min(r.x0, r.x1),
      xMax = Math.max(r.x0, r.x1);
    const zMin = Math.min(r.z0, r.z1),
      zMax = Math.max(r.z0, r.z1);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(xMax - xMin, zMax - zMin).rotateX(-Math.PI / 2), mat);
    m.position.set((xMin + xMax) / 2, y, (zMin + zMax) / 2);
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // Clubhouse & Swimming Pool
  const club = site.clubhouse;
  const clubMat = new THREE.MeshStandardMaterial({ map: clubTex, roughness: 0.82 });
  const clubMesh = buildBuildingMass(
    [club.polygon],
    yGnd,
    yGnd + club.heightM,
    {
      yGnd,
      vScaleM: club.heightM,
      vOrigin: yGnd,
      tileWMain: 8.5,
      tileWAccent: 8.5,
      accentMaxLen: 0,
      crownY: null,
    },
    { roof: roofCapMat, main: clubMat, accent: clubMat, crown: crownMat },
  );
  clubMesh.name = 'site:clubhouse';
  clubMesh.userData = { campusPick: { kind: 'building', id: club.id } satisfies SitePickTarget };
  buildingPickables.push(clubMesh);
  group.add(clubMesh);
  labelsGroup.add(makeLabel(club.name, club.labelAt[0], yGnd + club.heightM + 5, club.labelAt[1], '#334155'));

  addRectPlane(club.swimmingPool.deck, yGnd + 0.16, campusMats.concreteDeck);
  addRectPlane(club.swimmingPool, yGnd + 0.24, campusMats.waterPool);
  if (!contextOnly) {
    group.add(buildClubhouseExtras(club, yGnd, campusMats));
  }
  labelsGroup.add(
    makeLabel(
      club.swimmingPool.name,
      (club.swimmingPool.x0 + club.swimmingPool.x1) / 2 - 4,
      yGnd + 8,
      (club.swimmingPool.z0 + club.swimmingPool.z1) / 2,
      '#0284c7',
      0.72,
    ),
  );

  // Site parcel lawn, driveways, landscape zones, walkways & boundary kerb
  group.add(
    flatPlanMesh(site.siteBoundary, yGnd - 0.18, new THREE.MeshStandardMaterial({ color: 0x628b48, roughness: 0.96 })),
  );

  const zoneColors: Record<string, number> = {
    driveway: 0x575b62,
    lawn: 0x6d9a4f,
    garden: 0x588540,
    forest: 0x3f6932,
  };
  const zoneOffset: Record<string, number> = { forest: -0.1, garden: -0.06, driveway: 0.0, lawn: 0.08 };
  for (const z of site.zones) {
    group.add(
      flatPlanMesh(
        z.polygon,
        yGnd + (zoneOffset[z.kind] ?? 0.0),
        new THREE.MeshStandardMaterial({ color: zoneColors[z.kind] ?? 0x628b48, roughness: 0.92 }),
      ),
    );
  }

  if (!contextOnly && site.walkways?.length) {
    group.add(buildWalkwayRibbons(site.walkways, yGnd, campusMats));
  }

  {
    const bndPts = [...site.siteBoundary, site.siteBoundary[0]].map(([x, z]) => new THREE.Vector3(x, yGnd + 0.35, z));
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(bndPts), new THREE.LineBasicMaterial({ color: 0xd4cfc4 })));
  }

  // All 31 Master Plan Amenities & 3D Sports Courts (skipped in lightweight unit context-only mode)
  if (!contextOnly) {
    const { group: amenitiesGroup } = buildCampusAmenities(site, yGnd, campusMats);
    group.add(amenitiesGroup);

    // Compact numbered circular pins (#1–#31)
    for (const entry of buildCampusAmenityEntries(site)) {
      const pin = makeAmenityPin(
        entry.number,
        entry.labelAt[0],
        yGnd + entry.pinHeightAboveGroundM,
        entry.labelAt[1],
        entry.badgeColor,
      );
      pinSprites.set(entry.number, pin);
      amenityPinsGroup.add(pin);
    }
  }

  // Ground selection highlight halo for active amenity or building
  const ringFillMat = new THREE.MeshBasicMaterial({
    color: 0xd97706,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const ringStrokeMat = new THREE.MeshBasicMaterial({
    color: 0xd97706,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ringFill = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), ringFillMat);
  const ringStroke = new THREE.Mesh(new THREE.RingGeometry(0.88, 1.0, 48).rotateX(-Math.PI / 2), ringStrokeMat);
  ringFill.renderOrder = 4;
  ringStroke.renderOrder = 5;
  const selectionRingGroup = new THREE.Group();
  selectionRingGroup.name = 'site:selection-ring';
  selectionRingGroup.visible = false;
  selectionRingGroup.add(ringFill, ringStroke);
  group.add(selectionRingGroup);
  let ringBaseRadius = 10;
  let ringPulseStartMs = 0;

  // Main Road & Water Body
  group.add(
    flatPlanMesh(site.mainRoad.wideningCorridor, yGnd - 0.12, new THREE.MeshStandardMaterial({ color: 0x7a7669, roughness: 0.95 })),
    flatPlanMesh(site.mainRoad.carriageway, yGnd, new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.9 })),
    flatPlanMesh(site.mainRoad.median, yGnd + 0.1, new THREE.MeshStandardMaterial({ color: 0x6b8e4e, roughness: 0.9 })),
  );
  for (const lbl of site.mainRoad.labels) {
    labelsGroup.add(makeLabel(lbl.text, lbl.at[0], yGnd + 8, lbl.at[1], '#374151', 0.9));
  }

  group.add(
    flatPlanMesh(site.waterBody.outer, yGnd - 0.08, new THREE.MeshStandardMaterial({ color: 0x8f8876, roughness: 0.95 })),
    flatPlanMesh(
      site.waterBody.water,
      yGnd + 0.06,
      new THREE.MeshStandardMaterial({ color: 0x2f7ea8, roughness: 0.15, metalness: 0.2 }),
    ),
  );
  const wbCenter = site.waterBody.water.reduce((a, bPt) => [a[0] + bPt[0] / 4, a[1] + bPt[1] / 4], [0, 0]);
  labelsGroup.add(makeLabel(site.waterBody.name, wbCenter[0], yGnd + 7, wbCenter[1], '#0369a1', 0.85));

  // Instanced 3D Trees (excluding all buildings, pools, courts, walkways, parking, service yards & active amenities)
  const rand = mulberry32(2026);
  const positions: [number, number, number][] = [];
  const forestZone = site.zones.find((z) => z.id === 'sw-wooded');
  const gardenZone = site.zones.find((z) => z.id === 'arrival-garden');

  for (let i = 0; i < 420; i++) {
    const x = -310 + rand() * 380;
    const z = -125 + rand() * 310;
    if (isExcludedFromGenericTrees(x, z, site, 2.5)) continue;
    const inSite = pointInPolygon(x, z, site.siteBoundary);
    const inForest = forestZone ? pointInPolygon(x, z, forestZone.polygon) : false;
    const inGarden = gardenZone ? pointInPolygon(x, z, gardenZone.polygon) : false;
    if (inForest || inGarden || (inSite && rand() < 0.2)) {
      positions.push([x, z, 0.8 + rand() * 0.65]);
    }
  }

  for (let i = 0; i < 480; i++) {
    const angle = rand() * Math.PI * 2;
    const radius = 55 + Math.pow(rand(), 0.7) * 520;
    const x = 10 + Math.cos(angle) * radius;
    const z = 10 + Math.sin(angle) * radius;
    if (pointInPolygon(x, z, site.siteBoundary)) continue;
    if (pointInPolygon(x, z, site.waterBody.outer)) continue;
    if (pointInPolygon(x, z, site.mainRoad.carriageway)) continue;
    positions.push([x, z, 0.85 + rand() * 0.9]);
  }

  const count = positions.length;
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 2.4, 6);
  trunkGeo.translate(0, 1.2, 0);
  const crownGeo = new THREE.IcosahedronGeometry(2.6, 1);
  crownGeo.scale(1, 1.25, 1);
  crownGeo.translate(0, 4.8, 0);

  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5c4330, roughness: 0.95 }), count);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 }), count);
  crowns.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const palette = [0x3d6b35, 0x4b7c3f, 0x355e2e, 0x568746];
  positions.forEach(([x, z, s], i) => {
    dummy.position.set(x, yGnd, z);
    dummy.scale.setScalar(s);
    dummy.rotation.y = (i * 1.7) % (Math.PI * 2);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    crowns.setMatrixAt(i, dummy.matrix);
    col.setHex(palette[i % palette.length]);
    crowns.setColorAt(i, col);
  });
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  group.add(trunks, crowns);

  let pinsEnabled = true;
  let hoveredPinNum: number | null = null;

  const updateRingPulse = () => {
    if (!selectionRingGroup.visible) return;
    const elapsed = Math.max(0, performance.now() - ringPulseStartMs);
    const settleDuration = 1400;
    if (elapsed < settleDuration) {
      const t = elapsed / settleDuration;
      const wave = Math.sin(t * Math.PI * 3) * (1 - t) * 0.14;
      const s = ringBaseRadius * (1 + wave);
      selectionRingGroup.scale.set(s, 1, s);
      ringStrokeMat.opacity = 0.72 + (1 - t) * 0.24;
    } else {
      selectionRingGroup.scale.set(ringBaseRadius, 1, ringBaseRadius);
      ringStrokeMat.opacity = 0.84;
    }
  };

  ctx.bus.on('view:mode', ({ mode: m }) => {
    mode = m;
  });

  const fullCampusFrame = buildCampusZonePresets()[0].cameraFrame;
  const frameCampus = () => {
    ctx.bus.emit('orbit:frame', resolveWorldCameraFrame(fullCampusFrame, yGnd));
  };
  ctx.bus.on('view:campus', frameCampus);

  return {
    group,
    labelsGroup,
    amenityPinsGroup,
    buildingPickables,
    setAmenityPinsEnabled: (enabled: boolean) => {
      pinsEnabled = enabled;
      if (contextOnly) {
        amenityPinsGroup.visible = false;
        return;
      }
      const dist = effectivePerspectiveDistance(ctx.camera.position.distanceTo(aptCenter), ctx.camera.fov);
      amenityPinsGroup.visible = shouldShowAmenityPins({
        pinsEnabled,
        mode,
        distFromAptM: dist,
        campusOnly: isCampusOnly,
      });
      ctx.engine.invalidate();
    },
    setAmenityPinFilter: (visibleNumbers: ReadonlySet<number> | null) => {
      for (const [num, sprite] of pinSprites) {
        sprite.visible = !visibleNumbers || visibleNumbers.has(num);
      }
      ctx.engine.invalidate();
    },
    setHoveredPin: (num: number | null) => {
      if (hoveredPinNum === num) return;
      if (hoveredPinNum !== null) {
        pinSprites.get(hoveredPinNum)?.scale.set(7.2, 7.2, 1);
      }
      hoveredPinNum = num;
      if (num !== null) {
        pinSprites.get(num)?.scale.set(8.8, 8.8, 1);
      }
      ctx.engine.invalidate();
    },
    setSelectedRing: (ring: SiteSelectionRingSpec | null) => {
      if (!ring) {
        if (selectionRingGroup.visible) {
          selectionRingGroup.visible = false;
          ctx.engine.invalidate();
        }
        return;
      }
      ringBaseRadius = ring.radiusM;
      ringPulseStartMs = performance.now();
      ringFillMat.color.set(ring.color);
      ringStrokeMat.color.set(ring.color);
      selectionRingGroup.position.set(ring.x, yGnd + 0.36, ring.z);
      selectionRingGroup.scale.set(ring.radiusM, 1, ring.radiusM);
      selectionRingGroup.visible = true;
      ctx.engine.invalidate(1550);
    },
    update: () => {
      updateRingPulse();
      const cam = ctx.camera;
      if (isCampusOnly) {
        const fovScale = Math.max(1, dollyZoomScale(DEFAULT_ORBIT_FOV_DEG, cam.fov));
        const desiredNear = 0.6 * fovScale;
        if (Math.abs(cam.near - desiredNear) > 1e-4) {
          cam.near = desiredNear;
          cam.updateProjectionMatrix();
        }
        amenityPinsGroup.visible = !contextOnly && shouldShowAmenityPins({
          pinsEnabled,
          mode: 'orbit',
          distFromAptM: Infinity,
          campusOnly: true,
        });
        return;
      }

      const dist = effectivePerspectiveDistance(cam.position.distanceTo(aptCenter), cam.fov);
      const fovScale = Math.max(1, dollyZoomScale(DEFAULT_ORBIT_FOV_DEG, cam.fov));
      const farOrbit = mode === 'orbit' && dist >= 48;
      const desiredNear = (farOrbit ? 0.6 : 0.08) * fovScale;
      if (Math.abs(cam.near - desiredNear) > 1e-4) {
        cam.near = desiredNear;
        cam.updateProjectionMatrix();
      }
      const cutaway = mode === 'orbit' && dist < 48;
      if (stackAbove) stackAbove.visible = !cutaway;
      if (unitBeacon) unitBeacon.visible = farOrbit;
      amenityPinsGroup.visible = !contextOnly && shouldShowAmenityPins({ pinsEnabled, mode, distFromAptM: dist });
    },
  };
}
