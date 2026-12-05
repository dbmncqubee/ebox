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
 * Перший запуск — дані з localStorage переносяться в IndexedDB; з localStorage їх прибираємо лише ПІСЛЯ того, як
 * IndexedDB підтвердила запис. IndexedDB недоступна (старий браузер, заборонено) — працюємо як раніше, у localStorage.
 * Не вдалося записати (немає місця на диску) — сповіщення людині, дані лишаються в пам’яті, запис повторюється.
 *
 * Модуль має виконатися ПЕРШИМ (main.jsx), до будь-якого модуля даних; решта програми стартує після storageReady.
 */

const DB_NAME = 'ebox-data'
const STORE = 'kv'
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
/** Прибрані колекції («Звіти», «Фінанси»): що лишилося на пристрої — стираємо при запуску (dropRemoved). */
const REMOVED_KEYS = ['ebox.mock.reports', 'ebox.mock.expenses']
for (const key of REMOVED_KEYS) BULK_KEYS.add(key)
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

const memory = new Map()
let db = null
let active = false // true — великі ключі в IndexedDB; false — як раніше, у localStorage
const pending = new Map() // ключ → значення (рядок) або null (видалити), ще не записане в IndexedDB
let flushQueued = false
let retryTimer = null
let warned = false
const versions = new Map() // ключ → лічильник записів у цій вкладці (зміни з інших вкладок не перезаписують новіші свої)
const channel = browser && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null

/* ---------- IndexedDB ---------- */

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB заблокована іншою вкладкою'))
  })
}

function readAll(database) {
  return new Promise((resolve, reject) => {
    const store = database.transaction(STORE, 'readonly').objectStore(STORE)
    const keys = store.getAllKeys()
    const values = store.getAll()
    values.onsuccess = () => resolve(keys.result.map((key, i) => [key, values.result[i]]))
    values.onerror = () => reject(values.error)
  })
}

/** Записати пакет [ключ, значення | null] однією транзакцією; проміс — коли дані на диску. */
function writeBatch(batch) {
  return new Promise((resolve, reject) => {
    let tx
    try {
      tx = db.transaction(STORE, 'readwrite', { durability: 'strict' })
    } catch {
      tx = db.transaction(STORE, 'readwrite')
    }
    const store = tx.objectStore(STORE)
    for (const [key, value] of batch) {
      if (value === null) store.delete(key)
      else store.put(value, key)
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
      // не губимо: повертаємо в чергу (якщо за цей час не записали новіше) і пробуємо ще раз
      for (const [key, value] of batch) if (!pending.has(key)) pending.set(key, value)
      clearTimeout(retryTimer)
      retryTimer = setTimeout(flush, RETRY_MS)
      warn(error)
    }
  )
}

function queueWrite(key, value) {
  versions.set(key, (versions.get(key) ?? 0) + 1)
  pending.set(key, value)
  if (!flushQueued) {
    flushQueued = true
    queueMicrotask(flush)
  }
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
 */
function reloadKeys(keys) {
  if (!db || !keys.length) return
  let store
  try {
    store = db.transaction(STORE, 'readonly').objectStore(STORE)
  } catch (error) {
    console.error('device-storage: не вдалося прочитати зміни іншої вкладки', error)
    return
  }
  for (const key of keys) {
    const version = versions.get(key) ?? 0
    const request = store.get(key)
    request.onsuccess = () => {
      if (pending.has(key) || (versions.get(key) ?? 0) !== version) return
      const value = request.result === undefined ? null : request.result
      if (value === null ? !memory.has(key) : memory.get(key) === value) return
      if (value === null) memory.delete(key)
      else memory.set(key, value)
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: local }))
    }
  }
}

if (browser && local && !globalThis.__eboxDeviceStorage) {
  globalThis.__eboxDeviceStorage = true
  const proto = Storage.prototype
  const native = { get: proto.getItem, set: proto.setItem, remove: proto.removeItem }
  globalThis.__eboxLocalNative = native
  proto.getItem = function getItem(key) {
    if (active && this === local && isBulkKey(key)) return memory.has(key) ? memory.get(key) : null
    return native.get.call(this, key)
  }
  proto.setItem = function setItem(key, value) {
    if (active && this === local && isBulkKey(key)) {
      const text = String(value)
      if (memory.get(key) === text) return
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
        for (const [key, value] of await readAll(db)) memory.set(key, value)
        break
      } catch (error) {
        try {
          db?.close()
        } catch {
          // і так закрита
        }
        db = null
        memory.clear()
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
      toWrite.push([key, value])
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
export const storageReady = start().then(dropRemoved)

function dropRemoved() {
  if (local) for (const key of REMOVED_KEYS) local.removeItem(key)
}

/** Для перевірок: де зараз великі дані. */
export function storageMode() {
  return active ? 'indexeddb' : 'localstorage'
}
