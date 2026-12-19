import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(__dirname, '../public/icons');
mkdirSync(outDir, { recursive: true });

// CRC32 lookup table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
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

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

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
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function pointInShield(x, y) {
  // Normalized space [0..1]
  if (y < 0.19 || y > 0.84) return false;
  if (y <= 0.49) {
    // Top roof from (0.5, 0.19) to (0.24, 0.29) and (0.76, 0.29), then vertical sides
    const minY = 0.19 + (Math.abs(x - 0.5) / 0.26) * 0.1;
    return Math.abs(x - 0.5) <= 0.26 && y >= minY;
  }
  // Curved bottom taper from y=0.49..0.84
  const t = (y - 0.49) / 0.35;
  const halfW = 0.26 * (1 - t * t * 0.96);
  return Math.abs(x - 0.5) <= halfW;
}

function sdShieldBoundary(x, y) {
  const pts = [
    [0.5, 0.19],
    [0.76, 0.29],
    [0.76, 0.49],
    [0.72, 0.62],
    [0.64, 0.74],
    [0.5, 0.835],
    [0.36, 0.74],
    [0.28, 0.62],
    [0.24, 0.49],
    [0.24, 0.29],
  ];
  let minD = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const d = sdSegment(x, y, a[0], a[1], b[0], b[1]);
    if (d < minD) minD = d;
  }
  return minD;
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function blend(dst, src, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    dst[0] * (1 - a) + src[0] * a,
    dst[1] * (1 - a) + src[1] * a,
    dst[2] * (1 - a) + src[2] * a,
    Math.min(255, dst[3] + 255 * a * (1 - dst[3] / 255)),
  ];
}

function renderIcon(size, { maskable }) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.5 / size;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      // Background gradient (#0f172a -> #090d16)
      const gradT = (nx + ny) * 0.5;
      let col = [
        15 * (1 - gradT) + 9 * gradT,
        23 * (1 - gradT) + 13 * gradT,
        42 * (1 - gradT) + 22 * gradT,
        255,
      ];

      if (!maskable) {
        const bgDist = sdRoundedRect(nx, ny, 0.5, 0.5, 0.455, 0.455, 0.21);
        const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist / aa));
        if (bgAlpha <= 0) {
          const idx = (y * size + x) * 4;
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 0;
          continue;
        }
        // Subtle outer border ring
        const borderAlpha =
          Math.max(0, Math.min(1, 1 - Math.abs(bgDist + 0.008) / (0.01 + aa))) * 0.65;
        col = blend(col, [30, 41, 59], borderAlpha);
        col[3] = bgAlpha * 255;
      }

      // Scale glyph inside safe zone for maskable
      const scale = maskable ? 0.78 : 1.0;
      const gx = (nx - 0.5) / scale + 0.5;
      const gy = (ny - 0.5) / scale + 0.5;

      if (pointInShield(gx, gy)) {
        col = blend(col, [17, 28, 46], 0.92);
      }

      const shieldDist = sdShieldBoundary(gx, gy);
      const strokeAlpha = Math.max(
        0,
        Math.min(1, (0.015 - shieldDist) / (aa / scale) + 0.5),
      );
      if (strokeAlpha > 0) {
        const st = Math.max(0, Math.min(1, (gx + gy - 0.35) / 1.1));
        const shieldCol = [
          45 * (1 - st) + 13 * st,
          212 * (1 - st) + 148 * st,
          191 * (1 - st) + 136 * st,
        ];
        col = blend(col, shieldCol, strokeAlpha);
      }

      // Three horizontal blur bars inside shield
      const bars = [
        { cy: 0.405, hw: 0.165, opacity: 0.95 },
        { cy: 0.502, hw: 0.195, opacity: 0.86 },
        { cy: 0.598, hw: 0.14, opacity: 0.72 },
      ];
      for (const bar of bars) {
        const d = sdRoundedRect(gx, gy, 0.5, bar.cy, bar.hw, 0.028, 0.028);
        const a = Math.max(0, Math.min(1, 0.5 - d / (aa / scale))) * bar.opacity;
        if (a > 0) {
          const bt = Math.max(0, Math.min(1, (gx - 0.3) / 0.4));
          const barCol = [
            153 * (1 - bt) + 94 * bt,
            246 * (1 - bt) + 234 * bt,
            228 * (1 - bt) + 212 * bt,
          ];
          col = blend(col, barCol, a);
        }
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = clampByte(col[0]);
      rgba[idx + 1] = clampByte(col[1]);
      rgba[idx + 2] = clampByte(col[2]);
      rgba[idx + 3] = clampByte(col[3]);
    }
  }

  return encodePng(size, size, rgba);
}

const targets = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'maskable-icon-512.png', size: 512, maskable: true },
  { file: 'apple-touch-icon.png', size: 180, maskable: false },
];

for (const target of targets) {
  const png = renderIcon(target.size, { maskable: target.maskable });
  writeFileSync(resolve(outDir, target.file), png);
  console.log(`Generated ${target.file} (${target.size}x${target.size}, ${png.length} bytes)`);
}
