/**
 * Одиниці виміру товарів (без залежностей — і для каси на сервері).
 * decimals — скільки знаків після коми можна (власник 2026-12-12: «если штука только полные числа 1 2 3 если кг то допустимо
 * грамы 122»): штуки, упаковки, комплекти, пари, грами й мілілітри — лише цілі; кг, л, м — до 3 знаків (0,122 кг = 122 г);
 * м² — до 2. small — що означає останній знак (для підказки «не більше 3 знаків після коми (грами)»).
 * measured — товар на вагу чи на міру: у підсумках це одна позиція (0,75 кг сиру — 1 товар, а не «0,75»).
 */
export const UNITS = {
  pcs: { short: 'шт', label: 'Штуки (шт)', decimals: 0 },
  kg: { short: 'кг', label: 'Кілограми (кг)', decimals: 3, small: 'грами', measured: true },
  g: { short: 'г', label: 'Грами (г)', decimals: 0, measured: true },
  l: { short: 'л', label: 'Літри (л)', decimals: 3, small: 'мілілітри', measured: true },
  ml: { short: 'мл', label: 'Мілілітри (мл)', decimals: 0, measured: true },
  m: { short: 'м', label: 'Метри (м)', decimals: 3, small: 'міліметри', measured: true },
  m2: { short: 'м²', label: 'Квадратні метри (м²)', decimals: 2, measured: true },
  pack: { short: 'уп', label: 'Упаковки (уп)', decimals: 0 },
  // запчастини, посуд, взуття (власник 2026-12-09: «для любого бизнеса… запчасти, цветы»)
  set: { short: 'компл', label: 'Комплекти (компл)', decimals: 0 },
  pair: { short: 'пар', label: 'Пари (пар)', decimals: 0 },
}

/** Ключ одиниці; невідома чи порожня — штуки. */
const unitOf = (unit) => (Object.hasOwn(UNITS, unit) ? unit : 'pcs')

/** Скільки знаків після коми можна: штуки — 0, кг — 3, м² — 2. */
export const unitDecimals = (unit) => UNITS[unitOf(unit)].decimals

/** Лише цілі (штуки, упаковки, грами…). */
export const wholeUnit = (unit) => unitDecimals(unit) === 0

/** На вагу чи на міру (кг, г, л, мл, м, м²): у підсумках — одна позиція, у кошик можна й решту залишку (0,75 кг). */
export const measuredUnit = (unit) => UNITS[unitOf(unit)].measured === true

/** «шт», «кг»… (невідома — «шт»). */
export const unitShort = (unit) => UNITS[unitOf(unit)].short

/**
 * Кількість до точності одиниці: штуки — до цілого ВГОРУ (1,5 → 2; так само скрізь, де дріб потрапив у поле штук — вставили
 * з буфера, Excel), кг — до 3 знаків звичайним заокругленням (0,1225 → 0,123). Не число — 0.
 */
export function fitQty(qty, unit) {
  const n = Number(qty)
  if (!Number.isFinite(n)) return 0
  const d = unitDecimals(unit)
  // 1e-9 — похибка дробів (2,0000000001 — це 2, а не 3)
  if (d === 0) return n >= 0 ? Math.ceil(n - 1e-9) : -Math.ceil(-n - 1e-9)
  const k = 10 ** d
  return Math.round(n * k) / k
}

/** Те саме, але вниз — скільки ще вміститься (решта залишку 0,7505 кг → 0,75; 2,5 шт → 2). */
export function floorQty(qty, unit) {
  const n = Number(qty)
  if (!Number.isFinite(n) || n <= 0) return 0
  const k = 10 ** unitDecimals(unit)
  return Math.floor(n * k + 1e-6) / k
}

/** Кількість дозволена для одиниці (без зайвих знаків після коми). */
export function qtyFits(qty, unit) {
  const n = Number(qty)
  if (!Number.isFinite(n)) return false
  const scaled = n * 10 ** unitDecimals(unit)
  return Math.abs(scaled - Math.round(scaled)) < 1e-6
}

/**
 * Що не так з кількістю для одиниці — текст українською або null: «Штуки — лише цілі числа»,
 * «Не більше 3 знаків після коми (грами)». Від’ємне й нуль тут не перевіряються (це вирішує саме поле).
 */
export function qtyError(qty, unit) {
  const n = typeof qty === 'string' ? Number(qty.trim().replace(/\s/g, '').replace(',', '.')) : Number(qty)
  if ((typeof qty === 'string' && !qty.trim()) || !Number.isFinite(n)) return 'Введіть число'
  if (qtyFits(n, unit)) return null
  const u = UNITS[unitOf(unit)]
  if (u.decimals === 0) return `${u.label.replace(/\s*\(.*\)$/, '')} — лише цілі числа`
  return `Не більше ${u.decimals} знаків після коми${u.small ? ` (${u.small})` : ''}`
}

/**
 * Текст поля кількості під час вводу (поле «− N +», кількість у картці товару): штуки — лише цифри, кома й крапка не
 * вводяться; вставили дріб («1,5») — до цілого вгору («2»). Кг — цифри й одна кома, не більше 3 знаків після неї.
 */
export function qtyInput(text, unit) {
  const raw = String(text ?? '')
  const d = unitDecimals(unit)
  if (d === 0) {
    const sep = raw.search(/[.,]/)
    if (sep < 0) return raw.replace(/[^\d]/g, '')
    const n = Number(raw.replace(/[^\d.,]/g, '').replace(',', '.').replace(/[.,](?=.*[.,])/g, ''))
    // «1,» (кому щойно натиснули) — кома лишається видимою: наступна цифра («1,5») округлить угору до 2, а не дасть «15» (×10)
    const before = raw.slice(0, sep).replace(/[^\d]/g, '')
    if (!/\d/.test(raw.slice(sep + 1))) return before ? `${before},` : ''
    return Number.isFinite(n) ? String(fitQty(n, unit)) : before
  }
  const kept = raw.replace(/[^\d.,]/g, '')
  const at = kept.search(/[.,]/)
  if (at < 0) return kept
  return kept.slice(0, at + 1) + kept.slice(at + 1).replace(/[.,]/g, '').slice(0, d)
}

/** Поле кількості для телефона: штуки — цифрова клавіатура без коми, кг — з комою. */
export const qtyInputMode = (unit) => (wholeUnit(unit) ? 'numeric' : 'decimal')

/** Кількість з одиницею без зайвих нулів: «3 шт», «0,122 кг», «1,5 м». */
const QTY = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
export const qtyWithUnit = (qty, unit) => `${QTY.format(Number(qty) || 0)} ${unitShort(unit)}`
