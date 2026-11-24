/**
 * Робота без інтернету й синхронізація з сервером (SYNC.md).
 *
 * Усі модулі даних (мережі, товари, документи, зміни, покупці, кошики…) пишуть свої колекції в
 * localStorage, як і раніше. Тут ми ловимо ці записи (localStorage.setItem для ключів колекцій):
 *   різниця «було → стало» за id → дії в ЧЕРГУ (ebox.sync.outbox):
 *     put    { collection, id }            — запис змінився (дані беремо в момент відправлення —
 *                                            черга не дублює фото, кілька змін одного запису = одна);
 *     delete { collection, id }            — запис прибрали;
 *     stock  { networkId, productId, locationId, delta } — залишок товару змінився (+/−);
 *            рухи одного товару в одній точці поки не відправлені — складаються в один.
 * Є зв’язок — черга йде на сервер (POST /api/sync/push), далі «що змінилось після N»
 * (GET /api/sync) → у локальну копію (запис, змінений тут і ще не відправлений, не перезаписуємо;
 * залишок = сервер + наші ще не відправлені рухи). «Живий» канал (/api/sync/events) — сервер
 * каже «є зміни». Перший вхід акаунта на пристрої — дані, створені тут до сервера, ідуть на сервер.
 */
import { ApiError, apiFetch, apiUrl } from '@/lib/api'
import { dropAccount, getAccountToken, getAuthSnapshot, rememberUsers, subscribe as subscribeAuth } from '@/lib/auth'
import { round3 } from '@/lib/utils'
import { terminalHostId } from '@/lib/terminal'
import { cachePhotos, loadPendingPhotos, setPhotoToken, uploadPendingPhotos } from '@/lib/photos'

const COLLECTIONS = [
  { name: 'networks', key: 'ebox.mock.networks', shape: 'list' },
  { name: 'products', key: 'ebox.mock.products', shape: 'list', stock: true },
  { name: 'stockDocs', key: 'ebox.mock.stockDocs', shape: 'list' },
  { name: 'shifts', key: 'ebox.mock.shifts', shape: 'map' },
  { name: 'shiftsHistory', key: 'ebox.mock.shiftsHistory', shape: 'list' },
  { name: 'customers', key: 'ebox.mock.customers', shape: 'list' },
  { name: 'carts', key: 'ebox.mock.carts', shape: 'map' },
  { name: 'reports', key: 'ebox.mock.reports', shape: 'list' },
  { name: 'suppliers', key: 'ebox.mock.suppliers', shape: 'list' },
  // scope — окрема область на сервері (правило мережі): забрали правило — записи з пристрою геть
  { name: 'supplierMoney', key: 'ebox.mock.supplierMoney', shape: 'list', scope: 'sup' },
  { name: 'expenses', key: 'ebox.mock.expenses', shape: 'list', scope: 'fin' },
  { name: 'orders', key: 'ebox.mock.orders', shape: 'list' },
]
const BY_KEY = new Map(COLLECTIONS.map((c) => [c.key, c]))
const BY_NAME = new Map(COLLECTIONS.map((c) => [c.name, c]))

const OUTBOX_KEY = 'ebox.sync.outbox'
const DONE_KEY = 'ebox.sync.done' // виконані дії (останні 200): для вкладки «Виконані»
const DONE_LIMIT = 200
const STOCK_KEY = 'ebox.sync.stock' // залишки із сервера: { "товар|точка": кількість }
const cursorKey = (userId) => `ebox.sync.cursor.${userId}`
const scopesKey = (userId) => `ebox.sync.scopes.${userId}`
// набір колекцій: старий інтерфейс пропускав записи колекцій, яких ще не знав, а курсор ішов далі — після оновлення
// програми (інше число) один раз отримуємо все з початку. Додали колекцію — збільшити.
const SCHEMA = 2
const schemaKey = (userId) => `ebox.sync.schema.${userId}`
// черга йде на сервер шматками (рішення власника 2026-11-20): до 250 дій і до 2 МБ за раз — кожен шматок сервер
// зберігає швидко (не тримає довго спільну чергу записів), товари з’являються на сервері поступово, а обрив зв’язку
// повторює лише один шматок. Сервер приймає до 2000 дій за запит — більші партії раніше чекали наступної синхронізації.
const MAX_BATCH_BYTES = 2 * 1024 * 1024
const MAX_BATCH_OPS = 250

const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`

/* ---------- сховище без перехоплення ---------- */

const storage = typeof window !== 'undefined' ? window.localStorage : null
// справжні setItem / removeItem — запам’ятовуємо ОДИН раз: модуль може виконатися повторно
// (оновлення під час розробки) — тоді перехоплення не має обгорнутися вдруге (кожна дія двічі)
const NATIVE = typeof Storage !== 'undefined'
  ? (globalThis.__eboxStorageNative ??= { set: Storage.prototype.setItem, remove: Storage.prototype.removeItem })
  : null
const originalSetItem = NATIVE?.set ?? null
const rawGet = (key) => {
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}
const rawSet = (key, value) => originalSetItem.call(storage, key, value)
const readJson = (key, fallback) => {
  try {
    const raw = rawGet(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}
const writeJson = (key, value) => rawSet(key, JSON.stringify(value))

/** Колекція як Map id → запис. */
function toMap(collection, raw) {
  let parsed
  try {
    parsed = raw ? JSON.parse(raw) : null
  } catch {
    parsed = null
  }
  const map = new Map()
  if (collection.shape === 'list') {
    for (const item of Array.isArray(parsed) ? parsed : []) if (item?.id) map.set(String(item.id), item)
  } else if (parsed && typeof parsed === 'object') {
    for (const [id, item] of Object.entries(parsed)) map.set(id, item)
  }
  return map
}
function fromMap(collection, map) {
  return collection.shape === 'list' ? [...map.values()] : Object.fromEntries(map)
}

/** Товар без залишків (залишки — окремо, рухами). */
const withoutStock = (product) => {
  if (!product || typeof product !== 'object') return product
  const { stock: _stock, ...rest } = product
  return rest
}

/* ---------- черга ---------- */

const readOutbox = () => readJson(OUTBOX_KEY, [])
const writeOutbox = (box) => {
  writeJson(OUTBOX_KEY, box)
  emitStatus()
}

function enqueue(userId, ops) {
  if (!ops.length) return
  const box = readOutbox()
  for (const op of ops) {
    if (op.type === 'put') {
      // уже в черзі й ще не відправляється — відправимо найсвіжіші дані тим самим кроком
      if (box.some((o) => !o.sending && o.userId === userId && o.type === 'put' && o.collection === op.collection && o.id === op.id)) continue
      box.push({ opId: newId(), userId, at: new Date().toISOString(), ...op })
    } else if (op.type === 'delete') {
      // ще не відправлений запис прибрали — його «змінився» вже не потрібен
      for (let i = box.length - 1; i >= 0; i -= 1) {
        const o = box[i]
        if (!o.sending && o.type === 'put' && o.collection === op.collection && o.id === op.id) box.splice(i, 1)
      }
      box.push({ opId: newId(), userId, at: new Date().toISOString(), ...op })
    } else if (op.type === 'stock') {
      // рухи того самого товару в тій самій точці складаються (продажі одного товару — одним рухом)
      const same = box.find(
        (o) => !o.sending && o.userId === userId && o.type === 'stock' && o.productId === op.productId && o.locationId === op.locationId
      )
      if (same) {
        same.delta = round3(same.delta + op.delta)
        same.opId = newId()
        same.at = new Date().toISOString()
        if (same.delta === 0) box.splice(box.indexOf(same), 1)
      } else {
        box.push({ opId: newId(), userId, at: new Date().toISOString(), ...op })
      }
    }
  }
  writeOutbox(box)
  scheduleSync(400)
}

/** Записи з неперевіреними змінами (їх не перезаписуємо даними сервера). */
function pendingRecords() {
  const set = new Set()
  for (const o of readOutbox()) if (o.type === 'put' || o.type === 'delete') set.add(`${o.collection}|${o.id}`)
  return set
}

/** Ще не відправлені рухи залишку: { "товар|точка": сума }. */
function pendingStock() {
  const sums = {}
  for (const o of readOutbox()) {
    if (o.type !== 'stock') continue
    const key = `${o.productId}|${o.locationId}`
    sums[key] = round3((sums[key] ?? 0) + Number(o.delta))
  }
  return sums
}

/* ---------- перехоплення записів модулів ---------- */

let applyingRemote = false

/**
 * Останній записаний стан кожної колекції: { raw, map, json } (json — запис без залишків рядком). Наступний запис
 * зазвичай починається саме з нього — тоді «до» не розбираємо й не перетворюємо на рядки вдруге: на великому
 * каталозі кожен продаж чи +1 у кошику раніше двічі розбирав і двічі серіалізував усі товари.
 */
const lastWritten = new Map()
const recordJson = (collection, record) => JSON.stringify(collection.stock ? withoutStock(record) : record)

/** Що змінилось у колекції → дії в чергу (від імені активного профілю). */
function recordWrite(collection, beforeRaw, afterRaw) {
  const user = getAuthSnapshot().currentUser
  if (!user || beforeRaw === afterRaw) return
  const cached = lastWritten.get(collection.name)
  const before = cached?.raw === beforeRaw ? cached.map : toMap(collection, beforeRaw)
  const beforeJson = cached?.raw === beforeRaw ? cached.json : null
  const after = toMap(collection, afterRaw)
  const afterJson = new Map()
  const ops = []
  for (const [id, record] of after) {
    const old = before.get(id)
    const json = recordJson(collection, record)
    afterJson.set(id, json)
    const changed = !old || (beforeJson?.get(id) ?? recordJson(collection, old)) !== json
    if (collection.stock) {
      if (changed) ops.push({ type: 'put', collection: collection.name, id })
      const locations = new Set([...Object.keys(old?.stock ?? {}), ...Object.keys(record?.stock ?? {})])
      for (const locationId of locations) {
        const delta = round3(Number(record?.stock?.[locationId] ?? 0) - Number(old?.stock?.[locationId] ?? 0))
        if (delta !== 0 && record.networkId) ops.push({ type: 'stock', networkId: record.networkId, productId: id, locationId, delta })
      }
    } else if (changed) {
      ops.push({ type: 'put', collection: collection.name, id })
    }
  }
  for (const id of before.keys()) if (!after.has(id)) ops.push({ type: 'delete', collection: collection.name, id })
  lastWritten.set(collection.name, { raw: afterRaw, map: after, json: afterJson })
  enqueue(user.id, ops)
}

// перехоплення ставимо один раз; воно завжди кличе поточну версію модуля (globalThis.__eboxSyncHook)
if (originalSetItem && storage) {
  globalThis.__eboxSyncHook = {
    collectionOf: (target, key) => (target === storage && !applyingRemote ? BY_KEY.get(key) : null),
    read: rawGet,
    record: recordWrite,
  }
  if (!globalThis.__eboxStoragePatched) {
    globalThis.__eboxStoragePatched = true
    const native = globalThis.__eboxStorageNative
    Storage.prototype.setItem = function setItem(key, value) {
      const hook = globalThis.__eboxSyncHook
      const collection = hook?.collectionOf(this, key)
      if (!collection) return native.set.call(this, key, value)
      const before = hook.read(key)
      native.set.call(this, key, value)
      try {
        hook.record(collection, before, String(value))
      } catch (err) {
        console.error('sync: не вдалося записати зміну в чергу', err)
      }
    }
    Storage.prototype.removeItem = function removeItem(key) {
      const hook = globalThis.__eboxSyncHook
      const collection = hook?.collectionOf(this, key)
      const before = collection ? hook.read(key) : null
      native.remove.call(this, key)
      if (collection) {
        try {
          hook.record(collection, before, null)
        } catch (err) {
          console.error('sync: не вдалося записати зміну в чергу', err)
        }
      }
    }
  }
}

/** Записати колекцію даними сервера (без черги) і повідомити модулі (як подія storage). */
function writeRemote(collection, map) {
  const key = collection.key
  const value = JSON.stringify(fromMap(collection, map))
  if (rawGet(key) === value) return
  applyingRemote = true
  try {
    rawSet(key, value)
  } finally {
    applyingRemote = false
  }
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: storage }))
}

/* ---------- стан для кнопки ---------- */

const statusListeners = new Set()
let status = { online: typeof navigator === 'undefined' ? true : navigator.onLine, syncing: false, lastSyncAt: null, error: '' }
let statusSnapshot = null

const STATUS_EVENT = 'ebox-sync-status'
function emitStatus() {
  statusSnapshot = null
  statusListeners.forEach((l) => l())
  // і всім, хто слухає (у т. ч. інша копія модуля після оновлення під час розробки)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(STATUS_EVENT))
}
function setStatus(patch) {
  status = { ...status, ...patch }
  emitStatus()
}

let queueSnapshot = null
let queueRaw = null
/**
 * Черга активного профілю для вікна «Синхронізація»: [{ opId, type, collection, id, at, sending,
 * networkId, productId, locationId, delta }] — у порядку відправлення.
 */
export function getQueueSnapshot() {
  const user = getAuthSnapshot().currentUser
  const raw = `${user?.id}|${rawGet(OUTBOX_KEY)}`
  if (raw !== queueRaw) {
    queueRaw = raw
    queueSnapshot = user ? readOutbox().filter((o) => o.userId === user.id) : []
  }
  return queueSnapshot
}

let doneSnapshot = null
let doneRaw = null
/** Виконані дії активного профілю (нові — першими): [{ …дія, doneAt }]. */
export function getDoneSnapshot() {
  const user = getAuthSnapshot().currentUser
  const raw = `${user?.id}|${rawGet(DONE_KEY)}`
  if (raw !== doneRaw) {
    doneRaw = raw
    doneSnapshot = user ? readJson(DONE_KEY, []).filter((o) => o.userId === user.id) : []
  }
  return doneSnapshot
}

/** { online, syncing, pending, lastSyncAt, error } — для кнопки синхронізації. */
export function getSyncSnapshot() {
  if (!statusSnapshot) {
    const user = getAuthSnapshot().currentUser
    // з уже розібраної черги (getQueueSnapshot розбирає лише коли черга змінилась)
    const pending = getQueueSnapshot().length
    statusSnapshot = { ...status, pending, signedIn: Boolean(user) }
  }
  return statusSnapshot
}
export function subscribeSync(listener) {
  statusListeners.add(listener)
  const refresh = () => {
    statusSnapshot = null
    listener()
  }
  const onStorage = (event) => {
    if (event.key === OUTBOX_KEY || event.key === null) refresh()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(STATUS_EVENT, refresh)
  return () => {
    statusListeners.delete(listener)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(STATUS_EVENT, refresh)
  }
}

/* ---------- відправлення черги ---------- */

/**
 * Дані запису для відправлення (беремо зараз, найсвіжіші). null — запису вже немає.
 * maps — розібрані колекції на одну партію: колекцію розбираємо раз, а не на кожну дію (імпорт 1000 товарів — 1000 розборів).
 */
function currentData(collectionName, id, maps) {
  const collection = BY_NAME.get(collectionName)
  if (!maps.has(collectionName)) maps.set(collectionName, toMap(collection, rawGet(collection.key)))
  const record = maps.get(collectionName).get(id)
  if (!record) return null
  return collection.stock ? withoutStock(record) : record
}

async function pushFor(userId, token) {
  // за одну синхронізацію кожну дію відправляємо раз (відхилені лишаються в черзі до наступної)
  const attempted = new Set()
  for (;;) {
    const box = readOutbox()
    const mine = box.filter((o) => o.userId === userId && !attempted.has(o.opId))
    if (!mine.length) return
    // шматок: до MAX_BATCH_OPS дій і до MAX_BATCH_BYTES
    const batch = []
    let bytes = 0
    const maps = new Map()
    for (const o of mine) {
      let wire
      if (o.type === 'put') {
        const data = currentData(o.collection, o.id, maps)
        wire = data ? { opId: o.opId, type: 'put', collection: o.collection, id: o.id, data } : { opId: o.opId, type: 'delete', collection: o.collection, id: o.id }
      } else if (o.type === 'delete') {
        wire = { opId: o.opId, type: 'delete', collection: o.collection, id: o.id }
      } else {
        wire = { opId: o.opId, type: 'stock', networkId: o.networkId, productId: o.productId, locationId: o.locationId, delta: o.delta }
      }
      const size = JSON.stringify(wire).length
      if (batch.length && (bytes + size > MAX_BATCH_BYTES || batch.length >= MAX_BATCH_OPS)) break
      batch.push(wire)
      bytes += size
    }
    const ids = new Set(batch.map((w) => w.opId))
    ids.forEach((id) => attempted.add(id))
    writeOutbox(readOutbox().map((o) => (ids.has(o.opId) ? { ...o, sending: true } : o)))
    let result
    try {
      result = await apiFetch('/api/sync/push', { token, body: { ops: batch } })
    } catch (err) {
      // не дійшло — дії лишаються в черзі (повтор безпечний: сервер не задвоює)
      writeOutbox(readOutbox().map((o) => (ids.has(o.opId) ? { ...o, sending: false } : o)))
      throw err
    }
    // виконані — з черги в «Виконані»; відхилені (помилка) — ЛИШАЮТЬСЯ в черзі з текстом помилки
    const applied = new Set(result.applied)
    const errors = new Map(result.rejected.map((r) => [r.opId, r.message]))
    if (errors.size) {
      console.warn('sync: сервер не прийняв дії', result.rejected)
      setStatus({ error: result.rejected[0].message })
    }
    const current = readOutbox()
    const now = new Date().toISOString()
    const finished = current.filter((o) => applied.has(o.opId)).map(({ sending: _s, error: _e, ...o }) => ({ ...o, doneAt: now }))
    if (finished.length) writeJson(DONE_KEY, [...finished.reverse(), ...readJson(DONE_KEY, [])].slice(0, DONE_LIMIT))
    writeOutbox(
      current
        .filter((o) => !applied.has(o.opId))
        .map((o) => (ids.has(o.opId) ? { ...o, sending: false, ...(errors.has(o.opId) ? { error: errors.get(o.opId) } : {}) } : o))
    )
  }
}

/* ---------- отримання змін ---------- */

async function pullAll(token, since, scope) {
  const records = []
  const stock = []
  let users = []
  let scopes = []
  let cursor = since
  for (;;) {
    const query = `/api/sync?since=${cursor}${scope ? `&scope=${encodeURIComponent(scope)}` : ''}`
    const page = await apiFetch(query, { token })
    records.push(...page.records)
    stock.push(...page.stock)
    users = page.users
    scopes = page.scopes
    cursor = page.next
    if (!page.more) break
  }
  return { records, stock, users, scopes, next: cursor }
}

/** Зміни із сервера → у локальну копію. */
function applyRemote({ records, stock }, { removedNets = [], removedScopes = [] } = {}) {
  const pending = pendingRecords()
  const byCollection = new Map()
  for (const r of records) {
    if (!byCollection.has(r.collection)) byCollection.set(r.collection, [])
    byCollection.get(r.collection).push(r)
  }
  // залишки сервера
  const serverStock = readJson(STOCK_KEY, {})
  const touchedProducts = new Set()
  for (const s of stock) {
    serverStock[`${s.productId}|${s.locationId}`] = s.qty
    touchedProducts.add(s.productId)
  }
  if (stock.length) writeJson(STOCK_KEY, serverStock)

  for (const collection of COLLECTIONS) {
    const incoming = byCollection.get(collection.name) ?? []
    const needsStock = collection.stock && touchedProducts.size
    const lostScopes = collection.scope ? removedScopes.filter((s) => s.startsWith(`${collection.scope}:`)) : []
    if (!incoming.length && !needsStock && !removedNets.length && !lostScopes.length) continue
    const map = toMap(collection, rawGet(collection.key))
    for (const r of incoming) {
      if (pending.has(`${collection.name}|${r.id}`)) continue // наша зміна ще в дорозі — вона й лишиться
      if (r.deleted) map.delete(r.id)
      else {
        map.set(r.id, collection.stock ? { ...r.data, stock: map.get(r.id)?.stock ?? {} } : r.data)
        if (collection.stock) touchedProducts.add(r.id)
      }
    }
    // людину прибрали з мережі — її дані з пристрою геть (крім ще не відправлених змін)
    if (removedNets.length) {
      for (const [id, record] of map) {
        const net = collection.name === 'networks' ? id : record?.networkId
        if (net && removedNets.includes(net) && !pending.has(`${collection.name}|${id}`)) map.delete(id)
      }
    }
    // забрали правило мережі («Постачальники», «Фінанси») — ці записи з пристрою геть
    for (const scope of lostScopes) {
      const net = scope.slice(collection.scope.length + 1)
      for (const [id, record] of map) if (record?.networkId === net) map.delete(id)
    }
    if (collection.stock) {
      const pend = pendingStock()
      for (const id of touchedProducts) {
        const product = map.get(id)
        if (!product) continue
        const qty = {}
        for (const [key, value] of Object.entries(serverStock)) {
          const [productId, locationId] = key.split('|')
          if (productId === id) qty[locationId] = Number(value)
        }
        for (const [key, value] of Object.entries(pend)) {
          const [productId, locationId] = key.split('|')
          if (productId === id) qty[locationId] = round3((qty[locationId] ?? 0) + value)
        }
        map.set(id, { ...product, stock: qty })
      }
    }
    writeRemote(collection, map)
  }
}

/**
 * Записи, які щойно повернув сервер (каса на сервері: зміни й чеки) → у локальну копію одразу,
 * без черги (їх пише лише сервер). records — [{ collection, id, data, deleted, seq }].
 */
export function applyServerRecords(records) {
  if (!Array.isArray(records) || !records.length) return
  applyRemote({ records, stock: [] })
}

/**
 * Перший вхід акаунта на цьому пристрої: дані, створені тут до сервера (мережі, де людина власник,
 * і все, що в них), яких на сервері ще немає, — у чергу. Залишки нових товарів — рухами від нуля.
 */
function uploadLocal(userId, serverIds) {
  const networks = toMap(BY_NAME.get('networks'), rawGet(BY_NAME.get('networks').key))
  const own = new Set()
  const ops = []
  for (const [id, n] of networks) {
    const access = n?.ownerId === userId || (n?.memberIds ?? []).includes(userId)
    if (!access) continue
    own.add(id)
    if (n.ownerId === userId && !serverIds.has(`networks|${id}`)) ops.push({ type: 'put', collection: 'networks', id })
  }
  for (const collection of COLLECTIONS) {
    if (collection.name === 'networks') continue
    for (const [id, record] of toMap(collection, rawGet(collection.key))) {
      if (serverIds.has(`${collection.name}|${id}`)) continue
      const mine =
        collection.name === 'carts' ? id.startsWith(`${userId}:`) : own.has(record?.networkId)
      if (!mine) continue
      ops.push({ type: 'put', collection: collection.name, id })
      if (collection.stock) {
        for (const [locationId, qty] of Object.entries(record?.stock ?? {})) {
          if (Number(qty)) ops.push({ type: 'stock', networkId: record.networkId, productId: id, locationId, delta: round3(qty) })
        }
      }
    }
  }
  enqueue(userId, ops)
  return ops.length
}

async function pullFor(userId, token) {
  const cursor = readJson(cursorKey(userId), null)
  const first = cursor === null
  const full = !first && readJson(schemaKey(userId), 1) !== SCHEMA
  const result = await pullAll(token, first || full ? 0 : cursor)
  rememberUsers(result.users)
  const known = readJson(scopesKey(userId), null) ?? result.scopes
  const removedNets = known.filter((s) => s.startsWith('net:') && !result.scopes.includes(s)).map((s) => s.slice(4))
  const removedScopes = known.filter((s) => !result.scopes.includes(s))
  const addedScopes = first || full ? [] : result.scopes.filter((s) => !known.includes(s))

  if (first) {
    // спершу наше (дані, створені тут до сервера) — у чергу, потім дані сервера в копію
    const serverIds = new Set(result.records.map((r) => `${r.collection}|${r.id}`))
    uploadLocal(userId, serverIds)
  }
  applyRemote(result, { removedNets, removedScopes })
  // людину додали в мережу — уся мережа з самого початку
  for (const scope of addedScopes) {
    applyRemote(await pullAll(token, 0, scope))
  }
  writeJson(cursorKey(userId), result.next)
  writeJson(scopesKey(userId), result.scopes)
  if (first || full) writeJson(schemaKey(userId), SCHEMA)
}

/* ---------- цикл синхронізації ---------- */

let running = null
let again = false

/** Синхронізувати зараз: відправити чергу всіх профілів пристрою й отримати зміни активного. */
export function syncNow() {
  if (running) {
    again = true
    return running
  }
  const run = async () => {
    const { accounts, currentUser } = getAuthSnapshot()
    if (!currentUser) return
    setStatus({ syncing: true })
    try {
      // спершу записи — товар на сервері одразу (рішення власника 2026-11-20); фото (lib/photos.js) — одразу після,
      // паралельно й у фоні: після завантаження тисяч фото з Excel зміни товарів не чекають, поки підуть усі фото
      for (const account of accounts) {
        const token = getAccountToken(account.id)
        if (!token) continue
        try {
          try {
            await pushFor(account.id, token)
          } catch (err) {
            // працівник поза робочим часом / призупинений — лише перегляд: його дії чекають у черзі, а дані — читаємо
            if (err?.code !== 'OUT_OF_HOURS' && err?.code !== 'STAFF_PAUSED') throw err
          }
          if (account.id === currentUser.id) await pullFor(account.id, token)
        } catch (err) {
          // сеанс завершили з іншого пристрою — профіль прибираємо
          if (err instanceof ApiError && err.status === 401) {
            dropAccount(account.id)
            continue
          }
          throw err
        }
      }
      uploadPendingPhotos().catch(() => {})
      setStatus({ online: true, lastSyncAt: new Date().toISOString(), error: status.error && readOutbox().length ? status.error : '' })
      // офлайн: усі фото всіх товарів усіх мереж — на пристрій (у фоні, не затримує синхронізацію)
      cachePhotos(readJson('ebox.mock.products', []).flatMap((p) => p?.photos ?? [])).catch(() => {})
    } catch (err) {
      if (err instanceof ApiError && err.offline) setStatus({ online: false })
      else {
        console.error('sync', err)
        setStatus({ error: err?.message || 'Не вдалося синхронізувати' })
      }
    } finally {
      setStatus({ syncing: false })
    }
  }
  const locked = typeof navigator !== 'undefined' && navigator.locks ? () => navigator.locks.request('ebox-sync', run) : run
  running = locked().finally(() => {
    running = null
    if (again) {
      again = false
      scheduleSync(200)
    }
  })
  return running
}

let timer = null
function scheduleSync(ms) {
  clearTimeout(timer)
  timer = setTimeout(() => syncNow(), ms)
}

/* ---------- «живий» канал ---------- */

let events = null
let eventsUser = null
let lastEventAt = 0
const EVENTS_SILENT_MS = 70 * 1000 // сервер пінгує кожні 25 с; тиша довше — канал «завис» (проксі), перепідключаємось

/**
 * «Живий» канал: токен входу в адресі НЕ передаємо (адреси осідають у журналах і історії) — спершу одноразовий квиток
 * на хвилину (POST /api/sync/events-ticket з токеном у заголовку), з ним — EventSource. Квиток одноразовий, тож після
 * обриву EventSource сам не перепідключиться: закриваємо й за 5 с беремо новий квиток.
 */
let eventsGen = 0
let eventsRetry = null
function connectEvents({ force = false } = {}) {
  const user = getAuthSnapshot().currentUser
  if (!force && eventsUser === user?.id && events) return
  events?.close()
  events = null
  clearTimeout(eventsRetry)
  eventsUser = user?.id ?? null
  const gen = ++eventsGen
  const token = user && getAccountToken(user.id)
  if (!token || typeof EventSource === 'undefined') return
  const retry = (ms) => {
    clearTimeout(eventsRetry)
    eventsRetry = setTimeout(() => gen === eventsGen && connectEvents({ force: true }), ms)
  }
  apiFetch('/api/sync/events-ticket', { token, method: 'POST', body: {} }).then(
    ({ ticket }) => {
      if (gen !== eventsGen) return
      // програма для Windows каже, що вміє з’єднатися з терміналом (оплата з телефона, lib/terminal-host.js)
      const host = terminalHostId()
      const source = new EventSource(apiUrl(`/api/sync/events?ticket=${encodeURIComponent(ticket)}${host ? `&host=${encodeURIComponent(host)}` : ''}`))
      events = source
      lastEventAt = Date.now()
      const alive = () => {
        lastEventAt = Date.now()
      }
      source.addEventListener('open', () => {
        alive()
        setStatus({ online: true })
        scheduleSync(100) // поки каналу не було, могли бути зміни
      })
      source.addEventListener('hello', alive)
      source.addEventListener('ping', alive)
      source.addEventListener('terminal', (event) => {
        alive()
        try {
          window.dispatchEvent(new CustomEvent('ebox-terminal', { detail: JSON.parse(event.data) }))
        } catch {
          // зіпсоване повідомлення — пропускаємо
        }
      })
      source.addEventListener('changed', () => {
        alive()
        scheduleSync(150)
      })
      source.addEventListener('error', () => {
        if (!navigator.onLine) setStatus({ online: false })
        if (gen !== eventsGen) return
        source.close()
        if (events === source) events = null
        retry(5000)
      })
    },
    () => retry(15000) // немає зв’язку чи вхід недійсний — спробуємо пізніше
  )
}

let started = false
/** Запустити синхронізацію (main.jsx): одразу, кожні 30 с, з’явився інтернет, змінився профіль. */
export function startSync() {
  if (started || typeof window === 'undefined') return
  started = true
  // фото відправляються входом активного профілю (фото однакові для всіх профілів)
  setPhotoToken(() => {
    const user = getAuthSnapshot().currentUser
    return user ? getAccountToken(user.id) : null
  })
  loadPendingPhotos()
  syncNow()
  connectEvents()
  // запасний опит (якщо «живий» канал недоступний) і перевірка, що канал не завис
  setInterval(() => syncNow(), 30 * 1000)
  setInterval(() => {
    if (events && Date.now() - lastEventAt > EVENTS_SILENT_MS) connectEvents({ force: true })
  }, 15 * 1000)
  // повернулися до вікна / програми — одразу свіжі дані
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      connectEvents()
      syncNow()
    }
  })
  window.addEventListener('focus', () => scheduleSync(100))
  window.addEventListener('online', () => {
    setStatus({ online: true })
    connectEvents()
    syncNow()
  })
  window.addEventListener('offline', () => setStatus({ online: false }))
  subscribeAuth(() => {
    emitStatus()
    connectEvents()
    scheduleSync(100)
  })
}
