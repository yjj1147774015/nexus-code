#!/usr/bin/env node
/**
 * Pure Node.js cross-platform icon generator (zero native/OS tool dependencies).
 * Outputs:
 *   - apps/desktop/assets/icon.svg
 *   - apps/desktop/assets/icon.png (512x512)
 *   - apps/desktop/assets/icon.ico (Windows multi-size PNG-in-ICO: 16, 32, 48, 256)
 *   - apps/desktop/assets/icon.icns (macOS ic07/ic08/ic09/ic10)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS_DIR = join(ROOT, 'apps', 'desktop', 'assets');
mkdirSync(ASSETS_DIR, { recursive: true });

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.08;
  const half = size / 2;
  const boxHalf = size / 2 - pad;
  const cornerR = size * 0.21;

  // Mesh nodes forming a multi-agent Nexus diamond/hexagon constellation
  const nodes = [
    [0.5, 0.23],
    [0.75, 0.39],
    [0.75, 0.65],
    [0.5, 0.79],
    [0.25, 0.65],
    [0.25, 0.39],
    [0.5, 0.51]
  ].map(([nx, ny]) => [nx * size, ny * size]);

  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0],
    [6, 0], [6, 2], [6, 4], [6, 1], [6, 3], [6, 5]
  ];

  const lineThickness = Math.max(1.4, size * 0.032);
  const outerNodeR = Math.max(2.2, size * 0.056);
  const centerNodeR = Math.max(3.0, size * 0.082);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Signed distance to rounded square
      const qx = Math.abs(x + 0.5 - half) - (boxHalf - cornerR);
      const qy = Math.abs(y + 0.5 - half) - (boxHalf - cornerR);
      const sdf =
        Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
        Math.min(Math.max(qx, qy), 0) -
        cornerR;

      const idx = (y * size + x) * 4;
      if (sdf > 1.0) {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
        continue;
      }

      const bgAlpha = sdf <= 0 ? 1 : Math.max(0, 1 - sdf);
      const u = x / size;
      const v = y / size;

      // Deep Obsidian -> Indigo -> Teal background gradient
      let r = 10 + u * 18 + v * 10;
      let g = 18 + u * 34 + v * 22;
      let b = 42 + u * 64 + (1 - v) * 40;

      // Subtle inner border rim
      if (sdf > -Math.max(1.5, size * 0.014)) {
        r += 42;
        g += 75;
        b += 110;
      }

      // Draw connecting edges
      let minEdgeDist = 1e9;
      for (const [a, c] of edges) {
        const d = distToSegment(x + 0.5, y + 0.5, nodes[a][0], nodes[a][1], nodes[c][0], nodes[c][1]);
        if (d < minEdgeDist) minEdgeDist = d;
      }
      if (minEdgeDist < lineThickness + 1.0) {
        const w = Math.max(0, Math.min(1, lineThickness + 0.8 - minEdgeDist));
        r = r * (1 - w) + 56 * w;
        g = g * (1 - w) + 189 * w;
        b = b * (1 - w) + 248 * w;
      }

      // Draw constellation nodes
      for (let ni = 0; ni < nodes.length; ni += 1) {
        const [nx, ny] = nodes[ni];
        const nr = ni === 6 ? centerNodeR : outerNodeR;
        const nd = Math.hypot(x + 0.5 - nx, y + 0.5 - ny);
        if (nd < nr + 1.0) {
          const w = Math.max(0, Math.min(1, nr + 0.6 - nd));
          const cr = ni === 6 ? 248 : ni % 2 === 0 ? 52 : 96;
          const cg = ni === 6 ? 250 : ni % 2 === 0 ? 211 : 165;
          const cb = ni === 6 ? 252 : ni % 2 === 0 ? 153 : 250;
          r = r * (1 - w) + cr * w;
          g = g * (1 - w) + cg * w;
          b = b * (1 - w) + cb * w;
        }
      }

      buf[idx] = Math.min(255, Math.round(r));
      buf[idx + 1] = Math.min(255, Math.round(g));
      buf[idx + 2] = Math.min(255, Math.round(b));
      buf[idx + 3] = Math.round(bgAlpha * 255);
    }
  }
  return buf;
}

function buildIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICONDIR type 1
  header.writeUInt16LE(pngEntries.length, 4);

  const dirSize = pngEntries.length * 16;
  let offset = 6 + dirSize;
  const dirs = [];
  const payloads = [];

  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    dirs.push(entry);
    payloads.push(png);
  }
  return Buffer.concat([header, ...dirs, ...payloads]);
}

function buildIcns(chunks) {
  const bodyParts = [];
  for (const { type, png } of chunks) {
    const hdr = Buffer.alloc(8);
    hdr.write(type, 0, 4, 'ascii');
    hdr.writeUInt32BE(8 + png.length, 4);
    bodyParts.push(hdr, png);
  }
  const body = Buffer.concat(bodyParts);
  const top = Buffer.alloc(8);
  top.write('icns', 0, 4, 'ascii');
  top.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([top, body]);
}

const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0a122a"/>
      <stop offset="55%" stop-color="#172554"/>
      <stop offset="100%" stop-color="#0e7490"/>
    </linearGradient>
  </defs>
  <rect x="80" y="80" width="864" height="864" rx="200" fill="url(#bg)" stroke="#38bdf8" stroke-opacity="0.35" stroke-width="8"/>
  <g stroke="#38bdf8" stroke-width="28" stroke-linecap="round">
    <line x1="512" y1="235" x2="768" y2="399"/>
    <line x1="768" y1="399" x2="768" y2="665"/>
    <line x1="768" y1="665" x2="512" y2="808"/>
    <line x1="512" y1="808" x2="256" y2="665"/>
    <line x1="256" y1="665" x2="256" y2="399"/>
    <line x1="256" y1="399" x2="512" y2="235"/>
    <line x1="512" y1="522" x2="512" y2="235"/>
    <line x1="512" y1="522" x2="768" y2="399"/>
    <line x1="512" y1="522" x2="768" y2="665"/>
    <line x1="512" y1="522" x2="512" y2="808"/>
    <line x1="512" y1="522" x2="256" y2="665"/>
    <line x1="512" y1="522" x2="256" y2="399"/>
  </g>
  <circle cx="512" cy="235" r="56" fill="#34d399"/>
  <circle cx="768" cy="399" r="56" fill="#60a5fa"/>
  <circle cx="768" cy="665" r="56" fill="#34d399"/>
  <circle cx="512" cy="808" r="56" fill="#60a5fa"/>
  <circle cx="256" cy="665" r="56" fill="#34d399"/>
  <circle cx="256" cy="399" r="56" fill="#60a5fa"/>
  <circle cx="512" cy="522" r="82" fill="#f8fafc"/>
</svg>
`;
writeFileSync(join(ASSETS_DIR, 'icon.svg'), svgContent, 'utf8');

const sizes = [16, 32, 48, 128, 256, 512];
const pngBySize = new Map();
for (const sz of sizes) {
  pngBySize.set(sz, encodePng(sz, sz, renderIconRgba(sz)));
}

writeFileSync(join(ASSETS_DIR, 'icon.png'), pngBySize.get(512));
writeFileSync(
  join(ASSETS_DIR, 'icon.ico'),
  buildIco([
    { size: 16, png: pngBySize.get(16) },
    { size: 32, png: pngBySize.get(32) },
    { size: 48, png: pngBySize.get(48) },
    { size: 256, png: pngBySize.get(256) }
  ])
);
writeFileSync(
  join(ASSETS_DIR, 'icon.icns'),
  buildIcns([
    { type: 'ic07', png: pngBySize.get(128) },
    { type: 'ic08', png: pngBySize.get(256) },
    { type: 'ic09', png: pngBySize.get(512) }
  ])
);

console.log(`Generated icons in ${ASSETS_DIR}`);
