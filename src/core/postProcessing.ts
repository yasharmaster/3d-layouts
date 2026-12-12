import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export type GraphicsQuality = 'balanced' | 'hd';

export const GRAPHICS_QUALITY_STORAGE_KEY = '3d-layouts-quality-v1';

/** Default to Realistic HD (GTAO + Bloom) on desktop GPUs and Balanced single-pass on mobile GPUs. */
export function recommendedGraphicsQuality(mobileGpu: boolean): GraphicsQuality {
  return mobileGpu ? 'balanced' : 'hd';
}

export function loadStoredGraphicsQuality(
  mobileGpu: boolean,
  storage: Pick<Storage, 'getItem'> | null | undefined = typeof localStorage !== 'undefined' ? localStorage : null,
): GraphicsQuality {
  const fallback = recommendedGraphicsQuality(mobileGpu);
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(GRAPHICS_QUALITY_STORAGE_KEY);
    if (raw === 'hd' || raw === 'balanced') return raw;
  } catch {
    // Ignore storage access errors in restricted webviews
  }
  return fallback;
}

export function saveStoredGraphicsQuality(
  quality: GraphicsQuality,
  storage: Pick<Storage, 'setItem'> | null | undefined = typeof localStorage !== 'undefined' ? localStorage : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(GRAPHICS_QUALITY_STORAGE_KEY, quality);
  } catch {
    // Ignore quota / privacy errors
  }
}

export interface AoCandidateMaterial {
  transparent?: boolean;
  depthWrite?: boolean;
  side?: number;
  opacity?: number;
}

export interface AoCandidateObject {
  isSprite?: boolean;
  isPoints?: boolean;
  isLine?: boolean;
  isLine2?: boolean;
  isMesh?: boolean;
  userData?: Record<string, unknown>;
  material?: AoCandidateMaterial | AoCandidateMaterial[] | null;
}

function isMaterialExcludedFromAo(m: AoCandidateMaterial | null | undefined): boolean {
  if (!m) return false;
  if (m.transparent === true) return true;
  if (m.depthWrite === false) return true;
  if (m.side === THREE.BackSide) return true;
  if (typeof m.opacity === 'number' && m.opacity < 0.98) return true;
  return false;
}

/**
 * Pure predicate deciding whether a visible Three.js object must be temporarily hidden during
 * GTAOPass's opaque `MeshNormalMaterial` G-buffer pass (preventing window glass, room sprites,
 * floor-plan overlays, heatmaps, and sky domes from casting solid dark AO walls).
 */
export function shouldExcludeFromAmbientOcclusion(obj: AoCandidateObject): boolean {
  if (obj.userData?.excludeFromAo === true) return true;
  if (obj.isSprite || obj.isPoints || obj.isLine || obj.isLine2) return true;
  if (!obj.isMesh || !obj.material) return false;

  if (Array.isArray(obj.material)) {
    return obj.material.length > 0 && obj.material.every((m) => isMaterialExcludedFromAo(m));
  }
  return isMaterialExcludedFromAo(obj.material);
}

/**
 * Pure predicate ensuring HDR bloom NEVER runs during daylight (where Preetham `Sky` outputs
 * 15..60,800 linear HDR radiance and would bleed fuzzy sky glare across window frames and rooms).
 * Bloom activates strictly after sunset (`sunElevationDeg <= 1°`) when interior lights are turned on.
 */
export function shouldEnableEveningBloom(sunElevationDeg: number, interiorLightsOn: boolean): boolean {
  return interiorLightsOn && sunElevationDeg <= 1.0;
}

export interface AoClipConfig {
  min: [number, number, number];
  max: [number, number, number];
  radiusM: number;
  thicknessM: number;
  blendIntensity: number;
}

/**
 * Compute a tight world-space AO clip box and sampling radius around the active apartment or campus
 * so GTAO focuses full precision on architectural corners & furniture while skipping distant sky/terrain.
 */
export function computeAoClipBounds(
  poly: [number, number][],
  viewerMode: 'unit' | 'campus',
  ceilH: number,
): AoClipConfig {
  let minX = -20,
    maxX = 20,
    minZ = -20,
    maxZ = 20;
  if (poly.length > 0) {
    minX = Infinity;
    maxX = -Infinity;
    minZ = Infinity;
    maxZ = -Infinity;
    for (const [x, z] of poly) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  if (viewerMode === 'campus') {
    const padXZ = 18;
    return {
      min: [minX - padXZ, -4, minZ - padXZ],
      max: [maxX + padXZ, 96, maxZ + padXZ],
      radiusM: 1.25,
      thicknessM: 1.6,
      blendIntensity: 0.58,
    };
  }

  const padXZ = 8;
  return {
    min: [minX - padXZ, -2.5, minZ - padXZ],
    max: [maxX + padXZ, Math.max(4, ceilH + 6.5), maxZ + padXZ],
    radiusM: 0.38,
    thicknessM: 0.85,
    blendIntensity: 0.72,
  };
}

/**
 * GTAOPass subclass that hides transparent glazing, sprites, overlays, and sky domes during its
 * normal/depth G-buffer override render, then restores visibility immediately afterward.
 */
class FilteredGTAOPass extends GTAOPass {
  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime?: number,
    maskActive?: boolean,
  ): void {
    const temporarilyHidden: THREE.Object3D[] = [];
    this.scene.traverseVisible((obj) => {
      if (obj === this.scene) return;
      if (shouldExcludeFromAmbientOcclusion(obj as unknown as AoCandidateObject)) {
        temporarilyHidden.push(obj);
      }
    });
    for (const obj of temporarilyHidden) obj.visible = false;
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime ?? 0, maskActive ?? false);
    } finally {
      for (const obj of temporarilyHidden) obj.visible = true;
    }
  }
}

export interface PostProcessingOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  referencePoly: [number, number][];
  viewerMode: 'unit' | 'campus';
  ceilH: number;
  width: number;
  height: number;
  pixelRatio: number;
  mobileGpu: boolean;
}

/**
 * Manages the optional Realistic HD multi-pass pipeline:
 * Multisampled HDR RenderPass -> FilteredGTAOPass (contact shadows) -> UnrealBloomPass (cove/lamp glow) -> OutputPass.
 * Allocates zero extra GPU render targets while in `'balanced'` mode.
 */
export class PostProcessingPipeline {
  private composer: EffectComposer | null = null;
  private gtaoPass: FilteredGTAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private msaaTarget: THREE.WebGLRenderTarget | null = null;
  private eveningBloomEnabled = false;
  private width: number;
  private height: number;
  private pixelRatio: number;

  constructor(private opts: PostProcessingOptions) {
    this.width = Math.max(1, opts.width);
    this.height = Math.max(1, opts.height);
    this.pixelRatio = opts.pixelRatio;
  }

  private ensureComposer(): EffectComposer {
    if (this.composer) return this.composer;

    const { renderer, scene, camera, referencePoly, viewerMode, ceilH, mobileGpu } = this.opts;
    const effW = Math.max(1, Math.floor(this.width * this.pixelRatio));
    const effH = Math.max(1, Math.floor(this.height * this.pixelRatio));

    this.msaaTarget = new THREE.WebGLRenderTarget(effW, effH, {
      type: THREE.HalfFloatType,
      colorSpace: THREE.LinearSRGBColorSpace,
      samples: mobileGpu ? 0 : 4,
    });

    const composer = new EffectComposer(renderer, this.msaaTarget);
    composer.setPixelRatio(this.pixelRatio);
    composer.setSize(this.width, this.height);

    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    const aoCfg = computeAoClipBounds(referencePoly, viewerMode, ceilH);
    const gtao = new FilteredGTAOPass(scene, camera, effW, effH);
    gtao.output = GTAOPass.OUTPUT.Default;
    gtao.blendIntensity = aoCfg.blendIntensity;
    gtao.setSceneClipBox(
      new THREE.Box3(new THREE.Vector3(...aoCfg.min), new THREE.Vector3(...aoCfg.max)),
    );
    gtao.updateGtaoMaterial({
      radius: aoCfg.radiusM,
      distanceExponent: 1.2,
      thickness: aoCfg.thicknessM,
      distanceFallOff: 1.0,
      scale: 1.0,
      samples: 16,
      screenSpaceRadius: false,
    });
    gtao.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      radiusExponent: 2,
      rings: 2,
      samples: 16,
    });
    composer.addPass(gtao);

    // Subtle, energy-clamped HDR bloom enabled ONLY in Evening/Night mode for warm 3000K lamps & coves
    // (strictly disabled in daylight so bright outdoor sky never bleeds fuzzy glare into rooms)
    const bloom = new UnrealBloomPass(new THREE.Vector2(effW, effH), 0.1, 0.25, 1.15);
    bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader.replace(
      'gl_FragColor = mix( outputColor, texel, alpha );',
      'vec4 clampedTexel = vec4( texel.rgb * min( 1.0, 2.4 / max( v, 1e-4 ) ), texel.a );\n\t\t\tgl_FragColor = mix( outputColor, clampedTexel, alpha );',
    );
    bloom.materialHighPassFilter.needsUpdate = true;
    bloom.enabled = this.eveningBloomEnabled;
    composer.addPass(bloom);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    this.composer = composer;
    this.gtaoPass = gtao;
    this.bloomPass = bloom;
    return composer;
  }

  setEveningBloomEnabled(enabled: boolean): void {
    this.eveningBloomEnabled = enabled;
    if (this.bloomPass) {
      this.bloomPass.enabled = enabled;
    }
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pixelRatio = pixelRatio;
    if (!this.composer) return;

    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(this.width, this.height);
    const effW = Math.max(1, Math.floor(this.width * this.pixelRatio));
    const effH = Math.max(1, Math.floor(this.height * this.pixelRatio));
    this.gtaoPass?.setSize(effW, effH);
    this.bloomPass?.resolution.set(effW, effH);
  }

  render(quality: GraphicsQuality): void {
    if (quality === 'hd') {
      this.ensureComposer().render();
    } else {
      this.opts.renderer.render(this.opts.scene, this.opts.camera);
    }
  }

  disposeComposer(): void {
    if (!this.composer) return;
    this.gtaoPass?.dispose();
    this.bloomPass?.dispose();
    this.composer.dispose();
    this.msaaTarget?.dispose();
    this.composer = null;
    this.gtaoPass = null;
    this.bloomPass = null;
    this.msaaTarget = null;
  }
}
