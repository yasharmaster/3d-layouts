import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SiteAmenity } from '../../../core/types';
import { mulberry32, normalizeRect } from './amenityMath';
import type { CampusMaterialLibrary } from './sharedMaterials';

function nonIdx(g: THREE.BufferGeometry): THREE.BufferGeometry {
  return g.index ? g.toNonIndexed() : g;
}

function shapeFromPlan(poly: [number, number][]): THREE.Shape {
  return new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
}

function pushBox(
  arr: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotY = 0,
  rotX = 0,
  rotZ = 0,
): void {
  const g = nonIdx(new THREE.BoxGeometry(w, h, d));
  if (rotX !== 0) g.rotateX(rotX);
  if (rotZ !== 0) g.rotateZ(rotZ);
  if (rotY !== 0) g.rotateY(rotY);
  g.translate(x, y, z);
  arr.push(g);
}

function pushCyl(
  arr: THREE.BufferGeometry[],
  rt: number,
  rb: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  rotX = 0,
  rotZ = 0,
): void {
  const g = nonIdx(new THREE.CylinderGeometry(rt, rb, h, segs));
  if (rotX !== 0) g.rotateX(rotX);
  if (rotZ !== 0) g.rotateZ(rotZ);
  g.translate(x, y, z);
  arr.push(g);
}

function addMerged(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mat: THREE.Material,
  castShadow = true,
  receiveShadow = true,
): void {
  if (geos.length === 0) return;
  const merged = mergeGeometries(geos);
  if (!merged) return;
  const m = new THREE.Mesh(merged, mat);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
}

/** #6 Tropical Island (south of Tower A): sculpted green mound, twin footpaths, boulders, seating & 14 instanced palms. */
export function buildTropicalIsland(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const [cx, cz] = amenity.center ?? [-136.5, -13.5];

  if (amenity.polygon?.length) {
    const islandGeo = new THREE.ExtrudeGeometry(shapeFromPlan(amenity.polygon), { depth: 0.36, bevelEnabled: false });
    islandGeo.rotateX(-Math.PI / 2);
    islandGeo.translate(0, yGnd + 0.04, 0);
    const islandMesh = new THREE.Mesh(islandGeo, mats.epdmSage);
    islandMesh.receiveShadow = true;
    grp.add(islandMesh);
  }

  const paths: THREE.BufferGeometry[] = [];
  const boulders: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];

  // Gentle central garden mound + meandering slate footpaths
  const mound = nonIdx(new THREE.SphereGeometry(10.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2));
  mound.scale(1.1, 0.07, 1.2);
  mound.translate(cx, yGnd + 0.36, cz);
  const moundMesh = new THREE.Mesh(mound, mats.epdmSage);
  moundMesh.receiveShadow = true;
  grp.add(moundMesh);

  const pathPts: [number, number][] = [
    [cx - 11.5, cz + 12.5],
    [cx - 5.5, cz + 4.0],
    [cx - 8.0, cz - 5.5],
    [cx + 1.5, cz - 12.0],
    [cx + 10.5, cz - 4.0],
    [cx + 6.5, cz + 8.5],
  ];
  for (let i = 0; i < pathPts.length - 1; i++) {
    const [x0, z0] = pathPts[i];
    const [x1, z1] = pathPts[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ang = -Math.atan2(z1 - z0, x1 - x0);
    pushBox(paths, len + 1.0, 0.12, 2.0, (x0 + x1) / 2, yGnd + 0.44, (z0 + z1) / 2, ang);
  }

  // Ornamental granite boulders & curved timber benches
  const boulderSpecs: [number, number, number][] = [
    [-6.5, -10.0, 1.2],
    [4.5, -2.5, 1.4],
    [-2.5, 8.5, 1.1],
    [8.2, 6.2, 1.0],
  ];
  for (const [ox, oz, s] of boulderSpecs) {
    const b = nonIdx(new THREE.DodecahedronGeometry(s, 0));
    b.scale(1.3, 0.65, 1.1);
    b.translate(cx + ox, yGnd + 0.65, cz + oz);
    boulders.push(b);
  }
  for (const [ox, oz, ry] of [
    [-10.5, -2.0, 0.3],
    [10.2, 1.5, -0.4],
    [0.0, 11.5, 0],
    [1.0, -11.5, 0],
  ]) {
    pushBox(timber, 2.6, 0.46, 0.6, cx + ox, yGnd + 0.62, cz + oz, ry);
  }

  addMerged(grp, paths, mats.stoneGranite, false, true);
  addMerged(grp, boulders, mats.pondBank);
  addMerged(grp, timber, mats.timberTeak);

  // 14 instanced tropical palms (tall ringed trunks + radial palm frond crowns)
  const palmOffsets: [number, number, number][] = [
    [-10.5, -11.5, 1.0],
    [-3.5, -13.0, 1.15],
    [6.5, -11.5, 0.95],
    [11.5, -6.5, 1.1],
    [12.0, 3.5, 0.9],
    [9.5, 11.5, 1.05],
    [2.0, 13.0, 1.15],
    [-7.5, 11.0, 1.0],
    [-12.0, 4.0, 0.92],
    [-11.5, -5.0, 1.08],
    [-2.0, -3.5, 1.25],
    [3.5, 3.2, 1.18],
    [-4.5, 2.0, 0.88],
    [1.5, -6.5, 1.05],
  ];
  const trunkGeo = nonIdx(new THREE.CylinderGeometry(0.16, 0.28, 6.2, 6));
  trunkGeo.translate(0, 3.1, 0);
  const frondGeos: THREE.BufferGeometry[] = [];
  for (let f = 0; f < 7; f++) {
    const a = (f / 7) * Math.PI * 2;
    const frond = nonIdx(new THREE.BoxGeometry(0.45, 0.08, 2.75));
    frond.rotateX(0.32);
    frond.translate(0, 6.3, 1.25);
    frond.rotateY(a);
    frondGeos.push(frond);
  }
  const crownGeo = mergeGeometries(frondGeos);
  const trunks = new THREE.InstancedMesh(trunkGeo, mats.timberDark, palmOffsets.length);
  const crowns = new THREE.InstancedMesh(
    crownGeo,
    new THREE.MeshStandardMaterial({ color: 0x3b7a38, roughness: 0.86 }),
    palmOffsets.length,
  );
  trunks.name = 'site:tropical-island:palms-trunk';
  crowns.name = 'site:tropical-island:palms-crown';
  crowns.castShadow = true;

  const dummy = new THREE.Object3D();
  palmOffsets.forEach(([ox, oz, sc], i) => {
    dummy.position.set(cx + ox, yGnd + 0.35, cz + oz);
    dummy.rotation.set(0, i * 1.1, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    crowns.setMatrixAt(i, dummy.matrix);
  });
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  grp.add(trunks, crowns);

  return grp;
}

/** #10 Butterfly Park / Aromatic Garden: layered floral shrub beds, circular stepping-stone pads & arched trellises. */
export function buildButterflyGarden(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -42.0, x1: -15.5, z0: -44.0, z1: -9.0 });
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const stones: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const lavender: THREE.BufferGeometry[] = [];
  const marigold: THREE.BufferGeometry[] = [];
  const coral: THREE.BufferGeometry[] = [];
  const sage: THREE.BufferGeometry[] = [];

  // 10 circular stepping-stone pads meandering N–S between Tower H and Tower D
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const sx = cx + Math.sin(t * Math.PI * 2.2) * 5.2;
    const sz = r.z0 + 3.0 + t * (r.z1 - r.z0 - 6.0);
    pushCyl(stones, 1.35, 1.45, 0.14, 10, sx, yGnd + 0.14, sz);
  }

  // Color-banded aromatic / nectar flower beds flanking the path
  const rand = mulberry32(1010);
  for (let i = 0; i < 24; i++) {
    const fx = r.x0 + 2.5 + rand() * (r.x1 - r.x0 - 5.0);
    const fz = r.z0 + 2.5 + rand() * (r.z1 - r.z0 - 5.0);
    const rad = 1.1 + rand() * 1.1;
    const h = 0.35 + rand() * 0.35;
    const bush = nonIdx(new THREE.SphereGeometry(rad, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2));
    bush.scale(1.15, h / rad, 0.9);
    bush.translate(fx, yGnd + 0.12, fz);
    const mod = i % 4;
    if (mod === 0) lavender.push(bush);
    else if (mod === 1) marigold.push(bush);
    else if (mod === 2) coral.push(bush);
    else sage.push(bush);
  }

  // 2 arched butterfly vine trellises (2.8 m tall)
  for (const tz of [cz - 7.5, cz + 7.5]) {
    pushBox(bronze, 0.14, 2.7, 0.14, cx - 2.1, yGnd + 1.45, tz);
    pushBox(bronze, 0.14, 2.7, 0.14, cx + 2.1, yGnd + 1.45, tz);
    pushBox(bronze, 4.4, 0.14, 0.85, cx, yGnd + 2.82, tz);
  }

  addMerged(grp, stones, mats.sandstone, false, true);
  addMerged(grp, bronze, mats.bronzeSteel);
  addMerged(grp, lavender, new THREE.MeshStandardMaterial({ color: 0x8b6bb1, roughness: 0.9 }));
  addMerged(grp, marigold, mats.epdmOchre);
  addMerged(grp, coral, mats.epdmCoral);
  addMerged(grp, sage, mats.epdmSage);
  return grp;
}

/** #26 Rainwater Harvesting Pond: organic contour basin, reflective water, central CAD island & raised timber boardwalk bridge. */
export function buildRwhPond(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;

  const pondPoly = amenity.polygon ?? [
    [-258, -46],
    [-222, -46],
    [-220, -4],
    [-258, -4],
  ];
  const islandPoly = (amenity.meta?.islandPolygon as [number, number][]) ?? [
    [-249, -30],
    [-238, -30],
    [-238, -21],
    [-249, -21],
  ];

  // Outer stone/earth embankment skirt (expanded slightly outward around pond centroid)
  const pCx = pondPoly.reduce((s, p) => s + p[0], 0) / pondPoly.length;
  const pCz = pondPoly.reduce((s, p) => s + p[1], 0) / pondPoly.length;
  const bankPoly: [number, number][] = pondPoly.map(([x, z]) => [
    pCx + (x - pCx) * 1.12,
    pCz + (z - pCz) * 1.12,
  ]);
  const bankGeo = new THREE.ShapeGeometry(shapeFromPlan(bankPoly));
  bankGeo.rotateX(-Math.PI / 2);
  const bankMesh = new THREE.Mesh(bankGeo, mats.pondBank);
  bankMesh.position.y = yGnd - 0.02;
  bankMesh.receiveShadow = true;
  grp.add(bankMesh);

  // Reflective water surface
  const waterGeo = new THREE.ShapeGeometry(shapeFromPlan(pondPoly));
  waterGeo.rotateX(-Math.PI / 2);
  const waterMesh = new THREE.Mesh(waterGeo, mats.waterPond);
  waterMesh.position.y = yGnd + 0.06;
  waterMesh.receiveShadow = true;
  waterMesh.name = 'site:rwh-pond:water';
  grp.add(waterMesh);

  // Central planted elliptical island
  const islGeo = new THREE.ExtrudeGeometry(shapeFromPlan(islandPoly), { depth: 0.48, bevelEnabled: false });
  islGeo.rotateX(-Math.PI / 2);
  islGeo.translate(0, yGnd + 0.02, 0);
  const islMesh = new THREE.Mesh(islGeo, mats.epdmSage);
  islMesh.receiveShadow = true;
  islMesh.name = 'site:rwh-pond:island';
  grp.add(islMesh);

  // Specimen trees on the central island + raised timber boardwalk bridge (yGnd + 0.45 m)
  const iCx = islandPoly.reduce((s, p) => s + p[0], 0) / islandPoly.length;
  const iCz = islandPoly.reduce((s, p) => s + p[1], 0) / islandPoly.length;
  const timber: THREE.BufferGeometry[] = [];
  const foliage: THREE.BufferGeometry[] = [];

  for (const [ox, oz, s] of [
    [-1.8, -1.2, 1.0],
    [1.6, 1.4, 0.85],
    [0.2, -0.5, 1.15],
  ]) {
    pushCyl(timber, 0.2, 0.28, 2.5 * s, 6, iCx + ox, yGnd + 0.48 + 1.25 * s, iCz + oz);
    const crown = nonIdx(new THREE.IcosahedronGeometry(2.2 * s, 1));
    crown.scale(1, 1.15, 1);
    crown.translate(iCx + ox, yGnd + 0.48 + 4.1 * s, iCz + oz);
    foliage.push(crown);
  }

  // Timber boardwalk bridge connecting Orchard shore onto the central island (y = yGnd + 0.45 m)
  const [bx0, bz0] = (amenity.meta?.bridgeFrom as [number, number]) ?? [-258.5, -16.0];
  const [bx1, bz1] = (amenity.meta?.bridgeTo as [number, number]) ?? [-245.5, -24.5];
  const bLen = Math.hypot(bx1 - bx0, bz1 - bz0);
  const bAng = -Math.atan2(bz1 - bz0, bx1 - bx0);
  const bMidX = (bx0 + bx1) / 2;
  const bMidZ = (bz0 + bz1) / 2;
  const bW = 2.2;
  pushBox(timber, bLen, 0.16, bW, bMidX, yGnd + 0.45, bMidZ, bAng);
  // Handrails & pier pilings along both sides of the bridge
  const ux = (bx1 - bx0) / bLen;
  const uz = (bz1 - bz0) / bLen;
  const nx = -uz;
  const nz = ux;
  for (const side of [-1, 1]) {
    const ox = nx * (bW / 2 - 0.08) * side;
    const oz = nz * (bW / 2 - 0.08) * side;
    pushBox(timber, bLen, 0.08, 0.08, bMidX + ox, yGnd + 1.45, bMidZ + oz, bAng);
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const px = bx0 + ux * (t * bLen) + ox;
      const pz = bz0 + uz * (t * bLen) + oz;
      pushBox(timber, 0.12, 1.55, 0.12, px, yGnd + 0.72, pz, bAng);
    }
  }

  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, foliage, mats.epdmSage);
  return grp;
}

/** #27 Wooded Area: dense multi-tier retained mature forest canopy (28 instanced trees) + woodland rest benches. */
export function buildWoodedArea(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -233.0, x1: -206.0, z0: -92.0, z1: -53.0 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const mulch = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
    mats.walkwayTrail,
  );
  mulch.position.set(cx, yGnd + 0.02, cz);
  mulch.receiveShadow = true;
  grp.add(mulch);

  // 28 tall retained mature woodland trees (7.5–12.0 m)
  const rand = mulberry32(2727);
  const count = 28;
  const trunkGeo = nonIdx(new THREE.CylinderGeometry(0.28, 0.42, 3.8, 6));
  trunkGeo.translate(0, 1.9, 0);
  const crownGeo = nonIdx(new THREE.IcosahedronGeometry(3.2, 1));
  crownGeo.scale(1.05, 1.25, 1.05);
  crownGeo.translate(0, 6.4, 0);

  const trunks = new THREE.InstancedMesh(trunkGeo, mats.timberDark, count);
  const crowns = new THREE.InstancedMesh(
    crownGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
    count,
  );
  trunks.name = 'site:wooded-area:trunks';
  crowns.name = 'site:wooded-area:crowns';
  crowns.castShadow = true;
  crowns.receiveShadow = true;

  const greens = [0x2d5a27, 0x386b30, 0x244d21, 0x457c3a];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const gx = i % 4;
    const gz = Math.floor(i / 4);
    const tx = r.x0 + 2.5 + ((gx + 0.25 + rand() * 0.5) / 4) * (w - 5.0);
    const tz = r.z0 + 2.5 + ((gz + 0.25 + rand() * 0.5) / 7) * (d - 5.0);
    const sc = 0.85 + rand() * 0.45;
    dummy.position.set(tx, yGnd, tz);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    crowns.setMatrixAt(i, dummy.matrix);
    col.setHex(greens[i % greens.length]);
    crowns.setColorAt(i, col);
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  grp.add(trunks, crowns);

  const benches: THREE.BufferGeometry[] = [];
  for (const [ox, oz] of [
    [-7.0, -10.0],
    [5.0, 2.0],
    [-4.0, 12.0],
  ]) {
    pushBox(benches, 2.2, 0.45, 0.55, cx + ox, yGnd + 0.28, cz + oz);
  }
  addMerged(grp, benches, mats.timberTeak);
  return grp;
}

/** #28 Outdoor Camping Site: 4 raised CAD timber tent decks, canvas ridge tents, central campfire pit & log stools. */
export function buildCampingSite(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const [cx, cz] = amenity.center ?? [-257.0, -98.5];
  const pads = (amenity.meta?.pads as [number, number][]) ?? [
    [-261.5, -104.5],
    [-252.5, -102.0],
    [-261.0, -94.0],
    [-252.5, -91.0],
  ];

  const timber: THREE.BufferGeometry[] = [];
  const cream: THREE.BufferGeometry[] = [];
  const olive: THREE.BufferGeometry[] = [];
  const stone: THREE.BufferGeometry[] = [];
  const fire: THREE.BufferGeometry[] = [];

  pads.forEach(([px, pz], idx) => {
    // Raised 4.0 × 4.0 m timber deck
    pushBox(timber, 4.0, 0.26, 4.0, px, yGnd + 0.13, pz);
    // Triangular prism A-frame canvas camp tent (3.2 × 2.4 × 1.9 m)
    const tent = nonIdx(new THREE.CylinderGeometry(0.05, 1.55, 3.0, 3));
    tent.rotateZ(Math.PI / 2);
    tent.scale(1.0, 1.15, 0.95);
    tent.rotateY(idx % 2 === 0 ? 0.35 : -0.45);
    tent.translate(px, yGnd + 1.05, pz);
    (idx % 2 === 0 ? cream : olive).push(tent);
  });

  // Central stone-ring campfire pit + log stools
  pushCyl(stone, 1.45, 1.55, 0.35, 12, cx, yGnd + 0.18, cz);
  pushCyl(fire, 0.85, 0.95, 0.28, 8, cx, yGnd + 0.25, cz);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    pushBox(timber, 1.4, 0.38, 0.42, cx + Math.cos(a) * 2.5, yGnd + 0.2, cz + Math.sin(a) * 2.5, -a + Math.PI / 2);
  }

  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, cream, mats.canvasCream);
  addMerged(grp, olive, mats.canvasOlive);
  addMerged(grp, stone, mats.stoneGranite);
  addMerged(grp, fire, mats.accentOrange);
  return grp;
}

/** #29 Hammock Garden: shaded circular wood-chip clearing with 7 timber-post slung curved fabric hammocks. */
export function buildHammockGarden(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const [cx, cz] = amenity.center ?? [-255.0, -72.5];

  const clearing: THREE.BufferGeometry[] = [];
  const posts: THREE.BufferGeometry[] = [];
  const hammocks: THREE.BufferGeometry[] = [];

  pushCyl(clearing, 6.2, 6.4, 0.14, 18, cx, yGnd + 0.07, cz);

  // 7 curved timber-post hammocks ringing the shaded clearing
  const count = 7;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const hx = cx + Math.cos(a) * 7.6;
    const hz = cz + Math.sin(a) * 7.6;
    const tang = -a + Math.PI / 2;
    const tx = Math.cos(tang);
    const tz = -Math.sin(tang);
    // Twin suspension posts (2.9 m apart)
    pushCyl(posts, 0.08, 0.1, 1.65, 6, hx - tx * 1.45, yGnd + 0.82, hz - tz * 1.45);
    pushCyl(posts, 0.08, 0.1, 1.65, 6, hx + tx * 1.45, yGnd + 0.82, hz + tz * 1.45);
    // Gently slung fabric hammock body
    pushBox(hammocks, 2.55, 0.12, 0.92, hx, yGnd + 0.95, hz, tang);
  }

  addMerged(grp, clearing, mats.walkwayTrail, false, true);
  addMerged(grp, posts, mats.timberDark);
  addMerged(grp, hammocks, mats.canvasCream);
  return grp;
}

/** #30 Pet Park: fenced turf agility yard with double-gate airlock, A-frame ramp, jump hoops, crawl tunnel & weave poles. */
export function buildPetPark(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -244.0, x1: -233.5, z0: -79.0, z1: -62.0 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const turf: THREE.BufferGeometry[] = [];
  const fence: THREE.BufferGeometry[] = [];
  const mesh: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];
  const accent: THREE.BufferGeometry[] = [];

  pushBox(turf, w, 0.14, d, cx, yGnd + 0.07, cz);

  // 1.3 m perimeter picket/mesh fence + entry airlock on south edge
  const fh = 1.3;
  for (const sx of [r.x0, r.x1]) {
    pushBox(fence, 0.07, 0.07, d, sx, yGnd + fh, cz);
    for (let i = 0; i <= 4; i++) {
      pushCyl(fence, 0.045, 0.045, fh, 5, sx, yGnd + fh / 2, r.z0 + (i / 4) * d);
    }
    const p = nonIdx(new THREE.PlaneGeometry(d, fh));
    p.rotateY(Math.PI / 2);
    p.translate(sx, yGnd + fh / 2, cz);
    mesh.push(p);
  }
  for (const sz of [r.z0, r.z1]) {
    pushBox(fence, w, 0.07, 0.07, cx, yGnd + fh, sz);
    for (let i = 0; i <= 3; i++) {
      pushCyl(fence, 0.045, 0.045, fh, 5, r.x0 + (i / 3) * w, yGnd + fh / 2, sz);
    }
    const p = nonIdx(new THREE.PlaneGeometry(w, fh));
    p.translate(cx, yGnd + fh / 2, sz);
    mesh.push(p);
  }

  // Agility A-frame ramp (1.45 m peak)
  pushBox(timber, 1.35, 0.14, 2.2, cx - 2.0, yGnd + 0.82, cz - 4.8, 0, 0.62);
  pushBox(timber, 1.35, 0.14, 2.2, cx - 2.0, yGnd + 0.82, cz - 3.0, 0, -0.62);

  // 2 agility jump hoops
  for (const hz of [cz + 0.2, cz + 2.8]) {
    pushBox(fence, 0.08, 1.35, 0.08, cx - 2.6, yGnd + 0.74, hz);
    pushBox(fence, 0.08, 1.35, 0.08, cx - 1.2, yGnd + 0.74, hz);
    const hoop = nonIdx(new THREE.TorusGeometry(0.45, 0.05, 6, 12));
    hoop.translate(cx - 1.9, yGnd + 0.92, hz);
    accent.push(hoop);
  }

  // Agility crawl tunnel (r = 0.45 m, L = 3.0 m)
  pushCyl(accent, 0.46, 0.46, 3.0, 10, cx + 2.2, yGnd + 0.56, cz - 1.5, Math.PI / 2);

  // 6 slalom weave poles + owner bench
  for (let i = 0; i < 6; i++) {
    pushCyl(accent, 0.035, 0.035, 1.05, 5, cx + 2.3, yGnd + 0.6, cz + 2.2 + i * 0.9);
  }
  pushBox(timber, 2.0, 0.45, 0.52, cx, yGnd + 0.35, r.z1 - 1.4);

  addMerged(grp, turf, mats.epdmSage, false, true);
  addMerged(grp, fence, mats.bronzeSteel);
  addMerged(grp, mesh, mats.fenceMesh, false, false);
  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, accent, mats.accentOrange);
  return grp;
}

/** #31 Orchard: terraced fruit-tree grove organized into 6 neat rows (48 instanced fruit trees in 3 Master Plan color bands). */
export function buildOrchard(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -300.0, x1: -263.5, z0: -34.0, z1: 1.5 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;

  const rows = 6;
  const cols = 8;
  const total = rows * cols;

  // Mulched row beds separating tending aisles
  const beds: THREE.BufferGeometry[] = [];
  for (let row = 0; row < rows; row++) {
    const rz = r.z0 + ((row + 0.5) / rows) * d;
    pushBox(beds, w - 1.6, 0.14, (d / rows) * 0.58, cx, yGnd + 0.07, rz);
  }
  addMerged(grp, beds, mats.walkwayTrail, false, true);

  // 48 instanced orchard fruit trees matching Master Plan green / chartreuse / terracotta-blossom rows
  const trunkGeo = nonIdx(new THREE.CylinderGeometry(0.14, 0.22, 1.85, 6));
  trunkGeo.translate(0, 0.92, 0);
  const crownGeo = nonIdx(new THREE.IcosahedronGeometry(1.75, 1));
  crownGeo.scale(1.05, 0.95, 1.05);
  crownGeo.translate(0, 3.05, 0);

  const trunks = new THREE.InstancedMesh(trunkGeo, mats.timberDark, total);
  const crowns = new THREE.InstancedMesh(
    crownGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 }),
    total,
  );
  trunks.name = 'site:orchard:trunks';
  crowns.name = 'site:orchard:crowns';
  crowns.castShadow = true;
  crowns.receiveShadow = true;

  // 3 seasonal fruit-tree canopy bands matching Master Plan illustration
  const rowColors = [0x3d7a36, 0x3f8f45, 0x5ea844, 0x7cb342, 0xc9734c, 0xb85e3e];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  let idx = 0;
  for (let row = 0; row < rows; row++) {
    const rz = r.z0 + ((row + 0.5) / rows) * d;
    col.setHex(rowColors[row % rowColors.length]);
    for (let c = 0; c < cols; c++) {
      const rx = r.x0 + 2.2 + ((c + 0.5) / cols) * (w - 4.4);
      const sc = 0.88 + ((row * 7 + c * 3) % 5) * 0.06;
      dummy.position.set(rx, yGnd + 0.12, rz);
      dummy.rotation.set(0, (row + c) * 0.9, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
      crowns.setMatrixAt(idx, dummy.matrix);
      crowns.setColorAt(idx, col);
      idx++;
    }
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  grp.add(trunks, crowns);

  return grp;
}
