import * as THREE from 'three';
import type { LayerContext } from '../../core/Layer';
import type { PlanRect, PlotSiteData } from '../../core/types';
import { buildPlotOccluders } from '../../geometry/siteOccluders';
import type { SiteRendererHandle } from './CampusSiteRenderer';

function createHouseFacadeTexture(storeys: number, baseColor: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = baseColor;
  g.fillRect(0, 0, 256, 256);

  // Horizontal storey band & roof parapet trim
  const rows = Math.max(1, storeys);
  const rowH = 220 / rows;
  g.fillStyle = 'rgba(0,0,0,0.08)';
  g.fillRect(0, 28, 256, 8);
  for (let r = 0; r < rows; r++) {
    const y0 = 36 + r * rowH;
    g.fillStyle = 'rgba(0,0,0,0.09)';
    g.fillRect(0, y0 + rowH - 8, 256, 8);
    // Subtle shaded residential windows
    for (const x of [36, 152]) {
      g.fillStyle = '#475569';
      g.fillRect(x, y0 + rowH * 0.24, 68, rowH * 0.44);
      g.fillStyle = '#64748b';
      g.fillRect(x + 4, y0 + rowH * 0.27, 28, rowH * 0.36);
      g.fillStyle = '#cbd5e1';
      g.fillRect(x - 4, y0 + rowH * 0.24 + rowH * 0.44, 76, 5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeSpriteLabel(text: string, x: number, y: number, z: number, bg: string, scale = 1): THREE.Sprite {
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
  g.font = '600 32px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 49, 476);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(6.4 * scale, 1.2 * scale, 1);
  s.position.set(x, y, z);
  s.renderOrder = 6;
  return s;
}

function addPlane(group: THREE.Group, r: PlanRect, y: number, mat: THREE.Material, name?: string): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r.x1 - r.x0, r.z1 - r.z0).rotateX(-Math.PI / 2), mat);
  m.position.set((r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2);
  m.receiveShadow = true;
  if (name) m.name = name;
  group.add(m);
  return m;
}

/**
 * Independent residential plot site renderer:
 * - 3 adjacent neighbour buildings (N, E/rear, S) + opposite-side street row
 * - Front road (carriageway, centre markings, kerbs/footpaths, street trees)
 * - Front compound wall, metal entry gate, and porch driveway ramp
 */
export function buildPlotSite(ctx: LayerContext, site: PlotSiteData): SiteRendererHandle {
  const group = new THREE.Group();
  const labelsGroup = new THREE.Group();
  group.name = 'site';
  labelsGroup.name = 'site:labels';
  group.add(labelsGroup);

  const fogColor = ctx.config.fogColor ? new THREE.Color(ctx.config.fogColor) : new THREE.Color(0xdfd8cc);
  ctx.scene.fog = new THREE.FogExp2(fogColor, ctx.config.fogDensity ?? 0.00035);

  ctx.world.siteOccluders.push(...buildPlotOccluders(site));

  const yRoad = site.roadY;

  // 1. Neighbouring buildings (adjacent N/E/S + opposite side of West road)
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xc9c2b5, roughness: 0.94 });
  const parapetMat = new THREE.MeshStandardMaterial({ color: 0xd9d1c3, roughness: 0.9 });

  for (const n of site.neighbours) {
    const w = n.x1 - n.x0;
    const d = n.z1 - n.z0;
    const h = n.heightAboveRoadM;
    const wallTex = createHouseFacadeTexture(n.storeys, n.color ?? '#e5dccb');
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.86 });
    const sideMat = new THREE.MeshStandardMaterial({ color: n.color ?? '#e5dccb', roughness: 0.92 });
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      [sideMat, sideMat, roofMat, roofMat, wallMat, wallMat],
    );
    mesh.position.set((n.x0 + n.x1) / 2, yRoad + h / 2, (n.z0 + n.z1) / 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `site:neighbour:${n.id}`;
    group.add(mesh);

    // Subtle coping rim on top of neighbour roof
    const rim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.12, d + 0.08), parapetMat);
    rim.position.set((n.x0 + n.x1) / 2, yRoad + h + 0.06, (n.z0 + n.z1) / 2);
    group.add(rim);

    const storeyTag = n.storeys <= 1 ? 'Ground Floor' : `G+${n.storeys - 1}`;
    labelsGroup.add(
      makeSpriteLabel(
        `${n.name} (${storeyTag})`,
        (n.x0 + n.x1) / 2,
        yRoad + h + 1.4,
        (n.z0 + n.z1) / 2,
        '#334155',
        0.9,
      ),
    );
  }

  // 2. Front West road (carriageway + centre dashed line + footpaths)
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.92 });
  addPlane(group, site.road, yRoad, roadMat, 'site:road');

  // Subtle dashed centreline along road (running along X since West road is at +z)
  const roadZMid = (site.road.z0 + site.road.z1) / 2;
  const dashMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.8 });
  for (let x = site.road.x0 + 2; x < site.road.x1 - 2; x += 5) {
    addPlane(group, { x0: x, x1: x + 2.4, z0: roadZMid - 0.07, z1: roadZMid + 0.07 }, yRoad + 0.015, dashMat);
  }

  const walkMat = new THREE.MeshStandardMaterial({ color: 0xbfb8aa, roughness: 0.9 });
  if (site.road.footpaths) {
    for (const fp of site.road.footpaths) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(fp.x1 - fp.x0, 0.14, fp.z1 - fp.z0), walkMat);
      m.position.set((fp.x0 + fp.x1) / 2, yRoad + 0.07, (fp.z0 + fp.z1) / 2);
      m.receiveShadow = true;
      group.add(m);
    }
  }
  labelsGroup.add(
    makeSpriteLabel(site.road.name, (site.plotRect.x0 + site.plotRect.x1) / 2, yRoad + 1.8, roadZMid, '#1e293b', 0.95),
  );

  // 3. Front compound wall & metal gate
  if (site.frontGate) {
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xeae4d8, roughness: 0.9 });
    const hW = site.frontGate.wallHeightAboveRoadM;
    for (const w of site.frontGate.wallRects) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w.x1 - w.x0, hW, w.z1 - w.z0), wallMat);
      m.position.set((w.x0 + w.x1) / 2, yRoad + hW / 2, (w.z0 + w.z1) / 2);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }
    // Metal grille gate (vertical bars + top/bottom rails)
    const gr = site.frontGate.gateRect;
    const hG = site.frontGate.gateHeightAboveRoadM;
    const gateMat = new THREE.MeshStandardMaterial({ color: 0x2d3238, roughness: 0.45, metalness: 0.65 });
    const gxSpan = gr.x1 - gr.x0;
    const gzMid = (gr.z0 + gr.z1) / 2;
    for (const barY of [yRoad + 0.2, yRoad + hG - 0.12]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(gxSpan, 0.06, 0.05), gateMat);
      bar.position.set((gr.x0 + gr.x1) / 2, barY, gzMid);
      group.add(bar);
    }
    const barCount = Math.max(4, Math.round(gxSpan / 0.16));
    for (let i = 0; i <= barCount; i++) {
      const bx = gr.x0 + (gxSpan * i) / barCount;
      const picket = new THREE.Mesh(new THREE.BoxGeometry(0.025, hG - 0.16, 0.025), gateMat);
      picket.position.set(bx, yRoad + hG / 2, gzMid);
      picket.castShadow = true;
      group.add(picket);
    }
  }

  // 4. Porch driveway ramp connecting road up to porch floor
  if (site.drivewayRamp) {
    const { rect, yBottom, yTop } = site.drivewayRamp;
    const rw = rect.x1 - rect.x0;
    const rd = rect.z1 - rect.z0;
    const rise = yTop - yBottom;
    // Build a clean wedge ramp along Z (high at z0 / porch, low at z1 / road)
    const shape = new THREE.Shape([
      new THREE.Vector2(0, 0),
      new THREE.Vector2(rd, 0),
      new THREE.Vector2(0, rise),
    ]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: rw, bevelEnabled: false });
    // shape x -> world +z, shape y -> world +y, extrude depth -> world +x
    geo.rotateY(-Math.PI / 2);
    geo.translate(rect.x1, yBottom, rect.z0);
    const rampMesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xb6afa3, roughness: 0.9 }));
    rampMesh.receiveShadow = true;
    rampMesh.name = 'site:driveway-ramp';
    group.add(rampMesh);
  }

  // 5. Simple avenue trees along the footpaths (clear of the subject plot gate)
  const treeCoords: [number, number][] = [
    [site.plotRect.x0 - 4.5, site.road.z0 - 0.5],
    [site.plotRect.x1 + 4.5, site.road.z0 - 0.5],
    [site.plotRect.x0 - 12, site.road.z0 - 0.5],
    [site.plotRect.x1 + 12, site.road.z0 - 0.5],
    [site.plotRect.x0 - 3, site.road.z1 + 0.6],
    [site.plotRect.x1 + 3, site.road.z1 + 0.6],
    [(site.plotRect.x0 + site.plotRect.x1) / 2, site.road.z1 + 0.6],
  ];
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4330, roughness: 0.95 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x4b7740, roughness: 0.88 });
  for (const [tx, tz] of treeCoords) {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 2.2, 7), trunkMat);
    trunk.position.set(tx, yRoad + 1.1, tz);
    trunk.castShadow = true;
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.7, 1), crownMat);
    crown.position.set(tx, yRoad + 3.4, tz);
    crown.castShadow = true;
    crown.receiveShadow = true;
    group.add(trunk, crown);
  }

  // 6. Plot / Street overview camera button
  const ov = site.overviewCamera ?? {
    target: [ctx.planCenter[0], 1.5, ctx.planCenter[1]],
    position: [ctx.planCenter[0] - 12, 16, site.plotRect.z1 + 18],
  };
  const framePlot = () => {
    ctx.bus.emit('orbit:frame', { target: ov.target, position: ov.position });
  };
  ctx.bus.on('view:campus', framePlot);
  ctx.engine
    .folder('View & navigation')
    .add({ plot: framePlot }, 'plot')
    .name(ctx.config.exteriorViewGuiLabel ?? 'Plot & street overview');

  return { group, labelsGroup };
}
