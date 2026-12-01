/** Device capability & mobile performance heuristics. */

export type DeviceLayoutClass = 'mobile' | 'tablet' | 'desktop';

/** Pure viewport classification matching CSS responsive tiers (`< 768px` or `<= 500px` = mobile). */
export function classifyDeviceLayout(width: number, height: number, coarsePointer: boolean): DeviceLayoutClass {
  if (width < 768 || height <= 500) return 'mobile';
  if (coarsePointer || width < 1024) return 'tablet';
  return 'desktop';
}

export function isCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(pointer: coarse)').matches;
  }
  return typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
}

export function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768 || window.innerHeight <= 500;
}

/** Narrow tablet portrait viewports (e.g. iPad 768–834px wide) where a 332px drawer covers >40% of screen. */
export function isNarrowTabletViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth >= 768 && window.innerWidth < 1024 && window.innerHeight > 500;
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
