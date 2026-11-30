/**
 * Звіт для бухгалтера: файл Excel (.xlsx) і друкована форма на A4 (reportHtml; друк — printA4, у браузері — «Зберегти як PDF»).
 * Дані — buildReport (lib/reports.js); ctx — { subject, storeName, address, taxLine, period, fiscal, bucket }.
 *
 * Excel — аркуші:
 *   «Підсумок»   — суб’єкт, магазин, період, продажі / повернення / виручка, готівка / картка, ПДВ за ставками;
 *   «По днях» (або «По місяцях») — виручка за кожен день;
 *   «Z-звіти»    — реєстр Z-звітів із фіскальними номерами (для звірки з ДПС);
 *   «Чеки»       — усі чеки й повернення періоду;
 *   «Товари»     — що продано (мінус повернено), на яку суму, прибуток і ABC;
 *   «Продавці»   — хто скільки продав (чеків, виручка, середній чек, повернення);
 *   «Рух товару» — на початок · прихід · продано · списано · інше · на кінець, ціна закупівлі й суми (якщо є report.movement);
 *   «Документи» — проведені прихід, списання, інвентаризація, переміщення за період із сумами (якщо є report.docs).
 */
import { formatUah } from '@/lib/currencies'
import { abcOf } from '@/lib/reports'
import { escapeHtml } from '@/lib/printers'

const loadXlsx = () => import('xlsx')
const safe = (text) => String(text).replace(/[\\/:*?"<>|]+/g, ' ').trim()
const date = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })
const time = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' })
const dateTime = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'short', timeStyle: 'short' })
const qty = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
const MONEY = '#,##0.00'
const round2 = (v) => Math.round(v * 100) / 100
/** Документи «Облік» для бухгалтера (lib/stock-docs DOC_TYPES title). */
const DOC_NAMES = { receipt: 'Прибуткова накладна', writeoff: 'Акт списання', inventory: 'Інвентаризаційний опис', transfer: 'Накладна на переміщення' }
/** Як зветься крок звіту (ctx.bucket з periodRange): колонка, аркуш Excel, заголовок на A4. */
const BUCKET_NAMES = {
  hour: { column: 'Година', sheet: 'По годинах', title: 'За годинами' },
  day: { column: 'Дата', sheet: 'По днях', title: 'За днями' },
  month: { column: 'Місяць', sheet: 'По місяцях', title: 'За місяцями' },
}

/** Рядки «Підсумку» (і для Excel, і для A4). */
function summaryRows(report, ctx) {
  const t = report.totals
  return [
    ['Продажі', t.sales, `${t.salesCount} чек.`],
    ['Повернення', -t.returns, `${t.returnsCount} чек.`],
    ['Виручка (продажі − повернення)', t.net, ''],
    ['  у т. ч. готівкою', t.cash, ''],
    ['  у т. ч. безготівково (картка)', t.card, ''],
    ...(t.discount ? [['Знижка бонусами (не входить у виручку)', t.discount, '']] : []),
    ['Середній чек', t.average, ''],
    ['Z-звітів за період', report.zReports.length, ''],
    ...(ctx.fiscal ? [] : [['Увага', 'ТЕСТОВІ чеки — не для податкової звітності', '']]),
  ]
}

/** Ширини колонок за найдовшим текстом (не вужче 8 і не ширше 48 символів). */
function fitColumns(rows) {
  const widths = []
  for (const row of rows) {
    row.forEach((cell, i) => {
      const len = cell == null ? 0 : typeof cell === 'number' ? 12 : String(cell).length
      widths[i] = Math.min(48, Math.max(widths[i] ?? 8, len + 2))
    })
  }
  return widths.map((wch) => ({ wch }))
}

/** Аркуш: числа — у форматі грошей (крім колонок, зазначених у plain). */
function sheetOf(XLSX, rows, { money = [], header = 0 } = {}) {
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  rows.forEach((row, r) => {
    if (r < header) return
    row.forEach((cell, c) => {
      if (typeof cell !== 'number' || !money.includes(c)) return
      const ref = XLSX.utils.encode_cell({ r, c })
      if (sheet[ref]) sheet[ref].z = MONEY
    })
  })
  sheet['!cols'] = fitColumns(rows)
  return sheet
}

/** Вивантажити звіт у .xlsx (файл зберігається одразу). */
export async function exportReportXlsx(report, ctx) {
  const XLSX = await loadXlsx()
  const book = XLSX.utils.book_new()

  const head = [
    ['Звіт про продажі (дані ПРРО)'],
    ['Суб’єкт господарювання', ctx.subject ?? ''],
    ['Ідентифікатор', ctx.taxLine ?? ''],
    ['Магазин', [ctx.storeName, ctx.address].filter(Boolean).join(', ')],
    ['Період', ctx.period],
    ['Чеки', ctx.fiscal ? 'справжні продажі (робочі каси ДПС і «Каса без ПРРО»)' : 'тестові'],
    ['Сформовано', dateTime.format(new Date())],
    [],
    ['Показник', 'Сума, грн', 'Кількість'],
  ]
  const summary = [...head, ...summaryRows(report, ctx)]
  if (report.taxes?.length) {
    summary.push([], ['ПДВ за ставками', 'Обіг, грн', 'База, грн', 'Податок, грн'])
    for (const tax of report.taxes) summary.push([`${tax.letter} · ${tax.name}${tax.prc ? ` ${tax.prc}%` : ''}`, tax.turnover, tax.sourceSum, tax.sum])
  }
  XLSX.utils.book_append_sheet(book, sheetOf(XLSX, summary, { money: [1, 2, 3], header: head.length }), 'Підсумок')

  const unit = BUCKET_NAMES[ctx.bucket] ?? BUCKET_NAMES.day
  const days = [
    [unit.column, 'Продажі', 'Повернення', 'Виручка', 'Готівка', 'Картка', 'Чеків'],
    ...report.buckets.map((b) => [b.label, b.sales, -b.returns, b.net, b.cash, b.card, b.count]),
  ]
  XLSX.utils.book_append_sheet(book, sheetOf(XLSX, days, { money: [1, 2, 3, 4, 5], header: 1 }), unit.sheet)

  const z = [
    ['Закрито', 'Каса', 'Зміна №', 'Фіскальний № Z-звіту', 'Касир', 'Чеків', 'Повернень', 'Продажі', 'Повернення', 'Виручка', 'Готівка', 'Картка'],
    ...report.zReports.map((r) => [
      dateTime.format(new Date(r.closedAt)),
      r.registrar,
      r.number,
      r.zFiscalNumber || '—',
      r.cashier,
      r.count,
      r.returnsCount,
      r.sales,
      -r.returns,
      r.net,
      r.cash,
      r.card,
    ]),
  ]
  XLSX.utils.book_append_sheet(book, sheetOf(XLSX, z, { money: [7, 8, 9, 10, 11], header: 1 }), 'Z-звіти')

  const checks = [
    ['Дата', 'Час', 'Вид', '№', 'Фіскальний №', 'Каса', 'Касир', 'Продавець', 'Сума', 'Готівка', 'Картка', 'Знижка'],
    ...report.receipts.map((r) => [
      date.format(new Date(r.at)),
      time.format(new Date(r.at)),
      r.type === 'return' ? 'Повернення' : 'Продаж',
      r.number,
      r.fiscalNumber || '—',
      r.registrar,
      r.cashier,
      r.seller,
      r.total,
      r.cash,
      r.card,
      r.discount,
    ]),
  ]
  XLSX.utils.book_append_sheet(book, sheetOf(XLSX, checks, { money: [8, 9, 10, 11], header: 1 }), 'Чеки')

  const abc = abcOf(report.products)
  const goods = [
    ['Артикул', 'Назва', 'Од.', 'Кількість', 'Сума, грн', 'Прибуток, грн', 'ABC'],
    ...report.products.map((p) => [p.sku, p.name, p.unit, p.quantity, p.sum, p.profit ?? '', abc.get(p.key) ?? 'C']),
  ]
  XLSX.utils.book_append_sheet(book, sheetOf(XLSX, goods, { money: [4, 5], header: 1 }), 'Товари')

  if (report.sellers?.length) {
    const people = [
      ['Продавець', 'Чеків', 'Продажі, грн', 'Повернень', 'Повернення, грн', 'Виручка, грн', 'Середній чек, грн'],
      ...report.sellers.map((s) => [s.name, s.count, s.sales, s.returnsCount, -s.returns, s.net, s.average]),
    ]
    XLSX.utils.book_append_sheet(book, sheetOf(XLSX, people, { money: [2, 4, 5, 6], header: 1 }), 'Продавці')
  }

  if (report.movement?.length) {
    // оборотна відомість: кількості й суми залишку за ціною закупівлі (для бухгалтера)
    const moves = [
      ['Артикул', 'Назва', 'Од.', 'На початок', 'Прихід', 'Продано', 'Списано', 'Інше (інвентаризація, переміщення)', 'На кінець', 'Ціна закупівлі, грн', 'Сума на початок, грн', 'Сума на кінець, грн'],
      ...report.movement.map((m) => [m.sku, m.name, m.unit, m.start, m.received, m.sold, m.written, m.other, m.end, m.price ?? '', m.startSum ?? '', m.endSum ?? '']),
    ]
    const withSums = report.movement.filter((m) => m.startSum != null)
    moves.push([], ['', 'Разом за ціною закупівлі', '', '', '', '', '', '', '', '', round2(withSums.reduce((a, m) => a + m.startSum, 0)), round2(withSums.reduce((a, m) => a + m.endSum, 0))])
    XLSX.utils.book_append_sheet(book, sheetOf(XLSX, moves, { money: [9, 10, 11], header: 1 }), 'Рух товару')
  }

  if (report.docs?.length) {
    const docs = [
      ['Дата', 'Документ', '№', 'Точка', 'Постачальник', 'Рядків', 'Сума, грн', 'Нестача, грн', 'Надлишок, грн'],
      ...report.docs.map((d) => [dateTime.format(new Date(d.at)), DOC_NAMES[d.type] ?? d.type, d.number, d.place, d.supplier, d.lines, d.sum ?? '', d.shortage ?? '', d.surplus ?? '']),
    ]
    XLSX.utils.book_append_sheet(book, sheetOf(XLSX, docs, { money: [6, 7, 8], header: 1 }), 'Документи')
  }

  XLSX.writeFile(book, `Звіт — ${safe(ctx.storeName ?? '')} — ${safe(ctx.period)}.xlsx`, { compression: true })
}

const money = (v) => (v < 0 ? `−${formatUah(-v)}` : formatUah(Math.abs(v)))

/** HTML звіту на A4. */
export function reportHtml(report, ctx) {
  const rows = (list) => list.map((cells) => `<tr>${cells.join('')}</tr>`).join('')
  const td = (v, r = false) => `<td${r ? ' class="r"' : ''}>${v}</td>`
  const summary = rows(
    summaryRows(report, ctx).map(([name, value, extra]) => [td(escapeHtml(name)), td(typeof value === 'number' && name !== 'Z-звітів за період' ? money(value) : escapeHtml(String(value)), true), td(escapeHtml(extra), true)])
  )
  const taxes = report.taxes?.length
    ? `<h2>ПДВ за ставками</h2><table><thead><tr><th>Ставка</th><th class="r">Обіг</th><th class="r">База</th><th class="r">Податок</th></tr></thead><tbody>${rows(
        report.taxes.map((t) => [td(`${escapeHtml(t.letter)} · ${escapeHtml(t.name)}${t.prc ? ` ${t.prc}%` : ''}`), td(money(t.turnover), true), td(money(t.sourceSum), true), td(money(t.sum), true)])
      )}</tbody></table>`
    : ''
  const days = rows(
    report.buckets
      .filter((b) => b.sales || b.returns)
      .map((b) => [td(escapeHtml(b.label)), td(money(b.sales), true), td(money(-b.returns), true), td(money(b.net), true), td(money(b.cash), true), td(money(b.card), true), td(b.count, true)])
  )
  const z = rows(
    report.zReports.map((r) => [
      td(escapeHtml(dateTime.format(new Date(r.closedAt)))),
      td(escapeHtml(r.registrar)),
      td(escapeHtml(String(r.number))),
      td(escapeHtml(r.zFiscalNumber || '—')),
      td(money(r.net), true),
      td(money(r.cash), true),
      td(money(r.card), true),
    ])
  )
  const goods = rows(report.products.map((p, i) => [td(i + 1), td(escapeHtml(p.sku)), td(escapeHtml(p.name)), td(`${qty.format(p.quantity)} ${escapeHtml(p.unit)}`, true), td(money(p.sum), true)]))
  const docRows = rows(
    (report.docs ?? []).map((d) => [
      td(escapeHtml(dateTime.format(new Date(d.at)))),
      td(escapeHtml(`${DOC_NAMES[d.type] ?? d.type}${d.number ? ` № ${d.number}` : ''}`)),
      td(escapeHtml([d.place, d.supplier].filter(Boolean).join(' · '))),
      td(d.sum != null ? money(d.sum) : `−${money(d.shortage)} / +${money(d.surplus)}`, true),
    ])
  )
  const stockSums = (report.movement ?? []).filter((m) => m.startSum != null)

  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>Звіт про продажі — ${escapeHtml(ctx.period)}</title>
<style>
  @page { size: A4; margin: 15mm; }
  * { box-sizing: border-box; margin: 0; }
  html, body { background: #fff; }
  body { width: 180mm; font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 9.5pt; line-height: 1.35; display: flex; flex-direction: column; gap: 4mm; }
  @media screen { body { width: 210mm; padding: 15mm; } }
  h1 { font-size: 15pt; } h2 { font-size: 11pt; margin-top: 2mm; }
  .muted { color: #444; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 0.3mm solid #000; padding: 1mm 1.6mm; text-align: left; vertical-align: top; }
  th { background: #eee; font-weight: 700; }
  .r { text-align: right; white-space: nowrap; }
  .warn { border: 0.4mm solid #000; padding: 2mm; font-weight: 700; }
</style></head><body>
  <div>
    ${ctx.subject ? `<p class="muted">${escapeHtml(ctx.subject)}${ctx.taxLine ? ` · ${escapeHtml(ctx.taxLine)}` : ''}</p>` : ''}
    <p class="muted">${escapeHtml([ctx.storeName, ctx.address].filter(Boolean).join(', '))}</p>
  </div>
  <h1>Звіт про продажі · ${escapeHtml(ctx.period)}</h1>
  ${ctx.fiscal ? '' : '<p class="warn">Тестові чеки — не для податкової звітності</p>'}
  <table><thead><tr><th>Показник</th><th class="r">Сума</th><th class="r">Кількість</th></tr></thead><tbody>${summary}</tbody></table>
  ${taxes}
  ${days ? `<h2>${(BUCKET_NAMES[ctx.bucket] ?? BUCKET_NAMES.day).title}</h2><table><thead><tr><th>${(BUCKET_NAMES[ctx.bucket] ?? BUCKET_NAMES.day).column}</th><th class="r">Продажі</th><th class="r">Повернення</th><th class="r">Виручка</th><th class="r">Готівка</th><th class="r">Картка</th><th class="r">Чеків</th></tr></thead><tbody>${days}</tbody></table>` : ''}
  ${z ? `<h2>Реєстр Z-звітів</h2><table><thead><tr><th>Закрито</th><th>Каса</th><th>Зміна</th><th>Фіскальний № Z</th><th class="r">Виручка</th><th class="r">Готівка</th><th class="r">Картка</th></tr></thead><tbody>${z}</tbody></table>` : ''}
  ${docRows ? `<h2>Документи обліку</h2><table><thead><tr><th>Дата</th><th>Документ</th><th>Точка · постачальник</th><th class="r">Сума</th></tr></thead><tbody>${docRows}</tbody></table>` : ''}
  ${stockSums.length ? `<p>Залишок товару за ціною закупівлі: на початок ${money(round2(stockSums.reduce((a, m) => a + m.startSum, 0)))}, на кінець ${money(round2(stockSums.reduce((a, m) => a + m.endSum, 0)))}.</p>` : ''}
  ${goods ? `<h2>Товари</h2><table><thead><tr><th>№</th><th>Артикул</th><th>Назва</th><th class="r">Кількість</th><th class="r">Сума</th></tr></thead><tbody>${goods}</tbody></table>` : ''}
  <p class="muted">Сформовано в EBox ${escapeHtml(dateTime.format(new Date()))}</p>
</body></html>`
}
