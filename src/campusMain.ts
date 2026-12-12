import './styles/main.css';
import './styles/inspector.css';
import { Engine } from './core/Engine';
import type { CampusSiteData } from './core/types';
import { createAssetResolvers, type LayoutConfig } from './config/layoutConfig';
import { mountViewerShell } from './ui/viewerTemplate';
import { buildCampusSpecs } from './ui/inspectorState';
import { SiteLayer } from './layers/SiteLayer';
import { SunLayer } from './layers/SunLayer';
import { CampusOrbitLayer } from './layers/CampusOrbitLayer';
import { ShareLayer } from './layers/ShareLayer';

async function main(): Promise<void> {
  const layoutId = document.body.dataset.layout?.trim() || 'bgsan';
  const assets = createAssetResolvers(window.location.href, layoutId);
  const isStandalone = import.meta.env.VITE_STANDALONE === 'true';

  const [cfgRes, siteRes] = await Promise.all([
    fetch(assets.layoutUrl('config.json')),
    fetch(assets.layoutUrl('site.json')),
  ]);
  if (!cfgRes.ok) throw new Error(`Could not load campus config (${cfgRes.status})`);
  if (!siteRes.ok) throw new Error(`Could not load campus geometry (${siteRes.status})`);

  const config = (await cfgRes.json()) as LayoutConfig;
  const site = (await siteRes.json()) as CampusSiteData;
  const planUp = site.calibration.planNorthArrowDeg ?? config.planUpAzimuthFallbackDeg;

  mountViewerShell(config, assets.hubUrl, { showHubLink: !isStandalone });

  const engine = new Engine(document.getElementById('app')!, null, config, planUp, assets, site.siteBoundary);

  engine.ui.renderSpecs(buildCampusSpecs(config, site, planUp, engine.getUnits()));
  engine.bus.on('units:changed', ({ units }) => {
    engine.ui.renderSpecs(buildCampusSpecs(config, site, planUp, units));
  });
  engine.ui.renderAccuracyCard({
    scaleSource: `Calibrated to Sanction Plan (${site.calibration.sanctionTotalSiteAreaM2.toLocaleString('en-US')} m² revenue boundary · Key Plan ${site.calibration.keyPlanScaleMPerPt} m/pt, Block Plan ${site.calibration.blockPlanScaleMPerPt} m/pt)`,
    siteNote: config.siteOccludersNote,
    sunLabel: config.site.label,
    disclaimer:
      'Community 3D visualization derived from Master Plan & Sanction Plan drawings for campus orientation and daylight exploration; indicative only — refer to official Brigade documentation for final specifications.',
  });

  await engine.add(new SiteLayer({ preloadedSite: site }));
  await engine.add(new SunLayer());
  await engine.add(new CampusOrbitLayer(site.siteBoundary));
  await engine.add(new ShareLayer());

  document.getElementById('loading')?.remove();
  engine.start();
}

main().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading') ?? document.body;
  el.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
});
