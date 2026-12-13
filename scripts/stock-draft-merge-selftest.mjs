// Чернетку документа обліку правлять двоє одночасно (інвентаризація з двох телефонів): сервер зводить рядки обох
// (server/sync.js mergeFields → draftLines), пристрій позначає змінені рядки й прибрані (src/lib/stock-docs.js stampedLines).
// Без бази й без сервера: два «телефони» — дві копії сховища, «сервер» — mergeFields, як у push.
//   node scripts/stock-draft-merge-selftest.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '../src')
const stub = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true })
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/auth') return stub(`export const getCurrentUser = () => ({ id: 'u1', firstName: 'Олена', lastName: 'Коваль' }); export const subscribe = () => () => {}`)
    if (specifier === '@/lib/networks') return stub(`export const hasRule = () => true; export const networkLocationsBrief = () => []`)
    if (specifier === '@/lib/products') return stub(`export const applyStockChanges = () => {}; export const getProductsSnapshot = () => []; export const stockAt = () => 0`)
    if (specifier.startsWith('@/')) {
      const file = path.join(SRC, specifier.slice(2))
      return next(pathToFileURL(/\.[cm]?jsx?$/.test(file) ? file : `${file}.js`).href, context)
    }
    return next(specifier, context)
  },
})
const memory = new Map()
globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) }
globalThis.window ??= { addEventListener() {}, removeEventListener() {} }

const { createDraft, updateDraft, getStockDocsSnapshot } = await import('@/lib/stock-docs')
const { mergeFields } = await import('../server/sync.js')

const KEY = 'ebox.mock.stockDocs'
const tick = () => new Promise((resolve) => setTimeout(resolve, 3))
const line = (productId, quantity) => ({ productId, name: productId, unit: 'pcs', quantity, price: 0, currency: 'UAH' })
// «телефон» — своя копія документа: кладемо її в сховище, правимо, повертаємо, що вийшло, і які поля змінились (як lib/sync)
const phone = (doc, lines) => {
  memory.set(KEY, JSON.stringify([doc]))
  const next = updateDraft(doc.id, { lines: lines(doc.lines) })
  const fields = Object.keys({ ...doc, ...next }).filter((k) => JSON.stringify(doc[k]) !== JSON.stringify(next[k]))
  return { next, fields }
}
const push = (server, { next, fields }) => mergeFields(server, JSON.parse(JSON.stringify(next)), fields, 'stockDocs')
const qty = (doc) => Object.fromEntries(doc.lines.map((l) => [l.productId, l.quantity]))

let server = createDraft('n1', 's1', 'inventory')
assert.equal(getStockDocsSnapshot().length, 1)

// 1) A порахував X, B (ще не бачив X) — Y: на сервері обидва рядки
await tick()
const a1 = phone(server, (lines) => [...lines, line('X', 5)])
server = push(server, a1)
await tick()
const b1 = phone(createDraftCopy(server), (lines) => [...lines, line('Y', 3)])
server = push(server, b1)
assert.deepEqual(qty(server), { Y: 3, X: 5 })

// 2) B прибрав X (уже бачив його): X прибрано; A ще з X у копії додав Z — X не повертається, Z є
await tick()
const b2 = phone(server, (lines) => lines.filter((l) => l.productId !== 'X'))
assert.ok(b2.next.removedLines?.X, 'прибраний рядок позначено')
server = push(server, b2)
assert.deepEqual(qty(server), { Y: 3 })
await tick()
const a2 = phone(a1.next, (lines) => [...lines, line('Z', 1)])
server = push(server, a2)
assert.deepEqual(qty(server), { Z: 1, Y: 3 })

// 3) той самий товар: B змінив Y на 4; A зі старою копією (Y = 3) змінив Z — застарілий Y не затирає новіший
const aStale = server
await tick()
server = push(server, phone(server, (lines) => lines.map((l) => (l.productId === 'Y' ? { ...l, quantity: 4 } : l))))
await tick()
server = push(server, phone(aStale, (lines) => lines.map((l) => (l.productId === 'Z' ? { ...l, quantity: 2 } : l))))
assert.deepEqual(qty(server), { Z: 2, Y: 4 })
// а свіжа правка того самого товару — з пристрою (пізніша)
await tick()
server = push(server, phone(aStale, (lines) => lines.map((l) => (l.productId === 'Y' ? { ...l, quantity: 7 } : l))))
assert.equal(qty(server).Y, 7)

// 4) прибраний рядок додали знову (пізніше) — повертається
await tick()
server = push(server, phone(server, (lines) => [...lines, line('X', 9)]))
assert.equal(qty(server).X, 9)

// 5) старі версії програми (без editedAt / removedLines): прибраний ними рядок не повертається (як було до злиття) —
//    рядок сервера без мітки editedAt вважаємо прибраним, якщо його немає в того, хто зберіг
const legacy = { ...server, lines: [line('P', 1)], removedLines: undefined }
assert.deepEqual(qty(mergeFields(legacy, { ...legacy, lines: [line('Q', 2)] }, ['lines'], 'stockDocs')), { Q: 2 })

// 6) проведення: рядки — як у того, хто проводить; проведений документ сервер не зводить
const posted = mergeFields(server, { ...server, status: 'posted', lines: [line('Y', 7)] }, ['status', 'lines'], 'stockDocs')
assert.deepEqual(qty(posted), { Y: 7 })
const after = mergeFields(posted, { ...posted, lines: [line('Y', 1)] }, ['lines'], 'stockDocs')
assert.deepEqual(qty(after), { Y: 1 }) // зміну проведеного відхиляє server/access.js sealStockDoc, а не злиття
// інші колекції — як раніше: поле цілком
assert.deepEqual(mergeFields({ id: 'c', lines: [1] }, { id: 'c', lines: [2] }, ['lines'], 'savedCarts').lines, [2])

console.log('✓ чернетка документа обліку з двох телефонів: рядки обох, прибране — прибране, застаріле не затирає новіше, проведене — як є')
process.exit(0)

/** Копія документа на іншому «телефоні», який ще не отримав змін: без рядків (як щойно створений). */
function createDraftCopy(doc) {
  return { ...doc, lines: [], removedLines: undefined }
}
