/**
 * Покупці в Excel (сторінка «Покупці»): вивантажити список і завантажити свою базу (перехід з іншої програми).
 * Стовпці: Телефон · Ім’я · Прізвище · Знижка, % · Примітка (+ при вивантаженні: Бонуси · Покупок · Сума покупок · Остання покупка).
 * Бонуси при завантаженні НЕ беруться — їх дають лише покупки (рішення власника 2026-11-18).
 * Завантаження: заголовки впізнаються без регістру; телефон — будь-який запис («+38 (067) 123-45-67», «0671234567»).
 */
import { customerName, phoneLabel } from '@/lib/customers'

const loadXlsx = () => import('xlsx')

const HEADERS = {
  phone: ['телефон', 'номер телефону', 'номер', 'phone', 'мобільний'],
  firstName: ['ім’я', "ім'я", 'імя', 'имя', 'first name', 'name'],
  lastName: ['прізвище', 'фамилия', 'last name'],
  fullName: ['піб', 'покупець', 'клієнт', 'фио', 'клиент'],
  discount: ['знижка, %', 'знижка', 'знижка %', 'скидка', 'discount'],
  note: ['примітка', 'коментар', 'note'],
}

const norm = (v) => String(v ?? '').trim().toLocaleLowerCase('uk').replace(/[ʼ`']/g, '’')

/** Вивантажити: customers — [{ ...покупець, stats: { count, sum, last } }]. */
export async function exportCustomersXlsx(customers, title = 'Покупці EBox') {
  const XLSX = await loadXlsx()
  const rows = [['Телефон', 'Ім’я', 'Прізвище', 'Знижка, %', 'Бонуси', 'Покупок', 'Сума покупок', 'Остання покупка', 'Примітка']]
  for (const c of customers) {
    rows.push([
      phoneLabel(c.phone),
      c.firstName ?? '',
      c.lastName ?? '',
      Number(c.discount) > 0 ? Number(c.discount) : '',
      c.bonus ?? 0,
      c.stats?.count ?? 0,
      c.stats?.sum ?? 0,
      c.stats?.last ? new Date(c.stats.last) : '',
      c.note ?? '',
    ])
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows, { cellDates: true })
  sheet['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 18 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 16 }, { wch: 30 }]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Покупці')
  XLSX.writeFile(book, `${title}.xlsx`, { compression: true })
}

/** Шаблон для заповнення (lib/excel-template): спершу перегляд на весь екран, звідти — файл. */
export function customersTemplate() {
  return {
    title: 'Шаблон покупців',
    sheet: 'Покупці',
    fileName: 'Шаблон покупців EBox.xlsx',
    columns: [
      { header: 'Телефон', sample: '067 123 45 67', width: 18, required: true, hint: 'Обов’язково. Будь-який запис: 0671234567, +38 (067) 123-45-67' },
      { header: 'Ім’я', sample: 'Олена', width: 16, hint: 'Можна порожньо' },
      { header: 'Прізвище', sample: 'Коваль', width: 18, hint: 'Можна порожньо' },
      { header: 'Знижка, %', sample: 5, width: 10, hint: 'Число, знижка покупця на касі. Можна порожньо' },
      { header: 'Примітка', sample: 'постійна покупниця', width: 30, hint: 'Що завгодно для себе. Можна порожньо' },
    ],
  }
}

/** Файл (.xlsx, .xls, .csv) → { rows: [{ row, phone, firstName, lastName, discount, note }], error? } */
export async function parseCustomersFile(file) {
  const XLSX = await loadXlsx()
  const book = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  const sheet = book.Sheets[book.SheetNames[0]]
  const table = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: false })
  // рядок заголовків — перший, де є «Телефон»
  const headerAt = table.findIndex((r) => r.some((cell) => HEADERS.phone.includes(norm(cell))))
  if (headerAt === -1) return { rows: [], error: 'У файлі немає стовпця «Телефон»' }
  const header = table[headerAt].map(norm)
  const col = (key) => header.findIndex((h) => HEADERS[key].includes(h))
  const at = Object.fromEntries(Object.keys(HEADERS).map((k) => [k, col(k)]))
  const rows = []
  table.slice(headerAt + 1).forEach((r, i) => {
    const get = (k) => (at[k] >= 0 ? String(r[at[k]] ?? '').trim() : '')
    const phone = get('phone')
    if (!phone) return
    let firstName = get('firstName')
    let lastName = get('lastName')
    if (!firstName && get('fullName')) {
      // «Коваль Олена» → прізвище й ім’я
      const parts = get('fullName').split(/\s+/)
      ;[lastName, firstName] = parts.length > 1 ? [parts[0], parts.slice(1).join(' ')] : ['', parts[0]]
    }
    const row = { row: headerAt + i + 2, phone, firstName }
    if (lastName) row.lastName = lastName
    if (get('discount')) row.discount = get('discount').replace('%', '').trim()
    if (get('note')) row.note = get('note')
    rows.push(row)
  })
  return { rows }
}

export const customerTitle = (c) => customerName(c) || phoneLabel(c.phone)
