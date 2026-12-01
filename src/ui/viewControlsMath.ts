/**
 * Pure (Three.js-free & DOM-free) math and state helpers for the 3D cutaway entry camera,
 * interactive View Controls Rail, compass North/Plan-Up snapping, and HUD visibility.
 */

export interface OrbitFrame {
  target: [number, number, number];
  position: [number, number, number];
}

function outlineBounds(outline: [number, number][]): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  diag: number;
} {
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
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    cx: (minX + maxX) / 2,
    cz: (minZ + maxZ) / 2,
    diag: Math.hypot(spanX, spanZ),
  };
}

/**
 * Compute an inviting three-quarter architectural 3D cutaway Orbit camera frame
 * tailored to any layout's footprint bounding box.
 */
export function computeDefaultOrbitFrame(outline: [number, number][]): OrbitFrame {
  const { cx, cz, diag } = outlineBounds(outline);
  const offsetX = Math.max(6.5, diag * 0.56);
  const offsetY = Math.max(10.5, diag * 0.72);
  const offsetZ = Math.max(8.5, diag * 0.72);
  return {
    target: [cx, 0.9, cz],
    position: [cx + offsetX, offsetY, cz + offsetZ],
  };
}

/** Compute a centered top-down plan camera frame that fits the whole outline cleanly. */
export function computeTopViewFrame(outline: [number, number][]): OrbitFrame {
  const { cx, cz, diag } = outlineBounds(outline);
  return {
    target: [cx, 0, cz],
    position: [cx, Math.max(16, diag * 1.15), cz + 0.01],
  };
}

/** Compute an overhead top-down master plan camera frame covering a campus site boundary. */
export function computeCampusTopViewFrame(boundary: [number, number][], yGnd = 0): OrbitFrame {
  const { cx, cz, diag } = outlineBounds(boundary);
  const height = Math.max(260, Math.round(diag * 0.92));
  return {
    target: [cx, yGnd, cz],
    position: [cx, yGnd + height, cz + 0.01],
  };
}

/** Normalize an angle in degrees to [0, 360). */
export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Shortest signed angular distance between two bearings in degrees ([-180, 180]). */
export function shortestAngleDeltaDeg(a: number, b: number): number {
  const diff = ((b - a + 540) % 360) - 180;
  return diff;
}

/**
 * Decide whether clicking the Compass should snap to True North (0° true azimuth)
 * or toggle back to Plan-Up (0° plan heading) when already aligned with True North.
 */
export function computeCompassSnap(
  currentTrueAzimuthDeg: number,
  planUpAzimuthDeg: number,
): { targetPlanHeadingDeg: number; label: 'True North' | 'Plan-Up' } {
  const distToTrueNorth = Math.abs(shortestAngleDeltaDeg(normalizeDeg(currentTrueAzimuthDeg), 0));
  const planDiffersFromNorth = Math.abs(shortestAngleDeltaDeg(normalizeDeg(planUpAzimuthDeg), 0)) > 4;
  if (distToTrueNorth <= 6 && planDiffersFromNorth) {
    return { targetPlanHeadingDeg: 0, label: 'Plan-Up' };
  }
  return {
    targetPlanHeadingDeg: normalizeDeg(-planUpAzimuthDeg),
    label: 'True North',
  };
}

/** Clamp an Orbit camera dolly distance after applying a multiplicative zoom factor (<1 zooms in, >1 zooms out). */
export function clampOrbitDistance(currentDist: number, factor: number, minDist = 3.5, maxDist = 450): number {
  const safeCurrent = Math.max(0.5, currentDist);
  return Math.min(maxDist, Math.max(minDist, safeCurrent * factor));
}

/** Concise status label displayed above the View Controls Rail. */
export function computeViewCaption(mode: 'walk' | 'orbit', isTopView: boolean, isCampusView = false): string {
  if (mode === 'walk') return 'Inside';
  if (isTopView) return 'Top view';
  return isCampusView ? 'Campus view' : '3D cutaway';
}

/** Format minutes since midnight as compact 24h HH:MM for the Sun rail button. */
export function formatRailClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const mm = String(wrapped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}
