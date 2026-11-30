import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Layer, LayerContext } from '../core/Layer';
import { resolveCircle, pointInPolygon } from '../geometry/collision';
import { rectCenter } from '../core/types';
import { TouchControls, type TouchControlsVisibility } from '../ui/TouchControls';

const WALK_SPEED = 1.4; // m/s, normal walking pace
const RUN_SPEED = 3.0;

/** Viewpoints: room centres plus optional featured viewpoints from LayoutConfig. */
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
  private touch!: TouchControls;
  private keys = new Set<string>();
  private hud!: HTMLElement;
  private overlay!: HTMLElement;
  private mobileModeBtn: HTMLButtonElement | null = null;
  private mobileGotoSel: HTMLSelectElement | null = null;
  viewpoints: Viewpoint[] = [];

  private floorYAt(x: number, z: number): number {
    for (const r of this.ctx.data.rooms) {
      if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) {
        return r.floorOffsetM ?? 0;
      }
    }
    return 0;
  }

  private eyeYAt(x: number, z: number): number {
    return this.floorYAt(x, z) + this.ctx.config.building.eyeHeightM;
  }

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    const { camera, renderer, data, bus, config } = ctx;
    const dom = renderer.domElement;

    this.plc = new PointerLockControls(camera, dom);
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.maxDistance = 900;
    this.orbit.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    // viewpoints from config + rooms
    const facing = config.roomHeadings ?? {};
    for (const r of data.rooms) {
      const [x, z] = rectCenter(r);
      this.viewpoints.push({
        name: `${r.name}${r.type === 'circulation' ? ` (${r.nominal.join('×')})` : ''}`,
        x,
        z,
        heading: facing[r.id] ?? config.startHeadingDeg,
      });
    }
    if (config.featuredViewpoints?.length) {
      this.viewpoints.unshift(...config.featuredViewpoints);
    }

    // overlay with instructions
    this.overlay = document.getElementById('start-overlay')!;
    this.hud = document.getElementById('hud-heading')!;

    // Dual-thumb touch joystick + multi-touch / drag-look camera handler
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.touch = new TouchControls({
      canvas: dom,
      joystickEl: document.getElementById('touch-joystick')!,
      knobEl: document.getElementById('touch-joystick-knob')!,
      onLookDelta: (dx, dy, isTouch) => {
        if (this.mode !== 'walk' || this.interactionLocked) return;
        const sens = isTouch ? 0.0045 : 0.003;
        euler.setFromQuaternion(camera.quaternion);
        euler.y -= dx * sens;
        euler.x = THREE.MathUtils.clamp(euler.x - dy * sens, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
        camera.quaternion.setFromEuler(euler);
      },
    });

    let lastOverlayPointerType = 'mouse';
    this.overlay.addEventListener('pointerdown', (e) => {
      lastOverlayPointerType = e.pointerType;
    });
    this.overlay.addEventListener('click', (e) => {
      if ((e.target as HTMLElement)?.closest('a')) return;
      if (this.mode === 'walk') {
        if (lastOverlayPointerType === 'touch' || this.touch.isTouchDevice()) {
          this.enableDragLook();
        } else {
          this.lockOrDrag();
        }
      } else {
        this.setOverlayVisible(false);
      }
    });
    document.addEventListener('pointerlockerror', () => this.enableDragLook());

    this.plc.addEventListener('lock', () => this.setOverlayVisible(false));
    this.plc.addEventListener('unlock', () => {
      if (this.mode === 'walk' && !this.dragLook) this.setOverlayVisible(true);
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      this.keys.add(e.code);
      if (e.code === 'KeyV') this.setMode(this.mode === 'walk' ? 'orbit' : 'walk');
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    // Starting viewpoint
    const startRoom = data.rooms.find((r) => r.id === config.startRoomId) ?? data.rooms[0];
    const startVp = this.viewpoints.find((v) => v.name.startsWith(startRoom.name)) ?? this.viewpoints[0];

    // GUI
    const f = ctx.engine.folder('View & navigation');
    const state = {
      viewpoint: startVp.name,
      mode: 'walk' as 'walk' | 'orbit',
      touchControls: 'auto' as TouchControlsVisibility,
    };
    f.add(state, 'mode', ['walk', 'orbit'])
      .name('Camera (V)')
      .onChange((m: 'walk' | 'orbit') => this.setMode(m))
      .listen();
    f.add(state, 'viewpoint', this.viewpoints.map((v) => v.name))
      .name('Go to')
      .listen()
      .onChange((name: string) => {
        const v = this.viewpoints.find((p) => p.name === name);
        if (v) this.jumpToViewpoint(v);
      });
    f.add({ top: () => this.topView() }, 'top').name('Plan view (from above)');
    f.add(state, 'touchControls', ['auto', 'show', 'hide'])
      .name('On-screen controls')
      .onChange((m: TouchControlsVisibility) => {
        this.touch.setVisibilityMode(m);
        if (m === 'show' && this.mode === 'walk') this.enableDragLook();
      });
    this.state = state;

    // Mobile quick-action bar
    this.initMobileBar();

    bus.on('walk:teleport', ({ x, z, headingDeg }) => this.teleport(x, z, headingDeg ?? config.startHeadingDeg));
    bus.on('orbit:frame', ({ target, position }) => {
      this.setMode('orbit');
      this.orbit.target.set(...target);
      this.ctx.camera.position.set(...position);
      this.orbit.update();
    });
    bus.on('interaction:lock', ({ locked }) => {
      this.interactionLocked = locked;
      this.orbit.enabled = this.mode === 'orbit' && !locked;
      if (locked) this.touch.resetInput();
    });

    if (this.mobileGotoSel) this.mobileGotoSel.value = startVp.name;
    this.teleport((startRoom.x0 + startRoom.x1) / 2, (startRoom.z0 + startRoom.z1) / 2, config.startHeadingDeg);
  }

  private initMobileBar(): void {
    this.mobileModeBtn = document.getElementById('mobile-mode') as HTMLButtonElement | null;
    this.mobileGotoSel = document.getElementById('mobile-goto') as HTMLSelectElement | null;
    const planBtn = document.getElementById('mobile-plan') as HTMLButtonElement | null;
    const campusBtn = document.getElementById('mobile-campus') as HTMLButtonElement | null;

    if (this.mobileGotoSel) {
      this.mobileGotoSel.innerHTML = '';
      for (const v of this.viewpoints) {
        const opt = document.createElement('option');
        opt.value = v.name;
        opt.textContent = v.name;
        this.mobileGotoSel.appendChild(opt);
      }
      this.mobileGotoSel.addEventListener('change', () => {
        const v = this.viewpoints.find((p) => p.name === this.mobileGotoSel!.value);
        if (v) this.jumpToViewpoint(v);
      });
    }

    this.mobileModeBtn?.addEventListener('click', () => {
      this.setMode(this.mode === 'walk' ? 'orbit' : 'walk');
    });
    planBtn?.addEventListener('click', () => this.topView());
    if (campusBtn) {
      if (this.ctx.config.hasSite === false) {
        campusBtn.classList.add('hidden');
      } else {
        campusBtn.addEventListener('click', () => this.ctx.bus.emit('view:campus', {}));
      }
    }
    this.syncMobileBar();
  }

  private syncMobileBar(): void {
    if (this.mobileModeBtn) {
      this.mobileModeBtn.textContent = this.mode === 'walk' ? '⇄ Orbit' : '⇄ Walk';
      this.mobileModeBtn.classList.toggle('is-orbit', this.mode === 'orbit');
    }
    if (this.mobileGotoSel && this.state) {
      this.mobileGotoSel.value = this.state.viewpoint;
    }
  }

  private jumpToViewpoint(v: Viewpoint): void {
    this.state.viewpoint = v.name;
    if (this.mobileGotoSel) this.mobileGotoSel.value = v.name;
    this.teleport(v.x, v.z, v.heading);
    if (this.touch.isTouchDevice() || this.touch.getVisibilityMode() === 'show') {
      this.enableDragLook();
    }
  }

  private state!: { viewpoint: string; mode: 'walk' | 'orbit'; touchControls: TouchControlsVisibility };
  /** true when walking without pointer lock (drag the mouse or touch to look) */
  private dragLook = false;
  /** true while another layer (e.g. InteriorsLayer drag) temporarily owns pointer drag */
  private interactionLocked = false;

  private setOverlayVisible(visible: boolean): void {
    this.overlay.classList.toggle('hidden', !visible);
    this.touch.setOverlayVisible(visible);
  }

  private lockOrDrag(): void {
    const dom = this.ctx.renderer.domElement;
    if (typeof dom.requestPointerLock !== 'function') {
      this.enableDragLook();
      return;
    }
    try {
      const p = dom.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => this.enableDragLook());
    } catch {
      this.enableDragLook();
    }
  }

  private enableDragLook(): void {
    this.dragLook = true;
    this.touch.setAllowMouseLook(true);
    this.setOverlayVisible(false);
  }

  setMode(mode: 'walk' | 'orbit'): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.state.mode = mode;
    this.touch.setWalkMode(mode);
    const { camera, world, bus, planCenter } = this.ctx;
    if (mode === 'orbit') {
      this.plc.unlock();
      this.setOverlayVisible(false);
      this.orbit.enabled = true;
      world.hideInOrbit.forEach((o) => (o.visible = false));
      this.orbit.target.set(planCenter[0], 0, planCenter[1]);
      camera.position.set(planCenter[0] + 8, 14, planCenter[1] + 12);
      this.orbit.update();
    } else {
      this.orbit.enabled = false;
      world.hideInOrbit.forEach((o) => (o.visible = true));
      const v = this.viewpoints.find((p) => p.name === this.state.viewpoint) ?? this.viewpoints[0];
      this.teleport(v.x, v.z, v.heading);
      if (this.touch.isTouchDevice() || this.touch.getVisibilityMode() === 'show') {
        this.enableDragLook();
      } else if (!this.dragLook) {
        this.setOverlayVisible(true);
      }
    }
    this.syncMobileBar();
    bus.emit('view:mode', { mode });
  }

  topView(): void {
    const [cx, cz] = this.ctx.planCenter;
    this.setMode('orbit');
    this.orbit.target.set(cx, 0, cz);
    this.ctx.camera.position.set(cx, 22, cz + 0.01);
    this.orbit.update();
  }

  teleport(x: number, z: number, headingDeg: number): void {
    if (this.mode !== 'walk') this.setMode('walk');
    const cam = this.ctx.camera;
    const eyeY = this.eyeYAt(x, z);
    cam.position.set(x, eyeY, z);
    // heading 0 → look along −z, 90 → +x
    const h = THREE.MathUtils.degToRad(headingDeg);
    cam.lookAt(x + Math.sin(h), eyeY, z - Math.cos(h));
  }

  /** True azimuth (deg from north) the camera is facing. */
  headingAzimuth(): number {
    const d = new THREE.Vector3();
    this.ctx.camera.getWorldDirection(d);
    const planHeading = THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z));
    return (((planHeading + this.ctx.planUpAzimuth) % 360) + 360) % 360;
  }

  /** Export current walk or orbit camera pose for URL sharing. */
  getCameraPose(): {
    mode: 'walk' | 'orbit';
    x: number;
    z: number;
    h: number;
    p: number;
    cam: [number, number, number];
    target: [number, number, number];
  } {
    const cam = this.ctx.camera;
    const d = new THREE.Vector3();
    cam.getWorldDirection(d);
    const h = (((THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z)) % 360) + 360) % 360);
    const p = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)));
    const t = this.orbit.target;
    return {
      mode: this.mode,
      x: cam.position.x,
      z: cam.position.z,
      h,
      p,
      cam: [cam.position.x, cam.position.y, cam.position.z],
      target: [t.x, t.y, t.z],
    };
  }

  /** Restore a shared walk or orbit pose and dismiss the start overlay immediately. */
  applySharedPose(pose: {
    mode: 'walk' | 'orbit';
    x?: number;
    z?: number;
    h?: number;
    p?: number;
    cam?: [number, number, number];
    target?: [number, number, number];
  }): void {
    if (pose.mode === 'orbit') {
      this.setMode('orbit');
      if (pose.target) this.orbit.target.set(...pose.target);
      if (pose.cam) this.ctx.camera.position.set(...pose.cam);
      this.orbit.update();
      this.setOverlayVisible(false);
    } else {
      const cam = this.ctx.camera;
      if (this.mode !== 'walk') this.setMode('walk');
      const x = pose.x ?? cam.position.x;
      const z = pose.z ?? cam.position.z;
      const h = THREE.MathUtils.degToRad(pose.h ?? this.ctx.config.startHeadingDeg);
      const p = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pose.p ?? 0, -85, 85));
      cam.position.set(x, this.eyeYAt(x, z), z);
      const euler = new THREE.Euler(p, -h, 0, 'YXZ');
      cam.quaternion.setFromEuler(euler);
      this.enableDragLook();
    }
  }

  update(dt: number): void {
    const { camera, world, data, config } = this.ctx;
    if (this.mode === 'orbit') {
      this.orbit.update();
    } else if (this.plc.isLocked || this.dragLook || this.touch.isMoveActive()) {
      const kFwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
      const kRight = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      const kScale = kFwd && kRight ? Math.SQRT1_2 : 1;
      const kSprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

      const joy = this.touch.getMoveInput();
      let fwd = kFwd * kScale + joy.forward;
      let right = kRight * kScale + joy.right;
      const len = Math.hypot(fwd, right);
      if (len > 1) {
        fwd /= len;
        right /= len;
      }

      if (len > 0) {
        const sprint = kSprint || joy.sprint;
        const speed = (sprint ? RUN_SPEED : WALK_SPEED) * dt;
        const prev = camera.position.clone();
        this.plc.moveForward(fwd * speed);
        this.plc.moveRight(right * speed);
        let [x, z] = resolveCircle(camera.position.x, camera.position.z, config.building.playerRadiusM, world.colliders);
        if (!pointInPolygon(x, z, data.outline)) [x, z] = [prev.x, prev.z];
        const targetEyeY = this.eyeYAt(x, z);
        const smoothY = THREE.MathUtils.lerp(prev.y, targetEyeY, Math.min(1, dt * 12));
        camera.position.set(x, smoothY, z);
      }
    }
    const az = this.headingAzimuth();
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    this.hud.textContent = `Facing ${az.toFixed(0)}° ${dirs[Math.round(az / 22.5) % 16]}`;
    const needle = document.getElementById('compass-needle');
    if (needle) needle.style.transform = `rotate(${-az}deg)`;
  }
}
