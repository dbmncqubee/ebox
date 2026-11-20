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
const REF_RE = /^ph:[0-9a-f]{64}$/

export const isPhotoRef = (value) => typeof value === 'string' && REF_RE.test(value)
export const isLegacyPhoto = (value) => typeof value === 'string' && value.startsWith('data:image/')
/** Фото товару — посилання «ph:…» або старий data-URL. */
export const isPhoto = (value) => isPhotoRef(value) || isLegacyPhoto(value)

/* ---------- IndexedDB: blobs (id → Blob), pending (id → true) ---------- */

let dbPromise = null
function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Немає IndexedDB'))
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('ebox-photos', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('blobs')
      request.result.createObjectStore('pending')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }).catch((err) => {
    dbPromise = null
    throw err
  })
  return dbPromise
}

async function idb(store, mode, run) {
  const db = await openDb()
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

/** Адреса для <img>: data-URL — як є; «ph:…» — з пристрою (є там — завжди звідти, і без інтернету) або з сервера. */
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
  return `${API_BASE}/api/photos/${id}`
}

export function usePhotoSrc(value) {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => version
  )
  return photoSrc(value)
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
    if (!localIds.has(id)) await queueWrite(id, blob)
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
          tx.objectStore('pending').put(true, w.id)
        }
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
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

/** Байти фото (вивантаження в Excel): з пристрою або з сервера. → Blob | null */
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
    return res.ok ? await res.blob() : null
  } catch {
    return null
  }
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
 */
export function uploadPendingPhotos() {
  uploading ??= (async () => {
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
        } catch (err) {
          stop = err
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker))
    if (stop instanceof Error) throw stop
  })().finally(() => {
    uploading = null
  })
  return uploading
}

/** Одне фото з черги на сервер → 'ok' | 'later' (нема входу / лише перегляд); немає зв’язку — ApiError offline. */
async function uploadOne(id, token) {
  const blob = await idb('blobs', 'readonly', (s) => s.get(id))
  if (!blob) {
    await idb('pending', 'readwrite', (s) => s.delete(id))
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
  if (res.ok || res.status === 400 || res.status === 413) {
    await idb('pending', 'readwrite', (s) => s.delete(id))
    return 'ok'
  }
  if (res.status >= 502 && res.status <= 504) throw new ApiError(OFFLINE_MESSAGE, { code: 'OFFLINE', offline: true })
  return 'later' // нема входу / лише перегляд — спробуємо пізніше
}

/** Під час запуску: фото з черги видно з пристрою одразу (без запиту до сервера); які фото вже є на пристрої. */
export async function loadPendingPhotos() {
  try {
    for (const id of (await idb('blobs', 'readonly', (s) => s.getAllKeys())) ?? []) localIds.add(id)
    emitCache()
    const ids = await idb('pending', 'readonly', (s) => s.getAllKeys())
    for (const id of ids ?? []) {
      if (localUrls.has(id)) continue
      const blob = await idb('blobs', 'readonly', (s) => s.get(id))
      if (blob) localUrls.set(id, URL.createObjectURL(blob))
    }
    if (ids?.length) emit()
  } catch {
    // немає сховища — фото з сервера
  }
}

/* ---------- копія всіх фото на пристрої (офлайн) ---------- */

const cacheListeners = new Set()
let cacheState = { total: 0, local: 0, loading: false, failed: 0 }
function emitCache(patch = {}) {
  cacheState = { ...cacheState, ...patch }
  cacheListeners.forEach((l) => l())
}
/** Стан копії фото: { total — фото в товарах, local — уже на пристрої, loading, failed }. */
export const getPhotoCacheSnapshot = () => cacheState
export function subscribePhotoCache(listener) {
  cacheListeners.add(listener)
  return () => cacheListeners.delete(listener)
}

let caching = null
/**
 * Завантажити на пристрій усі фото з refs («ph:…» товарів усіх мереж), яких тут ще немає; по 8 одночасно.
 * Немає зв’язку — зупиняємось (продовжимо після наступної синхронізації). Фото, якого немає й на сервері, —
 * пропускаємо (failed) на хвилину: його, мабуть, ще відправляє інший пристрій.
 */
const missingOnServer = new Map() // id → коли сервер сказав «немає»
const MISSING_RETRY_MS = 60 * 1000
export function cachePhotos(refs) {
  const ids = [...new Set((refs ?? []).filter(isPhotoRef).map((r) => r.slice(PREFIX.length)))]
  emitCache({ total: ids.length, local: ids.filter((id) => localIds.has(id)).length })
  if (caching) return caching
  const now = Date.now()
  for (const [id, at] of missingOnServer) if (now - at > MISSING_RETRY_MS) missingOnServer.delete(id)
  const queue = ids.filter((id) => !localIds.has(id) && !missingOnServer.has(id))
  if (!queue.length) return Promise.resolve()
  caching = (async () => {
    emitCache({ loading: true })
    let offline = false
    const worker = async () => {
      while (queue.length && !offline) {
        const id = queue.shift()
        let res
        try {
          res = await fetch(`${API_BASE}/api/photos/${id}`)
        } catch {
          offline = true
          return
        }
        if (!res.ok) {
          if (res.status === 404) missingOnServer.set(id, Date.now())
          else if (res.status >= 502) offline = true
          emitCache({ failed: missingOnServer.size })
          continue
        }
        try {
          const blob = await res.blob()
          await idb('blobs', 'readwrite', (s) => s.put(blob, id))
          localIds.add(id)
          emitCache({ local: cacheState.local + 1 })
        } catch {
          // немає місця / сховища — спробуємо наступного разу
          offline = true
        }
      }
    }
    await Promise.all(Array.from({ length: 8 }, worker))
  })().finally(() => {
    caching = null
    emitCache({ loading: false })
    emit()
  })
  return caching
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
