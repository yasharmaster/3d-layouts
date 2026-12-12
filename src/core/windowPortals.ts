import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import type { ApartmentData, Opening, PlanRect } from './types';
import { openingHeightsFor, type LayoutBuildingConfig } from '../config/layoutConfig';
import { pointInPolygon } from '../geometry/collision';
import { runsAlongX } from '../geometry/shell';

export interface WindowPortalSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  /** Unit normal pointing from the opening INTO the indoor room. */
  inwardNormal: [number, number, number];
  /** Unit normal pointing from the opening OUTWARD toward the sky / balcony. */
  outwardNormal: [number, number, number];
  /** Sky exposure weight: 1.0 direct façade/OTS, 0.82 covered balcony/porch, 0.52 semi-open utility. */
  exposureWeight: number;
  indoorRoomId?: string;
}

export interface PortalPhotometry {
  colorHex: number;
  intensity: number;
}

function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

function pointInRect(x: number, z: number, r: PlanRect, eps = 0): boolean {
  return x >= r.x0 - eps && x <= r.x1 + eps && z >= r.z0 - eps && z <= r.z1 + eps;
}

type ZoneClassification =
  | { kind: 'indoor'; roomId?: string }
  | { kind: 'outdoor'; weight: number }
  | { kind: 'shaft' };

function classifyProbePoint(x: number, z: number, data: ApartmentData): ZoneClassification {
  if (data.shafts.some((s) => pointInRect(x, z, s, 0.01))) {
    return { kind: 'shaft' };
  }
  if (!pointInPolygon(x, z, data.outline)) {
    return { kind: 'outdoor', weight: 1.0 };
  }
  if (data.roofCutouts?.some((cut) => pointInRect(x, z, cut, -0.01))) {
    return { kind: 'outdoor', weight: 0.95 };
  }
  const room = data.rooms.find((r) => pointInRect(x, z, r, 0.02));
  if (room) {
    if (room.type === 'balcony' || room.type === 'porch') {
      return { kind: 'outdoor', weight: 0.82 };
    }
    if (room.type === 'utility') {
      // Utility rooms with an exterior open railing bring buffered daylight into adjacent kitchens
      const hasOpenRailing = data.rails.some(
        (rl) =>
          rl.kind === 'railing' &&
          rl.x0 <= room.x1 + 0.22 &&
          rl.x1 >= room.x0 - 0.22 &&
          rl.z0 <= room.z1 + 0.22 &&
          rl.z1 >= room.z0 - 0.22,
      );
      if (hasOpenRailing) return { kind: 'outdoor', weight: 0.52 };
    }
    return { kind: 'indoor', roomId: room.id };
  }
  return { kind: 'indoor' };
}

function tryBuildPortalForOpening(
  o: Opening,
  data: ApartmentData,
  building: LayoutBuildingConfig,
): WindowPortalSpec | null {
  if (o.kind !== 'window' && o.kind !== 'sliding-door') return null;

  const alongX = runsAlongX(o);
  const width = alongX ? o.x1 - o.x0 : o.z1 - o.z0;
  const wallT = alongX ? o.z1 - o.z0 : o.x1 - o.x0;
  const defaults = openingHeightsFor(o.kind, building);
  const sill = o.sillM ?? defaults.sill;
  const head = o.headM ?? defaults.head;
  const height = head - sill;
  if (width < 0.25 || height < 0.25) return null;

  const cx = (o.x0 + o.x1) / 2;
  const cz = (o.z0 + o.z1) / 2;
  const probeOffset = wallT / 2 + 0.14;

  // Probe negative side (-Z for alongX, -X for alongZ) vs positive side (+Z for alongX, +X for alongZ)
  const negPt: [number, number] = alongX ? [cx, cz - probeOffset] : [cx - probeOffset, cz];
  const posPt: [number, number] = alongX ? [cx, cz + probeOffset] : [cx + probeOffset, cz];

  const negClass = classifyProbePoint(negPt[0], negPt[1], data);
  const posClass = classifyProbePoint(posPt[0], posPt[1], data);

  let inwardSign: 1 | -1 | null = null;
  let exposureWeight = 0;
  let indoorRoomId: string | undefined;

  if (negClass.kind === 'outdoor' && posClass.kind === 'indoor') {
    inwardSign = 1; // outdoor is -axis, indoor is +axis
    exposureWeight = negClass.weight;
    indoorRoomId = posClass.roomId;
  } else if (posClass.kind === 'outdoor' && negClass.kind === 'indoor') {
    inwardSign = -1; // outdoor is +axis, indoor is -axis
    exposureWeight = posClass.weight;
    indoorRoomId = negClass.roomId;
  }

  if (inwardSign === null) return null;

  const inwardNormal: [number, number, number] = alongX ? [0, 0, inwardSign] : [inwardSign, 0, 0];
  const outwardNormal: [number, number, number] = [
    -inwardNormal[0] || 0,
    0,
    -inwardNormal[2] || 0,
  ];
  const insetFromCenter = wallT / 2 + 0.075;

  return {
    id: o.id,
    x: cx + inwardNormal[0] * insetFromCenter,
    y: (sill + head) / 2,
    z: cz + inwardNormal[2] * insetFromCenter,
    width,
    height,
    inwardNormal,
    outwardNormal,
    exposureWeight,
    indoorRoomId,
  };
}

/**
 * Extract exterior/balcony/OTS window and sliding-door sky portals for an apartment layout,
 * ordered by effective daylight aperture so mobile GPU caps always keep the primary room windows.
 */
export function computeWindowPortals(
  data: ApartmentData,
  building: LayoutBuildingConfig,
  maxPortals = 8,
): WindowPortalSpec[] {
  const portals: WindowPortalSpec[] = [];
  for (const o of data.openings) {
    const spec = tryBuildPortalForOpening(o, data, building);
    if (spec) portals.push(spec);
  }
  portals.sort((a, b) => b.width * b.height * b.exposureWeight - a.width * a.height * a.exposureWeight);
  return portals.slice(0, Math.max(0, maxPortals));
}

const SKY_DAY_COLOR = new THREE.Color(0xd7e7ff);
const SUN_BOUNCE_COLOR = new THREE.Color(0xfff0d4);
const TWILIGHT_COLOR = new THREE.Color(0x4c6b9c);
const WORK_COLOR = new THREE.Color();

/**
 * Compute physically plausible sky-portal area-light color and intensity (nits) for a window opening
 * given the current NOAA solar elevation and plan-space sun direction vector.
 */
export function computePortalPhotometry(
  portal: WindowPortalSpec,
  sunElevationDeg: number,
  sunPlanDir: [number, number, number],
): PortalPhotometry {
  const day = smoothstep(sunElevationDeg, -3, 10);
  const twilight = smoothstep(sunElevationDeg, -9, -1) * (1 - smoothstep(sunElevationDeg, -1, 6));

  const facadeDot = Math.max(
    0,
    portal.outwardNormal[0] * sunPlanDir[0] + portal.outwardNormal[2] * sunPlanDir[2],
  );
  const sunBounce = facadeDot * smoothstep(sunElevationDeg, -0.5, 16);

  // Gentle indirect room fill so shaded walls opposite windows open up without casting white window-edge glare
  const skyLuminance = 0.36 * day;
  const bounceLuminance = 0.44 * sunBounce;
  const twilightLuminance = 0.14 * twilight;

  const rawIntensity = (skyLuminance + bounceLuminance + twilightLuminance) * portal.exposureWeight;
  if (rawIntensity <= 0.005) {
    return { colorHex: 0x3b5378, intensity: 0 };
  }

  WORK_COLOR.setRGB(0, 0, 0);
  if (day > 0 || sunBounce > 0) {
    const warmMix = bounceLuminance / Math.max(1e-4, skyLuminance + bounceLuminance);
    WORK_COLOR.copy(SKY_DAY_COLOR).lerp(SUN_BOUNCE_COLOR, warmMix * 0.72);
  } else {
    WORK_COLOR.copy(TWILIGHT_COLOR);
  }
  if (twilight > 0 && day > 0) {
    const twMix = twilightLuminance / Math.max(1e-4, rawIntensity);
    WORK_COLOR.lerp(TWILIGHT_COLOR, twMix * 0.5);
  }

  return {
    colorHex: WORK_COLOR.getHex(),
    intensity: rawIntensity,
  };
}

let rectAreaUniformsInitialized = false;

export interface WindowPortalRig {
  group: THREE.Group;
  specs: WindowPortalSpec[];
  updateForSun(elevationDeg: number, sunPlanDir: [number, number, number]): void;
  dispose(): void;
}

/** Instantiate inward-facing `THREE.RectAreaLight` sky portals for all detected exterior openings. */
export function createWindowPortalLights(specs: WindowPortalSpec[]): WindowPortalRig {
  if (!rectAreaUniformsInitialized) {
    RectAreaLightUniformsLib.init();
    rectAreaUniformsInitialized = true;
  }

  const group = new THREE.Group();
  group.name = 'sun:window-portals';
  const entries: { spec: WindowPortalSpec; light: THREE.RectAreaLight }[] = [];

  for (const spec of specs) {
    const light = new THREE.RectAreaLight(0xd7e7ff, 1.0, spec.width, spec.height);
    light.name = `portal:${spec.id}`;
    light.position.set(spec.x, spec.y, spec.z);
    light.lookAt(
      spec.x + spec.inwardNormal[0],
      spec.y + spec.inwardNormal[1],
      spec.z + spec.inwardNormal[2],
    );
    group.add(light);
    entries.push({ spec, light });
  }

  return {
    group,
    specs,
    updateForSun(elevationDeg, sunPlanDir) {
      for (const { spec, light } of entries) {
        const photo = computePortalPhotometry(spec, elevationDeg, sunPlanDir);
        light.color.setHex(photo.colorHex);
        light.intensity = photo.intensity;
        light.visible = photo.intensity > 0.005;
      }
    },
    dispose() {
      for (const { light } of entries) {
        light.dispose();
      }
      group.clear();
    },
  };
}
