/**
 * Фоновий потік для таблиць Excel (lib/xlsx-file.js): розбір і запис великого файлу (тисячі товарів) займає секунди —
 * у потоці сторінки на цей час завмирали вікна й таблиці (рішення власника 2026-12-04: «подгрузка файла тоже
 * асинхронная чтобы программа не лагала»).
 *   читання: { csv | buffer }                → { rows } (масиви клітинок)
 *   запис:   { write: { rows, sheet, ... } } → { data } (.xlsx, ArrayBuffer)
 *   помилка                                  → { error }
 */
import * as XLSX from 'xlsx'
import { buildXlsx, sheetRows } from '@/lib/xlsx-core'

self.onmessage = ({ data }) => {
  try {
    if (data.write) {
      const bytes = buildXlsx(XLSX, data.write)
      self.postMessage({ data: bytes.buffer }, [bytes.buffer])
      return
    }
    self.postMessage({ rows: sheetRows(XLSX, data) })
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) })
  }
}
