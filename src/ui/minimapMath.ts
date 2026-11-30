import type { PlanRect } from '../core/types';

export interface MinimapTransform {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

/** Fit an apartment outline polygon into a CSS pixel canvas with uniform aspect-preserving padding. */
export function computeMinimapTransform(
  outline: [number, number][],
  width: number,
  height: number,
  padPx = 10,
): MinimapTransform {
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const [x, z] of outline) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanX = Math.max(0.1, maxX - minX);
  const spanZ = Math.max(0.1, maxZ - minZ);
  const availW = Math.max(10, width - padPx * 2);
  const availH = Math.max(10, height - padPx * 2);
  const scale = Math.min(availW / spanX, availH / spanZ);
  const offsetX = (width - spanX * scale) / 2 - minX * scale;
  const offsetY = (height - spanZ * scale) / 2 - minZ * scale;
  return { minX, maxX, minZ, maxZ, scale, offsetX, offsetY, width, height };
}

export function planToCanvas(x: number, z: number, t: MinimapTransform): [number, number] {
  return [x * t.scale + t.offsetX, z * t.scale + t.offsetY];
}

export function canvasToPlan(px: number, py: number, t: MinimapTransform): [number, number] {
  return [(px - t.offsetX) / t.scale, (py - t.offsetY) / t.scale];
}

export function rectToCanvas(r: PlanRect, t: MinimapTransform): { x: number; y: number; w: number; h: number } {
  const [x0, y0] = planToCanvas(r.x0, r.z0, t);
  const [x1, y1] = planToCanvas(r.x1, r.z1, t);
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
}
