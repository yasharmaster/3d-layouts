import * as THREE from 'three';
import type { ExteriorPaletteConfig } from '../../../config/layoutConfig';
import type { SiteCourtKind } from '../../../core/types';

function makeCanvasTexture(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void,
  opts?: { repeatX?: number; repeatY?: number },
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (opts?.repeatX !== undefined || opts?.repeatY !== undefined) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  }
  tex.anisotropy = 8;
  return tex;
}

export interface CampusMaterialLibrary {
  sandstone: THREE.MeshStandardMaterial;
  terracotta: THREE.MeshStandardMaterial;
  terracottaDark: THREE.MeshStandardMaterial;
  bronzeSteel: THREE.MeshStandardMaterial;
  galvanizedSteel: THREE.MeshStandardMaterial;
  whiteTrim: THREE.MeshStandardMaterial;
  timberTeak: THREE.MeshStandardMaterial;
  timberDark: THREE.MeshStandardMaterial;
  concreteLight: THREE.MeshStandardMaterial;
  concreteDeck: THREE.MeshStandardMaterial;
  stoneGranite: THREE.MeshStandardMaterial;
  asphaltDark: THREE.MeshStandardMaterial;
  cobblePlaza: THREE.MeshStandardMaterial;
  walkwaySpine: THREE.MeshStandardMaterial;
  walkwayTrail: THREE.MeshStandardMaterial;
  epdmCoral: THREE.MeshStandardMaterial;
  epdmOchre: THREE.MeshStandardMaterial;
  epdmSage: THREE.MeshStandardMaterial;
  epdmCharcoal: THREE.MeshStandardMaterial;
  sandGolden: THREE.MeshStandardMaterial;
  waterPool: THREE.MeshStandardMaterial;
  waterKidsPool: THREE.MeshStandardMaterial;
  waterPond: THREE.MeshStandardMaterial;
  pondBank: THREE.MeshStandardMaterial;
  fenceMesh: THREE.MeshStandardMaterial;
  netWhite: THREE.MeshStandardMaterial;
  canopyGlass: THREE.MeshStandardMaterial;
  glassDark: THREE.MeshStandardMaterial;
  canvasCream: THREE.MeshStandardMaterial;
  canvasOlive: THREE.MeshStandardMaterial;
  accentAmber: THREE.MeshStandardMaterial;
  accentOrange: THREE.MeshStandardMaterial;
  clockFace: THREE.MeshStandardMaterial;
  reflexology: THREE.MeshStandardMaterial;
  entrySign: THREE.MeshStandardMaterial;
  courtMaterial: (kind: SiteCourtKind) => THREE.MeshStandardMaterial;
  parkingMaterial: (orientation: 'N-S' | 'E-W', stalls: number) => THREE.MeshStandardMaterial;
}

function createCourtCanvasTexture(kind: SiteCourtKind): THREE.CanvasTexture | null {
  return makeCanvasTexture(256, 512, (g) => {
    const bgMap: Record<SiteCourtKind, string> = {
      futsal: '#2f8a4c',
      cricket: '#3f7d44',
      tennis: '#2e6f57',
      basketball: '#4c7c48',
      'beach-volleyball': '#e0c082',
      skating: '#a6adb5',
    };
    g.fillStyle = bgMap[kind];
    g.fillRect(0, 0, 256, 512);
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 4;

    if (kind === 'futsal') {
      g.fillStyle = 'rgba(255,255,255,0.06)';
      for (let y = 24; y < 488; y += 64) g.fillRect(20, y, 216, 32);
      g.strokeRect(20, 24, 216, 464);
      g.beginPath();
      g.moveTo(20, 256);
      g.lineTo(236, 256);
      g.stroke();
      g.beginPath();
      g.arc(128, 256, 38, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(128, 24, 58, 0.15 * Math.PI, 0.85 * Math.PI);
      g.stroke();
      g.beginPath();
      g.arc(128, 488, 58, 1.15 * Math.PI, 1.85 * Math.PI);
      g.stroke();
    } else if (kind === 'tennis') {
      g.fillStyle = '#3b7c63';
      g.fillRect(28, 36, 200, 440);
      g.strokeRect(28, 36, 200, 440);
      g.strokeRect(52, 36, 152, 440);
      g.beginPath();
      g.moveTo(52, 146);
      g.lineTo(204, 146);
      g.moveTo(52, 366);
      g.lineTo(204, 366);
      g.moveTo(128, 146);
      g.lineTo(128, 366);
      g.moveTo(22, 256);
      g.lineTo(234, 256);
      g.stroke();
    } else if (kind === 'basketball') {
      // Green surround with warm terracotta key & center circle matching Brigade Sanctuary Master Plan
      g.fillStyle = '#c86f42';
      g.fillRect(82, 28, 92, 102);
      g.fillRect(82, 382, 92, 102);
      g.beginPath();
      g.arc(128, 256, 34, 0, Math.PI * 2);
      g.fill();
      g.strokeRect(24, 28, 208, 456);
      g.beginPath();
      g.moveTo(24, 256);
      g.lineTo(232, 256);
      g.stroke();
      g.beginPath();
      g.arc(128, 256, 34, 0, Math.PI * 2);
      g.stroke();
      g.strokeRect(82, 28, 92, 102);
      g.strokeRect(82, 382, 92, 102);
      g.beginPath();
      g.arc(128, 64, 76, 0.08 * Math.PI, 0.92 * Math.PI);
      g.stroke();
      g.beginPath();
      g.arc(128, 448, 76, 1.08 * Math.PI, 1.92 * Math.PI);
      g.stroke();
    } else if (kind === 'beach-volleyball') {
      // Subtle sand ripple speckles + crisp red-white 8x16m court boundary tape
      g.fillStyle = 'rgba(175, 138, 78, 0.22)';
      for (let y = 12; y < 500; y += 18) {
        g.fillRect(8 + ((y * 7) % 24), y, 220, 4);
      }
      g.strokeStyle = '#d9483b';
      g.lineWidth = 5;
      g.strokeRect(32, 42, 192, 428);
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(24, 256);
      g.lineTo(232, 256);
      g.stroke();
    } else if (kind === 'cricket') {
      // Dual astro-turf bowling/batting practice lanes (oriented along width when rotated)
      g.fillStyle = '#336b3a';
      g.fillRect(0, 0, 256, 512);
      g.fillStyle = '#4e914e';
      g.fillRect(14, 14, 228, 230);
      g.fillRect(14, 268, 228, 230);
      g.fillStyle = '#d1b98a';
      g.fillRect(28, 94, 200, 72);
      g.fillRect(28, 348, 200, 72);
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 4;
      for (const cy of [130, 384]) {
        g.beginPath();
        g.moveTo(52, cy - 38);
        g.lineTo(52, cy + 38);
        g.moveTo(204, cy - 38);
        g.lineTo(204, cy + 38);
        g.stroke();
      }
    } else {
      // Skating rink: smooth grey concrete with rounded racing oval & lane stripes
      g.fillStyle = '#9aa2ab';
      g.fillRect(0, 0, 256, 512);
      g.fillStyle = '#b4bcc4';
      g.beginPath();
      g.roundRect(18, 24, 220, 464, 96);
      g.fill();
      g.strokeStyle = '#2563eb';
      g.lineWidth = 6;
      g.beginPath();
      g.roundRect(26, 32, 204, 448, 88);
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 3;
      g.setLineDash([14, 10]);
      g.beginPath();
      g.roundRect(54, 62, 148, 388, 64);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#8b95a1';
      g.beginPath();
      g.roundRect(82, 104, 92, 304, 42);
      g.fill();
    }
  });
}

/** Creates a shared, Node-safe material & procedural texture registry for all Brigade Sanctuary amenities. */
export function createCampusMaterials(palette: ExteriorPaletteConfig): CampusMaterialLibrary {
  const cobbleTex = makeCanvasTexture(
    128,
    128,
    (g) => {
      g.fillStyle = '#9b9387';
      g.fillRect(0, 0, 128, 128);
      g.strokeStyle = 'rgba(60, 52, 44, 0.28)';
      g.lineWidth = 2;
      for (let y = 0; y < 128; y += 16) {
        const off = (y / 16) % 2 === 0 ? 0 : 12;
        for (let x = -12; x < 128; x += 24) {
          g.fillStyle = (x + y) % 48 === 0 ? '#a89f92' : '#8f877b';
          g.fillRect(x + off + 1, y + 1, 22, 14);
          g.strokeRect(x + off, y, 24, 16);
        }
      }
    },
    { repeatX: 6, repeatY: 6 },
  );

  const reflexTex = makeCanvasTexture(
    256,
    64,
    (g) => {
      const bands = ['#8b8378', '#b59d7e', '#6f7378', '#c4aa8b', '#7b7468', '#a3998b'];
      const bw = 256 / bands.length;
      bands.forEach((col, i) => {
        g.fillStyle = col;
        g.fillRect(i * bw, 0, bw, 64);
        g.fillStyle = 'rgba(255,255,255,0.22)';
        for (let k = 0; k < 14; k++) {
          g.beginPath();
          g.arc(i * bw + ((k * 17) % (bw - 6)) + 3, ((k * 23) % 56) + 4, 2.5, 0, Math.PI * 2);
          g.fill();
        }
      });
    },
    { repeatX: 3, repeatY: 1 },
  );

  const clockTex = makeCanvasTexture(256, 256, (g) => {
    g.fillStyle = '#f8f5ef';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#3d3129';
    g.lineWidth = 10;
    g.strokeRect(10, 10, 236, 236);
    g.beginPath();
    g.arc(128, 128, 96, 0, Math.PI * 2);
    g.strokeStyle = '#4a3930';
    g.lineWidth = 5;
    g.stroke();
    // 12 hour ticks
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const r0 = i % 3 === 0 ? 74 : 82;
      g.beginPath();
      g.moveTo(128 + Math.sin(a) * r0, 128 - Math.cos(a) * r0);
      g.lineTo(128 + Math.sin(a) * 92, 128 - Math.cos(a) * 92);
      g.lineWidth = i % 3 === 0 ? 6 : 3;
      g.stroke();
    }
    // Hands at 10:10
    g.strokeStyle = '#1f1b18';
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(128, 128);
    g.lineTo(84, 96);
    g.stroke();
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(128, 128);
    g.lineTo(180, 82);
    g.stroke();
    g.fillStyle = '#b45309';
    g.beginPath();
    g.arc(128, 128, 7, 0, Math.PI * 2);
    g.fill();
  });

  const signTex = makeCanvasTexture(512, 128, (g) => {
    g.fillStyle = '#3f3129';
    g.fillRect(0, 0, 512, 128);
    g.strokeStyle = '#d9b88c';
    g.lineWidth = 4;
    g.strokeRect(8, 8, 496, 112);
    g.fillStyle = '#f5e7d2';
    g.font = '700 38px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('BRIGADE SANCTUARY', 256, 66);
  });

  const courtCache = new Map<SiteCourtKind, THREE.MeshStandardMaterial>();
  const parkingCache = new Map<string, THREE.MeshStandardMaterial>();

  return {
    sandstone: new THREE.MeshStandardMaterial({ color: palette.wallPrimary, roughness: 0.86 }),
    terracotta: new THREE.MeshStandardMaterial({ color: palette.accentPrimary, roughness: 0.84 }),
    terracottaDark: new THREE.MeshStandardMaterial({ color: palette.accentDark, roughness: 0.84 }),
    bronzeSteel: new THREE.MeshStandardMaterial({ color: palette.trimDark, roughness: 0.55, metalness: 0.35 }),
    galvanizedSteel: new THREE.MeshStandardMaterial({ color: 0xaab2bc, roughness: 0.42, metalness: 0.55 }),
    whiteTrim: new THREE.MeshStandardMaterial({ color: 0xf4f2ee, roughness: 0.72 }),
    timberTeak: new THREE.MeshStandardMaterial({ color: 0x9c6b43, roughness: 0.82 }),
    timberDark: new THREE.MeshStandardMaterial({ color: 0x6b472b, roughness: 0.88 }),
    concreteLight: new THREE.MeshStandardMaterial({ color: 0xc9c4bb, roughness: 0.9 }),
    concreteDeck: new THREE.MeshStandardMaterial({ color: 0xd6cab4, roughness: 0.85 }),
    stoneGranite: new THREE.MeshStandardMaterial({ color: 0x8c877f, roughness: 0.88 }),
    asphaltDark: new THREE.MeshStandardMaterial({ color: 0x4c5158, roughness: 0.92 }),
    cobblePlaza: new THREE.MeshStandardMaterial({
      color: cobbleTex ? 0xffffff : 0x9b9387,
      map: cobbleTex,
      roughness: 0.9,
    }),
    walkwaySpine: new THREE.MeshStandardMaterial({ color: 0xc2b39c, roughness: 0.88 }),
    walkwayTrail: new THREE.MeshStandardMaterial({ color: 0xa69478, roughness: 0.94 }),
    epdmCoral: new THREE.MeshStandardMaterial({ color: 0xd17958, roughness: 0.9 }),
    epdmOchre: new THREE.MeshStandardMaterial({ color: 0xdba95c, roughness: 0.9 }),
    epdmSage: new THREE.MeshStandardMaterial({ color: 0x7c9c70, roughness: 0.9 }),
    epdmCharcoal: new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.92 }),
    sandGolden: new THREE.MeshStandardMaterial({ color: 0xe0c082, roughness: 0.95 }),
    waterPool: new THREE.MeshStandardMaterial({ color: 0x14a8e0, roughness: 0.12, metalness: 0.12 }),
    waterKidsPool: new THREE.MeshStandardMaterial({ color: 0x38c7e8, roughness: 0.15, metalness: 0.08 }),
    waterPond: new THREE.MeshStandardMaterial({ color: 0x2a768f, roughness: 0.16, metalness: 0.22 }),
    pondBank: new THREE.MeshStandardMaterial({ color: 0x857f6c, roughness: 0.95 }),
    fenceMesh: new THREE.MeshStandardMaterial({
      color: 0x264234,
      transparent: true,
      opacity: 0.34,
      roughness: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    netWhite: new THREE.MeshStandardMaterial({
      color: 0xf0f4f8,
      transparent: true,
      opacity: 0.65,
      roughness: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    canopyGlass: new THREE.MeshStandardMaterial({
      color: 0x9cc3db,
      transparent: true,
      opacity: 0.52,
      roughness: 0.25,
      metalness: 0.1,
      side: THREE.DoubleSide,
    }),
    glassDark: new THREE.MeshStandardMaterial({ color: palette.glassDark, roughness: 0.22, metalness: 0.25 }),
    canvasCream: new THREE.MeshStandardMaterial({ color: 0xefe5d0, roughness: 0.88 }),
    canvasOlive: new THREE.MeshStandardMaterial({ color: 0x6f7d58, roughness: 0.9 }),
    accentAmber: new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.6 }),
    accentOrange: new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.55 }),
    clockFace: new THREE.MeshStandardMaterial({
      color: clockTex ? 0xffffff : 0xf8f5ef,
      map: clockTex,
      roughness: 0.4,
    }),
    reflexology: new THREE.MeshStandardMaterial({
      color: reflexTex ? 0xffffff : 0xa39582,
      map: reflexTex,
      roughness: 0.92,
    }),
    entrySign: new THREE.MeshStandardMaterial({
      color: signTex ? 0xffffff : 0x3f3129,
      map: signTex,
      roughness: 0.6,
    }),
    courtMaterial: (kind) => {
      let mat = courtCache.get(kind);
      if (!mat) {
        const tex = createCourtCanvasTexture(kind);
        mat = new THREE.MeshStandardMaterial({
          color: tex ? 0xffffff : kind === 'beach-volleyball' ? 0xe0c082 : kind === 'skating' ? 0xa6adb5 : 0x2f8a4c,
          map: tex,
          roughness: kind === 'skating' ? 0.62 : 0.84,
        });
        courtCache.set(kind, mat);
      }
      return mat;
    },
    parkingMaterial: (orientation, stalls) => {
      const clamped = Math.max(1, Math.min(24, stalls));
      const key = `${orientation}:${clamped}`;
      let mat = parkingCache.get(key);
      if (!mat) {
        const tex = makeCanvasTexture(256, 256, (g) => {
          g.fillStyle = '#4a4f57';
          g.fillRect(0, 0, 256, 256);
          g.strokeStyle = 'rgba(255,255,255,0.78)';
          g.lineWidth = 4;
          if (orientation === 'E-W') {
            for (let i = 0; i <= clamped; i++) {
              const x = (i / clamped) * 256;
              g.beginPath();
              g.moveTo(x, 12);
              g.lineTo(x, 244);
              g.stroke();
            }
          } else {
            for (let i = 0; i <= clamped; i++) {
              const y = (i / clamped) * 256;
              g.beginPath();
              g.moveTo(12, y);
              g.lineTo(244, y);
              g.stroke();
            }
          }
        });
        mat = new THREE.MeshStandardMaterial({
          color: tex ? 0xffffff : 0x4a4f57,
          map: tex,
          roughness: 0.9,
        });
        parkingCache.set(key, mat);
      }
      return mat;
    },
  };
}
