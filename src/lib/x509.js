/**
 * Мінімальне читання сертифікатів X.509 (DER) — щоб показати, чий ключ КЕП і хто його видав.
 *
 * Сертифікати шукаємо прямо у файлі ключа: у ключах .jks (ПриватБанк та ін.) і в частині .pfx
 * вони лежать відкрито, пароль для цього не потрібен. Алгоритм підпису (ДСТУ 4145 тощо)
 * значення не має — читаємо лише власника, видавця й термін дії.
 * У Key-6.dat / .zs2 / .pk8 сертифіката немає — його додають окремим файлом (.cer).
 */

const NAME_OIDS = {
  '2.5.4.3': 'CN', // ім’я / назва
  '2.5.4.4': 'SN', // прізвище
  '2.5.4.42': 'GN', // ім’я та по батькові
  '2.5.4.5': 'serialNumber', // напр. TINUA-1234567890 (РНОКПП)
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.10': 'O', // організація
  '2.5.4.11': 'OU',
  '2.5.4.12': 'title',
}

/* ---------- DER ---------- */

function readNode(bytes, offset, limit = bytes.length) {
  if (offset + 2 > limit) return null
  const tag = bytes[offset]
  let length = bytes[offset + 1]
  let start = offset + 2
  if (length & 0x80) {
    const count = length & 0x7f
    if (count === 0 || count > 4 || start + count > limit) return null
    length = 0
    for (let i = 0; i < count; i++) length = length * 256 + bytes[start++]
  }
  const end = start + length
  if (end > limit) return null
  return { tag, start, end }
}

function childrenOf(bytes, node) {
  const list = []
  let offset = node.start
  while (offset < node.end) {
    const child = readNode(bytes, offset, node.end)
    if (!child) return null
    list.push(child)
    offset = child.end
  }
  return list
}

function decodeOid(bytes, node) {
  const parts = []
  let value = 0
  for (let i = node.start; i < node.end; i++) {
    value = value * 128 + (bytes[i] & 0x7f)
    if (!(bytes[i] & 0x80)) {
      if (parts.length === 0) {
        const first = Math.min(2, Math.floor(value / 40))
        parts.push(first, value - first * 40)
      } else {
        parts.push(value)
      }
      value = 0
    }
  }
  return parts.join('.')
}

function decodeString(bytes, node) {
  const slice = bytes.subarray(node.start, node.end)
  if (node.tag === 0x1e) {
    // BMPString — UTF-16BE
    let text = ''
    for (let i = 0; i + 1 < slice.length; i += 2) text += String.fromCharCode((slice[i] << 8) | slice[i + 1])
    return text
  }
  return new TextDecoder('utf-8').decode(slice)
}

function decodeTime(bytes, node) {
  const text = new TextDecoder('ascii').decode(bytes.subarray(node.start, node.end))
  const match =
    node.tag === 0x17
      ? text.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/)
      : text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\.\d+)?Z$/)
  if (!match) return null
  let year = Number(match[1])
  if (node.tag === 0x17) year += year < 50 ? 2000 : 1900
  return new Date(
    Date.UTC(year, Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] ?? 0))
  ).toISOString()
}

/** Name → { CN, O, … } і рядок для порівняння. */
function parseName(bytes, node) {
  const name = {}
  const sets = childrenOf(bytes, node)
  if (!sets) return null
  for (const set of sets) {
    if (set.tag !== 0x31) return null
    for (const pair of childrenOf(bytes, set) ?? []) {
      const [oid, value] = childrenOf(bytes, pair) ?? []
      if (!oid || oid.tag !== 0x06 || !value) continue
      const key = NAME_OIDS[decodeOid(bytes, oid)]
      if (key && !name[key]) name[key] = decodeString(bytes, value).trim()
    }
  }
  return name
}

const nameKey = (bytes, node) => Array.from(bytes.subarray(node.start, node.end)).join(',')

/** Сертифікат, що починається з offset, або null. */
function parseCertificate(bytes, offset) {
  const cert = readNode(bytes, offset)
  if (!cert || cert.tag !== 0x30) return null
  const parts = childrenOf(bytes, cert)
  if (!parts || parts.length !== 3 || parts[0].tag !== 0x30 || parts[1].tag !== 0x30 || parts[2].tag !== 0x03) {
    return null
  }
  const tbs = childrenOf(bytes, parts[0])
  if (!tbs) return null
  let i = tbs[0]?.tag === 0xa0 ? 1 : 0 // [0] version
  const [serial, algorithm, issuer, validity, subject, publicKey] = tbs.slice(i, i + 6)
  if (
    serial?.tag !== 0x02 ||
    algorithm?.tag !== 0x30 ||
    issuer?.tag !== 0x30 ||
    validity?.tag !== 0x30 ||
    subject?.tag !== 0x30 ||
    publicKey?.tag !== 0x30
  ) {
    return null
  }
  const times = childrenOf(bytes, validity)
  if (!times || times.length !== 2 || !times.every((t) => t.tag === 0x17 || t.tag === 0x18)) return null
  const subjectName = parseName(bytes, subject)
  const issuerName = parseName(bytes, issuer)
  if (!subjectName || !issuerName) return null

  return {
    end: cert.end,
    der: bytes.slice(offset, cert.end), // сам сертифікат (DER) — для бібліотеки підпису
    serial: Array.from(bytes.subarray(serial.start, serial.end)).join(','),
    subject: subjectName,
    issuer: issuerName,
    subjectKey: nameKey(bytes, subject),
    issuerKey: nameKey(bytes, issuer),
    notBefore: decodeTime(bytes, times[0]),
    notAfter: decodeTime(bytes, times[1]),
  }
}

/** Усі сертифікати, що є у файлі (DER або PEM), без повторів. */
export function findCertificates(input) {
  let bytes = input instanceof Uint8Array ? input : new Uint8Array(input)

  // PEM (-----BEGIN CERTIFICATE-----) → DER
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 64)))
  if (head.includes('-----BEGIN')) {
    const text = new TextDecoder('latin1').decode(bytes)
    const blocks = [...text.matchAll(/-----BEGIN [^-]+-----([\s\S]*?)-----END [^-]+-----/g)]
    const der = blocks.flatMap((block) => Array.from(atob(block[1].replace(/\s+/g, '')), (c) => c.charCodeAt(0)))
    bytes = new Uint8Array(der)
  }

  const found = []
  const seen = new Set()
  for (let offset = 0; offset < bytes.length - 4; offset++) {
    if (bytes[offset] !== 0x30 || !(bytes[offset + 1] & 0x80)) continue
    const cert = parseCertificate(bytes, offset)
    if (!cert) continue
    const id = `${cert.issuerKey}|${cert.serial}`
    if (!seen.has(id)) {
      seen.add(id)
      found.push(cert)
    }
    offset = cert.end - 1
  }
  return found
}

/**
 * Сертифікат власника: той, що не є видавцем інших і не самопідписаний (у ключі буває ще
 * ланцюжок сертифікатів центру). Якщо їх кілька (підпис + шифрування) — з найдовшим терміном.
 */
export function ownerCertificate(certificates) {
  const issuers = new Set(certificates.map((c) => c.issuerKey))
  const leaves = certificates.filter((c) => !issuers.has(c.subjectKey) && c.subjectKey !== c.issuerKey)
  const pool = leaves.length > 0 ? leaves : certificates.filter((c) => c.subjectKey !== c.issuerKey)
  return [...(pool.length > 0 ? pool : certificates)].sort((a, b) =>
    String(b.notAfter).localeCompare(String(a.notAfter))
  )[0]
}

/* ---------- що показувати ---------- */

// Відомі центри (КНЕДП / АЦСК) → коротка назва
const ISSUERS = [
  [/приват/i, 'ПриватБанк'],
  [/дія|diia/i, 'Дія'],
  [/ідд\s*дпс|дпс|податков|інформаційно-довідков/i, 'Податкова (ІДД ДПС)'],
  [/ощад/i, 'Ощадбанк'],
  [/універсал|monobank|монобанк/i, 'monobank'],
  [/пумб|перший український міжнародний/i, 'ПУМБ'],
  [/райффайзен|raiffeisen/i, 'Райффайзен Банк'],
  [/masterkey|арт-мастер/i, 'MASTERKEY'],
  [/вчасно/i, 'Вчасно'],
  [/депозит\s*сайн/i, 'Депозит Сайн'],
  [/україна/i, 'КНЕДП «Україна»'],
]

/** Хто видав ключ: «ПриватБанк», «Дія»… або назва центру як є. */
export function issuerLabel(issuer) {
  const text = [issuer?.O, issuer?.CN, issuer?.OU].filter(Boolean).join(' ')
  for (const [pattern, label] of ISSUERS) if (pattern.test(text)) return label
  return issuer?.O || issuer?.CN || 'Невідомий центр'
}

/** Дані власника для картки ключа. */
export function describeCertificate(cert) {
  const subject = cert.subject
  const name =
    subject.CN || [subject.SN, subject.GN].filter(Boolean).join(' ') || subject.O || 'Невідомий власник'
  const taxId = subject.serialNumber?.match(/(\d{8,10})/)?.[1] ?? null
  const organization =
    subject.O && subject.O !== name && !/фізична особа/i.test(subject.O) ? subject.O : null
  return {
    owner: name,
    organization,
    taxId,
    issuer: issuerLabel(cert.issuer),
    validFrom: cert.notBefore,
    validTo: cert.notAfter,
  }
}
