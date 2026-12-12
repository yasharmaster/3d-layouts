import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Layer, LayerContext } from '../core/Layer';
import { groundFloorYAt, stepWalkPosition } from '../geometry/walkElevation';
import { rectCenter } from '../core/types';
import { TouchControls, type TouchControlsVisibility } from '../ui/TouchControls';
import {
  computeWalkHint,
  isWithinEscLockCooldown,
  shouldRequestPointerLockOnCanvasClick,
  type CanvasPointerDown,
} from '../ui/walkLookState';
import {
  clampOrbitDistance,
  computeCompassSnap,
  computeDefaultOrbitFrame,
  computeTopViewFrame,
} from '../ui/viewControlsMath';
import { ViewControlsRail } from '../ui/ViewControlsRail';
import { formatRoomDims, type UnitSystem } from '../ui/units';
import type { SunLayer } from './SunLayer';

const WALK_SPEED = 1.4; // m/s, normal walking pace
const RUN_SPEED = 3.0;

/** Viewpoints: room centres plus optional featured viewpoints from LayoutConfig. */
export interface Viewpoint {
  name: string;
  x: number;
  z: number;
  /** Optional floor elevation above unit FFL (m), e.g. floorToFloorM for terrace viewpoints. */
  y?: number;
  /** heading on plan: 0 = plan-up (−z), 90 = plan-right (+x) */
  heading: number;
  /** Optional nominal [w, d] in metres for circulation viewpoints whose display label adapts to Imperial/Metric. */
  circulationDimsM?: [number, number];
  /** Base room name when circulationDimsM is present. */
  baseRoomName?: string;
}

export class WalkLayer implements Layer {
  readonly id = 'walk';
  mode: 'walk' | 'orbit' = 'orbit';
  private ctx!: LayerContext;
  private plc!: PointerLockControls;
  private orbit!: OrbitControls;
  private touch!: TouchControls;
  private rail!: ViewControlsRail;
  private keys = new Set<string>();
  private walkHintEl: HTMLElement | null = null;
  private vpButtons = new Map<string, HTMLButtonElement>();
  /** Current walkable foot elevation above unit FFL (m): porch, indoor, stair, or terrace. */
  private footY = 0;
  private startVp!: Viewpoint;
  private isTopView = false;
  private isCampusView = false;
  private orbitHintDismissed = false;
  viewpoints: Viewpoint[] = [];

  private floorYAt(x: number, z: number): number {
    return groundFloorYAt(x, z, this.ctx.data);
  }

  private eyeYForFoot(footY: number): number {
    return footY + this.ctx.config.building.eyeHeightM;
  }

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    const { camera, renderer, data, bus, config } = ctx;
    const dom = renderer.domElement;

    this.plc = new PointerLockControls(camera, dom);
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enabled = true;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.maxDistance = 900;
    this.orbit.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    // viewpoints from config + rooms
    const defaultHeading = config.startHeadingDeg ?? 0;
    const facing = config.roomHeadings ?? {};
    for (const r of data.rooms) {
      const [x, z] = rectCenter(r);
      this.viewpoints.push({
        name: `${r.name}${r.type === 'circulation' ? ` (${r.nominal.join('×')})` : ''}`,
        baseRoomName: r.name,
        circulationDimsM: r.type === 'circulation' ? r.nominal : undefined,
        x,
        z,
        heading: facing[r.id] ?? defaultHeading,
      });
    }
    if (config.featuredViewpoints?.length) {
      this.viewpoints.unshift(...config.featuredViewpoints);
    }

    this.walkHintEl = document.getElementById('walk-hint');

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
      onTouchDetected: () => {
        this.lastInteractionWasTouch = true;
        this.syncWalkHint();
      },
    });
    this.touch.setAllowMouseLook(true);
    this.touch.setOverlayVisible(false);
    this.touch.setWalkMode('orbit');
    this.lastInteractionWasTouch = this.touch.isTouchDevice();

    // Dismiss initial orbit onboarding hint once the user interacts with the 3D scene
    this.orbit.addEventListener('start', () => {
      if (!this.orbitHintDismissed) {
        this.orbitHintDismissed = true;
        this.syncWalkHint();
      }
      if (this.isTopView) {
        this.isTopView = false;
        this.syncModeUi();
      }
    });

    // Click on the 3D canvas while unlocked in desktop Walk mode re-acquires Pointer Lock;
    // dragging (> 6 px) glides via TouchControls without locking the pointer.
    dom.addEventListener('pointerdown', (e) => {
      this.blurFocusedControl();
      this.lastInteractionWasTouch = e.pointerType === 'touch';
      if (e.pointerType !== 'touch' && e.button === 0 && this.mode === 'walk' && document.pointerLockElement !== dom) {
        this.canvasDown = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, pointerType: e.pointerType };
      } else {
        this.canvasDown = null;
      }
      this.syncWalkHint();
    });
    dom.addEventListener('pointercancel', () => {
      this.canvasDown = null;
    });
    dom.addEventListener('click', (e) => {
      const down = this.canvasDown;
      this.canvasDown = null;
      if (
        shouldRequestPointerLockOnCanvasClick({
          mode: this.mode,
          hasDismissedIntro: this.hasDismissedIntro,
          isPointerLocked: this.plc.isLocked,
          interactionLocked: this.interactionLocked,
          pointerLockSupported: this.pointerLockSupported(),
          down,
          upX: e.clientX,
          upY: e.clientY,
          suppressors: this.pointerLockSuppressors,
        })
      ) {
        this.requestPointerLockSafe();
      }
    });

    document.addEventListener('pointerlockerror', () => this.handlePointerLockRejected());

    this.plc.addEventListener('lock', () => {
      this.setHelpOpen(false);
      this.blurFocusedControl();
      this.clearCooldownNotice();
      document.body.classList.add('pointer-locked');
      this.syncWalkHint();
    });
    this.plc.addEventListener('unlock', () => {
      this.lastUnlockAtMs = performance.now();
      document.body.classList.remove('pointer-locked');
      this.syncWalkHint();
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      this.keys.add(e.code);
      if (e.code === 'KeyV') this.setMode(this.mode === 'walk' ? 'orbit' : 'walk');
      if (e.key === '?') this.toggleHelp();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.canvasDown = null;
    });

    // Starting viewpoint (used when stepping inside)
    const startRoom = data.rooms.find((r) => r.id === config.startRoomId) ?? data.rooms[0];
    this.startVp = this.viewpoints.find((v) => v.name.startsWith(startRoom.name)) ?? this.viewpoints[0];

    // View Controls Rail
    const sun = ctx.engine.get<SunLayer>('sun');
    const hasSiteOverview = config.hasSite !== false && config.siteMode !== 'context-only';
    this.rail = new ViewControlsRail(
      {
        onToggleSunDock: () => sun?.toggleDock() ?? false,
        onSnapNorth: () => this.snapNorth(),
        onZoomIn: () => this.zoomBy(0.78),
        onZoomOut: () => this.zoomBy(1 / 0.78),
        onResetView: () => this.resetView(),
        onToggleHelp: () => this.toggleHelp(),
        onStepToggle: () => {
          if (this.mode === 'orbit') this.stepInside();
          else this.exitToCutaway();
        },
        onTopView: () => this.topView(),
        onSiteOverview: () => {
          this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
          ctx.bus.emit('view:campus', {});
        },
      },
      { hasSite: hasSiteOverview },
    );

    if (sun) {
      this.rail.setSunMinutes(sun.minutes);
      this.rail.setSunDockOpen(sun.isDockOpen());
      sun.onDockChange((open) => this.rail.setSunDockOpen(open));
      bus.on('sun:changed', () => this.rail.setSunMinutes(sun.minutes));
    }

    // Inspector Drawer header actions & Explore tab viewpoints
    ctx.ui.setPrimaryActions({
      onStepToggle: () => {
        if (this.mode === 'orbit') this.stepInside();
        else this.exitToCutaway();
      },
      onTopView: () => this.topView(),
      onSiteOverview: () => {
        this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
        ctx.bus.emit('view:campus', {});
      },
    });

    this.state = {
      viewpoint: this.startVp.name,
      mode: 'orbit',
      touchControls: 'auto',
    };
    this.buildViewpointList();
    bus.on('units:changed', ({ units }) => this.refreshViewpointLabels(units));

    ctx.ui.addSelect('explore-extra', {
      label: 'On-screen joystick',
      options: [
        { label: 'Auto (touch)', value: 'auto' },
        { label: 'Always show', value: 'show' },
        { label: 'Always hide', value: 'hide' },
      ],
      value: this.state.touchControls,
      onChange: (v) => {
        const m = v as TouchControlsVisibility;
        this.state.touchControls = m;
        this.touch.setVisibilityMode(m);
        this.syncWalkHint();
      },
    });

    bus.on('walk:teleport', ({ x, z, headingDeg }) => this.teleport(x, z, headingDeg ?? defaultHeading));
    bus.on('orbit:frame', ({ target, position }) => {
      this.isTopView = false;
      this.setMode('orbit');
      this.isCampusView = true;
      this.orbit.target.set(...target);
      this.ctx.camera.position.set(...position);
      this.orbit.update();
      this.syncModeUi();
    });
    bus.on('interaction:lock', ({ locked }) => {
      this.interactionLocked = locked;
      this.orbit.enabled = this.mode === 'orbit' && !locked;
      if (locked) this.touch.resetInput();
    });
    bus.on('interaction:suppressPointerLock', ({ source, suppressed }) => {
      if (suppressed) {
        this.pointerLockSuppressors.add(source);
      } else {
        this.pointerLockSuppressors.delete(source);
      }
      this.syncWalkHint();
    });

    // Start in default Orbit view (Campus overview if configured, otherwise 3D apartment cutaway)
    this.applyDefaultOrbitCutaway();
    if (config.defaultOrbitView === 'campus' && hasSiteOverview) {
      bus.emit('view:campus', {});
    }
    bus.emit('view:mode', { mode: 'orbit' });
    this.syncModeUi();
    this.syncWalkHint();
  }

  private syncModeUi(): void {
    this.rail.syncMode(this.mode, this.isTopView, this.isCampusView);
    this.ctx.ui.syncMode(this.mode, this.isTopView, this.isCampusView);
  }

  private applyDefaultOrbitCutaway(): void {
    const frame = computeDefaultOrbitFrame(this.ctx.data.outline);
    this.ctx.world.hideInOrbit.forEach((o) => (o.visible = false));
    this.orbit.enabled = true;
    this.orbit.target.set(...frame.target);
    this.ctx.camera.position.set(...frame.position);
    this.orbit.update();
    this.isTopView = false;
    this.isCampusView = false;
  }

  private formatViewpointLabel(v: Viewpoint, units: UnitSystem): string {
    if (v.circulationDimsM && v.baseRoomName) {
      return `${v.baseRoomName} (${formatRoomDims(v.circulationDimsM[0], v.circulationDimsM[1], units)})`;
    }
    return v.name;
  }

  private refreshViewpointLabels(units: UnitSystem): void {
    for (const v of this.viewpoints) {
      if (!v.circulationDimsM) continue;
      const btn = this.vpButtons.get(v.name);
      const labelSpan = btn?.querySelector('span');
      if (labelSpan) labelSpan.textContent = this.formatViewpointLabel(v, units);
    }
  }

  private buildViewpointList(): void {
    const slot = this.ctx.ui.getSlot('explore-viewpoints');
    slot.innerHTML = '';
    this.vpButtons.clear();
    for (const v of this.viewpoints) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `vp-item${v.name.startsWith('★') ? ' is-featured' : ''}`;
      const label = this.formatViewpointLabel(v, this.ctx.units);
      btn.innerHTML = `<span>${label.replace(/</g, '&lt;')}</span><span class="vp-arrow" aria-hidden="true">→</span>`;
      btn.addEventListener('click', () => this.jumpToViewpoint(v));
      slot.appendChild(btn);
      this.vpButtons.set(v.name, btn);
    }
    this.syncActiveViewpointButton();
  }

  private syncActiveViewpointButton(): void {
    for (const [name, btn] of this.vpButtons) {
      btn.classList.toggle('is-active', this.mode === 'walk' && name === this.state.viewpoint);
    }
  }

  jumpToViewpoint(v: Viewpoint): void {
    this.state.viewpoint = v.name;
    this.orbitHintDismissed = true;
    this.teleport(v.x, v.z, v.heading, v.y);
    this.ctx.ui.collapseAfterNavigation('walk', this.lastInteractionWasTouch);
    this.syncActiveViewpointButton();
    this.syncWalkHint();
  }

  /** Step directly into Walk mode from 3D Orbit cutaway at the active/starting viewpoint. */
  stepInside(): void {
    this.orbitHintDismissed = true;
    this.setMode('walk');
    this.ctx.ui.collapseAfterNavigation('walk', this.lastInteractionWasTouch);
  }

  /** Return from Walk mode back to the default 3D apartment cutaway view. */
  exitToCutaway(): void {
    this.setMode('orbit');
    this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
  }

  /** Zoom the Orbit camera smoothly by a multiplicative distance factor (<1 zooms in, >1 zooms out). */
  zoomBy(factor: number): void {
    if (this.mode !== 'orbit') return;
    const cam = this.ctx.camera;
    const offset = cam.position.clone().sub(this.orbit.target);
    const nextDist = clampOrbitDistance(offset.length(), factor);
    if (offset.lengthSq() < 1e-6) offset.set(0, 1, 0.01);
    offset.setLength(nextDist);
    cam.position.copy(this.orbit.target).add(offset);
    this.orbit.update();
  }

  /** Snap heading cleanly to True North (or toggle back to Plan-Up when already aligned North). */
  snapNorth(): 'True North' | 'Plan-Up' {
    const { targetPlanHeadingDeg, label } = computeCompassSnap(this.headingAzimuth(), this.ctx.planUpAzimuth);
    const rad = THREE.MathUtils.degToRad(targetPlanHeadingDeg);
    const cam = this.ctx.camera;
    if (this.mode === 'walk') {
      const euler = new THREE.Euler(0, 0, 0, 'YXZ');
      euler.setFromQuaternion(cam.quaternion);
      euler.y = -rad;
      cam.quaternion.setFromEuler(euler);
    } else {
      const offset = cam.position.clone().sub(this.orbit.target);
      const horiz = Math.max(0.05, Math.hypot(offset.x, offset.z));
      // Looking towards heading `rad` (sin(rad), -cos(rad)) means camera sits opposite from target
      cam.position.set(
        this.orbit.target.x - Math.sin(rad) * horiz,
        this.orbit.target.y + offset.y,
        this.orbit.target.z + Math.cos(rad) * horiz,
      );
      this.orbit.update();
    }
    return label;
  }

  /** Reset camera to default view (Campus overview if configured, else 3D cutaway) or starting room (Walk). */
  resetView(): void {
    if (this.mode === 'orbit') {
      const hasSiteOverview = this.ctx.config.hasSite !== false && this.ctx.config.siteMode !== 'context-only';
      if (this.ctx.config.defaultOrbitView === 'campus' && hasSiteOverview) {
        this.ctx.bus.emit('view:campus', {});
      } else {
        this.applyDefaultOrbitCutaway();
        this.syncModeUi();
      }
    } else {
      this.jumpToViewpoint(this.startVp);
    }
  }

  toggleHelp(): boolean {
    return this.setHelpOpen(!this.helpOpen);
  }

  setHelpOpen(open: boolean): boolean {
    this.helpOpen = open;
    if (open && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    if (open) this.pointerLockSuppressors.add('help-popover');
    else this.pointerLockSuppressors.delete('help-popover');
    this.rail?.setHelpOpen(open);
    this.syncWalkHint();
    return this.helpOpen;
  }

  private state!: { viewpoint: string; mode: 'walk' | 'orbit'; touchControls: TouchControlsVisibility };
  /** True immediately on load since startup is non-blocking. */
  private hasDismissedIntro = true;
  private helpOpen = false;
  private lastUnlockAtMs: number | null = null;
  private inCooldownNotice = false;
  private cooldownTimer: number | null = null;
  private lastInteractionWasTouch = false;
  private canvasDown: CanvasPointerDown | null = null;
  private pointerLockSuppressors = new Set<string>();
  /** true while another layer (e.g. InteriorsLayer drag) temporarily owns pointer drag */
  private interactionLocked = false;

  private pointerLockSupported(): boolean {
    return typeof this.ctx.renderer.domElement.requestPointerLock === 'function';
  }

  private blurFocusedControl(): void {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) return;
    if (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA' || active.tagName === 'BUTTON') {
      active.blur();
    }
  }

  private clearCooldownNotice(): void {
    this.inCooldownNotice = false;
    if (this.cooldownTimer !== null) {
      window.clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }
  }

  private handlePointerLockRejected(): void {
    if (isWithinEscLockCooldown(this.lastUnlockAtMs, performance.now())) {
      this.inCooldownNotice = true;
      if (this.cooldownTimer !== null) window.clearTimeout(this.cooldownTimer);
      this.cooldownTimer = window.setTimeout(() => {
        this.inCooldownNotice = false;
        this.cooldownTimer = null;
        this.syncWalkHint();
      }, 1600);
    }
    this.syncWalkHint();
  }

  private syncWalkHint(): void {
    if (!this.walkHintEl) return;
    if (this.mode === 'orbit') {
      if (this.orbitHintDismissed || this.helpOpen) {
        this.walkHintEl.classList.add('hidden');
        this.walkHintEl.classList.remove('is-cooldown');
        return;
      }
      this.walkHintEl.textContent = this.lastInteractionWasTouch
        ? 'Drag to orbit · pinch to zoom · tap Step inside to walk'
        : 'Drag to orbit · scroll to zoom · click Step inside to walk · ? for help';
      this.walkHintEl.classList.remove('is-cooldown', 'hidden');
      return;
    }

    const kind = computeWalkHint({
      mode: this.mode,
      hasDismissedIntro: this.hasDismissedIntro && !this.helpOpen,
      isPointerLocked: this.plc.isLocked,
      pointerLockSupported: this.pointerLockSupported(),
      isTouchInteraction: this.lastInteractionWasTouch,
      suppressors: this.pointerLockSuppressors,
      inCooldownNotice: this.inCooldownNotice,
    });
    if (kind === 'hidden') {
      this.walkHintEl.classList.add('hidden');
      this.walkHintEl.classList.remove('is-cooldown');
      return;
    }
    this.walkHintEl.textContent =
      kind === 'cooldown'
        ? 'Browser pause after Esc — click scene again in a moment to lock mouse'
        : 'Click scene for mouse-look · Drag to glance · WASD to walk';
    this.walkHintEl.classList.toggle('is-cooldown', kind === 'cooldown');
    this.walkHintEl.classList.remove('hidden');
  }

  private requestPointerLockSafe(): void {
    const dom = this.ctx.renderer.domElement;
    if (typeof dom.requestPointerLock !== 'function') return;
    try {
      const p = dom.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => this.handlePointerLockRejected());
    } catch {
      this.handlePointerLockRejected();
    }
  }

  setMode(mode: 'walk' | 'orbit'): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.state.mode = mode;
    this.touch.setWalkMode(mode);
    const { bus } = this.ctx;
    if (mode === 'orbit') {
      this.plc.unlock();
      document.body.classList.remove('pointer-locked');
      this.applyDefaultOrbitCutaway();
    } else {
      this.isTopView = false;
      this.isCampusView = false;
      this.orbit.enabled = false;
      this.ctx.world.hideInOrbit.forEach((o) => (o.visible = true));
      const v = this.viewpoints.find((p) => p.name === this.state.viewpoint) ?? this.startVp;
      this.teleport(v.x, v.z, v.heading, v.y);
    }
    this.syncModeUi();
    this.syncActiveViewpointButton();
    this.syncWalkHint();
    bus.emit('view:mode', { mode });
  }

  topView(): void {
    const frame = computeTopViewFrame(this.ctx.data.outline);
    this.orbitHintDismissed = true;
    if (this.mode !== 'orbit') this.setMode('orbit');
    this.orbit.target.set(...frame.target);
    this.ctx.camera.position.set(...frame.position);
    this.orbit.update();
    this.isTopView = true;
    this.isCampusView = false;
    this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
    this.syncModeUi();
    this.syncWalkHint();
  }

  teleport(x: number, z: number, headingDeg: number, footYOverride?: number): void {
    if (this.mode !== 'walk') this.setMode('walk');
    const cam = this.ctx.camera;
    this.footY = footYOverride ?? this.floorYAt(x, z);
    const eyeY = this.eyeYForFoot(this.footY);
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

  /** Restore a shared walk or orbit pose cleanly. */
  applySharedPose(pose: {
    mode: 'walk' | 'orbit';
    x?: number;
    z?: number;
    h?: number;
    p?: number;
    cam?: [number, number, number];
    target?: [number, number, number];
  }): void {
    this.orbitHintDismissed = true;
    this.setHelpOpen(false);
    if (pose.mode === 'orbit') {
      if (this.mode !== 'orbit') this.setMode('orbit');
      if (pose.target) this.orbit.target.set(...pose.target);
      if (pose.cam) this.ctx.camera.position.set(...pose.cam);
      this.orbit.update();
      this.isTopView = false;
      const dist = this.ctx.camera.position.distanceTo(
        new THREE.Vector3(this.ctx.planCenter[0], 0, this.ctx.planCenter[1]),
      );
      this.isCampusView = dist >= 48;
      this.syncModeUi();
    } else {
      const cam = this.ctx.camera;
      if (this.mode !== 'walk') this.setMode('walk');
      this.isCampusView = false;
      const x = pose.x ?? cam.position.x;
      const z = pose.z ?? cam.position.z;
      const h = THREE.MathUtils.degToRad(pose.h ?? (this.ctx.config.startHeadingDeg ?? 0));
      const p = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pose.p ?? 0, -85, 85));
      this.footY = this.floorYAt(x, z);
      cam.position.set(x, this.eyeYForFoot(this.footY), z);
      const euler = new THREE.Euler(p, -h, 0, 'YXZ');
      cam.quaternion.setFromEuler(euler);
    }
    this.syncWalkHint();
  }

  isAnimating(): boolean {
    return this.mode === 'walk' && !this.helpOpen && (this.keys.size > 0 || this.touch.isMoveActive());
  }

  update(dt: number): void {
    const { camera, world, data, config } = this.ctx;
    if (this.mode === 'orbit') {
      this.orbit.update();
    } else if (!this.helpOpen && (this.plc.isLocked || this.hasDismissedIntro || this.touch.isMoveActive())) {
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
        const step = stepWalkPosition(
          prev.x,
          prev.z,
          this.footY,
          camera.position.x,
          camera.position.z,
          data,
          config.building,
          world.colliders,
        );
        this.footY = step.footY;
        const targetEyeY = this.eyeYForFoot(this.footY);
        const smoothY = THREE.MathUtils.lerp(prev.y, targetEyeY, Math.min(1, dt * 12));
        camera.position.set(step.x, smoothY, step.z);
      } else {
        const targetEyeY = this.eyeYForFoot(this.footY);
        if (Math.abs(camera.position.y - targetEyeY) > 0.001) {
          camera.position.y = THREE.MathUtils.lerp(camera.position.y, targetEyeY, Math.min(1, dt * 12));
        }
      }
    }
    const az = this.headingAzimuth();
    this.rail.updateCompass(az);
  }
}
