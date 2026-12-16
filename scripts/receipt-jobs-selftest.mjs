// Чек у фоні (src/lib/receipt-jobs.js) — без сервера й браузера: сервер, друк і відкладені кошики — заглушки.
//   node scripts/receipt-jobs-selftest.mjs
// Власник 2026-12-16: «почему не сделать асинхронно подача чека в дпс?! как он будет готов появится в чеках».
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '../src')
const js = (code) => `data:text/javascript,${encodeURIComponent(code)}`
const STUBS = {
  '@/lib/auth': js('export const getAccountToken = (id) => (globalThis.__out === id ? null : "t"); export const getCurrentUser = () => globalThis.__me ?? null; export const subscribe = () => () => {}'),
  '@/lib/ereceipt': js('export const newPublicId = () => Math.random().toString(36).slice(2)'),
  '@/lib/cash': js('export const cashApi = (...a) => globalThis.__server(...a)'),
  '@/lib/currencies': js('export const formatUah = (n) => `${n} ₴`'),
  '@/lib/networks': js('export const getNetworksSnapshot = () => [{ id: "net" }]'),
  '@/lib/notices': js('export const showNotice = (n) => globalThis.__notices.push(n)'),
  '@/lib/printers': js('export const getPrinterSettings = () => ({ receiptOnSale: globalThis.__print })'),
  '@/lib/receipt-print': js('export const printDocument = async (d) => { globalThis.__printed.push(d.receipt.id) }'),
  '@/lib/prro': js('export const receiptPlace = () => ({})'),
  '@/lib/saved-carts': js(`const log = (kind) => (...a) => { globalThis.__saved.push([kind, ...a]); return { number: 'К-1', name: 'Клієнт', order: { total: 100 } } }
    export const saveCart = log('save'), addSavedPayment = log('part'), issueSavedCart = log('issue')`),
  '@/lib/shifts': js('export const movesStock = (r) => !r.partPay || r.partPay.kind === "final"; export const testReceipt = (r) => r.mode === "test"'),
  '@/lib/sync': js('export const flushRecords = async () => {}; export const syncNow = async () => {}'),
  '@/lib/till-print': js('export const printTillId = () => null'),
}
registerHooks({
  resolve(specifier, context, next) {
    if (STUBS[specifier]) return { url: STUBS[specifier], shortCircuit: true }
    if (specifier.startsWith('@/')) {
      const file = path.join(SRC, specifier.slice(2))
      return next(pathToFileURL(/\.[cm]?jsx?$/.test(file) ? file : `${file}.js`).href, context)
    }
    return next(specifier, context)
  },
})

const store = new Map()
let full = false
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (full && k === 'ebox.receiptJobs') throw new Error('QuotaExceededError')
    store.set(k, String(v))
  },
  removeItem: (k) => store.delete(k),
}
globalThis.window = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, { __me: { id: 'owner' }, __notices: [], __saved: [], __printed: [], __print: false })

const jobs = await import('../src/lib/receipt-jobs.js')
const carts = await import('../src/lib/carts.js')
const attempts = await import('../src/lib/pay-attempts.js')

const S = 'shop'
let passed = 0
const check = async (name, fn) => {
  store.clear()
  Object.assign(globalThis, { __me: { id: 'owner' }, __notices: [], __saved: [], __printed: [], __print: false })
  await fn()
  passed++
  console.log(`  ✓ ${name}`)
}
const refuse = (status, code, message = code) => Object.assign(new Error(message), { status, code })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let n = 0
/** Кошик на вибраному столі → продаж у фоні (як payNow і onSold на касі). */
function sell({ card = null, after = null, quantity = 2, partPay = null } = {}) {
  carts.setCartLines(S, [{ productId: 'p1', quantity }])
  const cart = carts.getCartSnapshot(S)
  const key = attempts.attemptKey({ k: cart.nonce, l: ['p1', quantity] })
  const { id } = attempts.attemptFor(key)
  if (card) attempts.rememberCard(key, card)
  const receipt = { id, type: 'sale', total: 100, lines: [{ productId: 'p1', quantity }], payments: { cash: card ? 0 : 100, card: card ? 100 : 0 }, savedCartId: after?.savedId ?? after?.save?.id ?? null, ...(partPay ? { partPay } : {}) }
  jobs.addReceiptJob({ receipt, needs: [], quote: 'q', card, key, nonce: cart.nonce, cart, after, networkId: 'net', storeId: S, registrarId: 'k1', phone: '' })
  carts.clearCart(S)
  return { id, key, cart, n: ++n }
}
const settled = () => jobs.settleReceiptJobs({ timeout: 8000 })
const ok = (_path, body) => Promise.resolve({ receipt: { ...body.receipt, number: 7, fiscalNumber: 'F7' } })

await check('кошик вільний одразу, чек — у фоні; готовий — черга порожня, спробу закрито', async () => {
  let release
  globalThis.__server = (p, b) => new Promise((r) => (release = () => r(ok(p, b).then((x) => x))))
  const sale = sell()
  await sleep(20)
  assert.equal(carts.getCartSnapshot(S).lines.length, 0, 'наступний покупець')
  assert.equal(jobs.getReceiptJobs().length, 1)
  assert.equal(jobs.soldInJobs(jobs.getReceiptJobs(), S).get('p1'), 2, 'продане вже не на полиці')
  release()
  assert.deepEqual(await settled(), [])
  assert.equal(jobs.getReceiptJobs().length, 0)
  assert.equal(JSON.parse(localStorage.getItem('ebox.payAttempts'))[sale.key], undefined)
})

await check('обрив: повтор з тим самим id, від імені того, хто продав', async () => {
  const sent = []
  globalThis.__server = (p, b, o) => {
    sent.push([b.receipt.id, o.userId])
    return sent.length < 3 ? Promise.reject(refuse(0, sent.length === 1 ? 'OFFLINE' : 'SERVER')) : ok(p, b)
  }
  const sale = sell()
  globalThis.__me = { id: 'anna' }
  assert.deepEqual(await settled(), [])
  assert.equal(sent.length, 3)
  assert.ok(sent.every(([id, who]) => id === sale.id && who === 'owner'))
})

await check('503 «ДПС не відповідає» — не відмова: чекаємо', async () => {
  let calls = 0
  globalThis.__server = (p, b) => (++calls === 1 ? Promise.reject(refuse(503, 'DPS_PENDING')) : ok(p, b))
  sell()
  assert.deepEqual(await settled(), [])
  assert.equal(calls, 2)
})

await check('той, що не дійшов, наступних не тримає', async () => {
  let first = null
  const done = []
  globalThis.__server = (p, b) => {
    first ??= b.receipt.id
    if (b.receipt.id === first) return Promise.reject(refuse(503, 'DPS_PENDING'))
    done.push(b.receipt.id)
    return ok(p, b)
  }
  const a = sell()
  const b = sell()
  await sleep(50)
  assert.deepEqual(done, [b.id])
  assert.deepEqual(jobs.getReceiptJobs().map((j) => j.id), [a.id])
  globalThis.__server = ok
  assert.deepEqual(await settled(), [])
})

await check('відмова: товар назад у кошик, схвалена картка — за ним, той самий id', async () => {
  globalThis.__server = () => Promise.reject(refuse(422, 'DPS_REJECTED', 'ДПС не прийняла.'))
  const card = { amount: 100, info: { rrn: 'R1' } }
  const sale = sell({ card })
  const [left] = await settled()
  assert.equal(left.state, 'refused')
  assert.equal(globalThis.__notices.length, 1, 'касиру сказали')
  assert.equal(jobs.soldInJobs(jobs.getReceiptJobs(), S).size, 0)
  // стіл зайняв наступний покупець — повертаємо на новий
  carts.setCartLines(S, [{ productId: 'p9', quantity: 1 }])
  assert.equal(jobs.takeBackJob(sale.id), true)
  const back = carts.getCartSnapshot(S)
  assert.deepEqual(back.lines, sale.cart.lines)
  assert.equal(back.nonce, sale.cart.nonce)
  assert.deepEqual(attempts.cardOfCart(back.nonce), card)
  assert.equal(attempts.attemptFor(sale.key).id, sale.id)
  assert.equal(jobs.getReceiptJobs().length, 0)
  assert.equal(carts.getDesksSnapshot(S).desks.length, 2, 'кошик наступного покупця цілий')
  // склад змінили, картку повернули — забуто для всіх складів цього кошика
  attempts.forgetCard(attempts.attemptKey({ k: back.nonce, l: ['p1', 1] }))
  assert.equal(attempts.cardOfCart(back.nonce), null)
})

await check('зміну тим часом закрили — відкриваємо нову й проводимо', async () => {
  const calls = []
  globalThis.__server = (p, b) => {
    calls.push(p)
    if (p === 'open') return Promise.resolve({})
    return calls.length === 1 ? Promise.reject(refuse(409, 'NO_SHIFT')) : ok(p, b)
  }
  sell()
  assert.deepEqual(await settled(), [])
  assert.deepEqual(calls, ['receipt', 'open', 'receipt'])
})

await check('відкладений кошик: поки чек у дорозі — зайнятий; готовий — видано своїм чеком', async () => {
  let release
  globalThis.__server = (p, b) => new Promise((r) => (release = () => r({ receipt: { ...b.receipt, number: 1 } })))
  const sale = sell({ after: { kind: 'issue', savedId: 'c1' } })
  await sleep(20)
  assert.ok(jobs.cartsInJobs(jobs.getReceiptJobs()).has('c1'))
  release()
  await settled()
  assert.deepEqual(globalThis.__saved, [['issue', 'c1', sale.id]])
})

await check('«Оплатити й відкласти»: запис — з тим id, на який посилається чек', async () => {
  globalThis.__server = ok
  const sale = sell({ after: { kind: 'paid', save: { id: 'c2', name: 'Клієнт', phone: '', pickup: null } } })
  await settled()
  const [[kind, saved]] = globalThis.__saved
  assert.equal(kind, 'save')
  assert.equal(saved.id, 'c2')
  assert.equal(saved.paid.receiptId, sale.id)
  assert.deepEqual(saved.cart.lines, sale.cart.lines)
})

await check('увійшов інший — відкладений кошик допише той, хто продав', async () => {
  let release
  globalThis.__server = (p, b) => new Promise((r) => (release = () => r({ receipt: { ...b.receipt, number: 1 } })))
  sell({ after: { kind: 'issue', savedId: 'c3' } })
  await sleep(20)
  globalThis.__me = { id: 'anna' }
  release()
  await sleep(30)
  assert.equal(globalThis.__saved.length, 0)
  assert.equal(jobs.getReceiptJobs()[0].state, 'done')
  globalThis.__me = { id: 'owner' }
  await jobs.runReceiptJobs({ now: true })
  assert.equal(globalThis.__saved.length, 1)
  assert.equal(jobs.getReceiptJobs().length, 0)
})

await check('передоплата залишку не рухає; «Друкувати одразу» — друкує готовий чек', async () => {
  let release
  globalThis.__print = true
  globalThis.__server = (p, b) => new Promise((r) => (release = () => r({ receipt: { ...b.receipt, number: 1 } })))
  const sale = sell({ partPay: { kind: 'prepay' } })
  await sleep(20)
  assert.equal(jobs.soldInJobs(jobs.getReceiptJobs(), S).size, 0)
  assert.deepEqual(globalThis.__printed, [])
  release()
  await settled()
  await sleep(20)
  assert.deepEqual(globalThis.__printed, [sale.id])
})

await check('касир вийшов з акаунта — його чек закрити зміну не заважає, але лишається на пристрої', async () => {
  globalThis.__server = () => Promise.reject(refuse(0, 'UNAUTHORIZED'))
  sell()
  globalThis.__out = 'owner'
  assert.deepEqual(await jobs.settleReceiptJobs({ registrarId: 'k1', timeout: 1500 }), [])
  assert.equal(jobs.getReceiptJobs().length, 1)
  globalThis.__out = null
  globalThis.__server = ok
  assert.deepEqual(await settled(), [])
})

await check('немає місця на диску — продаж не прийнято, кошик цілий', async () => {
  full = true
  assert.throws(() => sell(), /звільніть місце/)
  full = false
  assert.equal(carts.getCartSnapshot(S).lines.length, 1)
})

console.log(`\nГотово: ${passed} перевірок`)
process.exit(0)
