/**
 * Зарплата працівників (рішення власника 2026-11-30): схема в кожного своя — network.payroll[userId]:
 *   rate       — ставка: { per: 'none' | 'month' | 'day', amount } (день — відпрацьований: людина провела хоч один чек того дня);
 *   base       — від чого відсоток: 'sale' — сума продажу (зі знижкою позиції й часткою бонусів чека), 'margin' — націнка (продаж мінус закупівля);
 *   all        — правило для всіх товарів або null;
 *   groups     — { [groupId]: правило } — для групи товарів (і її підгруп, поки в підгрупи немає свого);
 *   products   — { [productId]: правило } — для окремого товару в схемі цієї людини (найсильніше).
 * Ще правило може стояти в картці товару (product.payroll, «Зарплата продавцю» — для всіх працівників).
 * Порядок: товар у схемі людини → картка товару → найближча група в схемі → «Усі товари».
 * Оформлення не вибирають — воно з мережі (formOf, рішення власника 2026-11-30): ФОП людини підключено до мережі — 'fop'
 * (податки платить сам, нічого не утримуємо); власник — 'owner' (собі податків не утримує); решта — 'employee', як вимагає закон
 * (роботодавець утримує ПДФО й військовий збір, платить ЄСВ).
 * Правило: { type: 'percent', value } — відсоток, або { type: 'fixed', value } — гривень за 1 проданий товар (мотоцикл — 500 ₴).
 * Повернення зменшують нараховане тому, хто продав. Лише розрахунок, без вигляду; зберігає — lib/networks savePayrollScheme.
 */
import { fopLabel, fopsOf } from '@/lib/fop-core'
import { round2 } from '@/lib/utils'

export const RATE_PER = { none: 'Без ставки', month: 'За місяць', day: 'За відпрацьований день' }
export const BASES = { sale: 'Від суми продажу', margin: 'Від націнки' }
export const RULE_TYPES = { percent: '%', fixed: '₴ за од.' }
export const FORMS = { employee: 'Найманий працівник', fop: 'ФОП', owner: 'Власник' }

/** Оформлення людини в мережі → { form, note }: власник; ФОП, підключений до мережі; інакше — найманий працівник. */
export function formOf(network, userId) {
  if (userId && userId === network?.ownerId) return { form: 'owner', note: 'Власник мережі — податки з зарплати не утримуємо.' }
  const fop = fopsOf(network).find((f) => !f.own && f.userId === userId && f.consentAt)
  if (fop) return { form: 'fop', note: `${fopLabel(fop)} підключено до мережі — податки людина платить сама, з виплати нічого не утримуємо.` }
  return { form: 'employee', note: 'Найманий працівник: з нарахованого утримуємо ПДФО 18 % і військовий збір 5 %, роботодавець зверху платить ЄСВ 22 %.' }
}

/**
 * Податки з зарплати (Податковий кодекс України): ПДФО 18 % (п. 167.1), військовий збір 5 % з 01.12.2024 (ЗУ № 4015-IX),
 * ЄСВ 22 % — за рахунок роботодавця, щонайменше з мінімальної зарплати за основним місцем роботи (ЗУ «Про ЄСВ», ст. 8).
 * Мінімальна зарплата — з закону про держбюджет на рік (місячна, ₴). Новий рік — дописати сюди.
 */
export const TAX = { pdfo: 18, vz: 5, esv: 22 }
const MIN_WAGE = { 2024: 8000, 2025: 8000, 2026: 8647 }
export const minWage = (year) => MIN_WAGE[year] ?? MIN_WAGE[Math.max(...Object.keys(MIN_WAGE).map(Number).filter((y) => y <= year))] ?? 8647

/**
 * Податки з нарахованого за місяць. → { gross, pdfo, vz, withheld, net, esv, esvFromMin }
 * net — на руки; withheld — утримано (ПДФО + ВЗ, у бюджет у день виплати); esv — роботодавець платить зверху (до 20 числа наступного місяця);
 * esvFromMin — нараховано менше мінімалки, ЄСВ рахуємо з мінімальної.
 */
export function taxesFor(gross, form, year) {
  const g = Math.max(0, round2(gross))
  if (form !== 'employee' || !(g > 0)) return { gross: g, pdfo: 0, vz: 0, withheld: 0, net: g, esv: 0, esvFromMin: false }
  const pdfo = round2((g * TAX.pdfo) / 100)
  const vz = round2((g * TAX.vz) / 100)
  const min = minWage(year)
  return { gross: g, pdfo, vz, withheld: round2(pdfo + vz), net: round2(g - pdfo - vz), esv: round2((Math.max(g, min) * TAX.esv) / 100), esvFromMin: g < min }
}

const num = (v) => {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}

/** Правило в чистому вигляді або null (порожнє, нуль, дурниця). Відсоток — 0…100, сума — додатна. */
export function cleanRule(raw) {
  if (!raw || (raw.type !== 'percent' && raw.type !== 'fixed')) return null
  const value = round2(num(raw.value))
  if (!(value > 0) || (raw.type === 'percent' && value > 100)) return null
  return { type: raw.type, value }
}

const cleanMap = (raw) =>
  Object.fromEntries(
    Object.entries(raw && typeof raw === 'object' ? raw : {})
      .map(([id, rule]) => [id, cleanRule(rule)])
      .filter(([id, rule]) => id && rule)
  )

/** Схема в чистому вигляді (немає — порожня: без ставки й відсотків). */
export function cleanScheme(raw) {
  const per = RATE_PER[raw?.rate?.per] ? raw.rate.per : 'none'
  const amount = round2(num(raw?.rate?.amount))
  return {
    rate: per === 'none' || !(amount > 0) ? { per: 'none', amount: 0 } : { per, amount },
    base: BASES[raw?.base] ? raw.base : 'sale',
    all: cleanRule(raw?.all),
    groups: cleanMap(raw?.groups),
    products: cleanMap(raw?.products),
  }
}

export const schemeOf = (network, userId) => cleanScheme(network?.payroll?.[userId])
export const hasScheme = (scheme) => scheme.rate.per !== 'none' || Boolean(scheme.all) || Object.keys(scheme.groups).length > 0 || Object.keys(scheme.products).length > 0

const money = (v) => `${new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 }).format(v)} ₴`
export const ruleText = (rule) => (rule.type === 'percent' ? `${String(rule.value).replace('.', ',')}%` : `${money(rule.value)} за од.`)

/** Коротко про схему для таблиці: «15 000 ₴ / міс + 3% від продажу · 2 групи · 5 товарів». */
export function schemeText(scheme) {
  const parts = []
  if (scheme.rate.per === 'month') parts.push(`${money(scheme.rate.amount)} / міс`)
  if (scheme.rate.per === 'day') parts.push(`${money(scheme.rate.amount)} / день`)
  if (scheme.all) parts.push(`${ruleText(scheme.all)} ${scheme.base === 'margin' ? 'від націнки' : 'від продажу'}`)
  const g = Object.keys(scheme.groups).length
  const p = Object.keys(scheme.products).length
  if (g) parts.push(`груп: ${g}`)
  if (p) parts.push(`товарів: ${p}`)
  return parts.join(' + ').replace(' + груп', ' · груп').replace(' + товарів', ' · товарів') || 'Схему не задано'
}

/**
 * Правило для товару: свій у схемі → з картки товару → найближча група вгору (група, її батько…) → «усі товари». → { rule, source } або null.
 * source — { kind: 'product' | 'card' | 'group' | 'all', id, name } — звідки правило (для розшифровки).
 */
export function ruleFor(scheme, product, groupsById) {
  if (product && scheme.products[product.id]) return { rule: scheme.products[product.id], source: { kind: 'product', id: product.id, name: product.name } }
  const card = cleanRule(product?.payroll)
  if (card) return { rule: card, source: { kind: 'card', id: product.id, name: product.name } }
  const seen = new Set()
  for (let id = product?.groupId ?? null; id && !seen.has(id); id = groupsById.get(id)?.parentId ?? null) {
    seen.add(id)
    if (scheme.groups[id]) return { rule: scheme.groups[id], source: { kind: 'group', id, name: groupsById.get(id)?.name ?? 'Група' } }
  }
  return scheme.all ? { rule: scheme.all, source: { kind: 'all', id: 'all', name: 'Усі товари' } } : null
}

const dayKey = (iso) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

/**
 * Нараховане людині за період.
 * events — події мережі (lib/shifts networkEvents: чеки й повернення); range — { from, to };
 * productsById — Map товарів; groups — групи мережі (lib/discounts-core groupsOf); costOf(productId) — закупівля в ₴ (для націнки);
 * fiscalOnly — як у звітах (тестові чеки не рахуємо, коли каси робочі).
 * → { days, sales, rate, commission, total, lines: [{ key, kind, name, rule, base, qty, amount }], noCost }
 *   sales — продажі людини мінус повернення; lines — за джерелом правила (товар / група / усі товари); noCost — товари без закупівлі (націнку не пораховано).
 */
export function payrollFor({ scheme, userId, events, range, productsById, groups, costOf = () => null, fiscalOnly = true }) {
  const from = range.from.getTime()
  const to = range.to.getTime()
  const groupsById = new Map(groups.map((g) => [g.id, g]))
  const days = new Set()
  const lines = new Map()
  let sales = 0
  let noCost = 0
  for (const event of events) {
    if (event.type !== 'receipt' && event.type !== 'return') continue
    const r = event.receipt
    if (r.sellerId !== userId) continue
    const t = new Date(event.at).getTime()
    if (!(t >= from && t < to)) continue
    const production = r.mode === 'production' || r.mode === 'off'
    if (production !== fiscalOnly) continue
    const sign = event.type === 'return' ? -1 : 1
    if (sign > 0) days.add(dayKey(event.at))
    sales += sign * (r.total ?? 0)
    // сума рядка — зі знижкою позиції, частка чека після бонусів (як у звітах)
    const nets = (r.lines ?? []).map((l) => (l.price ?? 0) * (l.quantity ?? 0) - (Number(l.discount) || 0))
    const netSum = nets.reduce((a, b) => a + b, 0)
    const k = netSum > 0 ? (r.total ?? 0) / netSum : 0
    ;(r.lines ?? []).forEach((line, i) => {
      const product = productsById.get(line.productId) ?? { id: line.productId, name: line.name, groupId: null }
      const found = ruleFor(scheme, product, groupsById)
      if (!found) return
      const qty = Number(line.quantity) || 0
      const sum = nets[i] * k
      let base = sum
      let amount = 0
      if (found.rule.type === 'fixed') amount = found.rule.value * qty
      else {
        if (scheme.base === 'margin') {
          const cost = line.cost ?? costOf(line.productId)
          if (cost == null) {
            noCost += 1
            return
          }
          base = sum - cost * qty
        }
        amount = (base * found.rule.value) / 100
      }
      const key = `${found.source.kind}:${found.source.id}`
      const row = lines.get(key) ?? { key, kind: found.source.kind, name: found.source.name, rule: found.rule, base: 0, qty: 0, amount: 0 }
      row.base += sign * base
      row.qty += sign * qty
      row.amount += sign * amount
      lines.set(key, row)
    })
  }
  const rate = scheme.rate.per === 'month' ? scheme.rate.amount : scheme.rate.per === 'day' ? scheme.rate.amount * days.size : 0
  const out = [...lines.values()].map((l) => ({ ...l, base: round2(l.base), qty: Math.round(l.qty * 1000) / 1000, amount: round2(l.amount) }))
  out.sort((a, b) => b.amount - a.amount)
  const commission = round2(out.reduce((a, l) => a + l.amount, 0))
  return { days: days.size, sales: round2(sales), rate: round2(rate), commission, total: round2(rate + commission), lines: out, noCost }
}

/**
 * Премії й утримання за місяць (рішення власника 2026-11-30): network.payrollExtras[userId][місяць] = [{ id, kind, amount, note }].
 * kind 'bonus' — премія (+ до нарахованого, з неї податки); 'deduction' — утримання з виплати на руки (після податків).
 * Найманому штрафувати закон не дозволяє (ст. 147 КЗпП) — утримання лише за ст. 127 КЗпП і разом не більше 20 % (ст. 128).
 */
export const EXTRA_KINDS = { bonus: 'Премія', deduction: 'Утримання' }
export function cleanExtra(raw) {
  const amount = round2(num(raw?.amount))
  if (!EXTRA_KINDS[raw?.kind] || !(amount > 0) || amount > 10_000_000) return null
  return { id: String(raw.id || Math.random().toString(36).slice(2, 10)).slice(0, 40), kind: raw.kind, amount, note: String(raw.note ?? '').trim().slice(0, 120) }
}
export const extrasOf = (network, userId, month) => (network?.payrollExtras?.[userId]?.[month] ?? []).map(cleanExtra).filter(Boolean)
export const extrasSum = (extras, kind) => round2(extras.filter((e) => e.kind === kind).reduce((a, e) => a + e.amount, 0))

/** Місяць «2026-11» для виплати (запис витрати «Зарплата» в «Фінансах»). */
export const monthKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

/**
 * Записи виплат людині за місяць — витрати з payroll { userId, month, kind }:
 * kind 'pay' (чи немає — старі записи) — на руки, категорія «Зарплата»; 'tax' — ПДФО й ВЗ, 'esv' — ЄСВ (категорія «Податки»).
 * → { paid, tax, esv, list } — list: виплати на руки (дата, сума) для історії.
 */
export function paidFor(expenses, networkId, userId, month) {
  const out = { paid: 0, tax: 0, esv: 0, list: [] }
  for (const e of expenses) {
    if (e.networkId !== networkId || e.payroll?.userId !== userId || e.payroll?.month !== month) continue
    const amount = Number(e.amount) || 0
    const kind = e.payroll.kind ?? 'pay'
    if (kind === 'tax') out.tax += amount
    else if (kind === 'esv') out.esv += amount
    else {
      out.paid += amount
      out.list.push({ id: e.id, date: e.date, amount })
    }
  }
  out.list.sort((a, b) => String(a.date).localeCompare(String(b.date)))
  return { ...out, paid: round2(out.paid), tax: round2(out.tax), esv: round2(out.esv) }
}

/**
 * Частина податків до виплати на руки amount: пропорційно з того, що ще не сплачено; остання виплата — увесь залишок податку.
 */
export function taxForPayout(amount, taxes, paid) {
  const leftNet = round2(taxes.net - paid.paid)
  const leftTax = round2(taxes.withheld - paid.tax)
  if (!(leftTax > 0) || !(amount > 0)) return 0
  if (amount >= leftNet) return leftTax
  return Math.min(leftTax, round2((amount * taxes.withheld) / taxes.net))
}

/** Строк ЄСВ за місяць «2026-11» — 20 число наступного місяця. */
export const esvDue = (month) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 20)
}
