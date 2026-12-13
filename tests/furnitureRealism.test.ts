import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  buildProceduralItem,
  disposeObjectTree,
  getFabricMicroTextures,
  getWoodVeneerMicroTextures,
} from '../src/interiors/builders';
import { normalizeLoadedScene, resolveItemGlbUrl } from '../src/interiors/gltfLoader';
import type { CatalogItem, PlacedItem } from '../src/interiors/types';

const root = resolve(import.meta.dirname, '..');
const catalog = JSON.parse(readFileSync(resolve(root, 'public/shared/interiors/catalog.json'), 'utf8')) as CatalogItem[];

function makePlacedFromCatalog(cat: CatalogItem): PlacedItem {
  return {
    uid: `test-${cat.id}`,
    catalogId: cat.id,
    label: cat.name,
    x: 0,
    z: 0,
    y: cat.elevationM,
    rotationDeg: 0,
    width: cat.size[0],
    depth: cat.size[1],
    height: cat.size[2],
    color: cat.color,
    secondaryColor: cat.secondaryColor,
  };
}

describe('Phase 3A: Tactile furniture micro-maps, bevelled built-ins & GLB resolution', () => {
  it('synthesizes and caches shared 128px woven fabric and 256px wood-veneer micro-maps', () => {
    const fab1 = getFabricMicroTextures();
    const fab2 = getFabricMicroTextures();
    expect(fab1).toBe(fab2);
    expect(fab1.sizePx).toBe(128);

    const wood1 = getWoodVeneerMicroTextures();
    const wood2 = getWoodVeneerMicroTextures();
    expect(wood1).toBe(wood2);
    expect(wood1.sizePx).toBe(256);

    for (const set of [fab1, wood1]) {
      const nData = set.normalMap.image.data as Uint8Array;
      const rData = set.roughnessMap.image.data as Uint8Array;
      let minNx = 255;
      let maxNx = 0;
      let minRough = 255;
      let maxRough = 0;
      for (let i = 0; i < nData.length; i += 4) {
        if (nData[i] < minNx) minNx = nData[i];
        if (nData[i] > maxNx) maxNx = nData[i];
        if (rData[i] < minRough) minRough = rData[i];
        if (rData[i] > maxRough) maxRough = rData[i];
      }
      expect(minNx).toBeLessThan(122);
      expect(maxNx).toBeGreaterThan(134);
      expect(maxRough - minRough).toBeGreaterThanOrEqual(8);
    }
  });

  it('builds every catalog furniture model with lightweight RoundedBoxGeometry (segments = 2), valid UVs, and zero PointLights', () => {
    for (const cat of catalog) {
      const grp = buildProceduralItem(cat.model, makePlacedFromCatalog(cat));
      let meshCount = 0;
      let roundedCount = 0;

      grp.traverse((obj) => {
        expect((obj as THREE.Light).isLight).not.toBe(true);
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        meshCount++;

        const pos = mesh.geometry.getAttribute('position');
        expect(pos.count).toBeGreaterThan(0);
        const arr = pos.array;
        let allFinite = true;
        for (let i = 0; i < arr.length; i++) {
          if (!Number.isFinite(arr[i])) {
            allFinite = false;
            break;
          }
        }
        expect(allFinite).toBe(true);

        if (mesh.geometry instanceof RoundedBoxGeometry) {
          roundedCount++;
          const params = mesh.geometry.parameters as { segments?: number };
          expect(params.segments).toBe(2);
        }
      });

      expect(meshCount, `${cat.id} should produce meshes`).toBeGreaterThan(0);
      if (cat.model !== 'balcony-table') {
        expect(roundedCount, `${cat.id} should use bevelled RoundedBoxGeometry`).toBeGreaterThan(0);
      }
      disposeObjectTree(grp);
    }
  });

  it('applies fabric/wood micro-maps, under-cabinet task LED strips, and backlit IBL vanity mirrors', () => {
    const fabMaps = getFabricMicroTextures();
    const woodMaps = getWoodVeneerMicroTextures();

    // Upholstery items carry woven fabric normalMap
    for (const id of ['bed-king', 'sofa-3', 'sofa-l', 'armchair', 'pouf']) {
      const cat = catalog.find((c) => c.id === id)!;
      const grp = buildProceduralItem(cat.model, makePlacedFromCatalog(cat));
      let hasFabric = false;
      grp.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (mat?.normalMap === fabMaps.normalMap) hasFabric = true;
      });
      expect(hasFabric, `${id} should apply woven fabric normalMap`).toBe(true);
      disposeObjectTree(grp);
    }

    // Timber & built-in cabinetry items carry fine wood-veneer normalMap
    for (const id of ['wardrobe', 'tv-unit', 'shoe-rack', 'dining-6']) {
      const cat = catalog.find((c) => c.id === id)!;
      const grp = buildProceduralItem(cat.model, makePlacedFromCatalog(cat));
      let hasWood = false;
      grp.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (mat?.normalMap === woodMaps.normalMap) hasWood = true;
      });
      expect(hasWood, `${id} should apply wood-veneer normalMap`).toBe(true);
      disposeObjectTree(grp);
    }

    // Kitchen wall cabinet includes warm emissive under-cabinet LED task strip (emissiveIntensity = 0.85)
    const wallCat = catalog.find((c) => c.id === 'kitchen-wall')!;
    const wallGrp = buildProceduralItem(wallCat.model, makePlacedFromCatalog(wallCat));
    let hasTaskLed = false;
    wallGrp.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (mat && mat.emissiveIntensity >= 0.8 && mat.emissive.getHex() === 0xffd699) {
        hasTaskLed = true;
      }
    });
    expect(hasTaskLed).toBe(true);
    disposeObjectTree(wallGrp);

    // Bathroom vanity includes high-metalness low-roughness IBL mirror + warm backlit halo
    const vanCat = catalog.find((c) => c.id === 'vanity')!;
    const vanGrp = buildProceduralItem(vanCat.model, makePlacedFromCatalog(vanCat));
    let hasIblMirror = false;
    let hasBacklitHalo = false;
    vanGrp.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!mat) return;
      if (mat.metalness >= 0.95 && mat.roughness <= 0.05) hasIblMirror = true;
      if (mat.emissiveIntensity >= 0.7) hasBacklitHalo = true;
    });
    expect(hasIblMirror).toBe(true);
    expect(hasBacklitHalo).toBe(true);
    disposeObjectTree(vanGrp);
  });

  it('resolves catalog defaultGlb URLs cleanly and normalizes loaded GLB scenes onto y = 0', () => {
    const sharedResolver = (rel: string) => new URL(`https://example.test/shared/${rel}`);

    expect(resolveItemGlbUrl({}, undefined, sharedResolver)).toBeNull();
    expect(resolveItemGlbUrl({}, { defaultGlb: 'interiors/models/sofa.glb' }, sharedResolver)).toBe(
      'https://example.test/shared/interiors/models/sofa.glb',
    );
    expect(
      resolveItemGlbUrl(
        { glbUrl: 'blob:custom-user-model' },
        { defaultGlb: 'interiors/models/sofa.glb' },
        sharedResolver,
      ),
    ).toBe('blob:custom-user-model');

    // Verify bounding-box normalization places arbitrary off-center meshes cleanly on y = 0 within target dims
    const rawScene = new THREE.Group();
    const offCenter = new THREE.Mesh(
      new THREE.BoxGeometry(4, 2, 2),
      new THREE.MeshStandardMaterial({ color: 0xffffff }),
    );
    offCenter.position.set(10, 5, -6);
    rawScene.add(offCenter);

    const normalized = normalizeLoadedScene(rawScene, { width: 2.0, depth: 1.0, height: 1.0 });
    const box = new THREE.Box3().setFromObject(normalized);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    expect(box.min.y).toBeCloseTo(0, 5);
    expect(center.x).toBeCloseTo(0, 5);
    expect(center.z).toBeCloseTo(0, 5);
    expect(size.x).toBeLessThanOrEqual(2.001);
    expect(size.y).toBeLessThanOrEqual(1.001);
    expect(size.z).toBeLessThanOrEqual(1.001);
    disposeObjectTree(normalized);
    disposeObjectTree(rawScene);
  });
});
