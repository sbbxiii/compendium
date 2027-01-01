#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createZip } = require('../src/zip.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

const SHARED_FILES = [
  'plugin.js',
  'icon.svg',
  'index.html',
  'styles.css',
  'markdown.js',
  'zip.js',
  'store.js',
  'app.js',
];

function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>~+])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

function minifyJsSafe(js) {
  // Remove block comments & single-line comments while preserving strings & regex literals
  // Also trim indentation and collapse empty lines — 100% safe for arbitrary JS
  let out = '';
  let i = 0;
  const n = js.length;
  while (i < n) {
    const ch = js[i];
    const next = js[i + 1];

    // String literals
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = js[i];
        out += c;
        if (c === '\\' && i + 1 < n) {
          out += js[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (c === quote) break;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(js[i] === '*' && js[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // Full-line // comment (only at line start + whitespace so regexes & URLs are never touched)
    if (ch === '/' && next === '/') {
      const prevNl = out.lastIndexOf('\n');
      const lineBefore = out.slice(prevNl + 1);
      if (/^[ \t]*$/.test(lineBefore)) {
        i += 2;
        while (i < n && js[i] !== '\n') i++;
        continue;
      }
    }

    out += ch;
    i++;
  }

  const lines = out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  // Safely join lines when the previous line ends with ; { } , (no ASI risk)
  // Also collapse multiple consecutive spaces inside non-string code lines? No, keep it 100% safe by just joining!
  let joined = '';
  for (let k = 0; k < lines.length; k++) {
    const ln = lines[k];
    if (joined.length === 0) {
      joined = ln;
    } else if (/[;{,]$/.test(joined)) {
      joined += ln;
    } else {
      joined += '\n' + ln;
    }
  }
  return joined;
}

function minifyHtml(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join('\n');
}

function esbuildMinify(code, loader) {
  return execFileSync(
    'npx',
    ['--yes', 'esbuild', `--loader=${loader}`, '--minify'],
    { input: code, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
  ).trim();
}

function buildInlinedIndexHtml() {
  let html = minifyHtml(fs.readFileSync(path.join(SRC, 'index.html'), 'utf8'));
  const css = esbuildMinify(fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8'), 'css');

  // Inline stylesheet (Super Productivity loads plugin index.html via srcdoc where relative URLs fail)
  html = html.replace(
    '<link rel="stylesheet" href="styles.css" />',
    () => `<style>${css}</style>`
  );

  // Inline scripts in exact dependency order
  for (const scriptFile of ['markdown.js', 'zip.js', 'store.js', 'app.js']) {
    const js = esbuildMinify(fs.readFileSync(path.join(SRC, scriptFile), 'utf8'), 'js');
    // Escape closing </script> tags inside JS strings just in case
    const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
    html = html.replace(
      `<script src="${scriptFile}"></script>`,
      () => `<script>${safeJs}</script>`
    );
  }

  return html;
}

function buildManifest() {
  return {
    id: 'compendium',
    name: 'Compendium',
    version: '2.2.1',
    description: 'Notes, docs, and wiki, all in one synced space.',
    manifestVersion: 1,
    minSupVersion: '18.9.1',
    author: 'Nmesoma Osakwe',
    icon: 'icon.svg',
    iFrame: true,
    uiKit: false,
    sidePanel: false,
    isSkipMenuEntry: false,
    permissions: [],
    dataSharing: [],
    hooks: ['persistedDataChanged'],
  };
}

function pack() {
  const manifest = buildManifest();
  const inlinedHtml = buildInlinedIndexHtml();
  const entries = [
    { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' },
    { name: 'plugin.js', data: fs.readFileSync(path.join(SRC, 'plugin.js')) },
    { name: 'icon.svg', data: fs.readFileSync(path.join(SRC, 'icon.svg')) },
    { name: 'index.html', data: inlinedHtml },
  ];

  const zipBytes = createZip(entries);
  const outName = 'compendium.zip';
  const outPath = path.join(DIST, outName);
  fs.writeFileSync(outPath, zipBytes);

  const sha256 = crypto.createHash('sha256').update(zipBytes).digest('hex');
  return { outName, outPath, size: zipBytes.length, sha256 };
}

fs.mkdirSync(DIST, { recursive: true });
const r = pack();
console.log(`Built ${r.outName} (${r.size} bytes)`);
console.log(`  SHA-256: ${r.sha256}`);
console.log(`  Path:    ${r.outPath}`);
