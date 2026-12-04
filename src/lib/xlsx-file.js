/**
 * Таблиці Excel без зависань (рішення власника 2026-12-04: «все что можно и нужно сделать асинхронно… чтобы программа
 * работала быстро»): розбір файлу й запис вивантаження — у фоновому потоці (lib/xlsx-worker.js), вікна й таблиці
 * тим часом працюють. Немає потоків (старий браузер) чи потік не запустився — тут, як раніше (lib/xlsx-core.js).
 */
import { buildXlsx, sheetRows } from '@/lib/xlsx-core'

const loadXlsx = () => import('xlsx')

export const abortError = () => Object.assign(new Error('Скасовано'), { name: 'AbortError' })

/** Повідомлення → відповідь фонового потоку. Потік не запустився — помилка з worker: true (тоді робимо тут). */
async function inWorker(message, transfer, signal) {
  let worker = null
  try {
    worker = typeof Worker === 'undefined' ? null : new Worker(new URL('./xlsx-worker.js', import.meta.url), { type: 'module' })
  } catch {
    worker = null
  }
  if (!worker) throw Object.assign(new Error('worker'), { worker: true })
  try {
    return await new Promise((resolve, reject) => {
      const stop = () => reject(abortError())
      signal?.addEventListener('abort', stop, { once: true })
      worker.onmessage = ({ data }) => {
        signal?.removeEventListener('abort', stop)
        if (data.error) reject(new Error(data.error))
        else resolve(data)
      }
      worker.onerror = (event) => {
        event.preventDefault?.()
        signal?.removeEventListener('abort', stop)
        reject(Object.assign(new Error('worker'), { worker: true }))
      }
      worker.postMessage({ id: 1, ...message }, transfer)
    })
  } finally {
    worker.terminate()
  }
}

/** .csv → текст: UTF-8 (з позначкою чи без) або Windows-1251 (старий Excel); кирилиця не ламається. */
async function csvText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '')
  } catch {
    return new TextDecoder('windows-1251').decode(bytes)
  }
}

/** Файл таблиці (.xlsx, .xls, .csv) → рядки першого аркуша (масиви клітинок). signal — зупинити; formatted — як sheetRows. */
export async function readSheetRows(file, signal = null, { formatted = false } = {}) {
  const csv = /\.csv$/i.test(file.name)
  // CSV — як текст (raw): «99,50» інакше стає 9950 (кома — як роздільник тисяч)
  const input = { ...(csv ? { csv: await csvText(file) } : { buffer: await file.arrayBuffer() }), formatted }
  if (signal?.aborted) throw abortError()
  try {
    return (await inWorker(input, input.buffer ? [input.buffer] : [], signal)).rows
  } catch (err) {
    // потік не запустився — читаємо тут; інші помилки (файл пошкоджений, скасували) — як є
    if (!err?.worker) throw err
  }
  // буфер міг уже піти в потік — читаємо ще раз
  if (input.buffer) input.buffer = await file.arrayBuffer()
  return sheetRows(await loadXlsx(), input)
}

/** Рядки → файл .xlsx (Uint8Array), параметри — як buildXlsx (lib/xlsx-core). */
export async function writeXlsx(options) {
  try {
    return new Uint8Array((await inWorker({ write: options }, [])).data)
  } catch (err) {
    if (!err?.worker) throw err
  }
  return buildXlsx(await loadXlsx(), options)
}

/** Зберегти файл (завантаження браузера / «Зберегти» програми). */
export function download(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Рядки → збережений файл .xlsx (name — з розширенням). */
export async function saveXlsx(options, name) {
  download(new Blob([await writeXlsx(options)], { type: XLSX_TYPE }), name)
}
