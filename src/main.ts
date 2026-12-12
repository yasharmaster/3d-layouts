import './styles/main.css';
import './styles/inspector.css';
import { Engine } from './core/Engine';
import type { ApartmentData } from './core/types';
import { createAssetResolvers, type LayoutConfig } from './config/layoutConfig';
import { mountViewerShell } from './ui/viewerTemplate';
import { buildArchitecturalSpecs } from './ui/inspectorState';
import { ShellLayer } from './layers/ShellLayer';
import { WalkLayer } from './layers/WalkLayer';
import { LabelsLayer } from './layers/LabelsLayer';
import { OverlayLayer } from './layers/OverlayLayer';
import { SunLayer } from './layers/SunLayer';
import { SunHoursLayer } from './layers/SunHoursLayer';
import { MeasureLayer } from './layers/MeasureLayer';
import { SiteLayer } from './layers/SiteLayer';
import { buildPlotSite } from './layers/site/PlotSiteRenderer';
import { InteriorsLayer } from './layers/InteriorsLayer';
import { MinimapLayer } from './layers/MinimapLayer';
import { ShareLayer } from './layers/ShareLayer';

async function main(): Promise<void> {
  const layoutId = document.body.dataset.layout?.trim() || 'bgsan-e-1625';
  const assets = createAssetResolvers(window.location.href, layoutId);

  const [cfgRes, aptRes] = await Promise.all([
    fetch(assets.layoutUrl('config.json')),
    fetch(assets.layoutUrl('apartment.json')),
  ]);
  if (!cfgRes.ok) throw new Error(`Could not load layout config (${cfgRes.status})`);
  if (!aptRes.ok) throw new Error(`Could not load layout geometry (${aptRes.status})`);

  const config = (await cfgRes.json()) as LayoutConfig;
  const data = (await aptRes.json()) as ApartmentData;
  const planUp = data.source.planNorthArrowDeg ?? config.planUpAzimuthFallbackDeg;

  mountViewerShell(config, assets.hubUrl);

  const engine = new Engine(document.getElementById('app')!, data, config, planUp, assets);

  // Populate architectural telemetry & accuracy transparency sections in the Inspector Drawer
  engine.ui.renderSpecs(buildArchitecturalSpecs(config, data, planUp, engine.getUnits()));
  engine.bus.on('units:changed', ({ units }) => {
    engine.ui.renderSpecs(buildArchitecturalSpecs(config, data, planUp, units));
  });
  engine.ui.renderAccuracyCard({
    scaleSource: data.source.scaleSource,
    siteNote: config.siteOccludersNote,
    sunLabel: config.site.label,
  });

  // ── Register shared layers. Order controls initialization dependencies. ──
  await engine.add(new ShellLayer());
  await engine.add(new SiteLayer({ plotRenderer: buildPlotSite }));
  await engine.add(new InteriorsLayer());
  await engine.add(new SunLayer());
  await engine.add(new SunHoursLayer());
  await engine.add(new WalkLayer());
  await engine.add(new LabelsLayer());
  await engine.add(new OverlayLayer());
  await engine.add(new MeasureLayer());
  await engine.add(new MinimapLayer());
  await engine.add(new ShareLayer());

  document.getElementById('loading')?.remove();
  engine.start();
}

main().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading') ?? document.body;
  el.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
});
