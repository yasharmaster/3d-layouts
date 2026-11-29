import type * as THREE from 'three';
import type GUI from 'lil-gui';
import type { ApartmentData, PlanRect } from './types';
import type { EventBus, AppEvents } from './EventBus';
import type { Engine } from './Engine';

/** A vertical obstacle on plan, occupying [yMin, yMax] above the unit's finished floor. */
export interface Collider extends PlanRect {
  yMin: number;
  yMax: number;
  id: string;
}

/** Axis-aligned box used by the sun-hours ray caster (unit-local metres, y above FFL). */
export interface OccluderBox {
  min: [number, number, number];
  max: [number, number, number];
}

/** Shared registries filled by layers (e.g. the shell registers colliders & occluders). */
export interface World {
  colliders: Collider[];
  occluders: OccluderBox[];
  /** Occluders from the rest of Tower E, neighbouring towers, and clubhouse (toggled with site visibility). */
  siteOccluders: OccluderBox[];
  siteEnabled: boolean;
  /** Horizontal slabs (polygon at height y) that block light, e.g. the slab of the floor above. */
  slabs: { y: number; polygon: [number, number][] }[];
  /** Objects that should be hidden in orbit / plan view (ceilings etc.). */
  hideInOrbit: THREE.Object3D[];
  /** Meshes that the measuring tool may snap to. */
  pickable: THREE.Object3D[];
}

export interface LayerContext {
  engine: Engine;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  data: ApartmentData;
  gui: GUI;
  bus: EventBus<AppEvents>;
  world: World;
  /** Azimuth of plan-up, clockwise from true north (deg). */
  planUpAzimuth: number;
}

/**
 * Every feature of the app is a Layer. To add a feature: create a class implementing this interface in
 * src/layers/ and register it in src/main.ts. Layers must not depend on each other directly — use the
 * shared World registries and the event bus.
 */
export interface Layer {
  readonly id: string;
  init(ctx: LayerContext): void | Promise<void>;
  update?(dt: number): void;
  dispose?(): void;
}
