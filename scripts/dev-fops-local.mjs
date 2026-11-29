// Локальний сервер для перегляду «ФОП мережі» в браузері (порт 8099, як dev-api-local): PGlite + тестова ДПС + тестові
// акаунти з ключами (без справжніх ключів). Лише для розробки: node scripts/dev-fops-local.mjs
//   owner@selftest.test / sister@selftest.test / seller@selftest.test — пароль Passw0rd!
import { spawn } from 'node:child_process'

import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DPS_PORT = 8795
const DB_PORT = 55443
process.env.FAKE_DPS_PORT = String(DPS_PORT)
await import('./fake-dps.mjs')
const db = await PGlite.create()
const sockets = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await sockets.start()
const server = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env,
    PORT: '8099',
    DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`,
    KEP_SECRET: 'dev-only',
    DPS_FS_BASE: `http://localhost:${DPS_PORT}/fs`,
    DPS_CABINET_API: `http://localhost:${DPS_PORT}/cabinet`,
    FISCAL_UNSIGNED_FOR_TEST: '1',
  },
  stdio: 'inherit',
})
process.on('SIGTERM', () => server.kill())
const api = async (token, path, body) => {
  const res = await fetch(`http://localhost:8099${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || res.status)
  return data
}
for (let i = 0; i < 60; i++) {
  try {
    await api(null, '/api/health')
    break
  } catch {
    await new Promise((r) => setTimeout(r, 250))
  }
}
const reg = (email, lastName, firstName) => api(null, '/api/auth/register', { email, lastName, firstName, password: 'Passw0rd!' })
const key = (owner, taxId) => ({ info: { owner, taxId, issuer: 'Тест', validTo: '2027-08-05T00:00:00Z' }, material: { data: 'data:application/octet-stream;base64,AAAA', password: 'x', certData: null } })
const owner = await reg('owner@selftest.test', 'Коваленко', 'Олена')
const sister = await reg('sister@selftest.test', 'Мельник', 'Андрій')
const seller = await reg('seller@selftest.test', 'Лисенко', 'Ольга')
await api(owner.token, '/api/kep', key('КОВАЛЕНКО ОЛЕНА ПЕТРІВНА', '3012345678'))
await api(sister.token, '/api/kep', key('МЕЛЬНИК АНДРІЙ ІВАНОВИЧ', '2900011122'))
const networkId = 'net-fops'
await api(owner.token, '/api/sync/push', {
  ops: [
    {
      opId: 'seed-net',
      type: 'put',
      collection: 'networks',
      id: networkId,
      data: {
        id: networkId,
        name: 'Мото-мережа',
        named: true,
        ownerId: owner.user.id,
        memberIds: [sister.user.id, seller.user.id],
        stores: [
          { id: 's1', name: 'Центр', address: 'м. Київ, вул. Центральна, 1' },
          { id: 's2', name: 'Ринок', address: 'м. Київ, вул. Ринкова, 5' },
          { id: 's3', name: 'Кіоск', address: '' },
        ],
        warehouses: [{ id: 'w1', name: 'Склад', address: '' }],
        memberPermissions: { [sister.user.id]: { v: 2, network: {}, locations: { s2: { sell: true } } }, [seller.user.id]: { v: 2, network: {}, locations: { s2: { sell: true } } } },
        prro: {
          source: 'dps',
          syncedAt: new Date().toISOString(),
          subject: { name: 'ФОП Коваленко Олена Петрівна', taxId: '3012345678' },
          cashiers: [{ id: 'cashier-3012345678', taxId: '3012345678', senior: true }],
          units: [{ id: 'go-own', storeId: 's1', name: 'Магазин', address: 'м. Київ, вул. Центральна, 1', tin: '3012345678', orgName: 'ФОП Коваленко О. П.', registrars: [{ id: 'prro-4000000001', fiscalNumber: '4000000001', name: 'Каса 1', mode: 'test' }] }],
        },
      },
    },
  ],
})
await fetch(`http://localhost:${DPS_PORT}/__objects`, {
  method: 'POST',
  body: JSON.stringify({
    objects: [{ TaxObjGuid: 'sis-1', Name: 'Магазин', Address: 'м. Київ, вул. Ринкова, 5', Tin: '2900011122', OrgName: 'ФОП Мельник А. І.', TransactionsRegistrars: [{ NumFiscal: 4000000002, NumLocal: 1, Name: 'Каса Ринок' }] }],
    operators: [{ RegNum: '2900011122', SubjectKeyId: 'k1', ChiefCashier: true }],
    // дохід сестри (~92 % ліміту 2 групи) і групи з кабінету ДПС
    zreps: [
      { registrar: 4000000002, shiftId: 11, date: `${new Date().getFullYear()}-02-10`, realiz: 4200000, ret: 0 },
      { registrar: 4000000002, shiftId: 12, date: new Date(Date.now() - 5 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }), realiz: 2450000, ret: 0 },
    ],
    cards: { 2900011122: { group: 2 }, 3012345678: { group: 3 } },
  }),
})
console.log('dev-fops-local: готово (owner/sister/seller @selftest.test)')
