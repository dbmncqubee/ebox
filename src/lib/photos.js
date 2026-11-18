/**
 * Фото товарів — окремими файлами (рішення власника 2026-11-18; сервер — server/photos.js).
 *
 * У товарі фото — рядок «ph:<sha256>» (старі товари — data-URL, працюють як раніше й переводяться у файли самі).
 * На пристрої байти фото лежать в IndexedDB (ebox-photos): нове фото видно одразу й без інтернету, а на сервер
 * воно йде чергою (pending) — ПЕРЕД записами товарів (lib/sync.js → uploadPendingPhotos), щоб інші пристрої
 * отримали товар уже з доступним фото. Показ: <ProductPhoto> (components/product-photo.jsx) → usePhotoSrc.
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

const localUrls = new Map() // id → blob: URL (фото з цього пристрою, ще не на сервері або щойно додане)
const listeners = new Set()
let version = 0
const emit = () => {
  version++
  listeners.forEach((l) => l())
}

/** Адреса для <img>: data-URL — як є; «ph:…» — з пристрою (якщо є) або з сервера. */
export function photoSrc(value) {
  if (!value) return ''
  if (!isPhotoRef(value)) return value
  const id = value.slice(PREFIX.length)
  return localUrls.get(id) ?? `${API_BASE}/api/photos/${id}`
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
 * Фото (data-URL або Blob) → «ph:<id>»: байти — у сховище пристрою й у чергу на сервер.
 * Сховища немає (рідко: приватне вікно старого браузера) — data-URL лишається як є (працює по-старому).
 */
export async function storePhoto(source) {
  if (isPhotoRef(source)) return source
  const blob = typeof source === 'string' ? dataUrlToBlob(source) : source
  try {
    const id = await sha256(await blob.arrayBuffer())
    await idb('blobs', 'readwrite', (s) => s.put(blob, id))
    await idb('pending', 'readwrite', (s) => s.put(true, id))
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
 * Відправити на сервер усі фото з черги. Немає зв’язку — ApiError offline (решта чекає наступного разу);
 * сервер відхилив фото (не зображення, завелике) — прибираємо з черги, щоб не заважало.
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
    for (const id of ids) {
      const blob = await idb('blobs', 'readonly', (s) => s.get(id))
      if (!blob) {
        await idb('pending', 'readwrite', (s) => s.delete(id))
        continue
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
      } else if (res.status >= 502 && res.status <= 504) {
        throw new ApiError(OFFLINE_MESSAGE, { code: 'OFFLINE', offline: true })
      } else {
        return // нема входу / лише перегляд — спробуємо пізніше
      }
    }
  })().finally(() => {
    uploading = null
  })
  return uploading
}

/** Скільки фото ще не на сервері. */
export async function pendingPhotoCount() {
  try {
    return (await idb('pending', 'readonly', (s) => s.count())) ?? 0
  } catch {
    return 0
  }
}

/** Під час запуску: фото з черги видно з пристрою одразу (без запиту до сервера). */
export async function loadPendingPhotos() {
  try {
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
