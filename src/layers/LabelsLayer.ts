import * as THREE from 'three';
import type { Layer, LayerContext } from '../core/Layer';
import type { Room } from '../core/types';
import { formatRoomDims, type UnitSystem } from '../ui/units';

interface RoomLabelEntry {
  room: Room;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
}

/** Room names and drawing dimensions painted on the floor (toggleable, live-updating on Imperial/Metric switch). */
export class LabelsLayer implements Layer {
  readonly id = 'labels';
  readonly group = new THREE.Group();
  private entries: RoomLabelEntry[] = [];

  init(ctx: LayerContext): void {
    for (const r of ctx.data.rooms) {
      const w = r.x1 - r.x0,
        d = r.z1 - r.z0;
      const size = Math.min(w, d, 2.2) * 0.8;
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 256;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const entry: RoomLabelEntry = { room: r, canvas, tex };
      this.paintEntry(entry, ctx.units);
      this.entries.push(entry);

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
    ctx.bus.on('units:changed', ({ units }) => {
      for (const entry of this.entries) {
        this.paintEntry(entry, units);
      }
    });
  }

  private paintEntry(entry: RoomLabelEntry, units: UnitSystem): void {
    const { room, canvas, tex } = entry;
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, 512, 256);
    g.textAlign = 'center';
    g.fillStyle = 'rgba(40,40,40,0.85)';
    g.font = '600 54px system-ui, sans-serif';
    g.fillText(room.name.toUpperCase(), 256, 110, 500);
    g.font = '400 46px system-ui, sans-serif';
    g.fillText(formatRoomDims(room.nominal[0], room.nominal[1], units), 256, 180, 500);
    tex.needsUpdate = true;
  }
}
