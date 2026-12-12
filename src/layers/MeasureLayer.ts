import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';
import type { ControlHandle } from '../ui/InspectorUI';
import { formatMeasureDistance, formatMeasureReadout, type UnitSystem } from '../ui/units';

interface MeasuredSegment {
  distanceM: number;
  dxM: number;
  dyM: number;
  dzM: number;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
}

/**
 * Tape measure: press M (or use the panel) and click two points on any surface.
 * In walk mode the crosshair (screen centre) is used; in orbit mode the mouse position.
 */
export class MeasureLayer implements Layer {
  readonly id = 'measure';
  active = false;
  private ctx!: LayerContext;
  private pts: THREE.Vector3[] = [];
  private segments: MeasuredSegment[] = [];
  private group = new THREE.Group();
  private ray = new THREE.Raycaster();
  private readout!: HTMLElement;
  private readoutText!: HTMLElement;
  private downPtr: { id: number; x: number; y: number } | null = null;
  private activeCtrl: ControlHandle<boolean> | null = null;

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    ctx.scene.add(this.group);
    this.readout = document.getElementById('measure-readout')!;
    this.readout.innerHTML =
      `<span class="measure-text"></span>` +
      `<span class="measure-actions">` +
      `<button type="button" data-measure-clear>Clear</button>` +
      `<button type="button" data-measure-done>Done</button>` +
      `</span>`;
    this.readoutText = this.readout.querySelector('.measure-text')!;
    this.readout.querySelector('[data-measure-clear]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.clear();
    });
    this.readout.querySelector('[data-measure-done]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.active = false;
      this.reset();
    });

    this.activeCtrl = ctx.ui.addToggle('layers-tools', {
      label: 'Tape measure (M)',
      hint: 'Click two points on any surface',
      value: this.active,
      onChange: (v) => {
        this.active = v;
        this.reset();
      },
    });
    ctx.ui.addButton('layers-tools', {
      label: 'Clear measurements',
      variant: 'subtle',
      onClick: () => this.clear(),
    });
    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyM') {
        this.active = !this.active;
        this.reset();
      }
    });

    ctx.bus.on('units:changed', ({ units }) => this.refreshUnits(units));

    const dom = ctx.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      if (e.pointerType !== 'touch' && e.button !== 0) return;
      // In pointer lock, pointerup fires identically at centre; record immediately
      if (document.pointerLockElement === dom) {
        this.pickAt(e);
        return;
      }
      if (this.downPtr === null) {
        this.downPtr = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    });
    dom.addEventListener('pointerup', (e) => {
      if (!this.downPtr || e.pointerId !== this.downPtr.id) return;
      const moved = Math.hypot(e.clientX - this.downPtr.x, e.clientY - this.downPtr.y);
      this.downPtr = null;
      // Ignore drags (camera look / orbit rotate) so measuring never fires accidentally on touch
      if (!this.active || moved > 8) return;
      this.pickAt(e);
    });
    dom.addEventListener('pointercancel', (e) => {
      if (this.downPtr && e.pointerId === this.downPtr.id) this.downPtr = null;
    });
  }

  private reset(): void {
    this.pts = [];
    this.downPtr = null;
    this.activeCtrl?.setValue(this.active);
    this.readout.classList.toggle('hidden', !this.active);
    document.body.classList.toggle('measuring', this.active);
    this.ctx.bus.emit('interaction:suppressPointerLock', { source: 'measure', suppressed: this.active });
    if (this.active) {
      const last = this.segments[this.segments.length - 1];
      this.readoutText.textContent = last
        ? formatMeasureReadout(last.distanceM, last.dxM, last.dyM, last.dzM, this.ctx.units)
        : 'Tape measure: tap/click the first point';
    }
  }

  private clear(): void {
    this.group.clear();
    for (const seg of this.segments) seg.tex.dispose();
    this.segments = [];
    this.reset();
  }

  private refreshUnits(units: UnitSystem): void {
    for (const seg of this.segments) {
      this.paintSpriteCanvas(seg.canvas, seg.tex, formatMeasureDistance(seg.distanceM, units));
    }
    if (this.active && this.pts.length === 0 && this.segments.length > 0) {
      const last = this.segments[this.segments.length - 1];
      this.readoutText.textContent = formatMeasureReadout(last.distanceM, last.dxM, last.dyM, last.dzM, units);
    }
  }

  private isObjectChainVisible(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  private pickAt(e: PointerEvent): void {
    const el = this.ctx.renderer.domElement;
    const locked = document.pointerLockElement === el;
    const rect = el.getBoundingClientRect();
    const ndc = locked
      ? new THREE.Vector2(0, 0)
      : new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.ctx.camera);
    const hit = this.ray.intersectObjects(
      this.ctx.world.pickable.filter((o) => this.isObjectChainVisible(o)),
      false,
    )[0];
    if (!hit) return;
    const p = hit.point.clone();
    this.pts.push(p);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.025), new THREE.MeshBasicMaterial({ color: 0xff2266, depthTest: false }));
    dot.position.copy(p);
    dot.renderOrder = 10;
    this.group.add(dot);
    if (this.pts.length === 2) {
      const [a, b] = this.pts;
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([a, b]),
        new THREE.LineBasicMaterial({ color: 0xff2266, depthTest: false }),
      );
      line.renderOrder = 10;
      this.group.add(line);
      const d = a.distanceTo(b);
      const dx = Math.abs(b.x - a.x),
        dy = Math.abs(b.y - a.y),
        dz = Math.abs(b.z - a.z);
      const { sprite, canvas, tex } = this.createLabelSprite(
        formatMeasureDistance(d, this.ctx.units),
        a.clone().add(b).multiplyScalar(0.5),
      );
      this.segments.push({ distanceM: d, dxM: dx, dyM: dy, dzM: dz, canvas, tex });
      this.group.add(sprite);
      this.readoutText.textContent = formatMeasureReadout(d, dx, dy, dz, this.ctx.units);
      this.pts = [];
    } else {
      this.readoutText.textContent = 'Tape measure: tap/click the second point';
    }
  }

  private paintSpriteCanvas(c: HTMLCanvasElement, tex: THREE.CanvasTexture, text: string): void {
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(255,34,102,0.92)';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff';
    g.font = '600 34px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(text, c.width / 2, 44, c.width - 16);
    tex.needsUpdate = true;
  }

  private createLabelSprite(
    text: string,
    at: THREE.Vector3,
  ): { sprite: THREE.Sprite; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } {
    const c = document.createElement('canvas');
    c.width = 288;
    c.height = 64;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.paintSpriteCanvas(c, tex, text);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    s.scale.set(0.56, 0.125, 1);
    s.position.copy(at);
    s.renderOrder = 11;
    return { sprite: s, canvas: c, tex };
  }
}
