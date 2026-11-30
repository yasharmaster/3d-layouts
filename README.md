# Brigade Sanctuary E-1625 · 3D walkthrough

A dimensionally accurate, walkable 3D model of flat **E-1625** (Tower E, 16th floor, Brigade Sanctuary,
Whitefield–Sarjapur Road, Bengaluru) with a physically correct sun study. Built to check daylight and views first, and
to plan interiors later.

**Live site:** https://yasharmaster.github.io/brigade-sanctuary-3d/

## What's accurate

- Walls, openings and rooms come straight from the CAD vectors of the sale-agreement drawing (Schedule C). All 15
  spaces are within **±8 mm** of the written dimensions — see [docs/calculations.md](docs/calculations.md).
- **Full Brigade Sanctuary site context (Phase 4):** All 8 residential towers (`A–H`, including the rest of Tower E
  below, beside and above E-1625), the C-shaped Clubhouse (`G+2`, `14.95 m`) + `25 × 9 m` swimming pool, Futsal,
  Cricket, Tennis and Basketball courts, NE Lake/Tank, 6 m fire driveways and Whitefield–Sarjapur Road — extracted from
  the CAD Key Plan & Block Plan vectors and calibrated against the Sanction Plan (`60,399.33 m²` site area; Tower E
  floor plate within 0.11 %).
- Orientation from the drawing's north arrow (plan-up = 8.9° east of true north).
- Sun position: NOAA algorithm, validated against NREL SPA to 0.003°, with real-time shadows and a 10 cm sun-hours
  heatmap that includes shading from Tower D (`17 m` north) and Tower E self-massing.
- **Customisable interiors (Phase 6):** Separate editable interior data (`public/data/interiors/`) with a 28-item
  catalog (beds, sofas, dining, 55″/65″/75″ wall TVs, modular parallel kitchen, parametric wardrobes, vanities,
  custom `.glb`/`.gltf` import), interactive drag/nudge/rotate/resize editor (`E`), 5 cm grid & wall snapping,
  walk collision & `< 600 mm` bedside / door-swing fit checks, per-room flooring, accent walls, false ceilings
  with LED coves, and day/evening/night lighting previews (`Bare shell`, `Schedule C starter`, `Option A — Warm Minimal`,
  plus custom designs saved in `localStorage` or exported as JSON).
- Heights are building constants in [`src/config/building.ts`](src/config/building.ts) (floor-to-floor 3.00 m).
  Unstated values are listed in [docs/assumptions.md](docs/assumptions.md).

## Controls

| Desktop | |
|---|---|
| Click | start walking (pointer lock, or drag-to-look fallback) |
| `W A S D` / arrows, mouse | walk / look, `Shift` = faster |
| `V` | walk ↔ orbit view |
| `E` | edit interiors (place, drag, rotate `R`, resize, finishes, fit check) |
| `M` | tape measure (click two points) |
| `N` | toggle 2D minimap (tap/click minimap to teleport) |
| `P` | capture clean HUD-free PNG screenshot |
| Panel → Sun → *12-month sun summary* | Jan–Dec direct-sun comparison table per room/balcony |
| Panel → Tools → *Copy shareable link* | static `#...` URL with pose, date/time, preset or compressed custom layout |
| Panel → Interiors | switch named designs (`Bare shell`, `Schedule C`, `Warm Minimal`), lighting & Day/Evening/Night preview, JSON / `.glb` import & export |
| Bottom bar | date, time of day, play the day, solstice/equinox presets |
| Panel → Sun → *Compute sun-hours* | direct-sun heatmap + per-room table for the chosen date |
| Panel → Layers | drawing overlay on the floor, room labels, site & towers |

| Mobile & Touch | |
|---|---|
| Tap start screen | start walking (on-screen joystick auto-enables on touch devices) |
| Left virtual joystick | smooth 360° walking (push to outer amber ring to move faster) |
| Drag right side / canvas | look around simultaneously while walking (multi-touch) |
| Top quick-bar | one-tap `⇄ Orbit` / `⇄ Walk`, room/balcony jump dropdown, `Plan`, `Campus` |
| Orbit mode | one-finger rotate · two-finger pinch to zoom & pan |
| Bottom bar | drag time slider · tap date pill (`Nov 30 ▴`) to expand presets & sun details |
| Panel → View & navigation → *On-screen controls* | `auto` / `show` / `hide` (lets desktop users test the joystick too) |

## Develop

Requires Node.js (version in `.nvmrc`).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # geometry, area and solar tests
npm run build      # static site in dist/
npm run preview    # serve dist/ locally
```

The source PDFs are private and not in this repo. With them in `source/`, `npm run build:data` regenerates
`public/data/apartment/e1625.json`.

## Structure

```
src/config/   building constants & derived levels
src/core/     engine, layer interface, event bus, data types
src/geometry/ pure shell, collision & site occluder geometry
src/sun/      solar position, sun-hours ray caster
src/layers/   features (shell, site, interiors, walk, sun, sun-hours, labels, overlay, measure, minimap, share)
src/interiors/ catalog types, snapping & clearance rules, procedural 3D builders, finishes, glTF & storage
src/ui/       touch joystick, multi-touch math, minimap math, URL state codec & mobile GPU helpers
public/data/  apartment, site & customisable interior catalog/presets
tools/        PDF → data pipeline
tests/        vitest
docs/         calculations, assumptions, data format
```

Adding features: see [docs/data-format.md](docs/data-format.md).

## Deploy

Every push to `main` runs tests, builds and publishes `dist/` to GitHub Pages
(`.github/workflows/deploy.yml`). The build uses relative paths (`base: './'`) so it also works on any static host.

## Licence

[MIT](LICENSE) © 2026 Yash Sharma. The underlying drawing belongs to its authors; only measured geometry derived from it is
included here.
