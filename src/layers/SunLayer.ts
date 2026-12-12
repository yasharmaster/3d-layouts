import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { BaseLayerContext, Layer } from '../core/Layer';
import {
  computeLightingEnvironmentParams,
  createArchitecturalEnvironments,
  isCameraIndoors,
  stepAdaptiveValue,
  type ArchitecturalEnvironments,
} from '../core/lightingRealism';
import { ceilingHeightM, unitFflM } from '../config/layoutConfig';
import { localMidnight, solarPosition, sunDirectionPlan, sunTimes } from '../sun/solarPosition';
import { isMobileGpu, recommendedShadowMapSize } from '../ui/device';
import { effectivePerspectiveDistance } from '../ui/viewControlsMath';
import { computeCampusShadowBounds } from './site/amenities/amenityMath';

const pad = (n: number) => String(n).padStart(2, '0');

/** Formats a UTC instant as local hh:mm for the given UTC offset (defaults to IST +5.5). */
export function fmtIST(d: Date | null, utcOffsetHours = 5.5): string {
  if (!d) return '—';
  const t = new Date(d.getTime() + utcOffsetHours * 3600000);
  return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

/** Physically-positioned sun (NOAA algorithm), sky dome, shadows, date/time controls. */
export class SunLayer implements Layer<BaseLayerContext> {
  readonly id = 'sun';
  readonly light = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xdfeaff, 0xd2cabd, 0.6); // ground colour ≈ light floor bounce
  private sky = new Sky();
  private ctx!: BaseLayerContext;
  private center = new THREE.Vector3(0, 0, 0);
  /** local calendar date as YYYY-MM-DD and minutes since local midnight */
  dateStr = '2026-06-21';
  minutes = 9 * 60; // default 09:00 local
  playing = false;
  /** simulated minutes per real second while playing */
  speed = 30;
  date = new Date();

  private el = {
    bar: null as unknown as HTMLElement,
    date: null as unknown as HTMLInputElement,
    time: null as unknown as HTMLInputElement,
    timeLabel: null as unknown as HTMLElement,
    play: null as unknown as HTMLButtonElement,
    more: null as HTMLButtonElement | null,
    readout: null as unknown as HTMLElement,
  };

  init(ctx: BaseLayerContext): void {
    this.ctx = ctx;
    const { scene, config, planCenter } = ctx;
    const utcOffset = config.site.utcOffsetHours;
    this.center.set(planCenter[0], 0, planCenter[1]);

    const now = new Date(Date.now() + utcOffset * 3600000);
    this.dateStr = now.toISOString().slice(0, 10);
    this.minutes = 9 * 60;

    this.sky.scale.setScalar(10000);
    this.sky.userData.excludeFromAo = true;
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4.2;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.002;
    u.mieDirectionalG.value = 0.65;
    if (u.showSunDisc) u.showSunDisc.value = 0;
    if (u.cloudCoverage) u.cloudCoverage.value = 0;

    // Add soft Reinhard luminance compression to SkyShader so horizon / Mie forward scattering
    // stays a calm pastel sky-blue outside 16th-floor windows instead of glaring white
    u.uSkyScale = { value: 0.48 };
    u.uSkyMaxLum = { value: 0.85 };
    this.sky.material.fragmentShader =
      `uniform float uSkyScale;\nuniform float uSkyMaxLum;\n` +
      this.sky.material.fragmentShader.replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `float skyPeak = max( texColor.r, max( texColor.g, texColor.b ) );
        if ( skyPeak > 0.0001 ) {
          float compressed = ( skyPeak * uSkyScale ) / ( 1.0 + ( skyPeak * uSkyScale ) / max( uSkyMaxLum, 0.05 ) );
          texColor *= compressed / skyPeak;
        }
        gl_FragColor = vec4( texColor, 1.0 );`,
      );
    this.sky.material.needsUpdate = true;
    scene.add(this.sky);
    scene.add(this.hemi);

    this.light.castShadow = true;
    const shadowSize = recommendedShadowMapSize(isMobileGpu());
    this.light.shadow.mapSize.set(shadowSize, shadowSize);
    const cam = this.light.shadow.camera;
    cam.left = -22;
    cam.right = 22;
    cam.top = 22;
    cam.bottom = -22;
    cam.near = 10;
    cam.far = 900;
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.02;
    this.light.target.position.copy(this.center);
    scene.add(this.light, this.light.target);

    // ---- bottom bar controls
    this.el.bar = document.getElementById('sunbar')!;
    this.el.date = document.getElementById('sun-date') as HTMLInputElement;
    this.el.time = document.getElementById('sun-time') as HTMLInputElement;
    this.el.timeLabel = document.getElementById('sun-time-label')!;
    this.el.play = document.getElementById('sun-play') as HTMLButtonElement;
    this.el.more = document.getElementById('sun-more') as HTMLButtonElement | null;
    this.el.readout = document.getElementById('sun-readout')!;
    this.el.date.value = this.dateStr;
    this.el.time.value = String(this.minutes);
    this.el.date.addEventListener('input', () => {
      if (this.el.date.value) this.set(this.el.date.value, this.minutes);
    });
    this.el.time.addEventListener('input', () => this.set(this.dateStr, Number(this.el.time.value)));
    this.el.play.addEventListener('click', () => {
      this.playing = !this.playing;
      this.el.play.textContent = this.playing ? '❚❚' : '▶';
    });
    this.el.more?.addEventListener('click', () => {
      const expanded = this.el.bar.classList.toggle('expanded');
      document.body.classList.toggle('sunbar-expanded', expanded);
      this.el.more?.setAttribute('aria-expanded', String(expanded));
      this.updateMoreLabel();
    });
    document.getElementById('sun-close')?.addEventListener('click', () => {
      this.setDockOpen(false);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-sun-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        const p = b.dataset.sunPreset!;
        const y = this.dateStr.slice(0, 4);
        const map: Record<string, string> = { mar: `${y}-03-20`, jun: `${y}-06-21`, sep: `${y}-09-23`, dec: `${y}-12-21` };
        if (p === 'now') {
          const cur = new Date(Date.now() + utcOffset * 3600000);
          this.set(cur.toISOString().slice(0, 10), cur.getUTCHours() * 60 + cur.getUTCMinutes());
        } else this.set(map[p], this.minutes);
      }),
    );
    ctx.ui.addToggle('sun-toggles', {
      label: 'Real-time 3D shadows',
      value: this.light.castShadow,
      onChange: (v) => {
        this.light.castShadow = v;
      },
    });
    if (config.viewerMode === 'campus') {
      ctx.ui.addButton('sun-actions', {
        label: 'Toggle sun timeline bar',
        variant: 'primary',
        onClick: () => {
          this.toggleDock();
        },
      });
      ctx.ui.addButton('sun-actions', {
        label: 'Play / pause day',
        onClick: () => {
          this.playing = !this.playing;
          this.el.play.textContent = this.playing ? '❚❚' : '▶';
        },
      });
      const presets: [string, string][] = [
        ['Mar 20 (Equinox)', 'mar'],
        ['Jun 21 (Summer)', 'jun'],
        ['Sep 23 (Equinox)', 'sep'],
        ['Dec 21 (Winter)', 'dec'],
      ];
      for (const [label, key] of presets) {
        ctx.ui.addButton('sun-actions', {
          label,
          variant: 'subtle',
          onClick: () => {
            const y = this.dateStr.slice(0, 4);
            const map: Record<string, string> = { mar: `${y}-03-20`, jun: `${y}-06-21`, sep: `${y}-09-23`, dec: `${y}-12-21` };
            this.set(map[key], this.minutes);
          },
        });
      }
    }
    ctx.ui.addSlider('sun-advanced', {
      label: 'Play speed',
      min: 5,
      max: 240,
      step: 5,
      value: this.speed,
      format: (v) => `${v} min/s`,
      onChange: (v) => {
        this.speed = v;
      },
    });
    ctx.bus.on('sun:setTime', ({ minutes }) => this.set(this.dateStr, minutes));
    this.interiorLightsOn = ctx.world.interiorLightsOn === true;
    this.envs = createArchitecturalEnvironments(ctx.renderer);
    ctx.bus.on('view:mode', ({ mode }) => {
      this.viewMode = mode;
      this.refreshEnvironmentAndExposure(false);
    });
    ctx.bus.on('lighting:interior', ({ enabled }) => {
      this.interiorLightsOn = enabled;
      this.refreshEnvironmentAndExposure(false);
    });
    this.set(this.dateStr, this.minutes);
    this.refreshEnvironmentAndExposure(true);
  }

  private dockOpen = false;
  private dockListeners = new Set<(open: boolean) => void>();

  isDockOpen(): boolean {
    return this.dockOpen;
  }

  setDockOpen(open: boolean): boolean {
    this.dockOpen = open;
    this.el.bar?.classList.toggle('hidden', !open);
    document.body.classList.toggle('sunbar-open', open);
    if (!open) {
      this.el.bar?.classList.remove('expanded');
      document.body.classList.remove('sunbar-expanded');
    }
    this.dockListeners.forEach((fn) => fn(open));
    return this.dockOpen;
  }

  toggleDock(): boolean {
    return this.setDockOpen(!this.dockOpen);
  }

  onDockChange(fn: (open: boolean) => void): () => void {
    this.dockListeners.add(fn);
    return () => this.dockListeners.delete(fn);
  }

  /** Set local date and minutes since local midnight. */
  set(dateStr: string, minutes: number): void {
    const utcOffset = this.ctx.config.site.utcOffsetHours;
    this.dateStr = dateStr;
    this.minutes = ((minutes % 1440) + 1440) % 1440;
    const [y, m, d] = dateStr.split('-').map(Number);
    const midnight = localMidnight(new Date(Date.UTC(y, m - 1, d, 12) - utcOffset * 3600000), utcOffset);
    this.date = new Date(midnight + this.minutes * 60000);
    this.el.date.value = dateStr;
    this.el.time.value = String(Math.round(this.minutes));
    this.el.timeLabel.textContent = `${pad(Math.floor(this.minutes / 60))}:${pad(Math.floor(this.minutes % 60))} IST`;
    this.updateMoreLabel();
    this.apply();
  }

  private updateMoreLabel(): void {
    if (!this.el.more) return;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const [, m, d] = this.dateStr.split('-').map(Number);
    const expanded = this.el.bar.classList.contains('expanded');
    this.el.more.textContent = `${months[(m - 1) % 12] ?? ''} ${d} ${expanded ? '▾' : '▴'}`;
  }

  private lastSunVec = new THREE.Vector3(0, 1, 0);
  private lastSunDir: [number, number, number] = [0, 1, 0];
  private lastSunElevation = 40;
  private wideShadow = false;
  private envs: ArchitecturalEnvironments | null = null;
  private viewMode: 'walk' | 'orbit' = 'orbit';
  private interiorLightsOn = false;
  private baseHemiIntensity = 1.0;
  private outdoorExposure = 0.6;
  private currentIndoorBoost = 0;
  private targetIndoorBoost = 0;
  private exposureSettled = true;

  private apply(): void {
    const site = this.ctx.config.site;
    const p = solarPosition(this.date, site.latitude, site.longitude);
    const dir = sunDirectionPlan(p.elevation, p.azimuth, this.ctx.planUpAzimuth);
    const v = new THREE.Vector3(...dir);
    this.lastSunVec.copy(v);
    this.lastSunDir = dir;
    this.lastSunElevation = p.elevation;
    this.updateShadowFrustum(true);
    this.sky.material.uniforms.sunPosition.value.copy(v);
    const day = THREE.MathUtils.smoothstep(p.elevation, -4, 6);
    this.light.intensity = 3.2 * THREE.MathUtils.smoothstep(p.elevation, -0.5, 8);
    this.light.color.setHSL(0.09, 0.6 * (1 - THREE.MathUtils.smoothstep(p.elevation, 0, 25)), 0.92);
    this.baseHemiIntensity = 0.25 + 1.1 * day;
    this.hemi.intensity = this.baseHemiIntensity;
    this.refreshEnvironmentAndExposure(false);
    const t = sunTimes(this.date, site.latitude, site.longitude, site.utcOffsetHours);
    const sunrise = fmtIST(t.sunrise, site.utcOffsetHours);
    const noon = fmtIST(t.solarNoon, site.utcOffsetHours);
    const sunset = fmtIST(t.sunset, site.utcOffsetHours);
    this.el.readout.innerHTML =
      `Sun <b>${p.elevation.toFixed(1)}°</b> high, azimuth <b>${p.azimuth.toFixed(1)}°</b> ` +
      `· sunrise ${sunrise} · solar noon ${noon} (${t.noonElevation.toFixed(1)}°) · sunset ${sunset}`;
    const summarySlot = this.ctx.ui.getSlot('sun-summary');
    summarySlot.innerHTML =
      `<div class="sun-meta-card">` +
      `<div><b>${this.dateStr}</b> · <b>${pad(Math.floor(this.minutes / 60))}:${pad(Math.floor(this.minutes % 60))} IST</b> · alt <b>${p.elevation.toFixed(1)}°</b> · az <b>${p.azimuth.toFixed(0)}°</b></div>` +
      `<div>Sunrise <b>${sunrise}</b> · Noon <b>${noon}</b> · Sunset <b>${sunset}</b></div>` +
      `</div>`;
    this.ctx.bus.emit('sun:changed', { date: this.date, elevation: p.elevation, azimuth: p.azimuth, direction: dir });
  }

  private updateShadowFrustum(force = false): void {
    const isCampusOnly = this.ctx.config.viewerMode === 'campus';
    const effDist = effectivePerspectiveDistance(
      this.ctx.camera.position.distanceTo(this.center),
      this.ctx.camera.fov,
    );
    const wide = isCampusOnly || effDist >= 48;
    if (!force && wide === this.wideShadow) return;
    this.wideShadow = wide;
    const isHighRise = this.ctx.config.building.totalFloors >= 10;
    const yGnd = -unitFflM(this.ctx.config.building);
    const campusBounds = wide && isHighRise ? computeCampusShadowBounds(this.ctx.world.campusBoundary, yGnd + 24) : null;
    const target = campusBounds ? new THREE.Vector3(...campusBounds.target) : this.center;
    const half = wide ? (campusBounds ? campusBounds.half : 48) : 22;
    this.light.target.position.copy(target);
    this.light.position.copy(target).addScaledVector(this.lastSunVec, 420);
    const cam = this.light.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    this.light.shadow.normalBias = wide ? (isHighRise ? 0.15 : 0.04) : 0.02;
    cam.updateProjectionMatrix();
  }

  private refreshEnvironmentAndExposure(snapImmediate: boolean): void {
    const ceilH = ceilingHeightM(this.ctx.config.building);
    const indoors = isCameraIndoors(this.ctx.camera.position, this.ctx.data, ceilH);
    const params = computeLightingEnvironmentParams({
      sunElevationDeg: this.lastSunElevation,
      sunPlanDirection: this.lastSunDir,
      viewMode: this.viewMode,
      isIndoors: indoors,
      interiorLightsOn: this.interiorLightsOn,
    });

    this.outdoorExposure = params.outdoorExposure;
    this.targetIndoorBoost = params.indoorExposureBoost;
    if (snapImmediate) {
      this.currentIndoorBoost = this.targetIndoorBoost;
      this.exposureSettled = true;
    } else {
      this.exposureSettled = Math.abs(this.targetIndoorBoost - this.currentIndoorBoost) <= 0.0015;
    }
    this.ctx.renderer.toneMappingExposure = this.outdoorExposure + this.currentIndoorBoost;
    this.hemi.intensity = this.baseHemiIntensity + params.indoorHemiBoost;

    const skyUniforms = this.sky.material.uniforms;
    if (skyUniforms.uSkyScale) skyUniforms.uSkyScale.value = params.skyScale;
    if (skyUniforms.uSkyMaxLum) skyUniforms.uSkyMaxLum.value = params.skyMaxLum;

    if (this.envs) {
      const nextTex = params.envVariant === 'day' ? this.envs.dayTexture : this.envs.eveningTexture;
      if (this.ctx.scene.environment !== nextTex) {
        this.ctx.scene.environment = nextTex;
      }
      this.ctx.scene.environmentIntensity = params.envIntensity;
      this.ctx.scene.environmentRotation.set(0, params.envRotationY, 0);
    }
  }

  isAnimating(): boolean {
    return this.playing || !this.exposureSettled;
  }

  update(dt: number): void {
    this.updateShadowFrustum(false);
    if (this.playing) this.set(this.dateStr, this.minutes + this.speed * dt);
    this.refreshEnvironmentAndExposure(false);
    if (!this.exposureSettled) {
      const stepped = stepAdaptiveValue(this.currentIndoorBoost, this.targetIndoorBoost, dt);
      this.currentIndoorBoost = stepped.value;
      this.exposureSettled = stepped.settled;
      this.ctx.renderer.toneMappingExposure = this.outdoorExposure + this.currentIndoorBoost;
    }
  }

  dispose(): void {
    if (this.envs) {
      if (
        this.ctx.scene.environment === this.envs.dayTexture ||
        this.ctx.scene.environment === this.envs.eveningTexture
      ) {
        this.ctx.scene.environment = null;
      }
      this.envs.dispose();
      this.envs = null;
    }
  }
}
