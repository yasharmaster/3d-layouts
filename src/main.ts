import './styles/main.css';
import { Engine } from './core/Engine';
import type { ApartmentData } from './core/types';
import {
  ceilingHeightM,
  createAssetResolvers,
  unitFflM,
  type LayoutConfig,
} from './config/layoutConfig';
import { mountViewerShell } from './ui/viewerTemplate';
import { ShellLayer } from './layers/ShellLayer';
import { WalkLayer } from './layers/WalkLayer';
import { LabelsLayer } from './layers/LabelsLayer';
import { OverlayLayer } from './layers/OverlayLayer';
import { SunLayer } from './layers/SunLayer';
import { SunHoursLayer } from './layers/SunHoursLayer';
import { MeasureLayer } from './layers/MeasureLayer';
import { SiteLayer } from './layers/SiteLayer';
import { InteriorsLayer } from './layers/InteriorsLayer';
import { MinimapLayer } from './layers/MinimapLayer';
import { ShareLayer } from './layers/ShareLayer';

async function main(): Promise<void> {
  const layoutId = document.body.dataset.layout?.trim() || 'bgsan-e-1625';
  const assets = createAssetResolvers(window.location.href, layoutId);

  const [cfgRes, aptRes] = await Promise.all([
    fetch(assets.layoutUrl('config.json'), { cache: 'no-cache' }),
    fetch(assets.layoutUrl('apartment.json'), { cache: 'no-cache' }),
  ]);
  if (!cfgRes.ok) throw new Error(`Could not load layout config (${cfgRes.status})`);
  if (!aptRes.ok) throw new Error(`Could not load layout geometry (${aptRes.status})`);

  const config = (await cfgRes.json()) as LayoutConfig;
  const data = (await aptRes.json()) as ApartmentData;
  const planUp = data.source.planNorthArrowDeg ?? config.planUpAzimuthFallbackDeg;

  mountViewerShell(config, assets.hubUrl);

  const engine = new Engine(document.getElementById('app')!, data, config, planUp, assets);
  engine.folder('Layers');

  // ── Register shared layers. Order controls GUI ordering. ──
  await engine.add(new ShellLayer());
  await engine.add(new SiteLayer());
  await engine.add(new InteriorsLayer());
  await engine.add(new SunLayer());
  await engine.add(new SunHoursLayer());
  await engine.add(new WalkLayer());
  await engine.add(new LabelsLayer());
  await engine.add(new OverlayLayer());
  await engine.add(new MeasureLayer());
  await engine.add(new MinimapLayer());
  await engine.add(new ShareLayer());

  // Hub link in Tools folder
  engine.folder('Tools').add({ hub: () => (window.location.href = assets.hubUrl) }, 'hub').name('← All 3D layouts');

  const b = config.building;
  const ceilH = ceilingHeightM(b);
  const ffl = unitFflM(b);
  const levelLabel =
    b.floorNumber > 0
      ? `Floor ${b.floorNumber} · FFL ${ffl.toFixed(2)} m`
      : `Ground Floor · plinth ${(b.plinthHeightM ?? 0).toFixed(2)} m`;
  document.getElementById('info-floor')!.textContent =
    `${levelLabel} · floor-to-floor ${b.floorToFloorM.toFixed(2)} m · clear height ${ceilH.toFixed(2)} m · plan-up = ${planUp.toFixed(1)}° from true north`;
  document.getElementById('loading')?.remove();
  engine.start();
}

main().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading') ?? document.body;
  el.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
});
