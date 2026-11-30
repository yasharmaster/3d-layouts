import type { InteriorDesign } from './types';

export const DEFAULT_STORAGE_KEY = 'brigade-e1625-interiors-v1';

export interface StoredDesignsState {
  activeId: string;
  /** User-edited overrides of built-ins or newly created custom designs, keyed by design id. */
  designs: Record<string, InteriorDesign>;
}

export function cloneDesign(d: InteriorDesign): InteriorDesign {
  return JSON.parse(JSON.stringify(d)) as InteriorDesign;
}

export function loadStoredDesigns(storageKey = DEFAULT_STORAGE_KEY): StoredDesignsState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { activeId: 'bare-shell', designs: {} };
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { activeId: 'bare-shell', designs: {} };
    const parsed = JSON.parse(raw) as Partial<StoredDesignsState>;
    return {
      activeId: typeof parsed.activeId === 'string' ? parsed.activeId : 'bare-shell',
      designs: parsed.designs && typeof parsed.designs === 'object' ? parsed.designs : {},
    };
  } catch {
    return { activeId: 'bare-shell', designs: {} };
  }
}

export function saveStoredDesigns(state: StoredDesignsState, storageKey = DEFAULT_STORAGE_KEY): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Ignore quota / private-browsing storage errors cleanly
  }
}

/**
 * Remove stale localStorage snapshots of built-in presets whose shipped `revision` has been bumped
 * (e.g. after a layout bugfix), while preserving custom user designs and edits made against the
 * current built-in revision. Returns true if any stale built-in snapshot was pruned.
 */
export function pruneStaleBuiltinOverrides(
  stored: StoredDesignsState,
  builtins: Map<string, InteriorDesign>,
): boolean {
  let changed = false;
  for (const [id, builtin] of builtins) {
    const saved = stored.designs[id];
    if (!saved) continue;
    const builtinRev = builtin.revision ?? 1;
    const savedRev = saved.revision ?? 1;
    if (savedRev < builtinRev) {
      delete stored.designs[id];
      changed = true;
    }
  }
  return changed;
}

/** Validate and normalize an imported JSON object into a safe InteriorDesign. */
export function parseImportedDesign(rawText: string): InteriorDesign {
  const obj = JSON.parse(rawText) as Partial<InteriorDesign>;
  if (!obj || typeof obj !== 'object') throw new Error('Invalid design JSON');
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Imported design';
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : `custom-${Date.now().toString(36)}`;
  if (!Array.isArray(obj.items)) throw new Error('Design JSON must contain an items[] array');

  return {
    id,
    name,
    description: typeof obj.description === 'string' ? obj.description : 'Imported interior design',
    builtin: false,
    items: obj.items.map((it, idx) => ({
      uid: typeof it.uid === 'string' && it.uid ? it.uid : `imp-${idx}-${Date.now().toString(36)}`,
      catalogId: typeof it.catalogId === 'string' ? it.catalogId : 'coffee-table',
      label: typeof it.label === 'string' ? it.label : undefined,
      x: Number(it.x) || 5,
      z: Number(it.z) || 9,
      y: typeof it.y === 'number' ? it.y : undefined,
      rotationDeg: Number(it.rotationDeg) || 0,
      width: Math.max(0.1, Number(it.width) || 1),
      depth: Math.max(0.04, Number(it.depth) || 0.6),
      height: Math.max(0.1, Number(it.height) || 0.75),
      color: typeof it.color === 'string' ? it.color : '#c8c0b4',
      secondaryColor: typeof it.secondaryColor === 'string' ? it.secondaryColor : undefined,
      glbUrl: typeof it.glbUrl === 'string' ? it.glbUrl : undefined,
      chaiseSide: it.chaiseSide === 'left' || it.chaiseSide === 'right' ? it.chaiseSide : undefined,
    })),
    finishes: obj.finishes && typeof obj.finishes === 'object' ? obj.finishes : {},
    lighting: {
      enabled: Boolean(obj.lighting?.enabled),
      cctK: Number(obj.lighting?.cctK) || 3000,
      intensity: Number(obj.lighting?.intensity) || 1.0,
      fixtures: Array.isArray(obj.lighting?.fixtures) ? obj.lighting.fixtures : [],
    },
  };
}
