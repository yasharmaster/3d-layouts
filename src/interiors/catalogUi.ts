import type { ApartmentData, PlanRect, Room } from '../core/types';
import { rectCenter } from '../core/types';
import { pointInPolygon } from '../geometry/collision';
import { formatFeetInches, formatMeasureDistance, formatRoomDims, type UnitSystem } from '../ui/units';
import { checkClearances, itemFootprint, itemsCollide3D, rectsOverlap } from './placement';
import type { CatalogItem, PlacedItem } from './types';

export type CatalogFilterKey = 'all' | 'living' | 'bedroom' | 'dining-kitchen' | 'bath-outdoor';

export interface CatalogFilterTabMeta {
  key: CatalogFilterKey;
  label: string;
}

export const CATALOG_FILTER_TABS: CatalogFilterTabMeta[] = [
  { key: 'all', label: 'All' },
  { key: 'living', label: 'Living' },
  { key: 'bedroom', label: 'Bed & Study' },
  { key: 'dining-kitchen', label: 'Dining & Kitchen' },
  { key: 'bath-outdoor', label: 'Bath & Balcony' },
];

/** Map any standard `CatalogItem` to its primary buyer-facing visual catalog group. */
export function catalogGroupForItem(item: CatalogItem): Exclude<CatalogFilterKey, 'all'> {
  if (item.category === 'living' || item.id === 'tv-unit' || item.id === 'shoe-rack') {
    return 'living';
  }
  if (item.category === 'bedroom' || item.id === 'wardrobe') {
    return 'bedroom';
  }
  if (item.category === 'dining' || item.category === 'kitchen') {
    return 'dining-kitchen';
  }
  return 'bath-outdoor';
}

/** Filter standard catalog entries (excluding `custom-glb`) by category pill + optional search text. */
export function filterCatalogItems(
  catalog: CatalogItem[],
  filter: CatalogFilterKey,
  query = '',
): CatalogItem[] {
  const q = query.trim().toLowerCase();
  return catalog.filter((item) => {
    if (item.id === 'custom-glb') return false;
    if (filter !== 'all' && catalogGroupForItem(item) !== filter) return false;
    if (!q) return true;
    return `${item.name} ${item.category} ${item.model}`.toLowerCase().includes(q);
  });
}

/** Strip trailing parenthetical metric dimensions from a catalog item title for compact cards. */
export function stripCatalogBaseName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim();
}

/** Format compact card dimensions in the active unit system (`7′1″ × 2′11″` or `2.15 × 0.90 m`). */
export function formatCatalogCardDims(item: CatalogItem, units: UnitSystem): string {
  if (item.model === 'tv' || item.model === 'wall-art' || item.model === 'mirror' || item.model === 'curtain') {
    const w = units === 'imperial' ? formatFeetInches(item.size[0], { compact: true }) : `${item.size[0].toFixed(2)} m`;
    const h = units === 'imperial' ? formatFeetInches(item.size[2], { compact: true }) : `${item.size[2].toFixed(2)} m`;
    return `${w} × ${h} · Wall`;
  }
  const base = formatRoomDims(item.size[0], item.size[1], units);
  return item.wallMounted ? `${base} · Wall` : base;
}

function safeHex(color: string | undefined, fallback: string): string {
  return color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : fallback;
}

/**
 * Render a crisp 48×36 top-down architectural SVG plan silhouette for a catalog card,
 * tinted with the item's primary & secondary finishes.
 */
export function renderCatalogItemSvg(item: CatalogItem): string {
  const c1 = safeHex(item.color, '#c8bfb2');
  const c2 = safeHex(item.secondaryColor, '#6a5644');
  const stroke = 'rgba(15,23,42,0.42)';

  switch (item.model) {
    case 'bed':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="10" y="3" width="28" height="30" rx="2.5" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `<rect x="10" y="3" width="28" height="4.5" rx="1" fill="${c2}"/>` +
        `<rect x="13" y="9" width="9.5" height="5.5" rx="1.5" fill="#ffffff" stroke="${stroke}" stroke-width="0.9"/>` +
        `<rect x="25.5" y="9" width="9.5" height="5.5" rx="1.5" fill="#ffffff" stroke="${stroke}" stroke-width="0.9"/>` +
        `<line x1="10.5" y1="18" x2="37.5" y2="18" stroke="${c2}" stroke-width="1.1"/>` +
        `</svg>`
      );
    case 'sofa':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="5" y="9" width="38" height="18" rx="3" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `<rect x="5" y="9" width="38" height="5" rx="2" fill="${c2}"/>` +
        `<rect x="5" y="11" width="4.5" height="15" rx="1.5" fill="${c2}"/>` +
        `<rect x="38.5" y="11" width="4.5" height="15" rx="1.5" fill="${c2}"/>` +
        `<line x1="19" y1="14" x2="19" y2="26.5" stroke="${stroke}" stroke-width="0.9"/>` +
        `<line x1="29" y1="14" x2="29" y2="26.5" stroke="${stroke}" stroke-width="0.9"/>` +
        `</svg>`
      );
    case 'l-sofa':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<path d="M6 7 H42 V21 H21 V30 H6 Z" fill="${c1}" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"/>` +
        `<rect x="6" y="7" width="36" height="4.5" rx="1.5" fill="${c2}"/>` +
        `<rect x="6" y="7" width="4.5" height="23" rx="1.5" fill="${c2}"/>` +
        `</svg>`
      );
    case 'armchair':
    case 'balcony-chair':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="13" y="7" width="22" height="21" rx="4" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `<rect x="13" y="7" width="22" height="5" rx="2" fill="${c2}"/>` +
        `<rect x="13" y="10" width="4" height="17" rx="1.5" fill="${c2}"/>` +
        `<rect x="31" y="10" width="4" height="17" rx="1.5" fill="${c2}"/>` +
        `</svg>`
      );
    case 'dining-table':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="12" y="4" width="6" height="4" rx="1.2" fill="${c2}"/>` +
        `<rect x="21" y="4" width="6" height="4" rx="1.2" fill="${c2}"/>` +
        `<rect x="30" y="4" width="6" height="4" rx="1.2" fill="${c2}"/>` +
        `<rect x="12" y="28" width="6" height="4" rx="1.2" fill="${c2}"/>` +
        `<rect x="21" y="28" width="6" height="4" rx="1.2" fill="${c2}"/>` +
        `<rect x="30" y="28" width="6" height="4" rx="1.2" fill="${c2}"/>` +
        `<rect x="8" y="9" width="32" height="18" rx="2.5" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `</svg>`
      );
    case 'desk':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<circle cx="24" cy="26" r="5.5" fill="${c2}" stroke="${stroke}" stroke-width="1"/>` +
        `<rect x="8" y="7" width="32" height="14" rx="2" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `</svg>`
      );
    case 'tv':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="18" y="12" width="12" height="3" rx="1" fill="${c2}"/>` +
        `<rect x="6" y="15" width="36" height="5" rx="1.5" fill="${c1}" stroke="${stroke}" stroke-width="1"/>` +
        `</svg>`
      );
    case 'kitchen-hob':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="5" y="9" width="38" height="18" rx="2" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `<rect x="16" y="11.5" width="16" height="13" rx="1.5" fill="${c2}"/>` +
        `<circle cx="20.5" cy="15.2" r="2" fill="none" stroke="#e2e8f0" stroke-width="1"/>` +
        `<circle cx="27.5" cy="15.2" r="2" fill="none" stroke="#e2e8f0" stroke-width="1"/>` +
        `<circle cx="20.5" cy="21" r="2" fill="none" stroke="#e2e8f0" stroke-width="1"/>` +
        `<circle cx="27.5" cy="21" r="2" fill="none" stroke="#e2e8f0" stroke-width="1"/>` +
        `</svg>`
      );
    case 'kitchen-sink':
    case 'vanity':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="6" y="9" width="36" height="18" rx="2" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `<rect x="15" y="12" width="18" height="12" rx="2.5" fill="#e2e8f0" stroke="${c2}" stroke-width="1.2"/>` +
        `<circle cx="24" cy="18" r="1.4" fill="${c2}"/>` +
        `</svg>`
      );
    case 'wc':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="16" y="5" width="16" height="5.5" rx="1.5" fill="${c2}" stroke="${stroke}" stroke-width="1"/>` +
        `<ellipse cx="24" cy="20" rx="7.5" ry="10" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `</svg>`
      );
    case 'pouf':
    case 'balcony-table':
    case 'side-table':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<circle cx="24" cy="18" r="10.5" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `<circle cx="24" cy="18" r="7" fill="none" stroke="${c2}" stroke-width="0.9" stroke-opacity="0.55"/>` +
        `</svg>`
      );
    case 'rug':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="7" y="7" width="34" height="22" rx="1.5" fill="${c1}" stroke="${c2}" stroke-width="1.5"/>` +
        `<rect x="10.5" y="10.5" width="27" height="15" rx="0.8" fill="none" stroke="${c2}" stroke-width="0.9" stroke-opacity="0.7"/>` +
        `<polygon points="24,13 30,18 24,23 18,18" fill="none" stroke="${c2}" stroke-width="0.9" stroke-opacity="0.65"/>` +
        `<line x1="4.5" y1="10" x2="7" y2="10" stroke="${c2}" stroke-width="0.9"/>` +
        `<line x1="4.5" y1="15" x2="7" y2="15" stroke="${c2}" stroke-width="0.9"/>` +
        `<line x1="4.5" y1="21" x2="7" y2="21" stroke="${c2}" stroke-width="0.9"/>` +
        `<line x1="4.5" y1="26" x2="7" y2="26" stroke="${c2}" stroke-width="0.9"/>` +
        `<line x1="41" y1="10" x2="43.5" y2="10" stroke="${c2}" stroke-width="0.9"/>` +
        `<line x1="41" y1="15" x2="43.5" y2="15" stroke="${c2}" stroke-width="0.9"/>` +
        `<line x1="41" y1="21" x2="43.5" y2="21" stroke="${c2}" stroke-width="0.9"/>` +
        `<line x1="41" y1="26" x2="43.5" y2="26" stroke="${c2}" stroke-width="0.9"/>` +
        `</svg>`
      );
    case 'curtain':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="5" y="11" width="38" height="2.4" rx="1" fill="${stroke}"/>` +
        `<path d="M6 15 Q9 22 12 15 Q15 22 18 15" fill="none" stroke="${c1}" stroke-width="2.2" stroke-linecap="round"/>` +
        `<path d="M18 15 Q24 19 30 15" fill="none" stroke="${c2}" stroke-width="1.4" stroke-dasharray="2 1.5"/>` +
        `<path d="M30 15 Q33 22 36 15 Q39 22 42 15" fill="none" stroke="${c1}" stroke-width="2.2" stroke-linecap="round"/>` +
        `</svg>`
      );
    case 'plant':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<circle cx="24" cy="18" r="8.5" fill="${c2}" stroke="${stroke}" stroke-width="1.1"/>` +
        `<ellipse cx="24" cy="11" rx="3.4" ry="6" fill="${c1}" stroke="${stroke}" stroke-width="0.8"/>` +
        `<ellipse cx="24" cy="25" rx="3.4" ry="6" fill="${c1}" stroke="${stroke}" stroke-width="0.8"/>` +
        `<ellipse cx="17" cy="18" rx="6" ry="3.4" fill="${c1}" stroke="${stroke}" stroke-width="0.8"/>` +
        `<ellipse cx="31" cy="18" rx="6" ry="3.4" fill="${c1}" stroke="${stroke}" stroke-width="0.8"/>` +
        `<circle cx="24" cy="18" r="2.2" fill="#3a2c22"/>` +
        `</svg>`
      );
    case 'wall-art':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="8" y="6" width="32" height="24" rx="1.8" fill="#f7f4ed" stroke="${c2}" stroke-width="2.2"/>` +
        `<path d="M16 25 V17 A6 6 0 0 1 28 17 V25 Z" fill="${c1}" opacity="0.88"/>` +
        `<circle cx="31" cy="14" r="3.2" fill="${c2}" opacity="0.75"/>` +
        `</svg>`
      );
    case 'mirror':
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="14" y="4" width="20" height="28" rx="4" fill="#dcebf5" stroke="${c1}" stroke-width="2.2"/>` +
        `<line x1="18" y1="24" x2="28" y2="10" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>` +
        `<line x1="23" y1="25" x2="30" y2="15" stroke="#ffffff" stroke-width="1" stroke-linecap="round"/>` +
        `</svg>`
      );
    default:
      return (
        `<svg viewBox="0 0 48 36" aria-hidden="true">` +
        `<rect x="7" y="10" width="34" height="16" rx="2.2" fill="${c1}" stroke="${stroke}" stroke-width="1.2"/>` +
        `<line x1="24" y1="10.5" x2="24" y2="25.5" stroke="${c2}" stroke-width="1" stroke-opacity="0.65"/>` +
        `</svg>`
      );
  }
}

export interface WallClearanceGuide {
  distanceM: number;
  side: 'N' | 'S' | 'E' | 'W';
  from: [number, number];
  to: [number, number];
}

export interface LiveFitEvaluation {
  status: 'ok' | 'warning' | 'error';
  /** Three.js hex color for the live 3D selection bounding box (`green` / `amber` / `red`). */
  boxHex: number;
  /** Concise human-readable status message in the active unit system. */
  summary: string;
  /** Nearest clear distance & floor guide segment to a structural wall (null if overlapping or none nearby). */
  wallGuide: WallClearanceGuide | null;
}

export const FIT_COLOR_OK = 0x16a34a;
export const FIT_COLOR_WARN = 0xd97706;
export const FIT_COLOR_ERR = 0xef4444;

/** Find the shortest orthogonal clear gap from an item footprint to any structural wall face within 3 m. */
export function findNearestWallClearance(fp: PlanRect, apt: ApartmentData): WallClearanceGuide | null {
  const midX = (fp.x0 + fp.x1) / 2;
  const midZ = (fp.z0 + fp.z1) / 2;
  let best: WallClearanceGuide | null = null;

  for (const w of apt.walls) {
    // Check walls spanning Z across the item's Z band (East / West clearance)
    const overlapZ0 = Math.max(fp.z0, w.z0);
    const overlapZ1 = Math.min(fp.z1, w.z1);
    if (overlapZ1 - overlapZ0 > 0.04) {
      const gz = Math.max(overlapZ0, Math.min(overlapZ1, midZ));
      // Wall to the West (w.x1 <= fp.x0)
      if (w.x1 <= fp.x0 + 0.005) {
        const d = Math.max(0, fp.x0 - w.x1);
        if (d <= 3.0 && (!best || d < best.distanceM)) {
          best = { distanceM: d, side: 'W', from: [fp.x0, gz], to: [w.x1, gz] };
        }
      }
      // Wall to the East (w.x0 >= fp.x1)
      if (w.x0 >= fp.x1 - 0.005) {
        const d = Math.max(0, w.x0 - fp.x1);
        if (d <= 3.0 && (!best || d < best.distanceM)) {
          best = { distanceM: d, side: 'E', from: [fp.x1, gz], to: [w.x0, gz] };
        }
      }
    }

    // Check walls spanning X across the item's X band (North / South clearance)
    const overlapX0 = Math.max(fp.x0, w.x0);
    const overlapX1 = Math.min(fp.x1, w.x1);
    if (overlapX1 - overlapX0 > 0.04) {
      const gx = Math.max(overlapX0, Math.min(overlapX1, midX));
      // Wall to the North (w.z1 <= fp.z0)
      if (w.z1 <= fp.z0 + 0.005) {
        const d = Math.max(0, fp.z0 - w.z1);
        if (d <= 3.0 && (!best || d < best.distanceM)) {
          best = { distanceM: d, side: 'N', from: [gx, fp.z0], to: [gx, w.z1] };
        }
      }
      // Wall to the South (w.z0 >= fp.z1)
      if (w.z0 >= fp.z1 - 0.005) {
        const d = Math.max(0, w.z0 - fp.z1);
        if (d <= 3.0 && (!best || d < best.distanceM)) {
          best = { distanceM: d, side: 'S', from: [gx, fp.z1], to: [gx, w.z0] };
        }
      }
    }
  }

  return best;
}

/**
 * Evaluate live fit status (`ok` / `warning` / `error`), 3D bounding-box color, and nearest-wall
 * distance readout for a specific placed item (including symmetric pairwise item collisions).
 */
export function evaluateItemLiveFit(
  uid: string,
  items: PlacedItem[],
  catalogById: Map<string, CatalogItem>,
  apt: ApartmentData,
  units: UnitSystem,
): LiveFitEvaluation | null {
  const target = items.find((i) => i.uid === uid);
  if (!target) return null;

  const warnings = checkClearances(items, catalogById, apt, units);
  const direct = warnings.filter((w) => w.itemUid === uid);

  // `checkClearances` emits `item-overlap` on the earlier array index `i < j`, so also check
  // pairwise collisions where `target` was the second item (`j`).
  const targetFp = itemFootprint(target);
  const targetCat = catalogById.get(target.catalogId);

  let collidedPeerLabel: string | null = null;
  for (const other of items) {
    if (other.uid === uid) continue;
    const otherCat = catalogById.get(other.catalogId);
    if (itemsCollide3D(target, other, targetCat, otherCat, targetFp, itemFootprint(other))) {
      collidedPeerLabel = other.label ?? otherCat?.name ?? other.catalogId;
      break;
    }
  }

  const wallGuide = findNearestWallClearance(targetFp, apt);

  const firstErr = direct.find((w) => w.severity === 'error');
  if (firstErr || collidedPeerLabel) {
    const summary = firstErr
      ? firstErr.message
      : `${target.label ?? target.catalogId} collides with ${collidedPeerLabel}`;
    return {
      status: 'error',
      boxHex: FIT_COLOR_ERR,
      summary,
      wallGuide,
    };
  }

  const firstWarn = direct.find((w) => w.severity === 'warning');
  if (firstWarn) {
    return {
      status: 'warning',
      boxHex: FIT_COLOR_WARN,
      summary: firstWarn.message,
      wallGuide,
    };
  }

  let summary = '✓ Clear fit';
  if (wallGuide) {
    if (wallGuide.distanceM <= 0.025) {
      summary = '✓ Clear fit · flush to wall';
    } else {
      summary = `✓ Clear fit · ${formatMeasureDistance(wallGuide.distanceM, units)} from wall`;
    }
  }

  return {
    status: 'ok',
    boxHex: FIT_COLOR_OK,
    summary,
    wallGuide,
  };
}

/**
 * Find a clear, non-overlapping floor coordinate near the target room center when placing a new item,
 * preventing newly added furniture from blindly stacking onto the exact same `(cx, cz)` spot.
 */
export function findSmartSpawnPosition(
  cat: CatalogItem,
  room: Room,
  existingItems: PlacedItem[],
  catalogById: Map<string, CatalogItem>,
  apt: ApartmentData,
): { x: number; z: number } {
  const [cx, cz] = rectCenter(room);
  const elevated = Boolean(cat.wallMounted) || (cat.elevationM ?? 0) >= 0.9;
  const isRug = Boolean(cat.walkThrough);
  const structural: PlanRect[] = [...apt.walls, ...apt.shafts, ...apt.rails];
  const floorPeers = existingItems
    .filter((it) => {
      const c = catalogById.get(it.catalogId);
      if (isRug) return Boolean(c?.walkThrough);
      if (c?.walkThrough) return false;
      const itElev = Boolean(c?.wallMounted) || (it.y ?? c?.elevationM ?? 0) >= 0.9;
      return itElev === elevated;
    })
    .map((it) => itemFootprint(it));

  const offsets: [number, number][] = [[0, 0]];
  const steps = [0.45, 0.9, 1.35, 1.8];
  for (const r of steps) {
    offsets.push(
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
      [r, r],
      [-r, r],
      [r, -r],
      [-r, -r],
    );
  }

  for (const [dx, dz] of offsets) {
    const x = Number((cx + dx).toFixed(2));
    const z = Number((cz + dz).toFixed(2));
    if (!pointInPolygon(x, z, apt.outline)) continue;
    const fp = itemFootprint({ x, z, width: cat.size[0], depth: cat.size[1], rotationDeg: 0 });
    if (!elevated && structural.some((w) => rectsOverlap(fp, w, 0.02))) continue;
    if (floorPeers.some((p) => rectsOverlap(fp, p, 0.03))) continue;
    return { x, z };
  }

  return { x: Number(cx.toFixed(2)), z: Number(cz.toFixed(2)) };
}
