import type { Layer, LayerContext } from '../core/Layer';
import type { SiteData } from '../core/types';
import { buildCampusSite, type SiteRendererHandle } from './site/CampusSiteRenderer';
import { buildPlotSite } from './site/PlotSiteRenderer';
import type { SunHoursLayer } from './SunHoursLayer';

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
    const labelToggleName = site.kind === 'plot' ? 'Neighbour & road labels' : 'Campus tower/court labels';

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
  }

  update(): void {
    this.handle?.update?.();
  }
}
