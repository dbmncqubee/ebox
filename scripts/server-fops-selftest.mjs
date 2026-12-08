// Перевірка організацій і кас з ДПС (server/fops.js, lib/fop-core): локальний сервер EBox + PGlite + тестова ДПС (scripts/fake-dps.mjs).
//   node scripts/server-fops-selftest.mjs
// Рішення власника 2026-12-01: один ключ КЕП = одна організація, ключі — у власника. Каси з ДПС кожної організації — її ключем;
// магазин продає від організації своєї ГО; видалили — її каси геть; старі дані (чужі ФОП, каси без організації, підсумки доходу
// прибраної сторінки «ФОП і ліміт») — при запуску.
import { seedMembers } from './selftest-members.mjs'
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
    ...process.env, MAIL_DEV_ECHO: '1',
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
const OWNER = '3012345678' // організація власника (код із ключа)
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
  const seller = await api(null, 'POST', '/api/auth/register', { email: 'seller@fop.local', lastName: 'Продавець', firstName: 'Петро', password: 'Test-12345' })
  await api(owner.token, 'POST', '/api/kep', key('ВЛАСНИК ОЛЕГ ІВАНОВИЧ', '3012345678'))
  const networkId = 'net-fops'
  const network = {
    id: networkId,
    name: 'Мережа',
    ownerId: owner.user.id,
    memberIds: [seller.user.id],
    stores: [
      { id: 's1', name: 'Центр', address: 'м. Київ, вул. Центральна, 1' },
      { id: 's2', name: 'Ринок', address: 'м. Київ, вул. Ринкова, 5' },
    ],
    warehouses: [],
    memberPermissions: { [seller.user.id]: { v: 2, network: {}, locations: { s1: { sell: true } } } },
    prro: {
      source: 'dps',
      subject: { name: 'ФОП Власник', taxId: '3012345678' },
      cashiers: [{ id: 'cashier-3012345678', taxId: '3012345678' }],
      units: [{ id: 'go-own', storeId: 's1', name: 'Центр', address: 'м. Київ, вул. Центральна, 1', tin: '3012345678', orgName: 'ФОП Власник', registrars: [{ id: 'prro-4000000001', fiscalNumber: '4000000001', name: 'Каса Центр', mode: 'test' }] }],
    },
  }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-net', type: 'put', collection: 'networks', id: networkId, data: network }] })
  await seedMembers(db, networkId, network)

  // кілька організацій (рішення власника 2026-12-01, як у Checkbox): один ключ КЕП = одна організація, ключі — у власника
  const YAK = '3809007252'
  await fetch(`http://localhost:${DPS_PORT}/__objects`, {
    method: 'POST',
    body: JSON.stringify({
      cards: { 3012345678: { group: 2 }, [YAK]: { group: 3, name: 'ФОП ЯКОВЕНКО МИКИТА ОЛЕКСАНДРОВИЧ' } },
      byTin: {
        3012345678: {
          objects: [{ TaxObjGuid: 'own', Name: 'Центр', Address: 'м. Київ, вул. Центральна, 1', Tin: '3012345678', OrgName: 'ФОП Власник', TransactionsRegistrars: [{ NumFiscal: 4000000001, NumLocal: 1, Name: 'Каса Центр' }] }],
          operators: [{ RegNum: '3012345678', SubjectKeyId: 'k1', ChiefCashier: true }],
        },
        [YAK]: {
          objects: [{ TaxObjGuid: 'yak', Name: 'Ринок', Address: 'м. Київ, вул. Ринкова, 5', Tin: YAK, OrgName: 'ФОП Яковенко М. О.', TransactionsRegistrars: [{ NumFiscal: 4000000003, NumLocal: 1, Name: 'Каса Ринок' }, { NumFiscal: 4000000004, NumLocal: 2, Name: 'Каса Ринок 2' }, { NumFiscal: 4000000005, NumLocal: 3, Name: 'Каса з іншої ГО' }] }],
          operators: [{ RegNum: YAK, SubjectKeyId: 'k3', ChiefCashier: true }],
        },
      },
      // ключ Яковенка зареєстровано лише на ПРРО 4000000003 (на 4000000004 ДПС відповідає 401)
      access: { [YAK]: [4000000003, 4000000005] },
      // ПРРО 4000000005 у списку ГО «Ринок», але за «Запитом стану ПРРО» належить іншій ГО
      taxObjectOf: { 4000000003: 'yak', 4000000005: 'elsewhere' },
    }),
  })
  const added = await api(owner.token, 'POST', '/api/kep', key('ЯКОВЕНКО МИКИТА ОЛЕКСАНДРОВИЧ', YAK))
  assert.equal(added.org.taxId, YAK)
  assert.equal(added.org.payer.name, 'ФОП ЯКОВЕНКО МИКИТА ОЛЕКСАНДРОВИЧ', 'назва з кабінету ДПС')
  let { orgs } = await api(owner.token, 'GET', '/api/kep/orgs')
  assert.deepEqual(orgs.map((o) => o.taxId), ['3012345678', YAK])
  // новий ключ тієї самої організації — заміна, а не друга організація
  await api(owner.token, 'POST', '/api/kep', key('ЯКОВЕНКО МИКИТА ОЛЕКСАНДРОВИЧ', YAK))
  ;({ orgs } = await api(owner.token, 'GET', '/api/kep/orgs'))
  assert.equal(orgs.length, 2)
  ok('організації: власник додав другий ключ (дані з кабінету ДПС); ключ тієї самої — заміна')

  await assert.rejects(api(seller.token, 'POST', '/api/fops', { action: 'sync', networkId }), (e) => e.status === 403)
  const synced = await api(owner.token, 'POST', '/api/fops', { action: 'sync', networkId })
  assert.ok(synced.orgs.length === 2 && synced.orgs.every((o) => !o.error && o.units === 1), JSON.stringify(synced))
  let net = await pull(owner.token, networkId)
  assert.deepEqual(Object.keys(net.prro.orgs).sort(), ['3012345678', YAK].sort())
  assert.ok(net.prro.units.some((u) => u.id === 'go-own' && u.storeId === 's1' && u.fopId === '3012345678'), JSON.stringify(net.prro.units.map(({ id, storeId, fopId }) => ({ id, storeId, fopId }))))
  assert.ok(net.prro.units.some((u) => u.id === 'go-yak' && u.storeId === 's2' && u.fopId === YAK), 'Ринок — Яковенко (за адресою)')
  ok('«Оновити з ДПС»: каси кожної організації — її ключем; «Ринок» став на ГО Яковенка за адресою')
  const yakRegs = net.prro.units.find((u) => u.id === 'go-yak').registrars
  assert.deepEqual(yakRegs.map((r) => [r.fiscalNumber, r.access?.owner]), [['4000000003', true], ['4000000004', false], ['4000000005', true]], JSON.stringify(yakRegs))
  ok('«Оновити з ДПС»: на якому ПРРО зареєстровано ключ — перевірено «Запитом стану ПРРО» (на іншому — 401)')
  const { kasyOf, prroAllows } = await import('../src/lib/kasy-core.js')
  assert.deepEqual(kasyOf(net, 's2').map((k) => [k.prroId, k.cashierId]), [['prro-4000000003', 'owner'], ['prro-4000000004', null]])
  assert.ok(!prroAllows(yakRegs[1], 'owner') && prroAllows(yakRegs[1], null) && prroAllows({ fiscalNumber: '1' }, 'owner'))
  ok('каси за замовчуванням: касир лише на ПРРО, де зареєстровано його ключ; у виборі ПРРО — лише такі')
  const { prroAccessOf, prroChoices } = await import('../src/lib/kasy-core.js')
  assert.deepEqual(prroChoices(net, 's2').map((r) => r.fiscalNumber), ['4000000003', '4000000004'])
  assert.deepEqual(prroAccessOf(net, 's2', 'owner'), { total: 2, checked: 2, allowed: 1, error: null })
  ok('ПРРО іншої ГО (за «Запитом стану ПРРО») у магазині не показується; сторінка знає: ключ на 1 з 2 ПРРО')

  // каса «Ринку» продає від організації магазину — ключем Яковенка; «Центру» — власника (каси за замовчуванням, src/lib/kasy-core.js)
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-rules', type: 'put', collection: 'networks', id: networkId, data: { ...net, memberPermissions: { [seller.user.id]: { v: 2, network: {}, locations: { s1: { sell: true }, s2: { sell: true } } } } } }] })
  const atMarket = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s2`)
  const atCenter = await api(seller.token, 'GET', `/api/cash/status?networkId=${networkId}&storeId=s1`)
  assert.equal(atMarket.registers[0]?.cashier?.name, 'Яковенко М. О.', JSON.stringify(atMarket.registers))
  assert.equal(atCenter.registers[0]?.cashier?.name, 'Власник О. І.', JSON.stringify(atCenter.registers))
  ok('каса: «Ринок» — від імені Яковенка (його ключ), «Центр» — від власника')

  // організацію видалили → «Оновити з ДПС» — її кас у мережі більше немає
  await api(owner.token, 'POST', '/api/kep/delete', { taxId: YAK })
  await api(owner.token, 'POST', '/api/fops', { action: 'sync', networkId })
  net = await pull(owner.token, networkId)
  assert.ok(!net.prro.orgs[YAK] && !net.prro.units.some((u) => u.fopId === YAK) && net.prro.units.some((u) => u.id === 'go-own'))
  ok('організацію видалено — її каси зникли, «Ринок» на «Касі без ПРРО», каси власника лишились')

  // старі дані: мережа з підключеним чужим ФОП → при запуску сервер прибирає його (server/fops.js dropNetworkFops)
  process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`
  const { pool } = await import('../server/db.js')
  const legacy = {
    ...net,
    fops: [{ id: 'fop-sis', userId: seller.user.id, name: 'ФОП Шевчук', taxId: '2900011122', consentAt: '2026-11-30T10:00:00Z' }],
    prro: {
      ...net.prro,
      units: [...net.prro.units, { id: 'go-sis', fopId: 'fop-sis', storeId: 's2', name: 'Ринок', address: 'м. Київ, вул. Ринкова, 5', registrars: [{ id: 'prro-4000000002', fiscalNumber: '4000000002', name: 'Каса Ринок', mode: 'test' }] }],
      cashiers: [...net.prro.cashiers, { id: 'fop-sis:c1', fopId: 'fop-sis', taxId: '2900011122' }],
    },
  }
  await pool.query("UPDATE records SET data = $2 WHERE collection = 'networks' AND id = $1", [networkId, JSON.stringify(legacy)])
  const { dropNetworkFops } = await import('../server/fops.js')
  await dropNetworkFops()
  net = await pull(owner.token, networkId)
  assert.ok(!('fops' in net), 'запису fops більше немає')
  assert.ok(!net.prro.units.some((u) => u.fopId === 'fop-sis') && !net.prro.cashiers.some((c) => c.fopId === 'fop-sis'), 'ГО й касири чужого ФОП прибрані')
  assert.ok(net.prro.units.some((u) => u.id === 'go-own' && u.storeId === 's1'), 'каси власника на місці')
  ok('старі дані: підключений чужий ФОП прибраний при запуску — «Ринок» на «Касі без ПРРО», каси власника лишились')

  // старі каси з ДПС (до «Організацій»): без subject і без fopId → організації власника за РНОКПП старшого касира
  const bare = {
    ...net,
    prro: {
      source: 'dps',
      syncedAt: '2026-11-12T22:14:23.686Z',
      units: [{ id: 'go-old', storeId: 's1', name: 'Магазин', address: 'м. Київ, вул. Центральна, 1', registrars: [{ id: 'prro-4000000001', fiscalNumber: '4000000001', name: 'Каса', mode: 'test' }] }],
      cashiers: [{ id: 'cashier-3012345678', taxId: '3012345678', senior: true }],
    },
  }
  await pool.query("UPDATE records SET data = $2 WHERE collection = 'networks' AND id = $1", [networkId, JSON.stringify(bare)])
  const { adoptLegacyUnits } = await import('../server/fops.js')
  await adoptLegacyUnits()
  net = await pull(owner.token, networkId)
  assert.ok(net.prro.units.every((u) => u.fopId === OWNER) && net.prro.cashiers.every((c) => c.fopId === OWNER), JSON.stringify(net.prro))
  assert.equal(net.prro.units[0].storeId, 's1', 'прив’язка магазину лишилась')
  assert.equal(net.prro.orgs[OWNER]?.taxId, OWNER)
  await pool.end()
  ok('старі каси з ДПС без організації — організації власника (за старшим касиром), магазин на своїй ГО')

  console.log('ГОТОВО: організації — кілька ключів, каси кожної, продаж від організації магазину, прибирання старих даних')
  await stop(0)
} catch (error) {
  console.error('✗', error.message, error.code ?? '', error.stack?.split('\n').slice(1, 3).join(' '))
  await stop(1)
}
