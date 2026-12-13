import type { ApartmentData, Opening, PlanRect, Wall } from '../core/types';
import { pointInPolygon } from '../geometry/collision';
import { formatClearanceDistance, type UnitSystem } from '../ui/units';
import type { CatalogItem, ClearanceWarning, ModelKind, PlacedItem } from './types';

/** Axis-aligned plan footprint (m) of a placed item, accounting for arbitrary rotation. */
export function itemFootprint(item: Pick<PlacedItem, 'x' | 'z' | 'width' | 'depth' | 'rotationDeg'>): PlanRect {
  const rad = (item.rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const hx = (item.width * c + item.depth * s) / 2;
  const hz = (item.width * s + item.depth * c) / 2;
  return { x0: item.x - hx, x1: item.x + hx, z0: item.z - hz, z1: item.z + hz };
}

/**
 * Walk-collision plan rectangles for a placed item.
 * L-shaped sectionals split into two accurate boxes (main seat run + chaise wing) so the open
 * floor space in front of the non-chaise seats never becomes an invisible collision block.
 */
export function itemColliderRects(
  item: Pick<PlacedItem, 'x' | 'z' | 'width' | 'depth' | 'rotationDeg' | 'chaiseSide'>,
  model?: ModelKind,
): PlanRect[] {
  if (model !== 'l-sofa') {
    return [itemFootprint(item)];
  }
  const w = Math.max(0.1, item.width);
  const d = Math.max(0.04, item.depth);
  const mainD = Math.min(0.9, d * 0.56);
  const chaiseW = Math.min(0.92, w * 0.4);
  const cs = item.chaiseSide === 'right' ? 1 : -1;

  // Match Three.js `grp.rotation.y = -degToRad(rotationDeg)` (clockwise on XZ plan):
  // worldX = item.x + lx * cos(rad) - lz * sin(rad)
  // worldZ = item.z + lx * sin(rad) + lz * cos(rad)
  const rad = (item.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const localBoxToWorld = (lx: number, lz: number, bw: number, bd: number): PlanRect => {
    const wx = item.x + lx * cos - lz * sin;
    const wz = item.z + lx * sin + lz * cos;
    return itemFootprint({ x: wx, z: wz, width: bw, depth: bd, rotationDeg: item.rotationDeg });
  };

  return [
    // Main run along local -Z
    localBoxToWorld(0, -d / 2 + mainD / 2, w, mainD),
    // Chaise wing extending along local +Z on either -X ('left') or +X ('right')
    localBoxToWorld(cs * (w / 2 - chaiseW / 2), -d / 2 + mainD + (d - mainD) / 2, chaiseW, d - mainD),
  ];
}

/** True if two axis-aligned plan rectangles overlap by more than `eps` metres on both axes. */
export function rectsOverlap(a: PlanRect, b: PlanRect, eps = 0.015): boolean {
  return Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > eps && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > eps;
}

export interface SnapOptions {
  gridM?: number;
  wallSnapM?: number;
  wallGapM?: number;
}

/**
 * Snap an item's centre to a 5 cm grid and pull its edge flush against any nearby wall face
 * (leaving a small `wallGapM` paint clearance so it sits cleanly without z-fighting).
 */
export function snapPosition(
  x: number,
  z: number,
  width: number,
  depth: number,
  rotationDeg: number,
  walls: Wall[],
  opts: SnapOptions = {},
): { x: number; z: number; snappedToWall: boolean } {
  const gridM = opts.gridM ?? 0.05;
  const wallSnapM = opts.wallSnapM ?? 0.14;
  const wallGapM = opts.wallGapM ?? 0.012;

  let sx = gridM > 0 ? Math.round(x / gridM) * gridM : x;
  let sz = gridM > 0 ? Math.round(z / gridM) * gridM : z;

  const fp = itemFootprint({ x: sx, z: sz, width, depth, rotationDeg });
  const hx = (fp.x1 - fp.x0) / 2;
  const hz = (fp.z1 - fp.z0) / 2;

  let bestDx = wallSnapM + 1;
  let snapX: number | null = null;
  let bestDz = wallSnapM + 1;
  let snapZ: number | null = null;

  for (const w of walls) {
    // Wall spans Z overlapping item's Z range → can snap X face
    const overlapZ = Math.min(fp.z1, w.z1) - Math.max(fp.z0, w.z0) > -0.15;
    if (overlapZ) {
      // Item west face (sx - hx) to wall east face (w.x1)
      const dWest = Math.abs(sx - hx - w.x1);
      if (dWest < bestDx) {
        bestDx = dWest;
        snapX = w.x1 + hx + wallGapM;
      }
      // Item east face (sx + hx) to wall west face (w.x0)
      const dEast = Math.abs(sx + hx - w.x0);
      if (dEast < bestDx) {
        bestDx = dEast;
        snapX = w.x0 - hx - wallGapM;
      }
    }

    // Wall spans X overlapping item's X range → can snap Z face
    const overlapX = Math.min(fp.x1, w.x1) - Math.max(fp.x0, w.x0) > -0.15;
    if (overlapX) {
      // Item north face (sz - hz) to wall south face (w.z1)
      const dNorth = Math.abs(sz - hz - w.z1);
      if (dNorth < bestDz) {
        bestDz = dNorth;
        snapZ = w.z1 + hz + wallGapM;
      }
      // Item south face (sz + hz) to wall north face (w.z0)
      const dSouth = Math.abs(sz + hz - w.z0);
      if (dSouth < bestDz) {
        bestDz = dSouth;
        snapZ = w.z0 - hz - wallGapM;
      }
    }
  }

  let snappedToWall = false;
  if (snapX !== null && bestDx <= wallSnapM) {
    sx = snapX;
    snappedToWall = true;
  }
  if (snapZ !== null && bestDz <= wallSnapM) {
    sz = snapZ;
    snappedToWall = true;
  }

  return { x: Number(sx.toFixed(3)), z: Number(sz.toFixed(3)), snappedToWall };
}

/**
 * Interior door-swing direction per Schedule C opening ID:
 * 'N' (-z), 'S' (+z), 'E' (+x), 'W' (-x).
 */
const DOOR_SWING_SIDE: Record<string, 'N' | 'S' | 'E' | 'W'> = {
  'D-BR2': 'N',
  'D-T2': 'N',
  'D-MBR': 'E',
  'D-T1': 'W',
  'D-MAIN': 'E',
  'D-BR1': 'S',
  'D-T3': 'E',
  'D-UTIL': 'E',
};

/** Compute the clear floor rectangle swept by a hinged door leaf. */
export function doorSwingRect(o: Opening): PlanRect | null {
  if (o.kind !== 'door') return null;
  const dx = o.x1 - o.x0;
  const dz = o.z1 - o.z0;
  const horizontalWall = dx >= dz; // wall runs along X, door opens N or S
  const leaf = Math.max(dx, dz);
  const sweep = Math.max(0.55, leaf * 0.88);
  const pad = 0.04;
  const side = DOOR_SWING_SIDE[o.id] ?? (horizontalWall ? 'S' : 'E');
  if (side === 'N') return { x0: o.x0 + pad, x1: o.x1 - pad, z0: o.z0 - sweep, z1: o.z0 };
  if (side === 'S') return { x0: o.x0 + pad, x1: o.x1 - pad, z0: o.z1, z1: o.z1 + sweep };
  if (side === 'W') return { x0: o.x0 - sweep, x1: o.x0, z0: o.z0 + pad, z1: o.z1 - pad };
  return { x0: o.x1, x1: o.x1 + sweep, z0: o.z0 + pad, z1: o.z1 - pad };
}

function verticalOverlap(a: PlacedItem, b: PlacedItem, catA?: CatalogItem, catB?: CatalogItem): boolean {
  const ay0 = a.y ?? catA?.elevationM ?? 0;
  const ay1 = ay0 + a.height;
  const by0 = b.y ?? catB?.elevationM ?? 0;
  const by1 = by0 + b.height;
  return Math.min(ay1, by1) - Math.max(ay0, by0) > 0.02;
}

/**
 * Pairwise 3D item collision test with rug (`walkThrough`) underlayment rules:
 * - Furniture sitting on top of a `walkThrough` floor rug is allowed (no collision).
 * - Two `walkThrough` rugs overlapping on the same floor DO collide.
 * - All other item pairs collide when both plan footprints and vertical spans overlap.
 */
export function itemsCollide3D(
  a: PlacedItem,
  b: PlacedItem,
  catA?: CatalogItem,
  catB?: CatalogItem,
  fpA: PlanRect = itemFootprint(a),
  fpB: PlanRect = itemFootprint(b),
): boolean {
  const wtA = Boolean(catA?.walkThrough);
  const wtB = Boolean(catB?.walkThrough);
  if (wtA !== wtB) return false;
  if (!rectsOverlap(fpA, fpB, 0.025)) return false;
  if (wtA && wtB) {
    const ay0 = a.y ?? catA?.elevationM ?? 0;
    const by0 = b.y ?? catB?.elevationM ?? 0;
    return Math.abs(ay0 - by0) < 0.1;
  }
  return verticalOverlap(a, b, catA, catB);
}

/** Distance from an edge of rect `a` outward in direction `dir` to the nearest obstacle rect. */
function clearDistanceOutward(
  a: PlanRect,
  dir: 'N' | 'S' | 'E' | 'W',
  obstacles: PlanRect[],
  searchBand?: { min: number; max: number },
): number {
  let minDist = Infinity;
  for (const b of obstacles) {
    if (dir === 'E' || dir === 'W') {
      const bandMin = searchBand ? searchBand.min : a.z0 + 0.08;
      const bandMax = searchBand ? searchBand.max : a.z1 - 0.08;
      if (Math.min(bandMax, b.z1) - Math.max(bandMin, b.z0) <= 0.04) continue;
      if (dir === 'E' && b.x0 >= a.x1 - 0.02) minDist = Math.min(minDist, Math.max(0, b.x0 - a.x1));
      if (dir === 'W' && b.x1 <= a.x0 + 0.02) minDist = Math.min(minDist, Math.max(0, a.x0 - b.x1));
    } else {
      const bandMin = searchBand ? searchBand.min : a.x0 + 0.08;
      const bandMax = searchBand ? searchBand.max : a.x1 - 0.08;
      if (Math.min(bandMax, b.x1) - Math.max(bandMin, b.x0) <= 0.04) continue;
      if (dir === 'S' && b.z0 >= a.z1 - 0.02) minDist = Math.min(minDist, Math.max(0, b.z0 - a.z1));
      if (dir === 'N' && b.z1 <= a.z0 + 0.02) minDist = Math.min(minDist, Math.max(0, a.z0 - b.z1));
    }
  }
  return minDist;
}

/**
 * Evaluate all placed items for physical fit & ergonomic clearance warnings:
 * - Apartment outline containment
 * - Wall / PHE shaft / railing overlaps
 * - Item-to-item 3D collisions
 * - Hinged door swing obstructions
 * - Bedside & foot-of-bed minimum walk clearance (< 0.60 m)
 */
export function checkClearances(
  items: PlacedItem[],
  catalogById: Map<string, CatalogItem>,
  apt: ApartmentData,
  units: UnitSystem = 'metric',
): ClearanceWarning[] {
  const warnings: ClearanceWarning[] = [];
  const footprints = items.map((it) => itemFootprint(it));
  const structuralObstacles: PlanRect[] = [...apt.walls, ...apt.shafts, ...apt.rails];
  const doorZones = apt.openings
    .map((o) => ({ opening: o, rect: doorSwingRect(o) }))
    .filter((d): d is { opening: Opening; rect: PlanRect } => d.rect !== null);

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const cat = catalogById.get(it.catalogId);
    const label = it.label ?? cat?.name ?? it.catalogId;
    const fp = footprints[i];
    const elevated = (cat?.wallMounted ?? false) || (it.y ?? cat?.elevationM ?? 0) >= 0.9;

    // 1. Out of apartment bounds
    if (!pointInPolygon(it.x, it.z, apt.outline)) {
      warnings.push({
        severity: 'error',
        code: 'out-of-bounds',
        itemUid: it.uid,
        itemLabel: label,
        message: `${label} is outside the apartment boundary`,
      });
    }

    // 2. Wall / shaft / railing overlap (floor-standing items)
    if (!elevated) {
      const hitWall = structuralObstacles.some((w) => rectsOverlap(fp, w, 0.02));
      if (hitWall) {
        warnings.push({
          severity: 'error',
          code: 'wall-overlap',
          itemUid: it.uid,
          itemLabel: label,
          message: `${label} overlaps a wall, railing, or PHE shaft`,
        });
      }
    }

    // 3. Item-to-item collision (3D overlap, allowing furniture atop walkThrough area rugs)
    for (let j = i + 1; j < items.length; j++) {
      const other = items[j];
      const otherCat = catalogById.get(other.catalogId);
      if (itemsCollide3D(it, other, cat, otherCat, fp, footprints[j])) {
        const otherLabel = other.label ?? otherCat?.name ?? other.catalogId;
        warnings.push({
          severity: 'error',
          code: 'item-overlap',
          itemUid: it.uid,
          itemLabel: label,
          message: `${label} collides with ${otherLabel}`,
        });
      }
    }

    // 4. Door swing obstruction (floor-standing solid items only; flat walkThrough rugs pass under doors)
    if (!elevated && !cat?.walkThrough) {
      for (const dz of doorZones) {
        if (rectsOverlap(fp, dz.rect, 0.035)) {
          warnings.push({
            severity: 'warning',
            code: 'door-swing',
            itemUid: it.uid,
            itemLabel: label,
            message: `${label} blocks ${dz.opening.label} swing`,
          });
        }
      }
    }

    // 5. Bedside & foot walk clearance (< clearanceM, typically 0.60 m)
    const minClear = cat?.clearanceM ?? 0;
    if (minClear > 0 && !elevated) {
      // Determine headboard side from snapped cardinal rotation:
      // 0° → headboard N (-Z), 90° → headboard E (+X), 180° → headboard S (+Z), 270° → headboard W (-X)
      const normRot = (((Math.round(it.rotationDeg / 90) * 90) % 360) + 360) % 360;
      const headboard: 'N' | 'E' | 'S' | 'W' =
        normRot === 0 ? 'N' : normRot === 90 ? 'E' : normRot === 180 ? 'S' : 'W';
      const footSide: 'N' | 'E' | 'S' | 'W' =
        headboard === 'N' ? 'S' : headboard === 'S' ? 'N' : headboard === 'E' ? 'W' : 'E';
      const walkSides: ('N' | 'S' | 'E' | 'W')[] = (['N', 'S', 'E', 'W'] as const).filter((d) => d !== headboard);

      // Obstacles for bed walk check: structural walls + other floor-standing items (excluding nightstands right by the headboard)
      const bedObstacles: PlanRect[] = [...structuralObstacles];
      for (let j = 0; j < items.length; j++) {
        if (j === i) continue;
        const o = items[j];
        const oCat = catalogById.get(o.catalogId);
        if (oCat?.wallMounted || oCat?.walkThrough || (o.y ?? oCat?.elevationM ?? 0) >= 0.9) continue;
        if (oCat?.model === 'nightstand') continue; // bedside tables intentionally flank the headboard
        bedObstacles.push(footprints[j]);
      }

      const sideNames: Record<'N' | 'S' | 'E' | 'W', string> = { N: 'north', S: 'south', E: 'east', W: 'west' };
      for (const dir of walkSides) {
        // For left/right sides of bed, check the walk corridor in front of the headboard zone (0.55 m from headboard to foot)
        let band: { min: number; max: number } | undefined;
        if (dir !== footSide) {
          if (headboard === 'N') band = { min: fp.z0 + 0.55, max: fp.z1 - 0.05 };
          else if (headboard === 'S') band = { min: fp.z0 + 0.05, max: fp.z1 - 0.55 };
          else if (headboard === 'E') band = { min: fp.x0 + 0.05, max: fp.x1 - 0.55 };
          else band = { min: fp.x0 + 0.55, max: fp.x1 - 0.05 };
        }
        const dist = clearDistanceOutward(fp, dir, bedObstacles, band);
        if (dist < minClear - 0.01) {
          const role = dir === footSide ? 'foot' : `${sideNames[dir]} side`;
          warnings.push({
            severity: 'warning',
            code: 'bed-clearance',
            itemUid: it.uid,
            itemLabel: label,
            message: `${label}: only ${formatClearanceDistance(dist, units)} clearance at ${role} (< ${formatClearanceDistance(minClear, units)})`,
          });
        }
      }
    }
  }

  return warnings;
}

/** Convert correlated colour temperature (Kelvin, 1800K–6500K) to a 24-bit RGB hex integer. */
export function cctToHex(kelvin: number): number {
  const t = Math.max(1500, Math.min(8000, kelvin)) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = Math.max(0, Math.min(255, 99.4708025861 * Math.log(t) - 161.1195681661));
    b = t <= 19 ? 0 : Math.max(0, Math.min(255, 138.5177312231 * Math.log(t - 10) - 305.0447927307));
  } else {
    r = Math.max(0, Math.min(255, 329.698727446 * Math.pow(t - 60, -0.1332047592)));
    g = Math.max(0, Math.min(255, 288.1221695283 * Math.pow(t - 60, -0.0755148492)));
    b = 255;
  }
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}
