// Штрихкод Code128 картинкою PNG (смуги — shared/barcode.js).
// PNG: постійна ширина модуля 4 px при 300 dpi (≈0,34 мм) — сканується стабільно, браузер лише зменшує картинку.
import zlib from "node:zlib";
import { buildBits } from "../../../shared/barcode.js";

// --- PNG ---
const DPI = 300, MODULE_PX = 4, BAR_PX = 110, QUIET = 10;
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(tag, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(tag, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function pack(pixels) {
  const out = Buffer.alloc(Math.ceil(pixels.length / 8));
  for (let i = 0; i < pixels.length; i++) if (pixels[i]) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}
function png(width, height, rows) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const ppm = Math.floor(DPI / 0.0254);
  const phys = Buffer.alloc(9); phys.writeUInt32BE(ppm, 0); phys.writeUInt32BE(ppm, 4); phys[8] = 1;
  const raw = Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from([0]), r])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("pHYs", phys), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

export function buildPng(text, vertical = false) {
  const bits = buildBits(text);
  if (!bits) return null;
  const quiet = MODULE_PX * QUIET;
  const length = quiet * 2 + bits.length * MODULE_PX;
  const line = new Uint8Array(length).fill(1);         // 1 — білий, 0 — чорний
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === "1") line.fill(0, quiet + i * MODULE_PX, quiet + (i + 1) * MODULE_PX);
  }
  if (vertical) {
    const rows = [];
    for (let y = 0; y < length; y++) rows.push(pack(new Uint8Array(BAR_PX).fill(line[y])));
    return png(BAR_PX, length, rows);
  }
  const row = pack(line);
  return png(length, BAR_PX, new Array(BAR_PX).fill(row));
}
