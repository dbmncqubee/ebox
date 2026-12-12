/**
 * PDF-накладна з текстом (вивантажена з програми постачальника) → рядки клітинок, як у таблиці Excel, і далі той самий розбір
 * (lib/invoice-parse parseInvoiceRows). Спільне для браузера (lib/invoice-pdf-load.js) і перевірки (scripts/invoice-selftest.mjs);
 * сам pdf.js дає той, хто викликає. Скан (лише картинка, без тексту) не читаємо.
 *
 * Сторінка: шматки тексту pdf.js з координатами → рядки тексту → шапка таблиці (1–3 рядки тексту з назвами стовпців; «Ціна»
 * над «без ПДВ» і «з ПДВ» — дві ціни) → межі стовпців за «білими смугами» між словами → рядок таблиці — клітинки за стовпцями
 * шапки (назва в кілька рядків — одна клітинка). Текст поза таблицею (реквізити, «Разом», підписи) — окремими рядками з
 * позначкою loose: клітинки там — за положенням на сторінці, товаром такий рядок не буває.
 * Сторінка без своєї шапки — стовпці попередньої; та сама шапка на наступній сторінці — таблиця триває.
 */
import { columnOf, isTableEnd, parseAmount } from '@/lib/invoice-parse'

/** Ширина сторінки в одиницях розбору (пороги нижче — у висотах рядка, тож масштаб на них не впливає). */
const PAGE_WIDTH = 2000
/** Текст поза таблицею — клітинки за положенням: стільки смуг на ширину сторінки. */
const SLOTS = 24

/** Сторінка PDF у масштабі розбору. */
export function pageViewport(page, width = PAGE_WIDTH) {
  const base = page.getViewport({ scale: 1 })
  return page.getViewport({ scale: width / base.width })
}

/**
 * Текст сторінки → слова [{ text, item, x0, y0, x1, y1 }] у пікселях viewport. item — номер шматка тексту pdf.js: програми
 * пишуть клітинку одним шматком, тож слова одного шматка — одна клітинка. Ширину шматка ділимо між словами за кількістю літер.
 */
export function pdfPageWords(pdfjs, textContent, viewport) {
  const words = []
  ;(textContent.items ?? []).forEach((item, index) => {
    const str = String(item.str ?? '')
    if (!str.trim()) return
    const tx = pdfjs.Util.transform(viewport.transform, item.transform)
    const size = Math.hypot(tx[2], tx[3]) || 1
    const x = tx[4]
    const baseline = tx[5]
    const width = Math.max((item.width ?? 0) * viewport.scale, size * 0.3 * str.length)
    for (const m of str.matchAll(/\S+/g)) {
      words.push({
        text: m[0],
        item: index,
        x0: x + (width * m.index) / str.length,
        x1: x + (width * (m.index + m[0].length)) / str.length,
        y0: baseline - size * 0.8,
        y1: baseline + size * 0.2,
      })
    }
  })
  return words
}

/** Скільки букв і цифр у тексті сторінок — менше за поріг: це скан. */
export const textCharsOf = (pages) => pages.reduce((n, p) => n + p.words.reduce((m, w) => m + w.text.replace(/[^\p{L}\p{N}]/gu, '').length, 0), 0)
export const MIN_TEXT_CHARS = 40

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0
}
const overlaps = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0

/** Слова → рядки тексту (за висотою), у рядку — зліва направо. */
function textLinesOf(words, H) {
  const lines = []
  for (const w of [...words].sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
    const cy = (w.y0 + w.y1) / 2
    const line = lines.at(-1)
    if (line && Math.abs(line.cy - cy) < H * 0.5) line.words.push(w)
    else lines.push({ cy, words: [w] })
  }
  for (const l of lines) {
    l.words.sort((a, b) => a.x0 - b.x0)
    l.y0 = Math.min(...l.words.map((w) => w.y0))
    l.y1 = Math.max(...l.words.map((w) => w.y1))
    l.text = l.words.map((w) => w.text).join(' ')
  }
  return lines
}

/** Слова рядка → шматки (клітинки): слова одного шматка pdf.js або впритул одне до одного. */
function chunksOf(line, H) {
  const chunks = []
  for (const w of line.words) {
    const last = chunks.at(-1)
    if (last && (last.item === w.item || w.x0 - last.x1 < H * 0.15)) {
      last.text += ` ${w.text}`
      last.x1 = Math.max(last.x1, w.x1)
      last.item = w.item
    } else chunks.push({ text: w.text, item: w.item, x0: w.x0, x1: w.x1 })
  }
  return chunks
}

/**
 * Рядки тексту шапки → стовпці [{ text, x0, x1 }] зліва направо. Шматки різних рядків, що стоять один над одним, — один
 * стовпець («Кіль-» / «кість»); шматок над двома й більше шматками рядка нижче («Ціна» над «без ПДВ» і «з ПДВ») — спільна
 * назва: дописуємо її спереду кожному з них.
 */
function headColumns(group, H) {
  const rows = group.map((line, li) => chunksOf(line, H).map((c) => ({ ...c, li })))
  const all = rows.flat()
  const parent = new Map()
  for (const a of all) {
    for (const lower of rows.slice(a.li + 1)) {
      const under = lower.filter((b) => overlaps(a, b))
      if (under.length >= 2) parent.set(a, [...(parent.get(a) ?? []), ...under])
    }
  }
  const root = new Map(all.map((c) => [c, c]))
  const find = (c) => (root.get(c) === c ? c : find(root.get(c)))
  for (const a of all) {
    if (parent.has(a)) continue
    for (const b of all) if (b.li > a.li && !parent.has(b) && overlaps(a, b)) root.set(find(b), find(a))
  }
  const groups = new Map()
  for (const c of all) {
    if (parent.has(c)) continue
    const r = find(c)
    groups.set(r, [...(groups.get(r) ?? []), c])
  }
  const cols = [...groups.values()].map((members) => {
    members.sort((a, b) => a.li - b.li || a.x0 - b.x0)
    const prefix = [...parent].filter(([, kids]) => kids.some((k) => members.includes(k))).map(([p]) => p).sort((a, b) => a.li - b.li)
    return { members, prefix }
  })
  // «без ПДВ» / «з ПДВ» без назви над собою («Ціна» вужча за проміжок між ними й не стоїть точно над ними) — назва від
  // найближчої «Ціни» чи «Суми» рядком вище; така «Ціна» сама стовпцем уже не буде
  const used = new Set()
  for (const col of cols) {
    const own = col.members.map((c) => c.text).join(' ')
    if (col.prefix.length || columnOf(own) || !/(пдв|ндс)/iu.test(own)) continue
    const top = col.members[0]
    const cx = (top.x0 + top.x1) / 2
    const above = all
      .filter((c) => c.li < top.li && ['price', 'sum'].includes(columnOf(c.text)?.key))
      .sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - cx) - Math.abs((b.x0 + b.x1) / 2 - cx))[0]
    if (!above) continue
    col.prefix = [above]
    used.add(above)
  }
  return cols
    .filter((col) => !(col.members.length === 1 && used.has(col.members[0])))
    .map(({ members, prefix }) => ({
      text: [...prefix, ...members].map((c) => c.text).join(' '),
      x0: Math.min(...members.map((c) => c.x0)),
      x1: Math.max(...members.map((c) => c.x1)),
    }))
    .sort((a, b) => a.x0 - b.x0)
}

const amounts = (words) => words.filter((w) => parseAmount(w.text) != null).length

/**
 * Шапка таблиці на сторінці: 1–3 рядки тексту поспіль (без рядка чисел), де найбільше наших стовпців. Рядок впритул
 * (перенос у клітинці шапки: «Найменування» / «товару») — до шапки; рядок через проміжок без нових стовпців (реквізит над
 * таблицею) — ні. → { index, size, cols } чи null.
 */
function findHead(lines, H) {
  let best = null
  lines.forEach((line, i) => {
    let tight = 0
    for (let size = 1; size <= 3 && i + size <= lines.length; size += 1) {
      const group = lines.slice(i, i + size)
      const last = group.at(-1)
      if (amounts(last.words) >= 2) break
      if (size > 1) {
        const gap = last.y0 - group.at(-2).y1
        if (gap > H * 1.2) break
        tight += gap < H * 0.5 ? 1 : -1
      }
      const cols = headColumns(group, H)
      const keys = cols.map((c) => columnOf(c.text)?.key).filter(Boolean)
      if (!keys.includes('name') || !keys.some((k) => k === 'qty' || k === 'price' || k === 'sum')) continue
      const score = keys.length * 10 + tight
      if (!best || score > best.score) best = { index: i, size, cols, score }
    }
  })
  return best
}

/**
 * Межі стовпців — за «білими смугами» рядків таблиці: де по всій висоті немає жодного слова, там межа клітинок (назва
 * тягнеться праворуч від слова «Товар», числа притиснуті до правого краю — саме слово шапки межі не дає). Смуга під двома
 * назвами шапки — ділимо між ними посередині; смуга без назви — до найближчої. → [{ col, x0, x1 }].
 */
function bandsOf(lines, cols, H) {
  const boxes = [...lines.flatMap((l) => l.words), ...cols]
  const minX = Math.floor(Math.min(...boxes.map((w) => w.x0)))
  const maxX = Math.ceil(Math.max(...boxes.map((w) => w.x1)))
  const cover = new Uint16Array(maxX - minX + 2)
  for (const w of boxes) for (let x = Math.floor(w.x0); x <= Math.ceil(w.x1); x += 1) cover[x - minX] += 1
  // пробіл між словами однієї клітинки («1 080,00») — не межа
  const bridge = H * 0.6
  const runs = []
  let from = -1
  let gap = 0
  for (let i = 0; i < cover.length; i += 1) {
    if (cover[i] > 0) {
      if (from < 0) from = i
      gap = 0
    } else if (from >= 0 && (gap += 1) > bridge) {
      runs.push([from + minX, i - gap + minX])
      from = -1
      gap = 0
    }
  }
  if (from >= 0) runs.push([from + minX, cover.length - 1 - gap + minX])
  const bands = []
  for (const [x0, x1] of runs) {
    const inside = cols.map((c, col) => ({ ...c, col })).filter((c) => Math.min(x1, c.x1) - Math.max(x0, c.x0) > 0)
    if (inside.length === 0) {
      // стовпець без назви в шапці лише з цілими 1, 2, 3… — номери рядків: не беремо нікуди
      const own = lines.flatMap((l) => l.words).filter((w) => (w.x0 + w.x1) / 2 >= x0 && (w.x0 + w.x1) / 2 <= x1)
      const numbers = own.length > 0 && own.every((w) => /^\d{1,4}[.)]?$/.test(w.text))
      bands.push({ col: numbers ? -1 : nearest(cols, (x0 + x1) / 2), x0, x1 })
    }
    inside.forEach((c, i) => {
      const left = i === 0 ? x0 : (inside[i - 1].x1 + c.x0) / 2
      const right = i === inside.length - 1 ? x1 : (c.x1 + inside[i + 1].x0) / 2
      bands.push({ col: c.col, x0: left, x1: right })
    })
  }
  return bands
}

function nearest(boxes, x) {
  let best = 0
  let dist = Infinity
  boxes.forEach((b, i) => {
    const d = x < b.x0 ? b.x0 - x : x > b.x1 ? x - b.x1 : 0
    if (d < dist) {
      dist = d
      best = i
    }
  })
  return best
}

/** Слово → номер стовпця шапки. */
const colOf = (bands, w) => {
  const x = (w.x0 + w.x1) / 2
  const hit = bands.find((b) => x >= b.x0 && x <= b.x1)
  return hit ? hit.col : bands[nearest(bands, x)].col
}

/** Рядок тексту поза таблицею → клітинки за положенням на сторінці (реквізити ліворуч і праворуч не злипаються). */
function looseRow(line, H, width) {
  const row = new Array(SLOTS).fill('')
  for (const c of chunksOf(line, H)) {
    const slot = Math.max(0, Math.min(SLOTS - 1, Math.floor((c.x0 / width) * SLOTS)))
    row[slot] = row[slot] ? `${row[slot]} ${c.text}` : c.text
  }
  row.loose = true
  return row
}

/**
 * Сторінки PDF ([{ words, width }]) → рядки клітинок для parseInvoiceRows: текст поза таблицею — loose, шапка — назви
 * стовпців, рядки таблиці — клітинки за стовпцями шапки.
 */
export function pdfRows(pages) {
  const rows = []
  let cols = null
  for (const page of pages) {
    const words = page.words ?? []
    if (!words.length) continue
    const H = median(words.map((w) => w.y1 - w.y0)) || 20
    const width = page.width || PAGE_WIDTH
    const lines = textLinesOf(words, H)
    const head = findHead(lines, H)
    let start = 0
    if (head) {
      for (const line of lines.slice(0, head.index)) rows.push(looseRow(line, H, width))
      cols = head.cols
      rows.push(cols.map((c) => c.text))
      start = head.index + head.size
    } else if (cols) {
      // сторінка-продовження без своєї шапки: угорі — назва документа, номер аркуша; таблиця — з першого рядка товару
      // (номер, кількість, ціна чи сума — від трьох чисел)
      const first = lines.findIndex((l) => amounts(l.words) >= 3)
      start = first < 0 ? lines.length : first
      for (const line of lines.slice(0, start)) rows.push(looseRow(line, H, width))
    }
    if (!cols) {
      for (const line of lines) rows.push(looseRow(line, H, width))
      continue
    }
    // рядки таблиці — до «Разом / Всього», підписів чи великого проміжку (далі реквізити)
    const body = []
    const gaps = []
    let end = lines.length
    for (let i = start; i < lines.length; i += 1) {
      const line = lines[i]
      const prev = body.at(-1)
      const gap = prev ? line.y0 - prev.y1 : 0
      if (isTableEnd(line.text) || (prev && gap > Math.max(H * 2, median(gaps) * 2.2))) {
        end = i
        break
      }
      if (prev) gaps.push(gap)
      body.push(line)
    }
    if (body.length) {
      const bands = bandsOf(body, cols, H)
      const name = cols.findIndex((c) => columnOf(c.text)?.key === 'name')
      // клітинка в кілька рядків тексту (назва з переносом) — один рядок таблиці: рядки впритул, числа — лише в одному з них
      const numbered = (line) => line.words.some((w) => colOf(bands, w) !== name && parseAmount(w.text) != null)
      let group = null
      const flush = () => {
        if (!group) return
        const cells = cols.map(() => [])
        for (const line of group.lines) {
          for (const w of line.words) {
            const col = colOf(bands, w)
            if (col >= 0) cells[col].push(w.text)
          }
        }
        rows.push(cells.map((c) => c.join(' ')))
      }
      for (const line of body) {
        const prev = group?.lines.at(-1)
        if (group && line.y0 - prev.y1 < H * 0.5 && !(group.numbered && numbered(line))) {
          group.lines.push(line)
          group.numbered ||= numbered(line)
        } else {
          flush()
          group = { lines: [line], numbered: numbered(line) }
        }
      }
      flush()
    }
    for (const line of lines.slice(end)) rows.push(looseRow(line, H, width))
  }
  return rows
}
