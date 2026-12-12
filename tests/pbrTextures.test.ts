import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  PBR_WORLD_SCALE_M,
  applyWorldFloorUvs,
  getFloorPbrTextures,
  getPlasterPbrTextures,
  heightFieldToNormalRgba,
  synthesizeFloorPbrBuffers,
  type PbrFloorKind,
} from '../src/interiors/pbrTextures';

describe('Procedural 1024px PBR floor & plaster maps (Phase 2B)', () => {
  it('converts periodic heightfields into unit-length tangent-space normals with seamless wrap edges', () => {
    const size = 32;
    const h = new Float32Array(size * size);
    // Raised center ridge with flat outer plateau (0 at borders -> seamlessly periodic)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        h[y * size + x] = x >= 8 && x <= 24 ? 1.0 : 0.2;
      }
    }
    const norm = heightFieldToNormalRgba(h, size, size, 2.0);
    expect(norm.length).toBe(size * size * 4);

    // Flat interior pixel (x=16, y=16) points straight up: (0.5, 0.5, 1.0) -> ~(128, 128, 255)
    const flatIdx = (16 * size + 16) * 4;
    expect(Math.abs(norm[flatIdx] - 128)).toBeLessThanOrEqual(1);
    expect(Math.abs(norm[flatIdx + 1] - 128)).toBeLessThanOrEqual(1);
    expect(norm[flatIdx + 2]).toBeGreaterThanOrEqual(254);

    // Left rising step (x=8) tilts normal toward -X (R < 120), right falling step (x=24) tilts toward +X (R > 136)
    const riseIdx = (16 * size + 8) * 4;
    const fallIdx = (16 * size + 24) * 4;
    expect(norm[riseIdx]).toBeLessThan(120);
    expect(norm[fallIdx]).toBeGreaterThan(136);
  });

  it('synthesizes distinct specular roughness contrast & normal bevels across all 7 floor materials', () => {
    const kinds: PbrFloorKind[] = [
      'vitrified-ivory',
      'vitrified-grey',
      'oak-wood',
      'walnut-wood',
      'terrazzo',
      'antiskid-slate',
      'wood-deck',
    ];

    for (const kind of kinds) {
      const bufs = synthesizeFloorPbrBuffers(kind, 128);
      let minRough = 255;
      let maxRough = 0;
      let nonFlatNormals = 0;
      for (let i = 0; i < 128 * 128; i++) {
        const p = i * 4;
        const r = bufs.roughness[p + 1]; // Three.js roughnessMap reads G channel
        if (r < minRough) minRough = r;
        if (r > maxRough) maxRough = r;
        if (Math.abs(bufs.normal[p] - 128) > 3 || Math.abs(bufs.normal[p + 1] - 128) > 3) {
          nonFlatNormals++;
        }
      }
      // Every PBR material has real gloss/matte roughness range (e.g. polished tile/chip vs matte grout)
      expect(maxRough - minRough, `${kind} lacks roughness contrast`).toBeGreaterThan(35);
      // Every PBR material has non-trivial normal-map surface relief / joint bevels
      expect(nonFlatNormals, `${kind} lacks normal map relief`).toBeGreaterThan(250);
    }

    // Polished vitrified ivory tile face is significantly glossier than anti-skid bathroom slate
    const ivory = synthesizeFloorPbrBuffers('vitrified-ivory', 64);
    const slate = synthesizeFloorPbrBuffers('antiskid-slate', 64);
    const ivoryCenterRough = ivory.roughness[(16 * 64 + 16) * 4 + 1] / 255;
    const slateCenterRough = slate.roughness[(16 * 64 + 16) * 4 + 1] / 255;
    expect(ivoryCenterRough).toBeLessThan(0.36);
    expect(slateCenterRough).toBeGreaterThan(0.68);
  });

  it('caches 512px desktop / 256px mobile PBR DataTextures and aligns world-space UVs seamlessly across adjacent rooms', () => {
    const mobileSet = getFloorPbrTextures('terrazzo', true);
    expect(mobileSet.sizePx).toBe(256);
    const desktopSet = getFloorPbrTextures('terrazzo', false);
    expect(desktopSet.sizePx).toBe(512);
    expect(mobileSet.albedoMap.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(mobileSet.normalMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(mobileSet.roughnessMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(getFloorPbrTextures('terrazzo', true)).toBe(mobileSet);

    const plaster = getPlasterPbrTextures(true);
    expect(plaster.normalMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(plaster.normalScale).toBeGreaterThan(0.05);

    // Adjacent rooms sharing boundary x = 4.039 m must have identical UVs along the shared edge!
    const [sx, sz] = PBR_WORLD_SCALE_M['vitrified-ivory'];
    const leftGeo = applyWorldFloorUvs(
      new THREE.PlaneGeometry(2.0, 3.0).rotateX(-Math.PI / 2),
      4.039 - 1.0,
      7.0,
      sx,
      sz,
    );
    const rightGeo = applyWorldFloorUvs(
      new THREE.PlaneGeometry(1.5, 3.0).rotateX(-Math.PI / 2),
      4.039 + 0.75,
      7.0,
      sx,
      sz,
    );

    // Find top-right vertex of leftGeo (world x = 4.039, z = 5.5) vs top-left vertex of rightGeo (world x = 4.039, z = 5.5)
    const findUvAtWorld = (geo: THREE.BufferGeometry, cx: number, cz: number, targetX: number, targetZ: number) => {
      const pos = geo.getAttribute('position');
      const uv = geo.getAttribute('uv');
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(cx + pos.getX(i) - targetX) < 1e-5 && Math.abs(cz + pos.getZ(i) - targetZ) < 1e-5) {
          return [uv.getX(i), uv.getY(i)];
        }
      }
      return null;
    };

    const uvLeft = findUvAtWorld(leftGeo, 3.039, 7.0, 4.039, 5.5);
    const uvRight = findUvAtWorld(rightGeo, 4.789, 7.0, 4.039, 5.5);
    expect(uvLeft).not.toBeNull();
    expect(uvRight).not.toBeNull();
    expect(uvLeft![0]).toBeCloseTo(uvRight![0], 6);
    expect(uvLeft![1]).toBeCloseTo(uvRight![1], 6);
  });
});
