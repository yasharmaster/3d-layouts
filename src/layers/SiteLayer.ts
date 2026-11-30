import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Layer, LayerContext } from '../core/Layer';
import type { SiteCourt, SiteData } from '../core/types';
import { FLOOR_TO_FLOOR_M, SLAB_THICKNESS_M } from '../config/building';
import { ROOF_LEVEL_M, UNIT_FFL_M } from '../config/levels';
import { buildSiteOccluders, ROOF_PARAPET_M } from '../geometry/siteOccluders';
import { pointInPolygon } from '../geometry/collision';

const APT_CENTER = new THREE.Vector3(4.93, 0, 7.27);

/** Procedural architectural façade texture: 1 V-repeat = 1 storey (FLOOR_TO_FLOOR_M). */
function createTowerFacadeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  // Warm stone-white wall
  g.fillStyle = '#e7e2d8';
  g.fillRect(0, 0, 256, 256);
  // Horizontal floor-slab band at bottom of each storey
  g.fillStyle = '#c8c1b4';
  g.fillRect(0, 232, 256, 24);
  g.fillStyle = '#afa799';
  g.fillRect(0, 250, 256, 6);
  // Window glazing band (sill ~30% up to head ~72% up), broken by piers
  for (const [x, w] of [
    [18, 86],
    [132, 104],
  ]) {
    g.fillStyle = '#3b4a59';
    g.fillRect(x, 68, w, 108);
    // Mullions & subtle sky reflection
    g.fillStyle = '#53697d';
    g.fillRect(x + 4, 72, w / 2 - 6, 48);
    g.fillStyle = '#2a3540';
    g.fillRect(x + w / 2 - 2, 68, 4, 108);
    // Sill ledge
    g.fillStyle = '#bdb5a7';
    g.fillRect(x - 3, 176, w + 6, 6);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  // ExtrudeGeometry uses world metres directly as UVs: 1 repeat per 6 m horizontally, 1 per FLOOR_TO_FLOOR_M vertically
  tex.repeat.set(1 / 6.0, 1 / FLOOR_TO_FLOOR_M);
  tex.anisotropy = 8;
  return tex;
}

/** Paint realistic court markings for Futsal, Cricket, Tennis, and Basketball. */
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
    // Alternating turf stripes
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
    // Penalty arcs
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
    // Cricket practice pitch: tan turf strip down the middle + creases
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

/** Deterministic PRNG so tree placement is reproducible across builds. */
function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Brigade Sanctuary site context & balcony views (Phase 4):
 * - All 8 residential towers (A–H), including the rest of Tower E below, beside, and above E-1625
 * - Clubhouse (G+2) & 25×9 m outdoor swimming pool
 * - Futsal court & Cricket nets (east of Tower E), Tennis & Basketball courts (central courtyard)
 * - Whitefield–Sarjapur Main Road, 6 m fire driveways, NE Lake/Tank, gardens, trees, and horizon haze
 * - Registers exact 3D occluders so SunHoursLayer accounts for Tower D & Tower E shading
 */
export class SiteLayer implements Layer {
  readonly id = 'site';
  readonly group = new THREE.Group();
  readonly labelsGroup = new THREE.Group();
  private ctx!: LayerContext;
  private stackAbove!: THREE.Object3D;
  private unitBeacon!: THREE.Object3D;
  private mode: 'walk' | 'orbit' = 'walk';

  async init(ctx: LayerContext): Promise<void> {
    this.ctx = ctx;
    const res = await fetch(new URL('data/site/sanctuary.json', document.baseURI));
    if (!res.ok) throw new Error(`Could not load site data (${res.status})`);
    const site = (await res.json()) as SiteData;

    this.group.name = 'site';
    this.labelsGroup.name = 'site:labels';
    this.group.add(this.labelsGroup);
    ctx.scene.add(this.group);

    // Subtle distance haze matching East Bengaluru sky horizon (invisible indoors, softens > 1.5 km horizon)
    ctx.scene.fog = new THREE.FogExp2(0xcbd9e6, 0.00018);

    // Register exact 3D sun occluders
    ctx.world.siteOccluders.push(...buildSiteOccluders(site, ctx.data));

    const yGnd = -UNIT_FFL_M;
    const yRoof = ROOF_LEVEL_M - UNIT_FFL_M;
    const yParapetTop = yRoof + ROOF_PARAPET_M;

    const facadeTex = createTowerFacadeTexture();
    const roofCapMat = new THREE.MeshStandardMaterial({ color: 0xc9c3b8, roughness: 0.92 });
    const facadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, roughness: 0.82 });
    const hostFacadeMat = new THREE.MeshStandardMaterial({ map: facadeTex, color: 0xf7f4ee, roughness: 0.8 });
    // ExtrudeGeometry material groups: group 0 = top/bottom caps, group 1 = side walls
    const towerMaterials = [roofCapMat, facadeMat];
    const hostMaterials = [roofCapMat, hostFacadeMat];

    // ---- 1. Towers (A, B&C, D, E, F&G, H) — one mesh per tower so ExtrudeGeometry's [cap, facade] material groups stay intact
    for (const t of site.towers) {
      if (t.isHostTower && t.hostFloor) {
        // Other 7 units + central corridor of Tower E: full height from ground to parapet
        const restMesh = new THREE.Mesh(extrudePlan(t.hostFloor.polygons, yGnd, yParapetTop), hostMaterials);
        restMesh.castShadow = true;
        restMesh.receiveShadow = true;
        restMesh.name = 'site:tower-E-rest';
        this.group.add(restMesh);

        // Stack 25 below E-1625 (Ground + Floors 1..15)
        const belowMesh = new THREE.Mesh(extrudePlan([ctx.data.outline], yGnd, -SLAB_THICKNESS_M), hostMaterials);
        belowMesh.castShadow = true;
        belowMesh.receiveShadow = true;
        belowMesh.name = 'site:tower-E-below';
        this.group.add(belowMesh);

        // Stack 25 above E-1625 (Floors 17..27 + parapet) — hidden during close cutaway orbit, visible in walk & campus orbit
        const aboveMesh = new THREE.Mesh(extrudePlan([ctx.data.outline], FLOOR_TO_FLOOR_M, yParapetTop), hostMaterials);
        aboveMesh.castShadow = true;
        aboveMesh.receiveShadow = true;
        aboveMesh.name = 'site:tower-E-above';
        this.stackAbove = aboveMesh;
        this.group.add(aboveMesh);
      } else {
        const towerMesh = new THREE.Mesh(extrudePlan(t.polygons, yGnd, yParapetTop), towerMaterials);
        towerMesh.castShadow = true;
        towerMesh.receiveShadow = true;
        towerMesh.name = `site:tower:${t.id}`;
        this.group.add(towerMesh);
      }

      for (const lbl of t.labels) {
        this.labelsGroup.add(this.makeLabel(lbl.text, lbl.at[0], yParapetTop + 6, lbl.at[1], t.isHostTower ? '#b45309' : '#1e293b'));
      }
    }

    // Highlight ribbon around E-1625 on Floor 16 (visible in Campus Overview so you can spot your flat immediately)
    {
      const pts = [...ctx.data.outline, ctx.data.outline[0]].map(([x, z]) => new THREE.Vector3(x, FLOOR_TO_FLOOR_M * 0.5, z));
      const loop = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xf59e0b }),
      );
      const badge = this.makeLabel('★ E-1625 (16F · NE)', 8.5, 4.5, -0.6, '#d97706');
      const beacon = new THREE.Group();
      beacon.add(loop, badge);
      beacon.visible = false;
      this.unitBeacon = beacon;
      this.group.add(beacon);
    }

    // ---- 2. Clubhouse & 25×9 m Swimming Pool
    const club = site.clubhouse;
    const clubMat = new THREE.MeshStandardMaterial({ color: 0xeae2d3, roughness: 0.78 });
    const clubMesh = new THREE.Mesh(extrudePlan([club.polygon], yGnd, yGnd + club.heightM), [roofCapMat, clubMat]);
    clubMesh.castShadow = true;
    clubMesh.receiveShadow = true;
    clubMesh.name = 'site:clubhouse';
    this.group.add(clubMesh);
    this.labelsGroup.add(this.makeLabel(club.name, club.labelAt[0], yGnd + club.heightM + 5, club.labelAt[1], '#334155'));

    // Pool deck + water (elevated cleanly above ground layers to prevent depth fighting at campus distance)
    this.addRectPlane(club.swimmingPool.deck, yGnd + 0.16, new THREE.MeshStandardMaterial({ color: 0xd6cab4, roughness: 0.85 }));
    this.addRectPlane(
      club.swimmingPool,
      yGnd + 0.24,
      new THREE.MeshStandardMaterial({ color: 0x14a8e0, roughness: 0.12, metalness: 0.1 }),
    );
    this.labelsGroup.add(
      this.makeLabel(
        club.swimmingPool.name,
        (club.swimmingPool.x0 + club.swimmingPool.x1) / 2,
        yGnd + 5,
        (club.swimmingPool.z0 + club.swimmingPool.z1) / 2,
        '#0284c7',
        0.75,
      ),
    );

    // ---- 3. Site parcel lawn, driveways, landscape zones & boundary wall (spaced by >= 6 cm + polygonOffset for zero z-fighting)
    this.group.add(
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
      this.group.add(
        flatPlanMesh(
          z.polygon,
          yGnd + (zoneOffset[z.kind] ?? 0.0),
          new THREE.MeshStandardMaterial({ color: zoneColors[z.kind] ?? 0x628b48, roughness: 0.92 }),
        ),
      );
    }

    // Compound boundary kerb line
    {
      const bndPts = [...site.siteBoundary, site.siteBoundary[0]].map(([x, z]) => new THREE.Vector3(x, yGnd + 0.35, z));
      this.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(bndPts), new THREE.LineBasicMaterial({ color: 0xd4cfc4 })));
    }

    // ---- 4. Sports Courts (Futsal, Cricket, Tennis, Basketball)
    for (const court of site.courts) {
      const m = this.addRectPlane(
        court,
        yGnd + 0.18,
        new THREE.MeshStandardMaterial({ map: createCourtTexture(court.kind), roughness: 0.8 }),
      );
      m.name = `site:court:${court.id}`;
      this.labelsGroup.add(
        this.makeLabel(court.name, (court.x0 + court.x1) / 2, yGnd + 5, (court.z0 + court.z1) / 2, '#14532d', 0.75),
      );
    }

    // ---- 5. Whitefield–Sarjapur Main Road & NE Water Body
    this.group.add(
      flatPlanMesh(site.mainRoad.wideningCorridor, yGnd - 0.12, new THREE.MeshStandardMaterial({ color: 0x7a7669, roughness: 0.95 })),
      flatPlanMesh(site.mainRoad.carriageway, yGnd, new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.9 })),
      flatPlanMesh(site.mainRoad.median, yGnd + 0.1, new THREE.MeshStandardMaterial({ color: 0x6b8e4e, roughness: 0.9 })),
    );
    for (const lbl of site.mainRoad.labels) {
      this.labelsGroup.add(this.makeLabel(lbl.text, lbl.at[0], yGnd + 8, lbl.at[1], '#374151', 0.9));
    }

    this.group.add(
      flatPlanMesh(site.waterBody.outer, yGnd - 0.08, new THREE.MeshStandardMaterial({ color: 0x8f8876, roughness: 0.95 })),
      flatPlanMesh(
        site.waterBody.water,
        yGnd + 0.06,
        new THREE.MeshStandardMaterial({ color: 0x2f7ea8, roughness: 0.15, metalness: 0.2 }),
      ),
    );
    const wbCenter = site.waterBody.water.reduce((a, b) => [a[0] + b[0] / 4, a[1] + b[1] / 4], [0, 0]);
    this.labelsGroup.add(this.makeLabel(site.waterBody.name, wbCenter[0], yGnd + 7, wbCenter[1], '#0369a1', 0.85));

    // ---- 6. Instanced 3D Trees (wooded reserve, perimeter buffer, courtyards, and surrounding East Bengaluru greenery)
    this.populateTrees(site, yGnd);

    // ---- 7. GUI & camera mode coordination
    ctx.bus.on('view:mode', ({ mode }) => {
      this.mode = mode;
    });

    const layersFolder = ctx.engine.folder('Layers');
    const state = { showSite: true, showLabels: true };
    layersFolder
      .add(state, 'showSite')
      .name('Site & neighbouring towers')
      .onChange((v: boolean) => {
        this.group.visible = v;
        ctx.world.siteEnabled = v;
      });
    layersFolder
      .add(state, 'showLabels')
      .name('Campus tower/court labels')
      .onChange((v: boolean) => {
        this.labelsGroup.visible = v;
      });

    // Add "Campus overview (all 8 towers)" button to View & navigation folder & event listener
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
      .name('Campus overview (all 8 towers)');
  }

  update(): void {
    if (!this.stackAbove) return;
    const cam = this.ctx.camera;
    const dist = cam.position.distanceTo(APT_CENTER);
    const farOrbit = this.mode === 'orbit' && dist >= 48;
    // Adapt near plane so depth precision stays crisp both indoors (0.08 m) and at 350 m campus overview (0.6 m)
    const desiredNear = farOrbit ? 0.6 : 0.08;
    if (Math.abs(cam.near - desiredNear) > 1e-4) {
      cam.near = desiredNear;
      cam.updateProjectionMatrix();
    }
    // In close orbit (< 48 m), cut away Floors 17..27 above E-1625 so Plan View / cutaway orbit sees inside E-1625;
    // in walk mode or far campus orbit (>= 48 m), show the full 27-storey Tower E!
    const cutaway = this.mode === 'orbit' && dist < 48;
    this.stackAbove.visible = !cutaway;
    this.unitBeacon.visible = farOrbit;
  }

  private addRectPlane(r: { x0: number; x1: number; z0: number; z1: number }, y: number, mat: THREE.Material): THREE.Mesh {
    const xMin = Math.min(r.x0, r.x1),
      xMax = Math.max(r.x0, r.x1);
    const zMin = Math.min(r.z0, r.z1),
      zMax = Math.max(r.z0, r.z1);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(xMax - xMin, zMax - zMin).rotateX(-Math.PI / 2), mat);
    m.position.set((xMin + xMax) / 2, y, (zMin + zMax) / 2);
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private populateTrees(site: SiteData, yGnd: number): void {
    const rand = mulberry32(1625);
    const allTowerBoxes = [
      ...site.towers.flatMap((t) => t.boxes),
      ...site.clubhouse.boxes,
      site.clubhouse.swimmingPool.deck,
      ...site.courts,
    ];
    const hitsBuildingOrCourt = (x: number, z: number, pad = 3.5) =>
      allTowerBoxes.some(
        (b) =>
          x >= Math.min(b.x0, b.x1) - pad &&
          x <= Math.max(b.x0, b.x1) + pad &&
          z >= Math.min(b.z0, b.z1) - pad &&
          z <= Math.max(b.z0, b.z1) + pad,
      );

    const positions: [number, number, number][] = []; // [x, z, scale]
    const forestZone = site.zones.find((z) => z.id === 'sw-wooded');
    const gardenZone = site.zones.find((z) => z.id === 'arrival-garden');

    // Dense trees inside SW wooded reserve & arrival garden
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

    // Surrounding East Bengaluru tree canopy outside the site boundary (especially east & north views from balconies!)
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
    this.group.add(trunks, crowns);
  }

  private makeLabel(text: string, x: number, y: number, z: number, bg: string, scale = 1): THREE.Sprite {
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
}
