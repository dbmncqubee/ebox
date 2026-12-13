// Робочі столи й продавець на касі (src/lib/carts.js) — без сервера й браузера: localStorage і вхід — заглушки.
//   node scripts/carts-selftest.mjs
// Власник 2026-12-03: «міняємо продавця на вибраному столі з товаром — він міняється прямо тут, а не переносить на інший стіл».
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '../src')
const AUTH_STUB = 'data:text/javascript,export const getCurrentUser = () => globalThis.__me ?? null'
const EREC_STUB = 'data:text/javascript,export const newPublicId = () => Math.random().toString(36).slice(2)'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/auth') return { url: AUTH_STUB, shortCircuit: true }
    if (specifier === '@/lib/ereceipt') return { url: EREC_STUB, shortCircuit: true }
    if (specifier.startsWith('@/')) {
      const file = path.join(SRC, specifier.slice(2))
      return next(pathToFileURL(/\.[cm]?jsx?$/.test(file) ? file : `${file}.js`).href, context)
    }
    return next(specifier, context)
  },
})

const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}
globalThis.window = { addEventListener() {}, removeEventListener() {} }
globalThis.__me = { id: 'owner' }

const carts = await import('../src/lib/carts.js')
const S = 'shop'
let passed = 0
const check = (name, fn) => {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

check('спершу один стіл, продає той, хто ввійшов', () => {
  assert.deepEqual(carts.deskIdsOf(S), [1])
  assert.equal(carts.getDesksSnapshot(S).seller, 'owner')
})

carts.setCartLines(S, [{ productId: 'p1', quantity: 2 }])
carts.setCartCustomer(S, { phone: '+380000000000', firstName: '', lastName: '' })
carts.setCartDiscount(S, { type: 'percent', value: 7 })

check('змінили продавця на столі з товаром — той самий стіл, кошик, покупець і знижка', () => {
  carts.chooseSeller(S, 'anna')
  const d = carts.getDesksSnapshot(S)
  assert.equal(d.active, 1, 'стіл не змінився')
  assert.equal(d.desks.length, 1, 'нового столу немає')
  assert.equal(d.seller, 'anna', 'продає вибрана людина')
  const cart = carts.getCartSnapshot(S)
  assert.deepEqual(cart.lines, [{ productId: 'p1', quantity: 2 }])
  assert.equal(cart.customer.phone, '+380000000000')
  assert.deepEqual(cart.discount, { type: 'percent', value: 7 })
})

check('у продавця вже є інший стіл — однаково міняється лише вибраний', () => {
  const second = carts.addDesk(S, 'ivan')
  carts.setCartLines(S, [{ productId: 'p2', quantity: 1 }])
  carts.setActiveDesk(S, 1)
  carts.chooseSeller(S, 'ivan')
  const d = carts.getDesksSnapshot(S)
  assert.equal(d.active, 1)
  assert.equal(d.seller, 'ivan')
  assert.equal(d.desks.find((x) => x.desk === second).seller, 'ivan', 'інший стіл — без змін')
  assert.equal(carts.getCartSnapshot(S).lines[0].productId, 'p1')
})

check('повернули продавцем себе — стіл той самий', () => {
  carts.chooseSeller(S, 'owner')
  const d = carts.getDesksSnapshot(S)
  assert.equal(d.active, 1)
  assert.equal(d.seller, 'owner')
})

check('новий стіл — тому, хто продає зараз', () => {
  carts.chooseSeller(S, 'anna')
  const id = carts.addDesk(S)
  assert.equal(carts.getDesksSnapshot(S).desks.find((x) => x.desk === id).seller, 'anna')
})

check('закрили касу (resetSeller) — продає той, хто ввійшов; чужий кошик лишається зі своїм продавцем', () => {
  carts.setActiveDesk(S, 1)
  carts.resetSeller(S)
  const d = carts.getDesksSnapshot(S)
  assert.equal(d.seller, 'owner')
  assert.notEqual(d.active, 1, 'стіл 1 з товаром Анни не забрали в неї')
  assert.equal(d.desks.find((x) => x.desk === 1).seller, 'anna')
  assert.equal(carts.getCartSnapshot(S, 1).lines[0].productId, 'p1')
})

/* ---------- спроби оплати й повернення (lib/pay-attempts): той самий id, поки не пройде; картка пам’ятається на пристрої ---------- */
const attempts = await import('../src/lib/pay-attempts.js')

check('службова операція: повтор — той самий id, після успіху — новий', () => {
  const key = attempts.attemptKey({ service: 'shift-1', registrarId: 'k1', type: 'in', amount: 100 })
  const first = attempts.attemptFor(key).id
  assert.equal(attempts.attemptFor(key).id, first, 'відповідь загубилась — «ще раз» з тим самим id')
  attempts.finishAttempt(key)
  assert.notEqual(attempts.attemptFor(key).id, first, 'наступне внесення тієї ж суми — нова операція')
})

check('повернення на картку: термінал повернув, чека немає — позначка лежить на пристрої (пережиє закриття вікна й перезапуск)', () => {
  const key = attempts.attemptKey({ refundOf: 'sale-1' })
  const { id } = attempts.attemptFor(key)
  attempts.rememberCard(key, { amount: 120, info: { rrn: 'R1' } })
  // «перезапуск»: модуль читає з localStorage, а не з пам’яті
  assert.deepEqual(attempts.cardFor(key), { amount: 120, info: { rrn: 'R1' } })
  // минуло 20 хв (id живе 15 хв) — але картка пам’ятається, тож і чек той самий
  const all = JSON.parse(localStorage.getItem('ebox.payAttempts'))
  all[key].at -= 20 * 60 * 1000
  localStorage.setItem('ebox.payAttempts', JSON.stringify(all))
  assert.equal(attempts.attemptFor(key).id, id)
  // касир повернув на терміналі вручну — теж пам’ятаємо (info: null), удруге не повертаємо
  const manual = attempts.attemptKey({ refundOf: 'sale-2' })
  attempts.rememberCard(manual, { amount: 50, info: null })
  assert.deepEqual(attempts.cardFor(manual), { amount: 50, info: null })
  // чек пройшов — позначку прибрано
  attempts.finishAttempt(key)
  assert.equal(attempts.cardFor(key), null)
})

check('новий кошик з тим самим вмістом — новий чек; повтор того самого кошика — той самий (аудит 2026-12-13)', () => {
  const T = 'shop-nonce'
  const keyOf = (nonce) => attempts.attemptKey({ k: nonce, n: 'net', s: T, l: [['coffee', 1, 50, 0, 0]], c: '', b: 0, p: null })
  carts.setCartLines(T, [{ productId: 'coffee', quantity: 1 }])
  const first = carts.getCartSnapshot(T).nonce
  assert.ok(first, 'мітка з першим товаром')
  carts.setCartCustomer(T, { phone: '+380111111111', firstName: '', lastName: '' })
  assert.equal(carts.getCartSnapshot(T).nonce, first, 'зміна кошика мітку не міняє')
  const sold = attempts.attemptFor(keyOf(first)).id
  assert.equal(attempts.attemptFor(keyOf(first)).id, sold, 'відповідь загубилась — «ще раз» з тим самим id')
  // через 20 хв — той самий кошик (повтор після довгого обриву), той самий id
  const all = JSON.parse(localStorage.getItem('ebox.payAttempts'))
  all[keyOf(first)].at -= 20 * 60 * 1000
  localStorage.setItem('ebox.payAttempts', JSON.stringify(all))
  assert.equal(attempts.attemptFor(keyOf(first)).id, sold)
  attempts.rememberCard(keyOf(first), { amount: 50, info: { rrn: 'R9' } })
  // касир очистив кошик (чек «загубився»), наступний покупець — та сама «1 кава»
  carts.clearCart(T)
  assert.equal(carts.getCartSnapshot(T).nonce ?? null, null, 'порожній кошик — без мітки')
  carts.setCartLines(T, [{ productId: 'coffee', quantity: 1 }])
  const second = carts.getCartSnapshot(T).nonce
  assert.ok(second && second !== first, 'новий кошик — нова мітка')
  assert.notEqual(attempts.attemptFor(keyOf(second)).id, sold, 'новий кошик не отримує id минулого чека')
  assert.equal(attempts.cardFor(keyOf(second)), null, 'схвалена картка минулого кошика не «оплачує» новий')
  // dropAttempt: без картки — забуто; зі схваленою карткою — лишається
  attempts.dropAttempt(keyOf(second))
  assert.equal(JSON.parse(localStorage.getItem('ebox.payAttempts'))[keyOf(second)], undefined)
  attempts.dropAttempt(keyOf(first))
  assert.deepEqual(attempts.cardFor(keyOf(first)), { amount: 50, info: { rrn: 'R9' } })
  // кошик зі старої версії (без мітки) — мітка стала, поки кошик не змінять
  const raw = JSON.parse(localStorage.getItem('ebox.mock.carts'))
  const own = Object.keys(raw).find((k) => k.endsWith(`:${T}`))
  delete raw[own].nonce
  localStorage.setItem('ebox.mock.carts', JSON.stringify(raw))
  const legacy = carts.getCartSnapshot(T).nonce
  assert.ok(legacy && legacy === carts.getCartSnapshot(T).nonce)
})

check('службова операція: нове вікно — нова операція навіть на ту саму суму', () => {
  const a = attempts.attemptKey({ service: 'shift-2', session: 's1', registrarId: 'k1', type: 'out', amount: 100 })
  const b = attempts.attemptKey({ service: 'shift-2', session: 's2', registrarId: 'k1', type: 'out', amount: 100 })
  assert.notEqual(attempts.attemptFor(a).id, attempts.attemptFor(b).id)
})

console.log(`Столи й продавець: ${passed} перевірок — усе гаразд`)
