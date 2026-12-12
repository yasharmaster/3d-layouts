export type UnitSystem = 'imperial' | 'metric';

export const DEFAULT_UNIT_SYSTEM: UnitSystem = 'imperial';
export const UNIT_STORAGE_KEY = '3d-layouts-unit-system';

export const METRES_PER_FOOT = 0.3048;
export const METRES_PER_INCH = 0.0254;
export const SQFT_PER_M2 = 1 / (METRES_PER_FOOT * METRES_PER_FOOT);

/** Load persisted unit preference, defaulting to Imperial (`ft·in` / `sq ft`). */
export function loadStoredUnitSystem(storage?: Pick<Storage, 'getItem'> | null): UnitSystem {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    const raw = store?.getItem(UNIT_STORAGE_KEY);
    if (raw === 'metric' || raw === 'imperial') return raw;
  } catch {
    // Ignore storage access errors in private/sandboxed contexts
  }
  return DEFAULT_UNIT_SYSTEM;
}

/** Persist the active unit preference cleanly. */
export function saveStoredUnitSystem(units: UnitSystem, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    store?.setItem(UNIT_STORAGE_KEY, units);
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

/**
 * Format a length in metres as architectural feet & whole inches (`12′ 0″` or compact `12′0″`).
 * Rounds total inches first so `11′ 12″` rollover bugs never occur.
 */
export function formatFeetInches(
  metres: number,
  opts: { compact?: boolean; omitZeroFeet?: boolean } = {},
): string {
  const sign = metres < 0 ? '-' : '';
  const totalInches = Math.round(Math.abs(metres) / METRES_PER_INCH);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  if (opts.omitZeroFeet && feet === 0) {
    return `${sign}${inches}″`;
  }
  const sep = opts.compact ? '' : ' ';
  return `${sign}${feet}′${sep}${inches}″`;
}

/** Format a length in metres to 0.5-inch precision for 3D tape-measure readouts in Imperial, or `mm` in Metric. */
export function formatMeasureDistance(metres: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `${(metres * 1000).toFixed(0)} mm`;
  }
  const sign = metres < 0 ? '-' : '';
  const halfInches = Math.round(Math.abs(metres) / (METRES_PER_INCH * 0.5));
  const totalInches = halfInches * 0.5;
  const feet = Math.floor(totalInches / 12);
  const remInches = totalInches - feet * 12;
  const inStr = Number.isInteger(remInches) ? String(remInches) : remInches.toFixed(1);
  if (feet === 0) return `${sign}${inStr}″`;
  return `${sign}${feet}′ ${inStr}″`;
}

/** Format the full 3D tape-measure HUD banner string (`Distance ... (Δx ..., Δz ..., Δy ...)`). */
export function formatMeasureReadout(
  distanceM: number,
  dxM: number,
  dyM: number,
  dzM: number,
  units: UnitSystem,
): string {
  if (units === 'metric') {
    return (
      `Distance ${(distanceM * 1000).toFixed(0)} mm ` +
      `(Δx ${(dxM * 1000).toFixed(0)}, Δz ${(dzM * 1000).toFixed(0)}, Δy ${(dyM * 1000).toFixed(0)} mm)`
    );
  }
  const d = formatMeasureDistance(distanceM, 'imperial');
  const dx = formatMeasureDistance(dxM, 'imperial');
  const dz = formatMeasureDistance(dzM, 'imperial');
  const dy = formatMeasureDistance(dyM, 'imperial');
  return `Distance ${d} (Δx ${dx}, Δz ${dz}, Δy ${dy})`;
}

/** Format nominal room dimensions (`12′0″ × 14′0″` in Imperial, `3.66 × 4.27 m` in Metric). */
export function formatRoomDims(wMetres: number, dMetres: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `${wMetres.toFixed(2)} × ${dMetres.toFixed(2)} m`;
  }
  return `${formatFeetInches(wMetres, { compact: true })} × ${formatFeetInches(dMetres, { compact: true })}`;
}

/** Format floor/carpet/plot area (`1,106 sq ft` or `25.8 sq ft` in Imperial, `102.7 m²` in Metric). */
export function formatArea(m2: number, units: UnitSystem, decimals = 1): string {
  if (units === 'metric') {
    return m2 >= 1000
      ? `${Math.round(m2).toLocaleString('en-US')} m²`
      : `${m2.toFixed(decimals)} m²`;
  }
  const sqft = m2 * SQFT_PER_M2;
  return sqft >= 100
    ? `${Math.round(sqft).toLocaleString('en-US')} sq ft`
    : `${sqft.toFixed(decimals)} sq ft`;
}

/** Format building / tower elevation height (`157.5 ft` for large heights, `9′ 4″` for room heights). */
export function formatElevation(metres: number, units: UnitSystem, style: 'feet-decimal' | 'feet-inches' = 'feet-decimal'): string {
  if (units === 'metric') {
    return style === 'feet-inches' ? `${metres.toFixed(2)} m` : `${metres.toFixed(1)} m`;
  }
  if (style === 'feet-inches') {
    return formatFeetInches(metres);
  }
  return `${(metres / METRES_PER_FOOT).toFixed(1)} ft`;
}

/** Format short clearance distances (`24″` in Imperial, `600 mm` in Metric). */
export function formatClearanceDistance(metres: number, units: UnitSystem): string {
  if (units === 'metric') {
    return `${Math.round(metres * 1000)} mm`;
  }
  return `${Math.round(metres / METRES_PER_INCH)}″`;
}

/** Convert a catalog item label containing metric parenthetical dimensions into the active unit system. */
export function localizeCatalogItemName(name: string, sizeM: [number, number, number], units: UnitSystem): string {
  if (units === 'metric') return name;
  const base = name.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const w = formatFeetInches(sizeM[0], { compact: true });
  const d = formatFeetInches(sizeM[1], { compact: true });
  return `${base} (${w} × ${d})`;
}

/** Convert canonical metres into editable furniture dimension input units (`ft` in Imperial, `m` in Metric). */
export function metresToEditableDim(metres: number, units: UnitSystem): number {
  return units === 'imperial' ? metres / METRES_PER_FOOT : metres;
}

/** Convert user-edited furniture dimension input value back into canonical metres. */
export function editableDimToMetres(value: number, units: UnitSystem): number {
  return units === 'imperial' ? value * METRES_PER_FOOT : value;
}
