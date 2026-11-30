import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { Layer, LayerContext } from '../core/Layer';
import { SITE } from '../config/building';
import { localMidnight, solarPosition, sunDirectionPlan, sunTimes } from '../sun/solarPosition';
import { isMobileGpu, recommendedShadowMapSize } from '../ui/device';

const CENTER = new THREE.Vector3(4.93, 0, 7.27); // centre of the flat on plan
const pad = (n: number) => String(n).padStart(2, '0');

/** Formats a UTC instant as IST hh:mm. */
export function fmtIST(d: Date | null): string {
  if (!d) return '—';
  const t = new Date(d.getTime() + SITE.utcOffsetHours * 3600000);
  return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

/** Physically-positioned sun (NOAA algorithm), sky dome, shadows, date/time controls. */
export class SunLayer implements Layer {
  readonly id = 'sun';
  readonly light = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xdfeaff, 0xd2cabd, 0.6); // ground colour ≈ light floor bounce
  private sky = new Sky();
  private ctx!: LayerContext;
  /** local calendar date (IST) as YYYY-MM-DD and minutes since local midnight */
  dateStr: string;
  minutes: number;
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

  constructor() {
    const now = new Date(Date.now() + SITE.utcOffsetHours * 3600000);
    this.dateStr = now.toISOString().slice(0, 10);
    this.minutes = 9 * 60; // default 09:00 IST
  }

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    const { scene } = ctx;
    this.sky.scale.setScalar(10000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 6;
    u.rayleigh.value = 1.5;
    u.mieCoefficient.value = 0.005;
    u.mieDirectionalG.value = 0.8;
    scene.add(this.sky);
    scene.add(this.hemi);

    this.light.castShadow = true;
    const shadowSize = recommendedShadowMapSize(isMobileGpu());
    this.light.shadow.mapSize.set(shadowSize, shadowSize);
    const cam = this.light.shadow.camera;
    cam.left = -18;
    cam.right = 18;
    cam.top = 18;
    cam.bottom = -18;
    cam.near = 10;
    cam.far = 900;
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.02;
    this.light.target.position.copy(CENTER);
    scene.add(this.light, this.light.target);

    // ---- bottom bar controls (index.html)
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
    document.querySelectorAll<HTMLButtonElement>('[data-sun-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        const p = b.dataset.sunPreset!;
        const y = this.dateStr.slice(0, 4);
        const map: Record<string, string> = { mar: `${y}-03-20`, jun: `${y}-06-21`, sep: `${y}-09-23`, dec: `${y}-12-21` };
        if (p === 'now') {
          const now = new Date(Date.now() + SITE.utcOffsetHours * 3600000);
          this.set(now.toISOString().slice(0, 10), now.getUTCHours() * 60 + now.getUTCMinutes());
        } else this.set(map[p], this.minutes);
      }),
    );
    const f = ctx.engine.folder('Sun');
    f.add(this, 'speed', 5, 240, 5).name('Play speed (min/s)');
    f.add(this.light, 'castShadow').name('Shadows');
    ctx.bus.on('sun:setTime', ({ minutes }) => this.set(this.dateStr, minutes));
    this.set(this.dateStr, this.minutes);
  }

  /** Set local (IST) date and minutes since local midnight. */
  set(dateStr: string, minutes: number): void {
    this.dateStr = dateStr;
    this.minutes = ((minutes % 1440) + 1440) % 1440;
    const [y, m, d] = dateStr.split('-').map(Number);
    const midnight = localMidnight(new Date(Date.UTC(y, m - 1, d, 12) - SITE.utcOffsetHours * 3600000), SITE.utcOffsetHours);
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
  private wideShadow = false;

  private apply(): void {
    const p = solarPosition(this.date, SITE.latitude, SITE.longitude);
    const dir = sunDirectionPlan(p.elevation, p.azimuth, this.ctx.planUpAzimuth);
    const v = new THREE.Vector3(...dir);
    this.lastSunVec.copy(v);
    this.updateShadowFrustum(true);
    this.sky.material.uniforms.sunPosition.value.copy(v);
    const day = THREE.MathUtils.smoothstep(p.elevation, -4, 6);
    this.light.intensity = 3.2 * THREE.MathUtils.smoothstep(p.elevation, -0.5, 8);
    this.light.color.setHSL(0.09, 0.6 * (1 - THREE.MathUtils.smoothstep(p.elevation, 0, 25)), 0.92);
    this.hemi.intensity = 0.25 + 1.1 * day; // stands in for sky + interior bounce light
    this.ctx.renderer.toneMappingExposure = 0.25 + 0.35 * day;
    const t = sunTimes(this.date, SITE.latitude, SITE.longitude, SITE.utcOffsetHours);
    this.el.readout.innerHTML =
      `Sun <b>${p.elevation.toFixed(1)}°</b> high, azimuth <b>${p.azimuth.toFixed(1)}°</b> ` +
      `· sunrise ${fmtIST(t.sunrise)} · solar noon ${fmtIST(t.solarNoon)} (${t.noonElevation.toFixed(1)}°) · sunset ${fmtIST(t.sunset)}`;
    this.ctx.bus.emit('sun:changed', { date: this.date, elevation: p.elevation, azimuth: p.azimuth, direction: dir });
  }

  private updateShadowFrustum(force = false): void {
    const wide = this.ctx.camera.position.distanceTo(CENTER) >= 48;
    if (!force && wide === this.wideShadow) return;
    this.wideShadow = wide;
    const target = wide ? new THREE.Vector3(-55, -24, -20) : CENTER;
    const half = wide ? 220 : 18;
    this.light.target.position.copy(target);
    this.light.position.copy(target).addScaledVector(this.lastSunVec, 380);
    const cam = this.light.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    this.light.shadow.normalBias = wide ? 0.15 : 0.02;
    cam.updateProjectionMatrix();
  }

  update(dt: number): void {
    this.updateShadowFrustum(false);
    if (this.playing) this.set(this.dateStr, this.minutes + this.speed * dt);
  }
}
