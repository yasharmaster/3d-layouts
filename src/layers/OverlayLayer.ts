import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';

/**
 * The original floor-plan drawing (privacy-cropped, public/layouts/<id>/plan.png) laid on the floor,
 * aligned to the unit's plan coordinate frame so any mismatch between the 3D model and the drawing is visible.
 */
export class OverlayLayer implements Layer {
  readonly id = 'overlay';
  private mesh: THREE.Mesh | null = null;

  async init(ctx: LayerContext): Promise<void> {
    const ov = ctx.config.overlay;
    if (!ov) return;

    let x0: number, x1: number, z0: number, z1: number;
    if (ov.planBoundsM) {
      ({ x0, x1, z0, z1 } = ov.planBoundsM);
    } else if (ov.cropPt) {
      const { scaleMetresPerPoint: k, originPdfPoints: [ox, oy] } = ctx.data.source;
      x0 = (ov.cropPt.x0 - ox) * k;
      x1 = (ov.cropPt.x1 - ox) * k;
      z0 = (oy - ov.cropPt.y1) * k;
      z1 = (oy - ov.cropPt.y0) * k;
    } else {
      return;
    }

    const tex = await new THREE.TextureLoader().loadAsync(ctx.layoutUrl(ov.image).href);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.75, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2), mat);
    this.mesh.position.set((x0 + x1) / 2, 0.012, (z0 + z1) / 2);
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this.mesh.name = 'plan-overlay';
    ctx.scene.add(this.mesh);

    let opacityCtrl: ReturnType<typeof ctx.ui.addSlider> | null = null;
    ctx.ui.addToggle('layers-toggles', {
      label: 'CAD drawing overlay',
      value: false,
      onChange: (v) => {
        if (this.mesh) this.mesh.visible = v;
        opacityCtrl?.setVisible(v);
      },
    });
    opacityCtrl = ctx.ui.addSlider('layers-toggles', {
      label: 'Drawing overlay opacity',
      min: 0.1,
      max: 1,
      step: 0.05,
      value: mat.opacity,
      format: (v) => `${Math.round(v * 100)}%`,
      onChange: (v) => {
        mat.opacity = v;
      },
    });
    opacityCtrl.setVisible(false);
  }
}
