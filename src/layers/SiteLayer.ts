import * as THREE from 'three';
import type { BaseLayerContext, Layer } from '../core/Layer';
import type { CampusSiteData, HostTowerOverlay, PlotSiteData, SiteData } from '../core/types';
import { unitFflM } from '../config/layoutConfig';
import { buildCampusSite, type SitePickTarget, type SiteRendererHandle } from './site/CampusSiteRenderer';
import type { SunHoursLayer } from './SunHoursLayer';
import {
  CAMPUS_CATEGORY_FILTERS,
  buildCampusAmenityEntries,
  buildCampusBuildingEntries,
  buildCampusInfoCardModel,
  buildCampusZonePresets,
  groupCampusAmenities,
  groupTitleForKey,
  matchesCampusAmenityFilter,
  mergeHostTowerOverlay,
  resolveWorldCameraFrame,
  type CampusAmenityEntry,
  type CampusBuildingEntry,
  type CampusCategoryFilter,
  type CampusSelection,
} from '../ui/campusExplorerState';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

function findCampusPickTarget(obj: THREE.Object3D | null): SitePickTarget | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const pick = (cur.userData as { campusPick?: SitePickTarget } | undefined)?.campusPick;
    if (pick) return pick;
    cur = cur.parent;
  }
  return null;
}

export interface SiteLayerOptions {
  /** Optional already-fetched site data to avoid a duplicate HTTP request on standalone campus pages. */
  preloadedSite?: SiteData;
  /** Optional plot-site renderer injected by unit entry points so standalone campus bundles stay tree-shaken. */
  plotRenderer?: (ctx: BaseLayerContext, site: PlotSiteData) => SiteRendererHandle;
}

/**
 * Surrounding site context & sun occluders.
 * Automatically dispatches between multi-tower campuses (`kind: 'campus'`) and
 * independent residential plots (`kind: 'plot'`, e.g. 3 neighbours + front road).
 */
export class SiteLayer implements Layer<BaseLayerContext> {
  readonly id = 'site';
  private handle: SiteRendererHandle | null = null;
  private activeSelection: CampusSelection | null = null;
  private amenityButtons = new Map<number, HTMLButtonElement>();

  constructor(private options: SiteLayerOptions = {}) {}

  async init(ctx: BaseLayerContext): Promise<void> {
    if (ctx.config.hasSite === false) return;

    let site: SiteData;
    if (this.options.preloadedSite) {
      site = this.options.preloadedSite;
    } else {
      const sourceLayout = ctx.config.siteSourceLayoutId ?? ctx.config.id;
      const res = await fetch(ctx.layoutUrlFor(sourceLayout, 'site.json'));
      if (!res.ok) throw new Error(`Could not load site data (${res.status})`);
      site = (await res.json()) as SiteData;
    }

    if (site.kind !== 'plot' && ctx.config.hostTowerOverlay) {
      const ovRes = await fetch(ctx.layoutUrl(ctx.config.hostTowerOverlay));
      if (!ovRes.ok) throw new Error(`Could not load host tower overlay (${ovRes.status})`);
      const overlay = (await ovRes.json()) as HostTowerOverlay;
      site = mergeHostTowerOverlay(site, overlay);
    }

    if (site.kind === 'plot') {
      if (!this.options.plotRenderer) throw new Error('Plot site renderer not configured');
      this.handle = this.options.plotRenderer(ctx, site);
    } else {
      this.handle = buildCampusSite(ctx, site);
    }
    ctx.scene.add(this.handle.group);

    const isCampusOnly = ctx.config.viewerMode === 'campus';
    if (!isCampusOnly) {
      // Skip external 8-tower campus subtree during unit indoor GTAO G-buffer pass
      this.handle.group.userData.excludeFromAo = true;
    }
    const contextOnly = ctx.config.siteMode === 'context-only';
    const siteToggleName = site.kind === 'plot' ? 'Neighbours & West road' : 'Surrounding towers & site';
    const labelToggleName = site.kind === 'plot' ? 'Neighbour & road labels' : 'Tower & landmark labels';

    if (!isCampusOnly) {
      ctx.ui.addToggle('layers-toggles', {
        label: siteToggleName,
        value: true,
        onChange: (v) => {
          if (this.handle) this.handle.group.visible = v;
          ctx.world.siteEnabled = v;
          const sh = ctx.engine.get<SunHoursLayer>('sunhours');
          sh?.invalidateShadeCache();
          sh?.refreshShadeCards();
        },
      });
    }

    ctx.ui.addToggle('layers-toggles', {
      label: labelToggleName,
      value: true,
      onChange: (v) => {
        if (this.handle) this.handle.labelsGroup.visible = v;
        ctx.engine.invalidate();
      },
    });

    if (site.kind !== 'plot' && !contextOnly && site.amenities?.length) {
      ctx.ui.addToggle('layers-toggles', {
        label: 'Amenity pins (#1–#31)',
        hint: isCampusOnly
          ? 'Numbered Master Plan badges over each amenity'
          : 'Compact numbered badges shown in Campus orbit view',
        value: true,
        onChange: (v) => {
          this.handle?.setAmenityPinsEnabled?.(v);
        },
      });
      this.mountCampusAmenitiesExplorer(ctx, site, isCampusOnly);
      if (isCampusOnly) {
        this.setupCampusInteractivePicking(ctx, site);
      }
    }
  }

  private selectCampusFeature(ctx: BaseLayerContext, selection: CampusSelection | null, flyCamera = true): void {
    this.activeSelection = selection;
    const selectedAmenityNum = selection?.kind === 'amenity' ? selection.entry.number : null;
    for (const [num, btn] of this.amenityButtons) {
      btn.classList.toggle('is-selected', num === selectedAmenityNum);
    }

    const cardEl = document.getElementById('campus-info-card');
    if (!selection) {
      this.handle?.setSelectedRing?.(null);
      cardEl?.classList.add('hidden');
      return;
    }

    const yGnd = -unitFflM(ctx.config.building);
    const model = buildCampusInfoCardModel(selection, ctx.engine.getUnits());
    this.handle?.setSelectedRing?.(model.ring);
    if (flyCamera) {
      ctx.bus.emit('orbit:frame', resolveWorldCameraFrame(model.cameraFrame, yGnd));
    }
    this.renderCampusInfoCard(ctx, model);
  }

  private renderCampusInfoCard(
    ctx: BaseLayerContext,
    model: ReturnType<typeof buildCampusInfoCardModel>,
  ): void {
    const cardEl = document.getElementById('campus-info-card');
    if (!cardEl) return;

    const specsHtml =
      model.specs.length > 0
        ? `<div class="campus-info-specs">${model.specs
            .map(
              (sp) =>
                `<div class="campus-info-spec">` +
                `<div class="campus-info-spec-lbl">${esc(sp.label)}</div>` +
                `<div class="campus-info-spec-val" title="${esc(sp.value)}">${esc(sp.value)}</div>` +
                `</div>`,
            )
            .join('')}</div>`
        : '';

    cardEl.innerHTML =
      `<div class="campus-info-head">` +
      `<div class="campus-info-title-wrap">` +
      `<span class="campus-info-badge" style="background:${model.badgeColor}">${esc(model.badge)}</span>` +
      `<div>` +
      `<div class="campus-info-title">${esc(model.title)}</div>` +
      `<div class="campus-info-sub">${esc(model.subtitle)}</div>` +
      `</div>` +
      `</div>` +
      `<button type="button" class="campus-info-close" data-campus-card-close title="Dismiss selection" aria-label="Dismiss selection">✕</button>` +
      `</div>` +
      specsHtml +
      `<div class="campus-info-actions">` +
      `<button type="button" class="campus-info-btn" data-campus-card-focus>Re-center view</button>` +
      `<button type="button" class="campus-info-btn" data-campus-card-reset>Full campus</button>` +
      `</div>`;

    cardEl.classList.remove('hidden');

    const yGnd = -unitFflM(ctx.config.building);
    cardEl.querySelector('[data-campus-card-close]')?.addEventListener('click', () => {
      this.selectCampusFeature(ctx, null, false);
    });
    cardEl.querySelector('[data-campus-card-focus]')?.addEventListener('click', () => {
      ctx.bus.emit('orbit:frame', resolveWorldCameraFrame(model.cameraFrame, yGnd));
    });
    cardEl.querySelector('[data-campus-card-reset]')?.addEventListener('click', () => {
      this.selectCampusFeature(ctx, null, false);
      ctx.bus.emit('view:campus', {});
    });
  }

  private mountCampusAmenitiesExplorer(ctx: BaseLayerContext, site: CampusSiteData, isCampusOnly: boolean): void {
    const groups = groupCampusAmenities(site);
    const totalCount = groups.reduce((s, g) => s + g.items.length, 0);
    if (totalCount === 0) return;

    const yGnd = -unitFflM(ctx.config.building);

    const body = document.createElement('div');
    body.className = isCampusOnly ? 'campus-explorer-body' : 'ins-details-body campus-explorer-body';

    // Quick Zone Camera Presets
    const presetsRow = document.createElement('div');
    presetsRow.className = 'campus-zone-chips';
    for (const preset of buildCampusZonePresets()) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'campus-zone-chip';
      chip.textContent = preset.label;
      chip.addEventListener('click', () => {
        if (isCampusOnly) this.selectCampusFeature(ctx, null, false);
        ctx.ui.collapseAfterNavigation('orbit');
        ctx.bus.emit('orbit:frame', resolveWorldCameraFrame(preset.cameraFrame, yGnd));
      });
      presetsRow.appendChild(chip);
    }
    body.appendChild(presetsRow);

    // Category filter chips synced to BOTH the Inspector list and 3D #1–#31 pins
    let activeCategory: CampusCategoryFilter = 'all';
    const catRow = document.createElement('div');
    catRow.className = 'campus-cat-chips';
    catRow.setAttribute('role', 'group');
    catRow.setAttribute('aria-label', 'Filter amenities by category');
    const catButtons: { key: CampusCategoryFilter; el: HTMLButtonElement }[] = [];

    for (const cat of CAMPUS_CATEGORY_FILTERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `campus-cat-chip${cat.key === 'all' ? ' is-active' : ''}`;
      btn.setAttribute('aria-pressed', String(cat.key === 'all'));
      const labelText = cat.key === 'all' ? `All (${totalCount})` : cat.label;
      btn.innerHTML = cat.color
        ? `<span class="campus-cat-dot" style="background:${cat.color}"></span>${esc(labelText)}`
        : esc(labelText);
      catRow.appendChild(btn);
      catButtons.push({ key: cat.key, el: btn });
    }
    body.appendChild(catRow);

    // Live search filter on standalone campus view for quick lookup across all 31 amenities
    const groupNodes: {
      heading: HTMLElement;
      list: HTMLElement;
      items: { el: HTMLButtonElement; entry: CampusAmenityEntry }[];
    }[] = [];
    let filterInput: HTMLInputElement | null = null;
    if (isCampusOnly) {
      filterInput = document.createElement('input');
      filterInput.type = 'search';
      filterInput.className = 'campus-amenity-search';
      filterInput.placeholder = `Filter ${totalCount} amenities (e.g. pool, tennis, pet)…`;
      filterInput.setAttribute('aria-label', 'Filter campus amenities');
      body.appendChild(filterInput);
    }

    // Grouped clickable list of all 31 numbered Master Plan amenities
    this.amenityButtons.clear();
    for (const grp of groups) {
      const heading = document.createElement('div');
      heading.className = 'campus-group-title';
      heading.innerHTML = `<span class="campus-group-dot" style="background:${grp.meta.color}"></span>${esc(grp.meta.title)}`;
      body.appendChild(heading);

      const list = document.createElement('div');
      list.className = 'campus-amenity-list';
      const tracked: { el: HTMLButtonElement; entry: CampusAmenityEntry }[] = [];
      for (const item of grp.items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'campus-amenity-btn';
        btn.innerHTML =
          `<span class="campus-pin-badge" style="background:${item.badgeColor}">${item.number}</span>` +
          `<span class="campus-amenity-name">${esc(item.name)}</span>` +
          `<span class="vp-arrow" aria-hidden="true">→</span>`;
        btn.addEventListener('click', () => {
          ctx.ui.collapseAfterNavigation('orbit');
          if (isCampusOnly) {
            this.selectCampusFeature(ctx, { kind: 'amenity', entry: item, groupTitle: grp.meta.title }, true);
          } else {
            ctx.bus.emit('orbit:frame', resolveWorldCameraFrame(item.cameraFrame, yGnd));
          }
        });
        list.appendChild(btn);
        this.amenityButtons.set(item.number, btn);
        tracked.push({ el: btn, entry: item });
      }
      body.appendChild(list);
      groupNodes.push({ heading, list, items: tracked });
    }

    const emptyNote = document.createElement('div');
    emptyNote.className = 'ins-muted hidden';
    emptyNote.textContent = 'No matching amenities.';
    body.appendChild(emptyNote);

    const applyFilters = () => {
      const q = filterInput?.value ?? '';
      let shown = 0;
      const visiblePinNumbers = new Set<number>();

      for (const g of groupNodes) {
        let groupShown = 0;
        for (const it of g.items) {
          const match = matchesCampusAmenityFilter(it.entry, activeCategory, q);
          it.el.classList.toggle('hidden', !match);
          if (match) {
            groupShown++;
            shown++;
            visiblePinNumbers.add(it.entry.number);
          }
        }
        g.heading.classList.toggle('hidden', groupShown === 0);
        g.list.classList.toggle('hidden', groupShown === 0);
      }

      emptyNote.classList.toggle('hidden', shown > 0);
      const isUnfiltered = activeCategory === 'all' && !q.trim();
      this.handle?.setAmenityPinFilter?.(isUnfiltered ? null : visiblePinNumbers);
    };

    for (const cb of catButtons) {
      cb.el.addEventListener('click', () => {
        activeCategory = cb.key;
        for (const other of catButtons) {
          const on = other.key === activeCategory;
          other.el.classList.toggle('is-active', on);
          other.el.setAttribute('aria-pressed', String(on));
        }
        applyFilters();
      });
    }

    filterInput?.addEventListener('input', applyFilters);

    if (isCampusOnly) {
      const slot = ctx.ui.getSlot('explore-viewpoints');
      slot.innerHTML = '';
      slot.appendChild(body);
    } else {
      const slot = ctx.ui.getSlot('explore-extra');
      const details = document.createElement('details');
      details.className = 'ins-details campus-explorer';
      const summary = document.createElement('summary');
      summary.textContent = `Campus amenities (${totalCount})`;
      details.append(summary, body);
      slot.prepend(details);
    }
  }

  private setupCampusInteractivePicking(ctx: BaseLayerContext, site: CampusSiteData): void {
    const dom = ctx.renderer.domElement;
    const hoverTip = document.getElementById('campus-hover-tip');
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const amenitiesByNum = new Map<number, CampusAmenityEntry>();
    for (const a of buildCampusAmenityEntries(site)) amenitiesByNum.set(a.number, a);

    const buildingsById = new Map<string, CampusBuildingEntry>();
    for (const b of buildCampusBuildingEntries(site)) buildingsById.set(b.id, b);

    const pickAtClient = (clientX: number, clientY: number): CampusSelection | null => {
      if (!this.handle) return null;
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, ctx.camera);

      // Priority 1: Visible #1–#31 amenity pins
      const pinsGroup = this.handle.amenityPinsGroup;
      if (pinsGroup?.visible) {
        const visiblePins = pinsGroup.children.filter((c) => c.visible);
        if (visiblePins.length > 0) {
          const pinHits = raycaster.intersectObjects(visiblePins, false);
          if (pinHits.length > 0) {
            const pick = findCampusPickTarget(pinHits[0].object);
            if (pick?.kind === 'amenity' && pick.number !== undefined) {
              const entry = amenitiesByNum.get(pick.number);
              if (entry) {
                return { kind: 'amenity', entry, groupTitle: groupTitleForKey(entry.groupKey) };
              }
            }
          }
        }
      }

      // Priority 2: Towers A–H & Clubhouse 3D massing
      const buildings = this.handle.buildingPickables ?? [];
      if (buildings.length > 0) {
        const bldHits = raycaster.intersectObjects(buildings, true);
        if (bldHits.length > 0) {
          const pick = findCampusPickTarget(bldHits[0].object);
          if (pick?.kind === 'building' && pick.id) {
            const building = buildingsById.get(pick.id);
            if (building) return { kind: 'building', building };
          }
        }
      }

      return null;
    };

    const clearHover = () => {
      dom.style.cursor = '';
      this.handle?.setHoveredPin?.(null);
      hoverTip?.classList.add('hidden');
    };

    let downX = 0;
    let downY = 0;
    let downTime = 0;
    let isPointerDragging = false;

    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      downX = e.clientX;
      downY = e.clientY;
      downTime = performance.now();
      isPointerDragging = false;
    });

    dom.addEventListener('pointermove', (e) => {
      if (e.buttons !== 0 && Math.hypot(e.clientX - downX, e.clientY - downY) > 6) {
        isPointerDragging = true;
        clearHover();
        return;
      }
      if (e.pointerType !== 'mouse' || e.buttons !== 0) return;

      const hit = pickAtClient(e.clientX, e.clientY);
      if (!hit) {
        clearHover();
        return;
      }

      dom.style.cursor = 'pointer';
      this.handle?.setHoveredPin?.(hit.kind === 'amenity' ? hit.entry.number : null);

      if (hoverTip) {
        const badge = hit.kind === 'amenity' ? hit.entry.badgeLabel : hit.building.badgeLabel;
        const color = hit.kind === 'amenity' ? hit.entry.badgeColor : hit.building.badgeColor;
        const label = hit.kind === 'amenity' ? hit.entry.name : hit.building.name;
        hoverTip.innerHTML = `<span class="campus-hover-badge" style="background:${color}">${esc(badge)}</span><span>${esc(label)}</span>`;
        const maxX = Math.max(16, window.innerWidth - 230);
        const x = Math.min(maxX, Math.max(8, e.clientX));
        const y = Math.max(36, e.clientY);
        hoverTip.style.left = `${x}px`;
        hoverTip.style.top = `${y}px`;
        hoverTip.classList.remove('hidden');
      }
    });

    dom.addEventListener('pointerleave', clearHover);

    dom.addEventListener('pointerup', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      const elapsed = performance.now() - downTime;
      if (isPointerDragging || dist > 6 || elapsed > 450) return;

      const hit = pickAtClient(e.clientX, e.clientY);
      if (hit) {
        this.selectCampusFeature(ctx, hit, true);
      } else if (this.activeSelection) {
        this.selectCampusFeature(ctx, null, false);
      }
    });

    ctx.bus.on('view:campus', () => {
      if (this.activeSelection) {
        this.selectCampusFeature(ctx, null, false);
      }
    });

    ctx.bus.on('units:changed', ({ units }) => {
      if (!this.activeSelection) return;
      const model = buildCampusInfoCardModel(this.activeSelection, units);
      this.renderCampusInfoCard(ctx, model);
    });
  }

  update(): void {
    this.handle?.update?.();
  }
}
