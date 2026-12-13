import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { heightFieldToNormalRgba } from './pbrTextures';
import type { ModelKind, PlacedItem } from './types';

export interface MicroPbrSet {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  sizePx: number;
}

let fabricMicroCache: MicroPbrSet | null = null;
let woodMicroCache: MicroPbrSet | null = null;

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, freq: number, seed: number): number {
  const px = (((u % 1) + 1) % 1) * freq;
  const py = (((v % 1) + 1) % 1) * freq;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const fx = px - x0;
  const fy = py - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const ix0 = ((x0 % freq) + freq) % freq;
  const ix1 = (ix0 + 1) % freq;
  const iy0 = ((y0 % freq) + freq) % freq;
  const iy1 = (iy0 + 1) % freq;

  const n00 = hash2D(ix0, iy0, seed);
  const n10 = hash2D(ix1, iy0, seed);
  const n01 = hash2D(ix0, iy1, seed);
  const n11 = hash2D(ix1, iy1, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function makeRepeatedDataTexture(
  data: Uint8Array,
  size: number,
  repeatX: number,
  repeatY: number,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared 128×128 procedural woven bouclé/linen normal & roughness micro-maps
 * cached once across all upholstered beds, sofas, armchairs, cushions, and dining chairs.
 */
export function getFabricMicroTextures(): MicroPbrSet {
  if (fabricMicroCache) return fabricMicroCache;
  const size = 128;
  const count = size * size;
  const height = new Float32Array(count);
  const roughness = new Uint8Array(count * 4);
  const threads = 24;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const weftWave = Math.cos(v * threads * Math.PI * 2);
    const weftRow = Math.floor(v * threads * 2) & 1;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warpWave = Math.cos(u * threads * Math.PI * 2);
      const warpCol = Math.floor(u * threads * 2) & 1;

      // Basket-weave over/under alternation + natural slub yarn irregularity
      const overUnder = (warpCol ^ weftRow) === 0 ? warpWave * 0.55 + weftWave * 0.25 : weftWave * 0.55 + warpWave * 0.25;
      const slubX = periodicValueNoise(u, v * 0.25, 16, 11) - 0.5;
      const slubY = periodicValueNoise(u * 0.25, v, 16, 29) - 0.5;
      const bouclé = periodicValueNoise(u, v, 32, 47) - 0.5;

      const hVal = 0.5 + overUnder * 0.24 + (slubX + slubY) * 0.14 + bouclé * 0.12;
      const i = y * size + x;
      height[i] = Math.max(0, Math.min(1, hVal));

      const roughVal = 0.91 - overUnder * 0.05 + bouclé * 0.04;
      const rb = clampByte(roughVal * 255);
      const p = i * 4;
      roughness[p] = rb;
      roughness[p + 1] = rb;
      roughness[p + 2] = rb;
      roughness[p + 3] = 255;
    }
  }

  const normalBytes = heightFieldToNormalRgba(height, size, size, 8.2);
  fabricMicroCache = {
    normalMap: makeRepeatedDataTexture(normalBytes, size, 3, 3),
    roughnessMap: makeRepeatedDataTexture(roughness, size, 3, 3),
    sizePx: size,
  };
  return fabricMicroCache;
}

/**
 * Shared 256×256 procedural fine wood-veneer normal & satin-lacquer roughness micro-maps
 * cached once across all timber beds, wardrobes, consoles, cabinetry, desks, and dining tables.
 */
export function getWoodVeneerMicroTextures(): MicroPbrSet {
  if (woodMicroCache) return woodMicroCache;
  const size = 256;
  const count = size * size;
  const height = new Float32Array(count);
  const roughness = new Uint8Array(count * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Fine elongated timber fibers + open pores + soft cathedral ring figure
      const fiberFine = periodicValueNoise(u, v * 0.18, 48, 61) - 0.5;
      const fiberMid = periodicValueNoise(u, v * 0.25, 24, 83) - 0.5;
      const warp = periodicValueNoise(u * 0.5, v * 0.5, 8, 101);
      const cathedral = Math.sin((u * 3 + warp * 2.2) * Math.PI * 2);
      const pore = Math.min(0, periodicValueNoise(u, v * 0.15, 64, 127) - 0.68) * 1.4;

      const hVal = 0.55 + fiberFine * 0.18 + fiberMid * 0.14 + cathedral * 0.08 + pore * 0.35;
      const i = y * size + x;
      height[i] = Math.max(0, Math.min(1, hVal));

      // Satin lacquer (0.42 base, slightly rougher inside open wood pores)
      const roughVal = 0.43 - cathedral * 0.03 - fiberMid * 0.04 - pore * 0.32;
      const rb = clampByte(roughVal * 255);
      const p = i * 4;
      roughness[p] = rb;
      roughness[p + 1] = rb;
      roughness[p + 2] = rb;
      roughness[p + 3] = 255;
    }
  }

  const normalBytes = heightFieldToNormalRgba(height, size, size, 4.2);
  woodMicroCache = {
    normalMap: makeRepeatedDataTexture(normalBytes, size, 2, 2),
    roughnessMap: makeRepeatedDataTexture(roughness, size, 2, 2),
    sizePx: size,
  };
  return woodMicroCache;
}

function stdMat(
  color: THREE.ColorRepresentation,
  roughness = 0.72,
  metalness = 0.04,
  envMapIntensity = 0.65,
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, envMapIntensity });
}

function fabricMat(color: THREE.ColorRepresentation, normalStrength = 0.28): THREE.MeshStandardMaterial {
  const micro = getFabricMicroTextures();
  return new THREE.MeshStandardMaterial({
    color,
    normalMap: micro.normalMap,
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    roughnessMap: micro.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.42,
  });
}

function woodMat(color: THREE.ColorRepresentation, normalStrength = 0.22): THREE.MeshStandardMaterial {
  const micro = getWoodVeneerMicroTextures();
  return new THREE.MeshStandardMaterial({
    color,
    normalMap: micro.normalMap,
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    roughnessMap: micro.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.74,
  });
}

function quartzMat(color: THREE.ColorRepresentation): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.24,
    metalness: 0.05,
    envMapIntensity: 0.9,
  });
}

function iblMirrorMat(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xeef5fa,
    metalness: 0.96,
    roughness: 0.04,
    envMapIntensity: 1.2,
  });
}

function blendColor(
  hexA: THREE.ColorRepresentation,
  hexB: THREE.ColorRepresentation,
  t: number,
  lightnessOffset = 0,
): THREE.Color {
  const c = new THREE.Color(hexA).lerp(new THREE.Color(hexB), t);
  if (lightnessOffset !== 0) c.offsetHSL(0, 0, lightnessOffset);
  return c;
}

function addBox(
  g: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  castShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.008, w), Math.max(0.008, h), Math.max(0.008, d)), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  g.add(m);
  return m;
}

/**
 * Lightweight bevelled box using `RoundedBoxGeometry` locked strictly to `segments = 2`
 * to maintain 60+ FPS inside-view rendering while catching crisp specular edge highlights.
 */
function addRoundedBox(
  g: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  radius = 0.02,
  castShadow = true,
): THREE.Mesh {
  const sw = Math.max(0.01, w);
  const sh = Math.max(0.01, h);
  const sd = Math.max(0.01, d);
  const r = Math.max(0.001, Math.min(radius, sw * 0.46, sh * 0.46, sd * 0.46));
  const m = new THREE.Mesh(new RoundedBoxGeometry(sw, sh, sd, 2, r), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  g.add(m);
  return m;
}

function addCyl(
  g: THREE.Group,
  rTop: number,
  rBot: number,
  h: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  seg = 16,
  castShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  g.add(m);
  return m;
}

/**
 * Build a clean, tactile architectural 3D procedural model for a placed item.
 * Local coordinate convention:
 * - Base rests at y = 0, total height = h
 * - Width spans [-w/2, +w/2] along X
 * - Depth spans [-d/2, +d/2] along Z, where -Z is the BACK (against wall) and +Z is the FRONT
 */
export function buildProceduralItem(kind: ModelKind, item: PlacedItem): THREE.Group {
  const g = new THREE.Group();
  const w = Math.max(0.1, item.width);
  const d = Math.max(0.03, item.depth);
  const h = Math.max(0.01, item.height);

  const secHex = item.secondaryColor ?? '#6d5846';
  const priStd = stdMat(item.color, 0.72, 0.04);
  const secStd = stdMat(secHex, 0.62, 0.06);
  const priFabric = fabricMat(item.color, 0.3);
  const secWood = woodMat(secHex, 0.24);
  const priWood = woodMat(item.color, 0.22);
  const accentFabric = fabricMat(blendColor(item.color, secHex, 0.64, 0.03), 0.32);

  const darkMetal = stdMat('#272b30', 0.34, 0.78, 0.9);
  const shadowReveal = stdMat('#1c1917', 0.9, 0.05, 0.2);
  const chrome = stdMat('#d4dbe2', 0.16, 0.9, 1.1);
  const brushedSteel = stdMat('#aeb6be', 0.28, 0.82, 0.95);
  const brass = stdMat('#bfa06a', 0.28, 0.78, 1.0);
  const fabricWhite = fabricMat('#f5f2eb', 0.24);
  const ceramicWhite = stdMat('#f6f8fa', 0.18, 0.04, 0.85);

  switch (kind) {
    case 'bed': {
      const legH = 0.07;
      const baseH = 0.28;
      const mattH = 0.23;
      const headT = 0.1;

      // Tapered recessed legs + bevelled timber platform base
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.024, 0.016, legH, sx * (w / 2 - 0.08), legH / 2, sz * (d / 2 - 0.09), darkMetal, 10);
        }
      }
      addRoundedBox(g, w, baseH - legH, d - headT, 0, legH + (baseH - legH) / 2, headT / 2, secWood, 0.022);

      // Bevelled headboard surround at -Z + channelled upholstered headboard cushion panels
      addRoundedBox(g, w + 0.04, h, headT * 0.62, 0, h / 2, -d / 2 + headT * 0.31, secWood, 0.02);
      const panelCount = w >= 1.7 ? 4 : 3;
      const innerHeadW = w - 0.08;
      const panelGap = 0.014;
      const panelW = (innerHeadW - panelGap * (panelCount - 1)) / panelCount;
      const panelH = Math.max(0.28, h - baseH + 0.06);
      const headCushionMat = fabricMat(blendColor(item.color, secHex, 0.28, -0.02), 0.3);
      for (let i = 0; i < panelCount; i++) {
        const px = -innerHeadW / 2 + panelW / 2 + i * (panelW + panelGap);
        addRoundedBox(
          g,
          panelW,
          panelH,
          headT * 0.52,
          px,
          baseH + panelH / 2 - 0.04,
          -d / 2 + headT * 0.74,
          headCushionMat,
          0.026,
        );
      }

      // Rounded plush mattress
      const mattW = w - 0.05;
      const mattD = d - headT - 0.04;
      addRoundedBox(g, mattW, mattH, mattD, 0, baseH + mattH / 2, headT / 2, fabricWhite, 0.045);

      // Plump rounded duvet / comforter + folded sheet turn-down collar
      const duvetD = (d - headT) * 0.7;
      const duvetY = baseH + mattH + 0.036;
      addRoundedBox(g, w - 0.01, 0.095, duvetD, 0, duvetY, d / 2 - duvetD / 2 - 0.01, priFabric, 0.038);
      addRoundedBox(
        g,
        w - 0.02,
        0.045,
        0.16,
        0,
        duvetY + 0.032,
        d / 2 - duvetD + 0.07,
        fabricWhite,
        0.02,
      );

      // Draped bed runner / throw blanket across foot of bed (top + side drape overhangs)
      const runnerD = Math.min(0.52, duvetD * 0.38);
      const runnerZ = d / 2 - runnerD / 2 - 0.09;
      addRoundedBox(g, w + 0.015, 0.032, runnerD, 0, duvetY + 0.048, runnerZ, accentFabric, 0.014);
      for (const sx of [-1, 1]) {
        addRoundedBox(
          g,
          0.026,
          0.17,
          runnerD - 0.02,
          sx * (w / 2 + 0.002),
          baseH + mattH - 0.02,
          runnerZ,
          accentFabric,
          0.012,
        );
      }

      // Sleeping pillows + angled plump accent cushions near headboard
      const pilW = Math.min(0.68, (w - 0.26) / 2);
      for (const sx of [-1, 1]) {
        const px = sx * (pilW / 2 + 0.045);
        const sleepPil = addRoundedBox(
          g,
          pilW,
          0.14,
          0.38,
          px,
          baseH + mattH + 0.075,
          -d / 2 + headT + 0.22,
          fabricWhite,
          0.055,
        );
        sleepPil.rotation.x = 0.16;

        const accPil = addRoundedBox(
          g,
          Math.min(0.44, pilW * 0.68),
          0.13,
          0.28,
          px * 0.88,
          baseH + mattH + 0.085,
          -d / 2 + headT + 0.4,
          accentFabric,
          0.048,
        );
        accPil.rotation.x = 0.24;
      }
      break;
    }

    case 'nightstand': {
      const legH = 0.12;
      const bodyH = h - legH;
      addRoundedBox(g, w, bodyH, d, 0, legH + bodyH / 2, 0, priWood, 0.016);
      addBox(g, w - 0.03, bodyH - 0.04, 0.01, 0, legH + bodyH / 2, d / 2 - 0.002, shadowReveal, false);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.016, 0.011, legH, sx * (w / 2 - 0.045), legH / 2, sz * (d / 2 - 0.045), darkMetal, 8);
        }
      }
      // Two bevelled drawer fronts + sleek brass pulls on +Z
      const drH = bodyH * 0.43;
      for (const frac of [0.27, 0.73]) {
        addRoundedBox(g, w - 0.036, drH, 0.02, 0, legH + bodyH * frac, d / 2 + 0.008, priWood, 0.007);
        addRoundedBox(g, Math.min(0.13, w * 0.34), 0.014, 0.022, 0, legH + bodyH * frac + drH * 0.24, d / 2 + 0.022, brass, 0.005);
      }
      // Warm bedside table lamp
      addCyl(g, 0.048, 0.058, 0.024, 0, h + 0.012, -0.02, brass, 14);
      addCyl(g, 0.012, 0.016, 0.16, 0, h + 0.09, -0.02, brass, 10);
      const shadeMat = new THREE.MeshStandardMaterial({
        color: item.secondaryColor ?? '#f6ecda',
        roughness: 0.88,
        emissive: 0xffd296,
        emissiveIntensity: 0.22,
      });
      addCyl(g, 0.082, 0.116, 0.15, 0, h + 0.22, -0.02, shadeMat, 16);
      break;
    }

    case 'wardrobe': {
      const plinthH = 0.08;
      addBox(g, w - 0.02, plinthH, d - 0.035, 0, plinthH / 2, -0.018, secWood);
      addRoundedBox(g, w, h - plinthH, d - 0.024, 0, plinthH + (h - plinthH) / 2, -0.012, priWood, 0.014);
      // Dark shadow reveal behind shutter joints
      addBox(g, w - 0.03, h - plinthH - 0.03, 0.008, 0, plinthH + (h - plinthH) / 2, d / 2 - 0.014, shadowReveal, false);

      const doors = Math.max(2, Math.round(w / 0.52));
      const gap = 0.012;
      const margin = 0.018;
      const doorW = (w - margin * 2 - gap * (doors - 1)) / doors;
      const hasLoft = h >= 2.25;
      const mainH = hasLoft ? 2.02 : h - plinthH - 0.024;
      const loftH = h - plinthH - mainH - 0.028;

      for (let i = 0; i < doors; i++) {
        const cx = -w / 2 + margin + doorW / 2 + i * (doorW + gap);
        const mainY = plinthH + mainH / 2 + 0.01;
        // Bevelled shaker/fluted shutter door
        addRoundedBox(g, doorW, mainH, 0.022, cx, mainY, d / 2 - 0.003, priWood, 0.007);
        // Subtle vertical shaker/flute trim lines on shutter face
        for (const fx of [-0.28, 0, 0.28]) {
          addBox(g, 0.012, mainH - 0.14, 0.006, cx + doorW * fx, mainY, d / 2 + 0.009, secWood, false);
        }
        // Sleek elongated brass vertical bar pull near meeting stile
        const hx = i % 2 === 0 ? cx + doorW / 2 - 0.045 : cx - doorW / 2 + 0.045;
        addRoundedBox(g, 0.014, 0.34, 0.024, hx, plinthH + 1.04, d / 2 + 0.018, brass, 0.005);

        if (hasLoft && loftH > 0.12) {
          const loftY = plinthH + mainH + 0.022 + loftH / 2;
          addRoundedBox(g, doorW, loftH, 0.022, cx, loftY, d / 2 - 0.003, priWood, 0.007);
          addRoundedBox(g, 0.012, 0.1, 0.018, hx, loftY - loftH * 0.24, d / 2 + 0.015, brass, 0.004);
        }
      }
      break;
    }

    case 'kitchen-base':
    case 'kitchen-hob':
    case 'kitchen-sink': {
      const plinthH = 0.09;
      const topT = 0.036;
      const cabH = h - plinthH - topT;
      const qMat = quartzMat(secHex);

      // Recessed dark toe-kick plinth + cabinet carcass + dark shadow reveal
      addBox(g, w - 0.02, plinthH, d - 0.055, 0, plinthH / 2, -0.026, darkMetal);
      addRoundedBox(g, w, cabH, d - 0.024, 0, plinthH + cabH / 2, -0.012, priWood, 0.01);
      addBox(g, w - 0.03, cabH - 0.02, 0.008, 0, plinthH + cabH / 2, d / 2 - 0.012, shadowReveal, false);

      // Bevelled quartz countertop slab + rear stone backsplash upstand lip
      addRoundedBox(g, w + 0.012, topT, d + 0.018, 0, h - topT / 2, 0.006, qMat, 0.009);
      addRoundedBox(g, w + 0.01, 0.075, 0.018, 0, h + 0.037, -d / 2 + 0.009, qMat, 0.005);

      // Bevelled top drawer fascia & lower shutter doors along +Z
      const bays = Math.max(2, Math.round(w / 0.6));
      const gap = 0.01;
      const margin = 0.014;
      const bayW = (w - margin * 2 - gap * (bays - 1)) / bays;
      const topDrawerH = cabH * 0.25;
      const lowerDoorH = cabH - topDrawerH - 0.024;
      for (let i = 0; i < bays; i++) {
        const cx = -w / 2 + margin + bayW / 2 + i * (bayW + gap);
        const lowerY = plinthH + 0.008 + lowerDoorH / 2;
        const upperY = plinthH + lowerDoorH + 0.018 + topDrawerH / 2;
        addRoundedBox(g, bayW, lowerDoorH, 0.02, cx, lowerY, d / 2 - 0.002, priWood, 0.006);
        addRoundedBox(g, bayW, topDrawerH, 0.02, cx, upperY, d / 2 - 0.002, priWood, 0.006);
        // Sleek brushed profile edge pulls
        const pullW = Math.min(0.18, bayW * 0.42);
        addRoundedBox(g, pullW, 0.01, 0.018, cx, upperY + topDrawerH * 0.32, d / 2 + 0.014, brushedSteel, 0.003);
        addRoundedBox(g, pullW, 0.01, 0.018, cx, lowerY + lowerDoorH * 0.42, d / 2 + 0.014, brushedSteel, 0.003);
      }

      if (kind === 'kitchen-hob') {
        // Bevelled black tempered-glass 4-burner hob + cast-iron pan supports + rotary knobs
        const hobW = Math.min(0.74, w * 0.46);
        const hobGlass = stdMat('#14171a', 0.12, 0.25, 1.0);
        const castIron = stdMat('#232528', 0.68, 0.55, 0.5);
        addRoundedBox(g, hobW, 0.016, 0.48, 0, h + 0.008, 0.02, hobGlass, 0.006);
        for (const bx of [-hobW * 0.25, hobW * 0.25]) {
          for (const bz of [-0.11, 0.1]) {
            addCyl(g, 0.048, 0.054, 0.014, bx, h + 0.02, bz + 0.01, brass, 14);
            addCyl(g, 0.032, 0.032, 0.018, bx, h + 0.023, bz + 0.01, castIron, 12);
            // Crossed cast-iron pan support grates
            addRoundedBox(g, 0.15, 0.014, 0.014, bx, h + 0.026, bz + 0.01, castIron, 0.003);
            addRoundedBox(g, 0.014, 0.014, 0.15, bx, h + 0.026, bz + 0.01, castIron, 0.003);
          }
        }
        for (let k = 0; k < 4; k++) {
          const kx = -0.09 + k * 0.06;
          addCyl(g, 0.011, 0.012, 0.014, kx, h + 0.02, 0.22, brushedSteel, 10);
        }

        // Overhead chimney extractor hood with baffle filter & warm task LED bar
        const hoodY = h + 0.72;
        const hoodW = Math.min(0.78, hobW + 0.08);
        addRoundedBox(g, hoodW, 0.085, 0.46, 0, hoodY, -d / 2 + 0.24, darkMetal, 0.012);
        addBox(g, hoodW - 0.1, 0.01, 0.32, 0, hoodY - 0.041, -d / 2 + 0.24, brushedSteel, false);
        const hoodLed = new THREE.MeshStandardMaterial({
          color: 0xfff0d4,
          emissive: 0xffd699,
          emissiveIntensity: 0.75,
          roughness: 0.3,
        });
        addBox(g, hoodW * 0.65, 0.008, 0.028, 0, hoodY - 0.043, -d / 2 + 0.41, hoodLed, false);
        addRoundedBox(g, 0.28, 0.72, 0.26, 0, hoodY + 0.4, -d / 2 + 0.14, brushedSteel, 0.012);
      } else if (kind === 'kitchen-sink') {
        // Recessed stainless-steel sink basin bowl + basket strainer drain + grooved drainer + mixer tap
        const sx = -w / 2 + Math.min(0.65, w * 0.24);
        const basinW = 0.54;
        const basinD = 0.38;
        const rimW = 0.032;
        const sinkWellMat = stdMat('#4f565e', 0.32, 0.85, 0.9);

        // Recessed inner basin floor + 4 bevelled stainless rim rails creating a true sunken bowl read
        addBox(g, basinW - rimW * 2, 0.008, basinD - rimW * 2, sx, h + 0.003, 0.02, sinkWellMat, false);
        addRoundedBox(g, basinW, 0.016, rimW, sx, h + 0.008, 0.02 - basinD / 2 + rimW / 2, brushedSteel, 0.005);
        addRoundedBox(g, basinW, 0.016, rimW, sx, h + 0.008, 0.02 + basinD / 2 - rimW / 2, brushedSteel, 0.005);
        addRoundedBox(
          g,
          rimW,
          0.016,
          basinD - rimW * 2,
          sx - basinW / 2 + rimW / 2,
          h + 0.008,
          0.02,
          brushedSteel,
          0.005,
        );
        addRoundedBox(
          g,
          rimW,
          0.016,
          basinD - rimW * 2,
          sx + basinW / 2 - rimW / 2,
          h + 0.008,
          0.02,
          brushedSteel,
          0.005,
        );
        // Circular stainless basket strainer drain + dark drain center
        addCyl(g, 0.042, 0.042, 0.006, sx, h + 0.007, -0.03, chrome, 16, false);
        addCyl(g, 0.022, 0.022, 0.008, sx, h + 0.008, -0.03, darkMetal, 12, false);
        // Subtle side drainer board + ribs if counter is wide enough
        if (w >= 1.4) {
          const drainerX = sx + basinW / 2 + 0.16;
          addRoundedBox(g, 0.28, 0.008, basinD - 0.04, drainerX, h + 0.005, 0.02, brushedSteel, 0.003);
          for (const rz of [-0.1, -0.03, 0.04, 0.11]) {
            addBox(g, 0.22, 0.004, 0.01, drainerX, h + 0.01, 0.02 + rz, sinkWellMat, false);
          }
        }
        // Swan-neck single-lever chrome mixer tap
        const tapZ = -basinD / 2 - 0.015;
        addCyl(g, 0.024, 0.026, 0.03, sx, h + 0.02, tapZ, chrome, 12);
        addCyl(g, 0.014, 0.015, 0.28, sx, h + 0.16, tapZ, chrome, 12);
        addRoundedBox(g, 0.024, 0.024, 0.16, sx, h + 0.295, tapZ + 0.07, chrome, 0.01);
        addCyl(g, 0.011, 0.011, 0.035, sx, h + 0.275, tapZ + 0.14, chrome, 10);
        // Mixer side lever
        addCyl(g, 0.005, 0.005, 0.06, sx + 0.032, h + 0.06, tapZ, chrome, 8);
      }
      break;
    }

    case 'kitchen-wall': {
      addRoundedBox(g, w, h, d - 0.022, 0, h / 2, -0.011, priWood, 0.01);
      addBox(g, w - 0.024, h - 0.024, 0.008, 0, h / 2, d / 2 - 0.012, shadowReveal, false);
      const bays = Math.max(2, Math.round(w / 0.55));
      const gap = 0.01;
      const margin = 0.012;
      const bayW = (w - margin * 2 - gap * (bays - 1)) / bays;
      for (let i = 0; i < bays; i++) {
        const cx = -w / 2 + margin + bayW / 2 + i * (bayW + gap);
        addRoundedBox(g, bayW, h - 0.02, 0.02, cx, h / 2, d / 2 - 0.002, priWood, 0.006);
      }
      // Warm emissive under-cabinet LED task strip along recessed underside
      const underLedMat = new THREE.MeshStandardMaterial({
        color: 0xfff1d6,
        emissive: 0xffd699,
        emissiveIntensity: 0.85,
        roughness: 0.28,
      });
      addRoundedBox(g, Math.max(0.08, w - 0.08), 0.012, 0.026, 0, 0.006, d / 4, underLedMat, 0.004, false);
      break;
    }

    case 'kitchen-tall': {
      const plinthH = 0.09;
      addBox(g, w - 0.02, plinthH, d - 0.05, 0, plinthH / 2, -0.024, darkMetal);
      addRoundedBox(g, w, h - plinthH, d - 0.024, 0, plinthH + (h - plinthH) / 2, -0.012, priWood, 0.012);
      addBox(g, w - 0.03, h - plinthH - 0.03, 0.008, 0, plinthH + (h - plinthH) / 2, d / 2 - 0.012, shadowReveal, false);

      // Lower & upper bevelled pantry shutters
      addRoundedBox(g, w - 0.024, 0.62, 0.02, 0, plinthH + 0.32, d / 2 - 0.002, priWood, 0.006);
      const topShutterH = Math.max(0.24, h - 1.79);
      addRoundedBox(g, w - 0.024, topShutterH, 0.02, 0, h - topShutterH / 2 - 0.01, d / 2 - 0.002, priWood, 0.006);
      addRoundedBox(g, Math.min(0.22, w * 0.4), 0.012, 0.018, 0, plinthH + 0.58, d / 2 + 0.014, brushedSteel, 0.003);

      // Built-in oven + microwave dark reflective glass niches
      const ovenGlass = stdMat('#15181c', 0.1, 0.42, 1.05);
      const ovenWindow = stdMat('#0b0d10', 0.08, 0.5, 1.1);
      addRoundedBox(g, w - 0.04, 0.58, 0.026, 0, 1.04, d / 2, ovenGlass, 0.006);
      addRoundedBox(g, w - 0.14, 0.32, 0.008, 0, 1.0, d / 2 + 0.012, ovenWindow, 0.004, false);
      addRoundedBox(g, w - 0.14, 0.016, 0.026, 0, 1.26, d / 2 + 0.022, brushedSteel, 0.005);

      addRoundedBox(g, w - 0.04, 0.38, 0.026, 0, 1.55, d / 2, ovenGlass, 0.006);
      addRoundedBox(g, w - 0.18, 0.2, 0.008, -0.03, 1.54, d / 2 + 0.012, ovenWindow, 0.004, false);
      addRoundedBox(g, w - 0.14, 0.014, 0.024, 0, 1.69, d / 2 + 0.02, brushedSteel, 0.004);

      const clockMat = new THREE.MeshStandardMaterial({
        color: 0xffe2b0,
        emissive: 0xffc978,
        emissiveIntensity: 0.7,
        roughness: 0.3,
      });
      addBox(g, 0.07, 0.018, 0.006, 0, 1.3, d / 2 + 0.014, clockMat, false);
      break;
    }

    case 'fridge': {
      const bodyMat = stdMat(item.color, 0.26, 0.68, 0.95);
      addRoundedBox(g, w, h, d - 0.045, 0, h / 2, -0.022, bodyMat, 0.018);
      addBox(g, w - 0.03, h - 0.04, 0.01, 0, h / 2, d / 2 - 0.032, shadowReveal, false);
      // Upper fridge & lower freezer bevelled doors + recessed vertical handles
      addRoundedBox(g, w - 0.016, h * 0.61, 0.038, 0, h * 0.685, d / 2 - 0.014, bodyMat, 0.012);
      addRoundedBox(g, w - 0.016, h * 0.34, 0.038, 0, h * 0.185, d / 2 - 0.014, bodyMat, 0.012);
      addRoundedBox(g, 0.018, 0.44, 0.028, -w / 2 + 0.055, h * 0.65, d / 2 + 0.014, secStd, 0.006);
      addRoundedBox(g, 0.018, 0.24, 0.028, -w / 2 + 0.055, h * 0.24, d / 2 + 0.014, secStd, 0.006);
      break;
    }

    case 'washer': {
      addRoundedBox(g, w, h, d, 0, h / 2, 0, priStd, 0.018);
      // Control fascia, detergent drawer & rotary program dial on +Z
      addRoundedBox(g, w - 0.024, 0.13, 0.018, 0, h - 0.08, d / 2 + 0.006, secStd, 0.006);
      addCyl(g, 0.024, 0.024, 0.018, 0, h - 0.08, d / 2 + 0.018, chrome, 14).rotation.x = Math.PI / 2;
      const drumGlass = stdMat('#181d24', 0.12, 0.45, 1.0);
      const drum = new THREE.Mesh(
        new THREE.CylinderGeometry(w * 0.31, w * 0.31, 0.036, 22).rotateX(Math.PI / 2),
        drumGlass,
      );
      drum.position.set(0, h * 0.45, d / 2 + 0.008);
      g.add(drum);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(w * 0.31, 0.022, 10, 24), chrome);
      ring.position.set(0, h * 0.45, d / 2 + 0.024);
      g.add(ring);
      break;
    }

    case 'sofa': {
      const legH = 0.12;
      const seatH = 0.43;
      const armW = 0.16;
      const backT = 0.18;

      // Bevelled timber plinth + tapered legs with brass ferrules
      addRoundedBox(g, w - 0.02, 0.11, d - 0.02, 0, legH + 0.055, 0, secWood, 0.018);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.026, 0.016, legH, sx * (w / 2 - 0.085), legH / 2, sz * (d / 2 - 0.085), secWood, 10);
        }
      }
      // Upholstered lower deck
      addRoundedBox(g, w - armW * 2 + 0.02, 0.09, d - 0.02, 0, legH + 0.13, 0, priFabric, 0.02);
      // Sculpted rounded armrests
      const armH = seatH + 0.19 - legH;
      addRoundedBox(g, armW, armH, d, -w / 2 + armW / 2, legH + armH / 2 + 0.02, 0, priFabric, 0.045);
      addRoundedBox(g, armW, armH, d, w / 2 - armW / 2, legH + armH / 2 + 0.02, 0, priFabric, 0.045);
      // Rounded outer backrest
      addRoundedBox(g, w - armW * 0.4, h - legH - 0.04, backT, 0, legH + (h - legH) / 2, -d / 2 + backT / 2, priFabric, 0.04);

      // Plump rounded seat cushions & slightly angled back cushions
      const innerW = w - armW * 2;
      const seats = Math.max(2, Math.round(innerW / 0.64));
      const gap = 0.012;
      const cw = (innerW - gap * (seats - 1)) / seats;
      for (let i = 0; i < seats; i++) {
        const cx = -innerW / 2 + cw / 2 + i * (cw + gap);
        addRoundedBox(g, cw, 0.165, d - backT + 0.01, cx, legH + 0.245, backT / 2, priFabric, 0.046);
        const backCush = addRoundedBox(
          g,
          cw - 0.01,
          h - seatH + 0.01,
          0.165,
          cx,
          seatH + (h - seatH) / 2,
          -d / 2 + backT + 0.075,
          priFabric,
          0.05,
        );
        backCush.rotation.x = -0.1;
      }

      // Accent throw cushions nestled at each armrest
      for (const sx of [-1, 1]) {
        const throwCush = addRoundedBox(
          g,
          0.34,
          0.32,
          0.12,
          sx * (innerW / 2 - 0.16),
          seatH + 0.15,
          -d / 2 + backT + 0.18,
          accentFabric,
          0.044,
        );
        throwCush.rotation.y = -sx * 0.38;
        throwCush.rotation.z = sx * 0.14;
      }
      break;
    }

    case 'l-sofa': {
      const legH = 0.11;
      const mainD = Math.min(0.9, d * 0.56);
      const chaiseW = Math.min(0.92, w * 0.4);
      const armW = 0.16;
      const backT = 0.18;
      // Chaise wing sits on local -X by default ('left'), or local +X when chaiseSide === 'right'
      const cs = item.chaiseSide === 'right' ? 1 : -1;

      // Bevelled wood plinth frames under main run & chaise wing
      addRoundedBox(g, w - 0.03, 0.09, mainD - 0.03, 0, legH + 0.045, -d / 2 + mainD / 2, secWood, 0.016);
      addRoundedBox(
        g,
        chaiseW - 0.03,
        0.09,
        d - mainD + 0.02,
        cs * (w / 2 - chaiseW / 2),
        legH + 0.045,
        -d / 2 + mainD + (d - mainD) / 2,
        secWood,
        0.016,
      );

      // Upholstered lower base + sculpted rounded outer backrest & armrests
      addRoundedBox(g, w - armW, 0.13, mainD - 0.02, 0, legH + 0.14, -d / 2 + mainD / 2, priFabric, 0.025);
      addRoundedBox(
        g,
        chaiseW - armW * 0.5,
        0.13,
        d - mainD,
        cs * (w / 2 - chaiseW / 2 - armW * 0.15),
        legH + 0.14,
        -d / 2 + mainD + (d - mainD) / 2,
        priFabric,
        0.025,
      );
      addRoundedBox(g, w, h - legH - 0.03, backT, 0, legH + (h - legH) / 2, -d / 2 + backT / 2, priFabric, 0.042);
      addRoundedBox(g, armW, 0.5, d * 0.72, cs * (w / 2 - armW / 2), legH + 0.27, -d / 2 + d * 0.36, priFabric, 0.044);
      addRoundedBox(g, armW, 0.5, mainD, -cs * (w / 2 - armW / 2), legH + 0.27, -d / 2 + mainD / 2, priFabric, 0.044);

      // Plump rounded seat cushions on non-chaise bays + elongated rounded chaise cushion
      const nonChaiseW = w - chaiseW - armW;
      const mainSeats = Math.max(2, Math.round(nonChaiseW / 0.62));
      const seatGap = 0.012;
      const seatW = (nonChaiseW - seatGap * (mainSeats - 1)) / mainSeats;
      const startX = cs === 1 ? -w / 2 + armW : -w / 2 + chaiseW;
      for (let i = 0; i < mainSeats; i++) {
        const sx = startX + seatW / 2 + i * (seatW + seatGap);
        addRoundedBox(
          g,
          seatW,
          0.155,
          mainD - backT + 0.02,
          sx,
          legH + 0.265,
          -d / 2 + backT + (mainD - backT) / 2 + 0.01,
          priFabric,
          0.045,
        );
      }
      const chaiseInnerW = chaiseW - armW;
      const chaiseCenterX = cs * (w / 2 - armW - chaiseInnerW / 2);
      addRoundedBox(
        g,
        chaiseInnerW - 0.01,
        0.155,
        d - backT + 0.01,
        chaiseCenterX,
        legH + 0.265,
        -d / 2 + backT + (d - backT) / 2,
        priFabric,
        0.048,
      );

      // Plump rounded bouclé back cushions
      for (let i = 0; i < 3; i++) {
        const cx = -w / 2 + armW + ((w - armW * 2) / 3) * (i + 0.5);
        const bc = addRoundedBox(
          g,
          (w - armW * 2) / 3 - 0.03,
          0.35,
          0.16,
          cx,
          legH + 0.5,
          -d / 2 + backT + 0.08,
          fabricWhite,
          0.052,
        );
        bc.rotation.x = -0.1;
      }

      // Accent throw cushions at both corners + folded throw blanket on chaise foot
      for (const side of [-1, 1]) {
        const tc = addRoundedBox(
          g,
          0.34,
          0.31,
          0.12,
          side * (w / 2 - armW - 0.17),
          legH + 0.48,
          -d / 2 + backT + 0.19,
          accentFabric,
          0.042,
        );
        tc.rotation.y = -side * 0.4;
        tc.rotation.z = side * 0.12;
      }
      addRoundedBox(
        g,
        chaiseInnerW + 0.01,
        0.03,
        0.32,
        chaiseCenterX,
        legH + 0.35,
        d / 2 - 0.24,
        accentFabric,
        0.014,
      );

      // Tapered wood legs
      for (const [lx, lz] of [
        [-w / 2 + 0.085, -d / 2 + 0.085],
        [w / 2 - 0.085, -d / 2 + 0.085],
        [-cs * (w / 2 - 0.085), -d / 2 + mainD - 0.085],
        [cs * (w / 2 - 0.085), d / 2 - 0.085],
        [cs * (w / 2 - chaiseW + 0.085), d / 2 - 0.085],
      ]) {
        addCyl(g, 0.025, 0.016, legH, lx, legH / 2, lz, secWood, 10);
      }
      break;
    }

    case 'armchair': {
      const legH = 0.16;
      addRoundedBox(g, w - 0.06, 0.07, d - 0.06, 0, legH + 0.035, 0, secWood, 0.016);
      addRoundedBox(g, w - 0.18, 0.16, d - 0.15, 0, legH + 0.14, 0.04, priFabric, 0.044);
      const back = addRoundedBox(
        g,
        w - 0.04,
        h - legH - 0.06,
        0.16,
        0,
        legH + (h - legH) / 2 + 0.02,
        -d / 2 + 0.09,
        priFabric,
        0.048,
      );
      back.rotation.x = -0.08;
      addRoundedBox(g, 0.115, 0.38, d - 0.05, -w / 2 + 0.058, legH + 0.23, 0.01, priFabric, 0.038);
      addRoundedBox(g, 0.115, 0.38, d - 0.05, w / 2 - 0.058, legH + 0.23, 0.01, priFabric, 0.038);
      // Accent lumbar throw cushion
      const lumbar = addRoundedBox(g, (w - 0.24) * 0.72, 0.2, 0.1, 0, legH + 0.31, -d / 2 + 0.2, accentFabric, 0.036);
      lumbar.rotation.x = -0.14;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.022, 0.014, legH, sx * (w / 2 - 0.08), legH / 2, sz * (d / 2 - 0.08), secWood, 10);
        }
      }
      break;
    }

    case 'coffee-table':
    case 'side-table': {
      const topT = 0.042;
      addRoundedBox(g, w, topT, d, 0, h - topT / 2, 0, priWood, 0.016);
      addRoundedBox(g, w - 0.12, 0.022, d - 0.12, 0, h * 0.34, 0, secWood, 0.008);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.022, 0.015, h - topT, sx * (w / 2 - 0.065), (h - topT) / 2, sz * (d / 2 - 0.065), secWood, 10);
        }
      }
      if (kind === 'coffee-table' && w >= 0.7) {
        // Subtle styled coffee-table art book & small ceramic bowl
        addRoundedBox(g, 0.24, 0.024, 0.18, -w * 0.14, h + 0.012, 0.01, fabricWhite, 0.005);
        addCyl(g, 0.055, 0.038, 0.04, w * 0.16, h + 0.02, -0.02, ceramicWhite, 14);
      }
      break;
    }

    case 'pouf': {
      const side = Math.min(w, d);
      const r = side * 0.46;
      addCyl(g, r * 0.86, r * 0.88, 0.045, 0, 0.022, 0, secWood, 20);
      addCyl(g, r * 0.98, r * 0.95, (h - 0.045) * 0.72, 0, 0.045 + ((h - 0.045) * 0.72) / 2, 0, priFabric, 24);
      // Plump rounded cushion crown + piping seam
      addRoundedBox(g, side * 0.88, (h - 0.045) * 0.42, side * 0.88, 0, h - (h - 0.045) * 0.21, 0, priFabric, side * 0.2);
      const piping = new THREE.Mesh(new THREE.TorusGeometry(r * 0.96, 0.009, 8, 24).rotateX(Math.PI / 2), accentFabric);
      piping.position.set(0, 0.045 + (h - 0.045) * 0.68, 0);
      g.add(piping);
      break;
    }

    case 'tv-unit': {
      const legH = 0.12;
      const topT = 0.026;
      const bodyH = h - legH;
      addRoundedBox(g, w, bodyH, d, 0, legH + bodyH / 2, 0, priWood, 0.014);
      addBox(g, w - 0.03, bodyH - 0.04, 0.008, 0, legH + bodyH / 2, d / 2 - 0.004, shadowReveal, false);
      // Bevelled stone/matte top slab
      addRoundedBox(g, w + 0.02, topT, d + 0.014, 0, h + topT / 2, 0.002, quartzMat(secHex), 0.008);

      const drawers = Math.max(2, Math.round(w / 0.58));
      const gap = 0.012;
      const margin = 0.018;
      const dw = (w - margin * 2 - gap * (drawers - 1)) / drawers;
      for (let i = 0; i < drawers; i++) {
        const cx = -w / 2 + margin + dw / 2 + i * (dw + gap);
        const cy = legH + bodyH / 2;
        addRoundedBox(g, dw, bodyH - 0.044, 0.02, cx, cy, d / 2 + 0.008, priWood, 0.007);
        // Subtle fluted vertical ribs across drawer front + sleek brass edge pull
        const ribs = Math.max(3, Math.round(dw / 0.09));
        for (let rIdx = 1; rIdx < ribs; rIdx++) {
          const rx = cx - dw / 2 + (dw * rIdx) / ribs;
          addBox(g, 0.006, bodyH - 0.07, 0.005, rx, cy, d / 2 + 0.019, shadowReveal, false);
        }
        addRoundedBox(g, Math.min(0.14, dw * 0.32), 0.01, 0.018, cx, legH + bodyH - 0.034, d / 2 + 0.02, brass, 0.003);
      }

      for (const sx of [-1, 1]) {
        addRoundedBox(g, 0.032, legH, d - 0.08, sx * (w / 2 - 0.12), legH / 2, 0, darkMetal, 0.006);
      }

      // TV console styling: sleek matte-black soundbar + stacked hardcover art books
      const sbW = Math.min(0.88, w * 0.48);
      addRoundedBox(g, sbW, 0.048, 0.082, 0, h + topT + 0.024, -d * 0.1, darkMetal, 0.014);
      if (w >= 1.4) {
        const bx = w / 2 - 0.24;
        addRoundedBox(g, 0.24, 0.024, 0.17, bx, h + topT + 0.012, 0.02, fabricWhite, 0.004);
        addRoundedBox(g, 0.2, 0.02, 0.14, bx - 0.01, h + topT + 0.034, 0.02, accentFabric, 0.004);
      }
      break;
    }

    case 'tv': {
      // Wall-mount slim bracket + bevelled OLED bezel + glossy dark screen on +Z
      const panelD = Math.min(0.036, d);
      addBox(g, w * 0.35, h * 0.3, 0.014, 0, h / 2, -d / 2 + 0.007, darkMetal, false);
      addRoundedBox(g, w, h, panelD, 0, h / 2, -d / 2 + 0.014 + panelD / 2, priStd, 0.008);
      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x0e1217,
        roughness: 0.1,
        metalness: 0.42,
        envMapIntensity: 1.05,
      });
      addBox(g, w - 0.024, h - 0.024, 0.008, 0, h / 2, -d / 2 + 0.014 + panelD + 0.003, screenMat, false);
      break;
    }

    case 'dining-table': {
      const topT = 0.042;
      addRoundedBox(g, w, topT, d, 0, h - topT / 2, 0, priWood, 0.016);
      // Recessed apron frame + tapered timber legs
      addBox(g, w - 0.22, 0.055, d - 0.2, 0, h - topT - 0.028, 0, priWood);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.034, 0.022, h - topT, sx * (w / 2 - 0.1), (h - topT) / 2, sz * (d / 2 - 0.085), priWood, 10);
        }
      }
      // Subtle centerpiece runner & ceramic bowl
      addRoundedBox(g, Math.min(1.1, w * 0.58), 0.006, 0.26, 0, h + 0.003, 0, accentFabric, 0.003);
      addCyl(g, 0.11, 0.07, 0.05, 0, h + 0.03, 0, ceramicWhite, 16);

      // 6 upholstered dining chairs tucked neatly around table
      const chairFabric = fabricMat(secHex, 0.28);
      const addChair = (cx: number, cz: number, rotY: number) => {
        const cg = new THREE.Group();
        cg.position.set(cx, 0, cz);
        cg.rotation.y = rotY;
        addRoundedBox(cg, 0.44, 0.06, 0.43, 0, 0.45, 0, chairFabric, 0.022);
        const cBack = addRoundedBox(cg, 0.43, 0.36, 0.05, 0, 0.69, -0.195, chairFabric, 0.022);
        cBack.rotation.x = -0.08;
        for (const lx of [-0.18, 0.18]) {
          for (const lz of [-0.18, 0.18]) {
            addCyl(cg, 0.018, 0.012, 0.43, lx, 0.215, lz, priWood, 8);
          }
        }
        g.add(cg);
      };
      const spacing = w / 3.4;
      for (const sx of [-spacing, 0, spacing]) {
        addChair(sx, -d / 2 - 0.14, 0);
        addChair(sx, d / 2 + 0.14, Math.PI);
      }
      break;
    }

    case 'desk': {
      const topT = 0.034;
      addRoundedBox(g, w, topT, d, 0, h - topT / 2, 0, priWood, 0.012);
      addRoundedBox(g, 0.036, h - topT, d - 0.04, -w / 2 + 0.04, (h - topT) / 2, 0, darkMetal, 0.006);
      // Bevelled drawer pedestal on +X side
      const pedW = Math.min(0.36, w * 0.36);
      const pedX = w / 2 - pedW / 2 - 0.02;
      addRoundedBox(g, pedW, h - topT, d - 0.04, pedX, (h - topT) / 2, 0, priWood, 0.01);
      for (const frac of [0.34, 0.72]) {
        addRoundedBox(g, pedW - 0.03, (h - topT) * 0.32, 0.018, pedX, (h - topT) * frac, d / 2 - 0.012, priWood, 0.005);
        addRoundedBox(g, 0.09, 0.012, 0.018, pedX, (h - topT) * frac + 0.04, d / 2 + 0.002, brass, 0.003);
      }

      // Tucked ergonomic task chair on +Z side
      const chairFabric = fabricMat(secHex, 0.28);
      const cg = new THREE.Group();
      cg.position.set(-0.1, 0, d / 2 + 0.18);
      addRoundedBox(cg, 0.44, 0.06, 0.43, 0, 0.45, 0, chairFabric, 0.024);
      const back = addRoundedBox(cg, 0.41, 0.38, 0.05, 0, 0.68, 0.195, chairFabric, 0.024);
      back.rotation.x = 0.08;
      addCyl(cg, 0.026, 0.026, 0.43, 0, 0.22, 0, darkMetal, 10);
      addCyl(cg, 0.22, 0.22, 0.026, 0, 0.016, 0, darkMetal, 14);
      g.add(cg);
      break;
    }

    case 'shoe-rack': {
      const legH = 0.1;
      const topT = 0.024;
      const bodyH = h - legH;
      addRoundedBox(g, w, bodyH, d, 0, legH + bodyH / 2, 0, priWood, 0.012);
      addBox(g, w - 0.03, bodyH - 0.04, 0.008, 0, legH + bodyH / 2, d / 2 - 0.004, shadowReveal, false);
      addRoundedBox(g, w + 0.02, topT, d + 0.018, 0, h + topT / 2, 0.002, quartzMat(secHex), 0.008);

      const doors = Math.max(2, Math.round(w / 0.45));
      const gap = 0.012;
      const margin = 0.018;
      const dw = (w - margin * 2 - gap * (doors - 1)) / doors;
      for (let i = 0; i < doors; i++) {
        const cx = -w / 2 + margin + dw / 2 + i * (dw + gap);
        const cy = legH + bodyH / 2;
        addRoundedBox(g, dw, bodyH - 0.044, 0.02, cx, cy, d / 2 + 0.008, priWood, 0.007);
        // Breathable horizontal louvre/flute slats + sleek brass pull
        for (const fy of [-0.24, 0, 0.24]) {
          addBox(g, dw - 0.06, 0.007, 0.006, cx, cy + bodyH * fy, d / 2 + 0.019, shadowReveal, false);
        }
        const hx = i % 2 === 0 ? cx + dw / 2 - 0.038 : cx - dw / 2 + 0.038;
        addRoundedBox(g, 0.012, 0.14, 0.02, hx, cy + bodyH * 0.16, d / 2 + 0.02, brass, 0.004);
      }
      for (const sx of [-1, 1]) {
        addRoundedBox(g, 0.032, legH, d - 0.07, sx * (w / 2 - 0.08), legH / 2, 0, darkMetal, 0.006);
      }
      // Small catch-all key tray on console top
      addRoundedBox(g, 0.24, 0.016, 0.13, -w * 0.22, h + topT + 0.008, 0, brass, 0.006);
      break;
    }

    case 'vanity': {
      // Floating bevelled wood vanity cabinet + stone counter + rounded ceramic basin + backlit IBL mirror
      const floatY = 0.26;
      const topT = 0.032;
      const cabH = h - floatY - topT;
      addRoundedBox(g, w, cabH, d, 0, floatY + cabH / 2, 0, priWood, 0.012);
      addBox(g, w - 0.03, cabH - 0.03, 0.008, 0, floatY + cabH / 2, d / 2 - 0.004, shadowReveal, false);

      const drH = (cabH - 0.036) / 2;
      for (let rIdx = 0; rIdx < 2; rIdx++) {
        const dy = floatY + 0.014 + drH / 2 + rIdx * (drH + 0.01);
        addRoundedBox(g, w - 0.03, drH, 0.018, 0, dy, d / 2 + 0.008, priWood, 0.006);
        addRoundedBox(g, Math.min(0.18, w * 0.34), 0.01, 0.018, 0, dy + drH * 0.3, d / 2 + 0.02, brass, 0.003);
      }

      addRoundedBox(g, w + 0.02, topT, d + 0.02, 0, h - topT / 2, 0.004, quartzMat(secHex), 0.008);

      // Contoured rounded ceramic vessel basin + recessed well + chrome pop-up drain
      const basinW = Math.min(0.44, w * 0.72);
      const basinD = Math.min(0.31, d * 0.7);
      const basinH = 0.115;
      addRoundedBox(g, basinW, basinH, basinD, 0, h + basinH / 2 - 0.004, 0.03, ceramicWhite, 0.05);
      addRoundedBox(
        g,
        basinW - 0.048,
        0.018,
        basinD - 0.048,
        0,
        h + basinH - 0.012,
        0.03,
        stdMat('#dfe5ec', 0.24, 0.05),
        0.035,
        false,
      );
      addCyl(g, 0.02, 0.02, 0.008, 0, h + basinH - 0.004, 0.03, chrome, 14, false);

      // Tall single-lever chrome basin mixer faucet
      const tapZ = -basinD / 2 - 0.025;
      addCyl(g, 0.018, 0.02, 0.19, 0, h + 0.095, tapZ, chrome, 12);
      addRoundedBox(g, 0.022, 0.02, 0.11, 0, h + 0.185, tapZ + 0.045, chrome, 0.008);
      addRoundedBox(g, 0.016, 0.01, 0.07, 0, h + 0.205, tapZ + 0.015, chrome, 0.004);

      // Wall-mounted illuminated mirror (-Z) with warm backlit halo rim + reflective IBL mirror glass
      const mirW = w * 0.9;
      const mirH = 0.74;
      const mirY = h + 0.56;
      const haloMat = new THREE.MeshStandardMaterial({
        color: 0xfff0d2,
        emissive: 0xffdca8,
        emissiveIntensity: 0.8,
        roughness: 0.35,
      });
      addRoundedBox(g, mirW + 0.026, mirH + 0.026, 0.01, 0, mirY, -d / 2 + 0.008, haloMat, 0.022, false);
      addRoundedBox(g, mirW, mirH, 0.016, 0, mirY, -d / 2 + 0.018, brass, 0.018, false);
      addRoundedBox(g, mirW - 0.024, mirH - 0.024, 0.008, 0, mirY, -d / 2 + 0.025, iblMirrorMat(), 0.014, false);
      break;
    }

    case 'wc': {
      // Concealed cistern wall ledge + chrome dual-flush actuator plate
      const cistD = 0.14;
      addRoundedBox(g, w + 0.06, 0.86, cistD, 0, 0.43, -d / 2 + cistD / 2, quartzMat(secHex), 0.012);
      addRoundedBox(g, 0.21, 0.14, 0.012, 0, 0.72, -d / 2 + cistD + 0.006, chrome, 0.008, false);
      addRoundedBox(g, 0.075, 0.075, 0.008, -0.044, 0.72, -d / 2 + cistD + 0.012, brushedSteel, 0.006, false);
      addRoundedBox(g, 0.052, 0.075, 0.008, 0.048, 0.72, -d / 2 + cistD + 0.012, chrome, 0.006, false);

      // Realistic contoured wall-hung ceramic WC bowl + recessed inner rim + bevelled soft-close seat/lid
      const bowlD = d - cistD;
      const bowlZ = -d / 2 + cistD + bowlD * 0.48;
      addCyl(g, w * 0.44, w * 0.33, 0.26, 0, 0.21, bowlZ - 0.01, ceramicWhite, 20);
      addRoundedBox(g, w * 0.94, 0.14, bowlD * 0.96, 0, 0.33, bowlZ, ceramicWhite, w * 0.4);
      addRoundedBox(
        g,
        w * 0.72,
        0.02,
        bowlD * 0.7,
        0,
        0.398,
        bowlZ + 0.015,
        stdMat('#dde4ec', 0.2, 0.05),
        w * 0.28,
        false,
      );
      addRoundedBox(g, w * 0.93, 0.028, bowlD * 0.94, 0, 0.415, bowlZ, ceramicWhite, w * 0.38);
      break;
    }

    case 'balcony-chair': {
      const legH = 0.36;
      addRoundedBox(g, w, 0.065, d, 0, legH, 0, priWood, 0.014);
      addRoundedBox(g, w - 0.07, 0.095, d - 0.09, 0, legH + 0.075, 0.025, fabricMat(secHex, 0.3), 0.032);
      const back = addRoundedBox(
        g,
        w,
        h - legH - 0.02,
        0.065,
        0,
        legH + (h - legH) / 2,
        -d / 2 + 0.045,
        priWood,
        0.016,
      );
      back.rotation.x = -0.08;
      const backCush = addRoundedBox(
        g,
        w - 0.09,
        (h - legH) * 0.68,
        0.075,
        0,
        legH + (h - legH) * 0.54,
        -d / 2 + 0.1,
        fabricMat(secHex, 0.3),
        0.028,
      );
      backCush.rotation.x = -0.1;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.02, 0.014, legH, sx * (w / 2 - 0.055), legH / 2, sz * (d / 2 - 0.055), darkMetal, 10);
        }
      }
      break;
    }

    case 'balcony-table': {
      const r = Math.min(w, d) / 2;
      addCyl(g, r, r * 0.98, 0.034, 0, h - 0.017, 0, priWood, 24);
      addCyl(g, 0.026, 0.03, h - 0.04, 0, (h - 0.04) / 2, 0, darkMetal, 12);
      addCyl(g, r * 0.62, r * 0.68, 0.024, 0, 0.012, 0, darkMetal, 18);
      break;
    }

    case 'rug': {
      // Low-profile (~12 mm) woven area rug raised above y = 0.003 floor finish patch to prevent z-fighting
      const yBase = 0.004;
      const rugT = Math.max(0.008, Math.min(0.024, h) - yBase);
      const borderMat = fabricMat(secHex, 0.34);
      const borderW = Math.min(0.12, Math.min(w, d) * 0.085);

      // Contrasting outer woven border slab + inner plush woven field
      addRoundedBox(g, w, rugT * 0.72, d, 0, yBase + rugT * 0.36, 0, borderMat, 0.004, false);
      addRoundedBox(
        g,
        Math.max(0.08, w - borderW * 2),
        rugT * 0.56,
        Math.max(0.08, d - borderW * 2),
        0,
        yBase + rugT * 0.72,
        0,
        priFabric,
        0.003,
        false,
      );

      // Subtle inlaid geometric minimalist weave lines on top surface
      const yPattern = yBase + rugT + 0.0006;
      const inW = Math.max(0.12, w - borderW * 2 - 0.18);
      const inD = Math.max(0.12, d - borderW * 2 - 0.18);
      const lineT = 0.016;
      addBox(g, inW, 0.0012, lineT, 0, yPattern, -inD / 2, accentFabric, false);
      addBox(g, inW, 0.0012, lineT, 0, yPattern, inD / 2, accentFabric, false);
      addBox(g, lineT, 0.0012, inD, -inW / 2, yPattern, 0, accentFabric, false);
      addBox(g, lineT, 0.0012, inD, inW / 2, yPattern, 0, accentFabric, false);
      // Center geometric cross/diamond weave motif
      addBox(g, inW * 0.36, 0.0012, lineT, 0, yPattern, 0, accentFabric, false);
      addBox(g, lineT, 0.0012, inD * 0.36, 0, yPattern, 0, accentFabric, false);

      // Delicate woven cotton fringe tufts along both short ends
      const fringeAlongZ = w >= d;
      const span = fringeAlongZ ? d - 0.04 : w - 0.04;
      const tufts = Math.max(8, Math.min(22, Math.round(span / 0.09)));
      for (let i = 0; i < tufts; i++) {
        const t = tufts > 1 ? -span / 2 + (span * i) / (tufts - 1) : 0;
        for (const side of [-1, 1]) {
          if (fringeAlongZ) {
            addBox(g, 0.032, 0.003, 0.012, side * (w / 2 + 0.014), yBase + 0.002, t, fabricWhite, false);
          } else {
            addBox(g, 0.012, 0.003, 0.032, t, yBase + 0.002, side * (d / 2 + 0.014), fabricWhite, false);
          }
        }
      }
      break;
    }

    case 'curtain': {
      // Slim ceiling/wall pelmet track + pleated translucent sheer inner veil & flanking linen drape folds
      const pelmetH = 0.036;
      const pelmetD = Math.min(0.12, d * 0.88);
      addRoundedBox(g, w + 0.02, pelmetH, pelmetD, 0, h - pelmetH / 2, -d / 2 + pelmetD / 2, darkMetal, 0.008);

      const sheerMat = new THREE.MeshStandardMaterial({
        color: secHex,
        roughness: 0.9,
        metalness: 0.0,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const drapeH = Math.max(0.2, h - pelmetH - 0.008);
      const drapeY = 0.008 + drapeH / 2;
      const foldRadius = Math.max(0.018, Math.min(0.038, d * 0.26));

      const addPleatStack = (xStart: number, stackW: number, folds: number, mat: THREE.Material, zCenter: number, cast = true) => {
        const step = folds > 1 ? stackW / (folds - 1) : 0;
        for (let i = 0; i < folds; i++) {
          const fx = folds > 1 ? xStart + i * step : xStart + stackW / 2;
          const fz = zCenter + (i % 2 === 0 ? -1 : 1) * foldRadius * 0.36;
          addCyl(g, foldRadius * 0.88, foldRadius * 1.06, drapeH, fx, drapeY, fz, mat, 10, cast);
        }
        // Soft connecting fabric spine so folds read as one continuous gathered drape
        addRoundedBox(g, stackW + foldRadius, drapeH, foldRadius * 0.7, xStart + stackW / 2, drapeY, zCenter, mat, 0.012, cast);
      };

      if (w >= 0.78) {
        // Full window treatment: central translucent pleated sheer veil + flanking left & right linen drapes
        const stackW = Math.min(0.36, w * 0.23);
        const sheerW = Math.max(0.2, w - stackW * 0.9);
        const sheerBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(sheerW, drapeH), sheerMat);
        sheerBackdrop.position.set(0, drapeY, -d / 2 + 0.028);
        g.add(sheerBackdrop);

        const sheerPleats = Math.max(5, Math.min(12, Math.round(sheerW / 0.16)));
        for (let i = 0; i < sheerPleats; i++) {
          const sx = -sheerW / 2 + ((i + 0.5) * sheerW) / sheerPleats;
          addCyl(g, 0.012, 0.016, drapeH, sx, drapeY, -d / 2 + 0.034 + (i % 2) * 0.008, sheerMat, 8, false);
        }

        addPleatStack(-w / 2 + foldRadius, stackW, 5, priFabric, 0.012, true);
        addPleatStack(w / 2 - stackW - foldRadius, stackW, 5, priFabric, 0.012, true);
      } else {
        // Single flanking drape stack (e.g. beside sliding balcony doors so walkthrough opening stays unobstructed)
        const linenW = Math.max(0.12, w * 0.72 - foldRadius * 2);
        addPleatStack(-w / 2 + foldRadius, linenW, 5, priFabric, 0.01, true);
        addPleatStack(w / 2 - foldRadius * 2.2, foldRadius * 1.2, 2, sheerMat, -0.012, false);
      }
      break;
    }

    case 'plant': {
      // Ribbed ceramic/terracotta planter pot + dark soil bed + woody stems + layered organic green leaves
      const span = Math.min(w, d);
      const potR = span * 0.34;
      const potH = Math.min(0.42, h * 0.31);
      const potMat = stdMat(secHex, 0.66, 0.04, 0.6);
      const soilMat = stdMat('#2d221a', 0.95, 0.0, 0.2);
      const barkMat = woodMat('#5c4532', 0.3);
      const leafDark = stdMat(item.color, 0.42, 0.02, 0.75);
      const leafFresh = stdMat(blendColor(item.color, '#a5cc7e', 0.28, 0.03), 0.38, 0.02, 0.8);

      // Ceramic saucer + tapered pot body + architectural horizontal ribs
      addCyl(g, potR * 0.88, potR * 0.84, 0.022, 0, 0.011, 0, potMat, 18);
      addCyl(g, potR, potR * 0.78, potH, 0, 0.02 + potH / 2, 0, potMat, 20);
      for (const frac of [0.35, 0.62, 0.88, 0.99]) {
        const rr = potR * (0.78 + 0.22 * frac);
        const rib = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.008, 8, 22).rotateX(Math.PI / 2), potMat);
        rib.position.set(0, 0.02 + potH * frac, 0);
        g.add(rib);
      }
      // Dark organic potting soil bed
      addCyl(g, potR * 0.91, potR * 0.9, 0.018, 0, 0.016 + potH, 0, soilMat, 16, false);

      // Central woody trunk & angled secondary stems
      const stemBaseY = 0.015 + potH;
      const trunkH = Math.max(0.18, (h - stemBaseY) * 0.68);
      addCyl(g, 0.011, 0.019, trunkH, 0, stemBaseY + trunkH / 2, 0, barkMat, 8);
      for (const [ang, tilt] of [
        [0.6, 0.26],
        [2.7, 0.3],
        [4.7, 0.24],
      ]) {
        const br = new THREE.Group();
        br.position.set(0, stemBaseY + trunkH * 0.35, 0);
        br.rotation.y = ang;
        br.rotation.z = tilt;
        addCyl(br, 0.007, 0.011, trunkH * 0.55, 0, (trunkH * 0.55) / 2, 0, barkMat, 7);
        g.add(br);
      }

      // Spiral rosette of 12 layered organic botanical leaves bounded cleanly within footprint
      const leafCount = 12;
      const maxReach = span * 0.45;
      for (let i = 0; i < leafCount; i++) {
        const t = i / (leafCount - 1);
        const azimuth = i * 2.39996; // golden angle
        const leafY = stemBaseY + trunkH * (0.3 + 0.72 * t);
        const pitch = 0.82 - t * 0.46; // lower leaves arch wider, crown leaves reach upward
        const bladeLen = Math.min(maxReach, (0.2 + (1 - Math.abs(t - 0.45)) * 0.12) * (span / 0.45));
        const bladeW = bladeLen * 0.54;

        const pivot = new THREE.Group();
        pivot.position.set(0, Math.min(h - 0.08, leafY), 0);
        pivot.rotation.y = azimuth;
        pivot.rotation.x = pitch;

        // Petiole stalk + sculpted rounded paddle leaf blade + central midrib
        addCyl(pivot, 0.004, 0.005, bladeLen * 0.32, 0, (bladeLen * 0.32) / 2, 0, barkMat, 6);
        const lMat = i >= leafCount - 4 ? leafFresh : leafDark;
        addRoundedBox(
          pivot,
          bladeW,
          bladeLen * 0.76,
          0.012,
          0,
          bladeLen * 0.28 + (bladeLen * 0.76) / 2,
          0,
          lMat,
          bladeW * 0.36,
        );
        g.add(pivot);
      }
      break;
    }

    case 'wall-art': {
      // Gallery timber frame (-Z on wall) + crisp white mat board + warm minimalist abstract relief art
      const frameD = Math.min(0.042, d);
      const frameW = Math.min(0.032, Math.min(w, h) * 0.048);
      const zMid = -d / 2 + frameD / 2;

      // 4 bevelled timber frame rails
      addRoundedBox(g, w, frameW, frameD, 0, h - frameW / 2, zMid, secWood, 0.005);
      addRoundedBox(g, w, frameW, frameD, 0, frameW / 2, zMid, secWood, 0.005);
      addRoundedBox(g, frameW, h - frameW * 2, frameD, -w / 2 + frameW / 2, h / 2, zMid, secWood, 0.005);
      addRoundedBox(g, frameW, h - frameW * 2, frameD, w / 2 - frameW / 2, h / 2, zMid, secWood, 0.005);

      // White gallery mat board + warm woven linen art canvas
      const innerW = Math.max(0.06, w - frameW * 2);
      const innerH = Math.max(0.06, h - frameW * 2);
      const matBoard = stdMat('#f7f4ed', 0.88, 0.0, 0.35);
      const canvasMat = fabricMat('#ebe3d5', 0.28);
      addBox(g, innerW, innerH, frameD * 0.45, 0, h / 2, -d / 2 + frameD * 0.24, matBoard, false);

      const artW = innerW * 0.78;
      const artH = innerH * 0.76;
      const artZ = -d / 2 + frameD * 0.52;
      addBox(g, artW, artH, 0.008, 0, h / 2, artZ, canvasMat, false);

      // Minimalist 3D abstract architectural relief motifs (warm arch + travertine slab + brass sun disc)
      addRoundedBox(
        g,
        artW * 0.44,
        artH * 0.58,
        0.012,
        -artW * 0.12,
        h / 2 - artH * 0.08,
        artZ + 0.008,
        priFabric,
        Math.min(artW, artH) * 0.16,
        false,
      );
      addRoundedBox(
        g,
        artW * 0.34,
        artH * 0.42,
        0.01,
        artW * 0.18,
        h / 2 - artH * 0.14,
        artZ + 0.007,
        accentFabric,
        0.012,
        false,
      );
      const sunDisc = addCyl(
        g,
        Math.min(artW, artH) * 0.13,
        Math.min(artW, artH) * 0.13,
        0.01,
        artW * 0.2,
        h / 2 + artH * 0.2,
        artZ + 0.008,
        brass,
        20,
        false,
      );
      sunDisc.rotation.x = Math.PI / 2;
      break;
    }

    case 'mirror': {
      // Rounded brushed-brass full-length dressing mirror (-Z against wall, reflective IBL surface on +Z)
      const frameD = Math.min(0.036, d);
      const cornerR = Math.min(0.09, Math.min(w, h) * 0.14);
      const frameMat = stdMat(item.color, 0.26, 0.82, 1.05);

      addBox(g, w - 0.04, h - 0.04, 0.008, 0, h / 2, -d / 2 + 0.004, shadowReveal, false);
      addRoundedBox(g, w, h, frameD - 0.008, 0, h / 2, -d / 2 + 0.008 + (frameD - 0.008) / 2, frameMat, cornerR);
      addRoundedBox(
        g,
        Math.max(0.06, w - 0.036),
        Math.max(0.06, h - 0.036),
        0.008,
        0,
        h / 2,
        -d / 2 + frameD + 0.002,
        iblMirrorMat(),
        Math.max(0.004, cornerR - 0.014),
        false,
      );
      break;
    }

    case 'glb':
    default: {
      // Placeholder bevelled block while a custom .glb loads (or when no URL is attached yet)
      addRoundedBox(g, w, h, d, 0, h / 2, 0, priStd, 0.02);
      break;
    }
  }

  return g;
}

/** Dispose all geometries & materials under a Three.js Object3D tree cleanly. */
export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  });
}
