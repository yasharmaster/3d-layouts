import type { InteriorDesign } from '../interiors/types';
import { parseImportedDesign } from '../interiors/parseDesign';

export interface ShareableState {
  mode: 'walk' | 'orbit';
  /** Walk pose (when mode === 'walk') */
  x?: number;
  z?: number;
  /** Plan heading in degrees (0 = plan-up -z, 90 = +x) */
  h?: number;
  /** Pitch in degrees (-85..85) */
  p?: number;
  /** Orbit camera position + target (when mode === 'orbit') */
  cam?: [number, number, number];
  target?: [number, number, number];
  /** Local IST date YYYY-MM-DD */
  date?: string;
  /** Local IST minutes since midnight (0..1439) */
  minutes?: number;
  /** Active interior design id */
  designId?: string;
  /** Interior lights on/off */
  lightsOn?: boolean;
  /** Optional full custom/modified interior design (compressed in URL hash `data=...`) */
  customDesign?: InteriorDesign;
}

const r2 = (n: number) => Number(n.toFixed(2));
const r1 = (n: number) => Number(n.toFixed(1));

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function readStreamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

type CompactItemTuple = [
  uid: string,
  catalogId: string,
  label: string,
  x: number,
  z: number,
  y: number | null,
  rotationDeg: number,
  width: number,
  depth: number,
  height: number,
  color: string,
  secondaryColor: string,
  glbUrl: string,
  chaiseSide: string,
];

type CompactFixtureTuple = [
  uid: string,
  roomId: string,
  kind: string,
  x: number,
  z: number,
  lumens: number,
  cctK: number,
];

interface CompactDesignWire {
  i: string;
  n: string;
  d: string;
  f: InteriorDesign['finishes'];
  l: [enabled: 0 | 1, cctK: number, intensity: number, fixtures: CompactFixtureTuple[]];
  it: CompactItemTuple[];
}

/** Compress an InteriorDesign into a compact base64url token using native deflate-raw. */
export async function compressDesignPayload(design: InteriorDesign): Promise<string> {
  // Strip blob: URLs (local-only) and pack items/fixtures as key-free tuples so 50+ item designs stay < 3 KB in URLs
  const compact: CompactDesignWire = {
    i: design.id,
    n: design.name,
    d: design.description ?? '',
    f: design.finishes,
    l: [
      design.lighting.enabled ? 1 : 0,
      design.lighting.cctK,
      design.lighting.intensity,
      design.lighting.fixtures.map((fx) => [fx.uid, fx.roomId, fx.kind, fx.x, fx.z, fx.lumens, fx.cctK]),
    ],
    it: design.items.map((it) => [
      it.uid,
      it.catalogId,
      it.label ?? '',
      it.x,
      it.z,
      it.y ?? null,
      it.rotationDeg,
      it.width,
      it.depth,
      it.height,
      it.color,
      it.secondaryColor ?? '',
      it.glbUrl && !it.glbUrl.startsWith('blob:') ? it.glbUrl : '',
      it.chaiseSide ?? '',
    ]),
  };
  const raw = new TextEncoder().encode(JSON.stringify(compact));
  if (typeof CompressionStream === 'function') {
    const cs = new CompressionStream('deflate-raw');
    const w = cs.writable.getWriter();
    void w.write(raw).then(() => w.close());
    const compressed = await readStreamBytes(cs.readable);
    return `z2.${bytesToBase64Url(compressed)}`;
  }
  return `r2.${bytesToBase64Url(raw)}`;
}

function expandCompactWire(wire: CompactDesignWire): InteriorDesign {
  const obj = {
    id: wire.i,
    name: wire.n,
    description: wire.d,
    builtin: false,
    finishes: wire.f,
    lighting: {
      enabled: wire.l[0] === 1,
      cctK: wire.l[1],
      intensity: wire.l[2],
      fixtures: wire.l[3].map((fx) => ({
        uid: fx[0],
        roomId: fx[1],
        kind: fx[2],
        x: fx[3],
        z: fx[4],
        lumens: fx[5],
        cctK: fx[6],
      })),
    },
    items: wire.it.map((t) => ({
      uid: t[0],
      catalogId: t[1],
      label: t[2] || undefined,
      x: t[3],
      z: t[4],
      y: typeof t[5] === 'number' ? t[5] : undefined,
      rotationDeg: t[6],
      width: t[7],
      depth: t[8],
      height: t[9],
      color: t[10],
      secondaryColor: t[11] || undefined,
      glbUrl: t[12] || undefined,
      chaiseSide: t[13] || undefined,
    })),
  };
  return parseImportedDesign(JSON.stringify(obj));
}

/** Decompress a `data=` token (`z2.` / `r2.` compact tuples or legacy `z.` / `r.` JSON) into a validated InteriorDesign. */
export async function decompressDesignPayload(token: string): Promise<InteriorDesign> {
  if (token.startsWith('z2.')) {
    if (typeof DecompressionStream !== 'function') throw new Error('DecompressionStream unavailable');
    const bytes = base64UrlToBytes(token.slice(3));
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter();
    void w.write(bytes as unknown as BufferSource).then(() => w.close());
    const raw = await readStreamBytes(ds.readable);
    return expandCompactWire(JSON.parse(new TextDecoder().decode(raw)) as CompactDesignWire);
  }
  if (token.startsWith('r2.')) {
    const raw = base64UrlToBytes(token.slice(3));
    return expandCompactWire(JSON.parse(new TextDecoder().decode(raw)) as CompactDesignWire);
  }
  if (token.startsWith('z.')) {
    if (typeof DecompressionStream !== 'function') throw new Error('DecompressionStream unavailable');
    const bytes = base64UrlToBytes(token.slice(2));
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter();
    void w.write(bytes as unknown as BufferSource).then(() => w.close());
    const raw = await readStreamBytes(ds.readable);
    return parseImportedDesign(new TextDecoder().decode(raw));
  }
  if (token.startsWith('r.')) {
    const raw = base64UrlToBytes(token.slice(2));
    return parseImportedDesign(new TextDecoder().decode(raw));
  }
  throw new Error('Unknown shared design encoding');
}

/** Encode viewer & interior state into a compact URL hash string (starting with '#'). */
export async function encodeShareHash(state: ShareableState): Promise<string> {
  const p = new URLSearchParams();
  p.set('m', state.mode);
  if (state.mode === 'walk') {
    if (state.x !== undefined) p.set('x', String(r2(state.x)));
    if (state.z !== undefined) p.set('z', String(r2(state.z)));
    if (state.h !== undefined) p.set('h', String(r1(state.h)));
    if (state.p !== undefined && Math.abs(state.p) >= 0.5) p.set('p', String(r1(state.p)));
  } else {
    if (state.cam) p.set('cam', state.cam.map(r2).join(','));
    if (state.target) p.set('tgt', state.target.map(r2).join(','));
  }
  if (state.date) p.set('d', state.date);
  if (state.minutes !== undefined) p.set('t', String(Math.round(state.minutes)));
  if (state.designId) p.set('design', state.designId);
  if (state.lightsOn !== undefined) p.set('lit', state.lightsOn ? '1' : '0');
  if (state.customDesign) {
    p.set('data', await compressDesignPayload(state.customDesign));
  }
  return `#${p.toString()}`;
}

function parseVec3(s: string | null): [number, number, number] | undefined {
  if (!s) return undefined;
  const parts = s.split(',').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return undefined;
  return [parts[0], parts[1], parts[2]];
}

/** Decode a URL hash (e.g. `#m=walk&x=9.25&...`) into a ShareableState, or null if empty/unrelated. */
export async function decodeShareHash(hash: string): Promise<ShareableState | null> {
  const clean = hash.replace(/^#/, '').trim();
  if (!clean) return null;
  const p = new URLSearchParams(clean);
  if (!p.has('m') && !p.has('design') && !p.has('d') && !p.has('t') && !p.has('data')) return null;

  const mode = p.get('m') === 'orbit' ? 'orbit' : 'walk';
  const num = (k: string): number | undefined => {
    const v = p.get(k);
    if (v === null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };

  const state: ShareableState = {
    mode,
    x: num('x'),
    z: num('z'),
    h: num('h'),
    p: num('p'),
    cam: parseVec3(p.get('cam')),
    target: parseVec3(p.get('tgt')),
    date: /^\d{4}-\d{2}-\d{2}$/.test(p.get('d') ?? '') ? p.get('d')! : undefined,
    minutes: num('t'),
    designId: p.get('design') || undefined,
    lightsOn: p.has('lit') ? p.get('lit') === '1' : undefined,
  };

  const dataToken = p.get('data');
  if (dataToken) {
    try {
      state.customDesign = await decompressDesignPayload(dataToken);
    } catch (err) {
      console.warn('Could not decode shared custom interior design:', err);
    }
  }
  return state;
}
