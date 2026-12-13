import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';
import type { ControlHandle } from '../ui/InspectorUI';
import type { Room } from '../core/types';
import type {
  CatalogItem,
  ClearanceWarning,
  DesignIndexEntry,
  FloorMaterialId,
  InteriorDesign,
  PlacedItem,
  RoomFinish,
  WallSide,
} from '../interiors/types';
import { checkClearances, itemColliderRects, itemFootprint, snapPosition } from '../interiors/placement';
import {
  editableDimToMetres,
  formatRoomDims,
  metresToEditableDim,
} from '../ui/units';
import {
  CATALOG_FILTER_TABS,
  FIT_COLOR_OK,
  evaluateItemLiveFit,
  filterCatalogItems,
  findSmartSpawnPosition,
  formatCatalogCardDims,
  renderCatalogItemSvg,
  stripCatalogBaseName,
  type CatalogFilterKey,
  type LiveFitEvaluation,
} from '../interiors/catalogUi';
import { buildProceduralItem, disposeObjectTree } from '../interiors/builders';
import { buildFinishesAndLighting, FLOOR_MATERIAL_LABELS } from '../interiors/finishes';
import { loadNormalizedGlb, resolveItemGlbUrl } from '../interiors/gltfLoader';
import {
  cloneDesign,
  loadStoredDesigns,
  parseImportedDesign,
  pruneStaleBuiltinOverrides,
  saveStoredDesigns,
  type StoredDesignsState,
} from '../interiors/storage';
import { DesignHistoryStack, designsAreEqual, matchHistoryShortcut } from '../interiors/history';
import {
  inferRoomIdAtPoint,
  isEmptyClickDeselect,
  projectAnchorToViewport,
} from '../interiors/floatingToolbarMath';

const FLOOR_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

/**
 * Phase 6: Customisable interiors layer.
 * - Standard furniture catalog + parametric built-ins + custom .glb/.gltf models
 * - Interactive place / drag-move / nudge / rotate / resize (mouse & touch)
 * - 5 cm grid + wall snapping, walk collision & live fit/clearance warnings
 * - Per-room floor finishes, opening-clipped wall paint & accent walls, false ceilings & cove lighting
 * - Named switchable designs persisted in localStorage + JSON import/export
 */
export class InteriorsLayer implements Layer {
  readonly id = 'interiors';
  private ctx!: LayerContext;

  private rootGroup = new THREE.Group();
  private itemsGroup = new THREE.Group();
  private finishesGroup: THREE.Group | null = null;
  private helpersGroup = new THREE.Group();
  private selectionBox: THREE.BoxHelper | null = null;
  private wallGuideLine: THREE.Line | null = null;
  private liveSelectedFit: LiveFitEvaluation | null = null;
  private lastLiveFitEvalMs = 0;

  private catalog: CatalogItem[] = [];
  private catalogById = new Map<string, CatalogItem>();
  private builtins = new Map<string, InteriorDesign>();
  private stored: StoredDesignsState = { activeId: 'bare-shell', designs: {} };
  private activeDesign!: InteriorDesign;

  private itemGroups = new Map<string, THREE.Group>();
  private ceilingObjects: THREE.Object3D[] = [];
  private interiorPickables: THREE.Object3D[] = [];
  private warnings: ClearanceWarning[] = [];

  visible = true;
  private editing = false;
  private snapEnabled = true;
  private selectedUid: string | null = null;
  private selectedRoomId = 'LIV';
  private catalogFilter: CatalogFilterKey = 'all';
  private activeTab: 'item' | 'finishes' | 'clearances' = 'item';
  private viewMode: 'walk' | 'orbit' = 'walk';

  private panel!: HTMLElement;
  private floatingBar: HTMLElement | null = null;
  private floatingBarSignature = '';
  private floatingAnchorVec = new THREE.Vector3();
  private lastFloatX = -9999;
  private lastFloatY = -9999;
  private emptyClickCandidate: { pointerId: number; x: number; y: number; startMs: number } | null = null;
  private designCtrl: ControlHandle<string> | null = null;
  private editToggleCtrl: ControlHandle<boolean> | null = null;
  private lightsToggleCtrl: ControlHandle<boolean> | null = null;
  private cctSliderCtrl: ControlHandle<number> | null = null;
  private intensitySliderCtrl: ControlHandle<number> | null = null;
  private moodButtons: { id: 'day' | 'evening' | 'night'; el: HTMLButtonElement }[] = [];
  private history = new DesignHistoryStack(30);
  private presetUndoBtn: HTMLButtonElement | null = null;
  private presetRedoBtn: HTMLButtonElement | null = null;
  private inlineDialogHost: HTMLElement | null = null;
  private inlineNoticeHost: HTMLElement | null = null;
  private colorGestureBefore: InteriorDesign | null = null;
  private guiState = {
    designId: 'bare-shell',
    editing: false,
    lightsOn: false,
    cctK: 3000,
    intensity: 1.0,
  };

  // Floor-plane dragging state
  private ray = new THREE.Raycaster();
  private dragState: {
    uid: string;
    pointerId: number;
    offsetX: number;
    offsetZ: number;
    moved: boolean;
    beforeDesign: InteriorDesign;
  } | null = null;
  private fileInputJson!: HTMLInputElement;
  private fileInputGlb!: HTMLInputElement;

  async init(ctx: LayerContext): Promise<void> {
    this.ctx = ctx;
    this.rootGroup.name = 'interiors';
    this.itemsGroup.name = 'interiors:items';
    this.helpersGroup.name = 'interiors:helpers';
    this.rootGroup.add(this.itemsGroup, this.helpersGroup);
    ctx.scene.add(this.rootGroup);

    this.panel = document.getElementById('interior-panel')!;
    this.floatingBar = document.getElementById('interior-item-bar');
    this.floatingBar?.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.createHiddenFileInputs();

    // Load shared furniture catalog & layout-specific preset designs (no-cache so deployed fixes load immediately)
    const fetchOpts: RequestInit = { cache: 'no-cache' };
    const [catRes, idxRes] = await Promise.all([
      fetch(ctx.sharedUrl('interiors/catalog.json'), fetchOpts),
      fetch(ctx.layoutUrl('interiors/designs.json'), fetchOpts),
    ]);
    if (!catRes.ok || !idxRes.ok) throw new Error('Could not load interior catalog or designs index');
    this.catalog = (await catRes.json()) as CatalogItem[];
    this.catalogById = new Map(this.catalog.map((c) => [c.id, c]));

    const index = (await idxRes.json()) as DesignIndexEntry[];
    const loaded = await Promise.all(
      index.map(async (entry) => {
        const r = await fetch(ctx.layoutUrl(`interiors/designs/${entry.file}`), fetchOpts);
        if (!r.ok) throw new Error(`Could not load interior design ${entry.file}`);
        return (await r.json()) as InteriorDesign;
      }),
    );
    for (const d of loaded) this.builtins.set(d.id, d);

    this.stored = loadStoredDesigns(ctx.config.storageKey);
    if (pruneStaleBuiltinOverrides(this.stored, this.builtins)) {
      saveStoredDesigns(this.stored, ctx.config.storageKey);
    }
    const initialId = this.getAllDesignEntries().some((e) => e.id === this.stored.activeId)
      ? this.stored.activeId
      : 'bare-shell';
    this.loadDesignById(initialId, false);

    // Track walk/orbit mode so false ceilings stay hidden in orbit/plan view
    ctx.bus.on('view:mode', ({ mode }) => {
      this.viewMode = mode;
      this.syncCeilingVisibility();
    });
    ctx.bus.on('units:changed', () => {
      this.refreshClearances();
      this.renderPanel();
    });

    this.setupGui();
    this.setupPointerEditing();
    this.setupKeyboardShortcuts();
    this.rebuildScene();
    this.renderPanel();
  }

  private createHiddenFileInputs(): void {
    this.fileInputJson = document.createElement('input');
    this.fileInputJson.type = 'file';
    this.fileInputJson.accept = '.json,application/json';
    this.fileInputJson.className = 'hidden';
    document.body.appendChild(this.fileInputJson);
    this.fileInputJson.addEventListener('change', async () => {
      const file = this.fileInputJson.files?.[0];
      this.fileInputJson.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const design = parseImportedDesign(text);
        this.stored.designs[design.id] = design;
        this.stored.activeId = design.id;
        saveStoredDesigns(this.stored, this.ctx.config.storageKey);
        this.loadDesignById(design.id, true);
        this.rebuildDesignDropdown();
        this.showInlineNotice(`Imported "${design.name}".`, 'ok');
      } catch (err) {
        this.showInlineNotice(
          `Could not import design JSON: ${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      }
    });

    this.fileInputGlb = document.createElement('input');
    this.fileInputGlb.type = 'file';
    this.fileInputGlb.accept = '.glb,.gltf';
    this.fileInputGlb.className = 'hidden';
    document.body.appendChild(this.fileInputGlb);
    this.fileInputGlb.addEventListener('change', () => {
      const file = this.fileInputGlb.files?.[0];
      this.fileInputGlb.value = '';
      if (!file) return;
      const url = URL.createObjectURL(file);
      const baseName = file.name.replace(/\.(glb|gltf)$/i, '');
      this.addCatalogItem('custom-glb', baseName, url);
    });
  }

  private getAllDesignEntries(): { id: string; name: string }[] {
    const map = new Map<string, string>();
    for (const [id, d] of this.builtins) map.set(id, d.name);
    for (const [id, d] of Object.entries(this.stored.designs)) map.set(id, d.name);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }

  private loadDesignById(id: string, persistActive = true): void {
    const saved = this.stored.designs[id];
    const builtin = this.builtins.get(id);
    const source = saved ?? builtin ?? this.builtins.get('bare-shell')!;
    this.activeDesign = cloneDesign(source);
    this.history.clear();
    this.colorGestureBefore = null;
    this.clearInlineDialog();
    this.selectedUid = null;
    this.guiState.designId = this.activeDesign.id;
    this.guiState.lightsOn = this.activeDesign.lighting.enabled;
    this.guiState.cctK = this.activeDesign.lighting.cctK;
    this.guiState.intensity = this.activeDesign.lighting.intensity;
    this.designCtrl?.setValue(this.activeDesign.id);
    this.lightsToggleCtrl?.setValue(this.guiState.lightsOn);
    this.cctSliderCtrl?.setValue(this.guiState.cctK);
    this.intensitySliderCtrl?.setValue(this.guiState.intensity);
    if (persistActive) {
      this.stored.activeId = this.activeDesign.id;
      saveStoredDesigns(this.stored, this.ctx.config.storageKey);
    }
    this.rebuildScene();
    this.syncHistoryButtons();
    this.renderPanel();
  }

  private persistCurrentDesign(): void {
    this.stored.activeId = this.activeDesign.id;
    this.stored.designs[this.activeDesign.id] = cloneDesign(this.activeDesign);
    saveStoredDesigns(this.stored, this.ctx.config.storageKey);
  }

  private setupGui(): void {
    const ui = this.ctx.ui;
    ui.addToggle('layers-toggles', {
      label: 'Interiors (furniture & finishes)',
      value: this.visible,
      onChange: (v) => {
        this.visible = v;
        this.rootGroup.visible = v;
        this.syncColliders();
        this.syncFloatingBar();
        this.syncLightingBroadcast();
        this.ctx.engine.invalidate();
      },
    });

    this.rebuildDesignDropdown();

    const presetActions = document.createElement('div');
    presetActions.className = 'ins-btn-row';
    const makeAction = (label: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ins-btn is-subtle';
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    };
    presetActions.append(
      makeAction('↶ Undo', () => this.performUndo()),
      makeAction('↷ Redo', () => this.performRedo()),
      makeAction('Save as…', () => this.saveAsNewDesign()),
      makeAction('Reset', () => this.resetCurrentDesign()),
      makeAction('Export', () => this.exportDesignJson()),
      makeAction('Import', () => this.fileInputJson.click()),
      makeAction('+ .glb', () => this.fileInputGlb.click()),
    );
    this.presetUndoBtn = presetActions.children[0] as HTMLButtonElement;
    this.presetRedoBtn = presetActions.children[1] as HTMLButtonElement;
    this.presetUndoBtn.title = 'Undo interior change (Ctrl+Z)';
    this.presetRedoBtn.title = 'Redo interior change (Ctrl+Y)';

    this.inlineDialogHost = document.createElement('div');
    this.inlineDialogHost.className = 'hidden';
    this.inlineNoticeHost = document.createElement('div');
    this.inlineNoticeHost.className = 'hidden';

    const designSlot = ui.getSlot('interiors-design');
    designSlot.append(presetActions, this.inlineDialogHost, this.inlineNoticeHost);
    this.syncHistoryButtons();

    // Day / Evening / Night lighting mood segmented control
    const moodTitle = document.createElement('h2');
    moodTitle.className = 'ins-section-title';
    moodTitle.textContent = 'Lighting & mood';
    const moodBar = document.createElement('div');
    moodBar.className = 'ins-seg';
    moodBar.setAttribute('role', 'group');
    moodBar.setAttribute('aria-label', 'Lighting mood presets');
    const moods: { id: 'day' | 'evening' | 'night'; label: string; minutes: number; lights: boolean }[] = [
      { id: 'day', label: 'Day', minutes: 9 * 60, lights: false },
      { id: 'evening', label: 'Evening', minutes: 19 * 60 + 30, lights: true },
      { id: 'night', label: 'Night', minutes: 21 * 60 + 30, lights: true },
    ];
    this.moodButtons = moods.map((m) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = m.label;
      if (m.id === 'day') btn.classList.add('is-active');
      btn.addEventListener('click', () => {
        this.setActiveMoodButton(m.id);
        this.previewLightingTime(m.minutes, m.lights);
      });
      moodBar.appendChild(btn);
      return { id: m.id, el: btn };
    });
    const lightSlot = ui.getSlot('interiors-lighting');
    lightSlot.append(moodTitle, moodBar);

    this.lightsToggleCtrl = ui.addToggle('interiors-lighting', {
      label: 'Interior lights',
      value: this.guiState.lightsOn,
      onChange: (v) => {
        this.recordUndoBeforeMutation();
        this.guiState.lightsOn = v;
        this.activeDesign.lighting.enabled = v;
        this.persistCurrentDesign();
        this.rebuildFinishesOnly();
        this.renderPanel();
      },
    });
    this.cctSliderCtrl = ui.addSlider('interiors-lighting', {
      label: 'Light warmth',
      min: 2200,
      max: 6000,
      step: 100,
      value: this.guiState.cctK,
      format: (v) => `${v} K`,
      onChange: (v) => {
        this.guiState.cctK = v;
        this.activeDesign.lighting.cctK = v;
        this.persistCurrentDesign();
        this.rebuildFinishesOnly();
      },
    });
    this.intensitySliderCtrl = ui.addSlider('interiors-lighting', {
      label: 'Light brightness',
      min: 0.2,
      max: 1.5,
      step: 0.05,
      value: this.guiState.intensity,
      format: (v) => `${Math.round(v * 100)}%`,
      onChange: (v) => {
        this.guiState.intensity = v;
        this.activeDesign.lighting.intensity = v;
        this.persistCurrentDesign();
        this.rebuildFinishesOnly();
      },
    });

    const editorSlot = ui.getSlot('interiors-editor');
    this.editToggleCtrl = ui.addToggle('interiors-editor', {
      label: 'Edit furniture & finishes (E)',
      hint: 'Drag, rotate, resize & check clearances',
      value: this.guiState.editing,
      onChange: (v) => this.setEditing(v),
    });
    // Place the embedded editor panel cleanly below the Edit toggle
    editorSlot.appendChild(this.panel);
  }

  private setActiveMoodButton(active: 'day' | 'evening' | 'night'): void {
    for (const m of this.moodButtons) {
      m.el.classList.toggle('is-active', m.id === active);
    }
  }

  private rebuildDesignDropdown(): void {
    const options = this.getAllDesignEntries().map((e) => ({ label: e.name, value: e.id }));
    if (this.designCtrl) {
      this.designCtrl.setOptions?.(options);
      this.designCtrl.setValue(this.activeDesign.id);
      return;
    }
    this.designCtrl = this.ctx.ui.addSelect('interiors-design', {
      label: 'Design preset',
      options,
      value: this.activeDesign.id,
      onChange: (id) => this.loadDesignById(id, true),
    });
  }

  private previewLightingTime(minutes: number, enableLights: boolean): void {
    this.activeDesign.lighting.enabled = enableLights;
    this.guiState.lightsOn = enableLights;
    this.lightsToggleCtrl?.setValue(enableLights);
    // If bare shell has no fixtures yet, add default room downlights so night preview illuminates cleanly
    if (enableLights && this.activeDesign.lighting.fixtures.length === 0) {
      const sch = this.builtins.get('schedule-c');
      if (sch) this.activeDesign.lighting.fixtures = cloneDesign(sch).lighting.fixtures;
    }
    this.persistCurrentDesign();
    this.rebuildFinishesOnly();
    this.ctx.bus.emit('sun:setTime', { minutes });
    this.renderPanel();
  }

  private recordUndoBeforeMutation(): void {
    this.history.pushBeforeState(this.activeDesign);
    this.syncHistoryButtons();
  }

  private syncHistoryButtons(): void {
    const canU = this.history.canUndo();
    const canR = this.history.canRedo();
    if (this.presetUndoBtn) {
      this.presetUndoBtn.disabled = !canU;
      this.presetUndoBtn.title = canU ? `Undo (${this.history.undoCount()}) · Ctrl+Z` : 'Nothing to undo';
    }
    if (this.presetRedoBtn) {
      this.presetRedoBtn.disabled = !canR;
      this.presetRedoBtn.title = canR ? `Redo (${this.history.redoCount()}) · Ctrl+Y` : 'Nothing to redo';
    }
  }

  private applyRestoredDesign(restored: InteriorDesign): void {
    this.activeDesign = restored;
    if (this.selectedUid && !this.activeDesign.items.some((i) => i.uid === this.selectedUid)) {
      this.selectedUid = null;
    }
    this.guiState.lightsOn = this.activeDesign.lighting.enabled;
    this.guiState.cctK = this.activeDesign.lighting.cctK;
    this.guiState.intensity = this.activeDesign.lighting.intensity;
    this.lightsToggleCtrl?.setValue(this.guiState.lightsOn);
    this.cctSliderCtrl?.setValue(this.guiState.cctK);
    this.intensitySliderCtrl?.setValue(this.guiState.intensity);
    this.persistCurrentDesign();
    this.rebuildScene();
    this.syncHistoryButtons();
    this.renderPanel();
    this.ctx.engine.invalidate();
  }

  performUndo(): boolean {
    const prev = this.history.undo(this.activeDesign);
    if (!prev) return false;
    this.applyRestoredDesign(prev);
    return true;
  }

  performRedo(): boolean {
    const next = this.history.redo(this.activeDesign);
    if (!next) return false;
    this.applyRestoredDesign(next);
    return true;
  }

  private clearInlineDialog(): void {
    if (!this.inlineDialogHost) return;
    this.inlineDialogHost.innerHTML = '';
    this.inlineDialogHost.className = 'hidden';
  }

  private showInlineNotice(message: string, kind: 'ok' | 'error'): void {
    if (!this.inlineNoticeHost) return;
    this.inlineNoticeHost.className = `int-inline-notice ${kind === 'error' ? 'is-error' : 'is-ok'}`;
    this.inlineNoticeHost.innerHTML =
      `<span>${this.escape(message)}</span>` +
      `<button type="button" aria-label="Dismiss message" title="Dismiss">✕</button>`;
    this.inlineNoticeHost.querySelector('button')?.addEventListener('click', () => {
      if (this.inlineNoticeHost) {
        this.inlineNoticeHost.innerHTML = '';
        this.inlineNoticeHost.className = 'hidden';
      }
    });
  }

  private saveAsNewDesign(): void {
    if (!this.inlineDialogHost) return;
    const defaultName = `${this.activeDesign.name} (copy)`;
    this.inlineDialogHost.className = 'int-inline-dialog';
    this.inlineDialogHost.innerHTML =
      `<div>Save current layout as a new preset:</div>` +
      `<div class="int-inline-dialog-row">` +
      `<input type="text" data-save-as-input value="${this.escape(defaultName)}" aria-label="New interior design name" />` +
      `<button type="button" class="ins-btn is-primary" data-save-as-confirm>Save</button>` +
      `<button type="button" class="ins-btn is-subtle" data-save-as-cancel>Cancel</button>` +
      `</div>`;

    const input = this.inlineDialogHost.querySelector<HTMLInputElement>('[data-save-as-input]');
    const commit = () => {
      const name = input?.value.trim();
      if (!name) return;
      const id = `custom-${Date.now().toString(36)}`;
      const copy = cloneDesign(this.activeDesign);
      copy.id = id;
      copy.name = name;
      copy.builtin = false;
      this.stored.designs[id] = copy;
      this.stored.activeId = id;
      saveStoredDesigns(this.stored, this.ctx.config.storageKey);
      this.clearInlineDialog();
      this.loadDesignById(id, true);
      this.rebuildDesignDropdown();
      this.showInlineNotice(`Saved "${name}".`, 'ok');
    };

    this.inlineDialogHost.querySelector('[data-save-as-confirm]')?.addEventListener('click', commit);
    this.inlineDialogHost.querySelector('[data-save-as-cancel]')?.addEventListener('click', () => this.clearInlineDialog());
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.clearInlineDialog();
      }
    });
    input?.focus();
    input?.select();
  }

  private resetCurrentDesign(): void {
    const builtin = this.builtins.get(this.activeDesign.id);
    if (builtin) {
      if (designsAreEqual(this.activeDesign, builtin)) {
        this.showInlineNotice(`"${builtin.name}" is already at factory defaults.`, 'ok');
        return;
      }
      if (!this.inlineDialogHost) return;
      this.inlineDialogHost.className = 'int-inline-dialog';
      this.inlineDialogHost.innerHTML =
        `<div>Reset <strong>${this.escape(builtin.name)}</strong> to factory preset? (You can Undo)</div>` +
        `<div class="int-inline-dialog-row">` +
        `<button type="button" class="ins-btn is-primary" data-reset-confirm>Reset preset</button>` +
        `<button type="button" class="ins-btn is-subtle" data-reset-cancel>Cancel</button>` +
        `</div>`;
      this.inlineDialogHost.querySelector('[data-reset-confirm]')?.addEventListener('click', () => {
        this.recordUndoBeforeMutation();
        delete this.stored.designs[this.activeDesign.id];
        saveStoredDesigns(this.stored, this.ctx.config.storageKey);
        this.clearInlineDialog();
        this.applyRestoredDesign(cloneDesign(builtin));
        this.showInlineNotice(`Reset "${builtin.name}" (press Undo to restore).`, 'ok');
      });
      this.inlineDialogHost.querySelector('[data-reset-cancel]')?.addEventListener('click', () => this.clearInlineDialog());
      return;
    }

    if (!this.inlineDialogHost) return;
    const customName = this.activeDesign.name;
    this.inlineDialogHost.className = 'int-inline-dialog is-danger';
    this.inlineDialogHost.innerHTML =
      `<div>Delete custom design <strong>${this.escape(customName)}</strong>?</div>` +
      `<div class="int-inline-dialog-row">` +
      `<button type="button" class="ins-btn is-primary" data-del-design-confirm>Delete</button>` +
      `<button type="button" class="ins-btn is-subtle" data-del-design-cancel>Cancel</button>` +
      `</div>`;
    this.inlineDialogHost.querySelector('[data-del-design-confirm]')?.addEventListener('click', () => {
      delete this.stored.designs[this.activeDesign.id];
      this.stored.activeId = 'bare-shell';
      saveStoredDesigns(this.stored, this.ctx.config.storageKey);
      this.clearInlineDialog();
      this.loadDesignById('bare-shell', true);
      this.rebuildDesignDropdown();
      this.showInlineNotice(`Deleted "${customName}".`, 'ok');
    });
    this.inlineDialogHost.querySelector('[data-del-design-cancel]')?.addEventListener('click', () => this.clearInlineDialog());
  }

  private exportDesignJson(): void {
    const blob = new Blob([JSON.stringify(this.activeDesign, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.ctx.config.slug || 'layout'}-${this.activeDesign.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  setEditing(on: boolean): void {
    this.editing = on;
    this.guiState.editing = on;
    this.editToggleCtrl?.setValue(on);
    this.panel.classList.toggle('hidden', !on);
    document.body.classList.toggle('editing-interiors', on);
    this.ctx.bus.emit('interaction:suppressPointerLock', { source: 'interiors-edit', suppressed: on });
    if (on) {
      this.syncRoomFromPoint(this.ctx.camera.position.x, this.ctx.camera.position.z);
      this.ctx.ui.setActiveTab('interiors', true);
    }
    if (on && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    if (!on) {
      this.selectedUid = null;
      this.endDrag();
    }
    this.rebuildHelpers();
    this.renderPanel();
    this.ctx.engine.invalidate();
  }

  private syncRoomFromPoint(x: number, z: number): void {
    const rid = inferRoomIdAtPoint(x, z, this.ctx.data.rooms);
    if (rid) this.selectedRoomId = rid;
  }

  deselectItem(): void {
    if (!this.selectedUid) return;
    this.selectedUid = null;
    this.endDrag();
    this.rebuildHelpers();
    this.renderPanel();
    this.ctx.engine.invalidate();
  }

  /** Snapshot current interior design state for URL sharing. */
  getShareState(): { designId: string; lightsOn: boolean; customDesign?: InteriorDesign } {
    const builtin = this.builtins.get(this.activeDesign.id);
    // `lightsOn` is encoded separately in `&lit=0|1`, so toggling lights alone keeps the URL tiny
    const sameAsBuiltin =
      builtin !== undefined &&
      JSON.stringify({ ...this.activeDesign, lighting: { ...this.activeDesign.lighting, enabled: builtin.lighting.enabled } }) ===
        JSON.stringify(builtin);
    return {
      designId: this.activeDesign.id,
      lightsOn: this.activeDesign.lighting.enabled,
      customDesign: sameAsBuiltin ? undefined : cloneDesign(this.activeDesign),
    };
  }

  /** Restore a built-in design or a compressed custom design decoded from a shared URL hash. */
  applySharedDesign(opts: { designId?: string; lightsOn?: boolean; customDesign?: InteriorDesign }): { loadedCustom: boolean } {
    let loadedCustom = false;
    if (opts.customDesign) {
      this.activeDesign = cloneDesign(opts.customDesign);
      this.selectedUid = null;
      this.guiState.designId = this.activeDesign.id;
      loadedCustom = true;
    } else if (opts.designId && (this.builtins.has(opts.designId) || this.stored.designs[opts.designId])) {
      this.loadDesignById(opts.designId, false);
    }
    if (opts.lightsOn !== undefined) {
      this.activeDesign.lighting.enabled = opts.lightsOn;
    }
    this.guiState.lightsOn = this.activeDesign.lighting.enabled;
    this.guiState.cctK = this.activeDesign.lighting.cctK;
    this.guiState.intensity = this.activeDesign.lighting.intensity;
    this.lightsToggleCtrl?.setValue(this.guiState.lightsOn);
    this.cctSliderCtrl?.setValue(this.guiState.cctK);
    this.intensitySliderCtrl?.setValue(this.guiState.intensity);
    this.rebuildScene();
    this.renderPanel();
    return { loadedCustom };
  }

  /** Save a shared custom design received via URL into localStorage under the user's named designs. */
  saveCurrentSharedDesign(): string {
    const copy = cloneDesign(this.activeDesign);
    const id = `shared-${Date.now().toString(36)}`;
    copy.id = id;
    copy.builtin = false;
    if (!copy.name || copy.name === 'Bare shell (empty)') copy.name = 'Shared design';
    this.stored.designs[id] = copy;
    this.stored.activeId = id;
    saveStoredDesigns(this.stored, this.ctx.config.storageKey);
    this.loadDesignById(id, true);
    this.rebuildDesignDropdown();
    return copy.name;
  }

  // ------------------------------------------------------------------ 3D Scene Building

  private rebuildScene(): void {
    this.clearItems();
    this.rebuildFinishesOnly();

    for (const item of this.activeDesign.items) {
      this.spawnItemMesh(item);
    }
    this.syncColliders();
    this.refreshClearances();
    this.rebuildHelpers();
  }

  private clearItems(): void {
    // Remove previous interior meshes from world.pickable
    if (this.interiorPickables.length > 0) {
      const set = new Set(this.interiorPickables);
      this.ctx.world.pickable = this.ctx.world.pickable.filter((o) => !set.has(o));
      this.interiorPickables = [];
    }
    for (const grp of this.itemGroups.values()) {
      this.itemsGroup.remove(grp);
      disposeObjectTree(grp);
    }
    this.itemGroups.clear();
  }

  private spawnItemMesh(item: PlacedItem): void {
    const cat = this.catalogById.get(item.catalogId);
    const kind = cat?.model ?? 'coffee-table';
    const grp = buildProceduralItem(kind, item);
    const y = item.y ?? cat?.elevationM ?? 0;
    grp.position.set(item.x, y, item.z);
    grp.rotation.y = -THREE.MathUtils.degToRad(item.rotationDeg);
    grp.userData.interiorUid = item.uid;
    grp.traverse((obj) => {
      obj.userData.interiorUid = item.uid;
      if ((obj as THREE.Mesh).isMesh) {
        this.ctx.world.pickable.push(obj);
        this.interiorPickables.push(obj);
      }
    });
    this.itemsGroup.add(grp);
    this.itemGroups.set(item.uid, grp);

    // If custom .glb URL or catalog defaultGlb is configured, load & hot-swap geometry cleanly
    const glbUrl = resolveItemGlbUrl(item, cat, (rel) => this.ctx.sharedUrl(rel).href);
    if (glbUrl) {
      void loadNormalizedGlb(glbUrl, item)
        .then((glbGroup) => {
          const current = this.itemGroups.get(item.uid);
          if (current !== grp) return;
          const replaced = new Set<THREE.Object3D>();
          while (current.children.length > 0) {
            const ch = current.children[0];
            ch.traverse((o) => replaced.add(o));
            current.remove(ch);
            disposeObjectTree(ch);
          }
          if (replaced.size > 0) {
            this.ctx.world.pickable = this.ctx.world.pickable.filter((o) => !replaced.has(o));
            this.interiorPickables = this.interiorPickables.filter((o) => !replaced.has(o));
          }
          glbGroup.traverse((obj) => {
            obj.userData.interiorUid = item.uid;
            if ((obj as THREE.Mesh).isMesh) {
              this.ctx.world.pickable.push(obj);
              this.interiorPickables.push(obj);
            }
          });
          current.add(glbGroup);
          if (this.selectedUid === item.uid) this.rebuildHelpers();
          this.ctx.engine.invalidate();
        })
        .catch((err) => console.warn('Failed to load GLB:', err));
    }
  }

  private rebuildSingleItem(uid: string): void {
    const item = this.activeDesign.items.find((i) => i.uid === uid);
    if (!item) return;
    const old = this.itemGroups.get(uid);
    if (old) {
      const removed = new Set<THREE.Object3D>();
      old.traverse((o) => removed.add(o));
      this.ctx.world.pickable = this.ctx.world.pickable.filter((o) => !removed.has(o));
      this.interiorPickables = this.interiorPickables.filter((o) => !removed.has(o));
      this.itemsGroup.remove(old);
      disposeObjectTree(old);
      this.itemGroups.delete(uid);
    }
    this.spawnItemMesh(item);
    this.syncColliders();
    this.refreshClearances();
    this.rebuildHelpers();
  }

  private rebuildFinishesOnly(): void {
    // Unregister previous ceiling objects from hideInOrbit
    if (this.ceilingObjects.length > 0) {
      const set = new Set(this.ceilingObjects);
      this.ctx.world.hideInOrbit = this.ctx.world.hideInOrbit.filter((o) => !set.has(o));
      this.ceilingObjects = [];
    }
    if (this.finishesGroup) {
      this.rootGroup.remove(this.finishesGroup);
      disposeObjectTree(this.finishesGroup);
      this.finishesGroup = null;
    }
    const built = buildFinishesAndLighting(
      this.ctx.data,
      this.activeDesign.finishes,
      this.activeDesign.lighting,
      this.ctx.config.building,
    );
    this.finishesGroup = built.group;
    this.ceilingObjects = built.ceilingObjects;
    this.rootGroup.add(this.finishesGroup);
    this.ctx.world.hideInOrbit.push(...this.ceilingObjects);
    this.syncCeilingVisibility();
    this.syncLightingBroadcast();
  }

  private syncLightingBroadcast(): void {
    const enabled = this.visible && this.activeDesign.lighting.enabled;
    this.ctx.world.interiorLightsOn = enabled;
    this.ctx.bus.emit('lighting:interior', {
      enabled,
      cctK: this.activeDesign.lighting.cctK,
      intensity: this.activeDesign.lighting.intensity,
    });
  }

  private syncCeilingVisibility(): void {
    const show = this.viewMode === 'walk';
    for (const o of this.ceilingObjects) o.visible = show;
  }

  private syncColliders(): void {
    this.ctx.world.colliders = this.ctx.world.colliders.filter((c) => !c.id.startsWith('interior:'));
    if (!this.visible) return;
    for (const item of this.activeDesign.items) {
      const cat = this.catalogById.get(item.catalogId);
      const y0 = item.y ?? cat?.elevationM ?? 0;
      if (cat?.wallMounted || cat?.walkThrough || y0 >= 0.9) continue;
      const rects = itemColliderRects(item, cat?.model);
      rects.forEach((fp, idx) => {
        this.ctx.world.colliders.push({
          id: rects.length === 1 ? `interior:${item.uid}` : `interior:${item.uid}:${idx}`,
          x0: fp.x0,
          x1: fp.x1,
          z0: fp.z0,
          z1: fp.z1,
          yMin: y0,
          yMax: y0 + item.height,
        });
      });
    }
  }

  private refreshClearances(): void {
    this.warnings = checkClearances(this.activeDesign.items, this.catalogById, this.ctx.data, this.ctx.units);
  }

  private rebuildHelpers(): void {
    while (this.helpersGroup.children.length > 0) {
      const ch = this.helpersGroup.children[0];
      this.helpersGroup.remove(ch);
      disposeObjectTree(ch);
    }
    this.selectionBox = null;
    this.wallGuideLine = null;
    this.liveSelectedFit = null;

    if (!this.editing) {
      this.syncFloatingBar();
      return;
    }

    // Highlight selected item with a live fit-colored bounding box (green = clear, amber = tight/door, red = collision)
    if (this.selectedUid) {
      const grp = this.itemGroups.get(this.selectedUid);
      if (grp) {
        this.liveSelectedFit = evaluateItemLiveFit(
          this.selectedUid,
          this.activeDesign.items,
          this.catalogById,
          this.ctx.data,
          this.ctx.units,
        );
        const boxColor = this.liveSelectedFit?.boxHex ?? FIT_COLOR_OK;
        this.selectionBox = new THREE.BoxHelper(grp, boxColor);
        this.helpersGroup.add(this.selectionBox);

        const guideGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0.03, 0),
          new THREE.Vector3(0, 0.03, 0),
        ]);
        this.wallGuideLine = new THREE.Line(
          guideGeo,
          new THREE.LineBasicMaterial({ color: boxColor, depthTest: false }),
        );
        this.wallGuideLine.renderOrder = 13;
        this.wallGuideLine.visible = false;
        this.helpersGroup.add(this.wallGuideLine);
        this.syncWallGuideGeometry();
      }
    }

    // Draw crisp floor footprint rings around any item with a clearance warning/error
    const warned = new Map<string, 'error' | 'warning'>();
    for (const w of this.warnings) {
      const cur = warned.get(w.itemUid);
      if (!cur || w.severity === 'error') warned.set(w.itemUid, w.severity);
    }
    for (const [uid, sev] of warned) {
      const item = this.activeDesign.items.find((i) => i.uid === uid);
      if (!item) continue;
      const fp = itemFootprint(item);
      const pts = [
        new THREE.Vector3(fp.x0, 0.02, fp.z0),
        new THREE.Vector3(fp.x1, 0.02, fp.z0),
        new THREE.Vector3(fp.x1, 0.02, fp.z1),
        new THREE.Vector3(fp.x0, 0.02, fp.z1),
        new THREE.Vector3(fp.x0, 0.02, fp.z0),
      ];
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: sev === 'error' ? 0xef4444 : 0xf59e0b, depthTest: false }),
      );
      line.renderOrder = 12;
      this.helpersGroup.add(line);
    }

    this.syncFloatingBar();
  }

  private syncWallGuideGeometry(): void {
    if (!this.wallGuideLine) return;
    const guide = this.liveSelectedFit?.wallGuide;
    if (!guide || guide.distanceM <= 0.03) {
      this.wallGuideLine.visible = false;
      return;
    }
    const pos = this.wallGuideLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, guide.from[0], 0.03, guide.from[1]);
    pos.setXYZ(1, guide.to[0], 0.03, guide.to[1]);
    pos.needsUpdate = true;
    const mat = this.wallGuideLine.material as THREE.LineBasicMaterial;
    mat.color.setHex(this.liveSelectedFit?.boxHex ?? FIT_COLOR_OK);
    this.wallGuideLine.visible = true;
  }

  private updateLiveDragFeedback(uid: string): void {
    const now = performance.now();
    if (now - this.lastLiveFitEvalMs < 32) return;
    this.lastLiveFitEvalMs = now;

    const fit = evaluateItemLiveFit(uid, this.activeDesign.items, this.catalogById, this.ctx.data, this.ctx.units);
    this.liveSelectedFit = fit;
    if (!fit) return;

    if (this.selectionBox) {
      (this.selectionBox.material as THREE.LineBasicMaterial).color.setHex(fit.boxHex);
    }
    this.syncWallGuideGeometry();

    const pill = this.panel.querySelector<HTMLElement>('[data-live-fit-pill]');
    if (pill) {
      pill.className = `int-live-fit is-${fit.status}`;
      pill.textContent = fit.summary;
    }
    const coordsEl = this.panel.querySelector<HTMLElement>('[data-selected-dims]');
    const item = this.activeDesign.items.find((i) => i.uid === uid);
    if (coordsEl && item) {
      coordsEl.textContent = `${formatRoomDims(item.width, item.depth, this.ctx.units)} · ${item.rotationDeg}°`;
    }
    const floatDot = this.floatingBar?.querySelector<HTMLElement>('[data-float-dot]');
    if (floatDot) {
      floatDot.className = `int-float-dot is-${fit.status}`;
    }
    this.updateFloatingBarPosition();
  }

  private syncFloatingBar(): void {
    const bar = this.floatingBar;
    if (!bar) return;
    if (!this.editing || !this.visible || !this.selectedUid) {
      bar.classList.add('hidden');
      this.floatingBarSignature = '';
      this.lastFloatX = -9999;
      this.lastFloatY = -9999;
      return;
    }

    const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
    if (!item) {
      bar.classList.add('hidden');
      this.floatingBarSignature = '';
      return;
    }

    const cat = this.catalogById.get(item.catalogId);
    const isLSofa = cat?.model === 'l-sofa';
    const labelText = item.label ?? stripCatalogBaseName(cat?.name ?? item.catalogId);
    const fitStatus = this.liveSelectedFit?.status ?? 'ok';
    const sig = `${item.uid}|${labelText}|${isLSofa ? item.chaiseSide ?? 'left' : ''}`;

    if (this.floatingBarSignature !== sig) {
      this.floatingBarSignature = sig;
      const chaiseHtml = isLSofa
        ? `<button type="button" class="int-float-btn" data-float-chaise title="Flip sectional chaise wing">⇄ L/R</button>`
        : '';
      bar.innerHTML =
        `<span class="int-float-label" title="${this.escape(labelText)}">` +
        `<span class="int-float-dot is-${fitStatus}" data-float-dot></span>` +
        `${this.escape(labelText)}` +
        `</span>` +
        `<button type="button" class="int-float-btn" data-float-rot="-45" title="Rotate -45°">⟲ 45°</button>` +
        `<button type="button" class="int-float-btn" data-float-rot="90" title="Rotate +90° (R)">⟳ 90°</button>` +
        chaiseHtml +
        `<button type="button" class="int-float-btn" data-float-dup title="Duplicate item">Copy</button>` +
        `<button type="button" class="int-float-btn is-danger" data-float-del title="Delete item (Del)" aria-label="Delete item">🗑</button>` +
        `<button type="button" class="int-float-btn is-muted" data-float-deselect title="Deselect (Esc)" aria-label="Deselect item">✕</button>`;

      bar.querySelectorAll<HTMLButtonElement>('[data-float-rot]').forEach((b) =>
        b.addEventListener('click', () => this.rotateSelected(Number(b.dataset.floatRot))),
      );
      bar.querySelector('[data-float-chaise]')?.addEventListener('click', () => this.flipSelectedChaise());
      bar.querySelector('[data-float-dup]')?.addEventListener('click', () => this.duplicateSelected());
      bar.querySelector('[data-float-del]')?.addEventListener('click', () => this.deleteSelected());
      bar.querySelector('[data-float-deselect]')?.addEventListener('click', () => this.deselectItem());
    } else {
      const floatDot = bar.querySelector<HTMLElement>('[data-float-dot]');
      if (floatDot) floatDot.className = `int-float-dot is-${fitStatus}`;
    }

    this.updateFloatingBarPosition();
  }

  private updateFloatingBarPosition(): void {
    const bar = this.floatingBar;
    if (!bar || !this.editing || !this.visible || !this.selectedUid) return;
    const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
    if (!item) {
      bar.classList.add('hidden');
      return;
    }

    const cat = this.catalogById.get(item.catalogId);
    const yBase = item.y ?? cat?.elevationM ?? 0;
    this.floatingAnchorVec.set(item.x, yBase + item.height + 0.14, item.z);
    this.floatingAnchorVec.project(this.ctx.camera);

    const projected = projectAnchorToViewport(
      this.floatingAnchorVec.x,
      this.floatingAnchorVec.y,
      this.floatingAnchorVec.z,
      window.innerWidth,
      window.innerHeight,
    );

    if (!projected.visible) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');
    if (projected.x !== this.lastFloatX || projected.y !== this.lastFloatY) {
      this.lastFloatX = projected.x;
      this.lastFloatY = projected.y;
      bar.style.transform = `translate3d(${projected.x}px, ${projected.y}px, 0) translate(-50%, -100%)`;
    }
  }

  // ------------------------------------------------------------------ Interactive Editing (Mouse & Touch)

  private setupPointerEditing(): void {
    const dom = this.ctx.renderer.domElement;

    const getNdc = (e: PointerEvent): THREE.Vector2 => {
      const rect = dom.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    };

    const rayToFloor = (e: PointerEvent): THREE.Vector3 | null => {
      this.ray.setFromCamera(getNdc(e), this.ctx.camera);
      const hit = new THREE.Vector3();
      return this.ray.ray.intersectPlane(FLOOR_PLANE, hit) ? hit : null;
    };

    dom.addEventListener('pointerdown', (e) => {
      if (!this.editing || !this.visible) return;
      if (document.pointerLockElement === dom) return;
      if (e.pointerType !== 'touch' && e.button !== 0) return;

      this.ray.setFromCamera(getNdc(e), this.ctx.camera);
      const roots = Array.from(this.itemGroups.values());
      const hits = this.ray.intersectObjects(roots, true);
      if (hits.length === 0) {
        this.emptyClickCandidate = this.selectedUid
          ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY, startMs: performance.now() }
          : null;
        return;
      }
      this.emptyClickCandidate = null;

      const uid = hits[0].object.userData.interiorUid as string | undefined;
      if (!uid) return;
      const item = this.activeDesign.items.find((i) => i.uid === uid);
      if (!item) return;

      this.selectedUid = uid;
      this.syncRoomFromPoint(item.x, item.z);
      this.activeTab = 'item';
      this.rebuildHelpers();
      this.renderPanel();
      this.ctx.engine.invalidate();

      const floorPt = rayToFloor(e);
      if (floorPt) {
        this.dragState = {
          uid,
          pointerId: e.pointerId,
          offsetX: item.x - floorPt.x,
          offsetZ: item.z - floorPt.z,
          moved: false,
          beforeDesign: cloneDesign(this.activeDesign),
        };
        this.ctx.bus.emit('interaction:lock', { locked: true });
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
      const item = this.activeDesign.items.find((i) => i.uid === this.dragState!.uid);
      if (!item) return;
      const floorPt = rayToFloor(e);
      if (!floorPt) return;

      let nx = floorPt.x + this.dragState.offsetX;
      let nz = floorPt.z + this.dragState.offsetZ;
      if (this.snapEnabled) {
        const s = snapPosition(nx, nz, item.width, item.depth, item.rotationDeg, this.ctx.data.walls);
        nx = s.x;
        nz = s.z;
      } else {
        nx = Number(nx.toFixed(3));
        nz = Number(nz.toFixed(3));
      }
      if (Math.abs(nx - item.x) > 0.001 || Math.abs(nz - item.z) > 0.001) {
        this.dragState.moved = true;
        item.x = nx;
        item.z = nz;
        const grp = this.itemGroups.get(item.uid);
        if (grp) {
          grp.position.x = nx;
          grp.position.z = nz;
          this.selectionBox?.update();
        }
        this.updateLiveDragFeedback(item.uid);
        this.ctx.engine.invalidate();
      }
    });

    const onUp = (e: PointerEvent) => {
      if (this.emptyClickCandidate && e.pointerId === this.emptyClickCandidate.pointerId) {
        const cand = this.emptyClickCandidate;
        this.emptyClickCandidate = null;
        if (isEmptyClickDeselect(cand.x, cand.y, e.clientX, e.clientY, performance.now() - cand.startMs)) {
          this.deselectItem();
        }
      }
      if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
      const moved = this.dragState.moved;
      const draggedUid = this.dragState.uid;
      const beforeDesign = this.dragState.beforeDesign;
      this.endDrag();
      if (moved) {
        const movedItem = this.activeDesign.items.find((i) => i.uid === draggedUid);
        if (movedItem) this.syncRoomFromPoint(movedItem.x, movedItem.z);
        this.history.commitGesture(beforeDesign, this.activeDesign);
        this.syncHistoryButtons();
        this.persistCurrentDesign();
        this.syncColliders();
        this.refreshClearances();
        this.rebuildHelpers();
        this.renderPanel();
      }
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', (e) => {
      this.emptyClickCandidate = null;
      onUp(e);
    });
  }

  private endDrag(): void {
    if (!this.dragState) return;
    this.dragState = null;
    this.ctx.bus.emit('interaction:lock', { locked: false });
  }

  private setupKeyboardShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      const histAction = matchHistoryShortcut(e);
      if (histAction && this.visible) {
        const panelOpen = Boolean(document.querySelector('[data-ins-panel="interiors"]:not(.hidden)'));
        if (this.editing || panelOpen) {
          e.preventDefault();
          if (histAction === 'undo') this.performUndo();
          else this.performRedo();
          return;
        }
      }

      if (e.code === 'KeyE' && !e.ctrlKey && !e.metaKey) {
        this.setEditing(!this.editing);
      } else if (this.editing && this.selectedUid && e.key === 'Escape' && !document.pointerLockElement) {
        this.deselectItem();
      } else if (this.editing && this.selectedUid && e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) {
        this.rotateSelected(45);
      } else if (this.editing && this.selectedUid && (e.code === 'Delete' || e.code === 'Backspace')) {
        this.deleteSelected();
      }
    });
  }

  // ------------------------------------------------------------------ Item Mutations

  private findTargetRoomForPlacement(): Room {
    const cam = this.ctx.camera.position;
    const camRoom = this.ctx.data.rooms.find((r) => cam.x >= r.x0 && cam.x <= r.x1 && cam.z >= r.z0 && cam.z <= r.z1);
    if (camRoom) return camRoom;
    return (
      this.ctx.data.rooms.find((r) => r.id === this.selectedRoomId) ??
      this.ctx.data.rooms.find((r) => r.id === 'LIV') ??
      this.ctx.data.rooms[0]
    );
  }

  private addCatalogItem(catalogId: string, customLabel?: string, glbUrl?: string): void {
    const cat = this.catalogById.get(catalogId);
    if (!cat) return;
    this.recordUndoBeforeMutation();
    const room = this.findTargetRoomForPlacement();
    const pos = findSmartSpawnPosition(cat, room, this.activeDesign.items, this.catalogById, this.ctx.data);
    const uid = `it-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
    const item: PlacedItem = {
      uid,
      catalogId: cat.id,
      label: customLabel ?? stripCatalogBaseName(cat.name),
      x: pos.x,
      z: pos.z,
      y: cat.elevationM,
      rotationDeg: 0,
      width: cat.size[0],
      depth: cat.size[1],
      height: cat.size[2],
      color: cat.color,
      secondaryColor: cat.secondaryColor,
      glbUrl,
    };
    this.activeDesign.items.push(item);
    this.selectedUid = uid;
    this.syncRoomFromPoint(item.x, item.z);
    this.activeTab = 'item';
    this.spawnItemMesh(item);
    this.persistCurrentDesign();
    this.syncColliders();
    this.refreshClearances();
    this.rebuildHelpers();
    this.renderPanel();
  }

  private nudgeSelected(dx: number, dz: number): void {
    const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
    if (!item) return;
    this.recordUndoBeforeMutation();
    item.x = Number((item.x + dx).toFixed(3));
    item.z = Number((item.z + dz).toFixed(3));
    const grp = this.itemGroups.get(item.uid);
    if (grp) {
      grp.position.x = item.x;
      grp.position.z = item.z;
    }
    this.persistCurrentDesign();
    this.syncColliders();
    this.refreshClearances();
    this.rebuildHelpers();
    this.renderPanel();
  }

  private rotateSelected(deltaDeg: number): void {
    const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
    if (!item) return;
    this.recordUndoBeforeMutation();
    item.rotationDeg = (((item.rotationDeg + deltaDeg) % 360) + 360) % 360;
    const grp = this.itemGroups.get(item.uid);
    if (grp) grp.rotation.y = -THREE.MathUtils.degToRad(item.rotationDeg);
    this.persistCurrentDesign();
    this.syncColliders();
    this.refreshClearances();
    this.rebuildHelpers();
    this.renderPanel();
    this.ctx.engine.invalidate();
  }

  private flipSelectedChaise(): void {
    const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
    if (!item) return;
    this.recordUndoBeforeMutation();
    item.chaiseSide = item.chaiseSide === 'right' ? 'left' : 'right';
    this.persistCurrentDesign();
    this.rebuildSingleItem(item.uid);
    this.renderPanel();
    this.ctx.engine.invalidate();
  }

  private duplicateSelected(): void {
    const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
    if (!item) return;
    this.recordUndoBeforeMutation();
    const copy: PlacedItem = {
      ...item,
      uid: `it-${Date.now().toString(36)}`,
      x: Number((item.x + 0.35).toFixed(3)),
      z: Number((item.z + 0.35).toFixed(3)),
    };
    this.activeDesign.items.push(copy);
    this.selectedUid = copy.uid;
    this.spawnItemMesh(copy);
    this.persistCurrentDesign();
    this.syncColliders();
    this.refreshClearances();
    this.rebuildHelpers();
    this.renderPanel();
  }

  private deleteSelected(): void {
    if (!this.selectedUid) return;
    const idx = this.activeDesign.items.findIndex((i) => i.uid === this.selectedUid);
    if (idx < 0) return;
    this.recordUndoBeforeMutation();
    const [removed] = this.activeDesign.items.splice(idx, 1);
    const old = this.itemGroups.get(removed.uid);
    if (old) {
      const dead = new Set<THREE.Object3D>();
      old.traverse((o) => dead.add(o));
      this.ctx.world.pickable = this.ctx.world.pickable.filter((o) => !dead.has(o));
      this.interiorPickables = this.interiorPickables.filter((o) => !dead.has(o));
      this.itemsGroup.remove(old);
      disposeObjectTree(old);
      this.itemGroups.delete(removed.uid);
    }
    this.selectedUid = null;
    this.persistCurrentDesign();
    this.syncColliders();
    this.refreshClearances();
    this.rebuildHelpers();
    this.renderPanel();
  }

  // ------------------------------------------------------------------ Editor Inspector UI

  private renderPanel(): void {
    if (!this.editing) return;
    const warnCount = this.warnings.length;
    const errCount = this.warnings.filter((w) => w.severity === 'error').length;
    const badgeClass = errCount > 0 ? 'badge-err' : warnCount > 0 ? 'badge-warn' : 'badge-ok';
    const badgeText = warnCount === 0 ? '✓ Fit OK' : `⚠ ${warnCount} fit`;

    const bodyHtml =
      this.activeTab === 'item'
        ? this.renderItemTab()
        : this.activeTab === 'finishes'
          ? this.renderFinishesTab()
          : this.renderClearancesTab();

    const canU = this.history.canUndo();
    const canR = this.history.canRedo();
    const undoTitle = canU ? `Undo (${this.history.undoCount()}) · Ctrl+Z` : 'Nothing to undo';
    const redoTitle = canR ? `Redo (${this.history.redoCount()}) · Ctrl+Y` : 'Nothing to redo';

    this.panel.innerHTML =
      `<div class="int-head">` +
      `<span class="int-title">${this.escape(this.activeDesign.name)}</span>` +
      `<span class="int-hist-group">` +
      `<button type="button" class="int-hist-btn" data-int-undo ${canU ? '' : 'disabled'} title="${undoTitle}" aria-label="Undo">↶</button>` +
      `<button type="button" class="int-hist-btn" data-int-redo ${canR ? '' : 'disabled'} title="${redoTitle}" aria-label="Redo">↷</button>` +
      `</span>` +
      `<button type="button" class="int-badge ${badgeClass}" data-tab="clearances">${badgeText}</button>` +
      `<button type="button" class="int-close" data-int-close title="Close editor">✕</button>` +
      `</div>` +
      `<div class="int-tabs">` +
      `<button type="button" class="${this.activeTab === 'item' ? 'active' : ''}" data-tab="item">Furniture</button>` +
      `<button type="button" class="${this.activeTab === 'finishes' ? 'active' : ''}" data-tab="finishes">Finishes &amp; Lights</button>` +
      `<button type="button" class="${this.activeTab === 'clearances' ? 'active' : ''}" data-tab="clearances">Fit (${warnCount})</button>` +
      `</div>` +
      `<div class="int-body">${bodyHtml}</div>`;

    this.wirePanelEvents();
  }

  private renderItemTab(): string {
    const units = this.ctx.units;
    const isImp = units === 'imperial';
    const dimUnit = isImp ? 'ft' : 'm';
    const dimStep = isImp ? '0.1' : '0.05';
    const minW = isImp ? '0.6' : '0.2';
    const maxW = isImp ? '16.5' : '5';
    const minD = isImp ? '0.1' : '0.03';
    const maxD = isImp ? '13.5' : '4';
    const minH = isImp ? '0.04' : '0.01';
    const maxH = isImp ? '9.2' : '2.8';
    const nudgeHint = isImp ? '2″ (5 cm)' : '5 cm';
    const snapText = isImp ? 'Snap 2″ grid &amp; walls' : 'Snap 5 cm grid &amp; walls';

    const totalStandard = filterCatalogItems(this.catalog, 'all').length;
    const catPillsHtml =
      `<div class="int-cat-pills" role="group" aria-label="Furniture categories">` +
      CATALOG_FILTER_TABS.map((t) => {
        const active = this.catalogFilter === t.key;
        const lbl = t.key === 'all' ? `All (${totalStandard})` : t.label;
        return `<button type="button" class="int-cat-pill${active ? ' is-active' : ''}" data-cat-filter="${t.key}" aria-pressed="${active}">${this.escape(lbl)}</button>`;
      }).join('') +
      `<button type="button" class="int-cat-pill" data-glb title="Import local .glb or .gltf model">+ .glb</button>` +
      `</div>`;

    const visibleCatalog = filterCatalogItems(this.catalog, this.catalogFilter);
    const catGridHtml =
      `<div class="int-cat-grid" role="list" aria-label="Furniture catalog">` +
      visibleCatalog
        .map((c) => {
          const shortName = stripCatalogBaseName(c.name);
          const dims = formatCatalogCardDims(c, units);
          return (
            `<button type="button" class="int-cat-card" role="listitem" data-add-cat="${c.id}" title="Place ${this.escape(shortName)} (${this.escape(dims)})">` +
            `<span class="int-cat-svg">${renderCatalogItemSvg(c)}</span>` +
            `<span class="int-cat-name">${this.escape(shortName)}</span>` +
            `<span class="int-cat-dims">${this.escape(dims)}</span>` +
            `</button>`
          );
        })
        .join('') +
      `</div>`;

    const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
    const fit =
      item &&
      (this.liveSelectedFit ??
        evaluateItemLiveFit(item.uid, this.activeDesign.items, this.catalogById, this.ctx.data, units));
    const fitHtml = fit
      ? `<div class="int-live-fit is-${fit.status}" data-live-fit-pill>${this.escape(fit.summary)}</div>`
      : '';

    const selHtml = item
      ? `<div class="int-sel">` +
        `<div class="int-row"><strong>${this.escape(item.label ?? item.catalogId)}</strong><span class="int-coords" data-selected-dims>${formatRoomDims(item.width, item.depth, units)} · ${item.rotationDeg}°</span></div>` +
        fitHtml +
        `<div class="int-row int-btn-row">` +
        `<button type="button" data-nudge="-0.05,0" title="West ${nudgeHint}">←</button>` +
        `<button type="button" data-nudge="0,-0.05" title="North ${nudgeHint}">↑</button>` +
        `<button type="button" data-nudge="0,0.05" title="South ${nudgeHint}">↓</button>` +
        `<button type="button" data-nudge="0.05,0" title="East ${nudgeHint}">→</button>` +
        `<button type="button" data-rot="-45">⟲ 45°</button>` +
        `<button type="button" data-rot="45">⟳ 45°</button>` +
        `<button type="button" data-rot="90">⟳ 90°</button>` +
        `</div>` +
        `<div class="int-grid3">` +
        `<label>W (${dimUnit})<input type="number" step="${dimStep}" min="${minW}" max="${maxW}" value="${metresToEditableDim(item.width, units).toFixed(2)}" data-dim="width" /></label>` +
        `<label>D (${dimUnit})<input type="number" step="${dimStep}" min="${minD}" max="${maxD}" value="${metresToEditableDim(item.depth, units).toFixed(2)}" data-dim="depth" /></label>` +
        `<label>H (${dimUnit})<input type="number" step="${dimStep}" min="${minH}" max="${maxH}" value="${metresToEditableDim(item.height, units).toFixed(2)}" data-dim="height" /></label>` +
        `</div>` +
        `<div class="int-row">` +
        `<label class="int-color">Main <input type="color" value="${item.color}" data-col="color" /></label>` +
        `<label class="int-color">Trim <input type="color" value="${item.secondaryColor ?? '#6d5846'}" data-col="secondaryColor" /></label>` +
        `<button type="button" data-dup>Copy</button>` +
        `<button type="button" class="danger" data-del>Delete</button>` +
        `</div>` +
        `</div>`
      : `<div class="int-hint">Tap a card above to place furniture, or tap any item in 3D to drag (${nudgeHint} grid + live fit highlight).</div>`;

    return (
      catPillsHtml +
      catGridHtml +
      `<div class="int-row"><label class="int-chk"><input type="checkbox" ${this.snapEnabled ? 'checked' : ''} data-snap /> ${snapText}</label></div>` +
      selHtml
    );
  }

  private renderFinishesTab(): string {
    const roomOpts = this.ctx.data.rooms
      .map((r) => `<option value="${r.id}" ${r.id === this.selectedRoomId ? 'selected' : ''}>${this.escape(r.name)}</option>`)
      .join('');
    const fin: RoomFinish = this.activeDesign.finishes[this.selectedRoomId] ?? {};
    const floorOpts = (Object.entries(FLOOR_MATERIAL_LABELS) as [FloorMaterialId, string][])
      .map(([id, label]) => `<option value="${id}" ${(fin.floor ?? 'default') === id ? 'selected' : ''}>${label}</option>`)
      .join('');
    const accentSide = fin.accentWall?.side ?? '';
    const fc = fin.falseCeiling;

    return (
      `<div class="int-row"><label class="int-lbl">Room</label><select data-fin-room>${roomOpts}</select></div>` +
      `<div class="int-row"><label class="int-lbl">Floor</label><select data-fin-floor>${floorOpts}</select></div>` +
      `<div class="int-row">` +
      `<label class="int-color">Walls <input type="color" value="${fin.wallColor ?? '#f1eee8'}" data-fin-wall /></label>` +
      `<button type="button" data-fin-wall-reset>Reset</button>` +
      `</div>` +
      `<div class="int-row">` +
      `<label class="int-lbl">Accent</label>` +
      `<select data-fin-accent-side>` +
      `<option value="" ${accentSide === '' ? 'selected' : ''}>None</option>` +
      `<option value="N" ${accentSide === 'N' ? 'selected' : ''}>North wall</option>` +
      `<option value="S" ${accentSide === 'S' ? 'selected' : ''}>South wall</option>` +
      `<option value="E" ${accentSide === 'E' ? 'selected' : ''}>East wall</option>` +
      `<option value="W" ${accentSide === 'W' ? 'selected' : ''}>West wall</option>` +
      `</select>` +
      `<input type="color" value="${fin.accentWall?.color ?? '#8e9e8b'}" data-fin-accent-col />` +
      `</div>` +
      `<div class="int-row">` +
      `<label class="int-chk"><input type="checkbox" ${fc ? 'checked' : ''} data-fin-fc /> False ceiling</label>` +
      `<label class="int-chk"><input type="checkbox" ${fc?.cove ? 'checked' : ''} data-fin-cove /> LED cove</label>` +
      `<input type="color" value="${fc?.coveColor ?? '#ffdca8'}" data-fin-cove-col title="Cove colour" />` +
      `</div>` +
      `<div class="int-row int-btn-row">` +
      `<label class="int-chk"><input type="checkbox" ${this.activeDesign.lighting.enabled ? 'checked' : ''} data-lit-on /> Lights</label>` +
      `<button type="button" data-time="540">Day</button>` +
      `<button type="button" data-time="1170">Evening</button>` +
      `<button type="button" data-time="1290">Night</button>` +
      `</div>`
    );
  }

  private renderClearancesTab(): string {
    if (this.warnings.length === 0) {
      const clearLabel = this.ctx.units === 'imperial' ? '24″' : '600 mm';
      return `<div class="int-ok">✓ All ${this.activeDesign.items.length} placed items pass wall, door-swing, and ${clearLabel} bedside clearance checks.</div>`;
    }
    return (
      `<div class="int-warn-list">` +
      this.warnings
        .map(
          (w) =>
            `<button type="button" class="int-warn-item ${w.severity}" data-select-uid="${w.itemUid}">` +
            `<span>${w.severity === 'error' ? '⛔' : '⚠'}</span> ${this.escape(w.message)}` +
            `</button>`,
        )
        .join('') +
      `</div>`
    );
  }

  private wirePanelEvents(): void {
    this.panel.querySelector('[data-int-close]')?.addEventListener('click', () => this.setEditing(false));
    this.panel.querySelector('[data-int-undo]')?.addEventListener('click', () => this.performUndo());
    this.panel.querySelector('[data-int-redo]')?.addEventListener('click', () => this.performRedo());
    this.panel.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        this.activeTab = b.dataset.tab as 'item' | 'finishes' | 'clearances';
        this.renderPanel();
      }),
    );

    // Item tab actions: visual category pills & 1-click catalog cards
    this.panel.querySelectorAll<HTMLButtonElement>('[data-cat-filter]').forEach((b) =>
      b.addEventListener('click', () => {
        this.catalogFilter = (b.dataset.catFilter as CatalogFilterKey) || 'all';
        this.renderPanel();
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>('[data-add-cat]').forEach((b) =>
      b.addEventListener('click', () => {
        if (b.dataset.addCat) this.addCatalogItem(b.dataset.addCat);
      }),
    );
    this.panel.querySelector('[data-glb]')?.addEventListener('click', () => this.fileInputGlb.click());
    this.panel.querySelector<HTMLInputElement>('[data-snap]')?.addEventListener('change', (e) => {
      this.snapEnabled = (e.target as HTMLInputElement).checked;
    });
    this.panel.querySelectorAll<HTMLButtonElement>('[data-nudge]').forEach((b) =>
      b.addEventListener('click', () => {
        const [dx, dz] = b.dataset.nudge!.split(',').map(Number);
        this.nudgeSelected(dx, dz);
      }),
    );
    this.panel.querySelectorAll<HTMLButtonElement>('[data-rot]').forEach((b) =>
      b.addEventListener('click', () => this.rotateSelected(Number(b.dataset.rot))),
    );
    this.panel.querySelectorAll<HTMLInputElement>('[data-dim]').forEach((inp) =>
      inp.addEventListener('change', () => {
        const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
        if (!item) return;
        const key = inp.dataset.dim as 'width' | 'depth' | 'height';
        const parsed = Number(inp.value);
        const metres = Number.isFinite(parsed) && parsed > 0 ? editableDimToMetres(parsed, this.ctx.units) : item[key];
        const minDim = key === 'height' ? 0.01 : key === 'depth' ? 0.03 : 0.1;
        const val = Math.max(minDim, metres);
        this.recordUndoBeforeMutation();
        item[key] = Number(val.toFixed(3));
        this.persistCurrentDesign();
        this.rebuildSingleItem(item.uid);
        this.renderPanel();
      }),
    );
    const bindColorUndo = (inp: HTMLInputElement, applyValue: (val: string) => void) => {
      inp.addEventListener('input', () => {
        if (!this.colorGestureBefore) {
          this.colorGestureBefore = cloneDesign(this.activeDesign);
        }
        applyValue(inp.value);
      });
      inp.addEventListener('change', () => {
        if (this.colorGestureBefore) {
          this.history.commitGesture(this.colorGestureBefore, this.activeDesign);
          this.colorGestureBefore = null;
          this.syncHistoryButtons();
          this.renderPanel();
        }
      });
    };
    this.panel.querySelectorAll<HTMLInputElement>('[data-col]').forEach((inp) => {
      bindColorUndo(inp, (val) => {
        const item = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
        if (!item) return;
        const key = inp.dataset.col as 'color' | 'secondaryColor';
        item[key] = val;
        this.persistCurrentDesign();
        this.rebuildSingleItem(item.uid);
      });
    });
    this.panel.querySelector('[data-dup]')?.addEventListener('click', () => this.duplicateSelected());
    this.panel.querySelector('[data-del]')?.addEventListener('click', () => this.deleteSelected());

    // Finishes & Lights tab actions
    const ensureRoomFinish = (): RoomFinish => {
      this.activeDesign.finishes[this.selectedRoomId] ??= {};
      return this.activeDesign.finishes[this.selectedRoomId];
    };
    const commitFinish = () => {
      this.persistCurrentDesign();
      this.rebuildFinishesOnly();
    };
    this.panel.querySelector<HTMLSelectElement>('[data-fin-room]')?.addEventListener('change', (e) => {
      this.selectedRoomId = (e.target as HTMLSelectElement).value;
      this.renderPanel();
    });
    this.panel.querySelector<HTMLSelectElement>('[data-fin-floor]')?.addEventListener('change', (e) => {
      this.recordUndoBeforeMutation();
      ensureRoomFinish().floor = (e.target as HTMLSelectElement).value as FloorMaterialId;
      commitFinish();
      this.renderPanel();
    });
    const wallInp = this.panel.querySelector<HTMLInputElement>('[data-fin-wall]');
    if (wallInp) {
      bindColorUndo(wallInp, (val) => {
        ensureRoomFinish().wallColor = val;
        commitFinish();
      });
    }
    this.panel.querySelector('[data-fin-wall-reset]')?.addEventListener('click', () => {
      this.recordUndoBeforeMutation();
      delete ensureRoomFinish().wallColor;
      commitFinish();
      this.renderPanel();
    });
    this.panel.querySelector<HTMLSelectElement>('[data-fin-accent-side]')?.addEventListener('change', (e) => {
      this.recordUndoBeforeMutation();
      const side = (e.target as HTMLSelectElement).value as WallSide | '';
      const fin = ensureRoomFinish();
      if (!side) delete fin.accentWall;
      else fin.accentWall = { side, color: fin.accentWall?.color ?? '#8e9e8b' };
      commitFinish();
      this.renderPanel();
    });
    const accentColInp = this.panel.querySelector<HTMLInputElement>('[data-fin-accent-col]');
    if (accentColInp) {
      bindColorUndo(accentColInp, (val) => {
        const fin = ensureRoomFinish();
        if (fin.accentWall) {
          fin.accentWall.color = val;
          commitFinish();
        }
      });
    }
    this.panel.querySelector<HTMLInputElement>('[data-fin-fc]')?.addEventListener('change', (e) => {
      this.recordUndoBeforeMutation();
      const fin = ensureRoomFinish();
      if ((e.target as HTMLInputElement).checked) {
        fin.falseCeiling = { dropM: 0.14, cove: false, coveColor: '#ffdca8' };
      } else {
        delete fin.falseCeiling;
      }
      commitFinish();
      this.renderPanel();
    });
    this.panel.querySelector<HTMLInputElement>('[data-fin-cove]')?.addEventListener('change', (e) => {
      this.recordUndoBeforeMutation();
      const fin = ensureRoomFinish();
      fin.falseCeiling ??= { dropM: 0.14, cove: false, coveColor: '#ffdca8' };
      fin.falseCeiling.cove = (e.target as HTMLInputElement).checked;
      commitFinish();
      this.renderPanel();
    });
    const coveColInp = this.panel.querySelector<HTMLInputElement>('[data-fin-cove-col]');
    if (coveColInp) {
      bindColorUndo(coveColInp, (val) => {
        const fin = ensureRoomFinish();
        if (fin.falseCeiling) {
          fin.falseCeiling.coveColor = val;
          commitFinish();
        }
      });
    }
    this.panel.querySelector<HTMLInputElement>('[data-lit-on]')?.addEventListener('change', (e) => {
      this.recordUndoBeforeMutation();
      const on = (e.target as HTMLInputElement).checked;
      this.activeDesign.lighting.enabled = on;
      this.guiState.lightsOn = on;
      if (on && this.activeDesign.lighting.fixtures.length === 0) {
        const sch = this.builtins.get('schedule-c');
        if (sch) this.activeDesign.lighting.fixtures = cloneDesign(sch).lighting.fixtures;
      }
      commitFinish();
      this.renderPanel();
    });
    this.panel.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((b) =>
      b.addEventListener('click', () => {
        const mins = Number(b.dataset.time);
        this.previewLightingTime(mins, mins >= 1100);
      }),
    );

    // Clearances tab: clicking a warning selects the offending item
    this.panel.querySelectorAll<HTMLButtonElement>('[data-select-uid]').forEach((b) =>
      b.addEventListener('click', () => {
        this.selectedUid = b.dataset.selectUid ?? null;
        const picked = this.activeDesign.items.find((i) => i.uid === this.selectedUid);
        if (picked) this.syncRoomFromPoint(picked.x, picked.z);
        this.activeTab = 'item';
        this.rebuildHelpers();
        this.renderPanel();
        this.ctx.engine.invalidate();
      }),
    );
  }

  update(): void {
    if (this.editing && this.visible && this.selectedUid) {
      this.updateFloatingBarPosition();
    }
  }

  private escape(s: string): string {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
  }
}
