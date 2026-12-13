import { unitFflM } from '../config/layoutConfig';
import type { BaseLayerContext, CameraPoseLayer, Layer } from '../core/Layer';
import type { SunLayer } from './SunLayer';
import type { InteriorsLayer } from './InteriorsLayer';
import {
  CAMPUS_TOUR_DURATION_MS,
  GENERIC_ORBIT_TOUR_DURATION_MS,
  buildCampusTourKeyframes,
  evaluateOrbitTurntableAt,
  evaluateTourTimelineAt,
  pickSupportedVideoMimeType,
  type Vec3,
} from '../ui/tourRecorder';
import { decodeShareHash, encodeShareHash } from '../ui/urlState';

type CanvasWithCaptureStream = HTMLCanvasElement & {
  captureStream?: (frameRate?: number) => MediaStream;
};

/**
 * Phase 7: Shareable URL state (camera pose, date/time, active/custom interior design in URL hash),
 * one-click clean PNG screenshot export, and choreographed 3D WebGL video tour recording.
 */
export class ShareLayer implements Layer<BaseLayerContext> {
  readonly id = 'share';
  private ctx!: BaseLayerContext;
  private toastEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private recordBtn!: HTMLButtonElement;
  private toastTimer: number | null = null;
  private activeRecorder: MediaRecorder | null = null;
  private recordRafId: number | null = null;
  private recordingActive = false;

  async init(ctx: BaseLayerContext): Promise<void> {
    this.ctx = ctx;
    this.toastEl = document.getElementById('toast')!;
    this.bannerEl = document.getElementById('shared-banner')!;

    const row = document.createElement('div');
    row.className = 'ins-btn-row';
    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'ins-btn';
    shareBtn.textContent = 'Copy share link';
    shareBtn.addEventListener('click', () => void this.copyShareLink());
    const shotBtn = document.createElement('button');
    shotBtn.type = 'button';
    shotBtn.className = 'ins-btn';
    shotBtn.textContent = 'Capture PNG (P)';
    shotBtn.addEventListener('click', () => this.captureScreenshot());
    row.append(shareBtn, shotBtn);

    const recordBtn = document.createElement('button');
    recordBtn.type = 'button';
    recordBtn.id = 'ins-record-tour-btn';
    recordBtn.className = 'ins-btn is-primary';
    recordBtn.dataset.recordTour = 'true';
    recordBtn.textContent = 'Record 3D tour';
    recordBtn.title = 'Record an automated 60 FPS 3D camera & sunlight video tour';
    recordBtn.addEventListener('click', () => this.toggleTourRecording());
    this.recordBtn = recordBtn;

    const toolsSlot = ctx.ui.getSlot('layers-tools');
    toolsSlot.append(row, recordBtn);

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyP') this.captureScreenshot();
    });

    window.addEventListener('hashchange', () => {
      void this.applyFromHash(window.location.hash);
    });

    // Apply initial shared state from URL hash (if present)
    if (window.location.hash) {
      await this.applyFromHash(window.location.hash);
    }
  }

  isAnimating(): boolean {
    return this.recordingActive;
  }

  /** Start or stop an automated 60 FPS choreographed 3D camera & solar shadow video tour. */
  toggleTourRecording(): void {
    if (this.recordingActive) {
      this.stopTourRecording();
      return;
    }

    const { renderer, engine, config, bus, camera, ui } = this.ctx;
    const canvas = renderer.domElement as CanvasWithCaptureStream;
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      this.showToast('Video tour recording is not supported in this browser');
      return;
    }

    const camLayer = engine.get<CameraPoseLayer>('camera') ?? engine.get<CameraPoseLayer>('walk');
    const sun = engine.get<SunLayer>('sun');
    if (!camLayer) {
      this.showToast('Camera controller unavailable for tour recording');
      return;
    }

    const { mimeType, extension } = pickSupportedVideoMimeType((m) => MediaRecorder.isTypeSupported(m));
    const stream = canvas.captureStream(60);
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 16_000_000,
      });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    const isCampus = config.viewerMode === 'campus';
    const durationMs = isCampus ? CAMPUS_TOUR_DURATION_MS : GENERIC_ORBIT_TOUR_DURATION_MS;
    const keyframes = isCampus ? buildCampusTourKeyframes() : [];
    const yGroundM = -unitFflM(config.building);

    const startPose = camLayer.getCameraPose();
    const initialPos: Vec3 = startPose.cam ?? [camera.position.x, camera.position.y, camera.position.z];
    const initialTarget: Vec3 = startPose.target ?? [0, 1.5, 0];

    const year = (sun?.dateStr ?? new Date().toISOString().slice(0, 10)).slice(0, 4);
    const tourDateStr = `${year}-12-21`;

    const chunks: BlobPart[] = [];
    recorder.addEventListener('dataavailable', (evt) => {
      if (evt.data && evt.data.size > 0) chunks.push(evt.data);
    });

    recorder.addEventListener('stop', () => {
      for (const track of stream.getTracks()) track.stop();
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
      const slug = config.slug || 'layout';
      const filename = `${slug}-3d-tour.${extension}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
      this.showToast(`Saved ${filename}`);
    });

    this.activeRecorder = recorder;
    this.recordingActive = true;
    bus.emit('interaction:lock', { locked: true });
    ui.collapseAfterNavigation('orbit');

    const startMs = performance.now();
    let lastLabelSec = -1;

    const applyFrameAt = (progress01: number): void => {
      const aspect = camera.aspect || canvas.clientWidth / Math.max(1, canvas.clientHeight) || 1;
      const sample = isCampus
        ? evaluateTourTimelineAt(keyframes, progress01, { yGroundM, aspect })
        : evaluateOrbitTurntableAt(initialPos, initialTarget, progress01);

      if (sun) {
        sun.set(tourDateStr, sample.sunMinutes);
      }
      camLayer.applySharedPose({
        mode: 'orbit',
        cam: sample.position,
        target: sample.target,
      });
      engine.invalidate(400);
      engine.renderSceneNow();
    };

    // Prime initial keyframe cleanly before opening MediaRecorder stream
    applyFrameAt(0);
    recorder.start(250);
    this.showToast('Recording 3D tour… click button again to finish early');

    const step = (nowMs: number): void => {
      if (!this.recordingActive) return;
      const elapsed = Math.max(0, nowMs - startMs);
      const progress = Math.min(1, elapsed / durationMs);
      applyFrameAt(progress);

      const remainSec = Math.max(0, Math.ceil((durationMs - elapsed) / 1000));
      if (remainSec !== lastLabelSec) {
        lastLabelSec = remainSec;
        this.recordBtn.textContent = `Stop & save (${remainSec}s)`;
      }

      if (progress >= 1) {
        this.stopTourRecording();
        return;
      }
      this.recordRafId = window.requestAnimationFrame(step);
    };

    this.recordRafId = window.requestAnimationFrame(step);
  }

  private stopTourRecording(): void {
    if (!this.recordingActive) return;
    this.recordingActive = false;
    if (this.recordRafId !== null) {
      window.cancelAnimationFrame(this.recordRafId);
      this.recordRafId = null;
    }
    this.recordBtn.textContent = 'Record 3D tour';
    this.ctx.bus.emit('interaction:lock', { locked: false });
    this.ctx.engine.invalidate(800);

    const rec = this.activeRecorder;
    this.activeRecorder = null;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  }

  /** Capture a clean, HUD-free PNG of the live 3D WebGL view. */
  captureScreenshot(): void {
    const { renderer, engine } = this.ctx;
    engine.renderSceneNow();

    const sun = engine.get<SunLayer>('sun');
    const interiors = engine.get<InteriorsLayer>('interiors');
    const slug = this.ctx.config.slug || 'layout';
    const design = interiors?.getShareState().designId;
    const datePart = sun?.dateStr ?? 'view';
    const mins = Math.round(sun?.minutes ?? 540);
    const hhmm = `${String(Math.floor(mins / 60)).padStart(2, '0')}${String(mins % 60).padStart(2, '0')}`;
    const filename = design ? `${slug}-${design}-${datePart}-${hhmm}.png` : `${slug}-${datePart}-${hhmm}.png`;

    const dataUrl = renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
    this.showToast(`Saved ${filename}`);
  }

  /** Build a static shareable URL hash, update the address bar, and copy to clipboard. */
  async copyShareLink(): Promise<string> {
    const { engine } = this.ctx;
    const camLayer = engine.get<CameraPoseLayer>('camera') ?? engine.get<CameraPoseLayer>('walk');
    const sun = engine.get<SunLayer>('sun');
    const interiors = engine.get<InteriorsLayer>('interiors');

    const pose = camLayer?.getCameraPose();
    const intState = interiors?.getShareState();

    const hash = await encodeShareHash({
      mode: pose?.mode ?? 'orbit',
      x: pose?.x,
      z: pose?.z,
      h: pose?.h,
      p: pose?.p,
      cam: pose?.cam,
      target: pose?.target,
      date: sun?.dateStr,
      minutes: sun?.minutes,
      designId: intState?.designId,
      lightsOn: intState?.lightsOn,
      customDesign: intState?.customDesign,
    });

    history.replaceState(null, '', hash);
    const fullUrl = `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;

    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
        copied = true;
      }
    } catch {
      // Clipboard may be blocked on insecure origins or restricted webviews
    }

    const kb = (hash.length / 1024).toFixed(1);
    const extra = intState?.customDesign ? ` with custom layout (${kb} KB)` : ` (${hash.length} chars)`;
    this.showToast(copied ? `Shareable link copied${extra}` : `URL updated in address bar${extra}`);
    return fullUrl;
  }

  private async applyFromHash(hash: string): Promise<void> {
    const state = await decodeShareHash(hash);
    if (!state) return;

    const { engine } = this.ctx;
    const sun = engine.get<SunLayer>('sun');
    const camLayer = engine.get<CameraPoseLayer>('camera') ?? engine.get<CameraPoseLayer>('walk');
    const interiors = engine.get<InteriorsLayer>('interiors');

    if (sun && (state.date || state.minutes !== undefined)) {
      sun.set(state.date ?? sun.dateStr, state.minutes ?? sun.minutes);
    }

    if (interiors && (state.designId || state.customDesign || state.lightsOn !== undefined)) {
      const { loadedCustom } = interiors.applySharedDesign({
        designId: state.designId,
        lightsOn: state.lightsOn,
        customDesign: state.customDesign,
      });
      if (loadedCustom && state.customDesign) {
        this.showSharedBanner(state.customDesign.name, interiors);
      }
    }

    if (camLayer) {
      camLayer.applySharedPose({
        mode: state.mode,
        x: state.x,
        z: state.z,
        h: state.h,
        p: state.p,
        cam: state.cam,
        target: state.target,
      });
    }
  }

  private showSharedBanner(name: string, interiors: InteriorsLayer): void {
    const safe = name.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
    this.bannerEl.innerHTML =
      `<span>Viewing shared layout: <b>${safe}</b></span>` +
      `<button type="button" data-save-shared>Save to my designs</button>` +
      `<button type="button" data-close-shared title="Dismiss">✕</button>`;
    this.bannerEl.classList.remove('hidden');

    this.bannerEl.querySelector('[data-save-shared]')?.addEventListener('click', () => {
      const savedName = interiors.saveCurrentSharedDesign();
      this.bannerEl.classList.add('hidden');
      this.showToast(`Saved "${savedName}" to your designs`);
    });
    this.bannerEl.querySelector('[data-close-shared]')?.addEventListener('click', () => {
      this.bannerEl.classList.add('hidden');
    });
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = null;
    }, 3400);
  }
}
