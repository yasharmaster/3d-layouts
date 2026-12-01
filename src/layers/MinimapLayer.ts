import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';
import { pointInPolygon, resolveCircle } from '../geometry/collision';
import {
  canvasToPlan,
  computeMinimapTransform,
  planToCanvas,
  rectToCanvas,
  type MinimapTransform,
} from '../ui/minimapMath';
import { isMobileViewport } from '../ui/device';
import { PLAN_PALETTE, roomFillColor } from '../ui/planPalette';
import type { ControlHandle } from '../ui/InspectorUI';

/**
 * Live 2D corner minimap showing CAD walls, rooms, OTS cutouts, stairs, live "you are here" dot + FOV cone,
 * and click/tap-to-teleport anywhere inside the layout.
 */
export class MinimapLayer implements Layer {
  readonly id = 'minimap';
  visible = true;
  private ctx!: LayerContext;
  private wrap!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private g!: CanvasRenderingContext2D;
  private staticCanvas!: HTMLCanvasElement;
  private tf!: MinimapTransform;
  private mode: 'walk' | 'orbit' = 'orbit';
  private dirVec = new THREE.Vector3();
  private toggleCtrl: ControlHandle<boolean> | null = null;

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    this.wrap = document.getElementById('minimap')!;
    this.canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.g = this.canvas.getContext('2d')!;
    this.staticCanvas = document.createElement('canvas');

    // Start hidden on narrow/short mobile screens to preserve viewport space; easily toggled via panel or N key
    this.visible = !isMobileViewport();
    this.wrap.classList.toggle('hidden', !this.visible);
    document.body.classList.toggle('minimap-open', this.visible);

    this.renderStaticPlan();

    ctx.bus.on('view:mode', ({ mode }) => {
      this.mode = mode;
    });

    // Click / tap anywhere on the minimap to teleport cleanly inside the layout
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' && e.button !== 0) return;
      e.stopPropagation();
      const rect = this.canvas.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * this.tf.width;
      const py = ((e.clientY - rect.top) / rect.height) * this.tf.height;
      const [rawX, rawZ] = canvasToPlan(px, py, this.tf);
      if (!pointInPolygon(rawX, rawZ, this.ctx.data.outline)) return;
      const [x, z] = resolveCircle(rawX, rawZ, this.ctx.config.building.playerRadiusM, this.ctx.world.colliders);
      if (!pointInPolygon(x, z, this.ctx.data.outline)) return;
      this.ctx.camera.getWorldDirection(this.dirVec);
      const headingDeg = THREE.MathUtils.radToDeg(Math.atan2(this.dirVec.x, -this.dirVec.z));
      this.ctx.bus.emit('walk:teleport', { x, z, headingDeg });
    });

    document.getElementById('minimap-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setVisible(false);
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyN') this.setVisible(!this.visible);
    });

    this.toggleCtrl = ctx.ui.addToggle('layers-toggles', {
      label: '2D floor minimap (N)',
      value: this.visible,
      onChange: (v) => this.setVisible(v),
    });
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.wrap.classList.toggle('hidden', !v);
    document.body.classList.toggle('minimap-open', v);
    this.toggleCtrl?.setValue(v);
  }

  private renderStaticPlan(): void {
    const cssW = 148;
    const cssH = 216;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.staticCanvas.width = this.canvas.width;
    this.staticCanvas.height = this.canvas.height;
    this.tf = computeMinimapTransform(this.ctx.data.outline, cssW, cssH, 10);

    const g = this.staticCanvas.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, cssW, cssH);

    const { data, config } = this.ctx;
    const shortLabels = config.minimapShortLabels ?? {};

    // 0. Paper background + outline footprint
    g.fillStyle = PLAN_PALETTE.paperBg;
    g.fillRect(0, 0, cssW, cssH);
    if (data.outline.length >= 3) {
      g.beginPath();
      data.outline.forEach(([ox, oz], idx) => {
        const [px, py] = planToCanvas(ox, oz, this.tf);
        if (idx === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      });
      g.closePath();
      g.fillStyle = PLAN_PALETTE.baseFill;
      g.fill();
    }

    // 1. Rooms tinted with shared architectural pastels
    for (const r of data.rooms) {
      const b = rectToCanvas(r, this.tf);
      g.fillStyle = roomFillColor(r);
      g.fillRect(b.x, b.y, b.w, b.h);
      g.strokeStyle = r.type === 'balcony' ? PLAN_PALETTE.balconyBorder : PLAN_PALETTE.roomBorder;
      g.lineWidth = 0.6;
      g.strokeRect(b.x, b.y, b.w, b.h);
    }

    // 2. Optional stairs hatch
    if (data.stairs?.length) {
      g.strokeStyle = PLAN_PALETTE.stairStroke;
      g.lineWidth = 0.8;
      for (const fl of data.stairs) {
        const b = rectToCanvas(fl, this.tf);
        g.strokeRect(b.x, b.y, b.w, b.h);
        if (fl.steps > 1) {
          const alongX = fl.direction === '+x' || fl.direction === '-x';
          for (let i = 1; i < fl.steps; i++) {
            const t = i / fl.steps;
            g.beginPath();
            if (alongX) {
              g.moveTo(b.x + b.w * t, b.y);
              g.lineTo(b.x + b.w * t, b.y + b.h);
            } else {
              g.moveTo(b.x, b.y + b.h * t);
              g.lineTo(b.x + b.w, b.y + b.h * t);
            }
            g.stroke();
          }
        }
      }
    }

    // 3. Optional OTS roof-slab cutouts (dashed sky blue)
    if (data.roofCutouts?.length) {
      g.save();
      g.fillStyle = PLAN_PALETTE.otsFill;
      g.setLineDash([3, 2]);
      g.strokeStyle = PLAN_PALETTE.otsStroke;
      g.lineWidth = 1;
      for (const cut of data.roofCutouts) {
        const b = rectToCanvas(cut, this.tf);
        g.fillRect(b.x, b.y, b.w, b.h);
        g.strokeRect(b.x, b.y, b.w, b.h);
      }
      g.restore();
    }

    // 4. Non-walkable shafts
    g.fillStyle = PLAN_PALETTE.shaftFill;
    for (const s of data.shafts) {
      const b = rectToCanvas(s, this.tf);
      g.fillRect(b.x, b.y, b.w, b.h);
    }

    // 5. Balcony railings
    g.fillStyle = PLAN_PALETTE.railingFill;
    for (const rl of data.rails) {
      if ((rl.y0 ?? 0) > 1.5) continue; // skip terrace parapet on floor minimap
      const b = rectToCanvas(rl, this.tf);
      g.fillRect(b.x, b.y, Math.max(1.5, b.w), Math.max(1.5, b.h));
    }

    // 6. Walls
    g.fillStyle = PLAN_PALETTE.wallFill;
    for (const w of data.walls) {
      const b = rectToCanvas(w, this.tf);
      g.fillRect(b.x, b.y, Math.max(1.5, b.w), Math.max(1.5, b.h));
    }

    // 7. Openings (windows/sliders in blue, doors in warm wood)
    for (const o of data.openings) {
      const b = rectToCanvas(o, this.tf);
      if (o.kind === 'window' || o.kind === 'sliding-door') {
        g.fillStyle = PLAN_PALETTE.windowFill;
      } else if (o.kind === 'door') {
        g.fillStyle = PLAN_PALETTE.doorFill;
      } else {
        continue;
      }
      g.fillRect(b.x, b.y, Math.max(1.5, b.w), Math.max(1.5, b.h));
    }

    // 8. Short room tags
    g.fillStyle = PLAN_PALETTE.labelInk;
    g.font = '600 8px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const r of data.rooms) {
      const short = shortLabels[r.id] ?? (r.id.length <= 5 ? r.id : undefined);
      if (!short) continue;
      const [cx, cy] = planToCanvas((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, this.tf);
      g.fillText(short, cx, cy);
    }

    // 9. Tiny North indicator
    g.save();
    g.translate(16, 16);
    g.rotate(-THREE.MathUtils.degToRad(this.ctx.planUpAzimuth));
    g.fillStyle = PLAN_PALETTE.northInk;
    g.beginPath();
    g.moveTo(0, -7);
    g.lineTo(3.5, 2);
    g.lineTo(-3.5, 2);
    g.closePath();
    g.fill();
    g.font = '700 7px system-ui, sans-serif';
    g.fillText('N', 0, 8);
    g.restore();
  }

  update(): void {
    if (!this.visible) return;
    const dpr = this.canvas.width / this.tf.width;
    const g = this.g;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.staticCanvas, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cam = this.ctx.camera;
    if (this.mode === 'walk') {
      const [px, py] = planToCanvas(cam.position.x, cam.position.z, this.tf);
      cam.getWorldDirection(this.dirVec);
      const angle = Math.atan2(this.dirVec.z, this.dirVec.x); // canvas +X = +x, +Y = +z
      const halfFov = THREE.MathUtils.degToRad(34);
      const reach = 2.6 * this.tf.scale;

      // Translucent petrol-teal viewing cone
      const grad = g.createRadialGradient(px, py, 2, px, py, reach);
      grad.addColorStop(0, `rgba(${PLAN_PALETTE.accentTealRgb}, 0.42)`);
      grad.addColorStop(1, `rgba(${PLAN_PALETTE.accentTealRgb}, 0.03)`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(px, py);
      g.arc(px, py, reach, angle - halfFov, angle + halfFov);
      g.closePath();
      g.fill();

      // Player position dot
      g.fillStyle = PLAN_PALETTE.accentTeal;
      g.beginPath();
      g.arc(px, py, 4.2, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.6;
      g.stroke();
    } else {
      // Orbit mode: draw subtle centre target marker
      const [cx, cy] = planToCanvas(this.ctx.planCenter[0], this.ctx.planCenter[1], this.tf);
      g.strokeStyle = PLAN_PALETTE.orbitMarker;
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(cx, cy, 5, 0, Math.PI * 2);
      g.stroke();
    }
  }
}
