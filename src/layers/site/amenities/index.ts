import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusSiteData, SiteAmenity } from '../../../core/types';
import type { CampusMaterialLibrary } from './sharedMaterials';
import { buildOutdoorGym, buildSportsCourtsGroup } from './sportsBuilders';
import {
  buildAmphitheatre,
  buildChildrensPlayArea,
  buildCognitivePlay,
  buildCommunityGathering,
  buildFlagPost,
  buildGazebos,
  buildLeisurePavilions,
  buildReflexologyWalkway,
  buildSeniorCitizenCourt,
  buildTotLot,
} from './communityAndPlayBuilders';
import {
  buildArrivalPlaza,
  buildBicycleParking,
  buildCarParking,
  buildClockTower,
  buildSecurityCabin,
  buildServicesYards,
} from './entryAndUtilityBuilders';
import {
  buildButterflyGarden,
  buildCampingSite,
  buildHammockGarden,
  buildOrchard,
  buildPetPark,
  buildRwhPond,
  buildTropicalIsland,
  buildWoodedArea,
} from './natureBuilders';

export interface CampusAmenitiesBuildResult {
  group: THREE.Group;
  stats: {
    drawCalls: number;
    triangles: number;
  };
}

function dispatchAmenity(
  amenity: SiteAmenity,
  site: CampusSiteData,
  yGnd: number,
  mats: CampusMaterialLibrary,
): THREE.Group | null {
  switch (amenity.kind) {
    case 'arrival-plaza':
      return buildArrivalPlaza(amenity, yGnd, mats);
    case 'security-cabin':
      return buildSecurityCabin(amenity, yGnd, mats);
    case 'clock-tower':
      return buildClockTower(amenity, yGnd, mats);
    case 'car-parking':
      return buildCarParking(
        site.parkingClusters ?? [],
        yGnd,
        mats,
        Number(amenity.meta?.occupancyRatio ?? 0.3),
      );
    case 'services':
      return buildServicesYards(site.serviceYards ?? [], yGnd, mats);
    case 'tropical-island':
      return buildTropicalIsland(amenity, yGnd, mats);
    case 'senior-court':
      return buildSeniorCitizenCourt(amenity, yGnd, mats);
    case 'reflexology':
      return buildReflexologyWalkway(amenity, yGnd, mats);
    case 'leisure-pavilion':
      return buildLeisurePavilions(amenity, yGnd, mats);
    case 'butterfly-garden':
      return buildButterflyGarden(amenity, yGnd, mats);
    case 'tot-lot':
      return buildTotLot(amenity, yGnd, mats);
    case 'cognitive-play':
      return buildCognitivePlay(amenity, yGnd, mats);
    case 'flag-post':
      return buildFlagPost(amenity, yGnd, mats);
    case 'community-gathering':
      return buildCommunityGathering(amenity, yGnd, mats);
    case 'amphitheatre':
      return buildAmphitheatre(amenity, yGnd, mats);
    case 'childrens-play':
      return buildChildrensPlayArea(amenity, yGnd, mats);
    case 'gazebo':
      return buildGazebos(amenity, yGnd, mats);
    case 'outdoor-gym':
      return buildOutdoorGym(amenity, yGnd, mats);
    case 'bicycle-parking':
      return buildBicycleParking(amenity, yGnd, mats);
    case 'rwh-pond':
      return buildRwhPond(amenity, yGnd, mats);
    case 'wooded-area':
      return buildWoodedArea(amenity, yGnd, mats);
    case 'camping-site':
      return buildCampingSite(amenity, yGnd, mats);
    case 'hammock-garden':
      return buildHammockGarden(amenity, yGnd, mats);
    case 'pet-park':
      return buildPetPark(amenity, yGnd, mats);
    case 'orchard':
      return buildOrchard(amenity, yGnd, mats);
    default:
      return null;
  }
}

/** Normalizes a BufferGeometry into non-indexed `(position, normal, uv)` form for safe material batching. */
function normalizeForMerge(src: THREE.BufferGeometry, worldMatrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  g.applyMatrix4(worldMatrix);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const posCount = g.getAttribute('position').count;
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(posCount * 2), 2));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') {
      g.deleteAttribute(name);
    }
  }
  return g;
}

/**
 * Merges all static single-material meshes across the entire 31-amenity tree by shared `THREE.Material`
 * while preserving `InstancedMesh`es untouched, keeping total WebGL draw calls low (< 65).
 */
function bakeAmenitiesByMaterial(rawRoot: THREE.Group): CampusAmenitiesBuildResult {
  rawRoot.updateMatrixWorld(true);

  const buckets = new Map<
    string,
    { mat: THREE.Material; geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }
  >();
  const kept: THREE.Object3D[] = [];

  rawRoot.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      kept.push(obj);
      return;
    }
    if (obj instanceof THREE.Mesh && !Array.isArray(obj.material)) {
      const mat = obj.material;
      const geo = normalizeForMerge(obj.geometry, obj.matrixWorld);
      let entry = buckets.get(mat.uuid);
      if (!entry) {
        entry = { mat, geos: [], cast: false, receive: false };
        buckets.set(mat.uuid, entry);
      }
      entry.geos.push(geo);
      entry.cast = entry.cast || obj.castShadow;
      entry.receive = entry.receive || obj.receiveShadow;
    }
  });

  const baked = new THREE.Group();
  baked.name = 'site:amenities';

  let drawCalls = 0;
  let triangles = 0;

  for (const { mat, geos, cast, receive } of buckets.values()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    baked.add(mesh);
    drawCalls++;
    triangles += Math.round(merged.getAttribute('position').count / 3);
  }

  for (const inst of kept) {
    // Reparent InstancedMesh preserving world transform
    inst.removeFromParent();
    baked.add(inst);
    drawCalls++;
    if (inst instanceof THREE.InstancedMesh) {
      const idx = inst.geometry.index;
      const perInst = idx ? idx.count / 3 : inst.geometry.getAttribute('position').count / 3;
      triangles += Math.round(perInst * inst.count);
    }
  }

  return { group: baked, stats: { drawCalls, triangles } };
}

/**
 * Builds and material-batches all 31 Brigade Sanctuary Master Plan amenities (6 sports courts/rinks
 * + 25 outdoor, entry, eco-park, community, play & utility amenities).
 */
export function buildCampusAmenities(
  site: CampusSiteData,
  yGnd: number,
  mats: CampusMaterialLibrary,
): CampusAmenitiesBuildResult {
  const raw = new THREE.Group();
  raw.name = 'site:amenities-raw';

  if (site.courts.length > 0) {
    raw.add(buildSportsCourtsGroup(site.courts, yGnd, mats));
  }
  for (const a of site.amenities ?? []) {
    const built = dispatchAmenity(a, site, yGnd, mats);
    if (built) raw.add(built);
  }

  return bakeAmenitiesByMaterial(raw);
}
