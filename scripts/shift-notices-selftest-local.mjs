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

same('робочий день завтра', say(own(), '2026-12-14'), ['Завтра на роботу', '09:00–18:00 · Центр'])
same('перший вихідний — з наступною зміною', say(own(), '2026-12-18'), ['Завтра вихідний', 'Наступна зміна — понеділок, 21 грудня, 09:00–18:00'])
same('другий вихідний поспіль — мовчимо', say(own(), '2026-12-19'), null)
same('у неділю — про понеділок', say(own(), '2026-12-20'), ['Завтра на роботу', '09:00–18:00 · Центр'])
const vacation = own(Object.fromEntries(['15', '16', '17', '18'].map((d) => [`2026-12-${d}`, { off: 'vacation' }])))
same('перед відпусткою — одне', say(vacation, '2026-12-14'), ['Завтра відпустка', 'Наступна зміна — понеділок, 21 грудня, 09:00–18:00'])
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
same('перед «Тимчасово не працює»', say(away, '2026-12-14')?.[0], 'Завтра ви не працюєте')
check('«Тимчасово не працює» в змінах', /^Вт, 15 грудня: тимчасова перерва; Ср/.test(diff(own(), away)), diff(own(), away))
check('багато днів — два й «ще»', /^Вт, 15 грудня: відпустка; Ср, 16 грудня: відпустка і ще 2 дні$/.test(diff(own(), vacation)), diff(own(), vacation))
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
const server = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`, KEP_SECRET: 'test-only',
    SHIFT_TICK_MS: '300', SHIFT_SETTLE_MS: '1200', PUSH_TEST_HOST: `127.0.0.1:${PUSH_PORT}`, NODE_TLS_REJECT_UNAUTHORIZED: '0', NODE_NO_WARNINGS: '1', RAILWAY_ENVIRONMENT: '',
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let stderr = ''
server.stderr.on('data', (d) => (stderr += d))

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
  const person = (key) => api('/api/auth/register', { body: { lastName: key, firstName: 'Тест', email: `${key}-${randomUUID()}@t.test`, password, device: { deviceId: `${key}-phone`, deviceName: 'Телефон', deviceType: 'phone' } } })
  const owner = await person('owner')
  const a = await person('a') // з пушем
  const b = await person('b') // без пуша — лист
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
  // люди поки без вечірнього нагадування — щоб не залежати від години, коли йде перевірка (a — як сторінка, відкрита до оновлення)
  await api('/api/shift-notices/prefs', { token: a.token, body: { at: '' } })
  await api('/api/shift-notices/prefs', { token: b.token, body: { evening: false } })
  const setAccess = (staffAccess) => db.query("UPDATE records SET data = jsonb_set(data, '{staffAccess}', $1::jsonb), seq = nextval('change_seq'), updated_at = now() WHERE collection = 'networks' AND id = 'n1'", [JSON.stringify(staffAccess)])
  const noticesOf = async (p) => (await api('/api/shift-notices', { token: p.token })).notices
  const mails = async () => (await db.query("SELECT m.to_email, m.subject FROM mail_outbox m WHERE m.kind = 'shift' ORDER BY m.created_at")).rows
  const state = (p, endpoint = '') => api('/api/shift-notices/state', { token: p.token, body: { endpoint } })

  const endpoint = `https://127.0.0.1:${PUSH_PORT}/a`
  let s = await state(a, endpoint)
  check('налаштування й ключ сервера', s.evening === false && s.at === '19:00' && s.changes === true && s.mail === true && s.mailReady && s.on === false && Buffer.from(s.key, 'base64url').length === 65, s)
  check('без входу — відмова', (await api('/api/shift-notices/state', { body: {} })).status === 401 && (await api('/api/push/subscribe', { body: { endpoint, keys } })).status === 401)
  check('чужа адреса — відмова', (await api('/api/push/subscribe', { token: a.token, body: { endpoint: 'https://evil.com/x', keys } })).code === 'BAD_SUBSCRIPTION')
  check('зіпсовані ключі — відмова', (await api('/api/push/subscribe', { token: a.token, body: { endpoint, keys: { p256dh: 'x', auth: 'y' } } })).code === 'BAD_SUBSCRIPTION')
  check('увімкнули на телефоні', (await api('/api/push/subscribe', { token: a.token, body: { endpoint, keys } })).ok && (await state(a, endpoint)).on === true)
  check('в іншої людини на цьому телефоні — не ввімкнено', (await state(b, endpoint)).on === false)
  check('зіпсований час — лишається попередній', (await api('/api/shift-notices/prefs', { token: a.token, body: { at: '25:99' } })).at === '19:00')

  check('графік запам’ятовано мовчки', (await until(async () => (await db.query('SELECT 1 FROM shift_seen')).rows.length === 2)) && pushed.length === 0 && (await mails()).length === 0)

  /* зміна графіка: кілька правок поспіль — одне сповіщення */
  await setAccess({ [a.user.id]: access({ [d2]: { off: 'off' } }), [b.user.id]: access({}) })
  await sleep(700)
  await setAccess({ [a.user.id]: access({ [d2]: { off: 'off' }, [d3]: { shifts: [{ at: 's1', from: '12:00', to: '20:00' }] } }), [b.user.id]: access({}) })
  await sleep(700)
  check('власник ще править — мовчимо', pushed.length === 0, pushed)
  check('пуш прийшов', await until(() => pushed.length > 0))
  await sleep(1200)
  check('одне сповіщення на дві правки', pushed.length === 1 && pushed[0].message.title === 'Графік змінено' && pushed[0].message.body.includes('вихідний;') && pushed[0].message.body.includes('12:00–20:00'), pushed)
  check('відкриває «Графік» на тому дні', pushed[0]?.message.url === `/#/networks/n1/schedule?day=${d2}` && pushed[0].vapid, pushed)
  check('іншій людині — нічого', (await mails()).length === 0 && (await noticesOf(b)).length === 0)
  let list = await noticesOf(a)
  check('у дзвіночку — те саме', list.length === 1 && list[0].kind === 'changed' && list[0].day === d2, list)

  /* без пуша — лист */
  await setAccess({ [a.user.id]: access({ [d2]: { off: 'off' }, [d3]: { shifts: [{ at: 's1', from: '12:00', to: '20:00' }] } }), [b.user.id]: access({ [d2]: { off: 'vacation' } }) })
  check('немає пуша — лист', await until(async () => (await mails()).length === 1))
  check('лист — тій людині, з текстом', (await mails())[0]?.to_email === b.user.email && /^Графік змінено: .*відпустка/.test((await mails())[0]?.subject), await mails())
  check('першій людині — нічого нового', pushed.length === 1)

  /* повернули, як було, до кінця 2 хвилин — нічого */
  await setAccess({ [a.user.id]: access({}), [b.user.id]: access({ [d2]: { off: 'vacation' } }) })
  await sleep(500)
  await setAccess({ [a.user.id]: access({ [d2]: { off: 'off' }, [d3]: { shifts: [{ at: 's1', from: '12:00', to: '20:00' }] } }), [b.user.id]: access({ [d2]: { off: 'vacation' } }) })
  await sleep(2200)
  check('повернули, як було, — мовчимо', pushed.length === 1 && (await mails()).length === 1, pushed)

  /* вечірнє нагадування */
  const at = `${String(Math.floor(now.minutes / 60)).padStart(2, '0')}:${String(now.minutes % 60).padStart(2, '0')}`
  for (const p of [a, b]) await api('/api/shift-notices/prefs', { token: p.token, body: { evening: true, at } })
  check('настав час — «Завтра на роботу» пушем', (await until(() => pushed.length === 2)) && pushed[1].message.title === 'Завтра на роботу' && pushed[1].message.body === '09:00–18:00 · Центр' && pushed[1].message.url === '/#/networks/n1/schedule', pushed[1])
  check('пуш діє лише до півночі', pushed[1]?.ttl > 0 && pushed[1].ttl <= 24 * 3600 - now.minutes * 60 + 60, pushed[1]?.ttl)
  check('а без пуша — листом', (await until(async () => (await mails()).length === 2)) && (await mails())[1].subject === 'Завтра на роботу: 09:00–18:00 · Центр', await mails())
  await sleep(1500)
  check('удруге за вечір — ні', pushed.length === 2 && (await mails()).length === 2)
  await api('/api/shift-notices/prefs', { token: a.token, body: { evening: false } })
  await api('/api/shift-notices/prefs', { token: a.token, body: { evening: true } })
  await sleep(700)
  check('змінили час — теж не вдруге', pushed.length === 2)
  list = await noticesOf(a)
  check('у дзвіночку — новіше вгорі', list.length === 2 && list[0].kind === 'tomorrow' && list[0].day === d1, list)
  await db.query("UPDATE shift_notices SET day = $1 WHERE kind = 'tomorrow' AND user_id = $2", [now.date, a.user.id])
  check('вранці — «Сьогодні на роботу»', (await noticesOf(a))[0].title === 'Сьогодні на роботу')

  /* власник */
  check('власник не вмикав — нічого', (await noticesOf(owner)).length === 0)
  const before = pushed.length
  const ownerPush = () => pushed.find((p) => p.path === '/o')?.message
  await api('/api/push/subscribe', { token: owner.token, body: { endpoint: `https://127.0.0.1:${PUSH_PORT}/o`, keys } })
  const off = await state(owner)
  check('власнику спершу все вимкнено', off.chosen === false && off.evening === false && off.changes === false, off)
  const op = await api('/api/shift-notices/prefs', { token: owner.token, body: { evening: true, at } })
  check('власник увімкнув лише про завтра', op.chosen === true && op.evening === true && op.changes === false && op.at === at, op)
  check('власнику — хто завтра працює', (await until(() => pushed.some((p) => p.path === '/o'))) && ownerPush().title === 'Завтра працюють: 2' && /^Центр: a Т\. 09:00–18:00, b Т\. 09:00–18:00$/.test(ownerPush().body) && ownerPush().tag === 'shift-team', ownerPush())
  await sleep(900)
  check('раз на вечір, без листа, працівникам — ні', pushed.filter((p) => p.path === '/o').length === 1 && (await mails()).every((m) => m.to_email !== owner.user.email) && (await noticesOf(a)).every((n) => n.kind !== 'team') && (await noticesOf(owner)).length === 1, { pushed: pushed.slice(before).map((p) => [p.path, p.message.title]), owner: await noticesOf(owner), mails: await mails() })
  await api('/api/shift-notices/prefs', { token: owner.token, body: { changes: true } })
  pushed.splice(before)

  /* вимкнено / служба відповіла 410 / вихід */
  await api('/api/shift-notices/prefs', { token: b.token, body: { changes: false } })
  await setAccess({ [a.user.id]: access({}), [b.user.id]: access({}) })
  answer = 410
  check('зміна без листа, коли вимкнено', (await until(() => pushed.filter((p) => p.path === '/a').length === 3)) && (await until(async () => (await mails()).length === 3)) && (await mails()).filter((m) => m.to_email === b.user.email).length === 2, await mails())
  check('410 — підписки більше немає, натомість лист', (await state(a, endpoint)).on === false && (await mails())[2].to_email === a.user.email)
  // у той самий час власнику — про обох разом, хоч b собі вимкнув
  check('власнику — чий графік змінено', (await until(async () => (await noticesOf(owner)).some((n) => n.kind === 'staff'))) && (await noticesOf(owner))[0].title === 'Графік змінено: 2 людини' && /^a Т\. — .+\nb Т\. — .+/.test((await noticesOf(owner))[0].body) && (await mails()).every((m) => m.to_email !== owner.user.email), await noticesOf(owner))
  answer = 201
  await api('/api/push/subscribe', { token: a.token, body: { endpoint, keys } })
  check('увімкнули знову', (await state(a, endpoint)).on === true)
  check('вимкнули на пристрої', (await api('/api/push/unsubscribe', { token: a.token, body: { endpoint } })).ok && (await state(a, endpoint)).on === false)
  await api('/api/push/subscribe', { token: a.token, body: { endpoint, keys } })
  await api('/api/auth/logout', { token: a.token, body: {} })
  check('вийшли з акаунта — пристрій мовчить', (await db.query('SELECT 1 FROM push_subscriptions WHERE user_id = $1', [a.user.id])).rows.length === 0)

  /* перенесення: у власника були окремі перемикачі (перші години 2026-12-16) */
  await db.exec(`ALTER TABLE shift_prefs ADD COLUMN team boolean, ADD COLUMN team_at text NOT NULL DEFAULT '19:00', ADD COLUMN empty boolean`)
  await db.query(`UPDATE shift_prefs SET evening = true, at = '19:00', changes = true, team = false, team_at = '21:00', empty = true WHERE user_id = $1`, [owner.user.id])
  await db.query(`UPDATE shift_prefs SET team = true, team_at = '21:00' WHERE user_id = $1`, [b.user.id])
  const bWas = await state(b)
  for (let i = 0; i < 2; i += 1) await db.exec(SHIFT_NOTICES_SCHEMA)
  const moved = await state(owner)
  check('вибір власника перенесено', moved.evening === false && moved.at === '21:00' && moved.changes === false, moved)
  check('працівник — як був', JSON.stringify(await state(b)) === JSON.stringify(bWas), [bWas, await state(b)])

  /* файли для телефона */
  const head = async (path) => { const r = await fetch(base + path); return [r.status, r.headers.get('content-type')] }
  const dist = await head('/sw.js')
  if (dist[1]?.includes('javascript')) check('маніфест віддається як маніфест', (await head('/site.webmanifest'))[1]?.startsWith('application/manifest+json'), await head('/site.webmanifest'))
  check('у журналі сервера помилок немає', !/Сповіщення про зміни/.test(stderr), stderr.slice(-600))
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
