import { computeViewCaption, formatRailClock } from './viewControlsMath';
import type { ActiveLevel } from './levelState';

export interface ViewControlsCallbacks {
  onToggleSunDock: () => boolean;
  onSnapNorth: () => string;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onToggleHelp: () => boolean;
  onStepToggle?: () => void;
  onTopView: () => void;
  onSiteOverview: () => void;
  onSelectLevel?: (level: ActiveLevel) => void;
  onHudVisibilityChange?: (hidden: boolean) => void;
}

/**
 * Manages the light frosted-glass floating View Controls Rail, detached Step-inside / Top / Site
 * mode dock, non-blocking Help popover, and global `H` HUD visibility shortcut.
 */
export class ViewControlsRail {
  private captionEl: HTMLElement | null;
  private sunBtn: HTMLButtonElement | null;
  private sunTimeEl: HTMLElement | null;
  private compassBtn: HTMLButtonElement | null;
  private needleEl: HTMLElement | null;
  private zoomInBtn: HTMLButtonElement | null;
  private zoomOutBtn: HTMLButtonElement | null;
  private resetBtn: HTMLButtonElement | null;
  private helpBtn: HTMLButtonElement | null;
  private stepBtn: HTMLButtonElement | null;
  private topBtn: HTMLButtonElement | null;
  private siteBtn: HTMLButtonElement | null;
  private levelSwitchEl: HTMLElement | null;
  private levelButtons = new Map<ActiveLevel, HTMLButtonElement>();
  private helpPopover: HTMLElement | null;
  private hudRestoreBtn: HTMLButtonElement | null;
  private hudHidden = false;

  constructor(
    private callbacks: ViewControlsCallbacks,
    opts: { hasSite: boolean; hasMultiLevel?: boolean },
  ) {
    this.captionEl = document.getElementById('vc-caption');
    this.sunBtn = document.getElementById('vc-sun') as HTMLButtonElement | null;
    this.sunTimeEl = document.getElementById('vc-sun-time');
    this.compassBtn = document.getElementById('vc-compass') as HTMLButtonElement | null;
    this.needleEl = document.getElementById('compass-needle');
    this.zoomInBtn = document.getElementById('vc-zoom-in') as HTMLButtonElement | null;
    this.zoomOutBtn = document.getElementById('vc-zoom-out') as HTMLButtonElement | null;
    this.resetBtn = document.getElementById('vc-reset') as HTMLButtonElement | null;
    this.helpBtn = document.getElementById('vc-help') as HTMLButtonElement | null;
    this.stepBtn = document.getElementById('vc-step-btn') as HTMLButtonElement | null;
    this.topBtn = document.getElementById('vc-top-btn') as HTMLButtonElement | null;
    this.siteBtn = document.getElementById('vc-site-btn') as HTMLButtonElement | null;
    this.levelSwitchEl = document.getElementById('vc-level-switch');
    this.helpPopover = document.getElementById('help-popover');
    this.hudRestoreBtn = document.getElementById('hud-restore') as HTMLButtonElement | null;

    if (!opts.hasSite && this.siteBtn) {
      this.siteBtn.classList.add('hidden');
    }
    if (this.levelSwitchEl) {
      this.levelSwitchEl.classList.toggle('hidden', !opts.hasMultiLevel);
      this.levelSwitchEl.querySelectorAll<HTMLButtonElement>('[data-level-btn]').forEach((btn) => {
        const lvl = btn.dataset.levelBtn as ActiveLevel | undefined;
        if (lvl === 'ground' || lvl === 'terrace') {
          this.levelButtons.set(lvl, btn);
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.callbacks.onSelectLevel?.(lvl);
          });
        }
      });
    }

    this.sunBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = this.callbacks.onToggleSunDock();
      this.setSunDockOpen(open);
    });
    this.compassBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const label = this.callbacks.onSnapNorth();
      this.compassBtn?.setAttribute('title', `Aligned to ${label} · click to toggle`);
    });
    this.zoomInBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onZoomIn();
    });
    this.zoomOutBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onZoomOut();
    });
    this.resetBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onResetView();
    });
    this.helpBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = this.callbacks.onToggleHelp();
      this.setHelpOpen(open);
    });
    document.getElementById('help-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.helpPopover && !this.helpPopover.classList.contains('hidden')) {
        const open = this.callbacks.onToggleHelp();
        this.setHelpOpen(open);
      }
    });
    this.stepBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onStepToggle?.();
    });
    this.topBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTopView();
    });
    this.siteBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onSiteOverview();
    });
    this.hudRestoreBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setHudHidden(false);
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.setHudHidden(!this.hudHidden);
      }
      if (e.code === 'Escape' && this.helpPopover && !this.helpPopover.classList.contains('hidden')) {
        const open = this.callbacks.onToggleHelp();
        this.setHelpOpen(open);
      }
    });
  }

  setHudHidden(hidden: boolean): void {
    this.hudHidden = hidden;
    document.body.classList.toggle('hud-hidden', hidden);
    this.hudRestoreBtn?.classList.toggle('hidden', !hidden);
    this.callbacks.onHudVisibilityChange?.(hidden);
  }

  isHudHidden(): boolean {
    return this.hudHidden;
  }

  setSunDockOpen(open: boolean): void {
    this.sunBtn?.setAttribute('aria-expanded', String(open));
    this.sunBtn?.classList.toggle('is-active', open);
  }

  setSunMinutes(minutes: number): void {
    if (this.sunTimeEl) this.sunTimeEl.textContent = formatRailClock(minutes);
  }

  setHelpOpen(open: boolean): void {
    this.helpPopover?.classList.toggle('hidden', !open);
    this.helpBtn?.setAttribute('aria-expanded', String(open));
    this.helpBtn?.classList.toggle('is-active', open);
  }

  syncMode(
    mode: 'walk' | 'orbit',
    isTopView: boolean,
    isCampusView = false,
    activeLevel: ActiveLevel = 'ground',
  ): void {
    if (this.captionEl) this.captionEl.textContent = computeViewCaption(mode, isTopView, isCampusView, activeLevel);
    const inWalk = mode === 'walk';
    this.zoomInBtn?.classList.toggle('hidden', inWalk);
    this.zoomOutBtn?.classList.toggle('hidden', inWalk);
    if (this.stepBtn) {
      this.stepBtn.textContent = inWalk ? '3D cutaway' : 'Step inside';
      this.stepBtn.classList.toggle('is-primary', !inWalk);
      this.stepBtn.setAttribute('aria-pressed', String(inWalk));
    }
    this.topBtn?.classList.toggle('is-active', !inWalk && isTopView);
    this.siteBtn?.classList.toggle('is-active', !inWalk && isCampusView);
    for (const [lvl, btn] of this.levelButtons) {
      const active = !isCampusView && lvl === activeLevel;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  updateCompass(trueAzimuthDeg: number): void {
    if (this.needleEl) {
      this.needleEl.style.transform = `rotate(${-trueAzimuthDeg}deg)`;
    }
    if (this.compassBtn) {
      const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
      const dir = dirs[Math.round(trueAzimuthDeg / 22.5) % 16];
      this.compassBtn.setAttribute(
        'aria-label',
        `Facing ${trueAzimuthDeg.toFixed(0)}° ${dir}. Click to snap to North`,
      );
    }
  }
}
