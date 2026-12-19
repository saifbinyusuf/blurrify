#!/usr/bin/env node
/**
 * Validates the built `dist/` directory against Cloudflare Pages deployment
 * requirements and blurrify's offline/privacy invariants:
 *   1. Required files exist (index.html, _headers, sw.js, manifests, ort/*).
 *   2. `_headers` configures COOP: same-origin and COEP: credentialless.
 *   3. Every file in `dist/` is strictly under Cloudflare Pages' 25 MiB cap.
 *   4. Zero `.onnx` weight files exist inside `dist/`.
 *   5. `sw.js` precaches the app shell without duplicates, `.onnx`, or `ort/*.wasm`.
 */
import fs from 'node:fs';
import path from 'node:path';

const DIST_DIR = path.resolve(import.meta.dirname, '../dist');
const CF_PAGES_MAX_BYTES = 25 * 1024 * 1024;

const REQUIRED_FILES = [
  'index.html',
  '_headers',
  'sw.js',
  'manifest.webmanifest',
  'models-manifest.json',
  'ort/ort-wasm-simd-threaded.jspi.wasm',
  'ort/ort-wasm-simd-threaded.jspi.mjs',
  'ort/ort-wasm-simd-threaded.wasm',
  'ort/ort-wasm-simd-threaded.mjs',
];

function walkFiles(dir, baseDir = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      const stat = fs.statSync(full);
      results.push({
        rel: path.relative(baseDir, full).split(path.sep).join('/'),
        bytes: stat.size,
      });
    }
  }
  return results;
}

function fail(message) {
  console.error(`[verify-pages] FAIL: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(DIST_DIR)) {
  fail(`Missing dist directory at ${DIST_DIR}. Run "npm run build" first.`);
}

const errors = [];

for (const rel of REQUIRED_FILES) {
  if (!fs.existsSync(path.join(DIST_DIR, rel))) {
    errors.push(`Missing required file: dist/${rel}`);
  }
}

const headersPath = path.join(DIST_DIR, '_headers');
if (fs.existsSync(headersPath)) {
  const headers = fs.readFileSync(headersPath, 'utf8');
  if (!/Cross-Origin-Opener-Policy:\s*same-origin/i.test(headers)) {
    errors.push('dist/_headers missing "Cross-Origin-Opener-Policy: same-origin"');
  }
  if (!/Cross-Origin-Embedder-Policy:\s*credentialless/i.test(headers)) {
    errors.push('dist/_headers missing "Cross-Origin-Embedder-Policy: credentialless"');
  }
}

const files = walkFiles(DIST_DIR);
let largest = { rel: '', bytes: 0 };
for (const file of files) {
  if (file.bytes > largest.bytes) {
    largest = file;
  }
  if (file.bytes >= CF_PAGES_MAX_BYTES) {
    errors.push(
      `File exceeds Cloudflare Pages 25 MiB limit: dist/${file.rel} (${(file.bytes / (1024 * 1024)).toFixed(2)} MiB)`,
    );
  }
  if (file.rel.toLowerCase().endsWith('.onnx')) {
    errors.push(`Bundled ONNX model weight found in dist/: dist/${file.rel}`);
  }
}

const swPath = path.join(DIST_DIR, 'sw.js');
if (fs.existsSync(swPath)) {
  const swText = fs.readFileSync(swPath, 'utf8');
  const precacheMatch = swText.match(/precacheAndRoute\((\[[\s\S]*?\]),/);
  if (!precacheMatch) {
    errors.push('dist/sw.js does not contain a recognizable precacheAndRoute(...) manifest');
  } else {
    const urls = [...precacheMatch[1].matchAll(/url:"([^"]+)"/g)].map((m) => m[1]);
    const requiredInSw = ['index.html', 'models-manifest.json', 'icons/icon-192.png'];
    for (const target of requiredInSw) {
      const count = urls.filter((u) => u === target).length;
      if (count === 0) {
        errors.push(`dist/sw.js precache missing "${target}"`);
      } else if (target === 'icons/icon-192.png' && count > 1) {
        errors.push(`dist/sw.js precache contains duplicate "${target}" (${count} entries)`);
      }
    }
    if (!urls.some((u) => u.includes('ml.worker'))) {
      errors.push('dist/sw.js precache missing ml.worker bundle');
    }
    if (!urls.some((u) => u.includes('video.worker'))) {
      errors.push('dist/sw.js precache missing video.worker bundle');
    }
    for (const u of urls) {
      if (u.toLowerCase().endsWith('.onnx')) {
        errors.push(`dist/sw.js must not precache ONNX model weight: ${u}`);
      }
      if (/^ort\/.*\.wasm$/i.test(u)) {
        errors.push(`dist/sw.js must not precache large ORT wasm file: ${u}`);
      }
    }
    console.log(`[verify-pages] SW precache entries: ${urls.length}`);
  }
}

if (errors.length > 0) {
  for (const err of errors) {
    console.error(`[verify-pages] ERROR: ${err}`);
  }
  process.exit(1);
}

const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
console.log(
  `[verify-pages] OK: ${files.length} files, ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB total, largest dist/${largest.rel} (${(largest.bytes / (1024 * 1024)).toFixed(2)} MiB < 25.00 MiB cap)`,
);
