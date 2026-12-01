import type { ApartmentData, CampusSiteData } from '../core/types';
import { computeMinimapTransform, planToCanvas, rectToCanvas } from './minimapMath';
import { PLAN_PALETTE, roomFillColor } from './planPalette';

export interface PlanSvgOptions {
  width?: number;
  height?: number;
  padPx?: number;
  showLabels?: boolean;
  showNorth?: boolean;
  shortLabels?: Record<string, string>;
  planUpAzimuth?: number;
}

function escXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

const f = (n: number): string => n.toFixed(2);

/**
 * Pure, Three.js-free procedural SVG floor-plan renderer.
 * Converts any layout's ApartmentData into a crisp pastel architectural thumbnail.
 */
export function renderFloorPlanSvg(data: ApartmentData, opts: PlanSvgOptions = {}): string {
  const width = opts.width ?? 320;
  const height = opts.height ?? 210;
  const padPx = opts.padPx ?? 16;
  const showLabels = opts.showLabels ?? true;
  const showNorth = opts.showNorth ?? true;
  const shortLabels = opts.shortLabels ?? {};
  const planUpAzimuth = opts.planUpAzimuth ?? data.source.planNorthArrowDeg ?? 0;

  const tf = computeMinimapTransform(data.outline, width, height, padPx);
  const parts: string[] = [];

  // 1. Building outline footprint
  const outlinePts = data.outline
    .map(([x, z]) => {
      const [px, py] = planToCanvas(x, z, tf);
      return `${f(px)},${f(py)}`;
    })
    .join(' ');
  parts.push(
    `<polygon class="plan-outline" points="${outlinePts}" fill="${PLAN_PALETTE.baseFill}" stroke="${PLAN_PALETTE.wallFill}" stroke-width="1.2" stroke-linejoin="round" />`,
  );

  // 2. Color-coded rooms
  for (const r of data.rooms) {
    const b = rectToCanvas(r, tf);
    const fill = roomFillColor(r);
    const stroke = r.type === 'balcony' ? PLAN_PALETTE.balconyBorder : PLAN_PALETTE.roomBorder;
    parts.push(
      `<rect class="plan-room" data-room-id="${escXml(r.id)}" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="${fill}" stroke="${stroke}" stroke-width="0.7" />`,
    );
  }

  // 3. Stairs & treads
  if (data.stairs?.length) {
    for (const fl of data.stairs) {
      const b = rectToCanvas(fl, tf);
      parts.push(
        `<rect class="plan-stair" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="none" stroke="${PLAN_PALETTE.stairStroke}" stroke-width="0.9" />`,
      );
      if (fl.steps > 1) {
        const alongX = fl.direction === '+x' || fl.direction === '-x';
        for (let i = 1; i < fl.steps; i++) {
          const t = i / fl.steps;
          if (alongX) {
            const sx = b.x + b.w * t;
            parts.push(
              `<line x1="${f(sx)}" y1="${f(b.y)}" x2="${f(sx)}" y2="${f(b.y + b.h)}" stroke="${PLAN_PALETTE.stairStroke}" stroke-width="0.7" />`,
            );
          } else {
            const sy = b.y + b.h * t;
            parts.push(
              `<line x1="${f(b.x)}" y1="${f(sy)}" x2="${f(b.x + b.w)}" y2="${f(sy)}" stroke="${PLAN_PALETTE.stairStroke}" stroke-width="0.7" />`,
            );
          }
        }
      }
    }
  }

  // 4. Open-to-sky (OTS) roof-slab cutouts
  if (data.roofCutouts?.length) {
    for (const cut of data.roofCutouts) {
      const b = rectToCanvas(cut, tf);
      parts.push(
        `<rect class="plan-ots" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="${PLAN_PALETTE.otsFill}" stroke="${PLAN_PALETTE.otsStroke}" stroke-width="1" stroke-dasharray="3.5 2.5" />`,
      );
    }
  }

  // 5. Non-walkable shafts (with subtle architectural cross)
  for (const s of data.shafts) {
    const b = rectToCanvas(s, tf);
    parts.push(
      `<rect class="plan-shaft" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="${PLAN_PALETTE.shaftFill}" stroke="${PLAN_PALETTE.shaftCross}" stroke-width="0.6" />`,
      `<line x1="${f(b.x)}" y1="${f(b.y)}" x2="${f(b.x + b.w)}" y2="${f(b.y + b.h)}" stroke="${PLAN_PALETTE.shaftCross}" stroke-width="0.6" />`,
      `<line x1="${f(b.x + b.w)}" y1="${f(b.y)}" x2="${f(b.x)}" y2="${f(b.y + b.h)}" stroke="${PLAN_PALETTE.shaftCross}" stroke-width="0.6" />`,
    );
  }

  // 6. Ground/floor railings (skip upper terrace parapets)
  for (const rl of data.rails) {
    if ((rl.y0 ?? 0) > 1.5) continue;
    const b = rectToCanvas(rl, tf);
    parts.push(
      `<rect class="plan-rail" x="${f(b.x)}" y="${f(b.y)}" width="${f(Math.max(1.8, b.w))}" height="${f(Math.max(1.8, b.h))}" fill="${PLAN_PALETTE.railingFill}" rx="0.5" />`,
    );
  }

  // 7. Walls
  for (const w of data.walls) {
    const b = rectToCanvas(w, tf);
    parts.push(
      `<rect class="plan-wall" x="${f(b.x)}" y="${f(b.y)}" width="${f(Math.max(1.8, b.w))}" height="${f(Math.max(1.8, b.h))}" fill="${PLAN_PALETTE.wallFill}" rx="0.4" />`,
    );
  }

  // 8. Openings (windows, sliding doors, doors)
  for (const o of data.openings) {
    let fill: string | null = null;
    if (o.kind === 'window' || o.kind === 'sliding-door') fill = PLAN_PALETTE.windowFill;
    else if (o.kind === 'door') fill = PLAN_PALETTE.doorFill;
    if (!fill) continue;
    const b = rectToCanvas(o, tf);
    parts.push(
      `<rect class="plan-opening" x="${f(b.x)}" y="${f(b.y)}" width="${f(Math.max(2, b.w))}" height="${f(Math.max(2, b.h))}" fill="${fill}" rx="0.5" />`,
    );
  }

  // 9. Concise room tags (only when the room fits the text cleanly)
  if (showLabels) {
    for (const r of data.rooms) {
      const b = rectToCanvas(r, tf);
      if (b.w < 22 || b.h < 13) continue;
      const short = shortLabels[r.id] ?? (r.id.length <= 6 ? r.id : r.name.slice(0, 6).toUpperCase());
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      parts.push(
        `<text class="plan-label" x="${f(cx)}" y="${f(cy)}" text-anchor="middle" dominant-baseline="central" fill="${PLAN_PALETTE.labelInk}" font-family="system-ui,-apple-system,sans-serif" font-size="7.5" font-weight="600" letter-spacing="0.03em">${escXml(short)}</text>`,
      );
    }
  }

  // 10. Rotated North indicator
  if (showNorth) {
    const rot = -planUpAzimuth;
    parts.push(
      `<g class="plan-north" transform="translate(20, 20) rotate(${f(rot)})">` +
        `<polygon points="0,-8 3.6,2.5 0,0.6 -3.6,2.5" fill="${PLAN_PALETTE.northInk}" />` +
        `<text x="0" y="9.5" text-anchor="middle" fill="${PLAN_PALETTE.northInk}" font-family="system-ui,-apple-system,sans-serif" font-size="7.5" font-weight="700">N</text>` +
        `</g>`,
    );
  }

  const label = `${data.project} ${data.unit} floor plan`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" ` +
    `preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escXml(label)}">` +
    parts.join('') +
    `</svg>`
  );
}

/**
 * Pure, Three.js-free procedural SVG campus master-plan thumbnail renderer
 * for hub directory cards.
 */
export function renderCampusPlanSvg(
  site: CampusSiteData,
  opts: { width?: number; height?: number; padPx?: number; showNorth?: boolean } = {},
): string {
  const width = opts.width ?? 340;
  const height = opts.height ?? 212;
  const padPx = opts.padPx ?? 14;
  const showNorth = opts.showNorth ?? true;

  const tf = computeMinimapTransform(site.siteBoundary, width, height, padPx);
  const polyPts = (pts: [number, number][]) =>
    pts
      .map(([x, z]) => {
        const [px, py] = planToCanvas(x, z, tf);
        return `${f(px)},${f(py)}`;
      })
      .join(' ');

  const parts: string[] = [];

  // 1. Main road & NE lake context
  parts.push(
    `<polygon points="${polyPts(site.mainRoad.carriageway)}" fill="#d8dce2" stroke="none" />`,
    `<polygon points="${polyPts(site.waterBody.water)}" fill="#bae6fd" stroke="#7dd3fc" stroke-width="0.7" />`,
  );

  // 2. Site revenue boundary & landscape base
  parts.push(
    `<polygon class="campus-boundary" points="${polyPts(site.siteBoundary)}" fill="#dfeed7" stroke="#5b7a4a" stroke-width="1.2" stroke-linejoin="round" />`,
  );

  // 3. Landscape zones (forest, driveways)
  for (const z of site.zones) {
    const fill = z.kind === 'driveway' ? '#cfd4dc' : z.kind === 'forest' ? '#bfdcb3' : '#d4e8c9';
    parts.push(`<polygon points="${polyPts(z.polygon)}" fill="${fill}" stroke="none" />`);
  }

  // 4. Sports courts
  for (const c of site.courts) {
    const b = rectToCanvas(c, tf);
    parts.push(
      `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(Math.max(2, b.w))}" height="${f(Math.max(2, b.h))}" fill="#86c5a3" stroke="#3b7a57" stroke-width="0.5" rx="1" />`,
    );
  }

  // 5. Clubhouse & swimming pool
  parts.push(
    `<polygon class="campus-clubhouse" points="${polyPts(site.clubhouse.polygon)}" fill="#d79b7c" stroke="#8a563c" stroke-width="0.8" />`,
  );
  const sp = rectToCanvas(site.clubhouse.swimmingPool, tf);
  parts.push(
    `<rect x="${f(sp.x)}" y="${f(sp.y)}" width="${f(Math.max(2, sp.w))}" height="${f(Math.max(2, sp.h))}" fill="#38bdf8" stroke="#0284c7" stroke-width="0.5" rx="0.8" />`,
  );

  // 6. All 8 residential towers
  for (const t of site.towers) {
    for (const poly of t.polygons) {
      parts.push(
        `<polygon class="campus-tower" points="${polyPts(poly)}" fill="#e9ded0" stroke="#4a3930" stroke-width="1" stroke-linejoin="round" />`,
      );
    }
    for (const lbl of t.labels) {
      const [lx, ly] = planToCanvas(lbl.at[0], lbl.at[1], tf);
      const short = lbl.text.replace(/^Tower\s+/i, '');
      parts.push(
        `<text x="${f(lx)}" y="${f(ly)}" text-anchor="middle" dominant-baseline="central" fill="#1e293b" font-family="system-ui,-apple-system,sans-serif" font-size="7" font-weight="700">${escXml(short)}</text>`,
      );
    }
  }

  // 7. North arrow
  if (showNorth) {
    const rot = -(site.calibration.planNorthArrowDeg ?? 0);
    parts.push(
      `<g class="plan-north" transform="translate(20, 20) rotate(${f(rot)})">` +
        `<polygon points="0,-8 3.6,2.5 0,0.6 -3.6,2.5" fill="${PLAN_PALETTE.northInk}" />` +
        `<text x="0" y="9.5" text-anchor="middle" fill="${PLAN_PALETTE.northInk}" font-family="system-ui,-apple-system,sans-serif" font-size="7.5" font-weight="700">N</text>` +
        `</g>`,
    );
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" ` +
    `preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escXml(`${site.project} campus master plan`)}">` +
    parts.join('') +
    `</svg>`
  );
}
