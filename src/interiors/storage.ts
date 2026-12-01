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

export { parseImportedDesign } from './parseDesign';
