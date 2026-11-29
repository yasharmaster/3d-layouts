import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Layer, LayerContext } from '../core/Layer';
import type { RoomType } from '../core/types';
import { buildShellBoxes, type BoxKind, type ShellBox } from '../geometry/shell';
import { CEILING_HEIGHT_M, UNIT_FFL_M } from '../config/levels';
import { FLOOR_TO_FLOOR_M, SLAB_THICKNESS_M } from '../config/building';

const MATERIALS: Record<Exclude<BoxKind, 'blocker'>, THREE.Material> = {
  wall: new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.92 }),
  sill: new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.92 }),
  lintel: new THREE.MeshStandardMaterial({ color: 0xf1eee8, roughness: 0.92 }),
  upstand: new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.9 }),
  sunshade: new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.9 }),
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
};

/** Bare RCC shell of the flat: slabs, walls, openings, railings, sunshades, shafts. */
export class ShellLayer implements Layer {
  readonly id = 'shell';
  readonly group = new THREE.Group();
  boxes: ShellBox[] = [];

  init(ctx: LayerContext): void {
    const { data, world, scene } = ctx;
    this.group.name = 'apartment';
    scene.add(this.group);

    // ---- walls & openings (merged per material)
    this.boxes = buildShellBoxes(data);
    const byKind = new Map<BoxKind, THREE.BufferGeometry[]>();
    for (const b of this.boxes) {
      if (b.collide) world.colliders.push({ id: b.id, x0: b.min[0], x1: b.max[0], z0: b.min[2], z1: b.max[2], yMin: b.min[1], yMax: b.max[1] });
      if (b.occlude) world.occluders.push({ min: b.min, max: b.max });
      if (b.kind === 'blocker') continue;
      const g = new THREE.BoxGeometry(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
      g.translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
      (byKind.get(b.kind) ?? byKind.set(b.kind, []).get(b.kind)!).push(g);
    }
    for (const [kind, geos] of byKind) {
      const mesh = new THREE.Mesh(mergeGeometries(geos), MATERIALS[kind as Exclude<BoxKind, 'blocker'>]);
      mesh.name = `shell:${kind}`;
      const transparent = kind === 'glass' || kind === 'rail-glass' || kind === 'frosted';
      mesh.castShadow = !transparent;
      mesh.receiveShadow = !transparent;
      if (transparent) mesh.renderOrder = 2;
      else world.pickable.push(mesh);
      this.group.add(mesh);
    }

    // ---- floor slab (top at FFL = 0) and slab of the floor above (bottom at ceiling height)
    const shape = new THREE.Shape(data.outline.map(([x, z]) => new THREE.Vector2(x, -z)));
    const slabGeo = (thickness: number) => {
      const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); // shape (x, -z) → world (x, 0, z), extrusion along +y
      return g;
    };
    const slabMat = new THREE.MeshStandardMaterial({ color: 0xbdb8ae, roughness: 0.95 });
    const floor = new THREE.Mesh(slabGeo(SLAB_THICKNESS_M), slabMat);
    floor.position.y = -SLAB_THICKNESS_M;
    floor.receiveShadow = true;
    floor.castShadow = false; // coplanar with the floor finish patches → would self-shadow (acne)
    floor.name = 'shell:floor-slab';
    this.group.add(floor);
    world.pickable.push(floor);

    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xf6f4f0, roughness: 0.95 });
    const ceiling = new THREE.Mesh(slabGeo(FLOOR_TO_FLOOR_M - CEILING_HEIGHT_M), ceilMat);
    ceiling.position.y = CEILING_HEIGHT_M;
    ceiling.castShadow = true;
    ceiling.receiveShadow = true;
    ceiling.name = 'shell:slab-above';
    this.group.add(ceiling);
    world.hideInOrbit.push(ceiling);
    world.slabs.push({ y: CEILING_HEIGHT_M, polygon: data.outline });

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
    for (const r of data.rooms) patch(r.x0, r.x1, r.z0, r.z1, FLOOR_COLORS[r.type], 0.001, `floor:${r.id}`);
    for (const s of data.shafts) patch(s.x0, s.x1, s.z0, s.z1, 0x6e6a64, 0.002, `shaft:${s.id}`);

    // ---- surrounding countryside ground plane (site lawn/roads sit cleanly above this)
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(3500, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x6c8256, roughness: 1 }),
    );
    ground.position.set(5, -UNIT_FFL_M - 0.35, 7.5);
    ground.receiveShadow = true;
    ground.name = 'ground';
    ctx.scene.add(ground);
  }
}
