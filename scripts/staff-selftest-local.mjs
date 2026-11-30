/**
 * Перевірка людей мережі (server/members.js) на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite, у пам’яті) → свій server.js →
 * сценарій через HTTP. Railway і справжня база не зачіпаються.
 *   node scripts/staff-selftest-local.mjs
 * Власник дає одноразове посилання → людина зі СВОЇМ акаунтом приєднується (правила посилання) → може мати й свій бізнес →
 * робочий час і «призупинити» діють лише в мережі власника (поза ним — там лише перегляд, своє — працює) → запит «дозвольте
 * працювати» → звільнити (мережа зникає, акаунт лишається) → вийти самому → перехід старих акаунтів працівників.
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
  // ro — «лише перегляд» по мережах (заголовок X-EBox-Readonly: JSON { мережа | '*' → текст })
  const header = res.headers.get('x-ebox-readonly')
  return { status: res.status, ro: header ? JSON.parse(decodeURIComponent(header)) : {}, json: await res.json().catch(() => null) }
}
const op = (o) => ({ opId: randomUUID(), ...o })
const hhmm = (offsetMin) => {
  const d = new Date(Date.now() + offsetMin * 60000)
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  return `${p.find((x) => x.type === 'hour').value}:${p.find((x) => x.type === 'minute').value}`
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

let server = null
const start = async () => {
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'] })
  server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`http://localhost:${PORT}/api/health`).catch(() => null)
    if (r?.ok) break
    await wait(250)
  }
}
try {
  await start()
  const owner = (await api('/api/auth/register', { body: { lastName: 'Власник', firstName: 'Олег', middleName: 'Іванович', email: 'owner@staff.test', password: 'Passw0rd!' } })).json
  const net = { id: 'net-staff', ownerId: owner.user.id, name: 'Маркет', named: true, memberIds: [], stores: [{ id: 'st-a', name: 'Магазин А', address: '' }, { id: 'st-b', name: 'Магазин Б', address: '' }], warehouses: [] }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: net })] } })
  const netOf = async (token = owner.token) => (await api('/api/sync?since=0', { token })).json?.records?.find((r) => r.collection === 'networks' && r.id === net.id)?.data ?? null

  // посилання: одноразове, у «Магазин А», набір «Продавець»
  const created = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, storeIds: ['st-a'], preset: 'seller' } })
  const token = created.json?.token
  check('власник створив посилання', created.status === 200 && Boolean(token), JSON.stringify(created.json?.error ?? ''))
  const info = await api(`/api/members/invite?token=${encodeURIComponent(token)}`)
  check('посилання без входу показує, хто й куди кличе', info.json?.owner === 'Власник О. І.' && info.json?.network === 'Маркет' && info.json?.stores?.[0] === 'Магазин А', JSON.stringify(info.json))
  const ownUse = await api('/api/members/join', { token: owner.token, body: { token } })
  check('своє посилання власник не використає', ownUse.status === 409 && ownUse.json?.code === 'OWN_INVITE')

  // людина реєструється сама (свій акаунт) і приєднується
  const olena = (await api('/api/auth/register', { body: { lastName: 'Касирка', firstName: 'Олена', email: 'olena@staff.test', password: 'Olena1234' } })).json
  const joined = await api('/api/members/join', { token: olena.token, body: { token } })
  check('людина приєдналась за посиланням', joined.status === 200 && joined.json?.networkId === net.id && joined.json?.storeId === 'st-a', JSON.stringify(joined.json))
  const again = await api('/api/members/join', { token: olena.token, body: { token } })
  check('посилання одноразове', again.status === 410)
  let cur = await netOf()
  check('правила з посилання: «Продавець» у «Магазин А»', cur.memberIds.includes(olena.user.id) && cur.memberPermissions?.[olena.user.id]?.locations?.['st-a']?.sell === true && !cur.memberPermissions[olena.user.id].locations['st-b'])
  check('людина бачить мережу власника', Boolean(await netOf(olena.token)))
  const own = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'networks', id: 'net-own', data: { id: 'net-own', ownerId: olena.user.id, name: 'Свій', memberIds: [], stores: [], warehouses: [] } })] } })
  check('людина може мати й свій бізнес', own.json?.applied?.length === 1, JSON.stringify(own.json))
  const sneak = await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...cur, memberIds: [...cur.memberIds, 'someone'] } })] } })
  check('людей з пристрою не додати (лише посиланням)', sneak.json?.applied?.length === 1 && !(await netOf()).memberIds.includes('someone'))
  const notManager = await api('/api/members/status', { token: olena.token, body: { networkId: net.id, userId: owner.user.id, status: 'fired' } })
  check('працівник без правила «Працівники» нікого не звільняє', notManager.status === 403)

  // робочий час: поза ним (з +3 год до +5 год) — у мережі власника лише перегляд; свій бізнес — працює
  cur = await netOf()
  const closed = { ...cur, staffHours: { days: Array.from({ length: 7 }, () => ({ from: hhmm(180), to: hhmm(300) })) } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: closed })] } })
  await wait(31000) // кеш перевірки — 30 с
  const out = await api('/api/me', { token: olena.token })
  check('поза робочим часом — позначка «лише перегляд» саме для цієї мережі', out.status === 200 && String(out.ro[net.id] ?? '').startsWith('Зараз неробочий час') && !out.ro['*'], JSON.stringify(out.ro))
  check('поза робочим часом — дані мережі приходять', Boolean(await netOf(olena.token)))
  const outPush = await api('/api/sync/push', {
    token: olena.token,
    body: { ops: [op({ type: 'put', collection: 'products', id: 'p-ro', data: { id: 'p-ro', networkId: net.id, name: 'Х', unit: 'pcs' } }), op({ type: 'put', collection: 'products', id: 'p-own', data: { id: 'p-own', networkId: 'net-own', name: 'Своє', unit: 'pcs' } })] },
  })
  check('у мережі власника змінювати не можна (дія чекає в черзі), у своїй — можна', outPush.json?.rejected?.[0]?.code === 'OUT_OF_HOURS' && outPush.json?.applied?.length === 1, JSON.stringify(outPush.json))
  const outBody = await api('/api/fops', { token: olena.token, body: { action: 'people', networkId: net.id } })
  check('запит зі змінами в мережу «лише перегляд» — 403 OUT_OF_HOURS', outBody.status === 403 && outBody.json?.code === 'OUT_OF_HOURS')
  const login = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  check('увійти поза робочим часом можна', login.status === 200)
  const allowed = { ...closed, staffAccess: { [olena.user.id]: { allowUntil: new Date(Date.now() + 3600000).toISOString() } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: allowed })] } })
  await wait(31000)
  check('«Дозволити зараз» — можна працювати', !(await api('/api/me', { token: olena.token })).ro[net.id])
  const ownHours = { ...closed, staffHours: undefined, staffAccess: { [olena.user.id]: { hours: closed.staffHours } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: ownHours })] } })
  await wait(31000)
  check('свій графік людини діє замість загального', Boolean((await api('/api/me', { token: olena.token })).ro[net.id]))
  const anyHours = { ...closed, staffAccess: { [olena.user.id]: { hours: 'any' } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: anyHours })] } })
  await wait(31000)
  check('«Без обмежень» — працює поза загальним графіком', !(await api('/api/me', { token: olena.token })).ro[net.id])

  // призупинити → лише перегляд у цій мережі; запит «дозвольте працювати» → власник дозволив → працює
  const paused = await api('/api/members/status', { token: owner.token, body: { networkId: net.id, userId: olena.user.id, status: 'paused' } })
  const afterPause = await api('/api/me', { token: olena.token })
  check('призупинено — у мережі власника лише перегляд', paused.status === 200 && afterPause.ro[net.id] === 'Вашу роботу призупинено власником бізнесу', JSON.stringify(afterPause.ro))
  const pausedPush = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'products', id: 'p-ro2', data: { id: 'p-ro2', networkId: net.id, name: 'Х', unit: 'pcs' } })] } })
  check('призупинено — змінювати не можна (STAFF_PAUSED)', pausedPush.json?.rejected?.[0]?.code === 'STAFF_PAUSED')
  const asked = await api('/api/members/request', { token: olena.token, body: { networkId: net.id } })
  const requests = (await api('/api/members/requests', { token: owner.token })).json?.requests ?? []
  check('запит «дозвольте працювати» дійшов власнику', asked.status === 200 && requests.length === 1 && requests[0].networkId === net.id && requests[0].kind === 'paused', JSON.stringify(requests))
  await api('/api/members/request/answer', { token: owner.token, body: { networkId: net.id, userId: olena.user.id, allow: true } })
  check('власник дозволив — роботу відновлено', !(await api('/api/me', { token: olena.token })).ro[net.id] && !(await netOf()).staffAccess?.[olena.user.id]?.paused)

  // звільнити — мережа зникає, акаунт і свій бізнес лишаються
  const fired = await api('/api/members/status', { token: owner.token, body: { networkId: net.id, userId: olena.user.id, status: 'fired' } })
  const loginFired = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  const hers = (await api('/api/sync?since=0', { token: olena.token })).json?.records ?? []
  check('звільнено — з мережі прибрано, акаунт і свій бізнес лишились', fired.status === 200 && !(await netOf()).memberIds.includes(olena.user.id) && loginFired.status === 200 && !hers.some((r) => r.id === net.id) && hers.some((r) => r.id === 'net-own'))

  // нове посилання → знову в мережі → вийти самому
  const second = (await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, storeIds: ['st-b'], preset: null } })).json
  await api('/api/members/join', { token: olena.token, body: { token: second.token } })
  check('нове посилання без набору — у мережі без доступу', (await netOf()).memberIds.includes(olena.user.id) && Object.keys((await netOf()).memberPermissions[olena.user.id].locations['st-b'] ?? {}).length === 0)
  const left = await api('/api/members/leave', { token: olena.token, body: { networkId: net.id } })
  check('людина вийшла з мережі сама', left.status === 200 && !(await netOf()).memberIds.includes(olena.user.id))

  // ролі мережі (рішення власника 2026-11-29): своя роль у запрошенні дає саме її галочки; без правила «Працівники» ролі не змінити
  let withRoles = await netOf()
  withRoles = { ...withRoles, roles: { 'role-shelf': { custom: true, label: 'Викладка', rules: ['productsView', 'labelsPrint', 'bogus'] } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: withRoles })] } })
  const roleInvite = (await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, storeIds: ['st-b'], preset: 'role-shelf' } })).json
  check('запрошення зі своєю роллю мережі', roleInvite?.invite?.preset === 'role-shelf', JSON.stringify(roleInvite))
  const shelf = (await api('/api/auth/register', { body: { lastName: 'Викладач', firstName: 'Степан', email: 'shelf@staff.test', password: 'Shelf12345' } })).json
  await api('/api/members/join', { token: shelf.token, body: { token: roleInvite.token } })
  const shelfRules = (await netOf()).memberPermissions?.[shelf.user.id]?.locations?.['st-b'] ?? {}
  check('своя роль дала саме свої галочки (невідомі — геть)', shelfRules.productsView === true && shelfRules.labelsPrint === true && !shelfRules.sell && !('bogus' in shelfRules), JSON.stringify(shelfRules))
  const shelfNet = await netOf(shelf.token)
  await api('/api/sync/push', { token: shelf.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...shelfNet, roles: { seller: { label: 'Хак', rules: ['sell'] } } } })] } })
  check('працівник без правила «Працівники» ролі не змінює', (await netOf()).roles?.seller === undefined && Boolean((await netOf()).roles?.['role-shelf']))

  // «Код для роботи» (рішення власника 2026-11-29): людина бере код у профілі → власник вписує → бачить, хто це → «Додати»
  const coder = (await api('/api/auth/register', { body: { lastName: 'Кодова', firstName: 'Марія', email: 'code@staff.test', password: 'Code12345' } })).json
  const first = (await api('/api/members/code', { token: coder.token, body: {} })).json
  const mine = (await api('/api/members/code', { token: coder.token, body: {} })).json
  check('код: 6 знаків без схожих символів, діє годину', /^[A-HJKMNP-Z2-9]{6}$/.test(mine?.code ?? '') && Date.parse(mine.expiresAt) - Date.now() > 59 * 60000, JSON.stringify(mine))
  const status = await api(`/api/members/code?code=${first.code}`, { token: coder.token })
  check('пристрій бачить, що його код ще діє (той самий цілу годину)', status.json?.valid === true && Boolean(status.json?.expiresAt), JSON.stringify(status.json))
  const strangerStatus = await api(`/api/members/code?code=${first.code}`, { token: owner.token })
  check('чужий код через «мій код» не перевірити', strangerStatus.json?.valid === false)
  const dashed = `${mine.code.slice(0, 3).toLowerCase()}-${mine.code.slice(3)}`
  const seen = await api('/api/members/code/check', { token: owner.token, body: { networkId: net.id, code: dashed } })
  check('власник бачить, хто це (дефіс і малі літери не заважають)', seen.status === 200 && seen.json?.name === 'Кодова М.' && seen.json?.already === false, JSON.stringify(seen.json))
  const strangerCheck = await api('/api/members/code/check', { token: shelf.token, body: { networkId: net.id, code: mine.code } })
  check('без правила «Працівники» код не перевірити', strangerCheck.status === 403)
  const added = await api('/api/members/add', { token: owner.token, body: { networkId: net.id, code: mine.code, storeIds: ['st-a'], preset: 'role-shelf' } })
  const coderRules = (await netOf()).memberPermissions?.[coder.user.id]?.locations?.['st-a'] ?? {}
  check('додано за кодом з роллю у вибраній точці', added.status === 200 && (await netOf()).memberIds.includes(coder.user.id) && coderRules.labelsPrint === true && !coderRules.sell, JSON.stringify(added.json))
  const reused = await api('/api/members/add', { token: owner.token, body: { networkId: net.id, code: mine.code, storeIds: ['st-a'], preset: 'seller' } })
  check('код одноразовий', reused.status === 404)
  const otherDevice = await api('/api/members/code/check', { token: owner.token, body: { networkId: net.id, code: first.code } })
  check('людину додано — її коди з інших пристроїв більше не діють', otherDevice.status === 404)
  let locked = null
  for (let i = 0; i < 8 && !locked; i += 1) {
    const r = await api('/api/members/code/check', { token: owner.token, body: { networkId: net.id, code: 'ZZZZZZ' } })
    if (r.status === 429) locked = r
  }
  check('підбір коду: після 5 помилок — пауза (429)', Boolean(locked), JSON.stringify(locked?.json ?? ''))

  // перехід старих акаунтів працівників (власник їх створював): призупинений → свій акаунт, призупинено в мережі;
  // заготовка без пароля (посилання не використали) → видалено з мережі й бази
  await db.query("INSERT INTO users (id, email, password_hash, profile, kind, employer_id, status) VALUES ('legacy-p', 'petro@staff.test', 'x', '{}', 'staff', $1, 'paused')", [owner.user.id])
  await db.query("INSERT INTO users (id, email, password_hash, profile, kind, employer_id, status, invite_hash) VALUES ('legacy-i', 'ivan@staff.test', 'x', '{}', 'staff', $1, 'active', 'hash')", [owner.user.id])
  await db.query("UPDATE records SET data = jsonb_set(data, '{memberIds}', (data->'memberIds') || '[\"legacy-p\", \"legacy-i\"]'::jsonb) WHERE collection = 'networks' AND id = $1", [net.id])
  server.kill()
  await wait(500)
  await start()
  const users = (await db.query("SELECT id, kind FROM users WHERE id IN ('legacy-p', 'legacy-i')")).rows
  const after = await netOf()
  check(
    'старі працівники: свій акаунт (призупинено в мережі), заготовку прибрано',
    users.length === 1 && users[0].kind === 'owner' && after.staffAccess?.['legacy-p']?.paused === true && after.memberIds.includes('legacy-p') && !after.memberIds.includes('legacy-i'),
    JSON.stringify({ users, members: after.memberIds })
  )
} finally {
  server?.kill()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL OK')
process.exit(failed ? 1 : 0)
