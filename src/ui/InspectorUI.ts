import { isCoarsePointer, isMobileViewport, isNarrowTabletViewport } from './device';
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from './units';
import {
  clampMobileSheetDragOffset,
  initialInspectorVisibility,
  nextMobileSheetState,
  resolveMobileSheetSwipe,
  shouldCollapseInspectorOnNavigate,
  type ArchitecturalSpec,
  type InspectorTab,
  type SheetState,
} from './inspectorState';

export type InspectorSlotName =
  | 'explore-specs'
  | 'explore-viewpoints'
  | 'explore-extra'
  | 'sun-summary'
  | 'sun-toggles'
  | 'sun-shade'
  | 'sun-actions'
  | 'sun-results'
  | 'sun-advanced'
  | 'interiors-design'
  | 'interiors-lighting'
  | 'interiors-editor'
  | 'layers-toggles'
  | 'layers-tools'
  | 'layers-accuracy';

export interface ControlHandle<T> {
  setValue(value: T): void;
  setVisible(visible: boolean): void;
  setOptions?(options: { label: string; value: T }[]): void;
  destroy(): void;
}

export interface InspectorPrimaryCallbacks {
  onStepToggle?: () => void;
  onTopView: () => void;
  onSiteOverview: () => void;
}

const TABS: InspectorTab[] = ['explore', 'sun', 'interiors', 'layers'];

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/**
 * Unified light frosted-glass Inspector Drawer replacing `lil-gui` and legacy floating panels.
 * Renders as a floating right-side card on desktop and a collapsible bottom sheet on mobile.
 */
export class InspectorUI {
  private root: HTMLElement;
  private openBtn: HTMLButtonElement | null;
  private closeBtn: HTMLButtonElement | null;
  private sheetHandle: HTMLButtonElement | null;
  private stepBtn: HTMLButtonElement | null;
  private topBtn: HTMLButtonElement | null;
  private siteBtn: HTMLButtonElement | null;
  private tabButtons = new Map<InspectorTab, HTMLButtonElement>();
  private tabPanels = new Map<InspectorTab, HTMLElement>();
  private slots = new Map<InspectorSlotName, HTMLElement>();
  private unitButtons = new Map<UnitSystem, HTMLButtonElement>();
  private vcUnitsBtn: HTMLButtonElement | null;

  private viewerMode: 'unit' | 'campus';
  private activeTab: InspectorTab = 'explore';
  private units: UnitSystem = DEFAULT_UNIT_SYSTEM;
  private desktopOpen: boolean;
  private mobileSheet: SheetState;
  private callbacks: InspectorPrimaryCallbacks | null = null;
  private mobileSheetListeners = new Set<(state: SheetState) => void>();
  private unitListeners = new Set<(units: UnitSystem) => void>();
  private suppressNextHandleClick = false;

  constructor(opts: { hasSite: boolean; viewerMode?: 'unit' | 'campus' }) {
    this.viewerMode = opts.viewerMode ?? 'unit';
    this.root = document.getElementById('inspector')!;
    this.openBtn = document.getElementById('inspector-open-btn') as HTMLButtonElement | null;
    this.closeBtn = document.getElementById('ins-close') as HTMLButtonElement | null;
    this.sheetHandle = document.getElementById('ins-sheet-handle') as HTMLButtonElement | null;
    this.stepBtn = document.getElementById('ins-step-btn') as HTMLButtonElement | null;
    this.topBtn = document.getElementById('ins-top-btn') as HTMLButtonElement | null;
    this.siteBtn = document.getElementById('ins-site-btn') as HTMLButtonElement | null;
    this.vcUnitsBtn = document.getElementById('vc-units-btn') as HTMLButtonElement | null;

    this.root.querySelectorAll<HTMLButtonElement>('[data-unit-btn]').forEach((btn) => {
      const u = btn.dataset.unitBtn as UnitSystem | undefined;
      if (u === 'imperial' || u === 'metric') {
        this.unitButtons.set(u, btn);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.emitUnitSelection(u);
        });
      }
    });
    this.vcUnitsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.emitUnitSelection(this.units === 'imperial' ? 'metric' : 'imperial');
    });

    if (!opts.hasSite && this.siteBtn) {
      this.siteBtn.classList.add('hidden');
    }

    for (const tab of TABS) {
      const btn = this.root.querySelector<HTMLButtonElement>(`[data-ins-tab="${tab}"]`);
      const panel = this.root.querySelector<HTMLElement>(`[data-ins-panel="${tab}"]`);
      if (btn) {
        this.tabButtons.set(tab, btn);
        btn.addEventListener('click', () => {
          this.setActiveTab(tab, true);
        });
      }
      if (panel) this.tabPanels.set(tab, panel);
    }

    this.root.querySelectorAll<HTMLElement>('[data-ins-slot]').forEach((el) => {
      const name = el.dataset.insSlot as InspectorSlotName;
      if (name) this.slots.set(name, el);
    });

    const init = initialInspectorVisibility(isMobileViewport(), isNarrowTabletViewport());
    this.desktopOpen = init.desktopOpen;
    this.mobileSheet = init.mobileSheet;

    this.openBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setDesktopOpen(true);
    });
    this.closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isMobileViewport()) this.setMobileSheet('collapsed');
      else this.setDesktopOpen(false);
    });
    this.sheetHandle?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.suppressNextHandleClick) {
        this.suppressNextHandleClick = false;
        return;
      }
      this.setMobileSheet(nextMobileSheetState(this.mobileSheet, 'toggle'));
    });
    this.setupMobileSheetSwipe();

    this.stepBtn?.addEventListener('click', () => this.callbacks?.onStepToggle?.());
    this.topBtn?.addEventListener('click', () => this.callbacks?.onTopView());
    this.siteBtn?.addEventListener('click', () => this.callbacks?.onSiteOverview());

    this.applyVisibility();
    this.applyTab();
  }

  private setupMobileSheetSwipe(): void {
    const dragZones = [this.sheetHandle, this.root.querySelector<HTMLElement>('.ins-head')].filter(
      (el): el is HTMLElement => el !== null,
    );
    if (dragZones.length === 0) return;

    let active: {
      zone: HTMLElement;
      pointerId: number;
      startY: number;
      lastY: number;
      lastTimeMs: number;
      velocityPxPerMs: number;
      dragged: boolean;
    } | null = null;

    const clearDragVisual = () => {
      this.root.classList.remove('is-dragging');
      this.root.style.transform = '';
    };

    for (const zone of dragZones) {
      zone.addEventListener('pointerdown', (e: PointerEvent) => {
        if (!isMobileViewport()) return;
        if (e.pointerType !== 'touch' && e.button !== 0) return;
        if (active !== null) return;

        // Inside .ins-head, let links and buttons handle taps normally without starting a sheet drag
        if (zone !== this.sheetHandle) {
          const interactive = (e.target as HTMLElement | null)?.closest('a, button, input, select, textarea');
          if (interactive) return;
        }

        const now = performance.now();
        active = {
          zone,
          pointerId: e.pointerId,
          startY: e.clientY,
          lastY: e.clientY,
          lastTimeMs: now,
          velocityPxPerMs: 0,
          dragged: false,
        };
        try {
          zone.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic events may omit pointer capture
        }
      });

      zone.addEventListener('pointermove', (e: PointerEvent) => {
        if (!active || active.zone !== zone || e.pointerId !== active.pointerId) return;
        const dy = e.clientY - active.startY;
        const now = performance.now();
        const dt = now - active.lastTimeMs;
        if (dt > 0) {
          const instVel = (e.clientY - active.lastY) / dt;
          active.velocityPxPerMs = active.dragged ? active.velocityPxPerMs * 0.4 + instVel * 0.6 : instVel;
          active.lastY = e.clientY;
          active.lastTimeMs = now;
        }

        if (!active.dragged && Math.abs(dy) > 8) {
          active.dragged = true;
          this.root.classList.add('is-dragging');
        }

        if (active.dragged) {
          e.preventDefault();
          e.stopPropagation();
          const offset = clampMobileSheetDragOffset(this.mobileSheet, dy);
          this.root.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
        }
      });

      const finishGesture = (e: PointerEvent, commit: boolean) => {
        if (!active || active.zone !== zone || e.pointerId !== active.pointerId) return;
        const state = active;
        active = null;
        clearDragVisual();
        try {
          if (zone.hasPointerCapture?.(e.pointerId)) {
            zone.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore synthetic pointer capture errors
        }

        if (!state.dragged) return;

        if (zone === this.sheetHandle) {
          this.suppressNextHandleClick = true;
          window.setTimeout(() => {
            this.suppressNextHandleClick = false;
          }, 80);
        }

        if (commit && isMobileViewport()) {
          const dy = e.clientY - state.startY;
          const next = resolveMobileSheetSwipe(this.mobileSheet, dy, state.velocityPxPerMs);
          this.setMobileSheet(next);
        }
      };

      zone.addEventListener('pointerup', (e: PointerEvent) => finishGesture(e, true));
      zone.addEventListener('pointercancel', (e: PointerEvent) => finishGesture(e, false));
      zone.addEventListener('lostpointercapture', (e: PointerEvent) => finishGesture(e, false));
    }
  }

  setPrimaryActions(callbacks: InspectorPrimaryCallbacks): void {
    this.callbacks = callbacks;
  }

  onMobileSheetChange(fn: (state: SheetState) => void): () => void {
    this.mobileSheetListeners.add(fn);
    return () => this.mobileSheetListeners.delete(fn);
  }

  onUnitsChange(fn: (units: UnitSystem) => void): () => void {
    this.unitListeners.add(fn);
    return () => this.unitListeners.delete(fn);
  }

  syncUnits(units: UnitSystem): void {
    this.units = units;
    for (const [u, btn] of this.unitButtons) {
      const active = u === units;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    if (this.vcUnitsBtn) {
      this.vcUnitsBtn.textContent = units === 'imperial' ? 'ft·in' : 'm · m²';
      this.vcUnitsBtn.title =
        units === 'imperial'
          ? 'Units: Imperial (ft·in, sq ft) · click for Metric'
          : 'Units: Metric (m, mm, m²) · click for Imperial';
    }
  }

  private emitUnitSelection(next: UnitSystem): void {
    if (next === this.units) return;
    this.syncUnits(next);
    this.unitListeners.forEach((fn) => fn(next));
  }

  setDesktopOpen(open: boolean): void {
    this.desktopOpen = open;
    this.applyVisibility();
  }

  setMobileSheet(state: SheetState): void {
    this.mobileSheet = state;
    this.applyVisibility();
    this.mobileSheetListeners.forEach((fn) => fn(state));
  }

  /** Collapse obstructing mobile sheet or narrow/touch tablet drawer after navigating into a view or room. */
  collapseAfterNavigation(action: 'walk' | 'orbit', isTouchInteraction = false): void {
    const decision = shouldCollapseInspectorOnNavigate({
      isMobile: isMobileViewport(),
      isTouch: isTouchInteraction || isCoarsePointer() || document.body.classList.contains('touch-device'),
      isNarrowTablet: isNarrowTabletViewport(),
      action,
    });
    if (decision === 'mobile-sheet' && this.mobileSheet !== 'collapsed') {
      this.setMobileSheet('collapsed');
    } else if (decision === 'desktop-drawer' && this.desktopOpen) {
      this.setDesktopOpen(false);
    }
  }

  setActiveTab(tab: InspectorTab, ensureOpen = false): void {
    this.activeTab = tab;
    if (ensureOpen) {
      if (isMobileViewport()) {
        this.mobileSheet = nextMobileSheetState(this.mobileSheet, 'openTab');
      } else {
        this.desktopOpen = true;
      }
      this.applyVisibility();
    }
    this.applyTab();
  }

  getActiveTab(): InspectorTab {
    return this.activeTab;
  }

  getSlot(name: InspectorSlotName): HTMLElement {
    const el = this.slots.get(name);
    if (!el) throw new Error(`Unknown inspector slot: ${name}`);
    return el;
  }

  syncMode(mode: 'walk' | 'orbit', isTopView: boolean, isCampusView = false): void {
    const inWalk = mode === 'walk';
    if (this.stepBtn) {
      this.stepBtn.textContent = inWalk ? '3D cutaway' : 'Step inside';
      this.stepBtn.setAttribute('aria-pressed', String(inWalk));
      this.stepBtn.classList.toggle('is-primary', !inWalk);
    }
    this.topBtn?.classList.toggle('is-active', !inWalk && isTopView);
    this.siteBtn?.classList.toggle('is-active', !inWalk && isCampusView);
  }

  renderSpecs(specs: ArchitecturalSpec[]): void {
    const slot = this.getSlot('explore-specs');
    slot.innerHTML =
      `<div class="spec-grid">` +
      specs
        .map(
          (s) =>
            `<div class="spec-cell"><span class="spec-k">${esc(s.label)}</span><span class="spec-v">${esc(s.value)}</span></div>`,
        )
        .join('') +
      `</div>`;
  }

  renderAccuracyCard(opts: { scaleSource: string; siteNote?: string; sunLabel: string; disclaimer?: string }): void {
    const slot = this.getSlot('layers-accuracy');
    const disclaimer =
      opts.disclaimer ??
      'Modelled from measured drawings for spatial & daylight planning; verify final site tolerances before civil work.';
    slot.innerHTML =
      `<details class="ins-details">` +
      `<summary>How accurate is this?</summary>` +
      `<div class="ins-details-body ins-accuracy">` +
      `<p><b>Geometry:</b> ${esc(opts.scaleSource)}.</p>` +
      `<p><b>Solar position:</b> NOAA General Solar Position algorithm for ${esc(opts.sunLabel)}, validated within <b>&lt; 0.1°</b> against NREL SPA.</p>` +
      (opts.siteNote ? `<p><b>${this.viewerMode === 'campus' ? 'Modelled scope' : 'Surrounding context'}:</b> ${esc(opts.siteNote)}.</p>` : '') +
      `<p class="ins-muted">${esc(disclaimer)}</p>` +
      `</div></details>`;
  }

  /** Add an accessible switch row (`role="switch"`) into a slot. */
  addToggle(
    slotName: InspectorSlotName,
    opts: { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void },
  ): ControlHandle<boolean> {
    const slot = this.getSlot(slotName);
    const row = document.createElement('div');
    row.className = 'ins-row ins-switch-row';
    const text = document.createElement('div');
    text.className = 'ins-row-text';
    text.innerHTML =
      `<span class="ins-label">${esc(opts.label)}</span>` +
      (opts.hint ? `<span class="ins-hint">${esc(opts.hint)}</span>` : '');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ins-switch';
    btn.setAttribute('role', 'switch');
    btn.setAttribute('aria-label', opts.label);

    let current = opts.value;
    const sync = (v: boolean) => {
      current = v;
      btn.setAttribute('aria-checked', String(v));
      btn.classList.toggle('is-on', v);
    };
    sync(opts.value);

    btn.addEventListener('click', () => {
      sync(!current);
      opts.onChange(current);
    });

    row.append(text, btn);
    slot.appendChild(row);

    return {
      setValue: (v) => sync(v),
      setVisible: (vis) => row.classList.toggle('hidden', !vis),
      destroy: () => row.remove(),
    };
  }

  /** Add a labeled range slider row into a slot. */
  addSlider(
    slotName: InspectorSlotName,
    opts: {
      label: string;
      min: number;
      max: number;
      step: number;
      value: number;
      format?: (v: number) => string;
      onChange: (value: number) => void;
      onFinishChange?: (value: number) => void;
    },
  ): ControlHandle<number> {
    const slot = this.getSlot(slotName);
    const wrap = document.createElement('div');
    wrap.className = 'ins-slider-row';
    const head = document.createElement('div');
    head.className = 'ins-slider-head';
    const lbl = document.createElement('span');
    lbl.className = 'ins-label';
    lbl.textContent = opts.label;
    const valEl = document.createElement('span');
    valEl.className = 'ins-val';
    head.append(lbl, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(opts.min);
    input.max = String(opts.max);
    input.step = String(opts.step);
    input.setAttribute('aria-label', opts.label);

    const fmt = opts.format ?? ((v: number) => String(v));
    const sync = (v: number) => {
      input.value = String(v);
      valEl.textContent = fmt(v);
    };
    sync(opts.value);

    input.addEventListener('input', () => {
      const v = Number(input.value);
      valEl.textContent = fmt(v);
      opts.onChange(v);
    });
    if (opts.onFinishChange) {
      input.addEventListener('change', () => opts.onFinishChange!(Number(input.value)));
    }

    wrap.append(head, input);
    slot.appendChild(wrap);

    return {
      setValue: (v) => sync(v),
      setVisible: (vis) => wrap.classList.toggle('hidden', !vis),
      destroy: () => wrap.remove(),
    };
  }

  /** Add a labeled dropdown `<select>` row into a slot. */
  addSelect(
    slotName: InspectorSlotName,
    opts: {
      label: string;
      options: { label: string; value: string }[];
      value: string;
      onChange: (value: string) => void;
    },
  ): ControlHandle<string> {
    const slot = this.getSlot(slotName);
    const row = document.createElement('label');
    row.className = 'ins-select-row';
    const lbl = document.createElement('span');
    lbl.className = 'ins-label';
    lbl.textContent = opts.label;
    const sel = document.createElement('select');
    sel.className = 'ins-select';

    const populate = (list: { label: string; value: string }[]) => {
      sel.innerHTML = '';
      for (const o of list) {
        const el = document.createElement('option');
        el.value = o.value;
        el.textContent = o.label;
        sel.appendChild(el);
      }
    };
    populate(opts.options);
    sel.value = opts.value;

    sel.addEventListener('change', () => opts.onChange(sel.value));
    row.append(lbl, sel);
    slot.appendChild(row);

    return {
      setValue: (v) => {
        sel.value = v;
      },
      setVisible: (vis) => row.classList.toggle('hidden', !vis),
      setOptions: (list) => populate(list),
      destroy: () => row.remove(),
    };
  }

  /** Add a styled button into a slot. */
  addButton(
    slotName: InspectorSlotName,
    opts: { label: string; variant?: 'default' | 'primary' | 'subtle'; onClick: () => void },
  ): HTMLButtonElement {
    const slot = this.getSlot(slotName);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ins-btn${opts.variant === 'primary' ? ' is-primary' : opts.variant === 'subtle' ? ' is-subtle' : ''}`;
    btn.textContent = opts.label;
    btn.addEventListener('click', opts.onClick);
    slot.appendChild(btn);
    return btn;
  }

  private applyTab(): void {
    for (const [tab, btn] of this.tabButtons) {
      const active = tab === this.activeTab;
      btn.setAttribute('aria-selected', String(active));
      btn.classList.toggle('is-active', active);
    }
    for (const [tab, panel] of this.tabPanels) {
      panel.classList.toggle('hidden', tab !== this.activeTab);
    }
  }

  private applyVisibility(): void {
    this.root.classList.toggle('desktop-closed', !this.desktopOpen);
    document.body.classList.toggle('inspector-desktop-open', this.desktopOpen);
    this.root.dataset.sheet = this.mobileSheet;
    document.body.dataset.sheet = this.mobileSheet;
    this.openBtn?.classList.toggle('hidden', this.desktopOpen);
    if (this.sheetHandle) {
      const expanded = this.mobileSheet !== 'collapsed';
      this.sheetHandle.setAttribute('aria-expanded', String(expanded));
      const hint = this.sheetHandle.querySelector('.ins-grab-label');
      if (hint) {
        const collapsedHint = this.viewerMode === 'campus' ? 'Explore · Sun · Layers' : 'Explore · Sun · Interiors · Layers';
        hint.textContent = expanded ? 'Swipe or tap to resize · ✕ to close' : collapsedHint;
      }
    }
  }
}
