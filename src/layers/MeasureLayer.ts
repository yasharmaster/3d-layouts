import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';

/**
 * Tape measure: press M (or use the panel) and click two points on any surface.
 * In walk mode the crosshair (screen centre) is used; in orbit mode the mouse position.
 */
export class MeasureLayer implements Layer {
  readonly id = 'measure';
  active = false;
  private ctx!: LayerContext;
  private pts: THREE.Vector3[] = [];
  private group = new THREE.Group();
  private ray = new THREE.Raycaster();
  private readout!: HTMLElement;

  init(ctx: LayerContext): void {
    this.ctx = ctx;
    ctx.scene.add(this.group);
    this.readout = document.getElementById('measure-readout')!;
    const f = ctx.engine.folder('Tools');
    f.add(this, 'active')
      .name('Tape measure (M)')
      .listen()
      .onChange(() => this.reset());
    f.add({ clear: () => this.clear() }, 'clear').name('Clear measurements');
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'KeyM') {
        this.active = !this.active;
        this.reset();
      }
    });
    ctx.renderer.domElement.addEventListener('pointerdown', (e) => this.onClick(e));
  }

  private reset(): void {
    this.pts = [];
    this.readout.classList.toggle('hidden', !this.active);
    document.body.classList.toggle('measuring', this.active);
    if (this.active) this.readout.textContent = 'Tape measure: click the first point';
  }

  private clear(): void {
    this.group.clear();
    this.reset();
  }

  private onClick(e: PointerEvent): void {
    if (!this.active || e.button !== 0) return;
    const el = this.ctx.renderer.domElement;
    const locked = document.pointerLockElement === el;
    const ndc = locked
      ? new THREE.Vector2(0, 0)
      : new THREE.Vector2((e.offsetX / el.clientWidth) * 2 - 1, -(e.offsetY / el.clientHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.ctx.camera);
    const hit = this.ray.intersectObjects(this.ctx.world.pickable.filter((o) => o.visible), false)[0];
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
      this.group.add(this.label(`${(d * 1000).toFixed(0)} mm`, a.clone().add(b).multiplyScalar(0.5)));
      this.readout.textContent = `Distance ${(d * 1000).toFixed(0)} mm  (Δx ${(dx * 1000).toFixed(0)}, Δz ${(dz * 1000).toFixed(0)}, height Δ ${(dy * 1000).toFixed(0)} mm) — click again for a new measurement`;
      this.pts = [];
    } else {
      this.readout.textContent = 'Tape measure: click the second point';
    }
  }

  private label(text: string, at: THREE.Vector3): THREE.Sprite {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(255,34,102,0.9)';
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#fff';
    g.font = '600 36px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(text, 128, 45);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    s.scale.set(0.5, 0.125, 1);
    s.position.copy(at);
    s.renderOrder = 11;
    return s;
  }
}
