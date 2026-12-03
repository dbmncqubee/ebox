// Робочі столи й продавець на касі (src/lib/carts.js) — без сервера й браузера: localStorage і вхід — заглушки.
//   node scripts/carts-selftest.mjs
// Власник 2026-12-03: «міняємо продавця на вибраному столі з товаром — він міняється прямо тут, а не переносить на інший стіл».
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '../src')
const AUTH_STUB = 'data:text/javascript,export const getCurrentUser = () => globalThis.__me ?? null'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/auth') return { url: AUTH_STUB, shortCircuit: true }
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

console.log(`Столи й продавець: ${passed} перевірок — усе гаразд`)
