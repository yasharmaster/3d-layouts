import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SiteAmenity, SiteParkingCluster, SiteServiceYard } from '../../../core/types';
import {
  normalizeRect,
  sampleBicycleOccupancy,
  sampleParkingOccupancy,
  type BicycleBaySpec,
} from './amenityMath';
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
  rotZ = 0,
): void {
  const g = nonIdx(new THREE.BoxGeometry(w, h, d));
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

/** #1 Arrival Plaza: cobbled entry roundabout, planted centre island, stone feature walls & BRIGADE SANCTUARY sign. */
export function buildArrivalPlaza(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const [cx, cz] = amenity.center ?? [-297.5, 10.2];
  const islandR = Number(amenity.meta?.roundaboutRadiusM ?? 6.2);

  const cobble: THREE.BufferGeometry[] = [];
  const stone: THREE.BufferGeometry[] = [];
  const lawn: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const terracotta: THREE.BufferGeometry[] = [];

  // Flared cobblestone arrival plaza pad
  pushCyl(cobble, islandR + 6.5, islandR + 6.8, 0.16, 20, cx, yGnd + 0.08, cz);
  // Central planted roundabout kerb & green crown
  pushCyl(stone, islandR, islandR + 0.25, 0.42, 18, cx, yGnd + 0.26, cz);
  pushCyl(lawn, islandR - 0.35, islandR - 0.35, 0.28, 16, cx, yGnd + 0.42, cz);
  // Central sculptural water/planter urn
  pushCyl(terracotta, 1.5, 1.8, 0.85, 12, cx, yGnd + 0.9, cz);

  // Flanking stone entry feature walls & signage along north and south edges of entry plaza
  pushBox(stone, 11.5, 2.35, 0.55, cx + 2.5, yGnd + 1.25, cz - 9.8, 0.22);
  pushBox(terracotta, 11.8, 0.22, 0.7, cx + 2.5, yGnd + 2.48, cz - 9.8, 0.22);
  pushBox(stone, 9.0, 2.15, 0.55, cx + 3.0, yGnd + 1.15, cz + 9.2, -0.15);
  pushBox(terracotta, 9.3, 0.22, 0.7, cx + 3.0, yGnd + 2.28, cz + 9.2, -0.15);

  // BRIGADE SANCTUARY signage board mounted on north feature wall facing Whitefield–Sarjapur Road
  const signMesh = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.4, 0.16), mats.entrySign);
  signMesh.position.set(cx + 2.3, yGnd + 1.45, cz - 9.45);
  signMesh.rotation.y = 0.22;
  signMesh.castShadow = true;
  grp.add(signMesh);

  // Approach bollard lights lining arrival boulevard
  for (let i = 0; i < 8; i++) {
    const bx = cx + 14 + i * 9.5;
    pushCyl(bronze, 0.09, 0.11, 1.05, 6, bx, yGnd + 0.52, cz - 6.6);
    pushCyl(bronze, 0.09, 0.11, 1.05, 6, bx, yGnd + 0.52, cz + 6.4);
  }

  addMerged(grp, cobble, mats.cobblePlaza, false, true);
  addMerged(grp, stone, mats.sandstone);
  addMerged(grp, lawn, mats.epdmSage, false, true);
  addMerged(grp, terracotta, mats.terracotta);
  addMerged(grp, bronze, mats.bronzeSteel);
  return grp;
}

/** #2 Security Cabin: twin masonry/glazed guardhouses, cantilevered 4.5 m portal canopy & boom barriers. */
export function buildSecurityCabin(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const north = normalizeRect(
    (amenity.meta?.northCabin as { x0: number; x1: number; z0: number; z1: number }) ?? {
      x0: -291.5,
      x1: -286.2,
      z0: 2.8,
      z1: 6.4,
    },
  );
  const south = normalizeRect(
    (amenity.meta?.southCabin as { x0: number; x1: number; z0: number; z1: number }) ?? {
      x0: -290.5,
      x1: -286.3,
      z0: 14.2,
      z1: 17.4,
    },
  );

  const masonry: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const terracotta: THREE.BufferGeometry[] = [];
  const orange: THREE.BufferGeometry[] = [];

  for (const cab of [north, south]) {
    const w = cab.x1 - cab.x0;
    const d = cab.z1 - cab.z0;
    const cx = (cab.x0 + cab.x1) / 2;
    const cz = (cab.z0 + cab.z1) / 2;
    pushBox(masonry, w, 1.15, d, cx, yGnd + 0.58, cz);
    pushBox(glass, w - 0.18, 1.35, d - 0.18, cx, yGnd + 1.82, cz);
    pushBox(terracotta, w + 0.7, 0.42, d + 0.7, cx, yGnd + 2.75, cz);
    pushBox(bronze, w + 0.85, 0.16, d + 0.85, cx, yGnd + 3.04, cz);
  }

  // Cantilevered arrival portal canopy spanning between north & south security cabins (4.5 m clear)
  const gateX = (north.x0 + north.x1) / 2;
  const gateZ = (north.z1 + south.z0) / 2;
  const spanZ = south.z0 - north.z1 + 1.4;
  pushBox(bronze, 0.45, 4.45, 0.45, gateX, yGnd + 2.22, north.z1 + 0.2);
  pushBox(bronze, 0.45, 4.45, 0.45, gateX, yGnd + 2.22, south.z0 - 0.2);
  pushBox(terracotta, 4.2, 0.42, spanZ + 1.4, gateX, yGnd + 4.48, gateZ);
  pushBox(bronze, 4.4, 0.16, spanZ + 1.6, gateX, yGnd + 4.74, gateZ);

  // Twin boom barrier posts & horizontal barrier arms across entry/exit lanes
  pushBox(orange, 0.36, 1.1, 0.36, gateX + 0.8, yGnd + 0.55, north.z1 + 0.45);
  pushBox(orange, 0.1, 0.1, 3.6, gateX + 0.8, yGnd + 0.96, north.z1 + 2.4);
  pushBox(orange, 0.36, 1.1, 0.36, gateX - 0.8, yGnd + 0.55, south.z0 - 0.45);
  pushBox(orange, 0.1, 0.1, 3.6, gateX - 0.8, yGnd + 0.96, south.z0 - 2.4);

  addMerged(grp, masonry, mats.sandstone);
  addMerged(grp, glass, mats.glassDark);
  addMerged(grp, bronze, mats.bronzeSteel);
  addMerged(grp, terracotta, mats.terracotta);
  addMerged(grp, orange, mats.accentOrange);
  return grp;
}

/**
 * #3 Clock Tower: faithful to official Brigade Sanctuary hero render — 12.0 m slender gridded
 * terracotta/sandstone shaft, single-pitched angled crown, square analog clock face & BRIGADE plaque.
 */
export function buildClockTower(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const [cx, cz] = amenity.center ?? [-293.0, 4.0];
  const totalH = amenity.dimensions?.heightM ?? 12.0;

  const sandstone: THREE.BufferGeometry[] = [];
  const terracotta: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];

  // Stepped arrival plinth (4.8 × 4.8 m)
  pushBox(sandstone, 4.8, 0.35, 4.8, cx, yGnd + 0.175, cz);
  pushBox(sandstone, 3.6, 0.35, 3.6, cx, yGnd + 0.525, cz);

  // Main slender terracotta shaft (2.4 × 2.4 m) rising to ~11.1 m
  const shaftH = totalH - 1.5;
  pushBox(terracotta, 2.4, shaftH, 2.4, cx, yGnd + 0.7 + shaftH / 2, cz);

  // Gridded sandstone architectural reveal ribs & corner pilasters (matching hero render)
  for (let y = 2.2; y < totalH - 1.4; y += 1.65) {
    pushBox(sandstone, 2.52, 0.14, 2.52, cx, yGnd + y, cz);
  }
  for (const sx of [-1.18, 1.18]) {
    for (const sz of [-1.18, 1.18]) {
      pushBox(bronze, 0.14, shaftH + 0.2, 0.14, cx + sx, yGnd + 0.7 + shaftH / 2, cz + sz);
    }
  }

  // Single-pitched angled terracotta & bronze crown reaching 12.0 m peak
  pushBox(terracotta, 2.65, 0.85, 2.55, cx, yGnd + totalH - 0.65, cz, 0, 0.26);
  pushBox(bronze, 2.85, 0.18, 2.75, cx, yGnd + totalH - 0.18, cz, 0, 0.26);

  // Illuminated analog clock face on West (road-facing) & East (campus-facing) elevations
  const clockY = yGnd + totalH - 2.35;
  for (const sx of [-1.24, 1.24]) {
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.55, 1.55), mats.clockFace);
    face.position.set(cx + sx, clockY, cz);
    grp.add(face);
    // Dark bronze BRIGADE branding plaque directly beneath the clock face
    pushBox(bronze, 0.1, 0.48, 1.65, cx + sx, clockY - 1.25, cz);
  }

  addMerged(grp, sandstone, mats.sandstone);
  addMerged(grp, terracotta, mats.terracotta);
  addMerged(grp, bronze, mats.bronzeSteel);
  return grp;
}

/**
 * #4 Car Parking: renders all 16 CAD surface parking clusters with crisp white stall striping,
 * concrete wheel-stops, and sparse (~30%) neutral-tone instanced low-poly parked cars.
 */
export function buildCarParking(
  clusters: SiteParkingCluster[],
  yGnd: number,
  mats: CampusMaterialLibrary,
  occupancyRatio = 0.3,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'site:amenity:car-parking';

  const kerbs: THREE.BufferGeometry[] = [];
  for (const c of clusters) {
    const n = normalizeRect(c);
    const w = n.x1 - n.x0;
    const d = n.z1 - n.z0;
    const cx = (n.x0 + n.x1) / 2;
    const cz = (n.z0 + n.z1) / 2;

    const bay = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
      mats.parkingMaterial(c.orientation, c.stalls),
    );
    bay.position.set(cx, yGnd + 0.09, cz);
    bay.receiveShadow = true;
    grp.add(bay);

    // Low concrete wheel-stop kerb along cluster edge
    if (c.orientation === 'E-W') {
      pushBox(kerbs, w, 0.16, 0.22, cx, yGnd + 0.14, n.z0 + 0.25);
    } else {
      pushBox(kerbs, 0.22, 0.16, d, n.x0 + 0.25, yGnd + 0.14, cz);
    }
  }
  addMerged(grp, kerbs, mats.concreteLight, false, true);

  // Sparse neutral-tone instanced parked cars (~30% of bays)
  const { vehicles } = sampleParkingOccupancy(clusters, occupancyRatio, 404);
  if (vehicles.length > 0) {
    const bodyGeo = new THREE.BoxGeometry(1.78, 0.72, 4.15);
    bodyGeo.translate(0, 0.56, 0);
    const cabinGeo = new THREE.BoxGeometry(1.52, 0.56, 2.15);
    cabinGeo.translate(0, 1.15, -0.12);

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.35 });
    const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, vehicles.length);
    const cabins = new THREE.InstancedMesh(cabinGeo, mats.glassDark, vehicles.length);
    bodies.name = 'site:parking:cars-body';
    cabins.name = 'site:parking:cars-cabin';
    bodies.castShadow = true;
    bodies.receiveShadow = true;

    const neutralPaints = [0xd8dde3, 0x6b7280, 0x374151, 0xe8e4dc, 0x9ca3af, 0x3b4d63];
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    vehicles.forEach((v, i) => {
      dummy.position.set(v.x, yGnd + 0.08, v.z);
      dummy.rotation.set(0, v.yawRad, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bodies.setMatrixAt(i, dummy.matrix);
      cabins.setMatrixAt(i, dummy.matrix);
      col.setHex(neutralPaints[v.colorIndex % neutralPaints.length]);
      bodies.setColorAt(i, col);
    });
    bodies.instanceMatrix.needsUpdate = true;
    cabins.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    grp.add(bodies, cabins);
  }

  return grp;
}

/** #5 Services: renders all 6 CAD electrical transformer yards, DG enclosure, Gas Bank & NW Civic Reserve. */
export function buildServicesYards(
  yards: SiteServiceYard[],
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = 'site:amenity:services';

  const pad: THREE.BufferGeometry[] = [];
  const wall: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const hedge: THREE.BufferGeometry[] = [];

  for (const y of yards) {
    const n = normalizeRect(y);
    const w = n.x1 - n.x0;
    const d = n.z1 - n.z0;
    const cx = (n.x0 + n.x1) / 2;
    const cz = (n.z0 + n.z1) / 2;

    pushBox(pad, w, 0.18, d, cx, yGnd + 0.09, cz);

    const wallH = y.kind === 'civic-reserve' ? 1.55 : 2.25;
    // Perimeter screen walls (leaving a 2.5 m gate opening on the south face)
    pushBox(wall, w, wallH, 0.24, cx, yGnd + wallH / 2, n.z0 + 0.12);
    pushBox(wall, 0.24, wallH, d, n.x0 + 0.12, yGnd + wallH / 2, cz);
    pushBox(wall, 0.24, wallH, d, n.x1 - 0.12, yGnd + wallH / 2, cz);
    const gateSeg = Math.max(0.5, (w - 2.6) / 2);
    pushBox(wall, gateSeg, wallH, 0.24, n.x0 + gateSeg / 2, yGnd + wallH / 2, n.z1 - 0.12);
    pushBox(wall, gateSeg, wallH, 0.24, n.x1 - gateSeg / 2, yGnd + wallH / 2, n.z1 - 0.12);

    if (y.kind === 'civic-reserve') {
      // Perimeter privacy hedge strip inside NW Provision for Services reserve
      pushBox(hedge, w - 1.8, 1.15, 1.0, cx, yGnd + 0.72, n.z0 + 1.0);
      pushBox(hedge, w - 1.8, 1.15, 1.0, cx, yGnd + 0.72, n.z1 - 1.0);
      pushBox(bronze, 6.0, 2.5, 4.5, cx - 5.5, yGnd + 1.4, cz - 4.0);
    } else if (y.kind === 'dg') {
      // Acoustic DG set housings + exhaust flue
      pushBox(bronze, w * 0.42, 2.35, d * 0.52, cx - w * 0.18, yGnd + 1.32, cz);
      pushBox(steel, w * 0.34, 2.05, d * 0.48, cx + w * 0.22, yGnd + 1.18, cz);
      pushCyl(steel, 0.22, 0.25, 3.6, 8, cx - w * 0.32, yGnd + 2.0, n.z0 + 0.8);
    } else if (y.kind === 'gas-bank') {
      // Twin ventilated cylinder banks
      for (const sx of [-1, 1]) {
        pushBox(steel, w * 0.32, 1.65, d * 0.5, cx + sx * (w * 0.22), yGnd + 0.98, cz);
      }
    } else {
      // Transformer cubicles
      const count = w > 10 ? 3 : 2;
      for (let i = 0; i < count; i++) {
        const tx = n.x0 + ((i + 0.5) / count) * (w - 1.2) + 0.6;
        pushBox(bronze, Math.min(2.4, (w - 1.6) / count - 0.4), 1.95, Math.min(2.2, d - 1.6), tx, yGnd + 1.12, cz);
      }
    }
  }

  addMerged(grp, pad, mats.concreteLight, false, true);
  addMerged(grp, wall, mats.sandstone);
  addMerged(grp, steel, mats.galvanizedSteel);
  addMerged(grp, bronze, mats.bronzeSteel);
  addMerged(grp, hedge, mats.epdmSage);
  return grp;
}

/** #24 Bicycle Parking Lots: covered polycarbonate canopies, galvanized bike racks & ~30% instanced bicycles. */
export function buildBicycleParking(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const bays = (amenity.meta?.instances ?? [
    { cx: -64.2, cz: 3.4, w: 6.5, d: 2.6, rotDeg: 0, racks: 10 },
  ]) as BicycleBaySpec[];
  const ratio = Number(amenity.meta?.occupancyRatio ?? 0.3);

  const pad: THREE.BufferGeometry[] = [];
  const bronze: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  const canopy: THREE.BufferGeometry[] = [];

  for (const bay of bays) {
    const rad = ((bay.rotDeg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const toW = (lx: number, lz: number): [number, number] => [
      bay.cx + lx * cos - lz * sin,
      bay.cz + lx * sin + lz * cos,
    ];

    pushBox(pad, bay.w, 0.14, bay.d, bay.cx, yGnd + 0.07, bay.cz, -rad);
    // Canopy support posts & translucent roof
    for (const lx of [-bay.w / 2 + 0.3, 0, bay.w / 2 - 0.3]) {
      const [px, pz] = toW(lx, -bay.d / 2 + 0.25);
      pushBox(bronze, 0.12, 2.35, 0.12, px, yGnd + 1.25, pz, -rad);
    }
    pushBox(canopy, bay.w + 0.3, 0.08, bay.d + 0.3, bay.cx, yGnd + 2.42, bay.cz, -rad);

    // Inverted-U galvanized bike racks
    const usableW = Math.max(1, bay.w - 0.8);
    for (let i = 0; i < bay.racks; i++) {
      const lx = -usableW / 2 + ((i + 0.5) / bay.racks) * usableW;
      const [rx, rz] = toW(lx, 0);
      pushBox(steel, 0.06, 0.78, 0.82, rx, yGnd + 0.52, rz, -rad);
    }
  }

  addMerged(grp, pad, mats.concreteDeck, false, true);
  addMerged(grp, bronze, mats.bronzeSteel);
  addMerged(grp, steel, mats.galvanizedSteel);
  addMerged(grp, canopy, mats.canopyGlass, false, false);

  // Sparse (~30%) instanced bicycles parked neatly in racks
  const { bikes } = sampleBicycleOccupancy(bays, ratio, 2404);
  if (bikes.length > 0) {
    const bikeGeo = nonIdx(
      mergeGeometries([
        nonIdx(new THREE.TorusGeometry(0.32, 0.04, 5, 10)).rotateY(Math.PI / 2).translate(0, 0.36, -0.52),
        nonIdx(new THREE.TorusGeometry(0.32, 0.04, 5, 10)).rotateY(Math.PI / 2).translate(0, 0.36, 0.52),
        nonIdx(new THREE.BoxGeometry(0.08, 0.45, 1.05)).translate(0, 0.65, 0),
        nonIdx(new THREE.BoxGeometry(0.56, 0.06, 0.06)).translate(0, 0.98, 0.45),
      ]),
    );
    const bikeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.4 });
    const inst = new THREE.InstancedMesh(bikeGeo, bikeMat, bikes.length);
    inst.name = 'site:bicycle-parking:bikes';
    const colors = [0x2563eb, 0xdc2626, 0x059669, 0xd97706, 0x334155];
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    bikes.forEach((b, i) => {
      dummy.position.set(b.x, yGnd + 0.14, b.z);
      dummy.rotation.set(0, b.yawRad, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      col.setHex(colors[b.colorIndex % colors.length]);
      inst.setColorAt(i, col);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    grp.add(inst);
  }

  return grp;
}
