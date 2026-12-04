/**
 * Фоновий потік для таблиць Excel (lib/xlsx-file.js): розбір і запис великого файлу (тисячі товарів) займає секунди —
 * у потоці сторінки на цей час завмирали вікна й таблиці (рішення власника 2026-12-04: «подгрузка файла тоже
 * асинхронная чтобы программа не лагала»).
 *   читання: { id, csv | buffer }                → { id, rows } (масиви клітинок)
 *   запис:   { id, write: { rows, sheet, ... } } → { id, data } (.xlsx, ArrayBuffer)
 *   помилка                                      → { id, error }
 */
import * as XLSX from 'xlsx'
import { buildXlsx, sheetRows } from '@/lib/xlsx-core'

self.onmessage = ({ data }) => {
  const { id } = data
  try {
    if (data.write) {
      const bytes = buildXlsx(XLSX, data.write)
      self.postMessage({ id, data: bytes.buffer }, [bytes.buffer])
      return
    }
    self.postMessage({ id, rows: sheetRows(XLSX, data) })
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
