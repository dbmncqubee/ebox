/**
 * Документи «Облік» магазину: прихід, списання, інвентаризація.
 *
 *   Прихід (ПН-…)        — постачальник, № накладної; рядки: кількість і ціна закупівлі;
 *                          провели → +до залишку, ціна закупівлі товару оновлюється.
 *   Списання (СП-…)      — причина; рядки: кількість (не більше залишку); провели → −від залишку.
 *   Інвентаризація (ІН-…) — повна (не пораховані товари → факт 0) або часткова (лише пораховані);
 *                          рядки: факт; облік рядка (expected) — у мить, коли рядок порахували чи
 *                          змінили (countedAt; власник 2026-12-12: «если продали сразу там отняло»);
 *                          провели → залишок = факт − продане після підрахунку (сервер: факт − облік).
 *                          Не пораховані в повній і давні чернетки без countedAt — облік у мить проведення.
 *
 *   Переміщення (ПМ-…)   — між будь-якими точками мережі (пов’язані — першими у виборі):
 *     відправник: чернетка (тут, «Куди») → «Відправити» (−з залишку тут, «в дорозі») →
 *     отримувач: «Прийняти» (скільки прийшло; +до залишку там) → прийнято;
 *     ЗАПИТ: отримувач просить товар — чернетка запиту (тут, «Звідки») → «Надіслати запит» →
 *     у відправника «Запити»: «Відправити» (кількість можна змінити) або «Відхилити».
 *     «В дорозі» відправник (і власник) може скасувати — товар повертається відправнику окремим рухом, документ лишається
 *     «скасовано»; скасоване не приймають. Точку з переміщенням «в дорозі» (до неї чи з неї) не прибрати (lib/networks).
 *     Статуси: draft · request-draft · requested · sent · received · rejected · cancelled.
 *     Дії відправника — з «Редагуванням» точки «звідки», отримувача — точки «куди».
 *
 *   Замовлення (ЗМ-…)    — постачальнику (рішення власника 2026-11-24): чернетка → «Замовлено» (залишків не змінює) →
 *     «Прийняти товар» — чернетка приходу з тим, що ще не прийшло (orderId) → провели прихід — у замовленні «прийшло»;
 *     прийшло все — «отримано», ні — лишається «замовлено» (можна прийняти ще раз або «Закрити»).
 *     Статуси: draft · ordered · done · cancelled. Правило точки — «Прихід».
 *
 *   Переоцінка (ПО-…)    — нові ціни продажу (рішення власника 2026-12-12, варіант A): рядки — стара ціна (oldPrice) і нова (salePrice),
 *     quantity — залишок тут у момент проведення (для «переоцінки залишку»); провели → ціна товару в УСІЙ мережі (ціна одна на
 *     мережу); залишків не змінює. Правило точки — «Змінювати товари» (productsEdit), окремого «Проводити» не треба.
 *   Повернення постачальнику (ПВ-…) — постачальник, причина, гроші: refund 'debt' (зменшити борг; лише з карткою постачальника) або
 *     'cash' (повернули гроші); можна з приходу (receiptId); рядки: кількість (не більше залишку) і ціна закупівлі;
 *     провели → −від залишку. Правило точки — «Прихід» і «Проводити документи».
 *
 *   Видаткова накладна (ВН-…) — продаж оптом покупцю (рішення власника 2026-12-18, варіант Б): customerId (картка покупця, lib/customers),
 *     priceMode 'wholesale' | 'discount' | 'retail' (+ discount, %), payment { mode: 'paid' | 'part' | 'debt', amount }, dueDate (оплатити до);
 *     рядки: кількість (не більше залишку) і ціна продажу; провели → −від залишку, борг покупця — lib/customer-debts. Правило точки —
 *     «Видаткові накладні» (invoice) і «Проводити документи».
 *
 * Прихід: supplierId — картка постачальника (lib/suppliers), payment { mode: 'paid' | 'part' | 'debt', amount, currency }.
 *
 * Чернетка зберігається сама (можна закрити й продовжити); проведений документ не змінюється —
 * помилку виправляє новий документ. Номери наскрізні в магазині для кожного типу.
 * Змінювати можуть ті, хто має «Редагування» магазину, і власник.
 *
 * Зберігається: ebox.mock.stockDocs = [{ id, networkId, storeId, type, seq, number, status,
 *   createdAt, updatedAt, postedAt, authorName, supplier, invoice, reason, mode,
 *   lines: [{ productId, name, sku, code, unit, quantity, price, currency, expected?, countedAt?, before?, editedAt? }],
 *   removedLines?: { productId: коли прибрали } }]
 * Чернетку можуть правити двоє одночасно (інвентаризація з двох телефонів): рядок, який додали чи змінили, — editedAt, прибраний —
 * у removedLines; сервер (server/sync.js mergeFields) зводить рядки обох, а не бере рядки останнього, хто зберіг.
 */
import { getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { hasRule, networkLocationsBrief } from '@/lib/networks'
import { applyStockChanges, getProductsSnapshot, stockAt } from '@/lib/products'
import { formatShortName } from '@/lib/user-name'
import { round3 } from '@/lib/utils'
import { parsedOf, rememberParsed, stringifyList } from '@/lib/json-cache'

const KEY = 'ebox.mock.stockDocs'

export const DOC_TYPES = {
  receipt: { label: 'Прихід', prefix: 'ПН', title: 'Прибуткова накладна' },
  writeoff: { label: 'Списання', prefix: 'СП', title: 'Акт списання' },
  inventory: { label: 'Інвентаризація', prefix: 'ІН', title: 'Інвентаризаційний опис' },
  transfer: { label: 'Переміщення', prefix: 'ПМ', title: 'Накладна на переміщення' },
  order: { label: 'Замовлення', prefix: 'ЗМ', title: 'Замовлення постачальнику' },
  reprice: { label: 'Переоцінка', prefix: 'ПО', title: 'Акт переоцінки' },
  supplierReturn: { label: 'Повернення постачальнику', short: 'Повернення', prefix: 'ПВ', title: 'Накладна на повернення постачальнику' },
  // на екрані — «Відвантаження» (власник 2026-12-20: «сделай А и отгрузка»), на папері — «Видаткова накладна»
  sale: { label: 'Відвантаження', heading: 'Відвантаження', prefix: 'ВН', title: 'Видаткова накладна' },
}

/** Статус замовлення для списку. */
export const ORDER_STATUS = { draft: 'чернетка', ordered: 'замовлено', done: 'отримано', cancelled: 'скасовано' }
export function orderStatus(doc) {
  if (doc.status === 'ordered' && doc.lines.some((l) => l.received > 0)) return 'прийшло частково'
  if (doc.status === 'done' && !doc.allReceived) return 'закрито'
  return ORDER_STATUS[doc.status] ?? ''
}
/** Скільки за рядком замовлення ще має прийти. */
export const orderRest = (line) => round3(Math.max(0, (line.quantity || 0) - (line.received || 0)))
/** Уже замовлено й ще не прийшло в точку: Map(productId → кількість). */
export function onOrderAt(docs, storeId) {
  const out = new Map()
  for (const d of docs) {
    if (d.type !== 'order' || d.status !== 'ordered' || d.storeId !== storeId) continue
    for (const l of d.lines) {
      const rest = orderRest(l)
      if (rest > 0) out.set(l.productId, round3((out.get(l.productId) ?? 0) + rest))
    }
  }
  return out
}

/** Статуси переміщення для списку й шапки (з боку відправника / отримувача). */
export const TRANSFER_STATUS = {
  draft: { out: 'чернетка' },
  'request-draft': { in: 'чернетка запиту' },
  requested: { out: 'запит', in: 'запит надіслано' },
  sent: { out: 'в дорозі', in: 'прийняти' },
  received: { out: 'прийнято', in: 'прийнято' },
  rejected: { out: 'відхилено', in: 'відхилено' },
  cancelled: { out: 'скасовано', in: 'скасовано' },
}

export const WRITEOFF_REASONS = [
  'Брак',
  'Закінчився термін придатності',
  'Псування',
  'Втрата',
  'Власні потреби',
]


/** Причини повернення постачальнику. */
export const RETURN_REASONS = ['Брак', 'Закінчився термін придатності', 'Пересорт', 'Не те, що замовляли', 'Інше']
/** Що з грошима за повернення: борг постачальнику менший або гроші вже повернули. */
export const RETURN_MONEY = [
  { value: 'debt', label: 'Зменшити борг' },
  { value: 'cash', label: 'Повернули гроші' },
]

/** Правило точки, з яким створюють і змінюють документ цього типу. */
export const typeRule = (type, request = false) =>
  ({ transfer: request ? 'transferRequest' : 'transferSend', order: 'receipt', supplierReturn: 'receipt', reprice: 'productsEdit', sale: 'invoice' })[type] ?? type

export class StockDocError extends Error {
  constructor(message, { code = 'UNKNOWN', field } = {}) {
    super(message)
    this.name = 'StockDocError'
    this.code = code
    this.field = field
  }
}

/* ---------- сховище й підписка ---------- */

function parseAll(raw) {
  const hinted = parsedOf(KEY, raw)
  if (hinted !== undefined) return hinted ?? []
  try {
    return JSON.parse(raw ?? '[]') ?? []
  } catch {
    return []
  }
}

/**
 * Усі документи для зміни — поточний знімок (без розбору щоразу). Зміни — лише новими об’єктами й новим масивом,
 * знімок на місці не змінюємо.
 */
const readAll = () => getStockDocsSnapshot()

const listeners = new Set()
function writeAll(docs) {
  try {
    // рядок — з готових рядків незмінених документів (зміна кількості в чернетці не серіалізує всі документи заново);
    // записане — і є новий знімок; sync бере масив розібраним (lib/json-cache)
    const raw = stringifyList(docs)
    rememberParsed(KEY, raw, docs)
    localStorage.setItem(KEY, raw)
    cachedRaw = raw
    cached = docs
  } catch {
    throw new StockDocError('Не вдалося зберегти документ. Перевірте налаштування браузера.', {
      code: 'STORAGE_UNAVAILABLE',
    })
  }
  listeners.forEach((listener) => listener())
}

export function subscribe(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  const offAuth = subscribeAuth(listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
    offAuth()
  }
}

let cachedRaw
let cached = []
export function getStockDocsSnapshot() {
  let raw = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    raw = null
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cached = parseAll(raw)
  }
  return cached
}

/* ---------- права й допоміжне ---------- */

const newId = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `doc-${Date.now()}-${Math.random()}`

/** Правило учасника в точці (lib/rules.js): receipt, writeoff, inventory, stockPost, transfer*. */
function requireEdit(networkId, storeId, rule) {
  const user = getCurrentUser()
  if (!user) throw new StockDocError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  if (!hasRule(networkId, storeId, rule)) {
    throw new StockDocError('Немає правила на цю дію в цій точці', { code: 'FORBIDDEN' })
  }
  return user
}

/** Яке правило потрібне, щоб змінювати документ у його теперішньому стані. */
export function ruleFor(doc) {
  if (doc.type !== 'transfer') return typeRule(doc.type)
  return { draft: 'transferSend', requested: 'transferSend', 'request-draft': 'transferRequest', sent: 'transferReceive' }[doc.status] ?? 'transferSend'
}

/**
 * Хто зараз може змінювати документ (id точки): чернетка — її точка; переміщення — відправник
 * (чернетка, запит на схвалення) чи отримувач (чернетка запиту, приймання); інакше — ніхто.
 */
export function editorOf(doc) {
  if (doc.type !== 'transfer') return doc.status === 'draft' ? doc.storeId : null
  if (doc.status === 'draft' || doc.status === 'requested') return doc.fromId
  if (doc.status === 'request-draft' || doc.status === 'sent') return doc.toId
  return null
}

function findDraft(all, id) {
  const doc = all.find((d) => d.id === id)
  if (!doc) throw new StockDocError('Документ не знайдено', { code: 'NOT_FOUND' })
  const editor = editorOf(doc)
  if (!editor) throw new StockDocError('Проведений документ не змінюється', { code: 'POSTED' })
  requireEdit(doc.networkId, editor, ruleFor(doc))
  return doc
}

/** З якого боку переміщення ця точка: 'out' — відправник, 'in' — отримувач, null — не стосується. */
export function transferSide(doc, locationId) {
  if (doc.type !== 'transfer') return null
  if (doc.fromId === locationId && doc.status !== 'request-draft') return 'out'
  if (doc.toId === locationId && doc.status !== 'draft') return 'in'
  return null
}

/** Чи чекає документ дії від цієї точки (схвалити запит / прийняти переміщення). */
export function needsAction(doc, locationId) {
  const side = transferSide(doc, locationId)
  return (side === 'out' && doc.status === 'requested') || (side === 'in' && doc.status === 'sent')
}

/** Дата документа для списку: остання подія. */
export const docDate = (d) => d.cancelledAt ?? d.receivedAt ?? d.sentAt ?? d.requestedAt ?? d.postedAt ?? d.closedAt ?? d.orderedAt ?? d.updatedAt

/**
 * Документи точки, нові зверху; ті, що чекають дії від неї (схвалити запит, прийняти), — першими.
 * Переміщення видно і відправнику, і отримувачу (чужі чернетки — ні).
 */
export function docsOfStore(docs, storeId) {
  return docs
    .filter((d) => (d.type === 'transfer' ? transferSide(d, storeId) !== null : d.storeId === storeId))
    .sort(
      (a, b) =>
        Number(needsAction(b, storeId)) - Number(needsAction(a, storeId)) || docDate(b).localeCompare(docDate(a))
    )
}

/** Назва точки мережі (знімок у документі — видно навіть тим, хто цієї точки не бачить). */
function locationName(networkId, id) {
  if (!id) return ''
  // без «тут» (null) — щоб знайти й саму поточну точку
  return networkLocationsBrief(networkId, null).find((l) => l.id === id)?.name ?? ''
}

/** Рядок документа з товару (знімок назви, артикулу, одиниці, ціни закупівлі). */
export function lineFromProduct(product, quantity = 1) {
  return {
    productId: product.id,
    name: product.name,
    sku: product.sku ?? '',
    code: product.code ?? '',
    unit: product.unit,
    quantity,
    price: product.purchasePrice ?? null,
    currency: product.purchaseCurrency ?? 'UAH',
  }
}

/** Рядок переоцінки: стара й нова ціна продажу (спершу однакові), залишок тут. */
export function repriceLine(product, storeId) {
  const price = Number(product.salePrice)
  return {
    ...lineFromProduct(product, stockAt(product, storeId)),
    oldPrice: Number.isFinite(price) ? price : null,
    salePrice: Number.isFinite(price) ? price : null,
    saleCurrency: product.saleCurrency || 'UAH',
  }
}

/* ---------- операції ---------- */

/**
 * Нова чернетка документа type у точці. Переміщення — відправник тут (`fromId`);
 * запит товару — `createDraft(…, 'transfer', { request: true })`: отримувач тут (`toId`).
 */
export function createDraft(networkId, storeId, type, extra = {}) {
  const user = requireEdit(networkId, storeId, typeRule(type, extra.request))
  if (!DOC_TYPES[type]) throw new StockDocError('Невідомий тип документа', { code: 'BAD_TYPE' })
  const now = new Date().toISOString()
  if (type === 'transfer') {
    const { request = false } = extra
    const here = locationName(networkId, storeId)
    const doc = {
      id: newId(),
      networkId,
      storeId,
      type,
      seq: null,
      number: null,
      status: request ? 'request-draft' : 'draft',
      createdAt: now,
      updatedAt: now,
      postedAt: null,
      authorName: formatShortName(user),
      fromId: request ? null : storeId,
      fromName: request ? '' : here,
      toId: request ? storeId : null,
      toName: request ? here : '',
      lines: [],
    }
    writeAll([...readAll(), doc])
    return doc
  }
  const doc = {
    id: newId(),
    networkId,
    storeId,
    type,
    seq: null,
    number: null,
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    postedAt: null,
    authorName: formatShortName(user),
    supplier: '',
    invoice: '',
    reason: type === 'writeoff' ? WRITEOFF_REASONS[0] : type === 'supplierReturn' ? RETURN_REASONS[0] : '',
    ...(type === 'supplierReturn' ? { refund: 'cash' } : {}),
    ...(type === 'sale' ? { customerId: null, customer: '', priceMode: 'wholesale', discount: 0, payment: { mode: 'paid' }, dueDate: null } : {}),
    mode: type === 'inventory' ? 'partial' : null,
    lines: [],
    ...extra,
  }
  writeAll([...readAll(), doc])
  return doc
}

/** Змінити чернетку (поля шапки й/або рядки). Переміщення: «Куди» / «Звідки» — з назвою точки. */
export function updateDraft(id, patch) {
  const all = readAll()
  const doc = findDraft(all, id)
  const allowed =
    doc.type !== 'transfer' || doc.status === 'draft' || doc.status === 'request-draft'
      ? patch
      : { lines: patch.lines ?? doc.lines } // схвалення / приймання — лише рядки
  const extra = {}
  if (doc.type === 'transfer') {
    if ('toId' in allowed) {
      if (allowed.toId === doc.fromId) throw new StockDocError('Оберіть іншу точку', { code: 'SAME' })
      extra.toName = locationName(doc.networkId, allowed.toId)
    }
    if ('fromId' in allowed) {
      if (allowed.fromId === doc.toId) throw new StockDocError('Оберіть іншу точку', { code: 'SAME' })
      extra.fromName = locationName(doc.networkId, allowed.fromId)
      extra.storeId = allowed.fromId ?? doc.toId
    }
  }
  const next = { ...doc, ...allowed, ...extra, updatedAt: new Date().toISOString() }
  if (doc.type === 'inventory' && Array.isArray(allowed.lines)) next.lines = countedLines(doc, allowed.lines, next.updatedAt)
  if (DRAFTS.has(doc.status) && Array.isArray(allowed.lines)) Object.assign(next, stampedLines(doc, next.lines, next.updatedAt))
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

const DRAFTS = new Set(['draft', 'request-draft'])
// скільки прибраних рядків пам’ятаємо (найсвіжіші)
const MAX_REMOVED = 500
const withoutStamp = ({ editedAt: _e, ...line }) => JSON.stringify(line)

/**
 * Чернетку правлять двоє (server/sync.js зводить рядки): новий чи змінений рядок — editedAt (коли), прибраний — removedLines
 * (товар → коли), щоб сервер знав, що його прибрали, а не що його тут ще не бачили. Рядок, який повернули, — з removedLines геть.
 */
function stampedLines(doc, lines, now) {
  const was = new Map((doc.lines ?? []).map((l) => [l.productId, l]))
  const stamped = lines.map((l) => {
    const before = was.get(l.productId)
    return before && withoutStamp(before) === withoutStamp(l) ? l : { ...l, editedAt: now }
  })
  const kept = new Set(lines.map((l) => l.productId))
  const removed = { ...(doc.removedLines ?? {}) }
  for (const l of doc.lines ?? []) if (!kept.has(l.productId)) removed[l.productId] = now
  for (const id of kept) delete removed[id]
  const list = Object.entries(removed).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, MAX_REMOVED)
  return { lines: stamped, ...(list.length || doc.removedLines ? { removedLines: Object.fromEntries(list) } : {}) }
}

/**
 * Інвентаризація: рядок, який щойно порахували чи змінили (новий або інша кількість), — облік (expected) = залишок тут ЗАРАЗ і
 * countedAt. Продане після цього так і лишається проданим: проведення дає факт − облік (server/stock.js docMoves), а не «залишок = факт».
 */
function countedLines(doc, lines, now) {
  const was = new Map((doc.lines ?? []).map((l) => [l.productId, l]))
  const byId = new Map(getProductsSnapshot().map((p) => [p.id, p]))
  return lines.map((l) => {
    const before = was.get(l.productId)
    if (before && before.quantity === l.quantity && (before.countedAt || !l.countedAt)) return l
    const product = byId.get(l.productId)
    if (!product) return l
    return { ...l, expected: stockAt(product, doc.storeId), countedAt: now }
  })
}

/** Видалити чернетку (і чернетку запиту). */
export function deleteDraft(id) {
  const all = readAll()
  const doc = findDraft(all, id)
  if (doc.type === 'transfer' && doc.status !== 'draft' && doc.status !== 'request-draft') {
    throw new StockDocError('Документ уже надіслано', { code: 'SENT' })
  }
  writeAll(all.filter((d) => d.id !== id))
}

/* ---------- переміщення й запити ---------- */

const userName = () => {
  const user = getCurrentUser()
  return user ? formatShortName(user) : ''
}

function findTransfer(all, id, status) {
  const doc = all.find((d) => d.id === id)
  if (!doc || doc.type !== 'transfer') throw new StockDocError('Документ не знайдено', { code: 'NOT_FOUND' })
  if (!status.includes(doc.status)) throw new StockDocError('Документ уже змінено — оновіть сторінку', { code: 'STATE' })
  return doc
}

/** Надіслати запит товару (отримувач): точка «Звідки» побачить його в «Запитах». */
export function submitRequest(id) {
  const all = readAll()
  const doc = findTransfer(all, id, ['request-draft'])
  requireEdit(doc.networkId, doc.toId, 'transferRequest')
  if (!doc.fromId) throw new StockDocError('Оберіть, у кого просите товар', { code: 'NO_FROM', field: 'fromId' })
  const lines = doc.lines.filter((l) => l.quantity > 0)
  if (lines.length === 0) throw new StockDocError('Додайте хоча б один товар', { code: 'EMPTY' })
  const now = new Date().toISOString()
  const next = {
    ...doc,
    storeId: doc.fromId,
    status: 'requested',
    lines: lines.map((l) => ({ ...l, requested: l.quantity })),
    requestedAt: now,
    requestedBy: userName(),
    updatedAt: now,
  }
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

/**
 * «Попросити» одним натисканням (панель товару, «Каса»): запит одного товару в точки fromId — одразу надісланий.
 * Не вдалося — чернетки не лишається.
 */
export function requestStock(networkId, storeId, fromId, product, quantity) {
  const draft = createDraft(networkId, storeId, 'transfer', { request: true })
  try {
    updateDraft(draft.id, { fromId, lines: [lineFromProduct(product, quantity)] })
    return submitRequest(draft.id)
  } catch (err) {
    try {
      deleteDraft(draft.id)
    } catch {
      // чернетка лишиться в «Обліку»
    }
    throw err
  }
}

/** Надіслані й ще не розглянуті запити точки storeId: Set("звідки|товар"). */
export const openRequests = (docs, storeId) =>
  new Set(docs.filter((d) => d.type === 'transfer' && d.toId === storeId && d.status === 'requested').flatMap((d) => d.lines.map((l) => `${d.fromId}|${l.productId}`)))

/** Відхилити запит (відправник). */
export function rejectRequest(id, reason = '') {
  const all = readAll()
  const doc = findTransfer(all, id, ['requested'])
  requireEdit(doc.networkId, doc.fromId, 'transferSend')
  const now = new Date().toISOString()
  const next = { ...doc, status: 'rejected', rejectedAt: now, rejectedBy: userName(), reason: String(reason).trim().slice(0, 200), updatedAt: now }
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

/** Відправити (чернетку переміщення або схвалений запит): −з залишку відправника, «в дорозі». */
export function sendTransfer(id) {
  const all = readAll()
  const doc = findTransfer(all, id, ['draft', 'requested'])
  requireEdit(doc.networkId, doc.fromId, 'transferSend')
  if (!doc.toId) throw new StockDocError('Оберіть, куди переміщуєте товар', { code: 'NO_TO', field: 'toId' })
  const products = getProductsSnapshot().filter((p) => p.networkId === doc.networkId)
  const byId = new Map(products.map((p) => [p.id, p]))
  const lines = doc.lines
    .filter((l) => byId.has(l.productId) && l.quantity > 0)
    .map((l) => ({ ...l, before: stockAt(byId.get(l.productId), doc.fromId) }))
  if (lines.length === 0) throw new StockDocError('Додайте хоча б один товар', { code: 'EMPTY' })
  const short = lines.find((l) => l.quantity > l.before)
  if (short) {
    throw new StockDocError(`«${short.name}»: тут лише ${short.before}, відправити більше не можна`, { code: 'NOT_ENOUGH' })
  }
  // номери переміщень наскрізні по мережі — у точці не буває двох «ПМ-1» (вхідного й вихідного)
  const seq = all.filter((d) => d.type === 'transfer' && d.networkId === doc.networkId && d.number).length + 1
  const now = new Date().toISOString()
  const next = {
    ...doc,
    storeId: doc.fromId,
    status: 'sent',
    lines,
    seq,
    number: `${DOC_TYPES.transfer.prefix}-${seq}`,
    sentAt: now,
    sentBy: userName(),
    postedAt: now,
    updatedAt: now,
  }
  applyStockChanges(doc.fromId, lines.map((l) => ({ productId: l.productId, delta: -l.quantity })))
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

/**
 * Скасувати переміщення «в дорозі» (відправник з правилом «Відправляти» в точці «звідки», власник): товар повертається
 * відправнику окремим рухом (на сервері — server/stock.js docMoves), документ лишається зі станом «скасовано» — історію не стираємо.
 * Отримувач скасоване вже не прийме.
 */
export function cancelTransfer(id) {
  const all = readAll()
  const doc = findTransfer(all, id, ['sent'])
  requireEdit(doc.networkId, doc.fromId, 'transferSend')
  const now = new Date().toISOString()
  const next = { ...doc, status: 'cancelled', cancelledAt: now, cancelledBy: userName(), updatedAt: now }
  applyStockChanges(doc.fromId, doc.lines.filter((l) => l.quantity > 0).map((l) => ({ productId: l.productId, delta: l.quantity })))
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

/**
 * Прийняти переміщення (отримувач): скільки прийшло насправді — `line.received` (не вказано —
 * як надіслали); +до залишку отримувача; розбіжність видно в документі.
 */
export function receiveTransfer(id) {
  const all = readAll()
  const doc = findTransfer(all, id, ['sent'])
  requireEdit(doc.networkId, doc.toId, 'transferReceive')
  const lines = doc.lines.map((l) => ({ ...l, received: round3(Math.max(0, l.received ?? l.quantity)) }))
  const now = new Date().toISOString()
  const next = { ...doc, status: 'received', lines, receivedAt: now, receivedBy: userName(), updatedAt: now }
  applyStockChanges(
    doc.toId,
    lines.filter((l) => l.received > 0).map((l) => ({ productId: l.productId, delta: l.received }))
  )
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

/**
 * Провести чернетку: змінити залишки, присвоїти номер, зафіксувати облік (для інвентаризації —
 * облік і факт у момент проведення; для списання — залишок до списання).
 */
export function postDoc(id) {
  const all = readAll()
  const doc = findDraft(all, id)
  if (doc.type === 'transfer') return sendTransfer(id)
  if (doc.type === 'order') return submitOrder(id)
  if (doc.type === 'reprice') return postReprice(all, doc)
  requireEdit(doc.networkId, doc.storeId, 'stockPost')
  if (doc.type === 'supplierReturn' && !doc.supplierId && !String(doc.supplier ?? '').trim()) {
    throw new StockDocError('Оберіть постачальника', { code: 'NO_SUPPLIER', field: 'supplier' })
  }
  if (doc.type === 'sale' && !doc.customerId) throw new StockDocError('Оберіть покупця', { code: 'NO_CUSTOMER', field: 'customer' })
  if (doc.type === 'sale' && doc.payment?.mode !== 'paid' && !doc.dueDate) throw new StockDocError('Вкажіть, до якого дня оплатити', { code: 'NO_DUE', field: 'dueDate' })
  const products = getProductsSnapshot().filter((p) => p.networkId === doc.networkId)
  const byId = new Map(products.map((p) => [p.id, p]))
  const lines = doc.lines.filter((l) => byId.has(l.productId))

  if (doc.type !== 'inventory' && !lines.some((l) => l.quantity > 0)) {
    throw new StockDocError('Додайте хоча б один товар', { code: 'EMPTY' })
  }
  if (doc.type === 'inventory' && doc.mode === 'partial' && lines.length === 0) {
    throw new StockDocError('Порахуйте хоча б один товар', { code: 'EMPTY' })
  }

  let changes
  let posted
  if (doc.type === 'receipt') {
    const canSetPrice = hasRule(doc.networkId, doc.storeId, 'productsEdit')
    posted = lines
      .filter((l) => l.quantity > 0)
      .map((l) => {
        const product = byId.get(l.productId)
        // ціна закупівлі до приходу — для підказки «Переоцінити?» (закупівля зросла, продаж — ні)
        const prev = Number(product.purchasePrice)
        return { ...l, before: stockAt(product, doc.storeId), ...(Number.isFinite(prev) && prev > 0 ? { prevPrice: prev } : {}) }
      })
    changes = posted.map((l) => ({
      productId: l.productId,
      delta: l.quantity,
      ...(l.price != null ? { purchasePrice: l.price } : {}),
      // ціна продажу з приходу (поле «Продаж») — лише хто може змінювати товари
      ...(l.salePrice != null && canSetPrice ? { salePrice: l.salePrice } : {}),
    }))
  } else if (doc.type === 'writeoff' || doc.type === 'supplierReturn' || doc.type === 'sale') {
    posted = lines.filter((l) => l.quantity > 0).map((l) => ({ ...l, before: stockAt(byId.get(l.productId), doc.storeId) }))
    const noPrice = doc.type === 'sale' && posted.find((l) => !(Number(l.price) >= 0) || l.price == null)
    if (noPrice) throw new StockDocError(`«${noPrice.name}»: вкажіть ціну`, { code: 'NO_PRICE' })
    const short = posted.find((l) => l.quantity > l.before)
    if (short) {
      throw new StockDocError(`«${short.name}»: тут лише ${short.before}, ${{ writeoff: 'списати', supplierReturn: 'повернути', sale: 'відвантажити' }[doc.type]} більше не можна`, {
        code: 'NOT_ENOUGH',
      })
    }
    changes = posted.map((l) => ({ productId: l.productId, delta: -l.quantity }))
  } else {
    // інвентаризація: облік рядка — у мить підрахунку (countedAt); не пораховані в повній (факт 0) і рядки давньої чернетки — зараз
    // (такі рядки сервер звіряє ще раз зі своїм залишком у мить проведення — server/stock.js countNow)
    const counted = new Map(lines.map((l) => [l.productId, l]))
    const scope =
      doc.mode === 'full'
        ? products.filter((p) => counted.has(p.id) || stockAt(p, doc.storeId) !== 0)
        : products.filter((p) => counted.has(p.id))
    posted = scope.map((p) => {
      const line = counted.get(p.id) ?? { ...lineFromProduct(p, 0) }
      const atCount = line.countedAt && Number.isFinite(Number(line.expected))
      return { ...line, quantity: round3(line.quantity), expected: atCount ? round3(Number(line.expected)) : stockAt(p, doc.storeId) }
    })
    // порахований рядок — на різницю (продане після підрахунку лишається проданим), інший — рівно факт
    changes = posted.map((l) => (l.countedAt ? { productId: l.productId, delta: round3(l.quantity - l.expected) } : { productId: l.productId, set: l.quantity }))
  }

  const seq = all.filter((d) => d.storeId === doc.storeId && d.type === doc.type && d.status === 'posted').length + 1
  const now = new Date().toISOString()
  const done = {
    ...doc,
    lines: posted,
    status: 'posted',
    seq,
    number: `${DOC_TYPES[doc.type].prefix}-${seq}`,
    postedAt: now,
    updatedAt: now,
  }
  applyStockChanges(doc.storeId, changes)
  // прихід за замовленням — у замовленні видно, що прийшло
  const order = done.orderId ? all.find((d) => d.id === done.orderId && d.type === 'order' && d.status === 'ordered') : null
  const closed = order ? withReceived(order, posted, now) : null
  writeAll(all.map((d) => (d.id === id ? done : closed && d.id === closed.id ? closed : d)))
  return done
}

/**
 * Провести переоцінку: ціна продажу товарів — нова в усій мережі; у рядках — ціна до (на момент проведення) і залишок тут.
 * Рядки, де ціна не змінилась, не потрапляють у документ.
 */
function postReprice(all, doc) {
  requireEdit(doc.networkId, doc.storeId, 'productsEdit')
  const byId = new Map(getProductsSnapshot().filter((p) => p.networkId === doc.networkId).map((p) => [p.id, p]))
  const posted = doc.lines
    .filter((l) => byId.has(l.productId) && l.salePrice != null && Number.isFinite(Number(l.salePrice)))
    .map((l) => {
      const product = byId.get(l.productId)
      const before = Number(product.salePrice)
      return { ...l, salePrice: Math.round(Number(l.salePrice) * 100) / 100, oldPrice: Number.isFinite(before) ? before : null, quantity: stockAt(product, doc.storeId) }
    })
    .filter((l) => l.salePrice !== l.oldPrice)
  if (posted.length === 0) throw new StockDocError('Змініть ціну хоча б одного товару', { code: 'EMPTY' })
  const seq = all.filter((d) => d.storeId === doc.storeId && d.type === 'reprice' && d.status === 'posted').length + 1
  const now = new Date().toISOString()
  const done = { ...doc, lines: posted, status: 'posted', seq, number: `${DOC_TYPES.reprice.prefix}-${seq}`, postedAt: now, updatedAt: now }
  applyStockChanges(doc.storeId, posted.map((l) => ({ productId: l.productId, delta: 0, salePrice: l.salePrice })))
  writeAll(all.map((d) => (d.id === doc.id ? done : d)))
  return done
}

/** Різниця ціни рядка переоцінки (нова − стара). */
export const repriceDiff = (line) => (line.salePrice != null && line.oldPrice != null ? Math.round((line.salePrice - line.oldPrice) * 100) / 100 : 0)

/**
 * «Повернути постачальнику» з проведеного приходу: чернетка повернення з його постачальником і рядками (кількість — 0,
 * людина вказує, скільки повертає; ціна — з приходу). Почату чернетку з цього приходу відкриваємо, а не створюємо другу.
 */
export function returnFromReceipt(id) {
  const all = readAll()
  const receipt = all.find((d) => d.id === id && d.type === 'receipt' && d.status === 'posted')
  if (!receipt) throw new StockDocError('Прихід не знайдено', { code: 'NOT_FOUND' })
  const started = all.find((d) => d.type === 'supplierReturn' && d.status === 'draft' && d.receiptId === id)
  if (started) return started
  return createDraft(receipt.networkId, receipt.storeId, 'supplierReturn', {
    supplier: receipt.supplier,
    supplierId: receipt.supplierId ?? null,
    receiptId: receipt.id,
    receiptNumber: receipt.number,
    refund: receipt.supplierId && receipt.payment && receipt.payment.mode !== 'paid' ? 'debt' : 'cash',
    lines: receipt.lines.map(({ before: _b, salePrice: _s, ...l }) => ({ ...l, quantity: 0 })),
  })
}

/**
 * Товари проведеного приходу, у яких ціна закупівлі зросла, а ціна продажу лишилась старою (не міняли в приході):
 * [{ productId, name, from, to }] — для підказки «Переоцінити?». Порівнюємо з ціною закупівлі до приходу (prevPrice).
 */
export function pricesToReview(doc) {
  if (doc?.type !== 'receipt' || doc.status !== 'posted') return []
  return (doc.lines ?? []).filter((l) => l.prevPrice != null && l.price != null && l.price > l.prevPrice && l.salePrice == null)
}

/**
 * «Переоцінити» після приходу: чернетка переоцінки з товарами, у яких закупівля подорожчала; нова ціна продажу — з тією самою
 * націнкою, що була (стара продаж × нова закупівля / стара закупівля), за заокругленням мережі (round — з lib/rounding).
 * Почату чернетку з цього приходу відкриваємо, а не створюємо другу.
 */
export function repriceFromReceipt(id, round = (v) => v) {
  const all = readAll()
  const receipt = all.find((d) => d.id === id && d.type === 'receipt' && d.status === 'posted')
  if (!receipt) throw new StockDocError('Прихід не знайдено', { code: 'NOT_FOUND' })
  const started = all.find((d) => d.type === 'reprice' && d.status === 'draft' && d.receiptId === id)
  if (started) return started
  const byId = new Map(getProductsSnapshot().map((p) => [p.id, p]))
  const lines = pricesToReview(receipt)
    .filter((l) => byId.has(l.productId))
    .map((l) => {
      const line = repriceLine(byId.get(l.productId), receipt.storeId)
      const next = line.oldPrice != null ? round(Math.round(((line.oldPrice * l.price) / l.prevPrice) * 100) / 100) : null
      return { ...line, salePrice: next ?? line.salePrice }
    })
  return createDraft(receipt.networkId, receipt.storeId, 'reprice', { receiptId: receipt.id, receiptNumber: receipt.number, note: `Після приходу ${receipt.number}`, lines })
}

/* ---------- замовлення постачальнику ---------- */

/** Замовлення після приходу: + до «прийшло» в рядках; усе прийшло — отримано. */
function withReceived(order, receiptLines, now) {
  const got = new Map()
  for (const l of receiptLines) got.set(l.productId, (got.get(l.productId) ?? 0) + l.quantity)
  const lines = order.lines.map((l) => (got.has(l.productId) ? { ...l, received: round3((l.received || 0) + got.get(l.productId)) } : l))
  const complete = lines.every((l) => orderRest(l) === 0)
  return { ...order, lines, updatedAt: now, ...(complete ? { status: 'done', allReceived: true, closedAt: now } : {}) }
}

function findOrder(all, id, status) {
  const doc = all.find((d) => d.id === id && d.type === 'order')
  if (!doc) throw new StockDocError('Замовлення не знайдено', { code: 'NOT_FOUND' })
  if (!status.includes(doc.status)) throw new StockDocError('Замовлення вже змінено — оновіть сторінку', { code: 'STATE' })
  requireEdit(doc.networkId, doc.storeId, 'receipt')
  return doc
}

/** «Замовлено»: номер і дата; залишки не змінюються. */
export function submitOrder(id) {
  const all = readAll()
  const doc = findOrder(all, id, ['draft'])
  const lines = doc.lines.filter((l) => l.quantity > 0)
  if (lines.length === 0) throw new StockDocError('Додайте хоча б один товар', { code: 'EMPTY' })
  const seq = all.filter((d) => d.storeId === doc.storeId && d.type === 'order' && d.number).length + 1
  const now = new Date().toISOString()
  const next = { ...doc, lines, status: 'ordered', seq, number: `${DOC_TYPES.order.prefix}-${seq}`, orderedAt: now, updatedAt: now }
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

/** «Прийняти товар»: чернетка приходу з тим, що ще не прийшло (почату чернетку відкриваємо, а не створюємо другу). */
export function receiveOrder(id, extra = {}) {
  const all = readAll()
  const doc = findOrder(all, id, ['ordered'])
  const started = all.find((d) => d.type === 'receipt' && d.status === 'draft' && d.orderId === id)
  if (started) return started
  const lines = doc.lines
    .filter((l) => orderRest(l) > 0)
    .map(({ received: _received, ...l }) => ({ ...l, quantity: round3(l.quantity - (_received || 0)) }))
  return createDraft(doc.networkId, doc.storeId, 'receipt', { supplier: doc.supplier, supplierId: doc.supplierId ?? null, orderId: doc.id, orderNumber: doc.number, lines, ...extra })
}

/** Решта не прийде: «Закрити» (щось прийшло) або «Скасувати» (нічого). */
export function closeOrder(id) {
  const all = readAll()
  const doc = findOrder(all, id, ['ordered'])
  const any = doc.lines.some((l) => l.received > 0)
  const now = new Date().toISOString()
  const next = { ...doc, status: any ? 'done' : 'cancelled', allReceived: false, closedAt: now, updatedAt: now }
  writeAll(all.map((d) => (d.id === id ? next : d)))
  return next
}

/**
 * Початковий залишок нового товару (поле «Кількість у магазині» у вікні «Створення товару»):
 * проведений прихід без зміни залишку (його вже поставило створення товару).
 */
export function recordOpeningStock(networkId, storeId, product, quantity) {
  return recordOpeningStocks(networkId, storeId, [{ product, quantity }])
}

/**
 * Початкові залишки кількох нових товарів ОДНИМ проведеним приходом (товар з характеристиками: усі його варіанти —
 * один документ, а не по документу на варіант). entries — [{ product, quantity }]; нулі пропускаються.
 */
export function recordOpeningStocks(networkId, storeId, entries) {
  const list = entries.filter((e) => e.quantity > 0)
  if (!list.length) return null
  const user = getCurrentUser()
  const all = readAll()
  const seq = all.filter((d) => d.storeId === storeId && d.type === 'receipt' && d.status === 'posted').length + 1
  const now = new Date().toISOString()
  const doc = {
    id: newId(),
    networkId,
    storeId,
    type: 'receipt',
    seq,
    number: `${DOC_TYPES.receipt.prefix}-${seq}`,
    status: 'posted',
    createdAt: now,
    updatedAt: now,
    postedAt: now,
    authorName: user ? formatShortName(user) : '',
    supplier: 'Початковий залишок',
    invoice: '',
    reason: '',
    mode: null,
    lines: list.map(({ product, quantity }) => ({ ...lineFromProduct(product, quantity), before: 0 })),
  }
  writeAll([...all, doc])
  return doc
}

/**
 * Кількість змінили в картці товару (поле «Кількість у магазині» у вікні «Редагування товару»):
 * проведена інвентаризація одного товару — факт = нова кількість, облік = що було. Так зміна
 * видна в «Русі товару» і в «Обліку», а не з’являється нізвідки.
 * Правила точки «Інвентаризація» і «Проводити документи». Кількість та сама — нічого не робимо.
 */
export function correctStock(networkId, storeId, productId, quantity) {
  const user = requireEdit(networkId, storeId, 'inventory')
  requireEdit(networkId, storeId, 'stockPost')
  const product = getProductsSnapshot().find((p) => p.id === productId)
  if (!product) throw new StockDocError('Товар не знайдено', { code: 'NOT_FOUND' })
  const next = round3(Math.max(0, Number(quantity) || 0))
  const before = stockAt(product, storeId)
  if (next === before) return null
  const all = readAll()
  const seq = all.filter((d) => d.storeId === storeId && d.type === 'inventory' && d.status === 'posted').length + 1
  const now = new Date().toISOString()
  const doc = {
    id: newId(),
    networkId,
    storeId,
    type: 'inventory',
    seq,
    number: `${DOC_TYPES.inventory.prefix}-${seq}`,
    status: 'posted',
    createdAt: now,
    updatedAt: now,
    postedAt: now,
    authorName: formatShortName(user),
    supplier: '',
    invoice: '',
    reason: 'Зміна кількості в картці товару',
    mode: 'partial',
    lines: [{ ...lineFromProduct(product, next), expected: before }],
  }
  applyStockChanges(storeId, [{ productId, set: next }])
  writeAll([...all, doc])
  return doc
}

/**
 * Кількість з імпорту Excel: ОДНА проведена інвентаризація «Імпорт з Excel» на всі товари, у яких
 * кількість у цій точці відрізняється (факт = з файлу, облік = що було). Правила точки
 * «Інвентаризація» і «Проводити документи». changes — [{ productId, quantity }]. Нічого не змінилось — null.
 * reason — звідки: кілька варіантів, змінених у вікні товару, — теж одним документом.
 */
export function importStock(networkId, storeId, changes, reason = 'Імпорт з Excel') {
  const user = requireEdit(networkId, storeId, 'inventory')
  requireEdit(networkId, storeId, 'stockPost')
  const byId = new Map(getProductsSnapshot().map((p) => [p.id, p]))
  const lines = changes
    .map(({ productId, quantity }) => {
      const product = byId.get(productId)
      if (!product) return null
      const next = round3(Math.max(0, Number(quantity) || 0))
      const before = stockAt(product, storeId)
      return next === before ? null : { ...lineFromProduct(product, next), expected: before }
    })
    .filter(Boolean)
  if (lines.length === 0) return null
  const all = readAll()
  const seq = all.filter((d) => d.storeId === storeId && d.type === 'inventory' && d.status === 'posted').length + 1
  const now = new Date().toISOString()
  const doc = {
    id: newId(),
    networkId,
    storeId,
    type: 'inventory',
    seq,
    number: `${DOC_TYPES.inventory.prefix}-${seq}`,
    status: 'posted',
    createdAt: now,
    updatedAt: now,
    postedAt: now,
    authorName: formatShortName(user),
    supplier: '',
    invoice: '',
    reason,
    mode: 'partial',
    lines,
  }
  applyStockChanges(storeId, lines.map((l) => ({ productId: l.productId, set: l.quantity })))
  writeAll([...all, doc])
  return doc
}

/**
 * Зміна кількості рядка документа (для «Руху товару» і підсумків): + / −; для інвентаризації — різниця;
 * для переміщення — з боку точки locationId: відправник −надіслано, отримувач +прийнято.
 */
export function lineDelta(doc, line, locationId) {
  if (doc.type === 'transfer') {
    if (locationId === doc.fromId && (doc.status === 'sent' || doc.status === 'received')) return -line.quantity
    // скасоване: відправили й повернули — разом нуль (обидва рухи видно в «Русі товару»)
    if (locationId === doc.toId && doc.status === 'received') return line.received ?? line.quantity
    return 0
  }
  if (doc.type === 'order' || doc.type === 'reprice') return 0
  if (doc.type === 'receipt') return line.quantity
  if (doc.type === 'writeoff' || doc.type === 'supplierReturn' || doc.type === 'sale') return -line.quantity
  return round3(line.quantity - (line.expected ?? 0))
}

/** Скасувати надісланий запит (отримувач, поки його не схвалили й не відправили). */
export function cancelRequest(id) {
  const all = readAll()
  const doc = all.find((d) => d.id === id)
  if (!doc || doc.type !== 'transfer' || doc.status !== 'requested') {
    throw new StockDocError('Запит уже оброблено — оновіть сторінку', { code: 'STATE' })
  }
  requireEdit(doc.networkId, doc.toId, 'transferRequest')
  writeAll(all.filter((d) => d.id !== id))
}
