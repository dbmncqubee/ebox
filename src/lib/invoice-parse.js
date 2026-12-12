/**
 * Розбір накладної постачальника з файлу — без React і без браузера (власник 2026-12-12: «удали фото только файл … в файле
 * могут быть поля такие как адресса поставщик получатель номера телфонов … нужно чтобы именно товар сканировался»).
 * Вхід — рядки клітинок: таблиця Excel / CSV як є або PDF з текстом, розкладений по стовпцях (lib/invoice-pdf pdfRows).
 *
 * Беремо ЛИШЕ таблицю товарів:
 *   шапка — за назвами стовпців (Найменування / Товар / Назва / Номенклатура, Артикул, Код, Штрихкод / EAN, Од., Кількість,
 *     Ціна без / з ПДВ, Сума без / з ПДВ), буває у два рядки («Ціна» над «без ПДВ» і «з ПДВ»);
 *   рядки — від шапки до «Разом / Всього / Итого», підписів чи порожнього блоку; та сама шапка ще раз (наступна сторінка PDF,
 *     «Разом по сторінці») — таблиця триває далі;
 *   рядок товару — є назва (літери) і число в кількості, ціні чи сумі; номер рядка, ПДВ, УКТ ЗЕД, знижки — не беремо.
 * Реквізити (адреси, телефони, IBAN, ЄДРПОУ, договір, підстава, підписи) стоять поза таблицею, а з таблиці беремо лише
 * клітинки своїх стовпців, тож у товари вони не потрапляють. З реквізитів беремо тільки: постачальника (блок «Постачальник /
 * Продавець», не «Покупець / Одержувач») і його ЄДРПОУ чи ІПН, № і дату («Видаткова накладна № … від …»), «Разом / Всього».
 *
 * → { header: { number, date, supplier, taxId, total }, lines: [{ n, name, sku, code, unit, qty, price, sum }],
 *     found: чи знайшлась шапка таблиці }.
 */
import { isBarcode } from '@/lib/products-columns'

const cellText = (cell) => String(cell ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()
const rowOf = (row) => (Array.isArray(row) ? row : [row])
const textOf = (row) => rowOf(row).map(cellText).filter(Boolean).join(' ')
const low = (text) => cellText(text).toLocaleLowerCase('uk').replace(/[’ʼ`´']/gu, '')
// після слова — не літера (\b у JavaScript — лише для латиниці)
const W = '(?![\\p{L}])'

/* ---------- числа ---------- */

/**
 * Число з клітинки: «1 080,00», «1080.00», «1.080,00», «1,080.50», «54», «5 шт» → число; інше — null.
 * Дата («10.12.2026»), телефон («067 123 45 67»), IBAN, ЄДРПОУ з літерами — не числа: тисячі — лише групами по три цифри.
 */
export function parseAmount(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  let text = cellText(raw)
    .replace(/(грн\.?|uah|₴|шт\.?)$/iu, '')
    .trim()
  if (!text || !/^-?\d[\d\s.,]*$/.test(text)) return null
  // пробіли — лише між групами тисяч («10 974,00»), інакше це не одне число («067 123 45 67», «5 10»)
  if (/\s/.test(text)) {
    if (!/^-?\d{1,3}( \d{3})+([.,]\d+)?$/.test(text)) return null
    text = text.replace(/\s/g, '')
  }
  const commas = (text.match(/,/g) ?? []).length
  const dots = (text.match(/\./g) ?? []).length
  let normalized = text
  if (commas && dots) {
    // «1.080,00» чи «1,080.50»: останній знак — десятковий, інший — тисячі (групами по три)
    const dec = text.lastIndexOf(',') > text.lastIndexOf('.') ? ',' : '.'
    const [int, frac] = [text.slice(0, text.lastIndexOf(dec)), text.slice(text.lastIndexOf(dec) + 1)]
    if (!/^-?\d{1,3}([.,]\d{3})+$/.test(int) || (dec === ',' ? int.includes(',') : int.includes('.'))) return null
    normalized = `${int.replace(/[.,]/g, '')}.${frac}`
  } else if (commas + dots > 1) {
    // кілька однакових знаків — лише тисячі («1.080.000»); «10.12.2026» — дата
    if (!/^-?\d{1,3}([.,]\d{3})+$/.test(text)) return null
    normalized = text.replace(/[.,]/g, '')
  } else normalized = text.replace(',', '.')
  if (/[.,]$/.test(normalized)) return null
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

/** Штрихкод з клітинки: 8, 12, 13 чи 14 цифр із правильною контрольною цифрою («4820 2451 0006 0»); інше — ''. */
export function barcodeOf(raw) {
  const digits = typeof raw === 'number' ? (Number.isInteger(raw) ? String(raw) : '') : cellText(raw).replace(/\s/g, '')
  return isBarcode(digits) ? digits : ''
}

// не артикул: телефон, IBAN, дата, ЄДРПОУ з підписом — таке в стовпець товару потрапляє лише з чужого рядка
const NOT_SKU = /^(\+?3?8?0\d{9}|ua\d{27}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})$/iu

/* ---------- назви стовпців ---------- */

/**
 * Назва стовпця → { key, vat } або null (не наш стовпець). key: n, name, sku, code (штрихкод), codeLike («Код» — артикул чи
 * штрихкод вирішує вміст), unit, qty, price, sum; vat: 'with' — з ПДВ, 'without' — без ПДВ, null — не сказано.
 */
export function columnOf(raw) {
  const text = low(raw)
    // «Кіль-кість» (перенос у шапці PDF) → «Кількість»
    .replace(/(\p{L})-\s+(\p{L})/gu, '$1$2')
    .replace(/[:*]+$/u, '')
    .trim()
  if (!text) return null
  if (/^(№|n|no|nº|#|№ ?п\/п|п\/п|н\/п|поз\.?|позиція|№ поз\.?)$/u.test(text)) return { key: 'n', vat: null }
  // не беремо: код УКТ ЗЕД (10 цифр — не штрихкод), ставка й сума ПДВ, знижка, вага, країна, термін, залишок
  if (/(укт ?зед|укт ?вед|тн ?вэд|ставк|знижк|скидк|ваг[аи]|маса|країн|страна|термін|срок|серія|примітк|залиш|остат|акциз)/u.test(text)) return null
  const tax = /(пдв|ндс)/u.test(text)
  const vat = /без\s*(пдв|ндс)/u.test(text)
    ? 'without'
    : new RegExp(`(?<![\\p{L}])(з|із|с|в т\\.? ?ч\\.?|у т\\.? ?ч\\.?|включ\\p{L}*)\\s*(урахуванням\\s*)?(пдв|ндс)`, 'u').test(text)
      ? 'with'
      : null
  // «ПДВ», «Сума ПДВ» — сума податку, не сума рядка
  if (tax && !vat) return null
  const of = (key) => ({ key, vat })
  if (/(штрих|ean|gtin|barcode|^шк$)/u.test(text)) return of('code')
  if (new RegExp(`^(артикул|арт\\.?${W}|sku|vendor ?code|каталожн|код (постачальника|виробника|производителя|поставщика)|part ?(no|number))`, 'u').test(text)) return of('sku')
  if (new RegExp(`^(код|code)${W}`, 'u').test(text)) return of('codeLike')
  if (new RegExp(`^(найменуван|наименован|товар|назва|название|номенклатур|product|продукці|опис${W}|описание)`, 'u').test(text)) return of('name')
  if (new RegExp(`^(од\\.?${W}|од\\.? ?вим|одиниц|ед\\.?${W}|ед\\.? ?изм|вим\\.?${W}|unit|о/в)`, 'u').test(text)) return of('unit')
  if (new RegExp(`^(кількість|к-?сть|к-?ть|кільк|количество|кол-?во|к-?во|qty|quantity)`, 'u').test(text)) return of('qty')
  if (new RegExp(`^(ціна|цена|price|вартість (од|за)|стоимость (ед|за))`, 'u').test(text)) return of('price')
  if (new RegExp(`^(сума|сумма|sum|amount|вартість|стоимость|всього|разом)${W}`, 'u').test(text)) return of('sum')
  return null
}

/** Стовпці шапки (масив назв) → { n, name, sku, code, unit, qty, codeLike: [], prices: [{ index, vat }], sums: [...] }. */
function columnsOf(names) {
  const cols = { codeLike: [], prices: [], sums: [] }
  names.forEach((name, index) => {
    const col = columnOf(name)
    if (!col) return
    if (col.key === 'codeLike') cols.codeLike.push(index)
    else if (col.key === 'price') cols.prices.push({ index, vat: col.vat })
    else if (col.key === 'sum') cols.sums.push({ index, vat: col.vat })
    else if (!(col.key in cols)) cols[col.key] = index
  })
  return cols
}

/** Скільки наших стовпців у шапці; 0 — це не шапка (потрібні назва і кількість, ціна чи сума). */
function headScore(names) {
  const cols = columnsOf(names)
  if (cols.name == null || (cols.qty == null && !cols.prices.length && !cols.sums.length)) return 0
  return ['n', 'name', 'sku', 'code', 'unit', 'qty'].filter((k) => cols[k] != null).length + cols.codeLike.length + cols.prices.length + cols.sums.length
}

const hasLetters = (row) => rowOf(row).some((c) => /\p{L}/u.test(cellText(c)))

/**
 * Шапка у два рядки (об’єднані клітинки Excel): «Ціна» над «без ПДВ» і «з ПДВ» → «Ціна без ПДВ», «Ціна з ПДВ».
 * Верхня об’єднана клітинка має текст лише в першій колонці — тягнемо її праворуч над усіма підписами нижнього рядка.
 */
function mergedHead(upper, lower) {
  const width = Math.max(upper.length, lower.length)
  const out = []
  let carry = ''
  for (let c = 0; c < width; c += 1) {
    const u = cellText(upper[c])
    const l = cellText(lower[c])
    if (u) carry = l ? u : ''
    else if (!l) carry = ''
    out.push([u || (l ? carry : ''), l].filter(Boolean).join(' '))
  }
  return out
}

/** Шапка таблиці, що починається в рядку i: { names, size } — один рядок чи два (другий — без чисел, з літерами). */
function headAt(rows, i) {
  const row = rowOf(rows[i]).map(cellText)
  const one = { names: row, size: 1, score: headScore(row) }
  if (!one.score) return null
  const next = rows[i + 1]
  if (next && !next.loose && hasLetters(next) && !rowOf(next).some((c) => parseAmount(c) != null)) {
    const names = mergedHead(row, rowOf(next))
    const score = headScore(names)
    if (score >= one.score && names.some((n, c) => n !== row[c])) return { names, size: 2, score }
  }
  return one
}

/* ---------- рядки товарів ---------- */

const END_WORDS =
  'разом|всього|усього|итого|всего|до сплати|к оплате|загальна сума|відвантажив|відпустив|видав|здав|отримав|прийняв|' +
  'получил|отпустил|сдал|принял|підпис\\p{L}*|м\\.\\s?п\\.?|директор|бухгалтер|головний бухгалтер|від постачальника|від покупця|' +
  'сума прописом|у т\\.\\s?ч\\.|в т\\.\\s?ч\\.|у тому числі|в том числе|пдв|ндс'
// кінець таблиці: підсумки й підписи на початку рядка
const END_RE = new RegExp(`^(${END_WORDS})(?![\\p{L}-])`, 'iu')
const TOTAL_RE = new RegExp(`^(разом|всього|усього|итого|всего|до сплати|к оплате|загальна сума)${W}`, 'iu')
/** Рядок тексту — кінець таблиці товарів: «Разом / Всього», ПДВ, підписи (lib/invoice-pdf). */
export const isTableEnd = (text) => END_RE.test(cellText(text))

/** Номер рядка, що прилип до назви в PDF («4 Ланцюг привідний» — стовпця «№» у шапці немає) — прибираємо, якщо це саме він. */
function withoutRowNumber(name, n) {
  const m = /^(\d{1,3})[.)]?\s+(?=\p{L})/u.exec(name)
  return m && Number(m[1]) === n ? name.slice(m[0].length) : name
}

const agrees = (q, p, s) => q != null && p != null && s != null && Math.abs(q * p - s) <= Math.max(0.02, Math.abs(q) * 0.005 + 0.005)
const VAT_ORDER = { with: 0, null: 1, without: 2 }

/**
 * Ціна й сума рядка з кількох стовпців. Дві ціни (без ПДВ і з ПДВ): беремо ту, з якою сходиться сума рядка
 * (кількість × ціна = сума); сходяться обидві чи жодна — ціну з ПДВ: саме її магазин платить постачальнику, тобто це
 * справжня ціна закупівлі (ФОП-неплатник ПДВ не повертає). Сума — у парі з вибраною ціною.
 */
function pickMoney(qty, prices, sums) {
  const byVat = (a, b) => VAT_ORDER[a.vat] - VAT_ORDER[b.vat]
  const ps = prices.filter((p) => p.value != null).sort(byVat)
  const ss = sums.filter((s) => s.value != null).sort(byVat)
  for (const p of ps) {
    const s = ss.find((x) => agrees(qty, p.value, x.value))
    if (s) return { price: p.value, sum: s.value }
  }
  const price = ps[0] ?? null
  const sum = (price && ss.find((s) => s.vat === price.vat)) ?? ss[0] ?? null
  return { price: price?.value ?? null, sum: sum?.value ?? null }
}

/** Рядок таблиці → товар або null (немає назви з літерами чи жодного числа в кількості, ціні, сумі). */
function lineOf(row, cols, n) {
  const at = (i) => (i == null ? '' : rowOf(row)[i])
  const name = withoutRowNumber(cellText(at(cols.name)), n)
  if ((name.match(/\p{L}/gu) ?? []).length < 2) return null
  const qty = parseAmount(at(cols.qty))
  const prices = cols.prices.map((p) => ({ vat: p.vat, value: parseAmount(at(p.index)) }))
  const sums = cols.sums.map((s) => ({ vat: s.vat, value: parseAmount(at(s.index)) }))
  if (qty == null && prices.every((p) => p.value == null) && sums.every((s) => s.value == null)) return null
  const { price, sum } = pickMoney(qty, prices, sums)
  let sku = cellText(at(cols.sku))
  if (NOT_SKU.test(sku.replace(/[\s()-]/g, '')) || sku.length > 40) sku = ''
  let code = barcodeOf(at(cols.code))
  // штрихкод у стовпці «Артикул» — теж штрихкод (якщо контрольна цифра правильна)
  if (!code && barcodeOf(sku)) {
    code = barcodeOf(sku)
    sku = ''
  }
  const unit = cellText(at(cols.unit))
  return {
    n,
    name,
    sku,
    code,
    unit: /\p{L}/u.test(unit) && unit.length <= 12 ? unit : '',
    qty,
    price,
    // немає суми в накладній — звіряти нічого (кількість × ціна рахує звірка)
    sum,
  }
}

/** «Код» — за вмістом: здебільшого правильні штрихкоди → штрихкод, інакше артикул (якщо такого стовпця ще немає). */
function settleCodeLike(cols, body) {
  for (const index of cols.codeLike) {
    const values = body.map((r) => rowOf(r)[index]).filter((v) => cellText(v))
    const barcodes = values.filter((v) => barcodeOf(v)).length
    if (values.length && barcodes / values.length >= 0.6 && cols.code == null) cols.code = index
    else if (cols.sku == null) cols.sku = index
  }
  cols.codeLike = []
  return cols
}

/**
 * Рядки клітинок → накладна. rows[i].loose — рядок тексту поза сіткою стовпців (PDF: реквізити, підписи) — товаром не буває.
 */
export function parseInvoiceRows(rows) {
  let head = null
  let headIndex = -1
  rows.forEach((row, i) => {
    if (row?.loose) return
    const h = headAt(rows, i)
    if (h && (!head || h.score > head.score)) {
      head = h
      headIndex = i
    }
  })
  if (!head) return { header: finishHeader(docFields(rows), []), lines: [], found: false }

  const outside = rows.slice(0, headIndex)
  const lines = []
  let cols = null
  let ended = false
  let empty = 0
  const setHead = (h, from) => {
    // «Код» вирішуємо за рядками під цією шапкою
    cols = settleCodeLike(columnsOf(h.names), rows.slice(from, from + 200))
  }
  setHead(head, headIndex + head.size)
  for (let i = headIndex + head.size; i < rows.length; i += 1) {
    const row = rows[i]
    const text = textOf(row)
    if (!text) {
      empty += 1
      // порожній блок після товарів — таблиця скінчилась (далі — хіба та сама шапка на наступній сторінці)
      if (lines.length && empty >= 3) ended = true
      continue
    }
    empty = 0
    // та сама шапка ще раз (наступна сторінка) — таблиця триває
    const again = row?.loose ? null : headAt(rows, i)
    if (again && again.score >= Math.min(head.score, 3)) {
      setHead(again, i + again.size)
      ended = false
      i += again.size - 1
      continue
    }
    if (ended) {
      outside.push(row)
      continue
    }
    const line = row?.loose ? null : lineOf(row, cols, lines.length + 1)
    // справжній товар (кількість і ціна чи сума) не обриває таблицю, навіть якщо назва схожа на підпис
    const sure = line && line.qty != null && (line.price != null || line.sum != null) && !TOTAL_RE.test(line.name)
    if (!sure && END_RE.test(text)) {
      ended = true
      outside.push(row)
      continue
    }
    if (line) lines.push(line)
    // інакше — підзаголовок розділу, нумерація стовпців, «Сторінка 1 з 2»: не товар і не реквізит
    else if (row?.loose) outside.push(row)
  }
  return { header: finishHeader(docFields(outside), lines), lines, found: true }
}

/* ---------- реквізити ---------- */

// форма власності на початку назви
const FIRM_RE = /(?<!\p{L})(ТОВ|ФОП|ПП|ПрАТ|ПАТ|ТзОВ|ООО|ЧП|АТ|ФЛП|ИП)(?!\p{L})/u
const SELLER_RE = new RegExp(`^(постачальник|продавець|поставщик|продавец|виконавець|исполнитель)${W}`, 'iu')
const SHIPPER_RE = new RegExp(`^(вантажовідправник|відправник|грузоотправитель|отправитель)${W}`, 'iu')
const OTHER_RE = new RegExp(
  `^(покупець|покупатель|одержувач|отримувач|получатель|вантажоодержувач|грузополучатель|платник|плательщик|замовник|заказчик|` +
    `договір|договор|підстава|основание|склад|адреса доставки|пункт|місце|через|довіреність|доверенность|умов[аи]|условия|` +
    `видаткова|расходная|товарна|накладна|накладная)${W}`,
  'iu'
)
const isLabel = (text) => SELLER_RE.test(text) || SHIPPER_RE.test(text) || OTHER_RE.test(text)

const MONTHS = ['січ', 'лют', 'берез', 'квіт', 'трав', 'черв', 'лип', 'серп', 'верес', 'жовт', 'листоп', 'груд']
const MONTHS_RU = ['янв', 'фев', 'март', 'апр', 'ма', 'июн', 'июл', 'авг', 'сент', 'окт', 'нояб', 'дек']
const pad = (n) => String(n).padStart(2, '0')

/** Дата в тексті → «ДД.ММ.РРРР» або ''. */
export function findDate(text) {
  const t = low(text)
  const num = /(?<!\d)(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4}|\d{2})(?!\d)/u.exec(t)
  if (num) {
    const [, d, m, y] = num
    if (Number(d) >= 1 && Number(d) <= 31 && Number(m) >= 1 && Number(m) <= 12) return `${pad(d)}.${pad(m)}.${y.length === 2 ? `20${y}` : y}`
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

/** ЄДРПОУ (8 цифр) чи РНОКПП / ІПН (10) — лише з підписом поруч: голі цифри можуть бути телефоном чи рахунком. */
function taxIdOf(text) {
  const t = String(text ?? '')
  const edr = /(єдрпоу|едрпоу|єдрпо|код)\D{0,14}?(?<!\d)(\d{8})(?!\d)/iu.exec(t)
  if (edr) return edr[2]
  const ipn = /(іпн|рнокпп|инн|ідентифікаційний(?: номер)?|реєстраційний номер облікової картки)\D{0,14}?(?<!\d)(\d{10})(?!\d)/iu.exec(t)
  return ipn ? ipn[2] : ''
}

/** «ТОВ «Мото-Трейд», ЄДРПОУ 43219876, м. Київ, тел. …» → «ТОВ «Мото-Трейд»». */
function cleanSupplier(text) {
  return cellText(text)
    .replace(/^[:\s–—-]+/u, '')
    .split(/[,;]?\s*(?<![\p{L}\p{N}])(?:єдрпоу|едрпоу|код(?:\s|:)|іпн|рнокпп|инн|адреса|юр\.|юридична|тел\.?|телефон|iban|р\/р|п\/р|рахунок|мфо|свідоцтво|платник|e-?mail|ел\.\s?пошта|м\.\s|вул\.|\d{5}(?!\d))/iu)[0]
    .replace(/[,;:\s–—-]+$/u, '')
    .trim()
    .slice(0, 100)
}

/**
 * Блок «Постачальник / Продавець»: текст після підпису (та сама клітинка й праворуч — до наступного підпису, як «Покупець»
 * поруч), а також до 4 рядків під ним у тих самих стовпцях — до наступного підпису чи порожнього рядка.
 * → { name, text } або null.
 */
function blockOf(rows, re) {
  for (let i = 0; i < rows.length; i += 1) {
    const cells = rowOf(rows[i]).map(cellText)
    const k = cells.findIndex((c) => re.test(c))
    if (k < 0) continue
    // межа праворуч — наступний підпис у цьому рядку (наприклад «Покупець:» поруч)
    let stop = cells.findIndex((c, j) => j > k && isLabel(c))
    if (stop < 0) stop = Infinity
    const first = [cells[k].replace(re, ''), ...cells.slice(k + 1, stop === Infinity ? undefined : stop)].map((c) => c.replace(/^[:\s]+/, '')).filter(Boolean)
    const more = []
    for (let j = i + 1; j < Math.min(rows.length, i + 5); j += 1) {
      if (rows[j] && !rows[j].loose && headAt(rows, j)) break
      const next = rowOf(rows[j]).map(cellText)
      const part = next.slice(k, stop === Infinity ? undefined : stop).filter(Boolean)
      if (!part.length || isLabel(part[0]) || next.slice(0, k).some(isLabel)) break
      more.push(part.join(' '))
    }
    const name = cleanSupplier(first[0] ?? more[0] ?? '')
    return { name, text: [...first, ...more].join(' ') }
  }
  return null
}

/**
 * Реквізити з рядків поза таблицею товарів: № і дата накладної, постачальник (лише продавець, не покупець) і його ЄДРПОУ / ІПН,
 * суми «Разом / Всього» (крім рядків самого ПДВ).
 */
export function docFields(rows) {
  const out = { number: '', date: '', supplier: '', taxId: '', totals: [] }
  rows.forEach((row, i) => {
    const line = textOf(row)
    if (!line) return
    if (!out.number) {
      const m = /накладн\p{L}*\s*(?:№|n[oº°]?\.?(?!\p{L})|#)?\s*:?\s*([\p{L}\p{N}][\p{L}\p{N}\-/.]*\d[\p{L}\p{N}\-/.]*)/iu.exec(line)
      if (m && !findDate(m[1])) {
        out.number = m[1].replace(/[.,/-]$/, '')
        // дата — у тому ж рядку («№ 12 від 10.12.2026») або в наступному («від 10 грудня 2026 р.»)
        out.date = findDate(line.slice(m.index + m[0].length)) || findDate(textOf(rows[i + 1] ?? ''))
      }
    }
    const t = low(line)
    if (TOTAL_RE.test(t) && !/(прописом)/u.test(t)) {
      // «ПДВ: 1 829,00» / «Разом ПДВ» — сума податку, не накладної
      if (/(пдв|ндс)/u.test(t) && !/(з|із|с|без)\s*(урахуванням\s*)?(пдв|ндс)/u.test(t)) return
      const value = lastNumber(row)
      if (value != null && value > 0) out.totals.push(value)
    }
  })
  const seller = blockOf(rows, SELLER_RE) ?? blockOf(rows, SHIPPER_RE)
  if (seller) {
    out.supplier = seller.name
    out.taxId = taxIdOf(seller.text)
  }
  if (!out.supplier) {
    // підпису «Постачальник» немає — перша фірма вгорі, що не в блоці покупця
    let buyer = -10
    rows.forEach((row, i) => {
      if (out.supplier) return
      const cells = rowOf(row).map(cellText)
      if (cells.some((c) => OTHER_RE.test(c) && !/^(видаткова|расходная|товарна|накладна|накладная)/iu.test(c))) buyer = i
      if (i - buyer <= 3) return
      const firm = cells.find((c) => FIRM_RE.test(c))
      if (firm) {
        out.supplier = cleanSupplier(firm.slice(firm.search(FIRM_RE)))
        out.taxId = taxIdOf(cells.join(' ')) || taxIdOf(textOf(rows[i + 1] ?? ''))
      }
    })
  }
  return out
}

/** Остання (найправіша) сума в рядку «Разом / Всього»: окремою клітинкою чи в кінці тексту. */
function lastNumber(row) {
  const cells = rowOf(row)
  for (let c = cells.length - 1; c >= 0; c -= 1) {
    const whole = parseAmount(cells[c])
    if (whole != null) return whole
    const tokens = [...cellText(cells[c]).matchAll(/\d{1,3}(?: \d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?/gu)].map((m) => parseAmount(m[0])).filter((v) => v != null)
    if (tokens.length) return tokens.at(-1)
  }
  return null
}

/** Сума за накладною: з кількох «Разом / Всього» — та, що збігається з рядками, інакше остання. */
function finishHeader(fields, lines) {
  const linesSum = Math.round(lines.reduce((s, l) => s + (l.sum ?? (l.qty ?? 0) * (l.price ?? 0)), 0) * 100) / 100
  const total = fields.totals.find((t) => Math.abs(t - linesSum) < 0.01) ?? fields.totals.at(-1) ?? null
  return { number: fields.number, date: fields.date, supplier: fields.supplier, taxId: fields.taxId, total }
}
