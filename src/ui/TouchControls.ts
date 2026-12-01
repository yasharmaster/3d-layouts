import { isCoarsePointer } from './device';
import {
  computeJoystickVector,
  DEFAULT_JOYSTICK_CONFIG,
  MultiTouchTracker,
  ZERO_JOYSTICK,
  type JoystickVector,
} from './touchMath';

export type TouchControlsVisibility = 'auto' | 'show' | 'hide';

export interface TouchControlsOptions {
  canvas: HTMLCanvasElement;
  joystickEl: HTMLElement;
  knobEl: HTMLElement;
  onLookDelta: (dx: number, dy: number, isTouch: boolean) => void;
  onTouchDetected?: () => void;
}

/**
 * Manages the on-screen virtual analog joystick (left thumb) and canvas drag-to-look
 * (right thumb / mouse drag-look fallback) using independent PointerEvent IDs.
 */
export class TouchControls {
  private readonly canvas: HTMLCanvasElement;
  private readonly joystickEl: HTMLElement;
  private readonly knobEl: HTMLElement;
  private readonly onLookDelta: (dx: number, dy: number, isTouch: boolean) => void;
  private readonly onTouchDetected?: () => void;

  private readonly tracker = new MultiTouchTracker();
  private vector: JoystickVector = { ...ZERO_JOYSTICK };
  private joyCenter = { x: 0, y: 0 };
  private joyRadius = DEFAULT_JOYSTICK_CONFIG.maxRadius;
  private lookIsTouch = false;

  private visibilityMode: TouchControlsVisibility = 'auto';
  private touchDetected = false;
  private walkMode: 'walk' | 'orbit' = 'walk';
  private overlayVisible = true;
  private allowMouseLook = false;

  constructor(opts: TouchControlsOptions) {
    this.canvas = opts.canvas;
    this.joystickEl = opts.joystickEl;
    this.knobEl = opts.knobEl;
    this.onLookDelta = opts.onLookDelta;
    this.onTouchDetected = opts.onTouchDetected;

    if (isCoarsePointer()) {
      this.markTouchDetected();
    }

    // Detect touch dynamically on hybrid touch laptops / tablets
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch') this.markTouchDetected();
      },
      { passive: true },
    );

    // ---- Virtual joystick pointer handlers ----
    this.joystickEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' && e.button !== 0) return;
      if (this.walkMode !== 'walk') return;
      if (!this.tracker.claimMove(e.pointerId)) return;

      e.preventDefault();
      e.stopPropagation();

      const rect = this.joystickEl.getBoundingClientRect();
      this.joyCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      this.joyRadius = Math.max(24, rect.width * 0.4);
      try {
        this.joystickEl.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events may not support pointer capture
      }
      this.joystickEl.classList.add('active');
      this.updateJoystick(e.clientX, e.clientY);
    });

    this.joystickEl.addEventListener('pointermove', (e) => {
      if (!this.tracker.isMove(e.pointerId)) return;
      e.preventDefault();
      e.stopPropagation();
      this.updateJoystick(e.clientX, e.clientY);
    });

    const endMove = (e: PointerEvent) => {
      if (!this.tracker.releaseMove(e.pointerId)) return;
      this.resetJoystickVisual();
    };
    this.joystickEl.addEventListener('pointerup', endMove);
    this.joystickEl.addEventListener('pointercancel', endMove);
    this.joystickEl.addEventListener('lostpointercapture', endMove);

    // ---- Canvas drag-to-look pointer handlers ----
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.walkMode !== 'walk' || this.overlayVisible) return;
      if (document.pointerLockElement === this.canvas) return;
      const isTouch = e.pointerType === 'touch';
      if (!isTouch && (!this.allowMouseLook || e.button !== 0)) return;
      if (!this.tracker.claimLook(e.pointerId, e.clientX, e.clientY)) return;
      this.lookIsTouch = isTouch;
    });

    window.addEventListener('pointermove', (e) => {
      const delta = this.tracker.updateLook(e.pointerId, e.clientX, e.clientY);
      if (!delta) return;
      if (this.walkMode !== 'walk' || document.pointerLockElement === this.canvas) {
        this.tracker.releaseLook(e.pointerId);
        return;
      }
      // On desktop mouse, wait until movement exceeds the 6 px drag threshold so a plain click-to-lock produces zero camera jitter
      if (!this.lookIsTouch && !this.tracker.isLookDragged()) return;
      this.onLookDelta(delta.dx, delta.dy, this.lookIsTouch);
    });

    const endLook = (e: PointerEvent) => {
      this.tracker.releaseLook(e.pointerId);
    };
    window.addEventListener('pointerup', endLook);
    window.addEventListener('pointercancel', endLook);
    window.addEventListener('blur', () => this.resetInput());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.resetInput();
    });

    this.syncVisibility();
  }

  private markTouchDetected(): void {
    if (this.touchDetected) return;
    this.touchDetected = true;
    document.body.classList.add('touch-device');
    this.syncVisibility();
    this.onTouchDetected?.();
  }

  private updateJoystick(clientX: number, clientY: number): void {
    this.vector = computeJoystickVector(clientX - this.joyCenter.x, clientY - this.joyCenter.y, {
      maxRadius: this.joyRadius,
    });
    this.knobEl.style.transform = `translate3d(${this.vector.knobX.toFixed(1)}px, ${this.vector.knobY.toFixed(1)}px, 0)`;
    this.joystickEl.classList.toggle('sprint', this.vector.sprint);
  }

  private resetJoystickVisual(): void {
    this.vector = { ...ZERO_JOYSTICK };
    this.knobEl.style.transform = 'translate3d(0px, 0px, 0)';
    this.joystickEl.classList.remove('active', 'sprint');
  }

  resetInput(): void {
    this.tracker.reset();
    this.resetJoystickVisual();
  }

  isTouchDevice(): boolean {
    return this.touchDetected;
  }

  isMoveActive(): boolean {
    return this.tracker.movePointerId !== null;
  }

  getMoveInput(): JoystickVector {
    return this.vector;
  }

  setWalkMode(mode: 'walk' | 'orbit'): void {
    this.walkMode = mode;
    if (mode !== 'walk') this.resetInput();
    this.syncVisibility();
  }

  setOverlayVisible(visible: boolean): void {
    this.overlayVisible = visible;
    if (visible) this.resetInput();
    this.syncVisibility();
  }

  setAllowMouseLook(allow: boolean): void {
    this.allowMouseLook = allow;
  }

  setVisibilityMode(mode: TouchControlsVisibility): void {
    this.visibilityMode = mode;
    this.syncVisibility();
  }

  getVisibilityMode(): TouchControlsVisibility {
    return this.visibilityMode;
  }

  private syncVisibility(): void {
    const show =
      this.walkMode === 'walk' &&
      !this.overlayVisible &&
      (this.visibilityMode === 'show' || (this.visibilityMode === 'auto' && this.touchDetected));
    this.joystickEl.classList.toggle('hidden', !show);
    document.body.classList.toggle('joystick-visible', show);
    if (!show) this.resetJoystickVisual();
  }
}
