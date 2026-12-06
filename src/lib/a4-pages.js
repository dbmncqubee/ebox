/**
 * Документ A4 сторінками: довга таблиця сама ділиться на аркуші (власник 2026-12-03: «таких великих
 * аркушів накладних не існує»). Кожна сторінка — окремий <section class="page">: на екрані це білий
 * аркуш 210 × 297 мм (перегляд у DocPreview), у друці — рівно одна сторінка принтера. Шапка таблиці
 * повторюється на кожній сторінці, рядок ніколи не рветься навпіл, підписи не лишаються самі на аркуші,
 * угорі праворуч — «Стор. 2 з 5».
 *
 * Як ділимо: той самий документ розкладаємо в прихованій рамці, міряємо висоту кожного рядка й
 * набираємо рядки в сторінку, доки вміщаються (267 мм між полями 15 мм). Ширини стовпців беремо з
 * усієї таблиці й закріплюємо — на всіх сторінках стовпці однакові, а висоти рядків ті самі, що виміряні.
 * Без браузера (самоперевірки в Node) — одна сторінка без поділу.
 */
import { escapeHtml } from '@/lib/printers'

const PX_PER_MM = 96 / 25.4
const MARGIN_MM = 15
const CONTENT_PX = (297 - 2 * MARGIN_MM) * PX_PER_MM
const GAP_MM = 4
// запас на сторінку: спільні лінії таблиці й округлення — щоб останній рядок не переліз на наступний аркуш
const SAFETY_PX = 2 * PX_PER_MM

const BASE_CSS = `
  @page { size: A4; margin: ${MARGIN_MM}mm; }
  * { box-sizing: border-box; margin: 0; }
  html, body { background: #fff; }
  /* geometricPrecision — ширина тексту на екрані та в друці однакова, тож рядки переносяться однаково */
  body { width: 180mm; font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 10pt; line-height: 1.35;
         text-rendering: geometricPrecision; }
  .page { display: flex; flex-direction: column; gap: ${GAP_MM}mm; break-after: page; }
  .page:last-child { break-after: auto; }
  .top { display: flex; align-items: flex-start; justify-content: space-between; gap: 6mm; }
  .pageno { flex: none; white-space: nowrap; }
  .tail { display: flex; flex-direction: column; gap: ${GAP_MM}mm; }
  h1 { font-size: 15pt; }
  .muted { color: #444; }
  table { width: 100%; border-collapse: collapse; }
  table.fixed { table-layout: fixed; }
  tr { break-inside: avoid; }
  th, td { border: 0.3mm solid #000; padding: 1.2mm 1.6mm; text-align: left; vertical-align: top; }
  th { background: #eee; font-weight: 700; }
  .r { text-align: right; white-space: nowrap; }
  /* на екрані — аркуші один під одним; тло між ними дає перегляд */
  @media screen {
    html, body { background: transparent; }
    body { width: 210mm; display: flex; flex-direction: column; gap: 6mm; }
    .page { min-height: 297mm; padding: ${MARGIN_MM}mm; background: #fff; }
  }
`

const pageNo = (n, total) => `<p class="muted pageno">Стор. ${n} з ${total}</p>`

/** Розкласти документ у прихованій рамці й виміряти: місце до таблиці, шапку, рядки, хвіст, стовпці. */
function measure({ css, top, intro, running, tableHead, rows, tail }) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  // без скриптів (аудит 2026-12-06): вміст документа — з даних мережі; рамка лише для вимірювання
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;visibility:hidden;color-scheme:light'
  document.body.appendChild(frame)
  try {
    const doc = frame.contentDocument
    doc.open()
    doc.write(`<!doctype html><html lang="uk"><head><meta charset="utf-8"><style>${BASE_CSS}${css}</style></head><body>
<section class="page"><div class="top"><div>${top}</div>${pageNo('000', '000')}</div>${intro}<table id="rows"><thead><tr>${tableHead}</tr></thead><tbody>${rows.join('')}</tbody></table></section>
<section class="page"><div class="top"><p class="muted">${running}</p>${pageNo('000', '000')}</div><table id="next"><thead><tr><th>№</th></tr></thead></table></section>
<section class="page"><div class="tail" id="tail">${tail}</div></section>
</body></html>`)
    doc.close()
    const table = doc.getElementById('rows')
    const next = doc.getElementById('next')
    // місце від верху аркуша (після поля) до таблиці
    const before = (el) => el.getBoundingClientRect().top - el.closest('.page').getBoundingClientRect().top - MARGIN_MM * PX_PER_MM
    const width = table.getBoundingClientRect().width
    const cols = [...table.tHead.rows[0].cells].map((cell) => (cell.getBoundingClientRect().width / width) * 100)
    // закріпити стовпці — далі висоти рядків такі самі, як будуть на сторінках
    table.insertAdjacentHTML('afterbegin', colgroup(cols))
    table.classList.add('fixed')
    return {
      cols,
      first: before(table),
      other: before(next),
      head: table.tHead.getBoundingClientRect().height,
      rows: [...table.tBodies[0].rows].map((row) => row.getBoundingClientRect().height),
      tail: doc.getElementById('tail').getBoundingClientRect().height + GAP_MM * PX_PER_MM,
    }
  } finally {
    frame.remove()
  }
}

const colgroup = (cols) => `<colgroup>${cols.map((w) => `<col style="width:${w.toFixed(3)}%">`).join('')}</colgroup>`

/**
 * Набрати рядки в сторінки: [[start, end), …]. Хвіст (підсумки, підписи) — на останній; не вміщається —
 * переходить на новий аркуш разом з останнім рядком (підписи самі не лишаються).
 */
export function splitRows(m) {
  const room = (page) => CONTENT_PX - SAFETY_PX - (page === 0 ? m.first : m.other) - m.head
  const pages = []
  let start = 0
  let used = 0
  for (let i = 0; i < m.rows.length; i++) {
    if (i > start && used + m.rows[i] > room(pages.length)) {
      pages.push([start, i])
      start = i
      used = 0
    }
    used += m.rows[i]
  }
  pages.push([start, m.rows.length])
  if (used + m.tail > room(pages.length - 1) && m.rows.length - start > 1) {
    pages[pages.length - 1] = [start, m.rows.length - 1]
    pages.push([m.rows.length - 1, m.rows.length])
  }
  return pages
}

let last = { key: '', html: '' }

/**
 * HTML документа A4, поділений на сторінки.
 * @param {object} d
 * @param {string} d.title        назва вкладки / завдання друку (текст)
 * @param {string} [d.css]        свої стилі документа
 * @param {string} [d.top]        HTML рядка над заголовком першої сторінки (хто і де)
 * @param {string} d.intro        HTML від заголовка до таблиці (перша сторінка)
 * @param {string} d.running      текст угорі наступних сторінок («Накладна № ПН-1»)
 * @param {string} d.tableHead    <th>…</th> шапки таблиці
 * @param {string[]} d.rows       рядки таблиці, кожен — <tr>…</tr>
 * @param {string} [d.tail]       HTML після таблиці (підсумки, підписи)
 */
export function a4Document({ title, css = '', top = '', intro, running, tableHead, rows, tail = '' }) {
  const parts = { css, top, intro, running: escapeHtml(running), tableHead, rows, tail }
  const key = [title, css, top, intro, running, tableHead, tail, rows.join('')].join('\u0000')
  if (last.key === key) return last.html

  const wrap = (body) => `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>${BASE_CSS}${css}</style></head><body>
${body}
</body></html>`
  const table = (cols, chunk) =>
    `<table${cols ? ' class="fixed"' : ''}>${cols ? colgroup(cols) : ''}<thead><tr>${tableHead}</tr></thead><tbody>${chunk.join('')}</tbody></table>`

  let html
  if (typeof document === 'undefined' || !document.body) {
    html = wrap(`<section class="page"><div class="top"><div>${top}</div></div>${intro}${table(null, rows)}<div class="tail">${tail}</div></section>`)
  } else {
    const m = measure(parts)
    const pages = splitRows(m)
    const total = pages.length
    html = wrap(
      pages
        .map(([from, to], i) => {
          const no = total > 1 ? pageNo(i + 1, total) : ''
          const head = i === 0 ? `<div class="top"><div>${top}</div>${no}</div>${intro}` : `<div class="top"><p class="muted">${parts.running}</p>${no}</div>`
          return `<section class="page">${head}${table(m.cols, rows.slice(from, to))}${i === total - 1 ? `<div class="tail">${tail}</div>` : ''}</section>`
        })
        .join('\n')
    )
  }
  last = { key, html }
  return html
}
