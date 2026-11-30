# Assumptions register

Everything **measured** comes from the CAD vectors (see [calculations.md](calculations.md)). Everything below is
**not stated in the source drawings**. Each value is a named constant — change it in code and rebuild.

| Constant | Value | Where | Status |
|---|---|---|---|
| `FLOOR_TO_FLOOR_M` | 3.00 m | `src/config/building.ts` | Confirmed by owner |
| `GROUND_FLOOR_HEIGHT_M` | 3.00 m | `src/config/building.ts` | ⚠️ assumed = typical floor |
| `SLAB_THICKNESS_M` | 0.15 m | `src/config/building.ts` | ⚠️ typical |
| `DOOR_HEAD_M` | 2.10 m (doors, sliding doors, windows, ventilators, kitchen opening) | `src/config/building.ts` | ⚠️ typical |
| `WINDOW_SILL_M` | 0.90 m | `src/config/building.ts` | ⚠️ typical |
| `VENTILATOR_SILL_M` | 1.50 m | `src/config/building.ts` | ⚠️ typical |
| `UPSTAND_HEIGHT_M` | 0.15 m | `src/config/building.ts` | ⚠️ typical |
| `RAILING_HEIGHT_M` | 1.20 m | `src/config/building.ts` | ⚠️ typical |
| `EYE_HEIGHT_M` | 1.60 m | `src/config/building.ts` | viewer choice |
| Glass / handrail / sunshade / door-leaf thickness | 12 / 50 / 100 / 40 mm | `src/geometry/shell.ts` | ⚠️ typical |
| Sunshade level | at door-head height | `src/geometry/shell.ts` | ⚠️ typical |
| Opening kinds | assigned by reading the drawing's symbols | `tools/build-apartment.mjs` (`OPENING_TABLE`, `DOOR_TABLE`) | from drawing, by inspection |
| Sliding doors | shown half open (first half fixed) | `src/geometry/shell.ts` | presentation choice |
| Main door | shown closed (no corridor modelled) | `src/geometry/shell.ts` | presentation choice |
| PHE shafts | not walkable; open to the sky in reality — shown as dark floor patches | `ShellLayer` | simplification |
| Site coordinates | 12.894279570868981° N, 77.75147426792246° E | `src/config/building.ts` | from owner |
| Rooftop parapet height (`ROOF_PARAPET_M`) | 1.20 m above 27th-floor roof slab | `src/geometry/siteOccluders.ts` | ⚠️ typical NBC |
| Clubhouse height | 14.95 m (`G + 2`) | `tools/bgsan-e-1625/build-site.mjs` | from Sanction Plan |
| Surrounding trees & flat terrain | Procedural instanced trees on flat grade (`y = -UNIT_FFL_M`); trees do not occlude sun-hours | `src/layers/site/CampusSiteRenderer.ts` | visual context |

## Campus Amenities Dimensions & Modeling Assumptions (All 31 Master Plan Items)

Plan footprints are calibrated directly from the Key Plan CAD vectors (`source/extract/segments.json`, scale `3.6715 m/pt`). Vertical heights and 3D prop proportions below are pragmatic architectural assumptions for campus visualization:

| Amenity | Plan Footprint (Source) | Modeled Heights & Props (Assumed) |
|---|---|---|
| **#1 Arrival Plaza / #2 Security Cabin / #3 Clock Tower** | Flared roundabout (`r = 6.2 m`), twin guardhouses (`5.3×3.6 m`, `4.2×3.2 m`), Clock Tower plinth (`4.8×4.8 m`) — **CAD** | Entry walls `2.4 m`, security portal canopy `4.5 m`, **Clock Tower `12.0 m`** (terracotta gridded shaft + single-pitched crown matching `brigadegroup.com` hero render). |
| **#4 Car Parking / #24 Bicycle Parking** | **16 surface clusters (133 stalls)** extracted from `A-PARKING` + 3 covered bicycle hubs (30 racks) — **CAD** | Sparse neutral-tone instanced parked cars & bicycles occupying **~30%** of bays/racks; bike canopies `2.4 m`. |
| **#5 Services** | 4 CAD Transformer/DG yards (`DT-EL-*`) + North Gas Bank + NW `PROVISION FOR SERVICES` reserve — **CAD** | Louvered perimeter screen walls `2.25 m` (`1.55 m` on NW reserve), DG exhaust flue `3.6 m`. |
| **Clubhouse Upgrades** | `25 × 9 m` main pool + Kid's Pool (`8.4×7.0 m`) + SW café deck + curved verandas + north roof Party Terrace — **CAD** | Veranda soffit `4.2 m`, Rooftop Party Terrace slatted pergola `+3.2 m` above `14.95 m` roof. |
| **#6 Tropical Island / #10 Butterfly Park** | Rounded island south of Tower A (`32×34 m`), curved garden between Towers H & D (`26.5×35 m`) — **CAD** | 14 instanced palms (`6–8 m`), boulders, floral shrub beds (`0.35–0.7 m`), twin `2.8 m` trellises. |
| **#7 Senior Court / #8 Reflexology / #9 Pavilions / #13 Flag Post** | North Spine bays (`16×20 m`, `19×9 m`, 6 pavilions `7.5×3.8 m`, triangular plaza `11.5×11 m`) — **CAD** | Senior pergola `3.0 m`, reflexology handrails `0.95 m`, cantilevered pavilions `3.2 m`, Flag Post `9.5 m`. |
| **#11 Tot Lot / #12 Cognitive Play / #16 Children's Play** | Rubberized EPDM courts (`17×15 m`, `19×18 m`, `20×41 m`) — **CAD** | Climbing mounds `0.95–1.15 m`, play fort `4.2 m`, swings `2.8 m`, 11 sensory pods `0.22–0.46 m`. |
| **#14 Community Gathering / #15 Amphitheatre / #21 Gazebos** | 9-pod plaza (`23×23 m`), hexagonal stepped bowl (`30.5×25.5 m`), 3 gazebos (`4.6×4.6 m`) — **CAD** | 5 seating tiers (`0.45 m` each → `2.25 m`), stage `0.75 m` + acoustic backdrop `3.6 m`; hipped gazebos `3.9 m`. |
| **#17 Tennis / #18 Basketball / #19 Beach Volleyball / #20 Futsal / #22 Cricket / #25 Skating / #23 Outdoor Gym** | ITF Tennis `18.1×35.7 m`, Basketball `19.4×29.5 m`, Beach Volleyball `10.6×20.3 m` (east of Futsal), Futsal `13.2×25.1 m`, diagonal Cricket Nets `22.4×5.8 m` (`-35.2°` south of Tennis), Skating Rink `20.9×9.2 m` (south of Tower E), Outdoor Gym `12×6 m` — **CAD** | Tennis fence `3.6 m`, Basketball hoops `3.05 m` rim / `3.9 m` board, Beach Volleyball net `2.43 m` + `3.6 m` east mesh, Futsal cage `4.5 m`, Cricket cage `4.0 m`, Floodlights `8.0 m`, Skating rail `1.1 m`, Gym rig `2.5 m`. |
| **#26 RWH Pond / #27 Wooded / #28 Camping / #29 Hammock / #30 Pet Park / #31 Orchard** | Organic pond (`44×51 m`) + central oval island (`14×13.7 m`), woodland (`27×39 m`), 4 tent pads (`4×4 m`), clearing (`r = 6.2 m`), Pet Park (`10.5×17 m`), Orchard (`36.5×35.5 m`) — **CAD** | Timber island bridge `+0.45 m` (+ `1.0 m` rails), 28 woodland trees (`7.5–12 m`), canvas tents `1.9 m`, 7 hammocks, Pet Park `1.3 m` fence & agility gear, 48 orchard trees in 6 terraced rows. |

## Known limitations (to be addressed in later phases)

- **Off-site buildings & terrain elevation:** Buildings outside Brigade Sanctuary's boundary and minor topography
  variations are not modelled (surrounding parcels `SY.NO.116`, `SY.NO.120`, `SY.NO.33/2` are open/vacant on the
  Sanction Plan).
- **Tower façades:** Neighbouring towers use exact CAD footprints extruded with a procedural 3.00 m storey texture
  rather than unit-by-unit window openings.
- The balcony carpet difference (1.126 m², see calculations §3) is unexplained.
