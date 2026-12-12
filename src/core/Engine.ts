import * as THREE from 'three';
import type { ApartmentData } from './types';
import type { BaseLayerContext, Layer, LayerContext, World } from './Layer';
import { EventBus, type AppEvents } from './EventBus';
import { DEFAULT_WAKE_HOLD_MS, RenderWakeTracker } from './renderWake';
import {
  PostProcessingPipeline,
  loadStoredGraphicsQuality,
  saveStoredGraphicsQuality,
  shouldEnableEveningBloom,
  type GraphicsQuality,
} from './postProcessing';
import { isMobileGpu, recommendedPixelRatio } from '../ui/device';
import { ceilingHeightM, type AssetUrlResolvers, type LayoutConfig } from '../config/layoutConfig';
import { InspectorUI } from '../ui/InspectorUI';
import { loadStoredUnitSystem, saveStoredUnitSystem, type UnitSystem } from '../ui/units';
import { DEFAULT_ORBIT_FOV_DEG, dollyZoomScale } from '../ui/viewControlsMath';

function polygonCenter(poly: [number, number][]): [number, number] {
  if (poly.length === 0) return [0, 0];
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const [x, z] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return [(minX + maxX) / 2, (minZ + maxZ) / 2];
}

export class Engine<TData extends ApartmentData | null = ApartmentData> {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly bus = new EventBus<AppEvents>();
  readonly ui: InspectorUI;
  readonly world: World = {
    colliders: [],
    occluders: [],
    siteOccluders: [],
    siteEnabled: true,
    slabs: [],
    hideInOrbit: [],
    pickable: [],
  };
  private layers: Layer<BaseLayerContext>[] = [];
  private clock = new THREE.Clock();
  private wakeTracker = new RenderWakeTracker(performance.now());
  private ctx!: TData extends ApartmentData ? LayerContext : BaseLayerContext;
  private planCenter: [number, number];
  private units: UnitSystem = loadStoredUnitSystem();
  private quality: GraphicsQuality;
  private postFx: PostProcessingPipeline;
  private qualityControlBound = false;
  private latestSunElevationDeg = 40;
  private latestInteriorLightsOn = false;
  private lastFogObject: THREE.FogExp2 | null = null;
  private baseFogDensity: number | null = null;

  constructor(
    private container: HTMLElement,
    private data: TData,
    private config: LayoutConfig,
    private planUpAzimuth: number,
    private assets: AssetUrlResolvers,
    boundaryOverride?: [number, number][],
  ) {
    const refPoly = data ? data.outline : (boundaryOverride ?? []);
    this.planCenter = polygonCenter(refPoly);

    const mobile = isMobileGpu();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(recommendedPixelRatio(window.devicePixelRatio, mobile));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.6;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(70, container.clientWidth / container.clientHeight, 0.1, 6000);
    this.quality = loadStoredGraphicsQuality(mobile);
    this.postFx = new PostProcessingPipeline({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      referencePoly: refPoly,
      viewerMode: config.viewerMode ?? 'unit',
      ceilH: ceilingHeightM(config.building),
      width: container.clientWidth,
      height: container.clientHeight,
      pixelRatio: this.renderer.getPixelRatio(),
      mobileGpu: mobile,
    });
    this.bus.on('sun:changed', ({ elevation }) => {
      this.latestSunElevationDeg = elevation;
      this.syncEveningBloom();
    });
    this.bus.on('lighting:interior', ({ enabled }) => {
      this.latestInteriorLightsOn = enabled;
      this.syncEveningBloom();
    });
    const hasSiteOverview = config.hasSite !== false && config.siteMode !== 'context-only';
    this.ui = new InspectorUI({ hasSite: hasSiteOverview, viewerMode: config.viewerMode ?? 'unit' });
    this.ui.syncUnits(this.units);
    this.ui.onUnitsChange((next) => this.setUnits(next));

    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);

    // Wake demand-driven renderer on any EventBus broadcast or user/DOM interaction
    const rawEmit = this.bus.emit.bind(this.bus);
    this.bus.emit = ((type, payload) => {
      this.invalidate();
      rawEmit(type, payload);
    }) as typeof this.bus.emit;

    this.bindWakeListeners();
  }

  async add(layer: Layer<TData extends ApartmentData ? LayerContext : BaseLayerContext>): Promise<this> {
    if (!this.ctx) {
      const base: BaseLayerContext = {
        engine: this as unknown as Engine<ApartmentData | null>,
        scene: this.scene,
        camera: this.camera,
        renderer: this.renderer,
        data: this.data ?? undefined,
        config: this.config,
        ui: this.ui,
        bus: this.bus,
        world: this.world,
        planUpAzimuth: this.planUpAzimuth,
        planCenter: this.planCenter,
        layoutUrl: this.assets.layoutUrl,
        layoutUrlFor: this.assets.layoutUrlFor,
        sharedUrl: this.assets.sharedUrl,
        units: this.units,
        hubUrl: this.assets.hubUrl,
      };
      this.ctx = base as TData extends ApartmentData ? LayerContext : BaseLayerContext;
    }
    await layer.init(this.ctx);
    this.layers.push(layer as unknown as Layer<BaseLayerContext>);
    return this;
  }

  get<T extends Layer<BaseLayerContext>>(id: string): T | undefined {
    return this.layers.find((l) => l.id === id) as T | undefined;
  }

  getUnits(): UnitSystem {
    return this.units;
  }

  setUnits(next: UnitSystem): void {
    if (next === this.units) return;
    this.units = next;
    if (this.ctx) this.ctx.units = next;
    saveStoredUnitSystem(next);
    this.ui.syncUnits(next);
    this.bus.emit('units:changed', { units: next });
  }

  getGraphicsQuality(): GraphicsQuality {
    return this.quality;
  }

  setGraphicsQuality(next: GraphicsQuality): void {
    if (next === this.quality) return;
    this.quality = next;
    saveStoredGraphicsQuality(next);
    if (next === 'balanced') {
      this.postFx.disposeComposer();
    }
    this.invalidate(900);
  }

  /** Render one complete frame immediately using the active Balanced or Realistic HD post-processing pipeline. */
  renderSceneNow(): void {
    this.syncTelephotoFogDensity();
    this.postFx.render(this.quality);
  }

  /** Request WebGL frames for at least `holdMs` (used after async asset loads or imperative scene mutations). */
  invalidate(holdMs = DEFAULT_WAKE_HOLD_MS): void {
    this.wakeTracker.wake(performance.now(), holdMs);
  }

  start(): void {
    if (!this.qualityControlBound) {
      this.qualityControlBound = true;
      this.latestInteriorLightsOn = this.world.interiorLightsOn === true;
      this.syncEveningBloom();
      this.ui.addToggle('layers-toggles', {
        label: 'Realistic HD (AO & bloom)',
        hint: 'Corner contact shadows & evening lamp glow',
        value: this.quality === 'hd',
        onChange: (on) => this.setGraphicsQuality(on ? 'hd' : 'balanced'),
      });
    }
    this.invalidate(1400);
    this.clock.getDelta();
    this.renderer.setAnimationLoop(() => {
      const nowMs = performance.now();
      const continuousActive = this.layers.some((l) => l.isAnimating?.() === true);
      this.camera.updateMatrixWorld();

      // While awake or animating, advance layers first so OrbitControls damping / walk motion updates camera matrices
      if (!this.wakeTracker.isSleeping() || continuousActive) {
        const dt = Math.min(this.clock.getDelta(), 0.1);
        for (const l of this.layers) l.update?.(dt);
        this.camera.updateMatrixWorld();
      }

      if (
        this.wakeTracker.shouldRenderFrame({
          nowMs,
          cameraWorldElements: this.camera.matrixWorld.elements,
          cameraProjectionElements: this.camera.projectionMatrix.elements,
          continuousActive,
        })
      ) {
        this.renderSceneNow();
      } else {
        // Keep clock delta fresh while sleeping so the first frame after wake never jumps
        this.clock.getDelta();
      }
    });
  }

  private bindWakeListeners(): void {
    const wakeShort = () => this.invalidate(600);
    const wakeNormal = () => this.invalidate(DEFAULT_WAKE_HOLD_MS);

    for (const evt of ['pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup', 'click', 'input', 'change'] as const) {
      window.addEventListener(evt, wakeNormal, { passive: true, capture: true });
    }
    window.addEventListener('hashchange', wakeNormal, { passive: true });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) this.invalidate(1000);
      },
      { passive: true },
    );
    document.addEventListener(
      'pointerlockchange',
      () => {
        this.invalidate(900);
      },
      { passive: true },
    );
    document.addEventListener(
      'pointermove',
      (e) => {
        if (document.pointerLockElement || e.buttons !== 0 || e.pointerType === 'touch') {
          wakeShort();
        }
      },
      { passive: true },
    );
  }

  private syncEveningBloom(): void {
    this.postFx.setEveningBloomEnabled(
      shouldEnableEveningBloom(this.latestSunElevationDeg, this.latestInteriorLightsOn),
    );
  }

  /** Keep atmospheric FogExp2 attenuation invariant when narrow-FOV telephoto Top Plan pulls the camera higher. */
  private syncTelephotoFogDensity(): void {
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (!fog || typeof fog.density !== 'number') return;
    if (this.lastFogObject !== fog || this.baseFogDensity === null) {
      this.lastFogObject = fog;
      this.baseFogDensity = fog.density;
    }
    const fovScale = Math.max(1, dollyZoomScale(DEFAULT_ORBIT_FOV_DEG, this.camera.fov));
    fog.density = this.baseFogDensity / fovScale;
  }

  private resize(): void {
    const w = this.container.clientWidth,
      h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.postFx.setSize(w, h, this.renderer.getPixelRatio());
    this.invalidate(900);
  }
}
