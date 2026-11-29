// Перевірка «ФОП мережі» (server/fops.js, lib/fop-core): локальний сервер EBox + PGlite + тестова ДПС (scripts/fake-dps.mjs).
//   node scripts/server-fops-selftest.mjs
// Власник підключає ФОП сестри (працівниця з ключем КЕП) → вона дає згоду → сервер бере її каси з ДПС її ключем →
// її ГО прив’язано до «Ринку» → там продають від її імені (підпис її ключем), а власник без реєстрації касиром її ФОП —
// на «Касі без ПРРО»; запис prro зі старого знімка не стирає її кас; відключення з відкритою зміною — відмова; після Z — так;
// згода й відключення самою людиною — лише паролем; правило «ФОП мережі» в працівника; звільнили — ФОП відключився;
// ключ з іншим РНОКПП — ФОП відключився.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'

import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DPS_PORT = 8796
const DB_PORT = 55442
const API_PORT = 8097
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
    DPS_CABINET_API: `http://localhost:${DPS_PORT}/cabinet`,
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
const OWNER = 'owner'
const ok = (t) => console.log(`✓ ${t}`)
const key = (owner, taxId) => ({ info: { owner, taxId, issuer: 'Тест' }, material: { data: 'data:application/octet-stream;base64,AAAA', password: 'x', certData: null } })
const pull = async (token, networkId) => {
  const { records } = await api(token, 'GET', '/api/sync?since=0')
  return records.find((r) => r.collection === 'networks' && r.id === networkId)?.data
}

try {
  for (let i = 0; i < 50; i++) {
    try {
      await api(null, 'GET', '/api/health')
      break
    } catch {
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  const owner = await api(null, 'POST', '/api/auth/register', { email: 'owner@fop.local', lastName: 'Власник', firstName: 'Олег', password: 'Test-12345' })
  const sister = await api(null, 'POST', '/api/auth/register', { email: 'sister@fop.local', lastName: 'Шевчук', firstName: 'Ірина', password: 'Test-12345' })
  const seller = await api(null, 'POST', '/api/auth/register', { email: 'seller@fop.local', lastName: 'Продавець', firstName: 'Петро', password: 'Test-12345' })
  await api(owner.token, 'POST', '/api/kep', key('ВЛАСНИК ОЛЕГ ІВАНОВИЧ', '3012345678'))
  const networkId = 'net-fops'
  const network = {
    id: networkId,
    name: 'Мережа',
    ownerId: owner.user.id,
    memberIds: [sister.user.id, seller.user.id],
    stores: [
      { id: 's1', name: 'Центр', address: 'м. Київ, вул. Центральна, 1' },
      { id: 's2', name: 'Ринок', address: 'м. Київ, вул. Ринкова, 5' },
    ],
    warehouses: [],
    memberPermissions: {
      [sister.user.id]: { v: 2, network: {}, locations: { s2: { sell: true } } },
      // продавець «Ринку» продає від імені сестри (ключ ФОП)
      [seller.user.id]: { v: 2, network: {}, locations: { s2: { sell: true, cashierId: 'owner' } } },
    },
    prro: {
      source: 'dps',
      subject: { name: 'ФОП Власник', taxId: '3012345678' },
      cashiers: [{ id: 'cashier-3012345678', taxId: '3012345678' }],
      units: [{ id: 'go-own', storeId: 's1', name: 'Центр', address: 'м. Київ, вул. Центральна, 1', tin: '3012345678', orgName: 'ФОП Власник', registrars: [{ id: 'prro-4000000001', fiscalNumber: '4000000001', name: 'Каса Центр', mode: 'test' }] }],
    },
  }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-net', type: 'put', collection: 'networks', id: networkId, data: network }] })
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-p1', type: 'put', collection: 'products', id: 'p1', data: { id: 'p1', networkId, name: 'Товар', unit: 'pcs', salePrice: 100 } }] })

  // без ключа КЕП підключити не можна
  await assert.rejects(api(owner.token, 'POST', '/api/fops', { action: 'add', networkId, userId: sister.user.id }), (e) => e.code === 'NO_KEP')
  const before = await api(owner.token, 'POST', '/api/fops', { action: 'people', networkId })
  assert.equal(before.people.find((p) => p.userId === sister.user.id).hasKey, false)
  await api(sister.token, 'POST', '/api/kep', key('ШЕВЧУК ІРИНА ОЛЕГІВНА', '2900011122'))
  // лише власник
  await assert.rejects(api(seller.token, 'POST', '/api/fops', { action: 'add', networkId, userId: sister.user.id }), (e) => e.status === 403)
  const { fop } = await api(owner.token, 'POST', '/api/fops', { action: 'add', networkId, userId: sister.user.id })
  assert.equal(fop.name, 'ФОП Шевчук Ірина Олегівна')
  assert.equal(fop.consentAt, null)
  ok('власник підключив ФОП сестри (лише з її ключем КЕП) — чекає на її згоду')

  // без згоди — ні ДПС, ні підпису
  await assert.rejects(api(owner.token, 'POST', '/api/fops', { action: 'sync', networkId, fopId: fop.id }), (e) => e.code === 'NO_CONSENT')
  await assert.rejects(api(owner.token, 'POST', '/api/fops', { action: 'answer', networkId, fopId: fop.id, allow: true }), (e) => e.status === 403)

  // ДПС сестри: ГО за адресою «Ринку» з однією касою, касири — вона сама
  await fetch(`http://localhost:${DPS_PORT}/__objects`, {
    method: 'POST',
    body: JSON.stringify({
      objects: [{ TaxObjGuid: 'sis-1', Name: 'Магазин', Address: 'м. Київ, вул. Ринкова, 5', Tin: '2900011122', OrgName: 'ФОП Шевчук І. О.', TransactionsRegistrars: [{ NumFiscal: 4000000002, NumLocal: 1, Name: 'Каса Ринок' }] }],
      operators: [{ RegNum: '2900011122', SubjectKeyId: 'k1', ChiefCashier: true }],
    }),
  })
  await assert.rejects(api(sister.token, 'POST', '/api/fops', { action: 'answer', networkId, fopId: fop.id, allow: true, password: 'wrong-pass' }), (e) => e.code === 'WRONG_PASSWORD')
  const agreed = await api(sister.token, 'POST', '/api/fops', { action: 'answer', networkId, fopId: fop.id, allow: true, password: 'Test-12345' })
  assert.ok(agreed.fop.consentAt && agreed.fop.syncedAt, agreed.warning)
  let net = await pull(owner.token, networkId)
  const sisUnit = net.prro.units.find((u) => u.id === 'go-sis-1')
  assert.equal(sisUnit.fopId, fop.id)
  assert.equal(sisUnit.storeId, 's2', 'ГО сестри сама стала на «Ринок» за адресою')
  assert.ok(net.prro.units.some((u) => u.id === 'go-own' && u.storeId === 's1'), 'каси власника на місці')
  assert.ok(net.prro.cashiers.some((c) => c.id === `${fop.id}:cashier-2900011122`))
  ok('сестра дала згоду паролем (без пароля — ні) → сервер узяв її каси з ДПС її ключем; ГО стала на «Ринок» за адресою, каси власника не змінились')

  // продаж у «Ринку»: продавець від імені ФОП сестри
  const st = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s2`)
  assert.equal(st.cashier.cashierId, 'owner')
  assert.equal(st.cashier.name, 'Шевчук І. О.')
  assert.deepEqual(st.registers.map((r) => r.registrarId), ['prro-4000000002'])
  const sisSt = await api(sister.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s2`)
  assert.equal(sisSt.cashier.name, 'Шевчук І. О.')
  // власник не касир ФОП сестри — у її магазині «Каса без ПРРО»
  const ownSt = await api(owner.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s2`)
  assert.equal(ownSt.cashier.cashierId, 'local')
  // а в «Центрі» — як і раніше, від свого ФОП
  const ownCenter = await api(owner.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(ownCenter.cashier.cashierId, 'owner')
  assert.equal(ownCenter.cashier.name, 'Власник О. І.')
  ok('«Ринок»: продавець і сестра — від імені ФОП сестри (її ключ); власник там — «Каса без ПРРО», у «Центрі» — свій ФОП')

  const base = { networkId, storeId: 's2', registrarId: 'prro-4000000002' }
  const shift = await api(seller.token, 'POST', '/api/cash/open', base)
  assert.equal(shift.shift.cashierName, 'Шевчук І. О.')
  const sale = await api(seller.token, 'POST', '/api/cash/receipt', {
    ...base,
    receipt: { id: 'r1', type: 'sale', method: 'cash', total: 100, payments: { cash: 100, card: 0 }, lines: [{ productId: 'p1', name: 'Товар', unit: 'pcs', quantity: 1, price: 100, total: 100 }] },
  })
  assert.ok(sale.receipt.fiscalNumber, 'тестовий фіскальний чек у ДПС')
  ok(`зміна й чек на касі ФОП сестри (ФН ${sale.receipt.fiscalNumber})`)

  // власник пише prro зі старого знімка (без кас сестри) — її каси не зникають; режим каси сестри власник змінити може
  const stale = { ...network, prro: { ...network.prro, units: network.prro.units.map((u) => ({ ...u, registrars: u.registrars.map((r) => ({ ...r, mode: 'off' })) })) } }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-stale', type: 'put', collection: 'networks', id: networkId, data: stale }] })
  net = await pull(owner.token, networkId)
  assert.ok(net.prro.units.some((u) => u.id === 'go-sis-1' && u.storeId === 's2'), 'каси сестри на місці')
  assert.ok(net.fops?.length === 1, 'fops пише лише сервер')
  const withMode = { ...net, prro: { ...net.prro, units: net.prro.units.map((u) => (u.id === 'go-sis-1' ? { ...u, registrars: u.registrars.map((r) => ({ ...r, mode: 'production' })) } : u)) }, fops: [] }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-mode', type: 'put', collection: 'networks', id: networkId, data: withMode }] })
  net = await pull(owner.token, networkId)
  assert.equal(net.prro.units.find((u) => u.id === 'go-sis-1').registrars[0].mode, 'production')
  assert.equal(net.fops.length, 1, 'з пристрою fops не стерти')
  ok('запис зі старого знімка не стирає кас сестри; режим її каси власник змінює, а список ФОП — лише сервер')

  // дохід і ліміт ФОП сестри: Z-звіти її кас з ДПС і група з кабінету — її ключем на сервері; бачить лише власник
  const year = new Date().getFullYear()
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })
  await fetch(`http://localhost:${DPS_PORT}/__objects`, {
    method: 'POST',
    body: JSON.stringify({
      objects: [{ TaxObjGuid: 'sis-1', Name: 'Магазин', Address: 'м. Київ, вул. Ринкова, 5', Tin: '2900011122', OrgName: 'ФОП Шевчук І. О.', TransactionsRegistrars: [{ NumFiscal: 4000000002, NumLocal: 1, Name: 'Каса Ринок' }] }],
      operators: [{ RegNum: '2900011122', SubjectKeyId: 'k1', ChiefCashier: true }],
      zreps: [
        { registrar: 4000000002, shiftId: 11, date: `${year}-01-01`, realiz: 5000000, ret: 0 },
        { registrar: 4000000002, shiftId: 12, date: today, realiz: 900000, ret: 100000 },
      ],
      cards: { 2900011122: { group: 2 } },
    }),
  })
  await assert.rejects(api(seller.token, 'POST', '/api/fops', { action: 'tax', networkId, fopId: fop.id }), (e) => e.status === 403)
  let tax
  for (let i = 0; i < 10 && !tax?.done; i++) tax = await api(owner.token, 'POST', '/api/fops', { action: 'tax', networkId, fopId: fop.id })
  assert.ok(tax.done, 'дохід прочитано')
  assert.equal(tax.total, 5800000)
  assert.equal(tax.tax.group, '2', 'група з кабінету ДПС')
  net = await pull(owner.token, networkId)
  assert.equal(net.fopTax[fop.id].income, 5800000)
  assert.equal(net.fopTax[fop.id].year, year)
  // доходи двох ФОП разом (сторінка питає всіх одразу) — жоден підсумок не затерто
  await Promise.all([OWNER, fop.id].map((fopId) => api(owner.token, 'POST', '/api/fops', { action: 'tax', networkId, fopId, refresh: true })))
  net = await pull(owner.token, networkId)
  assert.ok(net.fopTax.owner && net.fopTax[fop.id]?.group === '2', 'обидва підсумки на місці')
  const sellerNet = await pull(seller.token, networkId)
  assert.equal(sellerNet.fopTax, undefined, 'працівник доходів ФОП не бачить')
  await api(owner.token, 'POST', '/api/fops', { action: 'group', networkId, fopId: fop.id, group: '3' })
  await assert.rejects(api(owner.token, 'POST', '/api/fops', { action: 'group', networkId, fopId: fop.id, group: '7' }), (e) => e.code === 'BAD_GROUP')
  // запис мережі з пристрою власника без fopTax — підсумок не зникає
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-tax', type: 'put', collection: 'networks', id: networkId, data: { ...net, fopTax: {} } }] })
  net = await pull(owner.token, networkId)
  assert.equal(net.fopTax[fop.id].manualGroup, '3')
  assert.equal(net.fopTax[fop.id].income, 5800000)
  ok('дохід ФОП сестри з її Z-звітів (5 800 000 ₴) і 2 група з кабінету — її ключем; група вручну; працівник цього не бачить, пристрій не стирає')

  // відключити з відкритою зміною — ні; після Z — так, «Ринок» → «Каса без ПРРО»
  await assert.rejects(api(owner.token, 'POST', '/api/fops', { action: 'remove', networkId, fopId: fop.id }), (e) => e.code === 'OPEN_SHIFT')
  await api(seller.token, 'POST', '/api/cash/close', base)
  await api(owner.token, 'POST', '/api/fops', { action: 'remove', networkId, fopId: fop.id })
  net = await pull(owner.token, networkId)
  assert.ok(!net.prro.units.some((u) => u.fopId) && !net.prro.cashiers.some((c) => c.fopId))
  assert.equal(net.fops.length, 0)
  assert.equal(net.fopTax?.[fop.id], undefined, 'підсумок відключеного ФОП прибрано')
  const after = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s2`)
  assert.deepEqual(after.registers.map((r) => r.registrarId), ['local:s2'])
  ok('відключення: з відкритою зміною — відмова; після Z-звіту ФОП зник, «Ринок» продає на «Касі без ПРРО»')

  // знову підключити, і сестра видаляє ключ — її каси зникають, запис ФОП лишається
  const again = await api(owner.token, 'POST', '/api/fops', { action: 'add', networkId, userId: sister.user.id })
  await api(sister.token, 'POST', '/api/fops', { action: 'answer', networkId, fopId: again.fop.id, allow: true, password: 'Test-12345' })
  // правило «ФОП мережі» в продавця: бачить і керує ФОП (оновити з ДПС), без правила — ні
  await assert.rejects(api(seller.token, 'POST', '/api/fops', { action: 'sync', networkId, fopId: again.fop.id }), (e) => e.status === 403)
  net = await pull(owner.token, networkId)
  const withRule = { ...net, memberPermissions: { ...net.memberPermissions, [seller.user.id]: { ...net.memberPermissions[seller.user.id], network: { fops: true } } } }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-rule', type: 'put', collection: 'networks', id: networkId, data: withRule }] })
  const bySeller = await api(seller.token, 'POST', '/api/fops', { action: 'sync', networkId, fopId: again.fop.id })
  assert.ok(bySeller.fop?.syncedAt)
  assert.ok((await pull(seller.token, networkId)).fops?.length === 1)
  // сама людина відключає — лише паролем
  await assert.rejects(api(sister.token, 'POST', '/api/fops', { action: 'remove', networkId, fopId: again.fop.id }), (e) => e.code === 'WRONG_PASSWORD')
  ok('правило «ФОП мережі» дає керувати ФОП; сама людина відключає лише паролем')

  // звільнили людину з відкритою зміною на її касі — відмова; після Z — звільнено, ФОП відключився, акаунт і ключ лишились
  const reopened = await api(sister.token, 'POST', '/api/cash/open', base)
  assert.ok(reopened.shift)
  await assert.rejects(api(owner.token, 'POST', '/api/members/status', { networkId, userId: sister.user.id, status: 'fired' }), (e) => e.code === 'OPEN_SHIFT')
  await api(sister.token, 'POST', '/api/cash/close', base)
  await api(owner.token, 'POST', '/api/members/status', { networkId, userId: sister.user.id, status: 'fired' })
  net = await pull(owner.token, networkId)
  assert.ok(!net.memberIds.includes(sister.user.id) && !net.fops.length && !net.prro.units.some((u) => u.fopId))
  assert.ok((await api(sister.token, 'GET', '/api/kep/info')).info, 'ключ людини лишився')
  ok('звільнення: з відкритою зміною — відмова; після Z — ФОП відключився, акаунт і ключ людини лишились')

  // знову в мережі за посиланням → ФОП → ключ з ІНШИМ РНОКПП — ФОП відключився
  const invite = await api(owner.token, 'POST', '/api/members/invite', { networkId, storeIds: ['s2'], preset: 'seller' })
  await api(sister.token, 'POST', '/api/members/join', { token: invite.token })
  const third = await api(owner.token, 'POST', '/api/fops', { action: 'add', networkId, userId: sister.user.id })
  await api(sister.token, 'POST', '/api/fops', { action: 'answer', networkId, fopId: third.fop.id, allow: true, password: 'Test-12345' })
  await api(sister.token, 'POST', '/api/kep', key('ІНША ЛЮДИНА', '1111111111'))
  net = await pull(owner.token, networkId)
  assert.ok(!net.fops.length && !net.prro.units.some((u) => u.fopId))
  ok('ключ з іншим РНОКПП — ФОП відключився (новий ключ — нова людина)')

  // ще раз: видалити ключ — каси зникають, запис ФОП лишається
  await api(sister.token, 'POST', '/api/kep', key('ШЕВЧУК ІРИНА ОЛЕГІВНА', '2900011122'))
  const fourth = await api(owner.token, 'POST', '/api/fops', { action: 'add', networkId, userId: sister.user.id })
  await api(sister.token, 'POST', '/api/fops', { action: 'answer', networkId, fopId: fourth.fop.id, allow: true, password: 'Test-12345' })
  await api(sister.token, 'POST', '/api/kep/delete', {})
  net = await pull(owner.token, networkId)
  assert.ok(!net.prro.units.some((u) => u.fopId))
  assert.equal(net.fops[0].syncedAt, null)
  ok('сестра видалила ключ КЕП — її каси зникли з мережі, ФОП лишився («Оновити з ДПС» з новим ключем)')

  console.log('ГОТОВО: ФОП мережі — підключення, згода, каси з ДПС, продаж від імені ФОП, захист даних, відключення')
  await stop(0)
} catch (error) {
  console.error('✗', error.message, error.code ?? '', error.stack?.split('\n').slice(1, 3).join(' '))
  await stop(1)
}
