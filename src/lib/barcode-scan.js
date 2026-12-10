/**
 * Сканер камерою — перевірки без браузера (власник 2026-12-10: «сканирует вообще что попало… постарайся убрать ошибочные сканы»;
 * потім: «должно читать все этикетки полностью»): усі формати етикеток у торгівлі, контрольна цифра там, де вона є,
 * код приймається, коли два кадри поспіль прочитали однаково, і шукаємо лише в зоні з куточками (а не по всьому кадру).
 * Хибний збіг з товаром неможливий і так: каса додає товар лише за точним штрихкодом з бази (lib/barcode.js).
 */

/** Формати: товари (EAN-13/8, UPC-A/E), етикетки інших програм і складу (Code 128, GS1-128, Code 39, Code 93, Codabar),
 *  ящики (ITF-14), QR і DataMatrix (марковані товари). */
export const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'itf', 'qr_code', 'data_matrix']
export const ZXING_FORMATS = ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'Code93', 'Codabar', 'ITF', 'QRCode', 'DataMatrix']

/** Назва формату (браузер: «ean_13», ZXing: «EAN13», «Code39Std», «ITF14») → наш вид. */
function kindOf(format) {
  const f = String(format ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (f === 'ean13' || f === 'ean8' || f === 'upca' || f === 'upce' || f === 'code128' || f === 'code93' || f === 'codabar') return f
  if (f.startsWith('code39')) return 'code39'
  if (f.startsWith('itf')) return 'itf'
  if (f.startsWith('qrcode')) return 'qr'
  if (f === 'datamatrix') return 'dm'
  return null
}

/**
 * GS1 (GS1-128, GS1 DataMatrix / QR): «(01)GTIN(…)…» → сам GTIN — це штрихкод товару, як на упаковці
 * (GTIN-14 з нулем попереду = EAN-13). Решта (партія, термін) у базі не зберігається.
 */
function gs1Gtin(text) {
  const m = /^01(\d{14})/.exec(text.replace(/^\][A-Za-z]\d/, '').replace(/^\u001d/, ''))
  if (!m || !gs1Ok(m[1])) return null
  return m[1].startsWith('0') ? m[1].slice(1) : m[1]
}

/** Контрольна цифра GS1 (EAN-13, EAN-8, UPC-A): ваги 3,1,3… справа наліво, без останньої цифри. */
function gs1Ok(digits) {
  const n = digits.length
  let sum = 0
  for (let i = 0; i < n - 1; i++) sum += Number(digits[i]) * ((n - 2 - i) % 2 === 0 ? 3 : 1)
  return (10 - (sum % 10)) % 10 === Number(digits[n - 1])
}

/** UPC-E (8 цифр: система, 6 цифр, контрольна) → UPC-A, щоб перевірити контрольну. */
function upceToUpca(code) {
  const [s, a, b, c, d, e, f, check] = code
  let body
  if ('012'.includes(f)) body = `${a}${b}${f}0000${c}${d}${e}`
  else if (f === '3') body = `${a}${b}${c}00000${d}${e}`
  else if (f === '4') body = `${a}${b}${c}${d}00000${e}`
  else body = `${a}${b}${c}${d}${e}0000${f}`
  return `${s}${body}${check}`
}

/**
 * Чи можна вірити прочитаному і який код шукати в базі: у EAN/UPC і ITF-14 — правильна довжина й контрольна цифра;
 * ITF — парна кількість цифр (від 6); Code 39 / 93 / 128, Codabar — від 3 знаків; GS1 — GTIN товару (gs1 — ZXing сказав, що це GS1).
 * Повертає код або null.
 */
export function acceptScan(format, raw, { gs1 = false } = {}) {
  const kind = kindOf(format)
  const text = String(raw ?? '')
  const code = text.trim()
  if (!kind || !code) return null
  // GS1: ZXing позначає сам; браузер — «]C1…» на початку чи роздільник GS усередині
  if (gs1 || /^\][CdQe]\d/.test(code) || code.includes('\u001d')) {
    const gtin = gs1Gtin(code)
    if (gtin) return gtin
  }
  if (kind === 'ean13') return /^\d{13}$/.test(code) && gs1Ok(code) ? code : null
  if (kind === 'ean8') return /^\d{8}$/.test(code) && gs1Ok(code) ? code : null
  if (kind === 'upca') return /^\d{12}$/.test(code) && gs1Ok(code) ? code : null
  if (kind === 'upce') {
    if (/^[01]\d{7}$/.test(code)) return gs1Ok(upceToUpca(code)) ? code : null
    return /^\d{6,7}$/.test(code) ? code : null // без контрольної (так віддають деякі телефони) — рідкість у нас
  }
  if (kind === 'itf') {
    if (!/^\d{6,}$/.test(code) || code.length % 2) return null
    return code.length === 14 && !gs1Ok(code) ? null : code
  }
  if (kind === 'code128' || kind === 'code39' || kind === 'code93' || kind === 'codabar') {
    return code.length >= 3 && !/[\u0000-\u001f]/.test(code) ? code : null
  }
  return code // QR, DataMatrix — своя корекція помилок
}

/**
 * Підтвердження: код приймається, коли два кадри поспіль (з проміжком до gapMs) прочитали те саме.
 * Один випадковий «шум» у кадрі так ніколи не пройде. push(code, now) → true, коли код підтверджено.
 */
export function createConfirmer({ need = 2, gapMs = 700 } = {}) {
  let code = ''
  let hits = 0
  let at = 0
  return {
    push(next, now = Date.now()) {
      if (next === code && now - at <= gapMs) hits += 1
      else {
        code = next
        hits = 1
      }
      at = now
      if (hits < need) return false
      hits = 0
      code = ''
      return true
    },
    reset() {
      code = ''
      hits = 0
    },
  }
}

/** Зона пошуку на екрані: 78% ширини камери, пропорції штрихкоду 2,4 : 1 (як рамка з куточками в сканері). */
export const ZONE = { width: 0.78, ratio: 2.4 }
/** QR (підключення телефона до термінала каси) — квадрат. */
export const QR_ZONE = { width: 0.64, ratio: 1 }

/**
 * Прямокутник у пікселях відео, що відповідає зоні з куточками (відео — object-cover, обрізане по краях),
 * з запасом margin з кожного боку (рука не тримає ідеально по центру). → { sx, sy, sw, sh }.
 */
export function zoneInVideo({ videoWidth, videoHeight, boxWidth, boxHeight, margin = 0.12, zone = ZONE }) {
  const scale = Math.max(boxWidth / videoWidth, boxHeight / videoHeight)
  const zw = Math.min(boxWidth, boxWidth * zone.width * (1 + margin * 2))
  const zh = Math.min(boxHeight, (boxWidth * zone.width) / zone.ratio + boxWidth * zone.width * margin * 2)
  // центр екрана = центр відео (object-cover центрує)
  const sw = Math.min(videoWidth, zw / scale)
  const sh = Math.min(videoHeight, zh / scale)
  return { sx: Math.round((videoWidth - sw) / 2), sy: Math.round((videoHeight - sh) / 2), sw: Math.round(sw), sh: Math.round(sh) }
}
