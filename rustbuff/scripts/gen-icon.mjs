// Generates icons/icon.ico: a 32x32 32bpp BMP icon (blue-violet tile with a white R).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "icons");
mkdirSync(outDir, { recursive: true });

const W = 32;
const H = 32;

function inRoundedRect(x, y, inset, radius) {
  const minX = inset;
  const minY = inset;
  const maxX = W - 1 - inset;
  const maxY = H - 1 - inset;
  if (x < minX || x > maxX || y < minY || y > maxY) return false;
  const cx = x < minX + radius ? minX + radius : x > maxX - radius ? maxX - radius : x;
  const cy = y < minY + radius ? minY + radius : y > maxY - radius ? maxY - radius : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

function isLetter(x, y) {
  const stem = x >= 9 && x <= 12 && y >= 7 && y <= 24;
  const top = x >= 9 && x <= 21 && y >= 7 && y <= 10;
  const mid = x >= 9 && x <= 19 && y >= 14 && y <= 17;
  const bowl = x >= 19 && x <= 22 && y >= 7 && y <= 17;
  const leg = y >= 17 && y <= 24 && x >= 14 + Math.floor((y - 17) * 0.8) && x <= 17 + Math.floor((y - 17) * 0.8);
  return stem || top || mid || bowl || leg;
}

const pixels = []; // top-down RGBA
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (!inRoundedRect(x, y, 1, 6)) {
      pixels.push([0, 0, 0, 0]);
      continue;
    }
    if (isLetter(x, y)) {
      pixels.push([255, 255, 255, 255]);
      continue;
    }
    const t = y / (H - 1);
    pixels.push([Math.round(37 + t * (124 - 37)), Math.round(99 + t * (58 - 99)), Math.round(235 + t * (237 - 235)), 255]);
  }
}

const xor = Buffer.alloc(W * H * 4);
for (let row = 0; row < H; row++) {
  const srcY = H - 1 - row; // BMP rows are bottom-up
  for (let x = 0; x < W; x++) {
    const [r, g, b, a] = pixels[srcY * W + x];
    const o = (row * W + x) * 4;
    xor[o] = b;
    xor[o + 1] = g;
    xor[o + 2] = r;
    xor[o + 3] = a;
  }
}

const maskRow = 4; // 32 bits padded to 4 bytes
const andMask = Buffer.alloc(H * maskRow);
for (let row = 0; row < H; row++) {
  const srcY = H - 1 - row;
  for (let x = 0; x < W; x++) {
    const a = pixels[srcY * W + x][3];
    if (a === 0) andMask[row * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
}

const iconDir = Buffer.alloc(6);
iconDir.writeUInt16LE(0, 0);
iconDir.writeUInt16LE(1, 2);
iconDir.writeUInt16LE(1, 4);

const entry = Buffer.alloc(16);
entry.writeUInt8(W, 0);
entry.writeUInt8(H, 1);
entry.writeUInt8(0, 2);
entry.writeUInt8(0, 3);
entry.writeUInt16LE(1, 4);
entry.writeUInt16LE(32, 6);
entry.writeUInt32LE(40 + xor.length + andMask.length, 8);
entry.writeUInt32LE(22, 12);

const info = Buffer.alloc(40);
info.writeUInt32LE(40, 0);
info.writeInt32LE(W, 4);
info.writeInt32LE(H * 2, 8);
info.writeUInt16LE(1, 12);
info.writeUInt16LE(32, 14);
info.writeUInt32LE(0, 16);
info.writeUInt32LE(xor.length + andMask.length, 20);

const ico = Buffer.concat([iconDir, entry, info, xor, andMask]);
writeFileSync(join(outDir, "icon.ico"), ico);
console.log("wrote", join(outDir, "icon.ico"), ico.length, "bytes");

// Same pixels as a 32x32 RGBA PNG (used for the egui window icon).
import { deflateSync } from "node:zlib";
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  const rowStart = y * (1 + W * 4);
  raw[rowStart] = 0;
  for (let x = 0; x < W; x++) {
    const [r, g, b, a] = pixels[y * W + x];
    const o = rowStart + 1 + x * 4;
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(join(outDir, "icon.png"), png);
console.log("wrote", join(outDir, "icon.png"), png.length, "bytes");

// High-resolution source icon (1024x1024) for `tauri icon` to generate
// macOS .icns, Linux PNG sizes, and multi-size Windows .ico files.
const S = 1024;
const SS = 4;
function insideRoundRect(gx, gy) {
  const inset = 1;
  const radius = 6;
  const min = inset;
  const max = 32 - inset;
  if (gx < min || gx > max || gy < min || gy > max) return false;
  const cx = gx < min + radius ? min + radius : gx > max - radius ? max - radius : gx;
  const cy = gy < min + radius ? min + radius : gy > max - radius ? max - radius : gy;
  return (gx - cx) ** 2 + (gy - cy) ** 2 <= radius ** 2;
}
function insideLetter(gx, gy) {
  const stem = gx >= 9 && gx < 13 && gy >= 7 && gy < 25;
  const top = gx >= 9 && gx < 22 && gy >= 7 && gy < 11;
  const mid = gx >= 9 && gx < 20 && gy >= 14 && gy < 18;
  const bowl = gx >= 19 && gx < 23 && gy >= 7 && gy < 18;
  const xmin = 13.5 + (gy - 17) * 0.8;
  const leg = gy >= 17 && gy < 25 && gx >= xmin && gx < xmin + 4;
  return stem || top || mid || bowl || leg;
}
const bigRaw = Buffer.alloc(S * (1 + S * 4));
for (let py = 0; py < S; py++) {
  const rowStart = py * (1 + S * 4);
  bigRaw[rowStart] = 0;
  for (let px = 0; px < S; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const gx = ((px + (sx + 0.5) / SS) / S) * 32;
        const gy = ((py + (sy + 0.5) / SS) / S) * 32;
        if (!insideRoundRect(gx, gy)) continue;
        a += 1;
        if (insideLetter(gx, gy)) {
          r += 255; g += 255; b += 255;
        } else {
          const t = gy / 32;
          r += 37 + t * (124 - 37);
          g += 99 + t * (58 - 99);
          b += 235 + t * (237 - 235);
        }
      }
    }
    const total = SS * SS;
    const o = rowStart + 1 + px * 4;
    bigRaw[o] = Math.round(r / total);
    bigRaw[o + 1] = Math.round(g / total);
    bigRaw[o + 2] = Math.round(b / total);
    bigRaw[o + 3] = Math.round((a / total) * 255);
  }
}
const bigIhdr = Buffer.alloc(13);
bigIhdr.writeUInt32BE(S, 0);
bigIhdr.writeUInt32BE(S, 4);
bigIhdr[8] = 8;
bigIhdr[9] = 6;
const bigPng = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", bigIhdr),
  chunk("IDAT", deflateSync(bigRaw)),
  chunk("IEND", Buffer.alloc(0)),
]);
const sourcePath = join(root, "app-icon.png");
writeFileSync(sourcePath, bigPng);
console.log("wrote", sourcePath, bigPng.length, "bytes");
