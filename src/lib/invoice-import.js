/**
 * «Прихід з накладної» — стан між читанням і «Додати в прихід» (власник 2026-12-12, варіант A). Один запис на чернетку приходу:
 *   { docId, networkId, storeId, kind, source: 'photo' | 'file', fileName, status: 'reading' | 'ready' | 'error',
 *     progress: { page, pages, rows }, error, pages: [{ width, height }], header, lines, decisions, edits, createdAt }
 *   decisions[n]: { kind: 'product', productId, addCode } — «Так, це він» / «Інший товар»;
 *                 { kind: 'new', fields } — «Новий товар» (товар ще НЕ створено — лише позначка);
 *                 { kind: 'removed' } — «Прибрати».
 *   edits[n]: { qty, price } — поправлені кількість і ціна.
 * Зберігається в IndexedDB цього пристрою (фото сторінок — там же): закрили екран посеред читання чи перевірки — повернулися,
 * а все на місці. Читання фото йде далі й без відкритого екрана (поки відкрита вкладка). Товари й рядки приходу — лише
 * після «Додати в прихід» (applyInvoice).
 */
import { lineFromProduct, updateDraft } from '@/lib/stock-docs'
import { addProduct, getProductById, updateProduct, UNITS } from '@/lib/products'
import { createSupplier, canAddSupplier, lastPaymentMode } from '@/lib/suppliers'
import { can } from '@/lib/networks'
import { matchLines, matchSupplier, skuKey } from '@/lib/invoice-match'
import { parseInvoiceRows } from '@/lib/invoice-parse'
import { unitKeyOf } from '@/lib/products-columns'
import { round3 } from '@/lib/utils'

const DB_NAME = 'ebox-invoices'
const STORE = 'items'

let dbPromise = null
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  return dbPromise
}
async function idb(mode, fn) {
  const base = await db()
  return new Promise((resolve, reject) => {
    const tx = base.transaction(STORE, mode)
    const result = fn(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(result?.result)
    tx.onerror = () => reject(tx.error)
  })
}
const idbGet = (key) => idb('readonly', (s) => s.get(key))
const idbPut = (key, value) => idb('readwrite', (s) => s.put(value, key))
const idbDeletePrefix = (prefix) => idb('readwrite', (s) => s.delete(IDBKeyRange.bound(prefix, `${prefix}￿`)))

/* ---------- стан у пам’яті + підписка ---------- */

const records = new Map()
const loading = new Map()
const listeners = new Set()
const jobs = new Map()

function emit() {
  for (const fn of listeners) fn()
}
export function subscribeInvoices(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Запис чернетки: undefined — ще читаємо з пристрою, null — немає. */
export function getInvoice(docId) {
  if (records.has(docId)) return records.get(docId)
  if (!loading.has(docId)) {
    loading.set(
      docId,
      idbGet(`rec:${docId}`)
        .catch(() => null)
        .then((rec) => {
          // читання обірвалось (закрили вкладку) — фото сторінок збережено, можна прочитати ще раз
          const value = rec && rec.status === 'reading' && !jobs.has(docId) ? { ...rec, status: 'error', error: 'interrupted' } : (rec ?? null)
          if (!records.has(docId)) records.set(docId, value)
          emit()
        })
    )
  }
  return undefined
}

function save(rec) {
  records.set(rec.docId, rec)
  emit()
  idbPut(`rec:${rec.docId}`, rec).catch(() => {})
}
export function patchInvoice(docId, patch) {
  const rec = records.get(docId)
  if (rec) save({ ...rec, ...(typeof patch === 'function' ? patch(rec) : patch) })
}

/** Прибрати запис і фото сторінок (скасували чи додали в прихід). */
export async function dropInvoice(docId) {
  jobs.get(docId)?.abort()
  jobs.delete(docId)
  records.set(docId, null)
  emit()
  await idbDeletePrefix(`rec:${docId}`).catch(() => {})
  await idbDeletePrefix(`img:${docId}:`).catch(() => {})
  await idbDeletePrefix(`src:${docId}:`).catch(() => {})
}

/** Вирівняна сторінка фото (Blob JPEG) — для вирізки рядка. */
export const getPageImage = (docId, page) => idbGet(`img:${docId}:${page}`).catch(() => null)

/* ---------- читання ---------- */

const base = (doc, store, kind, source, fileName) => ({
  docId: doc.id,
  networkId: doc.networkId,
  storeId: store.id,
  kind,
  source,
  fileName,
  header: null,
  lines: [],
  decisions: {},
  edits: {},
  pages: [],
  createdAt: new Date().toISOString(),
})

/**
 * Фото сторінок → читання в телефоні (lib/invoice-ocr — підвантажується лише тут). source / fileName — для PDF-скану
 * (сторінки картинками з файлу): на сторінці перевірки — «З файлу», «Файл «…»».
 */
export async function startPhotoImport({ doc, store, kind, files, source = 'photo', fileName = '' }) {
  await dropInvoice(doc.id)
  for (const [i, file] of files.entries()) await idbPut(`src:${doc.id}:${i}`, file).catch(() => {})
  save({ ...base(doc, store, kind, source, fileName), status: 'reading', progress: { page: 0, pages: files.length, rows: 0 }, sourceCount: files.length })
  runOcr(doc.id, files)
}

/** Прочитати ще раз (читання обірвалось) — з тих самих фото. */
export async function retryPhotoImport(docId) {
  const rec = records.get(docId)
  if (!rec) return
  const files = []
  for (let i = 0; i < (rec.sourceCount ?? 0); i += 1) {
    const file = await idbGet(`src:${docId}:${i}`).catch(() => null)
    if (file) files.push(file)
  }
  if (!files.length) return
  save({ ...rec, status: 'reading', error: '', progress: { page: 0, pages: files.length, rows: 0 } })
  runOcr(docId, files)
}

async function runOcr(docId, files) {
  const controller = new AbortController()
  jobs.set(docId, controller)
  try {
    const { readInvoicePhotos } = await import('@/lib/invoice-ocr')
    const result = await readInvoicePhotos(files, {
      signal: controller.signal,
      onProgress: (progress) => patchInvoice(docId, { progress }),
      onPageImage: (i, blob) => idbPut(`img:${docId}:${i}`, blob).catch(() => {}),
    })
    if (controller.signal.aborted) return
    const rec = records.get(docId)
    if (!rec) return
    if (!result.lines.length) save({ ...rec, status: 'error', error: result.found ? 'empty' : 'notable', header: result.header, pages: result.pages })
    else save({ ...rec, status: 'ready', header: result.header, lines: result.lines, pages: result.pages })
    // фото вже не потрібні: вирізки беремо з вирівняних сторінок
    await idbDeletePrefix(`src:${docId}:`).catch(() => {})
  } catch (err) {
    if (controller.signal.aborted || err?.name === 'AbortError') return
    console.error('Накладна не прочиталась', err)
    const rec = records.get(docId)
    if (rec) save({ ...rec, status: 'error', error: navigator.onLine === false ? 'offline' : 'failed' })
  } finally {
    if (jobs.get(docId) === controller) jobs.delete(docId)
  }
}

/** Файл накладної (.xlsx / .xls / .csv) → ті самі рядки. → { ok } чи { error } (нічого не знайшли). */
export async function startFileImport({ doc, store, kind, file }) {
  const { readSheetRows } = await import('@/lib/xlsx-file')
  const rows = await readSheetRows(file, null, { formatted: false })
  const parsed = parseInvoiceRows(rows)
  if (!parsed.lines.length) return { error: parsed.found ? 'У файлі немає рядків з товарами.' : 'Не знайшов таблицю з товарами: потрібні стовпці «Товар» і «Кількість» чи «Ціна».' }
  await dropInvoice(doc.id)
  save({ ...base(doc, store, kind, 'file', file.name), status: 'ready', header: parsed.header, lines: parsed.lines })
  return { ok: true }
}

/** Скан читаємо не більше стількох сторінок — як фото (розпізнавання повільне). */
const MAX_SCAN_PAGES = 6

/**
 * PDF-накладна (lib/invoice-pdf-load — pdf.js підвантажується лише тут): з текстом → одразу перевірка (сторінки картинками —
 * для вирізок рядків); скан → розпізнавання, як фото. → { ok, reading? } чи { error }.
 */
export async function startPdfImport({ doc, store, kind, file }) {
  const { readInvoicePdf } = await import('@/lib/invoice-pdf-load')
  let result
  try {
    result = await readInvoicePdf(file)
  } catch (err) {
    console.error('PDF не прочитався', err)
    return { error: err?.name === 'PasswordException' ? 'PDF захищено паролем.' : 'Не вдалося відкрити PDF. Перевірте, що файл цілий.' }
  }
  if (result.kind === 'text') {
    await dropInvoice(doc.id)
    for (const [i, blob] of result.images.entries()) await idbPut(`img:${doc.id}:${i}`, blob).catch(() => {})
    save({ ...base(doc, store, kind, 'file', file.name), status: 'ready', header: result.parsed.header, lines: result.parsed.lines, pages: result.pages })
    return { ok: true }
  }
  if (!result.images.length) return { error: 'У PDF немає сторінок.' }
  const files = result.images.slice(0, MAX_SCAN_PAGES)
  await startPhotoImport({ doc, store, kind, files, source: 'file', fileName: file.name })
  return { ok: true, reading: true }
}

/* ---------- запам’ятовані відповіді: артикул постачальника → товар (лише цей пристрій) ---------- */

const MEMORY_KEY = 'ebox.invoiceMemory'
const supplierMemoryKey = (header) => String(header?.taxId || '').replace(/\D/g, '') || skuKey(header?.supplier)
function readMemory() {
  try {
    return JSON.parse(localStorage.getItem(MEMORY_KEY) || '{}')
  } catch {
    return {}
  }
}
/** { [skuKey]: productId } для постачальника цієї накладної. */
export function memoryFor(networkId, header) {
  const key = supplierMemoryKey(header)
  return key ? (readMemory()[`${networkId}|${key}`] ?? {}) : {}
}
function remember(networkId, header, pairs) {
  const key = supplierMemoryKey(header)
  if (!key || !pairs.length) return
  const all = readMemory()
  const mine = { ...(all[`${networkId}|${key}`] ?? {}) }
  for (const [sku, productId] of pairs) mine[sku] = productId
  all[`${networkId}|${key}`] = mine
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(all))
  } catch {
    // місця немає — наступного разу спитаємо ще раз
  }
}

/* ---------- що на екрані ---------- */

/**
 * Рядки з урахуванням рішень людини. → [{ ...line, match, view }], view:
 *   { status: 'ok' | 'doubt' | 'new' | 'removed', productId, qty, price, sum, decided, fields? }
 */
export function viewLines(rec, products) {
  if (!rec?.lines?.length) return []
  const matched = matchLines(rec.lines, products, { memory: memoryFor(rec.networkId, rec.header) })
  return matched.map((line) => {
    const d = rec.decisions?.[line.n]
    const e = rec.edits?.[line.n]
    const m = line.match
    // числа: поправлені людиною → прочитані (кількість не прочиталась — те, з якою сходиться сума)
    const qty = e?.qty ?? line.qty ?? m.math.qty ?? null
    const price = e?.price ?? line.price ?? m.math.price ?? null
    let status = m.status
    let productId = m.productId
    if (d?.kind === 'removed') status = 'removed'
    else if (d?.kind === 'product') {
      status = 'ok'
      productId = d.productId
    } else if (d?.kind === 'new') {
      status = 'new'
      productId = null
    }
    const sum = qty != null && price != null ? Math.round(qty * price * 100) / 100 : null
    return { ...line, view: { status, productId, qty, price, sum, decided: Boolean(d), fields: d?.kind === 'new' ? d.fields : null } }
  })
}

/** Лічильники для «пігулок» і головної кнопки. */
export function countLines(lines) {
  const c = { all: 0, doubt: 0, new: 0, ok: 0 }
  for (const l of lines) {
    if (l.view.status === 'removed') continue
    c.all += 1
    c[l.view.status] += 1
  }
  return c
}

/** Поля нового товару за замовчуванням — з рядка накладної. */
export function newFieldsOf(line) {
  return {
    name: line.name || '',
    code: /^\d{8,14}$/.test(line.code) && !line.match?.reasons?.some((r) => r.kind === 'badCode') ? line.code : '',
    sku: line.sku || '',
    groupId: '',
    salePrice: '',
  }
}

/* ---------- «Додати в прихід» ---------- */

/**
 * Створити нові товари, додати штрихкоди, рядки (кількість і ціна закупівлі; той самий товар — кількість додається),
 * постачальника і № накладної. → { added, created, codes, errors: [текст] }. Кидає помилку — нічого не змінено в приході.
 */
export async function applyInvoice({ rec, doc, network, store, products, suppliers, docs }) {
  const lines = viewLines(rec, products).filter((l) => l.view.status !== 'removed')
  if (lines.some((l) => l.view.status === 'doubt')) throw new Error('Спершу перевірте рядки під сумнівом.')
  const canAdd = can(network, store.id, 'productsAdd')
  const canEdit = can(network, store.id, 'productsEdit')
  if (!canAdd && lines.some((l) => l.view.status === 'new')) throw new Error('Немає правила «Додавати товари»: приберіть нові рядки.')
  const errors = []
  const out = []
  let created = 0
  let codes = 0
  const learned = []
  for (const line of lines) {
    const qty = round3(Number(line.view.qty) || 0)
    const price = line.view.price != null ? Number(line.view.price) : null
    let product = null
    if (line.view.status === 'new') {
      const f = line.view.fields ?? newFieldsOf(line)
      const data = {
        name: f.name || line.name || `Рядок ${line.n}`,
        sku: f.sku,
        codes: f.code ? [f.code] : [],
        unit: unitKeyOf(line.unit, UNITS) || 'pcs',
        purchasePrice: price ?? 0,
        purchaseCurrency: 'UAH',
        // ціну продажу можна вказати пізніше (власник 2026-12-12: «цену позже»)
        salePrice: f.salePrice ?? '',
        saleCurrency: 'UAH',
        groupId: f.groupId || '',
        quantity: 0,
      }
      try {
        product = await addProduct(network.id, store.id, data)
      } catch (err) {
        // штрихкод уже в іншому товарі — створюємо без нього
        if (err?.code !== 'CODE_TAKEN') throw err
        product = await addProduct(network.id, store.id, { ...data, codes: [] })
        errors.push(`«${data.name}»: штрихкод ${f.code} уже є в іншому товарі — створено без нього`)
      }
      created += 1
    } else {
      product = getProductById(line.view.productId)
      if (!product) throw new Error(`Товар для рядка ${line.n} не знайдено — виберіть ще раз.`)
      const d = rec.decisions?.[line.n]
      // штрихкод з накладної, якого немає в базі: людина підтвердила товар («Так, це він» / «Інший товар») — додаємо до нього
      const code = line.match.freeCode
      const wantsCode = code && d?.kind === 'product' && d.addCode !== false
      if (wantsCode && canEdit && ![product.code, ...(product.altCodes ?? [])].includes(code)) {
        try {
          // картка як є, лише + штрихкод; залишки й мінімум (об’єкти по точках) не передаємо — їх updateProduct не чіпає
          const { stock: _stock, minStock: _min, quantity: _qty, ...card } = product
          product = await updateProduct(product.id, store.id, { ...card, codes: [product.code, ...(product.altCodes ?? []), code].filter(Boolean) })
          codes += 1
        } catch (err) {
          errors.push(`«${product.name}»: ${err?.message || 'штрихкод не додано'}`)
        }
      }
      if (d?.kind === 'product' && line.sku) learned.push([skuKey(line.sku), product.id])
    }
    out.push({ product, qty, price })
  }

  // рядки приходу: той самий товар — кількість разом, ціна — з накладної
  const next = [...doc.lines]
  for (const { product, qty, price } of out) {
    const i = next.findIndex((l) => l.productId === product.id)
    if (i >= 0) next[i] = { ...next[i], quantity: round3((next[i].quantity || 0) + qty), ...(price != null ? { price, currency: 'UAH' } : {}) }
    else next.push({ ...lineFromProduct(product, qty), ...(price != null ? { price, currency: 'UAH' } : {}) })
  }
  const patch = { lines: next }

  // постачальник (як показано на сторінці перевірки): вибраний там → картка за ЄДРПОУ / назвою → новий з накладної
  // (картку створюємо, якщо можна; інакше лише назва). У приході вже є постачальник — не чіпаємо.
  const header = rec.header ?? {}
  const chosen = rec.supplier ?? null
  if (!doc.supplierId && !String(doc.supplier ?? '').trim() && (chosen?.name || header.supplier)) {
    let card = chosen?.id ? suppliers.find((s) => s.id === chosen.id) ?? null : chosen ? null : matchSupplier(header, suppliers, network.id)
    if (!card && !chosen && canAddSupplier(network)) {
      try {
        card = createSupplier(network.id, { name: header.supplier, taxId: /^(\d{8}|\d{10})$/.test(header.taxId ?? '') ? header.taxId : '' })
      } catch {
        card = null
      }
    }
    if (card) Object.assign(patch, { supplierId: card.id, supplier: card.name, payment: { mode: lastPaymentMode(docs, doc.networkId, card.id) } })
    else patch.supplier = chosen?.name || header.supplier
  }
  // № і дата — в одне поле «№ накладної» (окремого поля дати в приході немає)
  if (!String(doc.invoice ?? '').trim() && header.number) patch.invoice = `${header.number}${header.date ? ` від ${header.date}` : ''}`.slice(0, 40)

  updateDraft(doc.id, patch)
  remember(network.id, header, learned)
  await dropInvoice(doc.id)
  return { added: out.length, created, codes, errors }
}

