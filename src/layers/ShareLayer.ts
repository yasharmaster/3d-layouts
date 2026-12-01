import type { BaseLayerContext, CameraPoseLayer, Layer } from '../core/Layer';
import type { SunLayer } from './SunLayer';
import type { InteriorsLayer } from './InteriorsLayer';
import { decodeShareHash, encodeShareHash } from '../ui/urlState';

/**
 * Phase 7: Shareable URL state (camera pose, date/time, active/custom interior design in URL hash)
 * and one-click clean PNG screenshot export of the 3D canvas.
 */
export class ShareLayer implements Layer<BaseLayerContext> {
  readonly id = 'share';
  private ctx!: BaseLayerContext;
  private toastEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private toastTimer: number | null = null;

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
    ctx.ui.getSlot('layers-tools').appendChild(row);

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

  /** Capture a clean, HUD-free PNG of the live 3D WebGL view. */
  captureScreenshot(): void {
    const { renderer, scene, camera, engine } = this.ctx;
    renderer.render(scene, camera);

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
