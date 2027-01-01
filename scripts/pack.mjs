#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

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

function createDeflatedZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compressedBuf.length < rawBuf.length;
    const dataBuf = useDeflate ? compressedBuf : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = zlib.crc32(rawBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x0021, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x0021, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function buildManifest() {
  return {
    id: 'compendium',
    name: 'Compendium',
    version: '2.2.7',
    description: 'Notes, docs, and wiki, all in one synced space.',
    manifestVersion: 1,
    minSupVersion: '18.9.1',
    author: 'Nmesoma Osakwe',
    icon: 'icon.svg',
    type: 'standard',
    assets: [],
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

  const zipBytes = createDeflatedZip(entries);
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
