/**
 * Захист на сервері (server/access.js) на ЦЬОМУ комп’ютері: PGlite у пам’яті, свій server.js, через HTTP — як із чужої програми,
 * в обхід інтерфейсу. Railway і справжня база не зачіпаються. Запуск: node scripts/access-selftest-local.mjs
 * Перевіряє: що отримує й що може записати учасник з правилами лише в одній точці; що законні дії проходять (продаж, прихід,
 * переміщення з обох боків, покупець, назва точки, нова точка); застарілий і неповний запис нічого не стирає.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { seedMembers } from './selftest-members.mjs'

const DB_PORT = 55461
const PORT = 8221
const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()

let failed = 0
let total = 0
const check = (name, ok, extra) => {
  total += 1
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`)
}
const base = `http://localhost:${PORT}`
const apiRaw = async (path, token, body) => {
  const res = await fetch(base + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return res.json().catch(() => null)
}
// реєстрація й вхід з нового пристрою чекають код із пошти (server/email-auth.js): у перевірці сервер віддає код сам
// (MAIL_DEV_ECHO=1, лише без ключів пошти й не на Railway) — і ми одразу його вводимо
const api = async (path, token, body) => {
  const r = await apiRaw(path, token, body)
  return r?.needCode && r.devCode ? apiRaw('/api/auth/verify', null, { ticket: r.ticket, code: r.devCode, device: body?.device }) : r
}
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres` },
  stdio: ['ignore', 'ignore', 'pipe'],
})
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))

try {
  for (let i = 0; i < 80; i++) {
    if ((await fetch(`${base}/api/health`).catch(() => null))?.ok) break
    await new Promise((r) => setTimeout(r, 250))
  }
  const person = async (lastName) => api('/api/auth/register', null, { lastName, firstName: 'Тест', email: `${randomUUID()}@t.test`, password: randomUUID() })
  const owner = await person('Власник')
  const seller = await person('Продавець') // лише «Центр»: продаж
  const keeper = await person('Комірник') // лише «Склад»: облік
  const admin = await person('Керівник') // правила мережі
  let guest = await person('Гість') // у мережі, але без правил
  const id = (p) => p.user.id

  const push = async (p, ...ops) => api('/api/sync/push', p.token, { ops: ops.map((o) => ({ opId: randomUUID(), ...o })) })
  const put = (collection, data) => ({ type: 'put', collection, id: data.id, data })
  const pull = async (p, since = 0) => api(`/api/sync?since=${since}`, p.token)
  const find = (res, collection, recordId) => res.records.find((r) => r.collection === collection && r.id === recordId)?.data ?? null
  const fails = (r) => r.applied.length === 0 && r.rejected.length > 0 && r.rejected.every((x) => x.code === 'FORBIDDEN')
  const passes = (r) => r.rejected.length === 0 && r.applied.length > 0

  const SELL = { productsView: true, sell: true, refund: true, customersView: true, customersCreate: true, reportsOwn: true, transferRequest: true, transferReceive: true, stockView: true }
  const KEEP = { productsView: true, purchasePrice: true, productsAdd: true, productsEdit: true, stockView: true, receipt: true, writeoff: true, inventory: true, stockPost: true, transferSend: true }
  const permissions = () => ({
    [id(seller)]: { v: 2, network: {}, locations: { s1: { ...SELL } } },
    [id(keeper)]: { v: 2, network: {}, locations: { w1: { ...KEEP } } },
    [id(admin)]: { v: 2, network: { members: true, currencies: true, createStores: true, cash: true }, locations: { s2: { editLocation: true, deleteLocation: true, productsView: true, discount: true, discountLimit: 10 } } },
    [id(guest)]: { v: 2, network: {}, locations: {} },
  })
  const network = {
    id: 'n1',
    ownerId: id(owner),
    memberIds: [seller, keeper, admin, guest].map(id),
    memberPermissions: permissions(),
    staffAccess: { [id(seller)]: { hours: 'any' }, [id(keeper)]: { hours: 'any' } },
    name: 'Мережа',
    named: true,
    archive: [{ kind: 'stores', item: { id: 's9', name: 'Старий' }, links: [], unitIds: [], archivedAt: '2026-01-01' }],
    currencies: [],
    stores: [{ id: 's1', name: 'Центр', address: 'а1' }, { id: 's2', name: 'Захід', address: 'а2' }],
    warehouses: [{ id: 'w1', name: 'Склад', address: 'а3' }],
    links: [{ storeId: 's1', warehouseId: 'w1' }],
  }
  const product = { id: 'p1', networkId: 'n1', name: 'Олива', unit: 'pcs', purchasePrice: 400, purchaseCurrency: 'UAH', salePrice: 650, groupId: '', minStock: { s1: 2, w1: 5 }, photos: [] }
  const line = { productId: 'p1', name: 'Олива', unit: 'pcs', quantity: 3, price: 400, currency: 'UAH' }
  const now = '2026-11-25T10:00:00.000Z'
  const doc = (x) => ({ networkId: 'n1', seq: null, number: null, createdAt: now, updatedAt: now, lines: [line], ...x })
  const shift = (x) => ({ networkId: 'n1', mode: 'test', runtime: 'server', openedAt: now, receipts: [], service: [], ...x })

  check('власник записав усе', passes(await push(
    owner,
    put('networks', network),
    put('products', product),
    { type: 'stock', v: 2, networkId: 'n1', productId: 'p1', locationId: 's1', delta: 4 },
    { type: 'stock', v: 2, networkId: 'n1', productId: 'p1', locationId: 's2', delta: 7 },
    { type: 'stock', v: 2, networkId: 'n1', productId: 'p1', locationId: 'w1', delta: 100 },
    put('stockDocs', doc({ id: 'd1', storeId: 's1', type: 'receipt', status: 'posted', number: 'ПН-1', seq: 1 })),
    put('stockDocs', doc({ id: 'd2', storeId: 's2', type: 'receipt', status: 'posted', number: 'ПН-1', seq: 1 })),
    put('stockDocs', doc({ id: 't1', storeId: 'w1', type: 'transfer', status: 'draft', fromId: 'w1', toId: 's1', fromName: 'Склад', toName: 'Центр' })),
    put('stockDocs', doc({ id: 't2', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's1', fromName: 'Склад', toName: 'Центр', number: 'ПМ-1', seq: 1 })),
    put('stockDocs', doc({ id: 't3', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's2', fromName: 'Склад', toName: 'Захід', number: 'ПМ-2', seq: 2 })),
    put('customers', { id: 'c1', networkId: 'n1', phone: '0671234567', firstName: 'Іра', bonus: 10, discount: 5 }),
    put('suppliers', { id: 'sup1', networkId: 'n1', name: 'Постач' })
  )))
  check('нова мережа з пристрою — без людей і прав (людей додає лише запрошення)', (await pull(owner)).records.find((r) => r.collection === 'networks' && r.id === 'n1')?.data.memberIds.length === 0)
  await seedMembers(db, 'n1', network)
  check('зміну каси з пристрою не приймаємо навіть від власника', fails(await push(owner, put('shifts', shift({ id: 'shX', registrarId: 'r1', storeId: 's1' })))))
  // зміни каси пише сервер — кладемо прямо в базу
  const shifts = [
    ['shifts', 'r1', shift({ id: 'sh1', registrarId: 'r1', storeId: 's1', openedBy: id(seller), receipts: [{ id: 'a1', type: 'sale', total: 100, sellerId: id(seller), lines: [{ quantity: 1 }] }] })],
    ['shifts', 'r2', shift({ id: 'sh2', registrarId: 'r2', storeId: 's2', openedBy: id(owner), receipts: [{ id: 'b1', type: 'sale', total: 999, lines: [{ quantity: 1 }] }] })],
    ['shiftsHistory', 'sh3', shift({ id: 'sh3', registrarId: 'r2', storeId: 's2', openedBy: id(owner), closedAt: now, receipts: [{ id: 'b2', type: 'sale', total: 500, lines: [{ quantity: 1 }] }, { id: 'b3', type: 'return', total: 40, refundOf: { receiptId: 'a0', storeId: 's1' }, lines: [{ lineIndex: 0, quantity: 1 }] }] })],
  ]
  for (const [i, [collection, recordId, data]] of shifts.entries()) {
    await db.query("INSERT INTO records (collection, id, scopes, data, seq) VALUES ($1, $2, '{net:n1}', $3, nextval('change_seq') + $4)", [collection, recordId, JSON.stringify(data), i * 0])
  }

  /* ---------- що видно ---------- */
  const mine = await pull(seller)
  const net = find(mine, 'networks', 'n1')
  check('продавець: мережа без архіву й чужих правил', net && !net.archive && Object.keys(net.memberPermissions).join() === id(seller) && Object.keys(net.staffAccess).join() === id(seller), net)
  check('продавець: назви точок лишаються (для переміщень)', net.stores.length === 2 && net.warehouses.length === 1)
  check('продавець: товар без ціни закупівлі, з ціною продажу', find(mine, 'products', 'p1')?.salePrice === 650 && !('purchasePrice' in find(mine, 'products', 'p1')), find(mine, 'products', 'p1'))
  check('продавець: залишок лише свого магазину', mine.stock.length === 1 && mine.stock[0].locationId === 's1' && mine.stock[0].qty === 7, mine.stock)
  check('продавець: документи лише свого магазину, чужої чернетки немає', ['d1', 't2'].every((x) => find(mine, 'stockDocs', x)) && !['d2', 't1', 't3'].some((x) => find(mine, 'stockDocs', x)))
  check('продавець: у документах немає цін закупівлі', find(mine, 'stockDocs', 'd1').lines[0].price === null)
  check('продавець: зміна свого магазину — цілком, чужого — не видно', find(mine, 'shifts', 'r1')?.receipts.length === 1 && !find(mine, 'shifts', 'r2'))
  const foreign = find(mine, 'shiftsHistory', 'sh3')
  check('продавець: з чужої зміни — лише повернення за чеком свого магазину', foreign?.receipts.length === 1 && foreign.receipts[0].id === 'b3' && foreign.partial === true && !foreign.fiscal, foreign)
  check('продавець: покупців бачить', find(mine, 'customers', 'c1'))
  const store = await pull(keeper)
  check('комірник: ціна закупівлі, залишок складу, переміщення зі складу — так', find(store, 'products', 'p1')?.purchasePrice === 400 && store.stock.length === 1 && store.stock[0].locationId === 'w1' && ['t1', 't2', 't3'].every((x) => find(store, 'stockDocs', x)))
  check('комірник: чеків, змін і покупців — ні', !store.records.some((r) => ['shifts', 'shiftsHistory', 'customers'].includes(r.collection)))
  const none = await pull(guest)
  check('гість без правил: лише мережа, без товарів, залишків, чеків', none.records.every((r) => r.collection === 'networks') && none.stock.length === 0, none.records.map((r) => r.collection))
  const all = await pull(owner)
  check('власник бачить усе, без позначок', find(all, 'networks', 'n1').archive && all.stock.length === 3 && find(all, 'shifts', 'r2') && find(all, 'shiftsHistory', 'sh3').receipts.length === 2 && !all.records.some((r) => r.data?.partial))

  /* ---------- чеки окремими записами (server/receipts.js, 2026-12-12): видно так само, як їхню зміну ---------- */
  const place = (shiftId, registrarId, storeId) => ({ shiftId, registrarId, storeId, networkId: 'n1' })
  const apartRows = [
    ['shiftsHistory', 'sh5', shift({ id: 'sh5', registrarId: 'r2', storeId: 's2', openedBy: id(owner), closedAt: now, receiptsApart: true, workers: [id(owner)] })],
    ['shiftsHistory', 'sh6', shift({ id: 'sh6', registrarId: 'r3', storeId: 's1', openedBy: id(owner), closedAt: now, receiptsApart: true, workers: [id(owner)] })],
    ['receipts', 'c1s', { id: 'c1s', number: 1, type: 'sale', total: 300, lines: [{ quantity: 1, cost: 200 }], ...place('sh5', 'r2', 's2') }],
    ['receipts', 'c1r', { id: 'c1r', number: 2, type: 'return', total: 40, refundOf: { receiptId: 'a1', storeId: 's1' }, lines: [{ lineIndex: 0, quantity: 1 }], ...place('sh5', 'r2', 's2') }],
    ['receipts', 'c2s', { id: 'c2s', number: 1, type: 'sale', total: 70, lines: [{ quantity: 1, cost: 50 }], ...place('sh6', 'r3', 's1') }],
  ]
  for (const [collection, recordId, data] of apartRows) {
    await db.query("INSERT INTO records (collection, id, scopes, data, seq) VALUES ($1, $2, '{net:n1}', $3, nextval('change_seq'))", [collection, recordId, JSON.stringify(data)])
  }
  const rx = (p) => api('/api/sync?since=0&rx=1', p.token)
  const mineRx = await rx(seller)
  check('продавець (rx): чек своєї зміни — окремим записом, без собівартості; шапка зміни — без чеків', find(mineRx, 'receipts', 'c2s') && !('cost' in find(mineRx, 'receipts', 'c2s').lines[0]) && find(mineRx, 'shiftsHistory', 'sh6')?.receipts.length === 0, mineRx.records.filter((r) => r.collection === 'receipts'))
  const foreignRx = find(mineRx, 'shiftsHistory', 'sh5')
  check('продавець (rx): чеків чужої зміни немає — лише повернення за чеком свого магазину, шапкою зміни', !find(mineRx, 'receipts', 'c1s') && !find(mineRx, 'receipts', 'c1r') && foreignRx?.partial === true && foreignRx.receipts.map((r) => r.id).join() === 'c1r', foreignRx)
  const allRx = await rx(owner)
  check('власник (rx): усі чеки окремими записами, із собівартістю', ['c1s', 'c1r', 'c2s'].every((x) => find(allRx, 'receipts', x)) && find(allRx, 'receipts', 'c1s').lines[0].cost === 200 && find(allRx, 'shiftsHistory', 'sh5').receipts.length === 0)
  const mineOld = await pull(seller)
  check('продавець (стара вкладка, без rx): зміна нового виду — зібрана з чеками, як раніше', find(mineOld, 'shiftsHistory', 'sh6')?.receipts.map((r) => r.id).join() === 'c2s' && !mineOld.records.some((r) => r.collection === 'receipts') && !JSON.stringify(find(mineOld, 'shiftsHistory', 'sh6')).includes('"cost"'))
  check('продавець (стара вкладка): з чужої зміни нового виду — лише повернення', find(mineOld, 'shiftsHistory', 'sh5')?.receipts.map((r) => r.id).join() === 'c1r')
  const keeperRx = await rx(keeper)
  check('комірник (rx): чеків і змін — ні', !keeperRx.records.some((r) => ['receipts', 'shifts', 'shiftsHistory'].includes(r.collection)))
  check('чек окремим записом з пристрою не приймаємо навіть від власника', fails(await push(owner, put('receipts', { id: 'zz', type: 'sale', total: 1, ...place('sh6', 'r3', 's1') }))) && fails(await push(owner, { type: 'delete', collection: 'receipts', id: 'c2s' })))

  /* ---------- чого не можна ---------- */
  check('продавець: чужий документ', fails(await push(seller, put('stockDocs', doc({ id: 'd2', storeId: 's2', type: 'receipt', status: 'posted', supplier: 'ЗМІНЕНО' })))))
  check('продавець: новий прихід у чужій точці й у своїй (немає правила)', fails(await push(seller, put('stockDocs', doc({ id: 'x1', storeId: 's2', type: 'receipt', status: 'draft' })), put('stockDocs', doc({ id: 'x2', storeId: 's1', type: 'receipt', status: 'draft' })))))
  check('продавець: чужий документ зробити своїм (інша точка)', fails(await push(seller, put('stockDocs', doc({ id: 't3', storeId: 'w1', type: 'transfer', status: 'received', fromId: 'w1', toId: 's1' })))))
  check('…переміщення в чужий магазин лишилось, як було', find(await pull(owner), 'stockDocs', 't3').status === 'sent' && find(await pull(owner), 'stockDocs', 't3').number === 'ПМ-2')
  // залишки рахує сервер: рух із пристрою не діє ні в кого, крім перенесення власником (v: 2)
  const stockNow = async () => Object.fromEntries((await pull(owner)).stock.map((s) => [s.locationId, s.qty]))
  const start = await stockNow()
  check('залишки після документів власника: прихід +3, відправлено −3', start.s1 === 7 && start.s2 === 10 && start.w1 === 94, start)
  let r = await push(seller, { type: 'stock', networkId: 'n1', productId: 'p1', locationId: 's2', delta: -5 })
  check('продавець: рух залишку чужої точки не діє, числа у відповіді немає', (await stockNow()).s2 === 10 && r.stock.length === 0, r)
  r = await push(seller, { type: 'stock', networkId: 'n1', productId: 'p1', locationId: 's1', delta: 50 }, { type: 'stock', v: 2, networkId: 'n1', productId: 'p1', locationId: 's1', delta: 50 })
  check('продавець: рух залишку свого магазину не діє (і з v: 2), у відповіді — справжній', (await stockNow()).s1 === 7 && r.stock.length === 1 && r.stock[0].qty === 7 && r.rejected.length === 0, r)
  check('продавець: чужу чернетку відправити як свою', fails(await push(seller, put('stockDocs', doc({ id: 't1', storeId: 's1', type: 'transfer', status: 'requested', fromId: 'w1', toId: 's1' })), put('stockDocs', doc({ id: 't1', storeId: 's1', type: 'transfer', status: 'received', fromId: 's2', toId: 's1' })))))
  check('продавець: ціна товару', fails(await push(seller, put('products', { ...product, salePrice: 1 }))))
  check('продавець: новий товар, видалення товару', fails(await push(seller, put('products', { ...product, id: 'p9' }), { type: 'delete', collection: 'products', id: 'p1' })))
  check('продавець: дати собі права', fails(await push(seller, put('networks', { ...network, memberPermissions: { [id(seller)]: { v: 2, network: { suppliers: true }, locations: { s2: { ...SELL } } } } }))))
  check('продавець: прав справді не додалось', !(await pull(seller)).scopes.includes('sup:n1'))
  check('продавець: змінити чи стерти чек', fails(await push(seller, put('shifts', shift({ id: 'sh1', registrarId: 'r1', storeId: 's1', receipts: [] })), { type: 'delete', collection: 'shifts', id: 'r1' }, { type: 'delete', collection: 'shiftsHistory', id: 'sh3' })))
  check('продавець: видалити й перейменувати покупця, видалити постачальника', fails(await push(seller, { type: 'delete', collection: 'customers', id: 'c1' }, { type: 'delete', collection: 'suppliers', id: 'sup1' })))
  check('гість: нічого', fails(await push(guest, put('products', { ...product, name: 'Х' }), put('stockDocs', doc({ id: 'x3', storeId: 's1', type: 'writeoff', status: 'draft' })), put('customers', { id: 'c9', networkId: 'n1', phone: '0500000000', firstName: 'Х' }))))
  // «Початковий залишок» — лише для нового товару
  const opening = (docId, productId, quantity) => put('stockDocs', doc({ id: docId, storeId: 'w1', type: 'receipt', status: 'posted', supplier: 'Початковий залишок', number: 'ПН-50', seq: 50, lines: [{ ...line, productId, quantity }] }))
  await push(owner, put('networks', { ...network, memberPermissions: { ...permissions(), [id(guest)]: { v: 2, network: {}, locations: { w1: { productsView: true, productsAdd: true } } } } }))
  check('новий товар із початковим залишком', passes(await push(guest, put('products', { ...product, id: 'p2', name: 'Нове' }), opening('o1', 'p2', 12))) && (await pull(owner)).stock.find((s) => s.productId === 'p2')?.qty === 12)
  check('…«початковий залишок» старого товару — відмова', fails(await push(guest, opening('o2', 'p1', 500))) && fails(await push(guest, opening('o3', 'p2', 5))))
  await push(owner, put('networks', network))
  await db.query("DELETE FROM stock WHERE product_id = 'p2'")
  await db.query("DELETE FROM records WHERE id IN ('p2', 'o1')")
  check('комірник: проведений документ не змінюється', fails(await push(keeper, put('stockDocs', doc({ id: 't2', storeId: 'w1', type: 'transfer', status: 'draft', fromId: 'w1', toId: 's1' })))))
  // відмова повертає те, що зараз на сервері (очима людини)
  r = await push(seller, put('products', { ...product, salePrice: 1 }), put('stockDocs', doc({ id: 'nope', storeId: 's2', type: 'writeoff', status: 'draft' })))
  check('відмова: запис на сервері без прихованого', r.rejected[0].record?.data?.salePrice === 650 && !('purchasePrice' in r.rejected[0].record.data), r.rejected[0])
  const stockAnswer = await push(guest, { type: 'stock', networkId: 'n1', productId: 'p1', locationId: 's1', delta: 1 })
  check('залишку, якого не видно, у відповіді немає', stockAnswer.stock.length === 0)
  check('відмова: запису, якого немає, — «видалено»', r.rejected.at(-1).record?.deleted === true)

  /* ---------- законні дії ---------- */
  check('бонуси з пристрою не діють (стара програма після чека — без помилки)', passes(await push(seller, put('customers', { id: 'c1', networkId: 'n1', phone: '0999999999', firstName: 'Х', bonus: 25, discount: 90 }))))
  const customer = find(await pull(owner), 'customers', 'c1')
  check('…бонуси, ім’я, телефон і знижка — як були', customer.bonus === 10 && customer.firstName === 'Іра' && customer.phone === '0671234567' && customer.discount === 5, customer)
  await push(seller, put('customers', { id: 'c2', networkId: 'n1', phone: '0501112233', firstName: 'Новий', bonus: 3, discount: 50 }))
  await push(owner, put('customers', { ...customer, bonus: 999, note: 'Постійна' }))
  check('…і застарілий запис власника бонусів не змінює', find(await pull(owner), 'customers', 'c1').bonus === 10 && find(await pull(owner), 'customers', 'c1').note === 'Постійна')
  check('новий покупець — так, знижка й бонуси йому — ні', find(await pull(owner), 'customers', 'c2')?.bonus === 0 && !find(await pull(owner), 'customers', 'c2').discount)
  // перенесені бонуси з іншої програми (імпорт «Покупці», 2026-11-30): лише при створенні й лише з правом змінювати покупців
  await push(seller, put('customers', { id: 'c3', networkId: 'n1', phone: '0502223344', firstName: 'Імпорт', opening: { bonus: 500 } }))
  check('продавець: перенесені бонуси — ні', find(await pull(owner), 'customers', 'c3')?.bonus === 0 && !find(await pull(owner), 'customers', 'c3').opening)
  await push(owner, put('customers', { id: 'c4', networkId: 'n1', phone: '0503334455', firstName: 'Імпорт', bonus: 77, opening: { bonus: 120.5 } }))
  const c4 = find(await pull(owner), 'customers', 'c4')
  check('власник: новий покупець із перенесеними бонусами 120,5', c4?.bonus === 120.5 && c4.opening?.bonus === 120.5, c4)
  await push(owner, put('customers', { ...c4, opening: { bonus: 9000 }, bonus: 9000 }))
  check('…повторно змінити перенесені бонуси — ні', find(await pull(owner), 'customers', 'c4').bonus === 120.5)
  // відкладені кошики (2026-12-03): продавець свого магазину — так; чужий магазин, комірник, гість — ні; оплату не змінюють, оплачений не видаляють
  const saved = (x) => put('savedCarts', { networkId: 'n1', storeId: 's1', number: 'ВК-1', name: 'Замовлення', phone: '0671234567', lines: [{ productId: 'p1', quantity: 1 }], total: 650, status: 'waiting', paid: null, ...x })
  check('продавець: відкласти кошик у своєму магазині', passes(await push(seller, saved({ id: 'vk1' }))))
  check('…у чужому магазині; комірник і гість — ні', fails(await push(seller, saved({ id: 'vk2', storeId: 's2' }))) && fails(await push(keeper, saved({ id: 'vk3' }))) && fails(await push(guest, saved({ id: 'vk4' }))))
  check('…комірник відкладених кошиків не бачить, власник — так', !find(await pull(keeper), 'savedCarts', 'vk1') && find(await pull(owner), 'savedCarts', 'vk1')?.name === 'Замовлення')
  check('…вигадана оплата (чека каси немає чи сума інша) — ні', fails(await push(seller, saved({ id: 'vk6', paid: { receiptId: 'nope', amount: 650, at: now } }))) && fails(await push(seller, saved({ id: 'vk7', paid: { receiptId: 'a1', amount: 650, at: now } }))) && fails(await push(seller, saved({ id: 'vk8', payments: [{ receiptId: 'nope', amount: 50, at: now }] }))))
  const paidCart = { receiptId: 'a1', amount: 100, at: now }
  await push(seller, saved({ id: 'vk5', paid: paidCart }))
  check('…оплату не змінюють, оплачений не видаляють', fails(await push(seller, saved({ id: 'vk5', paid: { ...paidCart, amount: 1 } }))) && fails(await push(seller, { type: 'delete', collection: 'savedCarts', id: 'vk5' })))
  const issued = await push(seller, saved({ id: 'vk5', status: 'issued', paid: paidCart }))
  check('…видати оплачений — так', passes(issued) && find(await pull(owner), 'savedCarts', 'vk5')?.status === 'issued', issued.rejected)
  // прийняти переміщення: пристрій без цін закупівлі їх не стирає
  const t2 = find(await pull(seller), 'stockDocs', 't2')
  check('приймання переміщення отримувачем', passes(await push(seller, put('stockDocs', { ...t2, status: 'received', lines: t2.lines.map((l) => ({ ...l, quantity: 900, received: 900 })) }), { type: 'stock', networkId: 'n1', productId: 'p1', locationId: 's1', delta: 900 })))
  check('…прийняв не більше, ніж надіслали: +3', (await stockNow()).s1 === 10 && find(await pull(owner), 'stockDocs', 't2').lines[0].quantity === 3 && find(await pull(owner), 'stockDocs', 't2').lines[0].received === 3, await stockNow())
  const received = find(await pull(owner), 'stockDocs', 't2')
  check('…ціни в документі лишилися, позначки немає', received.status === 'received' && received.lines[0].price === 400 && !received.partial, received)
  check('прийняте вдруге не змінюється', fails(await push(seller, put('stockDocs', { ...t2, status: 'sent' }))))
  check('запит товару зі складу', passes(await push(seller, put('stockDocs', doc({ id: 'q1', storeId: 'w1', type: 'transfer', status: 'requested', fromId: 'w1', toId: 's1', lines: [{ ...line, price: null }] })))))
  check('…ціну в запит поставив сервер', find(await pull(owner), 'stockDocs', 'q1').lines[0].price === 400)
  check('…чужу сторону запиту продавець не відправить', fails(await push(seller, put('stockDocs', doc({ id: 'q1', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's1' })))))
  check('відправка складом: номер зайнятий — наступний', passes(await push(keeper, put('stockDocs', doc({ id: 'q1', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's1', number: 'ПМ-2', seq: 2 })), { type: 'stock', networkId: 'n1', productId: 'p1', locationId: 'w1', delta: -3 })))
  check('…залишок складу −3, один раз', (await stockNow()).w1 === 91, await stockNow())
  check('…ПМ-3', find(await pull(owner), 'stockDocs', 'q1').number === 'ПМ-3', find(await pull(owner), 'stockDocs', 'q1').number)
  check('комірник: прихід зі зміною ціни закупівлі', passes(await push(keeper, put('stockDocs', doc({ id: 'k1', storeId: 'w1', type: 'receipt', status: 'posted', number: 'ПН-1', seq: 1 })), put('products', { ...product, purchasePrice: 420 }), { type: 'stock', networkId: 'n1', productId: 'p1', locationId: 'w1', delta: 3 })))
  check('…прихід +3, один раз', (await stockNow()).w1 === 94, await stockNow())
  await push(keeper, put('stockDocs', doc({ id: 'w9', storeId: 'w1', type: 'writeoff', status: 'posted', number: 'СП-1', seq: 1, lines: [{ ...line, quantity: 4 }] })), put('stockDocs', doc({ id: 'i9', storeId: 'w1', type: 'inventory', status: 'posted', number: 'ІН-1', seq: 1, lines: [{ ...line, quantity: 88, expected: 90 }] })))
  check('…списання −4 й інвентаризація (факт − облік) −2', (await stockNow()).w1 === 88, await stockNow())
  // повернення постачальнику (ПВ, 2026-12-12): правило «Прихід» + «Проводити»; проведене — мінус із залишку, один раз
  check('комірник: повернення постачальнику −2', passes(await push(keeper, put('stockDocs', doc({ id: 'v1', storeId: 'w1', type: 'supplierReturn', status: 'posted', number: 'ПВ-1', seq: 1, supplier: 'Постач', supplierId: 'sup1', refund: 'debt', reason: 'Брак', lines: [{ ...line, quantity: 2 }] })))) && (await stockNow()).w1 === 86, await stockNow())
  check('…вдруге те саме — без руху', (await push(keeper, put('stockDocs', doc({ id: 'v1', storeId: 'w1', type: 'supplierReturn', status: 'posted', number: 'ПВ-1', seq: 1, lines: [{ ...line, quantity: 2 }] })))) && (await stockNow()).w1 === 86)
  check('продавець: повернення постачальнику — ні', fails(await push(seller, put('stockDocs', doc({ id: 'v2', storeId: 's1', type: 'supplierReturn', status: 'draft' })))))
  // переоцінка (ПО): правило «Змінювати товари»; залишків не змінює
  check('комірник: переоцінка', passes(await push(keeper, put('stockDocs', doc({ id: 'po1', storeId: 'w1', type: 'reprice', status: 'posted', number: 'ПО-1', seq: 1, lines: [{ ...line, quantity: 86, oldPrice: 650, salePrice: 690, saleCurrency: 'UAH' }] })))) && (await stockNow()).w1 === 86, await stockNow())
  check('продавець: переоцінка — ні', fails(await push(seller, put('stockDocs', doc({ id: 'po2', storeId: 's1', type: 'reprice', status: 'draft' })))))
  check('комірник: мінімальний залишок лише своєї точки', passes(await push(keeper, put('products', { ...product, purchasePrice: 420, name: 'Олива 5W', minStock: { s1: 99, w1: 8 } }))))
  const p1 = find(await pull(owner), 'products', 'p1')
  check('…чужий мінімум не змінився', p1.minStock.s1 === 2 && p1.minStock.w1 === 8 && p1.name === 'Олива 5W' && p1.purchasePrice === 420, p1)
  check('керівник: валюти й нова точка', passes(await push(admin, put('networks', { ...find(await pull(admin), 'networks', 'n1'), currencies: [{ code: 'USD' }], name: 'Чужа назва', stores: [...network.stores, { id: 's3', name: 'Новий', address: '' }] }))))
  let n = find(await pull(owner), 'networks', 'n1')
  check('…валюта й точка є; назва мережі, архів і чужі правила — як були', n.currencies.length === 1 && n.stores.length === 3 && n.name === 'Мережа' && n.archive.length === 1 && n.memberPermissions[id(seller)].locations.s1.sell && !n.partial, n)
  check('…у своїй новій точці — усі правила', n.memberPermissions[id(admin)].locations.s3?.sell === true && n.memberPermissions[id(admin)].network.members === true)
  // «Учасники»: чужі правила — так, свої — ні
  const seen = find(await pull(admin), 'networks', 'n1')
  check('керівник бачить правила інших', Boolean(seen.memberPermissions[id(seller)]))
  await push(admin, put('networks', { ...seen, memberPermissions: { ...seen.memberPermissions, [id(admin)]: { v: 2, network: { suppliers: true, members: true }, locations: {} }, [id(guest)]: { v: 2, network: { suppliers: true, members: true, currencies: true }, locations: { s2: { productsView: true, sell: true, discount: true, discountLimit: 50 }, s1: { productsView: true } } }, [id(seller)]: { v: 2, network: {}, locations: {} } } }))
  n = find(await pull(owner), 'networks', 'n1')
  check('…змінив правила гостя, а свої — ні', n.memberPermissions[id(guest)].locations.s2?.productsView === true && !n.memberPermissions[id(admin)].network.suppliers)
  const given = n.memberPermissions[id(guest)]
  check('довірений дає лише те, що має сам', given.network.currencies === true && !given.network.suppliers && !given.network.members && !given.locations.s2.sell && !given.locations.s1, given)
  check('…знижка — не більша за його', given.locations.s2.discount === true && given.locations.s2.discountLimit === 10, given)
  check('…чого не має сам — не забирає', n.memberPermissions[id(seller)].locations.s1?.sell === true)
  // двоє довірених: один другого не змінює і не прибирає
  await push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(keeper)]: { v: 2, network: { members: true, currencies: true }, locations: n.memberPermissions[id(keeper)].locations } } }))
  const seen2 = find(await pull(admin), 'networks', 'n1')
  await push(admin, put('networks', { ...seen2, memberIds: seen2.memberIds.filter((x) => x !== id(keeper)), memberPermissions: { ...seen2.memberPermissions, [id(keeper)]: { v: 2, network: {}, locations: {} } } }))
  n = find(await pull(owner), 'networks', 'n1')
  check('довірений не змінює й не прибирає іншого довіреного', n.memberIds.includes(id(keeper)) && n.memberPermissions[id(keeper)].network.members === true && n.memberPermissions[id(keeper)].network.currencies === true, n.memberPermissions[id(keeper)])
  // прибрати людину — лише сервером («Звільнити», server/members.js): довірений звільняє звичайного, іншого довіреного — ні
  const keeperFire = await api('/api/members/status', admin.token, { networkId: 'n1', userId: id(keeper), status: 'fired' })
  check('довірений не звільняє іншого довіреного', keeperFire?.code === 'FORBIDDEN', keeperFire)
  // посилання довіреного, в якого забрали право «Працівники», більше нікого не додає (аудит 2026-12-08)
  const keeperLink = await api('/api/members/invite', keeper.token, { networkId: 'n1', lastName: 'Від', firstName: 'Комірника', email: `${randomUUID()}@t.test`, storeIds: ['s1'], preset: null })
  const nk = find(await pull(owner), 'networks', 'n1')
  await push(owner, put('networks', { ...nk, memberPermissions: { ...nk.memberPermissions, [id(keeper)]: { v: 2, network: {}, locations: nk.memberPermissions[id(keeper)].locations } } }))
  const lateJoin = await api('/api/members/join', null, { token: keeperLink.token, password: 'Passw0rd1' })
  check('…посилання колишнього довіреного не діє', Boolean(keeperLink.token) && lateJoin?.code === 'LINK_EXPIRED', { keeperLink, lateJoin })
  await push(admin, put('networks', { ...seen2, memberIds: seen2.memberIds.filter((x) => x !== id(guest)) }))
  check('з пристрою людину не прибрати', find(await pull(owner), 'networks', 'n1').memberIds.includes(id(guest)))
  await api('/api/members/status', admin.token, { networkId: 'n1', userId: id(guest), status: 'fired' })
  check('…а звичайного — звільняє', !find(await pull(owner), 'networks', 'n1').memberIds.includes(id(guest)))
  // звільнений старий акаунт (сам реєструвався) лишився; повернути людину — новим посиланням: новий акаунт працівника з тими самими правилами
  check('…старий власний акаунт при звільненні не видалено', (await api('/api/me', guest.token))?.user?.id === id(guest))
  const back = await api('/api/members/invite', owner.token, { networkId: 'n1', lastName: 'Гість', firstName: 'Новий', email: `${randomUUID()}@t.test`, storeIds: ['s1'], preset: null })
  const oldGuest = id(guest)
  guest = await api('/api/members/join', null, { token: back.token, password: 'Passw0rd1' })
  n = { ...n, memberPermissions: { ...n.memberPermissions, [id(guest)]: n.memberPermissions[oldGuest] } }
  await push(owner, put('networks', n))
  await push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(keeper)]: { v: 2, network: {}, locations: n.memberPermissions[id(keeper)].locations } } }))
  // пристрій власника давно не оновлювався (аудит 2026-12-13): змінює лише те, що змінив, — не права й каси, змінені деінде
  {
    const stale = find(await pull(owner), 'networks', 'n1')
    const until = '2026-12-16T22:00:00.000Z'
    await db.query("UPDATE records SET data = jsonb_set(jsonb_set(data, '{staffAccess}', $1::jsonb), '{prro}', $2::jsonb) WHERE collection = 'networks' AND id = 'n1'", [
      JSON.stringify({ ...stale.staffAccess, [id(keeper)]: { ...(stale.staffAccess?.[id(keeper)] ?? {}), allowUntil: until } }),
      JSON.stringify({ source: 'dps', units: [{ id: 'go1', storeId: null, name: 'ГО', registrars: [{ id: 'r1', mode: 'production' }, { id: 'r-new', mode: 'test' }] }] }),
    ])
    const mine = { ...stale, staffAccess: { ...stale.staffAccess, [id(seller)]: { hoursAt: { s1: { days: [1] } } } }, prro: { source: 'dps', units: [{ id: 'go1', storeId: 's1', name: 'ГО', registrars: [{ id: 'r1', mode: 'production' }] }] } }
    const paths = [['staffAccess', id(seller), 'hoursAt'], ['prro', 'units', '#go1', 'storeId']]
    check('застарілий пристрій власника: зміна прийнята', passes(await push(owner, { ...put('networks', mine), fields: ['staffAccess', 'prro'], paths })))
    const now1 = find(await pull(owner), 'networks', 'n1')
    check('…його графік записано, а дозвіл іншому, даний з іншого пристрою, лишився', now1.staffAccess[id(seller)].hoursAt.s1.days[0] === 1 && now1.staffAccess[id(keeper)].allowUntil === until, now1.staffAccess)
    check('…каса, що прийшла з ДПС, не зникла, а магазин прив’язано', now1.prro.units[0].storeId === 's1' && now1.prro.units[0].registrars.length === 2, now1.prro)
    // стара версія програми (без paths): прав працівника, якого ще не бачила, не стирає
    const { [id(keeper)]: _gone, ...known } = now1.memberPermissions
    await push(owner, { ...put('networks', { ...now1, memberPermissions: known }), fields: ['memberPermissions'] })
    check('…права щойно прийнятого працівника не стерто й старою версією', Boolean(find(await pull(owner), 'networks', 'n1').memberPermissions[id(keeper)]))
    await db.query("UPDATE records SET data = data - 'prro' WHERE collection = 'networks' AND id = 'n1'")
  }
  // назва точки, видалення точки
  const before = find(await pull(admin), 'networks', 'n1')
  await push(admin, put('networks', { ...before, stores: before.stores.map((s) => ({ ...s, name: `${s.name}!` })) }))
  n = find(await pull(owner), 'networks', 'n1')
  check('назву змінено лише там, де є правило', n.stores.find((s) => s.id === 's2').name === 'Захід!' && n.stores.find((s) => s.id === 's1').name === 'Центр', n.stores)
  // застарілий запис без точки її НЕ видаляє
  await push(admin, put('networks', { ...before, stores: before.stores.filter((s) => s.id === 's1') }))
  check('застарілий запис без точки її не видаляє', find(await pull(owner), 'networks', 'n1').stores.length === 3)
  const toArchive = { ...before, stores: before.stores.filter((s) => s.id !== 's2'), archive: [{ kind: 'stores', item: { id: 's2', name: 'Захід' }, links: [], unitIds: [], archivedAt: now }] }
  // аудит 2026-12-04: у магазині відкрита зміна каси — в архів не можна (і власнику); закрили — можна
  check('магазин з відкритою зміною — не в архів', fails(await push(admin, put('networks', toArchive))) && find(await pull(owner), 'networks', 'n1').stores.some((s) => s.id === 's2'))
  await db.query("DELETE FROM records WHERE collection = 'shifts' AND id = 'r2'")
  // власник 2026-12-12: до «Захід» їде переміщення ПМ-2 — точку не прибрати, доки його не приймуть чи не скасують
  const refused = await push(admin, put('networks', toArchive))
  check('переміщення «в дорозі» до точки — не в архів', fails(refused) && /ПМ-2/.test(refused.rejected[0]?.message ?? ''), refused.rejected)
  const w1Before = (await pull(owner)).stock.find((s) => s.locationId === 'w1').qty
  const t3 = find(await pull(keeper), 'stockDocs', 't3')
  check('продавець «Центру» не скасує чуже переміщення', fails(await push(seller, put('stockDocs', { ...t3, status: 'cancelled' }))))
  check('відправник (комірник складу) скасовує «в дорозі»', passes(await push(keeper, put('stockDocs', { ...t3, status: 'cancelled', cancelledAt: now }))))
  check('…товар повернувся на склад', (await pull(owner)).stock.find((s) => s.locationId === 'w1').qty === w1Before + 3)
  await push(admin, put('networks', toArchive))
  n = find(await pull(owner), 'networks', 'n1')
  check('«В архів» — точка пішла, архів доповнився', n.stores.length === 2 && n.archive.length === 2 && !n.memberPermissions[id(guest)].locations.s2, n.archive)
  // видалення з мережі не прибирає чужих людей: неповний запис ВЛАСНИКА (зі спільного пристрою) нічого не стирає
  const halved = find(await pull(seller), 'networks', 'n1')
  check('неповний запис власника не стирає прихованого', passes(await push(owner, put('networks', { ...halved, name: 'Нова назва' }))))
  n = find(await pull(owner), 'networks', 'n1')
  check('…назва нова, решта на місці', n.name === 'Нова назва' && n.archive.length === 2 && n.memberPermissions[id(keeper)] && !n.partial)
  const half = find(await pull(seller), 'products', 'p1')
  await push(owner, put('products', { ...half, name: 'Олива 5W-30' }))
  check('неповний товар від власника не стирає ціни закупівлі', find(await pull(owner), 'products', 'p1').purchasePrice === 420)

  /* ---------- зміна прав ---------- */
  const old = await pull(seller)
  n = find(await pull(owner), 'networks', 'n1')
  await push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(seller)]: { v: 2, network: {}, locations: { s1: { ...SELL, labelsPrint: true } } } } }))
  check('дали правило, що нічого не відкриває, — відбиток той самий', (await pull(seller)).access.n1 === old.access.n1)
  await push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(seller)]: { v: 2, network: {}, locations: { s1: { ...SELL, stockOthers: true, stockOthersIds: ['w1'] } } } } }))
  const wide = await pull(seller)
  check('дали залишки складу — відбиток інший, залишок складу видно', wide.access.n1 !== old.access.n1 && wide.stock.map((s) => s.locationId).sort().join() === 's1,w1', wide.stock)
  // лише «є / немає»: кількості чужої точки пристрій не отримує
  const others = (rules, network = {}) => push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(seller)]: { v: 2, network, locations: { s1: { ...SELL, ...rules } } } } }))
  await others({ stockOthers: true, stockOthersMode: 'have', stockOthersIds: ['w1'] })
  const have = await pull(seller)
  check('«є / немає»: залишок лише свій, про склад — позначка без числа', have.stock.map((s) => s.locationId).join() === 's1' && have.have.length === 1 && have.have[0].locationId === 'w1' && have.have[0].have === true && !('qty' in have.have[0]), [have.stock, have.have])
  check('…відбиток інший, ніж із кількістю', have.access.n1 !== wide.access.n1 && have.access.n1 !== old.access.n1)
  const rest = find(await pull(owner), 'products', 'p1') && (await pull(owner)).stock.find((s) => s.locationId === 'w1').qty
  await push(owner, { type: 'stock', v: 2, networkId: 'n1', productId: 'p1', locationId: 'w1', delta: -rest })
  const later = await pull(seller, have.next)
  check('…скінчився — «немає»', later.have.length === 1 && later.have[0].have === false && later.stock.length === 0, later)
  await push(owner, { type: 'stock', v: 2, networkId: 'n1', productId: 'p1', locationId: 'w1', delta: rest })
  // скільки було на складі під час відправки — лише тому, хто бачить його залишки
  await push(owner, put('stockDocs', doc({ id: 'b1', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's1', fromName: 'Склад', toName: 'Центр', number: 'ПМ-90', seq: 90, lines: [{ ...line, before: 77 }] })))
  const seenDoc = find(await pull(seller), 'stockDocs', 'b1')
  check('переміщення: залишку складу в документі не видно', seenDoc && !('before' in seenDoc.lines[0]), seenDoc?.lines)
  check('…прийняв', passes(await push(seller, put('stockDocs', { ...seenDoc, status: 'received', receivedAt: now }))))
  const kept = find(await pull(owner), 'stockDocs', 'b1')
  check('…на сервері число лишилося', kept.status === 'received' && kept.lines[0].before === 77 && kept.lines[0].price === 400, kept.lines)
  await others({ stockOthers: true, stockOthersMode: 'have' })
  check('…незмінений документ приймається без прав на нього', passes(await push(seller, put('stockDocs', find(await pull(seller), 'stockDocs', 'b1')))))
  await others({}, { networkStock: true })
  const table = await pull(seller)
  check('«Уся мережа»: кількість у кожній точці', table.stock.map((s) => s.locationId).sort().join() === 's1,w1' && table.have.length === 0, table.stock)
  // «Залишок у цій точці: лише є чи немає» прибрано (власник 2026-12-10): старе stockMode 'have' відкидається — у своїй точці кількість
  const CASHIER = { productsView: true, sell: true, refund: true, customersView: true, reportsOwn: true }
  await push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(seller)]: { v: 2, network: {}, locations: { s1: { ...CASHIER, stockMode: 'have' } } } } }))
  const ownQty = await pull(seller)
  check('старе «є / немає» у своєму магазині не діє — залишок числом', ownQty.stock.some((s) => s.locationId === 's1' && 'qty' in s) && !ownQty.have.some((h) => h.locationId === 's1'), [ownQty.stock, ownQty.have])
  // довірений із «є / немає» кількості не дасть
  await push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(keeper)]: { v: 2, network: { members: true }, locations: { w1: { ...KEEP, stockOthers: true, stockOthersMode: 'have' } } }, [id(guest)]: { v: 2, network: {}, locations: { w1: {} } } } }))
  const byKeeper = find(await pull(keeper), 'networks', 'n1')
  await push(keeper, put('networks', { ...byKeeper, memberPermissions: { ...byKeeper.memberPermissions, [id(guest)]: { v: 2, network: { networkStock: true }, locations: { w1: { productsView: true, stockOthers: true } } } } }))
  const viaKeeper = find(await pull(owner), 'networks', 'n1').memberPermissions[id(guest)]
  check('довірений із «є / немає» дає лише «є / немає»', viaKeeper.locations.w1.stockOthers === true && viaKeeper.locations.w1.stockOthersMode === 'have' && !viaKeeper.network.networkStock, viaKeeper)

  /* ---------- унікальних номерів більше немає (рішення власника 2026-12-01): старі екземпляри працівникам не віддаємо ---------- */
  const moto = { id: 'pz', networkId: 'n1', name: 'Мотоцикл', unit: 'pcs', salePrice: 1000, serial: { fields: ['VIN'] }, instances: [{ id: 'z1', values: ['VIN-1'], locationId: 'w1', status: 'stock', customerName: 'Покупець' }] }
  check('старий товар з екземплярами записано', passes(await push(owner, put('products', moto))))
  const pzKeeper = find(await pull(keeper), 'products', 'pz')
  check('…працівнику — без екземплярів і назв номерів; власнику — як є', pzKeeper && !('instances' in pzKeeper) && !('serial' in pzKeeper) && find(await pull(owner), 'products', 'pz').instances.length === 1, pzKeeper)
  await push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(seller)]: { v: 2, network: {}, locations: {} } } }))
  const empty = await pull(seller)
  check('забрали точку — даних більше немає', empty.stock.length === 0 && empty.records.every((x) => x.collection === 'networks'), empty.records.map((x) => x.collection))
  check('каса чужого магазину: стан не віддаємо', (await api('/api/cash/status?networkId=n1&storeId=s1', seller.token)).code === 'FORBIDDEN')

  /* ---------- аудит 2026-12-08 (критичне): id усередині запису мережі — лише id самого запису ---------- */
  const thief = await person('Чужий')
  const own = { id: 'nx', ownerId: id(thief), name: 'Своя', named: true, currencies: [], stores: [{ id: 'sx', name: 'Своя точка', address: 'а' }], warehouses: [], links: [] }
  check('чужий: своя мережа', passes(await push(thief, put('networks', own))))
  check('чужий: у своїй мережі записати id чужої — запис лишається своїм', passes(await push(thief, { type: 'put', collection: 'networks', id: 'nx', data: { ...own, id: 'n1', name: 'Підміна' } })) && find(await pull(thief), 'networks', 'nx')?.id === 'nx')
  const invite = await api('/api/members/invite', thief.token, { networkId: 'nx', lastName: 'Х', firstName: 'Х', email: `${randomUUID()}@t.test`, storeIds: ['sx'] })
  const ownerInvites = await api('/api/members/invites?networkId=n1', owner.token)
  check('…запрошення «своєї» мережі не потрапляє в чужу', invite?.invite && !(ownerInvites?.invites ?? []).some((x) => x.id === invite.invite.id), { invite, ownerInvites })
  const victim = find(await pull(owner), 'networks', 'n1')
  check('…чужа мережа не змінилась: той самий власник і назва', victim?.ownerId === id(owner) && victim.name !== 'Підміна' && victim.id === 'n1', victim)

  /* ---------- аудит 2026-12-08: працівник із правилом «Каси» — лише магазин ГО й режим каси; «від імені організації» — лише власник ---------- */
  const withPrro = find(await pull(owner), 'networks', 'n1')
  const prro = { source: 'dps', tin: '1234567890', orgName: 'ФОП Власник', cashiers: [{ id: 'k1', name: 'Касир' }], units: [{ id: 'u1', storeId: null, registrars: [{ id: 'r1', fiscalNumber: '1', mode: 'off' }] }] }
  await push(owner, put('networks', { ...withPrro, prro, cashRegisters: [{ id: 'kasa1', storeId: 's1', name: 'Каса 1', cashierId: null, prroId: null }] }))
  const byAdmin = find(await pull(admin), 'networks', 'n1')
  await push(admin, put('networks', {
    ...byAdmin,
    prro: { ...prro, tin: '9999999999', orgName: 'Підміна', cashiers: [{ id: 'k9', name: 'Чужий' }], units: [{ id: 'u1', storeId: 's1', registrars: [{ id: 'r1', fiscalNumber: '1', mode: 'test' }, { id: 'r9', fiscalNumber: '9', mode: 'production' }] }] },
    cashRegisters: [{ id: 'kasa1', storeId: 's1', name: 'Каса 1', cashierId: 'owner', prroId: null }],
  }))
  const afterAdmin = find(await pull(owner), 'networks', 'n1')
  check('«Каси»: магазин ГО й режим каси змінює', afterAdmin.prro.units[0].storeId === 's1' && afterAdmin.prro.units[0].registrars[0].mode === 'test', afterAdmin.prro)
  check('…а РНОКПП, назву, касирів і каси ДПС — ні', afterAdmin.prro.tin === '1234567890' && afterAdmin.prro.orgName === 'ФОП Власник' && afterAdmin.prro.cashiers[0].id === 'k1' && afterAdmin.prro.units[0].registrars.length === 1, afterAdmin.prro)
  check('…і «від імені організації» (ключ власника) не призначає', afterAdmin.cashRegisters[0].cashierId === null, afterAdmin.cashRegisters)

  /* ---------- аудит безпеки 2026-12-09: учасник зі своєю мережею не «переносить» записи чужої мережі в свою ---------- */
  const moving = find(await pull(keeper), 'products', 'p1')
  check('комірник бачить товар мережі', Boolean(moving), moving)
  check('комірник: своя мережа', passes(await push(keeper, put('networks', { id: 'nk', ownerId: id(keeper), name: 'Моя', named: true, currencies: [], stores: [], warehouses: [], links: [] }))))
  check('…товар чужої мережі в свою — ні', fails(await push(keeper, put('products', { ...moving, networkId: 'nk' }))))
  check('…і лише одне поле networkId — ні', fails(await push(keeper, { type: 'put', collection: 'products', id: 'p1', data: { networkId: 'nk' }, fields: ['networkId'] })))
  const stays = find(await pull(owner), 'products', 'p1')
  check('…товар лишився в мережі з ціною закупівлі, у «своїй» його немає', stays?.networkId === 'n1' && !(await pull(keeper)).records.some((r) => r.collection === 'products' && r.data?.networkId === 'nk'), stays)

  /* ---------- 2026-12-20: закупівля лише за правилом, зміни «без грошей», правило «Графік» ---------- */
  const rulesFor = async (who, rules) => {
    const n = find(await pull(owner), 'networks', 'n1')
    return push(owner, put('networks', { ...n, memberPermissions: { ...n.memberPermissions, [id(who)]: rules } }))
  }
  await rulesFor(seller, { v: 2, r: 4, network: {}, locations: { s1: { ...SELL } } })
  await rulesFor(guest, { v: 2, r: 4, network: {}, locations: { s1: { stockView: true, writeoff: true } } })
  const light = await pull(guest)
  check('списання без «Бачити ціну закупівлі» — товар без ціни закупівлі', find(light, 'products', 'p1') && !('purchasePrice' in find(light, 'products', 'p1')), find(light, 'products', 'p1'))
  const sh6 = find(light, 'shiftsHistory', 'sh6')
  check('«Облік»: закрита чужа зміна — лише товари й кількість, без сум', sh6?.light === true && sh6.receipts.length === 1 && sh6.receipts.every((r) => !('total' in r) && r.lines.every((l) => !('cost' in l))), sh6)
  const sh6rx = await rx(guest)
  check('…і чеками окремо (rx): чек без суми, шапка без чеків', find(sh6rx, 'receipts', 'c2s')?.light === true && !('total' in find(sh6rx, 'receipts', 'c2s')) && find(sh6rx, 'shiftsHistory', 'sh6')?.light === true, find(sh6rx, 'receipts', 'c2s'))
  check('«Облік»: картки постачальників і покупців — ні', !find(light, 'suppliers', 'sup1') && !find(light, 'customers', 'c1'))
  await rulesFor(guest, { v: 2, network: {}, locations: { s1: { stockView: true, writeoff: true } } })
  const legacyP1 = find(await pull(guest), 'products', 'p1')
  check('старий запис (до 2026-12-20) зі списанням — ціна закупівлі лишилась', Number(legacyP1?.purchasePrice) > 0, legacyP1)

  await rulesFor(guest, { v: 2, r: 4, network: { schedule: true }, locations: { s1: { productsView: true } } })
  const boss = find(await pull(guest), 'networks', 'n1')
  const sellerWas = boss.staffAccess[id(seller)] ?? {}
  check('«Графік»: графіки всіх і точки людей, але без чужих правил', Boolean(boss.staffAccess[id(keeper)]) && boss.workPlaces?.[id(seller)]?.join() === 's1' && !boss.memberPermissions[id(seller)], boss.workPlaces)
  const plan = [{ from: '2030-01-01', to: null, tpl: 'week', days: [1, 2, 3] }]
  check('«Графік»: графік колеги змінює', passes(await push(guest, put('networks', { ...boss, staffAccess: { ...boss.staffAccess, [id(seller)]: { ...boss.staffAccess[id(seller)], plans: plan }, [id(guest)]: { plans: plan } } }))))
  const planned = find(await pull(owner), 'networks', 'n1').staffAccess
  check('…у колеги — новий графік, години лишились; свій — ні (лише запитом)', planned[id(seller)]?.plans?.[0]?.from === '2030-01-01' && JSON.stringify({ ...planned[id(seller)], plans: undefined }) === JSON.stringify({ ...sellerWas, plans: undefined }) && !planned[id(guest)]?.plans, planned)

  const day = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
  const asked = await api('/api/day-requests', seller.token, { networkId: 'n1', kind: 'off', from: day, to: day })
  check('продавець просить вихідний', asked?.request?.status === 'owner', asked)
  const waiting = await api('/api/day-requests', guest.token)
  check('«Графік»: бачить запит колеги, без правила — ні', waiting?.requests?.some((r) => r.id === asked.request.id) && !(await api('/api/day-requests', keeper.token))?.requests?.length, waiting)
  const answered = await api('/api/day-requests/answer', guest.token, { id: asked.request.id, rev: asked.request.rev, action: 'decline' })
  check('«Графік»: відповідає на запит колеги', answered?.request?.status === 'declined', answered)
} finally {
  server.kill()
  await dbServer.stop().catch(() => {})
  await db.close().catch(() => {})
}
console.log(`\n${total - failed}/${total} перевірок пройдено`)
process.exit(failed ? 1 : 0)
