/**
 * Сповіщення працівнику про зміни (server/shift-notices.js, push.js) на ЦЬОМУ комп’ютері: PGlite у пам’яті, свій server.js і
 * несправжня «служба сповіщень браузера», що розшифровує пуш так само, як телефон. Railway, Resend і служби Google / Apple не
 * зачіпаються. Запуск: node scripts/shift-notices-selftest-local.mjs
 */
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import https from 'node:https'
import { createRequire } from 'node:module'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

import { seedMembers } from './selftest-members.mjs'
import { changedDays, changeText, knownDay, scheduleOf, SHIFT_NOTICES_SCHEMA, staffNotice, teamNotice, tomorrowNotice } from '../server/shift-notices.js'
import { isPushEndpoint } from '../server/push.js'
import { addDays, clockIn } from '../src/lib/work-hours.js'

const ece = createRequire(createRequire(import.meta.url).resolve('web-push'))('http_ece')

// лише для несправжньої служби на localhost: самопідписаний сертифікат, більше ніде не вживається
const TLS = {
  key: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgwECGKgoI/C/mdmvQ
gH5zrmvemYFN/M8bneONkwr4zt2hRANCAAQ46CeU9bx97Ecsxw7HcgxT1v1ppgkt
k6mt95/Jj53bJrEPd2n0m7GWaGuqXFKD3/0dWZu2QC4HTXrSF8It374+
-----END PRIVATE KEY-----`,
  cert: `-----BEGIN CERTIFICATE-----
MIIBfzCCASWgAwIBAgIUFWXWH5y0x37rG1qsMNTVRkNQ570wCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIxNjEwMDM0MVoYDzIxMjYxMTIy
MTAwMzQxWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAAQ46CeU9bx97Ecsxw7HcgxT1v1ppgktk6mt95/Jj53bJrEPd2n0m7GW
aGuqXFKD3/0dWZu2QC4HTXrSF8It374+o1MwUTAdBgNVHQ4EFgQU7BxDBRU72uzF
gQjscjLMWuCtme0wHwYDVR0jBBgwFoAU7BxDBRU72uzFgQjscjLMWuCtme0wDwYD
VR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiBw4lv3MaISDF3jb8b6TcQ4
8GVYd6DBEtMevGM+JwZl+gIhAOiheWEqg9jDxhNQzbzKA00aLr50L6OAZIb/P/k2
vspS
-----END CERTIFICATE-----`,
}

const DB_PORT = 55483
const PORT = 8243
const PUSH_PORT = 8244

let failed = 0
let total = 0
const check = (name, ok, extra) => {
  total += 1
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`)
}
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), got)

/* ---------- 1. розрахунок: понеділок 14 грудня 2026 ---------- */

const NINE = { from: '09:00', to: '18:00' }
const week = (...days) => ({ days: days.map((d) => (d ? { ...NINE } : null)) })
const WEEKDAYS = week(1, 1, 1, 1, 1, 0, 0)
const SELL = { sell: true, productsView: true }
const net = (access = {}, extra = {}) => ({
  id: 'n1', ownerId: 'boss', memberIds: ['u'], name: 'Мережа',
  stores: [{ id: 's1', name: 'Центр' }, { id: 's2', name: 'Захід' }], warehouses: [],
  memberPermissions: { u: { v: 2, network: {}, locations: { s1: SELL, s2: SELL } } },
  staffAccess: { u: access },
  ...extra,
})
const own = (dates = {}) => net({ hoursAt: { s1: WEEKDAYS, s2: week(0, 0, 0, 0, 0, 0, 0) }, dates })
const say = (n, day) => {
  const r = tomorrowNotice(Array.isArray(n) ? n : [n], 'u', day)
  return r && [r.title, r.body]
}

// постійний графік 2/2 від понеділка 14-го: вівторок — робочий, середа — перший вихідний
const TURNS = net({ plans: [{ from: '2026-12-14', to: null, tpl: '2/2', days: [...Array(2).fill([{ at: 's1', from: '09:00', to: '21:00' }]), [], []] }] })
same('постійний графік 2/2 — завтра робочий', say(TURNS, '2026-12-14'), ['Завтра на роботу', '09:00–21:00 · Центр'])
same('постійний графік 2/2 — другий вихідний поспіль, мовчимо', say(TURNS, '2026-12-16'), null)
same('робочий день завтра', say(own(), '2026-12-14'), ['Завтра на роботу', '09:00–18:00 · Центр'])
same('перший вихідний — з наступною зміною', say(own(), '2026-12-18'), ['Вихідні 19–20 грудня', '2 дні. Наступна зміна — понеділок, 21 грудня, 09:00–18:00'])
same('один вихідний — без дат', say(own({ '2026-12-15': { off: 'off' } }), '2026-12-14'), ['Завтра вихідний', 'Наступна зміна — середа, 16 грудня, 09:00–18:00'])
same('2/2: вихідні через день від зміни', say(TURNS, '2026-12-15'), ['Вихідні 16–17 грудня', '2 дні. Наступна зміна — п’ятниця, 18 грудня, 09:00–21:00'])
same('2/2: останній вихідний — про зміну', say(TURNS, '2026-12-17'), ['Завтра на роботу', '09:00–21:00 · Центр'])
same('вихідні через межу місяця', say(own({ '2027-01-01': { off: 'off' } }), '2026-12-31'), ['Вихідні 1–3 січня', '3 дні. Наступна зміна — понеділок, 4 січня, 09:00–18:00'])
same('другий вихідний поспіль — мовчимо', say(own(), '2026-12-19'), null)
same('у неділю — про понеділок', say(own(), '2026-12-20'), ['Завтра на роботу', '09:00–18:00 · Центр'])
const vacation = own(Object.fromEntries(['15', '16', '17', '18'].map((d) => [`2026-12-${d}`, { off: 'vacation' }])))
same('перед відпусткою — одне', say(vacation, '2026-12-14'), ['Відпустка і вихідні 15–20 грудня', '6 днів. Наступна зміна — понеділок, 21 грудня, 09:00–18:00'])
same('посеред відпустки — мовчимо', say(vacation, '2026-12-15'), null)
same('лікарняний — мовчимо', say(own({ '2026-12-15': { off: 'sick' } }), '2026-12-14'), null)
same('день на два магазини', say(own({ '2026-12-15': { shifts: [{ at: 's2', from: '14:00', to: '20:00' }, { at: 's1', from: '08:00', to: '12:00' }] } }), '2026-12-14'), ['Завтра на роботу', '08:00–12:00 · Центр, 14:00–20:00 · Захід'])
same('цілодобова точка без графіка — мовчимо', say(net(), '2026-12-14'), null)
same('магазин щодня без вихідних, своїх годин немає — мовчимо', say(net({}, { hours: week(1, 1, 1, 1, 1, 1, 1) }), '2026-12-14'), null)
same('магазин Пн–Пт — графік відомий', say(net({}, { hours: WEEKDAYS }), '2026-12-14'), ['Завтра на роботу', '09:00–18:00 · Центр, Захід'])
same('призупинено — мовчимо', say(net({ hoursAt: { s1: WEEKDAYS }, paused: true }), '2026-12-14'), null)
same('власнику — нічого', tomorrowNotice([{ ...own(), memberIds: ['u', 'boss'] }], 'boss', '2026-12-14'), null)
const other = { ...net({ hoursAt: { z: week(0, 0, 0, 0, 0, 1, 0) } }), id: 'n2', stores: [{ id: 'z', name: 'Ринок' }], memberPermissions: { u: { v: 2, network: {}, locations: { z: SELL } } } }
same('дві мережі: вихідний в одній, робота в іншій', say([own(), other], '2026-12-18'), ['Завтра на роботу', '09:00–18:00 · Ринок'])
same('без точок і графіка — невідомо', knownDay({ ...net(), memberPermissions: {} }, 'u', [], '2026-12-14').kind, 'unknown')

const diff = (before, after) => {
  const a = scheduleOf(before, 'u', '2026-12-14')
  const b = scheduleOf(after, 'u', '2026-12-14')
  const keys = changedDays(a, b, '2026-12-14')
  return keys.length ? changeText(after, a, b, keys) : null
}
same('нічого не змінилось', diff(own(), own()), null)
same('інші години', diff(own(), own({ '2026-12-17': { shifts: [{ at: 's1', from: '12:00', to: '20:00' }] } })), 'Чт, 17 грудня: 12:00–20:00 замість 09:00–18:00')
same('інший магазин — з назвами', diff(own(), own({ '2026-12-17': { shifts: [{ at: 's2', from: '09:00', to: '18:00' }] } })), 'Чт, 17 грудня: 09:00–18:00 · Захід замість 09:00–18:00 · Центр')
same('вихідний замість зміни', diff(own(), own({ '2026-12-17': { off: 'off' } })), 'Чт, 17 грудня: вихідний замість 09:00–18:00')
same('зміна замість вихідного', diff(own(), own({ '2026-12-19': { shifts: [{ at: 's1', from: '10:00', to: '15:00' }] } })), 'Сб, 19 грудня: 10:00–15:00 · Центр замість вихідного')
const away = { ...own(), staffAccess: { u: { ...own().staffAccess.u, away: [{ from: '2026-12-15', to: '2026-12-18' }] } } }
same('перед «Тимчасово не працює»', say(away, '2026-12-14')?.[0], 'Перерва і вихідні 15–20 грудня')
same('«Тимчасово не працює» без дати повернення', say({ ...own(), staffAccess: { u: { ...own().staffAccess.u, away: [{ from: '2026-12-15', to: null }] } } }, '2026-12-14'), ['Завтра ви не працюєте', ''])
check('«Тимчасово не працює» в змінах', diff(own(), away) === '15–18 грудня: тимчасова перерва', diff(own(), away))
same('однакові дні поспіль — «від — до»', diff(own(), vacation), '15–18 грудня: відпустка')
same('різні дні — три й «ще»', diff(own(), own({ '2026-12-14': { off: 'off' }, '2026-12-16': { off: 'off' }, '2026-12-18': { off: 'off' }, '2026-12-22': { off: 'sick' }, '2026-12-23': { off: 'sick' } })), 'Пн, 14 грудня: вихідний; Ср, 16 грудня: вихідний; Пт, 18 грудня: вихідний і ще 2 дні')
same('зміна через два місяці — теж', diff(own(), own({ '2027-02-16': { off: 'off' } })), 'Вт, 16 лютого: вихідний замість 09:00–18:00')
check('минулі дні — не зміна', changedDays({ '2026-12-13': 'off' }, { '2026-12-13': 'vacation' }, '2026-12-14').length === 0)
check('новий день у кінці вікна — не зміна', changedDays({ '2026-12-14': 'off' }, { '2026-12-14': 'off', '2026-12-15': 'off' }, '2026-12-14').length === 0)

/* власнику: хто завтра працює, чий графік змінено (понеділок → вівторок) */
const two = (a, b, extra = {}) => ({
  ...net({}, extra), memberIds: ['u', 'v'],
  memberPermissions: { u: { v: 2, network: {}, locations: { s1: SELL } }, v: { v: 2, network: {}, locations: { s2: SELL } } },
  staffAccess: { u: { hoursAt: { s1: WEEKDAYS }, ...a }, v: { hoursAt: { s2: WEEKDAYS }, ...b } },
})
const NAMES = new Map([['u', 'Лисенко О.'], ['v', 'Бондар І.']])
const team = (n, day = '2026-12-14', who = 'boss') => {
  const r = teamNotice([n], who, day, NAMES)
  return r && [r.title, r.body]
}
const OFF_TUE = { dates: { '2026-12-15': { off: 'off' } } }
same('власнику — хто завтра працює', team(two()), ['Завтра працюють: 2', 'Центр: Лисенко О. 09:00–18:00\nЗахід: Бондар І. 09:00–18:00'])
same('магазини зачинено в суботу — мовчимо', team(two({}, {}, { hours: WEEKDAYS }), '2026-12-18'), null)
same('призупинений не працює', team(two({}, { paused: true })), ['Завтра працюють: 1', 'Центр: Лисенко О. 09:00–18:00'])
same('точних годин не знаємо — не лякаємо', team(net()), null)
NAMES.set('boss', 'Коваленко О.')
same('власник без свого графіка — не в списку', team(two({}, {}, { ownerId: 'boss' }))?.[0], 'Завтра працюють: 2')
same('власник зі своїм графіком — у списку', team({ ...two(), staffAccess: { ...two().staffAccess, boss: { dates: { '2026-12-15': { shifts: [{ at: 's1', from: '10:00', to: '14:00' }] } } } } }), ['Завтра працюють: 3', 'Центр: Лисенко О. 09:00–18:00, Коваленко О. 10:00–14:00\nЗахід: Бондар І. 09:00–18:00'])
same('чужа мережа — нічого', team(two(), undefined, 'інший'), null)
same('змінено графік однієї людини', staffNotice({ id: 'n1' }, [{ userId: 'u', day: '2026-12-17', text: 'Чт, 17 грудня: вихідний' }], NAMES), { title: 'Графік змінено: Лисенко О.', body: 'Чт, 17 грудня: вихідний', networkId: 'n1', person: 'u', day: '2026-12-17' })
same('…і двох разом', staffNotice({ id: 'n1' }, [{ userId: 'u', day: '2026-12-18', text: 'А' }, { userId: 'v', day: '2026-12-17', text: 'Б' }], NAMES), { title: 'Графік змінено: 2 людини', body: 'Лисенко О. — А\nБондар І. — Б', networkId: 'n1', person: null, day: '2026-12-17' })

for (const [url, ok] of [
  ['https://fcm.googleapis.com/fcm/send/x', true], ['https://web.push.apple.com/x', true], ['https://updates.push.services.mozilla.com/wpush/v2/x', true], ['https://db5p.notify.windows.com/w/?t=x', true],
  ['http://fcm.googleapis.com/x', false], ['https://localhost/x', false], ['https://127.0.0.1/x', false], ['https://fcm.googleapis.com.evil.com/x', false], ['https://evil.com/fcm.googleapis.com', false], ['https://fcm.googleapis.com:8080/x', false], ['https://a@fcm.googleapis.com/x', false], ['не адреса', false],
]) check(`адреса служби ${url} — ${ok ? 'так' : 'ні'}`, isPushEndpoint(url) === ok)

/* ---------- 2. сервер ---------- */

const phone = createECDH('prime256v1')
phone.generateKeys()
const authSecret = randomBytes(16)
const keys = { p256dh: phone.getPublicKey('base64url'), auth: authSecret.toString('base64url') }
const pushed = [] // { path, message, ttl }
let answer = 201
const pushServer = https.createServer(TLS, (req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const plain = ece.decrypt(Buffer.concat(chunks), { version: 'aes128gcm', privateKey: phone, authSecret })
    pushed.push({ path: req.url, message: JSON.parse(plain.toString()), ttl: Number(req.headers.ttl), vapid: /^vapid t=/.test(req.headers.authorization ?? '') })
    res.writeHead(answer).end()
  })
})
await new Promise((r) => pushServer.listen(PUSH_PORT, '127.0.0.1', r))

const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()
// час вечірнього нагадування: спершу «не зараз», потім — «саме тепер»
const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const NOT_NOW = clockIn('Europe/Kyiv').minutes < 720 ? '23:59' : '00:00'
let stderr = ''
const startServer = (at) => {
  const child = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`, KEP_SECRET: 'test-only',
    SHIFT_AT: at, SHIFT_TICK_MS: '300', SHIFT_SETTLE_MS: '1200', PUSH_TEST_HOST: `127.0.0.1:${PUSH_PORT}`, NODE_TLS_REJECT_UNAUTHORIZED: '0', NODE_NO_WARNINGS: '1', RAILWAY_ENVIRONMENT: '',
  },
  stdio: ['ignore', 'ignore', 'pipe'],
  })
  child.stderr.on('data', (d) => (stderr += d))
  return child
}
let server = startServer(NOT_NOW)

const base = `http://localhost:${PORT}`
const apiRaw = async (path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, ...(await res.json().catch(() => ({}))) }
}
const api = async (path, opts = {}) => {
  const r = await apiRaw(path, opts)
  if (!r.needCode || !r.devCode) return r
  return apiRaw('/api/auth/verify', { ...opts, token: undefined, body: { ticket: r.ticket, code: r.devCode, device: opts.body?.device } })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true
  return false
}

try {
  await until(async () => (await fetch(`${base}/api/health`).catch(() => null))?.ok, 20000)
  const password = randomUUID()
  const device = (key) => ({ deviceId: key, deviceName: 'Телефон', deviceType: 'phone' })
  const person = (key) => api('/api/auth/register', { body: { lastName: key, firstName: 'Тест', email: `${key}-${randomUUID()}@t.test`, password, device: device(`${key}-phone`) } })
  const owner = await person('owner')
  const a = await person('a') // телефон і планшет — із сповіщеннями
  const b = await person('b') // не ввімкнено ніде
  const tablet = await api('/api/auth/login', { body: { email: a.user.email, password, device: device('a-tablet') } })
  const pc = await api('/api/auth/login', { body: { email: b.user.email, password, device: device('b-pc') } }) // програма для Windows
  const now = clockIn('Europe/Kyiv')
  const [d1, d2, d3] = [1, 2, 3].map((n) => addDays(now.date, n))
  const ALL = week(1, 1, 1, 1, 1, 1, 1)
  const access = (dates) => ({ hoursAt: { s1: ALL }, dates })
  const network = {
    id: 'n1', ownerId: owner.user.id, memberIds: [a.user.id, b.user.id], name: 'Форсаж', named: true, stores: [{ id: 's1', name: 'Центр' }], warehouses: [],
    memberPermissions: Object.fromEntries([a, b].map((p) => [p.user.id, { v: 2, network: {}, locations: { s1: SELL } }])),
    staffAccess: { [a.user.id]: access({}), [b.user.id]: access({}) },
  }
  const push = (data) => api('/api/sync/push', { token: owner.token, body: { ops: [{ opId: randomUUID(), type: 'put', collection: 'networks', id: 'n1', data }] } })
  await push(network)
  await seedMembers(db, 'n1', network)
  const prefs = (p, body) => api('/api/shift-notices/prefs', { token: p.token, body })
  const state = (p, endpoint = '') => api('/api/shift-notices/state', { token: p.token, body: { endpoint } })
  const setAccess = (staffAccess, by = owner.user.id) => db.query("UPDATE records SET data = jsonb_set(data, '{staffAccess}', $1::jsonb), seq = nextval('change_seq'), updated_at = now(), updated_by = $2 WHERE collection = 'networks' AND id = 'n1'", [JSON.stringify(staffAccess), by])
  const noticesOf = async (p, kind) => (await api('/api/shift-notices', { token: p.token })).notices.filter((n) => !kind || n.kind === kind)
  const to = (path) => pushed.filter((p) => p.path === path)
  const address = (path) => `https://127.0.0.1:${PUSH_PORT}${path}`
  const enable = (p, path) => api('/api/push/subscribe', { token: p.token, body: { endpoint: address(path), keys } })

  /* на пристрої — лише увімкнути чи вимкнути */
  let s = await state(a, address('/a'))
  check('лише «увімкнено» й ключ сервера', Object.keys(s).filter((k) => k !== 'status').sort().join() === 'key,on' && s.on === false && Buffer.from(s.key, 'base64url').length === 65, s)
  check('без входу — відмова', (await api('/api/shift-notices/state', { body: {} })).status === 401 && (await api('/api/push/subscribe', { body: { endpoint: address('/a'), keys } })).status === 401)
  check('чужа адреса — відмова', (await api('/api/push/subscribe', { token: a.token, body: { endpoint: 'https://evil.com/x', keys } })).code === 'BAD_SUBSCRIPTION')
  check('зіпсовані ключі — відмова', (await api('/api/push/subscribe', { token: a.token, body: { endpoint: address('/a'), keys: { p256dh: 'x', auth: 'y' } } })).code === 'BAD_SUBSCRIPTION')
  check('увімкнули на телефоні', (await enable(a, '/a')).ok && (await state(a, address('/a'))).on === true)
  check('в іншої людини на цьому телефоні — не ввімкнено', (await state(b, address('/a'))).on === false)
  check('планшет тієї ж людини — ще ні', (await state(tablet, address('/t'))).on === false)
  await enable(tablet, '/t')

  check('графік запам’ятовано мовчки', (await until(async () => (await db.query('SELECT 1 FROM shift_seen')).rows.length === 2)) && pushed.length === 0)

  /* зміна графіка: кілька правок поспіль — одне сповіщення */
  const A1 = { [d2]: { off: 'off' }, [d3]: { shifts: [{ at: 's1', from: '12:00', to: '20:00' }] } }
  await setAccess({ [a.user.id]: access({ [d2]: { off: 'off' } }), [b.user.id]: access({}) })
  await sleep(700)
  await setAccess({ [a.user.id]: access(A1), [b.user.id]: access({}) })
  await sleep(700)
  check('власник ще править — мовчимо', pushed.length === 0, pushed)
  check('пуш прийшов', await until(() => pushed.length > 0))
  await sleep(1200)
  check('одне сповіщення на дві правки — на кожен увімкнений пристрій', pushed.map((p) => p.path).sort().join() === '/a,/t' && pushed[0].message.title === 'Графік змінено' && pushed[0].message.body.includes('вихідний;') && pushed[0].message.body.includes('12:00–20:00'), pushed)
  check('відкриває «Графік» на тому дні', pushed[0]?.message.url === `/#/networks/n1/schedule?day=${d2}` && pushed[0].vapid, pushed)
  check('іншій людині — нічого', (await noticesOf(b, 'changed')).length === 0)
  let list = await noticesOf(a, 'changed')
  check('у дзвіночку — те саме', list.length === 1 && list[0].day === d2, list)

  /* ніде не ввімкнено — лише дзвіночок; програма для Windows показує сама */
  await setAccess({ [a.user.id]: access(A1), [b.user.id]: access({ [d2]: { off: 'vacation' } }) })
  check('немає пуша — лише дзвіночок', (await until(async () => (await noticesOf(b, 'changed')).length === 1)) && /відпустка/.test((await noticesOf(b, 'changed'))[0].body) && pushed.length === 2)
  check('програма: доки не чіпали — увімкнено', (await api('/api/shift-notices/state', { token: pc.token, body: { app: true } })).on === true && !(await noticesOf(pc, 'changed'))[0].quiet)
  s = await api('/api/shift-notices/state', { token: owner.token, body: { app: true } })
  check('…і власнику теж', s.on === true, s)
  await prefs(pc, { app: true, on: false })
  check('вимкнули на комп’ютері — мовчить лише він', (await noticesOf(pc, 'changed'))[0].quiet === true && !(await noticesOf(b, 'changed'))[0].quiet)
  check('увімкнули знову', (await prefs(pc, { app: true, on: true })).on === true && !(await noticesOf(pc, 'changed'))[0].quiet)
  check('старі перемикачі з ще не оновленої програми нічого не міняють', (await prefs(pc, { app: true, evening: false, at: '18:00', changes: false })).on === true && (await db.query('SELECT 1 FROM shift_devices WHERE NOT evening OR NOT changes')).rows.length === 0)

  /* повернули, як було, до кінця 2 хвилин — нічого */
  await setAccess({ [a.user.id]: access({}), [b.user.id]: access({ [d2]: { off: 'vacation' } }) })
  await sleep(500)
  await setAccess({ [a.user.id]: access(A1), [b.user.id]: access({ [d2]: { off: 'vacation' } }) })
  await sleep(2200)
  check('повернули, як було, — мовчимо', pushed.length === 2 && (await noticesOf(a, 'changed')).length === 1, pushed)

  /* вечірнє нагадування: о тій самій годині на всі пристрої */
  check('до вечора — про завтра мовчимо', (await db.query("SELECT 1 FROM shift_notices WHERE kind IN ('tomorrow', 'team')")).rows.length === 0)
  const gone = new Promise((done) => server.once('exit', done))
  server.kill()
  await gone
  server = startServer(clock(now.minutes))
  await until(async () => (await fetch(`${base}/api/health`).catch(() => null))?.ok, 20000)
  check('настав час — «Завтра на роботу» на обидва пристрої', (await until(() => to('/a').length === 2 && to('/t').length === 2)) && to('/a')[1].message.title === 'Завтра на роботу' && to('/a')[1].message.body === '09:00–18:00 · Центр' && to('/a')[1].message.url === '/#/networks/n1/schedule', to('/a')[1])
  check('пуш діє лише до півночі', to('/a')[1]?.ttl > 0 && to('/a')[1].ttl <= 24 * 3600 - now.minutes * 60 + 60, to('/a')[1]?.ttl)
  await sleep(1500)
  check('удруге за вечір — ні', pushed.length === 4, pushed.map((p) => p.path))
  list = await noticesOf(a)
  check('у дзвіночку — новіше вгорі', list.length === 2 && list[0].kind === 'tomorrow' && list[0].day === d1 && list[0].createdAt >= list[1].createdAt, list)
  check('не ввімкнено ніде — у дзвіночку все одно є, і програма його покаже', (await until(async () => (await noticesOf(pc, 'tomorrow'))[0]?.body === '09:00–18:00 · Центр')) && !(await noticesOf(pc, 'tomorrow'))[0].quiet, await noticesOf(pc, 'tomorrow'))
  // після нагадування графік на завтра змінили — одразу ще одне
  const A2 = { ...A1, [d1]: { shifts: [{ at: 's1', from: '10:00', to: '16:00' }] } }
  await setAccess({ [a.user.id]: access(A2), [b.user.id]: access({ [d2]: { off: 'vacation' } }) })
  check('змінили вже ввечері — одразу', (await until(() => to('/a').length === 3 && to('/t').length === 3)) && /10:00–16:00 замість 09:00–18:00$/.test(to('/a')[2].message.body), to('/a')[2])
  await db.query("UPDATE shift_notices SET day = $1 WHERE kind = 'tomorrow' AND user_id = $2", [now.date, a.user.id])
  check('вранці — «Сьогодні на роботу»', (await noticesOf(a, 'tomorrow'))[0].title === 'Сьогодні на роботу')

  /* власник */
  check('власник не вмикав — нічого', (await noticesOf(owner)).length === 0)
  await enable(owner, '/o')
  const ownerPush = () => to('/o')[0]?.message
  check('власнику — хто завтра працює', (await until(() => to('/o').length)) && ownerPush().title === 'Завтра працюють: 2' && /^Центр: b Т\. 09:00–18:00, a Т\. 10:00–16:00$/.test(ownerPush().body) && ownerPush().tag === 'shift-team', ownerPush())
  await sleep(900)
  check('раз на вечір, працівникам — ні', to('/o').length === 1 && (await noticesOf(a)).every((n) => n.kind !== 'team') && (await noticesOf(owner)).length === 1, await noticesOf(owner))
  await setAccess({ [a.user.id]: access(A2), [b.user.id]: access({ [d2]: { off: 'vacation' }, [d3]: { off: 'off' } }) })
  check('власник сам змінив графік — людині кажемо, йому ні', (await until(async () => (await noticesOf(b, 'changed')).length === 2)) && to('/o').length === 1 && (await noticesOf(owner, 'staff')).length === 0, await noticesOf(owner))

  /* запит на вихідний (server/day-requests.js): просить → погодити / відхилити / запропонувати інше → згода */
  const letters = async () => Number((await db.query('SELECT count(*) AS n FROM mail_outbox')).rows[0].n)
  const c = await person('c') // ще одна людина: її призупинять і звільнять
  const lettersBefore = await letters()
  await db.query("UPDATE records SET data = jsonb_set(jsonb_set(data, '{memberIds}', $1::jsonb), '{memberPermissions}', (data->'memberPermissions') || $2::jsonb), seq = nextval('change_seq'), updated_at = now() WHERE collection = 'networks' AND id = 'n1'", [
    JSON.stringify([a.user.id, b.user.id, c.user.id]), JSON.stringify({ [c.user.id]: { v: 2, network: {}, locations: { s1: SELL } } }),
  ])
  const far = (n) => addDays(now.date, n)
  const ask = (p, body) => api('/api/day-requests', { token: p.token, body: { networkId: 'n1', kind: 'off', ...body } })
  const reply = (p, request, action, body = {}) => api('/api/day-requests/answer', { token: p.token, body: { id: request.id, rev: request.rev, action, ...body } })
  const asked = async (p) => (await api('/api/day-requests', { token: p.token })).requests
  const datesOf = async (id) => (await db.query("SELECT data->'staffAccess'->$1->'dates' AS d FROM records WHERE collection = 'networks' AND id = 'n1'", [id])).rows[0].d ?? {}
  const changedBefore = [(await noticesOf(a, 'changed')).length, (await noticesOf(owner, 'staff')).length]
  pushed.length = 0
  check('запит: без входу, власник собі, чужа людина — відмова', (await api('/api/day-requests', { body: {} })).status === 401 && (await ask(owner, { from: far(10) })).status === 403 && (await ask(await person('stranger'), { from: far(10) })).status === 403)
  check('запит: минулий день, навпаки, задовгий, неіснуюча дата — відмова', (await ask(a, { from: far(-1) })).code === 'PAST' && (await ask(a, { from: far(11), to: far(10) })).status === 400 && (await ask(a, { from: far(1), to: far(80) })).status === 400 && (await ask(a, { from: '2027-02-31' })).status === 400 && (await ask(a, { kind: 'x', from: far(10) })).status === 400)
  check('запит: відпустка там, де вже відпустка, — відмова', (await ask(b, { kind: 'vacation', from: d2 })).code === 'NOTHING_TO_CHANGE', await ask(b, { kind: 'vacation', from: d2 }))
  let r = (await ask(a, { from: far(10), to: far(11), comment: ' Сімейні справи ' })).request
  check('запит надіслано — чекає власника', r?.status === 'owner' && r.ask.comment === 'Сімейні справи' && r.rev === 1, r)
  check('власнику — пуш із днями й коментарем', (await until(() => to('/o').length)) && to('/o')[0].message.title === 'a Тест просить вихідний' && /«Сімейні справи»$/.test(to('/o')[0].message.body) && to('/o')[0].message.url === `/#/networks/n1/schedule/people/${a.user.id}?day=${far(10)}`, to('/o')[0])
  let bell = await noticesOf(owner, 'ask')
  check('…і дзвіночок, що веде до людини', bell.length === 1 && bell[0].person === a.user.id && bell[0].day === far(10), bell)
  const till = await api('/api/auth/login', { body: { email: owner.user.email, password, device: device('owner-pc') } }) // програма власника на ПК
  check('програма на ПК власника показує запит і без налаштувань', (await noticesOf(till, 'ask'))[0] && !(await noticesOf(till, 'ask'))[0].quiet, await noticesOf(till, 'ask'))
  await prefs(till, { app: true, on: false })
  check('вимкнули лише на ПК', (await noticesOf(till, 'ask'))[0].quiet === true && !(await noticesOf(owner, 'ask'))[0].quiet)
  check('запит бачать двоє: власник з ім’ям, людина — свій, інші — ні', (await asked(owner))[0]?.name === 'a Тест' && (await asked(a)).length === 1 && (await asked(b)).length === 0, await asked(owner))
  check('доки не відповіли — графік, як був', !(far(10) in (await datesOf(a.user.id))))
  check('на ті самі дні вдруге — ні', (await ask(a, { kind: 'vacation', from: far(11), to: far(14) })).code === 'REQUEST_EXISTS')
  check('чужий запит — ніби його немає; свій не погоджують', (await reply(b, r, 'agree')).status === 404 && (await reply(a, r, 'agree')).status === 400)
  check('те саме назад — не пропозиція', (await reply(owner, r, 'offer', { kind: 'off', from: far(10), to: far(11) })).code === 'SAME_AS_ASKED')
  const old = r
  r = (await reply(owner, r, 'offer', { kind: 'off', from: far(11), comment: '25-го нікого на касі' })).request
  check('власник запропонував інше — чекає людину', r?.status === 'staff' && r.offer.to === far(11) && r.ask.to === far(11) && r.rev === 2, r)
  check('людині — пуш із пропозицією', (await until(() => to('/a').length)) && /^Власник пропонує вихідний /.test(to('/a')[0].message.title) && to('/a')[0].message.url === `/#/networks/n1/schedule?day=${far(11)}`, to('/a')[0])
  check('у власника «просить» зникло, у людини «пропонує» є', (await noticesOf(owner, 'ask')).length === 0 && (await noticesOf(a, 'offer')).length === 1)
  check('погодитись можна лише з тим, що на екрані', (await reply(a, old, 'agree')).code === 'REQUEST_CHANGED')
  r = (await reply(a, r, 'agree')).request
  let dates = await datesOf(a.user.id)
  check('погодились — графік змінився сам, лише на запропонований день', r?.status === 'agreed' && dates[far(11)]?.off === 'off' && !(far(10) in dates), dates)
  check('власнику — «погоджується»', (await until(() => to('/o').length === 2)) && to('/o')[1].message.title === 'a Тест погоджується' && /^Вихідний .+\. Графік уже змінено$/.test(to('/o')[1].message.body), to('/o')[1])
  check('удруге відповісти не можна', (await reply(owner, r, 'decline')).status === 404)

  check('інші години: чужий магазин, накладка, без годин — відмова', (await ask(a, { kind: 'work', from: far(12), shifts: [{ at: 'zz', from: '10:00', to: '14:00' }] })).status === 400 && (await ask(a, { kind: 'work', from: far(12), shifts: [{ at: 's1', from: '10:00', to: '14:00' }, { at: 's1', from: '13:00', to: '15:00' }] })).status === 400 && (await ask(a, { kind: 'work', from: far(12) })).status === 400)
  r = (await ask(a, { kind: 'work', from: far(12), shifts: [{ at: 's1', from: '12:00', to: '20:00' }] })).request
  const twice = await Promise.all([reply(owner, r, 'agree'), reply(owner, r, 'agree')])
  dates = await datesOf(a.user.id)
  check('погодили двічі водночас — спрацювало раз', twice.filter((x) => x.status === 200 || x.request).length === 1 && dates[far(12)]?.shifts?.[0].from === '12:00' && dates[far(11)]?.off === 'off', twice)
  check('людині — «Інші години погоджено»', (await until(() => to('/a').length === 2)) && to('/a')[1].message.title === 'Інші години погоджено' && /12:00–20:00 · Центр\. Графік уже змінено$/.test(to('/a')[1].message.body), to('/a')[1])
  const same = { kind: 'work', from: far(12), shifts: [{ at: 's1', from: '12:00', to: '20:00' }] }
  check('ті самі години, що вже в графіку, — відмова', (await ask(a, same)).code === 'NOTHING_TO_CHANGE', await ask(a, same))
  r = (await ask(a, { kind: 'sick', from: now.date, to: d1 })).request
  r = (await reply(owner, r, 'decline')).request
  check('відхилили — графік, як був', r?.status === 'declined' && !(now.date in (await datesOf(a.user.id))) && (await until(() => to('/a').length === 3)) && to('/a')[2].message.title === 'Лікарняний не погоджено', to('/a')[2])
  r = (await ask(a, { from: far(20) })).request
  await until(async () => (await noticesOf(owner, 'ask')).length === 1)
  check('забрали запит — у власника його немає', (await reply(a, r, 'withdraw')).request?.status === 'withdrawn' && (await asked(owner)).length === 0 && (await noticesOf(owner, 'ask')).length === 0)
  const both = await Promise.all([ask(a, { from: far(21) }), ask(a, { from: far(21) })])
  check('два однакові запити водночас — лишився один', both.filter((x) => x.request).length === 1 && (await asked(a)).length === 1, both)
  r = (await reply(owner, (await asked(owner))[0], 'offer', { kind: 'off', from: far(22) })).request
  r = (await reply(a, r, 'refuse')).request
  check('«не потрібно» — графік, як був', r?.status === 'refused' && !(far(22) in (await datesOf(a.user.id))) && (await asked(a)).length === 0)
  await sleep(2600)
  check('погоджені дні — без окремого «Графік змінено»', (await noticesOf(a, 'changed')).length === changedBefore[0] && (await noticesOf(owner, 'staff')).length === changedBefore[1], await noticesOf(a, 'changed'))
  await ask(c, { from: far(5) })
  await api('/api/members/status', { token: owner.token, body: { networkId: 'n1', userId: c.user.id, status: 'paused' } })
  check('призупинений не просить', (await ask(c, { from: far(8) })).status === 403)
  await api('/api/members/status', { token: owner.token, body: { networkId: 'n1', userId: c.user.id, status: 'fired' } })
  check('звільнили — його запит і сповіщення зникли', (await asked(owner)).length === 0 && (await noticesOf(owner, 'ask')).length === 0, await asked(owner))
  check('запити — без жодного листа', (await letters()) - lettersBefore <= 2, (await letters()) - lettersBefore) // реєстрація сторонньої людини і вхід власника з ПК

  /* служба відповіла 410 / вихід */
  pushed.length = 0
  answer = 410
  await setAccess({ [a.user.id]: access({}), [b.user.id]: access({}) }, 'server') // не власник — тож і йому скажемо
  let waiting = []
  await until(async () => (waiting = (await db.query('SELECT pending_at::text AS at FROM shift_seen WHERE pending IS NOT NULL')).rows).length === 2)
  check('змінили двох разом — чекають від одного часу', waiting.length === 2 && waiting[0].at === waiting[1].at, waiting)
  check('410 — підписки більше немає, зміна — у дзвіночку', (await until(() => to('/a').length === 1)) && (await until(async () => (await state(a, address('/a'))).on === false)) && (await noticesOf(a, 'changed')).length === 3, await noticesOf(a, 'changed'))
  check('власнику — чий графік змінено', (await until(async () => (await noticesOf(owner, 'staff')).length)) && (await noticesOf(owner, 'staff'))[0].title === 'Графік змінено: 2 людини' && /^a Т\. — .+\nb Т\. — .+/.test((await noticesOf(owner, 'staff'))[0].body), await noticesOf(owner))
  answer = 201
  for (const [p, path] of [[a, '/a'], [tablet, '/t'], [owner, '/o']]) await enable(p, path) // 410 прибрав усі підписки
  s = await state(a, address('/a'))
  check('увімкнули знову', s.on === true, s)
  check('вимкнули на пристрої', (await api('/api/push/unsubscribe', { token: a.token, body: { endpoint: address('/a') } })).ok && (await state(a, address('/a'))).on === false)
  await enable(a, '/a')
  await api('/api/auth/logout', { token: a.token, body: {} })
  check('вийшли з акаунта — цей пристрій мовчить, планшет — ні', (await db.query('SELECT endpoint FROM push_subscriptions WHERE user_id = $1', [a.user.id])).rows.map((r) => r.endpoint).join() === address('/t'))

  check('ЖОДНОГО листа про роботу чи графік', (await db.query("SELECT 1 FROM mail_outbox WHERE kind = 'shift'")).rows.length === 0)

  /* перенесення: до 2026-12-17 налаштування були одні на людину (shift_prefs) */
  await db.exec(`DROP TABLE shift_devices;
    CREATE TABLE shift_prefs (user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, evening boolean NOT NULL DEFAULT true, at text NOT NULL DEFAULT '19:00', changes boolean NOT NULL DEFAULT true, mail boolean NOT NULL DEFAULT true)`)
  await db.query("INSERT INTO shift_prefs (user_id, evening, at, changes) VALUES ($1, true, '20:00', false), ($2, false, '18:00', false)", [a.user.id, b.user.id])
  await db.query("UPDATE sessions SET device = '{\"deviceName\": \"Програма EBox · Windows\"}' WHERE user_id = $1", [b.user.id])
  await db.query("INSERT INTO mail_outbox (to_email, kind, subject) VALUES ('x@t.test', 'shift', 'Завтра на роботу')")
  for (let i = 0; i < 2; i += 1) await db.exec(SHIFT_NOTICES_SCHEMA)
  s = await state(tablet, address('/t'))
  check('пристрій людини лишився ввімкненим', s.on === true, s)
  s = await api('/api/shift-notices/state', { token: pc.token, body: { app: true } })
  check('усе було вимкнено — програма мовчить', s.on === false, s)
  s = await state(owner, address('/o'))
  check('пуш був — увімкнено, сьогодні вдруге не нагадаємо', s.on && (await db.query('SELECT d.sent::text AS sent FROM shift_devices d JOIN sessions s ON s.id = d.session_id WHERE s.user_id = $1', [owner.user.id])).rows[0]?.sent === d1, s)
  await db.query('UPDATE shift_devices SET evening = false, changes = false, requests = false WHERE session_id IN (SELECT session_id FROM push_subscriptions WHERE endpoint = $1)', [address('/t')])
  for (let i = 0; i < 2; i += 1) await db.exec(SHIFT_NOTICES_SCHEMA)
  check('раніше вимкнув усі три перемикачі — вимкнено зовсім, іншим — ні', (await state(tablet, address('/t'))).on === false && (await state(owner, address('/o'))).on === true)
  await enable(tablet, '/t')
  await db.exec(SHIFT_NOTICES_SCHEMA)
  check('…а ввімкнув знову — так і лишається', (await state(tablet, address('/t'))).on === true)
  check('лист, що чекав у черзі, — прибрано', (await db.query("SELECT 1 FROM mail_outbox WHERE kind = 'shift'")).rows.length === 0)

  /* файли для телефона */
  const head = async (path) => { const r = await fetch(base + path); return [r.status, r.headers.get('content-type')] }
  const dist = await head('/sw.js')
  if (dist[1]?.includes('javascript')) check('маніфест віддається як маніфест', (await head('/site.webmanifest'))[1]?.startsWith('application/manifest+json'), await head('/site.webmanifest'))
  check('у журналі сервера помилок немає', !/Сповіщення про/.test(stderr), stderr.slice(-600))
} catch (err) {
  failed += 1
  console.error('FAIL перевірка зупинилась:', err, stderr.slice(-1500))
} finally {
  server.kill()
  pushServer.close()
  await dbServer.stop().catch(() => {})
}
console.log(`\n${total - failed} з ${total}`)
process.exit(failed ? 1 : 0)
