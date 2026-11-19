/**
 * Перевірка працівників власника (server/staff.js) на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite, у пам’яті) →
 * свій server.js → сценарій через HTTP. Railway і справжня база не зачіпаються.
 *   node scripts/staff-selftest-local.mjs
 * Власник додає працівника → посилання одноразове → працівник задає пароль і входить → не може створити свою мережу →
 * робочий час (поза ним — 403, «Дозволити зараз» відкриває) → призупинити / звільнити (вихід з усіх пристроїв).
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55444 // свій порт: 55433 — у локального сервера розробки (dev-api-local)
const PORT = 8198
const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()
const url = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`

let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`)
}
const api = async (path, { token, body } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  // ro — «лише перегляд» (заголовок X-EBox-Readonly): працівник поза робочим часом / призупинений
  return { status: res.status, ro: res.headers.get('x-ebox-readonly'), json: await res.json().catch(() => null) }
}
const op = (o) => ({ opId: randomUUID(), ...o })
const hhmm = (offsetMin) => {
  const d = new Date(Date.now() + offsetMin * 60000)
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  return `${p.find((x) => x.type === 'hour').value}:${p.find((x) => x.type === 'minute').value}`
}

const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'] })
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))
try {
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`http://localhost:${PORT}/api/health`).catch(() => null)
    if (r?.ok) break
    await new Promise((r2) => setTimeout(r2, 250))
  }
  const owner = (await api('/api/auth/register', { body: { lastName: 'Власник', firstName: 'Олег', middleName: 'Іванович', email: 'owner@staff.test', password: 'Passw0rd!' } })).json
  check('власник зареєструвався (вид owner)', owner?.user?.kind === 'owner')
  const net = { id: 'net-staff', ownerId: owner.user.id, name: 'Маркет', named: true, memberIds: [], stores: [{ id: 'st-a', name: 'Магазин А', address: '' }], warehouses: [] }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: net })] } })

  const created = await api('/api/staff/create', { token: owner.token, body: { networkId: net.id, lastName: 'Касирка', firstName: 'Олена', email: 'olena@staff.test' } })
  check('власник додав працівника → посилання', created.status === 200 && created.json?.link?.token, JSON.stringify(created.json?.error ?? ''))
  const token = created.json.link.token
  const info = await api(`/api/staff/invite?token=${encodeURIComponent(token)}`)
  check('посилання показує, хто запрошує', info.json?.employer === 'ФОП Власник О. І.' && info.json?.networks?.includes('Маркет'), JSON.stringify(info.json))
  const weak = await api('/api/staff/accept', { body: { token, password: '123' } })
  check('короткий пароль — відмова', weak.status === 400)
  const accepted = await api('/api/staff/accept', { body: { token, password: 'Olena1234' } })
  check('працівник задав пароль і увійшов', accepted.status === 200 && accepted.json?.user?.kind === 'staff' && accepted.json.user.employer?.label === 'ФОП Власник О. І.')
  const again = await api('/api/staff/accept', { body: { token, password: 'Olena1234' } })
  check('посилання одноразове', again.status === 410)
  const joinedRow = (await api('/api/staff', { token: owner.token })).json?.staff?.find((x) => x.id === accepted.json.user.id)
  check('після входу — «увійшов», посилання більше не видається', joinedRow?.joined === true && (await api('/api/staff/link', { token: owner.token, body: { staffId: accepted.json.user.id } })).status === 409, JSON.stringify(joinedRow))
  const staffToken = accepted.json.token
  const pull = (await api('/api/sync?since=0', { token: staffToken })).json
  check('працівник бачить мережу власника', pull?.records?.some((r) => r.collection === 'networks' && r.id === net.id))
  const own = await api('/api/sync/push', { token: staffToken, body: { ops: [op({ type: 'put', collection: 'networks', id: 'net-own', data: { id: 'net-own', ownerId: accepted.json.user.id, name: 'Свій', memberIds: [], stores: [], warehouses: [] } })] } })
  check('працівник не може створити свою мережу', own.json?.rejected?.length === 1, JSON.stringify(own.json))
  const taken = await api('/api/staff/create', { token: owner.token, body: { networkId: net.id, lastName: 'Х', firstName: 'Х', email: 'owner@staff.test' } })
  check('зайнята пошта — відмова', taken.status === 409)

  // робочий час: зараз поза ним (з +3 год до +5 год) → лише перегляд (читати можна, змінювати — 403); «Дозволити зараз» → можна
  const cur = (await api('/api/sync?since=0', { token: owner.token })).json.records.find((r) => r.id === net.id).data
  const closed = { ...cur, staffHours: { days: Array.from({ length: 7 }, () => ({ from: hhmm(180), to: hhmm(300) })) } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: closed })] } })
  await new Promise((r) => setTimeout(r, 31000)) // кеш перевірки — 30 с
  const out = await api('/api/me', { token: staffToken })
  check('поза робочим часом — читати можна, позначка «лише перегляд»', out.status === 200 && decodeURIComponent(out.ro ?? '').startsWith('Зараз неробочий час'), JSON.stringify(out.ro))
  const outPull = await api('/api/sync?since=0', { token: staffToken })
  check('поза робочим часом — дані мережі приходять', outPull.status === 200 && outPull.json?.records?.some((r) => r.id === net.id))
  const outPush = await api('/api/sync/push', { token: staffToken, body: { ops: [] } })
  check('поза робочим часом — змінювати не можна (403 OUT_OF_HOURS)', outPush.status === 403 && outPush.json?.code === 'OUT_OF_HOURS', JSON.stringify(outPush.json))
  const login = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  check('увійти поза робочим часом можна (лише перегляд)', login.status === 200)
  const allowed = { ...closed, staffAccess: { [accepted.json.user.id]: { allowUntil: new Date(Date.now() + 3600000).toISOString() } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: allowed })] } })
  await new Promise((r) => setTimeout(r, 31000))
  const ok = await api('/api/me', { token: staffToken })
  check('«Дозволити зараз» — можна працювати', ok.status === 200 && !ok.ro)
  // свій графік працівника: зараз поза ним → 403, хоча загальний — без обмежень; «Без обмежень» — можна
  const ownHours = { ...closed, staffHours: undefined, staffAccess: { [accepted.json.user.id]: { hours: closed.staffHours } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: ownHours })] } })
  await new Promise((r) => setTimeout(r, 31000))
  const ownOut = await api('/api/me', { token: staffToken })
  check('свій графік працівника діє замість загального', ownOut.status === 200 && Boolean(ownOut.ro), JSON.stringify(ownOut.ro))
  const anyHours = { ...closed, staffAccess: { [accepted.json.user.id]: { hours: 'any' } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: anyHours })] } })
  await new Promise((r) => setTimeout(r, 31000))
  const anyMe = await api('/api/me', { token: staffToken })
  check('«Без обмежень» — працює поза загальним графіком', anyMe.status === 200 && !anyMe.ro)

  // призупинити → лише перегляд; відновити → працює; звільнити → з мережі прибрано
  const paused = await api('/api/staff/status', { token: owner.token, body: { staffId: accepted.json.user.id, status: 'paused' } })
  const afterPause = await api('/api/me', { token: staffToken })
  check('призупинено — профіль відкривається лише для перегляду', paused.json?.staff?.status === 'paused' && afterPause.status === 200 && Boolean(afterPause.ro), JSON.stringify(afterPause.ro))
  const pausedPush = await api('/api/sync/push', { token: staffToken, body: { ops: [] } })
  check('призупинено — змінювати не можна (403 STAFF_PAUSED)', pausedPush.status === 403 && pausedPush.json?.code === 'STAFF_PAUSED')
  const loginPaused = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  check('призупинено — увійти паролем можна (лише перегляд)', loginPaused.status === 200)
  await api('/api/staff/status', { token: owner.token, body: { staffId: accepted.json.user.id, status: 'active' } })
  const resumed = await api('/api/me', { token: staffToken })
  check('відновлено — той самий вхід знову працює (без нового входу)', resumed.status === 200 && !resumed.ro)
  const back = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  check('відновлено — знову входить своїм паролем', back.status === 200)
  const fired = await api('/api/staff/status', { token: owner.token, body: { staffId: accepted.json.user.id, status: 'fired' } })
  const netAfter = (await api('/api/sync?since=0', { token: owner.token })).json.records.find((r) => r.id === net.id).data
  const loginFired = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  check('звільнено — з мережі прибрано, входу немає', fired.json?.staff?.status === 'fired' && !netAfter.memberIds.includes(accepted.json.user.id) && loginFired.status === 403)
  const list = (await api('/api/staff', { token: owner.token })).json
  check('список працівників власника', list?.staff?.length === 1 && list.staff[0].status === 'fired')
  const rehire = await api('/api/staff/create', { token: owner.token, body: { networkId: net.id, lastName: 'Касирка', firstName: 'Олена', email: 'olena@staff.test' } })
  check('звільнену можна додати знову (та сама пошта)', rehire.status === 200 && rehire.json?.staff?.status === 'active')
} finally {
  server.kill()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL OK')
process.exit(failed ? 1 : 0)
