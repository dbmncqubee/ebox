/**
 * Перевірка людей мережі (server/members.js) на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite, у пам’яті) → свій server.js →
 * сценарій через HTTP. Railway і справжня база не зачіпаються.
 *   node scripts/staff-selftest-local.mjs
 * Власник вписує ПІБ і пошту → посилання на 24 год → людина створює пароль і вже в мережі з роллю → свого бізнесу й ключа КЕП
 * не має → робочий час і «призупинити» (поза ним — лише перегляд) → запит «дозвольте працювати» → звільнити (акаунт
 * видаляється) → повернути новим посиланням → ролі → перехід старих акаунтів працівників.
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

  // новий працівник (рішення власника 2026-12-01): власник вписує ПІБ і пошту → посилання на 24 год у «Магазин А» з роллю «Продавець»
  const person = { lastName: 'Касирка', firstName: 'Олена', middleName: 'Петрівна', email: 'Olena@Staff.test' }
  const noName = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, lastName: '', storeIds: ['st-a'], preset: 'seller' } })
  check('без прізвища посилання не створити', noName.status === 400 && noName.json?.field === 'lastName')
  const noPlace = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, storeIds: [], preset: 'seller' } })
  check('без точки посилання не створити', noPlace.status === 400 && noPlace.json?.code === 'NO_PLACES')
  const taken = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, email: 'owner@staff.test', storeIds: ['st-a'], preset: 'seller' } })
  check('пошта вже є в EBox — відмова', taken.status === 409 && taken.json?.code === 'EMAIL_TAKEN')
  const created = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, storeIds: ['st-a'], preset: 'seller' } })
  const token = created.json?.token
  const hours = (Date.parse(created.json?.invite?.expiresAt) - Date.now()) / 3600000
  check('власник створив посилання на 24 години', created.status === 200 && Boolean(token) && hours > 23.9 && hours <= 24, JSON.stringify(created.json?.error ?? ''))
  const listed = (await api(`/api/members/invites?networkId=${net.id}`, { token: owner.token })).json?.invites ?? []
  check('у списку «Чекає пароля» — ПІБ і пошта', listed.length === 1 && listed[0].lastName === 'Касирка' && listed[0].email === 'olena@staff.test', JSON.stringify(listed))
  const info = await api(`/api/members/invite?token=${encodeURIComponent(token)}`)
  check(
    'посилання без входу показує, хто кличе, куди, ПІБ і пошту',
    info.json?.owner === 'Власник О. І.' && info.json?.network === 'Маркет' && info.json?.stores?.[0] === 'Магазин А' && info.json?.firstName === 'Олена' && info.json?.email === 'olena@staff.test',
    JSON.stringify(info.json)
  )
  const weak = await api('/api/members/join', { body: { token, password: '123' } })
  check('слабкий пароль — відмова, посилання діє далі', weak.status === 400 && (await api(`/api/members/invite?token=${encodeURIComponent(token)}`)).status === 200)

  // людина створює пароль — акаунт працівника, одразу в мережі з роллю й увійшла
  const olena = (await api('/api/members/join', { body: { token, password: 'Olena1234' } })).json
  check('працівник створив пароль — у мережі, увійшов', olena?.networkId === net.id && olena?.storeId === 'st-a' && Boolean(olena?.token) && olena?.user?.staffOf === net.id, JSON.stringify(olena))
  const waiting = (await api(`/api/members/invites?networkId=${net.id}`, { token: owner.token })).json?.invites ?? []
  check('створив пароль — у списку «Чекає пароля» його вже немає', waiting.length === 0, JSON.stringify(waiting))
  const again = await api('/api/members/join', { body: { token, password: 'Olena1234' } })
  check('посилання одноразове', again.status === 410)
  const login = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  check('працівник входить своєю поштою й паролем', login.status === 200)
  let cur = await netOf()
  check('правила з посилання: «Продавець» у «Магазин А»', cur.memberIds.includes(olena.user.id) && cur.memberPermissions?.[olena.user.id]?.locations?.['st-a']?.sell === true && !cur.memberPermissions[olena.user.id].locations['st-b'])
  check('людина бачить мережу власника', Boolean(await netOf(olena.token)))
  const own = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'networks', id: 'net-own', data: { id: 'net-own', ownerId: olena.user.id, name: 'Свій', memberIds: [], stores: [], warehouses: [] } })] } })
  check('працівник не створить свій бізнес', own.json?.applied?.length === 0 && own.json?.rejected?.length === 1, JSON.stringify(own.json))
  const kep = await api('/api/kep', { token: olena.token, body: { info: { owner: 'Х', taxId: '1234567890' }, material: { data: 'x', password: 'x' } } })
  check('працівник не завантажить ключ КЕП', kep.status === 403)
  const leave = await api('/api/members/leave', { token: olena.token, body: { networkId: net.id } })
  check('працівник сам не «виходить» — звільняє власник', leave.status === 400 && (await netOf()).memberIds.includes(olena.user.id))
  const sneak = await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...cur, memberIds: [...cur.memberIds, 'someone'] } })] } })
  check('людей з пристрою не додати (лише посиланням)', sneak.json?.applied?.length === 1 && !(await netOf()).memberIds.includes('someone'))
  const notManager = await api('/api/members/status', { token: olena.token, body: { networkId: net.id, userId: owner.user.id, status: 'fired' } })
  check('працівник без правила «Працівники» нікого не звільняє', notManager.status === 403)

  // робочий час: поза ним (з +3 год до +5 год) — у мережі власника лише перегляд
  cur = await netOf()
  const closed = { ...cur, staffHours: { days: Array.from({ length: 7 }, () => ({ from: hhmm(180), to: hhmm(300) })) } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: closed })] } })
  await wait(31000) // кеш перевірки — 30 с
  const out = await api('/api/me', { token: olena.token })
  check('поза робочим часом — позначка «лише перегляд» для мережі власника', out.status === 200 && String(out.ro[net.id] ?? '').startsWith('Зараз неробочий час'), JSON.stringify(out.ro))
  check('поза робочим часом — дані мережі приходять', Boolean(await netOf(olena.token)))
  const outPush = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'products', id: 'p-ro', data: { id: 'p-ro', networkId: net.id, name: 'Х', unit: 'pcs' } })] } })
  check('у мережі власника змінювати не можна (дія чекає в черзі)', outPush.json?.rejected?.[0]?.code === 'OUT_OF_HOURS', JSON.stringify(outPush.json))
  const outBody = await api('/api/fops', { token: olena.token, body: { action: 'sync', networkId: net.id } })
  check('запит зі змінами в мережу «лише перегляд» — 403 OUT_OF_HOURS', outBody.status === 403 && outBody.json?.code === 'OUT_OF_HOURS')
  const loginOut = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  check('увійти поза робочим часом можна', loginOut.status === 200)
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
  // без загального графіка працівників — за графіком її магазину (рішення власника 2026-12-01): мережа зачинена, «Магазин А» — свій, відкритий
  const byPoint = { ...closed, staffHours: undefined, staffAccess: {}, hours: closed.staffHours, stores: closed.stores.map((s) => (s.id === 'st-a' ? { ...s, hours: 'any' } : s)) }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: byPoint })] } })
  await wait(31000)
  check('графік магазину: «Магазин А» цілодобово — працює, хоч мережа зачинена', !(await api('/api/me', { token: olena.token })).ro[net.id])
  const pointClosed = { ...byPoint, stores: byPoint.stores.map(({ hours: _h, ...s }) => s) }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: pointClosed })] } })
  await wait(31000)
  check('графік магазину: як у мережі (зачинено) — лише перегляд', Boolean((await api('/api/me', { token: olena.token })).ro[net.id]))
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...pointClosed, hours: undefined } })] } })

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

  // звільнити — акаунт працівника видаляється цілком
  const fired = await api('/api/members/status', { token: owner.token, body: { networkId: net.id, userId: olena.user.id, status: 'fired' } })
  const loginFired = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  const meFired = await api('/api/me', { token: olena.token })
  check('звільнено — з мережі прибрано, акаунт видалено (увійти не вийде)', fired.status === 200 && !(await netOf()).memberIds.includes(olena.user.id) && loginFired.status === 401 && meFired.status === 401)
  const rehire = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, storeIds: ['st-b'], preset: null } })
  const back = (await api('/api/members/join', { body: { token: rehire.json?.token, password: 'Olena5678' } })).json
  check('повернути — новим посиланням на ту саму пошту (без ролі — без доступу)', Boolean(back?.user?.id) && back.user.id !== olena.user.id && Object.keys((await netOf()).memberPermissions[back.user.id].locations['st-b'] ?? {}).length === 0)

  // скасоване посилання більше не діє
  const cancelMe = (await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, lastName: 'Скасований', firstName: 'Іван', email: 'cancel@staff.test', storeIds: ['st-a'], preset: 'seller' } })).json
  await api('/api/members/invite/cancel', { token: owner.token, body: { networkId: net.id, id: cancelMe.invite.id } })
  check('скасоване посилання не діє', (await api('/api/members/join', { body: { token: cancelMe.token, password: 'Cancel1234' } })).status === 410)

  // ролі мережі (рішення власника 2026-11-29): своя роль у запрошенні дає саме її галочки; без правила «Працівники» ролі не змінити
  let withRoles = await netOf()
  withRoles = { ...withRoles, roles: { 'role-shelf': { custom: true, label: 'Викладка', rules: ['productsView', 'labelsPrint', 'bogus'] } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: withRoles })] } })
  const roleInvite = (await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, lastName: 'Викладач', firstName: 'Степан', email: 'shelf@staff.test', storeIds: ['st-b'], preset: 'role-shelf' } })).json
  check('запрошення зі своєю роллю мережі', roleInvite?.invite?.preset === 'role-shelf', JSON.stringify(roleInvite))
  const shelf = (await api('/api/members/join', { body: { token: roleInvite.token, password: 'Shelf12345' } })).json
  const shelfRules = (await netOf()).memberPermissions?.[shelf.user.id]?.locations?.['st-b'] ?? {}
  check('своя роль дала саме свої галочки (невідомі — геть)', shelfRules.productsView === true && shelfRules.labelsPrint === true && !shelfRules.sell && !('bogus' in shelfRules), JSON.stringify(shelfRules))
  const shelfNet = await netOf(shelf.token)
  await api('/api/sync/push', { token: shelf.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...shelfNet, roles: { seller: { label: 'Хак', rules: ['sell'] } } } })] } })
  check('працівник без правила «Працівники» ролі не змінює', (await netOf()).roles?.seller === undefined && Boolean((await netOf()).roles?.['role-shelf']))
  const strangerInvite = await api('/api/members/invite', { token: shelf.token, body: { networkId: net.id, lastName: 'Х', firstName: 'Х', email: 'x@staff.test', storeIds: ['st-b'], preset: null } })
  check('без правила «Працівники» посилання не створити', strangerInvite.status === 403)
  const oldCode = await api('/api/members/code', { token: shelf.token, body: {} })
  check('«Код для роботи» прибрано', oldCode.status === 404)

  // перехід старих акаунтів працівників (власник їх створював): призупинений → акаунт працівника мережі, призупинено;
  // заготовка без пароля (посилання не використали) → видалено з мережі й бази
  await db.query("INSERT INTO users (id, email, password_hash, profile, kind, employer_id, status) VALUES ('legacy-p', 'petro@staff.test', 'x', '{}', 'staff', $1, 'paused')", [owner.user.id])
  await db.query("INSERT INTO users (id, email, password_hash, profile, kind, employer_id, status, invite_hash) VALUES ('legacy-i', 'ivan@staff.test', 'x', '{}', 'staff', $1, 'active', 'hash')", [owner.user.id])
  await db.query("UPDATE records SET data = jsonb_set(data, '{memberIds}', (data->'memberIds') || '[\"legacy-p\", \"legacy-i\"]'::jsonb) WHERE collection = 'networks' AND id = $1", [net.id])
  server.kill()
  await wait(500)
  await start()
  const users = (await db.query("SELECT id, kind, staff_of FROM users WHERE id IN ('legacy-p', 'legacy-i')")).rows
  const after = await netOf()
  check(
    'старі працівники: акаунт працівника цієї мережі (призупинено), заготовку прибрано',
    users.length === 1 && users[0].kind === 'owner' && users[0].staff_of === net.id && after.staffAccess?.['legacy-p']?.paused === true && after.memberIds.includes('legacy-p') && !after.memberIds.includes('legacy-i'),
    JSON.stringify({ users, members: after.memberIds })
  )
} finally {
  server?.kill()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL OK')
process.exit(failed ? 1 : 0)
