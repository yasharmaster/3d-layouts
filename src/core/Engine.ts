import * as THREE from 'three';
import type { ApartmentData } from './types';
import type { BaseLayerContext, Layer, LayerContext, World } from './Layer';
import { EventBus, type AppEvents } from './EventBus';
import { isMobileGpu, recommendedPixelRatio } from '../ui/device';
import type { AssetUrlResolvers, LayoutConfig } from '../config/layoutConfig';
import { InspectorUI } from '../ui/InspectorUI';
import { loadStoredUnitSystem, saveStoredUnitSystem, type UnitSystem } from '../ui/units';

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
  private ctx!: TData extends ApartmentData ? LayerContext : BaseLayerContext;
  private planCenter: [number, number];
  private units: UnitSystem = loadStoredUnitSystem();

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
    const hasSiteOverview = config.hasSite !== false && config.siteMode !== 'context-only';
    this.ui = new InspectorUI({ hasSite: hasSiteOverview, viewerMode: config.viewerMode ?? 'unit' });
    this.ui.syncUnits(this.units);
    this.ui.onUnitsChange((next) => this.setUnits(next));

    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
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

  start(): void {
    this.renderer.setAnimationLoop(() => {
      const dt = Math.min(this.clock.getDelta(), 0.1);
      for (const l of this.layers) l.update?.(dt);
      this.renderer.render(this.scene, this.camera);
    });
  }

  private resize(): void {
    const w = this.container.clientWidth,
      h = this.container.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
}
