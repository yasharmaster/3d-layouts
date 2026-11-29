/**
 * Building constants — fixed facts about Brigade Sanctuary Tower E and flat E-1625.
 *
 * These are deliberately NOT runtime controls. Change a value here and rebuild (`npm run dev` hot-reloads,
 * `npm run build` for the deployed site) and the whole model regenerates with it.
 *
 * ⚠️ = typical value, not stated in the source drawings. Replace when a real figure is known.
 */

/** Floor-to-floor height (m). Confirmed by owner as 3.00 m. */
export const FLOOR_TO_FLOOR_M = 3.0;

/** Height of the ground floor, from ground level to the 1st-floor finished floor (m). ⚠️ assumed = typical floor. */
export const GROUND_FLOOR_HEIGHT_M = 3.0;

/** Floor on which E-1625 sits (unit numbering: E-<floor><unit>). */
export const FLOOR_NUMBER = 16;

/** Number of upper floors in Tower E (2B + G + 27). */
export const TOTAL_FLOORS = 27;

/** Structural slab thickness (m). ⚠️ assumed. Clear height = FLOOR_TO_FLOOR_M − SLAB_THICKNESS_M. */
export const SLAB_THICKNESS_M = 0.15;

/** Head height of doors, sliding doors and windows above finished floor (m). ⚠️ typical. */
export const DOOR_HEAD_M = 2.1;

/** Sill height of windows (m). ⚠️ typical. */
export const WINDOW_SILL_M = 0.9;

/** Sill height of toilet ventilators (m); their head is DOOR_HEAD_M. ⚠️ typical. */
export const VENTILATOR_SILL_M = 1.5;

/** Height of non-structural upstands (kerbs) at balcony / shaft edges (m). ⚠️ typical. */
export const UPSTAND_HEIGHT_M = 0.15;

/** Top of balcony / ledge handrails above finished floor (m). ⚠️ typical (NBC minimum is 1.0 m). */
export const RAILING_HEIGHT_M = 1.2;

/** Standing eye height used by the walk camera (m). */
export const EYE_HEIGHT_M = 1.6;

/** Player body radius used for collision (m). */
export const PLAYER_RADIUS_M = 0.2;

/** Site location of Tower E (WGS84) — supplied by the owner. */
export const SITE = {
  latitude: 12.894279570868981,
  longitude: 77.75147426792246,
  /** Indian Standard Time, UTC+05:30 */
  utcOffsetHours: 5.5,
} as const;

/**
 * Azimuth of "plan up" in degrees clockwise from true north.
 * Measured from the north-arrow vectors in the layout PDF (tools/build-apartment.mjs writes the measured value
 * into e1625.json → source.planNorthArrowDeg; the shell layer uses the data value — this constant is only the
 * fallback if the data file lacks it).
 */
export const PLAN_UP_AZIMUTH_FALLBACK_DEG = 8.871;
