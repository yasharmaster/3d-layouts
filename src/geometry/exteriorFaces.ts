import type { ApartmentData } from '../core/types';
import { pointInPolygon } from './collision';
import type { ShellBox } from './shell';

export type FaceSide = 'N' | 'S' | 'E' | 'W';
export type ExteriorTone = 'primary' | 'accent';

export interface ExteriorFaceStrip {
  side: FaceSide;
  /** Fixed axis coordinate of the wall face (z for N/S, x for E/W). */
  pos: number;
  /** Span along the horizontal axis (x for N/S, z for E/W). */
  a0: number;
  a1: number;
  /** Vertical span. */
  y0: number;
  y1: number;
  /** Primary warm sandstone-cream plaster or terracotta accent return. */
  tone: ExteriorTone;
}

const ACCENT_SPAN_MAX_M = 2.4;
const PROBE_EPS_M = 0.06;
const MIN_STRIP_M = 0.02;

function isPointInRect(x: number, z: number, r: { x0: number; x1: number; z0: number; z1: number }): boolean {
  return x > r.x0 + 1e-4 && x < r.x1 - 1e-4 && z > r.z0 + 1e-4 && z < r.z1 - 1e-4;
}

function isPointInSolidBox(x: number, z: number, y0: number, y1: number, solids: ShellBox[], selfId: string): boolean {
  for (const s of solids) {
    if (s.id === selfId) continue;
    if (s.max[1] <= y0 + 1e-3 || s.min[1] >= y1 - 1e-3) continue;
    if (x > s.min[0] + 1e-4 && x < s.max[0] - 1e-4 && z > s.min[2] + 1e-4 && z < s.max[2] - 1e-4) {
      return true;
    }
  }
  return false;
}

/**
 * Pure extraction of exposed exterior vertical faces of `wall`, `sill`, and `lintel` boxes.
 * Includes faces bordering the outside of `data.outline` or an outdoor `balcony` room,
 * while strictly excluding every face bordering an indoor room or service shaft.
 */
export function buildExteriorFaceStrips(data: ApartmentData, boxes: ShellBox[]): ExteriorFaceStrip[] {
  const solids = boxes.filter((b) => b.kind === 'wall' || b.kind === 'sill' || b.kind === 'lintel');
  const indoorRooms = data.rooms.filter((r) => r.type !== 'balcony' && r.type !== 'porch');
  const balconyRooms = data.rooms.filter((r) => r.type === 'balcony');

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
  for (const s of solids) {
    xSplits.add(s.min[0]);
    xSplits.add(s.max[0]);
    zSplits.add(s.min[2]);
    zSplits.add(s.max[2]);
  }
  const sortedX = [...xSplits].sort((a, b) => a - b);
  const sortedZ = [...zSplits].sort((a, b) => a - b);

  // Collect raw exterior strips first so collinear segments can be measured together for primary vs accent tone.
  const raw: Omit<ExteriorFaceStrip, 'tone'>[] = [];
  const sides: FaceSide[] = ['N', 'S', 'W', 'E'];

  for (const bx of solids) {
    const y0 = bx.min[1];
    const y1 = bx.max[1];
    if (y1 - y0 < MIN_STRIP_M) continue;

    for (const side of sides) {
      const horiz = side === 'N' || side === 'S';
      const pos = side === 'N' ? bx.min[2] : side === 'S' ? bx.max[2] : side === 'W' ? bx.min[0] : bx.max[0];
      const a0 = horiz ? bx.min[0] : bx.min[2];
      const a1 = horiz ? bx.max[0] : bx.max[2];
      if (a1 - a0 < MIN_STRIP_M) continue;

      const cuts: number[] = [a0];
      const sourceSplits = horiz ? sortedX : sortedZ;
      for (const v of sourceSplits) {
        if (v > a0 + 1e-4 && v < a1 - 1e-4) cuts.push(v);
      }
      cuts.push(a1);

      let runStart: number | null = null;
      let runEnd = a0;

      const flush = () => {
        if (runStart !== null && runEnd - runStart >= MIN_STRIP_M) {
          raw.push({ side, pos, a0: runStart, a1: runEnd, y0, y1 });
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

        const insideIndoor = indoorRooms.some((r) => isPointInRect(tx, tz, r));
        const insideShaft = data.shafts.some((s) => isPointInRect(tx, tz, s));
        const insideSolid = isPointInSolidBox(tx, tz, y0, y1, solids, bx.id);
        const isExterior =
          !insideIndoor &&
          !insideShaft &&
          !insideSolid &&
          (!pointInPolygon(tx, tz, data.outline) || balconyRooms.some((r) => isPointInRect(tx, tz, r)));

        if (isExterior) {
          if (runStart === null) runStart = s0;
          runEnd = s1;
        } else {
          flush();
        }
      }
      flush();
    }
  }

  // Group collinear exterior faces by (side, rounded pos) and compute connected horizontal elevation spans
  // so a wall split by a window or door keeps a single consistent primary/accent classification.
  const lineKey = (s: { side: FaceSide; pos: number }) => `${s.side}:${Math.round(s.pos * 25)}`;
  const intervalsByLine = new Map<string, [number, number][]>();
  for (const s of raw) {
    const k = lineKey(s);
    (intervalsByLine.get(k) ?? intervalsByLine.set(k, []).get(k)!).push([s.a0, s.a1]);
  }
  const mergedSpansByLine = new Map<string, [number, number][]>();
  for (const [k, ivs] of intervalsByLine) {
    ivs.sort((p, q) => p[0] - q[0]);
    const merged: [number, number][] = [];
    for (const [a, b] of ivs) {
      const last = merged[merged.length - 1];
      // Allow bridging across a single window/door opening (<= 2.2 m) on the same continuous elevation line
      if (last && a <= last[1] + 2.25) {
        last[1] = Math.max(last[1], b);
      } else {
        merged.push([a, b]);
      }
    }
    mergedSpansByLine.set(k, merged);
  }

  return raw.map((s) => {
    const spans = mergedSpansByLine.get(lineKey(s)) ?? [];
    const containing = spans.find(([u0, u1]) => s.a0 >= u0 - 1e-3 && s.a1 <= u1 + 1e-3);
    const totalSpan = containing ? containing[1] - containing[0] : s.a1 - s.a0;
    return {
      ...s,
      tone: totalSpan <= ACCENT_SPAN_MAX_M ? 'accent' : 'primary',
    };
  });
}
