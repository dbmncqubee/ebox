/**
 * Шаблон Excel для заповнення (товари, покупці): опис { title, sheet, fileName, columns: [{ header, sample, hint }] }.
 * Спершу показуємо його на весь екран (components/template-preview.jsx — як має виглядати таблиця і що писати в стовпцях),
 * звідти «Завантажити шаблон» — файл .xlsx: 1-й рядок — назви стовпців, 2-й — приклад.
 */
const loadXlsx = () => import('xlsx')

/** Записати шаблон у файл .xlsx (у «Завантаження»). */
export async function writeTemplateXlsx(template) {
  const XLSX = await loadXlsx()
  const { columns } = template
  const sheet = XLSX.utils.aoa_to_sheet([columns.map((c) => c.header), columns.map((c) => c.sample ?? '')])
  sheet['!cols'] = columns.map((c) => ({ wch: c.width ?? Math.max(12, c.header.length + 2, String(c.sample ?? '').length + 2) }))
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, template.sheet)
  XLSX.writeFile(book, template.fileName, { compression: true })
}

/** Літера стовпця, як в Excel: 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index) {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const r = (n - 1) % 26
    out = String.fromCharCode(65 + r) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}
