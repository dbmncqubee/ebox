/**
 * Звірка рядків накладної з товарами мережі — чиста функція, без React (перевірка: scripts/invoice-selftest.mjs).
 * Рішення власника 2026-12-12: «товар должен проверятся по всем параметрам шрих код артикул название товара если программа
 * не уверена то она покажет какой товар она предложит его добавить но под сомнением»; штрихкод — «если его нету в нашей базе
 * тогда спрашиваем если есть его и оставляем если в базе и производителя они разные то тоже спрашиваем».
 *
 * Стан рядка: 'ok' — «Знайдено», 'doubt' — «Перевірити» (є причини), 'new' — «Новий» (нічого схожого).
 */
import { productsByBarcode } from '@/lib/barcode'
import { isBrokenBarcode } from '@/lib/invoice-parse'

/* ---------- назви й артикули ---------- */

// літери, що однаково пишуться кирилицею й латиницею (розпізнавач і люди їх плутають) → латиниця
const LOOKALIKE = {
  а: 'a', в: 'b', е: 'e', є: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ї: 'i',
  г: 'r', п: 'n', ґ: 'r', з: '3', ш: 'w',
}
const fold = (text) =>
  String(text ?? '')
    .toLocaleLowerCase('uk')
    .replace(/[’ʼ`´']/gu, '')
    .replace(/[а-яіїєґ]/gu, (ch) => LOOKALIKE[ch] ?? ch)

/** Слова назви: малими, кирилиця-латиниця однаково, без розділових знаків. */
export function nameTokens(name) {
  // «1 л» = «1л», «0,5 кг» = «0,5кг» — число з одиницею одним словом
  const glued = String(name ?? '').replace(/(\d)\s+(?=(?:л|мл|кг|г|гр|шт|м|см|мм|l|ml|kg|g)(?!\p{L}))/giu, '$1')
  return fold(glued)
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .split(' ')
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 || /\d/.test(t))
}

/** Артикул для порівняння: без пробілів і рисок, кирилиця-латиниця однаково («КГ-125П» = «Kr-125n» = «KG125P» — ні: лише вигляд). */
export const skuKey = (sku) => fold(sku).replace(/[^\p{L}\p{N}]/gu, '')

const trigrams = (text) => {
  const s = ` ${text} `
  const out = new Set()
  for (let i = 0; i < s.length - 2; i += 1) out.add(s.slice(i, i + 3))
  return out
}

/**
 * Схожість назв 0…1: більша з двох — слова (однакові чи одне — початок іншого від 3 літер: «гальм.» = «гальмівні») і
 * трійки літер (помилки розпізнавання всередині слова).
 */
export function nameSimilarity(a, b) {
  const all = [nameTokens(a), nameTokens(b)]
  // числа («3.00-18», «125») — лише поправка: «Покришка 3.00-18» і «Камера 3.00-18» — різні товари
  const [ta, tb] = all.map((t) => t.filter((x) => /\p{L}/u.test(x)))
  const [da, db] = all.map((t) => t.filter((x) => !/\p{L}/u.test(x)))
  if (!ta.length || !tb.length) return 0
  const base = wordsAndChars(ta, tb)
  if (!da.length || !db.length) return base
  const sameNumbers = da.filter((x) => db.includes(x)).length
  return base * 0.85 + ((2 * sameNumbers) / (da.length + db.length)) * 0.15
}

function wordsAndChars(ta, tb) {
  const used = new Set()
  let same = 0
  for (const x of ta) {
    const i = tb.findIndex((y, j) => !used.has(j) && (x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x)))))
    if (i >= 0) {
      used.add(i)
      same += 1
    }
  }
  const words = (2 * same) / (ta.length + tb.length)
  const ga = trigrams(ta.join(' '))
  const gb = trigrams(tb.join(' '))
  let common = 0
  for (const g of ga) if (gb.has(g)) common += 1
  const chars = (2 * common) / (ga.size + gb.size)
  return Math.max(words, chars)
}

/* ---------- покажчик товарів: артикул і початки слів ---------- */

const indexes = new WeakMap()
function indexOf(products) {
  let index = indexes.get(products)
  if (!index) {
    const sku = new Map()
    const words = new Map()
    products.forEach((p, i) => {
      const key = skuKey(p.sku)
      if (key) sku.set(key, [...(sku.get(key) ?? []), i])
      for (const t of new Set(nameTokens(p.name).map((x) => x.slice(0, 3)))) {
        const list = words.get(t)
        if (list) list.push(i)
        else words.set(t, [i])
      }
    })
    index = { sku, words }
    indexes.set(products, index)
  }
  return index
}

/** Найсхожіші за назвою товари: [{ product, score }] від найбільшої схожості (не більше limit). */
export function similarProducts(products, name, limit = 5) {
  const index = indexOf(products)
  const seen = new Set()
  for (const t of nameTokens(name)) for (const i of index.words.get(t.slice(0, 3)) ?? []) seen.add(i)
  return [...seen]
    .map((i) => ({ product: products[i], score: nameSimilarity(name, products[i].name) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

const productCodes = (p) => [p.code, ...(p.altCodes ?? [])].map((c) => String(c ?? '').trim()).filter(Boolean)

/* ---------- кількість × ціна = сума ---------- */

const round2 = (v) => Math.round(v * 100) / 100
const fmt = (v) => String(round2(v)).replace('.', ',')

/**
 * Звірка чисел рядка. → { ok, qty, price, sum, hint } — qty / price / sum — що підставити (з якими сума сходиться),
 * hint — коротко для людини («10 чи 16? З 16 сума сходиться»).
 */
export function checkMath(line) {
  const { qty, price, sum } = line
  const unread = line.unread ?? {}
  // допуск — копійки округлення ціни на кожну одиницю (ціна 0,333 × 3 = 1,00)
  const agrees = (q, p, s) => q != null && p != null && s != null && Math.abs(q * p - s) <= Math.max(0.02, Math.abs(q) * 0.005 + 0.005)
  // суми немає — звіряти нічого; кількість і ціна прочитані впевнено — гаразд
  if (sum == null) {
    if (qty != null && price != null && !unread.qty && !unread.price) return { ok: true, qty, price, sum: round2(qty * price) }
    return { ok: false, qty, price, sum: null, hint: qty == null ? 'Кількість не прочиталась' : 'Ціна не прочиталась' }
  }
  if (agrees(qty, price, sum) && !unread.qty && !unread.price) return { ok: true, qty, price, sum }
  // кількість з ціни й суми — ціле (чи до 3 знаків для ваги)
  const qtyAlt = price ? Math.round((sum / price) * 1000) / 1000 : null
  const qtyFits = qtyAlt != null && qtyAlt > 0 && agrees(qtyAlt, price, sum) && (Number.isInteger(qtyAlt) || qty == null || !Number.isInteger(qty))
  if (agrees(qty, price, sum)) {
    // числа сходяться, але розпізнавач не впевнений — усе одно сходиться, отже прочитано правильно
    return { ok: true, qty, price, sum }
  }
  if (qtyFits && qtyAlt !== qty) {
    return {
      ok: false,
      qty: qtyAlt,
      price,
      sum,
      hint: qty == null ? `Кількість не прочиталась. З ${fmt(qtyAlt)} сума сходиться` : `${fmt(qty)} чи ${fmt(qtyAlt)}? З ${fmt(qtyAlt)} сума сходиться`,
    }
  }
  // ціна з суми — лише точна до копійки (1950 / 8 = 243,75); 720,09 / 15 = 48,006 — то вже сума прочиталась не так
  const priceAlt = qty ? round2(sum / qty) : null
  if (priceAlt != null && priceAlt > 0 && Math.abs(priceAlt * qty - sum) < 0.005) {
    return {
      ok: false,
      qty,
      price: priceAlt,
      sum,
      hint: price == null ? `Ціна не прочиталась. З ${fmt(priceAlt)} сума сходиться` : `${fmt(price)} чи ${fmt(priceAlt)}? З ${fmt(priceAlt)} сума сходиться`,
    }
  }
  if (qty != null && price != null) {
    return { ok: false, qty, price, sum, hint: `Сума ${fmt(sum)}, а ${fmt(qty)} × ${fmt(price)} = ${fmt(qty * price)}` }
  }
  return { ok: false, qty, price, sum, hint: 'Кількість, ціна й сума не сходяться' }
}

/* ---------- рядок → товар ---------- */

/**
 * Звірити рядки з товарами. memory — запам’ятовані відповіді людини: { [skuKey постачальника]: productId } (цей постачальник,
 * lib/invoice-import). → ті самі рядки з `match`:
 *   { status: 'ok' | 'doubt' | 'new', productId, reasons: [{ kind, text }], score?, codeOwnerId?, addCode?, freeCode?, alt?, math }
 * reasons.kind: 'codeOther' — штрихкод від іншого товару; 'codeNew' — штрихкоду немає в базі; 'badCode' — штрихкод не
 * прочитався (контрольна цифра); 'skuName' — артикул той, назва інша; 'name' — схожий лише за назвою; 'math' — числа.
 */
export function matchLines(lines, products, { memory = {} } = {}) {
  const list = products ?? []
  const index = indexOf(list)
  const byId = new Map(list.map((p) => [p.id, p]))
  return lines.map((line) => ({ ...line, match: matchLine(line, list, index, byId, memory) }))
}

function matchLine(line, products, index, byId, memory) {
  const reasons = []
  const code = String(line.code ?? '').trim()
  const sku = skuKey(line.sku)
  const broken = code && isBrokenBarcode(code)
  const owner = code && !broken ? productsByBarcode(products, code)[0] : null
  const skuHits = sku ? (index.sku.get(sku) ?? []).map((i) => products[i]) : []
  const sim = (p) => (line.name ? nameSimilarity(line.name, p.name) : 0)
  const skuSame = (p) => Boolean(sku) && skuKey(p.sku) === sku
  let product = null
  let score = null
  let alt = null
  let codeOwnerId = null
  let addCode = null

  if (owner) {
    const s = sim(owner)
    // штрихкод з бази, але артикул і назва кажуть інше — штрихкод від іншого товару (друк чи помилка постачальника)
    const contradicts = line.name && ((sku && owner.sku && !skuSame(owner) && s < 0.5) || s < 0.35)
    if (contradicts) {
      codeOwnerId = owner.id
      const other = bestOther(line, products, index, skuHits, owner.id)
      product = other?.product ?? null
      score = other?.score ?? null
      alt = owner.id
      reasons.push({ kind: 'codeOther', text: `Це штрихкод «${owner.name}»` })
    } else {
      product = owner
      score = s
    }
  } else {
    const remembered = sku && memory[sku] ? byId.get(memory[sku]) : null
    if (remembered) {
      product = remembered
      score = sim(remembered)
    } else if (skuHits.length) {
      const best = skuHits.map((p) => ({ product: p, score: sim(p) })).sort((a, b) => b.score - a.score)[0]
      product = best.product
      score = best.score
      if (line.name && best.score < 0.6) reasons.push({ kind: 'skuName', text: `Артикул — як у «${best.product.name}», назва інша` })
    } else if (line.name) {
      const best = similarProducts(products, line.name, 1)[0]
      if (best && best.score >= 0.55) {
        product = best.product
        score = best.score
        reasons.push({ kind: 'name', text: `Схоже на «${best.product.name}» · ${Math.round(best.score * 100)} %` })
      }
    }
    if (broken) reasons.push({ kind: 'badCode', text: 'Штрихкод не прочитався' })
    else if (code && product) {
      // штрихкоду з накладної в базі немає — спитати: додати його до товару (власник: «если его нету в нашей базе тогда спрашиваем»)
      addCode = code
      reasons.push({
        kind: 'codeNew',
        text: productCodes(product).length ? 'У товару інший штрихкод' : 'Штрихкоду немає в базі',
      })
    }
  }

  const math = checkMath(line)
  if (!math.ok) reasons.push({ kind: 'math', text: math.hint })
  const status = reasons.length ? 'doubt' : product ? 'ok' : 'new'
  return {
    status,
    productId: product?.id ?? null,
    reasons,
    ...(score != null ? { score: Math.round(score * 100) / 100 } : {}),
    ...(codeOwnerId ? { codeOwnerId } : {}),
    ...(addCode ? { addCode } : {}),
    // штрихкод з накладної, якого немає в базі (не зіпсований) — можна додати до товару, який вибере людина
    ...(code && !broken && !owner ? { freeCode: code } : {}),
    ...(alt ? { alt } : {}),
    math,
  }
}

/** Інший товар для рядка, коли штрихкод «чужий»: за артикулом, інакше за назвою (від 55 %). */
function bestOther(line, products, index, skuHits, exceptId) {
  const sim = (p) => nameSimilarity(line.name, p.name)
  const bySku = skuHits.filter((p) => p.id !== exceptId).map((p) => ({ product: p, score: sim(p) })).sort((a, b) => b.score - a.score)[0]
  if (bySku) return bySku
  const byName = similarProducts(products, line.name, 3).find((x) => x.product.id !== exceptId)
  return byName && byName.score >= 0.55 ? byName : null
}

/* ---------- постачальник і сума ---------- */

const supplierKey = (name) =>
  nameTokens(String(name ?? '').replace(/^(тов|фоп|пп|прат|пат|ат|тзов)\s+/iu, ''))
    .filter((t) => !['тов', 'фоп', 'пп', 'прат', 'ат', 'tob', 'фon'].includes(t))
    .join(' ')

/** Картка постачальника з накладної: за ЄДРПОУ / ІПН, інакше за назвою (від 80 %). null — немає такої. */
export function matchSupplier(header, suppliers, networkId) {
  const mine = (suppliers ?? []).filter((s) => s.networkId === networkId)
  const taxId = String(header?.taxId ?? '').replace(/\D/g, '')
  if (taxId) {
    const byTax = mine.find((s) => String(s.taxId ?? '').replace(/\D/g, '') === taxId)
    if (byTax) return byTax
  }
  const key = supplierKey(header?.supplier)
  if (!key) return null
  let best = null
  for (const s of mine) {
    const score = nameSimilarity(key, supplierKey(s.name))
    if (score >= 0.8 && (!best || score > best.score)) best = { supplier: s, score }
  }
  return best?.supplier ?? null
}

/** Звірка суми: «Разом» з накладної проти суми рядків (без прибраних). → { total, lines, diff, ok }. */
export function reconcile(total, lines) {
  const sum = round2(lines.reduce((s, l) => s + (l.sum ?? (l.qty != null && l.price != null ? l.qty * l.price : 0)), 0))
  if (total == null) return { total: null, lines: sum, diff: 0, ok: true }
  const diff = round2(sum - total)
  return { total, lines: sum, diff, ok: Math.abs(diff) <= Math.max(0.05, total * 0.0005) }
}

export const __test = { fold, supplierKey }
