/**
 * Підміна (server/shift-swaps.js) на ЦЬОМУ комп’ютері: PGlite у пам’яті й свій server.js. Railway і пошта не зачіпаються.
 * Запуск: node scripts/shift-swaps-selftest-local.mjs
 */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

import { seedMembers } from './selftest-members.mjs'
import { daysText, shiftDaysText } from '../src/lib/day-request-text.js'
import { addDays, clockIn } from '../src/lib/work-hours.js'

const DB_PORT = 55487
const PORT = 8247

let failed = 0
let total = 0
const check = (name, ok, extra) => {
  total += 1
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`)
}

/* ---------- слова ---------- */

check('дні: один, поспіль, окремі, різні місяці', [['2026-12-25'], ['2026-12-25', '2026-12-26'], ['2026-12-25', '2026-12-28'], ['2026-12-21', '2026-12-25', '2026-12-26', '2026-12-31'], ['2026-12-31', '2027-01-01', '2027-01-05']].map(daysText).join(' | ') === '25 грудня | 25–26 грудня | 25 і 28 грудня | 21, 25–26 і 31 грудня | 31 грудня – 1 січня і 5 січня', [['2026-12-31', '2027-01-01', '2027-01-05']].map(daysText))
const day = (from, to) => [{ at: 's1', from, to }]
check('однакові години — раз, різні — кожні зі своїми днями', shiftDaysText({ '2026-12-26': day('09:00', '21:00'), '2026-12-25': day('09:00', '21:00'), '2026-12-28': day('12:00', '20:00') }, new Map([['s1', 'Центр']])) === '25–26 грудня, 09:00–21:00 · Центр; 28 грудня, 12:00–20:00 · Центр')

/* ---------- сервер ---------- */

const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()
let stderr = ''
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`, KEP_SECRET: 'test-only', SHIFT_TICK_MS: '300', SHIFT_SETTLE_MS: '600', RAILWAY_ENVIRONMENT: '' },
  stdio: ['ignore', 'ignore', 'pipe'],
})
server.stderr.on('data', (d) => (stderr += d))

const base = `http://localhost:${PORT}`
const apiRaw = async (path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return { http: res.status, ...(await res.json().catch(() => ({}))) }
}
const api = async (path, opts = {}) => {
  const r = await apiRaw(path, opts)
  if (!r.needCode || !r.devCode) return r
  return apiRaw('/api/auth/verify', { body: { ticket: r.ticket, code: r.devCode, device: opts.body?.device } })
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
  const asker = await person('asker')
  const b = await person('b')
  const c = await person('c')
  const d = await person('d') // працює лише на складі
  const stranger = await person('stranger')
  const id = (p) => p.user.id
  const now = clockIn('Europe/Kyiv')
  const far = (n) => addDays(now.date, n)
  const ALL = { days: Array(7).fill({ from: '09:00', to: '21:00' }) }
  const SELL = { sell: true, productsView: true }
  const staff = [asker, b, c, d]
  const OFF = (...days) => Object.fromEntries(days.map((n) => [far(n), { off: 'off' }]))
  const START = { [id(b)]: { ...OFF(10, 11, 20, 21, 30), [far(12)]: { off: 'vacation' }, [far(13)]: { off: 'sick' } }, [id(c)]: OFF(10, 21, 30), [id(d)]: OFF(10, 11) }
  const network = {
    id: 'n1', ownerId: id(owner), memberIds: staff.map(id), name: 'Мережа', named: true, stores: [{ id: 's1', name: 'Центр' }], warehouses: [{ id: 'w1', name: 'Склад' }],
    memberPermissions: Object.fromEntries(staff.map((p) => [id(p), { v: 2, network: {}, locations: { [p === d ? 'w1' : 's1']: SELL } }])),
    staffAccess: Object.fromEntries(staff.map((p) => [id(p), { hoursAt: { s1: ALL, w1: ALL }, ...(START[id(p)] ? { dates: START[id(p)] } : {}) }])),
  }
  await api('/api/sync/push', { token: owner.token, body: { ops: [{ opId: randomUUID(), type: 'put', collection: 'networks', id: 'n1', data: network }] } })
  await seedMembers(db, 'n1', network)

  const free = (p, from, to = from) => api('/api/shift-swaps/free', { token: p.token, body: { networkId: 'n1', from: far(from), to: far(to) } })
  const ask = (p, from, to, people, comment) => api('/api/shift-swaps', { token: p.token, body: { networkId: 'n1', from: far(from), to: far(to), people: people.map(id), comment } })
  const reply = (p, r, action) => api('/api/shift-swaps/answer', { token: p.token, body: { id: r.id, rev: r.rev, action } })
  const seen = async (p) => (await api('/api/day-requests', { token: p.token })).swaps
  const bell = async (p, kind) => (await api('/api/shift-notices', { token: p.token })).notices.filter((n) => !kind || n.kind === kind)
  const datesOf = async (p) => (await db.query("SELECT data->'staffAccess'->$1->'dates' AS d FROM records WHERE collection = 'networks' AND id = 'n1'", [id(p)])).rows[0].d ?? {}
  const setDay = (p, n, value) => db.query(`UPDATE records SET data = jsonb_set(data, ARRAY['staffAccess', $1, 'dates', $2], $3::jsonb), seq = nextval('change_seq'), updated_at = now(), updated_by = $4 WHERE collection = 'networks' AND id = 'n1'`, [id(p), far(n), JSON.stringify(value), id(owner)])
  check('графік запам’ятовано', await until(async () => (await db.query('SELECT 1 FROM shift_seen')).rows.length === 4))

  /* хто вільний */
  let r = await free(asker, 10, 13)
  check('вільні — лише з вихідним: відпустка, лікарняний і чужа точка — ні', r.days?.length === 4 && r.people.map((p) => `${p.name}:${p.days.map((x) => x === far(10) ? 10 : 11).join('+')}`).join() === 'b Тест:10+11,c Тест:10', r)
  check('про колегу — лише ім’я й дні', Object.keys(r.people[0]).sort().join() === 'days,id,name', r.people[0])
  check('усі працюють — порожньо', (await free(asker, 15)).people.length === 0)
  check('у мене вихідний — віддавати нічого', (await free(b, 10)).days.length === 0)
  check('чужа людина, власник, без входу — відмова', (await free(stranger, 10)).http === 403 && (await free(owner, 10)).http === 403 && (await api('/api/shift-swaps', { body: {} })).http === 401)
  check('минуле — відмова', (await free(asker, -1)).code === 'PAST')

  /* один погоджується → власник → обидва графіки */
  check('нікого не вибрано, чужа людина, відпустка — відмова', (await ask(asker, 10, 10, [])).http === 400 && (await ask(asker, 10, 10, [stranger])).code === 'NOT_FREE' && (await ask(asker, 12, 12, [b])).code === 'NOT_FREE')
  r = (await ask(asker, 10, 11, [b, c], ' Їдемо до батьків ')).request
  check('просить двох — чекає колег', r?.status === 'peers' && r.role === 'asker' && !r.wait && Object.keys(r.days).length === 2 && r.people.length === 2 && r.comment === 'Їдемо до батьків', r)
  check('на ті самі дні вдруге — ні, вихідний — теж ні', (await ask(asker, 10, 10, [b])).code === 'REQUEST_EXISTS' && (await api('/api/day-requests', { token: asker.token, body: { networkId: 'n1', kind: 'off', from: far(10) } })).code === 'REQUEST_EXISTS')
  const [toB] = await seen(b)
  const [toC] = await seen(c)
  check('кожен бачить лише свої дні й не бачить інших', toB?.role === 'peer' && toB.wait && Object.keys(toB.days).length === 2 && Object.keys(toC.days).join() === far(10) && toB.people.length === 1 && toB.name === 'asker Тест', [toB, toC])
  check('власник, склад і сторонні — ще нічого', (await seen(owner)).length === 0 && (await seen(d)).length === 0 && (await seen(stranger)).length === 0)
  let n = await bell(b, 'swap')
  check('колезі — сповіщення з днями й причиною', n.length === 1 && n[0].title === 'asker Тест просить підмінити' && /, 09:00–21:00 · Центр · «Їдемо до батьків»$/.test(n[0].body) && n[0].day === far(10), n)
  check('чуже прохання й чужі дії — відмова', (await reply(stranger, r, 'cover')).http === 404 && (await reply(b, r, 'agree')).http === 400 && (await reply(asker, r, 'cover')).http === 400 && (await reply(owner, r, 'agree')).http !== 200)
  r = (await reply(b, toB, 'cover')).request
  check('погодились — чекає власника, графік ще той самий', r?.status === 'owner' && !r.wait && Object.keys(r.cover).length === 2 && !(far(10) in (await datesOf(asker))), r)
  check('решті прохання зникло — і в дзвіночку', (await seen(c)).length === 0 && (await bell(c, 'swap')).length === 0 && (await bell(b, 'swap')).length === 0)
  check('запізнився — «уже погодився хтось інший»', (await reply(c, toC, 'cover')).code === 'REQUEST_CHANGED' && (await reply(c, toC, 'cant')).http === 404)
  n = await bell(asker, 'answer')
  check('тому, хто просив, — хто погодився й чого чекаємо', n[0]?.title === 'b Тест погоджується вас підмінити' && /Чекаємо підтвердження власника$/.test(n[0].body), n)
  check('пообіцяні дні — для інших прохань уже зайняті', !(await free(asker, 10)).people.some((p) => p.id === id(b)))
  let [own] = await seen(owner)
  n = await bell(owner, 'ask')
  check('власнику — хто замість кого', own?.wait && own.people.length === 1 && n.length === 1 && n[0].title === 'Підміна: asker Тест → b Тест' && n[0].person === id(asker), [own, n])
  const twice = await Promise.all([reply(owner, own, 'agree'), reply(owner, own, 'agree')])
  let mine = await datesOf(asker)
  let his = await datesOf(b)
  check('погодив (двічі водночас) — обидва графіки змінились раз', twice.filter((x) => x.http === 200).length === 1 && mine[far(10)]?.off === 'off' && mine[far(11)]?.off === 'off' && his[far(10)]?.shifts?.[0].from === '09:00' && his[far(11)]?.shifts?.[0].at === 's1' && his[far(12)]?.off === 'vacation', [twice, mine, his])
  check('обом — «Підміну погоджено»', (await bell(asker, 'answer'))[0].title === 'Підміну погоджено' && / — b Тест\. У вас вихідний, графік уже змінено$/.test((await bell(asker, 'answer'))[0].body) && (await bell(b, 'answer'))[0].title === 'Підміну погоджено', [await bell(asker, 'answer'), await bell(b, 'answer')])
  check('прохання більше немає ні в кого', (await Promise.all([asker, b, c, owner].map(seen))).every((x) => x.length === 0) && (await bell(owner, 'ask')).length === 0)
  await sleep(1800)
  check('без окремого «Графік змінено»', (await bell(asker, 'changed')).length === 0 && (await bell(b, 'changed')).length === 0, await bell(b, 'changed'))

  /* дні ділять двоє; передумав */
  r = (await ask(asker, 20, 21, [b, c])).request
  await reply(c, (await seen(c))[0], 'cover')
  ;[r] = await seen(asker)
  check('узяли один день — другий ще чекає', r.status === 'peers' && r.cover[far(21)] === id(c) && (await seen(owner)).length === 0 && Object.keys((await seen(b))[0].days).join() === far(20), r)
  await reply(b, (await seen(b))[0], 'cover')
  check('узяли обидва — до власника, двоє людей', (await seen(owner))[0]?.people.length === 2 && (await bell(owner, 'ask'))[0].title === 'Підміна: asker Тест → b Тест, c Тест', await bell(owner, 'ask'))
  ;[own] = await seen(owner)
  await reply(c, (await seen(c))[0], 'cant')
  ;[r] = await seen(asker)
  check('передумав — його день нічий, власник вирішує про решту', r.status === 'owner' && !(far(21) in r.cover) && (await bell(asker, 'answer'))[0].title === 'c Тест не зможе вас підмінити' && /нікого немає/.test((await bell(asker, 'answer'))[0].body), [r, (await bell(asker, 'answer'))[0]])
  check('власник погоджує лише те, що бачить', (await reply(owner, own, 'agree')).code === 'REQUEST_CHANGED')
  ;[own] = await seen(owner)
  await setDay(b, 20, { off: 'vacation' })
  r = await reply(owner, own, 'agree')
  check('графік тим часом змінився — не діє, обом сказано чому', r.code === 'SWAP_STALE' && !(far(20) in (await datesOf(asker))) && (await datesOf(b))[far(20)].off === 'vacation' && (await bell(asker, 'answer'))[0].title === 'Підміна не відбулась' && /тим часом змінився/.test((await bell(b, 'answer'))[0].body) && (await seen(owner)).length === 0, [r, (await bell(asker, 'answer'))[0]])

  /* відмови, забрати, відхилити */
  r = (await ask(asker, 30, 30, [b, c])).request
  await reply(b, (await seen(b))[0], 'cant')
  check('один не може — чекаємо решту мовчки', (await seen(asker))[0].status === 'peers' && (await seen(b)).length === 0)
  r = (await reply(c, (await seen(c))[0], 'cant')).request
  check('не може ніхто — закрито, зміна лишилась', r?.status === 'refused' && (await seen(asker)).length === 0 && (await bell(asker, 'answer'))[0].title === 'Підмінити ніхто не зміг', [r, (await bell(asker, 'answer'))[0]])
  r = (await ask(asker, 30, 30, [b, c])).request
  const race = await Promise.all([reply(b, (await seen(b))[0], 'cover'), reply(c, (await seen(c))[0], 'cover')])
  check('погодились двоє водночас — день дістався одному', race.filter((x) => x.http === 200).length === 1 && race.some((x) => x.code === 'REQUEST_CHANGED'), race)
  ;[own] = await seen(owner)
  r = (await reply(owner, own, 'decline')).request
  check('власник відхилив — графіки, як були', r?.status === 'declined' && !(far(30) in (await datesOf(asker))) && (await bell(asker, 'answer'))[0].title === 'Підміну не погоджено')
  r = (await ask(asker, 30, 30, [b])).request
  await reply(b, (await seen(b))[0], 'cover')
  check('забрати можна лише те, що на екрані', (await reply(asker, r, 'withdraw')).code === 'REQUEST_CHANGED')
  r = (await reply(asker, (await seen(asker))[0], 'withdraw')).request
  check('забрали — колезі сказано, у власника зникло', r?.status === 'withdrawn' && (await bell(b, 'answer'))[0].title === 'Підміна вже не потрібна' && (await seen(owner)).length === 0)

  /* просить сам на ці дні чи звільнили */
  await api('/api/day-requests', { token: c.token, body: { networkId: 'n1', kind: 'vacation', from: far(29), to: far(31) } })
  check('уже просить на ці дні — не показуємо', !(await free(asker, 30)).people.some((p) => p.id === id(c)))
  await ask(asker, 30, 30, [b])
  await api('/api/members/status', { token: owner.token, body: { networkId: 'n1', userId: id(b), status: 'fired' } })
  check('звільнили того, кого просили, — «ніхто не зміг»', (await seen(asker)).length === 0 && (await bell(asker, 'answer'))[0].title === 'Підмінити ніхто не зміг', await seen(asker))
  await api('/api/members/status', { token: owner.token, body: { networkId: 'n1', userId: id(asker), status: 'paused' } })
  check('призупинений не просить', (await free(asker, 15)).http === 403)
  check('жодного листа про підміну', (await db.query("SELECT 1 FROM mail_outbox WHERE kind = 'shift'")).rows.length === 0)
} catch (err) {
  failed += 1
  console.error(err)
}
const noise = stderr.split('\n').filter((line) => line.trim() && !/Warning|trace-warnings/.test(line))
if (noise.length) console.log(`--- сервер\n${noise.slice(0, 20).join('\n')}`)
console.log(`\n${failed ? `ПОМИЛОК: ${failed}` : 'УСЕ ГАРАЗД'} — ${total - failed} з ${total}`)
server.kill()
await dbServer.stop().catch(() => {})
process.exit(failed ? 1 : 0)
