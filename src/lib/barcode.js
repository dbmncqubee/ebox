/**
 * Штрихкод EAN-13 (без сторонніх бібліотек) — для етикеток товарів: ширини смуг і проміжків у модулях,
 * малює їх ean13Svg().
 */

/* ---------- EAN-13 (товари з кодом 482…): 12 цифр + контрольна; 13 — перевіряємо контрольну ---------- */

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** Контрольна цифра EAN для 12 цифр. */
export function eanCheckDigit(digits12) {
  const sum = Array.from(digits12, Number).reduce((acc, d, i) => acc + d * (i % 2 ? 3 : 1), 0)
  return String((10 - (sum % 10)) % 10)
}

/** Повний EAN-13 (13 цифр із правильною контрольною) або null, якщо значення не підходить. */
export function ean13Value(text) {
  const value = String(text ?? '').trim()
  if (/^\d{12}$/.test(value)) return value + eanCheckDigit(value)
  if (/^\d{13}$/.test(value) && eanCheckDigit(value.slice(0, 12)) === value[12]) return value
  return null
}

/**
 * Штрихкод товару для етикетки — ЗАВЖДИ EAN-13 (стандарт в Україні, читає будь-який сканер і телефон):
 *   1) «Штрихкод» чи «Артикул» — уже EAN-13 (482…, 12 цифр — з контрольною) → як є;
 *   2) інакше цифри (до 10) з коду / артикулу → внутрішній 20 + 10 цифр + контрольна (префікси 20–29 GS1 —
 *      для обігу всередині магазину, так маркують власні товари й ваги);
 *   3) немає цифр → 21 + 10 цифр зі сталого хешу id товару.
 * Сканер шукає товар ЛИШЕ за штрихкодами з бази (власник 2026-12-10: «товар добавлять только по штрихкоду сравнивать из базы»):
 * чужі внутрішні етикетки 20… (1С, TorgSoft) мали ті самі цифри й додавали не той товар. Тому, коли EBox друкує етикетку товару
 * без штрихкоду, цей код записується в товар («Штрихкод») — components/products/print-label-dialog.jsx.
 */
export function productEan(product = {}) {
  const code = String(product.code ?? '').trim()
  const sku = String(product.sku ?? '').trim()
  for (const value of [code, sku]) {
    const ean = ean13Value(value)
    if (ean) return ean
  }
  for (const value of [code, sku]) {
    if (/^\d{1,10}$/.test(value)) {
      const body = '20' + value.padStart(10, '0')
      return body + eanCheckDigit(body)
    }
  }
  const seed = String(product.id || sku || code || product.name || '0')
  let a = 0x811c9dc5
  let b = 5381
  for (let i = 0; i < seed.length; i += 1) {
    a = Math.imul(a ^ seed.charCodeAt(i), 0x01000193) >>> 0
    b = (Math.imul(b, 33) + seed.charCodeAt(i)) >>> 0
  }
  const body = '21' + String(a % 100000).padStart(5, '0') + String(b % 100000).padStart(5, '0')
  return body + eanCheckDigit(body)
}

/**
 * Покажчики списку товарів за штрихкодом і артикулом: значення → номери товарів у списку (за порядком).
 * Раз на список (той самий масив — той самий покажчик): скан на 20 000 товарах — без перебору всіх.
 */
const indexes = new WeakMap()
function codeIndex(products) {
  let index = indexes.get(products)
  if (!index) {
    const code = new Map()
    const sku = new Map()
    const add = (map, key, i) => {
      if (!key) return
      const list = map.get(key)
      if (list) list.push(i)
      else map.set(key, [i])
    }
    products.forEach((p, i) => {
      add(code, (p.code || '').trim(), i)
      // додаткові штрихкоди (власник 2026-12-09: новий дизайн упаковки, інший постачальник, номери аналогів) — той самий товар
      for (const alt of p.altCodes ?? []) add(code, String(alt ?? '').trim(), i)
      add(sku, (p.sku || '').trim(), i)
    })
    index = { code, sku }
    indexes.set(products, index)
  }
  return index
}

/** Покажчики списку за штрихкодом і артикулом — заздалегідь (lib/product-search, у вільний час). */
export function warmCodeIndex(products) {
  codeIndex(products)
}

/**
 * Той самий штрихкод у різних записах: UPC-A (12 цифр) = EAN-13 з нулем попереду (сканер віддає 12, у базі — 13, чи навпаки).
 * Інших «схожих» збігів немає — лише точний код з бази.
 */
function barcodeForms(code) {
  if (/^\d{12}$/.test(code)) return [code, '0' + code]
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)]
  return [code]
}

/** Номери товарів (у порядку списку) з цим штрихкодом у «Штрихкод» чи додаткових. */
function byBarcode(index, code) {
  const found = barcodeForms(code).flatMap((c) => index.code.get(c) ?? [])
  return [...new Set(found)].sort((a, b) => a - b)
}

/**
 * Товари за відсканованим / введеним кодом (рішення власника 2026-11-29): штрихкод з бази — унікальний, це один товар;
 * артикул може повторюватись — тоді всі товари з цим артикулом (на вибір). Нічого — [].
 */
export function productsByCode(products, raw) {
  const code = String(raw ?? '').trim()
  if (!code) return []
  const index = codeIndex(products)
  const at = byBarcode(index, code)
  if (at.length) return at.map((i) => products[i])
  return (index.sku.get(code) ?? []).map((i) => products[i])
}

/**
 * Товари лише за штрихкодом з бази («Штрихкод» і додаткові), без артикулу (рішення власника 2026-12-02: у «Касі»
 * штрихкод — одразу в кошик, артикул — лише пошук; 2026-12-10: лише точний штрихкод з бази мережі). Нічого — [].
 */
export function productsByBarcode(products, raw) {
  const code = String(raw ?? '').trim()
  if (!code) return []
  return byBarcode(codeIndex(products), code).map((i) => products[i])
}

/** Чи є товар з цим артикулом (точний збіг). */
export function hasProductSku(products, raw) {
  const code = String(raw ?? '').trim()
  return Boolean(code) && codeIndex(products).sku.has(code)
}

/** Чи є в списку товар з цим кодом: штрихкод з бази чи артикул (точний збіг). */
export function hasProductCode(products, raw) {
  const code = String(raw ?? '').trim()
  if (!code) return false
  const index = codeIndex(products)
  return byBarcode(index, code).length > 0 || index.sku.has(code)
}

/** Ширини модулів EAN-13 (смуга, проміжок, …) з охоронними смугами. */
function ean13Modules(value) {
  const bits = ['101']
  const parity = EAN_PARITY[Number(value[0])]
  for (let i = 1; i <= 6; i += 1) bits.push((parity[i - 1] === 'L' ? EAN_L : EAN_G)[Number(value[i])])
  bits.push('01010')
  for (let i = 7; i <= 12; i += 1) bits.push(EAN_R[Number(value[i])])
  bits.push('101')
  const stream = bits.join('')
  const widths = []
  let run = 1
  for (let i = 1; i <= stream.length; i += 1) {
    if (stream[i] === stream[i - 1]) run += 1
    else {
      widths.push(run)
      run = 1
    }
  }
  return widths // починається зі смуги ('1')
}

/** SVG із ширин модулів: чорні смуги на білому, «тиха зона» з боків. */
function modulesSvg(modules, { height, quiet }) {
  const width = modules.reduce((sum, w) => sum + w, 0) + quiet * 2
  let x = quiet
  const bars = []
  modules.forEach((w, index) => {
    if (index % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${w}" height="${height}"/>`)
    x += w
  })
  // data-modules / data-quiet — програма для Windows підганяє ширину модуля під ціле число точок принтера
  return `<svg xmlns="http://www.w3.org/2000/svg" data-modules="${width}" data-quiet="${quiet}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="${width}" height="${height}" fill="#fff"/><g fill="#000">${bars.join('')}</g></svg>`
}

/** SVG штрихкоду EAN-13 (тиха зона 9 / 7 модулів — округлено до 9 з обох боків); null — не EAN. */
export function ean13Svg(text, { height = 50 } = {}) {
  const value = ean13Value(text)
  return value ? modulesSvg(ean13Modules(value), { height, quiet: 9 }) : null
}
