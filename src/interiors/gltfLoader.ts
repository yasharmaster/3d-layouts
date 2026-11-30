import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PlacedItem } from './types';

const loader = new GLTFLoader();
const templateCache = new Map<string, Promise<THREE.Group>>();

/**
 * Load a .glb/.gltf model (URL or object/data URL) and normalise it to fit the placed item's
 * (width, height, depth) box with its bottom resting cleanly on y = 0.
 */
export async function loadNormalizedGlb(url: string, item: Pick<PlacedItem, 'width' | 'depth' | 'height'>): Promise<THREE.Group> {
  let pending = templateCache.get(url);
  if (!pending) {
    pending = loader.loadAsync(url).then((gltf) => gltf.scene);
    templateCache.set(url, pending);
  }
  const template = await pending;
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
