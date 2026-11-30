import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';

/** Room names and drawing dimensions painted on the floor (toggleable). */
export class LabelsLayer implements Layer {
  readonly id = 'labels';
  readonly group = new THREE.Group();

  init(ctx: LayerContext): void {
    for (const r of ctx.data.rooms) {
      const w = r.x1 - r.x0,
        d = r.z1 - r.z0;
      const size = Math.min(w, d, 2.2) * 0.8;
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 256;
      const g = canvas.getContext('2d')!;
      g.fillStyle = 'rgba(0,0,0,0)';
      g.fillRect(0, 0, 512, 256);
      g.textAlign = 'center';
      g.fillStyle = 'rgba(40,40,40,0.85)';
      g.font = '600 54px system-ui, sans-serif';
      g.fillText(r.name.toUpperCase(), 256, 110, 500);
      g.font = '400 46px system-ui, sans-serif';
      g.fillText(`${r.nominal[0].toFixed(2)} × ${r.nominal[1].toFixed(2)} m`, 256, 180, 500);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size / 2).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
      );
      mesh.position.set((r.x0 + r.x1) / 2, (r.floorOffsetM ?? 0) + 0.004, (r.z0 + r.z1) / 2);
      mesh.renderOrder = 1;
      this.group.add(mesh);
    }
    ctx.scene.add(this.group);
    ctx.ui.addToggle('layers-toggles', {
      label: 'Room labels on floor',
      value: this.group.visible,
      onChange: (v) => {
        this.group.visible = v;
      },
    });
  }
}
