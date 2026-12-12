import * as THREE from 'three';
import type { ApartmentData, PlanRect } from './types';
import { pointInPolygon } from '../geometry/collision';

export interface LightingEnvironmentInput {
  sunElevationDeg: number;
  sunPlanDirection: [number, number, number];
  viewMode: 'walk' | 'orbit';
  isIndoors: boolean;
  interiorLightsOn: boolean;
}

export interface LightingEnvironmentParams {
  /** Baseline outdoor/orbit exposure from solar elevation alone (0.25..0.60). */
  outdoorExposure: number;
  /** Target indoor/eye-adaptation exposure offset added on top of outdoorExposure (>= 0). */
  indoorExposureBoost: number;
  /** Combined target renderer toneMappingExposure. */
  targetExposure: number;
  /** Which pre-baked PMREM probe texture should be bound to scene.environment. */
  envVariant: 'day' | 'evening';
  /** Physical IBL reflection/diffuse multiplier for scene.environmentIntensity. */
  envIntensity: number;
  /** Y-axis rotation (rad) aligning the environment's primary window softbox with the sun vector. */
  envRotationY: number;
  /** Soft Reinhard sky luminance multiplier + shoulder ceiling so windows never show blinding white horizon glare. */
  skyScale: number;
  skyMaxLum: number;
  /** Gentle extra hemisphere fill indoors so room walls stay readable without cranking global exposure. */
  indoorHemiBoost: number;
}

export interface ArchitecturalEnvironments {
  dayTexture: THREE.Texture;
  eveningTexture: THREE.Texture;
  dispose(): void;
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

/**
 * Pure geometric test determining whether the camera is currently inside a roofed indoor space
 * (as opposed to Orbit mode, an open balcony/porch, an OTS courtyard cutout, or an open roof terrace).
 */
export function isCameraIndoors(
  pos: { x: number; y: number; z: number },
  data: ApartmentData | undefined,
  ceilH: number,
): boolean {
  if (!data) return false;
  // Above unit ceiling slab (e.g. open Roof Terrace) or below unit floor slab
  if (pos.y > ceilH + 0.05 || pos.y < -0.5) return false;
  if (!pointInPolygon(pos.x, pos.z, data.outline)) return false;

  // Open-to-sky roof cutouts (OTS courtyards/shafts) receive direct zenith sky
  if (data.roofCutouts?.some((cut) => pointInRect(pos.x, pos.z, cut, -0.02))) {
    return false;
  }

  // Semi-outdoor balconies and porches stay at outdoor daylight exposure
  const room = data.rooms.find((r) => pointInRect(pos.x, pos.z, r, 0.02));
  if (room && (room.type === 'balcony' || room.type === 'porch')) {
    return false;
  }

  return true;
}

/**
 * Pure photometric solver computing target exposure, IBL probe variant, IBL intensity,
 * and solar-aligned environment rotation from solar elevation and viewer context.
 */
export function computeLightingEnvironmentParams(input: LightingEnvironmentInput): LightingEnvironmentParams {
  const { sunElevationDeg, sunPlanDirection, viewMode, isIndoors, interiorLightsOn } = input;
  const day = smoothstep(sunElevationDeg, -4, 6);
  const outdoorExposure = 0.25 + 0.35 * day;

  let indoorExposureBoost = 0;
  if (viewMode === 'walk' && isIndoors) {
    // Keep daytime indoor exposure gentle (+0.035) so windows & sky stay crisp and glare-free;
    // lift exposure more noticeably (+0.15) after dark when warm interior lamps are switched on.
    const dayBoost = 0.035 * day;
    const nightLitBoost = interiorLightsOn ? 0.15 * (1 - day) : 0.03 * (1 - day);
    indoorExposureBoost = dayBoost + nightLitBoost;
  }

  const targetExposure = outdoorExposure + indoorExposureBoost;
  const envVariant: 'day' | 'evening' = day >= 0.28 ? 'day' : 'evening';

  let envIntensity: number;
  if (envVariant === 'day') {
    envIntensity = viewMode === 'walk' && isIndoors ? 0.15 + 0.18 * day : 0.2 + 0.25 * day;
  } else {
    envIntensity = interiorLightsOn && (isIndoors || viewMode === 'orbit') ? 0.3 : 0.14;
  }

  const [dx, , dz] = sunPlanDirection;
  const envRotationY = Math.hypot(dx, dz) > 1e-5 ? Math.atan2(dx, dz) : 0;

  // Compress Preetham Sky dome horizon/Mie radiance especially when walking indoors looking out through windows,
  // turning harsh 95%-white sky glare into a calm, restful ~58% architectural pastel sky-blue.
  const walkingIndoors = viewMode === 'walk' && isIndoors;
  const skyScale = walkingIndoors ? 0.25 : 0.45;
  const skyMaxLum = walkingIndoors ? 0.42 : 0.8;
  const indoorHemiBoost = walkingIndoors ? 0.24 * day : 0;

  return {
    outdoorExposure,
    indoorExposureBoost,
    targetExposure,
    envVariant,
    envIntensity,
    envRotationY,
    skyScale,
    skyMaxLum,
    indoorHemiBoost,
  };
}

/**
 * Exponentially ease a scalar (such as indoor eye-adaptation exposure boost) toward `target`
 * independently of frame rate, snapping cleanly once within `snapEps`.
 */
export function stepAdaptiveValue(
  current: number,
  target: number,
  dt: number,
  ratePerSec = 3.4,
  snapEps = 0.0015,
): { value: number; settled: boolean } {
  if (Math.abs(target - current) <= snapEps) {
    return { value: target, settled: true };
  }
  const safeDt = Math.max(0, Math.min(dt, 0.25));
  const alpha = 1 - Math.exp(-safeDt * ratePerSec);
  const next = current + (target - current) * alpha;
  if (Math.abs(target - next) <= snapEps) {
    return { value: target, settled: true };
  }
  return { value: next, settled: false };
}

/**
 * Bake lightweight, zero-network-latency HDR PMREM environment maps tailored for architectural
 * daylight and warm 2900 K evening interiors, giving glass, vitrified tiles, wood, and metal
 * hardware realistic Fresnel & specular reflections.
 */
export function createArchitecturalEnvironments(renderer: THREE.WebGLRenderer): ArchitecturalEnvironments {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();

  const buildProbeScene = (variant: 'day' | 'evening'): { scene: THREE.Scene; disposeTemp: () => void } => {
    const probe = new THREE.Scene();
    const disposables: { dispose(): void }[] = [];

    const addPanel = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      color: number,
      intensity: number,
      backSide = false,
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: backSide ? THREE.BackSide : THREE.FrontSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      probe.add(mesh);
      disposables.push(geo, mat);
    };

    if (variant === 'day') {
      // Neutral warm-plaster room enclosure (balanced dynamic range so reflections stay crisp without milky glare)
      addPanel(16, 10, 16, 0, 0, 0, 0xd8d2c7, 0.38, true);
      // Zenith sky ceiling bounce
      addPanel(15.6, 0.2, 15.6, 0, 4.85, 0, 0xd2e4ff, 0.92);
      // Warm travertine / oak floor bounce
      addPanel(15.6, 0.2, 15.6, 0, -4.85, 0, 0xc9b9a3, 0.48);
      // Primary sunlit balcony/window softbox along +Z (rotated to match solar azimuth)
      addPanel(6.2, 4.4, 0.2, 0, 0.6, 7.75, 0xfff5e4, 1.85);
      // Secondary sky-lit side windows for clean Fresnel reflections on glass & tiles
      addPanel(0.2, 3.6, 5.0, 7.75, 0.5, -1.0, 0xcfe3ff, 1.05);
      addPanel(0.2, 3.4, 4.6, -7.75, 0.5, 1.2, 0xd8e6fa, 0.85);
      addPanel(5.0, 3.2, 0.2, 0, 0.4, -7.75, 0xe6dfd3, 0.65);
    } else {
      // Warm evening walnut/ivory interior enclosure
      addPanel(16, 10, 16, 0, 0, 0, 0x3b322a, 0.35, true);
      // Deep twilight blue exterior window glow
      addPanel(6.2, 4.4, 0.2, 0, 0.5, 7.75, 0x2a3d5c, 0.85);
      addPanel(0.2, 3.6, 4.8, 7.75, 0.4, 0, 0x23334d, 0.6);
      // Warm 2900 K recessed false-ceiling LED cove strips
      addPanel(11.0, 0.18, 0.45, 0, 4.5, 4.8, 0xffcf8b, 3.6);
      addPanel(11.0, 0.18, 0.45, 0, 4.5, -4.8, 0xffcf8b, 3.6);
      addPanel(0.45, 0.18, 9.2, 5.3, 4.5, 0, 0xffcf8b, 3.2);
      addPanel(0.45, 0.18, 9.2, -5.3, 4.5, 0, 0xffcf8b, 3.2);
      // Warm dining pendant / bedside lamp accent spheres
      addPanel(1.4, 0.8, 1.4, -1.8, 1.8, -1.2, 0xffdca8, 4.2);
      addPanel(1.2, 0.7, 1.2, 2.4, 1.2, 1.6, 0xffd396, 3.4);
      // Warm floor bounce
      addPanel(15.6, 0.2, 15.6, 0, -4.85, 0, 0x7a624b, 0.42);
    }

    return {
      scene: probe,
      disposeTemp: () => {
        for (const d of disposables) d.dispose();
      },
    };
  };

  const dayProbe = buildProbeScene('day');
  const dayTarget = pmrem.fromScene(dayProbe.scene, 0.035);
  dayProbe.disposeTemp();

  const eveningProbe = buildProbeScene('evening');
  const eveningTarget = pmrem.fromScene(eveningProbe.scene, 0.04);
  eveningProbe.disposeTemp();

  pmrem.dispose();

  return {
    dayTexture: dayTarget.texture,
    eveningTexture: eveningTarget.texture,
    dispose() {
      dayTarget.dispose();
      eveningTarget.dispose();
    },
  };
}
