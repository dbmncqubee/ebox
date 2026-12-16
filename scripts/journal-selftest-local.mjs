/**
 * Перевірка журналу дій на ЦЬОМУ комп’ютері (PGlite у пам’яті, Railway не зачіпається):
 * товари (додав / ціна / видалив / багато за раз), облік, каса (повернення, знижка, видача, закрита зміна),
 * покупці (ручні бонуси), учасники й правила; доступ — власник і правило «Бачити журнал дій».
 * Запуск: node scripts/journal-selftest-local.mjs
 */
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const PORT = 55438
const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 30 })
await server.start()
process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`

const { migrate, pool } = await import('../server/db.js')
const auth = await import('../server/auth.js')
// реєстрація тепер чекає код з пошти: локально (MAIL_DEV_ECHO) код приходить у відповіді — одразу підтверджуємо
process.env.MAIL_DEV_ECHO = '1'
const emailAuth = await import('../server/email-auth.js')
const signup = async (body) => {
  const challenge = await auth.register(body)
  return emailAuth.verifyCode({ ticket: challenge.ticket, code: challenge.devCode })
}
const sync = await import('../server/sync.js')
const journal = await import('../server/journal.js')
const members = await import('../server/members.js')
await migrate()

let failed = 0
const check = (name, ok, extra) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra ? ` → ${JSON.stringify(extra)}` : ''}`)
}

const t = Date.now()
const owner = (await signup({ lastName: 'Власник', firstName: 'Олег', email: `j${t}@t.test`, password: 'Test12345!' })).user
let member = null // працівник — за посиланням власника (нижче)
const asOwner = { user: owner }
const asMember = { user: member }
const nid = 'n' + t
let op = 0
const id = () => `o${op++}`
const put = (collection, rid, data) => ({ opId: id(), type: 'put', collection, id: rid, data: { networkId: nid, ...data, id: rid } })
const del = (collection, rid) => ({ opId: id(), type: 'delete', collection, id: rid })
const net = { id: nid, ownerId: owner.id, memberIds: [], name: 'Мережа', stores: [{ id: 's1', name: 'Магазин 1' }], warehouses: [] }
const list = async (who, q = '') => (await journal.listJournal(who, new URL(`http://x/api/journal?${q}`))).entries
const texts = async (q) => (await list(asOwner, q)).map((e) => e.text)

await sync.push(asOwner, { ops: [{ opId: id(), type: 'put', collection: 'networks', id: nid, data: net }] })

// товари
await sync.push(asOwner, { ops: [put('products', 'p1', { name: 'Хліб', salePrice: 30, purchasePrice: 20 })] })
await sync.push(asOwner, { ops: [put('products', 'p1', { name: 'Хліб', salePrice: 32, purchasePrice: 20, sku: 'X1' })] })
let all = await texts()
check('додав товар', all.includes('Додав товар «Хліб»'), all)
check('ціна 30 → 32', all.some((x) => x.startsWith('Ціна «Хліб»: 30,00 ₴ → 32,00 ₴')), all)
check('змінив артикул', all.includes('Змінив товар «Хліб»: артикул'), all)
await sync.push(asOwner, { ops: [del('products', 'p1')] })
const removed = (await list(asOwner)).find((e) => e.text === 'Видалив товар «Хліб»')
check('видалив товар — важливе', removed?.important === true, removed)

const many = Array.from({ length: 20 }, (_, i) => put('products', `m${i}`, { name: `Товар ${i}`, salePrice: 1 }))
await sync.push(asOwner, { ops: many })
all = await texts()
check('20 товарів за раз — один запис', all.filter((x) => x.startsWith('Додав 20 товарів')).length === 1 && !all.includes('Додав товар «Товар 5»'), all.slice(0, 3))

// облік (на складі є 7 шт. «Товар 1»: списання понад залишок сервер не проводить)
await sync.push(asOwner, { ops: [{ opId: id(), type: 'stock', v: 2, networkId: nid, productId: 'm1', locationId: 's1', delta: 7 }] })
const doc = { type: 'writeoff', storeId: 's1', number: 'СП-1', reason: 'брак', lines: [{ productId: 'm1', quantity: 2, price: 10 }] }
await sync.push(asOwner, { ops: [put('stockDocs', 'd1', { ...doc, status: 'draft' })] })
await sync.push(asOwner, { ops: [put('stockDocs', 'd1', { ...doc, status: 'posted', postedAt: new Date().toISOString() })] })
const inv = { type: 'inventory', storeId: 's1', number: 'ІН-1', status: 'posted', lines: [{ productId: 'm1', quantity: 3, expected: 5, countedAt: new Date().toISOString(), price: 10 }] }
await sync.push(asOwner, { ops: [put('stockDocs', 'd2', inv)] })
all = await texts('kind=stock')
check('списання з причиною', all.includes('Списав СП-1: 1 позиція на 20,00 ₴ (брак)'), all)
check('інвентаризація: нестача', all.some((x) => x.includes('нестача 2 од. на 20,00 ₴')), all)
check('чернетка не пишеться', all.length === 2, all)

// каса (зміна від пристрою — як від серверної каси, однаково)
const shift = { id: 'sh1', storeId: 's1', cashierName: 'Іра П.', openedAt: new Date().toISOString(), receipts: [], service: [] }
await sync.push(asOwner, { ops: [put('shifts', 'r1', shift)] })
const sale = { id: 'c1', type: 'sale', number: 1, total: 90, subtotal: 100, discount: 10, manualDiscount: 10, createdAt: new Date().toISOString() }
const plain = { id: 'c2', type: 'sale', number: 2, total: 50, createdAt: new Date().toISOString() }
// ціну в кошику змінили вручну (правило «Змінювати ціну товару в кошику») — важливий запис
const priced = { id: 'c4', type: 'sale', number: 4, total: 250, createdAt: new Date().toISOString(), lines: [{ name: 'Олива', quantity: 1, price: 250, priceManual: true, listPrice: 300 }, { name: 'Фільтр', quantity: 1, price: 0 }] }
const ret = { id: 'c3', type: 'return', number: 3, total: 50, refundOf: { number: 2 }, createdAt: new Date().toISOString() }
await sync.push(asOwner, { ops: [put('shifts', 'r1', { ...shift, receipts: [sale, plain, ret, priced], service: [{ id: 'v1', type: 'out', amount: 40, at: new Date().toISOString() }] })] })
await sync.writeServerRecords(
  [
    { collection: 'shiftsHistory', id: 'sh1', data: { ...shift, networkId: nid, receipts: [sale, plain, ret, priced], closedAt: new Date().toISOString() } },
    { collection: 'shifts', id: 'r1', data: null },
  ],
  owner.id
)
all = await texts('kind=sale')
check('відкрив зміну', all.includes('Зміну відкрито (касир Іра П.)'), all)
check('чек зі знижкою 10%', all.includes('Чек № 1 на 90,00 ₴ зі знижкою 10,00 ₴ (10%)'), all)
check('чек із ціною вручну', all.includes('Чек № 4 на 250,00 ₴: ціну змінено вручну — «Олива» 250,00 ₴ замість 300,00 ₴'), all)
check('звичайний чек не пишеться', !all.some((x) => x.includes('№ 2 на')), all)
check('повернення', all.includes('Повернення № 3 на 50,00 ₴ (чек продажу № 2)'), all)
check('видача з каси', all.includes('Службова видача з каси 40,00 ₴'), all)
check('закрита зміна (серверна каса)', all.includes('Зміну закрито: виручка 340,00 ₴, чеків 3 (касир Іра П.)'), all)

// зміна нового виду (server/receipts.js, 2026-12-12): чеки — окремими записами, у закритій — підсумки
const apartShift = { ...shift, id: 'sh2', networkId: nid, cashierName: 'Оля К.', receiptsApart: true, receipts: [] }
const place = { shiftId: 'sh2', registrarId: 'r2', storeId: 's1', networkId: nid }
await sync.writeServerRecords([{ collection: 'shifts', id: 'r2', data: apartShift }], owner.id)
await sync.writeServerRecords([{ collection: 'receipts', id: 'c5', data: { ...sale, id: 'c5', number: 5, ...place } }], owner.id)
await sync.writeServerRecords([{ collection: 'receipts', id: 'c6', data: { ...plain, id: 'c6', number: 6, ...place } }], owner.id)
await sync.writeServerRecords([{ collection: 'receipts', id: 'c7', data: { ...ret, id: 'c7', number: 7, refundOf: { number: 6 }, ...place } }], owner.id)
await sync.writeServerRecords(
  [
    { collection: 'shiftsHistory', id: 'sh2', data: { ...apartShift, summary: { receipts: 3, sales: 2, net: 90, lastNumber: 7 }, closedAt: new Date().toISOString() } },
    { collection: 'shifts', id: 'r2', data: null },
  ],
  owner.id
)
all = await texts('kind=sale')
check('чек окремим записом: зі знижкою — пишеться', all.includes('Чек № 5 на 90,00 ₴ зі знижкою 10,00 ₴ (10%)'), all)
check('чек окремим записом: звичайний — ні', !all.some((x) => x.includes('№ 6 на')), all)
check('повернення окремим записом', all.includes('Повернення № 7 на 50,00 ₴ (чек продажу № 6)'), all)
check('закрита зміна нового виду — з підсумків', all.includes('Зміну закрито: виручка 90,00 ₴, чеків 2 (касир Оля К.)'), all)

// покупці
const cust = { phone: '0671234567', firstName: 'Анна', bonus: 0 }
await sync.push(asOwner, { ops: [put('customers', 'cu1', cust)] })
await sync.push(asOwner, { ops: [put('customers', 'cu1', { ...cust, discount: 15 })] })
all = await texts('kind=customers')
check('знижка покупця', all.includes('Знижка покупця «Анна»: 0% → 15%'), all)
const buyerSale = { id: 'c9', type: 'sale', number: 9, total: 85, subtotal: 100, discount: 15, manualDiscount: 15, customerDiscount: 15, createdAt: new Date().toISOString() }
const shift2 = { id: 'sh2', storeId: 's1', cashierName: 'Іра П.', openedAt: new Date().toISOString(), receipts: [], service: [] }
await sync.push(asOwner, { ops: [put('shifts', 'r2', shift2)] })
await sync.push(asOwner, { ops: [put('shifts', 'r2', { ...shift2, receipts: [buyerSale] })] })
check('знижка покупця в чеку — не «знижка касира»', !(await texts('kind=sale')).some((x) => x.includes('№ 9')))

// постачальники, борги, замовлення
await sync.push(asOwner, { ops: [put('suppliers', 'su1', { name: 'АвтоОпт' })] })
await sync.push(asOwner, { ops: [put('supplierMoney', 'sm1', { supplierId: 'su1', supplierName: 'АвтоОпт', kind: 'pay', amount: 1500, currency: 'UAH', date: '2026-11-24', note: 'накладна 7' })] })
all = (await texts('kind=money')).map((x) => x.normalize('NFKC'))
check('оплата постачальнику', all.includes('Оплатив постачальнику «АвтоОпт»: 1 500,00 ₴ (накладна 7)'), all)
const order = { type: 'order', storeId: 's1', supplier: 'АвтоОпт', lines: [{ productId: 'm1', quantity: 2, price: 10 }] }
await sync.push(asOwner, { ops: [put('stockDocs', 'o1', { ...order, status: 'draft' })] })
await sync.push(asOwner, { ops: [put('stockDocs', 'o1', { ...order, status: 'ordered', number: 'ЗМ-1' })] })
await sync.push(asOwner, { ops: [put('stockDocs', 'o1', { ...order, status: 'done', number: 'ЗМ-1', allReceived: true, closedAt: new Date().toISOString() })] })
await sync.push(asOwner, { ops: [put('stockDocs', 'd9', { type: 'receipt', storeId: 's1', status: 'posted', number: 'ПН-9', supplier: 'АвтоОпт', payment: { mode: 'debt' }, lines: [{ productId: 'm1', quantity: 2, price: 10 }] })] })
all = await texts('kind=stock')
check('замовлення: замовив і отримано', all.includes('Замовив товар ЗМ-1 у «АвтоОпт»: 1 позиція на 20,00 ₴') && all.includes('Замовлення ЗМ-1 у «АвтоОпт» отримано'), all)
check('прихід у борг', all.includes('Провів прихід ПН-9 від «АвтоОпт»: 1 позиція на 20,00 ₴, у борг'), all)

// учасник і правила
// працівник — лише посиланням: власник вписує ПІБ і пошту, людина створює пароль (server/members.js)
const invite = await members.createInvite(asOwner, { networkId: nid, lastName: 'Продавець', firstName: 'Іра', email: `m${t}@t.test`, storeIds: ['s1'], preset: null })
member = (await members.acceptInvite({ token: invite.token, password: 'Test12345!' })).user
asMember.user = member
check('учасник без правила журналу — немає доступу', await journal.listJournal(asMember, new URL(`http://x/api/journal?networkId=${nid}`)).then(() => false, (e) => e.status === 403))
await sync.push(asOwner, {
  ops: [{ opId: id(), type: 'put', collection: 'networks', id: nid, data: { ...net, memberIds: [member.id], memberPermissions: { [member.id]: { v: 2, network: { journal: true }, locations: {} } } } }],
})
all = await texts('kind=settings')
check('додав учасника', all.includes('Додав учасника Продавець І.'), all)
check('змінив правила', all.includes('Змінив правила: Продавець І.'), all)
// ціна закупівлі змінилась — запис «Ціна закупівлі …» (бачать лише ті, кому видно ціну закупівлі)
await sync.push(asOwner, { ops: [put('products', 'm2', { name: 'Товар 2', salePrice: 1, purchasePrice: 0.5 })] })
const seen = await list(asMember)
check('з правилом «Бачити журнал дій» — бачить', seen.length >= 2)
check('хто зробив — ім’я', seen.every((e) => e.userName === 'Власник О.'), seen[0])
// аудит 2026-12-13: лише журнал (без правил точок) — лише налаштування мережі; ціни закупівлі, гроші, виручка — ні
check('лише «Журнал дій» — лише налаштування', seen.every((e) => e.kind === 'settings'), seen.map((e) => e.text))

// непрочитані важливі (не свої) — лише видимі
let u = await journal.unreadJournal(asMember, new URL('http://x/api/journal/unread?after=0'))
const own = await journal.unreadJournal(asOwner, new URL('http://x/api/journal/unread?after=0'))
check('учаснику — нові важливі власника (лише видимі)', u.count === seen.filter((e) => e.important).length && u.count >= 2 && u.last > 0, u)
check('власнику свої — не нові', own.count === 0, own)
check('власник бачить ціну закупівлі', (await texts()).some((x) => x.startsWith('Ціна закупівлі «Товар 2»')))

// продавець магазину s1 (без цін закупівлі й постачальників): каса й товари — так, ціна закупівлі, гроші, суми обліку, виручка — ні
const memberNet = (perm) => ({ ...net, memberIds: [member.id], memberPermissions: { [member.id]: { v: 2, network: { journal: true, ...perm.network }, locations: perm.locations } } })
await sync.push(asOwner, { ops: [{ opId: id(), type: 'put', collection: 'networks', id: nid, data: memberNet({ locations: { s1: { sell: true } } }) }] })
let mine = (await list(asMember)).map((e) => e.text)
check('продавець: бачить чек зі знижкою', mine.includes('Чек № 1 на 90,00 ₴ зі знижкою 10,00 ₴ (10%)'), mine)
check('продавець: бачить ціну продажу', mine.some((x) => x.startsWith('Ціна «Хліб»')), mine)
check('продавець: НЕ бачить ціну закупівлі', !mine.some((x) => x.includes('закупівлі')), mine)
check('продавець: НЕ бачить оплат постачальнику', !mine.some((x) => x.includes('постачальник')), mine)
check('продавець: НЕ бачить виручки закритої зміни', !mine.some((x) => x.includes('виручка')), mine)
check('продавець: НЕ бачить сум обліку', !mine.some((x) => x.startsWith('Списав') || x.startsWith('Провів прихід')), mine)
u = await journal.unreadJournal(asMember, new URL('http://x/api/journal/unread?after=0'))
const visibleImportant = (await list(asMember)).filter((e) => e.important).length
check('лічильник = видимі важливі', u.count === visibleImportant, { u, visibleImportant })

// інший магазин — нічого з s1
await sync.push(asOwner, {
  ops: [{ opId: id(), type: 'put', collection: 'networks', id: nid, data: { ...memberNet({ locations: { s2: { sell: true } } }), stores: [...net.stores, { id: 's2', name: 'Магазин 2' }] } }],
})
mine = await list(asMember)
check('чужий магазин: записів каси s1 не видно', !mine.some((e) => e.storeId === 's1'), mine.map((e) => e.text))

// з цінами закупівлі, звітами й постачальниками — видно все
await sync.push(asOwner, {
  ops: [{ opId: id(), type: 'put', collection: 'networks', id: nid, data: memberNet({ network: { suppliers: true }, locations: { s1: { sell: true, purchasePrice: true, reportsAll: true, receipt: true, writeoff: true } } }) }],
})
mine = (await list(asMember)).map((e) => e.text)
check('з правилами: ціна закупівлі', mine.some((x) => x.startsWith('Ціна закупівлі «Товар 2»')), mine)
check('з правилами: оплата постачальнику', mine.some((x) => x.startsWith('Оплатив постачальнику')), mine)
check('з правилами: виручка', mine.some((x) => x.includes('виручка')), mine)
check('з правилами: списання', mine.some((x) => x.startsWith('Списав СП-1')), mine)

await pool.end()
await server.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки журналу пройдено')
process.exit(failed ? 1 : 0)
