import type { InteriorDesign } from './types';
import { cloneDesign } from './storage';

export const DEFAULT_HISTORY_LIMIT = 30;

/** Deep structural comparison of two `InteriorDesign` snapshots. */
export function designsAreEqual(a: InteriorDesign, b: InteriorDesign): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface KeyShortcutLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey?: boolean;
}

/**
 * Matches standard platform Undo/Redo keyboard shortcuts:
 * - `Ctrl+Z` / `Cmd+Z` -> `'undo'`
 * - `Ctrl+Shift+Z` / `Cmd+Shift+Z` / `Ctrl+Y` -> `'redo'`
 */
export function matchHistoryShortcut(e: KeyShortcutLike): 'undo' | 'redo' | null {
  if ((!e.ctrlKey && !e.metaKey) || e.altKey) return null;
  const lowerKey = (e.key || '').toLowerCase();
  if (e.code === 'KeyZ' || lowerKey === 'z') {
    return e.shiftKey ? 'redo' : 'undo';
  }
  if ((e.code === 'KeyY' || lowerKey === 'y') && !e.shiftKey) {
    return 'redo';
  }
  return null;
}

/**
 *Bounded immutable Undo/Redo stack for `InteriorDesign` editing (default 30 snapshots).
 * Supports both discrete mutations (`pushBeforeState`) and continuous drag/color-wheel gestures
 * (`commitGesture(beforeSnapshot, currentDesign)`), deduplicating identical consecutive snapshots.
 */
export class DesignHistoryStack {
  private past: InteriorDesign[] = [];
  private future: InteriorDesign[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_HISTORY_LIMIT) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undoCount(): number {
    return this.past.length;
  }

  redoCount(): number {
    return this.future.length;
  }

  /** Record the design state immediately *before* a discrete mutation is applied. */
  pushBeforeState(before: InteriorDesign): void {
    const snap = cloneDesign(before);
    const last = this.past[this.past.length - 1];
    if (last && designsAreEqual(last, snap)) {
      this.future = [];
      return;
    }
    this.past.push(snap);
    if (this.past.length > this.maxEntries) {
      this.past.shift();
    }
    this.future = [];
  }

  /**
   * Commit a completed continuous gesture (e.g. pointer drag or color-wheel scrub) as a single
   * undo step if and only if `after` differs from `before`.
   */
  commitGesture(before: InteriorDesign, after: InteriorDesign): boolean {
    if (designsAreEqual(before, after)) return false;
    this.pushBeforeState(before);
    return true;
  }

  /** Step backward one snapshot, pushing `current` onto the redo stack. */
  undo(current: InteriorDesign): InteriorDesign | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(cloneDesign(current));
    if (this.future.length > this.maxEntries) {
      this.future.shift();
    }
    return cloneDesign(prev);
  }

  /** Step forward one snapshot, pushing `current` onto the undo stack. */
  redo(current: InteriorDesign): InteriorDesign | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(cloneDesign(current));
    if (this.past.length > this.maxEntries) {
      this.past.shift();
    }
    return cloneDesign(next);
  }
}
