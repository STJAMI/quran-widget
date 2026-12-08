/**
 * Generates crisp anti-aliased PNG and multi-resolution Windows ICO icons
 * for Quran Widget (emerald rounded medallion with burnished-gold Rub el Hizb emblem).
 * Pure Node.js (zero external image library dependencies).
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const OUT_DIR = path.join(__dirname, "..", "assets", "icons");
fs.mkdirSync(OUT_DIR, { recursive: true });

// CRC32 for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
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
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// Signed distance to a rounded square centered at origin
function sdRoundedBox(px, py, b, r) {
  const qx = Math.abs(px) - b + r;
  const qy = Math.abs(py) - b + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

// Signed distance to an axis-aligned square of half-size s
function sdSquare(px, py, s) {
  const dx = Math.abs(px) - s;
  const dy = Math.abs(py) - s;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
}

// Rub el Hizb: union of two squares rotated 45° relative to each other
function sdRubElHizb(px, py, s) {
  const d1 = sdSquare(px, py, s);
  const invSqrt2 = Math.SQRT1_2;
  const rx = (px - py) * invSqrt2;
  const ry = (px + py) * invSqrt2;
  const d2 = sdSquare(rx, ry, s);
  return Math.min(d1, d2);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function blendOver(dst, sr, sg, sb, sa) {
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (sr * sa + dst[0] * da * (1 - sa)) / outA,
    (sg * sa + dst[1] * da * (1 - sa)) / outA,
    (sb * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = size <= 32 ? 4 : 2;
  const invSamples = 1 / (samples * samples);
  const aa = 1.6 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const nx = ((x + (sx + 0.5) / samples) / size) * 2 - 1;
          const ny = ((y + (sy + 0.5) / samples) / size) * 2 - 1;

          let col = [0, 0, 0, 0];

          // Base emerald squircle tile
          const dTile = sdRoundedBox(nx, ny, 0.88, 0.24);
          const tileAlpha = 1 - smoothstep(-aa, aa, dTile);
          if (tileAlpha > 0) {
            // Subtle radial illumination gradient from deep emerald to lush jade
            const dist = Math.hypot(nx * 0.85, (ny + 0.18) * 0.85);
            const t = clamp01(dist / 1.25);
            const r = 26 * (1 - t) + 11 * t;
            const g = 104 * (1 - t) + 56 * t;
            const b = 79 * (1 - t) + 45 * t;
            col = blendOver(col, r, g, b, tileAlpha);

            // Subtle inner gold border hairline
            const borderDist = Math.abs(dTile + 0.065) - 0.014;
            const borderAlpha = (1 - smoothstep(-aa, aa, borderDist)) * 0.42 * tileAlpha;
            if (borderAlpha > 0) {
              col = blendOver(col, 222, 186, 110, borderAlpha);
            }
          }

          // Outer Rub el Hizb stroke (burnished gold)
          const dStarOuter = sdRubElHizb(nx, ny, 0.44);
          const dStarInner = sdRubElHizb(nx, ny, 0.34);
          const starBand = Math.max(dStarOuter, -dStarInner);
          const starAlpha = 1 - smoothstep(-aa, aa, starBand);
          if (starAlpha > 0) {
            const sheen = clamp01(0.5 - (nx + ny) * 0.35);
            const gr = 205 + sheen * 42;
            const gg = 165 + sheen * 45;
            const gb = 84 + sheen * 42;
            col = blendOver(col, gr, gg, gb, starAlpha);
          }

          // Center warm ivory-gold diamond + inner dot
          const dInner = Math.hypot(nx, ny) - 0.14;
          const ringBand = Math.abs(dInner) - 0.025;
          const ringAlpha = (1 - smoothstep(-aa, aa, ringBand)) * 0.92;
          if (ringAlpha > 0) {
            col = blendOver(col, 245, 232, 198, ringAlpha);
          }

          const dDot = Math.hypot(nx, ny) - 0.055;
          const dotAlpha = 1 - smoothstep(-aa, aa, dDot);
          if (dotAlpha > 0) {
            col = blendOver(col, 242, 212, 145, dotAlpha);
          }

          accR += col[0] * col[3];
          accG += col[1] * col[3];
          accB += col[2] * col[3];
          accA += col[3];
        }
      }

      const outA = accA * invSamples;
      const idx = (y * size + x) * 4;
      if (outA > 0) {
        rgba[idx] = Math.round(clamp01(accR / accA / 255) * 255);
        rgba[idx + 1] = Math.round(clamp01(accG / accA / 255) * 255);
        rgba[idx + 2] = Math.round(clamp01(accB / accA / 255) * 255);
        rgba[idx + 3] = Math.round(clamp01(outA) * 255);
      }
    }
  }

  return encodePNG(size, size, rgba);
}

function encodeICO(pngEntries) {
  const count = pngEntries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // palette
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)]);
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((size) => ({ size, png: renderIcon(size) }));
const icoBuf = encodeICO(icoEntries);
const png512 = renderIcon(512);
const png256 = icoEntries.find((e) => e.size === 256).png;
const png128 = icoEntries.find((e) => e.size === 128).png;
const png32 = icoEntries.find((e) => e.size === 32).png;

fs.writeFileSync(path.join(OUT_DIR, "icon.ico"), icoBuf);
fs.writeFileSync(path.join(OUT_DIR, "icon.png"), png512);
fs.writeFileSync(path.join(OUT_DIR, "tray.png"), png32);

const TAURI_ICONS = path.join(__dirname, "..", "src-tauri", "icons");
fs.mkdirSync(TAURI_ICONS, { recursive: true });
fs.writeFileSync(path.join(TAURI_ICONS, "icon.ico"), icoBuf);
fs.writeFileSync(path.join(TAURI_ICONS, "icon.png"), png512);
fs.writeFileSync(path.join(TAURI_ICONS, "tray.png"), png32);
fs.writeFileSync(path.join(TAURI_ICONS, "32x32.png"), png32);
fs.writeFileSync(path.join(TAURI_ICONS, "128x128.png"), png128);
fs.writeFileSync(path.join(TAURI_ICONS, "128x128@2x.png"), png256);

console.log("Generated icons in", OUT_DIR, "and", TAURI_ICONS);
