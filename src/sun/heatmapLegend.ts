import type { Room } from '../core/types';
import type { SunHoursResult, SunSample } from './sunHours';

/**
 * Perceptually monotonic, colorblind-safe Solar/Plasma ramp:
 * deep twilight indigo → dusk plum → warm solar amber → bright golden sunlight.
 * Luminance increases strictly monotonically from >0 h to maxHours+.
 */
export const HEATMAP_STOPS: readonly [number, number, number][] = [
  [34, 72, 138],
  [142, 68, 133],
  [224, 118, 40],
  [252, 224, 72],
];

export interface HeatmapGridSpec {
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  cell: number;
}

export interface HeatmapProbeReading {
  roomName: string;
  hours: number;
  firstMs: number | null;
  lastMs: number | null;
}

/** Map direct-sun hours into an RGBA pixel tuple (`[0,0,0,0]` for 0 h so unlit floor stays clean). */
export function heatmapColorRgba(hours: number, maxHours: number): [number, number, number, number] {
  if (!Number.isFinite(hours) || hours <= 0) return [0, 0, 0, 0];
  const safeMax = Math.max(0.1, maxHours);
  const t = Math.min(Math.max(hours / safeMax, 0), 1);
  const s = t * (HEATMAP_STOPS.length - 1);
  const i = Math.min(Math.floor(s), HEATMAP_STOPS.length - 2);
  const f = s - i;
  const c0 = HEATMAP_STOPS[i];
  const c1 = HEATMAP_STOPS[i + 1];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * f),
    Math.round(c0[1] + (c1[1] - c0[1]) * f),
    Math.round(c0[2] + (c1[2] - c0[2]) * f),
    208,
  ];
}

/** Build a CSS `linear-gradient(90deg, ...)` matching `heatmapColorRgba` stop-for-stop. */
export function heatmapGradientCss(): string {
  const parts = HEATMAP_STOPS.map(([r, g, b], idx) => {
    const pct = ((idx / (HEATMAP_STOPS.length - 1)) * 100).toFixed(1).replace(/\.0$/, '');
    return `rgb(${r}, ${g}, ${b}) ${pct}%`;
  });
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

function fmtHourTick(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Format `[min, mid, max+]` legend scale ticks for a given `maxHours` setting. */
export function formatHeatmapTicks(maxHours: number): [string, string, string] {
  const safeMax = Math.max(0.5, maxHours);
  return ['0 h', `${fmtHourTick(safeMax / 2)} h`, `${fmtHourTick(safeMax)}+ h`];
}

/** Pre-index samples into a flat `nx * nz` lookup table (`-1` where outside rooms) for O(1) hover probing. */
export function buildSampleIndexGrid(samples: SunSample[], grid: HeatmapGridSpec): Int32Array {
  const table = new Int32Array(Math.max(0, grid.nx * grid.nz));
  table.fill(-1);
  for (let k = 0; k < samples.length; k++) {
    const s = samples[k];
    const i = Math.floor((s.x - grid.x0) / grid.cell);
    const j = Math.floor((s.z - grid.z0) / grid.cell);
    if (i >= 0 && i < grid.nx && j >= 0 && j < grid.nz) {
      table[j * grid.nx + i] = k;
    }
  }
  return table;
}

/** O(1) lookup of direct-sun hours and first/last timestamps at plan coordinate `(x, z)`. */
export function lookupHeatmapProbe(opts: {
  x: number;
  z: number;
  grid: HeatmapGridSpec;
  sampleIndexGrid: Int32Array;
  samples: SunSample[];
  result: SunHoursResult;
  rooms: Room[];
}): HeatmapProbeReading | null {
  const { x, z, grid, sampleIndexGrid, samples, result, rooms } = opts;
  if (grid.nx <= 0 || grid.nz <= 0 || grid.cell <= 0) return null;
  const i = Math.floor((x - grid.x0) / grid.cell);
  const j = Math.floor((z - grid.z0) / grid.cell);
  if (i < 0 || i >= grid.nx || j < 0 || j >= grid.nz) return null;
  const k = sampleIndexGrid[j * grid.nx + i];
  if (k === undefined || k < 0 || k >= samples.length) return null;

  const sample = samples[k];
  const room = rooms[sample.region];
  if (!room) return null;

  const hours = result.hours[k] ?? 0;
  const halfStepMs = (result.stepMinutes / 2) * 60000;
  const hasWindow = hours > 0 && !Number.isNaN(result.first[k]) && !Number.isNaN(result.last[k]);
  return {
    roomName: room.name,
    hours,
    firstMs: hasWindow ? result.first[k] - halfStepMs : null,
    lastMs: hasWindow ? result.last[k] + halfStepMs : null,
  };
}
