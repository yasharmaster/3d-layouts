import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Layer, LayerContext } from '../core/Layer';
import { resolveCircle, pointInPolygon } from '../geometry/collision';
import { EYE_HEIGHT_M, PLAYER_RADIUS_M } from '../config/building';
import { rectCenter } from '../core/types';

const WALK_SPEED = 1.4; // m/s, normal walking pace
const RUN_SPEED = 3.0;

/** Viewpoints: room centres plus hand-placed balcony viewpoints (facing outwards). */
interface Viewpoint {
  name: string;
  x: number;
  z: number;
  /** heading on plan: 0 = plan-up (−z), 90 = plan-right (+x) */
  heading: number;
}

export class WalkLayer implements Layer {
  readonly id = 'walk';
  mode: 'walk' | 'orbit' = 'walk';
  private ctx!: LayerContext;
  private plc!: PointerLockControls;
  private orbit!: OrbitControls;
  private keys = new Set<string>();
  private hud!: HTMLElement;
  private overlay!: HTMLElement;
  viewpoints: Viewpoint[] = [];

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    const { camera, renderer, data, bus } = ctx;
    const dom = renderer.domElement;

    this.plc = new PointerLockControls(camera, dom);
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.maxDistance = 900;

    // viewpoints
    const facing: Record<string, number> = { BALN: 0, BALE: 90, BR1: 90, BR2: 0, MBR: 90, LIV: 90, KIT: 0, DIN: 180, FOY: 90 };
    for (const r of data.rooms) {
      const [x, z] = rectCenter(r);
      this.viewpoints.push({ name: `${r.name}${r.type === 'circulation' ? ` (${r.nominal.join('×')})` : ''}`, x, z, heading: facing[r.id] ?? 90 });
    }
    const baln = data.rooms.find((r) => r.id === 'BALN')!;
    const bale = data.rooms.find((r) => r.id === 'BALE')!;
    this.viewpoints.unshift(
      { name: '★ North balcony – at railing', x: (baln.x0 + baln.x1) / 2, z: baln.z0 + 0.45, heading: 0 },
      { name: '★ East balcony – at railing', x: bale.x1 - 0.45, z: (bale.z0 + bale.z1) / 2, heading: 90 },
    );

    // overlay with instructions
    this.overlay = document.getElementById('start-overlay')!;
    this.hud = document.getElementById('hud-heading')!;
    this.overlay.addEventListener('click', () => {
      if (this.mode === 'walk') this.lockOrDrag();
      else this.overlay.classList.add('hidden');
    });
    document.addEventListener('pointerlockerror', () => this.enableDragLook());
    // drag-to-look fallback (used when the browser refuses pointer lock, e.g. embedded webviews)
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    dom.addEventListener('pointermove', (e) => {
      if (!this.dragLook || this.mode !== 'walk' || (e.buttons & 1) === 0) return;
      euler.setFromQuaternion(camera.quaternion);
      euler.y -= e.movementX * 0.003;
      euler.x = THREE.MathUtils.clamp(euler.x - e.movementY * 0.003, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
      camera.quaternion.setFromEuler(euler);
    });
    this.plc.addEventListener('lock', () => this.overlay.classList.add('hidden'));
    this.plc.addEventListener('unlock', () => {
      if (this.mode === 'walk') this.overlay.classList.remove('hidden');
    });

    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'KeyV') this.setMode(this.mode === 'walk' ? 'orbit' : 'walk');
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    // GUI
    const f = ctx.engine.folder('View & navigation');
    const state = { viewpoint: this.viewpoints[2].name, mode: 'walk' as 'walk' | 'orbit' };
    f.add(state, 'mode', ['walk', 'orbit'])
      .name('Camera (V)')
      .onChange((m: 'walk' | 'orbit') => this.setMode(m))
      .listen();
    f.add(state, 'viewpoint', this.viewpoints.map((v) => v.name))
      .name('Go to')
      .onChange((name: string) => {
        const v = this.viewpoints.find((p) => p.name === name)!;
        this.teleport(v.x, v.z, v.heading);
      });
    f.add({ top: () => this.topView() }, 'top').name('Plan view (from above)');
    this.state = state;

    bus.on('walk:teleport', ({ x, z, headingDeg }) => this.teleport(x, z, headingDeg ?? 90));
    bus.on('orbit:frame', ({ target, position }) => {
      this.setMode('orbit');
      this.orbit.target.set(...target);
      this.ctx.camera.position.set(...position);
      this.orbit.update();
    });

    // start in the foyer, looking into the living room
    const foy = data.rooms.find((r) => r.id === 'FOY')!;
    this.teleport((foy.x0 + foy.x1) / 2, (foy.z0 + foy.z1) / 2, 90);
  }

  private state!: { viewpoint: string; mode: 'walk' | 'orbit' };
  /** true when walking without pointer lock (drag the mouse to look) */
  private dragLook = false;

  private lockOrDrag(): void {
    const dom = this.ctx.renderer.domElement;
    try {
      const p = dom.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => this.enableDragLook());
    } catch {
      this.enableDragLook();
    }
  }

  private enableDragLook(): void {
    this.dragLook = true;
    this.overlay.classList.add('hidden');
  }

  setMode(mode: 'walk' | 'orbit'): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.state.mode = mode;
    const { camera, world, bus } = this.ctx;
    if (mode === 'orbit') {
      this.plc.unlock();
      this.overlay.classList.add('hidden');
      this.orbit.enabled = true;
      world.hideInOrbit.forEach((o) => (o.visible = false));
      this.orbit.target.set(4.9, 0, 7.3);
      camera.position.set(4.9 + 8, 14, 7.3 + 12);
      this.orbit.update();
    } else {
      this.orbit.enabled = false;
      world.hideInOrbit.forEach((o) => (o.visible = true));
      const v = this.viewpoints.find((p) => p.name === this.state.viewpoint) ?? this.viewpoints[2];
      this.teleport(v.x, v.z, v.heading);
      if (!this.dragLook) this.overlay.classList.remove('hidden');
    }
    bus.emit('view:mode', { mode });
  }

  topView(): void {
    this.setMode('orbit');
    this.orbit.target.set(4.93, 0, 7.27);
    this.ctx.camera.position.set(4.93, 22, 7.28);
    this.orbit.update();
  }

  teleport(x: number, z: number, headingDeg: number): void {
    if (this.mode !== 'walk') this.setMode('walk');
    const cam = this.ctx.camera;
    cam.position.set(x, EYE_HEIGHT_M, z);
    // heading 0 → look along −z, 90 → +x
    const h = THREE.MathUtils.degToRad(headingDeg);
    cam.lookAt(x + Math.sin(h), EYE_HEIGHT_M, z - Math.cos(h));
  }

  /** True azimuth (deg from north) the camera is facing. */
  headingAzimuth(): number {
    const d = new THREE.Vector3();
    this.ctx.camera.getWorldDirection(d);
    const planHeading = THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z));
    return (((planHeading + this.ctx.planUpAzimuth) % 360) + 360) % 360;
  }

  update(dt: number): void {
    const { camera, world, data } = this.ctx;
    if (this.mode === 'orbit') {
      this.orbit.update();
    } else if (this.plc.isLocked || this.dragLook) {
      const speed = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED) * dt;
      const fwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
      const right = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      if (fwd || right) {
        const k = fwd && right ? Math.SQRT1_2 : 1;
        const prev = camera.position.clone();
        this.plc.moveForward(fwd * speed * k);
        this.plc.moveRight(right * speed * k);
        let [x, z] = resolveCircle(camera.position.x, camera.position.z, PLAYER_RADIUS_M, world.colliders);
        if (!pointInPolygon(x, z, data.outline)) [x, z] = [prev.x, prev.z];
        camera.position.set(x, EYE_HEIGHT_M, z);
      }
    }
    const az = this.headingAzimuth();
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    this.hud.textContent = `Facing ${az.toFixed(0)}° ${dirs[Math.round(az / 22.5) % 16]}`;
    const needle = document.getElementById('compass-needle');
    if (needle) needle.style.transform = `rotate(${-az}deg)`;
  }
}
