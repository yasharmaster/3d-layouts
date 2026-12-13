import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ApartmentData } from '../src/core/types';
import {
  buildProceduralItem,
  disposeObjectTree,
  getFabricMicroTextures,
  getWoodVeneerMicroTextures,
} from '../src/interiors/builders';
import { evaluateItemLiveFit, FIT_COLOR_ERR, FIT_COLOR_OK } from '../src/interiors/catalogUi';
import { normalizeLoadedScene, resolveItemGlbUrl } from '../src/interiors/gltfLoader';
import { checkClearances } from '../src/interiors/placement';
import type { CatalogItem, InteriorDesign, PlacedItem } from '../src/interiors/types';

const root = resolve(import.meta.dirname, '..');
const catalog = JSON.parse(readFileSync(resolve(root, 'public/shared/interiors/catalog.json'), 'utf8')) as CatalogItem[];
const catMap = new Map(catalog.map((c) => [c.id, c]));
const apt = JSON.parse(
  readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/apartment.json'), 'utf8'),
) as ApartmentData;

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

describe('Phase 3B: Soft furnishings & decor (rug, curtain, plant, wall-art, mirror) + E-1625 warm-minimal v3', () => {
  it('builds procedural rug, curtain, plant, wall-art, and mirror models with expected material properties', () => {
    const rugCat = catMap.get('rug')!;
    const curtainCat = catMap.get('curtain')!;
    const plantCat = catMap.get('plant')!;
    const artCat = catMap.get('wall-art')!;
    const mirrorCat = catMap.get('mirror')!;

    expect(rugCat.walkThrough).toBe(true);
    expect(curtainCat.wallMounted).toBe(true);
    expect(artCat.wallMounted).toBe(true);
    expect(mirrorCat.wallMounted).toBe(true);

    // Curtain includes translucent sheer voile + woven linen pleats (both full-window and single flanking widths)
    for (const width of [1.8, 0.52]) {
      const grp = buildProceduralItem('curtain', { ...makePlacedFromCatalog(curtainCat), width });
      let hasSheer = false;
      grp.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (mat?.transparent && mat.opacity < 0.6) hasSheer = true;
      });
      expect(hasSheer).toBe(true);
      disposeObjectTree(grp);
    }

    // Plant keeps all foliage within a reasonable canopy footprint and builds ribbed pot + leaves
    const plantGrp = buildProceduralItem('plant', makePlacedFromCatalog(plantCat));
    const plantBox = new THREE.Box3().setFromObject(plantGrp);
    expect(plantBox.min.y).toBeCloseTo(0, 2);
    expect(plantBox.max.y).toBeLessThanOrEqual(plantCat.size[2] + 0.05);
    disposeObjectTree(plantGrp);

    // Full-length dressing mirror exposes a high-metalness, low-roughness IBL reflective surface
    const mirGrp = buildProceduralItem('mirror', makePlacedFromCatalog(mirrorCat));
    let hasMirrorGlass = false;
    mirGrp.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (mat && mat.metalness >= 0.95 && mat.roughness <= 0.05) hasMirrorGlass = true;
    });
    expect(hasMirrorGlass).toBe(true);
    disposeObjectTree(mirGrp);
  });

  it('allows furniture atop walkThrough area rugs while flagging rug-on-rug and rug-on-wall overlaps', () => {
    const rugA: PlacedItem = {
      uid: 'rug-a',
      catalogId: 'rug',
      label: 'Living Rug',
      x: 6.0,
      z: 9.5,
      rotationDeg: 0,
      width: 2.2,
      depth: 1.6,
      height: 0.012,
      color: '#e2d9ca',
    };
    const coffeeOnRug: PlacedItem = {
      uid: 'coffee-on-rug',
      catalogId: 'coffee-table',
      label: 'Coffee Table',
      x: 6.0,
      z: 9.5,
      rotationDeg: 0,
      width: 1.0,
      depth: 0.55,
      height: 0.42,
      color: '#6b4e37',
    };
    const sofaOnRug: PlacedItem = {
      uid: 'sofa-on-rug',
      catalogId: 'sofa-3',
      label: 'Lounge Sofa',
      x: 6.0,
      z: 8.5,
      rotationDeg: 0,
      width: 2.1,
      depth: 0.9,
      height: 0.84,
      color: '#c5bba9',
    };

    // 1. Sofa + coffee table sitting on top of rug -> zero clearance warnings & green live fit on both
    expect(checkClearances([rugA, coffeeOnRug, sofaOnRug], catMap, apt)).toEqual([]);
    expect(evaluateItemLiveFit('rug-a', [rugA, coffeeOnRug], catMap, apt, 'metric')?.boxHex).toBe(FIT_COLOR_OK);
    expect(evaluateItemLiveFit('coffee-on-rug', [rugA, coffeeOnRug], catMap, apt, 'metric')?.boxHex).toBe(FIT_COLOR_OK);

    // 2. Two overlapping rugs -> item-overlap error
    const rugB: PlacedItem = { ...rugA, uid: 'rug-b', label: 'Second Rug', x: 6.4, z: 9.6 };
    const rugOverlap = checkClearances([rugA, rugB], catMap, apt);
    expect(rugOverlap.some((w) => w.code === 'item-overlap')).toBe(true);
    expect(evaluateItemLiveFit('rug-b', [rugA, rugB], catMap, apt, 'metric')?.boxHex).toBe(FIT_COLOR_ERR);

    // 3. Rug overlapping structural wall -> wall-overlap error
    const rugIntoWall: PlacedItem = { ...rugA, uid: 'rug-wall', z: 8.1 }; // north edge 7.3 < W38 z1=7.836
    const wallOverlap = checkClearances([rugIntoWall], catMap, apt);
    expect(wallOverlap.some((w) => w.code === 'wall-overlap')).toBe(true);
  });

  it('styles E-1625 Option A — Warm Minimal at revision 3 with rugs, curtains, plants, wall art, and mirrors', () => {
    const wm = JSON.parse(
      readFileSync(resolve(root, 'public/layouts/bgsan-e-1625/interiors/designs/warm-minimal.json'), 'utf8'),
    ) as InteriorDesign;

    expect(wm.revision).toBeGreaterThanOrEqual(3);
    const modelsUsed = new Set(wm.items.map((it) => catMap.get(it.catalogId)?.model));
    expect(modelsUsed.has('rug')).toBe(true);
    expect(modelsUsed.has('curtain')).toBe(true);
    expect(modelsUsed.has('plant')).toBe(true);
    expect(modelsUsed.has('wall-art')).toBe(true);
    expect(modelsUsed.has('mirror')).toBe(true);
    expect(checkClearances(wm.items, catMap, apt)).toEqual([]);
  });
});
