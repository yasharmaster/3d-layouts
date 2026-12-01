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

/** Compress an InteriorDesign JSON string into a compact base64url token using native deflate-raw. */
export async function compressDesignPayload(design: InteriorDesign): Promise<string> {
  // Strip blob: URLs (local-only) before sharing
  const sanitized: InteriorDesign = {
    ...design,
    builtin: false,
    items: design.items.map((it) => (it.glbUrl?.startsWith('blob:') ? { ...it, glbUrl: undefined } : it)),
  };
  const raw = new TextEncoder().encode(JSON.stringify(sanitized));
  if (typeof CompressionStream === 'function') {
    const cs = new CompressionStream('deflate-raw');
    const w = cs.writable.getWriter();
    void w.write(raw).then(() => w.close());
    const compressed = await readStreamBytes(cs.readable);
    return `z.${bytesToBase64Url(compressed)}`;
  }
  return `r.${bytesToBase64Url(raw)}`;
}

/** Decompress a `data=` token back into a validated InteriorDesign. */
export async function decompressDesignPayload(token: string): Promise<InteriorDesign> {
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
