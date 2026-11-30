import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LayerContext } from '../../core/Layer';
import type { CampusSiteData, SiteCourt } from '../../core/types';
import { roofLevelM, unitFflM } from '../../config/layoutConfig';
import { buildCampusOccluders, ROOF_PARAPET_M, siteLevelOptionsFromBuilding } from '../../geometry/siteOccluders';
import { pointInPolygon } from '../../geometry/collision';

export interface SiteRendererHandle {
  group: THREE.Group;
  labelsGroup: THREE.Group;
  update?: () => void;
}

/** Procedural architectural façade texture: 1 V-repeat = 1 storey (floorToFloorM). */
function createTowerFacadeTexture(floorToFloorM: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e7e2d8';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#c8c1b4';
  g.fillRect(0, 232, 256, 24);
  g.fillStyle = '#afa799';
  g.fillRect(0, 250, 256, 6);
  for (const [x, w] of [
    [18, 86],
    [132, 104],
  ]) {
    g.fillStyle = '#3b4a59';
    g.fillRect(x, 68, w, 108);
    g.fillStyle = '#53697d';
    g.fillRect(x + 4, 72, w / 2 - 6, 48);
    g.fillStyle = '#2a3540';
    g.fillRect(x + w / 2 - 2, 68, 4, 108);
    g.fillStyle = '#bdb5a7';
    g.fillRect(x - 3, 176, w + 6, 6);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1 / 6.0, 1 / floorToFloorM);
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

function extrudePlan(polys: [number, number][][], y0: number, y1: number): THREE.BufferGeometry {
  const depth = y1 - y0;
  const geos = polys.map((p) => {
    const g = new THREE.ExtrudeGeometry(shapeFromPlan(p), { depth, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, y0, 0);
    return g;
  });
  return geos.length === 1 ? geos[0] : mergeGeometries(geos);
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

  const facadeTex = createTowerFacadeTexture(b.floorToFloorM);
  const roofCapMat = new THREE.MeshStandardMaterial({ color: 0xc9c3b8, roughness: 0.92 });
  const facadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, roughness: 0.82 });
  const hostFacadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, color: 0xf7f4ee, roughness: 0.8 });
  const towerMaterials = [roofCapMat, facadeMat];
  const hostMaterials = [roofCapMat, hostFacadeMat];

  let stackAbove: THREE.Object3D | null = null;
  let unitBeacon: THREE.Object3D | null = null;
  let mode: 'walk' | 'orbit' = 'walk';
  const aptCenter = new THREE.Vector3(ctx.planCenter[0], 0, ctx.planCenter[1]);

  for (const t of site.towers) {
    if (t.isHostTower && t.hostFloor) {
      const restMesh = new THREE.Mesh(extrudePlan(t.hostFloor.polygons, yGnd, yParapetTop), hostMaterials);
      restMesh.castShadow = true;
      restMesh.receiveShadow = true;
      restMesh.name = 'site:tower-E-rest';
      group.add(restMesh);

      const belowMesh = new THREE.Mesh(extrudePlan([ctx.data.outline], yGnd, -b.slabThicknessM), hostMaterials);
      belowMesh.castShadow = true;
      belowMesh.receiveShadow = true;
      belowMesh.name = 'site:tower-E-below';
      group.add(belowMesh);

      const aboveMesh = new THREE.Mesh(extrudePlan([ctx.data.outline], b.floorToFloorM, yParapetTop), hostMaterials);
      aboveMesh.castShadow = true;
      aboveMesh.receiveShadow = true;
      aboveMesh.name = 'site:tower-E-above';
      stackAbove = aboveMesh;
      group.add(aboveMesh);
    } else {
      const towerMesh = new THREE.Mesh(extrudePlan(t.polygons, yGnd, yParapetTop), towerMaterials);
      towerMesh.castShadow = true;
      towerMesh.receiveShadow = true;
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
  const clubMat = new THREE.MeshStandardMaterial({ color: 0xeae2d3, roughness: 0.78 });
  const clubMesh = new THREE.Mesh(extrudePlan([club.polygon], yGnd, yGnd + club.heightM), [roofCapMat, clubMat]);
  clubMesh.castShadow = true;
  clubMesh.receiveShadow = true;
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
