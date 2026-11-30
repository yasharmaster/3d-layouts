#!/usr/bin/env node
/**
 * build-house.mjs — generates public/layouts/jaipur-26x46-west-facing/{apartment.json, site.json, config.json, plan.png}
 * from the verified CAD vectors of the 26' x 46' Jaipur ground-floor architectural & structural drawings.
 *
 * Coordinate system:
 *   x (m): 0 (North boundary) -> 7.9248 m (26'-0", South boundary)
 *   z (m): 0 (East/rear boundary) -> 14.0208 m (46'-0", West/front road boundary)
 *   y (m): 0 at indoor Finished Floor Level (FFL); road at -0.762 m (-2'-6"); porch at -0.3048 m (-1'-0", 2 steps down).
 *   plan-up (-z) = 90.0° (exact due East → exact due West-facing house).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FT = 0.3048;
const IN = 0.0254;
const ft = (f, inches = 0) => Number((f * FT + inches * IN).toFixed(4));
const rectFt = (x0, x1, z0, z1) => ({ x0: ft(x0), x1: ft(x1), z0: ft(z0), z1: ft(z1) });

const OUT_DIR = 'public/layouts/jaipur-26x46-west-facing';
fs.mkdirSync(path.join(OUT_DIR, 'interiors/designs'), { recursive: true });

// ── Building vertical constants (confirmed by owner) ──────────────────────
const F2F = ft(11);          // 3.3528 m (11'-0")
const SLAB_T = 0.15;         // 0.15 m structural roof slab -> clear height 3.2028 m
const CEIL_H = Number((F2F - SLAB_T).toFixed(4));
const PLINTH_H = ft(2, 6);   // 0.762 m (2'-6" above West road)
const PORCH_DROP = -ft(1);   // -0.3048 m (2 steps down from indoor FFL)
const PARAPET_H = 1.0;       // 1.0 m terrace parapet wall above roof slab
const ROAD_W = ft(30);       // 9.144 m (30'-0" West front road)
const NEIGHBOUR_H = Number((PLINTH_H + F2F + 0.2).toFixed(3)); // Ground Floor only: plinth + 11' GF + low parapet ≈ 4.315 m above road

const PLOT_W = ft(26);       // 7.9248 m
const PLOT_D = ft(46);       // 14.0208 m

// ── 1. Non-overlapping Wall & Column segments (from Page 1 & Page 3/4 vectors) ──
// Every wall segment is cleanly partitioned so ZERO walls overlap each other or any opening.
const walls = [
  // East perimeter (z = 0..0.375', thickened to 0.75'/1.5' at C1, C2, C3)
  { id: 'W-E-C1', ...rectFt(0, 0.75, 0, 1.5) },
  { id: 'W-E-N', ...rectFt(0.75, 12.75, 0, 0.375) },
  { id: 'W-E-C2', ...rectFt(12.75, 14.25, 0, 0.75) },
  { id: 'W-E-S', ...rectFt(14.25, 25.25, 0, 0.375) },
  { id: 'W-E-C3', ...rectFt(25.25, 26.0, 0, 1.5) },

  // North perimeter (x = 0..0.375' masonry, 0..0.75' at C4, C7, C10 & Porch North wall)
  { id: 'W-N-1', ...rectFt(0, 0.375, 1.5, 13.375) },
  { id: 'W-N-C4', ...rectFt(0, 0.75, 13.375, 14.875) },
  { id: 'W-N-2', ...rectFt(0, 0.375, 14.875, 27.125) },
  { id: 'W-N-C7', ...rectFt(0, 0.75, 27.125, 28.625) },
  { id: 'W-N-PORCH', ...rectFt(0, 0.75, 28.625, 44.5), y0: PORCH_DROP },
  { id: 'W-N-C10', ...rectFt(0, 0.75, 44.5, 46.0), y0: PORCH_DROP },

  // South perimeter (x = 25.625..26.0' masonry, 25.25..26.0' at C6, C9, C12 & front balcony wall)
  { id: 'W-S-1', ...rectFt(25.625, 26.0, 1.5, 13.375) },
  { id: 'W-S-C6', ...rectFt(25.25, 26.0, 13.375, 14.875) },
  { id: 'W-S-2', ...rectFt(25.625, 26.0, 14.875, 27.125) },
  { id: 'W-S-C9', ...rectFt(25.25, 26.0, 27.125, 28.625) },
  { id: 'W-S-3', ...rectFt(25.625, 26.0, 28.625, 42.625) },
  { id: 'W-S-BAL', ...rectFt(25.25, 26.0, 42.625, 44.5) },
  { id: 'W-S-C12', ...rectFt(25.25, 26.0, 44.5, 46.0) },

  // Rear East Balcony / Kitchen divider (z = 4.375..4.75') + NE Bedroom wardrobe back wall (x = 14.75..15.125')
  { id: 'W-BAL-E-N', ...rectFt(12.75, 15.125, 4.375, 4.75) },
  { id: 'W-BAL-E-S', ...rectFt(22.1875, 25.625, 4.375, 4.75) },
  { id: 'W-KIT-N', ...rectFt(14.75, 15.125, 4.75, 13.75) },

  // East-West internal line 1 (z = 13.75..14.125', separating NE Bedroom & Kitchen from Toilets & Living)
  { id: 'W-M1-A', ...rectFt(3.25, 9.4167, 13.75, 14.125) },
  { id: 'W-M1-C5', ...rectFt(12.75, 14.25, 13.375, 14.125) },
  { id: 'W-M1-B', ...rectFt(14.25, 15.125, 13.75, 14.125) },
  { id: 'W-M1-C', ...rectFt(18.4583, 25.25, 13.75, 14.125) },

  // Toilets T1 & T2 partition walls
  { id: 'W-T1-S', ...rectFt(6.75, 7.125, 14.125, 22.625) },
  { id: 'W-T1-T2', ...rectFt(1.375, 6.75, 20.375, 20.75) },
  { id: 'W-T2-S', ...rectFt(6.75, 7.125, 25.125, 27.125) },

  // East-West internal line 2 (z = 27.125..27.50', separating Living & Toilet 2 from Porch & SW Bedroom)
  { id: 'W-M2-A', ...rectFt(2.75, 7.625, 27.125, 27.5) },
  { id: 'W-M2-C8', ...rectFt(11.125, 11.875, 27.125, 28.625) },
  { id: 'W-M2-B', ...rectFt(15.2083, 25.25, 27.125, 27.5) },

  // Porch / SW Bedroom dividing wall (x = 11.125..11.50') & Front West column C11
  { id: 'W-PORCH-S', ...rectFt(11.125, 11.5, 28.625, 40.625), y0: PORCH_DROP },
  { id: 'W-W-C11', ...rectFt(11.125, 12.625, 45.25, 46.0), y0: PORCH_DROP },

  // SW Bedroom / West Front Balcony wall (z = 40.25..40.625') & SW wardrobe alcove (x = 20.25..25.625')
  { id: 'W-BAL-W-N', ...rectFt(11.5, 12.7917, 40.25, 40.625) },
  { id: 'W-BAL-W-W1', ...rectFt(20.25, 20.625, 40.25, 42.625) },
  { id: 'W-BAL-W-W2', ...rectFt(20.625, 25.625, 42.25, 42.625) },
];

// ── 2. Openings (doors, windows, ventilators, wide kitchen passage) ───────
const openings = [
  // Main entrance door (Porch entry landing -> Living Area; animated auto-opening hinged leaf, swings inward into Hall)
  {
    id: 'D-MAIN',
    kind: 'door',
    label: 'Main Entrance (3\'-6")',
    closed: false,
    openable: true,
    hingeSide: 'min',
    swingSign: 1,
    ...rectFt(7.625, 11.125, 27.125, 27.5),
  },
  // Bedroom & Toilet doors
  { id: 'D-BR-NE', kind: 'door', label: 'NE Bedroom Door (3\'-4")', ...rectFt(9.4167, 12.75, 13.75, 14.125) },
  { id: 'D-BR-SW', kind: 'door', label: 'SW Bedroom Door (3\'-4")', ...rectFt(11.875, 15.2083, 27.125, 27.5) },
  { id: 'D-T1', kind: 'door', label: 'Toilet 1 Door (2\'-6")', ...rectFt(0.75, 3.25, 13.75, 14.125) },
  { id: 'D-T2', kind: 'door', label: 'Toilet 2 Door (2\'-6")', ...rectFt(6.75, 7.125, 22.625, 25.125) },
  // Balcony doors & kitchen passage
  { id: 'D-BAL-W', kind: 'door', label: 'West Balcony Door (3\'-6")', ...rectFt(12.7917, 16.2917, 40.25, 40.625) },
  { id: 'D-BAL-E', kind: 'door', label: 'Rear Balcony Door (2\'-6")', ...rectFt(15.125, 17.625, 4.375, 4.75) },
  { id: 'P-KIT', kind: 'passage', label: 'Kitchen Opening (3\'-4")', ...rectFt(15.125, 18.4583, 13.75, 14.125) },
  // Windows
  { id: 'W-BR-SW', kind: 'window', label: 'SW Bedroom West Window (4\'-0")', ...rectFt(16.2917, 20.25, 40.25, 40.625) },
  { id: 'W-KIT', kind: 'window', label: 'Kitchen East Window (4\'-6")', ...rectFt(17.625, 22.1875, 4.375, 4.75) },
  { id: 'W-BR-NE', kind: 'window', label: 'NE Bedroom East Window (3\'-7.5")', ...rectFt(12.75, 13.125, 0.75, 4.375) },
  // Ventilators
  { id: 'V-T2', kind: 'ventilator', label: 'Toilet 2 Ventilator (2\'-0")', ...rectFt(0.75, 2.75, 27.125, 27.5) },
  { id: 'V-T1', kind: 'ventilator', label: 'Toilet 1 Vent Duct (1\'-0")', ...rectFt(0.375, 1.375, 20.375, 20.75) },
];

// ── 3. Balcony railings & Terrace roof parapet walls ──────────────────────
const rails = [
  // Ground-floor West Front Balcony railing (between C11 and C12 along z = 45.625..46.0')
  { id: 'RL-BAL-W', kind: 'railing', label: 'West Balcony Railing', ...rectFt(12.625, 25.25, 45.625, 46.0), heightM: 1.05 },
  // Terrace parapet walls above Ground Floor roof slab (y0 = F2F = 3.3528 m, height = 1.0 m)
  { id: 'PR-E', kind: 'parapet', label: 'Terrace East Parapet', ...rectFt(0, 26.0, 0, 0.5), y0: F2F, heightM: PARAPET_H },
  { id: 'PR-N-E', kind: 'parapet', label: 'Terrace North Parapet (East)', ...rectFt(0, 0.5, 0.5, 30.25), y0: F2F, heightM: PARAPET_H },
  { id: 'PR-N-W', kind: 'parapet', label: 'Terrace North Parapet (West)', ...rectFt(0, 0.5, 44.4167, 45.5), y0: F2F, heightM: PARAPET_H },
  { id: 'PR-S', kind: 'parapet', label: 'Terrace South Parapet', ...rectFt(25.5, 26.0, 0.5, 45.5), y0: F2F, heightM: PARAPET_H },
  { id: 'PR-W', kind: 'parapet', label: 'Terrace West Parapet', ...rectFt(0, 26.0, 45.5, 46.0), y0: F2F, heightM: PARAPET_H },
  // Protective guardrail parapet along open stairwell side of top mumty landing (x = 4.0833', z = 31.0..38.5')
  { id: 'PR-STAIR-TOP', kind: 'parapet', label: 'Stairwell Top Guardrail', ...rectFt(4.0833, 4.3333, 31.0, 38.5), y0: F2F, heightM: 0.95 },
  // Low protective parapet curb around Rear SE OTS cutout on the terrace
  { id: 'PR-OTS-N', kind: 'parapet', label: 'Rear OTS Curb N', ...rectFt(20.375, 25.5, 0.5, 0.75), y0: F2F, heightM: 0.9 },
  { id: 'PR-OTS-W', kind: 'parapet', label: 'Rear OTS Curb W', ...rectFt(20.375, 20.75, 0.75, 4.625), y0: F2F, heightM: 0.9 },
  { id: 'PR-OTS-S', kind: 'parapet', label: 'Rear OTS Curb S', ...rectFt(20.75, 25.5, 4.375, 4.625), y0: F2F, heightM: 0.9 },
];

// ── 4. OTS / Stairwell Roof-Slab Cutouts (exact Page 11 Slab Casting Area) ─
const roofCutouts = [
  { id: 'OTS-REAR', label: 'Rear SE OTS Cutout (4\'-6" × 3\'-7.5")', ...rectFt(20.75, 25.25, 0.75, 4.375) },
  { id: 'OTS-PORCH', label: 'Porch & Stairwell Cutout (10\'-4.5" × 12\'-8")', ...rectFt(0.75, 11.125, 31.0, 43.6667) },
];

// ── 5. Porch Staircase climbing from Porch (-1'-0") to Roof Terrace (+11'-0") ──
// Exact Page 1 layout:
//  - 2 entry steps up from Porch (-0.305 m) onto the East Entry Landing (0.00 m, level with Main Door)
//  - 11-tread main flight (3'-4" wide, 10" treads) climbing West along South porch wall (0.00 -> 2.24 m)
//  - 3'-6" wide West upper landing & cross-steps above the car-parking bay (>2.4 m clear headroom!)
//  - Final return steps + top gallery landing climbing East to Terrace level (3.353 m) right to the Mumty door
const stairs = [
  {
    id: 'ST-ENTRY',
    label: 'Porch Entry Steps (2 steps up)',
    ...rectFt(0.75, 7.7917, 31.0, 32.6667),
    direction: '-z',
    y0: PORCH_DROP,
    y1: 0,
    steps: 2,
    slabThicknessM: 0.14,
    handrailSide: 'none',
  },
  {
    id: 'ST-MAIN-S',
    label: 'Main Stair Flight (11 treads @ 10")',
    ...rectFt(7.7917, 11.125, 31.0, 40.1667),
    direction: '+z',
    y0: 0,
    y1: 2.24,
    steps: 11,
    slabThicknessM: 0.15,
    handrailSide: 'W',
  },
  {
    id: 'ST-LAND-SW',
    label: 'West Upper Landing (South)',
    ...rectFt(7.7917, 11.125, 40.1667, 43.6667),
    direction: 'landing',
    y0: 2.24,
    y1: 2.24,
    steps: 0,
    slabThicknessM: 0.15,
    handrailSide: 'none',
  },
  {
    id: 'ST-BRIDGE-W',
    label: 'West Landing Bridge Steps (4 steps)',
    ...rectFt(4.0833, 7.7917, 40.1667, 43.6667),
    direction: '-x',
    y0: 2.24,
    y1: 2.98,
    steps: 4,
    slabThicknessM: 0.15,
    handrailSide: 'N',
  },
  {
    id: 'ST-LAND-NW',
    label: 'West Upper Landing (North)',
    ...rectFt(0.75, 4.0833, 40.1667, 43.6667),
    direction: 'landing',
    y0: 2.98,
    y1: 2.98,
    steps: 0,
    slabThicknessM: 0.15,
    handrailSide: 'none',
  },
  {
    id: 'ST-TOP-N',
    label: 'Upper Terrace Return Steps (2 steps)',
    ...rectFt(0.75, 4.0833, 38.5, 40.1667),
    direction: '-z',
    y0: 2.98,
    y1: F2F,
    steps: 2,
    slabThicknessM: 0.15,
    handrailSide: 'E',
  },
  {
    id: 'ST-LAND-TOP',
    label: 'Terrace Top Landing (to Mumty Door)',
    ...rectFt(0.75, 4.0833, 31.0, 38.5),
    direction: 'landing',
    y0: F2F,
    y1: F2F,
    steps: 0,
    slabThicknessM: 0.15,
    handrailSide: 'none',
  },
];

// ── 6. Rooftop Staircase Mumty (encloses stairwell opening, opens East onto solid Roof Terrace) ─
// Cleanly wraps OTS-PORCH (x = 0.75..11.125', z = 31.0..43.6667') with 9" walls aligned to structural beams,
// giving >= 2.4 m clear headroom over the entire staircase and opening straight onto the solid terrace at z = 30.25'.
const rooftopStructures = [
  {
    id: 'MUMTY',
    label: 'Staircase Mumty (opens to terrace)',
    rect: rectFt(0.0, 11.875, 30.25, 44.4167),
    y0: F2F,
    heightM: 2.4,
    wallThicknessM: 0.2286,
    roofThicknessM: 0.14,
    door: {
      side: 'N', // -z face in local plan = East directly onto the solid roof terrace!
      offsetM: 0.24,
      widthM: 0.98,
      heightM: 2.1,
    },
  },
];

// ── 7. Rooms (matching Page 1 written dimensions to ±1 mm) ────────────────
const mkRoom = (id, name, type, x0Ft, x1Ft, z0Ft, z1Ft, floorOffsetM) => {
  const x0 = ft(x0Ft), x1 = ft(x1Ft), z0 = ft(z0Ft), z1 = ft(z1Ft);
  const w = Number((x1 - x0).toFixed(4));
  const d = Number((z1 - z0).toFixed(4));
  return {
    id,
    name,
    type,
    x0,
    x1,
    z0,
    z1,
    nominal: [w, d],
    measured: [w, d],
    ...(floorOffsetM !== undefined ? { floorOffsetM } : {}),
  };
};

const rooms = [
  mkRoom('BR-NE', 'NE Bedroom', 'room', 0.375, 12.75, 0.375, 13.75),
  mkRoom('WRD-NE', 'NE Wardrobe Niche', 'utility', 12.75, 14.75, 4.75, 13.375),
  mkRoom('BAL-E', 'Rear East Balcony & OTS', 'balcony', 13.125, 25.625, 0.375, 4.375),
  mkRoom('KIT', 'Kitchen', 'room', 15.125, 25.625, 4.75, 13.75),
  mkRoom('T1', 'Toilet 1 (Attached)', 'toilet', 0.375, 6.75, 14.125, 20.375),
  mkRoom('T2', 'Toilet 2 (Common)', 'toilet', 0.375, 6.75, 20.75, 27.125),
  mkRoom('LIV', 'Living Area', 'room', 7.125, 25.625, 14.125, 27.125),
  mkRoom('ENTRY', 'Porch Entry Landing', 'circulation', 0.75, 11.125, 27.5, 31.0),
  mkRoom('PORCH', 'Porch & Stairs', 'porch', 0.75, 11.125, 31.0, 46.0, PORCH_DROP),
  mkRoom('BR-SW', 'SW Front Bedroom', 'room', 11.5, 25.625, 27.5, 40.25),
  mkRoom('WRD-SW', 'SW Wardrobe Niche', 'utility', 20.625, 25.625, 40.25, 42.25),
  mkRoom('BAL-W', 'West Front Balcony (5\')', 'balcony', 11.5, 20.25, 40.625, 45.625),
  mkRoom('BAL-W-S', 'West Front Balcony (3\')', 'balcony', 20.25, 25.625, 42.625, 45.625),
];

const plotAreaM2 = Number((PLOT_W * PLOT_D).toFixed(2));
const carpetM2 = Number(
  rooms
    .filter((r) => r.type !== 'balcony' && r.type !== 'porch')
    .reduce((s, r) => s + (r.x1 - r.x0) * (r.z1 - r.z0), 0)
    .toFixed(2),
);
const balconyCarpetM2 = Number(
  rooms
    .filter((r) => r.type === 'balcony')
    .reduce((s, r) => s + (r.x1 - r.x0) * (r.z1 - r.z0), 0)
    .toFixed(2),
);

const apartment = {
  unit: '26×46-GF',
  project: 'Jaipur Residence · 26′ × 46′ West-Facing',
  units: 'metres',
  coordinateSystem:
    'Local right-handed metres: +x = South (plan right), +z = West/Road (plan down), +y = up from indoor FFL. Plan-up (-z) = 90.0° true East.',
  source: {
    drawing: 'Ground Floor Layout & Slab Casting Area CAD (26′-0″ × 46′-0″ plot, R1)',
    scaleMetresPerPoint: 0.0246334,
    scaleSource: 'Calibrated from 12 RCC column perimeter (321.72 × 569.16 pt = 26′-0″ × 46′-0″, aspect ratio 0.99994)',
    originPdfPoints: [132.32, 762.12],
    planNorthArrowDeg: 90.0,
    planNorthNote: 'Confirmed exact due West-facing plot (plan-up = 90.0° East, front road = 270.0° West)',
    generatedBy: 'tools/jaipur-26x46-west-facing/build-house.mjs',
  },
  schedule: {
    superBuiltUpM2: plotAreaM2,
    carpetM2,
    balconyCarpetM2,
    superBuiltUpSqft: 1196,
  },
  outline: [
    [0, 0],
    [PLOT_W, 0],
    [PLOT_W, PLOT_D],
    [0, PLOT_D],
  ],
  walls,
  openings,
  rails,
  sunshades: [],
  shafts: [],
  rooms,
  roofCutouts,
  stairs,
  rooftopStructures,
  roofParapetHeightM: PARAPET_H,
};

fs.writeFileSync(path.join(OUT_DIR, 'apartment.json'), JSON.stringify(apartment, null, 2) + '\n');

// ── 8. Site JSON (3 adjacent Ground Floor neighbours + 30' West road + opposite row) ──
const roadZ0 = PLOT_D + 0.9; // 0.9 m narrow front verge/drain strip
const roadZ1 = roadZ0 + ROAD_W;
const site = {
  kind: 'plot',
  project: 'Jaipur Residence · 26′ × 46′ West-Facing',
  units: 'metres',
  plotRect: { x0: 0, x1: PLOT_W, z0: 0, z1: PLOT_D },
  roadY: -PLINTH_H,
  drivewayRamp: {
    rect: { x0: ft(0.75), x1: ft(11.125), z0: PLOT_D, z1: roadZ0 + 0.45 },
    upDir: '-z',
    yBottom: -PLINTH_H,
    yTop: PORCH_DROP,
  },
  frontGate: {
    wallRects: [
      { x0: 0, x1: ft(0.75), z0: PLOT_D - 0.02, z1: PLOT_D + 0.25 },
      { x0: ft(11.125), x1: ft(12.25), z0: PLOT_D - 0.02, z1: PLOT_D + 0.25 },
    ],
    gateRect: { x0: ft(0.75), x1: ft(11.125), z0: PLOT_D + 0.02, z1: PLOT_D + 0.14 },
    wallHeightAboveRoadM: 2.0,
    gateHeightAboveRoadM: 1.75,
  },
  road: {
    name: '30′-0″ West Road',
    widthM: ROAD_W,
    x0: -32,
    x1: PLOT_W + 32,
    z0: roadZ0,
    z1: roadZ1,
    footpaths: [
      { x0: -32, x1: ft(0.75), z0: PLOT_D, z1: roadZ0 },
      { x0: ft(11.125), x1: PLOT_W + 32, z0: PLOT_D, z1: roadZ0 },
      { x0: -32, x1: PLOT_W + 32, z0: roadZ1, z1: roadZ1 + 1.0 },
    ],
  },
  neighbours: [
    // Adjacent North Neighbour (flush along x = 0, Ground Floor only)
    {
      id: 'N-NORTH',
      name: 'North Neighbour',
      x0: -PLOT_W,
      x1: -0.04,
      z0: 0,
      z1: PLOT_D - 0.6,
      storeys: 1,
      heightAboveRoadM: Number(NEIGHBOUR_H.toFixed(3)),
      color: '#e6dccb',
      occludes: true,
    },
    // Adjacent South Neighbour (flush along x = 26', Ground Floor only)
    {
      id: 'N-SOUTH',
      name: 'South Neighbour',
      x0: PLOT_W + 0.04,
      x1: PLOT_W * 2,
      z0: 0,
      z1: PLOT_D - 0.6,
      storeys: 1,
      heightAboveRoadM: Number(NEIGHBOUR_H.toFixed(3)),
      color: '#dfd6c7',
      occludes: true,
    },
    // Adjacent East / Rear Neighbour (flush along z = 0, Ground Floor only)
    {
      id: 'N-EAST',
      name: 'East Neighbour',
      x0: -PLOT_W,
      x1: PLOT_W * 2,
      z0: -PLOT_D,
      z1: -0.04,
      storeys: 1,
      heightAboveRoadM: Number(NEIGHBOUR_H.toFixed(3)),
      color: '#e3d9c8',
      occludes: true,
    },
    // Second-row North & South Ground Floor houses along the street for visual continuity
    {
      id: 'N-NORTH-2',
      name: 'Street House N2',
      x0: -PLOT_W * 2.1,
      x1: -PLOT_W - 0.3,
      z0: 0,
      z1: PLOT_D - 0.6,
      storeys: 1,
      heightAboveRoadM: Number((NEIGHBOUR_H - 0.15).toFixed(3)),
      color: '#ddd5c8',
      occludes: false,
    },
    {
      id: 'N-SOUTH-2',
      name: 'Street House S2',
      x0: PLOT_W * 2 + 0.3,
      x1: PLOT_W * 3.1,
      z0: 0,
      z1: PLOT_D - 0.6,
      storeys: 1,
      heightAboveRoadM: Number((NEIGHBOUR_H + 0.12).toFixed(3)),
      color: '#e4dac9',
      occludes: false,
    },
    // Opposite-side Ground Floor houses across the 30' West road
    {
      id: 'N-OPP-1',
      name: 'Opposite House (West)',
      x0: -2,
      x1: PLOT_W + 2,
      z0: roadZ1 + 1.2,
      z1: roadZ1 + 14.5,
      storeys: 1,
      heightAboveRoadM: Number(NEIGHBOUR_H.toFixed(3)),
      color: '#e0d7c7',
      occludes: true,
    },
    {
      id: 'N-OPP-N',
      name: 'Opposite House N',
      x0: -PLOT_W - 3,
      x1: -2.4,
      z0: roadZ1 + 1.2,
      z1: roadZ1 + 14.5,
      storeys: 1,
      heightAboveRoadM: Number((NEIGHBOUR_H - 0.15).toFixed(3)),
      color: '#dcd3c4',
      occludes: false,
    },
    {
      id: 'N-OPP-S',
      name: 'Opposite House S',
      x0: PLOT_W + 2.4,
      x1: PLOT_W * 2 + 3,
      z0: roadZ1 + 1.2,
      z1: roadZ1 + 14.5,
      storeys: 1,
      heightAboveRoadM: Number((NEIGHBOUR_H + 0.12).toFixed(3)),
      color: '#e5dccd',
      occludes: false,
    },
  ],
  overviewCamera: {
    target: [PLOT_W / 2, 1.8, PLOT_D / 2],
    position: [PLOT_W / 2 - 11, 14.5, PLOT_D + 16],
  },
};

fs.writeFileSync(path.join(OUT_DIR, 'site.json'), JSON.stringify(site, null, 2) + '\n');

// ── 9. LayoutConfig JSON ──────────────────────────────────────────────────
const config = {
  id: 'jaipur-26x46-west-facing',
  title: 'Jaipur Residence · 26′ × 46′ West-Facing',
  subtitle: 'Ground Floor · 26′ × 46′ plot (1,196 sq ft) · 2 BHK + Porch & OTS · Terrace with Mumty',
  controlsTitle: 'Jaipur 26×46 controls',
  slug: 'jaipur-26x46',
  storageKey: 'jaipur-26x46-west-facing-interiors-v1',
  planUpAzimuthFallbackDeg: 90.0,
  site: {
    latitude: 26.990111,   // 26°59'24.4"N
    longitude: 75.735944,  // 75°44'09.4"E
    utcOffsetHours: 5.5,
    label: 'Jaipur (IST)',
  },
  building: {
    floorToFloorM: F2F,
    groundFloorHeightM: F2F,
    plinthHeightM: PLINTH_H,
    floorNumber: 0,
    totalFloors: 0,
    slabThicknessM: SLAB_T,
    doorHeadM: 2.1336,      // 7'-0" standard Indian door head
    windowSillM: 0.9144,    // 3'-0" standard sill
    ventilatorSillM: 1.524, // 5'-0" ventilator sill
    upstandHeightM: 0.15,
    railingHeightM: 1.05,
    parapetHeightM: PARAPET_H,
    eyeHeightM: 1.6,
    playerRadiusM: 0.2,
  },
  startRoomId: 'LIV',
  startHeadingDeg: 180, // looking West towards front entry & living sofa
  roomHeadings: {
    LIV: 90,
    KIT: 0,
    'BR-NE': 90,
    'BR-SW': 180,
    'BAL-E': 0,
    'BAL-W': 180,
    PORCH: 0,
    ENTRY: 0,
    T1: 270,
    T2: 270,
  },
  minimapShortLabels: {
    'BR-NE': 'BR-NE',
    'BR-SW': 'BR-SW',
    LIV: 'LIV',
    KIT: 'KIT',
    'BAL-E': 'OTS',
    'BAL-W': 'BAL-W',
    PORCH: 'PORCH',
    ENTRY: 'ENT',
    T1: 'T1',
    T2: 'T2',
  },
  featuredViewpoints: [
    { name: '★ Roof Terrace – overlooking Jaipur', x: ft(15.0), z: ft(20.0), y: F2F, heading: 180 },
    { name: '★ West Front Balcony – looking at road', x: ft(18.0), z: ft(44.2), heading: 180 },
    { name: '★ Rear East Balcony – under SE OTS', x: ft(22.8), z: ft(2.5), heading: 0 },
    { name: '★ Porch – looking at stairs & entry', x: ft(4.5), z: ft(43.2), heading: 0 },
  ],
  exteriorViewLabel: 'Plot',
  exteriorViewGuiLabel: 'Plot & street overview (Ground Floor neighbours)',
  overlay: {
    image: 'plan.png',
    planBoundsM: { x0: 0, x1: PLOT_W, z0: 0, z1: PLOT_D },
  },
  hasSite: true,
  siteOccludersNote: '3 adjacent Ground Floor neighbours (N/E/S), opposite West house, staircase mumty & terrace parapet',
  groundColor: '#a69a84',
  fogColor: '#e2dbd0',
  fogDensity: 0.00032,
};

fs.writeFileSync(path.join(OUT_DIR, 'config.json'), JSON.stringify(config, null, 2) + '\n');

// ── 10. Render privacy-cropped vector plan.png from Page 1 (strictly 26'x46' plot, zero title block/PII) ──
function renderVectorPlanPng(pdfPath, outPngPath) {
  const buf = fs.readFileSync(pdfPath);
  const txt = buf.toString('latin1');
  const objects = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(txt))) {
    const num = +m[1], bodyAt = m.index + m[0].length, endObj = txt.indexOf('endobj', bodyAt);
    const body = txt.slice(bodyAt, endObj), sIdx = body.search(/stream\r?\n/);
    if (sIdx >= 0 && /^\s*<</.test(body)) {
      const dict = body.slice(0, sIdx), nl = body[sIdx + 6] === '\r' ? 8 : 7, start = bodyAt + sIdx + nl;
      const lenM = /\/Length\s+(\d+)(\s+0\s+R)?/.exec(dict), len = lenM && !lenM[2] ? +lenM[1] : -1;
      objects.set(num, { dict, start, end: len >= 0 ? start + len : txt.indexOf('endstream', start), isStream: true });
    } else objects.set(num, { dict: body, isStream: false });
  }
  const sData = (n) => {
    const o = objects.get(n);
    const r = buf.subarray(o.start, o.end);
    return /\/FlateDecode/.test(o.dict) ? zlib.inflateSync(r) : r;
  };
  const p1 = [...objects.values()].find((o) => /\/Type\s*\/Page\b/.test(o.dict) && !/\/Type\s*\/Pages\b/.test(o.dict));
  const refs = [.../\/Contents\s*\[([^\]]+)\]/.exec(p1.dict)[1].matchAll(/(\d+)\s+0\s+R/g)].map((x) => +x[1]);
  const stream = refs.map((r) => sData(r).toString('latin1')).join('\n');

  const W = 780, H = 1380; // 30 px/ft -> exact 26:46 aspect ratio!
  const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < img.length; i += 4) { img[i] = 255; img[i + 1] = 255; img[i + 2] = 255; img[i + 3] = 255; }

  const minX = 132.32, maxX = 454.04, minY = 192.96, maxY = 762.12;
  const toPx = (x, y) => [((x - minX) / (maxX - minX)) * (W - 1), ((maxY - y) / (maxY - minY)) * (H - 1)];

  const setPx = (x, y, r, g, b) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const idx = (y * W + x) * 4;
    img[idx] = r; img[idx + 1] = g; img[idx + 2] = b; img[idx + 3] = 255;
  };
  const drawLine = (x0, y0, x1, y1, r, g, b, thick = 1) => {
    const dx = x1 - x0, dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let i = 0; i <= steps; i++) {
      const px = Math.round(x0 + (dx * i) / steps);
      const py = Math.round(y0 + (dy * i) / steps);
      for (let oy = -thick; oy <= thick; oy++)
        for (let ox = -thick; ox <= thick; ox++) setPx(px + ox, py + oy, r, g, b);
    }
  };
  const fillPoly = (poly, r, g, b) => {
    if (poly.length < 3) return;
    let yMin = H, yMax = 0;
    for (const [, y] of poly) { yMin = Math.min(yMin, Math.floor(y)); yMax = Math.max(yMax, Math.ceil(y)); }
    yMin = Math.max(0, yMin); yMax = Math.min(H - 1, yMax);
    for (let y = yMin; y <= yMax; y++) {
      const xs = [];
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y)) xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
      }
      xs.sort((a, b2) => a - b2);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = Math.max(0, Math.floor(xs[k])), xb = Math.min(W - 1, Math.ceil(xs[k + 1]));
        for (let x = xa; x <= xb; x++) setPx(x, y, r, g, b);
      }
    }
  };

  let ctm = [1, 0, 0, 1, 0, 0], stack = [], nums = [], fill = [0, 0, 0], stroke = [0, 0, 0], curPts = [];
  const mul = (a, b2) => [
    a[0] * b2[0] + a[2] * b2[1], a[1] * b2[0] + a[3] * b2[1],
    a[0] * b2[2] + a[2] * b2[3], a[1] * b2[2] + a[3] * b2[3],
    a[0] * b2[4] + a[2] * b2[5] + a[4], a[1] * b2[4] + a[3] * b2[5] + a[5],
  ];
  const pt = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];

  for (const tk of stream.match(/\/[^\s/[\]()<>]+|\((?:\\.|[^\\)])*\)|\[|\]|[^\s[\]()<>]+/g)) {
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tk)) { nums.push(+tk); continue; }
    if (tk === 'q') stack.push({ ctm: [...ctm], fill: [...fill], stroke: [...stroke] });
    else if (tk === 'Q') { const s = stack.pop(); if (s) { ctm = s.ctm; fill = s.fill; stroke = s.stroke; } }
    else if (tk === 'cm' && nums.length >= 6) ctm = mul(ctm, nums.slice(-6));
    else if (tk === 'rg' && nums.length >= 3) fill = nums.slice(-3);
    else if (tk === 'RG' && nums.length >= 3) stroke = nums.slice(-3);
    else if (tk === 'g' && nums.length >= 1) { const v = nums.at(-1); fill = [v, v, v]; }
    else if (tk === 'G' && nums.length >= 1) { const v = nums.at(-1); stroke = [v, v, v]; }
    else if ((tk === 'm' || tk === 'l') && nums.length >= 2) curPts.push(pt(nums.at(-2), nums.at(-1)));
    else if (['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*'].includes(tk)) {
      if (curPts.length >= 2) {
        const inside = curPts.some(([x, y]) => x >= minX - 2 && x <= maxX + 2 && y >= minY - 2 && y <= maxY + 2);
        if (inside) {
          const pxPts = curPts.map(([x, y]) => toPx(x, y));
          const isFill = !['S', 's'].includes(tk);
          const isStroke = ['S', 's', 'B', 'B*', 'b', 'b*'].includes(tk);
          if (isFill) {
            fillPoly(pxPts, Math.round(fill[0] * 255), Math.round(fill[1] * 255), Math.round(fill[2] * 255));
          }
          if (isStroke) {
            const r = Math.round(stroke[0] * 255), g = Math.round(stroke[1] * 255), b2 = Math.round(stroke[2] * 255);
            // Skip bright red dimension arrows for a cleaner architectural overlay
            const isDimRed = stroke[0] > 0.85 && stroke[1] < 0.1 && stroke[2] < 0.1;
            if (!isDimRed) {
              for (let i = 1; i < pxPts.length; i++) {
                drawLine(pxPts[i - 1][0], pxPts[i - 1][1], pxPts[i][0], pxPts[i][1], r, g, b2, 1);
              }
            }
          }
        }
      }
      curPts = [];
    } else if (tk === 'n') curPts = [];
    nums = [];
  }

  // Minimal CRC32 + PNG writer
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (b2) => {
    let c = 0xffffffff;
    for (let i = 0; i < b2.length; i++) c = crcTable[(c ^ b2[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0;
    Buffer.from(img.buffer, y * W * 4, W * 4).copy(raw, y * (1 + W * 4) + 1);
  }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outPngPath, png);
  console.log(`Rendered privacy-cropped vector plan.png (${W}x${H}, ${(png.length / 1024).toFixed(1)} KB)`);
}

const pdfSource = 'source/jaipur-26x46-west-facing/plan.pdf';
if (fs.existsSync(pdfSource)) {
  renderVectorPlanPng(pdfSource, path.join(OUT_DIR, 'plan.png'));
}

console.log(`Generated ${OUT_DIR}/{apartment.json, site.json, config.json}:`);
console.log(`  Plot: ${PLOT_W.toFixed(3)} x ${PLOT_D.toFixed(3)} m (${plotAreaM2} m², 1,196 sq ft)`);
console.log(`  Walls: ${walls.length}, Openings: ${openings.length}, Rails/Parapets: ${rails.length}, Cutouts: ${roofCutouts.length}, Stairs: ${stairs.length}, Rooms: ${rooms.length}`);
console.log(`  Indoor net area: ${carpetM2} m², Balconies: ${balconyCarpetM2} m², F2F: ${F2F.toFixed(4)} m (clear ${CEIL_H} m)`);
