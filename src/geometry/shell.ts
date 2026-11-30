/**
 * Pure (three.js-free) construction of the bare shell as a list of axis-aligned boxes.
 * Keeping this pure makes it unit-testable and reusable by the sun-hours ray caster.
 */
import type { ApartmentData, Opening, PlanRect, RooftopStructure, StairFlight } from '../core/types';
import type { Collider } from '../core/Layer';
import {
  DEFAULT_BUILDING_CONFIG,
  ceilingHeightM,
  openingHeightsFor,
  type LayoutBuildingConfig,
} from '../config/layoutConfig';

export type BoxKind =
  | 'wall'
  | 'sill'
  | 'lintel'
  | 'glass'
  | 'frosted'
  | 'upstand'
  | 'rail-glass'
  | 'handrail'
  | 'sunshade'
  | 'door-leaf'
  | 'stair'
  | 'parapet'
  | 'blocker';

export interface ShellBox {
  id: string;
  kind: BoxKind;
  min: [number, number, number];
  max: [number, number, number];
  /** Blocks the walker. */
  collide: boolean;
  /** Blocks direct sunlight. */
  occlude: boolean;
}

/** Thickness assumptions for elements the drawing shows only in plan. ⚠️ typical values. */
export const GLASS_THICKNESS_M = 0.012;
export const HANDRAIL_SIZE_M = 0.05;
export const SUNSHADE_THICKNESS_M = 0.1;
export const DOOR_LEAF_THICKNESS_M = 0.04;

const box = (
  id: string,
  kind: BoxKind,
  r: PlanRect,
  y0: number,
  y1: number,
  collide: boolean,
  occlude: boolean,
): ShellBox => ({ id, kind, min: [r.x0, y0, r.z0], max: [r.x1, y1, r.z1], collide, occlude });

/** True if the rectangle is longer along x than along z (i.e. a wall running east–west on plan). */
export const runsAlongX = (r: PlanRect): boolean => r.x1 - r.x0 >= r.z1 - r.z0;

/** A thin slice of `r` centred on its short axis. */
export function centreSlice(r: PlanRect, thickness: number): PlanRect {
  if (runsAlongX(r)) {
    const c = (r.z0 + r.z1) / 2;
    return { x0: r.x0, x1: r.x1, z0: c - thickness / 2, z1: c + thickness / 2 };
  }
  const c = (r.x0 + r.x1) / 2;
  return { x0: c - thickness / 2, x1: c + thickness / 2, z0: r.z0, z1: r.z1 };
}

/** Split a rectangle along its long axis at fraction t → [first, second]. */
export function splitLong(r: PlanRect, t: number): [PlanRect, PlanRect] {
  if (runsAlongX(r)) {
    const m = r.x0 + (r.x1 - r.x0) * t;
    return [
      { ...r, x1: m },
      { ...r, x0: m },
    ];
  }
  const m = r.z0 + (r.z1 - r.z0) * t;
  return [
    { ...r, z1: m },
    { ...r, z0: m },
  ];
}

function openingBoxes(o: Opening, b: LayoutBuildingConfig): ShellBox[] {
  const ceilH = ceilingHeightM(b);
  const defaults = openingHeightsFor(o.kind, b);
  const sill = o.sillM ?? defaults.sill;
  const head = o.headM ?? defaults.head;
  const out: ShellBox[] = [];
  if (sill > 0) out.push(box(`${o.id}:sill`, 'sill', o, 0, sill, true, true));
  if (head < ceilH) out.push(box(`${o.id}:lintel`, 'lintel', o, head, ceilH, false, true));
  const pane = centreSlice(o, GLASS_THICKNESS_M);
  switch (o.kind) {
    case 'window':
      out.push(box(`${o.id}:glass`, 'glass', pane, sill, head, true, false));
      break;
    case 'ventilator':
      out.push(box(`${o.id}:glass`, 'frosted', pane, sill, head, true, false));
      break;
    case 'sliding-door': {
      // two-panel slider shown half open: the first half is the fixed panel, the second half is the opening
      const [fixed] = splitLong(o, 0.5);
      out.push(box(`${o.id}:glass`, 'glass', centreSlice(fixed, GLASS_THICKNESS_M), 0, head, true, false));
      break;
    }
    case 'door':
      if (o.closed === true) {
        // closed non-openable exterior door leaf
        out.push(box(`${o.id}:leaf`, 'door-leaf', centreSlice(o, DOOR_LEAF_THICKNESS_M), 0, head, true, true));
      }
      break;
    case 'passage':
    case 'upstand-gap':
      break;
  }
  return out;
}

/** Generate stepped boxes & optional handrail for a straight stair flight or flat landing. */
export function buildStairBoxes(flight: StairFlight): ShellBox[] {
  const out: ShellBox[] = [];
  const slabT = flight.slabThicknessM ?? 0.14;
  if (flight.direction === 'landing' || flight.steps <= 0) {
    const yTop = flight.y0;
    const yBot = yTop - slabT;
    // Elevation-aware collision handles walking both on top of and underneath high landings
    out.push(box(`${flight.id}:landing`, 'stair', flight, yBot, yTop, true, true));
    return out;
  }

  const n = flight.steps;
  const dy = (flight.y1 - flight.y0) / n;
  const alongX = flight.direction === '+x' || flight.direction === '-x';
  const span = alongX ? flight.x1 - flight.x0 : flight.z1 - flight.z0;
  const tread = span / n;

  for (let i = 0; i < n; i++) {
    const stepTop = flight.y0 + (i + 1) * dy;
    const stepBot = Math.max(flight.y0 - slabT, stepTop - dy - slabT);
    let r: PlanRect;
    if (flight.direction === '+x') {
      r = { x0: flight.x0 + i * tread, x1: flight.x0 + (i + 1) * tread, z0: flight.z0, z1: flight.z1 };
    } else if (flight.direction === '-x') {
      r = { x0: flight.x1 - (i + 1) * tread, x1: flight.x1 - i * tread, z0: flight.z0, z1: flight.z1 };
    } else if (flight.direction === '+z') {
      r = { x0: flight.x0, x1: flight.x1, z0: flight.z0 + i * tread, z1: flight.z0 + (i + 1) * tread };
    } else {
      r = { x0: flight.x0, x1: flight.x1, z0: flight.z1 - (i + 1) * tread, z1: flight.z1 - i * tread };
    }
    // Elevation-aware collision lets the walker climb steps smoothly while blocking low undersides
    out.push(box(`${flight.id}:step-${i}`, 'stair', r, stepBot, stepTop, true, true));
  }

  // Optional simple balustrade posts/rail along one edge of the flight
  if (flight.handrailSide && flight.handrailSide !== 'none') {
    const railH = 0.9;
    const t = 0.04;
    const side = flight.handrailSide;
    const midY = (flight.y0 + flight.y1) / 2 + railH;
    let railRect: PlanRect;
    if (side === 'N') railRect = { x0: flight.x0, x1: flight.x1, z0: flight.z0, z1: flight.z0 + t };
    else if (side === 'S') railRect = { x0: flight.x0, x1: flight.x1, z0: flight.z1 - t, z1: flight.z1 };
    else if (side === 'W') railRect = { x0: flight.x0, x1: flight.x0 + t, z0: flight.z0, z1: flight.z1 };
    else railRect = { x0: flight.x1 - t, x1: flight.x1, z0: flight.z0, z1: flight.z1 };
    // Sloped posts at start, mid, end
    for (const frac of [0.1, 0.5, 0.9]) {
      const postY0 = flight.y0 + (flight.y1 - flight.y0) * frac;
      let pRect: PlanRect;
      if (alongX) {
        const px =
          flight.direction === '+x' ? flight.x0 + span * frac : flight.x1 - span * frac;
        pRect = { x0: px - t / 2, x1: px + t / 2, z0: railRect.z0, z1: railRect.z1 };
      } else {
        const pz =
          flight.direction === '+z' ? flight.z0 + span * frac : flight.z1 - span * frac;
        pRect = { x0: railRect.x0, x1: railRect.x1, z0: pz - t / 2, z1: pz + t / 2 };
      }
      out.push(box(`${flight.id}:post-${Math.round(frac * 10)}`, 'handrail', pRect, postY0, postY0 + railH, false, false));
    }
    // Top bar approximation at mid height only for flat runs; angled flights rely on posts + step treads
    if (Math.abs(flight.y1 - flight.y0) < 0.05) {
      out.push(box(`${flight.id}:rail`, 'handrail', railRect, midY - t, midY, false, false));
    }
  }
  return out;
}

export function buildShellBoxes(data: ApartmentData, b: LayoutBuildingConfig = DEFAULT_BUILDING_CONFIG): ShellBox[] {
  const ceilH = ceilingHeightM(b);
  const out: ShellBox[] = [];
  for (const w of data.walls) {
    out.push(box(w.id, 'wall', w, w.y0 ?? 0, w.y1 ?? ceilH, true, true));
  }
  for (const o of data.openings) out.push(...openingBoxes(o, b));
  for (const r of data.rails) {
    const baseY = r.y0 ?? 0;
    if (r.kind === 'parapet') {
      const h = r.heightM ?? b.parapetHeightM ?? 1.0;
      out.push(box(`${r.id}:parapet`, 'parapet', r, baseY, baseY + h, true, true));
    } else {
      out.push(box(`${r.id}:upstand`, 'upstand', r, baseY, baseY + b.upstandHeightM, true, true));
      if (r.kind === 'railing') {
        const railH = r.heightM ?? b.railingHeightM;
        out.push(
          box(
            `${r.id}:glass`,
            'rail-glass',
            centreSlice(r, GLASS_THICKNESS_M),
            baseY + b.upstandHeightM,
            baseY + railH - HANDRAIL_SIZE_M,
            true,
            false,
          ),
          box(
            `${r.id}:handrail`,
            'handrail',
            centreSlice(r, HANDRAIL_SIZE_M),
            baseY + railH - HANDRAIL_SIZE_M,
            baseY + railH,
            true,
            true,
          ),
        );
      }
    }
  }
  for (const s of data.sunshades) {
    out.push(box(s.id, 'sunshade', s, b.doorHeadM, b.doorHeadM + SUNSHADE_THICKNESS_M, false, true));
  }
  // service shafts are not walkable (invisible blocker; the shaft floor is drawn by the shell layer)
  for (const s of data.shafts) out.push(box(`${s.id}:block`, 'blocker', s, 0, ceilH, true, false));
  // optional stairs & landings
  if (data.stairs) {
    for (const fl of data.stairs) out.push(...buildStairBoxes(fl));
  }
  return out;
}

/** Generate wall & doorway lintel boxes for a rooftop structure (e.g. staircase mumty). */
export function buildRooftopStructureBoxes(rs: RooftopStructure): ShellBox[] {
  const out: ShellBox[] = [];
  const t = rs.wallThicknessM;
  const y0 = rs.y0;
  const y1 = rs.y0 + rs.heightM;
  const { x0, x1, z0, z1 } = rs.rect;

  const pushBox = (
    suffix: string,
    kind: 'wall' | 'lintel',
    bx0: number,
    bx1: number,
    bz0: number,
    bz1: number,
    by0: number,
    by1: number,
    collide: boolean,
  ) => {
    if (bx1 - bx0 < 0.01 || bz1 - bz0 < 0.01 || by1 - by0 < 0.01) return;
    out.push(box(`${rs.id}:${suffix}`, kind, { x0: bx0, x1: bx1, z0: bz0, z1: bz1 }, by0, by1, collide, true));
  };

  const addFace = (side: 'N' | 'S' | 'E' | 'W') => {
    const d = rs.door?.side === side ? rs.door : null;
    if (side === 'N' || side === 'S') {
      const fz0 = side === 'N' ? z0 : z1 - t;
      const fz1 = side === 'N' ? z0 + t : z1;
      if (!d) {
        pushBox(side, 'wall', x0, x1, fz0, fz1, y0, y1, true);
      } else {
        const dx0 = x0 + d.offsetM;
        const dx1 = dx0 + d.widthM;
        pushBox(`${side}-a`, 'wall', x0, dx0, fz0, fz1, y0, y1, true);
        pushBox(`${side}-b`, 'wall', dx1, x1, fz0, fz1, y0, y1, true);
        pushBox(`${side}-lintel`, 'lintel', dx0, dx1, fz0, fz1, y0 + d.heightM, y1, false);
      }
    } else {
      const fx0 = side === 'W' ? x0 : x1 - t;
      const fx1 = side === 'W' ? x0 + t : x1;
      const iz0 = z0 + t;
      const iz1 = z1 - t;
      if (!d) {
        pushBox(side, 'wall', fx0, fx1, iz0, iz1, y0, y1, true);
      } else {
        const dz0 = z0 + d.offsetM;
        const dz1 = dz0 + d.widthM;
        pushBox(`${side}-a`, 'wall', fx0, fx1, iz0, Math.max(iz0, dz0), y0, y1, true);
        pushBox(`${side}-b`, 'wall', fx0, fx1, Math.min(iz1, dz1), iz1, y0, y1, true);
        pushBox(`${side}-lintel`, 'lintel', fx0, fx1, dz0, dz1, y0 + d.heightM, y1, false);
      }
    }
  };

  addFace('N');
  addFace('S');
  addFace('E');
  addFace('W');
  return out;
}

/** Build all shell + rooftop structure colliders for physics and unit tests. */
export function buildAllShellColliders(
  data: ApartmentData,
  b: LayoutBuildingConfig = DEFAULT_BUILDING_CONFIG,
): Collider[] {
  const boxes: ShellBox[] = [...buildShellBoxes(data, b)];
  if (data.rooftopStructures) {
    for (const rs of data.rooftopStructures) boxes.push(...buildRooftopStructureBoxes(rs));
  }
  return boxes
    .filter((bx) => bx.collide)
    .map((bx) => ({
      id: bx.id,
      x0: bx.min[0],
      x1: bx.max[0],
      z0: bx.min[2],
      z1: bx.max[2],
      yMin: bx.min[1],
      yMax: bx.max[1],
    }));
}
