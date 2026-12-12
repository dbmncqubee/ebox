// Замір: скільки важить одна продаж у зміні з N чеками (за замовчуванням 300) — що пише сервер у базу й що отримує інший
// пристрій мережі (GET /api/sync?since=…). Локальний сервер EBox + PGlite у пам’яті + тестова ДПС, як у server-cash-selftest.
//   node scripts/receipts-size-measure-local.mjs [N]
import { spawn } from 'node:child_process'
import { gzipSync } from 'node:zlib'

import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

import { seedMembers } from './selftest-members.mjs'

const N = Number(process.argv[2]) || 300
const DPS_PORT = 8799
const DB_PORT = 55449
const API_PORT = 8099
process.env.FAKE_DPS_PORT = String(DPS_PORT)
await import('./fake-dps.mjs')

const db = await PGlite.create()
const sockets = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await sockets.start()
const server = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env,
    MAIL_DEV_ECHO: '1',
    PORT: String(API_PORT),
    DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`,
    KEP_SECRET: 'selftest-only',
    DPS_FS_BASE: `http://localhost:${DPS_PORT}/fs`,
    FISCAL_UNSIGNED_FOR_TEST: '1',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const stop = async (code) => {
  server.kill()
  await sockets.stop().catch(() => {})
  await db.close().catch(() => {})
  process.exit(code)
}

const raw = async (token, method, path, body) => {
  const res = await fetch(`http://localhost:${API_PORT}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) throw Object.assign(new Error(data.error || res.status), { status: res.status, code: data.code })
  return { data, text }
}
const api = async (token, method, path, body) => {
  const r = (await raw(token, method, path, body)).data
  return r?.needCode && r.devCode ? (await raw(null, 'POST', '/api/auth/verify', { ticket: r.ticket, code: r.devCode, device: body?.device })).data : r
}
const kb = (n) => `${(n / 1024).toFixed(1)} КБ`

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
  await api(owner.token, 'POST', '/api/kep', {
    info: { owner: 'ВЛАСНИК ОЛЕГ ІВАНОВИЧ', taxId: '3012345678', issuer: 'Тест' },
    material: { data: 'data:application/octet-stream;base64,AAAA', password: 'x', certData: null },
  })
  const networkId = 'net-measure'
  const network = {
    id: networkId,
    name: 'Магазин',
    ownerId: owner.user.id,
    memberIds: [],
    stores: [{ id: 's1', name: 'Магазин' }],
    warehouses: [],
    prro: {
      source: 'dps',
      subject: { name: 'ФОП Тест', taxId: '3012345678' },
      cashiers: [],
      units: [{ id: 'go-1', storeId: 's1', name: 'Магазин', address: 'м. Київ', tin: '3012345678', orgName: 'ФОП Тест', registrars: [{ id: 'prro-4000000009', fiscalNumber: '4000000009', localNumber: 1, name: 'Каса 1', mode: 'test' }] }],
    },
  }
  await api(owner.token, 'POST', '/api/sync/push', { ops: [{ opId: 'op-net', type: 'put', collection: 'networks', id: networkId, data: network }] })
  await seedMembers(db, networkId, network)
  const products = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, networkId, name: `Товар номер ${i}`, unit: 'pcs', salePrice: 10 + i }))
  await api(owner.token, 'POST', '/api/sync/push', { ops: products.map((p) => ({ opId: `op-${p.id}`, type: 'put', collection: 'products', id: p.id, data: p })) })
  await api(owner.token, 'POST', '/api/sync/push', { ops: products.map((p) => ({ opId: `op-st-${p.id}`, type: 'stock', v: 2, networkId, productId: p.id, locationId: 's1', delta: 100000 })) })
  const base = { networkId, storeId: 's1', registrarId: 'prro-4000000009' }
  await api(owner.token, 'POST', '/api/cash/open', base)

  // чек на 3 позиції — як звичайний продаж
  const receipt = (n) => {
    const lines = [0, 1, 2].map((k) => ({ productId: `p${(n + k) % 5}`, name: `Товар номер ${(n + k) % 5}`, sku: `S${(n + k) % 5}`, unit: 'pcs', quantity: 1, price: 10 + ((n + k) % 5) }))
    const total = lines.reduce((s, l) => s + l.price, 0)
    return { id: `r-${n}`, type: 'sale', method: 'cash', total, payments: { cash: total, card: 0, received: total, change: 0 }, lines }
  }
  const sell = (n) => api(owner.token, 'POST', '/api/cash/receipt', { ...base, receipt: receipt(n) })
  for (let n = 0; n < N; n += 10) await Promise.all(Array.from({ length: Math.min(10, N - n) }, (_, k) => sell(n + k)))

  // «інший пристрій» мережі — вже синхронізований до цієї миті
  let cursor = 0
  for (;;) {
    const page = (await raw(owner.token, 'GET', `/api/sync?since=${cursor}&rx=1`)).data
    cursor = page.next
    if (!page.more) break
  }
  const seqBefore = Number((await db.query('SELECT max(seq) AS s FROM records')).rows[0].s)

  const t0 = performance.now()
  await sell(N)
  const saleMs = performance.now() - t0

  const written = (await db.query('SELECT collection, length(data::text) AS bytes FROM records WHERE seq > $1', [seqBefore])).rows
  const pulled = await raw(owner.token, 'GET', `/api/sync?since=${cursor}&rx=1`)
  const pulledKinds = pulled.data.records.map((r) => r.collection).join(', ')

  console.log(`Зміна з ${N} чеками, ще один продаж:`)
  console.log(`  записано в базу: ${written.map((w) => `${w.collection} ${kb(Number(w.bytes))}`).join(', ')}`)
  console.log(`  інший пристрій отримав: ${kb(pulled.text.length)} (стиснуто ~${kb(gzipSync(pulled.text).length)}); записи: ${pulledKinds}`)
  console.log(`  продаж на сервері: ${Math.round(saleMs)} мс`)
  await stop(0)
} catch (error) {
  console.error(error)
  await stop(1)
}
