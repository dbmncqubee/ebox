/**
 * Транспортний контейнер звітності для ДПС (наказ ГНАУ № 499 + блок CERTCRYPT; рецепт — DPS-FILING.md, 1.4).
 * Тут — лише байти, без ключа (криптографія — у server/fiscal/signer-worker.js, op packReport):
 *
 *   "TRANSPORTABLE\0" u32le(N) "CERTYPE=UA1\r\nEDRPOU=…\r\nFILENAME=…\r\nPRG_TYPE=EBox\r\nPRG_VER=…\r\nSND_DATE=…\r\n\0"
 *   "CERTCRYPT\0"     u32le(len) <DER сертифіката шифрування ФОП>   — на нього ДПС шифрує квитанції
 *   "UA1_CRYPT\0"     u32le(len) <CMS EnvelopedData на сертифікат ДПС ( "UA1_SIGN\0" u32le CAdES(xml) )>
 *
 * N рахує і завершальний \0 — так пише сама бібліотека ІІТ (AppendTransportHeaderEx), її ж розбирає ParseTransportHeader.
 */

const u32le = (n) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n >>> 0)
  return b
}

/** Блок «ТЕГ\0 u32le(довжина) дані». */
export const block = (tag, data) => Buffer.concat([Buffer.from(`${tag}\0`, 'latin1'), u32le(data.length), Buffer.from(data)])

const pad = (n) => String(n).padStart(2, '0')
/** YYYYMMDDHHMMSS за Києвом (час відправлення). */
export function sendDate(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  )
  return `${parts.year}${parts.month}${parts.day}${pad(Number(parts.hour) % 24)}${parts.minute}${parts.second}`
}

/** Рядки заголовка TRANSPORTABLE (лише ASCII: ім'я файлу за стандартом № 729 — цифри й латиниця). */
export function transportHeader({ tin, fileName, prgVersion, date = new Date() }) {
  const lines = [
    ['CERTYPE', 'UA1'],
    ['EDRPOU', tin],
    ['FILENAME', String(fileName).toUpperCase()],
    ['PRG_TYPE', 'EBox'],
    ['PRG_VER', prgVersion],
    ['SND_DATE', sendDate(date)],
  ]
  for (const [, v] of lines) if (!/^[\x20-\x7e]*$/.test(String(v))) throw new Error('У заголовку ДПС лише латиниця й цифри')
  return Buffer.from(`${lines.map(([k, v]) => `${k}=${v}`).join('\r\n')}\r\n\0`, 'latin1')
}

/** Повний контейнер для POST /exchange/report (поле contentBase64). */
export function transportContainer({ tin, fileName, prgVersion, encCert, envelope, date }) {
  const header = transportHeader({ tin, fileName, prgVersion, date })
  return Buffer.concat([block('TRANSPORTABLE', header), block('CERTCRYPT', encCert), block('UA1_CRYPT', envelope)])
}

/** Розібрати контейнер (наш або відповідь ДПС): { header: {TAG: value}, blocks: [{ tag, data }] }. */
export function parseTransport(bytes) {
  const buf = Buffer.from(bytes)
  const blocks = []
  let header = {}
  let at = 0
  while (at < buf.length) {
    const zero = buf.indexOf(0, at)
    if (zero < 0 || zero - at > 20 || zero + 5 > buf.length) break
    const tag = buf.subarray(at, zero).toString('latin1')
    if (!/^[A-Z0-9_]+$/.test(tag)) break
    const len = buf.readUInt32LE(zero + 1)
    const data = buf.subarray(zero + 5, zero + 5 + len)
    if (data.length !== len) throw new Error(`Блок ${tag} обрізаний`)
    if (tag === 'TRANSPORTABLE') {
      header = Object.fromEntries(
        data.toString('latin1').replace(/\0+$/, '').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
      )
    }
    blocks.push({ tag, data })
    at = zero + 5 + len
    // після зашифрованого/підписаного блоку далі лише його вміст
    if (/_(CRYPT|SIGN)$/.test(tag)) break
  }
  return { header, blocks }
}

/** Ім'я файлу декларації за стандартом № 729: 4 цифри органу + 10 РНОКПП + F0103309 + 21 цифра + .xml (43 знаки + .xml). */
export const DECLARATION_FILE = /^(\d{4})(\d{10})(F0103309|F0103407)(\d{21})\.xml$/i
