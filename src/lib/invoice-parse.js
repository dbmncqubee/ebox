/**
 * Розбір накладної постачальника (прихід з фото чи файлу; власник 2026-12-12) — без React і без браузера:
 *   parseOcrPages(pages)  — слова з розпізнавача (текст + прямокутник на фото) → таблиця товарів і шапка документа;
 *   parseInvoiceRows(rows) — рядки таблиці з файлу (.xlsx / .xls / .csv) → те саме.
 * Результат: { header: { number, date, supplier, taxId, total }, lines: [{ n, name, sku, code, unit, qty, price, sum,
 *   unread: { qty?, price?, sum?, code? }, box?, headBox? }], found: так / ні (знайшлась шапка таблиці) }.
 * box / headBox — де рядок і шапка таблиці на вирівняному фото ({ page, x, y, w, h }) — для вирізки рядка на сторінці перевірки.
 * Стовпці шукаємо за назвами в шапці (№, Товар / Найменування, Артикул, Штрихкод, Од., Кількість, Ціна, Сума — українською й
 * російською; ті самі назви, що й у завантаженні товарів, lib/products-columns), рядки — за висотою на фото.
 */
import { headerKey, isBarcode } from '@/lib/products-columns'

/* ---------- числа ---------- */

/** Схожі на цифри літери, які розпізнавач плутає в стовпцях чисел. */
const DIGIT_LOOKALIKE = { O: '0', o: '0', О: '0', о: '0', D: '0', l: '1', I: '1', '|': '1', і: '1', І: '1', з: '3', З: '3', б: '6', S: '5', s: '5', B: '8', В: '8' }

/**
 * Число з накладної: «1 080,00», «1080.00», «1.080,00», «1,080.00», «54» → число; не число — null.
 * fixed — довелося замінити літеру на цифру (такому числу менше віри).
 */
export function parseAmount(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? { value: raw, fixed: false } : null
  let text = String(raw ?? '')
    .replace(/[  ]/g, ' ')
    .replace(/(грн\.?|uah|₴|шт\.?)/giu, '')
    .trim()
  if (!text) return null
  let fixed = false
  text = text.replace(/[A-Za-zА-Яа-яІіЇїЄє|]/gu, (ch) => {
    if (DIGIT_LOOKALIKE[ch]) {
      fixed = true
      return DIGIT_LOOKALIKE[ch]
    }
    return ch
  })
  text = text.replace(/\s+/g, '').replace(/[’'`]/g, '')
  if (!/^-?[\d.,]+$/.test(text)) return null
  const lastComma = text.lastIndexOf(',')
  const lastDot = text.lastIndexOf('.')
  let normalized
  if (lastComma >= 0 && lastDot >= 0) {
    // «1.080,00» чи «1,080.00»: останній знак — десятковий
    const dec = lastComma > lastDot ? ',' : '.'
    normalized = text.replace(dec === ',' ? /\./g : /,/g, '').replace(dec, '.')
  } else if (lastComma >= 0 || lastDot >= 0) {
    const parts = text.split(lastComma >= 0 ? ',' : '.')
    // один знак — десятковий («0,125» кг теж буває); кілька однакових («1.080.000») — тисячі
    normalized = parts.length > 2 ? parts.join('') : parts.join('.')
  } else normalized = text
  const value = Number(normalized)
  return Number.isFinite(value) ? { value, fixed } : null
}

/** Лише цифри коду (штрихкод: «4820 2451 0006 0» → «4820245100060»); «—», «-» — немає. */
export function codeDigits(raw) {
  const text = String(raw ?? '').trim()
  if (!text || /^[-—–_.]+$/.test(text)) return ''
  const compact = text.replace(/[\s ]/g, '')
  return /^\d+$/.test(compact) ? compact : text
}

/** Схоже на EAN / UPC (8, 12, 13 цифр), але контрольна цифра не та — значить, цифру прочитано неправильно. */
export function isBrokenBarcode(code) {
  return /^(\d{8}|\d{12,13})$/.test(code) && !isBarcode(code)
}

/* ---------- назви стовпців ---------- */

const norm = (text) =>
  String(text ?? '')
    .toLocaleLowerCase('uk')
    .replace(/[’ʼ`´']/gu, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Слово (чи кілька) шапки → стовпець накладної. «код» — двозначне (артикул чи штрихкод — вирішує вміст). */
const HEAD_WORDS = [
  ['n', /^(№|n|no|nº|#|мо|ме|ne|n°|№п\/п|п\/п|№ п\/п|н\/п|поз\.?|позиція)$/u],
  ['code', /^(штрих.?код\w*|штрих|ean.?\d*|gtin|barcode|шк)$/u],
  ['sku', /^(артикул\w*|арт\.?|sku|vendor.?code)$/u],
  ['codeLike', /^(код|code|код товару|код товара)$/u],
  ['name', /^(товар\w*|найменуван\w*|наименован\w*|назва|название|номенклатура|product|позиції|продукція)$/u],
  ['unit', /^(од\.?|од\.? ?вим\.?|одиниц\w*|ед\.?|ед\.? ?изм\.?|вим\.?|unit)$/u],
  ['qty', /^(кількість|к-?сть|к-?ть|кільк\.?|количество|кол-?во|к-?во|qty|quantity)$/u],
  ['price', /^(ціна|цена|price|ціна,?|вартість од\w*)$/u],
  ['sum', /^(сума|сумма|sum|amount|вартість|стоимость|разом|всього)$/u],
]

/** Текст клітинки шапки (файл) чи слова шапки (фото) → стовпець або null. */
export function headWord(raw) {
  const text = norm(raw).replace(/[:*]+$/u, '').replace(/,$/, '')
  if (!text) return null
  for (const [key, re] of HEAD_WORDS) if (re.test(text)) return key
  // цілі назви з файлів інших програм («Ціна без ПДВ, грн», «Сума з ПДВ», «Найменування товару») — за першим словом
  // і через спільний словник завантаження товарів
  const first = text.split(/[\s,(]/u)[0]
  if (first && first !== text) {
    for (const [key, re] of HEAD_WORDS) if (re.test(first)) return key
  }
  const found = headerKey(raw).key
  return { name: 'name', sku: 'sku', code: 'code', unit: 'unit', quantity: 'qty', purchasePrice: 'price', salePrice: 'price' }[found] ?? null
}

/* ---------- шапка документа ---------- */

// форма власності на початку назви (\b у JavaScript — лише для латиниці, тому межі слова — через \p{L})
const FIRM_RE = /(?<!\p{L})(ТОВ|ФОП|ПП|ПрАТ|ПАТ|ТзОВ|ООО|ЧП|АТ)(?!\p{L})/u

const MONTHS = ['січ', 'лют', 'берез', 'квіт', 'трав', 'черв', 'лип', 'серп', 'верес', 'жовт', 'листоп', 'груд']
const MONTHS_RU = ['янв', 'фев', 'март', 'апр', 'ма', 'июн', 'июл', 'авг', 'сент', 'окт', 'нояб', 'дек']
const pad = (n) => String(n).padStart(2, '0')

/** Дата в тексті → «ДД.ММ.РРРР» або ''. */
export function findDate(text) {
  const t = norm(text)
  const num = /(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4}|\d{2})\b/u.exec(t)
  if (num) {
    const [, d, m, y] = num
    if (Number(d) <= 31 && Number(m) <= 12) return `${pad(d)}.${pad(m)}.${y.length === 2 ? `20${y}` : y}`
  }
  const words = /(\d{1,2})\s+([а-яіїєґ]+)\s+(\d{4})/u.exec(t)
  if (words) {
    const [, d, word, y] = words
    let m = MONTHS.findIndex((p) => word.startsWith(p))
    if (m < 0) m = MONTHS_RU.findIndex((p) => word.startsWith(p))
    if (m >= 0) return `${pad(d)}.${pad(m + 1)}.${y}`
  }
  return ''
}

const TOTAL_RE = /(разом|всього|усього|итого|всего|до сплати|к оплате|сума до сплати)/iu
const STOP_RE = /^(разом|всього|усього|итого|всего|до сплати|к оплате|продовження|продолжение)/iu

/**
 * Шапка документа з рядків тексту (зверху вниз): № і дата накладної, постачальник (ТОВ / ФОП …), ЄДРПОУ (8 цифр) чи
 * РНОКПП / ІПН (10), сума за накладною («Разом», «Всього», «До сплати»).
 */
export function docFields(textLines) {
  const out = { number: '', date: '', supplier: '', taxId: '', totals: [] }
  textLines.forEach((raw, i) => {
    const line = String(raw ?? '').replace(/\s+/g, ' ').trim()
    if (!line) return
    if (!out.number) {
      const m = /накладн[\p{L}]*\s*(?:№|n[oº°]?|мо|ме|ne|#)?\s*:?\s*([\p{L}\p{N}][\p{L}\p{N}\-/.]*\d[\p{L}\p{N}\-/.]*)/iu.exec(line)
      if (m) {
        out.number = m[1].replace(/[.,]$/, '')
        // дата — у тому ж рядку («№ 12 від 10.12.2026») або в наступному («від 10 грудня 2026 р.»)
        out.date = findDate(line.slice(m.index + m[0].length)) || findDate(textLines[i + 1] ?? '') || out.date
      }
    }
    if (!out.supplier && /постачальник|поставщик|продавець|продавец/iu.test(line)) {
      const after = line.replace(/^.*?(постачальник|поставщик|продавець|продавец)\s*:?\s*/iu, '')
      out.supplier = cleanSupplier(after)
      out.taxId = out.taxId || taxIdOf(line) || taxIdOf(textLines[i + 1] ?? '')
    }
    if (TOTAL_RE.test(line)) {
      // «Разом 4380» у файлі — і без копійок
      const nums = [...line.matchAll(/\d[\d\s ]*(?:[.,]\d{2})?(?!\d)/gu)].map((m) => parseAmount(m[0])?.value).filter((v) => v != null)
      if (nums.length) out.totals.push(nums[nums.length - 1])
    }
  })
  if (!out.supplier) {
    const firm = textLines.map((l) => String(l ?? '')).find((l) => FIRM_RE.test(l))
    if (firm) {
      out.supplier = cleanSupplier(firm.slice(firm.search(FIRM_RE)))
      out.taxId = out.taxId || taxIdOf(firm)
    }
  }
  if (!out.taxId) out.taxId = textLines.map(taxIdOf).find(Boolean) ?? ''
  return out
}

function taxIdOf(line) {
  const text = String(line ?? '')
  const edr = /(єдрпоу|едрпоу|єдрпоу|код)\D{0,12}(\d{8})\b/iu.exec(text)
  if (edr) return edr[2]
  const ipn = /(іпн|рнокпп|инн|ідентифікаційний)\D{0,12}(\d{10})\b/iu.exec(text)
  return ipn ? ipn[2] : ''
}

/** «ТОВ «Мото-Трейд», ЄДРПОУ 43219876, м. Київ…» → «ТОВ «Мото-Трейд»». */
function cleanSupplier(text) {
  return String(text ?? '')
    .split(/,?\s*(єдрпоу|едрпоу|іпн|рнокпп|инн|код|адреса|м\.\s|тел)/iu)[0]
    .replace(/[,;:\s]+$/u, '')
    // сміття розпізнавання перед назвою («; ТОВ …»)
    .replace(/^[^\p{L}\p{N}«"]+/u, '')
    .trim()
    .slice(0, 100)
}

/* ---------- таблиця з файлу ---------- */

/** Рядки файлу (масиви клітинок) → накладна. Шапка таблиці — серед перших 40 рядків, де найбільше наших стовпців. */
export function parseInvoiceRows(rows) {
  let headAt = -1
  let best = null
  rows.slice(0, 40).forEach((row, i) => {
    const keys = (row ?? []).map((cell) => headWord(cell))
    const set = new Set(keys.filter(Boolean))
    if (!set.has('name') || !(set.has('qty') || set.has('price') || set.has('sum'))) return
    if (!best || set.size > best.size) {
      best = set
      headAt = i
    }
  })
  const textOf = (row) => (row ?? []).map((c) => String(c ?? '').trim()).filter(Boolean).join(' ')
  if (headAt < 0) {
    const header = finishHeader(docFields(rows.map(textOf)), [])
    return { header, lines: [], found: false }
  }
  const cols = {}
  const ambiguous = []
  ;(rows[headAt] ?? []).forEach((cell, index) => {
    const key = headWord(cell)
    if (key === 'codeLike') ambiguous.push(index)
    else if (key && !(key in cols)) cols[key] = index
  })
  const body = []
  let after = rows.length
  for (let i = headAt + 1; i < rows.length; i += 1) {
    const row = rows[i] ?? []
    const text = textOf(row)
    if (STOP_RE.test(text) || (TOTAL_RE.test(text) && !String(row[cols.name] ?? '').trim())) {
      after = i
      break
    }
    body.push(row)
  }
  // «Код» — за вмістом: штрихкоди → штрихкод, інакше артикул (якщо такого стовпця ще немає)
  for (const index of ambiguous) {
    const values = body.map((r) => String(r[index] ?? '').trim()).filter(Boolean)
    const barcodes = values.filter((v) => isBarcode(v.replace(/\s/g, ''))).length
    if (values.length && barcodes / values.length >= 0.6 && !('code' in cols)) cols.code = index
    else if (!('sku' in cols)) cols.sku = index
  }
  const lines = []
  for (const row of body) {
    const name = String(row[cols.name] ?? '').replace(/\s+/g, ' ').trim()
    const qty = parseAmount(row[cols.qty])
    const price = parseAmount(row[cols.price])
    const sum = parseAmount(row[cols.sum])
    // рядок товару: є назва і хоч одне число (порожні й підзаголовки розділів — пропускаємо)
    if (!name || (!qty && !price && !sum)) continue
    lines.push(
      makeLine(lines.length + 1, {
        name,
        sku: String(row[cols.sku] ?? '').trim(),
        code: codeDigits(typeof row[cols.code] === 'number' ? String(row[cols.code]) : row[cols.code]),
        unit: String(row[cols.unit] ?? '').trim(),
        qty,
        price,
        sum,
      })
    )
  }
  const fields = docFields([...rows.slice(0, headAt).map(textOf), ...rows.slice(after).map(textOf)])
  return { header: finishHeader(fields, lines), lines, found: true }
}

function makeLine(n, { name, sku, code, unit, qty, price, sum, box, headBox }) {
  const unread = {}
  if (!qty) unread.qty = true
  if (!price) unread.price = true
  if (qty?.fixed) unread.qty = true
  if (price?.fixed) unread.price = true
  if (sum?.fixed) unread.sum = true
  return {
    n,
    name,
    sku: sku || '',
    code: code || '',
    unit: unit || '',
    qty: qty ? qty.value : null,
    price: price ? price.value : null,
    // немає суми в накладній — кількість × ціна (звіряти нічого)
    sum: sum ? sum.value : null,
    unread,
    ...(box ? { box } : {}),
    ...(headBox ? { headBox } : {}),
  }
}

/** Сума за накладною: з кількох «Разом / Всього» — та, що збігається з рядками, інакше остання. */
function finishHeader(fields, lines) {
  const linesSum = Math.round(lines.reduce((s, l) => s + (l.sum ?? (l.qty ?? 0) * (l.price ?? 0)), 0) * 100) / 100
  const total = fields.totals.find((t) => Math.abs(t - linesSum) < 0.01) ?? fields.totals.at(-1) ?? null
  return { number: fields.number, date: fields.date, supplier: fields.supplier, taxId: fields.taxId, total }
}

/* ---------- таблиця з фото ---------- */

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0
}

/** Слова → рядки тексту: слово йде в рядок, з яким перекривається по висоті хоч наполовину; у рядку — зліва направо. */
function textLinesOf(words) {
  const H = median(words.map((w) => w.y1 - w.y0)) || 20
  const sorted = [...words].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2)
  const lines = []
  for (const w of sorted) {
    const cy = (w.y0 + w.y1) / 2
    let line = null
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 4; i -= 1) {
      const l = lines[i]
      // висока пляма поруч («00091» разом із лінією під ним) — за перекриттям з основною смугою рядка
      const overlap = Math.min(w.y1, l.cy + H / 2) - Math.max(w.y0, l.cy - H / 2)
      if (Math.abs(l.cy - cy) < H * 0.55 || overlap >= Math.min(H, w.y1 - w.y0) * 0.6) {
        line = l
        break
      }
    }
    if (line) {
      line.words.push(w)
      // середина рядка — за словами звичайної висоти
      const normal = line.words.filter((x) => x.y1 - x.y0 < H * 1.4)
      const base = normal.length ? normal : line.words
      line.cy = base.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / base.length
    } else lines.push({ cy, words: [w] })
  }
  for (const l of lines) {
    l.words.sort((a, b) => a.x0 - b.x0)
    l.y0 = Math.min(...l.words.map((w) => w.y0))
    l.y1 = Math.max(...l.words.map((w) => w.y1))
    l.text = l.words.map((w) => w.text).join(' ')
  }
  return { lines, H }
}

/** Шапка таблиці на сторінці: рядок тексту (чи два поспіль) з найбільшою кількістю назв стовпців. */
function findHead(lines) {
  let best = null
  lines.forEach((line, i) => {
    const group = [line, lines[i + 1]].filter(Boolean)
    // другий рядок — лише якщо він одразу під першим (шапка у два рядки: «Ціна» / «без ПДВ»)
    // і без цифр (інакше це вже перший товар)
    const second = group[1]
    const two = second && second.y0 - line.y1 < (line.y1 - line.y0) * 1.2 && !/\d/.test(second.text) ? group : [line]
    const cols = []
    for (const l of two) {
      for (const w of l.words) {
        const key = headWord(w.text)
        if (key) cols.push({ key, x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1 })
      }
    }
    const keys = new Set(cols.map((c) => c.key))
    if (!keys.has('name') || !(keys.has('qty') || keys.has('price') || keys.has('sum')) || keys.size < 3) return
    if (!best || keys.size > best.keys.size) best = { index: i, keys, cols, lines: two }
  })
  return best
}

/** Слова сторінки, що можуть бути текстом: з літерами чи цифрами і не тонкі риски (залишки ліній таблиці, плями). */
function realWords(words) {
  // «№» — не літера й не цифра, але це шапка стовпця номерів
  const list = (words ?? []).filter((w) => /[\p{L}\p{N}№]/u.test(String(w.text ?? '')))
  const H = median(list.map((w) => w.y1 - w.y0)) || 20
  return list.filter((w) => w.x1 - w.x0 >= Math.max(3, H * 0.15) && w.y1 - w.y0 >= H * 0.35)
}

/**
 * Таблиця сторінки: шапка, смуги стовпців, рядки товарів (клітинки), межі таблиці, текст над і під нею. null — шапки немає.
 * page.extra — слова другого читання окремих стовпців ([{ key, words }], lib/invoice-ocr): ними заповнюємо порожні клітинки
 * (одну цифру кількості розпізнавач у загальному читанні часто пропускає).
 */
function tableOf(page) {
  const words = realWords(page.words)
  if (!words.length) return { textLines: [], head: null }
  const { lines: textLines, H } = textLinesOf(words)
  const head = findHead(textLines)
  if (!head) return { textLines, head: null, H }
  const headEnd = head.index + head.lines.length
  // стовпці: слово шапки → межі; одна назва з кількох слів («Од. вим.») — найширша
  const cols = []
  for (const c of head.cols) {
    const key = c.key === 'codeLike' ? (head.keys.has('code') ? 'sku' : head.keys.has('sku') ? 'code' : 'codeLike') : c.key
    const same = cols.find((x) => x.key === key)
    if (same) {
      same.x0 = Math.min(same.x0, c.x0)
      same.x1 = Math.max(same.x1, c.x1)
    } else cols.push({ key, x0: c.x0, x1: c.x1 })
  }
  cols.sort((a, b) => a.x0 - b.x0)
  const headY0 = Math.min(...head.cols.map((c) => c.y0))
  const headY1 = Math.max(...head.lines.map((l) => l.y1))
  let tableX0 = Math.min(...cols.map((c) => c.x0))
  let tableX1 = Math.max(...cols.map((c) => c.x1))
  const before = textLines.slice(0, head.index).map((l) => l.text)
  const after = []
  // рядки таблиці: від шапки до «Разом / Всього / Продовження» чи великої порожнечі
  const tableLines = []
  let stopped = false
  for (const line of textLines.slice(headEnd)) {
    const prevLine = tableLines.at(-1)
    if (stopped || STOP_RE.test(line.text.trim()) || TOTAL_RE.test(line.words.slice(0, 3).map((w) => w.text).join(' ')) || (prevLine && line.y0 - prevLine.y1 > H * 5)) {
      stopped = true
      after.push(line.text)
      continue
    }
    tableLines.push(line)
  }
  const bands = columnBands(tableLines, head, cols, H)
  const rows = []
  for (const line of tableLines) {
    const prev = rows.at(-1)
    const cells = {}
    for (const w of line.words) {
      const key = bandOf(bands, (w.x0 + w.x1) / 2)
      if (!key) continue
      if (cells[key]) {
        cells[key].text += ` ${w.text}`
        cells[key].conf = Math.min(cells[key].conf, w.conf ?? 100)
      } else cells[key] = { text: w.text, conf: w.conf ?? 100 }
    }
    // порожні клітинки — з другого читання стовпця
    for (const { key, words: more } of page.extra ?? []) {
      if (cells[key]) continue
      const band = bands.find((b) => b.key === key)
      const hits = (more ?? []).filter((w) => {
        const cx = (w.x0 + w.x1) / 2
        const cy = (w.y0 + w.y1) / 2
        return /\d/.test(w.text) && cy >= line.y0 - H * 0.3 && cy <= line.y1 + H * 0.3 && (!band || (cx >= band.x0 - H && cx <= band.x1 + H))
      })
      if (hits.length) cells[key] = { text: hits.map((w) => w.text).join(' '), conf: Math.min(...hits.map((w) => w.conf ?? 100)) }
    }
    const nCell = cells.n && /^\D?\d{1,4}\D?$/.test(cells.n.text.replace(/\s/g, ''))
    const hasNumbers = ['qty', 'price', 'sum'].filter((k) => cells[k] && parseAmount(cells[k].text)).length >= 2
    const starts = cols.some((c) => c.key === 'n') ? nCell || hasNumbers : hasNumbers
    if (starts) {
      rows.push({ cells, y0: line.y0, y1: line.y1, hasNumbers })
      tableX0 = Math.min(tableX0, line.words[0].x0)
      tableX1 = Math.max(tableX1, line.words.at(-1).x1)
    } else if (prev && cells.name && !hasNumbers && Object.keys(cells).length <= 2) {
      // назва в два рядки — продовження попереднього товару
      if (prev.cells.name) prev.cells.name.text = `${prev.cells.name.text} ${cells.name.text}`
      else prev.cells.name = cells.name
      prev.y1 = line.y1
    }
    // інакше — друга лінія шапки чи пояснення під нею: не товар
  }
  return { textLines, H, head, bands, rows, tableX0, tableX1, headY0, headY1, before, after }
}

/**
 * Що прочитати ще раз окремо (lib/invoice-ocr): вузька смуга стовпця «Кількість» на всю висоту таблиці — одинокі цифри
 * («4», «6») у загальному читанні губляться, а в стовпці читаються надійно. → [{ key, rect: { left, top, width, height } }].
 */
export function secondPassRects(page) {
  const t = tableOf(page)
  if (!t.head || !t.rows.length) return []
  const out = []
  for (const key of ['qty']) {
    const band = t.bands.find((b) => b.key === key)
    if (!band || t.rows.every((r) => r.cells[key])) continue
    const left = Math.max(0, Math.floor(band.x0 - t.H * 0.6))
    const top = Math.max(0, Math.floor(t.headY1 + t.H * 0.2))
    const right = Math.min(page.width ?? Infinity, Math.ceil(band.x1 + t.H * 0.6))
    const bottom = Math.min(page.height ?? Infinity, Math.ceil(t.rows.at(-1).y1 + t.H * 0.6))
    if (right > left && bottom > top) out.push({ key, rect: { left, top, width: right - left, height: bottom - top } })
  }
  return out
}

/**
 * Сторінки розпізнавання → накладна. pages: [{ words: [{ text, x0, y0, x1, y1, conf }], width, height, extra? }] — координати
 * на вирівняному фото (lib/invoice-image prepareInvoicePage).
 */
export function parseOcrPages(pages) {
  const allText = []
  const lines = []
  let found = false
  pages.forEach((page, pageIndex) => {
    const t = tableOf(page)
    if (!t.head) {
      allText.push(...t.textLines.map((l) => l.text))
      return
    }
    found = true
    allText.push(...t.before, ...t.after)
    const pad = t.H * 0.45
    for (const r of t.rows) {
      const get = (k) => r.cells[k]?.text ?? ''
      const amount = (k) => {
        const parsed = r.cells[k] ? parseAmount(r.cells[k].text) : null
        // розпізнавач зовсім не впевнений у цифрах — число під сумнівом (звірка «кількість × ціна = сума» вирішить)
        return parsed && r.cells[k].conf < 35 ? { ...parsed, fixed: true } : parsed
      }
      const code = codeDigits(get('code').replace(/[^\d\s—–-]/g, (ch) => DIGIT_LOOKALIKE[ch] ?? ch))
      lines.push(
        makeLine(lines.length + 1, {
          name: withoutRowNumber(get('name').replace(/\s+/g, ' ').trim(), lines.length + 1),
          sku: get('sku').replace(/\s+/g, '').trim(),
          code: /^\d+$/.test(code) ? code : code.replace(/\s/g, ''),
          unit: get('unit'),
          qty: amount('qty'),
          price: amount('price'),
          sum: amount('sum'),
          box: { page: pageIndex, x: t.tableX0 - pad, y: r.y0 - pad, w: t.tableX1 - t.tableX0 + pad * 2, h: r.y1 - r.y0 + pad * 2 },
          headBox: { page: pageIndex, x: t.tableX0 - pad, y: t.headY0 - pad, w: t.tableX1 - t.tableX0 + pad * 2, h: t.headY1 - t.headY0 + pad * 2 },
        })
      )
    }
  })
  const header = finishHeader(docFields(allText), lines)
  return { header, lines, found }
}

/** Номер рядка, що прилип до назви («4 Ланцюг привідний» — стовпець «№» без назви в шапці) — прибираємо, якщо це саме він. */
function withoutRowNumber(name, n) {
  const m = /^(\d{1,3})[.)]?\s+(?=\p{L})/u.exec(name)
  return m && Number(m[1]) === n ? name.slice(m[0].length) : name
}

/**
 * Межі стовпців — за «білими смугами» таблиці: де по всій висоті рядків немає жодного слова, там межа клітинок
 * (назва товару тягнеться праворуч від слова «Товар», числа — ліворуч від «Сума», тож саме слово шапки межі не дає).
 * Смуга без назви в шапці — до найближчої назви; дві назви в одній смузі (клітинки впритул) — ділимо між ними посередині.
 * → [{ key, x0, x1 }] зліва направо.
 */
function columnBands(tableLines, head, cols, H) {
  const words = [...tableLines.flatMap((l) => l.words), ...head.cols]
  if (!words.length) return cols.map((c) => ({ ...c }))
  // смітне слово (залишок лінії, пляма) в одному-двох рядках не склеює стовпці: межа там, де слів майже немає
  const noise = Math.floor(tableLines.length * 0.1)
  const minX = Math.floor(Math.min(...words.map((w) => w.x0)))
  const maxX = Math.ceil(Math.max(...words.map((w) => w.x1)))
  const cover = new Uint16Array(maxX - minX + 2)
  for (const w of words) for (let x = Math.floor(w.x0); x <= Math.ceil(w.x1); x += 1) cover[x - minX] += 1
  // проміжок між словами однієї клітинки (пробіл, «1 080,00») — не межа
  const bridge = H * 0.6
  const runs = []
  let from = -1
  let gap = 0
  for (let i = 0; i < cover.length; i += 1) {
    if (cover[i] > noise) {
      if (from < 0) from = i
      gap = 0
    } else if (from >= 0) {
      gap += 1
      if (gap > bridge) {
        runs.push([from + minX, i - gap + minX])
        from = -1
        gap = 0
      }
    }
  }
  if (from >= 0) runs.push([from + minX, cover.length - 1 - gap + minX])
  const bands = []
  for (const [x0, x1] of runs) {
    const inside = cols.filter((c) => Math.min(x1, c.x1) - Math.max(x0, c.x0) > 0)
    if (inside.length <= 1) {
      const key = inside[0]?.key ?? null
      const last = bands.at(-1)
      // та сама назва, що й у сусідньої смуги ліворуч (назва з великим пробілом) — одна смуга
      if (last && key && last.key === key) last.x1 = x1
      else bands.push({ key, x0, x1 })
    } else {
      inside.sort((a, b) => a.x0 - b.x0)
      inside.forEach((c, i) => {
        const left = i === 0 ? x0 : (inside[i - 1].x1 + c.x0) / 2
        const right = i === inside.length - 1 ? x1 : (c.x1 + inside[i + 1].x0) / 2
        bands.push({ key: c.key, x0: left, x1: right })
      })
    }
  }
  // смуга без назви в шапці (назву прочитано погано: «Сума» → «ome»): числа праворуч від ціни — сума, між кількістю й сумою —
  // ціна; решта — до найближчої назви
  const has = (key) => bands.some((b) => b.key === key)
  const numeric = (band) => {
    const values = tableLines.flatMap((l) => l.words.filter((w) => (w.x0 + w.x1) / 2 >= band.x0 && (w.x0 + w.x1) / 2 <= band.x1))
    return values.length > 0 && values.filter((w) => /^[\d\s.,]+$/.test(w.text)).length / values.length >= 0.6
  }
  bands.forEach((band, i) => {
    if (band.key) return
    const leftKeys = bands.slice(0, i).map((b) => b.key)
    if (numeric(band) && !has('sum') && leftKeys.includes('price')) band.key = 'sum'
    else if (numeric(band) && !has('price') && leftKeys.includes('qty')) band.key = 'price'
    else if (numeric(band) && !has('qty') && (leftKeys.includes('unit') || leftKeys.includes('code'))) band.key = 'qty'
    else band.key = nearestCol(cols, (band.x0 + band.x1) / 2)?.key ?? null
  })
  return bands
}

function nearestCol(cols, x) {
  let best = null
  let dist = Infinity
  for (const c of cols) {
    const d = x < c.x0 ? c.x0 - x : x > c.x1 ? x - c.x1 : 0
    if (d < dist) {
      dist = d
      best = c
    }
  }
  return best
}

/** Середина слова → стовпець (смуга, у яку вона влучила, інакше найближча). */
function bandOf(bands, x) {
  const key = (bands.find((b) => x >= b.x0 && x <= b.x1) ?? nearestCol(bands, x))?.key ?? null
  return key === 'codeLike' ? 'sku' : key
}

// для перевірок (scripts/invoice-selftest.mjs)
export const __test = { textLinesOf, columnBands, findHead }
