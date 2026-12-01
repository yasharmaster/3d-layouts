# 3D Layouts · Interactive Walkthroughs & Sun Studies

A multi-layout repository of dimensionally accurate, walkable 3D architectural models powered by a single shared
Three.js + TypeScript static engine — with NOAA solar positioning, 10 cm direct sun-hours heatmaps, real surrounding
context, mobile touch controls, live 2D minimap, shareable URLs, and an interactive interior planner.

**Live site:** https://yasharmaster.github.io/3d-layouts/

## Included Layouts

| Layout | URL | Summary |
|---|---|---|
| **Brigade Sanctuary · 3D Campus** | [/bgsan/](https://yasharmaster.github.io/3d-layouts/bgsan/) *(also standalone Vercel app)* | Bengaluru · 14.9-acre campus · all 8 towers (A–H, 2B+G+27), Clubhouse, pools, all 31 Master Plan amenities & live NOAA sun shadows |
| **Brigade Sanctuary · E-1625** | [/bgsan-e-1625/](https://yasharmaster.github.io/3d-layouts/bgsan-e-1625/) | Bengaluru · Tower E, 16F (NE corner) · 3 BHK (carpet 102.73 m²) · unit cutaway & walkthrough, balcony skyline views, 3 interior presets & 12-month sun |
| **Jaipur Residence · 26′ × 46′ West-Facing** | [/jaipur-26x46-west-facing/](https://yasharmaster.github.io/3d-layouts/jaipur-26x46-west-facing/) | Jaipur · Ground Floor 2 BHK (1,196 sq ft) · 11′ F2F · OTS roof cutouts, porch stairs & terrace mumty · G+1 neighbours & 30′ West road |

## Shared Engine Capabilities

- **CAD-accurate bare shell:** walls, openings, railings, sunshades, shafts, OTS roof-slab cutouts, staircases, and rooftop structures.
- **Physically accurate NOAA sun study:** validated against NREL SPA (`< 0.1°`), real-time shadows, 10 cm floor sun-hours heatmap, and 12-month direct sun summary accounting for both roof cutouts and surrounding towers/neighbours.
- **Surrounding site context:** supports both multi-tower residential campuses (`kind: "campus"`) and independent plots (`kind: "plot"` with neighbouring houses and road context).
- **Customisable interiors:** shared 28-item furniture catalog (`public/shared/interiors/catalog.json`) + per-layout presets, drag/nudge/rotate/resize editor (`E`), 5 cm grid & wall snapping, fit/clearance checks, per-room flooring/paint/false ceilings/lighting, `.glb` import, and per-layout `localStorage` + JSON import/export.
- **Mobile & touch ready:** dual-thumb virtual analog joystick, multi-touch drag-look, quick-action bar, responsive sheets, and automatic mobile GPU tuning.
- **Polish:** live 2D CAD minimap (`N`) with viewing cone & tap-to-teleport, HUD-free PNG screenshot export (`P`), and static `#...` shareable URL state (with `deflate-raw` compression for custom designs).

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
| Panel → Sun | *Compute sun-hours*, *12-month sun summary*, toggle site/neighbour shadows |
| Panel → Tools | *Copy shareable link*, *Capture PNG screenshot*, *← All 3D layouts* |
| Bottom bar | date, time of day, play the day, solstice/equinox presets |

| Mobile & Touch | |
|---|---|
| Tap start screen | start walking (on-screen joystick auto-enables on touch devices) |
| Left virtual joystick | smooth 360° walking (push to outer amber ring to move faster) |
| Drag right side / canvas | look around simultaneously while walking (multi-touch) |
| Top quick-bar | one-tap `⇄ Orbit` / `⇄ Walk`, room jump dropdown, `Plan`, site overview |
| Orbit mode | one-finger rotate · two-finger pinch to zoom & pan |

## Develop

Requires Node.js (version in `.nvmrc`).

```bash
npm install
npm run dev           # http://localhost:5173 (hub), /bgsan/, /bgsan-e-1625/, /jaipur-26x46-west-facing/
npm test              # geometry, area, solar, site, decoupling, touch, interiors & polish tests
npm run lint          # ESLint
npm run build         # static multi-page site in dist/ (GitHub Pages)
npm run build:bgsan   # isolated standalone campus-only build in dist-bgsan/ + privacy audit (Vercel)
npm run preview       # serve dist/ locally
npm run preview:bgsan # serve dist-bgsan/ locally at /
```

Private source PDFs live in git-ignored `source/<layout-id>/` and are never committed.

## Structure

```text
index.html                   Hub directory page
<layout-id>/index.html       Thin Vite MPA stub loading the shared JS/CSS bundle
public/shared/               Shared assets (28-item furniture catalog)
public/layouts/<id>/         Layout-specific config.json, apartment.json, site.json, plan.png & interior presets
src/config/                  LayoutConfig schema, level helpers & asset URL resolvers
src/core/                    Engine, Layer interface, EventBus, shared data types
src/geometry/                Pure shell, stair, collision & site occluder geometry
src/sun/                     NOAA solar engine & ray-caster with OTS slab cutout support
src/layers/                  Shared feature layers + campus/plot site renderers
src/interiors/               Placement/clearance rules, procedural 3D builders, finishes, glTF & storage
src/ui/                      Viewer template, touch controls, minimap math, URL codec & mobile GPU helpers
tools/<id>/                  Per-layout CAD/PDF extraction pipelines
docs/                        Shared data format + per-layout calculations & assumptions
tests/                       Vitest suite
```

## Deploy

- **GitHub Pages (all layouts):** Every push to `main` runs `npm test` and `npm run build`, publishing `dist/` via `.github/workflows/deploy.yml`. Relative paths (`base: './'`) ensure every layout works under `https://yasharmaster.github.io/3d-layouts/<layout-id>/`.
- **Vercel (public `bgsan` campus app only):** `vercel.json` runs `npm run build:bgsan` (`vite.bgsan.config.ts` + `tools/bgsan/verify-dist.mjs`) and publishes only `dist-bgsan/` at the root `/` with zero unit-specific files, zero sourcemaps, and no hub back-link.

## Licence

[MIT](LICENSE) © 2026 Yash Sharma. Underlying drawings belong to their respective authors; only measured geometry
derived from them is included here.
