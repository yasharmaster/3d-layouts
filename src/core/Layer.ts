import type * as THREE from 'three';
import type { ApartmentData, PlanRect } from './types';
import type { EventBus, AppEvents } from './EventBus';
import type { Engine } from './Engine';
import type { LayoutConfig } from '../config/layoutConfig';
import type { InspectorUI } from '../ui/InspectorUI';
import type { UnitSystem } from '../ui/units';

/** A vertical obstacle on plan, occupying [yMin, yMax] above the unit's finished floor. */
export interface Collider extends PlanRect {
  yMin: number;
  yMax: number;
  id: string;
}

/** Classification of a sun-blocking occluder box for named shade attribution. */
export type OccluderSourceKind = 'shell' | 'host-tower' | 'site-tower' | 'clubhouse' | 'neighbour' | 'gate';

/** Axis-aligned box used by the sun-hours ray caster (unit-local metres, y above FFL). */
export interface OccluderBox {
  min: [number, number, number];
  max: [number, number, number];
  /** Human-readable blocker name (e.g. "Tower D", "North Neighbour"). */
  label?: string;
  /** Semantic source kind for grouping site vs unit-structure shadows. */
  sourceKind?: OccluderSourceKind;
}

/** Horizontal slab at elevation y with optional OTS/stairwell holes that let light through. */
export interface WorldSlab {
  y: number;
  polygon: [number, number][];
  holes?: [number, number][][];
}

/** Shared registries filled by layers (e.g. the shell registers colliders & occluders). */
export interface World {
  colliders: Collider[];
  occluders: OccluderBox[];
  /** Occluders from surrounding context (towers, clubhouse, or neighbouring houses; toggled with site visibility). */
  siteOccluders: OccluderBox[];
  siteEnabled: boolean;
  /** Horizontal slabs (polygon at height y, with optional cutout holes) that block light. */
  slabs: WorldSlab[];
  /** Objects that should be hidden in orbit / plan view (ceilings, rooftop mumty, etc.). */
  hideInOrbit: THREE.Object3D[];
  /** Meshes that the measuring tool may snap to. */
  pickable: THREE.Object3D[];
  /** Optional campus revenue boundary polygon (set by CampusSiteRenderer for shadow framing). */
  campusBoundary?: [number, number][];
  /** Whether interior artificial lighting is currently active in the unit (used by SunLayer IBL/exposure). */
  interiorLightsOn?: boolean;
}

/** Shared camera pose serialization contract implemented by both WalkLayer and CampusOrbitLayer. */
export interface CameraPose {
  mode: 'walk' | 'orbit';
  x?: number;
  z?: number;
  h?: number;
  p?: number;
  cam?: [number, number, number];
  target?: [number, number, number];
}

export interface CameraPoseLayer extends Layer<BaseLayerContext> {
  getCameraPose(): CameraPose;
  applySharedPose(pose: CameraPose): void;
}

export interface BaseLayerContext {
  engine: Engine<ApartmentData | null>;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  data?: ApartmentData;
  config: LayoutConfig;
  ui: InspectorUI;
  bus: EventBus<AppEvents>;
  world: World;
  /** Azimuth of plan-up, clockwise from true north (deg). */
  planUpAzimuth: number;
  /** Plan-space centre [x, z] of the unit outline or campus boundary. */
  planCenter: [number, number];
  /** Resolve a file inside public/layouts/<id>/ */
  layoutUrl: (relPath: string) => URL;
  /** Resolve a file inside another layout's public/layouts/<otherId>/ */
  layoutUrlFor: (targetLayoutId: string, relPath: string) => URL;
  /** Resolve a file inside public/shared/ */
  sharedUrl: (relPath: string) => URL;
  /** Active measurement unit system (`imperial` by default, or `metric`). */
  units: UnitSystem;
  /** Link back to the 3D Layouts hub page. */
  hubUrl: string;
}

export interface LayerContext extends BaseLayerContext {
  data: ApartmentData;
}

/**
 * Every feature of the app is a Layer. To add a feature: create a class implementing this interface in
 * src/layers/ and register it in src/main.ts or src/campusMain.ts. Layers must not depend on each other
 * directly — use the shared World registries and the event bus.
 */
export interface Layer<TCtx extends BaseLayerContext = LayerContext> {
  readonly id: string;
  init(ctx: TCtx): void | Promise<void>;
  update?(dt: number): void;
  /** Return true while an internal time-based animation (e.g. sun playback, door swing, active walk input) requires continuous frames. */
  isAnimating?(): boolean;
  dispose?(): void;
}
