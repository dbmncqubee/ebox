/**
 * Фото товарів — окремими файлами (рішення власника 2026-11-18; сервер — server/photos.js).
 *
 * У товарі фото — рядок «ph:<sha256>» (старі товари — data-URL, працюють як раніше й переводяться у файли самі).
 * На пристрої байти фото лежать в IndexedDB (ebox-photos): нове фото видно одразу й без інтернету, а на сервер
 * воно йде чергою (pending) на сервер ПІСЛЯ записів товарів і паралельно (рішення власника 2026-11-20: товар — на
 * сервер одразу, не чекаючи тисяч фото після завантаження з Excel); інший пристрій, що отримав товар раніше за
 * фото, дотягне фото за хвилину (cachePhotos повторює 404). Показ: <ProductPhoto> (components/product-photo.jsx) → usePhotoSrc.
 *
 * Офлайн (рішення власника 2026-11-20: «офлайн — уся база всіх мереж, усі товари й усі фото»): після кожної
 * синхронізації пристрій сам завантажує в ebox-photos УСІ фото всіх товарів усіх своїх мереж (cachePhotos) і
 * показує їх звідти — без інтернету фото видно так само. Фото, якого на пристрої ще немає, — з сервера.
 */
import { useSyncExternalStore } from 'react'

import { API_BASE, ApiError, OFFLINE_MESSAGE } from '@/lib/api'

const PREFIX = 'ph:'

/*
 * Відповідь сервера, тіло якої не читаємо («фото не знайдено», помилка), треба ЗАКРИТИ: інакше Chromium тримає під кожну
 * таку відповідь канал даних — кілька МБ пам’яті Windows, — доки до неї не дійде збирач сміття. Власник 2026-12-03 («фото не
 * завантажуються»): після переїзду сервера 19 тисяч відповідей «фото не знайдено» за 6 хвилин з’їдали всю пам’ять
 * комп’ютера, вікно програми гасло й запускалось знову — і так по колу, а до справжніх фото черга не доходила.
 */
const closeBody = (res) => {
  try {
    res?.body?.cancel().catch(() => {})
  } catch {
    // тіло вже прочитане
  }
}
const REF_RE = /^ph:[0-9a-f]{64}$/

export const isPhotoRef = (value) => typeof value === 'string' && REF_RE.test(value)
export const isLegacyPhoto = (value) => typeof value === 'string' && value.startsWith('data:image/')
/** Фото товару — посилання «ph:…» або старий data-URL. */
export const isPhoto = (value) => isPhotoRef(value) || isLegacyPhoto(value)

/*
 * ---------- IndexedDB ----------
 * ebox-photos (v1): blobs (id → Blob), pending (id → true — ще не на сервері).
 * ebox-photos-archive (v1, 2026-12-02; окрема база, щоб не піднімати версію ebox-photos — інакше нова вкладка чекала б, поки
 * закриють стару): archive (id → сильно стиснене фото, коли «Фото товарів без інтернету» вимкнено), lite (id → true —
 * фото в blobs, повернуте з архіву стисненим; щойно буде зв’язок, його замінить оригінал із сервера).
 * ebox-photos-thumbs (v1, 2026-12-02; окрема база з тієї ж причини): thumbs (id → мініатюра 96×96 для рядків таблиць і списків).
 */

const DATABASES = { 'ebox-photos': ['blobs', 'pending'], 'ebox-photos-archive': ['archive', 'lite'], 'ebox-photos-thumbs': ['thumbs'] }
const dbOfStore = (store) =>
  store === 'archive' || store === 'lite' ? 'ebox-photos-archive' : store === 'thumbs' ? 'ebox-photos-thumbs' : 'ebox-photos'
const dbPromises = new Map()
function openDb(name = 'ebox-photos') {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Немає IndexedDB'))
  if (!dbPromises.has(name)) {
    const promise = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => {
        for (const store of DATABASES[name]) request.result.createObjectStore(store)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch((err) => {
      dbPromises.delete(name)
      throw err
    })
    dbPromises.set(name, promise)
  }
  return dbPromises.get(name)
}

async function idb(store, mode, run) {
  const db = await openDb(dbOfStore(store))
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const request = run(tx.objectStore(store))
    tx.oncomplete = () => resolve(request?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/* ---------- адреси для показу ---------- */

const localUrls = new Map() // id → blob: URL (фото з цього пристрою)
const localIds = new Set() // id фото, байти яких є на пристрої (ebox-photos/blobs)
const loadingUrls = new Set()
const listeners = new Set()
let version = 0
const emitNow = () => {
  version++
  listeners.forEach((l) => l())
}
// багато фото поспіль (завантаження з Excel) — одне оновлення показу на 150 мс, а не на кожне фото
let emitTimer = null
const emit = () => {
  emitTimer ??= setTimeout(() => {
    emitTimer = null
    emitNow()
  }, 150)
}

/** blob: URL фото з пристрою — створюється, коли фото вперше показують (не всі одразу). */
function ensureLocalUrl(id) {
  if (localUrls.has(id) || loadingUrls.has(id)) return
  loadingUrls.add(id)
  idb('blobs', 'readonly', (s) => s.get(id))
    .then((blob) => {
      if (blob) localUrls.set(id, URL.createObjectURL(blob))
      else localIds.delete(id)
      emit()
    })
    .catch(() => {
      localIds.delete(id)
      emit()
    })
    .finally(() => loadingUrls.delete(id))
}

/* ---------- архів (налаштування «Фото товарів без інтернету» вимкнено) ---------- */

const archiveIds = new Set() // id фото в архіві (ebox-photos-archive/archive): сильно стиснені, програма їх не показує, поки є інтернет
const archiveUrls = new Map() // id → blob: URL стисненого фото (лише коли воно знадобилось: немає інтернету / сервер не дав)
const loadingArchive = new Set()
const liteIds = new Set() // id фото в blobs, повернутих з архіву (стиснені): щойно буде зв’язок — замінюємо оригіналом
const pendingIds = new Set() // id фото, які ще не на сервері (їх НІКОЛИ не стискаємо: оригінал лише тут)
const unreachable = new Set() // id фото, яке сервер зараз не віддав (немає зв’язку) — показуємо з архіву

function ensureArchiveUrl(id) {
  if (archiveUrls.has(id) || loadingArchive.has(id)) return
  loadingArchive.add(id)
  idb('archive', 'readonly', (s) => s.get(id))
    .then((blob) => {
      if (blob) archiveUrls.set(id, URL.createObjectURL(blob))
      else archiveIds.delete(id)
      emit()
    })
    .catch(() => {
      archiveIds.delete(id)
      emit()
    })
    .finally(() => loadingArchive.delete(id))
}

/* ---------- є зв’язок із сервером? (без інтернету фото з архіву) ---------- */

let syncOnline = true
const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false
const isOffline = () => !browserOnline() || !syncOnline
/** lib/sync.js: чи відповідає сервер (немає — фото з архіву, якщо налаштування вимкнено). */
export function setPhotosOnline(online) {
  if (syncOnline === Boolean(online)) return
  syncOnline = Boolean(online)
  if (syncOnline) unreachable.clear()
  emit()
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    unreachable.clear()
    emit()
  })
  window.addEventListener('offline', () => emit())
}

/**
 * <img> не завантажив фото (немає зв’язку): є копія в архіві — далі показуємо її (→ true), інакше false.
 * components/product-photo.jsx.
 */
export function photoFailed(value) {
  if (!isPhotoRef(value)) return false
  const id = value.slice(PREFIX.length)
  if (!archiveIds.has(id) || unreachable.has(id)) return false
  unreachable.add(id)
  emit()
  return true
}

/**
 * Адреса для <img>: data-URL — як є; «ph:…» — з пристрою (є там — завжди звідти, і без інтернету) або з сервера;
 * немає зв’язку, а фото лише в архіві (налаштування вимкнено) — стиснена копія з архіву: id фото — його sha256, тож
 * копія завжди саме того фото, що зараз у товарі (товару змінили фото — це вже інший id, і старе не покажеться).
 */
export function photoSrc(value) {
  if (!value) return ''
  if (!isPhotoRef(value)) return value
  const id = value.slice(PREFIX.length)
  const local = localUrls.get(id)
  if (local) return local
  if (localIds.has(id)) {
    // байти на пристрої — мить, поки відкриваємо; з сервера не беремо (без інтернету була б порожнеча)
    ensureLocalUrl(id)
    return ''
  }
  if (archiveIds.has(id) && (isOffline() || unreachable.has(id))) {
    const archived = archiveUrls.get(id)
    if (archived) return archived
    ensureArchiveUrl(id)
    return ''
  }
  return `${API_BASE}/api/photos/${id}`
}

const subscribePhotos = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Адреса фото для <img>; перемальовується лише тоді, коли змінилась адреса САМЕ цього фото (а не будь-якого). */
export function usePhotoSrc(value) {
  return useSyncExternalStore(subscribePhotos, () => photoSrc(value))
}

/* ---------- мініатюри для списків (рішення власника 2026-12-02: «товар з’являється миттєво») ---------- */

/*
 * Рядок таблиці показує фото 40×40, а саме фото — до 800px: щоразу розпаковувати його заради квадратика — помітна затримка
 * (спершу порожньо, потім фото «вискакує»), а на прокрутці — блимання. Тому для кожного фото один раз готуємо мініатюру
 * 96×96 (≈3 КБ, фонові потоки lib/thumb-worker.js) і зберігаємо в ebox-photos-thumbs. Мініатюри всіх фото на пристрої
 * готуються у фоні після синхронізації (fillThumbs); фото, якого на пристрої немає (налаштування «Фото товарів без
 * інтернету» вимкнено), — коли рядок з ним уперше видно.
 *
 * Запуск (власник 2026-12-06: «очень долго прогружается таблица фото… грузились асинхронно частями»): раніше ВСІ мініатюри
 * читались у пам’ять до показу першої (≈0,3 мс на кожну — 8 000 фото ≈ 2,5 с таблиці без фото, а потім усі «вискакували»).
 * Тепер під час запуску — лише список номерів мініатюр (thumbIds, мілісекунди), рядки на екрані читають свої мініатюри
 * ОДНИМ запитом до бази на всі рядки кадру (readThumbs), а решта дочитується пачками, коли сторінка вільна.
 */
const THUMB_SIDE = 96
const thumbUrls = new Map() // id → blob: URL мініатюри
const thumbIds = new Set() // id мініатюр, що лежать у базі (адреса — у thumbUrls, щойно прочитана)
const thumbFailed = new Map() // id → коли не вдалося (фото ще немає ні тут, ні на сервері) — тоді показуємо як раніше
const THUMB_RETRY_MS = 60 * 1000
let thumbsReady = false // список мініатюр із бази вже є (до того — мить після запуску — рядок без фото, а не літери)
const thumbListeners = new Set()
let thumbEmitTimer = null
const emitThumbs = () => {
  thumbEmitTimer ??= setTimeout(() => {
    thumbEmitTimer = null
    thumbListeners.forEach((l) => l())
  }, 16)
}

/** Запуск: лише номери мініатюр (без самих файлів) — рядки одразу знають, що їхня мініатюра є. */
async function loadThumbIds() {
  try {
    const db = await openDb('ebox-photos-thumbs')
    const keys = await new Promise((resolve, reject) => {
      const request = db.transaction('thumbs', 'readonly').objectStore('thumbs').getAllKeys()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    for (const id of keys) thumbIds.add(id)
  } catch {
    // немає сховища — фото як раніше, повнорозмірні
  }
  thumbsReady = true
  emitThumbs()
  if (lastRefs) fillThumbs(refIds(lastRefs))
  scheduleThumbIdle()
}
if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') loadThumbIds()
else thumbsReady = true

// мініатюри, які просили рядки цього кадру, — одним запитом до бази (не по одному)
const thumbReads = new Set()
const thumbReading = new Set()
let thumbReadQueued = false
function readThumb(id) {
  if (thumbUrls.has(id) || thumbReading.has(id)) return
  thumbReads.add(id)
  if (thumbReadQueued) return
  thumbReadQueued = true
  // після поточного кадру рендеру: усі рядки, що з’явились разом, — в одній пачці
  setTimeout(flushThumbReads, 0)
}
async function flushThumbReads() {
  thumbReadQueued = false
  const ids = [...thumbReads]
  thumbReads.clear()
  if (!ids.length) return
  await readThumbs(ids)
  // рядки на екрані чекають саме цих мініатюр — показуємо одразу, не чекаючи спільного таймера
  if (thumbEmitTimer) clearTimeout(thumbEmitTimer)
  thumbEmitTimer = null
  thumbListeners.forEach((l) => l())
}
/** Мініатюри з бази → адреси в пам’яті (одна транзакція). */
async function readThumbs(ids) {
  ids = ids.filter((id) => !thumbUrls.has(id) && !thumbReading.has(id))
  if (!ids.length) return
  ids.forEach((id) => thumbReading.add(id))
  try {
    const db = await openDb('ebox-photos-thumbs')
    const blobs = await new Promise((resolve, reject) => {
      const store = db.transaction('thumbs', 'readonly').objectStore('thumbs')
      const out = new Array(ids.length)
      let left = ids.length
      ids.forEach((id, i) => {
        const request = store.get(id)
        request.onsuccess = () => {
          out[i] = request.result
          if (--left === 0) resolve(out)
        }
        request.onerror = () => reject(request.error)
      })
    })
    ids.forEach((id, i) => {
      if (thumbUrls.has(id)) return
      if (blobs[i]) thumbUrls.set(id, URL.createObjectURL(blobs[i]))
      else thumbIds.delete(id) // мініатюри вже немає (видалили) — зробимо заново
    })
  } catch {
    ids.forEach((id) => thumbIds.delete(id))
  } finally {
    ids.forEach((id) => thumbReading.delete(id))
  }
  emitThumbs()
}

// решта мініатюр — у пам’ять пачками, коли сторінка вільна (прокрутка й пошук далі — одразу з фото)
const THUMB_IDLE_BATCH = 40 // ≈0,3 мс на мініатюру — пачка ≈10 мс, не помітно навіть під час прокрутки
let thumbIdleQueued = false
const onIdle = (run) =>
  typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: 2000 }) : setTimeout(() => run(null), 50)
function scheduleThumbIdle() {
  if (thumbIdleQueued) return
  thumbIdleQueued = true
  // перші секунди після запуску — сторінці (синхронізація, перший показ), потім пачки
  setTimeout(() => onIdle(thumbIdleStep), 1500)
}
async function thumbIdleStep() {
  const batch = []
  for (const id of thumbIds) {
    if (!thumbUrls.has(id) && !thumbReading.has(id)) batch.push(id)
    if (batch.length >= THUMB_IDLE_BATCH) break
  }
  if (!batch.length) {
    thumbIdleQueued = false
    return
  }
  await readThumbs(batch)
  onIdle(thumbIdleStep)
}

// черга: видимі рядки — першими (останній запит — найперший: на прокрутці важливе те, що на екрані зараз), потім фон
const thumbVisible = []
const thumbBackground = []
const thumbQueued = new Map() // id → 'visible' | 'background' | 'busy'
let thumbBusy = 0
// кілька фонових потоків: мініатюри фото, яких ще немає (після Excel, нові фото з сервера), готуються в рази швидше
const CORES = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4
const THUMB_WORKERS = Math.max(1, Math.min(4, Math.floor(CORES / 2)))
const THUMB_PARALLEL = THUMB_WORKERS * 2

function requestThumb(id, visible) {
  if (thumbUrls.has(id) || thumbIds.has(id)) return
  const state = thumbQueued.get(id)
  if (state && (state !== 'background' || !visible)) return
  if (state) {
    // було в черзі фону, а тепер його видно — наперед
    const at = thumbBackground.indexOf(id)
    if (at >= 0) thumbBackground.splice(at, 1)
  }
  thumbQueued.set(id, visible ? 'visible' : 'background')
  ;(visible ? thumbVisible : thumbBackground).push(id)
  queueMicrotask(pumpThumbs)
}

function pumpThumbs() {
  while (thumbBusy < THUMB_PARALLEL && (thumbVisible.length || thumbBackground.length)) {
    const id = thumbVisible.length ? thumbVisible.pop() : thumbBackground.shift()
    thumbQueued.set(id, 'busy')
    thumbBusy++
    makeThumb(id).finally(() => {
      thumbBusy--
      thumbQueued.delete(id)
      pumpThumbs()
    })
  }
}

const thumbWorkers = [] // { worker, busy }
let thumbWorkerBroken = false
let thumbJob = 0
const thumbJobs = new Map() // номер → { resolve, reject }

function thumbWorkerSlot() {
  if (thumbWorkerBroken || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null
  // найменш завантажений потік; усі зайняті, а ще можна — новий
  let slot = thumbWorkers.reduce((best, s) => (!best || s.busy < best.busy ? s : best), null)
  if ((!slot || slot.busy > 0) && thumbWorkers.length < THUMB_WORKERS) {
    try {
      const worker = new Worker(new URL('./thumb-worker.js', import.meta.url), { type: 'module' })
      slot = { worker, busy: 0 }
      const own = slot
      worker.onmessage = ({ data }) => {
        const job = thumbJobs.get(data.id)
        thumbJobs.delete(data.id)
        own.busy--
        if (data.error) job?.reject(new Error(data.error))
        else job?.resolve(data.blob)
      }
      worker.onerror = () => {
        thumbWorkerBroken = true
        for (const s of thumbWorkers) s.worker.terminate()
        thumbWorkers.length = 0
        for (const job of thumbJobs.values()) job.reject(new Error('worker'))
        thumbJobs.clear()
      }
      thumbWorkers.push(slot)
    } catch {
      thumbWorkerBroken = !thumbWorkers.length
    }
  }
  return thumbWorkers.length ? slot : null
}

/** Мініатюра з фото: у фонових потоках; немає потоків (старий браузер) — на сторінці. → Blob. Також для таблиці перевірки
 * «Завантаження з Excel» (фото з архіву ще не збережені): 40px-квадрат замість розкодування повного фото на сторінці. */
export async function shrinkToThumb(blob) {
  const slot = thumbWorkerSlot()
  if (slot) {
    const id = ++thumbJob
    slot.busy++
    return new Promise((resolve, reject) => {
      thumbJobs.set(id, { resolve, reject })
      slot.worker.postMessage({ id, blob, side: THUMB_SIDE })
    })
  }
  const bitmap = await createImageBitmap(blob)
  const edge = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = THUMB_SIDE
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, (bitmap.width - edge) / 2, (bitmap.height - edge) / 2, edge, edge, 0, 0, THUMB_SIDE, THUMB_SIDE)
  bitmap.close?.()
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/webp', 0.82))
}

// готові мініатюри — у базу пачками (одна транзакція на кілька десятків)
const thumbWrites = new Map()
let thumbWriteTimer = null
function saveThumb(id, blob) {
  thumbWrites.set(id, blob)
  thumbWriteTimer ??= setTimeout(() => {
    thumbWriteTimer = null
    const batch = [...thumbWrites]
    thumbWrites.clear()
    txRun(['thumbs'], (tx) => batch.forEach(([key, value]) => tx.objectStore('thumbs').put(value, key))).catch(() => {})
  }, 500)
}

/** Байти фото для мініатюри: з пристрою, з архіву, а якщо можна (видимий рядок) — з сервера. → Blob | null */
async function thumbSource(id) {
  if (localIds.has(id)) {
    const blob = await idb('blobs', 'readonly', (s) => s.get(id)).catch(() => null)
    if (blob) return blob
  }
  if (!isOffline() && !missingNow(id)) {
    try {
      const res = await fetch(`${API_BASE}/api/photos/${id}`)
      if (res.ok) return await res.blob()
      closeBody(res)
      if (res.status === 404) noteMissing(id)
    } catch {
      // немає зв’язку — з архіву
    }
  }
  if (archiveIds.has(id)) return (await idb('archive', 'readonly', (s) => s.get(id)).catch(() => null)) ?? null
  return null
}

async function makeThumb(id) {
  if (thumbUrls.has(id)) return
  try {
    const source = await thumbSource(id)
    if (!source) throw new Error('немає фото')
    const thumb = await shrinkToThumb(source)
    if (thumbUrls.has(id)) return
    thumbUrls.set(id, URL.createObjectURL(thumb))
    thumbIds.add(id)
    thumbFailed.delete(id)
    saveThumb(id, thumb)
  } catch {
    thumbFailed.set(id, Date.now())
  }
  emitThumbs()
}

/**
 * Мініатюри всіх фото, що є на пристрої (після кожного завантаження фото, cachePhotos), — у фоні, щоб будь-який рядок
 * будь-якої таблиці відкривався з фото одразу; мініатюри фото, яких у товарах уже немає, — геть.
 */
function fillThumbs(ids) {
  if (!thumbsReady) return
  const wanted = new Set(ids)
  for (const id of ids) {
    if (!thumbUrls.has(id) && !thumbIds.has(id) && (localIds.has(id) || archiveIds.has(id)) && !thumbFailed.has(id)) requestThumb(id, false)
  }
  const gone = [...new Set([...thumbIds, ...thumbUrls.keys()])].filter((id) => !wanted.has(id) && !pendingIds.has(id) && !localIds.has(id))
  if (!gone.length || !ids.length) return
  for (const id of gone) {
    const url = thumbUrls.get(id)
    if (url) URL.revokeObjectURL(url)
    thumbUrls.delete(id)
    thumbIds.delete(id)
  }
  deleteThumbsGradually(gone)
}

/*
 * Зайві мініатюри — з бази невеликими пачками: один великий запис (тисячі файлів, секунди) тримав би чергу бази, і рядки на
 * екрані чекали б своїх мініатюр, доки він не скінчиться (вимірювання 2026-12-06: 7 700 видалень — фото в таблиці через 5 с).
 */
async function deleteThumbsGradually(ids) {
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100)
    await txRun(['thumbs'], (tx) => part.forEach((id) => tx.objectStore('thumbs').delete(id))).catch(() => {})
  }
}

/**
 * Адреса мініатюри фото для рядка таблиці / списку: готова — одразу; ще ні — '' (рядок покаже порожній квадратик, а
 * мініатюра готується першою в черзі); не вдалося (фото ще не дійшло) — повнорозмірне фото, як раніше (photoSrc).
 */
export function thumbSrc(value) {
  if (!value) return ''
  if (!isPhotoRef(value)) return value
  const id = value.slice(PREFIX.length)
  const url = thumbUrls.get(id)
  if (url) return url
  if (!thumbsReady) return ''
  if (thumbIds.has(id)) {
    // мініатюра в базі — читаємо разом з рештою рядків цього кадру
    readThumb(id)
    return ''
  }
  const failed = thumbFailed.get(id)
  if (failed && Date.now() - failed < THUMB_RETRY_MS) return photoSrc(value)
  requestThumb(id, true)
  return ''
}

const subscribeThumbs = (listener) => {
  thumbListeners.add(listener)
  listeners.add(listener) // фото не вдалося — показуємо повнорозмірне: воно залежить від стану фото
  return () => {
    thumbListeners.delete(listener)
    listeners.delete(listener)
  }
}

/** Мініатюра фото для рядка; перемальовується, лише коли змінилась її адреса. */
export function useThumbSrc(value) {
  return useSyncExternalStore(subscribeThumbs, () => thumbSrc(value))
}

/**
 * Мініатюри наперед (рядки трохи нижче й вище екрана, components/virtual-rows.jsx): готуємо, якщо ще немає, і
 * розпаковуємо заздалегідь, щоб рядок, який от-от з’явиться, мав фото в першому ж кадрі.
 */
const warm = new Map() // адреса → Image (останні WARM_MAX, щоб браузер тримав їх розпакованими)
const WARM_MAX = 400
export function prefetchThumbs(values) {
  if (!thumbsReady) return
  for (const value of values) {
    if (!isPhotoRef(value)) continue
    const id = value.slice(PREFIX.length)
    const url = thumbUrls.get(id)
    if (!url) {
      if (thumbIds.has(id)) readThumb(id)
      else if (!thumbFailed.has(id)) requestThumb(id, false)
      continue
    }
    if (warm.has(url)) {
      // свіже — в кінець (найдовше житиме)
      const img = warm.get(url)
      warm.delete(url)
      warm.set(url, img)
      continue
    }
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    img.decode?.().catch(() => {})
    warm.set(url, img)
    if (warm.size > WARM_MAX) warm.delete(warm.keys().next().value)
  }
}

/** Прибрати всі мініатюри (кнопка «Видалити» фото з пристрою). */
async function clearThumbs() {
  for (const url of thumbUrls.values()) URL.revokeObjectURL(url)
  thumbUrls.clear()
  thumbIds.clear()
  warm.clear()
  await txRun(['thumbs'], (tx) => tx.objectStore('thumbs').clear()).catch(() => {})
  emitThumbs()
}

/* ---------- зберегти нове фото ---------- */

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function dataUrlToBlob(dataUrl) {
  const [head, body] = dataUrl.split(',')
  const mime = head.match(/^data:([^;]+)/)?.[1] ?? 'image/jpeg'
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

/**
 * Фото (data-URL або Blob) → «ph:<id>»: байти — у сховище пристрою й у чергу на сервер (один запис в IndexedDB).
 * hash — sha256, якщо вже пораховано (фоновий потік lib/image.js prepareProductPhoto).
 * Сховища немає (рідко: приватне вікно старого браузера) — data-URL лишається як є (працює по-старому).
 */
export async function storePhoto(source, hash = null) {
  if (isPhotoRef(source)) return source
  const blob = typeof source === 'string' ? dataUrlToBlob(source) : source
  try {
    const id = hash ?? (await sha256(await blob.arrayBuffer()))
    // уже є на пристрої — нічого; є лише стиснена копія з архіву — пишемо оригінал поверх
    if (!localIds.has(id) || liteIds.has(id)) {
      await queueWrite(id, blob)
      pendingIds.add(id)
      liteIds.delete(id)
      if (localUrls.has(id)) {
        URL.revokeObjectURL(localUrls.get(id))
        localUrls.delete(id)
      }
    }
    localIds.add(id)
    if (!localUrls.has(id)) {
      localUrls.set(id, URL.createObjectURL(blob))
      emit()
    }
    schedule()
    return PREFIX + id
  } catch {
    return typeof source === 'string' ? source : await blobToDataUrl(blob)
  }
}

/*
 * Запис нових фото в IndexedDB — пачками: поки одна пачка пишеться, наступні фото чекають і йдуть разом однією
 * транзакцією (до 64). Записи в одне сховище браузер робить по черзі, тож по одному — це ~100 фото/с, а пачками —
 * у рази швидше (завантаження тисяч фото з Excel).
 */
const writeQueue = []
let writing = null
function queueWrite(id, blob) {
  return new Promise((resolve, reject) => {
    writeQueue.push({ id, blob, resolve, reject })
    startWrites()
  })
}
function startWrites() {
  writing ??= flushWrites().finally(() => {
    writing = null
    // додали, поки пачка закінчувалась, — ще раз
    if (writeQueue.length) startWrites()
  })
}
async function flushWrites() {
  while (writeQueue.length) {
    const batch = writeQueue.splice(0, 64)
    try {
      const db = await openDb()
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['blobs', 'pending'], 'readwrite')
        for (const w of batch) {
          tx.objectStore('blobs').put(w.blob, w.id)
          noteSize('blobs', w.id, w.blob)
          tx.objectStore('pending').put(true, w.id)
        }
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
      // оригінал записано поверх стисненої копії з архіву — позначку «стиснене» геть (не вдалось — лише зайве завантаження)
      const lite = batch.filter((w) => liteIds.has(w.id))
      if (lite.length) txRun(['lite'], (t) => lite.forEach((w) => t.objectStore('lite').delete(w.id))).catch(() => {})
      batch.forEach((w) => w.resolve())
    } catch (err) {
      batch.forEach((w) => w.reject(err))
    }
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Усі data-URL у списку фото → «ph:…» (lib/products.js перед збереженням товару). */
export const storePhotos = (photos) => Promise.all((photos ?? []).map((p) => (isLegacyPhoto(p) ? storePhoto(p) : p)))

/** Байти фото (вивантаження в Excel): з пристрою, з сервера, а без зв’язку — стиснена копія з архіву. → Blob | null */
export async function photoBlob(value) {
  if (isLegacyPhoto(value)) return dataUrlToBlob(value)
  if (!isPhotoRef(value)) return null
  const id = value.slice(PREFIX.length)
  try {
    const local = await idb('blobs', 'readonly', (s) => s.get(id))
    if (local) return local
  } catch {
    // немає сховища — з сервера
  }
  try {
    const res = await fetch(`${API_BASE}/api/photos/${id}`)
    if (res.ok) return await res.blob()
    closeBody(res)
  } catch {
    // немає зв’язку — з архіву
  }
  try {
    return (await idb('archive', 'readonly', (s) => s.get(id))) ?? null
  } catch {
    return null
  }
}

/** Кілька записів одного сховища — однією транзакцією: id → значення (немає — undefined). */
async function idbGetMany(store, ids) {
  const db = await openDb(dbOfStore(store))
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly')
    const s = tx.objectStore(store)
    const out = new Map()
    for (const id of ids) {
      const request = s.get(id)
      request.onsuccess = () => out.set(id, request.result)
    }
    tx.oncomplete = () => resolve(out)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/**
 * Багато фото одразу (вивантаження в Excel): refs → Map(ref → Blob | null). Те саме, що photoBlob для кожного, але фото з
 * пристрою читаються пачками по 200 однією транзакцією, а яких тут немає — з сервера по 8 одночасно (раніше — по одному:
 * тисячі фото вивантажувались хвилинами; власник 2026-12-06 «выгрузку файлов… чтобы все намного быстрее работало»).
 */
export async function photoBlobs(refs) {
  const out = new Map()
  const ids = new Map() // id → ref
  for (const ref of new Set(refs)) {
    if (isLegacyPhoto(ref)) out.set(ref, dataUrlToBlob(ref))
    else if (isPhotoRef(ref)) ids.set(ref.slice(PREFIX.length), ref)
    else out.set(ref, null)
  }
  const missing = []
  const all = [...ids.keys()]
  for (let i = 0; i < all.length; i += 200) {
    const part = all.slice(i, i + 200)
    let found = new Map()
    try {
      found = await idbGetMany('blobs', part)
    } catch {
      // немає сховища — з сервера
    }
    for (const id of part) {
      if (found.get(id)) out.set(ids.get(id), found.get(id))
      else missing.push(id)
    }
  }
  let next = 0
  const worker = async () => {
    while (next < missing.length) {
      const id = missing[next++]
      out.set(ids.get(id), await photoBlob(PREFIX + id))
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, missing.length) }, worker))
  return out
}

/* ---------- відправка черги на сервер ---------- */

let tokenOf = () => null
/** lib/sync.js дає, чиїм входом відправляти (будь-який профіль пристрою — фото однакові для всіх). */
export function setPhotoToken(getter) {
  tokenOf = getter
}

let uploading = null
let timer = null
function schedule() {
  clearTimeout(timer)
  timer = setTimeout(() => uploadPendingPhotos().catch(() => {}), 300)
}

/**
 * Відправити на сервер усі фото з черги — по 6 одночасно. Немає зв’язку — ApiError offline (решта чекає наступного
 * разу); сервер відхилив фото (не зображення, завелике) — прибираємо з черги, щоб не заважало.
 * Налаштування «Фото товарів без інтернету» вимкнено — відправлені фото далі йдуть в архів (reconcile).
 */
export function uploadPendingPhotos() {
  if (uploading) return uploading
  let sent = 0
  uploading = (async () => {
    let ids
    try {
      ids = await idb('pending', 'readonly', (s) => s.getAllKeys())
    } catch {
      return
    }
    const token = tokenOf()
    if (!ids?.length || !token) return
    const queue = [...ids]
    let stop = null
    const worker = async () => {
      while (queue.length && !stop) {
        try {
          if ((await uploadOne(queue.shift(), token)) === 'later') stop = 'later'
          else sent++
        } catch (err) {
          stop = err
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker))
    if (stop instanceof Error) throw stop
  })().finally(() => {
    uploading = null
    if (sent && !getOfflinePhotos()) reconcile()
  })
  return uploading
}

/** Одне фото з черги на сервер → 'ok' | 'later' (нема входу / лише перегляд); немає зв’язку — ApiError offline. */
async function uploadOne(id, token) {
  const blob = await idb('blobs', 'readonly', (s) => s.get(id))
  if (!blob) {
    await idb('pending', 'readwrite', (s) => s.delete(id))
    pendingIds.delete(id)
    return 'ok'
  }
  let res
  try {
    res = await fetch(`${API_BASE}/api/photos`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'image/jpeg', Authorization: `Bearer ${token}` },
      body: blob,
    })
  } catch {
    throw new ApiError(OFFLINE_MESSAGE, { code: 'OFFLINE', offline: true })
  }
  closeBody(res) // відповідь { id } не потрібна: id фото — sha256 його вмісту
  // 400 — не фото, 413 / 415 — не стиснене (сервер бере лише WebP / JPEG до 400 КБ): повтор нічого не змінить
  if (res.ok || res.status === 400 || res.status === 413 || res.status === 415) {
    await idb('pending', 'readwrite', (s) => s.delete(id))
    pendingIds.delete(id)
    return 'ok'
  }
  if (res.status >= 502 && res.status <= 504) throw new ApiError(OFFLINE_MESSAGE, { code: 'OFFLINE', offline: true })
  return 'later' // нема входу / лише перегляд — спробуємо пізніше
}

/** Які фото де лежать (ключі всіх сховищ) → множини в пам’яті; зниклі з пристрою — прибираємо їхні blob: URL. */
async function loadKeys() {
  const [blobs, pending, archive, lite] = await Promise.all(
    ['blobs', 'pending', 'archive', 'lite'].map((store) => idb(store, 'readonly', (s) => s.getAllKeys()).then((keys) => new Set(keys ?? [])))
  )
  for (const id of localIds) {
    if (blobs.has(id)) continue
    localIds.delete(id)
    if (localUrls.has(id)) {
      URL.revokeObjectURL(localUrls.get(id))
      localUrls.delete(id)
    }
  }
  for (const id of blobs) localIds.add(id)
  const replace = (target, source) => {
    target.clear()
    for (const id of source) target.add(id)
  }
  replace(pendingIds, pending)
  replace(liteIds, lite)
  for (const id of archiveIds) {
    if (archive.has(id) || !archiveUrls.has(id)) continue
    URL.revokeObjectURL(archiveUrls.get(id))
    archiveUrls.delete(id)
  }
  replace(archiveIds, archive)
}

/**
 * Під час запуску: які фото вже є на пристрої й в архіві; фото з черги видно з пристрою одразу (без запиту до
 * сервера); далі — довести сховище до налаштування (reconcile: архівувати або повернути з архіву).
 */
export async function loadPendingPhotos() {
  try {
    await loadKeys()
    emitCache({ off: !getOfflinePhotos() })
    for (const id of pendingIds) {
      if (localUrls.has(id)) continue
      const blob = await idb('blobs', 'readonly', (s) => s.get(id))
      if (blob) localUrls.set(id, URL.createObjectURL(blob))
    }
    emit()
    reconcile()
    // розміри фото — один раз у фоні, щоб вкладка «Без інтернету» відкривалась одразу (не заважаємо запуску: через 5 с)
    setTimeout(() => photoStorageInfo().catch(() => {}), 5000)
  } catch {
    // немає сховища — фото з сервера
  }
}

/* ---------- налаштування «Фото товарів без інтернету» (цей пристрій) ---------- */

/*
 * Рішення власника 2026-12-02 (вкладка «Цей пристрій → Без інтернету»): за замовчуванням увімкнено — усі фото товарів
 * лежать на пристрої й видно без інтернету. Вимкнули — фото НЕ видаляються, а сильно стискаються в архів (WebP до 400px,
 * сховище archive) і програма їх не показує: фото — з сервера. Знадобились (увімкнули знову або зник інтернет) — програма
 * дістає їх з архіву й звіряє з товарами: фото, яких у товарах уже немає, прибирає, нових — завантажує, а стиснені копії
 * тихо замінює оригіналами з сервера. Фото, яке ще не відправлено на сервер (черга), не стискається ніколи.
 */
const SETTING_KEY = 'ebox.offlinePhotos'

/*
 * Власник 2026-12-03: «вкладку „Без інтернету“ й цей функціонал видали, поверни як було — усе автоматично, у фоні, асинхронно».
 * Перемикача більше немає: фото товарів ЗАВЖДИ зберігаються на пристрої самі, у фоні. Хто вимикав раніше — позначку
 * прибираємо, і під час запуску (loadPendingPhotos → reconcile) фото тихо повертаються з архіву й докачуються.
 */
export function getOfflinePhotos() {
  return true
}
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(SETTING_KEY) !== null) localStorage.removeItem(SETTING_KEY)
} catch {
  /* сховище недоступне — нічого прибирати */
}

if (typeof window !== 'undefined') {
  // змінили в іншій вкладці / вікні — тут теж
  window.addEventListener('storage', (event) => {
    if (event.key !== SETTING_KEY && event.key !== null) return
    emitCache({ off: !getOfflinePhotos() })
    emit()
    reconcile()
  })
}

/** Транзакція на запис у сховища ОДНІЄЇ бази: run(tx) ставить запити, → коли все записано. */
async function txRun(stores, run) {
  const db = await openDb(dbOfStore(stores[0]))
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite')
    run(tx)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

const progress = (work) => emitCache({ work })

/**
 * Вимкнено: усі фото пристрою, що вже є на сервері, → стиснені в архів (по 4 одночасно, фонові потоки).
 * Архів — інша база, тож порядок безпечний: спершу копія в архів, потім (якщо фото досі не в черзі) — видалення з пристрою;
 * обірвалось посередині — фото лишається в обох місцях і наступного разу просто доархівується.
 */
async function archiveLocal() {
  const queue = [...localIds].filter((id) => !pendingIds.has(id))
  if (!queue.length) return
  const { shrinkPhoto } = await import('@/lib/image')
  const work = { kind: 'archive', done: 0, total: queue.length }
  progress({ ...work })
  const worker = async () => {
    while (queue.length && !getOfflinePhotos()) {
      const id = queue.shift()
      const blob = await idb('blobs', 'readonly', (s) => s.get(id))
      if (blob) {
        // повернуте з архіву й ще не замінене оригіналом — уже стиснене
        const small = liteIds.has(id) ? blob : await shrinkPhoto(blob)
        await txRun(['archive', 'lite'], (tx) => {
          tx.objectStore('archive').put(small, id)
          noteSize('archive', id, small)
          tx.objectStore('lite').delete(id)
        })
        archiveIds.add(id)
        liteIds.delete(id)
        let moved = false
        await txRun(['blobs', 'pending'], (tx) => {
          // фото, яке ще не на сервері (його щойно додали тут чи в іншому вікні), — лишаємо на пристрої
          const pending = tx.objectStore('pending').get(id)
          pending.onsuccess = () => {
            if (pending.result) return
            tx.objectStore('blobs').delete(id)
            moved = true
          }
        })
        if (moved) {
          localIds.delete(id)
          if (localUrls.has(id)) {
            URL.revokeObjectURL(localUrls.get(id))
            localUrls.delete(id)
          }
        }
      }
      work.done++
      if (work.done % 20 === 0 || !queue.length) progress({ ...work })
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
}

/**
 * Увімкнено: фото з архіву → назад на пристрій (одразу, і без інтернету); звірка з товарами — у cachePhotos.
 * Порядок (дві бази): позначка «стиснене» → фото на пристрій → видалення з архіву; обірвалось — наступного разу доробиться.
 */
async function restoreArchive() {
  const ids = [...archiveIds]
  if (!ids.length) return
  const work = { kind: 'restore', done: 0, total: ids.length }
  progress({ ...work })
  for (let i = 0; i < ids.length && getOfflinePhotos(); i += 64) {
    const batch = ids.slice(i, i + 64)
    const db = await openDb('ebox-photos-archive')
    const smalls = await new Promise((resolve, reject) => {
      const tx = db.transaction('archive', 'readonly')
      const found = new Map()
      for (const id of batch) {
        const request = tx.objectStore('archive').get(id)
        request.onsuccess = () => request.result && found.set(id, request.result)
      }
      tx.oncomplete = () => resolve(found)
      tx.onerror = () => reject(tx.error)
    })
    // оригінал уже на пристрої (фото з черги) — копія не потрібна
    const back = [...smalls.keys()].filter((id) => !localIds.has(id))
    if (back.length) {
      await txRun(['lite'], (tx) => back.forEach((id) => tx.objectStore('lite').put(true, id)))
      await txRun(['blobs'], (tx) => {
        for (const id of back) {
          const local = tx.objectStore('blobs').get(id)
          local.onsuccess = () => {
            if (!local.result) {
              tx.objectStore('blobs').put(smalls.get(id), id)
              noteSize('blobs', id, smalls.get(id))
            }
          }
        }
      })
    }
    await txRun(['archive'], (tx) => batch.forEach((id) => tx.objectStore('archive').delete(id)))
    for (const id of batch) {
      archiveIds.delete(id)
      if (archiveUrls.has(id)) {
        URL.revokeObjectURL(archiveUrls.get(id))
        archiveUrls.delete(id)
      }
    }
    for (const id of back) {
      localIds.add(id)
      liteIds.add(id)
    }
    work.done += batch.length
    progress({ ...work })
    emit()
  }
}

let reconciling = null
let reconcileAgain = false
/** Довести сховище фото до налаштування: вимкнено — в архів, увімкнено — з архіву й звірити з товарами. Одне вікно за раз. */
function reconcile() {
  if (reconciling) {
    reconcileAgain = true
    return reconciling
  }
  const run = async () => {
    await loadKeys()
    if (getOfflinePhotos()) await restoreArchive()
    else await archiveLocal()
  }
  const locked = typeof navigator !== 'undefined' && navigator.locks ? () => navigator.locks.request('ebox-photos-archive', run) : run
  reconciling = locked()
    .catch(() => {
      // немає сховища / місця — спробуємо під час наступного запуску чи перемикання
    })
    .finally(() => {
      reconciling = null
      progress(null)
      emit()
      if (reconcileAgain) {
        reconcileAgain = false
        reconcile()
      } else if (getOfflinePhotos() && lastRefs) {
        // звірити з товарами: застарілі прибрати, нові завантажити, стиснені замінити оригіналами
        cachePhotos(lastRefs).catch(() => {})
      }
    })
  return reconciling
}

/*
 * Скільки фото й місця (вкладка «Без інтернету»). Раніше щоразу перебирали ВСІ фото сховища (десятки тисяч — секунди), і
 * ще раз після кожної порції завантажених. Тепер (рішення власника 2026-12-02): скільки фото — одразу з пам’яті (множини
 * localIds / archiveIds), а розмір кожного фото рахуємо ОДИН раз — у фоні після запуску (loadPendingPhotos) — і пам’ятаємо;
 * далі дораховуємо лише нові (записані фото кладуть свій розмір самі — noteSize).
 */
const sizes = { blobs: new Map(), archive: new Map() } // id → байти
const noteSize = (store, id, blob) => sizes[store].set(id, blob?.size ?? 0)
let measuring = null

/** Дочитати розміри фото, яких ще немає в пам’яті: порціями по 2000 в одній транзакції (не по одному). */
async function measureMissing(store, ids) {
  const known = sizes[store]
  const missing = [...ids].filter((id) => !known.has(id))
  if (!missing.length) return
  const db = await openDb(dbOfStore(store))
  // дрібними порціями з паузою: тисячі фото одним махом тримали сторінку ~60 мс (ривок, якщо саме гортають таблицю)
  for (let i = 0; i < missing.length; i += 250) {
    if (i) await new Promise((resolve) => setTimeout(resolve, 16))
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly')
      const os = tx.objectStore(store)
      for (const id of missing.slice(i, i + 250)) {
        const request = os.get(id)
        request.onsuccess = () => request.result && known.set(id, request.result.size ?? 0)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }
}

const sumOf = (store, ids) => {
  let bytes = 0
  for (const id of ids) bytes += sizes[store].get(id) ?? 0
  return bytes
}

/** Скільки фото й місця: { local: { count, bytes }, archive: { count, bytes } }. Порахованого не перечитує. */
export async function photoStorageInfo() {
  try {
    measuring ??= Promise.all([measureMissing('blobs', localIds), measureMissing('archive', archiveIds)]).finally(() => {
      measuring = null
    })
    await measuring
    // поки дораховували, могли додатися нові — їх доберемо наступного разу
    return {
      local: { count: localIds.size, bytes: sumOf('blobs', localIds) },
      archive: { count: archiveIds.size, bytes: sumOf('archive', archiveIds) },
    }
  } catch {
    return { local: { count: localIds.size, bytes: sumOf('blobs', localIds) }, archive: { count: archiveIds.size, bytes: sumOf('archive', archiveIds) } }
  }
}

/* ---------- копія всіх фото на пристрої (офлайн) ---------- */

const cacheListeners = new Set()
let cacheState = { total: 0, local: 0, archived: 0, off: false, loading: false, failed: 0, work: null }
function emitCache(patch = {}) {
  cacheState = { ...cacheState, ...patch }
  cacheListeners.forEach((l) => l())
}
/**
 * Стан копії фото: { total — фото в товарах, local — уже на пристрої (з архівом), archived — з них в архіві (налаштування
 * вимкнено), off — налаштування вимкнено, loading — завантажуємо, failed, work — { kind: 'archive' | 'restore', done, total }: стискаємо / дістаємо }.
 */
export const getPhotoCacheSnapshot = () => cacheState
export function subscribePhotoCache(listener) {
  cacheListeners.add(listener)
  return () => cacheListeners.delete(listener)
}

let caching = null
let clearing = false // видаляємо фото з пристрою (clearDevicePhotos) — не завантажувати тим часом
let lastRefs = null // фото товарів з останньої синхронізації — щоб звірити архів, коли налаштування увімкнули знову
/**
 * Завантажити на пристрій усі фото з refs («ph:…» товарів усіх мереж), яких тут ще немає; по 8 одночасно.
 * Немає зв’язку — зупиняємось (продовжимо після наступної синхронізації). Фото, якого немає й на сервері, —
 * пропускаємо (failed): спершу на хвилину (його, мабуть, ще відправляє інший пристрій), далі — на 5 хв, 30 хв і 6 годин
 * (власник 2026-12-03: тисячі загублених фото питали щохвилини по колу — «завантажуємо…» без кінця). Фото на пристрій
 * беремо повз кеш браузера (cache: 'no-store'): копія вже лежить у сховищі пристрою, друга на диску не потрібна.
 * Звірка з товарами після архіву: повернуті з архіву фото, яких у товарах уже немає, — геть; спершу завантажуємо нові,
 * потім стиснені копії замінюємо оригіналами. Налаштування вимкнено — нічого не завантажуємо, лише рахуємо.
 */
const missingOnServer = new Map() // id → { at — коли сервер сказав «немає», tries — скільки разів поспіль }
const MISSING_RETRY_MS = [60 * 1000, 5 * 60 * 1000, 30 * 60 * 1000, 6 * 60 * 60 * 1000]
const PHOTO_TIMEOUT_MS = 30 * 1000 // сервер мовчить — не чекаємо вічно (інакше «завантажуємо…» без кінця)
/** Сервер нещодавно сказав, що цього фото немає, — поки не питаємо. */
function missingNow(id) {
  const miss = missingOnServer.get(id)
  return Boolean(miss) && Date.now() - miss.at < MISSING_RETRY_MS[Math.min(miss.tries, MISSING_RETRY_MS.length) - 1]
}
function noteMissing(id) {
  missingOnServer.set(id, { at: Date.now(), tries: (missingOnServer.get(id)?.tries ?? 0) + 1 })
}
const refIds = (refs) => [...new Set(refs.filter(isPhotoRef).map((r) => r.slice(PREFIX.length)))]
export function cachePhotos(refs) {
  lastRefs = refs ?? []
  const ids = refIds(lastRefs)
  fillThumbs(ids)
  const keep = getOfflinePhotos()
  const wanted = new Set(ids)
  // фото, яких уже немає в товарах або які тим часом з’явились на пристрої, — із «немає на сервері» геть
  for (const id of missingOnServer.keys()) if (!wanted.has(id) || localIds.has(id)) missingOnServer.delete(id)
  const failedNow = () => {
    let count = 0
    for (const id of missingOnServer.keys()) if (wanted.has(id) && !localIds.has(id)) count++
    return count
  }
  emitCache({
    total: ids.length,
    local: ids.filter((id) => localIds.has(id) || archiveIds.has(id)).length,
    archived: keep ? 0 : ids.filter((id) => archiveIds.has(id) && !localIds.has(id)).length,
    off: !keep,
    failed: failedNow(),
  })
  if (!keep || reconciling || clearing) return Promise.resolve()
  // сервер загубив фото, а тут воно є — відправити знову (раз на 6 годин; не заважає завантаженню)
  healServerPhotos(ids).catch(() => {})
  if (caching) return caching
  const stale = [...liteIds].filter((id) => !wanted.has(id) && !pendingIds.has(id))
  const queue = [
    ...ids.filter((id) => !localIds.has(id) && !missingNow(id)),
    ...ids.filter((id) => liteIds.has(id) && !missingNow(id)),
  ]
  if (!queue.length && !stale.length) return Promise.resolve()
  caching = (async () => {
    // фото, яких у товарах уже немає (повернуті з архіву), — прибрати
    if (stale.length) {
      await txRun(['blobs'], (tx) => stale.forEach((id) => tx.objectStore('blobs').delete(id)))
      await txRun(['lite'], (tx) => stale.forEach((id) => tx.objectStore('lite').delete(id)))
      for (const id of stale) {
        localIds.delete(id)
        liteIds.delete(id)
        if (localUrls.has(id)) {
          URL.revokeObjectURL(localUrls.get(id))
          localUrls.delete(id)
        }
      }
    }
    if (!queue.length) return
    emitCache({ loading: true })
    let offline = false
    let missed = 0
    const worker = async () => {
      while (queue.length && !offline && getOfflinePhotos() && !clearing) {
        const id = queue.shift()
        const upgrade = liteIds.has(id)
        if (!upgrade && localIds.has(id)) continue
        let res
        try {
          res = await fetch(`${API_BASE}/api/photos/${id}`, { cache: 'no-store', signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) })
        } catch {
          offline = true
          return
        }
        if (!res.ok) {
          closeBody(res)
          if (res.status === 404) {
            noteMissing(id)
            // лічильник у кнопці фонової роботи — не на кожне фото (їх тисячі), а раз на 200
            if (++missed % 200 === 0) emitCache({ failed: failedNow() })
          } else if (res.status >= 502) offline = true
          continue
        }
        try {
          const blob = await res.blob()
          await idb('blobs', 'readwrite', (store) => store.put(blob, id))
          noteSize('blobs', id, blob)
          missingOnServer.delete(id)
          if (upgrade) await idb('lite', 'readwrite', (store) => store.delete(id))
          if (upgrade) {
            // стиснену копію — на оригінал (показ перечитає фото з пристрою)
            liteIds.delete(id)
            if (localUrls.has(id)) {
              URL.revokeObjectURL(localUrls.get(id))
              localUrls.delete(id)
            }
          } else {
            localIds.add(id)
            emitCache({ local: cacheState.local + 1 })
          }
        } catch {
          // немає місця / сховища — спробуємо наступного разу
          offline = true
        }
      }
    }
    await Promise.all(Array.from({ length: 8 }, worker))
  })().finally(() => {
    caching = null
    emitCache({ loading: false, failed: failedNow() })
    emit()
    // щойно завантажені фото — і мініатюри до них
    fillThumbs(ids)
  })
  return caching
}

/*
 * Сервер загубив фото, а на цьому пристрої воно є (переїзд сервера 2026-12-02: записи товарів переїхали, частина фото — ні):
 * після запуску й далі раз на 6 годин питаємо сервер, яких із НАШИХ фото в нього немає (POST /api/photos/missing), і
 * ставимо їх у чергу відправки — так будь-який пристрій, де фото ще лежить, сам повертає його всім іншим. Стиснені копії
 * з архіву (lite) не відправляємо: це вже не той файл (id фото — sha256 оригіналу).
 */
const HEAL_EVERY_MS = 6 * 60 * 60 * 1000
let healedAt = 0
let healing = null
function healServerPhotos(ids) {
  if (healing) return healing
  const token = tokenOf()
  if (!token || isOffline() || Date.now() - healedAt < HEAL_EVERY_MS) return Promise.resolve()
  const mine = ids.filter((id) => localIds.has(id) && !pendingIds.has(id) && !liteIds.has(id))
  if (!mine.length) return Promise.resolve()
  healedAt = Date.now()
  healing = (async () => {
    const lost = []
    for (let i = 0; i < mine.length; i += 2000) {
      let res
      try {
        res = await fetch(`${API_BASE}/api/photos/missing`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ ids: mine.slice(i, i + 2000) }),
          signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
        })
      } catch {
        healedAt = 0 // немає зв’язку — після наступної синхронізації ще раз
        break
      }
      if (!res.ok) {
        closeBody(res)
        if (res.status >= 500) healedAt = 0
        break
      }
      const body = await res.json().catch(() => null)
      for (const id of body?.missing ?? []) if (localIds.has(id)) lost.push(id)
    }
    if (!lost.length) return
    await txRun(['pending'], (tx) => lost.forEach((id) => tx.objectStore('pending').put(true, id)))
    for (const id of lost) pendingIds.add(id)
    schedule()
  })().finally(() => {
    healing = null
  })
  return healing
}

/* ---------- видалити фото з пристрою ---------- */

/**
 * Кнопка «Видалити» у вкладці «Без інтернету» (рішення власника 2026-12-02): прибрати з пристрою всі фото товарів —
 * і збережені, і стиснені в архіві. Фото, яке ще не на сервері (черга), лишається: оригінал лише тут. Налаштування
 * увімкнено — після наступної синхронізації фото завантажаться знову самі (cachePhotos); вимкнено — фото з сервера.
 * → скільки фото прибрали.
 */
export async function clearDevicePhotos() {
  clearing = true
  const run = async () => {
    await (caching ?? Promise.resolve()).catch(() => {})
    await loadKeys()
    const removed = new Set([...localIds].filter((id) => !pendingIds.has(id)))
    for (const id of archiveIds) removed.add(id)
    await txRun(['blobs', 'pending'], (tx) => {
      for (const id of localIds) {
        if (pendingIds.has(id)) continue
        // фото могли щойно додати в іншому вікні — перевіряємо чергу в тій самій транзакції
        const pending = tx.objectStore('pending').get(id)
        pending.onsuccess = () => {
          if (!pending.result) tx.objectStore('blobs').delete(id)
        }
      }
    })
    await txRun(['archive', 'lite'], (tx) => {
      tx.objectStore('archive').clear()
      tx.objectStore('lite').clear()
    })
    await clearThumbs()
    await loadKeys()
    return removed.size
  }
  const locked = typeof navigator !== 'undefined' && navigator.locks ? () => navigator.locks.request('ebox-photos-archive', run) : run
  try {
    return await locked()
  } finally {
    clearing = false
    const ids = new Set((lastRefs ?? []).filter(isPhotoRef).map((r) => r.slice(PREFIX.length)))
    emitCache({ local: [...ids].filter((id) => localIds.has(id) || archiveIds.has(id)).length, archived: 0 })
    emit()
  }
}

/* ---------- фото за посиланням (стовпець «Фото» в Excel) ---------- */

/** Посилання http(s) → Blob фото (через сервер: браузер напряму не може — CORS). */
export async function fetchPhotoByUrl(url) {
  const token = tokenOf()
  let res
  try {
    res = await fetch(`${API_BASE}/api/photos/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ url }),
    })
  } catch {
    throw new ApiError(OFFLINE_MESSAGE, { code: 'OFFLINE', offline: true })
  }
  if (!res.ok) {
    let message = 'Фото за посиланням не завантажилося'
    try {
      message = (await res.json()).error || message
    } catch {
      // не JSON
    }
    throw new ApiError(message, { status: res.status })
  }
  return res.blob()
}
