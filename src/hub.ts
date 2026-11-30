import type { LayoutConfig } from './config/layoutConfig';
import type { ApartmentData } from './core/types';
import { renderFloorPlanSvg } from './ui/planSvg';

async function hydrateHubCards(): Promise<void> {
  const cards = Array.from(document.querySelectorAll<HTMLElement>('.layout-card[data-layout-id]'));
  await Promise.all(
    cards.map(async (card) => {
      const id = card.dataset.layoutId?.trim();
      const preview = card.querySelector<HTMLElement>('.card-preview');
      if (!id || !preview) return;
      try {
        const [aptRes, cfgRes] = await Promise.all([
          fetch(`./layouts/${id}/apartment.json`),
          fetch(`./layouts/${id}/config.json`),
        ]);
        if (!aptRes.ok) return;
        const apt = (await aptRes.json()) as ApartmentData;
        const cfg = cfgRes.ok ? ((await cfgRes.json()) as LayoutConfig) : null;
        preview.innerHTML = renderFloorPlanSvg(apt, {
          width: 340,
          height: 212,
          padPx: 14,
          showLabels: true,
          showNorth: true,
          shortLabels: cfg?.minimapShortLabels,
          planUpAzimuth: apt.source.planNorthArrowDeg ?? cfg?.planUpAzimuthFallbackDeg ?? 0,
        });
        preview.classList.add('is-loaded');
      } catch {
        // Keep clean placeholder state if offline or asset fetch fails
      }
    }),
  );
}

void hydrateHubCards();
