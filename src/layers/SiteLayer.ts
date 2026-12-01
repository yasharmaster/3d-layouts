import type { BaseLayerContext, Layer } from '../core/Layer';
import type { CampusSiteData, HostTowerOverlay, PlotSiteData, SiteData } from '../core/types';
import { unitFflM } from '../config/layoutConfig';
import { buildCampusSite, type SiteRendererHandle } from './site/CampusSiteRenderer';
import type { SunHoursLayer } from './SunHoursLayer';
import {
  buildCampusZonePresets,
  groupCampusAmenities,
  mergeHostTowerOverlay,
  resolveWorldCameraFrame,
} from '../ui/campusExplorerState';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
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
    }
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
        ctx.ui.collapseAfterNavigation('orbit');
        ctx.bus.emit('orbit:frame', resolveWorldCameraFrame(preset.cameraFrame, yGnd));
      });
      presetsRow.appendChild(chip);
    }
    body.appendChild(presetsRow);

    // Optional live search filter on standalone campus view for quick lookup across all 31 amenities
    const groupNodes: { heading: HTMLElement; list: HTMLElement; items: { el: HTMLButtonElement; search: string }[] }[] = [];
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
    for (const grp of groups) {
      const heading = document.createElement('div');
      heading.className = 'campus-group-title';
      heading.innerHTML = `<span class="campus-group-dot" style="background:${grp.meta.color}"></span>${esc(grp.meta.title)}`;
      body.appendChild(heading);

      const list = document.createElement('div');
      list.className = 'campus-amenity-list';
      const tracked: { el: HTMLButtonElement; search: string }[] = [];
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
          ctx.bus.emit('orbit:frame', resolveWorldCameraFrame(item.cameraFrame, yGnd));
        });
        list.appendChild(btn);
        tracked.push({ el: btn, search: `${item.number} #${item.number} ${item.name} ${grp.meta.title}`.toLowerCase() });
      }
      body.appendChild(list);
      groupNodes.push({ heading, list, items: tracked });
    }

    if (filterInput) {
      const emptyNote = document.createElement('div');
      emptyNote.className = 'ins-muted hidden';
      emptyNote.textContent = 'No matching amenities.';
      body.appendChild(emptyNote);

      filterInput.addEventListener('input', () => {
        const q = filterInput!.value.trim().toLowerCase();
        let shown = 0;
        for (const g of groupNodes) {
          let groupShown = 0;
          for (const it of g.items) {
            const match = !q || it.search.includes(q);
            it.el.classList.toggle('hidden', !match);
            if (match) {
              groupShown++;
              shown++;
            }
          }
          g.heading.classList.toggle('hidden', groupShown === 0);
          g.list.classList.toggle('hidden', groupShown === 0);
        }
        emptyNote.classList.toggle('hidden', shown > 0);
      });
    }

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

  update(): void {
    this.handle?.update?.();
  }
}
