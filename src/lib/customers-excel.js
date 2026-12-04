/**
 * Покупці в Excel (сторінка «Покупці»): вивантажити список і завантажити свою базу (перехід з іншої програми).
 * Стовпці: Телефон · Ім’я · Прізвище · Знижка, % · Примітка (+ при вивантаженні: Бонуси · Покупок · Сума покупок · Остання покупка).
 * Бонуси при завантаженні — лише НОВИМ покупцям, як перенесений залишок з іншої програми (рішення власника 2026-11-30, переїзд;
 * раніше — не бралися зовсім). Тим, хто вже є, бонуси з файлу не змінюються — їх дають лише покупки.
 * Назви стовпців — і з інших програм (Poster, Checkbox, Prom, 1С, російською).
 * Завантаження: заголовки впізнаються без регістру; телефон — будь-який запис («+38 (067) 123-45-67», «0671234567»).
 */
import { customerName, phoneLabel } from '@/lib/customers'

import { readSheetRows, saveXlsx } from '@/lib/xlsx-file'

const HEADERS = {
  phone: ['телефон', 'номер телефону', 'номер', 'phone', 'phone number', 'мобільний', 'мобільний телефон', 'телефон клієнта', 'телефон покупця', 'тел.', 'тел', 'телефон клиента', 'мобильный'],
  firstName: ['ім’я', "ім'я", 'імя', 'имя', 'first name', 'name', 'ім’я клієнта', 'имя клиента'],
  lastName: ['прізвище', 'фамилия', 'last name'],
  email: ['пошта', 'e-mail', 'email', 'електронна пошта', 'ел. пошта', 'почта', 'электронная почта', 'mail'],
  fullName: ['піб', 'покупець', 'клієнт', 'фио', 'клиент', 'ім’я та прізвище', 'піб клієнта', 'покупатель', 'client', 'customer', 'full name'],
  discount: ['знижка, %', 'знижка', 'знижка %', 'персональна знижка', 'знижка клієнта', 'скидка', 'скидка, %', 'персональная скидка', 'discount', 'discount, %'],
  bonus: ['бонуси', 'бонус', 'бонусний баланс', 'баланс бонусів', 'бали', 'бонусні бали', 'кешбек', 'бонусы', 'баллы', 'баланс бонусов', 'bonus', 'bonuses', 'points', 'loyalty points'],
  note: ['примітка', 'коментар', 'note', 'comment', 'примечание', 'комментарий'],
}

const norm = (v) => String(v ?? '').trim().toLocaleLowerCase('uk').replace(/[ʼ`']/g, '’')

/** Вивантажити: customers — [{ ...покупець, stats: { count, sum, last } }]. */
export async function exportCustomersXlsx(customers, title = 'Покупці EBox') {
  const rows = [['Телефон', 'Ім’я', 'Прізвище', 'Пошта', 'Знижка, %', 'Бонуси', 'Покупок', 'Сума покупок', 'Остання покупка', 'Примітка']]
  for (const c of customers) {
    rows.push([
      phoneLabel(c.phone),
      c.firstName ?? '',
      c.lastName ?? '',
      c.email ?? '',
      Number(c.discount) > 0 ? Number(c.discount) : '',
      c.bonus ?? 0,
      c.stats?.count ?? 0,
      c.stats?.sum ?? 0,
      c.stats?.last ? new Date(c.stats.last) : '',
      c.note ?? '',
    ])
  }
  // файл — у фоновому потоці (lib/xlsx-file): тисячі покупців не зупиняють вікна
  await saveXlsx({ rows, sheet: 'Покупці', widths: [18, 16, 18, 24, 10, 10, 10, 14, 16, 30], cellDates: true }, `${title}.xlsx`)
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
      { header: 'Пошта', sample: 'olena@example.com', width: 24, hint: 'Для електронного чека. Можна порожньо' },
      { header: 'Знижка, %', sample: 5, width: 10, hint: 'Число, знижка покупця на касі. Можна порожньо' },
      { header: 'Бонуси', sample: 120, width: 10, hint: 'Лише для нових: скільки бонусів було в іншій програмі (1 бонус = 1 ₴). Можна порожньо' },
      { header: 'Примітка', sample: 'постійна покупниця', width: 30, hint: 'Що завгодно для себе. Можна порожньо' },
    ],
  }
}

/** Файл (.xlsx, .xls, .csv) → { rows: [{ row, phone, firstName, lastName, email, discount, bonus, note }], error? } */
export async function parseCustomersFile(file) {
  // розбір — у фоновому потоці (lib/xlsx-file); CSV з інших програм — UTF-8 (Poster, Checkbox) чи Windows-1251 (старий
  // Excel, 1С) — розпізнається там же; клітинки — текстом, як в Excel (телефони не стають числами)
  const table = await readSheetRows(file, null, { formatted: true })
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
    if (get('email')) row.email = get('email')
    if (get('discount')) row.discount = get('discount').replace('%', '').trim()
    if (get('bonus')) row.bonus = get('bonus').replace(/[\s ₴]|грн/g, '').replace(',', '.')
    if (get('note')) row.note = get('note')
    rows.push(row)
  })
  return { rows }
}

export const customerTitle = (c) => customerName(c) || phoneLabel(c.phone)
