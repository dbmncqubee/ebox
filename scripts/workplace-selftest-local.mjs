/**
 * «Моє робоче місце» (server/workplace.js) на ЦЬОМУ комп’ютері: PGlite у пам’яті, свій server.js, через HTTP. Railway, справжня база
 * й ДПС не зачіпаються. Запуск: node scripts/workplace-selftest-local.mjs
 * Перевіряє: вибір магазину, прив’язаний комп’ютер, мережа магазину (дозволити / сповістити / заборонити), зміна, запит доступу на
 * сьогодні й відповідь власника, хто де працює, права.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55471
const PORT = 8231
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
const SHOP = '91.10.0.1' // зовнішня адреса магазину «Центр»
const HOME = '91.20.0.2'
const api = async (path, { token, body, ip = HOME } = {}) => {
  const res = await fetch(base + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, ...(await res.json().catch(() => ({}))) }
}
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`, KEP_SECRET: 'test-only' },
  stdio: ['ignore', 'ignore', 'pipe'],
})
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))

try {
  for (let i = 0; i < 80; i++) {
    if ((await fetch(`${base}/api/health`).catch(() => null))?.ok) break
    await new Promise((r) => setTimeout(r, 250))
  }
  const password = randomUUID()
  const email = {}
  const person = async (key, lastName) => {
    email[key] = `${key}-${randomUUID()}@t.test`
    return api('/api/auth/register', { body: { lastName, firstName: 'Тест', email: email[key], password, device: { deviceId: `${key}-phone`, deviceName: 'Телефон', deviceType: 'phone' } } })
  }
  const loginOn = (key, deviceId) => api('/api/auth/login', { body: { email: email[key], password, device: { deviceId, deviceName: 'Каса-ПК', deviceType: 'desktop' } } })
  const owner = await person('owner', 'Власник')
  const seller = await person('seller', 'Продавець')
  const free = await person('free', 'Вільний')
  const strict = await person('strict', 'Строгий')
  const stranger = await person('stranger', 'Сторонній')
  const SELL = { sell: true, productsView: true, refund: true, cashierId: 'owner' }
  const network = {
    id: 'n1', ownerId: owner.user.id, memberIds: [seller, free, strict].map((p) => p.user.id), name: 'Форсаж', named: true,
    stores: [{ id: 's1', name: 'Центр' }, { id: 's2', name: 'Захід' }, { id: 's3', name: 'Лівий берег' }], warehouses: [],
    memberPermissions: {
      [seller.user.id]: { v: 2, network: {}, locations: { s1: SELL, s2: SELL } },
      [free.user.id]: { v: 2, outside: 'allow', network: {}, locations: { s1: SELL } },
      [strict.user.id]: { v: 2, outside: 'deny', network: {}, locations: { s1: SELL, s2: SELL } },
    },
  }
  const save = (data) => api('/api/sync/push', { token: owner.token, body: { ops: [{ opId: randomUUID(), type: 'put', collection: 'networks', id: 'n1', data }] } })
  check('мережу збережено', (await save(network)).rejected.length === 0)
  const state = (p, ip) => api('/api/workplace?networkId=n1', { token: p.token, ip })
  const start = (p, storeId, ip, confirmed) => api('/api/workplace/start', { token: p.token, ip, body: { networkId: 'n1', storeId, confirmed } })
  const open = (p, storeId, ip) => api('/api/cash/open', { token: p.token, ip, body: { networkId: 'n1', storeId, registrarId: 'r1' } })
  const notices = async () => (await api('/api/workplace/notices', { token: owner.token })).notices

  /* ---------- вибір ---------- */
  let s = await state(seller)
  check('місця ще немає, мережа магазинів невідома', s.current === null && s.stores.length === 2 && s.stores.every((x) => x.inside === null), s)
  check('стороння людина — відмова', (await state(stranger)).code === 'FORBIDDEN')
  check('магазин без правила «Продавати» — відмова', (await start(seller, 's3')).code === 'FORBIDDEN')
  check('почав роботу в «Центр» (мережа невідома — без питань)', (await start(seller, 's1')).current?.storeId === 's1')
  check('місце запам’яталось', (await state(seller)).current?.storeId === 's1')
  check('каса іншого магазину — відмова', (await open(seller, 's2')).code === 'OTHER_WORKPLACE', await open(seller, 's2'))

  /* ---------- прив’язаний комп’ютер і мережа магазину ---------- */
  const pc = await loginOn('seller', 'pc-1')
  const bound = { ...network, devices: [{ deviceId: 'pc-1', name: 'Каса-ПК', storeId: 's1', registrarId: null, at: new Date().toISOString() }] }
  check('учасник без правила «Каси» не прив’яже', (await api('/api/sync/push', { token: seller.token, body: { ops: [{ opId: randomUUID(), type: 'put', collection: 'networks', id: 'n1', data: bound }] } })).rejected[0]?.code === 'FORBIDDEN')
  await save(bound)
  s = await state(pc, SHOP)
  check('комп’ютер бачить свою прив’язку', s.bound?.storeId === 's1' && s.stores.find((x) => x.storeId === 's1').inside === true, s)
  check('з прив’язаного — лише свій магазин', (await start(pc, 's2', SHOP)).code === 'BOUND')
  check('каса чужого магазину з прив’язаного — відмова', (await open(pc, 's2', SHOP)).code === 'BOUND')
  check('власник з прив’язаного — теж лише свій', (await start({ token: (await loginOn('owner', 'pc-1')).token }, 's2', SHOP)).code === 'BOUND')
  s = await state(seller, SHOP)
  check('телефон у мережі магазину', s.stores.find((x) => x.storeId === 's1').inside === true && s.stores.find((x) => x.storeId === 's2').inside === null, s.stores)
  check('телефон удома — не в мережі', (await state(seller, HOME)).stores.find((x) => x.storeId === 's1').inside === false)

  /* ---------- не в мережі ---------- */
  check('заборонити: почати роботу не з мережі — відмова', (await start(strict, 's1', HOME)).code === 'OUTSIDE')
  check('заборонити: у мережі магазину можна', (await start(strict, 's1', SHOP)).current?.inside === true)
  check('заборонити: каса не з мережі — відмова', (await open(strict, 's1', HOME)).code === 'OUTSIDE')
  check('дозволити: без питань і сповіщень', (await start(free, 's1', HOME)).current?.inside === false && (await notices()).length === 0)
  await start(seller, 's2', HOME)
  check('сповістити: без згоди — питання', (await start(seller, 's1', HOME)).code === 'CONFIRM_OUTSIDE')
  check('сповістити: зі згодою — працює', (await start(seller, 's1', HOME, true)).current?.storeId === 's1')
  let list = await notices()
  check('власнику — сповіщення', list.length === 1 && list[0].kind === 'outside' && list[0].store === 'Центр', list)
  await start(seller, 's2', HOME)
  await start(seller, 's1', HOME, true)
  check('удруге за день — без нового сповіщення', (await notices()).length === 1)
  check('«Зрозуміло» — прибрано', (await api('/api/workplace/answer', { token: owner.token, body: { id: list[0].id, action: 'seen' } })).ok && (await notices()).length === 0)
  check('стороння людина не відповість', (await api('/api/workplace/answer', { token: stranger.token, body: { id: list[0].id, action: 'seen' } })).status === 404)

  /* ---------- зміна ---------- */
  const shift = { id: 'sh1', registrarId: 'r1', networkId: 'n1', storeId: 's1', runtime: 'server', openedBy: seller.user.id, openedAt: new Date().toISOString(), receipts: [] }
  await db.query("INSERT INTO records (collection, id, scopes, data, seq) VALUES ('shifts', 'r1', '{net:n1}', $1, nextval('change_seq'))", [JSON.stringify(shift)])
  check('з відкритою зміною магазину не змінити', (await start(seller, 's2', HOME)).code === 'SHIFT_OPEN' && (await state(seller)).shift?.storeId === 's1')
  await db.query("UPDATE records SET deleted = true WHERE collection = 'shifts' AND id = 'r1'")
  check('зміну закрито — можна', (await start(seller, 's2', HOME)).current?.storeId === 's2')

  /* ---------- запит доступу ---------- */
  const ask = (p, storeId) => api('/api/workplace/request', { token: p.token, body: { networkId: 'n1', storeId, reason: 'Заміняю Андрія' } })
  check('де вже продає — запиту немає', (await ask(seller, 's1')).code === 'ALREADY_ALLOWED')
  check('запит надіслано, удруге — той самий', (await ask(seller, 's3')).status === 'pending' && (await ask(seller, 's3')).status === 'pending')
  list = await notices()
  check('власнику — один запит із причиною', list.length === 1 && list[0].kind === 'request' && list[0].reason === 'Заміняю Андрія' && list[0].store === 'Лівий берег', list)
  check('працівник сам собі не дозволить', (await api('/api/workplace/answer', { token: seller.token, body: { id: list[0].id, action: 'allow' } })).status === 404)
  const before = (await api('/api/sync?since=0', { token: seller.token })).access.n1
  check('власник дозволив', (await api('/api/workplace/answer', { token: owner.token, body: { id: list[0].id, action: 'allow' } })).ok)
  const net = (await api('/api/sync?since=0', { token: owner.token })).records.find((r) => r.collection === 'networks').data
  const temp = net.memberPermissions[seller.user.id].locations.s3
  check('доступ — з правилами свого магазину й до кінця дня', temp?.sell === true && temp.cashierId === 'owner' && Date.parse(temp.until) > Date.now() && Date.parse(temp.until) < Date.now() + 25 * 3600 * 1000, temp)
  check('дані магазину стали видні', (await api('/api/sync?since=0', { token: seller.token })).access.n1 !== before)
  check('тепер там можна почати роботу', (await start(seller, 's3')).current?.storeId === 's3')
  check('працівник бачить відповідь', (await state(seller)).requests[0]?.status === 'approved')
  await save({ ...net, memberPermissions: { ...net.memberPermissions, [seller.user.id]: { ...net.memberPermissions[seller.user.id], locations: { ...net.memberPermissions[seller.user.id].locations, s3: { ...temp, until: new Date(Date.now() - 1000).toISOString() } } } } })
  check('день минув — доступу немає', (await start(seller, 's3')).code === 'FORBIDDEN' && (await state(seller)).stores.length === 2)
  await ask(seller, 's3')
  list = await notices()
  await api('/api/workplace/answer', { token: owner.token, body: { id: list[0].id, action: 'decline' } })
  check('відхилено — доступу немає', (await start(seller, 's3')).code === 'FORBIDDEN' && (await state(seller)).requests.at(-1).status === 'declined')

  /* ---------- хто де працює, журнал ---------- */
  const people = (await api('/api/workplace/now?networkId=n1', { token: owner.token })).people
  check('власник бачить, хто де працює', people.some((p) => p.userId === free.user.id && p.storeId === 's1' && p.device.type === 'phone'), people)
  check('працівник без прав — порожньо', (await api('/api/workplace/now?networkId=n1', { token: seller.token })).people.length === 0)
  const journal = (await api('/api/journal?networkId=n1', { token: owner.token })).entries ?? []
  check('журнал: робота не з мережі магазину', journal.some((e) => /не з мережі цього магазину/.test(e.text) && e.important), journal.slice(0, 3))
} finally {
  server.kill()
  await dbServer.stop().catch(() => {})
  await db.close().catch(() => {})
}
console.log(`\n${total - failed}/${total} перевірок пройдено`)
process.exit(failed ? 1 : 0)
