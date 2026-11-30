import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';
import { computeAnnualSunSummary, computeSunHours, type SunSample, type SunHoursResult } from '../sun/sunHours';
import type { SunLayer } from './SunLayer';
import { fmtIST } from './SunLayer';

/** Colour ramp for hours of direct sun (0 → transparent, then blue → green → yellow → red). */
function ramp(h: number, max: number): [number, number, number, number] {
  if (h <= 0) return [0, 0, 0, 0];
  const t = Math.min(h / max, 1);
  const stops: [number, number, number][] = [
    [40, 70, 200],
    [40, 180, 120],
    [240, 220, 40],
    [230, 60, 30],
  ];
  const s = t * (stops.length - 1);
  const i = Math.min(Math.floor(s), stops.length - 2);
  const f = s - i;
  const c = stops[i].map((v, k) => v + (stops[i + 1][k] - v) * f) as [number, number, number];
  return [c[0], c[1], c[2], 200];
}

/** Direct-sun hours per 10 cm cell for a chosen day, shown as a floor heatmap with a per-room table. */
export class SunHoursLayer implements Layer {
  readonly id = 'sunhours';
  private ctx!: LayerContext;
  private mesh: THREE.Mesh | null = null;
  private settings = { cell: 0.1, step: 10, maxHours: 4, includeSiteShadows: true, visible: true };
  private panel!: HTMLElement;

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    this.panel = document.getElementById('sunhours-panel')!;
    const f = ctx.engine.folder('Sun');
    f.add({ run: () => this.run() }, 'run').name('▶ Compute sun-hours for this date');
    f.add({ annual: () => this.runAnnual() }, 'annual').name('▶ 12-month sun summary (21st)');
    f.add(this.settings, 'includeSiteShadows').name('Include site/neighbour shadows');
    f.add(this.settings, 'cell', [0.05, 0.1, 0.2, 0.25]).name('Grid size (m)');
    f.add(this.settings, 'step', [5, 10, 15, 30]).name('Time step (min)');
    f.add(this.settings, 'maxHours', 1, 12, 0.5).name('Colour scale max (h)').onFinishChange(() => this.last && this.paint(this.last));
    f.add(this.settings, 'visible')
      .name('Show heatmap')
      .onChange((v: boolean) => {
        if (this.mesh) this.mesh.visible = v;
        this.panel.classList.toggle('hidden', !v || !this.mesh);
      });
  }

  private samples: SunSample[] = [];
  private grid = { x0: 0, z0: 0, nx: 0, nz: 0, cell: 0.1 };
  private last: SunHoursResult | null = null;

  run(): void {
    const { data, world, config } = this.ctx;
    const sun = this.ctx.engine.get<SunLayer>('sun')!;
    const cell = this.settings.cell;
    const xs = data.outline.map((p) => p[0]),
      zs = data.outline.map((p) => p[1]);
    const x0 = Math.min(...xs),
      z0 = Math.min(...zs);
    const nx = Math.ceil((Math.max(...xs) - x0) / cell),
      nz = Math.ceil((Math.max(...zs) - z0) / cell);
    this.grid = { x0, z0, nx, nz, cell };
    this.samples = [];
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = x0 + (i + 0.5) * cell,
          z = z0 + (j + 0.5) * cell;
        const region = data.rooms.findIndex((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
        if (region >= 0) this.samples.push({ x, z, region });
      }
    const useSite = this.settings.includeSiteShadows && world.siteEnabled;
    const occluders = useSite ? [...world.occluders, ...world.siteOccluders] : world.occluders;
    const t0 = performance.now();
    const res = computeSunHours(sun.date, config.site, this.ctx.planUpAzimuth, this.samples, occluders, world.slabs, this.settings.step);
    const ms = performance.now() - t0;
    this.last = res;
    this.paint(res);
    this.table(res, sun.dateStr, ms, useSite ? world.siteOccluders.length : 0);
  }

  private paint(res: SunHoursResult): void {
    const { x0, z0, nx, nz, cell } = this.grid;
    const px = new Uint8Array(nx * nz * 4);
    this.samples.forEach((s, k) => {
      const i = Math.floor((s.x - x0) / cell),
        j = Math.floor((s.z - z0) / cell);
      px.set(ramp(res.hours[k], this.settings.maxHours), (j * nx + i) * 4);
    });
    const tex = new THREE.DataTexture(px, nx, nz, THREE.RGBAFormat);
    tex.magFilter = THREE.NearestFilter;
    tex.flipY = false;
    tex.needsUpdate = true;
    if (this.mesh) {
      this.ctx.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      ((this.mesh.material as THREE.MeshBasicMaterial).map as THREE.Texture).dispose();
    }
    const geo = new THREE.PlaneGeometry(nx * cell, nz * cell).rotateX(-Math.PI / 2);
    // PlaneGeometry UV v=1 is at −z after rotation; our texture row 0 is at z0 (−z side) → flip v
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    this.mesh.position.set(x0 + (nx * cell) / 2, 0.008, z0 + (nz * cell) / 2);
    this.mesh.renderOrder = 4;
    this.mesh.visible = this.settings.visible;
    this.mesh.name = 'sun-hours-heatmap';
    this.ctx.scene.add(this.mesh);
  }

  private table(res: SunHoursResult, dateStr: string, ms: number, siteBoxCount: number): void {
    const { data, config } = this.ctx;
    const utcOffset = config.site.utcOffsetHours;
    const cellArea = this.grid.cell ** 2;
    const rows = data.rooms.map((r, idx) => {
      let n = 0,
        sum = 0,
        lit = 0,
        max = 0,
        first = Infinity,
        last = -Infinity;
      this.samples.forEach((s, k) => {
        if (s.region !== idx) return;
        n++;
        const h = res.hours[k];
        sum += h;
        if (h > 0) lit++;
        max = Math.max(max, h);
        if (!Number.isNaN(res.first[k])) first = Math.min(first, res.first[k]);
        if (!Number.isNaN(res.last[k])) last = Math.max(last, res.last[k]);
      });
      return { r, n, avg: n ? sum / n : 0, litArea: lit * cellArea, max, first, last };
    });
    const half = (res.stepMinutes / 2) * 60000;
    const tr = rows
      .filter((x) => x.max > 0)
      .sort((a, b) => b.avg - a.avg)
      .map(
        (x) =>
          `<tr><td>${x.r.name}</td><td>${x.max.toFixed(1)} h</td><td>${x.litArea.toFixed(1)} m²</td>` +
          `<td>${fmtIST(new Date(x.first - half), utcOffset)}–${fmtIST(new Date(x.last + half), utcOffset)}</td></tr>`,
      )
      .join('');
    const none = rows.filter((x) => x.max === 0).map((x) => x.r.name);
    const siteDesc = config.siteOccludersNote ?? 'surrounding site buildings';
    this.panel.innerHTML =
      `<div class="panel-title">Direct sun on ${dateStr} <button id="sunhours-close" type="button" title="Hide">✕</button></div>` +
      `<div class="table-wrap"><table><thead><tr><th>Space</th><th>Max</th><th>Lit area</th><th>Sun window (IST)</th></tr></thead><tbody>${tr}</tbody></table></div>` +
      (none.length ? `<div class="muted">No direct sun on the floor: ${none.join(', ')}</div>` : '') +
      `<div class="muted">Floor-level sampling, ${this.grid.cell} m grid, ${res.stepMinutes}-min steps, ${this.samples.length} points, ${ms.toFixed(0)} ms. ` +
      `Occluders: walls, roof slab, sunshades, railings` +
      (siteBoxCount > 0
        ? `, plus ${siteDesc} (${siteBoxCount} site boxes).</div>`
        : ` (site/neighbour shadows excluded).</div>`);
    this.panel.classList.remove('hidden');
    document.getElementById('sunhours-close')?.addEventListener('click', () => this.panel.classList.add('hidden'));
  }

  runAnnual(): void {
    const { data, world, config } = this.ctx;
    const sun = this.ctx.engine.get<SunLayer>('sun')!;
    const year = Number(sun.dateStr.slice(0, 4)) || 2026;
    const cell = Math.max(this.settings.cell, 0.2);
    const xs = data.outline.map((p) => p[0]),
      zs = data.outline.map((p) => p[1]);
    const x0 = Math.min(...xs),
      z0 = Math.min(...zs);
    const nx = Math.ceil((Math.max(...xs) - x0) / cell),
      nz = Math.ceil((Math.max(...zs) - z0) / cell);
    const samples: SunSample[] = [];
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = x0 + (i + 0.5) * cell,
          z = z0 + (j + 0.5) * cell;
        const region = data.rooms.findIndex((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
        if (region >= 0) samples.push({ x, z, region });
      }
    const useSite = this.settings.includeSiteShadows && world.siteEnabled;
    const occluders = useSite ? [...world.occluders, ...world.siteOccluders] : world.occluders;
    const t0 = performance.now();
    const rows = computeAnnualSunSummary(year, config.site, this.ctx.planUpAzimuth, samples, data.rooms.length, occluders, world.slabs, 20);
    const ms = performance.now() - t0;

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const litRows = rows.filter((r) => r.annualAvg > 0).sort((a, b) => b.annualAvg - a.annualAvg);

    const cellBg = (h: number) => {
      if (h <= 0.05) return '';
      const alpha = Math.min(0.45, (h / 8) * 0.45 + 0.08);
      return ` style="background:rgba(245,158,11,${alpha.toFixed(2)})"`;
    };

    const tr = litRows
      .map(
        (r) =>
          `<tr><td><b>${data.rooms[r.region].name}</b></td>` +
          r.maxByMonth.map((h) => `<td${cellBg(h)}>${h > 0.05 ? h.toFixed(1) : '–'}</td>`).join('') +
          `<td><b>${r.annualAvg.toFixed(1)} h</b></td></tr>`,
      )
      .join('');

    const siteDesc = config.siteOccludersNote ?? 'surrounding site shadows';
    this.panel.innerHTML =
      `<div class="panel-title">12-Month Direct Sun Summary (${year}, 21st of each month) <button id="sunhours-close" type="button" title="Hide">✕</button></div>` +
      `<div class="table-wrap"><table><thead><tr><th>Space</th>${months.map((m) => `<th>${m}</th>`).join('')}<th>Avg</th></tr></thead><tbody>${tr}</tbody></table></div>` +
      `<div class="muted">Max direct-sun hours/day per space (${cell} m grid, 20-min steps, ${ms.toFixed(0)} ms). ` +
      (useSite ? `Includes ${siteDesc} (${world.siteOccluders.length} site boxes).` : `Site/neighbour shadows excluded.`) +
      `</div>`;
    this.panel.classList.remove('hidden');
    document.getElementById('sunhours-close')?.addEventListener('click', () => this.panel.classList.add('hidden'));
  }
}
