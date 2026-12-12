/**
 * Pure (Three.js-free) generator for fine architectural interior & fenestration trim:
 * - 80 mm interior wall skirting / baseboards along indoor dry walls (clipped at doorways)
 * - Timber door jambs & head architrave moldings
 * - Dark-anodized aluminium window / sliding-door perimeter frames, tracks & mullions
 * - Balcony glass railing end posts & bottom spigot clamps
 * - Main/closed entrance door panel relief & pull-handle hardware
 *
 * All generated trim boxes are purely visual (non-colliding, non-sun-occluding) so CAD walkability
 * clearances and NOAA solar ray-casting remain 100% invariant.
 */
import type { ApartmentData, Opening, PlanRect } from '../core/types';
import {
  DEFAULT_BUILDING_CONFIG,
  openingHeightsFor,
  type LayoutBuildingConfig,
} from '../config/layoutConfig';
import { pointInPolygon } from './collision';
import {
  DOOR_LEAF_THICKNESS_M,
  HANDRAIL_SIZE_M,
  buildShellBoxes,
  centreSlice,
  runsAlongX,
  type ShellBox,
} from './shell';

export type TrimKind =
  | 'skirting'
  | 'door-frame'
  | 'door-panel'
  | 'door-hardware'
  | 'window-frame'
  | 'rail-clamp';

export interface TrimBox {
  id: string;
  kind: TrimKind;
  min: [number, number, number];
  max: [number, number, number];
}

export const SKIRTING_HEIGHT_M = 0.08;
export const SKIRTING_THICKNESS_M = 0.012;
export const ARCHITRAVE_WIDTH_M = 0.044;
export const ARCHITRAVE_PROUD_M = 0.011;
export const WINDOW_FRAME_SIGHTLINE_M = 0.038;
export const SLIDER_FRAME_SIGHTLINE_M = 0.046;

const PROBE_EPS_M = 0.055;
const MIN_SEG_M = 0.03;

function pushTrim(
  out: TrimBox[],
  id: string,
  kind: TrimKind,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
): void {
  if (x1 - x0 < 0.003 || y1 - y0 < 0.003 || z1 - z0 < 0.003) return;
  out.push({ id, kind, min: [x0, y0, z0], max: [x1, y1, z1] });
}

function isPointInRect(x: number, z: number, r: PlanRect, eps = 1e-4): boolean {
  return x > r.x0 + eps && x < r.x1 - eps && z > r.z0 + eps && z < r.z1 - eps;
}

function isPointInSolidAtFloor(x: number, z: number, floorY: number, solids: ShellBox[], selfId: string): boolean {
  const testY0 = floorY + 0.01;
  const testY1 = floorY + SKIRTING_HEIGHT_M;
  for (const s of solids) {
    if (s.id === selfId) continue;
    if (s.max[1] <= testY0 || s.min[1] >= testY1) continue;
    if (x > s.min[0] + 1e-4 && x < s.max[0] - 1e-4 && z > s.min[2] + 1e-4 && z < s.max[2] - 1e-4) {
      return true;
    }
  }
  return false;
}

/**
 * Build 80 mm skirting / baseboards along all exposed indoor dry wall & window-sill faces,
 * automatically stopping cleanly at every doorway, sliding-door, passage, toilet wet wall, and balcony.
 */
function buildSkirtingTrim(data: ApartmentData, shellBoxes: ShellBox[]): TrimBox[] {
  const out: TrimBox[] = [];
  // Walls starting near floor level + window sills (y1 >= 0.14 m) carry continuous baseboard skirting
  const baseSolids = shellBoxes.filter(
    (b) =>
      (b.kind === 'wall' || b.kind === 'sill') &&
      b.min[1] <= 0.03 &&
      b.max[1] >= SKIRTING_HEIGHT_M + 0.04,
  );
  const allSolids = shellBoxes.filter(
    (b) => b.kind === 'wall' || b.kind === 'sill' || b.kind === 'upstand' || b.kind === 'parapet' || b.kind === 'stair',
  );

  const excludedRooms = data.rooms.filter(
    (r) => r.type === 'toilet' || r.type === 'balcony' || r.type === 'porch',
  );

  const xSplits = new Set<number>();
  const zSplits = new Set<number>();
  for (const [ox, oz] of data.outline) {
    xSplits.add(ox);
    zSplits.add(oz);
  }
  for (const r of data.rooms) {
    xSplits.add(r.x0);
    xSplits.add(r.x1);
    zSplits.add(r.z0);
    zSplits.add(r.z1);
  }
  for (const s of data.shafts) {
    xSplits.add(s.x0);
    xSplits.add(s.x1);
    zSplits.add(s.z0);
    zSplits.add(s.z1);
  }
  for (const o of data.openings) {
    xSplits.add(o.x0);
    xSplits.add(o.x1);
    zSplits.add(o.z0);
    zSplits.add(o.z1);
  }
  for (const b of allSolids) {
    xSplits.add(b.min[0]);
    xSplits.add(b.max[0]);
    zSplits.add(b.min[2]);
    zSplits.add(b.max[2]);
  }
  const sortedX = [...xSplits].sort((a, b) => a - b);
  const sortedZ = [...zSplits].sort((a, b) => a - b);

  type Side = 'N' | 'S' | 'E' | 'W';
  const sides: Side[] = ['N', 'S', 'E', 'W'];
  let segIdx = 0;

  for (const bx of baseSolids) {
    for (const side of sides) {
      const horiz = side === 'N' || side === 'S';
      const pos = side === 'N' ? bx.min[2] : side === 'S' ? bx.max[2] : side === 'W' ? bx.min[0] : bx.max[0];
      const a0 = horiz ? bx.min[0] : bx.min[2];
      const a1 = horiz ? bx.max[0] : bx.max[2];
      if (a1 - a0 < MIN_SEG_M) continue;

      const cuts: number[] = [a0];
      for (const v of horiz ? sortedX : sortedZ) {
        if (v > a0 + 1e-4 && v < a1 - 1e-4) cuts.push(v);
      }
      cuts.push(a1);

      let runStart: number | null = null;
      let runEnd = a0;
      let runFloorY = 0;

      const flush = () => {
        if (runStart !== null && runEnd - runStart >= MIN_SEG_M) {
          const y0 = runFloorY + 0.003;
          const y1 = y0 + SKIRTING_HEIGHT_M;
          const t = SKIRTING_THICKNESS_M;
          const id = `trim:skirt:${segIdx++}`;
          if (side === 'N') pushTrim(out, id, 'skirting', runStart, runEnd, y0, y1, pos - t, pos);
          else if (side === 'S') pushTrim(out, id, 'skirting', runStart, runEnd, y0, y1, pos, pos + t);
          else if (side === 'W') pushTrim(out, id, 'skirting', pos - t, pos, y0, y1, runStart, runEnd);
          else pushTrim(out, id, 'skirting', pos, pos + t, y0, y1, runStart, runEnd);
        }
        runStart = null;
      };

      for (let i = 0; i < cuts.length - 1; i++) {
        const s0 = cuts[i];
        const s1 = cuts[i + 1];
        if (s1 - s0 < 1e-4) continue;
        const mid = (s0 + s1) / 2;
        const tx = side === 'W' ? pos - PROBE_EPS_M : side === 'E' ? pos + PROBE_EPS_M : mid;
        const tz = side === 'N' ? pos - PROBE_EPS_M : side === 'S' ? pos + PROBE_EPS_M : mid;

        const hostRoom = data.rooms.find((r) => isPointInRect(tx, tz, r, -1e-3));
        const floorY = hostRoom?.floorOffsetM ?? 0;

        const isIndoorDry =
          pointInPolygon(tx, tz, data.outline) &&
          !excludedRooms.some((r) => isPointInRect(tx, tz, r)) &&
          !data.shafts.some((s) => isPointInRect(tx, tz, s)) &&
          !(data.roofCutouts?.some((c) => isPointInRect(tx, tz, c)) ?? false) &&
          !isPointInSolidAtFloor(tx, tz, floorY, allSolids, bx.id);

        if (isIndoorDry) {
          if (runStart === null) {
            runStart = s0;
            runFloorY = floorY;
          } else if (Math.abs(floorY - runFloorY) > 0.01) {
            flush();
            runStart = s0;
            runFloorY = floorY;
          }
          runEnd = s1;
        } else {
          flush();
        }
      }
      flush();
    }
  }
  return out;
}

/** Build timber door architrave casings + closed main-door panel relief & pull hardware. */
function buildDoorTrim(o: Opening, b: LayoutBuildingConfig): TrimBox[] {
  const out: TrimBox[] = [];
  const defaults = openingHeightsFor('door', b);
  const y0 = o.sillM ?? 0;
  const head = o.headM ?? defaults.head;
  const alongX = runsAlongX(o);
  const span = alongX ? o.x1 - o.x0 : o.z1 - o.z0;
  if (span < 0.3 || head - y0 < 0.8) return out;

  const cw = ARCHITRAVE_WIDTH_M;
  const proud = ARCHITRAVE_PROUD_M;
  const rabbet = 0.006; // slim 6 mm inner jamb reveal that stays clear of swinging leaf

  if (alongX) {
    const z0 = o.z0 - proud;
    const z1 = o.z1 + proud;
    // Left & right vertical jamb casings
    pushTrim(out, `trim:${o.id}:jamb-min`, 'door-frame', o.x0 - cw, o.x0 + rabbet, y0, head + cw, z0, z1);
    pushTrim(out, `trim:${o.id}:jamb-max`, 'door-frame', o.x1 - rabbet, o.x1 + cw, y0, head + cw, z0, z1);
    // Head architrave casing
    pushTrim(out, `trim:${o.id}:head`, 'door-frame', o.x0 - cw, o.x1 + cw, head - 0.012, head + cw, z0, z1);

    if (o.closed === true) {
      const cz = (o.z0 + o.z1) / 2;
      const halfLeaf = DOOR_LEAF_THICKNESS_M / 2;
      // Decorative veneer panel relief & brushed pull bar on both faces of closed main door
      const padX = Math.min(0.14, span * 0.16);
      for (const sz of [-1, 1]) {
        const pz0 = sz < 0 ? cz - halfLeaf - 0.008 : cz + halfLeaf;
        const pz1 = sz < 0 ? cz - halfLeaf : cz + halfLeaf + 0.008;
        pushTrim(out, `trim:${o.id}:pnl-top:${sz}`, 'door-panel', o.x0 + padX, o.x1 - padX, y0 + 1.12, head - 0.16, pz0, pz1);
        pushTrim(out, `trim:${o.id}:pnl-bot:${sz}`, 'door-panel', o.x0 + padX, o.x1 - padX, y0 + 0.18, y0 + 0.96, pz0, pz1);
        const hx = o.x1 - 0.13;
        const hz0 = sz < 0 ? cz - halfLeaf - 0.036 : cz + halfLeaf + 0.014;
        const hz1 = sz < 0 ? cz - halfLeaf - 0.014 : cz + halfLeaf + 0.036;
        pushTrim(out, `trim:${o.id}:pull:${sz}`, 'door-hardware', hx - 0.012, hx + 0.012, y0 + 0.82, y0 + 1.28, hz0, hz1);
      }
    }
  } else {
    const x0 = o.x0 - proud;
    const x1 = o.x1 + proud;
    pushTrim(out, `trim:${o.id}:jamb-min`, 'door-frame', x0, x1, y0, head + cw, o.z0 - cw, o.z0 + rabbet);
    pushTrim(out, `trim:${o.id}:jamb-max`, 'door-frame', x0, x1, y0, head + cw, o.z1 - rabbet, o.z1 + cw);
    pushTrim(out, `trim:${o.id}:head`, 'door-frame', x0, x1, head - 0.012, head + cw, o.z0 - cw, o.z1 + cw);

    if (o.closed === true) {
      const cx = (o.x0 + o.x1) / 2;
      const halfLeaf = DOOR_LEAF_THICKNESS_M / 2;
      const padZ = Math.min(0.14, span * 0.16);
      for (const sx of [-1, 1]) {
        const px0 = sx < 0 ? cx - halfLeaf - 0.008 : cx + halfLeaf;
        const px1 = sx < 0 ? cx - halfLeaf : cx + halfLeaf + 0.008;
        pushTrim(out, `trim:${o.id}:pnl-top:${sx}`, 'door-panel', px0, px1, y0 + 1.12, head - 0.16, o.z0 + padZ, o.z1 - padZ);
        pushTrim(out, `trim:${o.id}:pnl-bot:${sx}`, 'door-panel', px0, px1, y0 + 0.18, y0 + 0.96, o.z0 + padZ, o.z1 - padZ);
        const hz = o.z1 - 0.13;
        const hx0 = sx < 0 ? cx - halfLeaf - 0.036 : cx + halfLeaf + 0.014;
        const hx1 = sx < 0 ? cx - halfLeaf - 0.014 : cx + halfLeaf + 0.036;
        pushTrim(out, `trim:${o.id}:pull:${sx}`, 'door-hardware', hx0, hx1, y0 + 0.82, y0 + 1.28, hz - 0.012, hz + 0.012);
      }
    }
  }

  return out;
}

/** Build dark-anodized aluminium window, ventilator, and sliding-door frames, tracks & mullions. */
function buildGlazingFrameTrim(o: Opening, b: LayoutBuildingConfig): TrimBox[] {
  const out: TrimBox[] = [];
  const defaults = openingHeightsFor(o.kind, b);
  const sill = o.sillM ?? defaults.sill;
  const head = o.headM ?? defaults.head;
  const alongX = runsAlongX(o);
  const span = alongX ? o.x1 - o.x0 : o.z1 - o.z0;
  const wallT = alongX ? o.z1 - o.z0 : o.x1 - o.x0;
  if (span < 0.2 || head - sill < 0.2) return out;

  const frameDepth = Math.max(0.036, Math.min(wallT * 0.68, 0.078));
  const slice = centreSlice(o, frameDepth);
  const fw = o.kind === 'sliding-door' ? SLIDER_FRAME_SIGHTLINE_M : WINDOW_FRAME_SIGHTLINE_M;
  const botH = o.kind === 'sliding-door' ? 0.022 : fw;

  if (alongX) {
    // Perimeter frame: bottom sill/track, top head, left & right stiles
    pushTrim(out, `trim:${o.id}:bot`, 'window-frame', o.x0, o.x1, sill, sill + botH, slice.z0, slice.z1);
    pushTrim(out, `trim:${o.id}:top`, 'window-frame', o.x0, o.x1, head - fw, head, slice.z0, slice.z1);
    pushTrim(out, `trim:${o.id}:left`, 'window-frame', o.x0, o.x0 + fw, sill + botH, head - fw, slice.z0, slice.z1);
    pushTrim(out, `trim:${o.id}:right`, 'window-frame', o.x1 - fw, o.x1, sill + botH, head - fw, slice.z0, slice.z1);

    if (o.kind === 'sliding-door') {
      // Central interlock meeting stile where fixed glass pane ends (t = 0.5)
      const midX = (o.x0 + o.x1) / 2;
      const stileHalf = 0.02;
      pushTrim(
        out,
        `trim:${o.id}:interlock`,
        'window-frame',
        midX - stileHalf,
        midX + stileHalf,
        sill + botH,
        head - fw,
        slice.z0 + 0.004,
        slice.z1 - 0.004,
      );
    } else if (o.kind === 'window' && span >= 1.15) {
      const bays = Math.min(3, Math.max(2, Math.round(span / 0.85)));
      const mw = 0.015;
      for (let i = 1; i < bays; i++) {
        const mx = o.x0 + (span * i) / bays;
        pushTrim(
          out,
          `trim:${o.id}:mul-${i}`,
          'window-frame',
          mx - mw,
          mx + mw,
          sill + botH,
          head - fw,
          slice.z0 + 0.005,
          slice.z1 - 0.005,
        );
      }
    } else if (o.kind === 'ventilator') {
      // Two horizontal louver bars across frosted toilet ventilator
      for (let i = 1; i <= 2; i++) {
        const ly = sill + ((head - sill) * i) / 3;
        pushTrim(
          out,
          `trim:${o.id}:louv-${i}`,
          'window-frame',
          o.x0 + fw,
          o.x1 - fw,
          ly - 0.01,
          ly + 0.01,
          slice.z0 + 0.006,
          slice.z1 - 0.006,
        );
      }
    }
  } else {
    pushTrim(out, `trim:${o.id}:bot`, 'window-frame', slice.x0, slice.x1, sill, sill + botH, o.z0, o.z1);
    pushTrim(out, `trim:${o.id}:top`, 'window-frame', slice.x0, slice.x1, head - fw, head, o.z0, o.z1);
    pushTrim(out, `trim:${o.id}:left`, 'window-frame', slice.x0, slice.x1, sill + botH, head - fw, o.z0, o.z0 + fw);
    pushTrim(out, `trim:${o.id}:right`, 'window-frame', slice.x0, slice.x1, sill + botH, head - fw, o.z1 - fw, o.z1);

    if (o.kind === 'sliding-door') {
      const midZ = (o.z0 + o.z1) / 2;
      const stileHalf = 0.02;
      pushTrim(
        out,
        `trim:${o.id}:interlock`,
        'window-frame',
        slice.x0 + 0.004,
        slice.x1 - 0.004,
        sill + botH,
        head - fw,
        midZ - stileHalf,
        midZ + stileHalf,
      );
    } else if (o.kind === 'window' && span >= 1.15) {
      const bays = Math.min(3, Math.max(2, Math.round(span / 0.85)));
      const mw = 0.015;
      for (let i = 1; i < bays; i++) {
        const mz = o.z0 + (span * i) / bays;
        pushTrim(
          out,
          `trim:${o.id}:mul-${i}`,
          'window-frame',
          slice.x0 + 0.005,
          slice.x1 - 0.005,
          sill + botH,
          head - fw,
          mz - mw,
          mz + mw,
        );
      }
    } else if (o.kind === 'ventilator') {
      for (let i = 1; i <= 2; i++) {
        const ly = sill + ((head - sill) * i) / 3;
        pushTrim(
          out,
          `trim:${o.id}:louv-${i}`,
          'window-frame',
          slice.x0 + 0.006,
          slice.x1 - 0.006,
          ly - 0.01,
          ly + 0.01,
          o.z0 + fw,
          o.z1 - fw,
        );
      }
    }
  }

  return out;
}

/** Build metallic balcony glass railing end posts & bottom spigot shoe clamps. */
function buildRailingClampTrim(data: ApartmentData, b: LayoutBuildingConfig): TrimBox[] {
  const out: TrimBox[] = [];
  for (const r of data.rails) {
    if (r.kind !== 'railing') continue;
    const baseY = r.y0 ?? 0;
    const railH = r.heightM ?? b.railingHeightM;
    const glassBotY = baseY + b.upstandHeightM;
    const glassTopY = baseY + railH - HANDRAIL_SIZE_M;
    if (glassTopY - glassBotY < 0.2) continue;

    const alongX = runsAlongX(r);
    const span = alongX ? r.x1 - r.x0 : r.z1 - r.z0;
    const postT = 0.042;
    const slice = centreSlice(r, postT);

    if (alongX) {
      // End posts
      pushTrim(out, `trim:${r.id}:post-0`, 'rail-clamp', r.x0, r.x0 + postT, glassBotY, glassTopY, slice.z0, slice.z1);
      pushTrim(out, `trim:${r.id}:post-1`, 'rail-clamp', r.x1 - postT, r.x1, glassBotY, glassTopY, slice.z0, slice.z1);
      // Spigot clamps every ~0.95 m
      const clamps = Math.max(1, Math.round(span / 0.95));
      for (let i = 1; i <= clamps; i++) {
        const cx = r.x0 + (span * i) / (clamps + 1);
        if (cx - r.x0 < 0.12 || r.x1 - cx < 0.12) continue;
        pushTrim(
          out,
          `trim:${r.id}:spigot-${i}`,
          'rail-clamp',
          cx - 0.024,
          cx + 0.024,
          glassBotY,
          glassBotY + 0.075,
          slice.z0 + 0.003,
          slice.z1 - 0.003,
        );
      }
    } else {
      pushTrim(out, `trim:${r.id}:post-0`, 'rail-clamp', slice.x0, slice.x1, glassBotY, glassTopY, r.z0, r.z0 + postT);
      pushTrim(out, `trim:${r.id}:post-1`, 'rail-clamp', slice.x0, slice.x1, glassBotY, glassTopY, r.z1 - postT, r.z1);
      const clamps = Math.max(1, Math.round(span / 0.95));
      for (let i = 1; i <= clamps; i++) {
        const cz = r.z0 + (span * i) / (clamps + 1);
        if (cz - r.z0 < 0.12 || r.z1 - cz < 0.12) continue;
        pushTrim(
          out,
          `trim:${r.id}:spigot-${i}`,
          'rail-clamp',
          slice.x0 + 0.003,
          slice.x1 - 0.003,
          glassBotY,
          glassBotY + 0.075,
          cz - 0.024,
          cz + 0.024,
        );
      }
    }
  }
  return out;
}

/**
 * Build all pure visual architectural trim boxes for an apartment layout.
 * Reuses precomputed `shellBoxes` when available.
 */
export function buildArchitecturalTrim(
  data: ApartmentData,
  b: LayoutBuildingConfig = DEFAULT_BUILDING_CONFIG,
  shellBoxes: ShellBox[] = buildShellBoxes(data, b),
): TrimBox[] {
  const out: TrimBox[] = [...buildSkirtingTrim(data, shellBoxes)];

  for (const o of data.openings) {
    if (o.kind === 'door') {
      out.push(...buildDoorTrim(o, b));
    } else if (o.kind === 'window' || o.kind === 'sliding-door' || o.kind === 'ventilator') {
      out.push(...buildGlazingFrameTrim(o, b));
    }
  }

  out.push(...buildRailingClampTrim(data, b));
  return out;
}
