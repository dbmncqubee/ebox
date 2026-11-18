/**
 * Байти для фіскального сервера ДПС (PRRO-DPS.md): Windows-1251 (кодування XML документів),
 * CRC32 (контрольне число офлайн документа), SHA-256 (геш попереднього документа), Base64.
 * Без залежностей від решти програми — перевіряється напряму в Node (scripts/fiscal-selftest.mjs).
 */

/* ---------- Windows-1251 ---------- */

let toCp1251 = null
/** Таблиця «символ → байт» Windows-1251 (будується з TextDecoder один раз). */
function table() {
  if (toCp1251) return toCp1251
  const decoder = new TextDecoder('windows-1251')
  toCp1251 = new Map()
  for (let byte = 0x80; byte <= 0xff; byte += 1) {
    const char = decoder.decode(new Uint8Array([byte]))
    if (char !== '�') toCp1251.set(char, byte)
  }
  return toCp1251
}

/** Рядок → байти Windows-1251; символ, якого в кодуванні немає, — «?» (сервер приймає лише 1251). */
export function encodeCp1251(text) {
  const map = table()
  const bytes = []
  for (const char of String(text)) {
    const code = char.codePointAt(0)
    if (code < 0x80) bytes.push(code)
    else bytes.push(map.get(char) ?? 0x3f)
  }
  return new Uint8Array(bytes)
}

export const decodeCp1251 = (bytes) => new TextDecoder('windows-1251').decode(bytes)

/* ---------- CRC32 і контрольне число ---------- */

let crcTable = null
function crc32Table() {
  if (crcTable) return crcTable
  crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
  }
  return crcTable
}

/** CRC32 (стандартний поліном 0xEDB88320, як DamienG Crc32 у специфікації ДПС) → беззнакове число. */
export function crc32(bytes) {
  const t = crc32Table()
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) crc = t[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Контрольне число офлайн документа (специфікація ДПС, «Розрахунок контрольного числа»):
 * рядок «секретне число, дата ДДММРРРР, час ГГХХСС, локальний номер документа, фіскальний номер
 * реєстратора, локальний номер реєстратора[, сума чека 0.00][, геш попереднього документа]» →
 * CRC32 → 4 молодші десяткові розряди без ведучих нулів; 0 → 1.
 */
export function controlNumber({ seed, date, time, localNum, registrarFiscal, registrarLocal, sum, prevHash }) {
  const parts = [seed, date, time, localNum, registrarFiscal, registrarLocal]
  if (sum !== undefined && sum !== null && sum !== '') parts.push(sum)
  if (prevHash) parts.push(prevHash)
  const value = dpsCrc32(new TextEncoder().encode(parts.map(String).join(','))) % 10000
  return value === 0 ? 1 : value
}

/**
 * CRC32 «як у ДПС»: DamienG Crc32 віддає байти big-endian, а сервер читає їх як little-endian
 * (BitConverter) — тобто стандартний CRC32 з переставленими байтами. Офіційний приклад:
 * стандартний 0xa6bddbbd → у специфікації 0xbddbbda6 = 3185294758 → 4758.
 */
export function dpsCrc32(bytes) {
  const c = crc32(bytes)
  return (((c & 0xff) << 24) | ((c & 0xff00) << 8) | ((c >>> 8) & 0xff00) | (c >>> 24)) >>> 0
}

/* ---------- SHA-256, Base64 ---------- */

/** SHA-256 → hex (геш попереднього документа офлайн сесії — від підписаного документа). */
export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function toBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

export function fromBase64(text) {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * XML усередині підписаного повідомлення (квитанція сервера — CAdES з даними всередині):
 * байти від «<?xml» до закривального тега кореня → текст (Windows-1251). Непідписаний XML — як є.
 */
export function extractXml(bytes, rootTag) {
  const latin = new TextDecoder('latin1').decode(bytes)
  const start = latin.indexOf('<?xml')
  const closing = `</${rootTag}>`
  const end = latin.indexOf(closing, start)
  if (start < 0 || end < 0) return null
  return decodeCp1251(bytes.slice(start, end + closing.length))
}
