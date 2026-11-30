import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';
import {
  buildDefaultSpaceProbes,
  computeAnnualSunSummary,
  computeSpaceShadeReports,
  computeSunHours,
  evaluateLiveShade,
  type SpaceProbe,
  type SpaceShadeReport,
  type SunHoursResult,
  type SunInterval,
  type SunSample,
} from '../sun/sunHours';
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

export function formatSunIntervals(intervals: SunInterval[], utcOffsetHours: number): string {
  if (intervals.length === 0) return 'No direct sun';
  return intervals.map((iv) => `${fmtIST(new Date(iv.startMs), utcOffsetHours)}–${fmtIST(new Date(iv.endMs), utcOffsetHours)}`).join(', ');
}

function escHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** Direct-sun hours per 10 cm cell, 12-month summary, and named per-space shade attribution & deltas. */
export class SunHoursLayer implements Layer {
  readonly id = 'sunhours';
  private ctx!: LayerContext;
  private mesh: THREE.Mesh | null = null;
  settings = { cell: 0.1, step: 10, maxHours: 4, includeSiteShadows: true, visible: true };
  private panel!: HTMLElement;
  private spaceProbes: SpaceProbe[] = [];
  private shadeCache: { key: string; reports: SpaceShadeReport[] } | null = null;
  private shadeListeners = new Set<(reports: SpaceShadeReport[]) => void>();
  private panelMode: 'none' | 'daily' | 'annual' | 'shade' = 'none';

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    this.panel = document.getElementById('sunhours-panel')!;
    this.spaceProbes = buildDefaultSpaceProbes(ctx.data);

    const f = ctx.engine.folder('Sun');
    f.add({ shade: () => this.showShadeReport() }, 'shade').name('▶ Shade & shadow-loss report');
    f.add({ run: () => this.run() }, 'run').name('▶ Compute sun-hours for this date');
    f.add({ annual: () => this.runAnnual() }, 'annual').name('▶ 12-month sun summary (21st)');
    f.add(this.settings, 'includeSiteShadows')
      .name('Include site/neighbour shadows')
      .onChange(() => {
        this.invalidateShadeCache();
        this.emitShadeUpdate();
      });
    f.add(this.settings, 'cell', [0.05, 0.1, 0.2, 0.25]).name('Grid size (m)');
    f.add(this.settings, 'step', [5, 10, 15, 30]).name('Time step (min)');
    f.add(this.settings, 'maxHours', 1, 12, 0.5)
      .name('Colour scale max (h)')
      .onFinishChange(() => this.last && this.paint(this.last));
    f.add(this.settings, 'visible')
      .name('Show heatmap')
      .onChange((v: boolean) => {
        if (this.mesh) this.mesh.visible = v;
        this.panel.classList.toggle('hidden', !v || !this.mesh);
      });

    ctx.bus.on('sun:changed', ({ date }) => {
      this.emitShadeUpdate(date);
    });
  }

  /** Subscribe to live shade-attribution updates (fires whenever sun time/date or site-shadow setting changes). */
  onShadeReportsChanged(fn: (reports: SpaceShadeReport[]) => void): () => void {
    this.shadeListeners.add(fn);
    return () => this.shadeListeners.delete(fn);
  }

  invalidateShadeCache(): void {
    this.shadeCache = null;
  }

  /**
   * Compute or return cached daily shade reports, refreshing live single-timestamp blocker
   * attribution in <0.1 ms whenever only the time of day changed.
   */
  getShadeReports(dateOverride?: Date): SpaceShadeReport[] {
    const { world, config } = this.ctx;
    const sun = this.ctx.engine.get<SunLayer>('sun');
    const date = dateOverride ?? sun?.date ?? new Date();
    const dateStr = sun?.dateStr ?? date.toISOString().slice(0, 10);
    const useSite = this.settings.includeSiteShadows && world.siteEnabled;
    const cacheKey = `${dateStr}|${useSite ? 1 : 0}|${world.siteOccluders.length}`;

    if (this.shadeCache && this.shadeCache.key === cacheKey) {
      const activeBoxes = useSite ? [...world.occluders, ...world.siteOccluders] : world.occluders;
      const liveMap = evaluateLiveShade(date, config.site, this.ctx.planUpAzimuth, this.spaceProbes, activeBoxes, world.slabs);
      this.shadeCache.reports = this.shadeCache.reports.map((r) => ({
        ...r,
        live: liveMap.get(r.id) ?? r.live,
      }));
      return this.shadeCache.reports;
    }

    const reports = computeSpaceShadeReports({
      date,
      site: config.site,
      planUpAzimuth: this.ctx.planUpAzimuth,
      probes: this.spaceProbes,
      shellBoxes: world.occluders,
      siteBoxes: world.siteOccluders,
      slabs: world.slabs,
      includeSite: useSite,
      stepMinutes: 5,
    });
    this.shadeCache = { key: cacheKey, reports };
    return reports;
  }

  private emitShadeUpdate(date?: Date): void {
    if (this.shadeListeners.size === 0 && this.panelMode !== 'shade') return;
    const reports = this.getShadeReports(date);
    this.shadeListeners.forEach((fn) => fn(reports));
    if (this.panelMode === 'shade' && !this.panel.classList.contains('hidden')) {
      this.renderShadePanel(reports);
    }
  }

  showShadeReport(): void {
    this.panelMode = 'shade';
    const reports = this.getShadeReports();
    this.renderShadePanel(reports);
  }

  private renderShadePanel(reports: SpaceShadeReport[]): void {
    const sun = this.ctx.engine.get<SunLayer>('sun');
    const utcOffset = this.ctx.config.site.utcOffsetHours;
    const nowLabel = fmtIST(sun?.date ?? new Date(), utcOffset);
    const dateStr = sun?.dateStr ?? '';
    const useSite = this.settings.includeSiteShadows && this.ctx.world.siteEnabled;

    const cards = reports
      .map((r) => {
        const liveHtml = r.live.sunlit
          ? `<span style="color:#15803d;font-weight:600">At ${nowLabel}: in direct sun</span>`
          : `<span style="color:#475569">At ${nowLabel}: shaded by <b>${escHtml(r.live.blockerLabel)}</b></span>`;
        const ivText = formatSunIntervals(r.intervals, utcOffset);
        const lossHtml =
          r.siteLossMinutes > 0
            ? `<div style="margin-top:2px;color:#92400e">${r.siteBlockers
                .slice(0, 2)
                .map((b) => `<b>${escHtml(b.label)}</b> costs ${b.minutesLost} min`)
                .join(' · ')} (${formatSunIntervals(r.intervalsWithoutSite, utcOffset)} without site)</div>`
            : `<div style="margin-top:2px;color:#64748b">Unobstructed by surrounding buildings on this date</div>`;
        return (
          `<div style="padding:6px 8px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;background:#f8fafc">` +
          `<div style="display:flex;justify-content:space-between;gap:8px;font-weight:600">` +
          `<span>${escHtml(r.name)}</span><span>${r.sunHours.toFixed(1)} h sun</span>` +
          `</div>` +
          `<div style="font-size:11.5px;color:#475569">${ivText}</div>` +
          `<div style="font-size:11.5px;margin-top:2px">${liveHtml}</div>` +
          `<div style="font-size:11px">${lossHtml}</div>` +
          `</div>`
        );
      })
      .join('');

    this.panel.innerHTML =
      `<div class="panel-title">Shade &amp; Sun Windows (${escHtml(dateStr)}) <button id="sunhours-close" type="button" title="Hide">✕</button></div>` +
      cards +
      `<div class="muted">5-min probe sampling across balconies, OTS &amp; exterior windows · ` +
      (useSite ? `includes surrounding site shadows.` : `site/neighbour shadows currently excluded.`) +
      `</div>`;
    this.panel.classList.remove('hidden');
    document.getElementById('sunhours-close')?.addEventListener('click', () => {
      this.panelMode = 'none';
      this.panel.classList.add('hidden');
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
    this.panelMode = 'daily';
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
          `<tr><td>${escHtml(x.r.name)}</td><td>${x.max.toFixed(1)} h</td><td>${x.litArea.toFixed(1)} m²</td>` +
          `<td>${fmtIST(new Date(x.first - half), utcOffset)}–${fmtIST(new Date(x.last + half), utcOffset)}</td></tr>`,
      )
      .join('');
    const none = rows.filter((x) => x.max === 0).map((x) => x.r.name);
    const siteDesc = config.siteOccludersNote ?? 'surrounding site buildings';
    this.panel.innerHTML =
      `<div class="panel-title">Direct sun on ${escHtml(dateStr)} <button id="sunhours-close" type="button" title="Hide">✕</button></div>` +
      `<div class="table-wrap"><table><thead><tr><th>Space</th><th>Max</th><th>Lit area</th><th>Sun window (IST)</th></tr></thead><tbody>${tr}</tbody></table></div>` +
      (none.length ? `<div class="muted">No direct sun on the floor: ${escHtml(none.join(', '))}</div>` : '') +
      `<div class="muted">Floor-level sampling, ${this.grid.cell} m grid, ${res.stepMinutes}-min steps, ${this.samples.length} points, ${ms.toFixed(0)} ms. ` +
      `Occluders: walls, roof slab, sunshades, railings` +
      (siteBoxCount > 0
        ? `, plus ${escHtml(siteDesc)} (${siteBoxCount} site boxes).</div>`
        : ` (site/neighbour shadows excluded).</div>`);
    this.panel.classList.remove('hidden');
    document.getElementById('sunhours-close')?.addEventListener('click', () => {
      this.panelMode = 'none';
      this.panel.classList.add('hidden');
    });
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
          `<tr><td><b>${escHtml(data.rooms[r.region].name)}</b></td>` +
          r.maxByMonth.map((h) => `<td${cellBg(h)}>${h > 0.05 ? h.toFixed(1) : '–'}</td>`).join('') +
          `<td><b>${r.annualAvg.toFixed(1)} h</b></td></tr>`,
      )
      .join('');

    const siteDesc = config.siteOccludersNote ?? 'surrounding site shadows';
    this.panelMode = 'annual';
    this.panel.innerHTML =
      `<div class="panel-title">12-Month Direct Sun Summary (${year}, 21st of each month) <button id="sunhours-close" type="button" title="Hide">✕</button></div>` +
      `<div class="table-wrap"><table><thead><tr><th>Space</th>${months.map((m) => `<th>${m}</th>`).join('')}<th>Avg</th></tr></thead><tbody>${tr}</tbody></table></div>` +
      `<div class="muted">Max direct-sun hours/day per space (${cell} m grid, 20-min steps, ${ms.toFixed(0)} ms). ` +
      (useSite ? `Includes ${escHtml(siteDesc)} (${world.siteOccluders.length} site boxes).` : `Site/neighbour shadows excluded.`) +
      `</div>`;
    this.panel.classList.remove('hidden');
    document.getElementById('sunhours-close')?.addEventListener('click', () => {
      this.panelMode = 'none';
      this.panel.classList.add('hidden');
    });
  }
}
