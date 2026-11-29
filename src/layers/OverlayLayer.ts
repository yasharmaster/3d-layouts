import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';

/**
 * The original drawing (signature-free crop, public/assets/plan-e1625.png) laid on the floor, exactly aligned,
 * so any mismatch between the model and the drawing is visible.
 *
 * The crop covers PDF points x ∈ [205, 515], y ∈ [75, 560] (rendered at 5 px/pt). Converted to plan metres with
 * the drawing's scale and origin from e1625.json → source.
 */
const CROP_PT = { x0: 205, x1: 515, y0: 75, y1: 560 };

export class OverlayLayer implements Layer {
  readonly id = 'overlay';
  private mesh!: THREE.Mesh;

  async init(ctx: LayerContext): Promise<void> {
    const { scaleMetresPerPoint: k, originPdfPoints: [ox, oy] } = ctx.data.source;
    const x0 = (CROP_PT.x0 - ox) * k,
      x1 = (CROP_PT.x1 - ox) * k;
    const z0 = (oy - CROP_PT.y1) * k,
      z1 = (oy - CROP_PT.y0) * k;
    const tex = await new THREE.TextureLoader().loadAsync(new URL('assets/plan-e1625.png', document.baseURI).href);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.75, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2), mat);
    this.mesh.position.set((x0 + x1) / 2, 0.012, (z0 + z1) / 2);
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this.mesh.name = 'plan-overlay';
    ctx.scene.add(this.mesh);

    const f = ctx.engine.folder('Layers');
    f.add(this.mesh, 'visible').name('Drawing overlay on floor');
    f.add(mat, 'opacity', 0.1, 1, 0.05).name('Overlay opacity');
  }
}
