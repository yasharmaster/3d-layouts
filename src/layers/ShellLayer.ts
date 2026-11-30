import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Layer, LayerContext } from '../core/Layer';
import type { PlanRect, RoomType, RooftopStructure } from '../core/types';
import { buildShellBoxes, type BoxKind, type ShellBox } from '../geometry/shell';
import { ceilingHeightM, unitFflM } from '../config/layoutConfig';

const MATERIALS: Record<Exclude<BoxKind, 'blocker'>, THREE.Material> = {
  wall: new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.92 }),
  sill: new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.92 }),
  lintel: new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.92 }),
  upstand: new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.9 }),
  parapet: new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 0.92 }),
  sunshade: new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.9 }),
  stair: new THREE.MeshStandardMaterial({ color: 0xdad5cc, roughness: 0.85 }),
  handrail: new THREE.MeshStandardMaterial({ color: 0x5a5d61, roughness: 0.4, metalness: 0.6 }),
  'door-leaf': new THREE.MeshStandardMaterial({ color: 0x8a5a36, roughness: 0.6 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x9fc6dd, transparent: true, opacity: 0.18, roughness: 0.05, depthWrite: false }),
  'rail-glass': new THREE.MeshStandardMaterial({ color: 0x9fc6dd, transparent: true, opacity: 0.22, roughness: 0.05, depthWrite: false }),
  frosted: new THREE.MeshStandardMaterial({ color: 0xe8eef2, transparent: true, opacity: 0.6, roughness: 0.6, depthWrite: false }),
};

const FLOOR_COLORS: Record<RoomType, number> = {
  room: 0xc9c4ba,
  circulation: 0xc9c4ba,
  toilet: 0xb7bec2,
  utility: 0xb9b5ad,
  balcony: 0xbfae9c,
  porch: 0xb4afa6,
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

  init(ctx: LayerContext): void {
    const { data, world, scene, config } = ctx;
    const b = config.building;
    const ceilH = ceilingHeightM(b);
    const uFfl = unitFflM(b);
    const slabT = b.slabThicknessM;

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
      if (bx.occlude) world.occluders.push({ min: bx.min, max: bx.max });
      if (bx.kind === 'blocker') continue;
      const g = new THREE.BoxGeometry(bx.max[0] - bx.min[0], bx.max[1] - bx.min[1], bx.max[2] - bx.min[2]);
      g.translate((bx.min[0] + bx.max[0]) / 2, (bx.min[1] + bx.max[1]) / 2, (bx.min[2] + bx.max[2]) / 2);
      (byKind.get(bx.kind) ?? byKind.set(bx.kind, []).get(bx.kind)!).push(g);
    }
    for (const [kind, geos] of byKind) {
      const mesh = new THREE.Mesh(mergeGeometries(geos), MATERIALS[kind as Exclude<BoxKind, 'blocker'>]);
      mesh.name = `shell:${kind}`;
      const transparent = kind === 'glass' || kind === 'rail-glass' || kind === 'frosted';
      mesh.castShadow = !transparent;
      mesh.receiveShadow = !transparent;
      if (transparent) mesh.renderOrder = 2;
      else world.pickable.push(mesh);
      if (kind === 'parapet') world.hideInOrbit.push(mesh);
      this.group.add(mesh);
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
    const floorDepth = b.plinthHeightM && b.plinthHeightM > slabT ? b.plinthHeightM : slabT;
    const floor = new THREE.Mesh(extrudeShape(floorShape, floorDepth), slabMat);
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

    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xf6f4f0, roughness: 0.95 });
    const ceiling = new THREE.Mesh(extrudeShape(ceilShape, b.floorToFloorM - ceilH), ceilMat);
    ceiling.position.y = ceilH;
    ceiling.castShadow = true;
    ceiling.receiveShadow = true;
    ceiling.name = 'shell:slab-above';
    this.group.add(ceiling);
    world.hideInOrbit.push(ceiling);
    world.slabs.push({
      y: ceilH,
      polygon: data.outline,
      holes: cutoutPolys.length ? cutoutPolys : undefined,
    });

    // ---- optional rooftop structures above roof slab (e.g. staircase mumty opening to terrace)
    if (data.rooftopStructures?.length) {
      for (const rs of data.rooftopStructures) {
        this.addRooftopStructure(rs, world);
      }
    }

    // ---- floor finish patches per room type & shafts
    const patch = (x0: number, x1: number, z0: number, z1: number, color: number, y: number, name: string) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ color, roughness: 0.85 }),
      );
      m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      m.receiveShadow = true;
      m.name = name;
      this.group.add(m);
      world.pickable.push(m);
    };
    for (const r of data.rooms) {
      const y = (r.floorOffsetM ?? 0) + 0.001;
      patch(r.x0, r.x1, r.z0, r.z1, FLOOR_COLORS[r.type] ?? 0xc9c4ba, y, `floor:${r.id}`);
    }
    for (const s of data.shafts) patch(s.x0, s.x1, s.z0, s.z1, 0x6e6a64, 0.002, `shaft:${s.id}`);

    // ---- surrounding ground plane
    const groundColor = config.groundColor ? new THREE.Color(config.groundColor) : new THREE.Color(0x6c8256);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(3500, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: groundColor, roughness: 1 }),
    );
    ground.position.set(ctx.planCenter[0], -uFfl - 0.35, ctx.planCenter[1]);
    ground.receiveShadow = true;
    ground.name = 'ground';
    ctx.scene.add(ground);
  }

  private addRooftopStructure(rs: RooftopStructure, world: LayerContext['world']): void {
    const grp = new THREE.Group();
    grp.name = `shell:rooftop:${rs.id}`;
    const wallMat = MATERIALS.wall;
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xe6e1d7, roughness: 0.92 });
    const t = rs.wallThicknessM;
    const y0 = rs.y0;
    const y1 = rs.y0 + rs.heightM;
    const roofT = rs.roofThicknessM ?? 0.12;
    const { x0, x1, z0, z1 } = rs.rect;

    const addWallBox = (bx0: number, bx1: number, bz0: number, bz1: number, by0: number, by1: number) => {
      if (bx1 - bx0 < 0.01 || bz1 - bz0 < 0.01 || by1 - by0 < 0.01) return;
      const m = new THREE.Mesh(new THREE.BoxGeometry(bx1 - bx0, by1 - by0, bz1 - bz0), wallMat);
      m.position.set((bx0 + bx1) / 2, (by0 + by1) / 2, (bz0 + bz1) / 2);
      m.castShadow = true;
      m.receiveShadow = true;
      grp.add(m);
      world.occluders.push({ min: [bx0, by0, bz0], max: [bx1, by1, bz1] });
    };

    const addFace = (side: 'N' | 'S' | 'E' | 'W') => {
      const d = rs.door?.side === side ? rs.door : null;
      if (side === 'N' || side === 'S') {
        const fz0 = side === 'N' ? z0 : z1 - t;
        const fz1 = side === 'N' ? z0 + t : z1;
        if (!d) {
          addWallBox(x0, x1, fz0, fz1, y0, y1);
        } else {
          const dx0 = x0 + d.offsetM;
          const dx1 = dx0 + d.widthM;
          addWallBox(x0, dx0, fz0, fz1, y0, y1);
          addWallBox(dx1, x1, fz0, fz1, y0, y1);
          addWallBox(dx0, dx1, fz0, fz1, y0 + d.heightM, y1);
        }
      } else {
        const fx0 = side === 'W' ? x0 : x1 - t;
        const fx1 = side === 'W' ? x0 + t : x1;
        const iz0 = z0 + t;
        const iz1 = z1 - t;
        if (!d) {
          addWallBox(fx0, fx1, iz0, iz1, y0, y1);
        } else {
          const dz0 = z0 + d.offsetM;
          const dz1 = dz0 + d.widthM;
          addWallBox(fx0, fx1, iz0, Math.max(iz0, dz0), y0, y1);
          addWallBox(fx0, fx1, Math.min(iz1, dz1), iz1, y0, y1);
          addWallBox(fx0, fx1, dz0, dz1, y0 + d.heightM, y1);
        }
      }
    };

    addFace('N');
    addFace('S');
    addFace('E');
    addFace('W');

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
    world.slabs.push({
      y: y1,
      polygon: rectToPoly({ x0: x0 - ov, x1: x1 + ov, z0: z0 - ov, z1: z1 + ov }),
    });

    this.group.add(grp);
    world.hideInOrbit.push(grp);
  }
}
