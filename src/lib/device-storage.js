/**
 * Сховище даних на пристрої — IndexedDB замість localStorage для ВЕЛИКИХ даних (рішення власника 2026-11-19).
 *
 * Навіщо: localStorage браузера — близько 5–10 МБ на сайт, а товари, чеки, зміни, покупці й черга синхронізації
 * ростуть постійно. Закінчилось місце — запис мовчки не вдається, і зміна чи чек на цьому пристрої губляться.
 * IndexedDB — сотні мегабайт і більше, запис не гальмує екран.
 *
 * Як: модулі даних і далі пишуть через localStorage.getItem / setItem / removeItem (64 місця в коді й перехоплення
 * синхронізації lib/sync.js лишаються як є). Тут для ВЕЛИКИХ ключів (isBulkKey) ці виклики перенаправлено:
 *   читання — з пам’яті (миттєво, як було);
 *   запис   — у пам’ять одразу і в IndexedDB (транзакція `strict`: дані на диску, перш ніж вважаємо записаним);
 *   інші вкладки й вікна — дізнаються через BroadcastChannel (лише які ключі, ПІСЛЯ запису на диск: рядок на мегабайти
 *                          не копіюємо в кожну вкладку), читають новий стан з IndexedDB і отримують звичну подію `storage`.
 *
 * ПОЗАПИСНО (власник 2026-12-06: офлайн «очень быстро… и чтобы не нагружать»): колекція — масив записів з id (товари,
 * документи, покупці…; черга синхронізації — за opId) — лежить у сховищі `rows` ОКРЕМИМИ записами [ключ, id] → { pos, json },
 * а не одним рядком на мегабайти. Змінили ціну одного товару з 20 000 — на диск іде лише цей товар (і видалені — лише
 * видалення). Різницю рахуємо тут: рядок JSON кожного запису (lib/json-cache jsonOf — для незмінених об’єктів уже готовий)
 * проти того, що вже на диску. pos — порядок у масиві (новий — у кінець); порядок наявних змінився — переписуємо позиції.
 * У `kv` для такого ключа — позначка { rows: true }. Решта (не масив, записи без id, повтор id) — одним значенням, як раніше.
 *
 * Перший запуск — дані з localStorage переносяться в IndexedDB; з localStorage їх прибираємо лише ПІСЛЯ того, як
 * IndexedDB підтвердила запис. IndexedDB недоступна (старий браузер, заборонено) — працюємо як раніше, у localStorage.
 * Не вдалося записати (немає місця на диску) — сповіщення людині, дані лишаються в пам’яті, запис повторюється.
 *
 * Модуль має виконатися ПЕРШИМ (main.jsx), до будь-якого модуля даних; решта програми стартує після storageReady.
 */
import { jsonOf, parsedOf } from '@/lib/json-cache'

const DB_NAME = 'ebox-data'
const STORE = 'kv'
const ROWS = 'rows'
const CHANNEL = 'ebox-data'
const RETRY_MS = 5000

/** Великі ключі: колекції даних (lib/sync.js COLLECTIONS) і стан синхронізації. Решта (вхід, тема, ПІН) — у localStorage. */
const BULK_KEYS = new Set([
  'ebox.mock.networks',
  'ebox.mock.products',
  'ebox.mock.stockDocs',
  'ebox.mock.shifts',
  'ebox.mock.shiftsHistory',
  'ebox.mock.customers',
  'ebox.mock.carts',
  'ebox.mock.suppliers',
  'ebox.mock.supplierMoney',
])
const BULK_PREFIXES = ['ebox.sync.']

export function isBulkKey(key) {
  return typeof key === 'string' && (BULK_KEYS.has(key) || BULK_PREFIXES.some((prefix) => key.startsWith(prefix)))
}

const browser = typeof window !== 'undefined' && typeof Storage !== 'undefined'
let local = null
try {
  local = browser ? window.localStorage : null
} catch {
  local = null
}

/**
 * Позаписний ключ, рядок якого ще ніхто не читав: записи вже в пам’яті (rowState), а сам рядок складаємо під час першого читання.
 * Історія змін з чеками — десятки МБ, а касі на старті вона не потрібна.
 */
const NOT_JOINED = Symbol('not joined')
const memory = new Map() // ключ → рядок (те, що повертає getItem) або NOT_JOINED
/** Рядок ключа: складений раніше чи щойно; ключа немає — null. */
function readText(key) {
  const text = memory.get(key)
  if (text === undefined) return null
  if (text !== NOT_JOINED) return text
  const joined = joinRows(rowState.get(key).rows)
  memory.set(key, joined)
  return joined
}
/** Позаписні ключі: ключ → { rows: Map(id → { pos, json }), max } — те, що вже на диску (чи стоїть у черзі запису). */
const rowState = new Map()
let db = null
let active = false // true — великі ключі в IndexedDB; false — як раніше, у localStorage
/**
 * Що ще не записане в IndexedDB: ключ → { whole: рядок | null } (одним значенням; null — видалити)
 *   або { full: true } (позаписно, переписати всі записи ключа) або { puts: Map(id → { pos, json }), dels: Set(id) }.
 */
const pending = new Map()
let flushQueued = false
let retryTimer = null
let warned = false
const versions = new Map() // ключ → лічильник записів у цій вкладці (зміни з інших вкладок не перезаписують новіші свої)
const channel = browser && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null

/* ---------- позаписно: різниця й складання рядка ---------- */

const META = { rows: true }
const isMeta = (value) => Boolean(value) && typeof value === 'object' && value.rows === true
const rowRange = (key) => IDBKeyRange.bound([key, ''], [key, '￿'])

/** id запису для позаписного збереження: id, у черзі синхронізації — opId. */
function rowIdOf(record) {
  if (!record || typeof record !== 'object') return null
  const id = record.id ?? record.opId
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null
}

/** Значення рядка text ключа key → масив або null (тоді — одним значенням); чи в записів різні id — перевіряє queueRows. */
function listOf(key, text) {
  if (text.charCodeAt(0) !== 91) return null // не «[»
  let list = parsedOf(key, text)
  if (list === undefined) {
    try {
      list = JSON.parse(text)
    } catch {
      return null
    }
  }
  return Array.isArray(list) ? list : null
}

/** Найбільша позиція серед записів (-1 — порожньо); циклом — на 100 000 записів spread не годиться. */
function maxPos(rows) {
  let max = -1
  for (const row of rows.values()) if (row.pos > max) max = row.pos
  return max
}

/** Рядок колекції з записів у порядку pos (той самий вигляд, що JSON.stringify масиву). */
function joinRows(rows) {
  const list = [...rows.values()].sort((a, b) => a.pos - b.pos)
  return `[${list.map((r) => r.json).join(',')}]`
}

/**
 * Записати масив позаписно: різниця з тим, що вже на диску → черга (лише змінені, нові й видалені записи). Перший
 * позаписний запис ключа (був одним значенням чи його не було) — усі записи. → false — у записів немає різних id
 * (тоді ключ пишеться одним значенням). Один прохід по масиву (раніше — три: id, порядок, різниця; на 16 000 товарів
 * кожен запис коштував ~60 мс, власник 2026-12-06 «таблица не должна лагать»).
 */
function queueRows(key, list) {
  const state = rowState.get(key)
  const was = pending.get(key)
  const next = new Map()
  if (!state || was?.whole !== undefined || was?.full) {
    for (let i = 0; i < list.length; i++) {
      const id = rowIdOf(list[i])
      if (id === null || next.has(id)) return false
      next.set(id, { pos: i, json: jsonOf(list[i]) })
    }
    rowState.set(key, { rows: next, max: list.length - 1 })
    pending.set(key, { full: true })
    return true
  }
  const changed = []
  let matched = 0
  // ordered: наявні записи в тому самому порядку, а нові — лише в кінці (тоді позиції лишаються); інакше — 'reorder' і
  // другий прохід з позиціями всім заново; null — однакові id
  const pass = (ordered) => {
    next.clear()
    changed.length = 0
    matched = 0
    let max = state.max
    let last = -1
    let fresh = false
    for (let i = 0; i < list.length; i++) {
      const record = list[i]
      const id = rowIdOf(record)
      if (id === null || next.has(id)) return null
      const old = state.rows.get(id)
      if (old) {
        matched++
        if (ordered) {
          if (fresh || old.pos < last) return 'reorder'
          last = old.pos
        }
      } else fresh = true
      const json = jsonOf(record)
      const pos = ordered ? (old ? old.pos : ++max) : i
      const row = old && old.json === json && old.pos === pos ? old : { pos, json }
      next.set(id, row)
      if (row !== old) changed.push(id, row)
    }
    return ordered ? max : list.length - 1
  }
  let max = pass(true)
  if (max === 'reorder') max = pass(false)
  if (max === null) return false
  const puts = was?.puts ?? new Map()
  const dels = was?.dels ?? new Set()
  for (let i = 0; i < changed.length; i += 2) {
    puts.set(changed[i], changed[i + 1])
    dels.delete(changed[i])
  }
  // видалені: усі наявні знайшлись — нікого не видалили, перебирати не треба
  if (matched !== state.rows.size) {
    for (const id of state.rows.keys()) {
      if (next.has(id)) continue
      dels.add(id)
      puts.delete(id)
    }
  }
  rowState.set(key, { rows: next, max })
  if (puts.size || dels.size || was) pending.set(key, { puts, dels })
  return true
}

/* ---------- IndexedDB ---------- */

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE)
      if (!database.objectStoreNames.contains(ROWS)) database.createObjectStore(ROWS)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB заблокована іншою вкладкою'))
  })
}

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** Усе сховище: [ключ, значення] з kv і записи rows за ключами — у пам’ять і rowState. */
async function readAll(database) {
  const tx = database.transaction([STORE, ROWS], 'readonly')
  const kv = tx.objectStore(STORE)
  const rowsStore = tx.objectStore(ROWS)
  const [keys, values, rowKeys, rowValues] = await Promise.all([done(kv.getAllKeys()), done(kv.getAll()), done(rowsStore.getAllKeys()), done(rowsStore.getAll())])
  const grouped = new Map()
  rowKeys.forEach(([key, id], i) => {
    if (!grouped.has(key)) grouped.set(key, new Map())
    grouped.get(key).set(id, rowValues[i])
  })
  keys.forEach((key, i) => {
    const value = values[i]
    if (isMeta(value)) {
      const rows = grouped.get(key) ?? new Map()
      rowState.set(key, { rows, max: maxPos(rows) })
      memory.set(key, NOT_JOINED)
    } else {
      memory.set(key, value)
    }
  })
}

/** Один ключ з IndexedDB (інша вкладка записала): рядок або null; позаписний — ще й записи. */
async function readKey(key) {
  const tx = db.transaction([STORE, ROWS], 'readonly')
  const value = await done(tx.objectStore(STORE).get(key))
  if (!isMeta(value)) return { value: value === undefined ? null : value, rows: null }
  const rowsStore = tx.objectStore(ROWS)
  const range = rowRange(key)
  const [ids, list] = await Promise.all([done(rowsStore.getAllKeys(range)), done(rowsStore.getAll(range))])
  const rows = new Map(ids.map(([, id], i) => [id, list[i]]))
  return { value: joinRows(rows), rows }
}

/** Записати пакет [ключ, що записати] однією транзакцією; проміс — коли дані на диску. */
function writeBatch(batch) {
  return new Promise((resolve, reject) => {
    let tx
    try {
      tx = db.transaction([STORE, ROWS], 'readwrite', { durability: 'strict' })
    } catch {
      tx = db.transaction([STORE, ROWS], 'readwrite')
    }
    const kv = tx.objectStore(STORE)
    const rows = tx.objectStore(ROWS)
    for (const [key, change] of batch) {
      if (change.whole !== undefined) {
        // одним значенням (чи видалити): позаписні записи цього ключа (якщо він був позаписним) — геть
        if (change.wasRows) rows.delete(rowRange(key))
        if (change.whole === null) kv.delete(key)
        else kv.put(change.whole, key)
      } else if (change.full) {
        rows.delete(rowRange(key))
        kv.put(META, key)
        for (const [id, row] of rowState.get(key)?.rows ?? []) rows.put(row, [key, id])
      } else {
        // позначка { rows } уже на диску (її записав перший, повний запис ключа)
        for (const id of change.dels) rows.delete([key, id])
        for (const [id, row] of change.puts) rows.put(row, [key, id])
      }
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('Запис перервано'))
    tx.onerror = () => reject(tx.error ?? new Error('Не вдалося записати'))
  })
}

/** Записати все, що чекає, одним пакетом (кілька записів за один такт — одна транзакція). */
function flush() {
  flushQueued = false
  if (!pending.size || !db) return
  const batch = [...pending]
  pending.clear()
  writeBatch(batch).then(
    () => {
      warned = false
      notifyOthers(batch.map(([key]) => key))
    },
    (error) => {
      // не губимо: повертаємо в чергу (якщо за цей час не записали новіше) і пробуємо ще раз; позаписні — цілком
      // (частина пакета могла не записатись, а різниця вже порахована від нового стану)
      for (const [key, change] of batch) {
        if (pending.has(key)) {
          if (pending.get(key).whole === undefined) pending.set(key, { full: true })
          continue
        }
        pending.set(key, change.whole !== undefined ? { ...change, wasRows: true } : { full: true })
      }
      clearTimeout(retryTimer)
      retryTimer = setTimeout(flush, RETRY_MS)
      warn(error)
    }
  )
}

function scheduleFlush(key) {
  versions.set(key, (versions.get(key) ?? 0) + 1)
  if (!flushQueued) {
    flushQueued = true
    queueMicrotask(flush)
  }
}

/** Записати значення ключа: масив записів з id — позаписно, інакше — одним значенням (null — видалити). */
function queueWrite(key, text) {
  const list = text === null ? null : listOf(key, text)
  if (!list || !queueRows(key, list)) {
    // був позаписним (на диску чи в черзі) — його записи треба прибрати
    const wasRows = rowState.delete(key) || Boolean(pending.get(key)?.wasRows) || (pending.has(key) && pending.get(key).whole === undefined)
    pending.set(key, { whole: text, wasRows })
  }
  scheduleFlush(key)
}

function warn(error) {
  console.error('device-storage: не вдалося зберегти дані на пристрої', error)
  if (warned) return
  warned = true
  const full = error?.name === 'QuotaExceededError'
  import('@/lib/notices').then(({ showNotice }) =>
    showNotice({
      title: full ? 'На пристрої закінчилось місце' : 'Не вдалося зберегти дані на пристрої',
      text: full
        ? 'Звільніть місце на диску — EBox збереже зміни сам, щойно воно з’явиться. Поки не закривайте програму.'
        : 'EBox спробує ще раз за кілька секунд. Поки не закривайте програму.',
    })
  )
}

/* ---------- перехоплення localStorage для великих ключів ---------- */

/** Іншим вкладкам: ці ключі вже записано в IndexedDB — прочитайте звідти. */
function notifyOthers(keys) {
  try {
    channel?.postMessage({ keys })
  } catch (error) {
    console.error('device-storage: не вдалося повідомити інші вкладки', error)
  }
}

/**
 * Інша вкладка записала ключі — читаємо їх з IndexedDB у пам’ять і кажемо модулям подією `storage`. Свій запис цього
 * ключа, ще не записаний чи зроблений уже після початку читання, — новіший: його не перезаписуємо (він сам прийде іншим).
 * Позаписний ключ — і його записи (rowState): наступна різниця цієї вкладки рахується від того, що справді на диску.
 */
function reloadKeys(keys) {
  if (!db || !keys.length) return
  for (const key of keys) {
    const version = versions.get(key) ?? 0
    readKey(key).then(
      ({ value, rows }) => {
        if (pending.has(key) || (versions.get(key) ?? 0) !== version) return
        // рядок ще ніхто не читав — не складаємо його лише для порівняння, просто беремо новий
        const same = memory.get(key) !== NOT_JOINED && (value === null ? !memory.has(key) : memory.get(key) === value)
        if (rows) rowState.set(key, { rows, max: maxPos(rows) })
        else rowState.delete(key)
        if (same) return
        if (value === null) memory.delete(key)
        else memory.set(key, value)
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: local }))
      },
      (error) => console.error('device-storage: не вдалося прочитати зміни іншої вкладки', error)
    )
  }
}

if (browser && local && !globalThis.__eboxDeviceStorage) {
  globalThis.__eboxDeviceStorage = true
  const proto = Storage.prototype
  const native = { get: proto.getItem, set: proto.setItem, remove: proto.removeItem }
  globalThis.__eboxLocalNative = native
  proto.getItem = function getItem(key) {
    if (active && this === local && isBulkKey(key)) return readText(key)
    return native.get.call(this, key)
  }
  proto.setItem = function setItem(key, value) {
    if (active && this === local && isBulkKey(key)) {
      const text = String(value)
      if (readText(key) === text) return
      memory.set(key, text)
      queueWrite(key, text)
      return
    }
    return native.set.call(this, key, value)
  }
  proto.removeItem = function removeItem(key) {
    if (active && this === local && isBulkKey(key)) {
      if (!memory.has(key)) return
      memory.delete(key)
      queueWrite(key, null)
      return
    }
    return native.remove.call(this, key)
  }
}

// інша вкладка / вікно змінили великі ключі — оновлюємо пам’ять і кажемо модулям звичною подією `storage`
if (channel) {
  channel.onmessage = ({ data }) => {
    if (!active || !data) return
    if (Array.isArray(data.keys)) {
      reloadKeys(data.keys.filter(isBulkKey))
      return
    }
    // вкладка зі старою версією програми — значення в самому повідомленні
    if (!isBulkKey(data.key)) return
    if (data.value === null) memory.delete(data.key)
    else memory.set(data.key, data.value)
    rowState.delete(data.key)
    window.dispatchEvent(new StorageEvent('storage', { key: data.key, newValue: data.value, storageArea: local }))
  }
}

// вкладку ховають / закривають — записати все, що чекає, негайно
if (browser) {
  const now = () => {
    if (flushQueued || pending.size) flush()
  }
  window.addEventListener('pagehide', now)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && now())
}

/* ---------- запуск і перенесення ---------- */

async function start() {
  if (!browser || !local || typeof indexedDB === 'undefined') return
  try {
    // IndexedDB на телефоні буває недоступна лише в першу мить запуску (Safari: «з’єднання втрачено, оновіть сторінку»);
    // тоді сторінка показувала порожні дані — «Магазин не знайдено», поки не оновиш (власник 2026-12-05). Пробуємо ще двічі.
    for (let attempt = 1; ; attempt++) {
      try {
        db = await openDb()
        await readAll(db)
        break
      } catch (error) {
        try {
          db?.close()
        } catch {
          // і так закрита
        }
        db = null
        memory.clear()
        rowState.clear()
        if (attempt >= 3) throw error
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt))
      }
    }

    // перший запуск: великі ключі з localStorage → IndexedDB (те, що вже є в IndexedDB, новіше — його лишаємо)
    const native = globalThis.__eboxLocalNative
    const moved = []
    const toWrite = []
    for (let i = 0; i < local.length; i++) {
      const key = local.key(i)
      if (!isBulkKey(key)) continue
      moved.push(key)
      if (memory.has(key)) continue
      const value = native.get.call(local, key)
      if (value === null) continue
      memory.set(key, value)
      toWrite.push([key, { whole: value }])
    }
    if (toWrite.length) await writeBatch(toWrite)
    // IndexedDB підтвердила — старі копії з localStorage прибираємо (звільняє місце для входу й налаштувань)
    for (const key of moved) native.remove.call(local, key)
    active = true

    // просимо браузер не стирати дані, коли на диску мало місця (без запитання в Chrome / Edge / програмі для Windows)
    navigator.storage?.persist?.().catch(() => {})
  } catch (error) {
    active = false
    console.warn('device-storage: IndexedDB недоступна — дані лишаються в localStorage', error)
  }
}

/** Проміс: сховище готове (дані прочитано, перенесення завершено). Програму запускаємо після нього. */
export const storageReady = start()

/** Для перевірок: де зараз великі дані. */
export function storageMode() {
  return active ? 'indexeddb' : 'localstorage'
}

/** Для перевірок: які ключі лежать позаписно і скільки в них записів. */
export function rowKeys() {
  return Object.fromEntries([...rowState].map(([key, s]) => [key, s.rows.size]))
}
