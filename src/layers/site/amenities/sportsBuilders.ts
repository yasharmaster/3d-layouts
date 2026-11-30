import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SiteAmenity, SiteCourt } from '../../../core/types';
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
): void {
  const g = nonIdx(new THREE.BoxGeometry(w, h, d));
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

function pushPlaneVertical(
  arr: THREE.BufferGeometry[],
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  rotY = 0,
): void {
  const g = nonIdx(new THREE.PlaneGeometry(w, h));
  if (rotY !== 0) g.rotateY(rotY);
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
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  parent.add(mesh);
}

/**
 * Adds a 3D post-and-rail perimeter fence with translucent mesh panels in local coordinates centered at (0,0).
 */
function addPerimeterFence(
  steelArr: THREE.BufferGeometry[],
  meshArr: THREE.BufferGeometry[],
  w: number,
  d: number,
  h: number,
  yBase: number,
  sides: { n?: boolean; s?: boolean; e?: boolean; w?: boolean } = { n: true, s: true, e: true, w: true },
): void {
  const hw = w / 2;
  const hd = d / 2;
  const postStep = 4.2;

  const addRun = (len: number, x: number, z: number, rotY: number) => {
    const count = Math.max(2, Math.round(len / postStep) + 1);
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    for (let i = 0; i < count; i++) {
      const t = -len / 2 + (i / (count - 1)) * len;
      pushCyl(steelArr, 0.055, 0.055, h, 5, x + t * cos, yBase + h / 2, z - t * sin);
    }
    pushBox(steelArr, len, 0.07, 0.07, x, yBase + h, z, rotY);
    pushBox(steelArr, len, 0.06, 0.06, x, yBase + h * 0.5, z, rotY);
    pushPlaneVertical(meshArr, len, h, x, yBase + h / 2, z, rotY);
  };

  if (sides.n) addRun(w, 0, -hd, 0);
  if (sides.s) addRun(w, 0, hd, 0);
  if (sides.w) addRun(d, -hw, 0, Math.PI / 2);
  if (sides.e) addRun(d, hw, 0, Math.PI / 2);
}

/** Adds 4 corner 8.0 m sports floodlight poles around a court centered at (0, 0). */
function addFloodlights(
  steelArr: THREE.BufferGeometry[],
  lampArr: THREE.BufferGeometry[],
  w: number,
  d: number,
  yBase: number,
  heightM = 8.0,
): void {
  const hw = w / 2 + 0.55;
  const hd = d / 2 + 0.55;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * hw;
      const pz = sz * hd;
      pushCyl(steelArr, 0.08, 0.13, heightM, 6, px, yBase + heightM / 2, pz);
      pushBox(steelArr, 0.9, 0.12, 0.2, px - sx * 0.25, yBase + heightM, pz - sz * 0.25);
      pushBox(lampArr, 0.72, 0.26, 0.28, px - sx * 0.35, yBase + heightM - 0.12, pz - sz * 0.35);
    }
  }
}

/**
 * Builds all 6 3D campus sports courts & rinks (#17 Tennis, #18 Basketball, #19 Beach Volleyball,
 * #20 Futsal, #22 Cricket Practice Nets, #25 Skating Rink) with nets, hoops, goals, cages, floodlights & bleachers.
 */
export function buildSportsCourtsGroup(
  courts: SiteCourt[],
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'site:sports-courts';

  // Global shared material buckets across axis-aligned courts to minimize draw calls
  const globalConcrete: THREE.BufferGeometry[] = [];
  const globalTimber: THREE.BufferGeometry[] = [];
  const globalBronze: THREE.BufferGeometry[] = [];

  for (const court of courts) {
    const n = normalizeRect(court);
    const w = n.x1 - n.x0;
    const d = n.z1 - n.z0;
    const cx = (n.x0 + n.x1) / 2;
    const cz = (n.z0 + n.z1) / 2;

    const cg = new THREE.Group();
    cg.name = `site:court:${court.id}`;
    cg.position.set(cx, yGnd, cz);
    if (court.rotationDeg) {
      cg.rotation.y = (-court.rotationDeg * Math.PI) / 180;
    }

    // Court surface plane (local Y = +0.18)
    const surf = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
      mats.courtMaterial(court.kind),
    );
    surf.position.y = 0.18;
    surf.receiveShadow = true;
    cg.add(surf);

    const steel: THREE.BufferGeometry[] = [];
    const bronze: THREE.BufferGeometry[] = [];
    const white: THREE.BufferGeometry[] = [];
    const orange: THREE.BufferGeometry[] = [];
    const timber: THREE.BufferGeometry[] = [];
    const concrete: THREE.BufferGeometry[] = [];
    const meshPanels: THREE.BufferGeometry[] = [];
    const netPanels: THREE.BufferGeometry[] = [];
    const glassPanels: THREE.BufferGeometry[] = [];

    if (court.kind === 'tennis') {
      // #17 Tennis Court: 0.95 m center net, 3.6 m perimeter fence, 4 × 8.0 m floodlights
      const netW = Math.min(w - 2.4, 12.8);
      pushCyl(bronze, 0.06, 0.06, 1.07, 6, -netW / 2, 0.71, 0);
      pushCyl(bronze, 0.06, 0.06, 1.07, 6, netW / 2, 0.71, 0);
      pushBox(white, netW, 0.07, 0.06, 0, 1.13, 0);
      pushPlaneVertical(netPanels, netW, 0.92, 0, 0.67, 0);

      addPerimeterFence(bronze, meshPanels, w + 0.3, d + 0.3, 3.6, 0.18);
      addFloodlights(bronze, white, w, d, 0.18, 8.0);
    } else if (court.kind === 'basketball') {
      // #18 Basketball Court: 2 cantilevered hoops (3.05 m rim, 3.9 m backboard top), end ball-stop fences, 4 floodlights
      for (const sz of [-1, 1]) {
        const baseZ = sz * (d / 2 - 0.6);
        const boardZ = sz * (d / 2 - 2.0);
        const rimZ = sz * (d / 2 - 2.42);
        pushBox(bronze, 0.22, 3.35, 0.22, 0, 1.85, baseZ);
        pushBox(bronze, 0.18, 0.18, 1.45, 0, 3.35, (baseZ + boardZ) / 2);
        pushBox(white, 1.86, 1.12, 0.06, 0, 3.35, boardZ);
        pushPlaneVertical(glassPanels, 1.72, 0.98, 0, 3.35, boardZ - sz * 0.04);
        const rim = nonIdx(new THREE.TorusGeometry(0.24, 0.028, 6, 14));
        rim.rotateX(Math.PI / 2);
        rim.translate(0, 3.05, rimZ);
        orange.push(rim);
      }
      addPerimeterFence(bronze, meshPanels, w + 0.3, d + 0.3, 3.2, 0.18, { n: true, s: true });
      addFloodlights(bronze, white, w, d, 0.18, 8.0);
    } else if (court.kind === 'futsal') {
      // #20 Futsal Court (5-a-side): 3.0 × 2.0 m goalposts + 4.5 m full cage enclosure + 4 floodlights
      for (const sz of [-1, 1]) {
        const gz = sz * (d / 2 - 1.5);
        const backZ = gz + sz * 1.1;
        pushCyl(white, 0.065, 0.065, 2.05, 6, -1.5, 1.2, gz);
        pushCyl(white, 0.065, 0.065, 2.05, 6, 1.5, 1.2, gz);
        pushBox(white, 3.12, 0.11, 0.11, 0, 2.2, gz);
        // Back frame + net
        pushBox(white, 3.05, 0.08, 0.08, 0, 2.15, backZ);
        pushCyl(white, 0.045, 0.045, 2.0, 5, -1.5, 1.18, backZ);
        pushCyl(white, 0.045, 0.045, 2.0, 5, 1.5, 1.18, backZ);
        pushPlaneVertical(netPanels, 3.0, 2.0, 0, 1.18, backZ);
        pushPlaneVertical(netPanels, 1.1, 2.0, -1.5, 1.18, (gz + backZ) / 2, Math.PI / 2);
        pushPlaneVertical(netPanels, 1.1, 2.0, 1.5, 1.18, (gz + backZ) / 2, Math.PI / 2);
      }
      addPerimeterFence(bronze, meshPanels, w + 0.3, d + 0.3, 4.5, 0.18);
      addFloodlights(bronze, white, w, d, 0.18, 8.0);
    } else if (court.kind === 'beach-volleyball') {
      // #19 Beach Volleyball Court: raised timber/concrete sand kerb, 2.43 m net, referee stand & east ball-stop mesh
      const kerbH = 0.28;
      pushBox(timber, w + 0.5, kerbH, 0.32, 0, 0.14, -d / 2 - 0.12);
      pushBox(timber, w + 0.5, kerbH, 0.32, 0, 0.14, d / 2 + 0.12);
      pushBox(timber, 0.32, kerbH, d + 0.5, -w / 2 - 0.12, 0.14, 0);
      pushBox(timber, 0.32, kerbH, d + 0.5, w / 2 + 0.12, 0.14, 0);

      const netW = Math.min(w - 1.2, 9.2);
      pushCyl(steel, 0.06, 0.06, 2.6, 6, -netW / 2, 1.48, 0);
      pushCyl(steel, 0.06, 0.06, 2.6, 6, netW / 2, 1.48, 0);
      pushBox(white, netW, 0.08, 0.05, 0, 2.6, 0);
      pushPlaneVertical(netPanels, netW, 1.0, 0, 2.08, 0);

      // Referee chair on west edge
      pushBox(steel, 0.75, 1.65, 0.75, -netW / 2 - 0.65, 1.0, 0);
      pushBox(orange, 0.55, 0.4, 0.55, -netW / 2 - 0.65, 1.98, 0);

      // East ball-stop mesh fence
      addPerimeterFence(bronze, meshPanels, w + 0.4, d + 0.4, 3.6, 0.18, { e: true });
    } else if (court.kind === 'cricket') {
      // #22 Cricket Practice Nets: 4.0 m dual-lane galvanized pipe cage, translucent green netting & wooden stumps
      const cageH = 4.0;
      addPerimeterFence(steel, meshPanels, w, d, cageH, 0.18, { n: true, s: true, w: true, e: true });
      // Center lane divider net & overhead support crossbars
      pushPlaneVertical(meshPanels, w, cageH, 0, 0.18 + cageH / 2, 0);
      for (let i = -3; i <= 3; i++) {
        const bx = (i / 3) * (w / 2 - 0.3);
        pushBox(steel, 0.07, 0.07, d, bx, 0.18 + cageH, 0);
      }
      // Roof net canopy
      const roofNet = nonIdx(new THREE.PlaneGeometry(w, d));
      roofNet.rotateX(-Math.PI / 2);
      roofNet.translate(0, 0.18 + cageH, 0);
      meshPanels.push(roofNet);

      // Wooden stumps in both lanes (N & S lanes along local Z)
      for (const lz of [-d / 4, d / 4]) {
        for (const lx of [-w / 2 + 2.2, w / 2 - 2.2]) {
          for (const st of [-0.11, 0, 0.11]) {
            pushCyl(timber, 0.022, 0.022, 0.72, 5, lx, 0.54, lz + st);
          }
        }
      }
    } else if (court.kind === 'skating') {
      // #25 Skating Rink: 1.1 m perimeter safety guardrail + south terracotta spectator deck with benches
      const railH = 1.1;
      const hw = w / 2 + 0.2;
      const hd = d / 2 + 0.2;
      // Top & mid tubular guardrails on all 4 sides (with 2.2 m entry gap on west side)
      pushBox(steel, w + 0.4, 0.06, 0.06, 0, 0.18 + railH, -hd);
      pushBox(steel, w + 0.4, 0.05, 0.05, 0, 0.18 + railH * 0.52, -hd);
      pushBox(steel, w + 0.4, 0.06, 0.06, 0, 0.18 + railH, hd);
      pushBox(steel, w + 0.4, 0.05, 0.05, 0, 0.18 + railH * 0.52, hd);
      pushBox(steel, 0.06, 0.06, d + 0.4, hw, 0.18 + railH, 0);
      pushBox(steel, 0.05, 0.05, d + 0.4, hw, 0.18 + railH * 0.52, 0);
      // West side split for 2.2 m entry gate
      const sideSeg = (d - 2.2) / 2;
      for (const sz of [-1, 1]) {
        pushBox(steel, 0.06, 0.06, sideSeg, -hw, 0.18 + railH, sz * (1.1 + sideSeg / 2));
      }
      // Stanchions around perimeter
      for (let ix = -4; ix <= 4; ix++) {
        const px = (ix / 4) * hw;
        pushCyl(steel, 0.045, 0.045, railH, 5, px, 0.18 + railH / 2, -hd);
        pushCyl(steel, 0.045, 0.045, railH, 5, px, 0.18 + railH / 2, hd);
      }
      for (const iz of [-1, 0, 1]) {
        pushCyl(steel, 0.045, 0.045, railH, 5, hw, 0.18 + railH / 2, iz * (hd * 0.65));
      }
      // South spectator terrace + 3 timber benches
      pushBox(concrete, w - 1.5, 0.24, 3.8, 0, 0.12, hd + 2.1);
      for (const bx of [-6.0, 0, 6.0]) {
        pushBox(timber, 2.4, 0.45, 0.55, bx, 0.46, hd + 2.3);
        pushBox(timber, 2.4, 0.42, 0.1, bx, 0.85, hd + 2.55);
      }
    }

    addMerged(cg, steel, mats.galvanizedSteel);
    addMerged(cg, bronze, mats.bronzeSteel);
    addMerged(cg, white, mats.whiteTrim);
    addMerged(cg, orange, mats.accentOrange);
    addMerged(cg, timber, mats.timberTeak);
    addMerged(cg, concrete, mats.terracotta, false, true);
    addMerged(cg, meshPanels, mats.fenceMesh, false, false);
    addMerged(cg, netPanels, mats.netWhite, false, false);
    addMerged(cg, glassPanels, mats.canopyGlass, false, false);

    root.add(cg);
  }

  // Stepped concrete spectator bleachers / staircase bridging between Tennis (#17) & Basketball (#18)
  const tennis = courts.find((c) => c.kind === 'tennis');
  const bball = courts.find((c) => c.kind === 'basketball');
  if (tennis && bball) {
    const tN = normalizeRect(tennis);
    const bN = normalizeRect(bball);
    const gapX0 = tN.x1 + 0.5;
    const gapX1 = bN.x0 - 0.5;
    if (gapX1 - gapX0 > 1.5) {
      const gx = (gapX0 + gapX1) / 2;
      const gw = gapX1 - gapX0;
      const gz0 = Math.max(tN.z0, bN.z0) + 1.0;
      const gz1 = Math.min(tN.z1, bN.z1) - 1.0;
      const gd = gz1 - gz0;
      const gcz = (gz0 + gz1) / 2;
      const steps = 6;
      for (let i = 0; i < steps; i++) {
        const sh = 0.22 * (i + 1);
        const sw = gw * (1 - (i / steps) * 0.55);
        pushBox(globalConcrete, sw, 0.22, gd, gx, yGnd + sh - 0.11, gcz);
      }
      pushBox(globalBronze, 0.08, 0.95, gd, gx, yGnd + 1.45, gcz);
      pushBox(globalTimber, 0.5, 0.12, gd - 2, gx - gw * 0.35, yGnd + 0.52, gcz);
    }
  }

  addMerged(root, globalConcrete, mats.concreteLight);
  addMerged(root, globalTimber, mats.timberTeak);
  addMerged(root, globalBronze, mats.bronzeSteel);

  return root;
}

/** #23 Outdoor Gym: rubberized fitness deck + 6 stylized outdoor calisthenics & cardio stations. */
export function buildOutdoorGym(
  amenity: SiteAmenity,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group {
  const grp = new THREE.Group();
  grp.name = `site:amenity:${amenity.id}`;
  const r = normalizeRect(amenity.rect ?? { x0: -38.5, x1: -26.5, z0: 50.2, z1: 56.2 });
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;

  const pad: THREE.BufferGeometry[] = [];
  const kerb: THREE.BufferGeometry[] = [];
  const frame: THREE.BufferGeometry[] = [];
  const accent: THREE.BufferGeometry[] = [];

  pushBox(kerb, w + 0.5, 0.16, d + 0.5, cx, yGnd + 0.08, cz);
  pushBox(pad, w, 0.19, d, cx, yGnd + 0.095, cz);

  // Station 1: Calisthenics pull-up & dip rig (2.45 m tall)
  const rigX = r.x0 + 2.3;
  for (const dx of [-1.2, 0, 1.2]) {
    pushCyl(frame, 0.06, 0.06, 2.45, 6, rigX + dx, yGnd + 1.4, cz - 1.1);
  }
  pushCyl(accent, 0.035, 0.035, 2.5, 6, rigX, yGnd + 2.52, cz - 1.1, 0, Math.PI / 2);
  // Parallel dip bars
  for (const dz of [-0.35, 0.35]) {
    pushCyl(frame, 0.045, 0.045, 1.35, 5, rigX - 0.7, yGnd + 0.85, cz + 1.2 + dz);
    pushCyl(frame, 0.045, 0.045, 1.35, 5, rigX + 0.7, yGnd + 0.85, cz + 1.2 + dz);
    pushBox(accent, 1.5, 0.07, 0.07, rigX, yGnd + 1.52, cz + 1.2 + dz);
  }

  // Stations 2–5: Cross-trainer, chest press, air walker & outdoor rower arrayed across pad
  const xs = [cx - 1.6, cx + 0.6, cx + 2.8, r.x1 - 1.8];
  xs.forEach((sx, idx) => {
    const sz = idx % 2 === 0 ? cz - 1.15 : cz + 1.15;
    pushCyl(frame, 0.07, 0.09, 1.75, 6, sx, yGnd + 1.05, sz);
    pushBox(accent, 0.55, 0.42, 0.42, sx + 0.45, yGnd + 0.9, sz);
    pushBox(frame, 1.1, 0.08, 0.08, sx, yGnd + 1.75, sz);
    pushBox(accent, 0.4, 0.1, 0.75, sx - 0.42, yGnd + 0.62, sz);
  });

  // Station 6: Sit-up incline bench
  pushBox(frame, 0.45, 0.55, 0.45, cx - 1.4, yGnd + 0.45, cz + 1.35);
  pushBox(accent, 1.55, 0.12, 0.5, cx - 1.4, yGnd + 0.76, cz + 1.35);

  addMerged(grp, kerb, mats.concreteLight, false, true);
  addMerged(grp, pad, mats.epdmCharcoal, false, true);
  addMerged(grp, frame, mats.bronzeSteel);
  addMerged(grp, accent, mats.accentAmber);
  return grp;
}
