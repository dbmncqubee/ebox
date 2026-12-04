/**
 * Читання й запис таблиць Excel (SheetJS) — однаково у фоновому потоці (lib/xlsx-worker.js) і в сторінці, коли потоків
 * немає (lib/xlsx-file.js). Бібліотеку XLSX передають сюди: модуль сам її не вантажить.
 */

/**
 * { csv | buffer } → рядки першого аркуша (масиви клітинок, порожні рядки пропущено). formatted — клітинки текстом, як
 * їх показує Excel (телефони, коди), а не числами.
 */
export function sheetRows(XLSX, { csv, buffer, formatted = false }) {
  const book =
    typeof csv === 'string'
      ? // raw: CSV — як текст: «99,50» інакше стає 9950 (кома — як роздільник тисяч)
        XLSX.read(csv, { type: 'string', raw: true })
      : XLSX.read(buffer, { type: 'array', dense: true })
  const sheet = book.Sheets[book.SheetNames[0]]
  if (!sheet) throw new Error('У файлі немає аркушів')
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: !formatted, blankrows: false })
}

/**
 * Рядки → файл .xlsx (Uint8Array). rows — масиви клітинок (перший — заголовки); sheet — назва аркуша;
 * widths — ширини стовпців (символів) або 'auto' — за найдовшим значенням (8…60); filter — фільтр на заголовках;
 * cellDates — дати як дати Excel.
 */
export function buildXlsx(XLSX, { rows, sheet: sheetName, widths, filter = false, cellDates = false }) {
  const sheet = XLSX.utils.aoa_to_sheet(rows, cellDates ? { cellDates: true } : undefined)
  const columns = rows[0]?.length ?? 0
  if (widths === 'auto') {
    const wch = new Array(columns).fill(8)
    for (const row of rows) {
      for (let i = 0; i < columns; i++) {
        const length = String(row[i] ?? '').length + 2
        if (length > wch[i]) wch[i] = Math.min(60, length)
      }
    }
    sheet['!cols'] = wch.map((w) => ({ wch: w }))
  } else if (Array.isArray(widths)) {
    sheet['!cols'] = widths.map((w) => ({ wch: w }))
  }
  if (filter && rows.length) sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: columns - 1 } }) }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, sheetName)
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true }))
}
