import './styles/main.css';
import { Engine } from './core/Engine';
import type { ApartmentData } from './core/types';
import { PLAN_UP_AZIMUTH_FALLBACK_DEG, FLOOR_NUMBER, FLOOR_TO_FLOOR_M } from './config/building';
import { UNIT_FFL_M, CEILING_HEIGHT_M } from './config/levels';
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
  const res = await fetch(new URL('data/apartment/e1625.json', document.baseURI));
  if (!res.ok) throw new Error(`Could not load apartment data (${res.status})`);
  const data = (await res.json()) as ApartmentData;
  const planUp = data.source.planNorthArrowDeg ?? PLAN_UP_AZIMUTH_FALLBACK_DEG;

  const engine = new Engine(document.getElementById('app')!, data, planUp);
  engine.folder('Layers');

  // ── Register layers here. Order matters only for GUI ordering. ──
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

  document.getElementById('info-floor')!.textContent =
    `Floor ${FLOOR_NUMBER} · FFL ${UNIT_FFL_M.toFixed(2)} m · floor-to-floor ${FLOOR_TO_FLOOR_M.toFixed(2)} m · clear height ${CEILING_HEIGHT_M.toFixed(2)} m · plan-up = ${planUp.toFixed(1)}° from true north`;
  document.getElementById('loading')?.remove();
  engine.start();
}

main().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) el.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
});
