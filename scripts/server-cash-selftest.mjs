// Перевірка КАСИ НА СЕРВЕРІ через HTTP (server/cash.js): локальний сервер EBox + вбудований PostgreSQL (PGlite) +
// тестова ДПС (scripts/fake-dps.mjs, документи без підпису). Без справжніх ключів і ДПС.
//   node scripts/server-cash-selftest.mjs
// Власник і продавець «від імені ФОП» — одна зміна на одній касі з двох «пристроїв»:
//   продавець відкриває → власник приєднується → 10 чеків одночасно (нумерація без дірок) → ДПС лягла →
//   чек офлайн → ДПС встала → наступний чек онлайн (офлайн передано) → видача, повернення → закрити (Z) з телефону
//   власника → зміна в історії; чужий касир на зайнятій касі — відмова. Вимкнена каса: зміна й чеки без ДПС, своя
//   нумерація, тестовий чек на ній не повертається.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'

import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DPS_PORT = 8797
const DB_PORT = 55441
const API_PORT = 8098
process.env.FAKE_DPS_PORT = String(DPS_PORT)
await import('./fake-dps.mjs')

const db = await PGlite.create()
const sockets = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await sockets.start()
const server = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env,
    PORT: String(API_PORT),
    DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`,
    KEP_SECRET: 'selftest-only',
    DPS_FS_BASE: `http://localhost:${DPS_PORT}/fs`,
    FISCAL_UNSIGNED_FOR_TEST: '1',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const stop = async (code) => {
  server.kill()
  await sockets.stop().catch(() => {})
  await db.close().catch(() => {})
  process.exit(code)
}

const api = async (token, method, path, body) => {
  const res = await fetch(`http://localhost:${API_PORT}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || res.status), { status: res.status, code: data.code })
  return data
}
const dps = (mode) => fetch(`http://localhost:${DPS_PORT}/__control?mode=${mode}`)
const ok = (t) => console.log(`✓ ${t}`)

try {
  for (let i = 0; i < 50; i++) {
    try {
      await api(null, 'GET', '/api/health')
      break
    } catch {
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  const owner = await api(null, 'POST', '/api/auth/register', { email: 'owner@test.local', lastName: 'Власник', firstName: 'Олег', password: 'Test-12345' })
  const seller = await api(null, 'POST', '/api/auth/register', { email: 'seller@test.local', lastName: 'Продавець', firstName: 'Петро', password: 'Test-12345' })
  const other = await api(null, 'POST', '/api/auth/register', { email: 'other@test.local', lastName: 'Інший', firstName: 'Іван', password: 'Test-12345' })
  // продавець, прив’язаний до власника як до касира зі списку ДПС (той самий ключ, інший cashierId)
  const twin = await api(null, 'POST', '/api/auth/register', { email: 'twin@test.local', lastName: 'Другий', firstName: 'Продавець', password: 'Test-12345' })
  const nokey = await api(null, 'POST', '/api/auth/register', { email: 'nokey@test.local', lastName: 'Безключа', firstName: 'Марія', password: 'Test-12345' })
  // ключ власника (для тестової ДПС підпис не потрібен — лише запис про ключ і РНОКПП)
  await api(owner.token, 'POST', '/api/kep', {
    info: { owner: 'ВЛАСНИК ОЛЕГ ІВАНОВИЧ', taxId: '3012345678', issuer: 'Тест' },
    material: { data: 'data:application/octet-stream;base64,AAAA', password: 'x', certData: null },
  })
  await api(other.token, 'POST', '/api/kep', {
    info: { owner: 'ІНШИЙ ІВАН ПЕТРОВИЧ', taxId: '2223334445', issuer: 'Тест' },
    material: { data: 'data:application/octet-stream;base64,AAAA', password: 'x', certData: null },
  })
  const networkId = 'net-selftest'
  const network = {
    id: networkId,
    name: 'Магазин',
    ownerId: owner.user.id,
    memberIds: [seller.user.id, other.user.id, twin.user.id, nokey.user.id],
    stores: [{ id: 's1', name: 'Магазин' }],
    warehouses: [],
    memberPermissions: {
      [seller.user.id]: { v: 2, network: {}, locations: { s1: { sell: true, refund: true, cashierId: 'owner' } } },
      [other.user.id]: { v: 2, network: {}, locations: { s1: { sell: true, cashierId: 'cashier-2223334445' } } },
      [twin.user.id]: { v: 2, network: {}, locations: { s1: { sell: true, cashierId: 'cashier-3012345678' } } },
      // продавець без касира з ключем КЕП — продає на «Касі без ПРРО», хоч у магазині є каса ДПС
      [nokey.user.id]: { v: 2, network: {}, locations: { s1: { sell: true } } },
    },
    prro: {
      source: 'dps',
      subject: { name: 'ФОП Тест', taxId: '3012345678' },
      cashiers: [
        { id: 'cashier-2223334445', name: 'Інший І. П.', taxId: '2223334445' },
        { id: 'cashier-3012345678', name: 'Власник О. І.', taxId: '3012345678' },
      ],
      units: [
        {
          id: 'go-1',
          storeId: 's1',
          name: 'Магазин',
          address: 'м. Київ',
          tin: '3012345678',
          orgName: 'ФОП Тест',
          registrars: [{ id: 'prro-4000000009', fiscalNumber: '4000000009', localNumber: 1, name: 'Каса 1', mode: 'test' }],
        },
      ],
    },
  }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-net-1', type: 'put', collection: 'networks', id: networkId, data: network }] })
  const base = { networkId, storeId: 's1', registrarId: 'prro-4000000009' }
  // товари для чеків нижче: ціну сервер звіряє з карткою (server/pricing.js)
  const cards = [...Array.from({ length: 10 }, (_, i) => [i, 10 + i]), [20, 33.3], [21, 5], [77, 50], [99, 50]]
  await api(owner.token, 'POST', '/api/sync/push', { ops: cards.map(([i, salePrice]) => ({ opId: `op-card-${i}`, type: 'put', collection: 'products', id: `p${i}`, data: { id: `p${i}`, networkId, name: `Товар ${i}`, unit: 'pcs', salePrice } })) })

  // статус: касир продавця — власник (ключ є)
  const st = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(st.cashier.cashierId, 'owner')
  assert.equal(st.cashier.hasKey, true)
  ok(`продавець продає від імені «${st.cashier.name}» (ключ на сервері є)`)

  await dps('online')
  const opened = await api(seller.token, 'POST', '/api/cash/open', base)
  assert.equal(opened.joined, false)
  const joined = await api(owner.token, 'POST', '/api/cash/open', base)
  assert.equal(joined.joined, true)
  assert.equal(joined.shift.id, opened.shift.id)
  ok(`зміну ${opened.shift.fiscal.openFiscalNumber} відкрив продавець, власник приєднався з іншого «пристрою»`)

  // чужий касир на зайнятій касі — відмова
  await assert.rejects(api(other.token, 'POST', '/api/cash/open', base), (e) => e.code === 'BUSY')
  ok('касир «Інший» на зайнятій касі — відмова (одна каса — одна зміна)')

  // той самий ключ КЕП (власник як касир ДПС) — це та сама зміна: приєднується й бачить її своєю
  const twinSt = await api(twin.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(twinSt.registers[0].shift.mine, true)
  const twinJoin = await api(twin.token, 'POST', '/api/cash/open', base)
  assert.equal(twinJoin.joined, true)
  ok('продавець, прив’язаний до власника як до касира ДПС (той самий ключ), продає в цій самій зміні')

  const receipt = (total, n) => ({
    id: `r-${n}`,
    type: 'sale',
    method: 'cash',
    total,
    payments: { cash: total, card: 0, received: total, change: 0 },
    lines: [{ productId: `p${n}`, name: `Товар ${n}`, sku: `S${n}`, unit: 'pcs', quantity: 1, price: total }],
  })
  const burst = await Promise.all(
    Array.from({ length: 10 }, (_, i) => api(i % 2 ? owner.token : seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(10 + i, i) }))
  )
  const numbers = burst.map((b) => b.receipt.number).sort((a, b) => a - b)
  assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  assert.ok(burst.every((b) => b.receipt.fiscalNumber && !b.receipt.offline))
  assert.equal(burst.find((b) => b.receipt.id === 'r-1').receipt.sellerName, 'Власник О.') // продавець — завжди (тут сам власник ключа)
  assert.equal(burst.find((b) => b.receipt.id === 'r-0').receipt.sellerName, 'Продавець П.') // продавець від імені ФОП
  ok('10 чеків одночасно з двох «пристроїв»: номери 1–10 без дірок, усі з фіскальними номерами ДПС')

  // повтор того самого чека (відповідь загубилась) — той самий чек, не другий
  const again = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(10, 0) })
  assert.equal(again.receipt.number, burst.find((b) => b.receipt.id === 'r-0').receipt.number)
  ok('повтор запиту з тим самим чеком — не дублюється')

  // неправильна арифметика — відмова
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(50, 99), total: 40, payments: { cash: 40, card: 0 } } }), (e) => e.status === 400)
  ok('чек із сумою, що не збігається з позиціями, — відмова')

  // ДПС лягла → офлайн автоматично; встала → наступний чек онлайн
  await dps('down')
  const off = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(33.3, 20) })
  assert.equal(off.receipt.offline, true)
  ok(`ДПС не відповідає — чек офлайн автоматично: ${off.receipt.fiscalNumber}`)
  await dps('online')
  const on = await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(5, 21) })
  assert.equal(on.receipt.offline, false)
  ok('ДПС знову відповідає — офлайн документи передано, наступний чек онлайн')

  // службова видача й повернення
  const out = await api(seller.token, 'POST', '/api/cash/service', { ...base, op: { id: 'svc-1', type: 'out', amount: 20 } })
  assert.ok(out.op.fiscalNumber)
  const sold = burst.find((b) => b.receipt.id === 'r-3').receipt
  const ret = await api(seller.token, 'POST', '/api/cash/receipt', {
    ...base,
    receipt: {
      id: 'ret-1',
      type: 'return',
      method: 'cash',
      total: sold.total,
      payments: { cash: sold.total, card: 0 },
      lines: [{ ...sold.lines[0], lineIndex: 0 }],
      refundOf: { receiptId: sold.id, number: sold.number, fiscalNumber: sold.fiscalNumber },
    },
  })
  assert.ok(ret.receipt.fiscalNumber)
  ok(`службова видача ${out.op.fiscalNumber}, повернення ${ret.receipt.fiscalNumber}`)
  // чек без фіскалізації (галочка «Фіскалізувати чек» знята): власник — так, без ДПС; продавець без правила noFiscal — ні
  const nf = await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(12, 2), id: 'nf-1' }, fiscalize: false })
  assert.ok(nf.receipt.nofiscal && !nf.receipt.fiscalNumber, 'чек без ДПС')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(13, 3), id: 'nf-2' }, fiscalize: false }), (e) => e.code === 'FORBIDDEN')
  // «Каса без ПРРО» — лише в магазині без жодної каси з ДПС
  await assert.rejects(api(owner.token, 'POST', '/api/cash/open', { networkId, storeId: 's1', registrarId: 'local:s1' }), (e) => e.code === 'HAS_REGISTRAR')
  ok('чек без фіскалізації: власник — так (nofiscal, без ДПС), продавець без правила — ні; з ключем «Каса без ПРРО» — ні (лише каса ДПС)')

  // повернути ще раз те саме — відмова (скільки повернуто, рахує сервер по всій мережі)
  await assert.rejects(
    api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { id: 'ret-2', type: 'return', method: 'cash', total: sold.total, payments: { cash: sold.total, card: 0 }, lines: [{ ...sold.lines[0], lineIndex: 0 }], refundOf: { receiptId: sold.id, number: sold.number, fiscalNumber: sold.fiscalNumber } } }),
    (e) => e.code === 'TOO_MANY'
  )
  ok('повернути той самий товар удруге — відмова')
  // знижка без правила — відмова; чек з іншого магазину — лише за точним номером і з правилом «Повернення»
  await assert.rejects(
    api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(50, 77), total: 40, discount: 10, manualDiscount: 10, lines: [{ ...receipt(50, 77).lines[0], discount: 10 }], payments: { cash: 40, card: 0, received: 40, change: 0 } } }),
    (e) => e.status === 403
  )
  ok('знижка без правила «Давати знижку» — відмова')
  const hit = await api(seller.token, 'POST', '/api/cash/find-sale', { ...base, query: sold.fiscalNumber })
  assert.deepEqual(hit.shifts.flatMap((s) => s.receipts.map((r) => r.id)).sort(), ['r-3', 'ret-1'])
  const miss = await api(seller.token, 'POST', '/api/cash/find-sale', { ...base, query: '1' })
  assert.equal(miss.shifts.length, 0)
  await assert.rejects(api(twin.token, 'POST', '/api/cash/find-sale', { ...base, query: sold.fiscalNumber }), (e) => e.code === 'FORBIDDEN')
  ok('чек для повернення — за точним фіскальним номером (разом із поверненнями), без правила — відмова')

  /* ---------- залишки й бонуси рахує сервер ---------- */
  let n = 0
  const push = (token, ...ops) => api(token, 'POST', '/api/sync/push', { ops: ops.map((o) => ({ opId: `op-sb-${(n += 1)}`, ...o })) })
  const put = (collection, data) => ({ type: 'put', collection, id: data.id, data })
  await push(
    owner.token,
    put('networks', { ...network, bonusProgram: { enabled: true, type: 'percent', percent: 10 } }),
    put('products', { id: 'pa', networkId, name: 'Олива', unit: 'pcs', salePrice: 100 }),
    put('customers', { id: 'c1', networkId, phone: '0671112233', firstName: 'Іра', bonus: 20, discount: 5 }),
    { type: 'stock', v: 2, networkId, productId: 'pa', locationId: 's1', delta: 10 }
  )
  const stockNow = async () => (await api(owner.token, 'GET', '/api/sync?since=0')).stock.find((s) => s.productId === 'pa' && s.locationId === 's1').qty
  const customerNow = async (cid) => (await api(owner.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'customers' && r.id === cid)?.data
  const line = (quantity, extra = {}) => ({ productId: 'pa', name: 'Олива', unit: 'pcs', quantity, price: 100, ...extra })
  const sale = (rid, quantity, extra = {}) => ({ id: rid, type: 'sale', method: 'cash', total: quantity * 100, payments: { cash: extra.total ?? quantity * 100, card: 0 }, lines: [line(quantity)], ...extra })
  const pay = (who, receiptDraft) => api(who.token, 'POST', '/api/cash/receipt', { ...base, receipt: receiptDraft })
  const first = await pay(seller, sale('sb-1', 2))
  assert.equal(first.stock.find((s) => s.productId === 'pa').qty, 8)
  assert.equal((await pay(seller, sale('sb-1', 2))).stock[0].qty, 8) // повтор запиту — вдруге не списує
  await push(seller.token, { type: 'stock', networkId, productId: 'pa', locationId: 's1', delta: -2 }, { type: 'stock', v: 2, networkId, productId: 'pa', locationId: 's1', delta: 500 })
  assert.equal(await stockNow(), 8)
  ok('продаж: залишок списав сервер (один раз), рух із пристрою продавця не діє')
  const back = { id: 'sb-r1', type: 'return', method: 'cash', total: 100, payments: { cash: 100, card: 0 }, lines: [{ ...line(1), productId: 'інший', lineIndex: 0 }], refundOf: { receiptId: 'sb-1', number: first.receipt.number, fiscalNumber: first.receipt.fiscalNumber } }
  await assert.rejects(pay(seller, { ...back, lines: [{ ...back.lines[0], price: 150 }], total: 150, payments: { cash: 150, card: 0 } }), (e) => e.status === 400)
  assert.equal((await pay(seller, back)).stock.find((s) => s.productId === 'pa').qty, 9) // товар — з чека продажу, а не з пристрою
  ok('повернення: +1 на залишок товару з чека; інша ціна — відмова')
  const who = { id: 'c1', name: 'Іра', phone: '0671112233' }
  const earned = await pay(seller, sale('sb-2', 1, { customer: who, bonus: { accrued: 999, spent: 0, balance: 5000 } }))
  assert.deepEqual([earned.receipt.bonus.accrued, earned.receipt.bonus.balance, earned.records.find((r) => r.collection === 'customers').data.bonus], [10, 30, 30])
  await push(seller.token, put('customers', { id: 'c1', networkId, phone: '0671112233', firstName: 'Іра', bonus: 9999 }))
  assert.equal((await customerNow('c1')).bonus, 30)
  ok('бонуси: нарахував сервер за програмою мережі; дописати їх собі з пристрою не можна')
  const spend = (rid, spent, quantity = 1) => sale(rid, quantity, { total: quantity * 100 - spent, subtotal: quantity * 100, discount: spent, customer: who, bonus: { accrued: 0, spent } })
  await assert.rejects(pay(seller, spend('sb-3', 20)), (e) => e.status === 403)
  await assert.rejects(pay(owner, spend('sb-4', 50)), (e) => e.code === 'BAD_BONUS')
  await assert.rejects(pay(seller, sale('sb-5', 1, { total: 50, subtotal: 100, discount: 50 })), (e) => e.status === 400)
  await assert.rejects(pay(seller, sale('sb-6', 1, { total: 50, subtotal: 100, discount: 50, manualDiscount: 50, customerDiscount: 50, customer: who, lines: [line(1, { discount: 50 })] })), (e) => e.status === 403)
  const own = await pay(seller, sale('sb-7', 1, { total: 95, subtotal: 100, discount: 5, manualDiscount: 5, customerDiscount: 5, customer: who, lines: [line(1, { discount: 5 })] }))
  assert.equal(own.receipt.bonus.balance, 39.5)
  ok('без правила — ні списати бонуси, ні вигадана знижка; знижка покупця — лише його відсоток')
  // акція (автоматична знижка на період, рішення власника 2026-11-30): продавець без «Давати знижку» — проходить;
  // більша за акцію чи після її кінця — відмова
  const kyivToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date())
  const netNow = (await api(owner.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'networks' && r.id === networkId).data
  const promoNet = (from, to) => put('networks', { ...netNow, promos: [{ id: 'pm1', name: 'Олива −10 %', from, to, productIds: ['pa'], discount: { type: 'percent', value: 10 } }] })
  const promoSale = (rid, d) => sale(rid, 1, { total: 100 - d, subtotal: 100, discount: d, manualDiscount: d, promoDiscount: d, lines: [line(1, { discount: d })] })
  await push(owner.token, promoNet(kyivToday, kyivToday))
  const promoPaid = await pay(seller, promoSale('sp-1', 10))
  assert.equal(promoPaid.receipt.total, 90)
  await assert.rejects(pay(seller, promoSale('sp-2', 15)), (e) => e.status === 403)
  await push(owner.token, promoNet('2020-01-01', '2020-01-31'))
  await assert.rejects(pay(seller, promoSale('sp-3', 10)), (e) => e.status === 403)
  await push(owner.token, put('networks', { ...netNow, promos: [] }))
  ok('акція: знижка за акцією — без правила «Давати знижку»; більша чи після кінця акції — відмова')
  const spentSale = await pay(owner, spend('sb-8', 20))
  assert.deepEqual([spentSale.receipt.bonus.accrued, spentSale.receipt.bonus.balance], [8, 27.5])
  const refund = (total) => ({ id: 'sb-r2', type: 'return', method: 'cash', total, payments: { cash: total, card: 0 }, lines: [{ ...line(1), lineIndex: 0 }], refundOf: { receiptId: 'sb-8', number: spentSale.receipt.number, fiscalNumber: spentSale.receipt.fiscalNumber } })
  await assert.rejects(pay(seller, refund(100)), (e) => e.status === 400)
  const refunded = await pay(seller, { ...refund(80), discount: 20, subtotal: 100 })
  assert.deepEqual([refunded.receipt.bonus.withdrawn, refunded.receipt.bonus.restored, refunded.receipt.bonus.balance], [8, 20, 39.5])
  ok('повернення оплаченого бонусами: грошей — скільки заплатили, бонуси назад порахував сервер')
  await pay(seller, sale('sb-9', 1, { customer: { id: 'c-new', name: 'Новий', phone: '0501112233' } }))
  await push(owner.token, put('customers', { id: 'c-new', networkId, phone: '0501112233', firstName: 'Новий', bonus: 0 }))
  assert.equal((await customerNow('c-new')).bonus, 10)
  ok('картка нового покупця прийшла після чека — бонуси за чек не загубились')

  /* ---------- ціни, знижки й собівартість ---------- */
  const withRules = (locations) => put('networks', { ...network, bonusProgram: { enabled: true, type: 'percent', percent: 10 }, currencies: [{ code: 'TOK', kind: 'custom', name: 'Токен', rateMode: 'manual', manualRate: 40 }], rounding: { priceStep: 10, priceMode: 'up' }, discountPolicy: { enabled: true, maxPercent: 20, notBelowCost: true }, memberPermissions: { ...network.memberPermissions, [seller.user.id]: { v: 2, network: {}, locations: { s1: { ...network.memberPermissions[seller.user.id].locations.s1, ...locations } } } } })
  await push(owner.token, withRules({}), put('products', { id: 'pa', networkId, name: 'Олива', unit: 'pcs', salePrice: 120, purchasePrice: 70 }), put('products', { id: 'pt', networkId, name: 'Токен-товар', unit: 'pcs', salePrice: 3.1, saleCurrency: 'TOK' }))
  await assert.rejects(pay(seller, sale('pr-1', 1)), (e) => e.code === 'PRICE' && /120,00/.test(e.message))
  await assert.rejects(pay(seller, { ...sale('pr-2', 1), lines: [{ ...line(1), productId: 'немає' }] }), (e) => e.code === 'PRODUCT')
  const at = (rid, quantity, extra = {}) => ({ ...sale(rid, quantity), total: quantity * 120, payments: { cash: quantity * 120, card: 0 }, lines: [line(quantity, { price: 120 })], ...extra })
  const paidNow = await pay(seller, at('pr-3', 1, { lines: [line(1, { price: 120, cost: 1 })] }))
  assert.ok(!('cost' in paidNow.receipt.lines[0]) && !JSON.stringify([paidNow.shift, paidNow.records]).includes('"cost"'))
  const ownerShift = (await api(owner.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'shifts').data
  assert.equal(ownerShift.receipts.find((r) => r.id === 'pr-3').lines[0].cost, 70)
  const sellerShift = (await api(seller.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'shifts').data
  assert.ok(sellerShift.receipts.length && !JSON.stringify(sellerShift).includes('"cost"'))
  ok('ціна не з картки й товар не з каталогу — відмова; собівартість ставить сервер, продавцеві її не видно')
  const tok = (price) => ({ ...sale('pr-4', 1), total: price, payments: { cash: price, card: 0 }, lines: [{ productId: 'pt', name: 'Токен-товар', unit: 'pcs', quantity: 1, price }] })
  await assert.rejects(pay(seller, tok(120)), (e) => e.code === 'PRICE')
  await pay(seller, tok(130)) // 3,1 × 40 = 124 → крок 10 вгору
  ok('валютна ціна — за курсом і заокругленням мережі')
  await push(owner.token, withRules({ discount: true, discountLimit: 15 }))
  const less = (rid, d) => at(rid, 1, { total: 120 - d, subtotal: 120, discount: d, manualDiscount: d, lines: [line(1, { price: 120, discount: d })], payments: { cash: 120 - d, card: 0 } })
  await assert.rejects(pay(seller, less('pr-5', 20)), (e) => e.code === 'DISCOUNT_LIMIT')
  await pay(seller, less('pr-6', 18))
  await push(owner.token, withRules({ discount: true }), put('products', { id: 'pa', networkId, name: 'Олива', unit: 'pcs', salePrice: 120, purchasePrice: 110 }))
  await assert.rejects(pay(seller, less('pr-7', 18)), (e) => e.code === 'DISCOUNT_LIMIT')
  await pay(seller, less('pr-8', 10))
  ok('знижка: особистий максимум 15 %, не нижче закупівлі — вирішує сервер')
  // картка: згода перед терміналом, ціну змінили, поки покупець прикладав картку — чек проходить; на інше — ні
  const card = at('pr-9', 1, { payments: { cash: 0, card: 120 }, method: 'card' })
  const { quote } = await api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: card })
  await push(owner.token, put('products', { id: 'pa', networkId, name: 'Олива', unit: 'pcs', salePrice: 150, purchasePrice: 110 }))
  await assert.rejects(pay(seller, card), (e) => e.code === 'PRICE')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, quote, receipt: at('pr-10', 2, { payments: { cash: 0, card: 240 }, method: 'card' }) }), (e) => e.code === 'PRICE')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, quote: quote.replace(/^\d+/, (t) => Number(t) + 1), receipt: card }), (e) => e.code === 'PRICE')
  assert.equal((await api(seller.token, 'POST', '/api/cash/receipt', { ...base, quote, receipt: card })).receipt.total, 120)
  await assert.rejects(api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: card }), (e) => e.code === 'PRICE')
  ok('картка: згода сервера перед терміналом діє лише на той самий чек')

  /* ---------- унікальні номери (src/lib/serial-core.js): продаж екземпляра, вдруге — ні, повернення — знову в залишку ---------- */
  const moto = {
    id: 'pm',
    networkId,
    name: 'Мотоцикл',
    unit: 'pcs',
    salePrice: 1000,
    serial: { fields: ['Номер рами', 'Номер двигуна'] },
    instances: [
      { id: 'u1', values: ['LFB0123', 'EN77801'], locationId: 's1' },
      { id: 'u2', values: ['LFB0124', 'EN77802'], locationId: 's1' },
    ],
  }
  await push(owner.token, put('products', moto), { type: 'stock', v: 2, networkId, productId: 'pm', locationId: 's1', delta: 2 })
  const motoLine = (instanceId) => ({ productId: 'pm', name: 'Мотоцикл', unit: 'pcs', quantity: 1, price: 1000, ...(instanceId ? { instanceId } : {}) })
  const motoSale = (rid, instanceId) => ({ id: rid, type: 'sale', method: 'cash', total: 1000, payments: { cash: 1000, card: 0 }, lines: [motoLine(instanceId)] })
  await assert.rejects(pay(seller, motoSale('sn-0')), (e) => e.code === 'INSTANCE')
  const soldMoto = await pay(seller, motoSale('sn-1', 'u1'))
  assert.deepEqual(soldMoto.receipt.lines[0].serials, [{ name: 'Номер рами', value: 'LFB0123' }, { name: 'Номер двигуна', value: 'EN77801' }])
  const soldItem = soldMoto.records.find((r) => r.collection === 'products' && r.id === 'pm').data.instances.find((x) => x.id === 'u1')
  assert.deepEqual([soldItem.status, soldItem.receiptId, soldItem.soldStoreId], ['sold', 'sn-1', 's1'])
  assert.equal(soldMoto.stock.find((s) => s.productId === 'pm').qty, 1)
  ok('унікальні номери: без екземпляра — відмова; продаж позначив екземпляр проданим (чек, магазин) тим самим записом, залишок 2 → 1')
  await assert.rejects(pay(seller, motoSale('sn-2', 'u1')), (e) => e.code === 'INSTANCE' && /уже продано/.test(e.message))
  await assert.rejects(pay(seller, { ...motoSale('sn-3', 'u2'), total: 2000, payments: { cash: 2000, card: 0 }, lines: [motoLine('u2'), motoLine('u2')] }), (e) => e.code === 'INSTANCE')
  // застарілий запис товару з пристрою (екземпляр ще «у залишку») продажу не скасовує
  await push(owner.token, put('products', moto))
  const motoNow = async () => (await api(owner.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'products' && r.id === 'pm').data
  assert.equal((await motoNow()).instances.find((x) => x.id === 'u1').status, 'sold')
  ok('той самий екземпляр удруге (і двічі в одному чеку) — відмова; застарілий запис товару продажу не скасовує')
  const motoBack = await pay(seller, {
    id: 'sn-r1',
    type: 'return',
    method: 'cash',
    total: 1000,
    payments: { cash: 1000, card: 0 },
    lines: [{ ...soldMoto.receipt.lines[0], instanceId: 'u2', lineIndex: 0 }],
    refundOf: { receiptId: 'sn-1', number: soldMoto.receipt.number, fiscalNumber: soldMoto.receipt.fiscalNumber },
  })
  assert.equal(motoBack.receipt.lines[0].instanceId, 'u1') // екземпляр — з чека продажу, а не з пристрою
  const backItem = (await motoNow()).instances.find((x) => x.id === 'u1')
  assert.deepEqual([backItem.status, backItem.locationId, backItem.receiptId], ['stock', 's1', undefined])
  assert.equal(motoBack.stock.find((s) => s.productId === 'pm').qty, 2)
  await pay(seller, motoSale('sn-4', 'u1'))
  ok('повернення: екземпляр (з чека продажу) знову у залишку магазину, його можна продати знову')

  // закрити з «пристрою» власника (той самий касир) — Z і закриття
  const closed = await api(owner.token, 'POST', '/api/cash/close', base)
  assert.ok(closed.shift.closedAt && closed.shift.fiscal.zFiscalNumber && closed.shift.fiscal.closeFiscalNumber)
  assert.ok(closed.shift.closedByName, 'хто закрив зміну — записано')
  assert.ok(closed.shift.openedByName, 'хто відкрив зміну — записано')
  assert.ok((closed.shift.service ?? []).every((op) => op.byName), 'хто провів службовий чек — записано')
  const after = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(after.registers[0].shift, null)
  const pulled = await api(seller.token, 'GET', '/api/sync?since=0')
  assert.ok(pulled.records.some((r) => r.collection === 'shiftsHistory' && r.id === closed.shift.id))
  ok(`зміну закрито: Z-звіт ${closed.shift.fiscal.zFiscalNumber}; історія дійшла до пристрою продавця синхронізацією`)

  // тепер касу вільно відкриває інший касир (свій ключ)
  const otherShift = await api(other.token, 'POST', '/api/cash/open', base)
  assert.equal(otherShift.shift.cashierName, 'Інший І. П.')
  ok('після закриття касу відкрив інший касир — своїм ключем')

  /* ---------- вимкнена каса: продаж без ДПС ---------- */
  await api(other.token, 'POST', '/api/cash/close', base)
  const offNetwork = { ...network, prro: { ...network.prro, units: network.prro.units.map((u) => ({ ...u, registrars: u.registrars.map((r) => ({ ...r, mode: 'off' })) })) } }
  await push(owner.token, put('networks', offNetwork), put('products', { id: 'p5', networkId, name: 'Товар 5', unit: 'pcs', salePrice: 15 }))
  await dps('down') // ДПС лежить — вимкненій касі байдуже: вона туди не звертається
  const offShift = await api(owner.token, 'POST', '/api/cash/open', base)
  assert.equal(offShift.shift.mode, 'off')
  assert.ok(!offShift.shift.fiscal, 'зміна вимкненої каси — без ДПС')
  assert.equal(offShift.shift.number, 1)
  const offSale = await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(15, 5), id: 'off-1' } })
  assert.equal(offSale.receipt.mode, 'off')
  assert.ok(!offSale.receipt.fiscalNumber && !offSale.receipt.offline)
  assert.equal(offSale.receipt.number, 1)
  ok('вимкнена каса: зміна й чек без ДПС (навіть коли ДПС лежить), нумерація своя — з 1')
  const testSale = burst.find((b) => b.receipt.id === 'r-5').receipt
  await assert.rejects(
    api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { id: 'off-r1', type: 'return', method: 'cash', total: testSale.total, payments: { cash: testSale.total, card: 0 }, lines: [{ ...testSale.lines[0], lineIndex: 0 }], refundOf: { receiptId: testSale.id, number: testSale.number, fiscalNumber: testSale.fiscalNumber } } }),
    (e) => e.code === 'MODE'
  )
  const offBack = await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { id: 'off-r2', type: 'return', method: 'cash', total: 15, payments: { cash: 15, card: 0 }, lines: [{ ...offSale.receipt.lines[0], lineIndex: 0 }], refundOf: { receiptId: 'off-1', number: 1 } } })
  assert.ok(!offBack.receipt.fiscalNumber)
  const offClosed = await api(owner.token, 'POST', '/api/cash/close', base)
  assert.ok(offClosed.shift.closedAt && !offClosed.shift.fiscal)
  await dps('online')
  ok('вимкнена каса: тестовий чек тут не повертається, свій — так; зміна закрилась без Z у ДПС')
  // продавець без ключа КЕП: статус — «Каса без ПРРО», зміна й чек без ДПС
  const nk = await api(nokey.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(nk.cashier?.cashierId, 'local')
  assert.deepEqual(nk.registers.map((r) => r.registrarId), ['local:s1'])
  const nkBase = { networkId, storeId: 's1', registrarId: 'local:s1' }
  await api(nokey.token, 'POST', '/api/cash/open', nkBase)
  const nkSale = await api(nokey.token, 'POST', '/api/cash/receipt', { ...nkBase, receipt: { ...receipt(14, 4), id: 'nk-1' } })
  assert.ok(nkSale.receipt && !nkSale.receipt.fiscalNumber, 'чек без ДПС')
  ok('продавець без ключа КЕП у магазині з касою ДПС — «Каса без ПРРО»: зміна й чек без ДПС')

  console.log('ГОТОВО: каса на сервері — одна зміна з кількох пристроїв, онлайн і офлайн')
  await stop(0)
} catch (error) {
  console.error('✗', error.message, error.code ?? '')
  await stop(1)
}
