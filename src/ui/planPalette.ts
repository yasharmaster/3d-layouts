import type { Room, RoomType } from '../core/types';

/**
 * Shared warm architectural palette used across hub SVG floor-plan cards
 * and the live 2D minimap so every 2D plan shares one cohesive studio language.
 */
export const PLAN_PALETTE = {
  paperBg: '#f7f4ee',
  baseFill: '#fbf8f2',
  wallFill: '#3b3833',
  roomBorder: 'rgba(59, 56, 51, 0.14)',
  balconyBorder: '#8e9a80',
  shaftFill: '#d9d4cb',
  shaftCross: 'rgba(59, 56, 51, 0.3)',
  stairStroke: 'rgba(59, 56, 51, 0.5)',
  otsStroke: '#0284c7',
  otsFill: 'rgba(14, 165, 233, 0.09)',
  railingFill: '#8e9a80',
  windowFill: '#0284c7',
  doorFill: '#b45309',
  labelInk: '#475569',
  northInk: '#dc2626',
  accentTeal: '#184e54',
  accentTealRgb: '24, 78, 84',
  orbitMarker: '#2563eb',
  rooms: {
    living: '#f4ecdc',
    bedroom: '#e9dfcc',
    kitchen: '#efd6c2',
    circulation: '#ece6db',
    toilet: '#cfdde3',
    utility: '#e3d9d0',
    balcony: '#d6e3c8',
    porch: '#e8dcc8',
  },
} as const;

const DEFAULT_BY_TYPE: Record<RoomType, string> = {
  room: PLAN_PALETTE.rooms.living,
  circulation: PLAN_PALETTE.rooms.circulation,
  toilet: PLAN_PALETTE.rooms.toilet,
  utility: PLAN_PALETTE.rooms.utility,
  balcony: PLAN_PALETTE.rooms.balcony,
  porch: PLAN_PALETTE.rooms.porch,
};

/** Classify a room into its warm architectural pastel fill color. */
export function roomFillColor(room: Pick<Room, 'id' | 'name' | 'type'>): string {
  if (room.type !== 'room') return DEFAULT_BY_TYPE[room.type] ?? PLAN_PALETTE.rooms.living;
  const key = `${room.id} ${room.name}`.toLowerCase();
  if (/\b(mbr|br\d*|br-[a-z]+|bed|bedroom)\b/.test(key)) return PLAN_PALETTE.rooms.bedroom;
  if (/\b(kit|kitchen)\b/.test(key)) return PLAN_PALETTE.rooms.kitchen;
  return PLAN_PALETTE.rooms.living;
}
