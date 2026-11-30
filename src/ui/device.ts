/** Device capability & mobile performance heuristics. */

export function isCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const touchPts = typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
  return coarse || touchPts;
}

export function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768 || window.innerHeight < 500;
}

export function isMobileGpu(): boolean {
  return isCoarsePointer() || isMobileViewport();
}

/** Cap WebGL pixel ratio at 1.5 on mobile GPUs (2.0 on desktop) to avoid mobile OOM. */
export function recommendedPixelRatio(devicePixelRatio: number, mobile: boolean): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, mobile ? 1.5 : 2);
}

/** Use 2048² shadow map on mobile GPUs and 4096² on desktop. */
export function recommendedShadowMapSize(mobile: boolean): number {
  return mobile ? 2048 : 4096;
}
