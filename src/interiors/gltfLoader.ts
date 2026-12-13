import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CatalogItem, PlacedItem } from './types';

const DEFAULT_DRACO_DECODER_PATH = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath(DEFAULT_DRACO_DECODER_PATH);

const loader = new GLTFLoader();
loader.setDRACOLoader(dracoLoader);

const templateCache = new Map<string, Promise<THREE.Group>>();

/** Override the Draco WASM/JS decoder directory (e.g. for self-hosted offline decoders). */
export function configureDracoDecoderPath(decoderPath: string): void {
  if (decoderPath.trim()) {
    dracoLoader.setDecoderPath(decoderPath);
  }
}

/**
 * Resolve the effective `.glb` URL for a placed item:
 * 1. Explicit per-item `item.glbUrl` override (custom imported `.glb` or data/blob URL)
 * 2. Catalog-level `cat.defaultGlb` resolved relative to `public/shared/`
 * 3. `null` when the item uses its procedural 3D builder
 */
export function resolveItemGlbUrl(
  item: Pick<PlacedItem, 'glbUrl'>,
  cat: Pick<CatalogItem, 'defaultGlb'> | undefined,
  resolveSharedUrl: (relativePath: string) => URL | string,
): string | null {
  const custom = item.glbUrl?.trim();
  if (custom) return custom;
  const def = cat?.defaultGlb?.trim();
  if (!def) return null;
  const resolved = resolveSharedUrl(def);
  return typeof resolved === 'string' ? resolved : resolved.href;
}

/**
 * Clone a loaded scene and normalise its bounding box to fit `(width, height, depth)`
 * centered on X/Z with its base resting cleanly at `y = 0`.
 */
export function normalizeLoadedScene(
  template: THREE.Object3D,
  item: Pick<PlacedItem, 'width' | 'depth' | 'height'>,
): THREE.Group {
  const clone = template.clone(true);

  const box = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const sx = size.x > 1e-4 ? item.width / size.x : 1;
  const sy = size.y > 1e-4 ? item.height / size.y : 1;
  const sz = size.z > 1e-4 ? item.depth / size.z : 1;
  const uniform = Math.min(sx, sy, sz);

  clone.scale.multiplyScalar(uniform);
  clone.position.set(-center.x * uniform, -box.min.y * uniform, -center.z * uniform);
  clone.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });

  const wrapper = new THREE.Group();
  wrapper.add(clone);
  return wrapper;
}

/**
 * Load a .glb/.gltf model (standard or Draco-compressed) and normalise it to fit the placed item's
 * `(width, height, depth)` box with its bottom resting cleanly on `y = 0`.
 */
export async function loadNormalizedGlb(
  url: string,
  item: Pick<PlacedItem, 'width' | 'depth' | 'height'>,
): Promise<THREE.Group> {
  let pending = templateCache.get(url);
  if (!pending) {
    pending = loader.loadAsync(url).then((gltf) => gltf.scene);
    templateCache.set(url, pending);
  }
  const template = await pending;
  return normalizeLoadedScene(template, item);
}
