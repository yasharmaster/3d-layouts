import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SiteAmenity } from '../../../core/types';
import { normalizeRect } from './amenityMath';
import type { CampusMaterialLibrary } from './sharedMaterials';

function nonIdx(g: THREE.BufferGeometry): THREE.BufferGeometry {
  return g.index ? g.toNonIndexed() : g;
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
): void {
  const g = nonIdx(new THREE.BoxGeometry(w, h, d));
  if (rotX !== 0) g.rotateX(rotX);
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
): void {
  const g = nonIdx(new THREE.CylinderGeometry(rt, rb, h, segs));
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

/** #15 Amphitheatre: 5 concentric stepped seating tiers descending south toward a raised timber stage & acoustic screen. */
export function buildAmphitheatre(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -49.5, x1: -19.0, z0: -2.0, z1: 23.5 });
  const cx = (r.x0 + r.x1) / 2;
  const stageZ = r.z1 - 4.2;

  const stone: THREE.BufferGeometry[] = [];
  const lawn: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];

  // Base court apron
  pushBox(stone, r.x1 - r.x0, 0.16, r.z1 - r.z0, cx, yGnd + 0.08, (r.z0 + r.z1) / 2);

  // 5 concentric hexagonal/U-shaped seating tiers stepping up northward from the performance plaza
  const tiers = 5;
  const stepH = 0.45;
  for (let i = 0; i < tiers; i++) {
    const h = stepH * (i + 1);
    const yMid = yGnd + h / 2;
    const dist = 5.4 + i * 2.15;
    const backZ = stageZ - dist - 1.2;
    const spanW = 10.5 + i * 3.1;
    const treadD = 1.65;

    // North main bank
    pushBox(stone, spanW, h, treadD, cx, yMid, backZ);
    // Green turf strip on top rear of each tier
    pushBox(lawn, spanW - 0.6, 0.08, treadD * 0.45, cx, yGnd + h + 0.04, backZ - treadD * 0.2);

    // Angled NW & NE wing seating arms (creating the Master Plan's hexagonal bowl)
    const wingLen = 5.0 + i * 1.15;
    for (const sx of [-1, 1]) {
      const wx = cx + sx * (spanW / 2 + wingLen * 0.32);
      const wz = backZ + wingLen * 0.42;
      pushBox(stone, wingLen, h, treadD, wx, yMid, wz, sx * -0.62);
      pushBox(lawn, wingLen - 0.5, 0.08, treadD * 0.42, wx, yGnd + h + 0.04, wz, sx * -0.62);
    }
  }

  // Central access steps cutting smoothly up the north bank
  for (let s = 0; s < tiers * 2; s++) {
    const sh = 0.225 * (s + 1);
    pushBox(stone, 2.2, 0.22, 1.05, cx, yGnd + sh - 0.11, stageZ - 5.4 - s * 1.08);
  }

  // Raised performance stage (south side) + timber deck + 3.6 m acoustic slatted backdrop screen
  const stageW = 12.6;
  const stageD = 5.4;
  pushBox(stone, stageW + 0.6, 0.65, stageD + 0.6, cx, yGnd + 0.325, stageZ);
  pushBox(timber, stageW, 0.12, stageD, cx, yGnd + 0.71, stageZ);
  // Backdrop screen along south edge of stage
  const backScreenZ = stageZ + stageD / 2 - 0.25;
  for (const sx of [-5.2, -2.6, 0, 2.6, 5.2]) {
    pushBox(bronze, 0.22, 2.95, 0.22, cx + sx, yGnd + 0.72 + 1.48, backScreenZ);
  }
  pushBox(bronze, 10.8, 0.22, 0.28, cx, yGnd + 3.62, backScreenZ);
  for (let slat = -10; slat <= 10; slat++) {
    pushBox(timber, 0.14, 2.75, 0.08, cx + slat * 0.48, yGnd + 2.15, backScreenZ);
  }

  addMerged(grp, stone, mats.stoneGranite);
  addMerged(grp, lawn, mats.epdmSage, false, true);
  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, bronze, mats.bronzeSteel);
  return grp;
}

/** #14 Community Gathering: paved social plaza with 9 circular raised tree-planter islands + east shaded pergola. */
export function buildCommunityGathering(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -46.5, x1: -23.5, z0: 25.0, z1: 48.0 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const paving: THREE.BufferGeometry[] = [];
  const kerb: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];
  const foliage: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];

  pushBox(paving, w, 0.16, d, cx, yGnd + 0.08, cz);

  // 9 circular raised planter-bench tree pods matching CAD layout (3 × 3 organic staggered grid)
  const podOffsets: [number, number, number][] = [
    [-6.2, -6.5, 1.75],
    [0.0, -7.2, 1.9],
    [5.8, -5.8, 1.65],
    [-6.8, 0.2, 1.8],
    [-0.6, -0.4, 2.1],
    [5.6, 0.6, 1.7],
    [-5.8, 6.6, 1.65],
    [0.4, 6.4, 1.85],
    [6.0, 6.8, 1.6],
  ];
  for (const [ox, oz, rad] of podOffsets) {
    const px = cx + ox;
    const pz = cz + oz;
    pushCyl(kerb, rad, rad + 0.08, 0.48, 12, px, yGnd + 0.38, pz);
    pushCyl(timber, 0.18, 0.24, 2.3, 6, px, yGnd + 1.55, pz);
    const crown = nonIdx(new THREE.IcosahedronGeometry(rad * 1.15, 1));
    crown.scale(1, 0.78, 1);
    crown.translate(px, yGnd + 3.35, pz);
    foliage.push(crown);
  }

  // East edge community pergola lounge
  const pergX = r.x1 - 2.0;
  for (const dz of [-5.0, 0, 5.0]) {
    pushBox(bronze, 0.2, 3.0, 0.2, pergX, yGnd + 1.65, cz + dz);
  }
  pushBox(timber, 2.6, 0.16, 11.2, pergX, yGnd + 3.16, cz);

  addMerged(grp, paving, mats.concreteDeck, false, true);
  addMerged(grp, kerb, mats.sandstone);
  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, foliage, mats.epdmSage);
  addMerged(grp, bronze, mats.bronzeSteel);
  return grp;
}

/** #16 Children's Play Area: EPDM play court, 3 climbing mounds, multi-tower play fort + slide, swings, dome & 3 parent pavilions. */
export function buildChildrensPlayArea(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -67.5, x1: -47.5, z0: 9.5, z1: 50.5 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const coral: THREE.BufferGeometry[] = [];
  const ochre: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];
  const terracotta: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const orange: THREE.BufferGeometry[] = [];

  // Two-tone rubberized EPDM safety mat
  pushBox(coral, w, 0.16, d, cx, yGnd + 0.08, cz);
  pushBox(ochre, w * 0.62, 0.18, d * 0.78, cx + 1.2, yGnd + 0.09, cz);

  // 3 sculptural rubberized climbing mounds (concentric circles in CAD)
  const mounds: [number, number, number, number][] = [
    [cx + 3.2, cz - 10.5, 2.7, 1.05],
    [cx + 2.8, cz + 1.5, 3.0, 1.15],
    [cx + 3.0, cz + 12.5, 2.5, 0.95],
  ];
  for (const [mx, mz, mr, mh] of mounds) {
    const dome = nonIdx(new THREE.SphereGeometry(mr, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2));
    dome.scale(1, mh / mr, 1);
    dome.translate(mx, yGnd + 0.16, mz);
    coral.push(dome);
  }

  // Multi-deck adventure play fort (4.2 m peak) + slide
  const fx = cx - 1.2;
  const fz = cz - 4.0;
  for (const dx of [-1.4, 1.4]) {
    for (const dz of [-1.4, 1.4]) {
      pushBox(timber, 0.18, 3.2, 0.18, fx + dx, yGnd + 1.75, fz + dz);
    }
  }
  pushBox(timber, 3.0, 0.18, 3.0, fx, yGnd + 1.85, fz);
  const fortRoof = nonIdx(new THREE.ConeGeometry(2.4, 1.05, 4));
  fortRoof.rotateY(Math.PI / 4);
  fortRoof.translate(fx, yGnd + 3.72, fz);
  terracotta.push(fortRoof);
  // Angled slide chute
  pushBox(orange, 0.75, 0.16, 3.6, fx, yGnd + 1.05, fz + 2.9, 0, 0.48);

  // A-frame double swing set (2.8 m tall)
  const sx = cx - 1.5;
  const sz = cz + 8.5;
  pushBox(bronze, 4.4, 0.12, 0.12, sx, yGnd + 2.85, sz);
  for (const endX of [-2.1, 2.1]) {
    pushBox(bronze, 0.11, 2.95, 0.11, sx + endX, yGnd + 1.5, sz - 0.65, 0, 0.22);
    pushBox(bronze, 0.11, 2.95, 0.11, sx + endX, yGnd + 1.5, sz + 0.65, 0, -0.22);
  }
  for (const seatX of [-0.8, 0.8]) {
    pushBox(orange, 0.55, 0.08, 0.28, sx + seatX, yGnd + 0.72, sz);
  }

  // Geodesic rope-climbing dome (2.3 m tall)
  const domeGeo = nonIdx(new THREE.IcosahedronGeometry(2.15, 1));
  domeGeo.scale(1, 0.95, 1);
  domeGeo.translate(cx - 0.8, yGnd + 1.2, cz + 15.2);
  bronze.push(domeGeo);

  // 3 shaded parent-viewing pavilions along the western Tower G edge
  for (const pz of [cz - 13.0, cz, cz + 13.0]) {
    const px = r.x0 + 2.1;
    pushBox(timber, 3.2, 0.22, 6.2, px, yGnd + 0.22, pz);
    for (const dz of [-2.6, 2.6]) {
      pushBox(bronze, 0.18, 2.95, 0.18, px - 1.2, yGnd + 1.65, pz + dz);
      pushBox(bronze, 0.18, 2.95, 0.18, px + 1.2, yGnd + 1.65, pz + dz);
    }
    pushBox(terracotta, 3.6, 0.18, 6.8, px, yGnd + 3.15, pz);
  }

  addMerged(grp, coral, mats.epdmCoral, false, true);
  addMerged(grp, ochre, mats.epdmOchre, false, true);
  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, terracotta, mats.terracotta);
  addMerged(grp, bronze, mats.bronzeSteel);
  addMerged(grp, orange, mats.accentOrange);
  return grp;
}

/** #11 Tot Lot Play Area: toddler EPDM mat, covered sandpit, mini-slide, spring riders & balance logs. */
export function buildTotLot(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -53.5, x1: -36.5, z0: -63.5, z1: -48.5 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const ochre: THREE.BufferGeometry[] = [];
  const sand: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];
  const orange: THREE.BufferGeometry[] = [];

  pushBox(ochre, w, 0.16, d, cx, yGnd + 0.08, cz);
  // Sandpit
  pushBox(timber, 4.4, 0.35, 3.4, cx - 3.6, yGnd + 0.25, cz - 1.8);
  pushBox(sand, 3.9, 0.24, 2.9, cx - 3.6, yGnd + 0.28, cz - 1.8);
  // Toddler mini-slide (1.65 m)
  pushBox(timber, 1.4, 1.55, 1.4, cx + 2.2, yGnd + 0.92, cz - 1.6);
  pushBox(orange, 0.65, 0.14, 2.3, cx + 2.2, yGnd + 0.72, cz + 0.1, 0, 0.55);
  // 3 spring riders + balance logs
  for (const [rx, rz] of [
    [cx - 1.0, cz + 3.2],
    [cx + 1.2, cz + 3.6],
    [cx + 3.4, cz + 2.8],
  ]) {
    pushCyl(orange, 0.16, 0.16, 0.68, 6, rx, yGnd + 0.5, rz);
    pushBox(orange, 0.35, 0.32, 0.78, rx, yGnd + 0.95, rz);
  }
  for (let i = 0; i < 3; i++) {
    pushCyl(timber, 0.22, 0.22, 1.4, 6, cx - 4.5 + i * 1.4, yGnd + 0.3, cz + 3.5);
  }

  addMerged(grp, ochre, mats.epdmOchre, false, true);
  addMerged(grp, sand, mats.sandGolden, false, true);
  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, orange, mats.accentOrange);
  return grp;
}

/** #12 Cognitive Play Area: multi-pod circular sensory mounds, activity wall & seating ring. */
export function buildCognitivePlay(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -35.5, x1: -16.5, z0: -62.5, z1: -44.5 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const base: THREE.BufferGeometry[] = [];
  const sage: THREE.BufferGeometry[] = [];
  const ochre: THREE.BufferGeometry[] = [];
  const coral: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];

  pushBox(base, w, 0.15, d, cx, yGnd + 0.075, cz);

  // 11 sensory stepping/play pods matching CAD circles
  const pods: [number, number, number, number, number][] = [
    [-5.5, -5.2, 1.8, 0.36, 0],
    [-1.2, -5.8, 1.5, 0.28, 1],
    [3.6, -5.0, 1.9, 0.42, 2],
    [-6.0, -0.5, 1.4, 0.24, 2],
    [-1.8, -0.8, 2.0, 0.46, 0],
    [2.8, -0.2, 1.6, 0.32, 1],
    [6.4, -1.2, 1.3, 0.22, 0],
    [-5.0, 4.4, 1.7, 0.34, 1],
    [-0.4, 4.8, 1.5, 0.3, 2],
    [4.0, 4.5, 1.8, 0.38, 0],
    [0.8, 2.0, 1.2, 0.22, 1],
  ];
  for (const [ox, oz, rad, h, col] of pods) {
    const target = col === 0 ? sage : col === 1 ? ochre : coral;
    pushCyl(target, rad * 0.92, rad, h, 12, cx + ox, yGnd + 0.15 + h / 2, cz + oz);
  }

  // Interactive sensory chalk / acoustic wall panel (1.6 m tall)
  pushBox(timber, 4.8, 1.6, 0.22, cx, yGnd + 0.95, r.z0 + 1.4);

  addMerged(grp, base, mats.concreteDeck, false, true);
  addMerged(grp, sage, mats.epdmSage);
  addMerged(grp, ochre, mats.epdmOchre);
  addMerged(grp, coral, mats.epdmCoral);
  addMerged(grp, timber, mats.timberTeak);
  return grp;
}

/** #13 Flag Post: triangular patterned stone plaza, circular stepped pedestal & 9.5 m flagpole with tricolour pennant. */
export function buildFlagPost(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const [cx, cz] = amenity.center ?? [-61.8, -53.0];

  // Triangular plaza slab matching CAD signature triangle
  const triShape = new THREE.Shape([
    new THREE.Vector2(cx - 5.4, -(cz - 4.4)),
    new THREE.Vector2(cx + 5.4, -(cz - 4.4)),
    new THREE.Vector2(cx, -(cz + 5.2)),
  ]);
  const triGeo = nonIdx(new THREE.ExtrudeGeometry(triShape, { depth: 0.18, bevelEnabled: false }));
  triGeo.rotateX(-Math.PI / 2);
  triGeo.translate(0, yGnd + 0.02, 0);
  const triMesh = new THREE.Mesh(triGeo, mats.sandstone);
  triMesh.receiveShadow = true;
  grp.add(triMesh);

  const stone: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  const saffron: THREE.BufferGeometry[] = [];
  const white: THREE.BufferGeometry[] = [];
  const green: THREE.BufferGeometry[] = [];

  // Two-step circular granite pedestal
  pushCyl(stone, 2.1, 2.2, 0.24, 16, cx, yGnd + 0.3, cz);
  pushCyl(stone, 1.35, 1.45, 0.24, 16, cx, yGnd + 0.54, cz);
  // 9.5 m tapered stainless flagpole + finial orb
  pushCyl(steel, 0.055, 0.11, 9.0, 8, cx, yGnd + 0.66 + 4.5, cz);
  const orb = nonIdx(new THREE.SphereGeometry(0.14, 8, 6));
  orb.translate(cx, yGnd + 9.74, cz);
  steel.push(orb);

  // Tricolour pennant flying eastward from top of mast
  pushBox(saffron, 2.1, 0.42, 0.04, cx + 1.12, yGnd + 9.25, cz);
  pushBox(white, 2.1, 0.42, 0.04, cx + 1.12, yGnd + 8.83, cz);
  pushBox(green, 2.1, 0.42, 0.04, cx + 1.12, yGnd + 8.41, cz);

  addMerged(grp, stone, mats.stoneGranite);
  addMerged(grp, steel, mats.galvanizedSteel);
  addMerged(grp, saffron, mats.accentOrange);
  addMerged(grp, white, mats.whiteTrim);
  addMerged(grp, green, mats.epdmSage);
  return grp;
}

/** #7 Senior Citizen Court: shaded granite seating plaza with timber-slat pergola & 6 ergonomic benches. */
export function buildSeniorCitizenCourt(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -104.5, x1: -88.5, z0: -67.0, z1: -47.0 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const stone: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];
  const foliage: THREE.BufferGeometry[] = [];

  pushBox(stone, w, 0.18, d, cx, yGnd + 0.09, cz);

  // Central 8 × 8 m open timber-slat pergola (3.0 m tall)
  const pw = 8.0;
  const pd = 8.0;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushBox(bronze, 0.22, 3.0, 0.22, cx + sx * (pw / 2), yGnd + 1.68, cz + sz * (pd / 2));
    }
  }
  pushBox(bronze, pw + 0.5, 0.22, 0.22, cx, yGnd + 3.18, cz - pd / 2);
  pushBox(bronze, pw + 0.5, 0.22, 0.22, cx, yGnd + 3.18, cz + pd / 2);
  for (let i = -3; i <= 3; i++) {
    pushBox(timber, 0.16, 0.14, pd + 0.5, cx + i * 1.15, yGnd + 3.3, cz);
  }

  // 6 benches arranged calmly around the plaza + 4 low corner planters
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const bx = cx + Math.cos(a) * 5.2;
    const bz = cz + Math.sin(a) * 5.2;
    pushBox(timber, 2.0, 0.46, 0.58, bx, yGnd + 0.4, bz, -a + Math.PI / 2);
    pushBox(timber, 2.0, 0.42, 0.1, bx + Math.cos(a) * 0.26, yGnd + 0.8, bz + Math.sin(a) * 0.26, -a + Math.PI / 2);
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = cx + sx * (w / 2 - 1.4);
      const pz = cz + sz * (d / 2 - 1.4);
      pushBox(stone, 2.2, 0.55, 2.2, px, yGnd + 0.45, pz);
      pushBox(foliage, 1.8, 0.5, 1.8, px, yGnd + 0.92, pz);
    }
  }

  addMerged(grp, stone, mats.sandstone);
  addMerged(grp, bronze, mats.bronzeSteel);
  addMerged(grp, timber, mats.timberTeak);
  addMerged(grp, foliage, mats.epdmSage);
  return grp;
}

/** #8 Reflexology Walkway: textured pebble sensory footpath + brushed-steel grip handrails. */
export function buildReflexologyWalkway(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -88.0, x1: -69.0, z0: -62.5, z1: -53.5 });
  const w = r.x1 - r.x0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const strip = new THREE.Mesh(
    new THREE.PlaneGeometry(w, 2.8).rotateX(-Math.PI / 2),
    mats.reflexology,
  );
  strip.position.set(cx, yGnd + 0.19, cz);
  strip.receiveShadow = true;
  grp.add(strip);

  const kerb: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  pushBox(kerb, w + 0.4, 0.14, 3.2, cx, yGnd + 0.11, cz);

  // Twin side handrails (0.95 m tall) along the acupressure walk
  for (const sz of [-1.45, 1.45]) {
    pushBox(steel, w - 0.6, 0.055, 0.055, cx, yGnd + 1.05, cz + sz);
    for (let i = 0; i <= 5; i++) {
      const px = r.x0 + 0.6 + (i / 5) * (w - 1.2);
      pushCyl(steel, 0.035, 0.035, 0.92, 5, px, yGnd + 0.58, cz + sz);
    }
  }

  addMerged(grp, kerb, mats.stoneGranite, false, true);
  addMerged(grp, steel, mats.galvanizedSteel);
  return grp;
}

/** #9 Leisure Pavilions: 6 cantilevered terracotta-roofed shaded pavilions along North Spine & H–D garden edge. */
export function buildLeisurePavilions(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const instances = (amenity.meta?.instances ?? [
    { cx: -75.0, cz: -65.5, w: 7.5, d: 3.8, rotDeg: 0 },
  ]) as { cx: number; cz: number; w: number; d: number; rotDeg?: number }[];

  const deck: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const roof: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];

  for (const p of instances) {
    const rad = ((p.rotDeg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const toW = (lx: number, lz: number): [number, number] => [
      p.cx + lx * cos - lz * sin,
      p.cz + lx * sin + lz * cos,
    ];

    pushBox(deck, p.w, 0.22, p.d, p.cx, yGnd + 0.11, p.cz, -rad);
    for (const lx of [-p.w / 2 + 0.45, p.w / 2 - 0.45]) {
      for (const lz of [-p.d / 2 + 0.45, p.d / 2 - 0.45]) {
        const [wx, wz] = toW(lx, lz);
        pushBox(bronze, 0.18, 3.0, 0.18, wx, yGnd + 1.65, wz, -rad);
      }
    }
    // Slightly tilted cantilevered terracotta roof slab
    pushBox(roof, p.w + 0.8, 0.22, p.d + 0.8, p.cx, yGnd + 3.22, p.cz, -rad, 0.07);
    // Built-in timber lounge bench
    const [bx, bz] = toW(0, -p.d * 0.22);
    pushBox(timber, p.w - 1.4, 0.46, 0.65, bx, yGnd + 0.45, bz, -rad);
  }

  addMerged(grp, deck, mats.concreteDeck);
  addMerged(grp, bronze, mats.bronzeSteel);
  addMerged(grp, roof, mats.terracotta);
  addMerged(grp, timber, mats.timberTeak);
  return grp;
}

/** #21 Gazebos: all 3 open-sided garden gazebos with stone plinths, hipped terracotta roofs & wrap benches. */
export function buildGazebos(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const instances = (amenity.meta?.instances ?? [
    { cx: 62.0, cz: 26.0, sizeM: 4.6 },
  ]) as { cx: number; cz: number; sizeM: number }[];

  const plinth: THREE.BufferGeometry[] = [];
  const posts: THREE.BufferGeometry[] = [];
  const roofs: THREE.BufferGeometry[] = [];
  const timber: THREE.BufferGeometry[] = [];

  for (const gz of instances) {
    const s = gz.sizeM;
    const hs = s / 2;
    pushBox(plinth, s + 0.5, 0.26, s + 0.5, gz.cx, yGnd + 0.13, gz.cz);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushBox(posts, 0.2, 2.75, 0.2, gz.cx + sx * (hs - 0.25), yGnd + 1.6, gz.cz + sz * (hs - 0.25));
      }
    }
    // Hipped 4-sided pitched roof (peak at yGnd + 3.95 m)
    const hip = nonIdx(new THREE.ConeGeometry(s * 0.82, 1.15, 4));
    hip.rotateY(Math.PI / 4);
    hip.translate(gz.cx, yGnd + 3.45, gz.cz);
    roofs.push(hip);
    // Built-in benches along two sides
    pushBox(timber, s - 1.2, 0.44, 0.52, gz.cx, yGnd + 0.48, gz.cz - hs + 0.55);
    pushBox(timber, s - 1.2, 0.44, 0.52, gz.cx, yGnd + 0.48, gz.cz + hs - 0.55);
  }

  addMerged(grp, plinth, mats.sandstone);
  addMerged(grp, posts, mats.bronzeSteel);
  addMerged(grp, roofs, mats.terracotta);
  addMerged(grp, timber, mats.timberTeak);
  return grp;
}
