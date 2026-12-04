/**
 * Найпростіший ZIP без сторонніх бібліотек (вивантаження й завантаження товарів з фото, lib/products-excel.js).
 *   makeZip([{ name, data }]) → Promise<Blob>: файли без стиснення (фото JPEG і так стиснуті), назви — UTF-8.
 *   readZip(arrayBuffer) → [{ name, bytes() }]: стиснення «deflate» (так пакують Windows, macOS, 7-Zip) —
 *   через DecompressionStream браузера. Назви без позначки UTF-8 (старий Windows) — як CP866.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time, day }
}

/**
 * Файли → .zip (Blob). data — Uint8Array. Тисячі фото — шматками за часом: між ними сторінка відповідає (контрольна сума
 * сотень мегабайтів інакше зупиняла вікна на секунди).
 */
export async function makeZip(files) {
  const encoder = new TextEncoder()
  const { time, day } = dosTime(new Date())
  const parts = []
  const central = []
  let offset = 0
  let sliceStart = performance.now()
  for (const file of files) {
    if (performance.now() - sliceStart > 12) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      sliceStart = performance.now()
    }
    const name = encoder.encode(file.name)
    const data = file.data
    const crc = crc32(data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // назва в UTF-8
    local.setUint16(8, 0, true) // без стиснення
    local.setUint16(10, time, true)
    local.setUint16(12, day, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, name.length, true)
    local.setUint16(28, 0, true)
    parts.push(local.buffer, name, data)

    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true)
    entry.setUint16(4, 20, true)
    entry.setUint16(6, 20, true)
    entry.setUint16(8, 0x0800, true)
    entry.setUint16(10, 0, true)
    entry.setUint16(12, time, true)
    entry.setUint16(14, day, true)
    entry.setUint32(16, crc, true)
    entry.setUint32(20, data.length, true)
    entry.setUint32(24, data.length, true)
    entry.setUint16(28, name.length, true)
    entry.setUint32(42, offset, true)
    central.push(entry.buffer, name)
    offset += 30 + name.length + data.length
  }
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' })
}

function decodeName(bytes, utf8) {
  if (utf8) return new TextDecoder('utf-8').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('ibm866').decode(bytes)
  }
}

/** .zip → [{ name, bytes: () => Promise<Uint8Array> }] (папки пропускаються). */
export function readZip(buffer) {
  const view = new DataView(buffer)
  const u8 = new Uint8Array(buffer)
  let end = -1
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end === -1) throw new Error('Це не архів .zip або він пошкоджений')
  const count = view.getUint16(end + 10, true)
  let pos = view.getUint32(end + 16, true)
  const entries = []
  for (let n = 0; n < count; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('Архів .zip пошкоджений')
    const flags = view.getUint16(pos + 8, true)
    const method = view.getUint16(pos + 10, true)
    const size = view.getUint32(pos + 20, true)
    const nameLength = view.getUint16(pos + 28, true)
    const extraLength = view.getUint16(pos + 30, true)
    const commentLength = view.getUint16(pos + 32, true)
    const localOffset = view.getUint32(pos + 42, true)
    const name = decodeName(u8.subarray(pos + 46, pos + 46 + nameLength), Boolean(flags & 0x0800))
    pos += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    const bytes = async () => {
      const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true)
      const raw = u8.subarray(start, start + size)
      if (method === 0) return raw
      if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error(`«${name}»: невідомий спосіб стиснення`)
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      return new Uint8Array(await new Response(stream).arrayBuffer())
    }
    entries.push({ name, bytes })
  }
  return entries
}
