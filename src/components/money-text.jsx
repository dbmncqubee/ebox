import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { roundPrice } from '@/lib/rounding'
import { cn, round2 } from '@/lib/utils'

/*
 * Сума у валюті товару і поруч — у гривнях за курсом мережі (як ціни на сторінці «Товари»).
 * Гривня — лише одна сума; іноземна валюта — «12,13 $» і «≈ 503,40 ₴».
 * Курсу немає — «курс оновлюється…» / «курс недоступний».
 */

/** Сума в гривнях за курсом мережі (null — курсу немає). */
export function uahOf(value, code, currencies, rates, rounding = null) {
  if (value == null || value === '') return null
  if (!code || code === BASE_CURRENCY) return roundPrice(Number(value), rounding)
  return roundPrice(toUah(value, resolveRate(currencies, code, rates)), rounding)
}

const noRate = (rates) => (rates?.loading ? 'курс оновлюється…' : 'курс недоступний')
const signOf = (value) => (value > 0.004 ? '+' : value < -0.004 ? '−' : '')

/**
 * Одна сума: value у валюті code. sign — показувати «+» / «−» (переоцінка); align — 'end' | 'start'.
 * rounding — заокруглення мережі (лише для цін продажу).
 */
export function MoneyText({ value, code = BASE_CURRENCY, currencies = [], rates, rounding = null, sign = false, strong = false, align = 'end', className }) {
  if (value == null || value === '') return <span className={cn('text-muted-foreground', className)}>—</span>
  const number = Number(value)
  const mark = sign ? signOf(number) : ''
  const abs = sign ? Math.abs(number) : number
  const isBase = !code || code === BASE_CURRENCY
  const own = `${mark}${isBase ? formatUah(roundPrice(abs, rounding)) : formatAmount(abs, code, kindOf(currencies, code))}`
  if (isBase) return <span className={cn('tabular-nums', strong && 'font-medium', className)}>{own}</span>
  const uah = uahOf(abs, code, currencies, rates, rounding)
  const uahText = uah == null ? noRate(rates) : `${mark}${formatUah(uah)}`
  const items = align === 'start' ? 'items-start text-left' : 'items-end text-right'
  return (
    <span className={cn('flex flex-col gap-1 tabular-nums', items, className)}>
      <span className={cn(strong && 'font-medium')}>{own}</span>
      <span className="text-xs text-muted-foreground">{uah == null ? uahText : `≈ ${uahText}`}</span>
    </span>
  )
}

/**
 * Переоцінка в гривнях: Σ (нова − стара ціна в гривнях, кожна за курсом і заокругленням мережі) × залишок —
 * так само, як під полями рядка, щоб підсумок сходився з рядками. null — курсу немає.
 */
export function repriceUah(lines, currencies = [], rates, rounding = null) {
  let total = 0
  for (const l of lines) {
    if (l.salePrice == null || l.oldPrice == null) continue
    const code = l.saleCurrency || BASE_CURRENCY
    const next = uahOf(l.salePrice, code, currencies, rates, rounding)
    const prev = uahOf(l.oldPrice, code, currencies, rates, rounding)
    if (next == null || prev == null) return null
    total = round2(total + (next - prev) * (l.quantity || 0))
  }
  return total
}

/** Суми за валютами: [{ amount, currency }] → Map(код → сума). */
export function totalsByCurrency(items) {
  const totals = new Map()
  for (const { amount, currency } of items) {
    if (amount == null || !Number.isFinite(amount)) continue
    const code = currency || BASE_CURRENCY
    totals.set(code, round2((totals.get(code) ?? 0) + amount))
  }
  return totals
}

/**
 * Підсумок документа: суми за валютами + разом у гривнях.
 * Одна валюта — вона головна, під нею «≈ … ₴»; кілька валют — головна гривня, під нею «12,00 $ + 5,00 €».
 * → { main, sub, uah, own, uahText, foreign } — для підсумку внизу панелі й у списку документів.
 */
export function totalParts(totals, currencies = [], rates, { sign = false, uah: uahGiven } = {}) {
  const entries = [...totals]
  if (entries.length === 0) return { main: formatUah(0), sub: null, uah: 0, own: formatUah(0), uahText: null, foreign: false }
  const fmt = (value, code) => {
    const abs = sign ? Math.abs(value) : value
    return code === BASE_CURRENCY ? formatUah(abs) : formatAmount(abs, code, kindOf(currencies, code))
  }
  const mark = (value) => (sign ? signOf(value) : '')
  let uah = 0
  for (const [code, value] of uahGiven !== undefined ? [] : entries) {
    const part = code === BASE_CURRENCY ? value : toUah(value, resolveRate(currencies, code, rates))
    if (part == null) {
      uah = null
      break
    }
    uah = round2(uah + part)
  }
  if (uahGiven !== undefined) uah = uahGiven
  const foreign = entries.some(([code]) => code !== BASE_CURRENCY)
  // кілька валют — нульові суми не показуємо («+ 0,00 ₴» лише заважає)
  const shown = entries.length > 1 ? entries.filter(([, value]) => Math.abs(value) > 0.004) : entries
  const own = (shown.length ? shown : entries).map(([code, value]) => `${mark(value)}${fmt(value, code)}`).join(' + ')
  if (!foreign) return { main: own, sub: null, uah, own, uahText: null, foreign }
  const uahText = uah == null ? noRate(rates) : `${mark(uah)}${formatUah(sign ? Math.abs(uah) : uah)}`
  const base = { uah, own, uahText, foreign }
  if (entries.length === 1) return { ...base, main: own, sub: uah == null ? uahText : `≈ ${uahText}` }
  return { ...base, main: uah == null ? own : uahText, sub: uah == null ? uahText : own }
}
