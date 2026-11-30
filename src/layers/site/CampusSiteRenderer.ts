import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LayerContext } from '../../core/Layer';
import type { CampusSiteData, SiteCourt } from '../../core/types';
import { roofLevelM, unitFflM, type ExteriorPaletteConfig } from '../../config/layoutConfig';
import { buildCampusOccluders, ROOF_PARAPET_M, siteLevelOptionsFromBuilding } from '../../geometry/siteOccluders';
import { pointInPolygon } from '../../geometry/collision';

export interface SiteRendererHandle {
  group: THREE.Group;
  labelsGroup: THREE.Group;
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

function createCourtTexture(kind: SiteCourt['kind']): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d')!;
  const bg =
    kind === 'futsal'
      ? '#2f8a4c'
      : kind === 'cricket'
        ? '#3f7d44'
        : kind === 'tennis'
          ? '#2e6f57'
          : '#b85c3b';
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 512);
  g.strokeStyle = 'rgba(255,255,255,0.88)';
  g.lineWidth = 4;

  if (kind === 'futsal') {
    g.fillStyle = 'rgba(255,255,255,0.06)';
    for (let y = 24; y < 488; y += 64) g.fillRect(20, y, 216, 32);
    g.strokeRect(20, 24, 216, 464);
    g.beginPath();
    g.moveTo(20, 256);
    g.lineTo(236, 256);
    g.stroke();
    g.beginPath();
    g.arc(128, 256, 38, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(128, 24, 58, 0.15 * Math.PI, 0.85 * Math.PI);
    g.stroke();
    g.beginPath();
    g.arc(128, 488, 58, 1.15 * Math.PI, 1.85 * Math.PI);
    g.stroke();
  } else if (kind === 'tennis') {
    g.fillStyle = '#3b7c63';
    g.fillRect(28, 36, 200, 440);
    g.strokeRect(28, 36, 200, 440);
    g.strokeRect(52, 36, 152, 440);
    g.beginPath();
    g.moveTo(52, 146);
    g.lineTo(204, 146);
    g.moveTo(52, 366);
    g.lineTo(204, 366);
    g.moveTo(128, 146);
    g.lineTo(128, 366);
    g.moveTo(22, 256);
    g.lineTo(234, 256);
    g.stroke();
  } else if (kind === 'basketball') {
    g.strokeRect(24, 28, 208, 456);
    g.beginPath();
    g.moveTo(24, 256);
    g.lineTo(232, 256);
    g.stroke();
    g.beginPath();
    g.arc(128, 256, 34, 0, Math.PI * 2);
    g.stroke();
    g.strokeRect(84, 28, 88, 96);
    g.strokeRect(84, 388, 88, 96);
    g.beginPath();
    g.arc(128, 64, 76, 0.08 * Math.PI, 0.92 * Math.PI);
    g.stroke();
    g.beginPath();
    g.arc(128, 448, 76, 1.08 * Math.PI, 1.92 * Math.PI);
    g.stroke();
  } else {
    g.fillStyle = '#c8ad7f';
    g.fillRect(88, 48, 80, 416);
    g.strokeRect(24, 24, 208, 464);
    g.beginPath();
    g.moveTo(76, 92);
    g.lineTo(180, 92);
    g.moveTo(76, 420);
    g.lineTo(180, 420);
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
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

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

/** Multi-tower residential campus renderer (e.g. Brigade Sanctuary Towers A–H, Clubhouse, courts, lake, main road). */
export function buildCampusSite(ctx: LayerContext, site: CampusSiteData): SiteRendererHandle {
  const b = ctx.config.building;
  const group = new THREE.Group();
  const labelsGroup = new THREE.Group();
  group.name = 'site';
  labelsGroup.name = 'site:labels';
  group.add(labelsGroup);

  const fogColor = ctx.config.fogColor ? new THREE.Color(ctx.config.fogColor) : new THREE.Color(0xcbd9e6);
  ctx.scene.fog = new THREE.FogExp2(fogColor, ctx.config.fogDensity ?? 0.00018);

  ctx.world.siteOccluders.push(...buildCampusOccluders(site, ctx.data, siteLevelOptionsFromBuilding(b)));

  const yGnd = -unitFflM(b);
  const yRoof = roofLevelM(b) - unitFflM(b);
  const yParapetTop = yRoof + ROOF_PARAPET_M;

  const extPalette = ctx.config.exteriorPalette ?? DEFAULT_EXTERIOR_PALETTE;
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
  let mode: 'walk' | 'orbit' = 'walk';
  const aptCenter = new THREE.Vector3(ctx.planCenter[0], 0, ctx.planCenter[1]);

  for (const t of site.towers) {
    if (t.isHostTower && t.hostFloor) {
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
      group.add(towerMesh);
    }

    for (const lbl of t.labels) {
      labelsGroup.add(makeLabel(lbl.text, lbl.at[0], yParapetTop + 6, lbl.at[1], t.isHostTower ? '#b45309' : '#1e293b'));
    }
  }

  // Highlight ribbon around the unit on its floor (visible in Campus Overview)
  {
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
  group.add(clubMesh);
  labelsGroup.add(makeLabel(club.name, club.labelAt[0], yGnd + club.heightM + 5, club.labelAt[1], '#334155'));

  addRectPlane(club.swimmingPool.deck, yGnd + 0.16, new THREE.MeshStandardMaterial({ color: 0xd6cab4, roughness: 0.85 }));
  addRectPlane(
    club.swimmingPool,
    yGnd + 0.24,
    new THREE.MeshStandardMaterial({ color: 0x14a8e0, roughness: 0.12, metalness: 0.1 }),
  );
  labelsGroup.add(
    makeLabel(
      club.swimmingPool.name,
      (club.swimmingPool.x0 + club.swimmingPool.x1) / 2,
      yGnd + 5,
      (club.swimmingPool.z0 + club.swimmingPool.z1) / 2,
      '#0284c7',
      0.75,
    ),
  );

  // Site parcel lawn, driveways, landscape zones & boundary kerb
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

  {
    const bndPts = [...site.siteBoundary, site.siteBoundary[0]].map(([x, z]) => new THREE.Vector3(x, yGnd + 0.35, z));
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(bndPts), new THREE.LineBasicMaterial({ color: 0xd4cfc4 })));
  }

  // Sports Courts
  for (const court of site.courts) {
    const m = addRectPlane(
      court,
      yGnd + 0.18,
      new THREE.MeshStandardMaterial({ map: createCourtTexture(court.kind), roughness: 0.8 }),
    );
    m.name = `site:court:${court.id}`;
    labelsGroup.add(
      makeLabel(court.name, (court.x0 + court.x1) / 2, yGnd + 5, (court.z0 + court.z1) / 2, '#14532d', 0.75),
    );
  }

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

  // Instanced 3D Trees
  const rand = mulberry32(1625);
  const allTowerBoxes = [
    ...site.towers.flatMap((t) => t.boxes),
    ...site.clubhouse.boxes,
    site.clubhouse.swimmingPool.deck,
    ...site.courts,
  ];
  const hitsBuildingOrCourt = (x: number, z: number, pad = 3.5) =>
    allTowerBoxes.some(
      (bx) =>
        x >= Math.min(bx.x0, bx.x1) - pad &&
        x <= Math.max(bx.x0, bx.x1) + pad &&
        z >= Math.min(bx.z0, bx.z1) - pad &&
        z <= Math.max(bx.z0, bx.z1) + pad,
    );

  const positions: [number, number, number][] = [];
  const forestZone = site.zones.find((z) => z.id === 'sw-wooded');
  const gardenZone = site.zones.find((z) => z.id === 'arrival-garden');

  for (let i = 0; i < 420; i++) {
    const x = -310 + rand() * 380;
    const z = -125 + rand() * 310;
    if (hitsBuildingOrCourt(x, z, 4)) continue;
    const inSite = pointInPolygon(x, z, site.siteBoundary);
    const inForest = forestZone ? pointInPolygon(x, z, forestZone.polygon) : false;
    const inGarden = gardenZone ? pointInPolygon(x, z, gardenZone.polygon) : false;
    if (inForest || inGarden || (inSite && rand() < 0.22)) {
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

  ctx.bus.on('view:mode', ({ mode: m }) => {
    mode = m;
  });

  const frameCampus = () => {
    ctx.bus.emit('orbit:frame', {
      target: [-55, yGnd + 28, -25],
      position: [135, yGnd + 145, 115],
    });
  };
  ctx.bus.on('view:campus', frameCampus);
  ctx.engine
    .folder('View & navigation')
    .add({ campus: frameCampus }, 'campus')
    .name(ctx.config.exteriorViewGuiLabel ?? 'Campus overview (all 8 towers)');

  return {
    group,
    labelsGroup,
    update: () => {
      if (!stackAbove || !unitBeacon) return;
      const cam = ctx.camera;
      const dist = cam.position.distanceTo(aptCenter);
      const farOrbit = mode === 'orbit' && dist >= 48;
      const desiredNear = farOrbit ? 0.6 : 0.08;
      if (Math.abs(cam.near - desiredNear) > 1e-4) {
        cam.near = desiredNear;
        cam.updateProjectionMatrix();
      }
      const cutaway = mode === 'orbit' && dist < 48;
      stackAbove.visible = !cutaway;
      unitBeacon.visible = farOrbit;
    },
  };
}
