// Перевірка КАСИ НА СЕРВЕРІ через HTTP (server/cash.js): локальний сервер EBox + вбудований PostgreSQL (PGlite) +
// тестова ДПС (scripts/fake-dps.mjs, документи без підпису). Без справжніх ключів і ДПС.
//   node scripts/server-cash-selftest.mjs
// Каси магазину (рішення власника 2026-12-02, src/lib/kasy-core.js): від чийого імені продають — касир ДПС каси, зміна — у
// каси, спільна для всіх, хто на ній продає. Власник і продавці — одна зміна на одній касі з кількох «пристроїв»:
//   продавець відкриває → власник і інші приєднуються → 10 чеків одночасно (нумерація без дірок) → ДПС лягла →
//   чек офлайн → ДПС встала → наступний чек онлайн (офлайн передано) → видача, повернення → закрити (Z) з телефону
//   власника → зміна в історії; касира каси змінили — наступна зміна від його імені; той самий касир на двох касах —
//   відмова. Вимкнена каса: зміна й чеки без ДПС, своя нумерація, тестовий чек на ній не повертається. Каса без касира
//   чи без його ключа КЕП — продаж без ДПС.
import { seedMembers } from './selftest-members.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'

import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

import { receiptMoves, returnUnstocked, saleUnstocked } from '../server/stock.js'
import { fitQty, floorQty, qtyError, qtyInput, qtyWithUnit, unitDecimals } from '../src/lib/units.js'
import { exciseKindOf, exciseOf, exciseProblem, stampsByCode, vatByCode } from '../src/lib/excise.js'

// одиниці виміру (src/lib/units; власник 2026-12-12: «если штука только полные числа… если кг то допустимо грамы 122»)
assert.deepEqual(['pcs', 'pack', 'set', 'pair', 'g', 'ml', 'kg', 'l', 'm', 'm2', undefined, 'невідома'].map(unitDecimals), [0, 0, 0, 0, 0, 0, 3, 3, 3, 2, 0, 0])
assert.deepEqual([fitQty(1.5, 'pcs'), fitQty(2.0000000001, 'pcs'), fitQty(3, 'pcs'), fitQty(0.1225, 'kg'), fitQty(1.234, 'm2'), fitQty(1.5)], [2, 2, 3, 0.123, 1.23, 2])
assert.deepEqual([floorQty(0.7505, 'kg'), floorQty(2.5, 'pcs'), floorQty(0.3, 'kg')], [0.75, 2, 0.3])
assert.equal(qtyError(1.5, 'pcs'), 'Штуки — лише цілі числа')
assert.equal(qtyError('1,5', 'pack'), 'Упаковки — лише цілі числа')
assert.equal(qtyError(0.1225, 'kg'), 'Не більше 3 знаків після коми (грами)')
assert.equal(qtyError(1.234, 'm2'), 'Не більше 2 знаків після коми')
assert.deepEqual([qtyError(0.122, 'kg'), qtyError('0,122', 'kg'), qtyError(1.1 + 2.2, 'kg'), qtyError(3, 'pcs'), qtyError(0, 'pcs'), qtyError(122, 'g')], [null, null, null, null, null, null])
// «1,» — кома лишається видимою, щоб наступна цифра округлила (1,5 → 2), а не дала 15
assert.deepEqual([qtyInput('1,5', 'pcs'), qtyInput('1,', 'pcs'), qtyInput('12', 'pcs'), qtyInput('0,1225', 'kg'), qtyInput('1.234', 'm2'), qtyInput('a1b2', 'pcs')], ['2', '1,', '12', '0,122', '1.23', '12'])
assert.deepEqual([qtyWithUnit(3, 'pcs'), qtyWithUnit(0.122, 'kg'), qtyWithUnit(1.5, 'm')], ['3 шт', '0,122 кг', '1,5 м'])
console.log('✓ одиниці виміру: точність, заокруглення, текст помилки, поле вводу (src/lib/units)')

// підакцизне (src/lib/excise; власник 2026-12-12): марки лише за кодом, вид — за кодом чи позначкою, без коду — не продати
assert.deepEqual(['2208601100', '2204210000', '2203000100', '2206003100', '2206003900', '2402200000', '0401101000', ''].map(stampsByCode), [true, true, false, false, true, false, false, false])
assert.equal(exciseOf({ uktzed: '2208601100', exciseStamps: false }).stamps, true) // вимкнути марки для горілки не можна
// перемикача немає (власник 2026-12-13): стара позначка exciseKind не діє — лише код
assert.deepEqual([exciseKindOf({ uktzed: '2402200000' }), exciseKindOf({ uktzed: '2203000100' }), exciseKindOf({ exciseKind: 'alcohol' }), exciseKindOf({})], ['tobacco', 'alcohol', null, null])
assert.deepEqual(
  [exciseProblem({ name: 'Горілка', uktzed: '2208' }), exciseProblem({ name: 'Горілка', uktzed: '2208601100' }), exciseProblem({ name: 'Хліб' })],
  ['«Горілка»: впишіть повний код УКТЗЕД у картці товару — 10 цифр', null, null]
)
// стара позначка «Підакцизний» без коду — не продати, поки код не впишуть; з кодом звичайного товару — продається
assert.deepEqual(
  [exciseProblem({ name: 'Горілка', exciseKind: 'alcohol' }), exciseProblem({ name: 'Горілка', exciseKind: 'alcohol', uktzed: '2208601100' }), exciseProblem({ name: 'Квас', exciseKind: 'alcohol', uktzed: '2202991900' })],
  ['«Горілка»: впишіть код УКТЗЕД у картці товару — без нього не зрозуміло, чи потрібні акциз і марки', null, null]
)
// ставка ПДВ за кодом: алкоголь і тютюн — 20 % (без вибору), зерно — 14 % (без вибору), ліки — 7 % (можна змінити), решта — нічого
assert.deepEqual(
  ['2208601100', '2402200000', '1001990000', '1206009900', '3004900000', '0401101000', '1101001500', ''].map((c) => (vatByCode(c) ? `${vatByCode(c).vat}${vatByCode(c).fixed ? '!' : ''}` : null)),
  ['20!', '20!', '14!', '14!', '7', null, null, null]
)
console.log('✓ підакцизне й ПДВ лише за кодом УКТЗЕД: марки (сидр без спирту й пиво — без), вид, ставка ПДВ; неповний код — не продати (src/lib/excise)')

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
    ...process.env, MAIL_DEV_ECHO: '1',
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

const apiRaw = async (token, method, path, body) => {
  const res = await fetch(`http://localhost:${API_PORT}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || res.status), { status: res.status, code: data.code })
  return data
}
// реєстрація й вхід з нового пристрою чекають код із пошти (server/email-auth.js): у перевірці сервер віддає код сам
// (MAIL_DEV_ECHO=1, лише без ключів пошти й не на Railway) — і ми одразу його вводимо
const api = async (token, method, path, body) => {
  const r = await apiRaw(token, method, path, body)
  return r?.needCode && r.devCode ? apiRaw(null, 'POST', '/api/auth/verify', { ticket: r.ticket, code: r.devCode, device: body?.device }) : r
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
          registrars: [{ id: 'prro-4000000009', fiscalNumber: '4000000009', localNumber: 1, name: 'Каса 1', mode: 'production' }],
        },
      ],
    },
  }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-net-1', type: 'put', collection: 'networks', id: networkId, data: network }] })
  await seedMembers(db, networkId, network)
  const base = { networkId, storeId: 's1', registrarId: 'prro-4000000009' }
  // товари для чеків нижче: ціну сервер звіряє з карткою (server/pricing.js)
  const cards = [...Array.from({ length: 10 }, (_, i) => [i, 10 + i]), [20, 33.3], [21, 5], [30, 20.1], [31, 40], [77, 50], [99, 50]]
  await api(owner.token, 'POST', '/api/sync/push', { ops: cards.map(([i, salePrice]) => ({ opId: `op-card-${i}`, type: 'put', collection: 'products', id: `p${i}`, data: { id: `p${i}`, networkId, name: `Товар ${i}`, unit: i === 30 ? 'kg' : 'pcs', salePrice } })) })
  // і залишок: «Продавати товар, якого немає» в магазині вимкнено — без залишку сервер продаж не проведе (власник 2026-12-12)
  const stockOps = (ids, delta = 1000) => ids.map((id) => ({ opId: `op-stock-${id}-${delta}`, type: 'stock', v: 2, networkId, productId: id, locationId: 's1', delta }))
  await api(owner.token, 'POST', '/api/sync/push', { ops: stockOps(cards.map(([i]) => `p${i}`)) })

  // статус: каса за замовчуванням — ПРРО магазину, касир — колишній «Продає від імені» першого продавця (власник, ключ є)
  const st = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(st.registers.length, 1)
  assert.equal(st.registers[0].cashier.cashierId, 'owner')
  assert.equal(st.registers[0].cashier.fiscal, true)
  assert.equal(st.cashier.hasKey, true)
  ok(`каса «${st.registers[0].name}» продає від імені «${st.registers[0].cashier.name}» (ключ на сервері є)`)

  await dps('online')
  const opened = await api(seller.token, 'POST', '/api/cash/open', base)
  assert.equal(opened.joined, false)
  const joined = await api(owner.token, 'POST', '/api/cash/open', base)
  assert.equal(joined.joined, true)
  assert.equal(joined.shift.id, opened.shift.id)
  ok(`зміну ${opened.shift.fiscal.openFiscalNumber} відкрив продавець, власник приєднався з іншого «пристрою»`)

  // зміна — у каси: будь-хто, хто продає в магазині, працює в ній (від імені касира каси)
  const otherJoin = await api(other.token, 'POST', '/api/cash/open', base)
  assert.equal(otherJoin.joined, true)
  const twinSt = await api(twin.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(twinSt.registers[0].shift.mine, true)
  const twinJoin = await api(twin.token, 'POST', '/api/cash/open', base)
  assert.equal(twinJoin.joined, true)
  ok('інші продавці (зі своїм ключем і без) — у тій самій зміні каси, від імені її касира')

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
  // той самий id, але інша оплата чи сума (новий кошик з id минулого чека; аудит 2026-12-13) — відмова, а не чужий чек за «успіх»
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(10, 0), method: 'card', payments: { cash: 0, card: 10 } } }), (e) => e.status === 409 && e.code === 'SALE_DIFFERS')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(12, 0) }), (e) => e.status === 409 && e.code === 'SALE_DIFFERS')
  ok('той самий id продажу з іншою сумою чи оплатою — відмова SALE_DIFFERS (старий чек за «успіх» не віддаємо)')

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
  // чека без фіскалізації більше немає (власник 2026-12-12: галочку прибрано, для перевірок — тестовий режим): ні власнику, ні продавцю
  await assert.rejects(api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(12, 2), id: 'nf-1' }, fiscalize: false }), (e) => e.code === 'FISCAL_ONLY')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(13, 3), id: 'nf-2' }, fiscalize: false }), (e) => e.code === 'FISCAL_ONLY')
  // каси, якої в магазині немає, — немає
  await assert.rejects(api(owner.token, 'POST', '/api/cash/open', { networkId, storeId: 's1', registrarId: 'local:s1' }), (e) => e.code === 'NO_REGISTRAR')
  ok('чек без фіскалізації — відмова FISCAL_ONLY (і власнику); каси не з цього магазину — ні')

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
  // продавець на касі (src/lib/sellers.js): вибраний без пароля — чек від його імені; хто не продає в цьому магазині — відмова
  const seen = (await api(seller.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'networks' && r.id === networkId).data
  assert.deepEqual([...seen.sellers.s1].sort(), [owner.user.id, seller.user.id, other.user.id, twin.user.id, nokey.user.id].sort())
  assert.deepEqual(Object.keys(seen.memberPermissions), [seller.user.id]) // чужих правил — як і раніше, не видно
  const byTwin = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(5, 21), id: 'sel-1', sellerId: twin.user.id } })
  assert.deepEqual([byTwin.receipt.sellerId, byTwin.receipt.sellerName], [twin.user.id, 'Другий П.'])
  const stranger = await api(null, 'POST', '/api/auth/register', { email: 'stranger@test.local', lastName: 'Чужий', firstName: 'Сергій', password: 'Test-12345' })
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(5, 21), id: 'sel-2', sellerId: stranger.user.id } }), (e) => e.code === 'BAD_SELLER')
  ok('продавець на касі: працівник бачить, хто ще продає тут (без чужих правил); чек від вибраного; чужий — відмова')
  const hit = await api(seller.token, 'POST', '/api/cash/find-sale', { ...base, query: sold.fiscalNumber })
  assert.deepEqual(hit.shifts.flatMap((s) => s.receipts.map((r) => r.id)).sort(), ['r-3', 'ret-1'])
  const miss = await api(seller.token, 'POST', '/api/cash/find-sale', { ...base, query: '1' })
  assert.equal(miss.shifts.length, 0)
  await assert.rejects(api(twin.token, 'POST', '/api/cash/find-sale', { ...base, query: sold.fiscalNumber }), (e) => e.code === 'FORBIDDEN')
  ok('чек для повернення — за точним фіскальним номером (разом із поверненнями), без правила — відмова')

  /* ---------- чеки окремими записами (server/receipts.js, 2026-12-12): продаж пише один чек, pull приносить один чек ---------- */
  {
    const head = (await db.query("SELECT data FROM records WHERE collection = 'shifts' AND id = $1", [base.registrarId])).rows[0].data
    assert.equal(head.receiptsApart, true)
    assert.deepEqual(head.receipts, [])
    const stored = (await db.query("SELECT count(*)::int AS n FROM records WHERE collection = 'receipts' AND data->>'shiftId' = $1", [head.id])).rows[0].n
    assert.ok(stored >= 14, `чеків окремими записами: ${stored}`)
    let cursor = 0
    for (;;) {
      const page = await api(seller.token, 'GET', `/api/sync?since=${cursor}&rx=1`)
      cursor = page.next
      if (!page.more) break
    }
    const seqBefore = Number((await db.query('SELECT max(seq) AS s FROM records')).rows[0].s)
    const rxSold = (await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(15, 5), id: 'rx-1' } })).receipt
    const written = (await db.query('SELECT collection, id FROM records WHERE seq > $1', [seqBefore])).rows
    assert.deepEqual(written.map((r) => `${r.collection}:${r.id}`), ['receipts:rx-1'], 'продаж пише лише чек')
    const fresh = await api(seller.token, 'GET', `/api/sync?since=${cursor}&rx=1`)
    assert.deepEqual(fresh.records.map((r) => `${r.collection}:${r.id}`), ['receipts:rx-1'])
    assert.equal(fresh.records[0].data.shiftId, head.id)
    assert.ok(!('cost' in fresh.records[0].data.lines[0]), 'продавцю — без собівартості')
    // стара вкладка (без rx=1) — та сама продаж приходить зміною з усіма чеками, як раніше
    const oldTab = await api(seller.token, 'GET', `/api/sync?since=${cursor}`)
    assert.deepEqual(oldTab.records.map((r) => `${r.collection}:${r.id}`), [`shifts:${base.registrarId}`])
    assert.equal(oldTab.records[0].data.receipts.length, stored + 1)
    assert.ok(oldTab.records[0].data.receipts.some((r) => r.id === 'rx-1' && !('shiftId' in r)))
    ok(`продаж пише один запис чека (шапка зміни не змінюється); пристрій отримує лише його; стара вкладка — зміну з ${stored + 1} чеками`)

    // стара закрита зміна з чеками всередині (до 2026-12-12): повернення її чека, е-чек, пошук — як і раніше
    const legacyReceipt = {
      id: 'lg-1', number: 1, type: 'sale', method: 'cash', total: 15, mode: head.mode, fiscalNumber: 'LG-777', publicId: 'LegacyPublicId00000001',
      payments: { cash: 15, card: 0 }, lines: [{ productId: 'p5', name: 'Товар 5', sku: 'S5', unit: 'pcs', quantity: 1, price: 15, cost: 7 }], createdAt: '2026-12-10T10:00:00.000Z',
    }
    const legacyShift = { id: 'legacy-sh', number: 1, registrarId: 'prro-old', networkId, storeId: 's1', mode: head.mode, runtime: 'server', openedAt: '2026-12-10T09:00:00.000Z', closedAt: '2026-12-10T20:00:00.000Z', cashierName: 'Старий', receipts: [legacyReceipt], service: [] }
    await db.query("INSERT INTO records (collection, id, scopes, data, seq) VALUES ('shiftsHistory', 'legacy-sh', $1, $2, nextval('change_seq'))", [[`net:${networkId}`], JSON.stringify(legacyShift)])
    const lgFound = await api(seller.token, 'POST', '/api/cash/find-sale', { ...base, query: 'LG-777' })
    assert.deepEqual(lgFound.shifts.map((s) => [s.id, s.receipts.map((r) => r.id).join()]), [['legacy-sh', 'lg-1']])
    const lgPublic = await api(null, 'GET', '/api/public/receipt/LegacyPublicId00000001')
    assert.equal(lgPublic.receipt.fiscalNumber, 'LG-777')
    const lgBack = { id: 'lg-r1', type: 'return', method: 'cash', total: 15, payments: { cash: 15, card: 0 }, lines: [{ ...legacyReceipt.lines[0], lineIndex: 0 }], refundOf: { receiptId: 'lg-1', number: 1, fiscalNumber: 'LG-777' } }
    const lgRet = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: lgBack })
    assert.ok(lgRet.receipt.fiscalNumber && lgRet.receipt.lines[0].cost === undefined)
    await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...lgBack, id: 'lg-r2' } }), (e) => e.code === 'TOO_MANY')
    // повернення нового чека — шукається серед окремих записів; повтор того самого id — той самий чек
    const rxBack = { id: 'rx-r1', type: 'return', method: 'cash', total: 15, payments: { cash: 15, card: 0 }, lines: [{ ...receipt(15, 5).lines[0], lineIndex: 0 }], refundOf: { receiptId: 'rx-1', number: rxSold.number, fiscalNumber: rxSold.fiscalNumber } }
    const rxRet = await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: rxBack })
    assert.equal((await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: rxBack })).receipt.number, rxRet.receipt.number)
    await assert.rejects(api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...rxBack, id: 'rx-r2' } }), (e) => e.code === 'TOO_MANY')
    ok('стара зміна з чеками всередині: пошук за номером, е-чек, повернення (і вдруге — ні); новий чек — повернення й повтор')
  }

  /* ---------- ДПС прийняла, а база не записала (власник 2026-12-12: «Налоговая чек приняла, а наша база не записала исправь») ---------- */
  {
    // «падіння» бази — тригер: запис документа (records) чи відповіді ДПС у чернетку (cash_pending) кидає помилку
    await db.exec(`
      CREATE TABLE IF NOT EXISTS test_fail (what text PRIMARY KEY);
      CREATE OR REPLACE FUNCTION test_fail_records() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM test_fail WHERE what = NEW.collection || ':' || NEW.id) THEN RAISE EXCEPTION 'тест: запис упав'; END IF;
        RETURN NEW;
      END $$;
      CREATE OR REPLACE FUNCTION test_fail_pending() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.result IS NOT NULL AND EXISTS (SELECT 1 FROM test_fail WHERE what = 'answer:' || NEW.id) THEN RAISE EXCEPTION 'тест: сервер упав після ДПС'; END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS test_fail_records ON records;
      CREATE TRIGGER test_fail_records BEFORE INSERT OR UPDATE ON records FOR EACH ROW EXECUTE FUNCTION test_fail_records();
      DROP TRIGGER IF EXISTS test_fail_pending ON cash_pending;
      CREATE TRIGGER test_fail_pending BEFORE UPDATE ON cash_pending FOR EACH ROW EXECUTE FUNCTION test_fail_pending();
    `)
    const fail = (what) => db.query('INSERT INTO test_fail (what) VALUES ($1) ON CONFLICT DO NOTHING', [what])
    const heal = () => db.query('DELETE FROM test_fail')
    const dpsLog = async () => (await (await fetch(`http://localhost:${DPS_PORT}/__state`)).json()).registrars['4000000009'].log
    const dpsChecks = async () => (await dpsLog()).filter((d) => d.kind === 0).length
    const ebox = async (id) => (await db.query("SELECT data FROM records WHERE collection = 'receipts' AND id = $1 AND NOT deleted", [id])).rows[0]?.data ?? null

    // чек іншої мережі з тим самим id (id чеків — на весь EBox) — не перезаписується
    await db.query("INSERT INTO records (collection, id, scopes, data, seq) VALUES ('receipts', 'foreign-1', '{net:other-net}', $1, nextval('change_seq'))", [JSON.stringify({ id: 'foreign-1', networkId: 'other-net', shiftId: 'x', type: 'sale', total: 1 })])
    await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(11, 1), id: 'foreign-1' } }), (e) => e.code === 'DUPLICATE')
    assert.equal((await db.query("SELECT data->>'networkId' AS n FROM records WHERE collection = 'receipts' AND id = 'foreign-1'")).rows[0].n, 'other-net')
    ok('чек з id чека іншої мережі — відмова DUPLICATE, чужий чек на місці')

    // 1) ДПС відповіла, запис чека в базу впав → повтор з тим самим id: той самий фіскальний номер, у ДПС другого чека немає
    let before = await dpsChecks()
    await fail('receipts:crash-1')
    await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(11, 1), id: 'crash-1' } }))
    await heal()
    assert.equal(await dpsChecks(), before + 1, 'у ДПС чек є')
    assert.equal(await ebox('crash-1'), null, 'а в базі — ні')
    const dpsFiscal = (await dpsLog()).at(-1).fiscal
    const retried = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(11, 1), id: 'crash-1' } })
    assert.equal(retried.receipt.fiscalNumber, dpsFiscal)
    assert.equal(await dpsChecks(), before + 1, 'повтор не дав другого чека в ДПС')
    assert.equal((await ebox('crash-1')).fiscalNumber, dpsFiscal)
    assert.equal((await db.query("SELECT count(*)::int AS n FROM cash_pending WHERE id = 'crash-1'")).rows[0].n, 0)
    ok('ДПС прийняла чек, запис у базу впав → повтор: той самий номер ДПС, другого чека в ДПС немає')

    // 2) сервер «упав» одразу після відповіді ДПС (відповідь не встигла в чернетку) → повтор питає ДПС за локальним номером
    before = await dpsChecks()
    await fail('answer:crash-2')
    await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(12, 2), id: 'crash-2' } }))
    await heal()
    const lost = (await db.query("SELECT local_num, result FROM cash_pending WHERE id = 'crash-2'")).rows[0]
    assert.ok(lost && lost.local_num && !lost.result, 'у чернетці — лише локальний номер')
    const asked = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(12, 2), id: 'crash-2' } })
    assert.equal(asked.receipt.fiscalNumber, (await dpsLog()).find((d) => d.localNum === lost.local_num).fiscal)
    assert.equal(await dpsChecks(), before + 1)
    ok('сервер упав одразу після ДПС → повтор знаходить чек у ДПС за локальним номером (DocumentInfoByLocalNum), другого немає')

    // 3) повтору не було (пристрій здався) — наступний чек каси спершу дописує загублений
    await fail('receipts:crash-3')
    await assert.rejects(api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(13, 3), id: 'crash-3' } }))
    await heal()
    await api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(14, 4), id: 'after-3' } })
    assert.ok((await ebox('crash-3'))?.fiscalNumber, 'загублений чек дописано')
    ok('без повтору: наступний чек каси спершу дописує чек, який ДПС прийняла, а база — ні')

    // 4) службове внесення: те саме — повтор без другого документа в ДПС
    const docsBefore = (await dpsLog()).length
    await fail(`shifts:${base.registrarId}`)
    await assert.rejects(api(seller.token, 'POST', '/api/cash/service', { ...base, op: { id: 'svc-crash', type: 'in', amount: 25 } }))
    await heal()
    assert.equal((await dpsLog()).length, docsBefore + 1)
    const svcRetry = await api(seller.token, 'POST', '/api/cash/service', { ...base, op: { id: 'svc-crash', type: 'in', amount: 25 } })
    assert.ok(svcRetry.op.fiscalNumber)
    assert.equal((await dpsLog()).length, docsBefore + 1, 'повтор внесення не дав другого документа')
    ok('службове внесення: ДПС прийняла, запис упав → повтор без другого документа в ДПС')

    // 5) чек упав і не повторювався, а зміну закривають: спершу дописати, тоді Z-звіт — сходиться з ДПС
    await fail('receipts:crash-5')
    await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(16, 6), id: 'crash-5' } }))
    await heal()
  }

  /* ---------- підакцизне (власник 2026-12-12): без коду УКТЗЕД — ні; марки за кодом, не вимикаються; реєстру марок немає ---------- */
  const excised = [
    // горілка: власник колись вимкнув марки (exciseStamps: false) — більше не діє, марка за кодом
    { id: 'pv', name: 'Горілка', salePrice: 259.9, uktzed: '2208601100', exciseStamps: false },
    // лише група коду (4 цифри) — у чек ДПС так не можна
    { id: 'pv0', name: 'Горілка без повного коду', salePrice: 200, uktzed: '2208' },
    { id: 'pt0', name: 'Сигарети без повного коду', salePrice: 90, uktzed: '2402' },
    { id: 'pbeer', name: 'Пиво', salePrice: 45, uktzed: '2203000100' },
    { id: 'pcid', name: 'Сидр', salePrice: 60, uktzed: '2206003100' },
  ]
  await api(owner.token, 'POST', '/api/sync/push', { ops: [...excised.map((p) => ({ opId: `op-ex-${p.id}`, type: 'put', collection: 'products', id: p.id, data: { networkId, unit: 'pcs', ...p } })), ...stockOps(excised.map((p) => p.id))] })
  const exSale = (rid, pid, quantity = 1, extra = {}) => {
    const p = excised.find((x) => x.id === pid)
    const total = Math.round(p.salePrice * quantity * 100) / 100
    return { id: rid, type: 'sale', method: 'cash', total, payments: { cash: total, card: 0, received: total, change: 0 }, lines: [{ productId: pid, name: p.name, unit: 'pcs', quantity, price: p.salePrice, ...extra }] }
  }

  const STAMP = 'AATE508932 0000412167'
  const STAMP2 = 'AATE508932 0000412168'
  const sell = (receiptDraft) => api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: receiptDraft })
  // алкоголь і тютюн без коду, з кодом не тієї позиції — відмова BAD_EXCISE (і чеком, і ще до термінала)
  for (const [rid, pid, text] of [['ex-1', 'pv0', '«Горілка без повного коду»: впишіть повний код УКТЗЕД у картці товару — 10 цифр'], ['ex-2', 'pt0', '«Сигарети без повного коду»: впишіть повний код УКТЗЕД у картці товару — 10 цифр']]) {
    await assert.rejects(sell(exSale(rid, pid)), (e) => e.code === 'BAD_EXCISE' && e.message === text, pid)
  }
  await assert.rejects(api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: exSale('ex-4', 'pv0') }), (e) => e.code === 'BAD_EXCISE')
  ok('алкоголь і тютюн з неповним кодом УКТЗЕД — відмова BAD_EXCISE, і чеком, і перед терміналом')
  // горілка без марки — ні (марку не вимкнути); та сама марка двічі в чеку — ні
  await assert.rejects(sell(exSale('v-0', 'pv', 1, { stamps: [] })), (e) => e.code === 'NO_STAMP')
  await assert.rejects(sell(exSale('v-00', 'pv', 2, { stamps: [STAMP] })), (e) => e.code === 'NO_STAMP')
  await assert.rejects(sell(exSale('v-01', 'pv', 2, { stamps: [STAMP, STAMP] })), (e) => e.code === 'STAMP_TWICE')
  const v1 = await sell(exSale('v-1', 'pv', 1, { stamps: [STAMP] }))
  assert.deepEqual([v1.receipt.lines[0].stamps, v1.receipt.lines[0].uktzed, v1.receipt.lines[0].excise], [[STAMP], '2208601100', 5])
  // реєстру проданих марок немає: та сама марка в новому чеку — проходить; «Продати все одно» від старого пристрою — не в чеку
  const v2 = await sell(exSale('v-2', 'pv', 2, { stamps: [STAMP, STAMP2], stampsAnyway: [STAMP] }))
  assert.deepEqual([v2.receipt.lines[0].stamps, v2.receipt.lines[0].stampsAnyway, v2.receipt.lines[0].stampsRepeat], [[STAMP, STAMP2], undefined, undefined])
  assert.equal((await db.query("SELECT to_regclass('excise_stamps') AS t")).rows[0].t, null)
  await assert.rejects(api(seller.token, 'POST', '/api/cash/stamp', { ...base, stamp: STAMP }), (e) => e.status === 404)
  // пиво й сидр без спирту — без марок (за кодом), акциз 5 %
  const beer = await sell(exSale('beer-1', 'pbeer'))
  const cider = await sell(exSale('cid-1', 'pcid'))
  assert.deepEqual([beer.receipt.lines[0].stamps, beer.receipt.lines[0].excise, cider.receipt.lines[0].stamps, cider.receipt.lines[0].excise], [undefined, 5, undefined, 5])
  ok('марки: горілка — на кожну одиницю (не вимкнути), двічі в чеку — ні; проданих марок EBox не веде (таблиці немає, /api/cash/stamp — 404); пиво й сидр — без марок')
  // повернення двох пляшок по одній (аудит 2026-12-13): друге — з маркою ДРУГОЇ пляшки, а не першої ще раз; перевірка перед
  // терміналом (/api/cash/check з чеком повернення) — ті самі відмови, що й сам чек
  const vBack = (rid, payments = { cash: 259.9, card: 0 }) => ({
    id: rid, type: 'return', method: payments.card > 0 ? 'card' : 'cash', total: 259.9, payments,
    lines: [{ ...v2.receipt.lines[0], quantity: 1, lineIndex: 0 }], refundOf: { receiptId: v2.receipt.id, number: v2.receipt.number, fiscalNumber: v2.receipt.fiscalNumber },
  })
  const checkBack = (draft) => api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: draft })
  assert.deepEqual(await checkBack(vBack('vb-1')), { ok: true })
  await assert.rejects(checkBack(vBack('vb-1', { cash: 0, card: 259.9 })), (e) => e.code === 'REFUND_WAY')
  const vb1 = (await sell(vBack('vb-1'))).receipt
  assert.equal((await checkBack(vBack('vb-1'))).done, true, 'той самий id уже проведено — перевірка каже done (на термінал удруге не йти)')
  const vb2 = (await sell(vBack('vb-2'))).receipt
  assert.deepEqual([vb1.lines[0].stamps, vb2.lines[0].stamps], [[STAMP], [STAMP2]])
  await assert.rejects(checkBack(vBack('vb-3')), (e) => e.code === 'TOO_MANY')
  ok('повернення по одній пляшці: марки — наступних одиниць (не та сама двічі); перевірка повернення перед терміналом: REFUND_WAY / TOO_MANY / done')
  // ПДВ (аудит 2026-12-13): платника ПДВ визначає сервер за ІПН одиниці з ДПС, не пристрій — тут ІПН немає, тож ні прапорця, ні ставки
  const noVat = (await sell({ ...exSale('v-3', 'pv', 1, { stamps: [STAMP], vat: '7' }), vatPayer: true })).receipt
  assert.deepEqual([noVat.vatPayer, noVat.lines[0].vat], [undefined, undefined])
  ok('платник ПДВ — за даними ДПС: прапорець і ставку від пристрою сервер не бере')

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
  await api(owner.token, 'POST', '/api/sync/push', { ops: stockOps(['pa']) }) // далі ще багато продажів оливи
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
  // «Ціна зі знижкою — теж за правилом цін» (власник 2026-12-12, варіант D): 100 − 7 % = 93 → вниз до 10 ₴ = 90; заокруглення 3 ₴ —
  // правило мережі, продавцю без «Давати знижку» можна; вигадане заокруглення чи знижка без нього — відмова
  await push(owner.token, put('networks', { ...netNow, rounding: { on: true, step: 10, mode: 'up', afterDiscount: true }, promos: [{ id: 'pm2', name: 'Олива −7 %', from: kyivToday, to: kyivToday, productIds: ['pa'], discount: { type: 'percent', value: 7 } }] }))
  const roundSale = (rid, d, off) => sale(rid, 1, { total: 100 - d, subtotal: 100, discount: d, manualDiscount: d, promoDiscount: 7, lines: [line(1, { discount: d, ...(off ? { roundOff: off } : {}) })] })
  const rounded = await pay(seller, roundSale('sr-1', 10, 3))
  assert.equal(rounded.receipt.total, 90)
  await assert.rejects(pay(seller, roundSale('sr-2', 12, 5)), (e) => e.code === 'DISCOUNT_LIMIT')
  await assert.rejects(pay(seller, roundSale('sr-3', 10, 0)), (e) => e.status === 403)
  await push(owner.token, put('networks', { ...netNow, promos: [] }))
  ok('ціна зі знижкою за правилом цін: 93 → 90 ₴ без правила «Давати знижку»; вигадане заокруглення — відмова')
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
  await api(owner.token, 'POST', '/api/sync/push', { ops: stockOps(['pt']) })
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

  /* ---------- ціна вручну (рішення власника 2026-12-03): лише з правилом «Змінювати ціну товару в кошику», без жодних знижок ---------- */
  const hand = (rid, price, extra = {}) => ({ ...sale(rid, 1), total: price, payments: { cash: price, card: 0 }, lines: [line(1, { price, priceManual: true, listPrice: 999 })], ...extra })
  await assert.rejects(pay(seller, hand('mp-1', 100)), (e) => e.status === 403 && /Змінювати ціну/.test(e.message))
  await assert.rejects(api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: hand('mp-1', 100, { payments: { cash: 0, card: 100 }, method: 'card' }) }), (e) => e.status === 403)
  await push(owner.token, withRules({ discount: true, priceEdit: true }))
  const byHand = await pay(seller, hand('mp-2', 100))
  assert.deepEqual([byHand.receipt.total, byHand.receipt.lines[0].price, byHand.receipt.lines[0].priceManual, byHand.receipt.lines[0].listPrice], [100, 100, true, 150])
  const handOff = (rid, d, extra = {}) => hand(rid, 100, { total: 100 - d, subtotal: 100, discount: d, manualDiscount: d, lines: [line(1, { price: 100, priceManual: true, discount: d })], payments: { cash: 100 - d, card: 0 }, ...extra })
  await assert.rejects(pay(seller, handOff('mp-3', 10)), (e) => e.code === 'DISCOUNT_LIMIT' && /вручну/.test(e.message))
  await assert.rejects(pay(seller, handOff('mp-4', 5, { customerDiscount: 5, customer: who })), (e) => e.code === 'DISCOUNT_LIMIT')
  await assert.rejects(pay(seller, handOff('mp-5', 10, { promoDiscount: 10 })), (e) => e.code === 'DISCOUNT_LIMIT')
  await assert.rejects(pay(seller, { ...hand('mp-6', 100), lines: [line(1, { price: 100 })] }), (e) => e.code === 'PRICE')
  const usual = await pay(seller, { ...hand('mp-7', 150), lines: [line(1, { price: 150, listPrice: 1 })] })
  assert.ok(!('listPrice' in usual.receipt.lines[0]) && !('priceManual' in usual.receipt.lines[0]))
  // картка: згода на ручну ціну діє лише на неї саму
  const handCard = hand('mp-8', 90, { payments: { cash: 0, card: 90 }, method: 'card' })
  const agreed = await api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: handCard })
  await push(owner.token, withRules({ discount: true }))
  await assert.rejects(pay(seller, handCard), (e) => e.status === 403)
  assert.equal((await api(seller.token, 'POST', '/api/cash/receipt', { ...base, quote: agreed.quote, receipt: handCard })).receipt.total, 90)
  assert.equal((await pay(owner, hand('mp-9', 80))).receipt.lines[0].listPrice, 150)
  ok('ціна вручну: без правила — відмова; з правилом — чек за своєю ціною, у чеку ціна з картки; знижки на таку позицію не проходять')

  /* ---------- унікальних номерів більше немає (рішення власника 2026-12-01): старий товар з екземплярами — звичайний ---------- */
  const moto = { id: 'pm', networkId, name: 'Мотоцикл', unit: 'pcs', salePrice: 1000, serial: { fields: ['Номер рами'] }, instances: [{ id: 'u1', values: ['LFB0123'], locationId: 's1' }] }
  await push(owner.token, put('products', moto), { type: 'stock', v: 2, networkId, productId: 'pm', locationId: 's1', delta: 2 })
  const motoLine = { productId: 'pm', name: 'Мотоцикл', unit: 'pcs', quantity: 1, price: 1000, instanceId: 'u1', serials: [{ name: 'Номер рами', value: 'ПІДРОБКА' }] }
  const soldMoto = await pay(seller, { id: 'sn-1', type: 'sale', method: 'cash', total: 1000, payments: { cash: 1000, card: 0 }, lines: [motoLine] })
  assert.ok(!('instanceId' in soldMoto.receipt.lines[0]) && !('serials' in soldMoto.receipt.lines[0]), 'номери з пристрою не приймаємо')
  assert.equal(soldMoto.stock.find((s) => s.productId === 'pm').qty, 1)
  ok('старий товар з унікальними номерами продається як звичайний; номери з пристрою не приймаємо')

  /* ---------- одиниці виміру (власник 2026-12-12): штуки — лише цілі, кг — до грама (src/lib/units) ---------- */
  await push(owner.token, put('products', { id: 'pq', networkId, name: 'Цвяхи', unit: 'pcs', salePrice: 10 }), put('products', { id: 'pkg', networkId, name: 'Сир', unit: 'kg', salePrice: 200 }), ...stockOps(['pq', 'pkg']))
  const unitSale = (rid, productId, name, unit, quantity, price) => {
    const total = Math.round(quantity * price * 100) / 100
    return { id: rid, type: 'sale', method: 'cash', total, payments: { cash: total, card: 0 }, lines: [{ productId, name, unit, quantity, price }] }
  }
  await assert.rejects(pay(seller, unitSale('un-1', 'pq', 'Цвяхи', 'pcs', 1.5, 10)), (e) => e.status === 400 && e.code === 'BAD_QTY' && /«Цвяхи»: штуки — лише цілі числа/.test(e.message))
  // одиниця — з каталогу, а не з пристрою: «кг» у рядку штучного товару не допомагає
  await assert.rejects(pay(seller, unitSale('un-2', 'pq', 'Цвяхи', 'kg', 1.5, 10)), (e) => e.code === 'BAD_QTY')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: unitSale('un-3', 'pq', 'Цвяхи', 'pcs', 2.5, 10) }), (e) => e.code === 'BAD_QTY')
  await assert.rejects(pay(seller, unitSale('un-4', 'pkg', 'Сир', 'kg', 0.1225, 200)), (e) => e.code === 'BAD_QTY' && /3 знаків після коми/.test(e.message))
  const cheese = await pay(seller, unitSale('un-5', 'pkg', 'Сир', 'kg', 0.122, 200))
  assert.equal(cheese.receipt.lines[0].quantity, 0.122)
  const nails = (await pay(seller, unitSale('un-6', 'pq', 'Цвяхи', 'pcs', 3, 10))).receipt
  assert.equal(nails.lines[0].quantity, 3)
  // повернення штук — теж цілими
  const nailsBack = (q) => ({ id: `un-r-${q}`, type: 'return', method: 'cash', total: q * 10, payments: { cash: q * 10, card: 0 }, lines: [{ productId: 'pq', name: 'Цвяхи', unit: 'pcs', quantity: q, price: 10, lineIndex: 0 }], refundOf: { receiptId: 'un-6', number: nails.number, fiscalNumber: nails.fiscalNumber } })
  await assert.rejects(pay(seller, nailsBack(1.5)), (e) => e.code === 'BAD_QTY')
  assert.equal((await pay(seller, nailsBack(1))).receipt.lines[0].quantity, 1)
  ok('одиниці: 1,5 шт у чеку й у поверненні — відмова «штуки — лише цілі числа» (одиниця з каталогу); 0,122 кг — проходить, 0,1225 кг — ні')

  /* ---------- «Продавати товар, якого немає (залишок 0)» (власник 2026-12-05, SYNC.md «Продаж при нулі»): залишок не йде в мінус ---------- */
  // правила (server/stock.js): списується лише те, що є; решта позиції — unstocked; повернення спершу забирає unstocked
  const parts = saleUnstocked([{ productId: 'x', quantity: 1 }, { productId: 'x', quantity: 2 }, { productId: 'y', quantity: 1, unstocked: 1 }], new Map([['x', 2], ['y', 5]]))
  assert.deepEqual(parts.map((l) => l.unstocked), [undefined, 1, undefined])
  assert.deepEqual(receiptMoves({ type: 'sale', mode: 'production', lines: parts }, 's'), [{ locationId: 's', productId: 'x', delta: -2 }, { locationId: 's', productId: 'y', delta: -1 }])
  // чек тестової каси (і без режиму — теж тестовий) залишку не міняє (власник 2026-12-12)
  assert.deepEqual([receiptMoves({ type: 'sale', mode: 'test', lines: parts }, 's'), receiptMoves({ type: 'sale', lines: parts }, 's')], [[], []])
  assert.equal(saleUnstocked([{ productId: 'x', quantity: 2 }], new Map([['x', -3]]))[0].unstocked, 2)
  const soldX = { lines: [{ productId: 'x', quantity: 3, unstocked: 2 }] }
  assert.equal(returnUnstocked([{ productId: 'x', quantity: 3, lineIndex: 0 }], soldX, new Map([[0, 1]]))[0].unstocked, 1)
  assert.equal(returnUnstocked([{ productId: 'x', quantity: 1, lineIndex: 0, unstocked: 1 }], soldX, new Map([[0, 2]]))[0].unstocked, undefined)
  assert.deepEqual(receiptMoves({ type: 'return', mode: 'production', lines: [{ productId: 'x', quantity: 2, unstocked: 2 }] }, 's'), [])
  ok('продаж при нулі (правила): списується лише наявне, решта — без руху; повернення спершу повертає непораховане')
  await push(
    owner.token,
    put('products', { id: 'pz', networkId, name: 'Новинка', unit: 'pcs', salePrice: 40 }),
    put('products', { id: 'py', networkId, name: 'Без обліку', unit: 'pcs', salePrice: 40 }),
    { type: 'stock', v: 2, networkId, productId: 'pz', locationId: 's1', delta: 2 }
  )
  const zsale = (rid, productId, quantity, extra = {}) => ({ id: rid, type: 'sale', method: 'cash', total: quantity * 40, payments: { cash: quantity * 40, card: 0 }, lines: [{ productId, name: 'Новинка', unit: 'pcs', quantity, price: 40, ...extra }] })
  const zback = (rid, sale, quantity) => ({ id: rid, type: 'return', method: 'cash', total: quantity * 40, payments: { cash: quantity * 40, card: 0 }, lines: [{ ...sale.lines[0], quantity, lineIndex: 0 }], refundOf: { receiptId: sale.id, number: sale.number, fiscalNumber: sale.fiscalNumber } })
  const qtyOf = async (pid) => (await api(owner.token, 'GET', '/api/sync?since=0')).stock.find((x) => x.productId === pid && x.locationId === 's1')?.qty ?? 0
  const netOf = async (token) => (await api(token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'networks' && r.id === networkId).data
  const zeroNet = async (token, on) => {
    const cur = await netOf(owner.token)
    return push(token, put('networks', { ...cur, stores: cur.stores.map((x) => (x.id === 's1' ? { ...x, sellAtZero: on || undefined } : x)) }))
  }
  // типово вимкнено: понад залишок сервер не продає (власник 2026-12-12 — раніше списував у мінус, і два касири продавали останній)
  await assert.rejects(pay(seller, zsale('z-0', 'py', 1)), (e) => e.code === 'NO_STOCK' && e.message === '«Без обліку» — немає в наявності')
  assert.equal(await qtyOf('py'), 0)
  // увімкнути може лише власник
  await zeroNet(seller.token, true).catch(() => {})
  assert.equal((await netOf(owner.token)).stores.find((x) => x.id === 's1').sellAtZero, undefined)
  await zeroNet(owner.token, true)
  assert.equal((await netOf(owner.token)).stores.find((x) => x.id === 's1').sellAtZero, true)
  ok('продаж при нулі: типово вимкнено (понад залишок — відмова NO_STOCK, не мінус); увімкнути може лише власник')
  const z1 = await pay(seller, zsale('z-1', 'pz', 1, { unstocked: 1 }))
  assert.equal(z1.receipt.lines[0].unstocked, undefined, 'unstocked з пристрою не приймаємо')
  assert.equal(await qtyOf('pz'), 1)
  const z2 = await pay(seller, zsale('z-2', 'pz', 3))
  assert.deepEqual([z2.receipt.lines[0].unstocked, await qtyOf('pz')], [2, 0])
  const z3 = await pay(seller, zsale('z-3', 'pz', 1))
  assert.deepEqual([z3.receipt.lines[0].unstocked, await qtyOf('pz')], [1, 0])
  assert.equal((await pay(seller, zsale('z-3', 'pz', 1))).stock.find((x) => x.productId === 'pz').qty, 0) // повтор — залишок як є
  const z4 = await pay(seller, zsale('z-4', 'py', 2))
  assert.deepEqual([z4.receipt.lines[0].unstocked, await qtyOf('py')], [2, 0])
  ok('продаж при нулі: 2 шт → продали 1 (лишилось 1) → 3 (лишилось 0, 2 понад залишок) → ще 1 (0); мінус далі не росте')
  const r1 = await pay(seller, zback('zr-1', z2.receipt, 1))
  assert.deepEqual([r1.receipt.lines[0].unstocked, await qtyOf('pz')], [1, 0])
  const r2 = await pay(seller, zback('zr-2', z2.receipt, 2))
  assert.deepEqual([r2.receipt.lines[0].unstocked, await qtyOf('pz')], [1, 1])
  await zeroNet(owner.token, false)
  const r3 = await pay(seller, zback('zr-3', z3.receipt, 1))
  assert.deepEqual([r3.receipt.lines[0].unstocked, await qtyOf('pz')], [1, 1])
  const z5 = await pay(seller, zsale('z-5', 'pz', 1))
  assert.deepEqual([z5.receipt.lines[0].unstocked, await qtyOf('pz')], [undefined, 0])
  ok('повернення: спершу непораховане (без руху), решта — на залишок; продаж + повне повернення = залишок як був; вимкнули — знову як було')

  /* ---------- власник 2026-12-12: старі чеки без ДПС, повернення тим самим способом, службові без дублів, останній товар ---------- */
  // друга каса в тому самому магазині (свій ПРРО, касир — інший ключ): два касири продають паралельно
  const k1 = { id: 'prro-4000000009', storeId: 's1', name: 'Каса 1', cashierId: 'owner', prroId: 'prro-4000000009' }
  const k2 = { id: 'k-2', storeId: 's1', name: 'Каса 2', cashierId: 'cashier-2223334445', prroId: 'prro-4000000010' }
  const two0 = await netOf(owner.token)
  await push(
    owner.token,
    put('networks', { ...two0, cashRegisters: [k1, k2], prro: { ...two0.prro, units: two0.prro.units.map((u) => ({ ...u, registrars: [...u.registrars.filter((r) => r.id !== 'prro-4000000010'), { id: 'prro-4000000010', fiscalNumber: '4000000010', localNumber: 2, name: 'Каса 2', mode: 'production' }] })) } }),
    put('products', { id: 'pf', networkId, name: 'Фісташки', unit: 'pcs', salePrice: 30 }),
    put('products', { id: 'pk', networkId, name: 'Кава', unit: 'pcs', salePrice: 100 }),
    put('products', { id: 'pl', networkId, name: 'Останній', unit: 'pcs', salePrice: 30 }),
    put('products', { id: 'pw', networkId, name: 'Сир ваговий', unit: 'kg', salePrice: 80 }),
    put('products', { id: 'pb', networkId, name: 'Бонусний', unit: 'pcs', salePrice: 50 }),
    put('customers', { id: 'c-race', networkId, phone: '0679998877', firstName: 'Гонка', bonus: 20 }),
    ...stockOps(['pf', 'pk', 'pb']),
    { type: 'stock', v: 2, networkId, productId: 'pl', locationId: 's1', delta: 1 },
    { type: 'stock', v: 2, networkId, productId: 'pw', locationId: 's1', delta: 0.75 }
  )
  const base2 = { ...base, registrarId: 'k-2' }
  assert.equal((await api(owner.token, 'POST', '/api/cash/open', base2)).shift.cashierName, 'Інший І. П.')
  const at2 = (who, b, receiptDraft) => api(who.token, 'POST', '/api/cash/receipt', { ...b, receipt: receiptDraft })
  const pick = (rid, productId, name, quantity, price, payments, extra = {}) => ({
    id: rid, type: 'sale', method: payments.card > 0 && payments.cash > 0 ? 'mixed' : payments.card > 0 ? 'card' : 'cash',
    total: Math.round(quantity * price * 100) / 100, payments, lines: [{ productId, name, unit: 'pcs', quantity, price }], ...extra,
  })
  const backOf = (rid, sold, total, payments, lines = [{ ...sold.lines[0], quantity: 1, lineIndex: 0 }]) => ({
    id: rid, type: 'return', method: payments.card > 0 && payments.cash > 0 ? 'mixed' : payments.card > 0 ? 'card' : 'cash',
    total, payments, lines, refundOf: { receiptId: sold.id, number: sold.number, fiscalNumber: sold.fiscalNumber ?? null },
  })

  // 1. старий чек без фіскалізації (до 2026-12-12, nofiscal) — повертається без ДПС і в Z-звіт не входить
  const old = (await at2(owner, base, pick('nf-old', 'pf', 'Фісташки', 1, 30, { cash: 30, card: 0 }))).receipt
  // чек зміни нового виду — окремий запис (server/receipts.js)
  await db.query(`UPDATE records SET data = (data - 'fiscalNumber') || '{"nofiscal": true}'::jsonb WHERE collection = 'receipts' AND id = 'nf-old'`)
  const oldBack = await at2(owner, base, backOf('nf-old-r', { ...old, fiscalNumber: null }, 30, { cash: 30, card: 0 }))
  assert.ok(oldBack.receipt.nofiscal && !oldBack.receipt.fiscalNumber, 'старий чек без ДПС повертається без ДПС')
  ok('старий чек без фіскалізації (nofiscal) — повертається без ДПС, як і раніше')

  // 2. повернення — тим самим способом, що й оплата: змішана 80 готівкою + 120 карткою — спершу на картку
  const mixed = (await at2(owner, base, pick('mx-1', 'pk', 'Кава', 2, 100, { cash: 80, card: 120 }))).receipt
  await assert.rejects(at2(owner, base, backOf('mx-r0', mixed, 100, { cash: 100, card: 0 })), (e) => e.code === 'REFUND_WAY' && /на картку 100,00 ₴/.test(e.message))
  await at2(owner, base, backOf('mx-r1', mixed, 100, { cash: 0, card: 100 }))
  await assert.rejects(at2(owner, base, backOf('mx-r2', mixed, 100, { cash: 0, card: 100 })), (e) => e.code === 'REFUND_WAY' && /на картку 20,00 ₴ і готівкою 80,00 ₴/.test(e.message))
  await at2(seller, base, backOf('mx-r3', mixed, 100, { cash: 80, card: 20 }))
  const byCard = (await at2(owner, base, pick('cd-1', 'pk', 'Кава', 1, 100, { cash: 0, card: 100 }))).receipt
  await assert.rejects(at2(seller, base, backOf('cd-r0', byCard, 100, { cash: 100, card: 0 })), (e) => e.code === 'REFUND_WAY')
  await at2(seller, base, backOf('cd-r1', byCard, 100, { cash: 0, card: 100 }))
  const byCash = (await at2(owner, base, pick('cs-1', 'pf', 'Фісташки', 1, 30, { cash: 30, card: 0 }))).receipt
  await assert.rejects(at2(seller, base, backOf('cs-r0', byCash, 30, { cash: 0, card: 30 })), (e) => e.code === 'REFUND_WAY')
  ok('повернення: картка — лише на картку, готівка — лише готівкою, змішана — спершу на картку (як рахує каса, lib/refund-core)')
  // дві «половинки» тієї самої позиції — разом не більше проданого; позиція — лише ціле від 0
  const half = (await at2(owner, base, pick('hl-1', 'pf', 'Фісташки', 1, 30, { cash: 30, card: 0 }))).receipt
  const l0 = { ...half.lines[0], quantity: 1 }
  await assert.rejects(at2(seller, base, backOf('hl-r0', half, 60, { cash: 60, card: 0 }, [{ ...l0, lineIndex: 0 }, { ...l0, lineIndex: 0 }])), (e) => e.code === 'TOO_MANY')
  await assert.rejects(at2(seller, base, backOf('hl-r1', half, 60, { cash: 60, card: 0 }, [{ ...l0, lineIndex: '0' }, { ...l0, lineIndex: 0 }])), (e) => e.code === 'TOO_MANY')
  for (const bad of [0.5, -1, 'abc', null, [0], true]) {
    await assert.rejects(at2(seller, base, backOf('hl-rb', half, 30, { cash: 30, card: 0 }, [{ ...l0, lineIndex: bad }])), (e) => e.status === 400, `lineIndex ${JSON.stringify(bad)}`)
  }
  ok('повернення: рядки тієї самої позиції — разом; позиція не ціле від 0 — відмова')
  // той самий чек повертають одночасно з двох кас — повертається один раз
  const both = (await at2(owner, base, pick('cr-1', 'pf', 'Фісташки', 1, 30, { cash: 30, card: 0 }))).receipt
  const race = await Promise.allSettled([at2(owner, base, backOf('cr-r1', both, 30, { cash: 30, card: 0 })), at2(seller, base2, backOf('cr-r2', both, 30, { cash: 30, card: 0 }))])
  assert.deepEqual(race.map((r) => r.status).sort(), ['fulfilled', 'rejected'], JSON.stringify(race.map((r) => r.reason?.message)))
  assert.equal(race.find((r) => r.status === 'rejected').reason.code, 'TOO_MANY')
  ok('повернення того самого чека одночасно з двох кас — лише одне, друге — TOO_MANY')
  // повернення пішло в ДПС з однієї каси, а запис упав (аудит 2026-12-13) — інша каса того самого товару вдруге не поверне
  {
    const rfSale = (await at2(owner, base, pick('rf-s', 'pk', 'Кава', 1, 100, { cash: 100, card: 0 }))).receipt
    const rfBack = (id) => backOf(id, rfSale, 100, { cash: 100, card: 0 })
    await db.query("INSERT INTO test_fail (what) VALUES ('receipts:rf-r1')")
    await assert.rejects(at2(owner, base, rfBack('rf-r1')))
    await db.query('DELETE FROM test_fail')
    await assert.rejects(at2(seller, base2, rfBack('rf-r2')), (e) => e.code === 'RETURN_PENDING')
    // відмова сама запустила дописування першого повернення — далі воно вже в базі
    for (let i = 0; i < 40 && !(await db.query("SELECT 1 FROM records WHERE collection = 'receipts' AND id = 'rf-r1'")).rows.length; i++) await new Promise((r) => setTimeout(r, 100))
    await assert.rejects(at2(seller, base2, rfBack('rf-r3')), (e) => e.code === 'TOO_MANY')
    const backs = (await db.query("SELECT id, data->>'fiscalNumber' AS fn FROM records WHERE collection = 'receipts' AND data->'refundOf'->>'receiptId' = 'rf-s'")).rows
    assert.deepEqual([backs.map((r) => r.id), Boolean(backs[0].fn)], [['rf-r1'], true])
    ok('повернення прийняла ДПС, а запис упав: інша каса — RETURN_PENDING, перше дописано саме, друге — TOO_MANY')
  }
  // відкладений кошик (власник 2026-12-16): чек — саме за ним; той самий набір у звичайному кошику його не оплачує
  {
    const cart = (id, x = {}) => ({ id, networkId, storeId: 's1', number: 'ВК-1', name: 'Замовлення', phone: '0671234567', lines: [{ productId: 'pk', quantity: 1 }], total: 100, status: 'waiting', paid: null, ...x })
    const pushCart = (data) => api(seller.token, 'POST', '/api/sync/push', { ops: [{ opId: `op-cart-${Math.random()}`, type: 'put', collection: 'savedCarts', id: data.id, data }] })
    const coffee = (id, x) => pick(id, 'pk', 'Кава', 1, 100, { cash: 100, card: 0 }, x)
    assert.equal((await pushCart(cart('vk-a'))).rejected.length, 0)
    const plain = (await at2(seller, base, coffee('vk-plain', { savedCartId: null }))).receipt
    assert.equal(plain.savedCartId, null)
    assert.equal((await pushCart(cart('vk-a', { status: 'issued', receiptId: 'vk-plain' }))).rejected[0]?.code, 'FORBIDDEN')
    assert.equal((await pushCart(cart('vk-a', { paid: { receiptId: 'vk-plain', amount: 100, at: plain.createdAt } }))).rejected[0]?.code, 'FORBIDDEN')
    assert.equal((await pushCart(cart('vk-a', { status: 'issued' }))).rejected[0]?.code, 'FORBIDDEN')
    ok('відкладений кошик: чек звичайного продажу з тим самим товаром його не оплачує; видати без оплати — ні')
    // продали саме його з двох кас одночасно — один чек
    const both = await Promise.allSettled([at2(owner, base, coffee('vk-1', { savedCartId: 'vk-a' })), at2(seller, base2, coffee('vk-2', { savedCartId: 'vk-a' }))])
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
    assert.equal(both.find((r) => r.status === 'rejected').reason.code, 'CART_DONE')
    const own = both.find((r) => r.status === 'fulfilled').value.receipt
    assert.equal(own.savedCartId, 'vk-a')
    assert.equal((await pushCart(cart('vk-b', { status: 'issued', receiptId: own.id }))).rejected[0]?.code, 'FORBIDDEN')
    assert.equal((await pushCart(cart('vk-a', { status: 'issued', receiptId: own.id }))).rejected.length, 0)
    await assert.rejects(at2(owner, base, coffee('vk-3', { savedCartId: 'vk-a' })), (e) => e.code === 'CART_DONE')
    ok('відкладений кошик продають саме його чеком: з двох кас одночасно — один раз, виданий удруге — CART_DONE')
    // ДПС чек за кошиком прийняла, а запис упав: інша каса другого не проводить
    assert.equal((await pushCart(cart('vk-c'))).rejected.length, 0)
    await db.query("INSERT INTO test_fail (what) VALUES ('receipts:vk-c1')")
    await assert.rejects(at2(owner, base, coffee('vk-c1', { savedCartId: 'vk-c' })))
    await db.query('DELETE FROM test_fail')
    await assert.rejects(at2(seller, base2, coffee('vk-c2', { savedCartId: 'vk-c' })), (e) => e.code === 'DPS_PENDING')
    for (let i = 0; i < 40 && !(await db.query("SELECT 1 FROM records WHERE collection = 'receipts' AND id = 'vk-c1'")).rows.length; i++) await new Promise((r) => setTimeout(r, 100))
    await assert.rejects(at2(seller, base2, coffee('vk-c2', { savedCartId: 'vk-c' })), (e) => e.code === 'CART_DONE')
    ok('чек за відкладеним кошиком у ДПС, а запис упав: інша каса — DPS_PENDING, далі CART_DONE')
  }
  // бонуси одного покупця одночасно з двох кас — списуються один раз
  const who2 = { id: 'c-race', name: 'Гонка', phone: '0679998877' }
  const bonusSale = (rid) => ({ ...pick(rid, 'pb', 'Бонусний', 1, 50, { cash: 30, card: 0 }), total: 30, subtotal: 50, discount: 20, customer: who2, bonus: { accrued: 0, spent: 20 } })
  const bonusRace = await Promise.allSettled([at2(owner, base, bonusSale('bn-1')), at2(owner, base2, bonusSale('bn-2'))])
  assert.deepEqual(bonusRace.map((r) => r.status).sort(), ['fulfilled', 'rejected'], JSON.stringify(bonusRace.map((r) => r.reason?.message)))
  assert.equal(bonusRace.find((r) => r.status === 'rejected').reason.code, 'BAD_BONUS')
  assert.equal((await customerNow('c-race')).bonus, 3) // 20 − 20 + 10 % від 30
  ok('бонуси покупця одночасно з двох кас — списано один раз, друга каса — BAD_BONUS')

  // 3. службове внесення: повтор того самого id (відповідь загубилась) — та сама операція, не друга
  const svc = (who, b, id, amount) => api(who.token, 'POST', '/api/cash/service', { ...b, op: { id, type: 'in', amount } })
  const svc1 = await svc(seller, base, 'svc-dup', 30)
  const svc2 = await svc(seller, base, 'svc-dup', 30)
  const svcBurst = await Promise.all([svc(owner, base, 'svc-dup2', 10), svc(seller, base, 'svc-dup2', 10)])
  assert.deepEqual([svc2.op.number, svc2.op.fiscalNumber], [svc1.op.number, svc1.op.fiscalNumber])
  assert.equal(svcBurst[0].op.number, svcBurst[1].op.number)
  const svcShift = (await api(owner.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'shifts' && r.id === base.registrarId).data
  assert.deepEqual([svcShift.service.filter((s) => s.id === 'svc-dup').length, svcShift.service.filter((s) => s.id === 'svc-dup2').length], [1, 1])
  // той самий id з іншої каси того самого магазину — та сама операція (не друга)
  assert.equal((await svc(owner, base2, 'svc-dup', 30)).op.fiscalNumber, svc1.op.fiscalNumber)
  ok('службове внесення: повтор того самого id (і одночасний) — та сама операція, у ДПС і в касі одна')

  // 6. останній товар, два касири на двох касах одночасно — один чек, другому відмова «залишок лише 0», залишок не в мінусі
  const lastOne = await Promise.allSettled([at2(owner, base, pick('ln-1', 'pl', 'Останній', 1, 30, { cash: 30, card: 0 })), at2(seller, base2, pick('ln-2', 'pl', 'Останній', 1, 30, { cash: 30, card: 0 }))])
  assert.deepEqual(lastOne.map((r) => r.status).sort(), ['fulfilled', 'rejected'], JSON.stringify(lastOne.map((r) => r.reason?.message)))
  const refused = lastOne.find((r) => r.status === 'rejected').reason
  assert.deepEqual([refused.code, refused.message], ['NO_STOCK', '«Останній» — немає в наявності'])
  assert.equal(await qtyOf('pl'), 0)
  // ще до термінала (згода /check) — та сама відмова
  await assert.rejects(api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: pick('ln-3', 'pl', 'Останній', 1, 30, { cash: 0, card: 30 }) }), (e) => e.code === 'NO_STOCK')
  // ваговий: 0,75 кг — 1 кг не продаси, 0,75 — так
  const kg = (rid, quantity) => ({ ...pick(rid, 'pw', 'Сир ваговий', quantity, 80, { cash: quantity * 80, card: 0 }), lines: [{ productId: 'pw', name: 'Сир ваговий', unit: 'kg', quantity, price: 80 }] })
  await assert.rejects(at2(seller, base, kg('kg-1', 1)), (e) => e.code === 'NO_STOCK' && e.message === '«Сир ваговий»: залишок лише 0,75 кг')
  await at2(seller, base, kg('kg-2', 0.75))
  assert.equal(await qtyOf('pw'), 0)
  ok('останній товар з двох кас одночасно: один чек, другому — «залишок лише 0» (до ДПС), залишок 0; ваговий 0,75 кг — продається решта')

  // переміщення, яке надіслали й прийняли офлайн, приходить одразу «прийнятим»: поки чек на останній товар іде в ДПС, воно чекає
  const netMv = await netOf(owner.token)
  await push(owner.token, put('networks', { ...netMv, warehouses: [...(netMv.warehouses ?? []), { id: 'w-mv', name: 'Склад' }] }), put('products', { id: 'pmv', networkId, name: 'Мандрівний', unit: 'pcs', salePrice: 30 }), { type: 'stock', v: 2, networkId, productId: 'pmv', locationId: 's1', delta: 1 })
  await dps('slow')
  const selling = at2(seller, base, pick('mv-1', 'pmv', 'Мандрівний', 1, 30, { cash: 30, card: 0 }))
  await new Promise((r) => setTimeout(r, 300))
  const moving = await push(owner.token, put('stockDocs', { id: 'mv-doc', networkId, type: 'transfer', status: 'received', storeId: 's1', fromId: 's1', toId: 'w-mv', number: 'ПМ-1', seq: 1, sentAt: new Date().toISOString(), receivedAt: new Date().toISOString(), lines: [{ productId: 'pmv', name: 'Мандрівний', quantity: 1, received: 1, price: 10 }] }))
  await selling
  await dps('online')
  assert.equal(await qtyOf('pmv'), 0, 'залишок не в мінусі')
  assert.match(moving.rejected[0]?.message ?? '', /«Мандрівний»: залишок лише 0/)
  ok('останній товар: чек іде в ДПС, а прийняте офлайн переміщення чекає й отримує відмову — не мінус')

  /* ---------- передоплата (власник 2026-12-12: «предоплату реши»): марки — лише в остаточному чеку; повернення остаточного ---------- */
  // замовлення: 2 × Кава 100 + Горілка 259,90 (акциз 5 %, марка) = 459,90; передоплата 100 готівкою, остаточний 359,90 карткою
  const ORDER = 459.9
  const STAMP_PP = 'AATE508932 0000412999'
  const orderLines = (stamps) => [
    { productId: 'pk', name: 'Кава', unit: 'pcs', quantity: 2, price: 100 },
    { productId: 'pv', name: 'Горілка', unit: 'pcs', quantity: 1, price: 259.9, ...(stamps ? { stamps } : {}) },
  ]
  const partSale = (rid, kind, payments, stamps) => ({
    id: rid, type: 'sale', method: payments.card > 0 && payments.cash > 0 ? 'mixed' : payments.card > 0 ? 'card' : 'cash',
    total: Math.round((payments.cash + payments.card) * 100) / 100, payments, subtotal: ORDER, lines: orderLines(stamps),
    partPay: { kind, order: ORDER, savedCartId: 'cart-pp' },
  })
  const coffee0 = await qtyOf('pk')
  // передоплата: марку, яку пристрій прислав (відскановану в кошику), сервер не бере — пляшку ще не видано
  const pre = (await at2(owner, base, partSale('pp-1', 'prepay', { cash: 100, card: 0, received: 100, change: 0 }, [STAMP_PP]))).receipt
  assert.equal(pre.lines[1].stamps, undefined, 'у чеку передоплати марок немає')
  assert.equal(pre.lines[1].excise, 5)
  assert.deepEqual([pre.fiscalSum, pre.total, pre.partPay.kind], [ORDER, 100, 'prepay'])
  assert.equal(await qtyOf('pk'), coffee0) // товар не рухається
  // остаточний розрахунок: без марки — ні; з маркою — так, марка в остаточному чеку
  await assert.rejects(at2(owner, base, partSale('pp-2', 'final', { cash: 0, card: 359.9 })), (e) => e.status === 400)
  const fin = (await at2(owner, base, partSale('pp-2', 'final', { cash: 0, card: 359.9 }, [STAMP_PP]))).receipt
  assert.deepEqual([fin.lines[1].stamps, fin.partPay.prepayNum, fin.fiscalSum], [[STAMP_PP], String(pre.fiscalNumber), ORDER])
  assert.equal(await qtyOf('pk'), coffee0 - 2)
  ok('передоплата: у чеку передоплати марок немає, марка — в остаточному; QR-сума (fiscalSum) — уся сума замовлення, як SUM у ДПС')
  // після остаточного передоплату окремо не повертають (гроші вже в поверненні остаточного)
  const all0 = (r) => r.lines.map((l, i) => ({ ...l, lineIndex: i }))
  await assert.rejects(at2(owner, base, backOf('pp-r0', pre, 100, { cash: 100, card: 0 }, all0(pre))), (e) => e.code === 'PART_RETURN')
  // остаточний — як звичайний чек: одна кава (100); більше, ніж коштує товар, — ні; спершу на картку (картка 359,90 з усього замовлення)
  const oneCoffee = [{ ...fin.lines[0], quantity: 1, lineIndex: 0 }]
  await assert.rejects(at2(owner, base, backOf('pp-r1', fin, 150, { cash: 0, card: 150 }, oneCoffee)), (e) => e.status === 400)
  await assert.rejects(at2(owner, base, backOf('pp-r1', fin, 100, { cash: 100, card: 0 }, oneCoffee)), (e) => e.code === 'REFUND_WAY')
  const back1 = (await at2(owner, base, backOf('pp-r1', fin, 100, { cash: 0, card: 100 }, oneCoffee))).receipt
  assert.ok(back1.fiscalNumber && back1.partPay.kind === 'final' && back1.fiscalSum === ORDER)
  assert.equal(await qtyOf('pk'), coffee0 - 1)
  // решта (кава й горілка, 359,90): на картку лишилось 259,90, решта 100 — готівкою (стільки внесли передоплатою)
  const rest = [{ ...fin.lines[0], quantity: 1, lineIndex: 0 }, { ...fin.lines[1], lineIndex: 1 }]
  const back2 = (await at2(owner, base, backOf('pp-r2', fin, 359.9, { cash: 100, card: 259.9 }, rest))).receipt
  assert.deepEqual(back2.lines[1].stamps, [STAMP_PP])
  assert.equal(await qtyOf('pk'), coffee0)
  // повернуто 459,90 — рівно внесене за все замовлення; більше нічого
  await assert.rejects(at2(owner, base, backOf('pp-r3', fin, 100, { cash: 0, card: 100 }, oneCoffee)), (e) => e.code === 'TOO_MANY')
  // замовлення закрито остаточним чеком — і після його повернення другого остаточного немає
  await assert.rejects(at2(owner, base, partSale('pp-4', 'final', { cash: 0, card: 359.9 }, [STAMP_PP])), (e) => e.code === 'PART_DONE')
  ok('повернення остаточного чека: будь-які позиції, гроші — не більше внесеного за все замовлення і тими самими способами; товар — на залишок; передоплату окремо — ні')

  // 7. тестова каса (власник 2026-12-12: «на тестовом режиме просто реальное списание не происходит»): продаж і повернення
  // залишку не міняють; продати більше, ніж є, — і тут ні (тест — як справжній продаж)
  await api(owner.token, 'POST', '/api/cash/close', base2)
  const netT = await netOf(owner.token)
  await push(owner.token, put('networks', { ...netT, prro: { ...netT.prro, units: netT.prro.units.map((u) => ({ ...u, registrars: u.registrars.map((r) => (r.id === 'prro-4000000010' ? { ...r, mode: 'test' } : r)) })) } }))
  assert.equal((await api(owner.token, 'POST', '/api/cash/open', base2)).shift.mode, 'test')
  const pfBefore = await qtyOf('pf')
  const tSale = await at2(owner, base2, pick('t-1', 'pf', 'Фісташки', 2, 30, { cash: 60, card: 0 }))
  assert.deepEqual([tSale.receipt.mode, Boolean(tSale.receipt.fiscalNumber), await qtyOf('pf')], ['test', true, pfBefore])
  await at2(owner, base2, backOf('t-r1', tSale.receipt, 30, { cash: 30, card: 0 }))
  assert.equal(await qtyOf('pf'), pfBefore)
  await assert.rejects(at2(owner, base2, pick('t-2', 'pl', 'Останній', 1, 30, { cash: 30, card: 0 })), (e) => e.code === 'NO_STOCK')
  ok('тестова каса: продаж і повернення залишку не міняють; більше, ніж є, — і тут відмова NO_STOCK')
  // тестова каса не міняє бонусів покупця (аудит 2026-12-13): ні нарахування, ні списання, ні при поверненні; рядки бонусів у чеку є
  const bonusBefore = (await customerNow('c-race')).bonus
  const tBonus = (await at2(owner, base2, pick('t-b1', 'pf', 'Фісташки', 1, 30, { cash: 30, card: 0 }, { customer: who2 }))).receipt
  assert.deepEqual([tBonus.bonus.accrued, tBonus.bonus.balance], [3, bonusBefore])
  const tSpend = (await at2(owner, base2, { ...pick('t-b2', 'pf', 'Фісташки', 1, 30, { cash: 27, card: 0 }), total: 27, subtotal: 30, discount: 3, customer: who2, bonus: { accrued: 0, spent: 3 } })).receipt
  assert.equal(tSpend.bonus.spent, 3)
  await at2(owner, base2, backOf('t-b1r', tBonus, 30, { cash: 30, card: 0 }))
  assert.equal((await customerNow('c-race')).bonus, bonusBefore)
  ok('тестова каса: бонуси покупця не змінюються (нарахування, списання, повернення)')
  // платник ПДВ (ІПН одиниці з ДПС): ставка за кодом УКТЗЕД, коли її визначає закон (горілка 20 %, зерно 14 %), — що б не прислав
  // пристрій і що б не лежало в картці; ліки (7 %, не за законом) — як у картці товару на сервері
  const netV = await netOf(owner.token)
  await push(
    owner.token,
    put('networks', { ...netV, prro: { ...netV.prro, units: netV.prro.units.map((u) => (u.storeId === 's1' ? { ...u, ipn: '301234567890' } : u)) } }),
    put('products', { id: 'pmed', networkId, name: 'Ліки', unit: 'pcs', salePrice: 50, uktzed: '3004900000', vat: '7' }),
    put('products', { id: 'pgr', networkId, name: 'Пшениця', unit: 'pcs', salePrice: 40, uktzed: '1001990000', vat: '20' }),
    ...stockOps(['pmed', 'pgr'])
  )
  const STAMP_V = 'AATE508932 0000412170'
  const vatSale = (await at2(owner, base2, {
    id: 't-vat', type: 'sale', method: 'cash', total: 349.9, payments: { cash: 349.9, card: 0 },
    lines: [
      { productId: 'pv', name: 'Горілка', unit: 'pcs', quantity: 1, price: 259.9, vat: '7', stamps: [STAMP_V] },
      { productId: 'pmed', name: 'Ліки', unit: 'pcs', quantity: 1, price: 50, vat: '20' },
      { productId: 'pgr', name: 'Пшениця', unit: 'pcs', quantity: 1, price: 40, vat: '20' },
    ],
  })).receipt
  assert.deepEqual([vatSale.vatPayer, ...vatSale.lines.map((l) => l.vat)], [true, '20', '7', '14'])
  const vatBack = (await at2(owner, base2, backOf('t-vat-r', vatSale, 40, { cash: 40, card: 0 }, [{ ...vatSale.lines[2], vat: '0', lineIndex: 2 }]))).receipt
  assert.deepEqual([vatBack.vatPayer, vatBack.lines[0].vat], [true, '14'])
  await push(owner.token, put('networks', { ...netV }))
  ok('платник ПДВ — за ІПН одиниці з ДПС; ставка за кодом УКТЗЕД (20 % / 14 %) — сервером, ліки — як у картці; повернення — ставки чека продажу')

  await api(owner.token, 'POST', '/api/cash/close', base2)
  await push(owner.token, put('networks', { ...(await netOf(owner.token)), cashRegisters: [k1] }))

  // закрити з «пристрою» власника (той самий касир) — Z і закриття
  const closed = await api(owner.token, 'POST', '/api/cash/close', base)
  assert.ok(closed.shift.closedAt && closed.shift.fiscal.zFiscalNumber && closed.shift.fiscal.closeFiscalNumber)
  assert.ok(closed.shift.closedByName, 'хто закрив зміну — записано')
  assert.ok(closed.shift.openedByName, 'хто відкрив зміну — записано')
  assert.ok((closed.shift.service ?? []).every((op) => op.byName), 'хто провів службовий чек — записано')
  const after = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(after.registers[0].shift, null)
  // відповідь на чек загубилась, а зміну вже закрили: повтор віддає той самий чек, а не «немає зміни»; чека немає — NO_SHIFT
  const afterClose = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(11, 1), id: 'crash-1' } })
  assert.ok(afterClose.receipt.id === 'crash-1' && afterClose.receipt.fiscalNumber)
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(11, 1), id: 'never-sent' } }), (e) => e.code === 'NO_SHIFT')
  ok('повтор чека після закриття зміни — той самий чек, а не відмова')
  const pulled = await api(seller.token, 'GET', '/api/sync?since=0')
  assert.ok(pulled.records.some((r) => r.collection === 'shiftsHistory' && r.id === closed.shift.id))
  ok(`зміну закрито: Z-звіт ${closed.shift.fiscal.zFiscalNumber}; історія дійшла до пристрою продавця синхронізацією`)
  // зміна нового виду: в історії — шапка з підсумками, чеки лишаються окремими записами; у відповіді — з чеками (друк Z-звіту)
  const closedHead = (await db.query("SELECT data FROM records WHERE collection = 'shiftsHistory' AND id = $1", [closed.shift.id])).rows[0].data
  const closedCount = (await db.query("SELECT count(*)::int AS n FROM records WHERE collection = 'receipts' AND data->>'shiftId' = $1", [closed.shift.id])).rows[0].n
  assert.deepEqual(closedHead.receipts, [])
  assert.equal(closedHead.summary.receipts, closedCount)
  assert.equal(closed.shift.receipts.length, closedCount)
  assert.equal(closedHead.summary.lastNumber, Math.max(...closed.shift.receipts.map((r) => Number(r.number))))
  const closedOld = (await api(seller.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'shiftsHistory' && r.id === closed.shift.id)
  assert.equal(closedOld.data.receipts.length, closedCount) // стара вкладка — зібрана
  // чек, який ДПС прийняла, а база не записала (crash-5 вище), — дописано ДО Z-звіту: чеків у зміні стільки ж, скільки в ДПС
  {
    const dpsNow = (await (await fetch(`http://localhost:${DPS_PORT}/__state`)).json()).registrars['4000000009']
    const log = dpsNow.log
    const openAt = log.findLastIndex((d) => d.kind === 100)
    const zAt = log.findLastIndex((d) => d.kind === 'Z')
    // чеки зміни в ДПС: без відкликаних (102 REVOKELASTONLINEDOC) і сторнованих
    const inDps = log.slice(openAt + 1, zAt).filter((d) => d.kind === 0 && !dpsNow.docs[d.localNum]?.revoked && !dpsNow.docs[d.localNum]?.storned).length
    // у ДПС службове внесення / видача — теж чек (тип 0): у EBox вони в service зміни
    // nf-old — тест сам стер йому номер ДПС (старий чек без фіскалізації), а в ДПС він є
    const inEbox = [...closed.shift.receipts, ...(closed.shift.service ?? [])].filter((r) => (!r.nofiscal && r.fiscalNumber) || r.id === 'nf-old').length
    assert.ok(closed.shift.receipts.some((r) => r.id === 'crash-5' && r.fiscalNumber), 'чек, що впав, — у зміні')
    assert.equal(inEbox, inDps, `чеків і службових у Z-звіті EBox ${inEbox}, у ДПС ${inDps}`)
    assert.equal((await db.query('SELECT count(*)::int AS n FROM cash_pending')).rows[0].n, 0)
    ok(`закриття зміни: спершу дописано чек, який ДПС прийняла, а база — ні; у зміні ${inEbox} чеків — як у ДПС`)
  }
  ok(`закрита зміна: в історії шапка з підсумками (${closedCount} чеків, останній № ${closedHead.summary.lastNumber}), чеки — окремо`)

  // касира каси змінили (налаштування магазину → «Каса») — наступна зміна від його імені, хто б її не відкрив
  const kasa1 = (cashierId) => ({ id: 'prro-4000000009', storeId: 's1', name: 'Каса 1', cashierId, prroId: 'prro-4000000009' })
  await push(owner.token, put('networks', { ...network, cashRegisters: [kasa1('cashier-2223334445')] }))
  // відкриття: ДПС зміну відкрила, а запис зміни впав → повтор записує ту саму зміну (а не «У ДПС вже відкрита зміна»)
  const opens = async () => (await (await fetch(`http://localhost:${DPS_PORT}/__state`)).json()).registrars['4000000009'].log.filter((d) => d.kind === 100).length
  const opensBefore = await opens()
  await db.query('INSERT INTO test_fail (what) VALUES ($1)', [`shifts:${base.registrarId}`])
  await assert.rejects(api(seller.token, 'POST', '/api/cash/open', base))
  await db.query('DELETE FROM test_fail')
  assert.equal(await opens(), opensBefore + 1, 'у ДПС зміну відкрито')
  const otherShift = await api(seller.token, 'POST', '/api/cash/open', base)
  assert.equal(await opens(), opensBefore + 1, 'повтор не відкривав другу')
  assert.ok(otherShift.shift.fiscal?.openFiscalNumber)
  ok('відкриття зміни: ДПС відкрила, запис упав → повтор записує ту саму зміну, без «У ДПС вже відкрита зміна»')
  assert.equal(otherShift.shift.cashierName, 'Інший І. П.')
  // нумерація чеків каси йде далі з підсумків закритої зміни (чеки й службові операції), без перечитування її чеків
  assert.equal(otherShift.shift.receiptBase, Math.max(closedHead.summary.lastNumber, ...(closedHead.service ?? []).map((s) => Number(s.number))))
  ok('касира каси змінили — зміну відкрив продавець, від імені нового касира (його ключем)')
  // відповідь на чек загубилась, а зміну тим часом закрили: повтор з тим самим id — той самий чек з історії, не новий у ДПС
  const r0 = burst.find((b) => b.receipt.id === 'r-0').receipt
  const late = await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(10, 0) })
  assert.equal(late.receipt.fiscalNumber, r0.fiscalNumber)
  assert.ok(!(await api(seller.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'shifts' && r.id === base.registrarId)?.data?.receipts?.some((x) => x.id === 'r-0'))
  ok('повтор чека після закриття зміни — той самий чек з історії, другого в ДПС немає (власник 2026-12-12)')
  // так само службова операція: зміну закрили між спробами — та сама операція з історії, не нова в новій зміні
  const lateSvc = await api(seller.token, 'POST', '/api/cash/service', { ...base, op: { id: 'svc-dup', type: 'in', amount: 30 } })
  assert.equal(lateSvc.op.fiscalNumber, svc1.op.fiscalNumber)
  ok('повтор службового внесення після закриття зміни — та сама операція з історії')
  /* ---------- аудит 2026-12-13: закон про РРО ---------- */
  // готівка — рівно за Положенням № 13: 0,5 кг × 20,10 = 10,05 → 10,10; 10,00 (старий допуск ± 5 коп.) — відмова
  const cash1005 = (rid, cash) => ({ ...receipt(10.05, 30), id: rid, payments: { cash, card: 0, received: cash, change: 0 }, lines: [{ productId: 'p30', name: 'Товар 30', sku: 'S30', unit: 'kg', quantity: 0.5, price: 20.1 }] })
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: cash1005('rc-1', 10) }), (e) => e.status === 400)
  assert.ok((await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: cash1005('rc-2', 10.1) })).receipt.fiscalNumber)
  ok('готівка 10,05 ₴: 10,00 — відмова, 10,10 — чек (заокруглення за Положенням № 13)')
  // чек повернення посилається на чек продажу з сервера: вигаданий фіскальний номер від пристрою в ДПС не йде
  const sold40 = (await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(40, 31), id: 'rl-sale', method: 'card', payments: { cash: 0, card: 40 } } })).receipt
  const back40 = (rid, refundOf) => ({ id: rid, type: 'return', method: 'card', total: 40, payments: { cash: 0, card: 40 }, lines: [{ ...sold40.lines[0], lineIndex: 0 }], refundOf })
  const forged = { receiptId: sold40.id, number: 1, fiscalNumber: 'ЧУЖИЙ-999' }
  // на картку — дозвіл терміналу лише після перевірки чека повернення (server/terminals.js без нього за чеком не повертає)
  const permitted = await api(seller.token, 'POST', '/api/cash/check', { ...base, receipt: back40('rl-back', forged) })
  assert.ok(typeof permitted.permit === 'string' && permitted.permit.split('.').length === 3, 'дозвіл на повернення на картку')
  const backRl = (await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: back40('rl-back', forged) })).receipt
  assert.deepEqual([backRl.refundOf.fiscalNumber, backRl.refundOf.number], [sold40.fiscalNumber, sold40.number])
  ok('повернення: номер і фіскальний номер чека продажу — з сервера (вигаданий від пристрою не йде в ДПС); на картку — дозвіл після перевірки')
  // Z-звіт уже в ДПС, а закриття зміни не пройшло, — далі не продаємо; зміна триває 24 год — теж
  const shiftRow = async (patch) => {
    const data = (await db.query("SELECT data FROM records WHERE collection = 'shifts' AND id = $1", [base.registrarId])).rows[0].data
    await db.query("UPDATE records SET data = $2 WHERE collection = 'shifts' AND id = $1", [base.registrarId, JSON.stringify(patch(data))])
    return data
  }
  const live = await shiftRow((d) => ({ ...d, fiscal: { ...d.fiscal, zRegistered: true } }))
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(10, 1), id: 'rz-1' } }), (e) => e.code === 'SHIFT_CLOSING')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/service', { ...base, op: { id: 'rz-svc', type: 'in', amount: 5 } }), (e) => e.code === 'SHIFT_CLOSING')
  await shiftRow(() => ({ ...live, openedAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString() }))
  await assert.rejects(api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(10, 1), id: 'rz-2' } }), (e) => e.code === 'SHIFT_TOO_LONG')
  await shiftRow(() => live)
  // повтор уже проведеного чека це не зупиняє
  assert.equal((await api(seller.token, 'POST', '/api/cash/receipt', { ...base, receipt: cash1005('rc-2', 10.1) })).receipt.id, 'rc-2')
  ok('після Z-звіту і після 24 год зміни — ні чеків, ні службових (SHIFT_CLOSING / SHIFT_TOO_LONG)')
  // той самий касир ДПС на двох касах — відмова сервера
  const two = await push(owner.token, put('networks', { ...network, cashRegisters: [kasa1('owner'), { id: 'k2', storeId: 's1', name: 'Каса 2', cashierId: 'owner', prroId: null }] }))
  assert.ok(two.rejected.length === 1 && /один касир лише на одній касі/.test(two.rejected[0].message), JSON.stringify(two.rejected))
  ok('той самий касир ДПС на двох касах — сервер не приймає')

  /* ---------- каса без ДПС: ні зміни, ні продажу (власник 2026-12-12) ---------- */
  await api(other.token, 'POST', '/api/cash/close', base)
  // каса без касира ДПС — зміна не відкривається
  await push(owner.token, put('networks', { ...network, cashRegisters: [kasa1(null)] }))
  assert.equal((await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)).registers[0].noDps, 'no-cashier')
  await assert.rejects(api(seller.token, 'POST', '/api/cash/open', base), (e) => e.code === 'NO_DPS' && /касира ДПС/.test(e.message))
  ok('каса без касира ДПС: зміна не відкривається (NO_DPS), каса знає чому')
  const offNetwork = { ...network, prro: { ...network.prro, units: network.prro.units.map((u) => ({ ...u, registrars: u.registrars.map((r) => ({ ...r, mode: 'off' })) })) } }
  await push(owner.token, put('networks', offNetwork), put('products', { id: 'p5', networkId, name: 'Товар 5', unit: 'pcs', salePrice: 15 }))
  await assert.rejects(api(owner.token, 'POST', '/api/cash/open', base), (e) => e.code === 'NO_DPS' && /вимкнено/.test(e.message))
  await assert.rejects(api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: { ...receipt(15, 5), id: 'off-1' } }), (e) => e.code === 'NO_SHIFT' || e.code === 'NO_DPS' || e.status === 409)
  ok('вимкнений ПРРО: ні зміни, ні чека')
  // продавець без свого ключа КЕП: продає від імені касира каси (тут — сама організація, ключ власника)
  const nk = await api(nokey.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(nk.cashier?.hasKey, true)
  assert.equal(nk.registers[0].cashier.cashierId, 'owner')
  ok('продавець без свого ключа КЕП — від імені касира каси')
  // касир ДПС каси, чийого ключа немає в EBox, — зміна не відкривається, каса пише, чий ключ завантажити
  const noKeyNet = { ...network, prro: { ...network.prro, cashiers: [...network.prro.cashiers, { id: 'cashier-5556667778', name: 'Без Ключа', taxId: '5556667778' }] }, cashRegisters: [kasa1('cashier-5556667778')] }
  await push(owner.token, put('networks', noKeyNet))
  const km = await api(nokey.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(km.registers[0].cashier.keyMissing, true)
  assert.equal(km.registers[0].noDps, 'no-key')
  await assert.rejects(api(nokey.token, 'POST', '/api/cash/open', base), (e) => e.code === 'NO_DPS' && /ключа КЕП/.test(e.message))
  ok('у касира каси немає ключа КЕП в EBox — зміна не відкривається, видно чому')

  // свій ключ касира (власник 2026-12-10): працівник завантажив свій ключ, власник вибрав «від свого ключа» — зміна від його імені
  const withAccess = (access) => ({ ...network, cashRegisters: [kasa1('owner')], prro: { ...network.prro, units: network.prro.units.map((u) => ({ ...u, registrars: u.registrars.map((r) => ({ ...r, ...(access ? { access } : {}) })) })) } })
  await push(owner.token, put('networks', { ...withAccess({ 'cashier-2223334445': true }), ownKeySigners: [other.user.id, 'stranger'] }))
  const ownSt = await api(other.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(ownSt.registers[0].cashier.cashierId, 'cashier-2223334445')
  assert.equal(ownSt.registers[0].cashier.fiscal, true)
  const ownShift = await api(other.token, 'POST', '/api/cash/open', base)
  assert.equal(ownShift.shift.cashierId, 'cashier-2223334445')
  assert.equal(ownShift.shift.signerId, `${other.user.id}|2223334445`)
  const ownSale = await api(other.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(12, 2) })
  assert.ok(ownSale.receipt.fiscalNumber)
  await api(other.token, 'POST', '/api/cash/close', base)
  const others = await api(nokey.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(others.registers[0].cashier.cashierId, 'owner')
  ok('свій ключ касира: зміна й чек від його імені; інші — від касира каси')
  // ДПС сказала, що на ПРРО каси цього касира немає (чи ще не перевіряла) — касир каси
  await push(owner.token, put('networks', { ...withAccess({ 'cashier-2223334445': false }), ownKeySigners: [other.user.id] }))
  assert.equal((await api(other.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)).registers[0].cashier.cashierId, 'owner')
  await push(owner.token, put('networks', { ...withAccess(null), ownKeySigners: [other.user.id] }))
  assert.equal((await api(other.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)).registers[0].cashier.cashierId, 'owner')
  // власник не вибрав «від свого ключа» — касир каси
  await push(owner.token, put('networks', { ...withAccess({ 'cashier-2223334445': true }), ownKeySigners: [] }))
  assert.equal((await api(other.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)).registers[0].cashier.cashierId, 'owner')
  ok('касира немає на ПРРО каси, ДПС ще не перевіряла чи власник не вибрав — від касира каси')

  /* ---------- зміна закривається сама; ключ зникає — спершу Z (власник 2026-12-12) ---------- */
  await push(owner.token, put('networks', { ...network, cashRegisters: [kasa1('cashier-2223334445')] }))
  const oldShift = (await api(seller.token, 'POST', '/api/cash/open', base)).shift
  assert.equal(oldShift.signerId, `${other.user.id}|2223334445`)
  // зміна «відкрита вчора» (24 год тому) — сервер не встиг закрити: відкриття спершу закриває її з Z-звітом
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  await db.query("UPDATE records SET data = jsonb_set(data, '{openedAt}', to_jsonb($1::text)) WHERE collection = 'shifts' AND id = $2", [yesterday, base.registrarId])
  const fresh = (await api(seller.token, 'POST', '/api/cash/open', base)).shift
  assert.notEqual(fresh.id, oldShift.id)
  const hist = (await api(seller.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'shiftsHistory' && r.id === oldShift.id)?.data
  assert.ok(hist?.autoClosed && hist.fiscal?.zFiscalNumber, 'стару зміну закрито з Z-звітом')
  ok('зміні понад 23 год — відкриття нової спершу закриває стару з Z-звітом (автоматично)')
  // звільнили людину, чий ключ підписує відкриту зміну, — сервер спершу закрив зміну (Z), а тоді прибрав ключ
  await api(owner.token, 'POST', '/api/members/status', { networkId, userId: other.user.id, status: 'fired' })
  assert.equal((await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)).registers[0].shift, null)
  const firedHist = (await api(seller.token, 'GET', '/api/sync?since=0')).records.find((r) => r.collection === 'shiftsHistory' && r.id === fresh.id)?.data
  assert.ok(firedHist?.fiscal?.zFiscalNumber && firedHist.closedByName === 'EBox (автоматично)', JSON.stringify(firedHist?.fiscal))
  ok('звільнення касира з відкритою зміною: сервер спершу закрив зміну з Z-звітом — каса не стала')

  console.log('ГОТОВО: каса на сервері — одна зміна з кількох пристроїв, онлайн і офлайн')
  await stop(0)
} catch (error) {
  console.error('✗', error.message, error.code ?? '', process.env.DEBUG_STACK ? error.stack : '')
  await stop(1)
}
