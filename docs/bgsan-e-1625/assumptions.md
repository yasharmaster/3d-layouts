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
| Clubhouse height | 14.95 m (`G + 2`) | `tools/build-site.mjs` | from Sanction Plan |
| Surrounding trees & flat terrain | Procedural instanced trees on flat grade (`y = -UNIT_FFL_M`); trees do not occlude sun-hours | `src/layers/SiteLayer.ts` | visual context |

## Known limitations (to be addressed in later phases)

- **Off-site buildings & terrain elevation:** Buildings outside Brigade Sanctuary's boundary and minor topography
  variations are not modelled (surrounding parcels `SY.NO.116`, `SY.NO.120`, `SY.NO.33/2` are open/vacant on the
  Sanction Plan).
- **Tower façades:** Neighbouring towers use exact CAD footprints extruded with a procedural 3.00 m storey texture
  rather than unit-by-unit window openings.
- The balcony carpet difference (1.126 m², see calculations §3) is unexplained.
