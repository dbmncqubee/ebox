/**
 * ЦІНИ Й ЗНИЖКИ ЧЕКА ПЕРЕВІРЯЄ СЕРВЕР (рішення власника 2026-11-25): ціна позиції — з картки товару (валютна — за курсом мережі й
 * її заокругленням), знижка касира — у межах товару, групи, мережі, «не нижче закупівлі» й особистого максимуму (ті самі функції, що
 * на пристрої: src/lib/discounts-core.js, rounding-core.js, currencies.js). Власника не перевіряємо.
 *
 * Картка: гроші списуються раніше за чек, тому пристрій перед терміналом питає POST /api/cash/check і отримує quote — підписану на
 * 2 години згоду на ці позиції. З нею чек проходить, навіть якщо ціну змінили, поки покупець прикладав картку.
 *
 * ЦІНА ВРУЧНУ (рішення власника 2026-12-03): позиція з line.priceManual — ціну ввели в кошику. Приймаємо її лише від людини з правилом
 * магазину «Змінювати ціну товару в кошику» (priceEdit), і жодної знижки на такій позиції бути не може — ні покупця, ні акції, ні
 * касира. Позиція без цієї ознаки, як і раніше, мусить мати ціну з картки.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import { ApiError } from './auth.js'
import { pool } from './db.js'
import { officialRates } from './fx.js'
import { BASE_CURRENCY, kindOf, resolveRate, toUah } from '../src/lib/currencies.js'
import { autoPart, groupsOf, lineCap } from '../src/lib/discounts-core.js'
import { roundingOf, roundOffOf, roundPrice } from '../src/lib/rounding-core.js'

const round2 = (v) => Math.round(Number(v) * 100) / 100
const money = (v) => `${round2(v).toFixed(2).replace('.', ',')} ₴`
// офіційний курс на пристрої й тут може бути різної свіжості (НБУ — раз на день, ринок криптовалют рухається)
const DRIFT = { fiat: 0.03, crypto: 0.15 }

/** Картки товарів чека з бази: Map(id → картка). */
export async function productsOf(networkId, lines) {
  const ids = [...new Set((lines ?? []).map((l) => String(l?.productId ?? '')).filter(Boolean))]
  if (!ids.length) return new Map()
  const { rows } = await pool.query("SELECT id, data FROM records WHERE collection = 'products' AND id = ANY($1) AND NOT deleted AND data->>'networkId' = $2", [ids, networkId])
  return new Map(rows.map((r) => [r.id, r.data]))
}

/** Чи потрібен офіційний курс (ціна чи закупівля в такій валюті). */
const needsRates = (network, products) =>
  [...products.values()].some((p) => [p.saleCurrency, p.purchaseCurrency].some((code) => code && code !== BASE_CURRENCY && resolveRate(network.currencies ?? [], code, null)?.mode === 'official'))

/** Курси для товарів чека; зайвого не питаємо. */
export const ratesFor = async (network, products) => (needsRates(network, products) ? officialRates() : { fiat: {}, crypto: {} })

/** Ціна товару в гривнях: { min, max } (офіційний курс — з допуском), null — курсу немає зовсім або зараз невідомий. */
function priceRange(network, product, rates) {
  const code = product.saleCurrency || BASE_CURRENCY
  const rounding = roundingOf(network)
  // ціна в гривнях — теж за спільним заокругленням мережі (рішення власника 2026-12-02)
  if (code === BASE_CURRENCY) {
    const value = roundPrice(Number(product.salePrice ?? 0), rounding)
    return { min: value, max: value }
  }
  const currencies = network.currencies ?? []
  const info = resolveRate(currencies, code, rates)
  const value = toUah(product.salePrice, info)
  if (value == null) return null
  const drift = info.mode === 'official' ? (kindOf(currencies, code) === 'crypto' ? DRIFT.crypto : DRIFT.fiat) : 0
  return { min: roundPrice(round2(value * (1 - drift)), rounding), max: roundPrice(round2(value * (1 + drift)), rounding) }
}

/** Ціна товару з картки, ₴ (офіційний курс — середина допуску) або null — курсу немає. Для чека з ціною вручну: «замість …». */
export function listPriceOf(network, product, rates) {
  const range = product ? priceRange(network, product, rates) : null
  return range ? round2((range.min + range.max) / 2) : null
}

/** Собівартість одиниці, ₴ (для «Прибутку» і «не нижче закупівлі») або null — невідома. */
export function costOf(network, product, rates) {
  const n = Number(product?.purchasePrice)
  if (!(n > 0)) return null
  const code = product.purchaseCurrency || BASE_CURRENCY
  return code === BASE_CURRENCY ? round2(n) : toUah(n, resolveRate(network.currencies ?? [], code, rates))
}

/**
 * Заокруглення ціни після знижки (правило мережі «Ціна зі знижкою — теж за правилом цін», власник 2026-12-12) — line.roundOff:
 * пристрою не віримо, перераховуємо тією самою функцією (src/lib/rounding-core roundOffOf). → ₴ цієї позиції (0 — немає).
 */
export function lineRoundOff(network, line) {
  const off = round2(line?.roundOff ?? 0)
  if (!(off > 0)) return 0
  const gross = round2(Number(line.price) * Number(line.quantity))
  const want = roundOffOf({ gross, quantity: line.quantity, discount: round2((line.discount ?? 0) - off), rounding: roundingOf(network) })
  if (Math.abs(want - off) > 0.005) throw new ApiError(409, `«${line.name}»: заокруглення ціни змінилось — оновіть кошик`, { code: 'DISCOUNT_LIMIT', field: line.productId })
  return off
}

/**
 * Ціни й знижки продажу — за картками товарів: інша ціна — PRICE, товару немає — PRODUCT, знижка понад дозволену — DISCOUNT_LIMIT.
 * memberLimit — особистий максимум, %; buyerPct — знижка покупця, %; storeId і at — для акцій (lib/discounts-core autoPart:
 * акція чи знижка покупця, більша — без меж касира). canPrice — людина має правило «Змінювати ціну товару в кошику»: позиція з
 * priceManual проходить з будь-якою ціною, але без знижок; без правила — FORBIDDEN.
 */
export function checkPrices({ network, products, rates, lines, memberLimit = null, buyerPct = 0, storeId = null, at = new Date(), canPrice = false }) {
  const groups = groupsOf(network)
  for (const line of lines) {
    const product = products.get(String(line.productId ?? ''))
    if (!product) throw new ApiError(409, `«${line.name}»: товару вже немає в каталозі`, { code: 'PRODUCT', field: line.productId })
    const price = Number(line.price)
    if (line.priceManual === true) {
      if (!canPrice) throw new ApiError(403, 'Немає правила «Змінювати ціну товару в кошику»', { code: 'FORBIDDEN', field: line.productId })
      if (round2(line.discount ?? 0) > 0) throw new ApiError(409, `«${line.name}»: ціну змінено вручну — знижки не діють`, { code: 'DISCOUNT_LIMIT', field: line.productId })
      continue
    }
    const range = priceRange(network, product, rates)
    if (range && (price < range.min - 0.005 || price > range.max + 0.005)) {
      throw new ApiError(409, `Ціна «${line.name}» тепер ${money((range.min + range.max) / 2)} (у кошику ${money(price)})`, { code: 'PRICE', field: line.productId })
    }
    // заокруглення ціни після знижки — правило мережі, не знижка касира: межі — без нього
    const discount = round2((line.discount ?? 0) - lineRoundOff(network, line))
    if (!(discount > 0)) continue
    const gross = round2(price * line.quantity)
    const buyer = Math.min(discount, autoPart({ network, product, gross, quantity: line.quantity, storeId, at, groups, buyerPct }).auto)
    if (discount - buyer < 0.005) continue
    const foreign = (product.purchaseCurrency || BASE_CURRENCY) !== BASE_CURRENCY
    const cost = costOf(network, product, rates)
    const { cap, blocked } = lineCap({ network, product, price, quantity: line.quantity, cost: cost != null && foreign ? cost * (1 - DRIFT.fiat) : cost, memberLimit, groups })
    if (discount - buyer > Math.max(0, cap - buyer) + 0.011) {
      throw new ApiError(409, blocked ? `«${line.name}»: ${blocked.charAt(0).toLowerCase()}${blocked.slice(1)}` : `Знижка на «${line.name}» більша за дозволену (до ${money(cap)})`, { code: 'DISCOUNT_LIMIT', field: line.productId })
    }
  }
}

/* ---------- згода на чек (перед оплатою карткою) ---------- */

const QUOTE_MS = 2 * 60 * 60 * 1000
const secret = createHash('sha256').update(`quote:${process.env.KEP_SECRET || randomBytes(32).toString('hex')}`).digest()

/** Відбиток того, на що дано згоду: хто, де, які позиції, ціни, знижки й бонуси. */
function printOf({ userId, networkId, storeId, draft }) {
  const spent = round2(draft?.bonus?.spent ?? 0)
  const buyer = round2(draft?.customerDiscount ?? 0)
  const what = [
    userId,
    networkId,
    storeId,
    round2(draft?.total ?? 0),
    round2(draft?.discount ?? 0),
    spent,
    buyer,
    spent > 0 || buyer > 0 ? String(draft?.customer?.id ?? '') : '',
    // ознака «ціна вручну» — лише коли вона є: згоди на звичайні чеки лишаються тими самими
    (draft?.lines ?? []).map((l) => [String(l.productId ?? ''), Number(l.quantity), round2(l.price), round2(l.discount ?? 0), ...(l.priceManual === true ? [1] : [])]),
  ]
  return createHash('sha256').update(JSON.stringify(what)).digest('base64url')
}
const sign = (text) => createHmac('sha256', secret).update(text).digest('base64url')

export function makeQuote(what) {
  const body = `${Date.now() + QUOTE_MS}.${printOf(what)}`
  return `${body}.${sign(body)}`
}

export function validQuote(quote, what) {
  const [until, print, mark] = String(quote ?? '').split('.')
  if (!until || !print || !mark || Number(until) < Date.now()) return false
  const expected = Buffer.from(sign(`${until}.${print}`))
  const given = Buffer.from(mark)
  return given.length === expected.length && timingSafeEqual(given, expected) && print === printOf(what)
}

/* ---------- дозвіл на повернення на картку (аудит 2026-12-13) ---------- */

const PERMIT_MS = 30 * 60 * 1000

/**
 * Повернення на картку за чеком — лише після того, як сервер перевірив чек повернення (cash.js checkReturnDraft): той самий
 * касир, мережа, чек продажу, id чека повернення й сума на картку. Термінал (server/terminals.js) без дозволу за чеком не
 * повертає — гроші не підуть на картку без видаткового чека (Закон 265/95, ст. 3).
 */
export function makeRefundPermit({ userId, networkId, storeId, receiptId, returnId, card }) {
  const body = `${Date.now() + PERMIT_MS}.${Buffer.from(JSON.stringify([userId, networkId, storeId, receiptId, returnId, round2(card)])).toString('base64url')}`
  return `${body}.${sign(`permit:${body}`)}`
}

/** → { userId, networkId, storeId, receiptId, returnId, card } або null (підроблений, прострочений). */
export function readRefundPermit(permit) {
  const [until, data, mark] = String(permit ?? '').split('.')
  if (!until || !data || !mark || Number(until) < Date.now()) return null
  const expected = Buffer.from(sign(`permit:${until}.${data}`))
  const given = Buffer.from(mark)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const [userId, networkId, storeId, receiptId, returnId, card] = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'))
    return { userId, networkId, storeId, receiptId, returnId, card: Number(card) }
  } catch {
    return null
  }
}
