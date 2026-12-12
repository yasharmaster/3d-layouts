import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { InteriorDesign } from '../src/interiors/types';
import { cloneDesign } from '../src/interiors/storage';
import { DesignHistoryStack, designsAreEqual, matchHistoryShortcut } from '../src/interiors/history';

const root = resolve(import.meta.dirname, '..');
const baseDesign = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/interiors/designs/bare-shell.json'), 'utf8'),
) as InteriorDesign;

function makeDesignWithX(x: number): InteriorDesign {
  const d = cloneDesign(baseDesign);
  d.items = [
    {
      uid: 'sofa-1',
      catalogId: 'sofa-3',
      label: 'Sofa',
      x,
      z: 8.5,
      rotationDeg: 0,
      width: 2.15,
      depth: 0.9,
      height: 0.82,
      color: '#cccccc',
    },
  ];
  return d;
}

describe('Interiors 2.0: 30-step Undo/Redo stack & non-blocking inline dialogs (Feature C2)', () => {
  it('supports multi-step undo, redo, and branching after undo with deep-clone isolation', () => {
    const stack = new DesignHistoryStack(30);
    let cur = makeDesignWithX(1.0);

    // Mutation 1: move to x = 2.0
    stack.pushBeforeState(cur);
    cur.items[0].x = 2.0;

    // Mutation 2: move to x = 3.0
    stack.pushBeforeState(cur);
    cur.items[0].x = 3.0;

    expect(stack.canUndo()).toBe(true);
    expect(stack.undoCount()).toBe(2);
    expect(stack.canRedo()).toBe(false);

    // Undo 1 -> restores x = 2.0
    cur = stack.undo(cur)!;
    expect(cur.items[0].x).toBe(2.0);
    expect(stack.canRedo()).toBe(true);
    expect(stack.redoCount()).toBe(1);

    // Undo 2 -> restores x = 1.0
    cur = stack.undo(cur)!;
    expect(cur.items[0].x).toBe(1.0);
    expect(stack.canUndo()).toBe(false);
    expect(stack.redoCount()).toBe(2);

    // Redo 1 -> restores x = 2.0
    cur = stack.redo(cur)!;
    expect(cur.items[0].x).toBe(2.0);

    // New mutation from x = 2.0 clears redo branch
    stack.pushBeforeState(cur);
    cur.items[0].x = 4.5;
    expect(stack.canRedo()).toBe(false);
    expect(stack.undo(cur)!.items[0].x).toBe(2.0);
  });

  it('commits continuous drag/color gestures as 1 step and ignores zero-delta clicks', () => {
    const stack = new DesignHistoryStack(30);
    const before = makeDesignWithX(2.0);
    const unchanged = cloneDesign(before);

    expect(stack.commitGesture(before, unchanged)).toBe(false);
    expect(stack.canUndo()).toBe(false);

    const dragged = makeDesignWithX(3.75);
    expect(stack.commitGesture(before, dragged)).toBe(true);
    expect(stack.undoCount()).toBe(1);
    expect(designsAreEqual(stack.undo(dragged)!, before)).toBe(true);
  });

  it('bounds history memory strictly to maxEntries (30 snapshots)', () => {
    const stack = new DesignHistoryStack(30);
    let cur = makeDesignWithX(0);
    for (let step = 1; step <= 40; step++) {
      stack.pushBeforeState(cur);
      cur = makeDesignWithX(step);
    }
    expect(stack.undoCount()).toBe(30);

    // Undoing all 30 steps lands at step 10 (oldest retained snapshot)
    for (let i = 0; i < 30; i++) {
      cur = stack.undo(cur)!;
    }
    expect(cur.items[0].x).toBe(10);
    expect(stack.undo(cur)).toBeNull();
  });

  it('recognizes platform Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, and Ctrl+Y shortcuts', () => {
    expect(matchHistoryShortcut({ key: 'z', code: 'KeyZ', ctrlKey: true, metaKey: false, shiftKey: false })).toBe('undo');
    expect(matchHistoryShortcut({ key: 'z', code: 'KeyZ', ctrlKey: false, metaKey: true, shiftKey: false })).toBe('undo');
    expect(matchHistoryShortcut({ key: 'Z', code: 'KeyZ', ctrlKey: true, metaKey: false, shiftKey: true })).toBe('redo');
    expect(matchHistoryShortcut({ key: 'z', code: 'KeyZ', ctrlKey: false, metaKey: true, shiftKey: true })).toBe('redo');
    expect(matchHistoryShortcut({ key: 'y', code: 'KeyY', ctrlKey: true, metaKey: false, shiftKey: false })).toBe('redo');
    expect(matchHistoryShortcut({ key: 'z', code: 'KeyZ', ctrlKey: false, metaKey: false, shiftKey: false })).toBeNull();
    expect(matchHistoryShortcut({ key: 'z', code: 'KeyZ', ctrlKey: true, metaKey: false, shiftKey: false, altKey: true })).toBeNull();
  });

  it('eliminates native blocking window.prompt, window.confirm, and alert dialogs from InteriorsLayer', () => {
    const src = readFileSync(resolve(root, 'src/layers/InteriorsLayer.ts'), 'utf8');
    expect(src).not.toMatch(/window\.prompt\s*\(/);
    expect(src).not.toMatch(/window\.confirm\s*\(/);
    expect(src).not.toMatch(/\balert\s*\(/);
  });
});
