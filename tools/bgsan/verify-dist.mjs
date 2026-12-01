#!/usr/bin/env node
/**
 * verify-dist.mjs — Automated privacy & completeness gate for the public `dist-bgsan/` Vercel bundle.
 * Ensures ONLY the Brigade Sanctuary campus app is packaged, with zero unit-specific files,
 * zero sourcemaps, and zero leaked personal strings.
 */
import fs from 'node:fs';
import path from 'node:path';

const DIST_DIR = path.resolve('dist-bgsan');
const REQUIRED_FILES = ['index.html', 'layouts/bgsan/config.json', 'layouts/bgsan/site.json'];

const FORBIDDEN_PATH_PATTERNS = [
  /e-1625/i,
  /e1625/i,
  /jaipur/i,
  /apartment\.json$/i,
  /plan\.png$/i,
  /host-tower/i,
  /interiors/i,
  /catalog\.json$/i,
  /\.map$/i,
];

const FORBIDDEN_CONTENT_PATTERNS = [
  { label: 'e-1625', re: /e-1625/i },
  { label: 'e1625', re: /e1625/i },
  { label: 'jaipur', re: /jaipur/i },
  { label: 'Tower E (yours)', re: /Tower E \(yours\)/i },
  { label: 'hostFloor', re: /"hostFloor"/ },
  { label: 'anchorAptMetres', re: /anchorAptMetres/ },
  { label: 'All 3D layouts hub link', re: /All 3D layouts/i },
  { label: 'yasharmaster', re: /yasharmaster/i },
  { label: 'apartment.json', re: /apartment\.json/i },
];

function walkFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

if (!fs.existsSync(DIST_DIR)) {
  console.error(`FAIL: ${DIST_DIR} does not exist. Run vite build --config vite.bgsan.config.ts first.`);
  process.exit(1);
}

const files = walkFiles(DIST_DIR);
const errors = [];

for (const req of REQUIRED_FILES) {
  if (!files.includes(req)) errors.push(`Missing required file: ${req}`);
}
if (!files.some((f) => f.startsWith('assets/') && f.endsWith('.js'))) {
  errors.push('Missing compiled JS asset in assets/');
}
if (!files.some((f) => f.startsWith('assets/') && f.endsWith('.css'))) {
  errors.push('Missing compiled CSS asset in assets/');
}

let totalBytes = 0;
for (const rel of files) {
  const full = path.join(DIST_DIR, rel);
  totalBytes += fs.statSync(full).size;

  for (const pat of FORBIDDEN_PATH_PATTERNS) {
    if (pat.test(rel)) {
      errors.push(`Forbidden file in public bundle: ${rel} (matched ${pat})`);
    }
  }

  if (/\.(html|json|js|css)$/i.test(rel)) {
    const text = fs.readFileSync(full, 'utf8');
    for (const { label, re } of FORBIDDEN_CONTENT_PATTERNS) {
      if (re.test(text)) {
        errors.push(`Forbidden content "${label}" found in ${rel}`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error('Public bgsan bundle privacy/completeness audit FAILED:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`PASS: dist-bgsan/ verified clean (${files.length} files, ${(totalBytes / 1024).toFixed(1)} KB):`);
for (const f of files) {
  const kb = (fs.statSync(path.join(DIST_DIR, f)).size / 1024).toFixed(1);
  console.log(`  - ${f} (${kb} KB)`);
}
