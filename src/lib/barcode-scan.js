/**
 * Сканер камерою — перевірки без браузера (власник 2026-12-10: «сканирует вообще что попало… постарайся убрать ошибочные сканы»):
 * лише потрібні формати, контрольна цифра EAN/UPC, код приймається, коли два кадри поспіль прочитали однаково,
 * і шукаємо лише в зоні з куточками (а не по всьому кадру).
 */

/** Формати: товари (EAN-13/8, UPC-A/E), наші й складські етикетки з літерами (Code 128), QR. ITF і Code 39 — ні:
 *  вони «бачать» штрихкод у смужках і тексті упаковки (власні етикетки EBox — завжди EAN-13, lib/barcode.js). */
export const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code']
export const ZXING_FORMATS = ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'QRCode']

const KIND = {
  ean_13: 'ean13', EAN13: 'ean13',
  ean_8: 'ean8', EAN8: 'ean8',
  upc_a: 'upca', UPCA: 'upca',
  upc_e: 'upce', UPCE: 'upce',
  code_128: 'code128', Code128: 'code128',
  qr_code: 'qr', QRCode: 'qr',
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
 * Чи можна вірити прочитаному: формат — лише наш, у EAN/UPC — правильна довжина й контрольна цифра,
 * Code 128 — щонайменше 3 знаки без керівних символів. Повертає чистий код або null.
 */
export function acceptScan(format, raw) {
  const kind = KIND[format]
  const code = String(raw ?? '').trim()
  if (!kind || !code) return null
  if (kind === 'ean13') return /^\d{13}$/.test(code) && gs1Ok(code) ? code : null
  if (kind === 'ean8') return /^\d{8}$/.test(code) && gs1Ok(code) ? code : null
  if (kind === 'upca') return /^\d{12}$/.test(code) && gs1Ok(code) ? code : null
  if (kind === 'upce') {
    if (/^[01]\d{7}$/.test(code)) return gs1Ok(upceToUpca(code)) ? code : null
    return /^\d{6,7}$/.test(code) ? code : null // без контрольної (так віддають деякі телефони) — рідкість у нас
  }
  if (kind === 'code128') return code.length >= 3 && !/[\u0000-\u001f]/.test(code) ? code : null
  return code // QR — своя корекція помилок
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

/**
 * Прямокутник у пікселях відео, що відповідає зоні з куточками (відео — object-cover, обрізане по краях),
 * з запасом margin з кожного боку (рука не тримає ідеально по центру). → { sx, sy, sw, sh }.
 */
export function zoneInVideo({ videoWidth, videoHeight, boxWidth, boxHeight, margin = 0.12 }) {
  const scale = Math.max(boxWidth / videoWidth, boxHeight / videoHeight)
  const zw = Math.min(boxWidth, boxWidth * ZONE.width * (1 + margin * 2))
  const zh = Math.min(boxHeight, (boxWidth * ZONE.width) / ZONE.ratio + boxWidth * ZONE.width * margin * 2)
  // центр екрана = центр відео (object-cover центрує)
  const sw = Math.min(videoWidth, zw / scale)
  const sh = Math.min(videoHeight, zh / scale)
  return { sx: Math.round((videoWidth - sw) / 2), sy: Math.round((videoHeight - sh) / 2), sw: Math.round(sw), sh: Math.round(sh) }
}
