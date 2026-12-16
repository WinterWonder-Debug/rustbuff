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
