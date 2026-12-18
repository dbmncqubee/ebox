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
 *
 * ПРАВА (server/access.js, рішення власника 2026-11-25): сервер віддає лише те, що людині дозволено бачити, і приймає лише
 * дозволені зміни. Змінилися права (access — відбиток видимого на мережу) — мережу отримуємо заново, а зайве з пристрою
 * прибираємо. Сховище спільне для всіх профілів пристрою, тому дані мережі, яку бачить ще один профіль, не прибираємо
 * (екрани показують кожному лише дозволене), а приховане в записі (partial) лишаємо з повнішої копії. Профіль прибрали
 * з пристрою — решта отримує свої мережі заново.
 */
import { ApiError, apiFetch, apiUrl } from '@/lib/api'
import { movingStock } from '@/lib/stock-move'
import { dropAccount, getAccountToken, getAuthSnapshot, rememberUsers, subscribe as subscribeAuth } from '@/lib/auth'
import { newId, round3 } from '@/lib/utils'
import { showNotice } from '@/lib/notices'
import { plural } from '@/lib/plural'
import { terminalHostId } from '@/lib/terminal'
import { cachePhotos, loadPendingPhotos, setPhotosOnline, setPhotoToken, uploadPendingPhotos } from '@/lib/photos'
import { parsedOf, rememberParsed, stringifyList } from '@/lib/json-cache'
import { apartShift, attachReceipts } from '@/lib/shift-receipts'
import { diffPaths, joinPaths } from '@/lib/record-paths'

const COLLECTIONS = [
  { name: 'networks', key: 'ebox.mock.networks', shape: 'list' },
  { name: 'products', key: 'ebox.mock.products', shape: 'list', stock: true },
  { name: 'stockDocs', key: 'ebox.mock.stockDocs', shape: 'list' },
  { name: 'shifts', key: 'ebox.mock.shifts', shape: 'map' },
  { name: 'shiftsHistory', key: 'ebox.mock.shiftsHistory', shape: 'list' },
  { name: 'customers', key: 'ebox.mock.customers', shape: 'list' },
  { name: 'carts', key: 'ebox.mock.carts', shape: 'map' },
  // відкладені кошики мережі (замовлення / бронь, lib/saved-carts.js)
  { name: 'savedCarts', key: 'ebox.mock.savedCarts', shape: 'list' },
  { name: 'suppliers', key: 'ebox.mock.suppliers', shape: 'list' },
  // scope — окрема область на сервері (правило мережі): забрали правило — записи з пристрою геть
  { name: 'supplierMoney', key: 'ebox.mock.supplierMoney', shape: 'list', scope: 'sup' },
  // оплати покупців за видатковими накладними (lib/customer-debts.js) — уся мережа, як покупці
  { name: 'customerMoney', key: 'ebox.mock.customerMoney', shape: 'list' },
]
const BY_KEY = new Map(COLLECTIONS.map((c) => [c.key, c]))
const BY_NAME = new Map(COLLECTIONS.map((c) => [c.name, c]))

const OUTBOX_KEY = 'ebox.sync.outbox'
// чеки каси, що прийшли раніше за свою зміну (server/receipts.js): { shiftId: [чек] } — вкладаються, щойно зміна прийде
const LOOSE_RECEIPTS_KEY = 'ebox.sync.looseReceipts'
const LOOSE_MAX_MS = 2 * 24 * 60 * 60 * 1000 // чек без своєї зміни чекає її не довше (зміна — до 24 год)
const STOCK_KEY = 'ebox.sync.stock' // залишки із сервера: { "товар|точка": кількість }
const HAVE_KEY = 'ebox.sync.have' // «є / немає» в точках, де кількості не видно: { мережа: { "товар|точка": 1 | 0 } } (lib/stock-have)
const cursorKey = (userId) => `ebox.sync.cursor.${userId}`
const scopesKey = (userId) => `ebox.sync.scopes.${userId}`
const accessKey = (userId) => `ebox.sync.access.${userId}` // { мережа: відбиток того, що видно }
const ACCOUNTS_SEEN_KEY = 'ebox.sync.accounts' // профілі пристрою під час минулої синхронізації
// набір колекцій: старий інтерфейс пропускав записи колекцій, яких ще не знав, а курсор ішов далі — після оновлення
// програми (інше число) один раз отримуємо все з початку. Додали колекцію — збільшити. 3 — права на сервері: зайве з пристрою геть.
// 4 — собівартість у чеках: з пристроїв тих, кому ціну закупівлі не видно, — геть. 5 — замовлення з сайту (orders).
// 6 — відкладені кошики (savedCarts). 7 — оплати покупців за видатковими накладними (customerMoney).
const SCHEMA = 7
const schemaKey = (userId) => `ebox.sync.schema.${userId}`
// черга йде на сервер шматками (рішення власника 2026-11-20): до 250 дій і до 2 МБ за раз — кожен шматок сервер
// зберігає швидко (не тримає довго спільну чергу записів), товари з’являються на сервері поступово, а обрив зв’язку
// повторює лише один шматок. Сервер приймає до 2000 дій за запит — більші партії раніше чекали наступної синхронізації.
const MAX_BATCH_BYTES = 2 * 1024 * 1024
// 2026-12-06: 500 — сервер зберігає дію вдвічі швидше (менше запитів до бази на дію), тож 500 дій тримають спільну чергу
// записів не довше, ніж раніше 250, а запитів удвічі менше (власник: «чтобы все намного быстрее работало»)
const MAX_BATCH_OPS = 500
// запит синхронізації без відповіді довше цього — «немає зв’язку», наступна синхронізація йде заново (lib/api timeout): завислий
// запит на телефоні тримав синхронізацію до оновлення сторінки (власник 2026-12-05). Шматок черги — до 2 МБ, сторінка змін —
// до 2000 записів: на повільному мобільному інтернеті це десятки секунд, тож із запасом.
const PUSH_TIMEOUT_MS = 120 * 1000
const PULL_TIMEOUT_MS = 90 * 1000
const TICKET_TIMEOUT_MS = 30 * 1000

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

/**
 * Рядок колекції → значення: уже розібране (lib/json-cache — його щойно записав модуль даних чи sync) або розбираємо й
 * запам’ятовуємо. Значення спільне — не змінювати на місці.
 */
function parseRaw(key, raw) {
  if (!raw) return null
  const hit = parsedOf(key, raw)
  if (hit !== undefined) return hit
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    value = null
  }
  rememberParsed(key, raw, value)
  return value
}

/** Колекція як Map id → запис. */
function toMap(collection, raw) {
  const parsed = parseRaw(collection.key, raw)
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

// черга — розібрана один раз (lib/json-cache): масив і дії в ньому не змінюємо на місці, лише новими
// дії колекцій, яких ця версія не знає (лишилися в черзі зі старої версії), — не відправляємо
const removedOp = (o) => Boolean(o.collection) && !BY_NAME.has(o.collection)
const readOutbox = () => {
  const box = parseRaw(OUTBOX_KEY, rawGet(OUTBOX_KEY)) ?? []
  return box.some(removedOp) ? box.filter((o) => !removedOp(o)) : box
}
const writeOutbox = (box) => {
  const raw = JSON.stringify(box)
  rememberParsed(OUTBOX_KEY, raw, box)
  rawSet(OUTBOX_KEY, raw)
  emitStatus()
}

/**
 * Змінені поля запису: сервер змінює лише їх, решту бере зі свого запису (server/sync.js) — дві людини, що одночасно
 * правлять різні поля того самого товару, не затирають одна одну. Без fields (новий запис, перше вивантаження) — запис цілком.
 */
const MAX_FIELDS = 64
function changedFields(collection, old, record) {
  if (!old || typeof old !== 'object' || !record || typeof record !== 'object') return undefined
  const fields = []
  for (const k of new Set([...Object.keys(old), ...Object.keys(record)])) {
    if (collection.stock && k === 'stock') continue
    if (old[k] === record[k]) continue
    if (JSON.stringify(old[k]) !== JSON.stringify(record[k])) fields.push(k)
  }
  return fields.length && fields.length <= MAX_FIELDS ? fields : undefined
}
/** Дві зміни того самого запису в черзі: поля обох; хоч одна — запис цілком → цілком. */
function mergeFields(a, b) {
  if (!a || !b) return undefined
  if (b.every((k) => a.includes(k))) return a
  const all = [...new Set([...a, ...b])]
  return all.length <= MAX_FIELDS ? all : undefined
}

function enqueue(userId, ops) {
  if (!ops.length) return
  let box = [...readOutbox()]
  // покажчики ще не відправлених дій — один прохід по черзі, а не перебір усієї черги на кожну дію (імпорт тисяч товарів)
  const putKey = (user, collection, id) => `${user}|${collection}|${id}`
  const stockKey = (o) => `${o.userId}|${o.productId}|${o.locationId}|${o.v}`
  const puts = new Map() // свої put: «профіль|колекція|id» → дія
  const anyPut = new Set() // put будь-якого профілю: «колекція|id»
  const stocks = new Map() // «профіль|товар|точка|v» → дія
  for (const o of box) {
    if (o.sending) continue
    if (o.type === 'put') {
      puts.set(putKey(o.userId, o.collection, o.id), o)
      anyPut.add(`${o.collection}|${o.id}`)
    } else if (o.type === 'stock' && !stocks.has(stockKey(o))) {
      stocks.set(stockKey(o), o)
    }
  }
  for (const op of ops) {
    if (op.type === 'put') {
      // уже в черзі й ще не відправляється — відправимо найсвіжіші дані тим самим кроком; змінені поля — разом
      const queued = puts.get(putKey(userId, op.collection, op.id))
      if (queued) {
        const fields = mergeFields(queued.fields, op.fields)
        const paths = fields ? joinPaths(queued.paths, op.paths) : undefined
        if (fields !== queued.fields || queued.paths) {
          const { fields: _f, paths: _p, ...rest } = queued
          const merged = fields ? { ...rest, fields, ...(paths ? { paths } : {}) } : rest
          box[box.indexOf(queued)] = merged
          puts.set(putKey(userId, op.collection, op.id), merged)
        }
        continue
      }
      const added = { opId: newId(), userId, at: new Date().toISOString(), ...op }
      box.push(added)
      puts.set(putKey(userId, op.collection, op.id), added)
      anyPut.add(`${op.collection}|${op.id}`)
    } else if (op.type === 'delete') {
      // ще не відправлений запис прибрали — його «змінився» вже не потрібен
      if (anyPut.has(`${op.collection}|${op.id}`)) {
        box = box.filter((o) => {
          if (o.sending || o.type !== 'put' || o.collection !== op.collection || o.id !== op.id) return true
          if (puts.get(putKey(o.userId, o.collection, o.id)) === o) puts.delete(putKey(o.userId, o.collection, o.id))
          return false
        })
        anyPut.delete(`${op.collection}|${op.id}`)
      }
      box.push({ opId: newId(), userId, at: new Date().toISOString(), ...op })
    } else if (op.type === 'stock') {
      // рухи того самого товару в тій самій точці складаються (продажі одного товару — одним рухом)
      const k = stockKey({ ...op, userId })
      const same = stocks.get(k)
      if (same) {
        const merged = { ...same, delta: round3(same.delta + op.delta), opId: newId(), at: new Date().toISOString() }
        const at = box.indexOf(same)
        if (merged.delta === 0) {
          box.splice(at, 1)
          const next = box.find((o) => !o.sending && o.type === 'stock' && stockKey(o) === k)
          if (next) stocks.set(k, next)
          else stocks.delete(k)
        } else {
          box[at] = merged
          stocks.set(k, merged)
        }
      } else {
        const added = { opId: newId(), userId, at: new Date().toISOString(), ...op }
        box.push(added)
        stocks.set(k, added)
      }
    }
  }
  writeOutbox(box)
  scheduleSync(400)
}

/** Профілі, що увійшли на цьому пристрої (є токен): лише їхні дії в черзі колись підуть на сервер. */
const signedInIds = () => new Set(getAuthSnapshot().accounts.filter((a) => getAccountToken(a.id)).map((a) => a.id))

/**
 * Черга без дій профілів, які вже вийшли (чи яких прибрало 401 — dropAccount): їх не відправити ніколи, тож вони не повинні
 * тримати записи від змін сервера для інших профілів (аудит 2026-12-13). З черги їх прибирає forgetGoneAccounts.
 */
function liveOutbox() {
  const box = readOutbox()
  const signed = signedInIds()
  return box.every((o) => signed.has(o.userId)) ? box : box.filter((o) => signed.has(o.userId))
}

/** Записи з неперевіреними змінами (їх не перезаписуємо даними сервера). */
function pendingRecords() {
  const set = new Set()
  for (const o of liveOutbox()) if (o.type === 'put' || o.type === 'delete') set.add(`${o.collection}|${o.id}`)
  return set
}

/**
 * Що саме чекає в черзі для кожного запису: «колекція|id» → Set змінених полів або null (запис цілком чи видалення).
 * Решту полів такого запису пристрій бере з сервера одразу (дія, що застрягла в черзі, не блокує чужих змін ціни чи назви).
 */
function pendingFields() {
  const map = new Map()
  for (const o of liveOutbox()) {
    if (o.type !== 'put' && o.type !== 'delete') continue
    const key = `${o.collection}|${o.id}`
    if (map.has(key) && map.get(key) === null) continue
    if (o.type === 'delete' || !o.fields?.length) map.set(key, null)
    else map.set(key, new Set([...(map.get(key) ?? []), ...o.fields]))
  }
  return map
}

/** Дані сервера, але поля, що чекають у черзі, — як тут (їх відправимо; сервер змінить лише їх). */
function withPendingFields(serverData, local, fields) {
  const out = { ...serverData }
  for (const f of fields) {
    if (Object.hasOwn(local, f)) out[f] = local[f]
    else delete out[f]
  }
  return out
}

/** Ще не відправлені рухи залишку: { "товар|точка": сума }. */
function pendingStock() {
  const sums = {}
  for (const o of liveOutbox()) {
    // done — документ уже на сервері: його рух прийде із залишком
    if (o.type !== 'stock' || o.done) continue
    const key = `${o.productId}|${o.locationId}`
    sums[key] = round3((sums[key] ?? 0) + Number(o.delta))
  }
  return sums
}

/* ---------- перехоплення записів модулів ---------- */

let applyingRemote = false

/**
 * Останній записаний стан кожної колекції: { raw, map }. Наступний запис зазвичай починається саме з нього — тоді «до»
 * не розбираємо вдруге; «після» модуль даних уже дав розібраним (lib/json-cache). Записи не змінюються на місці, тож
 * той самий об’єкт — запис не змінився: на 20 000 товарах продаж чи зміна ціни порівнює рядками лише змінені записи.
 */
const lastWritten = new Map()
// рядок запису без залишків — раз на об’єкт запису
const jsonCache = new WeakMap()
function recordJson(collection, record) {
  if (!record || typeof record !== 'object') return JSON.stringify(record)
  let json = jsonCache.get(record)
  if (json === undefined) {
    json = JSON.stringify(collection.stock ? withoutStock(record) : record)
    jsonCache.set(record, json)
  }
  return json
}

/** Колекція зараз як Map id → запис (той самий Map, поки рядок колекції не змінився). */
function currentMap(collection) {
  const raw = rawGet(collection.key)
  const cached = lastWritten.get(collection.name)
  if (cached && cached.raw === raw) return cached.map
  const map = toMap(collection, raw)
  lastWritten.set(collection.name, { raw, map })
  return map
}

function putOp(collection, id, old, record) {
  const fields = changedFields(collection, old, record)
  // мережа: ще й що саме змінено всередині поля — щоб не затерти чужих змін у правах і касах (lib/record-paths)
  const paths = fields && collection.name === 'networks' ? diffPaths(old, record, fields) : undefined
  return fields ? { type: 'put', collection: collection.name, id, fields, ...(paths ? { paths } : {}) } : { type: 'put', collection: collection.name, id }
}

/** Що змінилось у колекції → дії в чергу (від імені активного профілю). */
function recordWrite(collection, beforeRaw, afterRaw) {
  const user = getAuthSnapshot().currentUser
  if (!user || beforeRaw === afterRaw) return
  const cached = lastWritten.get(collection.name)
  const before = cached?.raw === beforeRaw ? cached.map : toMap(collection, beforeRaw)
  const after = toMap(collection, afterRaw)
  const ops = []
  for (const [id, record] of after) {
    const old = before.get(id)
    // той самий об’єкт — запис (і залишки) не змінились
    if (old === record) continue
    const changed = !old || recordJson(collection, old) !== recordJson(collection, record)
    if (collection.stock) {
      if (changed) ops.push(putOp(collection, id, old, record))
      const locations = new Set([...Object.keys(old?.stock ?? {}), ...Object.keys(record?.stock ?? {})])
      for (const locationId of locations) {
        const delta = round3(Number(record?.stock?.[locationId] ?? 0) - Number(old?.stock?.[locationId] ?? 0))
        if (delta !== 0 && record.networkId) ops.push({ type: 'stock', networkId: record.networkId, productId: id, locationId, delta, ...(movingStock() ? { v: 2 } : {}) })
      }
    } else if (changed) {
      ops.push(putOp(collection, id, old, record))
    }
  }
  // мережа видаленого — щоб «Скасувати» (сервер не прийняв) знало, звідки повернути запис (на сервер не йде)
  for (const [id, old] of before) if (!after.has(id)) ops.push({ type: 'delete', collection: collection.name, id, ...(old?.networkId ? { networkId: old.networkId } : {}) })
  lastWritten.set(collection.name, { raw: afterRaw, map: after })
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

/**
 * Записати колекцію даними сервера (без черги) і повідомити модулі (як подія storage). Товари — рядком з готових рядків
 * незмінених записів, і модулям — уже розібраними (lib/json-cache): знімок товарів не розбирає каталог заново, а незмінені
 * товари лишаються тими самими об’єктами.
 */
function writeRemote(collection, map) {
  const key = collection.key
  const data = fromMap(collection, map)
  // список — з готових рядків незмінених записів (їх однаково порівнює lib/device-storage): одна закрита зміна не
  // серіалізує заново всю історію з чеками
  const value = collection.shape === 'list' ? stringifyList(data) : JSON.stringify(data)
  if (rawGet(key) === value) return
  rememberParsed(key, value, data)
  applyingRemote = true
  try {
    rawSet(key, value)
  } finally {
    applyingRemote = false
  }
  lastWritten.set(collection.name, { raw: value, map })
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: storage }))
}

/* ---------- стан для кнопки ---------- */

const statusListeners = new Set()
// round — скільки синхронізацій (вдалих чи ні) закінчилось за цей запуск сторінки: «не знайдено» чекає на свіжу (components/not-found.jsx)
let status = { online: typeof navigator === 'undefined' ? true : navigator.onLine, syncing: false, lastSyncAt: null, error: '', round: 0 }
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
  // немає зв’язку з сервером — фото товарів з архіву пристрою (lib/photos.js), якщо налаштування вимкнено
  if ('online' in patch) setPhotosOnline(patch.online)
  emitStatus()
}

let queueSnapshot = null
let queueRaw = null
/**
 * Черга активного профілю (зміни, які сервер не прийняв, — у сповіщеннях, components/sync-rejected.jsx): [{ opId, type, collection, id, at, sending,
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

/** Щойно створена мережа ще чекає в черзі (запис цілком, без fields): сервер її не знає — питати про неї рано (lib/cash). */
export const isNewNetworkQueued = (networkId) => getQueueSnapshot().some((o) => o.type === 'put' && o.collection === 'networks' && o.id === networkId && !o.fields)

/** { online, syncing, pending, lastSyncAt, error, round } — для кнопки синхронізації. */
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
  if (!maps.has(collectionName)) maps.set(collectionName, currentMap(collection))
  const record = maps.get(collectionName).get(id)
  if (!record) return null
  return collection.stock ? withoutStock(record) : record
}

/** Рух залишку за чеком чи документом: лише для вигляду тут — на сервер іде сам документ, залишок рахує сервер (server/stock.js). */
const isLocalMove = (o) => o.type === 'stock' && !o.v

/** Усе, що було в черзі, вже на сервері — рухи залишку, які їх супроводжували, далі не рахуємо (прийдуть із сервера). */
function settleMoves(userId, ids) {
  const box = readOutbox()
  if (!ids.size || box.some((o) => o.userId === userId && !isLocalMove(o))) return
  writeOutbox(box.map((o) => (ids.has(o.opId) ? { ...o, done: true } : o)))
}

/** Після отримання змін: рухи, що вже враховані сервером, — з черги геть; залишок цих товарів — як на сервері. */
function dropSettledMoves(userId) {
  const box = readOutbox()
  const gone = box.filter((o) => o.userId === userId && o.done)
  if (!gone.length) return
  writeOutbox(box.filter((o) => !gone.includes(o)))
  applyRemote({ records: [], stock: [] }, { userId, touch: gone.map((o) => o.productId) })
}

/**
 * between — отримати зміни (активний профіль): велика черга (імпорт тисяч товарів) іде шматками хвилину й довше — між шматками
 * не рідше ніж раз на BETWEEN_PULL_MS пристрій бере зміни з сервера, щоб чужі продажі й ціни було видно й під час відправлення.
 */
const BETWEEN_PULL_MS = 3000
async function pushFor(userId, token, between = null) {
  const moves = new Set(readOutbox().filter((o) => o.userId === userId && isLocalMove(o)).map((o) => o.opId))
  // за одну синхронізацію кожну дію відправляємо раз (відхилені лишаються в черзі до наступної)
  const attempted = new Set()
  let pulledAt = Date.now()
  for (;;) {
    let box = readOutbox()
    let mine = box.filter((o) => o.userId === userId && !attempted.has(o.opId) && !isLocalMove(o))
    if (!mine.length) break
    if (between && attempted.size && Date.now() - pulledAt > BETWEEN_PULL_MS) {
      await between().catch((err) => console.warn('sync: зміни між шматками черги', err))
      pulledAt = Date.now()
      box = readOutbox()
      mine = box.filter((o) => o.userId === userId && !attempted.has(o.opId) && !isLocalMove(o))
      if (!mine.length) break
    }
    // шматок: до MAX_BATCH_OPS дій і до MAX_BATCH_BYTES
    const batch = []
    let bytes = 0
    const maps = new Map()
    for (const o of mine) {
      let wire
      if (o.type === 'put') {
        const data = currentData(o.collection, o.id, maps)
        wire = data ? { opId: o.opId, type: 'put', collection: o.collection, id: o.id, data, ...(o.fields ? { fields: o.fields } : {}), ...(o.paths ? { paths: o.paths } : {}), ...(o.history ? { history: true } : {}) } : { opId: o.opId, type: 'delete', collection: o.collection, id: o.id }
      } else if (o.type === 'delete') {
        wire = { opId: o.opId, type: 'delete', collection: o.collection, id: o.id }
      } else {
        wire = { opId: o.opId, type: 'stock', networkId: o.networkId, productId: o.productId, locationId: o.locationId, delta: o.delta, ...(o.v ? { v: o.v } : {}) }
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
      result = await apiFetch('/api/sync/push', { token, body: { ops: batch }, timeout: PUSH_TIMEOUT_MS })
    } catch (err) {
      // не дійшло — дії лишаються в черзі (повтор безпечний: сервер не задвоює)
      writeOutbox(readOutbox().map((o) => (ids.has(o.opId) ? { ...o, sending: false } : o)))
      throw err
    }
    // виконані — з черги геть; немає прав (повторювати марно) — теж геть, із повідомленням, а запис тут — як на сервері;
    // інша помилка — дія ЛИШАЄТЬСЯ в черзі з текстом помилки
    const applied = new Set(result.applied)
    const denied = new Map(result.rejected.filter((r) => r.code === 'FORBIDDEN').map((r) => [r.opId, r]))
    const failed = result.rejected.filter((r) => !denied.has(r.opId))
    const errors = new Map(failed.map((r) => [r.opId, r.message]))
    // мережа «лише перегляд» (неробочий час, призупинено — server/members.js): дія просто чекає в черзі, це не помилка
    const broken = failed.filter((r) => r.code !== 'OUT_OF_HOURS' && r.code !== 'STAFF_PAUSED')
    if (broken.length) console.warn('sync: сервер не прийняв дії', broken)
    if (broken.length) setStatus({ error: broken[0].message })
    const current = readOutbox()
    writeOutbox(
      current
        .filter((o) => !applied.has(o.opId) && !denied.has(o.opId))
        .map((o) => (ids.has(o.opId) ? { ...o, sending: false, ...(errors.has(o.opId) ? { error: errors.get(o.opId) } : {}) } : o))
    )
    // рух без документа чи чека на сервері не діє — справжній залишок
    if (result.stock?.length) applyRemote({ records: [], stock: result.stock }, { userId })
    if (denied.size) {
      const back = [...denied.values()]
      applyRemote({ records: back.map((r) => r.record).filter(Boolean), stock: back.map((r) => r.stock).filter(Boolean) }, { userId })
      if (userId === getAuthSnapshot().currentUser?.id) {
        showNotice({ title: 'Зміну не збережено', text: back.length > 1 ? `Немає прав — скасовано ${plural(back.length, ['дію', 'дії', 'дій'])}` : back[0].message })
      }
    }
  }
  settleMoves(userId, moves)
}

/* ---------- отримання змін ---------- */

async function pullAll(token, since, scope) {
  const records = []
  const stock = []
  const have = []
  let users = []
  let scopes = []
  let access = null
  let cursor = since
  for (;;) {
    // rx=1 — чеки каси приходять окремими записами, у зміни їх вкладає applyRemote (server/receipts.js)
    const query = `/api/sync?since=${cursor}&rx=1${scope ? `&scope=${encodeURIComponent(scope)}` : ''}`
    const page = await apiFetch(query, { token, timeout: PULL_TIMEOUT_MS })
    // циклом, а не push(...): сторінка буває на сотню тисяч залишків, а стільки аргументів виклику браузер не приймає
    for (const r of page.records) records.push(r)
    for (const s of page.stock) stock.push(s)
    for (const h of page.have ?? []) have.push(h)
    users = page.users
    scopes = page.scopes
    access = page.access ?? null
    cursor = page.next
    if (!page.more) break
  }
  return { records, stock, have, users, scopes, access, next: cursor }
}

/** Мережі, дані яких на цьому пристрої потрібні ще одному профілю (не userId): Set(id). */
function netsOfOthers(userId) {
  const out = new Set()
  for (const account of getAuthSnapshot().accounts) {
    if (account.id === userId || !getAccountToken(account.id)) continue
    for (const s of readJson(scopesKey(account.id), [])) if (s.startsWith('net:')) out.add(s.slice(4))
  }
  return out
}

/** Зміна без собівартості + собівартість рядків, відома з копії тут. */
function withCosts(local, incoming) {
  const known = new Map((local.receipts ?? []).map((r) => [r.id, r]))
  let missing = false
  const receipts = (incoming.receipts ?? []).map((r) => {
    const was = known.get(r.id)
    return {
      ...r,
      lines: (r.lines ?? []).map((l, i) => {
        if (was?.lines?.[i] && 'cost' in was.lines[i]) return { ...l, cost: was.lines[i].cost }
        if (!was) missing = true
        return l
      }),
    }
  })
  const { noCost: _n, ...rest } = incoming
  return { ...rest, receipts, ...(missing ? { noCost: true } : {}) }
}

/**
 * Запис із прихованими полями (partial) для мережі, яку бачить ще один профіль пристрою: приховане лишаємо з копії тут
 * (повну версію цей профіль отримає власною синхронізацією).
 */
function keepHidden(name, local, incoming) {
  // собівартість у чеках приховано — лишаємо відому тут (спільний пристрій, інший профіль її бачить)
  if (incoming.noCost && local && !incoming.partial) return withCosts(local, incoming)
  if (!incoming.partial || !local) return incoming
  const keep = (record) => {
    if (local.partial) return record
    const { partial: _p, ...full } = record
    return full
  }
  if (name === 'products') return keep('purchasePrice' in local ? { ...incoming, purchasePrice: local.purchasePrice } : incoming)
  if (name === 'networks') {
    const { archive } = local
    return keep({
      ...incoming,
      ...(archive !== undefined ? { archive } : {}),
      memberPermissions: { ...local.memberPermissions, ...incoming.memberPermissions },
      staffAccess: { ...local.staffAccess, ...incoming.staffAccess },
    })
  }
  if (name === 'stockDocs') {
    const known = new Map((local.lines ?? []).map((l) => [l.productId, l]))
    return keep({
      ...incoming,
      lines: (incoming.lines ?? []).map((l) => {
        const was = known.get(l.productId)
        return { ...l, price: was?.price ?? l.price, ...(!('before' in l) && was && 'before' in was ? { before: was.before } : {}) }
      }),
    })
  }
  // зміна чужого магазину (лише повернення): повна копія тут краща
  return local.partial ? incoming : local
}

/* Залишки сервера за товарами: Map(товар → { точка: кількість }). Один покажчик на весь час роботи програми. */
let stockIndex = null // { source: розібрані залишки, byProduct }
function addToIndex(byProduct, productId, locationId, value) {
  const qty = byProduct.get(productId)
  if (qty) qty[locationId] = Number(value)
  else byProduct.set(productId, { [locationId]: Number(value) })
}
/** { "товар|точка": кількість } → Map(товар → { точка: кількість }). */
function stockByProduct(source) {
  const byProduct = new Map()
  for (const key in source) {
    const cut = key.indexOf('|')
    if (cut > 0) addToIndex(byProduct, key.slice(0, cut), key.slice(cut + 1), source[key])
  }
  return byProduct
}
function stockOf(source) {
  if (stockIndex?.source !== source) stockIndex = { source, byProduct: stockByProduct(source) }
  return stockIndex.byProduct
}

/**
 * Зміни із сервера → у локальну копію. userId — чиїми очима (права); replaceNets — мережі отримано цілком: чого в них немає,
 * того цій людині не видно, — з пристрою геть (якщо мережу не бачить ще один профіль).
 */
function applyRemote({ records, stock, have = [] }, { userId = null, touch = [], removedNets = [], removedScopes = [], replaceNets = [] } = {}) {
  const fieldsOf = pendingFields()
  const pending = new Set(fieldsOf.keys())
  const others = userId ? netsOfOthers(userId) : new Set()
  const replace = new Set(replaceNets.filter((id) => !others.has(id)))
  // хто ще бачить мережу — її дані лишаються
  removedNets = removedNets.filter((id) => !others.has(id))
  const byCollection = new Map()
  for (const r of records) {
    if (!byCollection.has(r.collection)) byCollection.set(r.collection, [])
    byCollection.get(r.collection).push(r)
  }
  // чеки каси окремими записами → у свої зміни (відкриту чи закриту); ті, що прийшли раніше за зміну, чекають (LOOSE_RECEIPTS_KEY)
  const looseBefore = parseRaw(LOOSE_RECEIPTS_KEY, rawGet(LOOSE_RECEIPTS_KEY)) ?? {}
  const receiptsIn = new Map()
  for (const [shiftId, list] of Object.entries(looseBefore)) for (const data of list) receiptsIn.set(data.id, { id: data.id, data: { ...data, shiftId } })
  for (const r of byCollection.get('receipts') ?? []) receiptsIn.set(r.id, r)
  const hadLoose = Object.keys(looseBefore).length > 0
  // чеки відкритих змін до цього отримання: зміну щойно закрили — її шапка в історії бере чеки звідси
  const openBefore = new Map([...currentMap(BY_NAME.get('shifts')).values()].filter((x) => x?.id).map((x) => [x.id, x]))
  /** Чеки, з якими лишається шапка зміни нового виду: мережу отримано цілком — лише ті, що прийшли (їх видно), інакше — відомі тут. */
  const carried = (data, local) => {
    if (replace.has(data.networkId)) return []
    if (local?.id === data.id && Array.isArray(local.receipts)) return local.receipts
    return openBefore.get(data.id)?.receipts ?? []
  }
  // залишки сервера (розібрані один раз — lib/json-cache). Їх читає лише ця функція, тож змінюємо на місці разом із
  // покажчиком за товарами (stockOf): на 80 000 залишків копія й перебір усіх — щоразу сотня мілісекунд на чужий продаж
  const knownStock = parseRaw(STOCK_KEY, rawGet(STOCK_KEY))
  const serverStock = knownStock && typeof knownStock === 'object' ? knownStock : {}
  const touchedProducts = new Set(touch)
  if (replace.size) {
    // залишки цих мереж — лише ті, що прийшли: чужі точки більше не видно
    const products = currentMap(BY_NAME.get('products'))
    for (const key of Object.keys(serverStock)) {
      const productId = key.slice(0, key.indexOf('|'))
      if (replace.has(products.get(productId)?.networkId)) {
        delete serverStock[key]
        touchedProducts.add(productId)
      }
    }
    stockIndex = null
  }
  // масове отримання — покажчик будуємо потім раз, а не дописуємо
  if (stock.length > 5000) stockIndex = null
  for (const s of stock) {
    serverStock[`${s.productId}|${s.locationId}`] = s.qty
    if (stockIndex?.source === serverStock) addToIndex(stockIndex.byProduct, s.productId, s.locationId, s.qty)
    touchedProducts.add(s.productId)
  }
  if (stock.length || replace.size) {
    const raw = JSON.stringify(serverStock)
    rememberParsed(STOCK_KEY, raw, serverStock)
    rawSet(STOCK_KEY, raw)
  }
  applyHave(have, [...replace, ...removedNets])
  // залишок товару: сервер (покажчик) + наші ще не відправлені рухи; щоразу новий об’єкт — він стає product.stock
  let moves = null
  const qtyOf = (productId) => {
    const qty = { ...stockOf(serverStock).get(productId) }
    moves ??= stockByProduct(pendingStock())
    for (const [locationId, value] of Object.entries(moves.get(productId) ?? {})) qty[locationId] = round3((qty[locationId] ?? 0) + value)
    return qty
  }

  for (const collection of COLLECTIONS) {
    const incoming = byCollection.get(collection.name) ?? []
    const needsStock = collection.stock && touchedProducts.size
    const lostScopes = collection.scope ? removedScopes.filter((s) => s.startsWith(`${collection.scope}:`)) : []
    const clean = replace.size && !collection.scope && collection.name !== 'networks' && collection.name !== 'carts'
    const receiptsHere = collection.name === 'shifts' || collection.name === 'shiftsHistory'
    if (!incoming.length && !needsStock && !removedNets.length && !lostScopes.length && !clean && !(receiptsHere && receiptsIn.size)) continue
    // копія: Map із lastWritten спільний, міняємо свою
    const map = new Map(currentMap(collection))
    // нічого не змінилось — колекцію не переписуємо (і сторінки не перемальовуються)
    let changed = false
    for (const r of incoming) {
      // наша зміна ще в дорозі — її поля лишаються наші; решту полів (чужа зміна ціни, назви) беремо з сервера одразу.
      // Запис цілком (новий, перше вивантаження) чи видалення — лишається як тут, доки сервер не прийме
      const key = `${collection.name}|${r.id}`
      const waiting = pending.has(key) ? fieldsOf.get(key) : undefined
      if (waiting === null || (waiting && (r.deleted || !map.get(r.id)))) continue
      if (r.deleted) changed = map.delete(r.id) || changed
      else {
        const local = map.get(r.id)
        const shared = others.has(collection.name === 'networks' ? r.id : r.data?.networkId)
        let remote = shared ? keepHidden(collection.name, local, r.data) : r.data
        // зміна нового виду приходить шапкою: чеки — ті, що вже тут (нові прийдуть окремими записами)
        if (receiptsHere && apartShift(remote)) remote = { ...remote, receipts: carried(remote, local) }
        const data = waiting ? withPendingFields(remote, collection.stock ? withoutStock(local) : local, waiting) : remote
        if (collection.stock) touchedProducts.add(r.id)
        // сервер повернув те саме, що вже тут (наші ж зміни після відправлення, повторне отримання) — лишаємо той самий
        // об’єкт: рядок таблиці не перемальовується, колекція не переписується (раніше кожні 100 товарів з Excel
        // переписували каталог удруге, коли сервер їх повертав)
        if (local && sameData(collection.stock ? withoutStock(local) : local, data)) continue
        map.set(r.id, collection.stock ? { ...data, stock: local?.stock ?? {} } : data)
        changed = true
      }
    }
    if (receiptsHere) changed = attachReceipts(map, receiptsIn, others, sameData) || changed
    // мережу отримано цілком — записів, яких людині більше не видно, тут бути не має
    if (clean) {
      const received = new Set(incoming.map((r) => r.id))
      for (const [id, record] of map) {
        if (replace.has(record?.networkId) && !received.has(id) && !pending.has(`${collection.name}|${id}`)) changed = map.delete(id) || changed
      }
    }
    // людину прибрали з мережі — її дані з пристрою геть (крім ще не відправлених змін)
    if (removedNets.length) {
      for (const [id, record] of map) {
        const net = collection.name === 'networks' ? id : record?.networkId
        if (net && removedNets.includes(net) && !pending.has(`${collection.name}|${id}`)) changed = map.delete(id) || changed
      }
    }
    // забрали правило мережі (напр. «Постачальники») — ці записи з пристрою геть
    for (const scope of lostScopes) {
      const net = scope.slice(collection.scope.length + 1)
      for (const [id, record] of map) if (record?.networkId === net) changed = map.delete(id) || changed
    }
    if (collection.stock) {
      for (const id of touchedProducts) {
        const product = map.get(id)
        if (!product) continue
        const stock = qtyOf(id)
        // залишки ті самі — той самий об’єкт товару (рядок таблиці не перемальовується, рядок JSON — з кешу)
        if (!sameStock(product.stock, stock)) {
          map.set(id, { ...product, stock })
          changed = true
        }
      }
    }
    if (changed) writeRemote(collection, map)
  }
  // чеки, чиєї зміни ще немає, — чекати її (без мереж, яких людині більше не видно). Зміна була тут відкритою, а тепер її немає
  // (закрили, а історії цієї зміни людині не видно) чи чек давній (зміна так і не прийшла) — не чекаємо: інакше сховище росте без кінця
  const gone = new Set([...removedNets, ...replace])
  const tooOld = Date.now() - LOOSE_MAX_MS
  const loose = {}
  for (const r of receiptsIn.values()) {
    if (r.deleted || !r.data?.shiftId || gone.has(r.data.networkId) || openBefore.has(r.data.shiftId)) continue
    if (Date.parse(r.data.createdAt ?? '') < tooOld) continue
    ;(loose[r.data.shiftId] ??= []).push(r.data)
  }
  if (hadLoose || Object.keys(loose).length) {
    const raw = JSON.stringify(loose)
    rememberParsed(LOOSE_RECEIPTS_KEY, raw, loose)
    rawSet(LOOSE_RECEIPTS_KEY, raw)
  }
}

/** Однакові дані запису (порядок полів не важить: база віддає JSON з іншим порядком полів, ніж записав пристрій). */
function sameData(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameData(x, b[i]))
  if (Array.isArray(b)) return false
  const keys = Object.keys(a)
  let count = 0
  for (const k of keys) {
    if (a[k] === undefined) continue // undefined у JSON не потрапляє
    count++
    if (!Object.hasOwn(b, k) || !sameData(a[k], b[k])) return false
  }
  for (const k in b) if (b[k] !== undefined) count--
  return count === 0
}

/** Однакові залишки ({ точка: кількість }). */
function sameStock(a, b) {
  if (!a || typeof a !== 'object') return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((k) => Object.hasOwn(b, k) && Number(a[k]) === b[k])
}

/** «Є / немає» із сервера; gone — мережі, де все прийшло заново (або їх більше немає). */
function applyHave(have, gone) {
  if (!have.length && !gone.length) return
  const all = readJson(HAVE_KEY, {})
  for (const id of gone) delete all[id]
  for (const h of have) {
    const net = (all[h.networkId] ??= {})
    const key = `${h.productId}|${h.locationId}`
    // 0 — товар тут буває, але скінчився: у списку магазину він лишається з «немає»
    net[key] = h.have ? 1 : 0
  }
  const value = JSON.stringify(all)
  if (rawGet(HAVE_KEY) === value) return
  rawSet(HAVE_KEY, value)
  window.dispatchEvent(new StorageEvent('storage', { key: HAVE_KEY, newValue: value, storageArea: storage }))
}

/**
 * Записи, які щойно повернув сервер (каса на сервері: зміни й чеки) → у локальну копію одразу,
 * без черги (їх пише лише сервер). records — [{ collection, id, data, deleted, seq }]; stock — нові залишки (чек).
 */
export function applyServerRecords(records, stock = []) {
  if (!records?.length && !stock?.length) return
  applyRemote({ records: records ?? [], stock: stock ?? [] })
}

/** Скільки дій профілю ще не на сервері (рухи залишку за чеком чи документом не рахуємо — на сервер іде сам документ). */
export function unsentCount(userId) {
  return readOutbox().filter((o) => o.userId === userId && !isLocalMove(o)).length
}

/**
 * Перед виходом із профілю (аудит 2026-12-13): спробувати надіслати його чергу — не довше timeout; → скільки дій лишилось
 * не надісланими (0 — можна виходити без питань). Вийде з ними — вони пропадуть (forgetGoneAccounts).
 */
export async function flushBeforeLogout(userId, timeout = 6000) {
  if (!userId || !unsentCount(userId)) return 0
  await Promise.race([syncNow().catch(() => {}), sleep(timeout)])
  return unsentCount(userId)
}

/** Записи, що ще в черзі (новий покупець чи товар перед чеком), — на сервер зараз; немає зв’язку — чекають далі. keys — [[колекція, id]]. */
export async function flushRecords(keys) {
  const pending = pendingRecords()
  if (keys.some(([collection, id]) => pending.has(`${collection}|${id}`))) await syncNow()
}

/**
 * Перший вхід акаунта на цьому пристрої: дані, створені тут до сервера (мережі, де людина ВЛАСНИК,
 * і все, що в них), яких на сервері ще немає, — у чергу. Залишки нових товарів — рухами від нуля.
 * Мережі, де людина лише учасник, — ні: чого сервер не віддав, того їй і не видно (лишилося від іншого профілю).
 */
function uploadLocal(userId, serverIds) {
  const networks = toMap(BY_NAME.get('networks'), rawGet(BY_NAME.get('networks').key))
  const own = new Set()
  const ops = []
  for (const [id, n] of networks) {
    if (n?.ownerId !== userId) continue
    own.add(id)
    if (!serverIds.has(`networks|${id}`)) ops.push({ type: 'put', collection: 'networks', id })
  }
  for (const collection of COLLECTIONS) {
    if (collection.name === 'networks') continue
    for (const [id, record] of toMap(collection, rawGet(collection.key))) {
      if (serverIds.has(`${collection.name}|${id}`)) continue
      const mine =
        collection.name === 'carts' ? id.startsWith(`${userId}:`) : own.has(record?.networkId)
      if (!mine) continue
      ops.push({ type: 'put', collection: collection.name, id, history: true })
      if (collection.stock) {
        for (const [locationId, qty] of Object.entries(record?.stock ?? {})) {
          if (Number(qty)) ops.push({ type: 'stock', networkId: record.networkId, productId: id, locationId, delta: round3(qty), v: 2 })
        }
      }
    }
  }
  enqueue(userId, ops)
  return ops.length
}

/**
 * Профіль прибрали з пристрою (вийшли): його курсор і права забуваємо (зайде знову — отримає все спочатку), а решта профілів
 * отримає свої мережі заново — щоб на пристрої не лишилося того, що бачив лише він.
 */
function forgetGoneAccounts() {
  const now = getAuthSnapshot().accounts.filter((a) => getAccountToken(a.id)).map((a) => a.id)
  const gone = readJson(ACCOUNTS_SEEN_KEY, []).filter((id) => !now.includes(id))
  if (gone.length) {
    const remove = globalThis.__eboxStorageNative?.remove
    for (const id of gone) for (const key of [cursorKey(id), scopesKey(id), accessKey(id), schemaKey(id)]) remove?.call(storage, key)
    for (const id of now) if (rawGet(accessKey(id))) writeJson(accessKey(id), {})
  }
  if (gone.length || now.some((id) => !readJson(ACCOUNTS_SEEN_KEY, []).includes(id))) writeJson(ACCOUNTS_SEEN_KEY, now)
  // дії профілів, яких на пристрої вже немає, у черзі лишаються (вийшов сам через 401 — увійде знову, і вони підуть);
  // записів інших профілів вони не тримають — liveOutbox їх не рахує. Прибирає їх лише явний вихід (dropOutboxOf)
}

/** Людина погодилась вийти без незбережених змін («вони пропадуть») — її дії з черги геть. */
export function dropOutboxOf(userId) {
  if (!userId) return
  const box = readOutbox()
  if (box.some((o) => o.userId === userId && !o.sending)) writeOutbox(box.filter((o) => o.userId !== userId || o.sending))
}

async function pullFor(userId, token) {
  forgetGoneAccounts()
  const cursor = readJson(cursorKey(userId), null)
  const first = cursor === null
  const full = !first && readJson(schemaKey(userId), 1) !== SCHEMA
  const result = await pullAll(token, first || full ? 0 : cursor)
  rememberUsers(result.users)
  // принесло нове — екранам, що читають сервер напряму (журнал), теж оновитись
  if (result.records.length || result.stock.length || result.have.length || result.users?.length) remoteChanged()
  const known = readJson(scopesKey(userId), null) ?? result.scopes
  const removedNets = known.filter((s) => s.startsWith('net:') && !result.scopes.includes(s)).map((s) => s.slice(4))
  const removedScopes = known.filter((s) => !result.scopes.includes(s))
  const addedScopes = first || full ? [] : result.scopes.filter((s) => !known.includes(s))

  if (first) {
    // спершу наше (дані, створені тут до сервера) — у чергу, потім дані сервера в копію
    const serverIds = new Set(result.records.map((r) => `${r.collection}|${r.id}`))
    uploadLocal(userId, serverIds)
  }
  const allNets = result.scopes.filter((s) => s.startsWith('net:')).map((s) => s.slice(4))
  applyRemote(result, { userId, removedNets, removedScopes, replaceNets: result.access && (first || full) ? allNets : [] })
  // людину додали в мережу — уся мережа з самого початку
  for (const scope of addedScopes) {
    applyRemote(await pullAll(token, 0, scope), { userId, replaceNets: result.access && scope.startsWith('net:') ? [scope.slice(4)] : [] })
  }
  // змінилися права людини в мережі — ця мережа заново: що стало видно — прийде, чого вже не видно — з пристрою геть
  if (result.access) {
    if (!first && !full) {
      const before = readJson(accessKey(userId), {})
      for (const id of allNets) {
        if (addedScopes.includes(`net:${id}`) || before[id] === result.access[id]) continue
        const page = await pullAll(token, 0, `net:${id}`)
        applyRemote(page, { userId, replaceNets: [id] })
      }
    }
    writeJson(accessKey(userId), result.access)
  }
  writeJson(cursorKey(userId), result.next)
  writeJson(scopesKey(userId), result.scopes)
  if (first || full) writeJson(schemaKey(userId), SCHEMA)
}

/* ---------- цикл синхронізації ---------- */

let photoRefsRaw = null
let photoRefsList = []
/** Фото всіх товарів (список перераховуємо, лише коли товари змінились, — не розбираємо каталог кожні 30 с). */
function photoRefs() {
  const collection = BY_NAME.get('products')
  const raw = rawGet(collection.key)
  if (raw !== photoRefsRaw) {
    const list = parseRaw(collection.key, raw)
    photoRefsList = (Array.isArray(list) ? list : []).flatMap((p) => p?.photos ?? [])
    photoRefsRaw = raw
  }
  return photoRefsList
}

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
    lastPollAt = Date.now()
    setStatus({ syncing: true })
    try {
      // спершу записи — товар на сервері одразу (рішення власника 2026-11-20); фото (lib/photos.js) — одразу після,
      // паралельно й у фоні: після завантаження тисяч фото з Excel зміни товарів не чекають, поки підуть усі фото
      for (const account of accounts) {
        const token = getAccountToken(account.id)
        if (!token) continue
        try {
          await pushFor(account.id, token, account.id === currentUser.id && hasPulled(account.id) ? () => pullFor(account.id, token) : null)
          if (account.id === currentUser.id) {
            await pullFor(account.id, token)
            dropSettledMoves(account.id)
          }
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
      cachePhotos(photoRefs()).catch(() => {})
    } catch (err) {
      if (err instanceof ApiError && err.offline) setStatus({ online: false })
      else {
        console.error('sync', err)
        setStatus({ error: err?.message || 'Не вдалося синхронізувати' })
      }
    } finally {
      setStatus({ syncing: false, round: status.round + 1 })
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

/**
 * Дані профілю вже хоч раз отримано з сервера на цьому пристрої (є курсор). Ні — це перший вхід тут:
 * до кінця першого отримання сторінки показали б «нічого немає» (порожні товари, чеки), тож каркас чекає (useFirstPull).
 */
export function hasPulled(userId) {
  return Boolean(userId) && readJson(cursorKey(userId), null) !== null
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))

/**
 * Дочекатися першого отримання даних профілю: true — дані є; false — не вийшло (немає інтернету, помилка сервера
 * або довше timeout) — тоді програма відкривається як є, далі синхронізація йде у фоні.
 */
export async function waitFirstPull(userId, timeout = 15000) {
  if (hasPulled(userId)) return true
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    await Promise.race([syncNow(), sleep(deadline - Date.now())])
    if (hasPulled(userId)) return true
    if (status.online === false || status.error) return false
    await sleep(200)
  }
  return hasPulled(userId)
}

/**
 * Скасувати зміну, яку сервер не прийняв: прибрати її з черги, а дані на пристрої повернути як на сервері.
 * Запис — його область заново з сервера (рідкісна ручна дія: та сама дорога, що й при зміні прав); рух залишку — залишок як на сервері.
 */
export async function cancelOp(opId) {
  const box = readOutbox()
  const op = box.find((o) => o.opId === opId)
  if (!op || op.sending) return false
  writeOutbox(box.filter((o) => o !== op))
  if (!readOutbox().some((o) => o.error)) setStatus({ error: '' })
  if (op.type === 'stock') {
    applyRemote({ records: [], stock: [] }, { userId: op.userId, touch: [op.productId] })
    return true
  }
  const scope = scopeOfOp(op)
  const token = scope && getAccountToken(op.userId)
  if (!token) return true
  const net = scope.startsWith('net:') ? scope.slice(4) : null
  applyRemote(await pullAll(token, 0, scope), { userId: op.userId, replaceNets: net ? [net] : [] })
  return true
}

/** Область запису дії: мережа — net:id, оплати постачальникам — sup:мережа, решта — net:мережа запису; кошик — немає (особистий). */
function scopeOfOp(op) {
  if (op.collection === 'networks') return `net:${op.id}`
  if (op.collection === 'carts') return null
  const net = currentMap(BY_NAME.get(op.collection))?.get(op.id)?.networkId ?? op.networkId
  if (!net) return null
  return op.collection === 'supplierMoney' ? `sup:${net}` : `net:${net}`
}

/** Повторити зараз: зміни з помилкою — без тексту помилки, і одразу синхронізація. */
export function retryRejected() {
  const box = readOutbox()
  if (box.some((o) => o.error)) writeOutbox(box.map(({ error: _e, ...o }) => o))
  setStatus({ error: '' })
  return syncNow()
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
// сервер пінгує кожні 15 с (server/sync.js PING_MS); тиша довше 35 с — канал «завис» (проксі, сон ноутбука), перепідключаємось
const EVENTS_SILENT_MS = 35 * 1000

/*
 * «Є зміни на сервері» — для екранів, що беруть дані прямо з сервера, а не з копії на пристрої: журнал — «живий» канал сказав
 * «є зміни» або синхронізація принесла нове (onRemoteChange); запити працівників і робоче місце — сервер сказав саме про них
 * (onNoticeChange: подія changed з { notice: true }, server/sync.js announceScopes), а не про кожен продаж. Кілька поспіль — одним разом.
 */
function emitter() {
  const set = new Set()
  let timer = null
  return {
    fire: () => {
      clearTimeout(timer)
      timer = setTimeout(() => set.forEach((l) => l()), 300)
    },
    on: (listener) => {
      set.add(listener)
      return () => set.delete(listener)
    },
  }
}
const remote = emitter()
const notices = emitter()
const remoteChanged = remote.fire
/** Підписатися на «є зміни на сервері» (будь-які); → відписатися. */
export const onRemoteChange = remote.on
/** Підписатися на «змінились запити працівників / робоче місце»; → відписатися. */
export const onNoticeChange = notices.on

/**
 * «Живий» канал: токен входу в адресі НЕ передаємо (адреси осідають у журналах і історії) — спершу квиток на хвилину,
 * підписаний сервером (POST /api/sync/events-ticket з токеном у заголовку), з ним — EventSource. Квиток короткий і одноразовий,
 * тож після обриву EventSource сам не перепідключиться: закриваємо й за 5 с беремо новий квиток.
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
  apiFetch('/api/sync/events-ticket', { token, method: 'POST', body: {}, timeout: TICKET_TIMEOUT_MS }).then(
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
      source.addEventListener('changed', (event) => {
        alive()
        scheduleSync(150)
        remoteChanged()
        try {
          if (JSON.parse(event.data)?.notice) notices.fire()
        } catch {
          // зіпсоване повідомлення — лише синхронізація
        }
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

// запасний опит — завжди кожні 30 с (і щойно вікно знову активне): «живий» канал міг мовчки загубити подію (проксі, обрив);
// без змін pull порожній і дешевий (сервер не перечитує людей)
const POLL_MS = 30 * 1000
let lastPollAt = 0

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
  // запасний опит — кожні 30 с, навіть коли «живий» канал працює (щойно була синхронізація — пропускаємо)
  setInterval(() => {
    if (Date.now() - lastPollAt < POLL_MS - 2000) return
    syncNow()
  }, 10 * 1000)
  // канал мовчить довше 35 с (пінгів немає) — вважаємо обірваним і перепідключаємось
  setInterval(() => {
    if (events && Date.now() - lastEventAt > EVENTS_SILENT_MS) connectEvents({ force: true })
  }, 5 * 1000)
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
