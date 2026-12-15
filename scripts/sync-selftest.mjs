/**
 * Перевірка сервера синхронізації від початку до кінця на ОКРЕМІЙ тестовій базі (ebox_selftest):
 * створює базу → запускає другий server.js (PORT 8199) → сценарій через HTTP → прибирає базу.
 * Запуск усередині Railway: railway ssh -s ebox -- node scripts/sync-selftest.mjs
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import pg from 'pg'

const base = process.env.DATABASE_URL
if (!base) throw new Error('немає DATABASE_URL')
const TEST_DB = 'ebox_selftest'
const ownDb = Boolean(process.env.SELFTEST_DB_URL)
const testUrl = process.env.SELFTEST_DB_URL || base.replace(/\/[^/?]+(\?|$)/, `/${TEST_DB}$1`)
const ssl = /\.railway\.internal|localhost/.test(base) ? false : { rejectUnauthorized: false }

async function admin(sql) {
  if (ownDb) return // локальна база вже готова (scripts/sync-selftest-local.mjs)
  const c = new pg.Client({ connectionString: base, ssl })
  await c.connect()
  try {
    await c.query(sql)
  } finally {
    await c.end()
  }
}

const results = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`)
}

const PORT = 8199
const apiRaw = async (path, { token, body, method } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
// реєстрація й вхід з нового пристрою чекають код із пошти (server/email-auth.js): у перевірці сервер віддає код сам
// (MAIL_DEV_ECHO=1, лише без ключів пошти й не на Railway) — і ми одразу його вводимо
const api = async (path, opts = {}) => {
  const r = await apiRaw(path, opts)
  if (!r.json?.needCode || !r.json.devCode) return r
  return apiRaw('/api/auth/verify', { ...opts, token: undefined, body: { ticket: r.json.ticket, code: r.json.devCode, device: opts.body?.device } })
}
const op = (o) => ({ opId: randomUUID(), ...o })
const stockOf = (pull, productId, locationId) => pull.stock.find((s) => s.productId === productId && s.locationId === locationId)?.qty

await admin(`DROP DATABASE IF EXISTS ${TEST_DB}`)
await admin(`CREATE DATABASE ${TEST_DB}`)
const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: testUrl }, stdio: ['ignore', 'pipe', 'pipe'] })
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))
try {
  for (let i = 0; i < 50; i += 1) {
    const r = await fetch(`http://localhost:${PORT}/api/health`).catch(() => null)
    if (r?.ok) break
    await new Promise((r2) => setTimeout(r2, 200))
  }

  // реєстрація: власник (з id з пристрою), учасник, сторонній
  const ownerLegacy = randomUUID()
  const A = await api('/api/auth/register', {
    body: { lastName: 'Власник', firstName: 'Тест', email: 'owner@selftest.test', password: 'Passw0rd!', legacyId: ownerLegacy },
  })
  // аудит 2026-12-06: id з пристрою не приймаємо — інакше можна зайняти id видаленого працівника й успадкувати його доступ
  check('реєстрація: id з пристрою ігнорується, id новий', A.status === 200 && A.json.user.id !== ownerLegacy && !('userCode' in A.json.user))
  const B = await api('/api/auth/register', { body: { lastName: 'Учасник', firstName: 'Тест', email: 'member@selftest.test', password: 'Passw0rd!' } })
  const C = await api('/api/auth/register', { body: { lastName: 'Сторонній', firstName: 'Тест', email: 'stranger@selftest.test', password: 'Passw0rd!' } })
  check('повторна пошта — відмова', (await api('/api/auth/register', { body: { lastName: 'x', firstName: 'y', email: 'owner@selftest.test', password: 'Passw0rd!' } })).status === 409)
  check('вхід з неправильним паролем — відмова', (await api('/api/auth/login', { body: { email: 'owner@selftest.test', password: 'nope1234' } })).status === 401)
  const A2 = await api('/api/auth/login', { body: { email: 'owner@selftest.test', password: 'Passw0rd!' } })
  check('вхід', A2.status === 200 && A2.json.token)
  const a = A.json.token
  let b = B.json.token
  const c = C.json.token
  const aId = A.json.user.id
  let bId = B.json.user.id

  // власник: мережа, магазин, товар, залишок 10
  const net = randomUUID()
  const store = randomUUID()
  const product = randomUUID()
  let r = await api('/api/sync/push', {
    token: a,
    body: {
      ops: [
        op({ type: 'put', collection: 'networks', id: net, data: { id: net, ownerId: aId, memberIds: [], name: 'Тест', stores: [{ id: store, name: 'Магазин' }], warehouses: [] } }),
        op({ type: 'put', collection: 'products', id: product, data: { id: product, networkId: net, name: 'Стартер', unit: 'pcs' } }),
        op({ type: 'stock', v: 2, networkId: net, productId: product, locationId: store, delta: 10 }),
      ],
    },
  })
  check('власник записав мережу, товар і залишок', r.status === 200 && r.json.applied.length === 3 && r.json.rejected.length === 0, JSON.stringify(r.json?.rejected))

  // сторонній: нічого не бачить і не може писати
  r = await api('/api/sync', { token: c })
  check('сторонній не бачить чужу мережу', r.status === 200 && !r.json.records.some((x) => x.id === net) && r.json.stock.length === 0)
  r = await api('/api/sync/push', { token: c, body: { ops: [op({ type: 'stock', networkId: net, productId: product, locationId: store, delta: -5 }), op({ type: 'put', collection: 'products', id: product, data: { id: product, networkId: net, name: 'зламано' } })] } })
  check('сторонній не може змінити залишок і товар', r.json.applied.length === 0 && r.json.rejected.length === 2)

  // запрошень за ID більше немає (вид даних «invitations» сервер не приймає)
  r = await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'invitations', id: randomUUID(), data: { networkId: net, fromUserId: aId, toUserId: bId } })] } })
  check('запрошення за ID більше не приймаються', r.json.applied.length === 0 && r.json.rejected.length === 1)
  // учасник сам себе в мережу не додасть
  r = await api('/api/sync/push', { token: b, body: { ops: [op({ type: 'put', collection: 'networks', id: net, data: { id: net, ownerId: aId, memberIds: [bId], name: 'Тест', stores: [{ id: store, name: 'Магазин' }], warehouses: [] } })] } })
  check('сторонній не додасть себе в мережу', r.json.applied.length === 0)
  // власник додає учасника (лише посиланням, server/members.js): без правил він не отримує нічого, крім самої мережі
  // (server/access.js), з правилами — своє
  const RULES = { productsView: true, sell: true, receipt: true }
  const member = (locations) => ({ id: net, ownerId: aId, memberIds: [bId], memberPermissions: { [bId]: { v: 2, network: {}, locations } }, name: 'Тест', stores: [{ id: store, name: 'Магазин' }], warehouses: [] })
  // новий працівник (рішення власника 2026-12-01): власник вписує ПІБ і пошту → людина за посиланням створює пароль
  const invite = await api('/api/members/invite', { token: a, body: { networkId: net, lastName: 'Учасник', firstName: 'Новий', email: 'staff@selftest.test', storeIds: [store], preset: null } })
  const joined = await api('/api/members/join', { body: { token: invite.json.token, password: 'Passw0rd!' } })
  check('працівник створив пароль за посиланням — він у мережі', joined.status === 200 && joined.json.networkId === net && joined.json.user.staffOf === net, JSON.stringify(joined.json))
  b = joined.json.token
  bId = joined.json.user.id
  r = await api('/api/sync/push', { token: b, body: { ops: [op({ type: 'put', collection: 'networks', id: randomUUID(), data: { ownerId: bId, memberIds: [], name: 'Своя', stores: [], warehouses: [] } })] } })
  check('працівник не створить свій бізнес', r.json.applied.length === 0 && r.json.rejected.length === 1)
  check('посилання одноразове', (await api('/api/members/join', { body: { token: invite.json.token, password: 'Passw0rd!' } })).status === 410)
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'networks', id: net, data: member({}) })] } })
  r = await api('/api/sync', { token: b })
  check('учасник без правил: лише мережа', r.json.records.length === 1 && r.json.records[0].id === net && r.json.stock.length === 0)
  r = await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'networks', id: net, data: member({ [store]: RULES }) })] } })
  check('власник додав учасника', r.json.applied.length === 1, JSON.stringify(r.json?.rejected))
  r = await api('/api/sync', { token: b })
  check('учасник бачить мережу, товар і залишок 10', r.json.records.some((x) => x.id === net) && r.json.records.some((x) => x.id === product) && stockOf(r.json, product, store) === 10)
  check('учасник бачить профіль власника', r.json.users.some((u) => u.id === aId && !u.email))

  // «живий» канал учасника
  const controller = new AbortController()
  let changed = 0
  // токен у адресі сервер не приймає — одноразовий квиток (POST /api/sync/events-ticket)
  const ticket = (await api('/api/sync/events-ticket', { token: b, body: {} })).json.ticket
  const sse = fetch(`http://localhost:${PORT}/api/sync/events?ticket=${encodeURIComponent(ticket)}`, { signal: controller.signal })
    .then(async (res) => {
      for await (const chunk of res.body) if (Buffer.from(chunk).toString().includes('event: changed')) changed += 1
    })
    .catch(() => {})
  await new Promise((r2) => setTimeout(r2, 500))

  // два пристрої власника переносять залишок того самого товару: −1 і −2 → 7; повтор черги не задвоює; рух учасника не діє
  const sale1 = op({ type: 'stock', v: 2, networkId: net, productId: product, locationId: store, delta: -1 })
  const sale2 = op({ type: 'stock', v: 2, networkId: net, productId: product, locationId: store, delta: -2 })
  await Promise.all([api('/api/sync/push', { token: a, body: { ops: [sale1] } }), api('/api/sync/push', { token: a, body: { ops: [sale2] } }), api('/api/sync/push', { token: b, body: { ops: [op({ type: 'stock', v: 2, networkId: net, productId: product, locationId: store, delta: -3 })] } })])
  await api('/api/sync/push', { token: a, body: { ops: [sale1] } })
  r = await api('/api/sync', { token: a })
  check('рухи з двох пристроїв додались, повтор не задвоїв: 7', stockOf(r.json, product, store) === 7, `= ${stockOf(r.json, product, store)}`)
  await new Promise((r2) => setTimeout(r2, 800))
  check('«живий» канал повідомив учасника про зміни', changed > 0, `подій: ${changed}`)
  controller.abort()
  await sse

  // захист: учасник не може змінити власника чи видалити мережу
  r = await api('/api/sync/push', { token: b, body: { ops: [op({ type: 'put', collection: 'networks', id: net, data: { id: net, ownerId: bId, memberIds: [bId], name: 'Моя', stores: [], warehouses: [] } }), op({ type: 'delete', collection: 'networks', id: net })] } })
  check('учасник не змінить власника й не видалить мережу', r.json.applied.length === 0 && r.json.rejected.length === 2)

  // гроші бізнесу (правило мережі «Постачальники»): учасник без правила їх не отримує й не змінює
  const netData = (rules) => ({ id: net, ownerId: aId, memberIds: [bId], memberPermissions: { [bId]: { v: 2, network: rules, locations: { [store]: RULES } } }, name: 'Тест', stores: [{ id: store, name: 'Магазин' }], warehouses: [] })
  const sup = randomUUID()
  const pay = randomUUID()
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'networks', id: net, data: netData({}) })] } })
  r = await api('/api/sync/push', {
    token: a,
    body: {
      ops: [
        op({ type: 'put', collection: 'suppliers', id: sup, data: { id: sup, networkId: net, name: 'Постач' } }),
        op({ type: 'put', collection: 'supplierMoney', id: pay, data: { id: pay, networkId: net, supplierId: sup, kind: 'pay', amount: 100, currency: 'UAH', date: '2026-11-24' } }),
      ],
    },
  })
  check('власник записав постачальника й оплату', r.json.applied.length === 2, JSON.stringify(r.json?.rejected))
  const seen = (x) => new Set(x.json.records.map((y) => y.id))
  r = await api('/api/sync', { token: b })
  check('учасник без правил: картку бачить, грошей — ні', seen(r).has(sup) && !seen(r).has(pay))
  r = await api('/api/sync/push', { token: b, body: { ops: [op({ type: 'put', collection: 'supplierMoney', id: pay, data: { id: pay, networkId: net, supplierId: sup, kind: 'pay', amount: 1, currency: 'UAH', date: '2026-11-24' } }), op({ type: 'delete', collection: 'supplierMoney', id: pay })] } })
  check('учасник без правил грошей не змінить', r.json.applied.length === 0 && r.json.rejected.length === 2)
  check('чужа область — відмова', (await api(`/api/sync?since=0&scope=sup:${net}`, { token: b })).status === 403)
  const cursorB = (await api('/api/sync', { token: b })).json.next
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'networks', id: net, data: netData({ suppliers: true }) })] } })
  r = await api(`/api/sync?since=${cursorB}`, { token: b })
  check('дали «Постачальники» — нова область у переліку', r.json.scopes.includes(`sup:${net}`), JSON.stringify(r.json.scopes))
  r = await api(`/api/sync?since=0&scope=sup:${net}`, { token: b })
  check('за новою областю приходять оплати (і лише вони)', seen(r).has(pay) && r.json.records.length === 1)
  r = await api('/api/sync/push', { token: b, body: { ops: [op({ type: 'put', collection: 'supplierMoney', id: pay, data: { id: pay, networkId: net, supplierId: sup, kind: 'pay', amount: 200, currency: 'UAH', date: '2026-11-24' } })] } })
  check('з правилом оплату змінює', r.json.applied.length === 1, JSON.stringify(r.json?.rejected))
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'networks', id: net, data: netData({}) })] } })
  r = await api('/api/sync', { token: b })
  check('забрали правило — області й записів більше немає', !r.json.scopes.includes(`sup:${net}`) && !seen(r).has(pay))
  check('стороння людина нічого не бачить', !seen(await api('/api/sync', { token: c })).has(sup))

  // pull «після N» — лише нове
  const before = (await api('/api/sync', { token: a })).json.next
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: product, data: { id: product, networkId: net, name: 'Стартер 2' } })] } })
  r = await api(`/api/sync?since=${before}`, { token: b })
  check('pull після N повертає лише зміни', r.json.records.length === 1 && r.json.records[0].data.name === 'Стартер 2')
  const quiet = (await api(`/api/sync?since=${r.json.next}`, { token: b })).json
  check('нічого нового — порожня відповідь без людей (дешевий запасний опит)', quiet.records.length === 0 && quiet.users.length === 0 && quiet.next === r.json.next && quiet.scopes.length > 0, JSON.stringify({ users: quiet.users.length, next: quiet.next }))

  // зміни полів: два пристрої одночасно правлять різні поля того самого товару — обидві зміни лишаються
  const fp = randomUUID()
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: fp, data: { id: fp, networkId: net, name: 'Чай', salePrice: 10, barcode: '111', note: 'старе' } })] } })
  // пристрій 1 бачив старий запис і змінив лише ціну; пристрій 2 — лише назву й прибрав примітку
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: fp, fields: ['salePrice'], data: { id: fp, networkId: net, name: 'Чай', salePrice: 12, barcode: '111', note: 'старе' } })] } })
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: fp, fields: ['name', 'note'], data: { id: fp, networkId: net, name: 'Чай зелений', salePrice: 10, barcode: '111' } })] } })
  const merged = (await api('/api/sync', { token: a })).json.records.find((x) => x.id === fp)?.data
  check('зміни різних полів того самого запису не затирають одна одну', merged?.salePrice === 12 && merged?.name === 'Чай зелений' && !('note' in merged) && merged?.barcode === '111', JSON.stringify(merged))
  // неправильні поля — запис береться цілком, як раніше
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: fp, fields: ['__proto__'], data: { id: fp, networkId: net, name: 'Цілком', salePrice: 1 } })] } })
  const whole = (await api('/api/sync', { token: a })).json.records.find((x) => x.id === fp)?.data
  check('неправильний список полів — запис цілком', whole?.name === 'Цілком' && !('barcode' in whole), JSON.stringify(whole))

  // товари однією пачкою (server/sync.js pushOps): зіпсований товар не пройде сам, решта — так; той самий товар двічі — остання зміна
  {
    const [p1, p2, p3, bad] = Array.from({ length: 4 }, () => randomUUID())
    const put = (id, name, extra = {}) => op({ type: 'put', collection: 'products', id, data: { id, networkId: net, name, ...extra } })
    const from = (await api('/api/sync', { token: a })).json.next
    const twice = put(p3, 'Пачка 3')
    const ops = [put(p1, 'Пачка 1'), put(bad, 'Зіпсований \u0000'), put(p2, 'Пачка 2'), put(p1, 'Пачка 1 нова'), twice, twice]
    r = await api('/api/sync/push', { token: a, body: { ops } })
    check('пачка товарів: зіпсований відхилено, решту збережено', r.json.rejected?.length === 1 && r.json.rejected[0].opId === ops[1].opId && [0, 2, 3, 4].every((i) => r.json.applied.includes(ops[i].opId)), JSON.stringify(r.json))
    const after = (await api(`/api/sync?since=${from}`, { token: b })).json.records.filter((x) => x.collection === 'products')
    check('пачка товарів: порядок і остання зміна', after.map((x) => x.data.name).join('|') === 'Пачка 2|Пачка 1 нова|Пачка 3', after.map((x) => x.data.name).join('|'))
    r = await api('/api/sync/push', { token: a, body: { ops } })
    check('пачка товарів: повтор тієї самої пачки нічого не змінює', r.json.applied.length === 5 && r.json.rejected.length === 1 && (await api(`/api/sync?since=${from}`, { token: b })).json.records.length === after.length, JSON.stringify(r.json))
    r = await api('/api/sync/push', { token: c, body: { ops: [put(p1, 'Чужий'), put(randomUUID(), 'Чужий новий')] } })
    check('пачка товарів: стороння людина в чужу мережу не пише', r.json.applied.length === 0 && r.json.rejected.length === 2)
  }

  // кілька сторінок (по 2000) + залишок, змінений ПІСЛЯ них: курсор не перескакує записи (помилка до 2026-11-19)
  const many = Array.from({ length: 2120 }, () => randomUUID())
  const beforeMany = (await api('/api/sync', { token: b })).json.next
  // шматками по 1000 (сервер приймає до 2000 дій за запит)
  for (let i = 0; i < many.length; i += 1000) {
    const part = many.slice(i, i + 1000)
    r = await api('/api/sync/push', { token: a, body: { ops: part.map((id, k) => op({ type: 'put', collection: 'products', id, data: { id, networkId: net, name: `Товар ${i + k}` } })) } })
  }
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'stock', v: 2, networkId: net, productId: product, locationId: store, delta: 1 })] } })
  const got = new Set()
  let since = beforeMany
  let pages = 0
  for (;;) {
    const page = (await api(`/api/sync?since=${since}`, { token: b })).json
    page.records.forEach((x) => got.add(x.id))
    since = page.next
    pages += 1
    if (!page.more || pages > 10) break
  }
  check('усі записи з кількох сторінок дійшли (залишок не зсуває курсор)', many.every((id) => got.has(id)) && pages >= 2, `сторінок ${pages}, отримано ${many.filter((id) => got.has(id)).length} з ${many.length}`)

  // перше отримання (since=0) — одним запитом; готовий знімок віддається, поки нічого не змінилось, і оновлюється після зміни
  const first = (await api('/api/sync', { token: b })).json
  check('перше отримання — однією сторінкою', !first.more && many.every((id) => first.records.some((x) => x.id === id)), `записів ${first.records.length}, ще: ${first.more}`)
  const again = (await api('/api/sync', { token: b })).json
  check('повторне перше отримання без змін — те саме', again.next === first.next && again.records.length === first.records.length)
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: many[0], data: { id: many[0], networkId: net, name: 'Після знімка' } })] } })
  const fresh = (await api('/api/sync', { token: b })).json
  check('після зміни перше отримання — з нею (знімок оновився)', fresh.next > first.next && fresh.records.find((x) => x.id === many[0])?.data?.name === 'Після знімка')

  // сеанси й вихід
  r = await api('/api/auth/sessions', { token: a })
  check('список пристроїв власника (2 входи)', r.json.sessions.length === 2)
  await api('/api/auth/logout', { token: a, body: {} })
  check('після виходу токен не діє', (await api('/api/me', { token: a })).status === 401)
} finally {
  server.kill()
  await new Promise((r2) => setTimeout(r2, 500))
  await admin(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`).catch((e) => console.error('drop', e.message))
}
const failed = results.filter((x) => !x.ok).length
console.log(`\n${results.length - failed}/${results.length} перевірок пройдено`)
process.exit(failed ? 1 : 0)
