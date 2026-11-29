# Calculations & verification — E-1625

All numbers below are reproducible: `npm run build:data` regenerates `public/data/apartment/e1625.json` from the
private source PDF, and `npm test` re-checks every figure marked ✅.

## 1. Source and scale

| Item | Value | How it was obtained |
|---|---|---|
| Drawing | `BGSAN-E-1625-Layout.pdf`, Schedule C, rev R0, 04/12/2023 | Owner (kept private in `source/`, git-ignored) |
| Drawing type | Vector CAD export (PDFium); 121 CAD layers preserved as optional-content groups | `tools/extract-plan.mjs` |
| Scale | **33.1645 mm per PDF point** (1 m = 30.153 pt) | The PDF's own `/Measure` viewport dictionary |
| Coordinate quantisation | 0.12 pt = **3.98 mm** | Content-stream units (`0.12 0 0 0.12 cm`) |

### Scale cross-check against dimension lines (layer `Balcony Dim`)

| Dimension written | Dimension line length | Length at 33.1645 mm/pt |
|---|---|---|
| 2.87 | 86.64 pt | 2.873 m |
| 1.84 | 55.56 pt | 1.843 m |
| 2.74 | 82.68 pt | 2.742 m |
| 1.06 | 32.16 pt | 1.067 m |

## 2. Rooms — measured from the wall poché (`A-WALL HATCH`, 56 rectangles) ✅

| Space | Written (m) | Measured (m) | Δ (mm) |
|---|---|---|---|
| Bedroom 2 | 3.05 × 3.65 | 3.049 × 3.650 | −1 / 0 |
| Toilet (bed 2 / master) | 1.57 × 2.52 | 1.576 × 2.528 | +6 / +8 |
| Master bedroom | 3.65 × 4.25 | 3.650 × 4.250 | 0 / 0 |
| Balcony (north) | 2.87 × 1.06 | 2.874 × 1.067 | +4 / +7 |
| Passage | 1.85 × 1.05 | 1.854 × 1.050 | +4 / 0 |
| Passage | 1.19 × 2.66 | 1.193 × 2.658 | +3 / −2 |
| Toilet (common) | 2.52 × 1.57 | 2.523 × 1.576 | +3 / +6 |
| Kitchen | 3.50 × 2.50 | 3.502 × 2.499 | +2 / −1 |
| Utility | 1.21 × 2.50 | 1.214 × 2.499 | +4 / −1 |
| Dining | 3.88 × 2.72 | 3.880 × 2.726 | 0 / +6 |
| Foyer | 1.82 × 1.67 | 1.826 × 1.675 | +6 / +5 |
| Living | 3.66 × 3.35 | 3.662 × 3.351 | +2 / +1 |
| Balcony (east) | 1.84 × 2.74 | 1.843 × 2.742 | +3 / +2 |
| Bedroom 1 | 3.65 × 3.65 | 3.649 × 3.650 | −1 / 0 |
| Toilet (bed 1) | 2.52 × 1.57 | 2.523 × 1.576 | +3 / +6 |

Every room is within **±8 mm** of its written size (the written sizes are rounded to 10 mm; the CAD grid is 4 mm).

## 3. Areas

| Quantity | Value |
|---|---|
| Indoor net (written sizes) | **94.574 m²** ✅ |
| Indoor net (measured) | 94.707 m² (+0.14 %) ✅ |
| Balconies (written / measured) | 8.084 / 8.120 m² |
| Schedule C carpet | 102.73 m² → 102.73 − 94.574 = **8.156 m²** for internal walls & residual floor ✅ (lies between room area and room + wall area) |
| Schedule C balcony carpet | 9.21 m² — **1.126 m² more** than the two balconies' written sizes. Not explained by the drawing; left as an open item. |
| Loading | 160.54 / 102.73 = 1.563 → 56.3 % |
| Wall poché total | 12.235 m² (walls are 159–163 mm; one 199 mm stub) |
| Unit outline incl. balconies, shafts, external walls | 130.855 m² |

## 4. Walls and openings

- Wall thickness measured: **0.159 m** (4.80 pt) for most walls, **0.163 m** (4.92 pt) on some façades.
- 19 openings detected from `A-DWV` symbols in wall gaps. Widths: main door **1.051 m**; internal doors 0.824–0.927 m;
  sliding doors to both balconies **2.101 m**; bedroom windows 1.799 m; master-bedroom side window 0.752 m;
  toilet ventilators 0.748 m; utility door 0.800 m + fixed glazing 0.652 m; kitchen opening 1.202 m (no door shown). ✅
- Heights are **not** in the drawing — see [assumptions.md](assumptions.md).

## 5. Orientation

North arrow (layer `A-TITTLE`): shaft vector (641.96, 527.08) → (638.72, 547.84) → **8.871°** anticlockwise from
plan-up. The triangle axis (8.78°) and the scale bar (9.00°) agree. Therefore:

| Façade | Faces (azimuth) |
|---|---|
| Plan-up ("north", master-bedroom balcony) | **8.9°** — N by E |
| Plan-right ("east", living balcony, bedroom 1 window) | **98.9°** — E by S |

✅ test: `north arrow puts plan-up ~9° east of true north`.

## 6. Levels (from `src/config/building.ts`)

FFL = ground-floor height + (floor − 1) × floor-to-floor = 3.00 + 15 × 3.00 = **48.00 m**; eye level 49.60 m;
clear height 3.00 − 0.15 = 2.85 m; roof slab 3.00 + 27 × 3.00 = 84.00 m. ✅

## 7. Sun (NOAA algorithm, `src/sun/solarPosition.ts`)

Validation against the NREL SPA reference case (Reda & Andreas 2004; 17 Oct 2003, Golden CO):
zenith 50.10864° vs 50.11162°, azimuth 194.34258° vs 194.34024° → **errors 0.003° / 0.002°** ✅

At Tower E (12.894280° N, 77.751474° E), computed by the app:

| Date | Sunrise (az) | Solar noon (elevation) | Sunset (az) |
|---|---|---|---|
| 20 Mar 2026 | 06:23 (90.0°) | 12:26 (76.98°) | 18:29 (270.2°) |
| 21 Jun 2026 | 05:54 (65.7°) | 12:20 (79.46°, sun to the north) | 18:47 (294.3°) |
| 23 Sep 2026 | 06:08 (89.8°) | 12:11 (77.00°) | 18:14 (270.0°) |
| 21 Dec 2026 | 06:35 (113.9°) | 12:16 (53.68°) | 17:58 (246.1°) |

Times are IST; sunrise/sunset use the standard −0.833° (refraction + solar radius) convention.

## 8. Site context, tower massing & balcony sightlines (Phase 4, `tools/build-site.mjs`)

The layout PDF's **Key Plan** and **Block Plan** are also CAD vector viewports (same orientation: north arrow 9.18° vs
8.87° in the apartment viewport, within the 0.12 pt grid step).

| Quantity | CAD measurement | Sanction / brochure reference | Check |
|---|---|---|---|
| Key Plan scale `K_KP` | `√(60399.33 / 4480.661) = 3.6715 m/pt` | Total site area **60,399.33 m²** (14A 37G) on Sanction Plan | ✅ exact |
| Block Plan scale `K_BP` | `K_KP / (79.08 / 29.16) = 1.3538 m/pt` | E-1625 outer N–S length: 15.759 m vs 15.772 m (Δ 13 mm) | ✅ |
| Tower E typical-floor BUA | **897.2 m²** (from Block Plan `A-CHAJJA`) | **898.18 m²** on Sanction Plan Tower E FAR table | ✅ −0.11 % |
| Tower H → Tower D gap | **45.82 m** | **45.46 m** on Sanction Plan | ✅ |
| Tower B&C → Tower D gap | **16.30 m** | **16.00 m** on Sanction Plan | ✅ |
| Tower D → Tower E gap | **16.74 m** (chajja-to-chajja) | **16.30 m** (plinth-to-plinth) on Sanction Plan | ✅ |
| Tower F&G → Tower E courtyard | **66.97 m** (chajja-to-chajja) | **69.92 m** (wall-to-wall) on Sanction Plan | ✅ |
| Swimming pool | **25.1 × 9.3 m** | **25 × 9 m** written on Clubhouse plan | ✅ |
| Tennis / Cricket enclosures | **18.1 × 35.7 m** / **20.3 m** long | Standard ITF 18.29 × 36.57 m / 20.12 m (22 yd) pitch | ✅ |
| Residential tower height | `3.00 + 27 × 3.00 = 84.00 m` (+ 1.20 m parapet) | **83.70 m** on Sanction Plan (`2B + G + 27`) | ✅ |
| Clubhouse height | **14.95 m** (`G + 2`) | **14.95 m** on Sanction Plan | ✅ |

### Balcony views & solar impact of neighbouring towers

- **East balcony (`x = 9.70 m`, facing 98.9° E):** Tower E is the **easternmost residential tower** on the 15-acre site.
  Nothing inside Brigade Sanctuary stands east of it — directly below are the **5-a-side Futsal Court** and **Cricket
  Practice Nets**, with open East Bengaluru tree canopy beyond (`SY.NO.116`). Morning direct sun is **unobstructed all
  year** (~4.2–4.3 h max on both 21 Jun and 21 Dec). ✅
- **North balcony (`z = -0.46 m`, facing 8.9° N):** **Tower D** (`x ∈ [-3.79, 20.44]`, `z ∈ [-59.65, -17.36]`) stands
  **16.7–17.4 m** across the double fire-driveway and rises 11 storeys + parapet (37.2 m) above E-1625's floor,
  subtending **~65°** elevation due north up to azimuth **~44° NE** (past which the view opens over the NE Lake/Tank).
  On 21 Jun, Tower D + Tower E self-shading trim late-afternoon WNW sun on the North Balcony (`06:14–18:34` →
  `06:14–17:14`, max `10.2 h` → `9.7 h`, centre `8.2 h` → `7.0 h`), while early ENE sun (clearing east of Tower D) and
  midday sun (`79.5° > 65°`) still reach the balcony. ✅
