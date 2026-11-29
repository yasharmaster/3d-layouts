#!/usr/bin/env node
/**
 * extract-plan.mjs — dependency-free PDF vector extractor for the E-1625 layout.
 *
 * Reads the CAD-exported layout PDF (kept privately in source/, never committed),
 * walks the page content streams (incl. Form XObjects), tracks the CTM and the
 * CAD layer (Optional Content Group) of every path, and writes:
 *   source/extract/segments.json  – all line segments in PDF points, tagged by layer
 *   source/extract/texts.json     – decoded text runs with positions
 *   source/extract/layers.json    – per-layer statistics
 *
 * Usage: node tools/extract-plan.mjs [path/to/layout.pdf]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const pdfPath = process.argv[2] ?? 'source/BGSAN-E-1625-Layout.pdf';
const outDir = 'source/extract';
const buf = fs.readFileSync(pdfPath);
const txt = buf.toString('latin1');

// ---------------------------------------------------------------- objects
/** @type {Map<number,{dict:string, start:number, end:number, isStream:boolean, body:string}>} */
const objects = new Map();
{
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  const marks = [];
  while ((m = re.exec(txt))) marks.push({ num: +m[1], at: m.index, bodyAt: m.index + m[0].length });
  for (let i = 0; i < marks.length; i++) {
    const { num, bodyAt } = marks[i];
    const endObj = txt.indexOf('endobj', bodyAt);
    const body = txt.slice(bodyAt, endObj);
    const sIdx = body.search(/stream\r?\n/);
    if (sIdx >= 0 && /^\s*<</.test(body)) {
      const dict = body.slice(0, sIdx);
      const nl = body[sIdx + 6] === '\r' ? 8 : 7;
      const start = bodyAt + sIdx + nl;
      const lenM = /\/Length\s+(\d+)(\s+0\s+R)?/.exec(dict);
      let len = lenM ? +lenM[1] : -1;
      if (lenM && lenM[2]) len = -1; // indirect length – fall back to endstream search
      const end = len >= 0 ? start + len : txt.indexOf('endstream', start);
      objects.set(num, { dict, start, end, isStream: true, body: dict });
    } else {
      objects.set(num, { dict: body, start: 0, end: 0, isStream: false, body });
    }
  }
}

function streamData(num) {
  const o = objects.get(num);
  if (!o || !o.isStream) throw new Error(`obj ${num} is not a stream`);
  const raw = buf.subarray(o.start, o.end);
  if (/\/FlateDecode/.test(o.dict)) {
    try { return zlib.inflateSync(raw); } catch { return zlib.inflateRawSync(raw.subarray(2)); }
  }
  return raw;
}
const ref = (s) => { const m = /(\d+)\s+0\s+R/.exec(s); return m ? +m[1] : null; };
function dictEntry(dict, key) {
  // returns the raw text following /key up to the next top-level key (rough but adequate here)
  const i = dict.indexOf('/' + key);
  if (i < 0) return null;
  return dict.slice(i + key.length + 1);
}
function nameMap(dictText) {
  // parse "<< /A 1 0 R /B 2 0 R >>" into {A:1,B:2}
  const out = {};
  const re = /\/([^\s/<>[\]()]+)\s+(\d+)\s+0\s+R/g;
  let m;
  while ((m = re.exec(dictText))) out[m[1]] = +m[2];
  return out;
}
function subDict(text) {
  // text starts at (or before) "<<" — return balanced << ... >>
  const s = text.indexOf('<<');
  let depth = 0;
  for (let i = s; i < text.length - 1; i++) {
    if (text[i] === '<' && text[i + 1] === '<') { depth++; i++; }
    else if (text[i] === '>' && text[i + 1] === '>') { depth--; i++; if (depth === 0) return text.slice(s, i + 1); }
  }
  return text.slice(s);
}
function resolveDict(entryText) {
  // entry may be inline dict or reference
  const t = entryText.trimStart();
  if (t.startsWith('<<')) return subDict(t);
  const r = ref(t);
  return r != null ? objects.get(r).body : '';
}

// ---------------------------------------------------------------- page
const pageNum = [...objects.entries()].find(([, o]) => /\/Type\s*\/Page\b(?!s)/.test(o.body))[0];
const page = objects.get(pageNum).body;
const contentsRef = ref(dictEntry(page, 'Contents'));
let contentRefs;
{
  const c = objects.get(contentsRef);
  if (c.isStream) contentRefs = [contentsRef];
  else contentRefs = [...c.body.matchAll(/(\d+)\s+0\s+R/g)].map((m) => +m[1]);
}
const pageRes = resolveDict(dictEntry(page, 'Resources'));

// OCG names
const ocgName = new Map(); // objnum -> name
for (const [n, o] of objects) {
  const m = /\/Name\s*\(([^)]*)\)/.exec(o.body);
  if (m && /\/Type\s*\/OCG/.test(o.body)) ocgName.set(n, m[1]);
}

// fonts → ToUnicode maps
const fontCache = new Map();
function loadFont(fontRef) {
  if (fontCache.has(fontRef)) return fontCache.get(fontRef);
  const fd = objects.get(fontRef).body;
  const tu = dictEntry(fd, 'ToUnicode');
  const map = new Map();
  let twoByte = /\/Type0/.test(fd);
  if (tu) {
    const cm = streamData(ref(tu)).toString('latin1');
    for (const blk of cm.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const p of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(parseInt(p[1], 16), hexToStr(p[2]));
    }
    for (const blk of cm.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const p of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        const a = parseInt(p[1], 16), b = parseInt(p[2], 16), d = parseInt(p[3], 16);
        for (let c = a; c <= b; c++) map.set(c, String.fromCodePoint(d + c - a));
      }
    }
  }
  const f = { map, twoByte };
  fontCache.set(fontRef, f);
  return f;
}
function hexToStr(h) {
  let s = '';
  for (let i = 0; i + 3 < h.length + 0; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
  return s;
}

// ---------------------------------------------------------------- tokenizer
function* tokens(data) {
  const s = data.toString('latin1');
  const n = s.length;
  let i = 0;
  const ws = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f' || c === '\0';
  const delim = (c) => ws(c) || '()<>[]{}/%'.includes(c);
  while (i < n) {
    const c = s[i];
    if (ws(c)) { i++; continue; }
    if (c === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (c === '/') { let j = i + 1; while (j < n && !delim(s[j])) j++; yield { t: 'name', v: s.slice(i + 1, j) }; i = j; continue; }
    if (c === '(') {
      let depth = 1, j = i + 1, out = '';
      while (j < n && depth) {
        const ch = s[j];
        if (ch === '\\') { out += s[j + 1]; j += 2; continue; }
        if (ch === '(') depth++;
        if (ch === ')') { depth--; if (!depth) break; }
        out += ch; j++;
      }
      yield { t: 'str', v: out, hex: false }; i = j + 1; continue;
    }
    if (c === '<' && s[i + 1] === '<') { yield { t: 'dict<' }; i += 2; continue; }
    if (c === '>' && s[i + 1] === '>') { yield { t: 'dict>' }; i += 2; continue; }
    if (c === '<') { const j = s.indexOf('>', i); yield { t: 'str', v: s.slice(i + 1, j).replace(/\s+/g, ''), hex: true }; i = j + 1; continue; }
    if (c === '[') { yield { t: '[' }; i++; continue; }
    if (c === ']') { yield { t: ']' }; i++; continue; }
    let j = i; while (j < n && !delim(s[j])) j++;
    const w = s.slice(i, j); i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) { yield { t: 'num', v: parseFloat(w) }; continue; }
    if (w === 'BI') { // skip inline image
      const e = s.indexOf('EI', i); i = e + 2; continue;
    }
    yield { t: 'op', v: w };
  }
}

// ---------------------------------------------------------------- interpreter
const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const r3 = (v) => Math.round(v * 1000) / 1000;

const segments = []; // {L:layer, p:[x1,y1,x2,y2], k:'S'|'f'|'B'|'n', w:lineWidthPt, sub:pathId}
const texts = [];
let pathId = 0;

function run(data, resText, ctm0, layerStack0) {
  const props = nameMap(resolveDict(dictEntry(resText, 'Properties') ?? '<<>>'));
  const xobjs = nameMap(resolveDict(dictEntry(resText, 'XObject') ?? '<<>>'));
  const fonts = nameMap(resolveDict(dictEntry(resText, 'Font') ?? '<<>>'));
  let gs = { ctm: ctm0, lw: 1 };
  const gstack = [];
  const layers = [...layerStack0];
  let stack = [];
  let cur = []; // current path subpaths: arrays of points (already transformed)
  let sp = null;
  let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0], font = null, fsize = 1, leading = 0;
  const layerName = () => {
    for (let i = layers.length - 1; i >= 0; i--) if (layers[i]) return layers[i];
    return '(none)';
  };
  const flush = (kind) => {
    const L = layerName();
    const id = pathId++;
    // effective line width in points (scale by sqrt|det|)
    const sc = Math.sqrt(Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]));
    for (const sub of cur) {
      for (let i = 1; i < sub.pts.length; i++) {
        const a = sub.pts[i - 1], b = sub.pts[i];
        if (a[0] === b[0] && a[1] === b[1]) continue;
        segments.push({ L, p: [r3(a[0]), r3(a[1]), r3(b[0]), r3(b[1])], k: kind, w: r3(gs.lw * sc), id });
      }
      if (sub.closed && sub.pts.length > 2) {
        const a = sub.pts[sub.pts.length - 1], b = sub.pts[0];
        if (a[0] !== b[0] || a[1] !== b[1]) segments.push({ L, p: [r3(a[0]), r3(a[1]), r3(b[0]), r3(b[1])], k: kind, w: r3(gs.lw * sc), id });
      }
    }
    cur = []; sp = null;
  };
  const showText = (str) => {
    if (!font) return;
    let s = '';
    if (str.hex) {
      const step = font.twoByte ? 4 : 2;
      for (let i = 0; i + step <= str.v.length; i += step) {
        const code = parseInt(str.v.slice(i, i + step), 16);
        s += font.map.get(code) ?? '?';
      }
    } else {
      for (const ch of str.v) s += font.map.get(ch.charCodeAt(0)) ?? ch;
    }
    const m = mul(tm, gs.ctm);
    const [x, y] = apply(m, 0, 0);
    const size = fsize * Math.hypot(m[0], m[1]);
    const angle = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
    texts.push({ L: layerName(), s, x: r3(x), y: r3(y), size: r3(size), angle: r3(angle) });
  };
  for (const tk of tokens(data)) {
    if (tk.t === 'dict<' || tk.t === 'dict>') { stack.push(tk); continue; }
    if (tk.t !== 'op') { stack.push(tk); continue; }
    const op = tk.v;
    const nums = () => stack.filter((x) => x.t === 'num').map((x) => x.v);
    switch (op) {
      case 'q': gstack.push({ ...gs }); break;
      case 'Q': gs = gstack.pop() ?? gs; break;
      case 'cm': { const v = nums(); gs.ctm = mul(v, gs.ctm); break; }
      case 'w': gs.lw = nums()[0]; break;
      case 'm': { const [x, y] = nums(); sp = { pts: [apply(gs.ctm, x, y)], closed: false }; cur.push(sp); break; }
      case 'l': { const [x, y] = nums(); if (!sp) { sp = { pts: [], closed: false }; cur.push(sp); } sp.pts.push(apply(gs.ctm, x, y)); break; }
      case 'c': case 'v': case 'y': {
        const v = nums();
        const p0 = sp.pts[sp.pts.length - 1];
        let c1, c2, p3;
        if (op === 'c') { c1 = apply(gs.ctm, v[0], v[1]); c2 = apply(gs.ctm, v[2], v[3]); p3 = apply(gs.ctm, v[4], v[5]); }
        else if (op === 'v') { c1 = p0; c2 = apply(gs.ctm, v[0], v[1]); p3 = apply(gs.ctm, v[2], v[3]); }
        else { c1 = apply(gs.ctm, v[0], v[1]); p3 = apply(gs.ctm, v[2], v[3]); c2 = p3; }
        for (let i = 1; i <= 8; i++) {
          const t = i / 8, u = 1 - t;
          sp.pts.push([
            u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p3[0],
            u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p3[1],
          ]);
        }
        break;
      }
      case 're': {
        const [x, y, w, h] = nums();
        sp = { pts: [apply(gs.ctm, x, y), apply(gs.ctm, x + w, y), apply(gs.ctm, x + w, y + h), apply(gs.ctm, x, y + h)], closed: true };
        cur.push(sp); sp = null; break;
      }
      case 'h': if (sp) sp.closed = true; break;
      case 'S': flush('S'); break;
      case 's': if (sp) sp.closed = true; flush('S'); break;
      case 'f': case 'F': case 'f*': flush('f'); break;
      case 'B': case 'B*': flush('B'); break;
      case 'b': case 'b*': if (sp) sp.closed = true; flush('B'); break;
      case 'n': cur = []; sp = null; break; // clipping path only
      case 'W': case 'W*': break;
      case 'BDC': {
        const names = stack.filter((x) => x.t === 'name');
        if (names[0]?.v === 'OC' && names[1]) {
          const r = props[names[1].v];
          layers.push(r != null ? ocgName.get(r) ?? `oc?${names[1].v}` : `oc?${names[1].v}`);
        } else layers.push(null);
        break;
      }
      case 'BMC': layers.push(null); break;
      case 'EMC': layers.pop(); break;
      case 'BT': tm = [1, 0, 0, 1, 0, 0]; tlm = [1, 0, 0, 1, 0, 0]; break;
      case 'ET': break;
      case 'Tf': { const nm = stack.find((x) => x.t === 'name'); fsize = nums()[0]; font = fonts[nm.v] != null ? loadFont(fonts[nm.v]) : null; break; }
      case 'Tm': { const v = nums(); tm = v; tlm = v; break; }
      case 'Td': { const [x, y] = nums(); tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; break; }
      case 'TD': { const [x, y] = nums(); leading = -y; tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; break; }
      case 'TL': leading = nums()[0]; break;
      case 'T*': tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm; break;
      case 'Tj': case "'": case '"': { const st = stack.filter((x) => x.t === 'str').pop(); if (st) showText(st); break; }
      case 'TJ': {
        const parts = stack.filter((x) => x.t === 'str');
        if (parts.length) showText({ hex: parts[0].hex, v: parts.map((p) => p.v).join('') });
        break;
      }
      case 'Do': {
        const nm = stack.find((x) => x.t === 'name');
        const r = xobjs[nm?.v];
        if (r != null) {
          const o = objects.get(r);
          if (/\/Subtype\s*\/Form/.test(o.dict)) {
            const mm = /\/Matrix\s*\[([^\]]*)\]/.exec(o.dict);
            const fm = mm ? mm[1].trim().split(/\s+/).map(Number) : [1, 0, 0, 1, 0, 0];
            const res = dictEntry(o.dict, 'Resources') ? resolveDict(dictEntry(o.dict, 'Resources')) : resText;
            run(streamData(r), res, mul(fm, gs.ctm), layers);
          }
        }
        break;
      }
      default: break;
    }
    stack = [];
  }
}

const all = Buffer.concat(contentRefs.map((r) => { const d = streamData(r); return Buffer.concat([d, Buffer.from('\n')]); }));
run(all, pageRes, [1, 0, 0, 1, 0, 0], []);

// ---------------------------------------------------------------- output
fs.mkdirSync(outDir, { recursive: true });
const stats = {};
for (const s of segments) {
  const st = (stats[s.L] ??= { segments: 0, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, kinds: {} });
  st.segments++;
  st.kinds[s.k] = (st.kinds[s.k] ?? 0) + 1;
  st.minX = Math.min(st.minX, s.p[0], s.p[2]); st.maxX = Math.max(st.maxX, s.p[0], s.p[2]);
  st.minY = Math.min(st.minY, s.p[1], s.p[3]); st.maxY = Math.max(st.maxY, s.p[1], s.p[3]);
}
for (const t of texts) { const st = (stats[t.L] ??= { segments: 0, kinds: {} }); st.texts = (st.texts ?? 0) + 1; }
fs.writeFileSync(path.join(outDir, 'segments.json'), JSON.stringify(segments));
fs.writeFileSync(path.join(outDir, 'texts.json'), JSON.stringify(texts, null, 1));
fs.writeFileSync(path.join(outDir, 'layers.json'), JSON.stringify(stats, null, 1));
const mb = /\/MediaBox\s*\[([^\]]*)\]/.exec(page)[1].trim();
console.log(`page obj ${pageNum}, MediaBox [${mb}], ${contentRefs.length} content streams`);
console.log(`${segments.length} segments, ${texts.length} text runs, ${Object.keys(stats).length} layers → ${outDir}/`);
