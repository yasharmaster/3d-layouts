import * as THREE from 'three';
import type { FloorMaterialId } from './types';

export type PbrFloorKind = Exclude<FloorMaterialId, 'default'>;

export interface PbrTextureSet {
  albedoMap: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  /** World-space repeat domain [scaleX_m, scaleZ_m] covered by 1.0 UV unit. */
  worldScaleM: [number, number];
  normalScale: number;
  envMapIntensity: number;
  sizePx: number;
}

export interface PlasterNormalSet {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  worldScaleM: number;
  normalScale: number;
}

/** World-space repeat domain (m) covered by one full [0..1] PBR texture tile. */
export const PBR_WORLD_SCALE_M: Record<PbrFloorKind, [number, number]> = {
  'vitrified-ivory': [1.2, 1.2], // 2x2 grid of 600x600 mm tiles per repeat for varied veining
  'vitrified-grey': [1.2, 1.2], // 2x2 grid of 600x600 mm tiles
  'oak-wood': [1.6, 1.08], // 6 staggered 180 mm wide oak planks
  'walnut-wood': [1.6, 1.08], // 6 staggered 180 mm wide walnut planks
  terrazzo: [1.2, 1.2], // honed terrazzo slab with fine divider joint
  'antiskid-slate': [0.6, 0.6], // 2x2 grid of 300x300 mm cleft slate tiles
  'wood-deck': [1.2, 0.84], // 6 grooved WPC balcony slats
};

const NOISE_PERIOD = 256;
let noiseLut: Float32Array | null = null;

function ensureNoiseLut(): Float32Array {
  if (noiseLut) return noiseLut;
  noiseLut = new Float32Array(NOISE_PERIOD * NOISE_PERIOD);
  for (let y = 0; y < NOISE_PERIOD; y++) {
    for (let x = 0; x < NOISE_PERIOD; x++) {
      let h = (x * 374761393 + y * 668265263 + 1442695041) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      h = h ^ (h >>> 16);
      noiseLut[y * NOISE_PERIOD + x] = (h >>> 0) / 4294967295;
    }
  }
  return noiseLut;
}

/** Periodic bilinear 2D value noise over [0..1) × [0..1) with integer frequency `freq` (seamless at 0/1 wrap). */
function periodicNoise(u: number, v: number, freq: number, seedOffset = 0): number {
  const lut = ensureNoiseLut();
  const f = Math.max(1, Math.min(NOISE_PERIOD, freq | 0));
  const px = ((u % 1) + 1) % 1 * f;
  const py = ((v % 1) + 1) % 1 * f;
  const ix0 = Math.floor(px);
  const iy0 = Math.floor(py);
  const fx = px - ix0;
  const fy = py - iy0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const x0 = ((ix0 % f) + seedOffset) & (NOISE_PERIOD - 1);
  const x1 = (((ix0 + 1) % f) + seedOffset) & (NOISE_PERIOD - 1);
  const y0 = ((iy0 % f) + seedOffset * 3) & (NOISE_PERIOD - 1);
  const y1 = (((iy0 + 1) % f) + seedOffset * 3) & (NOISE_PERIOD - 1);

  const n00 = lut[y0 * NOISE_PERIOD + x0];
  const n10 = lut[y0 * NOISE_PERIOD + x1];
  const n01 = lut[y1 * NOISE_PERIOD + x0];
  const n11 = lut[y1 * NOISE_PERIOD + x1];

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm(u: number, v: number, baseFreq: number, octaves = 3, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(u, v, freq, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function smoothstep(x: number, e0: number, e1: number): number {
  if (x <= e0) return 0;
  if (x >= e1) return 1;
  const t = (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

/**
 * Convert a seamlessly periodic scalar heightfield `height[y * W + x]` in [0..1]
 * into a tangent-space RGBA `Uint8Array` normal map (`R = nx, G = ny, B = nz, A = 255`).
 */
export function heightFieldToNormalRgba(
  height: Float32Array,
  width: number,
  heightPx: number,
  strength: number,
): Uint8Array {
  const out = new Uint8Array(width * heightPx * 4);
  // Scale slope by resolution relative to 512px reference so normal bevels look consistent at 512 or 1024
  const resScale = width / 512;
  const k = strength * resScale;

  for (let y = 0; y < heightPx; y++) {
    const ym = y === 0 ? heightPx - 1 : y - 1;
    const yp = y === heightPx - 1 ? 0 : y + 1;
    for (let x = 0; x < width; x++) {
      const xm = x === 0 ? width - 1 : x - 1;
      const xp = x === width - 1 ? 0 : x + 1;

      const dhDu = height[y * width + xp] - height[y * width + xm];
      const dhDv = height[yp * width + x] - height[ym * width + x];

      const nx = -dhDu * k;
      const ny = -dhDv * k;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * width + x) * 4;
      out[idx] = clampByte((nx * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = clampByte((ny * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = clampByte((nz * invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

function makeDataTexture(data: Uint8Array, size: number, srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

interface RawPbrBuffers {
  albedo: Uint8Array;
  normal: Uint8Array;
  roughness: Uint8Array;
  height: Float32Array;
}

/** Pure buffer generator (usable directly in Node/Vitest unit tests at any resolution). */
export function synthesizeFloorPbrBuffers(kind: PbrFloorKind, size: number): RawPbrBuffers {
  const count = size * size;
  const albedo = new Uint8Array(count * 4);
  const roughness = new Uint8Array(count * 4);
  const height = new Float32Array(count);

  if (kind === 'vitrified-ivory' || kind === 'vitrified-grey') {
    const isIvory = kind === 'vitrified-ivory';
    const baseR = isIvory ? 238 : 206;
    const baseG = isIvory ? 231 : 210;
    const baseB = isIvory ? 219 : 214;
    const groutR = isIvory ? 186 : 154;
    const groutG = isIvory ? 178 : 160;
    const groutB = isIvory ? 165 : 166;

    // 2x2 grid of 600x600 mm tiles per repeat domain
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const tv = (v * 2) % 1;
      const tileRow = v < 0.5 ? 0 : 1;
      const edgeV = Math.min(tv, 1 - tv);
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const tu = (u * 2) % 1;
        const tileCol = u < 0.5 ? 0 : 1;
        const edgeU = Math.min(tu, 1 - tu);
        const edgeDist = Math.min(edgeU, edgeV);

        // Grout half-width ~ 0.006 of tile (~3.6 mm physical joint) with bevelled edge
        const tileMask = smoothstep(edgeDist, 0.004, 0.013);
        const seed = tileRow * 31 + tileCol * 13;

        // Soft diagonal Calacatta/crema marble veining unique per quadrant tile
        const warp = periodicFbm(u + tileCol * 0.37, v + tileRow * 0.53, 6, 3, seed);
        const veinPhase = Math.sin((tu * 1.3 + tv * 0.9 + warp * 1.45) * Math.PI * 2);
        const vein = Math.pow(Math.max(0, 1 - Math.abs(veinPhase)), 5);
        const cloud = periodicFbm(u, v, 8, 2, seed + 5) - 0.5;

        const tileR = baseR + cloud * 9 - vein * (isIvory ? 22 : 28);
        const tileG = baseG + cloud * 8 - vein * (isIvory ? 24 : 26);
        const tileB = baseB + cloud * 7 - vein * (isIvory ? 24 : 22);

        const r = groutR + (tileR - groutR) * tileMask;
        const g = groutG + (tileG - groutG) * tileMask;
        const b = groutB + (tileB - groutB) * tileMask;

        // Satin-polished porcelain face (0.26..0.32 — realistic sheen without harsh sky glare) vs matte cement grout (0.88)
        const tileRough = 0.26 + vein * 0.05 + (cloud + 0.5) * 0.03;
        const roughVal = 0.88 + (tileRough - 0.88) * tileMask;

        const i = y * size + x;
        height[i] = 0.15 + 0.85 * tileMask - vein * 0.015 * tileMask;
        const p = i * 4;
        albedo[p] = clampByte(r);
        albedo[p + 1] = clampByte(g);
        albedo[p + 2] = clampByte(b);
        albedo[p + 3] = 255;
        const rb = clampByte(roughVal * 255);
        roughness[p] = rb;
        roughness[p + 1] = rb;
        roughness[p + 2] = rb;
        roughness[p + 3] = 255;
      }
    }
    const normal = heightFieldToNormalRgba(height, size, size, 2.6);
    return { albedo, normal, roughness, height };
  }

  if (kind === 'oak-wood' || kind === 'walnut-wood') {
    const isOak = kind === 'oak-wood';
    const planks = 6;
    const baseRgb = isOak ? [196, 153, 106] : [108, 77, 55];

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const pv = v * planks;
      const row = Math.min(planks - 1, Math.floor(pv));
      const lv = pv - row;
      const stagger = ((row * 0.37) % 1 + 1) % 1;
      const edgeV = Math.min(lv, 1 - lv);

      for (let x = 0; x < size; x++) {
        const u = x / size;
        const su = (u + stagger) % 1;
        const edgeU = Math.min(su, 1 - su);

        // Bevelled V-groove along long plank edge & staggered butt joint
        const seamLong = smoothstep(edgeV, 0.012, 0.038);
        const seamButt = smoothstep(edgeU, 0.0025, 0.008);
        const plankMask = Math.min(seamLong, seamButt);

        // Stretched wood fiber + cathedral ring grain
        const fiber = periodicFbm(su, v * 0.35, 32, 3, row * 19);
        const cathedrals = Math.sin((periodicFbm(su * 0.5, lv * 0.5, 6, 2, row * 7) * 5 + fiber * 1.4) * Math.PI);
        const grain = (fiber - 0.5) * 0.7 + cathedrals * 0.16;
        const plankTint = ((row * 53) % 7 - 3) * (isOak ? 3.5 : 2.8);

        const pr = baseRgb[0] + plankTint + grain * (isOak ? 26 : 20);
        const pg = baseRgb[1] + plankTint * 0.82 + grain * (isOak ? 21 : 15);
        const pb = baseRgb[2] + plankTint * 0.65 + grain * (isOak ? 15 : 11);

        const seamScale = 0.42 + 0.58 * plankMask;
        const plankRough = (isOak ? 0.42 : 0.38) + ((row % 3) - 1) * 0.03 - grain * 0.06;
        const roughVal = 0.86 + (plankRough - 0.86) * plankMask;

        const i = y * size + x;
        height[i] = 0.18 + 0.78 * plankMask + grain * 0.04 * plankMask;
        const p = i * 4;
        albedo[p] = clampByte(pr * seamScale);
        albedo[p + 1] = clampByte(pg * seamScale);
        albedo[p + 2] = clampByte(pb * seamScale);
        albedo[p + 3] = 255;
        const rb = clampByte(roughVal * 255);
        roughness[p] = rb;
        roughness[p + 1] = rb;
        roughness[p + 2] = rb;
        roughness[p + 3] = 255;
      }
    }
    const normal = heightFieldToNormalRgba(height, size, size, 2.2);
    return { albedo, normal, roughness, height };
  }

  if (kind === 'terrazzo') {
    // Pre-generate deterministic periodic aggregate chips across [0..1)^2
    const chipPalette: [number, number, number][] = [
      [182, 166, 145],
      [134, 118, 102],
      [214, 202, 184],
      [104, 97, 91],
      [196, 137, 107],
    ];
    const gridN = 14;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      const edgeV = Math.min(v, 1 - v);
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const edgeU = Math.min(u, 1 - u);
        const jointMask = smoothstep(Math.min(edgeU, edgeV), 0.002, 0.007);

        const matrixNoise = periodicFbm(u, v, 16, 2, 41) - 0.5;
        let r = 233 + matrixNoise * 10;
        let g = 226 + matrixNoise * 9;
        let b = 215 + matrixNoise * 8;
        let chipMask = 0;
        let chipColor: [number, number, number] = [182, 166, 145];

        // Cellular aggregate lookup across 3x3 periodic grid neighborhood
        const gx = u * gridN;
        const gy = v * gridN;
        const cx0 = Math.floor(gx);
        const cy0 = Math.floor(gy);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const cellX = ((cx0 + dx) % gridN + gridN) % gridN;
            const cellY = ((cy0 + dy) % gridN + gridN) % gridN;
            const h1 = ((cellX * 73 + cellY * 151 + 19) * 2654435761) >>> 0;
            const jx = cx0 + dx + 0.18 + ((h1 & 255) / 255) * 0.64;
            const jy = cy0 + dy + 0.18 + (((h1 >>> 8) & 255) / 255) * 0.64;
            const rad = 0.14 + (((h1 >>> 16) & 255) / 255) * 0.21;
            // Angular faceted pebble perturbation
            const ang = Math.atan2(gy - jy, gx - jx);
            const facet = 1 + 0.18 * Math.cos(ang * 3 + (h1 & 7)) + 0.1 * Math.sin(ang * 5);
            const dist = Math.hypot(gx - jx, gy - jy) / (rad * facet);
            if (dist < 1.0) {
              const m = smoothstep(1.0 - dist, 0.0, 0.22);
              if (m > chipMask) {
                chipMask = m;
                chipColor = chipPalette[h1 % chipPalette.length];
              }
            }
          }
        }

        r = r + (chipColor[0] - r) * chipMask;
        g = g + (chipColor[1] - g) * chipMask;
        b = b + (chipColor[2] - b) * chipMask;

        // Brass/cement divider joint at 1.2 m slab border
        r = 176 + (r - 176) * jointMask;
        g = 165 + (g - 165) * jointMask;
        b = 148 + (b - 148) * jointMask;

        // Polished marble aggregate chips (0.21) sit inside honed cement matrix (0.44)
        const surfRough = 0.44 - chipMask * 0.22 + matrixNoise * 0.04;
        const roughVal = 0.8 + (surfRough - 0.8) * jointMask;

        const i = y * size + x;
        height[i] = 0.25 + (0.72 + chipMask * 0.03 + matrixNoise * 0.02) * jointMask;
        const p = i * 4;
        albedo[p] = clampByte(r);
        albedo[p + 1] = clampByte(g);
        albedo[p + 2] = clampByte(b);
        albedo[p + 3] = 255;
        const rb = clampByte(roughVal * 255);
        roughness[p] = rb;
        roughness[p + 1] = rb;
        roughness[p + 2] = rb;
        roughness[p + 3] = 255;
      }
    }
    const normal = heightFieldToNormalRgba(height, size, size, 1.9);
    return { albedo, normal, roughness, height };
  }

  if (kind === 'antiskid-slate') {
    // 2x2 grid of 300x300 mm natural cleft anti-skid slate tiles
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const tv = (v * 2) % 1;
      const edgeV = Math.min(tv, 1 - tv);
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const tu = (u * 2) % 1;
        const edgeU = Math.min(tu, 1 - tu);
        const tileMask = smoothstep(Math.min(edgeU, edgeV), 0.008, 0.022);

        const cleft = periodicFbm(u, v * 1.4, 16, 3, 73) - 0.5;
        const micro = periodicNoise(u, v, 64, 91) - 0.5;
        const base = 150 + cleft * 24 + micro * 8;

        const r = 112 + (base - 3 - 112) * tileMask;
        const g = 117 + (base + 2 - 117) * tileMask;
        const b = 122 + (base + 7 - 122) * tileMask;

        const roughVal = 0.94 + (0.78 - cleft * 0.08 - 0.94) * tileMask;
        const i = y * size + x;
        height[i] = 0.1 + (0.76 + cleft * 0.14 + micro * 0.04) * tileMask;
        const p = i * 4;
        albedo[p] = clampByte(r);
        albedo[p + 1] = clampByte(g);
        albedo[p + 2] = clampByte(b);
        albedo[p + 3] = 255;
        const rb = clampByte(roughVal * 255);
        roughness[p] = rb;
        roughness[p + 1] = rb;
        roughness[p + 2] = rb;
        roughness[p + 3] = 255;
      }
    }
    const normal = heightFieldToNormalRgba(height, size, size, 3.0);
    return { albedo, normal, roughness, height };
  }

  // wood-deck (WPC grooved balcony decking slats)
  const slats = 6;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const sv = v * slats;
    const row = Math.min(slats - 1, Math.floor(sv));
    const lv = sv - row;
    const edgeV = Math.min(lv, 1 - lv);
    const slatMask = smoothstep(edgeV, 0.045, 0.095);
    // Subtle anti-slip micro-rib grooves along each WPC slat
    const rib = Math.sin(lv * Math.PI * 10) * 0.5 + 0.5;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = periodicFbm(u, v * 0.4, 24, 3, row * 23) - 0.5;
      const tone = (row % 2 === 0 ? 1 : -1) * 4;

      const sr = 140 + tone + grain * 18 - rib * 4;
      const sg = 101 + tone * 0.8 + grain * 14 - rib * 3;
      const sb = 68 + tone * 0.6 + grain * 10 - rib * 2;

      const r = 42 + (sr - 42) * slatMask;
      const g = 34 + (sg - 34) * slatMask;
      const b = 27 + (sb - 27) * slatMask;

      const roughVal = 0.96 + (0.52 - grain * 0.05 + rib * 0.04 - 0.96) * slatMask;
      const i = y * size + x;
      height[i] = 0.05 + (0.86 + rib * 0.05 + grain * 0.03) * slatMask;
      const p = i * 4;
      albedo[p] = clampByte(r);
      albedo[p + 1] = clampByte(g);
      albedo[p + 2] = clampByte(b);
      albedo[p + 3] = 255;
      const rb = clampByte(roughVal * 255);
      roughness[p] = rb;
      roughness[p + 1] = rb;
      roughness[p + 2] = rb;
      roughness[p + 3] = 255;
    }
  }
  const normal = heightFieldToNormalRgba(height, size, size, 3.4);
  return { albedo, normal, roughness, height };
}

const floorPbrCache = new Map<string, PbrTextureSet>();
let plasterCache: PlasterNormalSet | null = null;

/**
 * Retrieve cached procedural PBR texture maps (`albedoMap`, `normalMap`, `roughnessMap`)
 * for a floor finish material (`1024×1024` on desktop GPUs, `512×512` on mobile GPUs).
 */
export function getFloorPbrTextures(kind: PbrFloorKind, mobileGpu = false): PbrTextureSet {
  const sizePx = mobileGpu ? 512 : 1024;
  const key = `${kind}:${sizePx}`;
  const cached = floorPbrCache.get(key);
  if (cached) return cached;

  const bufs = synthesizeFloorPbrBuffers(kind, sizePx);
  const normalScale =
    kind === 'antiskid-slate' || kind === 'wood-deck'
      ? 0.48
      : kind === 'oak-wood' || kind === 'walnut-wood'
        ? 0.36
        : 0.32;
  const envMapIntensity =
    kind === 'vitrified-ivory' || kind === 'vitrified-grey'
      ? 0.68
      : kind === 'terrazzo'
        ? 0.62
        : kind === 'oak-wood' || kind === 'walnut-wood'
          ? 0.58
          : 0.45;

  const set: PbrTextureSet = {
    albedoMap: makeDataTexture(bufs.albedo, sizePx, true),
    normalMap: makeDataTexture(bufs.normal, sizePx, false),
    roughnessMap: makeDataTexture(bufs.roughness, sizePx, false),
    worldScaleM: PBR_WORLD_SCALE_M[kind],
    normalScale,
    envMapIntensity,
    sizePx,
  };
  floorPbrCache.set(key, set);
  return set;
}

/**
 * Retrieve a subtle architectural roller-painted plaster normal & roughness map set
 * shared across painted room walls, shell concrete walls, and gypsum ceilings.
 */
export function getPlasterPbrTextures(mobileGpu = false): PlasterNormalSet {
  if (plasterCache) return plasterCache;
  const size = mobileGpu ? 256 : 512;
  const count = size * size;
  const height = new Float32Array(count);
  const roughness = new Uint8Array(count * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const trowel = periodicFbm(u, v, 8, 2, 107) - 0.5;
      const stipple = periodicFbm(u, v, 48, 2, 131) - 0.5;
      const i = y * size + x;
      height[i] = 0.5 + trowel * 0.25 + stipple * 0.25;
      const rb = clampByte((0.85 - trowel * 0.05 + stipple * 0.04) * 255);
      const p = i * 4;
      roughness[p] = rb;
      roughness[p + 1] = rb;
      roughness[p + 2] = rb;
      roughness[p + 3] = 255;
    }
  }

  const normalBytes = heightFieldToNormalRgba(height, size, size, 1.45);
  plasterCache = {
    normalMap: makeDataTexture(normalBytes, size, false),
    roughnessMap: makeDataTexture(roughness, size, false),
    worldScaleM: 0.9,
    normalScale: 0.11,
  };
  return plasterCache;
}

/**
 * Assign continuous world-space UVs `(worldX / scaleX, -worldZ / scaleZ)` to a horizontal
 * floor `BufferGeometry` (already rotated into the XZ plane and centered at `(cx, cz)`),
 * allowing all rooms sharing a finish material to share one GPU material with seamless grout/planks.
 */
export function applyWorldFloorUvs(
  geo: THREE.BufferGeometry,
  cx: number,
  cz: number,
  scaleX: number,
  scaleZ: number,
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (!pos || !uv) return geo;
  for (let i = 0; i < pos.count; i++) {
    const wx = cx + pos.getX(i);
    const wz = cz + pos.getZ(i);
    uv.setXY(i, wx / scaleX, -wz / scaleZ);
  }
  uv.needsUpdate = true;
  return geo;
}

/** Scale a vertical wall `PlaneGeometry(len, h)` UV attribute cleanly into world metres. */
export function applyWallPlaneUvs(
  geo: THREE.BufferGeometry,
  spanOffsetM: number,
  y0M: number,
  lenM: number,
  heightM: number,
  scaleM: number,
): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv');
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) {
    const u0 = uv.getX(i);
    const v0 = uv.getY(i);
    uv.setXY(i, (spanOffsetM + u0 * lenM) / scaleM, (y0M + v0 * heightM) / scaleM);
  }
  uv.needsUpdate = true;
  return geo;
}

/** Assign world-metre UVs across every face of an axis-aligned `BoxGeometry(w, h, d)`. */
export function applyBoxWorldUvs(
  geo: THREE.BufferGeometry,
  cx: number,
  cy: number,
  cz: number,
  scaleM: number,
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  if (!pos || !norm || !uv) return geo;
  for (let i = 0; i < pos.count; i++) {
    const wx = cx + pos.getX(i);
    const wy = cy + pos.getY(i);
    const wz = cz + pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    if (ny > 0.5) {
      uv.setXY(i, wx / scaleM, -wz / scaleM);
    } else if (nx > 0.5) {
      uv.setXY(i, wz / scaleM, wy / scaleM);
    } else {
      uv.setXY(i, wx / scaleM, wy / scaleM);
    }
  }
  uv.needsUpdate = true;
  return geo;
}
