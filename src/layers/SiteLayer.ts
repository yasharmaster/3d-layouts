import type { Layer, LayerContext } from '../core/Layer';
import type { CampusSiteData, SiteData } from '../core/types';
import { unitFflM } from '../config/layoutConfig';
import { buildCampusSite, type SiteRendererHandle } from './site/CampusSiteRenderer';
import { buildPlotSite } from './site/PlotSiteRenderer';
import type { SunHoursLayer } from './SunHoursLayer';
import {
  buildCampusZonePresets,
  groupCampusAmenities,
  resolveWorldCameraFrame,
} from '../ui/campusExplorerState';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/**
 * Surrounding site context & sun occluders.
 * Automatically dispatches between multi-tower campuses (`kind: 'campus'`) and
 * independent residential plots (`kind: 'plot'`, e.g. 3 neighbours + front road).
 */
export class SiteLayer implements Layer {
  readonly id = 'site';
  private handle: SiteRendererHandle | null = null;

  async init(ctx: LayerContext): Promise<void> {
    if (ctx.config.hasSite === false) return;
    const res = await fetch(ctx.layoutUrl('site.json'));
    if (!res.ok) throw new Error(`Could not load site data (${res.status})`);
    const site = (await res.json()) as SiteData;

    this.handle = site.kind === 'plot' ? buildPlotSite(ctx, site) : buildCampusSite(ctx, site);
    ctx.scene.add(this.handle.group);

    const siteToggleName = site.kind === 'plot' ? 'Neighbours & West road' : 'Site & neighbouring towers';
    const labelToggleName = site.kind === 'plot' ? 'Neighbour & road labels' : 'Campus tower & landmark labels';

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
    ctx.ui.addToggle('layers-toggles', {
      label: labelToggleName,
      value: true,
      onChange: (v) => {
        if (this.handle) this.handle.labelsGroup.visible = v;
      },
    });

    if (site.kind !== 'plot' && site.amenities?.length) {
      ctx.ui.addToggle('layers-toggles', {
        label: 'Amenity pins (#1–#31)',
        hint: 'Compact numbered badges shown in Campus orbit view',
        value: true,
        onChange: (v) => {
          this.handle?.setAmenityPinsEnabled?.(v);
        },
      });
      this.mountCampusAmenitiesExplorer(ctx, site);
    }
  }

  private mountCampusAmenitiesExplorer(ctx: LayerContext, site: CampusSiteData): void {
    const groups = groupCampusAmenities(site);
    const totalCount = groups.reduce((s, g) => s + g.items.length, 0);
    if (totalCount === 0) return;

    const yGnd = -unitFflM(ctx.config.building);
    const slot = ctx.ui.getSlot('explore-extra');
    const details = document.createElement('details');
    details.className = 'ins-details campus-explorer';

    const summary = document.createElement('summary');
    summary.textContent = `Campus amenities (${totalCount})`;
    details.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'ins-details-body campus-explorer-body';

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

    // Grouped clickable list of all 31 numbered Master Plan amenities
    for (const grp of groups) {
      const heading = document.createElement('div');
      heading.className = 'campus-group-title';
      heading.innerHTML = `<span class="campus-group-dot" style="background:${grp.meta.color}"></span>${esc(grp.meta.title)}`;
      body.appendChild(heading);

      const list = document.createElement('div');
      list.className = 'campus-amenity-list';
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
      }
      body.appendChild(list);
    }

    details.appendChild(body);
    slot.prepend(details);
  }

  update(): void {
    this.handle?.update?.();
  }
}
