import {
  DOOR_HEAD_M,
  FLOOR_NUMBER,
  FLOOR_TO_FLOOR_M,
  GROUND_FLOOR_HEIGHT_M,
  SLAB_THICKNESS_M,
  TOTAL_FLOORS,
  VENTILATOR_SILL_M,
  WINDOW_SILL_M,
} from './building';
import type { OpeningKind } from '../core/types';

/** Finished floor level of a given floor above ground level (m). Ground floor = 0. */
export function finishedFloorLevel(floor: number, f2f = FLOOR_TO_FLOOR_M, ground = GROUND_FLOOR_HEIGHT_M): number {
  if (floor <= 0) return 0;
  return ground + (floor - 1) * f2f;
}

/** FFL of E-1625. */
export const UNIT_FFL_M = finishedFloorLevel(FLOOR_NUMBER);

/** Clear floor-to-ceiling height inside the unit. */
export const CEILING_HEIGHT_M = FLOOR_TO_FLOOR_M - SLAB_THICKNESS_M;

/** Level of the roof slab (top of the last floor) above ground. */
export const ROOF_LEVEL_M = finishedFloorLevel(TOTAL_FLOORS) + FLOOR_TO_FLOOR_M;

/** Sill / head heights per opening kind (m above finished floor). */
export function openingHeights(kind: OpeningKind): { sill: number; head: number } {
  switch (kind) {
    case 'window':
      return { sill: WINDOW_SILL_M, head: DOOR_HEAD_M };
    case 'ventilator':
      return { sill: VENTILATOR_SILL_M, head: DOOR_HEAD_M };
    case 'door':
    case 'sliding-door':
    case 'passage':
      return { sill: 0, head: DOOR_HEAD_M };
    case 'upstand-gap':
      return { sill: 0, head: CEILING_HEIGHT_M };
  }
}
