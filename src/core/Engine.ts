import * as THREE from 'three';
import GUI from 'lil-gui';
import type { ApartmentData } from './types';
import type { Layer, LayerContext, World } from './Layer';
import { EventBus, type AppEvents } from './EventBus';
import { isMobileGpu, recommendedPixelRatio } from '../ui/device';
import type { AssetUrlResolvers, LayoutConfig } from '../config/layoutConfig';

export class Engine {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly bus = new EventBus<AppEvents>();
  readonly gui: GUI;
  readonly world: World = {
    colliders: [],
    occluders: [],
    siteOccluders: [],
    siteEnabled: true,
    slabs: [],
    hideInOrbit: [],
    pickable: [],
  };
  private layers: Layer[] = [];
  private clock = new THREE.Clock();
  private ctx!: LayerContext;
  private planCenter: [number, number];

  constructor(
    private container: HTMLElement,
    private data: ApartmentData,
    private config: LayoutConfig,
    private planUpAzimuth: number,
    private assets: AssetUrlResolvers,
  ) {
    const xs = data.outline.map((p) => p[0]);
    const zs = data.outline.map((p) => p[1]);
    this.planCenter = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];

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
    this.gui = new GUI({
      title: config.controlsTitle || `${config.title} controls`,
      width: window.innerWidth < 768 ? Math.min(280, window.innerWidth - 20) : 300,
    });
    if (window.innerWidth < 768 || window.innerHeight < 500) {
      this.gui.close();
    }

    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
  }

  async add(layer: Layer): Promise<this> {
    this.ctx ??= {
      engine: this,
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      data: this.data,
      config: this.config,
      gui: this.gui,
      bus: this.bus,
      world: this.world,
      planUpAzimuth: this.planUpAzimuth,
      planCenter: this.planCenter,
      layoutUrl: this.assets.layoutUrl,
      sharedUrl: this.assets.sharedUrl,
      hubUrl: this.assets.hubUrl,
    };
    await layer.init(this.ctx);
    this.layers.push(layer);
    return this;
  }

  get<T extends Layer>(id: string): T | undefined {
    return this.layers.find((l) => l.id === id) as T | undefined;
  }

  private folders = new Map<string, GUI>();
  /** Get or create a named GUI folder (shared between layers, e.g. "Layers"). */
  folder(name: string): GUI {
    let f = this.folders.get(name);
    if (!f) this.folders.set(name, (f = this.gui.addFolder(name)));
    return f;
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
