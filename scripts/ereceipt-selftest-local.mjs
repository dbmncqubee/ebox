/**
 * Перевірка електронного чека на ЦЬОМУ комп’ютері (PGlite у пам’яті, Railway не зачіпається):
 * чек за publicId — і з відкритої зміни, і з закритої; без телефону покупця й id людей; чужий / неправильний id — 404.
 * Запуск: node scripts/ereceipt-selftest-local.mjs
 */
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const PORT = 55439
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
const { publicReceiptById } = await import('../server/ereceipt.js')
await migrate()

let failed = 0
const check = (name, ok, extra) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`)
}

const t = Date.now()
const owner = (await signup({ lastName: 'Власник', firstName: 'Олег', email: `e${t}@t.test`, password: 'Test12345!' })).user
const who = { user: owner }
const nid = 'n' + t
const net = {
  id: nid, ownerId: owner.id, memberIds: [], name: 'Мережа', stores: [{ id: 's1', name: 'Магазин 1', address: 'вул. Садова, 1' }], warehouses: [],
  prro: { source: 'dps', units: [{ id: 'u1', storeId: 's1', name: 'Маркет', address: 'м. Київ, вул. Садова, буд. 1', registrars: [{ id: 'reg1', fiscalNumber: '4000000099', name: 'Каса 1' }] }], subject: { name: 'ФОП Тест', taxId: '1234567890' } },
}
const sale = { id: 'r1', publicId: 'AbCdEfGhIjKlMnOpQrStUv', type: 'sale', number: 7, total: 25.9, lines: [{ name: 'Хліб', price: 32.37, quantity: 1, discount: 6.47, cost: 11.5 }], sellerId: owner.id, customer: { id: 'c1', name: 'Анна Коваль', phone: '0671234567' }, createdAt: new Date().toISOString() }
const shift = { id: 'sh1', runtime: 'server', networkId: nid, storeId: 's1', registrarId: 'reg1', mode: 'test', receipts: [sale], service: [] }
let op = 0
await sync.push(who, { ops: [{ opId: `o${op++}`, type: 'put', collection: 'networks', id: nid, data: net }] })
const saveShift = (collection, id, data) => // зміни каси пише лише сервер (server/cash.js) — у тесті кладемо прямо в базу
  pool.query("INSERT INTO records (collection, id, scopes, data, seq) VALUES ($1, $2, $3, $4, nextval('change_seq'))", [collection, id, [`net:${nid}`], JSON.stringify(data)])
await saveShift('shifts', 'reg1', shift)

const got = await publicReceiptById(sale.publicId)
check('чек знайдено (відкрита зміна)', got.receipt.number === 7 && got.receipt.total === 25.9, got.receipt)
check('реквізити продавця', got.place.subject === 'ФОП Тест' && got.place.fiscalNumber === '4000000099' && got.place.taxLine === 'ІД 1234567890', got.place)
check('без телефону покупця, лише ім’я', got.receipt.customer?.name === 'Анна' && !('phone' in got.receipt.customer), got.receipt.customer)
check('без id людей', !('sellerId' in got.receipt))
check('без собівартості', !JSON.stringify(got).includes('"cost"'))
check('режим з зміни', got.receipt.mode === 'test')

// зміну закрито — чек у shiftsHistory
await saveShift('shiftsHistory', 'sh1', { ...shift, closedAt: new Date().toISOString() })
await pool.query("DELETE FROM records WHERE collection = 'shifts' AND id = 'reg1'")
check('чек знайдено (закрита зміна)', (await publicReceiptById(sale.publicId)).receipt.number === 7)

const err = async (id) => publicReceiptById(id).then(() => null, (e) => e.status)
check('чужий id — 404', (await err('ZZZZZZZZZZZZZZZZZZZZZZ')) === 404)
check('неправильний id — 404', (await err("x' OR 1=1 --")) === 404)
// аудит безпеки 2026-12-09: «чек» у зміні, яку надіслав пристрій (не сервер), — не показуємо
const fake = { ...sale, id: 'f1', publicId: 'FakeFakeFakeFakeFake12', total: 99999 }
await saveShift('shiftsHistory', 'shF', { ...shift, id: 'shF', runtime: undefined, receipts: [fake], closedAt: new Date().toISOString() })
check('чек зі зміни від пристрою — 404', (await err(fake.publicId)) === 404)

// е-чек на пошту (власник 2026-12-12): лист від EBox через Resend — тема «адреса з ДПС · ФОП · чек на сума», у листі кнопка на сторінку
// чека, самого чека немає; неправильна пошта — 400; більше 3 листів на чек — 429
const { createServer } = await import('node:http')
const mails = []
const resend = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    mails.push(JSON.parse(raw))
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: 'm' + mails.length }))
  })
})
await new Promise((ok) => resend.listen(0, '127.0.0.1', ok))
Object.assign(process.env, { RESEND_API_KEY: 'test', MAIL_FROM: 'noreply@ebox.org.ua', MAIL_API_BASE: `http://127.0.0.1:${resend.address().port}` })
const { mailReceipt } = await import('../server/ereceipt.js')
const mailErr = (body) => mailReceipt(body).then(() => null, (e) => e.status)
check('пошта з помилкою — 400', (await mailErr({ publicId: sale.publicId, email: 'не-пошта' })) === 400)
await mailReceipt({ publicId: sale.publicId, email: 'Buyer@Example.com' })
const m = mails[0]
check('лист від EBox на пошту покупця', m?.from === 'EBox <noreply@ebox.org.ua>' && m.to?.[0] === 'buyer@example.com')
check('тема — адреса точки з ДПС (не назва магазину в EBox), ФОП, сума', m?.subject === 'м. Київ, вул. Садова, буд. 1 · ФОП Тест · чек на 25,90 ₴')
check('у листі — кнопка на сторінку чека, без самого чека', m?.html.includes(`/#/r/${sale.publicId}`) && !m.html.includes('Хліб'))
await mailReceipt({ publicId: sale.publicId, email: 'b@example.com' })
await mailReceipt({ publicId: sale.publicId, email: 'c@example.com' })
check('четвертий лист на той самий чек — 429', (await mailErr({ publicId: sale.publicId, email: 'd@example.com' })) === 429)
check('чужий чек — 404, лист не йде', (await mailErr({ publicId: 'ZZZZZZZZZZZZZZZZZZZZZZ', email: 'e@example.com' })) === 404 && mails.length === 3)
resend.close()

await pool.end()
await server.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки електронного чека пройдено')
process.exit(failed ? 1 : 0)
