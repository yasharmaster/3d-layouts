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
import {
  buildSampleIndexGrid,
  formatHeatmapTicks,
  heatmapColorRgba,
  heatmapGradientCss,
  lookupHeatmapProbe,
} from '../sun/heatmapLegend';
import type { SunLayer } from './SunLayer';
import { fmtIST } from './SunLayer';
import type { ControlHandle } from '../ui/InspectorUI';
import { formatArea, formatClearanceDistance, type UnitSystem } from '../ui/units';

const HEATMAP_FLOOR_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const DEFAULT_PROBE_HINT = 'Hover or tap floor to inspect sun hours';

export function formatSunIntervals(intervals: SunInterval[], utcOffsetHours: number): string {
  if (intervals.length === 0) return 'No direct sun';
  return intervals.map((iv) => `${fmtIST(new Date(iv.startMs), utcOffsetHours)}–${fmtIST(new Date(iv.endMs), utcOffsetHours)}`).join(', ');
}

function escHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** Direct-sun hours per 10 cm cell, 12-month summary, and live named per-space shade attribution & deltas. */
export class SunHoursLayer implements Layer {
  readonly id = 'sunhours';
  private ctx!: LayerContext;
  private mesh: THREE.Mesh | null = null;
  settings = { cell: 0.1, step: 10, maxHours: 4, includeSiteShadows: true, visible: true };
  private shadeSlot!: HTMLElement;
  private resultsSlot!: HTMLElement;
  private spaceProbes: SpaceProbe[] = [];
  private shadeCache: { key: string; reports: SpaceShadeReport[] } | null = null;
  private shadeListeners = new Set<(reports: SpaceShadeReport[]) => void>();
  private gridSelectCtrl: ControlHandle<string> | null = null;
  private visibleToggleCtrl: ControlHandle<boolean> | null = null;
  private heatmapBtn: HTMLButtonElement | null = null;
  private lastTableMeta: { dateStr: string; ms: number; siteBoxCount: number } | null = null;
  private sampleIndexGrid: Int32Array = new Int32Array(0);
  private probeRay = new THREE.Raycaster();
  private legendEl: HTMLElement | null = null;
  private legendTitleEl: HTMLElement | null = null;
  private legendBarEl: HTMLElement | null = null;
  private legendTicksEl: HTMLElement | null = null;
  private legendProbeEl: HTMLElement | null = null;

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    this.shadeSlot = ctx.ui.getSlot('sun-shade');
    this.resultsSlot = ctx.ui.getSlot('sun-results');
    this.spaceProbes = buildDefaultSpaceProbes(ctx.data);

    ctx.ui.addToggle('sun-toggles', {
      label: 'Include site / neighbour shadows',
      hint: ctx.config.siteOccludersNote ?? 'Surrounding buildings cast shadows on sun studies',
      value: this.settings.includeSiteShadows,
      onChange: (v) => {
        this.settings.includeSiteShadows = v;
        this.invalidateShadeCache();
        this.emitShadeUpdate();
      },
    });

    this.heatmapBtn = ctx.ui.addButton('sun-actions', {
      label: this.heatmapButtonLabel(ctx.units),
      variant: 'primary',
      onClick: () => this.run(),
    });
    ctx.ui.addButton('sun-actions', {
      label: '12-month summary',
      onClick: () => this.runAnnual(),
    });

    this.gridSelectCtrl = ctx.ui.addSelect('sun-advanced', {
      label: 'Grid size',
      options: this.gridSizeOptions(ctx.units),
      value: String(this.settings.cell),
      onChange: (v) => {
        this.settings.cell = Number(v);
      },
    });
    ctx.ui.addSelect('sun-advanced', {
      label: 'Time step',
      options: [
        { label: '5 min', value: '5' },
        { label: '10 min', value: '10' },
        { label: '15 min', value: '15' },
        { label: '30 min', value: '30' },
      ],
      value: String(this.settings.step),
      onChange: (v) => {
        this.settings.step = Number(v);
      },
    });
    ctx.ui.addSlider('sun-advanced', {
      label: 'Heatmap scale max',
      min: 1,
      max: 12,
      step: 0.5,
      value: this.settings.maxHours,
      format: (v) => `${v.toFixed(1)} h`,
      onChange: (v) => {
        this.settings.maxHours = v;
        this.refreshLegendScale();
      },
      onFinishChange: () => {
        if (this.last) this.paint(this.last);
      },
    });
    this.visibleToggleCtrl = ctx.ui.addToggle('sun-advanced', {
      label: 'Show floor heatmap mesh',
      value: this.settings.visible,
      onChange: (v) => {
        this.setHeatmapVisible(v);
      },
    });

    this.setupLegendHud();

    ctx.bus.on('sun:changed', ({ date }) => {
      this.emitShadeUpdate(date);
    });
    ctx.bus.on('units:changed', ({ units }) => {
      if (this.heatmapBtn) this.heatmapBtn.textContent = this.heatmapButtonLabel(units);
      this.gridSelectCtrl?.setOptions?.(this.gridSizeOptions(units));
      this.gridSelectCtrl?.setValue(String(this.settings.cell));
      if (this.last && this.lastTableMeta && this.resultsSlot.innerHTML.includes('Floor direct sun')) {
        this.table(this.last, this.lastTableMeta.dateStr, this.lastTableMeta.ms, this.lastTableMeta.siteBoxCount);
      }
    });

    // Render initial live shade attribution cards immediately
    this.emitShadeUpdate();
  }

  private heatmapButtonLabel(units: UnitSystem): string {
    return units === 'imperial' ? '4″ floor heatmap' : '10 cm floor heatmap';
  }

  private setupLegendHud(): void {
    this.legendEl = document.getElementById('sun-heatmap-legend');
    this.legendTitleEl = document.getElementById('sun-legend-title');
    this.legendBarEl = document.getElementById('sun-legend-bar');
    this.legendTicksEl = document.getElementById('sun-legend-ticks');
    this.legendProbeEl = document.getElementById('sun-legend-probe');

    if (this.legendBarEl) {
      this.legendBarEl.style.background = heatmapGradientCss();
    }
    this.refreshLegendScale();

    document.getElementById('sun-legend-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setHeatmapVisible(false);
    });

    const dom = this.ctx.renderer.domElement;
    let tapDown: { id: number; x: number; y: number } | null = null;

    const inspectAtClient = (clientX: number, clientY: number, isHover: boolean) => {
      if (!this.mesh || !this.settings.visible || !this.last || !this.legendProbeEl) return;
      if (document.pointerLockElement === dom) return;
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      this.probeRay.setFromCamera(ndc, this.ctx.camera);
      const hit = new THREE.Vector3();
      if (!this.probeRay.ray.intersectPlane(HEATMAP_FLOOR_PLANE, hit)) {
        if (isHover) this.legendProbeEl.textContent = DEFAULT_PROBE_HINT;
        return;
      }
      const reading = lookupHeatmapProbe({
        x: hit.x,
        z: hit.z,
        grid: this.grid,
        sampleIndexGrid: this.sampleIndexGrid,
        samples: this.samples,
        result: this.last,
        rooms: this.ctx.data.rooms,
      });
      if (!reading) {
        if (isHover) this.legendProbeEl.textContent = DEFAULT_PROBE_HINT;
        return;
      }
      const utcOffset = this.ctx.config.site.utcOffsetHours;
      const winText =
        reading.firstMs !== null && reading.lastMs !== null
          ? `${fmtIST(new Date(reading.firstMs), utcOffset)}–${fmtIST(new Date(reading.lastMs), utcOffset)} IST`
          : 'No direct floor sun';
      this.legendProbeEl.innerHTML = `<b>${escHtml(reading.roomName)}</b> · <b>${reading.hours.toFixed(1)} h</b> (${escHtml(winText)})`;
    };

    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      if (e.buttons !== 0) return;
      inspectAtClient(e.clientX, e.clientY, true);
    });
    dom.addEventListener('pointerleave', () => {
      if (this.legendProbeEl && this.mesh && this.settings.visible) {
        this.legendProbeEl.textContent = DEFAULT_PROBE_HINT;
      }
    });
    dom.addEventListener('pointerdown', (e) => {
      if (!this.mesh || !this.settings.visible) return;
      if (e.pointerType === 'touch' || e.button === 0) {
        tapDown = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    });
    dom.addEventListener('pointerup', (e) => {
      if (!tapDown || e.pointerId !== tapDown.id) return;
      const moved = Math.hypot(e.clientX - tapDown.x, e.clientY - tapDown.y);
      tapDown = null;
      if (moved <= 8) inspectAtClient(e.clientX, e.clientY, false);
    });
    dom.addEventListener('pointercancel', () => {
      tapDown = null;
    });
  }

  setHeatmapVisible(visible: boolean): void {
    this.settings.visible = visible;
    if (this.mesh) this.mesh.visible = visible;
    this.visibleToggleCtrl?.setValue(visible);
    this.syncLegendVisibility();
    this.ctx.engine.invalidate();
  }

  private refreshLegendScale(): void {
    if (!this.legendTicksEl) return;
    const [t0, tMid, tMax] = formatHeatmapTicks(this.settings.maxHours);
    this.legendTicksEl.innerHTML = `<span>${escHtml(t0)}</span><span>${escHtml(tMid)}</span><span>${escHtml(tMax)}</span>`;
  }

  private syncLegendVisibility(dateStr?: string): void {
    const show = Boolean(this.mesh && this.settings.visible);
    this.legendEl?.classList.toggle('hidden', !show);
    if (dateStr && this.legendTitleEl) {
      this.legendTitleEl.textContent = `Direct sun · ${dateStr}`;
    }
    if (show && this.legendProbeEl && !this.legendProbeEl.textContent) {
      this.legendProbeEl.textContent = DEFAULT_PROBE_HINT;
    }
  }

  private gridSizeOptions(units: UnitSystem): { label: string; value: string }[] {
    return units === 'imperial'
      ? [
          { label: '2″ (fine)', value: '0.05' },
          { label: '4″ (default)', value: '0.1' },
          { label: '8″ (fast)', value: '0.2' },
          { label: '10″ (coarse)', value: '0.25' },
        ]
      : [
          { label: '5 cm (fine)', value: '0.05' },
          { label: '10 cm (default)', value: '0.1' },
          { label: '20 cm (fast)', value: '0.2' },
          { label: '25 cm (coarse)', value: '0.25' },
        ];
  }

  /** Subscribe to live shade-attribution updates (fires whenever sun time/date or site-shadow setting changes). */
  onShadeReportsChanged(fn: (reports: SpaceShadeReport[]) => void): () => void {
    this.shadeListeners.add(fn);
    return () => this.shadeListeners.delete(fn);
  }

  invalidateShadeCache(): void {
    this.shadeCache = null;
  }

  refreshShadeCards(): void {
    this.emitShadeUpdate();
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
    const reports = this.getShadeReports(date);
    this.renderShadeCards(reports);
    this.shadeListeners.forEach((fn) => fn(reports));
  }

  private renderShadeCards(reports: SpaceShadeReport[]): void {
    const sun = this.ctx.engine.get<SunLayer>('sun');
    const utcOffset = this.ctx.config.site.utcOffsetHours;
    const nowLabel = fmtIST(sun?.date ?? new Date(), utcOffset);

    this.shadeSlot.innerHTML = reports
      .map((r) => {
        const liveClass = r.live.sunlit ? 'shade-live is-lit' : 'shade-live is-shaded';
        const liveText = r.live.sunlit
          ? `At ${nowLabel}: in direct sun`
          : `At ${nowLabel}: shaded by <b>${escHtml(r.live.blockerLabel)}</b>`;
        const ivText = formatSunIntervals(r.intervals, utcOffset);
        const lossHtml =
          r.siteLossMinutes > 0
            ? `<div class="shade-loss">${r.siteBlockers
                .slice(0, 2)
                .map((b) => `<b>${escHtml(b.label)}</b> costs ${b.minutesLost} min`)
                .join(' · ')} (${formatSunIntervals(r.intervalsWithoutSite, utcOffset)} without site)</div>`
            : `<div class="shade-clear">Unobstructed by surrounding buildings on this date</div>`;
        return (
          `<div class="shade-card">` +
          `<div class="shade-card-head"><span class="shade-name">${escHtml(r.name)}</span><span class="shade-hrs">${r.sunHours.toFixed(1)} h</span></div>` +
          `<div class="shade-window">${ivText}</div>` +
          `<div class="${liveClass}">${liveText}</div>` +
          lossHtml +
          `</div>`
        );
      })
      .join('');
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
    this.sampleIndexGrid = buildSampleIndexGrid(this.samples, this.grid);
    const siteBoxCount = useSite ? world.siteOccluders.length : 0;
    this.lastTableMeta = { dateStr: sun.dateStr, ms, siteBoxCount };
    this.settings.visible = true;
    this.visibleToggleCtrl?.setValue(true);
    this.paint(res);
    if (this.legendProbeEl) this.legendProbeEl.textContent = DEFAULT_PROBE_HINT;
    this.syncLegendVisibility(sun.dateStr);
    this.table(res, sun.dateStr, ms, siteBoxCount);
  }

  private paint(res: SunHoursResult): void {
    const { x0, z0, nx, nz, cell } = this.grid;
    const px = new Uint8Array(nx * nz * 4);
    this.samples.forEach((s, k) => {
      const i = Math.floor((s.x - x0) / cell),
        j = Math.floor((s.z - z0) / cell);
      px.set(heatmapColorRgba(res.hours[k], this.settings.maxHours), (j * nx + i) * 4);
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
    this.ctx.engine.invalidate();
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
    const units = this.ctx.units;
    const gridLabel = units === 'imperial' ? formatClearanceDistance(this.grid.cell, 'imperial') : `${this.grid.cell} m`;
    const tr = rows
      .filter((x) => x.max > 0)
      .sort((a, b) => b.avg - a.avg)
      .map(
        (x) =>
          `<tr><td>${escHtml(x.r.name)}</td><td>${x.max.toFixed(1)} h</td><td>${formatArea(x.litArea, units)}</td>` +
          `<td>${fmtIST(new Date(x.first - half), utcOffset)}–${fmtIST(new Date(x.last + half), utcOffset)}</td></tr>`,
      )
      .join('');
    const none = rows.filter((x) => x.max === 0).map((x) => x.r.name);
    const siteDesc = config.siteOccludersNote ?? 'surrounding site buildings';
    this.resultsSlot.innerHTML =
      `<div class="sun-results-card">` +
      `<div class="panel-title">Floor direct sun (${escHtml(dateStr)}) <button id="sunhours-close" type="button" title="Hide results">✕</button></div>` +
      `<div class="table-wrap"><table><thead><tr><th>Space</th><th>Max</th><th>Lit</th><th>Window</th></tr></thead><tbody>${tr}</tbody></table></div>` +
      (none.length ? `<div class="muted">No direct floor sun: ${escHtml(none.join(', '))}</div>` : '') +
      `<div class="muted">${gridLabel} grid · ${res.stepMinutes}-min steps · ${this.samples.length} pts (${ms.toFixed(0)} ms). ` +
      (siteBoxCount > 0 ? `Includes ${escHtml(siteDesc)}.` : `Site/neighbour shadows excluded.`) +
      `</div></div>`;
    document.getElementById('sunhours-close')?.addEventListener('click', () => {
      this.resultsSlot.innerHTML = '';
      this.lastTableMeta = null;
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
      const alpha = Math.min(0.42, (h / 8) * 0.42 + 0.08);
      return ` style="background:rgba(24,78,84,${alpha.toFixed(2)})"`;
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
    const gridLabel = this.ctx.units === 'imperial' ? formatClearanceDistance(cell, 'imperial') : `${cell} m`;
    this.resultsSlot.innerHTML =
      `<div class="sun-results-card">` +
      `<div class="panel-title">12-Month Direct Sun (${year}, 21st) <button id="sunhours-close" type="button" title="Hide results">✕</button></div>` +
      `<div class="table-wrap"><table><thead><tr><th>Space</th>${months.map((m) => `<th>${m}</th>`).join('')}<th>Avg</th></tr></thead><tbody>${tr}</tbody></table></div>` +
      `<div class="muted">Max h/day (${gridLabel} grid, 20-min steps, ${ms.toFixed(0)} ms). ` +
      (useSite ? `Includes ${escHtml(siteDesc)}.` : `Site/neighbour shadows excluded.`) +
      `</div></div>`;
    document.getElementById('sunhours-close')?.addEventListener('click', () => {
      this.resultsSlot.innerHTML = '';
    });
  }
}
