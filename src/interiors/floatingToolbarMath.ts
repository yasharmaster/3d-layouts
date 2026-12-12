import type { Room } from '../core/types';

export interface FloatingToolbarPlacement {
  visible: boolean;
  x: number;
  y: number;
}

export interface ViewportClampMargins {
  padX?: number;
  padTop?: number;
  padBottom?: number;
  liftPx?: number;
}

/**
 * Project a 3D item's top-center NDC coordinate `(ndcX, ndcY, ndcZ)` into clamped viewport pixels
 * for positioning the floating 3D quick-action pill (`#interior-item-bar`).
 */
export function projectAnchorToViewport(
  ndcX: number,
  ndcY: number,
  ndcZ: number,
  viewportW: number,
  viewportH: number,
  margins: ViewportClampMargins = {},
): FloatingToolbarPlacement {
  if (
    viewportW <= 0 ||
    viewportH <= 0 ||
    !Number.isFinite(ndcX) ||
    !Number.isFinite(ndcY) ||
    !Number.isFinite(ndcZ)
  ) {
    return { visible: false, x: 0, y: 0 };
  }

  // Reject anchors behind the camera near plane or past the far plane, or well outside screen bounds
  if (ndcZ < -1 || ndcZ > 1.0 || ndcX < -1.15 || ndcX > 1.15 || ndcY < -1.15 || ndcY > 1.15) {
    return { visible: false, x: 0, y: 0 };
  }

  const padX = margins.padX ?? 122;
  const padTop = margins.padTop ?? 54;
  const padBottom = margins.padBottom ?? 72;
  const liftPx = margins.liftPx ?? 12;

  const rawX = (ndcX + 1) * 0.5 * viewportW;
  const rawY = (1 - ndcY) * 0.5 * viewportH - liftPx;

  const minX = Math.min(padX, viewportW * 0.5);
  const maxX = Math.max(minX, viewportW - padX);
  const minY = Math.min(padTop, viewportH * 0.5);
  const maxY = Math.max(minY, viewportH - padBottom);

  const x = Math.round(Math.min(maxX, Math.max(minX, rawX)));
  const y = Math.round(Math.min(maxY, Math.max(minY, rawY)));

  return { visible: true, x, y };
}

/** Find the room ID containing `(x, z)` on plan, or `null` if outside defined room rectangles. */
export function inferRoomIdAtPoint(x: number, z: number, rooms: Room[]): string | null {
  for (const r of rooms) {
    const x0 = Math.min(r.x0, r.x1);
    const x1 = Math.max(r.x0, r.x1);
    const z0 = Math.min(r.z0, r.z1);
    const z1 = Math.max(r.z0, r.z1);
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) {
      return r.id;
    }
  }
  return null;
}

/**
 * Determine whether a pointer interaction on empty 3D canvas space was an intentional short
 * click/tap (`true` -> deselect active furniture item) rather than a camera orbit/look drag (`false`).
 */
export function isEmptyClickDeselect(
  downX: number,
  downY: number,
  upX: number,
  upY: number,
  elapsedMs: number,
): boolean {
  return Math.hypot(upX - downX, upY - downY) <= 6 && elapsedMs >= 0 && elapsedMs <= 420;
}
