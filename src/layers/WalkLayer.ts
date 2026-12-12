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
  DEFAULT_ORBIT_FOV_DEG,
  clampOrbitDistance,
  computeCompassSnap,
  computeDefaultOrbitFrame,
  computeTelephotoTopFrame,
  computeTopViewFrame,
  dollyZoomScale,
  effectivePerspectiveDistance,
  isOverheadTopPose,
  rescaleCameraOffsetForFov,
} from '../ui/viewControlsMath';
import {
  CameraTweenRunner,
  DEFAULT_COMPASS_SNAP_DURATION_MS,
  DEFAULT_ORBIT_FLY_DURATION_MS,
  DEFAULT_SWOOP_DURATION_MS,
  DEFAULT_ZOOM_STEP_DURATION_MS,
  computeFlightArcLift,
  type CameraTweenSample,
  type QuatTuple,
  type Vec3Tuple,
} from '../ui/cameraTween';
import {
  DoubleTapDetector,
  computeOrbitEntryHeadingDeg,
  resolveFloorTarget,
  type ResolvedFloorTarget,
} from '../ui/floorReticleMath';
import {
  computeTerraceOrbitFrame,
  computeTerraceTopViewFrame,
  inferLevelFromFootY,
  shouldShowOrbitHiddenObject,
  supportsMultiLevel,
  type ActiveLevel,
} from '../ui/levelState';
import { ViewControlsRail } from '../ui/ViewControlsRail';
import { ceilingHeightM } from '../config/layoutConfig';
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
  private hasMultiLevel = false;
  private activeLevel: ActiveLevel = 'ground';
  private orbitHintDismissed = false;
  private initialized = false;
  private tween = new CameraTweenRunner();
  private floorRay = new THREE.Raycaster();
  private reticleGroup = new THREE.Group();
  private doubleTap = new DoubleTapDetector();
  private touchTapDown: { id: number; x: number; y: number; timeMs: number } | null = null;
  private reticlePulseUntilMs = 0;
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
    this.buildReticleMesh();
    ctx.scene.add(this.reticleGroup);

    // Dual-thumb touch joystick + multi-touch / drag-look camera handler
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.touch = new TouchControls({
      canvas: dom,
      joystickEl: document.getElementById('touch-joystick')!,
      knobEl: document.getElementById('touch-joystick-knob')!,
      onLookDelta: (dx, dy, isTouch) => {
        if (this.mode !== 'walk' || this.interactionLocked) return;
        this.cancelTween();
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
      this.cancelTween();
      if (!this.orbitHintDismissed) {
        this.orbitHintDismissed = true;
        this.syncWalkHint();
      }
    });
    dom.addEventListener(
      'wheel',
      () => {
        if (this.mode === 'orbit' && this.tween.isActive()) this.cancelTween();
      },
      { passive: true },
    );

    // Click on the 3D canvas while unlocked in desktop Walk mode glides to walkable floor ring
    // (or re-acquires Pointer Lock when clicking walls/upper scene); double-click/tap in Orbit enters room.
    dom.addEventListener('pointerdown', (e) => {
      this.blurFocusedControl();
      this.lastInteractionWasTouch = e.pointerType === 'touch';
      if (e.pointerType === 'touch') {
        this.touchTapDown = { id: e.pointerId, x: e.clientX, y: e.clientY, timeMs: performance.now() };
        this.canvasDown = null;
      } else if (e.button === 0 && this.mode === 'walk' && document.pointerLockElement !== dom) {
        this.canvasDown = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, pointerType: e.pointerType };
      } else {
        this.canvasDown = null;
      }
      this.syncWalkHint();
    });
    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.buttons !== 0) return;
      this.updateHoverReticle(e.clientX, e.clientY);
    });
    dom.addEventListener('pointerleave', () => {
      if (performance.now() >= this.reticlePulseUntilMs) {
        this.setReticleVisible(false);
      }
    });
    dom.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'touch' || !this.touchTapDown || e.pointerId !== this.touchTapDown.id) return;
      const down = this.touchTapDown;
      this.touchTapDown = null;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const elapsed = performance.now() - down.timeMs;
      if (moved > 12 || elapsed > 400) return;
      if (this.interactionLocked || this.pointerLockSuppressors.size > 0 || this.helpOpen) return;

      if (this.mode === 'orbit') {
        if (this.doubleTap.registerTap(e.clientX, e.clientY, performance.now())) {
          this.tryEnterRoomFromOrbitAt(e.clientX, e.clientY);
        }
      } else if (this.mode === 'walk') {
        const target = this.pickFloorTargetAtClient(e.clientX, e.clientY, 'walk');
        if (target) this.glideWalkTo(target);
      }
    });
    dom.addEventListener('pointercancel', () => {
      this.canvasDown = null;
      this.touchTapDown = null;
    });
    dom.addEventListener('dblclick', (e) => {
      if (this.mode !== 'orbit') return;
      if (this.interactionLocked || this.pointerLockSuppressors.size > 0 || this.helpOpen) return;
      this.tryEnterRoomFromOrbitAt(e.clientX, e.clientY);
    });
    dom.addEventListener('click', (e) => {
      const down = this.canvasDown;
      this.canvasDown = null;
      if (
        down &&
        down.pointerType !== 'touch' &&
        this.mode === 'walk' &&
        !this.plc.isLocked &&
        !this.interactionLocked &&
        this.pointerLockSuppressors.size === 0 &&
        !this.helpOpen &&
        Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 6
      ) {
        const floorTarget = this.pickFloorTargetAtClient(e.clientX, e.clientY, 'walk');
        if (floorTarget) {
          this.glideWalkTo(floorTarget);
          return;
        }
      }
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
      this.cancelTween();
      this.setReticleVisible(false);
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

    this.hasMultiLevel = supportsMultiLevel(data);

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
        onSelectLevel: (lvl) => this.selectLevel(lvl),
      },
      { hasSite: hasSiteOverview, hasMultiLevel: this.hasMultiLevel },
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

    bus.on('walk:teleport', ({ x, z, headingDeg, footY }) =>
      this.teleport(x, z, headingDeg ?? defaultHeading, footY, this.initialized),
    );
    bus.on('orbit:frame', ({ target, position }) => {
      this.isTopView = false;
      if (this.mode !== 'orbit') {
        this.switchToOrbitStateOnly();
      }
      this.isCampusView = true;
      this.transitionOrbitTo(position, target, DEFAULT_ORBIT_FLY_DURATION_MS, this.initialized, DEFAULT_ORBIT_FOV_DEG);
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
        this.setReticleVisible(false);
      } else {
        this.pointerLockSuppressors.delete(source);
      }
      this.syncWalkHint();
    });

    // Start in default Orbit view (Campus overview if configured, otherwise 3D apartment cutaway)
    this.applyDefaultOrbitCutaway(false);
    if (config.defaultOrbitView === 'campus' && hasSiteOverview) {
      bus.emit('view:campus', {});
    }
    bus.emit('view:mode', { mode: 'orbit' });
    this.syncModeUi();
    this.syncWalkHint();
    this.initialized = true;
  }

  private buildReticleMesh(): void {
    this.reticleGroup.name = 'walk:floor-reticle';
    this.reticleGroup.visible = false;

    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.165, 0.235, 36).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x184e54,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const innerDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.055, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x0d9488,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    outerRing.renderOrder = 9;
    innerDisc.renderOrder = 9;
    this.reticleGroup.add(outerRing, innerDisc);
  }

  private setReticleVisible(visible: boolean, x?: number, y?: number, z?: number): void {
    const changed = this.reticleGroup.visible !== visible;
    if (visible && x !== undefined && y !== undefined && z !== undefined) {
      const moved =
        Math.abs(this.reticleGroup.position.x - x) > 0.004 ||
        Math.abs(this.reticleGroup.position.y - y) > 0.004 ||
        Math.abs(this.reticleGroup.position.z - z) > 0.004;
      this.reticleGroup.position.set(x, y, z);
      this.reticleGroup.visible = true;
      if (changed || moved) this.ctx.engine.invalidate(160);
      return;
    }
    this.reticleGroup.visible = visible;
    if (changed) this.ctx.engine.invalidate(160);
  }

  private pickFloorTargetAtClient(clientX: number, clientY: number, forMode: 'walk' | 'orbit'): ResolvedFloorTarget | null {
    const dom = this.ctx.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.floorRay.setFromCamera(ndc, this.ctx.camera);

    const candidates = this.ctx.world.pickable.filter((o) => {
      let cur: THREE.Object3D | null = o;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    });
    const roofSlab = this.ctx.scene.getObjectByName('shell:slab-above');
    if (roofSlab && roofSlab.visible && !candidates.includes(roofSlab)) {
      candidates.push(roofSlab);
    }

    const hits = this.floorRay.intersectObjects(candidates, false);
    if (hits.length === 0) return null;

    // Inspect the nearest solid hit so walls/furniture occlude floors behind them;
    // skip coplanar transparent overlay decals if needed.
    const first = hits[0];
    const worldNormal = first.face
      ? first.face.normal.clone().transformDirection(first.object.matrixWorld)
      : new THREE.Vector3(0, 1, 0);

    return resolveFloorTarget({
      hit: {
        hitX: first.point.x,
        hitY: first.point.y,
        hitZ: first.point.z,
        normalY: worldNormal.y,
        meshName: first.object.name,
      },
      mode: forMode,
      currentX: forMode === 'walk' ? this.ctx.camera.position.x : undefined,
      currentZ: forMode === 'walk' ? this.ctx.camera.position.z : undefined,
      currentFootY: forMode === 'walk' ? this.footY : undefined,
      data: this.ctx.data,
      building: this.ctx.config.building,
      colliders: this.ctx.world.colliders,
    });
  }

  private updateHoverReticle(clientX: number, clientY: number): void {
    if (
      this.mode !== 'walk' ||
      this.plc.isLocked ||
      this.interactionLocked ||
      this.pointerLockSuppressors.size > 0 ||
      this.helpOpen
    ) {
      if (performance.now() >= this.reticlePulseUntilMs) this.setReticleVisible(false);
      return;
    }
    const target = this.pickFloorTargetAtClient(clientX, clientY, 'walk');
    if (target) {
      this.setReticleVisible(true, target.x, target.footY + 0.009, target.z);
    } else if (performance.now() >= this.reticlePulseUntilMs) {
      this.setReticleVisible(false);
    }
  }

  private syncViewpointToRoomId(roomId?: string): void {
    if (!roomId) return;
    const room = this.ctx.data.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const vp = this.viewpoints.find((v) => v.baseRoomName === room.name || v.name === room.name);
    if (vp) {
      this.state.viewpoint = vp.name;
      this.syncActiveViewpointButton();
    }
  }

  /** Smoothly glide to a clicked/tapped floor target while preserving the user's current look orientation. */
  private glideWalkTo(target: ResolvedFloorTarget): void {
    const cam = this.ctx.camera;
    this.footY = target.footY;
    this.syncLevelFromFootY();
    const eyeY = this.eyeYForFoot(this.footY);
    const fromPos: Vec3Tuple = [cam.position.x, cam.position.y, cam.position.z];
    const toPos: Vec3Tuple = [target.x, eyeY, target.z];
    const quat: QuatTuple = [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w];
    const dist = Math.hypot(toPos[0] - fromPos[0], toPos[2] - fromPos[2]);
    const durationMs = Math.max(260, Math.min(680, Math.round(190 + dist * 75)));

    this.reticlePulseUntilMs = performance.now() + durationMs;
    this.setReticleVisible(true, target.x, target.footY + 0.009, target.z);
    this.syncViewpointToRoomId(target.roomId);

    const immediate = this.tween.start({
      kind: 'walk',
      durationMs,
      fromPos,
      toPos,
      fromQuat: quat,
      toQuat: quat,
      fromFov: cam.fov,
      toFov: DEFAULT_ORBIT_FOV_DEG,
    });
    if (immediate) {
      this.applyTweenSample(immediate);
      this.setReticleVisible(false);
    }
    this.ctx.engine.invalidate(durationMs + 220);
  }

  /** Enter Walk mode directly at the double-clicked / double-tapped Dollhouse floor location. */
  private tryEnterRoomFromOrbitAt(clientX: number, clientY: number): void {
    const target = this.pickFloorTargetAtClient(clientX, clientY, 'orbit');
    if (!target) return;
    this.orbitHintDismissed = true;
    this.syncViewpointToRoomId(target.roomId);
    const cam = this.ctx.camera;
    const defaultHeading = this.ctx.config.startHeadingDeg ?? 0;
    const heading = computeOrbitEntryHeadingDeg(
      [cam.position.x, cam.position.y, cam.position.z],
      target.x,
      target.z,
      defaultHeading,
    );
    this.reticlePulseUntilMs = performance.now() + DEFAULT_SWOOP_DURATION_MS;
    this.setReticleVisible(true, target.x, target.footY + 0.009, target.z);
    this.teleport(target.x, target.z, heading, target.footY, true);
    this.ctx.ui.collapseAfterNavigation('walk', this.lastInteractionWasTouch);
  }

  private syncModeUi(): void {
    this.rail.syncMode(this.mode, this.isTopView, this.isCampusView, this.activeLevel);
    this.ctx.ui.syncMode(this.mode, this.isTopView, this.isCampusView);
  }

  private setActiveLevelState(level: ActiveLevel): void {
    if (!this.hasMultiLevel) return;
    if (this.activeLevel === level) return;
    this.activeLevel = level;
    this.syncModeUi();
    this.ctx.bus.emit('level:changed', { level });
  }

  private syncLevelFromFootY(): void {
    if (!this.hasMultiLevel) return;
    const next = inferLevelFromFootY(this.footY, this.ctx.config.building.floorToFloorM);
    this.setActiveLevelState(next);
  }

  /** Switch explicitly between Ground Floor (`ground`) and Roof Terrace (`terrace`) in Orbit or Walk mode. */
  selectLevel(level: ActiveLevel): void {
    if (!this.hasMultiLevel) return;
    this.orbitHintDismissed = true;
    const prevLevel = this.activeLevel;
    this.activeLevel = level;
    if (prevLevel !== level) {
      this.ctx.bus.emit('level:changed', { level });
    }

    if (this.mode === 'orbit') {
      this.isCampusView = false;
      if (this.isTopView) {
        this.topView();
      } else {
        this.applyDefaultOrbitCutaway(this.initialized);
        this.syncModeUi();
      }
      this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
      return;
    }

    // In Walk mode, jump smoothly to a viewpoint on the requested level
    const f2f = this.ctx.config.building.floorToFloorM;
    if (level === 'terrace') {
      const terraceVp =
        this.viewpoints.find((v) => (v.y ?? 0) >= f2f * 0.62) ?? {
          name: 'Roof Terrace',
          x: this.ctx.planCenter[0],
          z: this.ctx.planCenter[1],
          y: f2f,
          heading: this.ctx.config.startHeadingDeg ?? 180,
        };
      this.jumpToViewpoint(terraceVp);
    } else {
      this.jumpToViewpoint(this.startVp);
    }
  }

  private syncHideInOrbitVisibility(showCeilings: boolean): void {
    const mode = this.mode;
    const lvl = this.activeLevel;
    this.ctx.world.hideInOrbit.forEach((o) => {
      if (mode === 'walk') {
        o.visible = showCeilings ? true : shouldShowOrbitHiddenObject(o.name, 'orbit', lvl);
      } else {
        o.visible = shouldShowOrbitHiddenObject(o.name, 'orbit', lvl);
      }
    });
  }

  private syncOrbitDistanceBounds(fovDeg: number): void {
    const s = Math.max(1, dollyZoomScale(DEFAULT_ORBIT_FOV_DEG, fovDeg));
    this.orbit.minDistance = 1.5 * s;
    this.orbit.maxDistance = 900 * s;
  }

  private exitTopViewOnTiltIfNeeded(): void {
    if (!this.isTopView || this.mode !== 'orbit' || this.tween.isActive()) return;
    const cam = this.ctx.camera;
    const pos: Vec3Tuple = [cam.position.x, cam.position.y, cam.position.z];
    const tgt: Vec3Tuple = [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
    if (isOverheadTopPose(pos, tgt)) return;

    this.isTopView = false;
    if (Math.abs(cam.fov - DEFAULT_ORBIT_FOV_DEG) > 0.5) {
      const rescaled = rescaleCameraOffsetForFov(pos, tgt, cam.fov, DEFAULT_ORBIT_FOV_DEG);
      cam.position.set(...rescaled);
      cam.fov = DEFAULT_ORBIT_FOV_DEG;
      cam.updateProjectionMatrix();
    }
    this.syncOrbitDistanceBounds(DEFAULT_ORBIT_FOV_DEG);
    this.orbit.update();
    this.syncModeUi();
  }

  private cancelTween(): void {
    if (!this.tween.isActive()) return;
    this.tween.cancel();
    this.syncHideInOrbitVisibility(this.mode === 'walk');
    if (this.mode === 'orbit') {
      this.syncOrbitDistanceBounds(this.ctx.camera.fov);
      this.orbit.update();
    }
  }

  private currentOrbitTargetForTransition(): Vec3Tuple {
    if (this.mode === 'orbit') {
      return [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
    }
    const cam = this.ctx.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    return [cam.position.x + dir.x * 3.5, cam.position.y + dir.y * 3.5, cam.position.z + dir.z * 3.5];
  }

  private transitionOrbitTo(toPos: Vec3Tuple, toTarget: Vec3Tuple, durationMs: number, animate = true, toFov?: number): void {
    const cam = this.ctx.camera;
    const targetFov = toFov ?? cam.fov;
    const fromPos: Vec3Tuple = [cam.position.x, cam.position.y, cam.position.z];
    const fromTarget = this.currentOrbitTargetForTransition();
    this.syncHideInOrbitVisibility(false);
    this.orbit.enabled = !this.interactionLocked;
    // Accommodate the wider distance scale across both start and destination FOVs during motion
    this.syncOrbitDistanceBounds(Math.min(cam.fov, targetFov));

    if (!animate) {
      this.tween.cancel();
      if (Math.abs(cam.fov - targetFov) > 1e-4) {
        cam.fov = targetFov;
        cam.updateProjectionMatrix();
      }
      this.syncOrbitDistanceBounds(targetFov);
      this.orbit.target.set(...toTarget);
      cam.position.set(...toPos);
      this.orbit.update();
      return;
    }

    const fovChanging = Math.abs(cam.fov - targetFov) > 0.5;
    const immediate = this.tween.start({
      kind: 'orbit',
      durationMs,
      fromPos,
      toPos,
      fromTarget,
      toTarget,
      fromFov: cam.fov,
      toFov: targetFov,
      arcLiftM: fovChanging ? 0 : computeFlightArcLift(fromPos, toPos, 24),
    });
    if (immediate) {
      this.applyTweenSample(immediate);
    }
    this.ctx.engine.invalidate(durationMs + 250);
  }

  private applyTweenSample(sample: CameraTweenSample): void {
    const cam = this.ctx.camera;
    if (Math.abs(cam.fov - sample.fov) > 1e-4) {
      cam.fov = sample.fov;
      cam.updateProjectionMatrix();
    }
    if (sample.kind === 'orbit') {
      this.orbit.target.set(...sample.target);
      cam.position.set(...sample.position);
      cam.lookAt(...sample.target);
      if (sample.done) {
        this.syncOrbitDistanceBounds(sample.fov);
        this.orbit.update();
      }
    } else {
      cam.position.set(...sample.position);
      cam.quaternion.set(...sample.quaternion);
      this.syncHideInOrbitVisibility(sample.shouldShowCeilings);
    }
  }

  private switchToOrbitStateOnly(): void {
    this.mode = 'orbit';
    this.state.mode = 'orbit';
    this.touch.setWalkMode('orbit');
    this.plc.unlock();
    document.body.classList.remove('pointer-locked');
    this.syncHideInOrbitVisibility(false);
    this.orbit.enabled = !this.interactionLocked;
    this.syncActiveViewpointButton();
    this.syncWalkHint();
    this.ctx.bus.emit('view:mode', { mode: 'orbit' });
  }

  private applyDefaultOrbitCutaway(animate = true): void {
    const frame =
      this.hasMultiLevel && this.activeLevel === 'terrace'
        ? computeTerraceOrbitFrame(this.ctx.data.outline, this.ctx.config.building.floorToFloorM)
        : computeDefaultOrbitFrame(this.ctx.data.outline);
    this.isTopView = false;
    this.isCampusView = false;
    this.transitionOrbitTo(frame.position, frame.target, DEFAULT_SWOOP_DURATION_MS, animate, DEFAULT_ORBIT_FOV_DEG);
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
    const fovScale = Math.max(1, dollyZoomScale(DEFAULT_ORBIT_FOV_DEG, cam.fov));
    const offset = cam.position.clone().sub(this.orbit.target);
    const nextDist = clampOrbitDistance(offset.length(), factor, 3.5 * fovScale, 450 * fovScale);
    if (offset.lengthSq() < 1e-6) offset.set(0, 1, 0.01);
    offset.setLength(nextDist);
    const toPos: Vec3Tuple = [
      this.orbit.target.x + offset.x,
      this.orbit.target.y + offset.y,
      this.orbit.target.z + offset.z,
    ];
    const toTarget: Vec3Tuple = [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
    this.transitionOrbitTo(toPos, toTarget, DEFAULT_ZOOM_STEP_DURATION_MS, this.initialized, cam.fov);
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
      const toQuatObj = new THREE.Quaternion().setFromEuler(euler);
      const pos: Vec3Tuple = [cam.position.x, cam.position.y, cam.position.z];
      const fromQuat: QuatTuple = [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w];
      const toQuat: QuatTuple = [toQuatObj.x, toQuatObj.y, toQuatObj.z, toQuatObj.w];
      const immediate = this.tween.start({
        kind: 'walk',
        durationMs: DEFAULT_COMPASS_SNAP_DURATION_MS,
        fromPos: pos,
        toPos: pos,
        fromQuat,
        toQuat,
        fromFov: cam.fov,
        toFov: cam.fov,
      });
      if (immediate) this.applyTweenSample(immediate);
      this.ctx.engine.invalidate(DEFAULT_COMPASS_SNAP_DURATION_MS + 200);
    } else {
      const offset = cam.position.clone().sub(this.orbit.target);
      const horiz = Math.max(0.05, Math.hypot(offset.x, offset.z));
      // Looking towards heading `rad` (sin(rad), -cos(rad)) means camera sits opposite from target
      const toPos: Vec3Tuple = [
        this.orbit.target.x - Math.sin(rad) * horiz,
        this.orbit.target.y + offset.y,
        this.orbit.target.z + Math.cos(rad) * horiz,
      ];
      const toTarget: Vec3Tuple = [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
      this.transitionOrbitTo(toPos, toTarget, DEFAULT_COMPASS_SNAP_DURATION_MS, this.initialized);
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
        ? 'Drag to orbit · pinch to zoom · double-tap room or Step inside to walk'
        : 'Drag to orbit · double-click room or click Step inside to walk · ? for help';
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
        : 'Click floor ring to walk · Drag to look · Click wall for mouse-lock · WASD';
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

  setMode(mode: 'walk' | 'orbit', animate = this.initialized): void {
    if (mode === this.mode) return;
    const prevMode = this.mode;
    this.mode = mode;
    this.state.mode = mode;
    this.touch.setWalkMode(mode);
    const { bus } = this.ctx;
    if (mode === 'orbit') {
      this.plc.unlock();
      document.body.classList.remove('pointer-locked');
      this.reticlePulseUntilMs = 0;
      this.setReticleVisible(false);
      this.applyDefaultOrbitCutaway(animate);
      this.syncModeUi();
      this.syncActiveViewpointButton();
      this.syncWalkHint();
      bus.emit('view:mode', { mode });
    } else {
      this.isTopView = false;
      this.isCampusView = false;
      this.orbit.enabled = false;
      this.syncModeUi();
      this.syncActiveViewpointButton();
      this.syncWalkHint();
      bus.emit('view:mode', { mode });
      const v =
        (this.hasMultiLevel && this.activeLevel === 'terrace'
          ? this.viewpoints.find((p) => (p.y ?? 0) >= this.ctx.config.building.floorToFloorM * 0.62)
          : undefined) ??
        this.viewpoints.find((p) => p.name === this.state.viewpoint) ??
        this.startVp;
      this.teleport(v.x, v.z, v.heading, v.y, animate && prevMode === 'orbit');
    }
  }

  topView(): void {
    const baseFrame =
      this.hasMultiLevel && this.activeLevel === 'terrace'
        ? computeTerraceTopViewFrame(this.ctx.data.outline, this.ctx.config.building.floorToFloorM)
        : computeTopViewFrame(this.ctx.data.outline);
    const { frame, fov } = computeTelephotoTopFrame(baseFrame);
    this.orbitHintDismissed = true;
    if (this.mode !== 'orbit') this.switchToOrbitStateOnly();
    this.isTopView = true;
    this.isCampusView = false;
    this.transitionOrbitTo(frame.position, frame.target, DEFAULT_ORBIT_FLY_DURATION_MS, this.initialized, fov);
    this.ctx.ui.collapseAfterNavigation('orbit', this.lastInteractionWasTouch);
    this.syncModeUi();
    this.syncWalkHint();
  }

  teleport(x: number, z: number, headingDeg: number, footYOverride?: number, animate = this.initialized): void {
    const comingFromOrbit = this.mode !== 'walk';
    if (comingFromOrbit) {
      this.mode = 'walk';
      this.state.mode = 'walk';
      this.touch.setWalkMode('walk');
      this.isTopView = false;
      this.isCampusView = false;
      this.orbit.enabled = false;
      this.syncModeUi();
      this.syncActiveViewpointButton();
      this.syncWalkHint();
      this.ctx.bus.emit('view:mode', { mode: 'walk' });
    }

    const cam = this.ctx.camera;
    this.footY = footYOverride ?? this.floorYAt(x, z);
    this.syncLevelFromFootY();
    const eyeY = this.eyeYForFoot(this.footY);
    const h = THREE.MathUtils.degToRad(headingDeg);
    const targetQuatObj = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -h, 0, 'YXZ'));

    if (!animate || this.plc.isLocked) {
      this.tween.cancel();
      if (Math.abs(cam.fov - DEFAULT_ORBIT_FOV_DEG) > 1e-4) {
        cam.fov = DEFAULT_ORBIT_FOV_DEG;
        cam.updateProjectionMatrix();
      }
      this.syncHideInOrbitVisibility(true);
      cam.position.set(x, eyeY, z);
      cam.quaternion.copy(targetQuatObj);
      return;
    }

    const fromPos: Vec3Tuple = [cam.position.x, cam.position.y, cam.position.z];
    const toPos: Vec3Tuple = [x, eyeY, z];
    const fromQuat: QuatTuple = [cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w];
    const toQuat: QuatTuple = [targetQuatObj.x, targetQuatObj.y, targetQuatObj.z, targetQuatObj.w];

    const horizDist = Math.hypot(toPos[0] - fromPos[0], toPos[2] - fromPos[2]);
    const vertDist = Math.abs(toPos[1] - fromPos[1]);
    const crossHouseHop = !comingFromOrbit && (horizDist > 4.5 || vertDist > 0.45);
    const ceilH = ceilingHeightM(this.ctx.config.building);

    let arcLiftM = 0;
    let revealCeilingsBelowY: number | undefined;
    let durationMs: number;

    if (comingFromOrbit) {
      const startAboveRoof = fromPos[1] > eyeY + 1.2;
      if (startAboveRoof) {
        this.syncHideInOrbitVisibility(false);
        revealCeilingsBelowY = Math.max(eyeY + 0.85, Math.min(ceilH - 0.1, eyeY + 1.15));
      } else {
        this.syncHideInOrbitVisibility(true);
      }
      durationMs = DEFAULT_SWOOP_DURATION_MS;
    } else if (crossHouseHop) {
      // Gentle dollhouse mini-hop over interior partitions when jumping to a distant room or terrace
      this.syncHideInOrbitVisibility(false);
      arcLiftM = Math.min(3.4, horizDist * 0.28 + vertDist * 0.4);
      revealCeilingsBelowY = eyeY + 0.9;
      durationMs = 640;
    } else {
      this.syncHideInOrbitVisibility(true);
      durationMs = Math.max(320, Math.min(540, Math.round(260 + horizDist * 65)));
    }

    const immediate = this.tween.start({
      kind: 'walk',
      durationMs,
      fromPos,
      toPos,
      fromQuat,
      toQuat,
      fromFov: cam.fov,
      toFov: 70,
      arcLiftM,
      revealCeilingsBelowY,
    });
    if (immediate) {
      this.applyTweenSample(immediate);
    }
    this.ctx.engine.invalidate(durationMs + 250);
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
    const active = this.tween.getActiveSpec();
    if (active?.kind === 'orbit') {
      const normPos =
        Math.abs(active.toFov - DEFAULT_ORBIT_FOV_DEG) > 0.5
          ? rescaleCameraOffsetForFov(active.toPos, active.toTarget, active.toFov, DEFAULT_ORBIT_FOV_DEG)
          : active.toPos;
      const [px, py, pz] = normPos;
      const [tx, ty, tz] = active.toTarget;
      const d = new THREE.Vector3(tx - px, ty - py, tz - pz).normalize();
      const h = (((THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z)) % 360) + 360) % 360);
      const p = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)));
      return { mode: this.mode, x: px, z: pz, h, p, cam: [px, py, pz], target: [tx, ty, tz] };
    }
    if (active?.kind === 'walk') {
      const [px, py, pz] = active.toPos;
      const q = new THREE.Quaternion(...active.toQuat);
      const d = new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();
      const h = (((THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z)) % 360) + 360) % 360);
      const p = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)));
      const t = this.orbit.target;
      return { mode: this.mode, x: px, z: pz, h, p, cam: [px, py, pz], target: [t.x, t.y, t.z] };
    }

    const cam = this.ctx.camera;
    const d = new THREE.Vector3();
    cam.getWorldDirection(d);
    const h = (((THREE.MathUtils.radToDeg(Math.atan2(d.x, -d.z)) % 360) + 360) % 360);
    const p = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)));
    const t = this.orbit.target;
    const rawPos: Vec3Tuple = [cam.position.x, cam.position.y, cam.position.z];
    const tgt: Vec3Tuple = [t.x, t.y, t.z];
    const exportPos =
      this.mode === 'orbit' && Math.abs(cam.fov - DEFAULT_ORBIT_FOV_DEG) > 0.5
        ? rescaleCameraOffsetForFov(rawPos, tgt, cam.fov, DEFAULT_ORBIT_FOV_DEG)
        : rawPos;
    return {
      mode: this.mode,
      x: exportPos[0],
      z: exportPos[2],
      h,
      p,
      cam: exportPos,
      target: tgt,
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
    this.tween.cancel();
    this.orbitHintDismissed = true;
    this.setHelpOpen(false);
    const cam = this.ctx.camera;
    if (pose.mode === 'orbit') {
      if (this.mode !== 'orbit') this.setMode('orbit', false);
      const tgt: Vec3Tuple = pose.target ?? [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z];
      const rawCam: Vec3Tuple = pose.cam ?? [cam.position.x, cam.position.y, cam.position.z];
      const overhead = isOverheadTopPose(rawCam, tgt);
      if (overhead) {
        const tele = computeTelephotoTopFrame({ target: tgt, position: rawCam });
        this.syncOrbitDistanceBounds(tele.fov);
        cam.fov = tele.fov;
        cam.updateProjectionMatrix();
        this.orbit.target.set(...tele.frame.target);
        cam.position.set(...tele.frame.position);
        this.isTopView = true;
        this.isCampusView = false;
      } else {
        this.syncOrbitDistanceBounds(DEFAULT_ORBIT_FOV_DEG);
        if (Math.abs(cam.fov - DEFAULT_ORBIT_FOV_DEG) > 1e-4) {
          cam.fov = DEFAULT_ORBIT_FOV_DEG;
          cam.updateProjectionMatrix();
        }
        this.orbit.target.set(...tgt);
        cam.position.set(...rawCam);
        this.isTopView = false;
        const dist = effectivePerspectiveDistance(
          cam.position.distanceTo(new THREE.Vector3(this.ctx.planCenter[0], 0, this.ctx.planCenter[1])),
          cam.fov,
        );
        this.isCampusView = dist >= 48;
      }
      this.orbit.update();
      this.syncModeUi();
    } else {
      if (this.mode !== 'walk') this.setMode('walk', false);
      if (Math.abs(cam.fov - DEFAULT_ORBIT_FOV_DEG) > 1e-4) {
        cam.fov = DEFAULT_ORBIT_FOV_DEG;
        cam.updateProjectionMatrix();
      }
      this.syncHideInOrbitVisibility(true);
      this.isCampusView = false;
      const x = pose.x ?? cam.position.x;
      const z = pose.z ?? cam.position.z;
      const h = THREE.MathUtils.degToRad(pose.h ?? (this.ctx.config.startHeadingDeg ?? 0));
      const p = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(pose.p ?? 0, -85, 85));
      this.footY = this.floorYAt(x, z);
      this.syncLevelFromFootY();
      cam.position.set(x, this.eyeYForFoot(this.footY), z);
      const euler = new THREE.Euler(p, -h, 0, 'YXZ');
      cam.quaternion.setFromEuler(euler);
    }
    this.syncWalkHint();
  }

  isAnimating(): boolean {
    if (this.tween.isActive()) return true;
    return this.mode === 'walk' && !this.helpOpen && (this.keys.size > 0 || this.touch.isMoveActive());
  }

  update(dt: number): void {
    const { camera, world, data, config } = this.ctx;
    if (this.tween.isActive()) {
      const kActive =
        this.mode === 'walk' &&
        !this.helpOpen &&
        (this.keys.has('KeyW') ||
          this.keys.has('KeyA') ||
          this.keys.has('KeyS') ||
          this.keys.has('KeyD') ||
          this.keys.has('ArrowUp') ||
          this.keys.has('ArrowDown') ||
          this.keys.has('ArrowLeft') ||
          this.keys.has('ArrowRight') ||
          this.touch.isMoveActive());
      if (kActive) {
        this.cancelTween();
      } else {
        const sample = this.tween.step(dt);
        if (sample) {
          this.applyTweenSample(sample);
          if (sample.done && performance.now() >= this.reticlePulseUntilMs - 32) {
            this.setReticleVisible(false);
          }
        }
        this.rail.updateCompass(this.headingAzimuth());
        return;
      }
    }

    if (this.mode === 'orbit') {
      this.orbit.update();
      this.exitTopViewOnTiltIfNeeded();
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
        this.syncLevelFromFootY();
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
