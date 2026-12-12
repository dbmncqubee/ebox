/**
 * Перевірка «живого» каналу на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite, у пам’яті) за проміжним TCP-вузлом (щоб обірвати
 * з’єднання LISTEN) → свій server.js → сценарій через HTTP. Railway і справжня база не зачіпаються.
 *   node scripts/live-selftest-local.mjs
 * Квиток підписаний (HMAC): чужий підпис, прострочений, підмінена людина — 401; квиток іншої копії сервера (той самий ключ) — діє.
 * Сторонній не отримує «є зміни» чужої мережі. Нове ім’я людини доходить до інших (pull віддає людей). Після обриву LISTEN —
 * усім пристроям «є зміни». Запит працівника — власнику одразу (changed з notice). Звільнений більше не отримує подій мережі.
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import net from 'node:net'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55463
const PROXY_PORT = 55464
const PORT = 8241
const SECRET = `live-selftest-${randomBytes(8).toString('hex')}`

const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()

// проміжний вузол: пересилає все до PGlite; з’єднання, що надіслало «LISTEN ebox_changes», можна обірвати
const links = new Set() // { client, upstream, listen }
const proxy = net.createServer((client) => {
  const upstream = net.connect(DB_PORT, '127.0.0.1')
  const link = { client, upstream, listen: false }
  links.add(link)
  client.on('data', (chunk) => {
    if (chunk.includes('LISTEN ebox_changes')) link.listen = true
    upstream.write(chunk)
  })
  upstream.on('data', (chunk) => client.write(chunk))
  const close = () => {
    links.delete(link)
    client.destroy()
    upstream.destroy()
  }
  client.on('close', close)
  upstream.on('close', close)
  client.on('error', close)
  upstream.on('error', close)
})
await new Promise((resolve) => proxy.listen(PROXY_PORT, '127.0.0.1', resolve))
const url = `postgres://postgres:postgres@127.0.0.1:${PROXY_PORT}/postgres`

let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const base = `http://localhost:${PORT}`
const apiRaw = async (path, { token, body } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
// реєстрація чекає код із пошти: у перевірці сервер віддає його сам (MAIL_DEV_ECHO=1)
const api = async (path, opts = {}) => {
  const r = await apiRaw(path, opts)
  if (!r.json?.needCode || !r.json.devCode) return r
  return apiRaw('/api/auth/verify', { body: { ticket: r.json.ticket, code: r.json.devCode, device: opts.body?.device } })
}
const op = (o) => ({ opId: randomUUID(), ...o })

/** Квиток так, як його підписує сервер (server/auth.js) — ключем secret. */
const forgeTicket = (secret, data) => {
  const key = createHash('sha256').update(`events-ticket:${secret}`).digest()
  const body = Buffer.from(JSON.stringify(data)).toString('base64url')
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`
}
/** Лише статус каналу за квитком (потік одразу закриваємо). */
const eventsStatus = async (ticket) => {
  const controller = new AbortController()
  const res = await fetch(`${base}/api/sync/events?ticket=${encodeURIComponent(ticket)}`, { signal: controller.signal })
  controller.abort()
  return res.status
}
/** «Живий» канал пристрою: скільки подій changed прийшло. */
async function channel(token) {
  const { ticket } = (await api('/api/sync/events-ticket', { token, body: {} })).json
  const controller = new AbortController()
  const state = { changed: 0, notice: 0, open: false }
  const done = fetch(`${base}/api/sync/events?ticket=${encodeURIComponent(ticket)}`, { signal: controller.signal })
    .then(async (res) => {
      state.open = res.status === 200
      for await (const chunk of res.body) {
        const text = Buffer.from(chunk).toString()
        state.changed += text.split('event: changed').length - 1
        state.notice += text.split('"notice":true').length - 1
      }
    })
    .catch(() => {})
  await sleep(300)
  return { state, close: async () => (controller.abort(), await done) }
}
const waitFor = async (test, ms) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (test()) return true
    await sleep(100)
  }
  return test()
}

const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: url, EVENTS_SECRET: SECRET }, stdio: ['ignore', 'pipe', 'pipe'] })
server.stderr.on('data', (d) => {
  const text = String(d)
  // обрив LISTEN — очікуваний у цій перевірці
  if (!/LISTEN|terminated|ECONNRESET/.test(text)) process.stderr.write(`[server] ${text}`)
})
const channels = []
try {
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`${base}/api/health`).catch(() => null)
    if (r?.ok) break
    await sleep(200)
  }

  // власник, працівник (за посиланням), сторонній
  const A = await api('/api/auth/register', { body: { lastName: 'Власник', firstName: 'Живий', email: 'owner@live.test', password: 'Passw0rd!' } })
  const C = await api('/api/auth/register', { body: { lastName: 'Сторонній', firstName: 'Живий', email: 'stranger@live.test', password: 'Passw0rd!' } })
  const a = A.json.token
  const c = C.json.token
  const aId = A.json.user.id
  const netId = randomUUID()
  const store = randomUUID()
  const product = randomUUID()
  let r = await api('/api/sync/push', {
    token: a,
    body: {
      ops: [
        op({ type: 'put', collection: 'networks', id: netId, data: { id: netId, ownerId: aId, memberIds: [], name: 'Живий', stores: [{ id: store, name: 'Магазин' }], warehouses: [] } }),
        op({ type: 'put', collection: 'products', id: product, data: { id: product, networkId: netId, name: 'Хліб', unit: 'pcs', salePrice: 20 } }),
      ],
    },
  })
  check('власник записав мережу й товар', r.status === 200 && r.json.applied.length === 2, JSON.stringify(r.json?.rejected))
  const invite = await api('/api/members/invite', { token: a, body: { networkId: netId, lastName: 'Працівник', firstName: 'Живий', email: 'staff@live.test', storeIds: [store], preset: null } })
  const joined = await api('/api/members/join', { body: { token: invite.json?.token, password: 'Passw0rd!' } })
  check('працівник у мережі', joined.status === 200 && joined.json.networkId === netId, String(joined.status))
  const b = joined.json.token
  const bId = joined.json.user.id

  // --- квиток: підписаний, а не в пам’яті ---
  const me = (await api('/api/me', { token: a })).json
  const ticket = (await api('/api/sync/events-ticket', { token: a, body: {} })).json.ticket
  check('квиток підписаний (тіло.підпис)', /^[\w-]+\.[\w-]+$/.test(ticket ?? ''))
  check('канал за квитком відкривається', (await eventsStatus(ticket)) === 200)
  check('той самий квиток удруге — 401', (await eventsStatus(ticket)) === 401)
  const fresh = () => ({ u: aId, s: me.sessionId, e: Date.now() + 50_000, n: randomBytes(12).toString('base64url') })
  check('квиток іншої копії сервера (той самий ключ) — діє', (await eventsStatus(forgeTicket(SECRET, fresh()))) === 200)
  check('квиток з чужим ключем — 401', (await eventsStatus(forgeTicket('not-the-secret', fresh()))) === 401)
  check('прострочений квиток — 401', (await eventsStatus(forgeTicket(SECRET, { ...fresh(), e: Date.now() - 1000 }))) === 401)
  check('квиток «на рік» — 401', (await eventsStatus(forgeTicket(SECRET, { ...fresh(), e: Date.now() + 365 * 86400_000 }))) === 401)
  check('підмінена людина (сеанс не її) — 401', (await eventsStatus(forgeTicket(SECRET, { ...fresh(), u: C.json.user.id }))) === 401)
  const [body] = ticket.split('.')
  const swapped = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), u: C.json.user.id })).toString('base64url')
  check('змінене тіло зі старим підписом — 401', (await eventsStatus(`${swapped}.${ticket.split('.')[1]}`)) === 401)
  check('сміття замість квитка — 401', (await eventsStatus('abc')) === 401)

  // --- сторонній не отримує «є зміни» чужої мережі ---
  const chA = await channel(a)
  const chB = await channel(b)
  const chC = await channel(c)
  channels.push(chA, chB, chC)
  check('три канали відкриті', chA.state.open && chB.state.open && chC.state.open)
  r = await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: product, fields: ['salePrice'], data: { id: product, networkId: netId, name: 'Хліб', unit: 'pcs', salePrice: 21 } })] } })
  check('власник змінив ціну', r.json?.applied?.length === 1)
  check('власник і працівник отримали «є зміни»', await waitFor(() => chA.state.changed > 0 && chB.state.changed > 0, 3000), `A ${chA.state.changed}, B ${chB.state.changed}`)
  await sleep(500)
  check('сторонній не отримав «є зміни» чужої мережі', chC.state.changed === 0, `C ${chC.state.changed}`)

  // --- нове ім’я доходить до інших ---
  const cursorB = (await api('/api/sync', { token: b })).json.next
  const quietBefore = (await api(`/api/sync?since=${cursorB}`, { token: b })).json
  check('без змін — порожньо й без людей', quietBefore.records.length === 0 && quietBefore.users.length === 0)
  const beforeB = chB.state.changed
  const beforeC = chC.state.changed
  r = await api('/api/auth/profile', { token: a, body: { firstName: 'Перейменований' } })
  check('власник змінив ім’я', r.status === 200 && r.json.user.firstName === 'Перейменований', String(r.status))
  check('працівник отримав «є зміни» після зміни імені', await waitFor(() => chB.state.changed > beforeB, 3000))
  const after = (await api(`/api/sync?since=${cursorB}`, { token: b })).json
  const owner = after.users.find((u) => u.id === aId)
  check('pull після зміни імені віддає людей з новим ім’ям', owner?.firstName === 'Перейменований' && after.next > cursorB, JSON.stringify({ users: after.users.length, next: after.next, cursorB }))
  check('ім’я — без пошти власника', owner && !owner.email)
  const quietAfter = (await api(`/api/sync?since=${after.next}`, { token: b })).json
  check('далі знову порожньо й без людей (курсор пройшов зміну)', quietAfter.records.length === 0 && quietAfter.users.length === 0)
  await sleep(300)
  check('сторонній не отримав «є зміни» від чужого імені', chC.state.changed === beforeC, `C ${chC.state.changed}`)

  // --- обрив LISTEN: після перепідключення — усім «є зміни» ---
  const listenLink = [...links].find((l) => l.listen)
  check('сервер слухає LISTEN', Boolean(listenLink))
  const before = { A: chA.state.changed, B: chB.state.changed, C: chC.state.changed }
  listenLink?.client.destroy()
  listenLink?.upstream.destroy()
  const got = await waitFor(() => chA.state.changed > before.A && chB.state.changed > before.B && chC.state.changed > before.C, 15000)
  check('після перепідключення LISTEN — «є зміни» усім пристроям', got, JSON.stringify({ before, now: { A: chA.state.changed, B: chB.state.changed, C: chC.state.changed } }))
  check('LISTEN знову слухає', [...links].some((l) => l.listen))
  // далі все працює: зміна доходить
  const beforeB2 = chB.state.changed
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: product, fields: ['salePrice'], data: { id: product, networkId: netId, name: 'Хліб', unit: 'pcs', salePrice: 22 } })] } })
  check('після обриву зміни доходять як раніше', await waitFor(() => chB.state.changed > beforeB2, 3000))

  // --- запит працівника «дозвольте працювати» — власнику одразу (changed з notice), сторонньому — ні ---
  r = await api('/api/members/status', { token: a, body: { networkId: netId, userId: bId, status: 'paused' } })
  check('власник призупинив працівника', r.status === 200, String(r.status))
  const noticeA = chA.state.notice
  const noticeC = chC.state.notice
  r = await api('/api/members/request', { token: b, body: { networkId: netId } })
  check('працівник попросив відновити роботу', r.status === 200, String(r.status))
  check('власник одразу отримав «є зміни» про запит', await waitFor(() => chA.state.notice > noticeA, 3000), `notice ${chA.state.notice}`)
  check('сторонній про чужий запит не дізнався', chC.state.notice === noticeC)

  // --- звільнили: «є зміни» йому ще раз (мережа зникла), далі зміни мережі до нього не доходять (області перераховано) ---
  const beforeFire = chB.state.changed
  r = await api('/api/members/status', { token: a, body: { networkId: netId, userId: bId, status: 'fired' } })
  check('власник звільнив працівника', r.status === 200, String(r.status))
  check('звільнений отримав «є зміни» (мережа зникає з пристрою)', await waitFor(() => chB.state.changed > beforeFire, 3000))
  await sleep(500)
  const afterFire = chB.state.changed
  const beforeA = chA.state.changed
  await api('/api/sync/push', { token: a, body: { ops: [op({ type: 'put', collection: 'products', id: product, fields: ['salePrice'], data: { id: product, networkId: netId, name: 'Хліб', unit: 'pcs', salePrice: 23 } })] } })
  await waitFor(() => chA.state.changed > beforeA, 3000)
  await sleep(500)
  check('звільнений більше не отримує «є зміни» мережі', chB.state.changed === afterFire, `B ${afterFire} → ${chB.state.changed}`)
} finally {
  for (const ch of channels) await ch.close().catch(() => {})
  server.kill()
  await sleep(300)
  proxy.close()
  for (const l of links) {
    l.client.destroy()
    l.upstream.destroy()
  }
  await dbServer.stop().catch(() => {})
  await db.close().catch(() => {})
}
console.log(failed ? `\n${failed} перевірок не пройдено` : '\nУсі перевірки пройдено')
process.exit(failed ? 1 : 0)
