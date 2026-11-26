/**
 * API для сайту (рішення власника 2026-11-26): інтернет-магазин бере з EBox товари мережі — групи, ціни, характеристики,
 * варіанти, фото й залишки — за КЛЮЧЕМ. Ключ — лише на всю мережу (на окремий магазин мережі ключа немає); коли в мережі
 * одна точка, це і є ключ цього магазину чи складу. Чиста логіка без залежностей — і для програми, і для сервера
 * (server/shop-api.js). Налаштування — network.api, сторінка «Сайт і API» (ліва панель, «Продаж»).
 *
 * network.api = {
 *   enabled     — API працює (ключі без нього відповідають 403),
 *   stock       — 'exact' (точна кількість) | 'status' (лише «є / закінчується / немає»),
 *   places      — 'all' (усі магазини й склади, нові — теж) | [id точок], з яких рахувати залишок,
 *   onlyInStock — віддавати лише те, що є в наявності,
 *   orders      — приймати замовлення з сайту (POST /api/v1/orders; сторінка «Замовлення»),
 *   orderStore  — хто виконує: 'auto' (магазин, де можна зібрати найбільше) | id магазину,
 * }
 */

export const STOCK_MODES = {
  exact: { label: 'Точна кількість', text: 'Сайт бачить, скільки саме є: «7 шт».' },
  status: { label: 'Є / закінчується / немає', text: 'Сайт бачить лише стан: «Є в наявності», «Закінчується», «Немає в наявності».' },
}

/** Стан наявності в API. */
export const STOCK_STATUS = { in: 'in_stock', low: 'low_stock', out: 'out_of_stock' }

export const MAX_API_KEYS = 10

/** Магазини й склади мережі (без архівних). */
export const apiPlacesOf = (network) => [
  ...(network?.stores ?? []).map((p) => ({ ...p, kind: 'store' })),
  ...(network?.warehouses ?? []).map((p) => ({ ...p, kind: 'warehouse' })),
]

/** Налаштування API мережі з усіма значеннями за замовчуванням. */
export function apiOf(network) {
  const raw = network?.api && typeof network.api === 'object' ? network.api : {}
  const ids = new Set(apiPlacesOf(network).map((p) => p.id))
  const chosen = Array.isArray(raw.places) ? raw.places.filter((id) => ids.has(id)) : null
  return {
    enabled: Boolean(raw.enabled),
    stock: STOCK_MODES[raw.stock] ? raw.stock : 'status',
    // вибрані точки, яких уже немає, — не рахуємо; не лишилось жодної — усі
    places: chosen && chosen.length ? chosen : 'all',
    onlyInStock: Boolean(raw.onlyInStock),
    // підключено ключ Нової пошти (ставить сервер, server/novaposhta.js): сайт тоді пропонує доставку, інакше — лише самовивіз
    novaposhta: Boolean(raw.novaposhta),
    // ТТН Нової пошти (server/novaposhta.js): автоматично, коли замовлення прийняли
    np: npOf(raw.np),
    orders: Boolean(raw.orders),
    // магазину, якого вже немає, — «Автоматично»
    orderStore: (network?.stores ?? []).some((s) => s.id === raw.orderStore) ? raw.orderStore : 'auto',
  }
}

/**
 * Накладні Нової пошти (рішення власника 2026-11-26): network.api.np = {
 *   autoTtn — створювати ТТН самому, коли замовлення з доставкою Новою поштою прийняли (скасували — ТТН видаляється),
 *   payment — 'card' (грошовий переказ на картку з кабінету Нової пошти; на розрахунковий рахунок так не можна) |
 *             'control' («Контроль оплати» на розрахунковий рахунок; потрібен договір з Новою поштою),
 *   senderCityRef / senderCityName, senderPointRef / senderPointName — звідки відправляєте (відділення, куди приносите посилку),
 *   weight (кг), description — опис вантажу, width / length / height (см) — розміри посилки за замовчуванням }
 * Оголошена вартість (страховка) — сума замовлення, післяплата — до сплати (мінус бонуси); доставку платить отримувач.
 */
export const NP_PAYMENTS = {
  card: { label: 'Переказ на картку', text: 'Гроші за товар Нова пошта переказує на картку, вказану в її кабінеті («Фінанси» → «Картка для переказів»). На розрахунковий рахунок так не працює. Комісію за переказ платить покупець.' },
  control: { label: 'Контроль оплати', text: 'Гроші надходять на розрахунковий рахунок ФОП чи фірми. Потрібен договір з Новою поштою на «Контроль оплати».' },
}
const num = (v, def, min, max) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 1000) / 1000 : def
}
const ref = (v) => (/^[0-9a-f-]{36}$/i.test(String(v ?? '')) ? String(v) : '')
export function npOf(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {}
  return {
    autoTtn: Boolean(r.autoTtn),
    payment: NP_PAYMENTS[r.payment] ? r.payment : 'card',
    senderCityRef: ref(r.senderCityRef),
    senderCityName: String(r.senderCityName ?? '').slice(0, 120),
    senderPointRef: ref(r.senderPointRef),
    senderPointName: String(r.senderPointName ?? '').slice(0, 200),
    weight: num(r.weight, 1, 0.1, 1000),
    description: String(r.description ?? '').trim().slice(0, 100) || 'Товари',
    width: num(r.width, 20, 1, 300),
    length: num(r.length, 30, 1, 300),
    height: num(r.height, 10, 1, 300),
  }
}
/** Чого бракує для ТТН у налаштуваннях: '' — усе є. */
export const npMissing = (np) => (!np.senderCityRef || !np.senderPointRef ? 'Виберіть місто й відділення, звідки відправляєте' : '')

/** Id точок, з яких рахуємо залишок для сайту. */
export function apiPlaceIds(network, api = apiOf(network)) {
  const all = apiPlacesOf(network).map((p) => p.id)
  return api.places === 'all' ? all : all.filter((id) => api.places.includes(id))
}

/**
 * Стан наявності. «Закінчується» — ЛИШЕ за «Мінімальним залишком» товару (рішення власника 2026-11-26), як у програмі:
 * залишок менший за мінімальний (lib/products minStockAt). Мінімальний не задано (0) — лише «є» чи «немає».
 */
export function stockStatus(qty, min) {
  if (!(qty > 0)) return STOCK_STATUS.out
  return min > 0 && qty < min ? STOCK_STATUS.low : STOCK_STATUS.in
}

/** «Мінімальний залишок» товару в точці (0 — не задано). */
export const minStockOf = (product, placeId) => {
  const n = Number(product?.minStock?.[placeId] ?? 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Відбиток того, що в мережі впливає на відповідь API (налаштування, точки, групи, валюти, заокруглення). */
export function apiFingerprint(network) {
  const api = apiOf(network)
  // замовлення (orders, orderStore) каталогу не змінюють — без resync
  const { orders: _o, orderStore: _s, np: _np, ...catalogApi } = api
  const text = JSON.stringify([
    catalogApi,
    apiPlacesOf(network).map((p) => [p.id, p.name, p.address ?? '', p.kind]),
    (network?.productGroups ?? []).map((g) => [g?.id, g?.name, g?.parentId ?? null]),
    network?.currencies ?? [],
    network?.rounding ?? null,
    network?.name ?? '',
  ])
  // FNV-1a — короткий відбиток для курсора (не секрет і не захист)
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** Курсор змін: «<seq>.<відбиток>». */
export const makeCursor = (seq, fingerprint) => `${seq}.${fingerprint}`
export function parseCursor(value) {
  const m = /^(\d{1,18})\.([0-9a-z]{1,13})$/.exec(String(value ?? '').trim())
  return m ? { seq: Number(m[1]), fingerprint: m[2] } : null
}
