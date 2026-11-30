import * as THREE from 'three';
import type { ModelKind, PlacedItem } from './types';

function stdMat(color: string | number, roughness = 0.72, metalness = 0.04): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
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
  const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.01, w), Math.max(0.01, h), Math.max(0.01, d)), mat);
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
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
}

/**
 * Build a clean architectural 3D procedural model for a placed item.
 * Local coordinate convention:
 * - Base rests at y = 0, total height = h
 * - Width spans [-w/2, +w/2] along X
 * - Depth spans [-d/2, +d/2] along Z, where -Z is the BACK (against wall) and +Z is the FRONT
 */
export function buildProceduralItem(kind: ModelKind, item: PlacedItem): THREE.Group {
  const g = new THREE.Group();
  const w = Math.max(0.1, item.width);
  const d = Math.max(0.04, item.depth);
  const h = Math.max(0.1, item.height);
  const pri = stdMat(item.color, 0.78, 0.04);
  const sec = stdMat(item.secondaryColor ?? '#6d5846', 0.65, 0.06);
  const darkMetal = stdMat('#2c3036', 0.35, 0.7);
  const chrome = stdMat('#c8cfd6', 0.2, 0.85);
  const brass = stdMat('#b89a64', 0.32, 0.72);
  const fabricWhite = stdMat('#f4f1ea', 0.9, 0.0);

  switch (kind) {
    case 'bed': {
      const baseH = 0.28;
      const mattH = 0.22;
      const headT = 0.09;
      // Legs + base frame
      addBox(g, w, baseH - 0.06, d - headT, 0, 0.06 + (baseH - 0.06) / 2, headT / 2, sec);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addBox(g, 0.06, 0.06, 0.06, sx * (w / 2 - 0.06), 0.03, sz * (d / 2 - 0.08), darkMetal);
        }
      }
      // Headboard at -Z
      addBox(g, w + 0.04, h, headT, 0, h / 2, -d / 2 + headT / 2, sec);
      // Mattress
      addBox(g, w - 0.05, mattH, d - headT - 0.04, 0, baseH + mattH / 2, headT / 2, fabricWhite);
      // Folded duvet / blanket over lower 72%
      const duvetD = (d - headT) * 0.72;
      addBox(g, w - 0.01, mattH * 0.42, duvetD, 0, baseH + mattH + mattH * 0.14, d / 2 - duvetD / 2 - 0.01, pri);
      // Two pillows near headboard
      const pilW = Math.min(0.68, (w - 0.28) / 2);
      for (const sx of [-1, 1]) {
        addBox(g, pilW, 0.13, 0.42, sx * (pilW / 2 + 0.05), baseH + mattH + 0.065, -d / 2 + headT + 0.26, fabricWhite);
      }
      break;
    }

    case 'nightstand': {
      const legH = 0.12;
      const bodyH = h - legH;
      addBox(g, w, bodyH, d, 0, legH + bodyH / 2, 0, pri);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addBox(g, 0.035, legH, 0.035, sx * (w / 2 - 0.04), legH / 2, sz * (d / 2 - 0.04), darkMetal);
        }
      }
      // Two drawer fronts + handles on +Z
      const drH = bodyH * 0.44;
      addBox(g, w - 0.04, drH, 0.018, 0, legH + bodyH * 0.26, d / 2 + 0.008, pri);
      addBox(g, w - 0.04, drH, 0.018, 0, legH + bodyH * 0.74, d / 2 + 0.008, pri);
      addBox(g, 0.12, 0.015, 0.02, 0, legH + bodyH * 0.26, d / 2 + 0.02, brass);
      addBox(g, 0.12, 0.015, 0.02, 0, legH + bodyH * 0.74, d / 2 + 0.02, brass);
      // Small warm bedside lamp
      addCyl(g, 0.045, 0.055, 0.16, 0, h + 0.08, -0.02, brass, 12);
      const shadeMat = new THREE.MeshStandardMaterial({
        color: item.secondaryColor ?? '#f6ecda',
        roughness: 0.9,
        emissive: 0xffd296,
        emissiveIntensity: 0.18,
      });
      addCyl(g, 0.085, 0.115, 0.15, 0, h + 0.22, -0.02, shadeMat, 14);
      break;
    }

    case 'wardrobe': {
      const plinthH = 0.08;
      addBox(g, w, plinthH, d - 0.03, 0, plinthH / 2, -0.015, sec);
      addBox(g, w, h - plinthH, d - 0.02, 0, plinthH + (h - plinthH) / 2, -0.01, pri);
      const doors = Math.max(2, Math.round(w / 0.52));
      const doorW = (w - 0.02 * (doors + 1)) / doors;
      const hasLoft = h >= 2.25;
      const mainH = hasLoft ? 2.02 : h - plinthH - 0.02;
      const loftH = h - plinthH - mainH - 0.03;

      for (let i = 0; i < doors; i++) {
        const cx = -w / 2 + 0.02 + doorW / 2 + i * (doorW + 0.02);
        addBox(g, doorW, mainH, 0.022, cx, plinthH + mainH / 2 + 0.01, d / 2 - 0.005, pri);
        // Handle near inner meeting edge
        const hx = i % 2 === 0 ? cx + doorW / 2 - 0.05 : cx - doorW / 2 + 0.05;
        addBox(g, 0.016, 0.28, 0.024, hx, plinthH + 1.05, d / 2 + 0.016, brass);
        if (hasLoft && loftH > 0.12) {
          addBox(g, doorW, loftH, 0.022, cx, plinthH + mainH + 0.025 + loftH / 2, d / 2 - 0.005, pri);
        }
      }
      break;
    }

    case 'kitchen-base':
    case 'kitchen-hob':
    case 'kitchen-sink': {
      const plinthH = 0.09;
      const topT = 0.035;
      const cabH = h - plinthH - topT;
      addBox(g, w, plinthH, d - 0.04, 0, plinthH / 2, -0.02, darkMetal);
      addBox(g, w, cabH, d - 0.02, 0, plinthH + cabH / 2, -0.01, pri);
      // Quartz countertop
      addBox(g, w + 0.01, topT, d + 0.015, 0, h - topT / 2, 0.005, sec);
      // Shutter doors along +Z
      const bays = Math.max(2, Math.round(w / 0.6));
      const bayW = (w - 0.016 * (bays + 1)) / bays;
      for (let i = 0; i < bays; i++) {
        const cx = -w / 2 + 0.016 + bayW / 2 + i * (bayW + 0.016);
        addBox(g, bayW, cabH - 0.03, 0.02, cx, plinthH + cabH / 2, d / 2, pri);
        addBox(g, Math.min(0.18, bayW * 0.45), 0.012, 0.018, cx, h - topT - 0.06, d / 2 + 0.016, chrome);
      }

      if (kind === 'kitchen-hob') {
        // 4-burner black glass hob + overhead chimney hood
        const hobW = Math.min(0.72, w * 0.45);
        addBox(g, hobW, 0.018, 0.48, 0, h + 0.009, 0.02, darkMetal);
        for (const bx of [-0.18, 0.18]) {
          for (const bz of [-0.11, 0.11]) {
            addCyl(g, 0.065, 0.07, 0.014, bx, h + 0.024, bz + 0.02, chrome, 12);
          }
        }
        // Wall-mounted chimney hood above hob
        const hoodY = h + 0.72;
        addBox(g, Math.min(0.76, hobW + 0.08), 0.09, 0.46, 0, hoodY, -d / 2 + 0.24, darkMetal);
        addBox(g, 0.28, 0.72, 0.26, 0, hoodY + 0.4, -d / 2 + 0.14, chrome);
      } else if (kind === 'kitchen-sink') {
        // Stainless sink bowl + swan-neck faucet on one side (local -X when rotated 180 → east side of south counter!)
        const sx = -w / 2 + Math.min(0.65, w * 0.24);
        addBox(g, 0.62, 0.012, 0.44, sx, h + 0.006, 0.01, chrome);
        addBox(g, 0.48, 0.016, 0.34, sx, h + 0.009, 0.01, darkMetal);
        addCyl(g, 0.016, 0.018, 0.28, sx, h + 0.14, -0.2, chrome, 10);
        addBox(g, 0.02, 0.02, 0.14, sx, h + 0.28, -0.14, chrome);
      }
      break;
    }

    case 'kitchen-wall': {
      addBox(g, w, h, d - 0.02, 0, h / 2, -0.01, pri);
      const bays = Math.max(2, Math.round(w / 0.55));
      const bayW = (w - 0.014 * (bays + 1)) / bays;
      for (let i = 0; i < bays; i++) {
        const cx = -w / 2 + 0.014 + bayW / 2 + i * (bayW + 0.014);
        addBox(g, bayW, h - 0.02, 0.02, cx, h / 2, d / 2, pri);
      }
      break;
    }

    case 'kitchen-tall': {
      const plinthH = 0.09;
      addBox(g, w, plinthH, d - 0.04, 0, plinthH / 2, -0.02, darkMetal);
      addBox(g, w, h - plinthH, d - 0.02, 0, plinthH + (h - plinthH) / 2, -0.01, pri);
      // Built-in oven + microwave dark glass niches
      addBox(g, w - 0.06, 0.58, 0.03, 0, 1.05, d / 2, sec);
      addBox(g, w - 0.16, 0.016, 0.024, 0, 1.3, d / 2 + 0.02, chrome);
      addBox(g, w - 0.06, 0.38, 0.03, 0, 1.56, d / 2, sec);
      break;
    }

    case 'fridge': {
      addBox(g, w, h, d - 0.04, 0, h / 2, -0.02, pri);
      // Upper freezer/fridge split + vertical handles
      addBox(g, w - 0.02, h * 0.62, 0.035, 0, h * 0.68, d / 2 - 0.015, pri);
      addBox(g, w - 0.02, h * 0.34, 0.035, 0, h * 0.18, d / 2 - 0.015, pri);
      addBox(g, 0.02, 0.42, 0.028, -w / 2 + 0.06, h * 0.64, d / 2 + 0.012, sec);
      addBox(g, 0.02, 0.22, 0.028, -w / 2 + 0.06, h * 0.24, d / 2 + 0.012, sec);
      break;
    }

    case 'washer': {
      addBox(g, w, h, d, 0, h / 2, 0, pri);
      // Control fascia & circular front drum on +Z
      addBox(g, w - 0.02, 0.14, 0.016, 0, h - 0.08, d / 2 + 0.008, sec);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.33, w * 0.33, 0.04, 20).rotateX(Math.PI / 2), sec);
      drum.position.set(0, h * 0.46, d / 2 + 0.01);
      g.add(drum);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(w * 0.32, 0.022, 8, 20), chrome);
      ring.position.set(0, h * 0.46, d / 2 + 0.03);
      g.add(ring);
      break;
    }

    case 'sofa': {
      const legH = 0.12;
      const seatH = 0.43;
      const armW = 0.16;
      const backT = 0.18;
      // Frame + tapered legs
      addBox(g, w, 0.16, d, 0, legH + 0.08, 0, sec);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.025, 0.018, legH, sx * (w / 2 - 0.08), legH / 2, sz * (d / 2 - 0.08), sec, 8);
        }
      }
      // Armrests
      addBox(g, armW, seatH + 0.2 - legH, d, -w / 2 + armW / 2, legH + (seatH + 0.2 - legH) / 2, 0, pri);
      addBox(g, armW, seatH + 0.2 - legH, d, w / 2 - armW / 2, legH + (seatH + 0.2 - legH) / 2, 0, pri);
      // Backrest
      addBox(g, w - armW * 2, h - legH, backT, 0, legH + (h - legH) / 2, -d / 2 + backT / 2, pri);
      // 3 Seat cushions + 3 Back cushions
      const innerW = w - armW * 2;
      const seats = Math.max(2, Math.round(innerW / 0.64));
      const cw = (innerW - 0.02 * (seats + 1)) / seats;
      for (let i = 0; i < seats; i++) {
        const cx = -innerW / 2 + 0.02 + cw / 2 + i * (cw + 0.02);
        addBox(g, cw, 0.16, d - backT - 0.02, cx, legH + 0.16 + 0.08, backT / 2 + 0.01, pri);
        addBox(g, cw - 0.02, h - seatH - 0.02, 0.16, cx, seatH + (h - seatH) / 2, -d / 2 + backT + 0.08, pri);
      }
      break;
    }

    case 'l-sofa': {
      const legH = 0.12;
      const mainD = Math.min(0.9, d * 0.56);
      const chaiseW = Math.min(0.92, w * 0.4);
      const armW = 0.16;
      const backT = 0.18;
      // Chaise wing sits on local -X by default ('left'), or local +X when chaiseSide === 'right'
      const cs = item.chaiseSide === 'right' ? 1 : -1;
      // Main run along -Z
      addBox(g, w, 0.3, mainD, 0, legH + 0.15, -d / 2 + mainD / 2, pri);
      addBox(g, w, h - legH, backT, 0, legH + (h - legH) / 2, -d / 2 + backT / 2, pri);
      // Chaise lounge wing
      addBox(g, chaiseW, 0.3, d - mainD, cs * (w / 2 - chaiseW / 2), legH + 0.15, -d / 2 + mainD + (d - mainD) / 2, pri);
      addBox(g, armW, 0.52, d, cs * (w / 2 - armW / 2), legH + 0.26, 0, pri);
      addBox(g, armW, 0.52, mainD, -cs * (w / 2 - armW / 2), legH + 0.26, -d / 2 + mainD / 2, pri);
      // Back cushions
      for (let i = 0; i < 3; i++) {
        const cx = -w / 2 + armW + ((w - armW * 2) / 3) * (i + 0.5);
        addBox(g, (w - armW * 2) / 3 - 0.04, 0.36, 0.15, cx, legH + 0.48, -d / 2 + backT + 0.08, fabricWhite);
      }
      // Legs
      for (const [lx, lz] of [
        [-w / 2 + 0.08, -d / 2 + 0.08],
        [w / 2 - 0.08, -d / 2 + 0.08],
        [-cs * (w / 2 - 0.08), -d / 2 + mainD - 0.08],
        [cs * (w / 2 - 0.08), d / 2 - 0.08],
        [cs * (w / 2 - chaiseW + 0.08), d / 2 - 0.08],
      ]) {
        addCyl(g, 0.025, 0.018, legH, lx, legH / 2, lz, sec, 8);
      }
      break;
    }

    case 'armchair': {
      const legH = 0.16;
      addBox(g, w - 0.16, 0.22, d - 0.14, 0, legH + 0.11, 0.04, pri);
      addBox(g, w, h - legH, 0.15, 0, legH + (h - legH) / 2, -d / 2 + 0.08, pri);
      addBox(g, 0.11, 0.42, d - 0.04, -w / 2 + 0.055, legH + 0.21, 0, pri);
      addBox(g, 0.11, 0.42, d - 0.04, w / 2 - 0.055, legH + 0.21, 0, pri);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addCyl(g, 0.022, 0.016, legH, sx * (w / 2 - 0.08), legH / 2, sz * (d / 2 - 0.08), sec, 8);
        }
      }
      break;
    }

    case 'coffee-table':
    case 'side-table': {
      const topT = 0.045;
      addBox(g, w, topT, d, 0, h - topT / 2, 0, pri);
      addBox(g, w - 0.12, 0.02, d - 0.12, 0, h * 0.35, 0, sec);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addBox(g, 0.035, h - topT, 0.035, sx * (w / 2 - 0.06), (h - topT) / 2, sz * (d / 2 - 0.06), sec);
        }
      }
      break;
    }

    case 'pouf': {
      const r = Math.min(w, d) * 0.48;
      addCyl(g, r, r * 0.96, h - 0.05, 0, 0.05 + (h - 0.05) / 2, 0, pri, 20);
      addCyl(g, r * 0.85, r * 0.85, 0.05, 0, 0.025, 0, sec, 20);
      break;
    }

    case 'tv-unit': {
      const legH = 0.12;
      const bodyH = h - legH;
      addBox(g, w, bodyH, d, 0, legH + bodyH / 2, 0, pri);
      // Top stone/matte ledge
      addBox(g, w + 0.02, 0.025, d + 0.01, 0, h + 0.01, 0, sec);
      const drawers = Math.max(2, Math.round(w / 0.6));
      const dw = (w - 0.02 * (drawers + 1)) / drawers;
      for (let i = 0; i < drawers; i++) {
        const cx = -w / 2 + 0.02 + dw / 2 + i * (dw + 0.02);
        addBox(g, dw, bodyH - 0.06, 0.018, cx, legH + bodyH / 2, d / 2 + 0.008, pri);
      }
      for (const sx of [-1, 1]) {
        addBox(g, 0.035, legH, d - 0.1, sx * (w / 2 - 0.12), legH / 2, 0, darkMetal);
      }
      break;
    }

    case 'tv': {
      // Ultra-slim wall-mounted OLED panel + glossy dark screen on +Z
      addBox(g, w, h, Math.min(0.04, d), 0, h / 2, -d / 2 + 0.02, pri);
      const screenMat = new THREE.MeshStandardMaterial({ color: 0x10141a, roughness: 0.12, metalness: 0.35 });
      addBox(g, w - 0.03, h - 0.03, 0.01, 0, h / 2, -d / 2 + 0.042, screenMat, false);
      break;
    }

    case 'dining-table': {
      const topT = 0.045;
      addBox(g, w, topT, d, 0, h - topT / 2, 0, pri);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addBox(g, 0.06, h - topT, 0.06, sx * (w / 2 - 0.1), (h - topT) / 2, sz * (d / 2 - 0.08), pri);
        }
      }
      // 6 dining chairs tucked neatly around table
      const addChair = (cx: number, cz: number, rotY: number) => {
        const cg = new THREE.Group();
        cg.position.set(cx, 0, cz);
        cg.rotation.y = rotY;
        addBox(cg, 0.44, 0.05, 0.44, 0, 0.45, 0, sec);
        addBox(cg, 0.44, 0.42, 0.045, 0, 0.68, -0.2, sec);
        for (const lx of [-0.18, 0.18]) {
          for (const lz of [-0.18, 0.18]) {
            addBox(cg, 0.032, 0.44, 0.032, lx, 0.22, lz, pri);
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
      const topT = 0.035;
      addBox(g, w, topT, d, 0, h - topT / 2, 0, pri);
      addBox(g, 0.04, h - topT, d - 0.04, -w / 2 + 0.04, (h - topT) / 2, 0, sec);
      addBox(g, 0.36, h - topT, d - 0.04, w / 2 - 0.2, (h - topT) / 2, 0, pri);
      // Tucked task chair on +Z side
      const cg = new THREE.Group();
      cg.position.set(-0.1, 0, d / 2 + 0.18);
      addBox(cg, 0.44, 0.05, 0.44, 0, 0.45, 0, sec);
      addBox(cg, 0.42, 0.4, 0.045, 0, 0.68, 0.2, sec);
      addCyl(cg, 0.03, 0.03, 0.44, 0, 0.22, 0, darkMetal, 10);
      addCyl(cg, 0.22, 0.22, 0.03, 0, 0.02, 0, darkMetal, 12);
      g.add(cg);
      break;
    }

    case 'shoe-rack': {
      const legH = 0.1;
      addBox(g, w, h - legH, d, 0, legH + (h - legH) / 2, 0, pri);
      addBox(g, w + 0.02, 0.025, d + 0.02, 0, h + 0.01, 0, sec);
      const doors = Math.max(2, Math.round(w / 0.45));
      const dw = (w - 0.02 * (doors + 1)) / doors;
      for (let i = 0; i < doors; i++) {
        const cx = -w / 2 + 0.02 + dw / 2 + i * (dw + 0.02);
        addBox(g, dw, h - legH - 0.06, 0.018, cx, legH + (h - legH) / 2, d / 2 + 0.008, pri);
      }
      for (const sx of [-1, 1]) {
        addBox(g, 0.035, legH, d - 0.08, sx * (w / 2 - 0.08), legH / 2, 0, darkMetal);
      }
      break;
    }

    case 'vanity': {
      // Floating vanity cabinet + ceramic counter basin + mirror above
      const floatY = 0.26;
      const cabH = h - floatY - 0.03;
      addBox(g, w, cabH, d, 0, floatY + cabH / 2, 0, pri);
      addBox(g, w + 0.02, 0.035, d + 0.02, 0, h - 0.015, 0, sec);
      addCyl(g, 0.18, 0.15, 0.11, 0, h + 0.055, 0.02, sec, 18);
      addCyl(g, 0.016, 0.018, 0.18, 0, h + 0.09, -d / 2 + 0.08, chrome, 10);
      // Mirror on wall behind vanity (-Z)
      const mirrorMat = new THREE.MeshStandardMaterial({ color: 0xcfe2ee, roughness: 0.05, metalness: 0.85 });
      addBox(g, w * 0.9, 0.72, 0.02, 0, h + 0.56, -d / 2 + 0.015, mirrorMat, false);
      break;
    }

    case 'wc': {
      addBox(g, w + 0.06, 0.85, 0.14, 0, 0.425, -d / 2 + 0.07, sec); // concealed cistern ledge
      addCyl(g, w * 0.46, w * 0.36, 0.34, 0, 0.24, 0.06, pri, 16); // ceramic bowl
      addBox(g, w * 0.92, 0.03, d * 0.62, 0, 0.42, 0.05, fabricWhite); // seat lid
      break;
    }

    case 'balcony-chair': {
      const legH = 0.38;
      addBox(g, w, 0.08, d, 0, legH, 0, pri);
      addBox(g, w - 0.08, 0.08, d - 0.1, 0, legH + 0.08, 0.03, sec);
      addBox(g, w, h - legH, 0.07, 0, legH + (h - legH) / 2, -d / 2 + 0.04, pri);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addBox(g, 0.04, legH, 0.04, sx * (w / 2 - 0.05), legH / 2, sz * (d / 2 - 0.05), darkMetal);
        }
      }
      break;
    }

    case 'balcony-table': {
      const r = Math.min(w, d) / 2;
      addCyl(g, r, r, 0.035, 0, h - 0.018, 0, pri, 20);
      addCyl(g, 0.03, 0.03, h - 0.04, 0, (h - 0.04) / 2, 0, sec, 12);
      addCyl(g, r * 0.65, r * 0.7, 0.025, 0, 0.012, 0, sec, 16);
      break;
    }

    case 'glb':
    default: {
      // Placeholder translucent cube while a custom .glb loads (or when no URL is attached yet)
      addBox(g, w, h, d, 0, h / 2, 0, pri);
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
