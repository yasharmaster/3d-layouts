import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BaseLayerContext, CameraPose, CameraPoseLayer } from '../core/Layer';
import { unitFflM } from '../config/layoutConfig';
import {
  clampOrbitDistance,
  computeCampusTopViewFrame,
  computeCompassSnap,
} from '../ui/viewControlsMath';
import {
  CameraTweenRunner,
  DEFAULT_COMPASS_SNAP_DURATION_MS,
  DEFAULT_ORBIT_FLY_DURATION_MS,
  DEFAULT_ZOOM_STEP_DURATION_MS,
  computeFlightArcLift,
  type CameraTweenSample,
  type Vec3Tuple,
} from '../ui/cameraTween';
import { ViewControlsRail } from '../ui/ViewControlsRail';
import { isCoarsePointer } from '../ui/device';
import type { SunLayer } from './SunLayer';

/**
 * Orbit-only camera controller tailored for standalone 3D campus exploration.
 * Reuses ViewControlsRail, compass True North / Plan-Up snapping, HUD toggle (`H`),
 * top-down master plan framing, and ShareLayer pose serialization without pulling in
 * apartment walk/collision/joystick code.
 */
export class CampusOrbitLayer implements CameraPoseLayer {
  readonly id = 'camera';
  private ctx!: BaseLayerContext;
  private orbit!: OrbitControls;
  private rail!: ViewControlsRail;
  private walkHintEl: HTMLElement | null = null;
  private isTopView = false;
  private isCampusView = true;
  private orbitHintDismissed = false;
  private helpOpen = false;
  private lastInteractionWasTouch = false;
  private initialized = false;
  private tween = new CameraTweenRunner();

  constructor(private siteBoundary: [number, number][]) {}

  init(ctx: BaseLayerContext): void {
    this.ctx = ctx;
    const { camera, renderer, bus } = ctx;
    const dom = renderer.domElement;

    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enabled = true;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.minDistance = 12;
    this.orbit.maxDistance = 900;
    this.orbit.maxPolarAngle = Math.PI * 0.485;
    this.orbit.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    this.walkHintEl = document.getElementById('walk-hint');
    this.lastInteractionWasTouch = isCoarsePointer();

    this.orbit.addEventListener('start', () => {
      this.cancelTween();
      if (!this.orbitHintDismissed) {
        this.orbitHintDismissed = true;
        this.syncHint();
      }
      if (this.isTopView) {
        this.isTopView = false;
        this.isCampusView = true;
        this.syncModeUi();
      }
    });
    dom.addEventListener(
      'wheel',
      () => {
        if (this.tween.isActive()) this.cancelTween();
      },
      { passive: true },
    );

    dom.addEventListener('pointerdown', (e) => {
      this.lastInteractionWasTouch = e.pointerType === 'touch';
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(active.tagName)) {
        active.blur();
      }
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === '?') this.toggleHelp();
    });

    const sun = ctx.engine.get<SunLayer>('sun');
    this.rail = new ViewControlsRail(
      {
        onToggleSunDock: () => sun?.toggleDock() ?? false,
        onSnapNorth: () => this.snapNorth(),
        onZoomIn: () => this.zoomBy(0.78),
        onZoomOut: () => this.zoomBy(1 / 0.78),
        onResetView: () => this.resetView(),
        onToggleHelp: () => this.toggleHelp(),
        onTopView: () => this.topView(),
        onSiteOverview: () => this.resetView(),
      },
      { hasSite: true },
    );

    if (sun) {
      this.rail.setSunMinutes(sun.minutes);
      this.rail.setSunDockOpen(sun.isDockOpen());
      sun.onDockChange((open) => this.rail.setSunDockOpen(open));
      bus.on('sun:changed', () => this.rail.setSunMinutes(sun.minutes));
    }

    ctx.ui.setPrimaryActions({
      onTopView: () => this.topView(),
      onSiteOverview: () => this.resetView(),
    });

    bus.on('orbit:frame', ({ target, position }) => {
      this.isTopView = false;
      this.isCampusView = true;
      this.transitionOrbitTo(position, target, DEFAULT_ORBIT_FLY_DURATION_MS, this.initialized);
      this.syncModeUi();
    });

    bus.on('interaction:lock', ({ locked }) => {
      this.orbit.enabled = !locked;
    });

    // Frame the full 8-tower campus on initial load
    bus.emit('view:campus', {});
    bus.emit('view:mode', { mode: 'orbit' });
    this.syncModeUi();
    this.syncHint();
    this.initialized = true;
  }

  private cancelTween(): void {
    if (!this.tween.isActive()) return;
    this.tween.cancel();
    this.orbit.update();
  }

  private transitionOrbitTo(toPos: Vec3Tuple, toTarget: Vec3Tuple, durationMs: number, animate = true, toFov?: number): void {
    const cam = this.ctx.camera;
    const targetFov = toFov ?? cam.fov;
    if (!animate) {
      this.tween.cancel();
      if (Math.abs(cam.fov - targetFov) > 1e-4) {
        cam.fov = targetFov;
        cam.updateProjectionMatrix();
      }
      this.orbit.target.set(...toTarget);
      cam.position.set(...toPos);
      this.orbit.update();
      return;
    }

    const fromPos: Vec3Tuple = [cam.position.x, cam.position.y, cam.position.z];
    const fromTarget: Vec3Tuple = [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
    const immediate = this.tween.start({
      kind: 'orbit',
      durationMs,
      fromPos,
      toPos,
      fromTarget,
      toTarget,
      fromFov: cam.fov,
      toFov: targetFov,
      arcLiftM: computeFlightArcLift(fromPos, toPos, 28),
    });
    if (immediate) this.applyTweenSample(immediate);
    this.ctx.engine.invalidate(durationMs + 250);
  }

  private applyTweenSample(sample: CameraTweenSample): void {
    if (sample.kind !== 'orbit') return;
    const cam = this.ctx.camera;
    if (Math.abs(cam.fov - sample.fov) > 1e-4) {
      cam.fov = sample.fov;
      cam.updateProjectionMatrix();
    }
    this.orbit.target.set(...sample.target);
    cam.position.set(...sample.position);
    cam.lookAt(...sample.target);
    if (sample.done) this.orbit.update();
  }

  private syncModeUi(): void {
    this.rail.syncMode('orbit', this.isTopView, this.isCampusView);
    this.ctx.ui.syncMode('orbit', this.isTopView, this.isCampusView);
  }

  private syncHint(): void {
    if (!this.walkHintEl) return;
    if (this.orbitHintDismissed || this.helpOpen) {
      this.walkHintEl.classList.add('hidden');
      return;
    }
    this.walkHintEl.textContent = this.lastInteractionWasTouch
      ? 'Drag to orbit · pinch to zoom & pan · tap bottom bar to explore'
      : 'Drag to orbit · scroll to zoom · right-drag to pan · ? for help';
    this.walkHintEl.classList.remove('is-cooldown', 'hidden');
  }

  topView(): void {
    const yGnd = -unitFflM(this.ctx.config.building);
    const frame = computeCampusTopViewFrame(this.siteBoundary, yGnd);
    this.orbitHintDismissed = true;
    this.isTopView = true;
    this.isCampusView = false;
    this.transitionOrbitTo(frame.position, frame.target, DEFAULT_ORBIT_FLY_DURATION_MS, this.initialized);
    this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
    this.syncModeUi();
    this.syncHint();
  }

  resetView(): void {
    this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
    this.ctx.bus.emit('view:campus', {});
  }

  zoomBy(factor: number): void {
    const cam = this.ctx.camera;
    const offset = cam.position.clone().sub(this.orbit.target);
    const nextDist = clampOrbitDistance(offset.length(), factor, 12, 750);
    if (offset.lengthSq() < 1e-6) offset.set(0, 1, 0.01);
    offset.setLength(nextDist);
    const toPos: Vec3Tuple = [
      this.orbit.target.x + offset.x,
      this.orbit.target.y + offset.y,
      this.orbit.target.z + offset.z,
    ];
    const toTarget: Vec3Tuple = [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
    this.transitionOrbitTo(toPos, toTarget, DEFAULT_ZOOM_STEP_DURATION_MS, this.initialized);
  }

  snapNorth(): 'True North' | 'Plan-Up' {
    const { targetPlanHeadingDeg, label } = computeCompassSnap(this.headingAzimuth(), this.ctx.planUpAzimuth);
    const rad = THREE.MathUtils.degToRad(targetPlanHeadingDeg);
    const cam = this.ctx.camera;
    const offset = cam.position.clone().sub(this.orbit.target);
    const horiz = Math.max(0.05, Math.hypot(offset.x, offset.z));
    const toPos: Vec3Tuple = [
      this.orbit.target.x - Math.sin(rad) * horiz,
      this.orbit.target.y + offset.y,
      this.orbit.target.z + Math.cos(rad) * horiz,
    ];
    const toTarget: Vec3Tuple = [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
    this.transitionOrbitTo(toPos, toTarget, DEFAULT_COMPASS_SNAP_DURATION_MS, this.initialized);
    return label;
  }

  toggleHelp(): boolean {
    this.helpOpen = !this.helpOpen;
    this.rail.setHelpOpen(this.helpOpen);
    this.syncHint();
    return this.helpOpen;
  }

  headingAzimuth(): number {
    const d = new THREE.Vector3();
    this.ctx.camera.getWorldDirection(d);
    const planHeading = THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z));
    return (((planHeading + this.ctx.planUpAzimuth) % 360) + 360) % 360;
  }

  getCameraPose(): CameraPose {
    const active = this.tween.getActiveSpec();
    if (active?.kind === 'orbit') {
      return {
        mode: 'orbit',
        cam: [...active.toPos],
        target: [...active.toTarget],
      };
    }
    const cam = this.ctx.camera;
    const t = this.orbit.target;
    return {
      mode: 'orbit',
      cam: [cam.position.x, cam.position.y, cam.position.z],
      target: [t.x, t.y, t.z],
    };
  }

  applySharedPose(pose: CameraPose): void {
    this.tween.cancel();
    this.orbitHintDismissed = true;
    if (this.helpOpen) this.toggleHelp();
    if (pose.target) this.orbit.target.set(...pose.target);
    if (pose.cam) this.ctx.camera.position.set(...pose.cam);
    this.orbit.update();
    this.isTopView = false;
    this.isCampusView = true;
    this.syncModeUi();
    this.syncHint();
  }

  isAnimating(): boolean {
    return this.tween.isActive();
  }

  update(dt = 0.016): void {
    if (this.tween.isActive()) {
      const sample = this.tween.step(dt);
      if (sample) this.applyTweenSample(sample);
      this.rail.updateCompass(this.headingAzimuth());
      return;
    }
    this.orbit.update();
    this.rail.updateCompass(this.headingAzimuth());
  }
}
