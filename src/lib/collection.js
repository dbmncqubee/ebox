/**
 * Колекція даних на пристрої: список записів у localStorage (ebox.mock.*; великі ключі — IndexedDB, lib/device-storage),
 * підписка й знімок для useSyncExternalStore. Синхронізацію (черга на сервер) додає lib/sync.js — він перехоплює запис ключа.
 * Новий вид даних: ключ тут, у lib/sync.js COLLECTIONS, lib/device-storage.js і server/sync.js.
 * Записи не змінюються на місці (зміна — новий об’єкт): записане запам’ятовуємо розібраним (lib/json-cache) — sync і all()
 * не розбирають рядок заново.
 */
import { parsedOf, rememberParsed } from '@/lib/json-cache'

export class DataError extends Error {
  constructor(message, { code = 'UNKNOWN', field } = {}) {
    super(message)
    this.name = 'DataError'
    this.code = code
    this.field = field
  }
}

export function createCollection(key) {
  const listeners = new Set()
  const readRaw = () => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }
  let cachedRaw
  let cached = []
  /** Усі записи (той самий масив, поки дані не змінились). */
  const all = () => {
    const raw = readRaw()
    if (raw !== cachedRaw) {
      cachedRaw = raw
      const hinted = parsedOf(key, raw)
      if (Array.isArray(hinted)) cached = hinted
      else {
        try {
          const list = JSON.parse(raw ?? '[]')
          cached = Array.isArray(list) ? list : []
        } catch {
          cached = []
        }
      }
    }
    return cached
  }
  const write = (list) => {
    try {
      const raw = JSON.stringify(list)
      rememberParsed(key, raw, list)
      localStorage.setItem(key, raw)
    } catch {
      throw new DataError('Не вдалося зберегти дані. Перевірте налаштування браузера.', { code: 'STORAGE_UNAVAILABLE' })
    }
    listeners.forEach((listener) => listener())
  }
  const subscribe = (listener) => {
    listeners.add(listener)
    const onStorage = (event) => {
      if (event.key === null || event.key === key) listener()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(listener)
      window.removeEventListener('storage', onStorage)
    }
  }
  return {
    all,
    write,
    subscribe,
    get: (id) => all().find((x) => x.id === id) ?? null,
    add: (record) => {
      write([...all(), record])
      return record
    },
    replace: (record) => {
      write(all().map((x) => (x.id === record.id ? record : x)))
      return record
    },
    remove: (id) => write(all().filter((x) => x.id !== id)),
  }
}
