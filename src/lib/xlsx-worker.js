/**
 * Фоновий потік: таблиця (.xlsx / .xls / .csv) → рядки (масиви клітинок). Розбір великого файлу (тисячі товарів) займає
 * секунди — у потоці сторінки на цей час завмирали вікна й таблиці (рішення власника 2026-12-04: «подгрузка файла тоже
 * асинхронная чтобы программа не лагала»). Викликає lib/products-excel.js (readSheetRows).
 *   → { id, rows } або { id, error }
 */
import * as XLSX from 'xlsx'

self.onmessage = ({ data }) => {
  const { id, csv, buffer } = data
  try {
    const book =
      typeof csv === 'string'
        ? // raw: CSV — як текст: «99,50» інакше стає 9950 (кома — як роздільник тисяч)
          XLSX.read(csv, { type: 'string', raw: true })
        : XLSX.read(buffer, { type: 'array', dense: true })
    const sheet = book.Sheets[book.SheetNames[0]]
    if (!sheet) {
      self.postMessage({ id, error: 'У файлі немає аркушів' })
      return
    }
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true, blankrows: false })
    self.postMessage({ id, rows })
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
