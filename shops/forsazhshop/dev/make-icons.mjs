/**
 * Значки сайту PNG (вкладка, телефон «на головний екран») з того самого знака, що favicon.svg: чорний квадрат, біла «Ф».
 * Без бібліотек: малюємо фігури з 4×4 згладжуванням і пишемо PNG. Запуск: node dev/make-icons.mjs
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public')

// у координатах 32×32, як favicon.svg
function inside(x, y, rounded) {
  const r = rounded ? 7 : 0
  if (x < 0 || y < 0 || x > 32 || y > 32) return 'none'
  if (r) {
    const cx = Math.min(Math.max(x, r), 32 - r)
    const cy = Math.min(Math.max(y, r), 32 - r)
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return 'none'
  }
  const stem = x >= 14.4 && x <= 17.6 && y >= 6 && y <= 26
  // кільце еліпса: середня лінія rx 7.4 / ry 5.6, товщина 3
  const outer = ((x - 16) / (7.4 + 1.5)) ** 2 + ((y - 15.6) / (5.6 + 1.5)) ** 2 <= 1
  const inner = ((x - 16) / (7.4 - 1.5)) ** 2 + ((y - 15.6) / (5.6 - 1.5)) ** 2 < 1
  return stem || (outer && !inner) ? 'white' : 'dark'
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(size, rounded) {
  const S = 4
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0
    for (let px = 0; px < size; px++) {
      let w = 0
      let d = 0
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const v = inside(((px + (sx + 0.5) / S) / size) * 32, ((py + (sy + 0.5) / S) / size) * 32, rounded)
          if (v === 'white') w++
          else if (v === 'dark') d++
        }
      const n = S * S
      const a = (w + d) / n
      const white = w / Math.max(1, w + d)
      const g = Math.round(0x17 + (0xff - 0x17) * white)
      const i = py * (size * 4 + 1) + 1 + px * 4
      raw[i] = g
      raw[i + 1] = g
      raw[i + 2] = g
      raw[i + 3] = Math.round(a * 255)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

// телефон сам заокруглює значок — для нього квадрат без кутів; 32 і 192/512 — із заокругленням, як favicon.svg
writeFileSync(path.join(out, 'apple-touch-icon.png'), png(180, false))
writeFileSync(path.join(out, 'favicon-32.png'), png(32, true))
writeFileSync(path.join(out, 'icon-192.png'), png(192, true))
writeFileSync(path.join(out, 'icon-512.png'), png(512, true))
console.log('ok')
