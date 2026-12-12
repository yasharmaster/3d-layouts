import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Layer, LayerContext } from '../core/Layer';
import type { PlanRect, RoomType, RooftopStructure } from '../core/types';
import {
  DOOR_LEAF_THICKNESS_M,
  buildRooftopStructureBoxes,
  buildShellBoxes,
  runsAlongX,
  type BoxKind,
  type ShellBox,
} from '../geometry/shell';
import { buildExteriorFaceStrips } from '../geometry/exteriorFaces';
import { buildArchitecturalTrim, type TrimKind } from '../geometry/architecturalTrim';
import { ceilingHeightM, openingHeightsFor, unitFflM, type ExteriorPaletteConfig } from '../config/layoutConfig';
import {
  applyBoxWorldUvs,
  applyWorldFloorUvs,
  getFloorPbrTextures,
  getPlasterPbrTextures,
  type PbrFloorKind,
} from '../interiors/pbrTextures';
import { isMobileGpu } from '../ui/device';

interface OpenableDoor {
  id: string;
  pivot: THREE.Group;
  leafMesh: THREE.Mesh;
  centerX: number;
  centerZ: number;
  y0: number;
  openAngleRad: number;
  openAmount: number;
  targetOpen: number;
  manualOverride: 'open' | 'closed' | null;
}

const DOOR_AUTO_OPEN_DIST = 1.45;
const DOOR_AUTO_CLOSE_DIST = 1.85;
const DOOR_TOGGLE_DIST = 2.8;

function createShellMaterials(
  palette: ExteriorPaletteConfig | undefined,
  mobileGpu: boolean,
): Record<Exclude<BoxKind, 'blocker'>, THREE.Material> {
  const plaster = getPlasterPbrTextures(mobileGpu);
  const plasterWallMat = () =>
    new THREE.MeshStandardMaterial({
      color: 0xf1eee8,
      normalMap: plaster.normalMap,
      normalScale: new THREE.Vector2(plaster.normalScale, plaster.normalScale),
      roughnessMap: plaster.roughnessMap,
      roughness: 1.0,
    });
  return {
    wall: plasterWallMat(),
    sill: plasterWallMat(),
    lintel: plasterWallMat(),
    upstand: new THREE.MeshStandardMaterial({ color: palette ? palette.wallPrimary : 0xd8d4cc, roughness: 0.9 }),
    parapet: new THREE.MeshStandardMaterial({ color: palette ? palette.wallPrimary : 0xe9e4da, roughness: 0.92 }),
    sunshade: new THREE.MeshStandardMaterial({ color: palette ? palette.accentPrimary : 0xd8d4cc, roughness: 0.86 }),
    stair: new THREE.MeshStandardMaterial({ color: 0xdad5cc, roughness: 0.85 }),
    handrail: new THREE.MeshStandardMaterial({
      color: palette ? palette.trimDark : 0x5a5d61,
      roughness: 0.42,
      metalness: 0.55,
    }),
    'door-leaf': new THREE.MeshStandardMaterial({ color: 0x825534, roughness: 0.52, metalness: 0.04 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: palette ? palette.glassHighlight : 0xb4d6ea,
      transparent: true,
      opacity: palette ? 0.13 : 0.11,
      roughness: 0.05,
      metalness: 0.02,
      ior: 1.5,
      reflectivity: 0.48,
      envMapIntensity: 0.45,
      depthWrite: false,
    }),
    'rail-glass': new THREE.MeshPhysicalMaterial({
      color: palette ? palette.glassHighlight : 0xb0d3e8,
      transparent: true,
      opacity: palette ? 0.2 : 0.18,
      roughness: 0.06,
      metalness: 0.03,
      ior: 1.5,
      reflectivity: 0.58,
      envMapIntensity: 0.55,
      depthWrite: false,
    }),
    frosted: new THREE.MeshPhysicalMaterial({
      color: 0xeaf0f4,
      transparent: true,
      opacity: 0.62,
      roughness: 0.56,
      ior: 1.48,
      reflectivity: 0.35,
      envMapIntensity: 0.5,
      depthWrite: false,
    }),
  };
}

function createTrimMaterials(palette?: ExteriorPaletteConfig): Record<TrimKind, THREE.Material> {
  return {
    skirting: new THREE.MeshStandardMaterial({ color: 0xe4ded3, roughness: 0.68, metalness: 0.02 }),
    'door-frame': new THREE.MeshStandardMaterial({ color: 0x6e472b, roughness: 0.52, metalness: 0.05 }),
    'door-panel': new THREE.MeshStandardMaterial({ color: 0x764c2e, roughness: 0.48, metalness: 0.05 }),
    'door-hardware': new THREE.MeshStandardMaterial({ color: 0xc9beab, roughness: 0.26, metalness: 0.88 }),
    'window-frame': new THREE.MeshStandardMaterial({
      color: palette ? palette.trimDark : 0x34383d,
      roughness: 0.36,
      metalness: 0.68,
    }),
    'rail-clamp': new THREE.MeshStandardMaterial({
      color: palette ? palette.trimDark : 0x484d53,
      roughness: 0.34,
      metalness: 0.75,
    }),
  };
}

const DEFAULT_ROOM_PBR: Record<RoomType, { kind: PbrFloorKind; tint: number; roughnessScale: number }> = {
  room: { kind: 'vitrified-ivory', tint: 0xf5f2ec, roughnessScale: 1.0 },
  circulation: { kind: 'vitrified-ivory', tint: 0xf5f2ec, roughnessScale: 1.0 },
  toilet: { kind: 'antiskid-slate', tint: 0xd8dee2, roughnessScale: 1.0 },
  utility: { kind: 'antiskid-slate', tint: 0xd5d2cb, roughnessScale: 1.0 },
  balcony: { kind: 'vitrified-grey', tint: 0xd7c6b4, roughnessScale: 1.35 },
  porch: { kind: 'antiskid-slate', tint: 0xcbc5bb, roughnessScale: 1.0 },
};

function rectToPoly(r: PlanRect): [number, number][] {
  return [
    [r.x0, r.z0],
    [r.x1, r.z0],
    [r.x1, r.z1],
    [r.x0, r.z1],
  ];
}

function addRectHole(shape: THREE.Shape, r: PlanRect): void {
  const path = new THREE.Path([
    new THREE.Vector2(r.x0, -r.z0),
    new THREE.Vector2(r.x0, -r.z1),
    new THREE.Vector2(r.x1, -r.z1),
    new THREE.Vector2(r.x1, -r.z0),
  ]);
  shape.holes.push(path);
}

/** Bare RCC shell of the unit: slabs (with OTS cutouts), walls, openings, railings, stairs, mumty, shafts. */
export class ShellLayer implements Layer {
  readonly id = 'shell';
  readonly group = new THREE.Group();
  boxes: ShellBox[] = [];
  private ctx!: LayerContext;
  private materials!: Record<Exclude<BoxKind, 'blocker'>, THREE.Material>;
  private openableDoors: OpenableDoor[] = [];
  private raycaster = new THREE.Raycaster();
  private pointerDownPos: { x: number; y: number } | null = null;
  private interactionLocked = false;

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    const { data, world, scene, config } = ctx;
    const b = config.building;
    const ceilH = ceilingHeightM(b);
    const uFfl = unitFflM(b);
    const slabT = b.slabThicknessM;
    const palette = config.exteriorPalette;
    const mobile = isMobileGpu();
    const plaster = getPlasterPbrTextures(mobile);
    this.materials = createShellMaterials(palette, mobile);

    this.group.name = 'apartment';
    scene.add(this.group);

    // ---- walls, openings, railings, sunshades, shafts, stairs (merged per material)
    this.boxes = buildShellBoxes(data, b);
    const byKind = new Map<BoxKind, THREE.BufferGeometry[]>();
    for (const bx of this.boxes) {
      if (bx.collide) {
        world.colliders.push({
          id: bx.id,
          x0: bx.min[0],
          x1: bx.max[0],
          z0: bx.min[2],
          z1: bx.max[2],
          yMin: bx.min[1],
          yMax: bx.max[1],
        });
      }
      if (bx.occlude) {
        const label =
          bx.kind === 'sunshade'
            ? 'Sunshade'
            : bx.kind === 'parapet'
              ? 'Parapet wall'
              : bx.kind === 'upstand'
                ? 'Balcony upstand'
                : 'Unit walls';
        world.occluders.push({ min: bx.min, max: bx.max, label, sourceKind: 'shell' });
      }
      if (bx.kind === 'blocker') continue;
      const cx = (bx.min[0] + bx.max[0]) / 2;
      const cy = (bx.min[1] + bx.max[1]) / 2;
      const cz = (bx.min[2] + bx.max[2]) / 2;
      const g = new THREE.BoxGeometry(bx.max[0] - bx.min[0], bx.max[1] - bx.min[1], bx.max[2] - bx.min[2]);
      if (bx.kind === 'wall' || bx.kind === 'sill' || bx.kind === 'lintel') {
        applyBoxWorldUvs(g, cx, cy, cz, plaster.worldScaleM);
      }
      g.translate(cx, cy, cz);
      (byKind.get(bx.kind) ?? byKind.set(bx.kind, []).get(bx.kind)!).push(g);
    }
    for (const [kind, geos] of byKind) {
      const mesh = new THREE.Mesh(mergeGeometries(geos), this.materials[kind as Exclude<BoxKind, 'blocker'>]);
      mesh.name = `shell:${kind}`;
      const transparent = kind === 'glass' || kind === 'rail-glass' || kind === 'frosted';
      mesh.castShadow = !transparent;
      mesh.receiveShadow = !transparent;
      if (transparent) mesh.renderOrder = 2;
      else world.pickable.push(mesh);
      if (kind === 'parapet') world.hideInOrbit.push(mesh);
      this.group.add(mesh);
    }

    // ---- architectural trim: 80 mm skirting boards, timber door architraves, aluminium window/slider mullions & railing clamps
    const trimBoxes = buildArchitecturalTrim(data, b, this.boxes);
    if (trimBoxes.length > 0) {
      const trimMats = createTrimMaterials(palette);
      const trimByKind = new Map<TrimKind, THREE.BufferGeometry[]>();
      for (const tb of trimBoxes) {
        const tg = new THREE.BoxGeometry(tb.max[0] - tb.min[0], tb.max[1] - tb.min[1], tb.max[2] - tb.min[2]);
        tg.translate((tb.min[0] + tb.max[0]) / 2, (tb.min[1] + tb.max[1]) / 2, (tb.min[2] + tb.max[2]) / 2);
        (trimByKind.get(tb.kind) ?? trimByKind.set(tb.kind, []).get(tb.kind)!).push(tg);
      }
      for (const [kind, geos] of trimByKind) {
        const tm = new THREE.Mesh(mergeGeometries(geos), trimMats[kind]);
        tm.name = `shell:trim:${kind}`;
        tm.castShadow = kind !== 'skirting';
        tm.receiveShadow = true;
        this.group.add(tm);
      }
    }

    // ---- exterior paint cladding on exposed outer / balcony wall faces (keeps indoor room walls unchanged)
    if (palette) {
      const strips = buildExteriorFaceStrips(data, this.boxes);
      const primaryGeos: THREE.BufferGeometry[] = [];
      const accentGeos: THREE.BufferGeometry[] = [];
      const outset = 0.003;
      for (const s of strips) {
        const len = s.a1 - s.a0;
        const h = s.y1 - s.y0;
        const g = new THREE.PlaneGeometry(len, h);
        const mid = (s.a0 + s.a1) / 2;
        const ym = (s.y0 + s.y1) / 2;
        if (s.side === 'N') {
          g.rotateY(Math.PI);
          g.translate(mid, ym, s.pos - outset);
        } else if (s.side === 'S') {
          g.translate(mid, ym, s.pos + outset);
        } else if (s.side === 'E') {
          g.rotateY(Math.PI / 2);
          g.translate(s.pos + outset, ym, mid);
        } else {
          g.rotateY(-Math.PI / 2);
          g.translate(s.pos - outset, ym, mid);
        }
        (s.tone === 'accent' ? accentGeos : primaryGeos).push(g);
      }
      if (primaryGeos.length > 0) {
        const m = new THREE.Mesh(
          mergeGeometries(primaryGeos),
          new THREE.MeshStandardMaterial({ color: palette.wallPrimary, roughness: 0.88 }),
        );
        m.name = 'shell:exterior-primary';
        m.receiveShadow = true;
        this.group.add(m);
      }
      if (accentGeos.length > 0) {
        const m = new THREE.Mesh(
          mergeGeometries(accentGeos),
          new THREE.MeshStandardMaterial({ color: palette.accentPrimary, roughness: 0.86 }),
        );
        m.name = 'shell:exterior-accent';
        m.receiveShadow = true;
        this.group.add(m);
      }
    }

    // ---- floor slab (top at FFL = 0, with dropped floor rooms punched out and given recessed plinth slabs)
    const droppedRooms = data.rooms.filter((r) => (r.floorOffsetM ?? 0) < -0.01);
    const floorShape = new THREE.Shape(data.outline.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const dr of droppedRooms) addRectHole(floorShape, dr);

    const extrudeShape = (shape: THREE.Shape, thickness: number) => {
      const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); // shape (x, -z) → world (x, 0, z), extrusion along +y
      return g;
    };

    const slabMat = new THREE.MeshStandardMaterial({ color: 0xbdb8ae, roughness: 0.95 });
    const exteriorSlabEdgeMat = palette
      ? new THREE.MeshStandardMaterial({ color: palette.wallPrimary, roughness: 0.88 })
      : null;
    const floorDepth = b.plinthHeightM && b.plinthHeightM > slabT ? b.plinthHeightM : slabT;
    const floor = new THREE.Mesh(
      extrudeShape(floorShape, floorDepth),
      exteriorSlabEdgeMat ? [slabMat, exteriorSlabEdgeMat] : slabMat,
    );
    floor.position.y = -floorDepth;
    floor.receiveShadow = true;
    floor.castShadow = false; // coplanar with floor finish patches → avoids self-shadowing
    floor.name = 'shell:floor-slab';
    this.group.add(floor);
    world.pickable.push(floor);

    // Recessed plinth slab for dropped rooms (e.g. Porch 2 steps down)
    for (const dr of droppedRooms) {
      const dropY = dr.floorOffsetM!;
      const subDepth = Math.max(slabT, floorDepth + dropY);
      const subMesh = new THREE.Mesh(new THREE.BoxGeometry(dr.x1 - dr.x0, subDepth, dr.z1 - dr.z0), slabMat);
      subMesh.position.set((dr.x0 + dr.x1) / 2, dropY - subDepth / 2, (dr.z0 + dr.z1) / 2);
      subMesh.receiveShadow = true;
      subMesh.name = `shell:floor-drop:${dr.id}`;
      this.group.add(subMesh);
      world.pickable.push(subMesh);
    }

    // ---- ceiling / roof slab (with optional OTS / stairwell cutouts punched as THREE.Shape holes)
    const ceilShape = new THREE.Shape(data.outline.map(([x, z]) => new THREE.Vector2(x, -z)));
    const cutoutPolys: [number, number][][] = [];
    if (data.roofCutouts?.length) {
      for (const cut of data.roofCutouts) {
        addRectHole(ceilShape, cut);
        cutoutPolys.push(rectToPoly(cut));
      }
    }

    const ceilMat = new THREE.MeshStandardMaterial({
      color: 0xf6f4f0,
      normalMap: plaster.normalMap,
      normalScale: new THREE.Vector2(plaster.normalScale * 0.8, plaster.normalScale * 0.8),
      roughnessMap: plaster.roughnessMap,
      roughness: 1.0,
    });
    const ceiling = new THREE.Mesh(
      extrudeShape(ceilShape, b.floorToFloorM - ceilH),
      exteriorSlabEdgeMat ? [ceilMat, exteriorSlabEdgeMat] : ceilMat,
    );
    ceiling.position.y = ceilH;
    ceiling.castShadow = true;
    ceiling.receiveShadow = true;
    ceiling.name = 'shell:slab-above';
    this.group.add(ceiling);
    world.hideInOrbit.push(ceiling);
    world.pickable.push(ceiling);
    world.slabs.push({
      y: ceilH,
      polygon: data.outline,
      holes: cutoutPolys.length ? cutoutPolys : undefined,
    });

    // ---- interactive openable doors (hinged swinging leaves — never block walking)
    for (const o of data.openings) {
      if (o.kind === 'door' && o.openable === true && !o.closed) {
        const defaults = openingHeightsFor(o.kind, b);
        const head = o.headM ?? defaults.head;
        this.addOpenableDoor({
          id: o.id,
          rect: o,
          y0: 0,
          heightM: head,
          hingeSide: o.hingeSide ?? 'min',
          swingSign: o.swingSign ?? 1,
          parent: this.group,
        });
      }
    }

    // ---- optional rooftop structures above roof slab (e.g. staircase mumty opening to terrace)
    if (data.rooftopStructures?.length) {
      for (const rs of data.rooftopStructures) {
        this.addRooftopStructure(rs, world);
      }
    }

    // Bind F-key & click toggle for openable doors
    if (this.openableDoors.length > 0) {
      this.bindDoorControls(ctx);
    }

    // ---- builder default PBR floor patches per room type & shafts
    const defaultFloorMatCache = new Map<RoomType, { mat: THREE.MeshStandardMaterial; scale: [number, number] }>();
    const getBuilderFloorMat = (rt: RoomType) => {
      const hit = defaultFloorMatCache.get(rt);
      if (hit) return hit;
      const spec = DEFAULT_ROOM_PBR[rt] ?? DEFAULT_ROOM_PBR.room;
      const pbr = getFloorPbrTextures(spec.kind, mobile);
      const mat = new THREE.MeshStandardMaterial({
        color: spec.tint,
        map: pbr.albedoMap,
        normalMap: pbr.normalMap,
        normalScale: new THREE.Vector2(pbr.normalScale, pbr.normalScale),
        roughnessMap: pbr.roughnessMap,
        roughness: spec.roughnessScale,
        metalness: 0.03,
        envMapIntensity: pbr.envMapIntensity,
      });
      const entry = { mat, scale: pbr.worldScaleM };
      defaultFloorMatCache.set(rt, entry);
      return entry;
    };
    for (const r of data.rooms) {
      const y = (r.floorOffsetM ?? 0) + 0.001;
      const rw = r.x1 - r.x0;
      const rd = r.z1 - r.z0;
      const cx = (r.x0 + r.x1) / 2;
      const cz = (r.z0 + r.z1) / 2;
      const { mat, scale } = getBuilderFloorMat(r.type);
      const geo = applyWorldFloorUvs(new THREE.PlaneGeometry(rw, rd).rotateX(-Math.PI / 2), cx, cz, scale[0], scale[1]);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(cx, y, cz);
      m.receiveShadow = true;
      m.name = `floor:${r.id}`;
      this.group.add(m);
      world.pickable.push(m);
    }
    const shaftMat = new THREE.MeshStandardMaterial({ color: 0x6e6a64, roughness: 0.92 });
    for (const s of data.shafts) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(s.x1 - s.x0, s.z1 - s.z0).rotateX(-Math.PI / 2),
        shaftMat,
      );
      m.position.set((s.x0 + s.x1) / 2, 0.002, (s.z0 + s.z1) / 2);
      m.receiveShadow = true;
      m.name = `shaft:${s.id}`;
      this.group.add(m);
      world.pickable.push(m);
    }

    // ---- surrounding ground plane
    const groundColor = config.groundColor ? new THREE.Color(config.groundColor) : new THREE.Color(0x6c8256);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(3500, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: groundColor, roughness: 1 }),
    );
    ground.position.set(ctx.planCenter[0], -uFfl - 0.35, ctx.planCenter[1]);
    ground.receiveShadow = true;
    ground.name = 'ground';
    ground.userData.excludeFromAo = true;
    ctx.scene.add(ground);
  }

  private addOpenableDoor(opts: {
    id: string;
    rect: PlanRect;
    y0: number;
    heightM: number;
    hingeSide: 'min' | 'max';
    swingSign: 1 | -1;
    parent: THREE.Group;
  }): void {
    const { id, rect, y0, heightM, hingeSide, swingSign, parent } = opts;
    const alongX = runsAlongX(rect);
    const span = alongX ? rect.x1 - rect.x0 : rect.z1 - rect.z0;
    const leafW = Math.max(0.1, span - 0.02);
    const leafT = DOOR_LEAF_THICKNESS_M;
    const dir = hingeSide === 'min' ? 1 : -1;

    const pivot = new THREE.Group();
    pivot.name = `shell:door-pivot:${id}`;

    const leafMat = this.materials['door-leaf'];
    const panelReliefMat = new THREE.MeshStandardMaterial({ color: 0x744a2d, roughness: 0.5, metalness: 0.04 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xc8c0b0, roughness: 0.28, metalness: 0.88 });

    let leafMesh: THREE.Mesh;
    const padSpan = Math.min(0.11, leafW * 0.16);
    if (alongX) {
      const hingeX = hingeSide === 'min' ? rect.x0 + 0.01 : rect.x1 - 0.01;
      const hingeZ = (rect.z0 + rect.z1) / 2;
      pivot.position.set(hingeX, y0, hingeZ);
      leafMesh = new THREE.Mesh(new THREE.BoxGeometry(leafW, heightM, leafT), leafMat);
      leafMesh.position.set((dir * leafW) / 2, heightM / 2, 0);
      // Recessed/proud panel molding + escutcheon & lever handles on both faces
      if (leafW > 0.45 && heightM > 1.6) {
        const pw = leafW - padSpan * 2;
        const topPanel = new THREE.Mesh(new THREE.BoxGeometry(pw, heightM - 1.24, leafT + 0.008), panelReliefMat);
        topPanel.position.set((dir * leafW) / 2, 1.1 + (heightM - 1.24) / 2, 0);
        const botPanel = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.78, leafT + 0.008), panelReliefMat);
        botPanel.position.set((dir * leafW) / 2, 0.18 + 0.39, 0);
        pivot.add(topPanel, botPanel);
      }
      for (const sz of [-1, 1]) {
        const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 14).rotateX(Math.PI / 2), handleMat);
        rose.position.set(dir * (leafW - 0.095), Math.min(1.0, heightM * 0.48), sz * (leafT / 2 + 0.006));
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.022, 0.042), handleMat);
        handle.position.set(dir * (leafW - 0.135), Math.min(1.0, heightM * 0.48), sz * (leafT / 2 + 0.024));
        pivot.add(rose, handle);
      }
    } else {
      const hingeX = (rect.x0 + rect.x1) / 2;
      const hingeZ = hingeSide === 'min' ? rect.z0 + 0.01 : rect.z1 - 0.01;
      pivot.position.set(hingeX, y0, hingeZ);
      leafMesh = new THREE.Mesh(new THREE.BoxGeometry(leafT, heightM, leafW), leafMat);
      leafMesh.position.set(0, heightM / 2, (dir * leafW) / 2);
      if (leafW > 0.45 && heightM > 1.6) {
        const pw = leafW - padSpan * 2;
        const topPanel = new THREE.Mesh(new THREE.BoxGeometry(leafT + 0.008, heightM - 1.24, pw), panelReliefMat);
        topPanel.position.set(0, 1.1 + (heightM - 1.24) / 2, (dir * leafW) / 2);
        const botPanel = new THREE.Mesh(new THREE.BoxGeometry(leafT + 0.008, 0.78, pw), panelReliefMat);
        botPanel.position.set(0, 0.18 + 0.39, (dir * leafW) / 2);
        pivot.add(topPanel, botPanel);
      }
      for (const sx of [-1, 1]) {
        const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 14).rotateZ(Math.PI / 2), handleMat);
        rose.position.set(sx * (leafT / 2 + 0.006), Math.min(1.0, heightM * 0.48), dir * (leafW - 0.095));
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.022, 0.115), handleMat);
        handle.position.set(sx * (leafT / 2 + 0.024), Math.min(1.0, heightM * 0.48), dir * (leafW - 0.135));
        pivot.add(rose, handle);
      }
    }

    leafMesh.name = `shell:door-leaf:${id}`;
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    pivot.add(leafMesh);
    parent.add(pivot);

    this.openableDoors.push({
      id,
      pivot,
      leafMesh,
      centerX: (rect.x0 + rect.x1) / 2,
      centerZ: (rect.z0 + rect.z1) / 2,
      y0,
      openAngleRad: swingSign * (Math.PI / 2),
      openAmount: 0,
      targetOpen: 0,
      manualOverride: null,
    });
  }

  private toggleDoor(door: OpenableDoor): void {
    if (door.openAmount > 0.5 || door.targetOpen > 0.5) {
      door.manualOverride = 'closed';
      door.targetOpen = 0;
    } else {
      door.manualOverride = 'open';
      door.targetOpen = 1;
    }
    this.ctx.engine.invalidate();
  }

  private isDoorInteractable(door: OpenableDoor): boolean {
    let cur: THREE.Object3D | null = door.leafMesh;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  private isAnotherToolCapturingClicks(): boolean {
    return (
      this.interactionLocked ||
      document.body.classList.contains('measuring') ||
      document.body.classList.contains('editing-interiors')
    );
  }

  private pickDoorAtNdc(ndc: THREE.Vector2, maxDistanceM = 4.5): OpenableDoor | null {
    const visibleLeaves = this.openableDoors.filter((d) => this.isDoorInteractable(d)).map((d) => d.leafMesh);
    if (visibleLeaves.length === 0) return null;
    this.raycaster.setFromCamera(ndc, this.ctx.camera);
    const hits = this.raycaster.intersectObjects(visibleLeaves, false);
    if (hits.length === 0 || hits[0].distance > maxDistanceM) return null;
    const hitMesh = hits[0].object;
    return this.openableDoors.find((d) => d.leafMesh === hitMesh) ?? null;
  }

  private bindDoorControls(ctx: LayerContext): void {
    const dom = ctx.renderer.domElement;
    const centerNdc = new THREE.Vector2(0, 0);
    ctx.bus.on('interaction:lock', ({ locked }) => {
      this.interactionLocked = locked;
      if (locked && dom.style.cursor === 'pointer') dom.style.cursor = '';
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code !== 'KeyF') return;
      const cam = ctx.camera.position;
      const camFootY = cam.y - ctx.config.building.eyeHeightM;
      let nearest: OpenableDoor | null = null;
      let bestDist = DOOR_TOGGLE_DIST;
      for (const d of this.openableDoors) {
        if (!this.isDoorInteractable(d)) continue;
        if (Math.abs(camFootY - d.y0) > 1.5) continue;
        const dist = Math.hypot(cam.x - d.centerX, cam.z - d.centerZ);
        if (dist < bestDist) {
          bestDist = dist;
          nearest = d;
        }
      }
      if (nearest) this.toggleDoor(nearest);
    });

    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.isAnotherToolCapturingClicks()) return;
      // In desktop Pointer Lock walk mode, left-click aims directly through the screen-centre crosshair
      if (document.pointerLockElement === dom) {
        this.pointerDownPos = null;
        const door = this.pickDoorAtNdc(centerNdc, 4.5);
        if (door) this.toggleDoor(door);
        return;
      }
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    dom.addEventListener('click', (e) => {
      if (this.isAnotherToolCapturingClicks() || document.pointerLockElement === dom) return;
      const down = this.pointerDownPos;
      this.pointerDownPos = null;
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;

      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const door = this.pickDoorAtNdc(ndc, 4.5);
      if (door) this.toggleDoor(door);
    });

    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.buttons !== 0) return;
      if (document.pointerLockElement === dom || this.isAnotherToolCapturingClicks()) {
        if (dom.style.cursor === 'pointer') dom.style.cursor = '';
        return;
      }
      // Fast proximity pre-filter so wide orbit views incur zero raycast cost
      const cam = ctx.camera.position;
      const nearAnyDoor = this.openableDoors.some(
        (d) => Math.abs(cam.y - ctx.config.building.eyeHeightM - d.y0) < 2.2 && Math.hypot(cam.x - d.centerX, cam.z - d.centerZ) <= 5.5,
      );
      if (!nearAnyDoor) {
        if (dom.style.cursor === 'pointer') dom.style.cursor = '';
        return;
      }
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const hoveredDoor = this.pickDoorAtNdc(ndc, 4.5);
      if (hoveredDoor) {
        dom.style.cursor = 'pointer';
      } else if (dom.style.cursor === 'pointer') {
        dom.style.cursor = '';
      }
    });
  }

  isAnimating(): boolean {
    return this.openableDoors.some((d) => Math.abs(d.targetOpen - d.openAmount) > 0.001);
  }

  update(dt: number): void {
    if (this.openableDoors.length === 0) return;
    const cam = this.ctx.camera.position;
    const camFootY = cam.y - this.ctx.config.building.eyeHeightM;
    const k = Math.min(1, dt * 7);

    for (const d of this.openableDoors) {
      const sameLevel = Math.abs(camFootY - d.y0) < 1.5;
      const distXZ = Math.hypot(cam.x - d.centerX, cam.z - d.centerZ);

      if (sameLevel && distXZ <= DOOR_AUTO_OPEN_DIST) {
        if (d.manualOverride !== 'closed') {
          d.targetOpen = 1;
        }
      } else if (!sameLevel || distXZ > DOOR_AUTO_CLOSE_DIST) {
        if (d.manualOverride === 'closed') d.manualOverride = null;
        d.targetOpen = d.manualOverride === 'open' ? 1 : 0;
      }

      if (Math.abs(d.targetOpen - d.openAmount) > 0.001) {
        d.openAmount += (d.targetOpen - d.openAmount) * k;
        if (Math.abs(d.targetOpen - d.openAmount) < 0.002) d.openAmount = d.targetOpen;
        d.pivot.rotation.y = d.openAmount * d.openAngleRad;
      }
    }
  }

  private addRooftopStructure(rs: RooftopStructure, world: LayerContext['world']): void {
    const grp = new THREE.Group();
    grp.name = `shell:rooftop:${rs.id}`;
    const wallMat = this.materials.wall;
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xe6e1d7, roughness: 0.92 });
    const t = rs.wallThicknessM;
    const y0 = rs.y0;
    const y1 = rs.y0 + rs.heightM;
    const roofT = rs.roofThicknessM ?? 0.12;
    const { x0, x1, z0, z1 } = rs.rect;

    const wallBoxes = buildRooftopStructureBoxes(rs);
    for (const bx of wallBoxes) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(bx.max[0] - bx.min[0], bx.max[1] - bx.min[1], bx.max[2] - bx.min[2]),
        wallMat,
      );
      m.position.set((bx.min[0] + bx.max[0]) / 2, (bx.min[1] + bx.max[1]) / 2, (bx.min[2] + bx.max[2]) / 2);
      m.castShadow = true;
      m.receiveShadow = true;
      grp.add(m);
      world.pickable.push(m);
      if (bx.occlude) {
        world.occluders.push({ min: bx.min, max: bx.max, label: rs.label || 'Rooftop structure', sourceKind: 'shell' });
      }
      if (bx.collide) {
        world.colliders.push({
          id: bx.id,
          x0: bx.min[0],
          x1: bx.max[0],
          z0: bx.min[2],
          z1: bx.max[2],
          yMin: bx.min[1],
          yMax: bx.max[1],
        });
      }
    }

    // Add an interactive auto-opening terrace door leaf inside the mumty group (hides in Orbit)
    if (rs.door) {
      const d = rs.door;
      let doorRect: PlanRect;
      let swingSign: 1 | -1;
      if (d.side === 'N') {
        doorRect = { x0: x0 + d.offsetM, x1: x0 + d.offsetM + d.widthM, z0, z1: z0 + t };
        swingSign = 1; // swings outward (-z) onto open terrace
      } else if (d.side === 'S') {
        doorRect = { x0: x0 + d.offsetM, x1: x0 + d.offsetM + d.widthM, z0: z1 - t, z1 };
        swingSign = -1;
      } else if (d.side === 'W') {
        doorRect = { x0, x1: x0 + t, z0: z0 + d.offsetM, z1: z0 + d.offsetM + d.widthM };
        swingSign = -1;
      } else {
        doorRect = { x0: x1 - t, x1, z0: z0 + d.offsetM, z1: z0 + d.offsetM + d.widthM };
        swingSign = 1;
      }
      this.addOpenableDoor({
        id: `${rs.id}:door`,
        rect: doorRect,
        y0,
        heightM: d.heightM,
        hingeSide: 'min',
        swingSign,
        parent: grp,
      });
    }

    // Roof slab cap (with subtle 15 cm overhang)
    const ov = 0.15;
    const roofMesh = new THREE.Mesh(
      new THREE.BoxGeometry(x1 - x0 + ov * 2, roofT, z1 - z0 + ov * 2),
      roofMat,
    );
    roofMesh.position.set((x0 + x1) / 2, y1 + roofT / 2, (z0 + z1) / 2);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    grp.add(roofMesh);
    world.pickable.push(roofMesh);
    world.slabs.push({
      y: y1,
      polygon: rectToPoly({ x0: x0 - ov, x1: x1 + ov, z0: z0 - ov, z1: z1 + ov }),
    });

    this.group.add(grp);
    world.hideInOrbit.push(grp);
  }
}
