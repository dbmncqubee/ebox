/**
 * Сховище підписаних офлайн документів ПРРО до відправлення в ДПС (IndexedDB «ebox-fiscal»).
 * Документи мають пережити закриття програми й вимкнення світла — тому не пам’ять, а диск.
 * Без IndexedDB (приватний режим) — localStorage (Base64), менше місця.
 * Запис: { key, registrarId, sessionId, n, localNum, kind, bytes: Uint8Array, xml? }.
 */

import { fromBase64, toBase64 } from './codec.js'

const DB_NAME = 'ebox-fiscal'
const STORE = 'docs'
const FALLBACK_PREFIX = 'ebox.fiscal.doc.'

export const docKey = (registrarId, sessionId, n) => `${registrarId}|${sessionId}|${n}`

let opening = null
function openDb() {
  if (opening) return opening
  opening = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'key' })
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return opening
}

function run(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const request = action(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/** Зберегти документ (до повернення — уже на диску). */
export async function putDoc(record) {
  const db = await openDb()
  if (db) return run(db, 'readwrite', (store) => store.put(record))
  localStorage.setItem(FALLBACK_PREFIX + record.key, JSON.stringify({ ...record, bytes: toBase64(record.bytes) }))
}

export async function getDoc(key) {
  const db = await openDb()
  if (db) return run(db, 'readonly', (store) => store.get(key))
  const raw = localStorage.getItem(FALLBACK_PREFIX + key)
  if (!raw) return undefined
  const record = JSON.parse(raw)
  return { ...record, bytes: fromBase64(record.bytes) }
}

export async function deleteDocs(keys) {
  const db = await openDb()
  if (db) return run(db, 'readwrite', (store) => keys.forEach((key) => store.delete(key)))
  keys.forEach((key) => localStorage.removeItem(FALLBACK_PREFIX + key))
}
