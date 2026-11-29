/**
 * Pure (three.js-free) construction of the bare shell as a list of axis-aligned boxes.
 * Keeping this pure makes it unit-testable and reusable by the sun-hours ray caster.
 */
import type { ApartmentData, Opening, PlanRect } from '../core/types';
import { CEILING_HEIGHT_M, openingHeights } from '../config/levels';
import { DOOR_HEAD_M, RAILING_HEIGHT_M, UPSTAND_HEIGHT_M } from '../config/building';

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

function openingBoxes(o: Opening): ShellBox[] {
  const { sill, head } = openingHeights(o.kind);
  const out: ShellBox[] = [];
  if (sill > 0) out.push(box(`${o.id}:sill`, 'sill', o, 0, sill, true, true));
  if (head < CEILING_HEIGHT_M) out.push(box(`${o.id}:lintel`, 'lintel', o, head, CEILING_HEIGHT_M, false, true));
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
      if (o.id === 'D-MAIN') {
        // main door shown closed (there is no corridor model beyond it yet)
        out.push(box(`${o.id}:leaf`, 'door-leaf', centreSlice(o, DOOR_LEAF_THICKNESS_M), 0, head, true, true));
      }
      break;
    case 'passage':
    case 'upstand-gap':
      break;
  }
  return out;
}

export function buildShellBoxes(data: ApartmentData): ShellBox[] {
  const out: ShellBox[] = [];
  for (const w of data.walls) out.push(box(w.id, 'wall', w, 0, CEILING_HEIGHT_M, true, true));
  for (const o of data.openings) out.push(...openingBoxes(o));
  for (const r of data.rails) {
    out.push(box(`${r.id}:upstand`, 'upstand', r, 0, UPSTAND_HEIGHT_M, true, true));
    if (r.kind === 'railing') {
      out.push(
        box(`${r.id}:glass`, 'rail-glass', centreSlice(r, GLASS_THICKNESS_M), UPSTAND_HEIGHT_M, RAILING_HEIGHT_M - HANDRAIL_SIZE_M, true, false),
        box(`${r.id}:handrail`, 'handrail', centreSlice(r, HANDRAIL_SIZE_M), RAILING_HEIGHT_M - HANDRAIL_SIZE_M, RAILING_HEIGHT_M, true, true),
      );
    }
  }
  for (const s of data.sunshades) out.push(box(s.id, 'sunshade', s, DOOR_HEAD_M, DOOR_HEAD_M + SUNSHADE_THICKNESS_M, false, true));
  // service shafts are not walkable (invisible blocker; the shaft floor is drawn by the shell layer)
  for (const s of data.shafts) out.push(box(`${s.id}:block`, 'blocker', s, 0, CEILING_HEIGHT_M, true, false));
  return out;
}
