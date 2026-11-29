/**
 * «Унікальні номери» (рішення власника 2026-11-28, макет V3aS9ubiFDgZvvLNHAUFb9): товар, де кожен екземпляр окремий —
 * номер рами й двигуна мотоцикла, IMEI телефона. Чисті функції без '@/…' — їх бере й сервер (server/sync.js, server/cash.js).
 *
 * product.serial    = { fields: ['Номер рами', 'Номер двигуна'] } — назви номерів (скільки завгодно, свої); у товару з варіантами — однакові
 *                     в усіх варіантах групи; null / немає — звичайний товар.
 * product.instances = [{ id, values: ['LFB0123', 'EN77801'], status: 'stock' | 'sold', locationId, createdAt,
 *                       soldAt?, receiptId?, receiptNumber?, soldStoreId?, customerName? }] — values у порядку fields.
 * product.instancesRemoved = [id] — екземпляри, які прибрали навмисно (помилка вводу): сервер їх не повертає з
 *                     застарілого запису іншого пристрою. Проданий екземпляр не прибирається й не перейменовується.
 *
 * Залишок товару (server/stock.js) = скільки екземплярів «у залишку» в точці: чек продає / повертає екземпляр (server/cash.js),
 * прихід створює (server/sync.js), вікно товару додає й прибирає разом з інвентаризацією (lib/stock-docs correctStock).
 * Номер (значення поля з такою назвою) не повторюється НІДЕ в мережі — і серед проданих.
 */

// назв номерів — скільки треба власнику (рішення 2026-11-29); межа лише від зламаних даних
export const MAX_SERIAL_FIELDS = 50
export const MAX_INSTANCES = 5000
const MAX_VALUE = 60

const clean = (text, max) => String(text ?? '').trim().replace(/\s+/g, ' ').slice(0, max)
const lower = (text) => String(text ?? '').trim().toLocaleLowerCase('uk')

/** Назви номерів: без порожніх і повторів; нічого — null. */
export function normalizeSerial(serial) {
  if (!serial || typeof serial !== 'object') return null
  const seen = new Set()
  const fields = []
  for (const f of Array.isArray(serial.fields) ? serial.fields : []) {
    const name = clean(f, 60)
    if (!name || seen.has(lower(name))) continue
    seen.add(lower(name))
    fields.push(name)
    if (fields.length >= MAX_SERIAL_FIELDS) break
  }
  return fields.length ? { fields } : null
}

/** Назви номерів товару ([] — звичайний товар). */
export const serialFields = (product) => (Array.isArray(product?.serial?.fields) ? product.serial.fields : [])
export const isSerial = (product) => serialFields(product).length > 0

/** Екземпляр як зберігаємо: values — рівно count значень (рядки до 60 символів). */
export function normalizeInstance(item, count) {
  if (!item || typeof item !== 'object' || !item.id) return null
  const values = Array.from({ length: count }, (_, i) => clean(Array.isArray(item.values) ? item.values[i] : '', MAX_VALUE))
  const sold = item.status === 'sold'
  const out = { id: String(item.id).slice(0, 80), values, status: sold ? 'sold' : 'stock', locationId: String(item.locationId ?? ''), createdAt: item.createdAt ?? null }
  if (sold) {
    for (const key of ['soldAt', 'receiptId', 'receiptNumber', 'soldStoreId', 'customerName']) if (item[key] != null && item[key] !== '') out[key] = item[key]
  }
  if (item.returnedAt) out.returnedAt = item.returnedAt
  return out
}

export function normalizeInstances(list, count) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    const x = normalizeInstance(item, count)
    if (!x || seen.has(x.id)) continue
    seen.add(x.id)
    out.push(x)
    if (out.length >= MAX_INSTANCES) break
  }
  return out
}

/** Екземпляри товару (завжди масив). */
export const instancesOf = (product) => (Array.isArray(product?.instances) ? product.instances : [])
/** У залишку в точці. */
export const instancesAt = (product, locationId) => instancesOf(product).filter((x) => x.status === 'stock' && x.locationId === locationId)

/** «Номер рами: LFB0123 · Номер двигуна: EN77801» (порожні номери — пропускаємо). */
export function instanceText(fields, item, sep = ' · ') {
  return fields
    .map((name, i) => [name, item?.values?.[i]])
    .filter(([, v]) => v)
    .map(([name, v]) => `${name}: ${v}`)
    .join(sep)
}

/** Номери екземпляра для рядка чека: [{ name, value }]. */
export const instanceSerials = (fields, item) => fields.map((name, i) => ({ name, value: String(item?.values?.[i] ?? '') })).filter((s) => s.value)

const key = (field, value) => `${lower(field)}\u0000${lower(value)}`

/**
 * Покажчик номерів мережі: Map("поле\0номер" → { product, item, field, value }). except — id екземплярів, яких не рахуємо
 * (ті, що зараз редагують у вікні товару).
 */
export function instanceIndex(products, networkId, except = new Set()) {
  const map = new Map()
  for (const p of products) {
    if (networkId && p.networkId !== networkId) continue
    const fields = serialFields(p)
    if (!fields.length) continue
    for (const item of instancesOf(p)) {
      if (except.has(item.id)) continue
      fields.forEach((field, i) => {
        const value = item.values?.[i]
        if (value && !map.has(key(field, value))) map.set(key(field, value), { product: p, item, field, value })
      })
    }
  }
  return map
}

export const findInIndex = (index, field, value) => (value ? index.get(key(field, value)) : undefined)

/** Дата для людей: «12.11.26». */
export const shortDate = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getFullYear()).slice(2)}`
}

/** Де вже є такий номер — словами: «продано 12.11.26, чек № 42» / «у залишку · Магазин» / «товар «…»». */
export function takenWhere(hit, placeName = () => '') {
  if (!hit) return ''
  const { item, product } = hit
  if (item.status === 'sold') {
    const date = item.soldAt ? shortDate(item.soldAt) : ''
    return [`продано${date ? ` ${date}` : ''}`, item.receiptNumber != null ? `чек № ${item.receiptNumber}` : ''].filter(Boolean).join(', ')
  }
  const place = placeName(item.locationId)
  return [`у залишку${place ? ` · ${place}` : ''}`, product?.name ? `«${product.name}»` : ''].filter(Boolean).join(', ')
}

/** Повідомлення про зайнятий номер: «Номер рами LFB0124 уже є в мережі (продано 12.11.26, чек № 42)». */
export const takenMessage = (field, value, hit, placeName) => `${field} ${value} уже є в мережі (${takenWhere(hit, placeName)})`

/**
 * Перевірка номерів набору екземплярів (одного товару або всієї групи варіантів): кожне заповнене значення — не повторюється
 * ні серед них самих, ні в index (решта мережі). entries — [{ item, fields }]. → [{ id, field, index, value, message }]
 */
export function instanceConflicts(entries, index, placeName) {
  const out = []
  const own = new Map()
  for (const { item, fields } of entries) {
    fields.forEach((field, i) => {
      const value = clean(item.values?.[i], MAX_VALUE)
      if (!value) return
      const k = key(field, value)
      const hit = findInIndex(index, field, value)
      if (hit) out.push({ id: item.id, field, index: i, value, message: takenMessage(field, value, hit, placeName) })
      else if (own.has(k)) out.push({ id: item.id, field, index: i, value, message: `${field} ${value} повторюється в цьому товарі` })
      else own.set(k, item.id)
    })
  }
  return out
}

/** Екземпляр за точним номером будь-якого поля серед товарів (каса: скан номера рами). → { product, item } | null */
export function findInstanceByValue(products, value, { locationId = null, inStock = false } = {}) {
  const wanted = lower(value)
  if (!wanted) return null
  for (const p of products) {
    if (!isSerial(p)) continue
    for (const item of instancesOf(p)) {
      if (inStock && item.status !== 'stock') continue
      if (locationId && item.locationId !== locationId) continue
      if ((item.values ?? []).some((v) => v && lower(v) === wanted)) return { product: p, item }
    }
  }
  return null
}

/**
 * Злиття екземплярів на сервері: запис із пристрою (можливо, застарілий) → що зберегти.
 *   • проданий екземпляр — як на сервері (не прибирається, не перейменовується, стан не змінюється);
 *   • у залишку — номери з пристрою (перейменували), стан і точка — як на сервері; прибирається лише явно (instancesRemoved);
 *   • новий (сервер його не знає) — «у залишку» в точці з пристрою; прибраний раніше не повертається;
 *   • немає в записі з пристрою — лишається (застарілий запис не стирає створене іншим пристроєм чи приходом).
 * Назви номерів: є екземпляри — товар лишається з номерами (вимкнути — лише без екземплярів).
 * → { data, changed: [екземпляри, у яких нові чи змінені номери] }
 */
export function mergeInstances(old, data) {
  const oldSerial = normalizeSerial(old?.serial)
  let serial = data.serial === undefined ? oldSerial : normalizeSerial(data.serial)
  const oldItems = instancesOf(old)
  if (!serial && oldItems.length) serial = oldSerial
  const count = serial?.fields.length ?? 0
  const removed = new Set([...(Array.isArray(old?.instancesRemoved) ? old.instancesRemoved : []), ...(Array.isArray(data.instancesRemoved) ? data.instancesRemoved : [])].map(String))
  const incoming = new Map(normalizeInstances(data.instances, count).map((x) => [x.id, x]))
  const out = []
  const changed = []
  const known = new Set()
  for (const raw of oldItems) {
    const item = normalizeInstance(raw, count)
    if (!item) continue
    known.add(item.id)
    if (item.status === 'sold') {
      removed.delete(item.id)
      out.push(item)
      continue
    }
    if (removed.has(item.id)) continue
    const fresh = incoming.get(item.id)
    if (fresh && fresh.values.join('\u0000') !== item.values.join('\u0000')) {
      const next = { ...item, values: fresh.values }
      out.push(next)
      changed.push(next)
    } else out.push(item)
  }
  for (const item of incoming.values()) {
    if (known.has(item.id) || removed.has(item.id)) continue
    const next = { id: item.id, values: item.values, status: 'stock', locationId: item.locationId, createdAt: item.createdAt ?? new Date().toISOString() }
    out.push(next)
    changed.push(next)
  }
  const next = { ...data }
  delete next.instances
  delete next.instancesRemoved
  delete next.serial
  if (serial) next.serial = serial
  if (out.length || data.instances !== undefined || old?.instances !== undefined) next.instances = out
  const gone = [...removed].filter((id) => !out.some((x) => x.id === id))
  if (gone.length) next.instancesRemoved = gone
  return { data: next, changed }
}
