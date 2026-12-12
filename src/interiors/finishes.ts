import * as THREE from 'three';
import type { ApartmentData, Opening, PlanRect, Room, Wall } from '../core/types';
import {
  DEFAULT_BUILDING_CONFIG,
  ceilingHeightM,
  type LayoutBuildingConfig,
} from '../config/layoutConfig';
import { pointInPolygon } from '../geometry/collision';
import { isMobileGpu } from '../ui/device';
import type { FloorMaterialId, InteriorLighting, LightFixture, RoomFinish, WallSide } from './types';
import { cctToHex, rectsOverlap } from './placement';

export const FLOOR_MATERIAL_LABELS: Record<FloorMaterialId, string> = {
  default: 'Builder default',
  'vitrified-ivory': 'Vitrified tile (ivory 600×600)',
  'vitrified-grey': 'Vitrified tile (grey 600×600)',
  'oak-wood': 'Warm oak wood planks',
  'walnut-wood': 'Dark walnut wood planks',
  terrazzo: 'Warm terrazzo',
  'antiskid-slate': 'Anti-skid slate tile (300×300)',
  'wood-deck': 'Balcony WPC wood deck',
};

const floorTexCache = new Map<FloorMaterialId, THREE.CanvasTexture>();

function createFloorTexture(kind: Exclude<FloorMaterialId, 'default'>): THREE.CanvasTexture {
  const cached = floorTexCache.get(kind);
  if (cached) return cached;

  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;

  if (kind === 'vitrified-ivory' || kind === 'vitrified-grey') {
    const base = kind === 'vitrified-ivory' ? '#ece6da' : '#cfd3d6';
    const vein = kind === 'vitrified-ivory' ? 'rgba(180,168,148,0.16)' : 'rgba(120,128,136,0.18)';
    const grout = kind === 'vitrified-ivory' ? '#cfc7b9' : '#a7adb3';
    g.fillStyle = base;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = vein;
    g.lineWidth = 3;
    for (let i = 0; i < 10; i++) {
      g.beginPath();
      g.moveTo((i * 41) % 256, 0);
      g.quadraticCurveTo(((i * 67 + 90) % 256), 128, ((i * 53 + 40) % 256), 256);
      g.stroke();
    }
    g.strokeStyle = grout;
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, 253, 253);
  } else if (kind === 'oak-wood' || kind === 'walnut-wood') {
    const palette =
      kind === 'oak-wood'
        ? ['#c69c6d', '#bc9263', '#cfa778', '#b88d5d']
        : ['#6f513b', '#634632', '#785942', '#5b3f2c'];
    const plankH = 64;
    for (let row = 0; row < 4; row++) {
      g.fillStyle = palette[row % palette.length];
      g.fillRect(0, row * plankH, 256, plankH);
      // Subtle wood grain
      g.fillStyle = 'rgba(0,0,0,0.06)';
      for (let y = 6; y < plankH; y += 9) {
        g.fillRect(0, row * plankH + y, 256, 2);
      }
      // Plank seam
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.fillRect(0, row * plankH, 256, 2);
      const jointX = (row * 96 + 48) % 256;
      g.fillRect(jointX, row * plankH, 2, plankH);
    }
  } else if (kind === 'terrazzo') {
    g.fillStyle = '#e7e1d7';
    g.fillRect(0, 0, 256, 256);
    const chips = ['#b8a995', '#8b7b6b', '#d4c8b6', '#69625c', '#c78c6e'];
    for (let i = 0; i < 140; i++) {
      const x = (i * 73 + 19) % 250;
      const y = (i * 131 + 37) % 250;
      const r = 2 + (i % 5);
      g.fillStyle = chips[i % chips.length];
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(150,140,128,0.35)';
    g.lineWidth = 2;
    g.strokeRect(1, 1, 254, 254);
  } else if (kind === 'antiskid-slate') {
    g.fillStyle = '#9aa1a7';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(255,255,255,0.05)';
    for (let i = 0; i < 120; i++) {
      g.fillRect((i * 53) % 256, (i * 97) % 256, 4, 4);
    }
    g.strokeStyle = '#798086';
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, 126, 126);
    g.strokeRect(128.5, 1.5, 126, 126);
    g.strokeRect(1.5, 128.5, 126, 126);
    g.strokeRect(128.5, 128.5, 126, 126);
  } else {
    // wood-deck (WPC balcony slats)
    g.fillStyle = '#3c3127';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 === 0 ? '#8c6645' : '#805b3c';
      g.fillRect(0, i * 64 + 4, 256, 56);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  floorTexCache.set(kind, tex);
  return tex;
}

const TILE_SCALE_M: Record<Exclude<FloorMaterialId, 'default'>, [number, number]> = {
  'vitrified-ivory': [0.6, 0.6],
  'vitrified-grey': [0.6, 0.6],
  'oak-wood': [1.2, 0.72],
  'walnut-wood': [1.2, 0.72],
  terrazzo: [0.8, 0.8],
  'antiskid-slate': [0.6, 0.6],
  'wood-deck': [0.8, 0.6],
};

function openingVerticalSpan(o: Opening, b: LayoutBuildingConfig): [number, number] {
  if (o.kind === 'window') return [o.sillM ?? b.windowSillM, o.headM ?? b.doorHeadM];
  if (o.kind === 'ventilator') return [o.sillM ?? b.ventilatorSillM, o.headM ?? b.doorHeadM];
  return [o.sillM ?? 0, o.headM ?? b.doorHeadM]; // door, sliding-door, passage
}

/** Build opening-clipped thin wall paint strips along one interior face of a room. */
function addPaintedWallFace(
  group: THREE.Group,
  room: Room,
  side: WallSide,
  color: string,
  walls: Wall[],
  openings: Opening[],
  b: LayoutBuildingConfig,
): void {
  const ceilH = ceilingHeightM(b);
  const floorY = room.floorOffsetM ?? 0;
  const horiz = side === 'N' || side === 'S';
  const linePos = side === 'N' ? room.z0 : side === 'S' ? room.z1 : side === 'W' ? room.x0 : room.x1;
  const spanMin = horiz ? room.x0 : room.z0;
  const spanMax = horiz ? room.x1 : room.z1;

  // Collect wall segments that actually border this room face
  const segs: [number, number][] = [];
  for (const w of walls) {
    const faceDist =
      side === 'N'
        ? Math.abs(w.z1 - linePos)
        : side === 'S'
          ? Math.abs(w.z0 - linePos)
          : side === 'W'
            ? Math.abs(w.x1 - linePos)
            : Math.abs(w.x0 - linePos);
    if (faceDist > 0.04) continue;
    const a = Math.max(spanMin, horiz ? w.x0 : w.z0);
    const bPos = Math.min(spanMax, horiz ? w.x1 : w.z1);
    if (bPos - a > 0.03) segs.push([a, bPos]);
  }
  if (segs.length === 0) return;

  // Also check openings along this face so lintels & sills get painted too!
  const openRects: { a: number; b: number; y0: number; y1: number }[] = [];
  for (const o of openings) {
    const faceDist =
      side === 'N'
        ? Math.abs(o.z1 - linePos)
        : side === 'S'
          ? Math.abs(o.z0 - linePos)
          : side === 'W'
            ? Math.abs(o.x1 - linePos)
            : Math.abs(o.x0 - linePos);
    if (faceDist > 0.04) continue;
    const a = Math.max(spanMin, horiz ? o.x0 : o.z0);
    const bPos = Math.min(spanMax, horiz ? o.x1 : o.z1);
    if (bPos - a > 0.03) {
      const [y0, y1] = openingVerticalSpan(o, b);
      openRects.push({ a, b: bPos, y0, y1 });
    }
  }

  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.02 });
  const inset = 0.004;

  const placeStrip = (a: number, bPos: number, y0: number, y1: number) => {
    const len = bPos - a;
    const h = y1 - y0;
    if (len < 0.02 || h < 0.02) return;
    const mid = (a + bPos) / 2;
    const ym = (y0 + y1) / 2;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, h), mat);
    if (side === 'N') {
      m.position.set(mid, ym, linePos + inset);
    } else if (side === 'S') {
      m.position.set(mid, ym, linePos - inset);
      m.rotation.y = Math.PI;
    } else if (side === 'W') {
      m.position.set(linePos + inset, ym, mid);
      m.rotation.y = Math.PI / 2;
    } else {
      m.position.set(linePos - inset, ym, mid);
      m.rotation.y = -Math.PI / 2;
    }
    m.receiveShadow = true;
    group.add(m);
  };

  for (const [a, bPos] of segs) placeStrip(a, bPos, floorY, ceilH);
  for (const o of openRects) {
    if (o.y0 - floorY > 0.02) placeStrip(o.a, o.b, floorY, o.y0);
    if (ceilH - o.y1 > 0.02) placeStrip(o.a, o.b, o.y1, ceilH);
  }
}

export interface FinishesBuildResult {
  group: THREE.Group;
  ceilingObjects: THREE.Object3D[];
}

function addFloorFinishPatch(
  group: THREE.Group,
  rect: PlanRect,
  floorKind: Exclude<FloorMaterialId, 'default'>,
  floorY: number,
  name: string,
): void {
  const rw = rect.x1 - rect.x0;
  const rd = rect.z1 - rect.z0;
  if (rw < 0.02 || rd < 0.02) return;
  const baseTex = createFloorTexture(floorKind);
  const tex = baseTex.clone();
  tex.needsUpdate = true;
  const [sx, sz] = TILE_SCALE_M[floorKind];
  tex.repeat.set(rw / sx, rd / sz);
  const rough =
    floorKind === 'vitrified-ivory' || floorKind === 'vitrified-grey'
      ? 0.32
      : floorKind === 'terrazzo'
        ? 0.45
        : floorKind === 'antiskid-slate'
          ? 0.85
          : 0.62;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: rough, metalness: 0.04 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(rw, rd).rotateX(-Math.PI / 2), mat);
  mesh.position.set((rect.x0 + rect.x1) / 2, floorY + 0.003, (rect.z0 + rect.z1) / 2);
  mesh.receiveShadow = true;
  mesh.name = name;
  group.add(mesh);
}

/**
 * Compute the actual finished ceiling height at (x, z) inside a room:
 * inside the perimeter false-ceiling soffit band it is `ceilH - drop`,
 * while in the central recessed tray (or when no false ceiling exists) it is `ceilH`.
 */
export function ceilingSurfaceYAt(
  room: Room | undefined,
  fin: RoomFinish | undefined,
  x: number,
  z: number,
  ceilH: number,
): number {
  if (!room || !fin?.falseCeiling || fin.falseCeiling.dropM < 0.04) return ceilH;
  const drop = Math.min(0.4, fin.falseCeiling.dropM);
  const rw = room.x1 - room.x0;
  const rd = room.z1 - room.z0;
  const band = Math.min(0.45, Math.min(rw, rd) * 0.24);
  const inSoffit =
    x < room.x0 + band || x > room.x1 - band || z < room.z0 + band || z > room.z1 - band;
  return inSoffit ? ceilH - drop : ceilH;
}

export interface FixtureSelectionResult {
  activeUids: Set<string>;
  shadowUids: Set<string>;
}

/**
 * Pure room-balanced selector choosing which interior fixtures spawn real WebGL `PointLight`s
 * and which hero fixtures cast soft evening point-light shadows on desktop GPUs.
 * Guarantees at least 1 active light per fixture-equipped room before allocating secondary downlights.
 */
export function selectActiveLightFixtures(
  fixtures: LightFixture[],
  opts: { mobileGpu?: boolean } = {},
): FixtureSelectionResult {
  const mobile = opts.mobileGpu ?? false;
  const maxActive = mobile ? 6 : 14;
  const maxShadows = mobile ? 0 : 2;

  const activeUids = new Set<string>();
  const shadowUids = new Set<string>();
  if (fixtures.length === 0 || maxActive <= 0) {
    return { activeUids, shadowUids };
  }

  const scoreFixture = (fx: LightFixture) => (fx.kind === 'pendant' ? 10000 : 0) + fx.lumens;
  const sorted = [...fixtures].sort((a, b) => scoreFixture(b) - scoreFixture(a));

  // Pass 1: guarantee 1 hero fixture per distinct room first
  const coveredRooms = new Set<string>();
  for (const fx of sorted) {
    if (activeUids.size >= maxActive) break;
    if (!coveredRooms.has(fx.roomId)) {
      coveredRooms.add(fx.roomId);
      activeUids.add(fx.uid);
    }
  }

  // Pass 2: fill remaining budget with highest-output secondary fixtures
  for (const fx of sorted) {
    if (activeUids.size >= maxActive) break;
    if (!activeUids.has(fx.uid)) {
      activeUids.add(fx.uid);
    }
  }

  // Hero shadow-casting selection on desktop GPUs (prioritise dining pendants & main living/master rooms)
  if (maxShadows > 0) {
    const heroRooms = new Set(['DIN', 'LIV', 'MBR']);
    const shadowCandidates = sorted
      .filter((fx) => activeUids.has(fx.uid))
      .sort((a, b) => {
        const aScore = (a.kind === 'pendant' ? 20000 : 0) + (heroRooms.has(a.roomId) ? 5000 : 0) + a.lumens;
        const bScore = (b.kind === 'pendant' ? 20000 : 0) + (heroRooms.has(b.roomId) ? 5000 : 0) + b.lumens;
        return bScore - aScore;
      });
    for (const fx of shadowCandidates) {
      if (shadowUids.size >= maxShadows) break;
      shadowUids.add(fx.uid);
    }
  }

  return { activeUids, shadowUids };
}

/**
 * Build all per-room floor finishes, wall paint / accent walls, dropped gypsum false ceilings
 * with optional warm cove strips, and interior light fixtures.
 */
export function buildFinishesAndLighting(
  apt: ApartmentData,
  finishes: Record<string, RoomFinish>,
  lighting: InteriorLighting,
  b: LayoutBuildingConfig = DEFAULT_BUILDING_CONFIG,
  opts: { mobileGpu?: boolean } = {},
): FinishesBuildResult {
  const mobile = opts.mobileGpu ?? isMobileGpu();
  const ceilH = ceilingHeightM(b);
  const group = new THREE.Group();
  group.name = 'interiors:finishes';
  const ceilingObjects: THREE.Object3D[] = [];
  const roomById = new Map(apt.rooms.map((r) => [r.id, r]));

  for (const r of apt.rooms) {
    const fin = finishes[r.id];
    if (!fin) continue;
    const rw = r.x1 - r.x0;
    const rd = r.z1 - r.z0;
    const cx = (r.x0 + r.x1) / 2;
    const cz = (r.z0 + r.z1) / 2;
    const floorY = r.floorOffsetM ?? 0;

    // 1. Floor finish overlay (y = floorY + 0.003 m: sits above shell floor patch, below sun heatmap)
    if (fin.floor && fin.floor !== 'default') {
      addFloorFinishPatch(group, r, fin.floor, floorY, `finish:floor:${r.id}`);
    }

    // 2. Wall paint & accent wall (clipped around all doors/windows/passages)
    const sides: WallSide[] = ['N', 'S', 'E', 'W'];
    for (const side of sides) {
      const col = fin.accentWall?.side === side ? fin.accentWall.color : fin.wallColor;
      if (col) addPaintedWallFace(group, r, side, col, apt.walls, apt.openings, b);
    }

    // 3. Dropped gypsum false ceiling with recessed centre tray + optional warm LED cove
    if (fin.falseCeiling && fin.falseCeiling.dropM >= 0.04) {
      const drop = Math.min(0.4, fin.falseCeiling.dropM);
      const band = Math.min(0.45, Math.min(rw, rd) * 0.24);
      const trayGroup = new THREE.Group();
      trayGroup.name = `finish:ceiling:${r.id}`;
      const gypsumMat = new THREE.MeshStandardMaterial({ color: 0xf7f5f0, roughness: 0.92 });
      const yMid = ceilH - drop / 2;

      // Four perimeter soffit boxes forming a clean central cove tray
      const addSoffit = (w: number, d: number, x: number, z: number) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, drop, d), gypsumMat);
        m.position.set(x, yMid, z);
        m.receiveShadow = true;
        trayGroup.add(m);
      };
      addSoffit(rw, band, cx, r.z0 + band / 2); // north
      addSoffit(rw, band, cx, r.z1 - band / 2); // south
      const innerD = Math.max(0.05, rd - band * 2);
      addSoffit(band, innerD, r.x0 + band / 2, cz); // west
      addSoffit(band, innerD, r.x1 - band / 2, cz); // east

      if (fin.falseCeiling.cove) {
        const coveHex = fin.falseCeiling.coveColor ?? '#ffd99e';
        const lit = lighting.enabled;
        const coveMat = new THREE.MeshStandardMaterial({
          color: coveHex,
          emissive: lit ? coveHex : '#000000',
          emissiveIntensity: lit ? 1.4 * lighting.intensity : 0,
          roughness: 0.4,
        });
        const yCove = ceilH - drop + 0.025;
        const innerW = Math.max(0.05, rw - band * 2);
        const stripT = 0.022;
        const addStrip = (w: number, d: number, x: number, z: number) => {
          const s = new THREE.Mesh(new THREE.BoxGeometry(w, stripT, d), coveMat);
          s.position.set(x, yCove, z);
          trayGroup.add(s);
        };
        addStrip(innerW, stripT, cx, r.z0 + band + stripT / 2);
        addStrip(innerW, stripT, cx, r.z1 - band - stripT / 2);
        addStrip(stripT, innerD, r.x0 + band + stripT / 2, cz);
        addStrip(stripT, innerD, r.x1 - band - stripT / 2, cz);
      }

      group.add(trayGroup);
      ceilingObjects.push(trayGroup);
    }
  }

  // 1b. Bridge open, wall-free interior floor junctions between rooms sharing the same floor finish
  // (e.g. unlabelled foyer–dining–living hall connector in Schedule C CAD plans).
  const obstacles: PlanRect[] = [...apt.walls, ...apt.shafts, ...apt.rails];
  const bridged: PlanRect[] = [];
  for (let i = 0; i < apt.rooms.length; i++) {
    const a = apt.rooms[i];
    const fa = finishes[a.id]?.floor;
    if (!fa || fa === 'default') continue;
    const ay = a.floorOffsetM ?? 0;
    for (let j = i + 1; j < apt.rooms.length; j++) {
      const bRoom = apt.rooms[j];
      const fb = finishes[bRoom.id]?.floor;
      if (fb !== fa || (bRoom.floorOffsetM ?? 0) !== ay) continue;

      // Check horizontal gap (along X) with overlapping Z
      const left = a.x1 <= bRoom.x0 ? a : bRoom;
      const right = left === a ? bRoom : a;
      const gapX = right.x0 - left.x1;
      const oz0 = Math.max(left.z0, right.z0);
      const oz1 = Math.min(left.z1, right.z1);
      if (gapX > 0.05 && gapX <= 1.5 && oz1 - oz0 >= 0.5) {
        const gapRect: PlanRect = { x0: left.x1, x1: right.x0, z0: oz0, z1: oz1 };
        // Also extend slightly north/south across a thin wall-line strip if another same-floor room borders it
        for (const cRoom of apt.rooms) {
          if (finishes[cRoom.id]?.floor !== fa || (cRoom.floorOffsetM ?? 0) !== ay) continue;
          if (cRoom.x0 <= gapRect.x0 + 0.02 && cRoom.x1 >= gapRect.x1 - 0.02) {
            if (cRoom.z1 < gapRect.z0 && gapRect.z0 - cRoom.z1 <= 0.25) {
              const ext: PlanRect = { x0: gapRect.x0, x1: gapRect.x1, z0: cRoom.z1, z1: gapRect.z0 };
              if (!obstacles.some((o) => rectsOverlap(ext, o, 0.01))) gapRect.z0 = cRoom.z1;
            }
            if (cRoom.z0 > gapRect.z1 && cRoom.z0 - gapRect.z1 <= 0.25) {
              const ext: PlanRect = { x0: gapRect.x0, x1: gapRect.x1, z0: gapRect.z1, z1: cRoom.z0 };
              if (!obstacles.some((o) => rectsOverlap(ext, o, 0.01))) gapRect.z1 = cRoom.z0;
            }
          }
        }
        const cx = (gapRect.x0 + gapRect.x1) / 2;
        const cz = (gapRect.z0 + gapRect.z1) / 2;
        const blocked =
          !pointInPolygon(cx, cz, apt.outline) ||
          obstacles.some((o) => rectsOverlap(gapRect, o, 0.01)) ||
          apt.rooms.some((rm) => rectsOverlap(gapRect, rm, 0.02)) ||
          bridged.some((br) => rectsOverlap(gapRect, br, 0.01));
        if (!blocked) {
          bridged.push(gapRect);
          addFloorFinishPatch(group, gapRect, fa, ay, `finish:floor:bridge:${left.id}-${right.id}`);
        }
      }
    }
  }

  // 4. Interior light fixtures (downlights, dining pendants + room-balanced PointLights & desktop hero shadows)
  const fixturesGroup = new THREE.Group();
  fixturesGroup.name = 'interiors:lighting';
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0xe8e6e1, roughness: 0.5 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xb89a64, roughness: 0.3, metalness: 0.78 });
  const cordMat = new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.8 });

  const selection = lighting.enabled
    ? selectActiveLightFixtures(lighting.fixtures, { mobileGpu: mobile })
    : { activeUids: new Set<string>(), shadowUids: new Set<string>() };
  let activePointLights = 0;

  for (const fx of lighting.fixtures) {
    const room = roomById.get(fx.roomId);
    const fin = finishes[fx.roomId];
    const ceilY = ceilingSurfaceYAt(room, fin, fx.x, fx.z, ceilH);
    const hex = cctToHex(lighting.cctK || fx.cctK);
    const glowMat = new THREE.MeshStandardMaterial({
      color: lighting.enabled ? hex : 0xd0d4d8,
      emissive: lighting.enabled ? hex : 0x000000,
      emissiveIntensity: lighting.enabled ? 1.8 * lighting.intensity : 0,
      roughness: 0.25,
    });

    const fixtureObj = new THREE.Group();
    let lightY = ceilY - 0.14;

    if (fx.kind === 'pendant') {
      const dropLen = 0.72;
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, dropLen, 8), cordMat);
      cord.position.set(fx.x, ceilY - dropLen / 2, fx.z);
      const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.025, 14), brassMat);
      canopy.position.set(fx.x, ceilY - 0.012, fx.z);
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.16, 20), brassMat);
      shade.position.set(fx.x, ceilY - dropLen - 0.06, fx.z);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 14, 10), glowMat);
      bulb.position.set(fx.x, ceilY - dropLen - 0.12, fx.z);
      fixtureObj.add(cord, canopy, shade, bulb);
      lightY = ceilY - dropLen - 0.22;
    } else {
      // Recessed downlight (mounted flush on actual ceiling surface at fixture X/Z)
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 16), bezelMat);
      bezel.position.set(fx.x, ceilY - 0.008, fx.z);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.015, 16), glowMat);
      disc.position.set(fx.x, ceilY - 0.01, fx.z);
      fixtureObj.add(bezel, disc);
    }

    fixturesGroup.add(fixtureObj);
    ceilingObjects.push(fixtureObj);

    if (lighting.enabled && selection.activeUids.has(fx.uid)) {
      const strength = Math.max(0.2, (fx.lumens / 750) * lighting.intensity * 1.45);
      const pl = new THREE.PointLight(hex, strength, 8.2, 1.5);
      pl.position.set(fx.x, lightY, fx.z);
      if (selection.shadowUids.has(fx.uid)) {
        pl.castShadow = true;
        pl.shadow.mapSize.set(512, 512);
        pl.shadow.bias = -0.0015;
        pl.shadow.normalBias = 0.025;
        pl.shadow.radius = 2.4;
        pl.shadow.camera.near = 0.12;
        pl.shadow.camera.far = 8.5;
      } else {
        pl.castShadow = false;
      }
      fixturesGroup.add(pl);
      activePointLights++;
    }
  }

  // Subtle indirect ceiling cove bounce lights on desktop GPUs for rooms with lit false-ceiling LED coves
  if (lighting.enabled && !mobile) {
    const maxTotalPointLights = 16;
    for (const r of apt.rooms) {
      if (activePointLights >= maxTotalPointLights) break;
      const fin = finishes[r.id];
      if (!fin?.falseCeiling?.cove || fin.falseCeiling.dropM < 0.04) continue;
      const coveColor = new THREE.Color(fin.falseCeiling.coveColor ?? '#ffd99e');
      const coveBounce = new THREE.PointLight(
        coveColor.getHex(),
        0.42 * lighting.intensity,
        Math.max(4.5, Math.hypot(r.x1 - r.x0, r.z1 - r.z0) * 0.9),
        1.6,
      );
      coveBounce.position.set((r.x0 + r.x1) / 2, ceilH - fin.falseCeiling.dropM * 0.5, (r.z0 + r.z1) / 2);
      coveBounce.castShadow = false;
      fixturesGroup.add(coveBounce);
      activePointLights++;
    }
  }

  group.add(fixturesGroup);
  return { group, ceilingObjects };
}
