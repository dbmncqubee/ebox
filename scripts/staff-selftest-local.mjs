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
const apiRaw = async (path, { token, body } = {}) => {
  const res = await fetch(`http://localhost:${PORT}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  // ro — «лише перегляд» по мережах (заголовок X-EBox-Readonly: JSON { мережа | '*' → текст })
  const header = res.headers.get('x-ebox-readonly')
  return { status: res.status, ro: header ? JSON.parse(decodeURIComponent(header)) : {}, json: await res.json().catch(() => null) }
}
// реєстрація й вхід з нового пристрою чекають код із пошти (server/email-auth.js): у перевірці сервер віддає код сам
// (MAIL_DEV_ECHO=1, лише без ключів пошти й не на Railway) — і ми одразу його вводимо
const api = async (path, opts = {}) => {
  // між запрошеннями однієї людини — 30 с (server/members.js); перевірка не чекає: попередні запрошення «старіють» на хвилину
  if (path === '/api/members/invite') await db.query("UPDATE invites SET created_at = created_at - interval '1 minute'")
  const r = await apiRaw(path, opts)
  if (!r.json?.needCode || !r.json.devCode) return r
  return apiRaw('/api/auth/verify', { ...opts, token: undefined, body: { ticket: r.json.ticket, code: r.json.devCode, device: opts.body?.device } })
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
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: url, KEP_SECRET: 'selftest-only', FISCAL_UNSIGNED_FOR_TEST: '1', DPS_FS_BASE: 'http://localhost:9/fs' }, stdio: ['ignore', 'pipe', 'pipe'] })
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

  // новий працівник (рішення власника 2026-12-01): власник вписує ПІБ і пошту → лист із посиланням на 7 днів (2026-12-08) у «Магазин А» з роллю «Продавець»
  const person = { lastName: 'Касирка', firstName: 'Олена', middleName: 'Петрівна', email: 'Olena@Staff.test' }
  const noName = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, lastName: '', storeIds: ['st-a'], preset: 'seller' } })
  check('без прізвища посилання не створити', noName.status === 400 && noName.json?.field === 'lastName')
  const noPlace = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, storeIds: [], preset: 'seller' } })
  check('без точки посилання не створити', noPlace.status === 400 && noPlace.json?.code === 'NO_PLACES')
  const taken = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, email: 'owner@staff.test', storeIds: ['st-a'], preset: 'seller' } })
  check('пошта вже є в EBox — відмова', taken.status === 409 && taken.json?.code === 'EMAIL_TAKEN')
  const created = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, ...person, storeIds: ['st-a'], preset: 'seller' } })
  let token = created.json?.token
  const hours = (Date.parse(created.json?.invite?.expiresAt) - Date.now()) / 3600000
  check('власник запросив — посилання на 7 днів, лист у черзі', created.status === 200 && Boolean(token) && hours > 167.9 && hours <= 168 && created.json?.mail === 'queued', JSON.stringify(created.json?.error ?? created.json?.mail))
  // «Надіслати лист ще раз» — не частіше раз на хвилину; «Показати посилання» — нове посилання, старе більше не діє
  const soon = await api('/api/members/invite/resend', { token: owner.token, body: { networkId: net.id, id: created.json?.invite?.id } })
  check('«Надіслати лист ще раз» одразу — 429', soon.status === 429 && soon.json?.code === 'TOO_SOON')
  const shown = await api('/api/members/invite/resend', { token: owner.token, body: { networkId: net.id, id: created.json?.invite?.id, show: true } })
  check('«Показати посилання» — нове посилання', shown.status === 200 && Boolean(shown.json?.token) && shown.json.token !== token)
  check('старе посилання після нового не діє', (await api(`/api/members/invite?token=${encodeURIComponent(token)}`)).status === 410)
  token = shown.json?.token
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
  // ключ касира: власник лише ПРОСИТЬ, касир завантажує сам — за посиланням без входу чи зі своєї вкладки (власник 2026-12-10)
  const k = (taxId, owner = 'КАСИРКА ОЛЕНА') => ({ info: { owner, taxId }, material: { data: 'x', password: 'x' } })
  const self = await api('/api/kep', { token: olena.token, body: k('1234567890') })
  check('працівник «Організацію» не додасть', self.status === 403)
  const noReq = await api('/api/kep/mine', { token: olena.token, body: { networkId: net.id, ...k('1234567890') } })
  check('без запиту власника свій ключ не завантажити', noReq.status === 404)
  const notOwner = await api('/api/kep/request', { token: olena.token, body: { networkId: net.id, userId: olena.user.id } })
  check('запитати ключ може лише власник', notOwner.status === 403)
  const req = await api('/api/kep/request', { token: owner.token, body: { networkId: net.id, userId: olena.user.id } })
  check('власник запросив ключ касира', req.status === 200 && Boolean(req.json?.token) && Boolean(req.json?.request?.expiresAt), JSON.stringify(req.json))
  const twice = await api('/api/kep/request', { token: owner.token, body: { networkId: net.id, userId: olena.user.id } })
  check('повторний запит одразу — 429', twice.status === 429)
  const mineReq = await api('/api/kep/mine', { token: olena.token })
  check('у касира — запит (крапка й вкладка «Ключ касира»)', mineReq.json?.requests?.length === 1 && mineReq.json.requests[0].networkId === net.id && !mineReq.json.key, JSON.stringify(mineReq.json))
  const pend = await api(`/api/kep/people?networkId=${net.id}`, { token: owner.token })
  check('власник бачить, що запит чекає', Boolean(pend.json?.requests?.[olena.user.id]), JSON.stringify(pend.json))
  const linkInfo = await api('/api/kep/link/info', { body: { token: req.json.token } })
  check('посилання без входу: чий ключ і хто просить', linkInfo.status === 200 && /Касирка/.test(linkInfo.json?.name ?? '') && Boolean(linkInfo.json?.owner), JSON.stringify(linkInfo.json))
  const orgKey = await api('/api/kep/link', { body: { token: req.json.token, ...k('12345678', 'ТОВ') } })
  check('ключ організації замість ключа касира — відмова', orgKey.status === 400 && orgKey.json?.code === 'NOT_PERSONAL', JSON.stringify(orgKey.json))
  const strange = await api('/api/kep/link', { body: { token: req.json.token, ...k('1234567892', 'ПЕТРЕНКО ІВАН') } })
  check('чужий ключ (інше ПІБ) за посиланням — відмова', strange.status === 400 && strange.json?.code === 'NAME_MISMATCH', JSON.stringify(strange.json))
  const oneName = await api('/api/kep/link', { body: { token: req.json.token, ...k('1234567893', 'КАСИРКА ОКСАНА ПЕТРІВНА') } })
  check('те саме прізвище, інше ім’я — відмова', oneName.status === 400 && oneName.json?.code === 'NAME_MISMATCH', JSON.stringify(oneName.json))
  check('після відмови посилання діє далі', (await api('/api/kep/link/info', { body: { token: req.json.token } })).status === 200)
  check('токен посилання — не в адресі запиту', (await api(`/api/kep/link?token=${encodeURIComponent(req.json.token)}`)).status !== 200)
  const upKey = await api('/api/kep/link', { body: { token: req.json.token, ...k('1234567891') } })
  check('касир завантажив ключ за посиланням без входу', upKey.status === 200 && upKey.json?.org?.taxId === '1234567891', JSON.stringify(upKey.json))
  check('посилання одноразове', (await api('/api/kep/link/info', { body: { token: req.json.token } })).status === 410)
  await wait(300)
  const seen = await api(`/api/kep/people?networkId=${net.id}`, { token: owner.token })
  const ownOrgs = (await api('/api/kep/orgs', { token: owner.token })).json?.orgs ?? []
  check('власник бачить ключ касира, запиту вже немає', seen.json?.people?.some((p) => p.userId === olena.user.id && p.taxId === '1234567891') && !seen.json.requests[olena.user.id], JSON.stringify(seen.json))
  check('ключ касира не в «Організаціях» власника, без файлу й пароля', !ownOrgs.some((o) => o.taxId === '1234567891') && !JSON.stringify(seen.json).includes('password'))
  check('після ключа «від свого імені» сам не вмикається — вибирає власник', !(await netOf()).ownKeySigners?.includes(olena.user.id), JSON.stringify((await netOf()).ownKeySigners))
  const mineAfter = await api('/api/kep/mine', { token: olena.token })
  check('у касира — його ключ, запиту немає', mineAfter.json?.requests?.length === 0 && mineAfter.json?.key?.taxId === '1234567891', JSON.stringify(mineAfter.json))
  check('працівник ключів інших не бачить', (await api(`/api/kep/people?networkId=${net.id}`, { token: olena.token })).status === 403)
  // ключ — лише за посиланням чи зі свого акаунта: «Відкрити тут» на пристрої власника прибрано (власник 2026-12-10)
  const hereLink = await apiRaw('/api/kep/request/here', { token: owner.token, body: { networkId: net.id, userId: olena.user.id } })
  check('«Відкрити тут» більше немає', hereLink.status === 404, String(hereLink.status))
  const del = await api('/api/kep/delete', { token: owner.token, body: { taxId: '1234567891', networkId: net.id, forUserId: olena.user.id } })
  check('власник видалив ключ касира', del.status === 200 && (await api(`/api/kep/people?networkId=${net.id}`, { token: owner.token })).json.people.length === 0)
  const leave = await api('/api/members/leave', { token: olena.token, body: { networkId: net.id } })
  check('працівник сам не «виходить» — звільняє власник', leave.status === 400 && (await netOf()).memberIds.includes(olena.user.id))
  const sneak = await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...cur, memberIds: [...cur.memberIds, 'someone'] } })] } })
  check('людей з пристрою не додати (лише посиланням)', sneak.json?.applied?.length === 1 && !(await netOf()).memberIds.includes('someone'))
  const notManager = await api('/api/members/status', { token: olena.token, body: { networkId: net.id, userId: owner.user.id, status: 'fired' } })
  check('працівник без правила «Працівники» нікого не звільняє', notManager.status === 403)

  // робочий час: магазини мережі працюють з +3 год до +5 год — поза ним у мережі власника лише перегляд
  cur = await netOf()
  const shut = { days: Array.from({ length: 7 }, () => ({ from: hhmm(180), to: hhmm(300) })) }
  const openNow = { days: Array.from({ length: 7 }, () => ({ from: hhmm(-60), to: hhmm(60) })) }
  const closed = { ...cur, hours: shut }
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
  // свій графік людини в її магазині (рішення власника 2026-12-04: час людини — на кожному магазині окремо)
  const ownHours = { ...closed, staffAccess: { [olena.user.id]: { hoursAt: Object.fromEntries(closed.stores.map((s) => [s.id, openNow])) } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: ownHours })] } })
  await wait(31000)
  check('свій графік у магазині діє замість графіка магазину', !(await api('/api/me', { token: olena.token })).ro[net.id])
  // загального графіка працівників більше немає — старе network.staffHours не діє
  const oldStaff = { ...cur, hours: openNow, staffHours: shut, staffAccess: {} }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: oldStaff })] } })
  await wait(31000)
  check('старий загальний графік працівників не діє', !(await api('/api/me', { token: olena.token })).ro[net.id])
  const anyHours = { ...closed, staffAccess: { [olena.user.id]: { hours: 'any' } } }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: anyHours })] } })
  await wait(31000)
  check('старе «Без обмежень» — працює поза графіком', !(await api('/api/me', { token: olena.token })).ro[net.id])
  // за графіком її магазину (рішення власника 2026-12-01): мережа зачинена, «Магазин А» — свій, відкритий
  const byPoint = { ...closed, staffHours: undefined, staffAccess: {}, stores: closed.stores.map((s) => (s.id === 'st-a' ? { ...s, hours: 'any' } : s)) }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: byPoint })] } })
  await wait(31000)
  check('графік магазину: «Магазин А» цілодобово — працює, хоч мережа зачинена', !(await api('/api/me', { token: olena.token })).ro[net.id])
  const pointClosed = { ...byPoint, stores: byPoint.stores.map(({ hours: _h, ...s }) => s) }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: pointClosed })] } })
  await wait(31000)
  check('графік магазину: як у мережі (зачинено) — лише перегляд', Boolean((await api('/api/me', { token: olena.token })).ro[net.id]))
  // робочий час ПО ТОЧКАХ (2026-12-04): «Магазин А» цілодобово, «Магазин Б» зачинено — в Б лише перегляд, в А працює
  const olenaRules = pointClosed.memberPermissions?.[olena.user.id] ?? { v: 2, network: {}, locations: {} }
  const perPlace = {
    ...byPoint,
    memberPermissions: { ...pointClosed.memberPermissions, [olena.user.id]: { ...olenaRules, locations: { ...olenaRules.locations, 'st-b': { ...olenaRules.locations['st-a'], writeoff: true } } } },
  }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: perPlace })] } })
  await wait(31000)
  const mixed = await api('/api/me', { token: olena.token })
  check('по точках: мережа не «лише перегляд», зачинено лише «Магазин Б»', !mixed.ro[net.id] && JSON.stringify(mixed.ro[`closed:${net.id}`]?.ids) === '["st-b"]', JSON.stringify(mixed.ro))
  const docB = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'stockDocs', id: 'd-b', data: { id: 'd-b', networkId: net.id, type: 'writeoff', status: 'draft', storeId: 'st-b', lines: [] } })] } })
  check('по точках: документ у зачиненому «Магазині Б» — відмова OUT_OF_HOURS', docB.json?.rejected?.[0]?.code === 'OUT_OF_HOURS', JSON.stringify(docB.json))
  const netWide = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'products', id: 'p-pp', data: { id: 'p-pp', networkId: net.id, name: 'Х', unit: 'pcs' } })] } })
  check('по точках: дія на всю мережу — не через робочий час', netWide.json?.rejected?.[0]?.code !== 'OUT_OF_HOURS', JSON.stringify(netWide.json))
  const cashB = await api('/api/cash/open', { token: olena.token, body: { networkId: net.id, storeId: 'st-b', registrarId: 'none' } })
  const cashA = await api('/api/cash/open', { token: olena.token, body: { networkId: net.id, storeId: 'st-a', registrarId: 'none' } })
  check('по точках: каса зачиненого «Магазину Б» — 403 OUT_OF_HOURS, «Магазину А» — не через час', cashB.json?.code === 'OUT_OF_HOURS' && cashA.json?.code !== 'OUT_OF_HOURS', `${JSON.stringify(cashB.json)} ${JSON.stringify(cashA.json)}`)
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...pointClosed, hours: undefined } })] } })

  // призупинити → лише перегляд у цій мережі; запит «дозвольте працювати» → власник дозволив → працює
  const paused = await api('/api/members/status', { token: owner.token, body: { networkId: net.id, userId: olena.user.id, status: 'paused' } })
  const afterPause = await api('/api/me', { token: olena.token })
  check('призупинено — у мережі власника лише перегляд', paused.status === 200 && afterPause.ro[net.id] === 'Вашу роботу призупинено власником бізнесу', JSON.stringify(afterPause.ro))
  const pausedPush = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'products', id: 'p-ro2', data: { id: 'p-ro2', networkId: net.id, name: 'Х', unit: 'pcs' } })] } })
  check('призупинено — змінювати не можна (STAFF_PAUSED)', pausedPush.json?.rejected?.[0]?.code === 'STAFF_PAUSED')
  // аудит 2026-12-08: зміна лише поля (fields) без networkId у даних — теж відмова (мережу сервер бере із запису в базі)
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'products', id: 'p-ro3', data: { id: 'p-ro3', networkId: net.id, name: 'Олія', unit: 'pcs', salePrice: 50 } })] } })
  const sneaky = await api('/api/sync/push', { token: olena.token, body: { ops: [op({ type: 'put', collection: 'products', id: 'p-ro3', fields: ['salePrice'], data: { salePrice: 1 } })] } })
  const sneakyRows = (await db.query("SELECT data FROM records WHERE collection = 'products' AND id = 'p-ro3'")).rows
  check('призупинено — зміна поля без мережі в даних теж не проходить', sneaky.json?.rejected?.[0]?.code === 'STAFF_PAUSED' && sneakyRows[0]?.data.salePrice === 50, JSON.stringify([sneaky.json, sneakyRows[0]?.data]))
  const asked = await api('/api/members/request', { token: olena.token, body: { networkId: net.id } })
  const requests = (await api('/api/members/requests', { token: owner.token })).json?.requests ?? []
  check('запит «дозвольте працювати» дійшов власнику', asked.status === 200 && requests.length === 1 && requests[0].networkId === net.id && requests[0].kind === 'paused', JSON.stringify(requests))
  await api('/api/members/request/answer', { token: owner.token, body: { networkId: net.id, userId: olena.user.id, allow: true } })
  check('власник дозволив — роботу відновлено', !(await api('/api/me', { token: olena.token })).ro[net.id] && !(await netOf()).staffAccess?.[olena.user.id]?.paused)

  // звільнити — акаунт працівника видаляється цілком, ключ касира теж
  await api('/api/kep/request', { token: owner.token, body: { networkId: net.id, userId: olena.user.id } })
  const keyAgain = await api('/api/kep/mine', { token: olena.token, body: { networkId: net.id, ...k('1234567891') } })
  check('перед звільненням касир додав ключ зі свого акаунта', keyAgain.status === 200, JSON.stringify(keyAgain.json))
  const fired = await api('/api/members/status', { token: owner.token, body: { networkId: net.id, userId: olena.user.id, status: 'fired' } })
  const loginFired = await api('/api/auth/login', { body: { email: 'olena@staff.test', password: 'Olena1234' } })
  const meFired = await api('/api/me', { token: olena.token })
  check('звільнено — з мережі прибрано, акаунт видалено (увійти не вийде)', fired.status === 200 && !(await netOf()).memberIds.includes(olena.user.id) && loginFired.status === 401 && meFired.status === 401)
  await wait(300)
  const keysAfterFire = (await api(`/api/kep/people?networkId=${net.id}`, { token: owner.token })).json
  check('звільнено — ключа касира більше немає, «від свого ключа» прибрано', !keysAfterFire?.people?.some((p) => p.userId === olena.user.id) && !(await netOf()).ownKeySigners?.includes(olena.user.id), JSON.stringify(keysAfterFire))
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
  // аудит 2026-12-04: шаблони ролей — лише власник, навіть з правилом «Працівники»; застарілий запис власника не знімає паузу
  {
    const before = await netOf()
    const perm = before.memberPermissions[shelf.user.id]
    await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...before, memberPermissions: { ...before.memberPermissions, [shelf.user.id]: { ...perm, network: { ...(perm.network ?? {}), members: true } } } } })] } })
    check('довіреному дали «Працівники»', (await netOf()).memberPermissions[shelf.user.id]?.network?.members === true)
    const trustedNet = await netOf(shelf.token)
    await api('/api/sync/push', { token: shelf.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...trustedNet, roles: { ...(trustedNet.roles ?? {}), 'role-shelf': { custom: true, label: 'Викладка', rules: ['productsView', 'members'] } } } })] } })
    check('довірений з «Працівниками» шаблони ролей не змінює', JSON.stringify((await netOf()).roles?.['role-shelf']?.rules) === JSON.stringify(before.roles?.['role-shelf']?.rules), JSON.stringify((await netOf()).roles))
    const stale = await netOf()
    await api('/api/members/status', { token: owner.token, body: { networkId: net.id, userId: back.user.id, status: 'paused' } })
    const seen = (await netOf(shelf.token)).staffAccess?.[back.user.id]
    check('довірений бачить, хто призупинений (і лише це)', seen?.paused === true && Object.keys(seen).length === 1, JSON.stringify(seen))
    await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...stale, name: stale.name } })] } })
    check('застарілий запис мережі власника паузу не знімає', (await netOf()).staffAccess?.[back.user.id]?.paused === true, JSON.stringify((await netOf()).staffAccess))
    await api('/api/members/status', { token: owner.token, body: { networkId: net.id, userId: back.user.id, status: 'active' } })
    const after = await netOf()
    await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net.id, data: { ...after, memberPermissions: { ...after.memberPermissions, [shelf.user.id]: perm } } })] } })
    check('«Працівники» довіреному прибрали', !(await netOf()).memberPermissions[shelf.user.id]?.network?.members)
  }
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

  // аудит 2026-12-13: двоє приймають запрошення одночасно — обидва в мережі (мережу читаємо й пишемо під замком)
  const race = async (email) =>
    (await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, lastName: 'Гонка', firstName: 'Тест', email, storeIds: ['st-a'], preset: 'seller' } })).json
  const inv1 = await race('race1@staff.test')
  const inv2 = await race('race2@staff.test')
  const [j1, j2] = await Promise.all([inv1, inv2].map((i) => api('/api/members/join', { body: { token: i?.token, password: 'Race12345' } })))
  const raced = await netOf()
  check(
    'двоє прийняли запрошення одночасно — обидва в мережі',
    Boolean(j1.json?.user?.id && j2.json?.user?.id) && raced.memberIds.includes(j1.json.user.id) && raced.memberIds.includes(j2.json.user.id),
    JSON.stringify({ members: raced.memberIds, j1: j1.json?.error, j2: j2.json?.error })
  )

  // аудит 2026-12-13: мережу видалено — її працівників теж (раніше акаунти лишались без мережі, а пошта — «зайнятою»)
  const net2 = { id: 'net-gone', ownerId: owner.user.id, name: 'Друга', named: true, memberIds: [], stores: [{ id: 'g-a', name: 'Г', address: '' }], warehouses: [] }
  await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'put', collection: 'networks', id: net2.id, data: net2 })] } })
  const inv3 = (await api('/api/members/invite', { token: owner.token, body: { networkId: net2.id, lastName: 'Тимчасовий', firstName: 'Б', email: 'gone@staff.test', storeIds: ['g-a'], preset: 'seller' } })).json
  const gone = (await api('/api/members/join', { body: { token: inv3?.token, password: 'Gone12345' } })).json
  check('(працівник другої мережі увійшов)', Boolean(gone?.token), JSON.stringify(gone))
  const delNet = await api('/api/sync/push', { token: owner.token, body: { ops: [op({ type: 'delete', collection: 'networks', id: net2.id })] } })
  const goneRows = (await db.query('SELECT 1 FROM users WHERE id = $1', [gone?.user?.id ?? ''])).rows
  check(
    'мережу видалено — акаунт її працівника теж (сеанс не діє)',
    delNet.json?.applied?.length === 1 && goneRows.length === 0 && (await api('/api/me', { token: gone?.token })).status === 401,
    JSON.stringify(delNet.json)
  )
  // запобіжник: акаунт працівника мережі, якої вже немає (видалили до виправлення), пошту не тримає
  await db.query("INSERT INTO users (id, email, password_hash, profile, staff_of, email_verified_at) VALUES ('orphan-1', 'orphan@staff.test', 'x', '{}', 'net-never', now())")
  const inv4 = await api('/api/members/invite', { token: owner.token, body: { networkId: net.id, lastName: 'Сирота', firstName: 'В', email: 'orphan@staff.test', storeIds: ['st-a'], preset: 'seller' } })
  const orphanJoin = (await api('/api/members/join', { body: { token: inv4.json?.token, password: 'Orphan123' } })).json
  check(
    'пошта працівника видаленої мережі — знову вільна',
    inv4.status === 200 && Boolean(orphanJoin?.user?.id) && orphanJoin.user.id !== 'orphan-1' && (await netOf()).memberIds.includes(orphanJoin.user.id),
    JSON.stringify([inv4.json, orphanJoin])
  )
} finally {
  server?.kill()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL OK')
process.exit(failed ? 1 : 0)
