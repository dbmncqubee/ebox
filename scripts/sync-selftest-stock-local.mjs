/**
 * Залишки й документи «Обліку» на сервері (server/stock.js, server/access.js, server/sync.js) на ЦЬОМУ комп’ютері: PGlite у пам’яті,
 * свій server.js, через HTTP. Railway і справжня база не зачіпаються. Запуск: node scripts/sync-selftest-stock-local.mjs
 * Перевіряє (власник 2026-12-12): інвентаризація з продажем під час підрахунку; скасування переміщення «в дорозі» й повернення
 * товару; точку з переміщенням у дорозі не прибрати; проведений документ не переписує ніхто (і власник); списання / відправлення
 * понад залишок — відмова (з «Продавати товар, якого немає» — лише до нуля); два списання останнього товару одночасно.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55477
const PORT = 8233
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
// код із пошти сервер віддає сам (MAIL_DEV_ECHO=1)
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
  const owner = await api('/api/auth/register', null, { lastName: 'Власник', firstName: 'Тест', email: `${randomUUID()}@t.test`, password: randomUUID() })
  const push = async (...ops) => api('/api/sync/push', owner.token, { ops: ops.map((o) => ({ opId: randomUUID(), ...o })) })
  const put = (collection, data, fields) => ({ type: 'put', collection, id: data.id, data, ...(fields ? { fields } : {}) })
  const pull = async () => api('/api/sync?since=0', owner.token)
  const find = (res, collection, recordId) => res.records.find((r) => r.collection === collection && r.id === recordId)?.data ?? null
  const qty = async (productId, locationId) => (await pull()).stock.find((s) => s.productId === productId && s.locationId === locationId)?.qty ?? 0
  const passes = (r) => r.rejected.length === 0 && r.applied.length > 0
  const fails = (r) => r.applied.length === 0 && r.rejected.length > 0 && r.rejected.every((x) => x.code === 'FORBIDDEN')
  const move = (productId, locationId, delta) => ({ type: 'stock', v: 2, networkId: 'n1', productId, locationId, delta })
  const setQty = async (productId, locationId, value) => push(move(productId, locationId, value - (await qty(productId, locationId))))

  const network = {
    id: 'n1',
    ownerId: owner.user.id,
    memberIds: [],
    name: 'Мережа',
    named: true,
    currencies: [],
    stores: [{ id: 's1', name: 'Центр' }, { id: 's2', name: 'Захід', sellAtZero: true }, { id: 's3', name: 'Схід' }],
    warehouses: [{ id: 'w1', name: 'Склад' }],
    links: [],
  }
  const product = (id, name) => ({ id, networkId: 'n1', name, unit: 'pcs', purchasePrice: 10, purchaseCurrency: 'UAH', salePrice: 20, photos: [] })
  const now = '2026-12-12T10:00:00.000Z'
  const line = (productId, quantity, x = {}) => ({ productId, name: productId === 'p1' ? 'Олива' : productId === 'p2' ? 'Чай' : 'Кава', unit: 'pcs', quantity, price: 10, currency: 'UAH', ...x })
  const doc = (x) => ({ networkId: 'n1', seq: null, number: null, createdAt: now, updatedAt: now, ...x })

  check('власник записав мережу й товари', passes(await push(put('networks', network), put('products', product('p1', 'Олива')), put('products', product('p2', 'Чай')), put('products', product('p3', 'Кава')))))

  /* ---------- 1. інвентаризація: продаж під час підрахунку ---------- */
  await setQty('p1', 's1', 5)
  await setQty('p2', 's1', 4)
  await setQty('p3', 's1', 2)
  // 10:00 порахували 5 (облік тоді — 5); до проведення продали 2 → на полиці 3
  const draft = doc({ id: 'inv1', storeId: 's1', type: 'inventory', status: 'draft', mode: 'full', lines: [line('p1', 5, { expected: 5, countedAt: now }), line('p2', 1, { expected: 4, countedAt: now })] })
  check('чернетка інвентаризації', passes(await push(put('stockDocs', draft))))
  await push(move('p1', 's1', -2), move('p2', 's1', -4)) // продажі під час підрахунку
  // давня чернетка / рядок без countedAt: облік пристрою застарів (пристрій думав 9) — сервер бере свій залишок зараз
  const posted = { ...draft, status: 'posted', number: 'ІН-1', seq: 1, postedAt: now, lines: [...draft.lines, line('p3', 0, { expected: 9 })] }
  check('інвентаризацію проведено', passes(await push(put('stockDocs', posted))))
  check('продане під час підрахунку лишилось проданим: 5 пораховано − 2 продано = 3', (await qty('p1', 's1')) === 3, await qty('p1', 's1'))
  check('після підрахунку продали більше, ніж нарахували: не нижче нуля', (await qty('p2', 's1')) === 0, await qty('p2', 's1'))
  check('рядок без countedAt (не порахований у повній) — рівно факт 0', (await qty('p3', 's1')) === 0, await qty('p3', 's1'))
  const invSaved = find(await pull(), 'stockDocs', 'inv1')
  check('…облік такого рядка — залишок сервера в мить проведення (2), а не застарілий пристрою (9)', invSaved.lines.find((l) => l.productId === 'p3').expected === 2, invSaved.lines)
  // «Кількість» у картці товару: пристрій бачив 3, а насправді вже 1 (продали на іншій касі) — ставимо 7, має стати 7
  await setQty('p1', 's1', 1)
  check('«Кількість у картці»: проведена інвентаризація одного товару', passes(await push(put('stockDocs', doc({ id: 'inv2', storeId: 's1', type: 'inventory', status: 'posted', number: 'ІН-2', seq: 2, mode: 'partial', postedAt: now, reason: 'Зміна кількості в картці товару', lines: [line('p1', 7, { expected: 3 })] })))))
  check('…залишок рівно 7 (а не 7 − 3 + 1)', (await qty('p1', 's1')) === 7, await qty('p1', 's1'))

  /* ---------- 2. проведений документ не переписує ніхто — і власник ---------- */
  await setQty('p1', 's1', 10)
  const wo = doc({ id: 'wo1', storeId: 's1', type: 'writeoff', status: 'posted', number: 'СП-1', seq: 1, postedAt: now, reason: 'Брак', lines: [line('p1', 2)] })
  check('списання 2 проведено', passes(await push(put('stockDocs', wo))) && (await qty('p1', 's1')) === 8)
  // другий пристрій власника ще з чернеткою: інші рядки, стан «чернетка»
  check('застаріла чернетка з іншого пристрою власника — відмова', fails(await push(put('stockDocs', { ...wo, status: 'draft', number: null, seq: null, lines: [line('p1', 5)] }))))
  check('…і лише рядки (поле lines) — відмова', fails(await push(put('stockDocs', { ...wo, lines: [line('p1', 5)] }, ['lines', 'updatedAt']))))
  const woSaved = find(await pull(), 'stockDocs', 'wo1')
  check('…документ і залишок як були', woSaved.status === 'posted' && woSaved.lines[0].quantity === 2 && (await qty('p1', 's1')) === 8, woSaved)
  check('той самий проведений документ ще раз — приймається, руху вдруге немає', passes(await push(put('stockDocs', { ...wo, updatedAt: '2026-12-12T11:00:00.000Z' }))) && (await qty('p1', 's1')) === 8)
  check('проведений документ — назад у чернетку не можна', fails(await push(put('stockDocs', { ...wo, status: 'draft' }))))

  /* ---------- 3. списання й відправлення понад залишок ---------- */
  await setQty('p2', 's1', 3)
  const big = await push(put('stockDocs', doc({ id: 'wo2', storeId: 's1', type: 'writeoff', status: 'posted', number: 'СП-2', seq: 2, postedAt: now, reason: 'Брак', lines: [line('p2', 5)] })))
  check('списати 5, коли є 3, — відмова «залишок лише 3»', fails(big) && /залишок лише 3/.test(big.rejected[0]?.message ?? ''), big.rejected)
  check('…залишок 3, документа немає', (await qty('p2', 's1')) === 3 && !find(await pull(), 'stockDocs', 'wo2'))
  check('повернення постачальнику понад залишок — теж відмова', fails(await push(put('stockDocs', doc({ id: 'sr1', storeId: 's1', type: 'supplierReturn', status: 'posted', number: 'ПВ-1', seq: 1, postedAt: now, supplier: 'Постач', refund: 'cash', lines: [line('p2', 4)] })))))
  // видаткова накладна покупцю (продаж оптом, 2026-12-18): мінус від залишку, понад залишок — відмова; оплата покупця — запис мережі
  const sale = (id, quantity) => doc({ id, storeId: 's1', type: 'sale', status: 'posted', number: `ВН-${id}`, seq: 1, postedAt: now, customerId: 'c1', customer: 'ФОП Коваль', priceMode: 'wholesale', payment: { mode: 'debt' }, dueDate: '2026-12-30', lines: [line('p2', quantity, { price: 18 })] })
  check('видаткова накладна понад залишок — відмова', fails(await push(put('stockDocs', sale('vn1', 4)))) && (await qty('p2', 's1')) === 3)
  check('видаткова накладна на 1 — проведена, залишок 2', passes(await push(put('stockDocs', sale('vn2', 1)))) && (await qty('p2', 's1')) === 2, await qty('p2', 's1'))
  check('…ціна продажу в накладній збереглась', find(await pull(), 'stockDocs', 'vn2')?.lines[0].price === 18)
  check('оплата покупця за накладною записується', passes(await push(put('customerMoney', { id: 'cm1', networkId: 'n1', customerId: 'c1', customerName: 'Петро', kind: 'pay', amount: 10, method: 'bank', date: '2026-12-18', createdAt: now }))))
  await setQty('p2', 'w1', 2)
  const tooMuch = await push(put('stockDocs', doc({ id: 'tr0', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's1', fromName: 'Склад', toName: 'Центр', number: 'ПМ-1', seq: 1, sentAt: now, lines: [line('p2', 3)] })))
  check('склад: відправити 3, коли є 2, — відмова', fails(tooMuch) && (await qty('p2', 'w1')) === 2, tooMuch.rejected)
  await setQty('p2', 's2', 3)
  check('«Продавати товар, якого немає» увімкнено: списання 5 з 3 приймається', passes(await push(put('stockDocs', doc({ id: 'wo3', storeId: 's2', type: 'writeoff', status: 'posted', number: 'СП-1', seq: 1, postedAt: now, reason: 'Брак', lines: [line('p2', 5)] })))))
  check('…але залишок не в мінус: 0', (await qty('p2', 's2')) === 0, await qty('p2', 's2'))
  // переміщення — завжди не більше залишку, навіть із «Продавати товар, якого немає» (інакше отримувач отримав би товар «нізвідки»)
  await setQty('p2', 's2', 2)
  const zeroSend = await push(put('stockDocs', doc({ id: 'tr9', storeId: 's2', type: 'transfer', status: 'sent', fromId: 's2', toId: 's1', fromName: 'Захід', toName: 'Центр', number: 'ПМ-9', seq: 9, sentAt: now, lines: [line('p2', 5)] })))
  check('«Продавати товар, якого немає»: перемістити 5, коли є 2, — відмова', fails(zeroSend) && (await qty('p2', 's2')) === 2, zeroSend.rejected)
  // два списання останнього товару одночасно (два пристрої): одне проходить, друге — відмова
  await setQty('p3', 's3', 1)
  const one = (id) => api('/api/sync/push', owner.token, { ops: [{ opId: randomUUID(), ...put('stockDocs', doc({ id, storeId: 's3', type: 'writeoff', status: 'posted', number: null, seq: null, postedAt: now, reason: 'Брак', lines: [line('p3', 1)] })) }] })
  const [a, b] = await Promise.all([one('wo4'), one('wo5')])
  check('два списання останнього одночасно: одне пройшло, друге — відмова', [a, b].filter(passes).length === 1 && [a, b].filter(fails).length === 1, [a.rejected, b.rejected])
  check('…залишок 0, не −1', (await qty('p3', 's3')) === 0, await qty('p3', 's3'))

  /* ---------- 4. переміщення «в дорозі»: скасувати, повернути товар ---------- */
  await setQty('p1', 'w1', 10)
  await setQty('p1', 's1', 0)
  const tr = doc({ id: 'tr1', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's1', fromName: 'Склад', toName: 'Центр', number: 'ПМ-2', seq: 2, sentAt: now, lines: [line('p1', 3)] })
  check('відправлено 3 зі складу', passes(await push(put('stockDocs', tr))) && (await qty('p1', 'w1')) === 7)
  check('власник не видаляє переміщення «в дорозі» (товар загубився б)', fails(await push({ type: 'delete', collection: 'stockDocs', id: 'tr1' })))
  // точку з переміщенням у дорозі не прибрати — ні отримувача, ні відправника
  const noCentre = await push(put('networks', { ...network, stores: network.stores.filter((s) => s.id !== 's1'), archive: [{ kind: 'stores', item: network.stores[0], links: [], unitIds: [], archivedAt: now }] }))
  check('отримувача з переміщенням у дорозі — не в архів: «Спершу прийміть або скасуйте переміщення № ПМ-2»', fails(noCentre) && noCentre.rejected[0].message === 'Спершу прийміть або скасуйте переміщення № ПМ-2', noCentre.rejected)
  check('відправника (склад) — теж не видалити', fails(await push(put('networks', { ...network, warehouses: [], deletedPlaces: ['w1'] }))))
  check('скасувати з іншими кількостями не можна — повертається саме надіслане', passes(await push(put('stockDocs', { ...tr, status: 'cancelled', cancelledAt: now, lines: [line('p1', 30)] }))))
  check('…товар повернувся відправнику: 10, отримувач — 0', (await qty('p1', 'w1')) === 10 && (await qty('p1', 's1')) === 0, [await qty('p1', 'w1'), await qty('p1', 's1')])
  const cancelled = find(await pull(), 'stockDocs', 'tr1')
  check('…документ лишився: «скасовано», рядки як надіслали', cancelled.status === 'cancelled' && cancelled.lines[0].quantity === 3 && cancelled.number === 'ПМ-2', cancelled)
  check('скасоване не приймають', fails(await push(put('stockDocs', { ...cancelled, status: 'received', receivedAt: now }))) && (await qty('p1', 's1')) === 0)
  check('скасоване вдруге — руху немає', (await push(put('stockDocs', { ...cancelled, updatedAt: '2026-12-12T12:00:00.000Z' }))).applied.length === 1 && (await qty('p1', 'w1')) === 10)
  check('після скасування точку можна в архів', passes(await push(put('networks', { ...network, stores: network.stores.filter((s) => s.id !== 's1'), archive: [{ kind: 'stores', item: network.stores[0], links: [], unitIds: [], archivedAt: now }] }))))
  // прийняте не скасовують
  await push(put('networks', network))
  const tr2 = doc({ id: 'tr2', storeId: 'w1', type: 'transfer', status: 'sent', fromId: 'w1', toId: 's3', fromName: 'Склад', toName: 'Схід', number: 'ПМ-3', seq: 3, sentAt: now, lines: [line('p1', 2)] })
  await push(put('stockDocs', tr2))
  check('прийнято 2', passes(await push(put('stockDocs', { ...tr2, status: 'received', receivedAt: now }))) && (await qty('p1', 's3')) === 2)
  check('прийняте не скасовують', fails(await push(put('stockDocs', { ...tr2, status: 'cancelled', cancelledAt: now }))) && (await qty('p1', 'w1')) === 8)

  /* ---------- 5. одиниці виміру (власник 2026-12-12): штуки — лише цілі, кг — до грама (src/lib/units) ---------- */
  await push(put('products', { ...product('p4', 'Сир'), unit: 'kg' }))
  await setQty('p1', 's3', 10)
  await setQty('p4', 's3', 1)
  const unitDoc = (id, lines, x = {}) => doc({ id, storeId: 's3', type: 'writeoff', status: 'posted', number: null, seq: null, postedAt: now, reason: 'Брак', lines, ...x })
  const half = await push(put('stockDocs', unitDoc('u1', [line('p1', 1.5)])))
  check('списання 1,5 шт — відмова «“Олива”: штуки — лише цілі числа»', fails(half) && half.rejected[0]?.message === '«Олива»: штуки — лише цілі числа' && (await qty('p1', 's3')) === 10, half.rejected)
  // одиниця — з каталогу, а не з рядка пристрою
  check('…і з «кг» у рядку штучного товару — теж', fails(await push(put('stockDocs', unitDoc('u2', [line('p1', 1.5, { unit: 'kg' })])))))
  check('чернетка приходу з 2,5 шт — теж відмова', fails(await push(put('stockDocs', unitDoc('u3', [line('p1', 2.5)], { type: 'receipt', status: 'draft', postedAt: null })))))
  const cheese = await push(put('stockDocs', unitDoc('u4', [line('p4', 0.122, { name: 'Сир', unit: 'kg' })])))
  check('списання 0,122 кг — приймається, залишок 0,878', passes(cheese) && (await qty('p4', 's3')) === 0.878, [cheese.rejected, await qty('p4', 's3')])
  check('0,1225 кг — відмова «не більше 3 знаків після коми (грами)»', /не більше 3 знаків після коми \(грами\)/.test((await push(put('stockDocs', unitDoc('u5', [line('p4', 0.1225, { name: 'Сир', unit: 'kg' })])))).rejected[0]?.message ?? ''))
  // прийнято в переміщенні — теж цілими
  const trU = doc({ id: 'tr-u', storeId: 's3', type: 'transfer', status: 'sent', fromId: 's3', toId: 's1', fromName: 'Схід', toName: 'Центр', number: 'ПМ-7', seq: 7, sentAt: now, lines: [line('p1', 2)] })
  check('переміщення 2 шт надіслано', passes(await push(put('stockDocs', trU))))
  check('«прийнято» 1,5 шт — відмова', fails(await push(put('stockDocs', { ...trU, status: 'received', receivedAt: now, lines: [line('p1', 2, { received: 1.5 })] }))))
  check('«прийнято» 1 шт — приймається', passes(await push(put('stockDocs', { ...trU, status: 'received', receivedAt: now, lines: [line('p1', 2, { received: 1 })] }))))
  // синхронізація під навантаженням (аудит 2026-12-13): документ і залишок пишуться, поки інший пристрій читає — курсор не
  // перескакує жодного запису (раніше записи й залишки читались двома запитами, і записане між ними губилось)
  {
    const COUNT = 60
    const got = new Set()
    let since = (await pull()).next
    let writing = true
    const writer = (async () => {
      for (let i = 0; i < COUNT; i++) await push(put('stockDocs', doc({ id: `gap${i}`, storeId: 's1', type: 'receipt', status: 'posted', number: `ПН-${900 + i}`, seq: 900 + i, postedAt: now, lines: [line('p1', 1)] })))
      writing = false
    })()
    const read = async () => {
      const r = await api(`/api/sync?since=${since}`, owner.token)
      for (const x of r.records) got.add(x.id)
      since = r.next
      return r.records.length
    }
    while (writing) await Promise.all([read()])
    await writer
    while (await read());
    const lost = Array.from({ length: COUNT }, (_, i) => `gap${i}`).filter((x) => !got.has(x))
    check('читання під час запису: жоден документ не пропущено', lost.length === 0, lost)
  }

  // старі документи (давні, з першого входу власника) з «1,5 шт» не ламаються: провести їх можна, рядки ті самі
  const legacy = unitDoc('u6', [line('p1', 1.5)], { status: 'draft', postedAt: null })
  check('давня чернетка з 1,5 шт (history) записалась', passes(await push({ ...put('stockDocs', legacy), history: true })))
  check('…і проводиться з тими самими рядками', passes(await push(put('stockDocs', { ...legacy, status: 'posted', postedAt: now }))))
} finally {
  server.kill()
  await new Promise((r) => setTimeout(r, 300))
  await dbServer.stop()
  await db.close()
}
console.log(`\n${total - failed}/${total} перевірок пройдено`)
process.exit(failed ? 1 : 0)
