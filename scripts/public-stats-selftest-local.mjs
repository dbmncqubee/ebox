/**
 * Перевірка живих цифр для головної (GET /api/public/stats, server/public-stats.js) на ЦЬОМУ комп’ютері
 * (PGlite у пам’яті, Railway не зачіпається): рахуються лише підтверджені користувачі, продажі й зміни справжнього режиму
 * (тестовий режим ДПС, повернення, видалені записи й зіпсовані дати — ні), одна зміна не рахується двічі, графік — 14 днів
 * за Києвом; маршрут відкритий без входу, віддає лише числа й дати, має ліміт запитів.
 * Запуск: node scripts/public-stats-selftest-local.mjs
 */
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55449
const PORT = 8223
const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()
const url = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`
process.env.DATABASE_URL = url
process.env.MAIL_DEV_ECHO = '1'

const { migrate, pool } = await import('../server/db.js')
const auth = await import('../server/auth.js')
const emailAuth = await import('../server/email-auth.js')
const { publicStats, resetPublicStats, CHART_DAYS } = await import('../server/public-stats.js')
await migrate()

let failed = 0
const check = (name, ok, extra) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`)
}

const fresh = async () => {
  resetPublicStats()
  return publicStats()
}

// порожня база — нулі, без помилок
const empty = await fresh()
check('порожня база — нулі', empty.users === 0 && empty.salesPerDay === 0 && empty.shiftsPerDay === 0 && empty.openNow === 0, empty)
check('порожня база — графік 14 днів', empty.daily.length === CHART_DAYS && empty.startDay === null, empty.daily.length)

const t = Date.now()
// підтверджений власник рахується; лише зареєстрований (без коду з пошти) — ні
const challenge = await auth.register({ lastName: 'Власник', firstName: 'Олег', email: `s${t}@t.test`, password: 'Test12345!' })
const owner = (await emailAuth.verifyCode({ ticket: challenge.ticket, code: challenge.devCode })).user
await auth.register({ lastName: 'Ще', firstName: 'Непідтверджений', email: `u${t}@t.test`, password: 'Test12345!' })
// власник зареєструвався 5 хвилин тому — продажі нижче вже після цього (середнє рахується від першого акаунта)
await pool.query("UPDATE users SET created_at = now() - interval '5 minutes'")

const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString()
const sale = (id, extra = {}) => ({ id, type: 'sale', total: 10, lines: [], sellerId: owner.id, customer: { name: 'Анна', phone: '0671234567' }, createdAt: iso(60_000), ...extra })
// зміни каси веде сервер (runtime: 'server'); device: true — стара зміна з пристрою (не рахується, аудит безпеки 2026-12-09)
const put = (collection, id, data, deleted = false, device = false) =>
  pool.query("INSERT INTO records (collection, id, scopes, data, deleted, seq) VALUES ($1, $2, $3, $4, $5, nextval('change_seq'))", [collection, id, ['net:n1'], JSON.stringify(device ? data : { runtime: 'server', ...data }), deleted])

// відкрита зміна (справжня): 2 продажі, повернення й чек із зіпсованою датою — рахуються лише 2 продажі
await put('shifts', 'reg1', { id: 'sh1', mode: 'production', openedAt: iso(120_000), receipts: [sale('r1'), sale('r2'), { ...sale('r3'), type: 'return' }, sale('r4', { createdAt: 'зіпсовано' })] })
// закрита зміна (офлайн-режим теж справжній): 1 продаж; та сама зміна лежить ще й у 'shifts' — рахується один раз
const closed = { id: 'sh2', mode: 'off', openedAt: iso(90_000), closedAt: iso(30_000), receipts: [sale('r5')] }
await put('shiftsHistory', 'sh2', closed)
await put('shifts', 'reg2', { ...closed, closedAt: null })
// тестовий режим ДПС, видалений запис і зміна з зіпсованою датою відкриття — не рахуються
await put('shifts', 'reg3', { id: 'sh3', mode: 'test', openedAt: iso(60_000), receipts: [sale('r6'), sale('r7')] })
await put('shiftsHistory', 'sh4', { id: 'sh4', mode: 'production', openedAt: iso(60_000), closedAt: iso(30_000), receipts: [sale('r8')] }, true)
await put('shiftsHistory', 'sh5', { id: 'sh5', mode: 'production', openedAt: 'зіпсовано', closedAt: iso(30_000), receipts: [] })
// зміна, надіслана пристроєм (не серверна) — вигадані «продажі» не накручують цифри
await put('shifts', 'regX', { id: 'shX', mode: 'production', openedAt: iso(60_000), receipts: [sale('x1'), sale('x2'), sale('x3')] }, false, true)

const s = await fresh()
check('користувачі — лише підтверджені', s.users === 1, s.users)
check('днів у середньому — 1 (база молодша за 30 днів)', s.days === 1, s.days)
check('продажі: без тестового режиму, повернень, видалених, зіпсованих і надісланих пристроєм', s.sales === 3 && s.salesPerDay === 3, { sales: s.sales, perDay: s.salesPerDay })
check('зміни: одна зміна — один раз, без тестових', s.shifts === 2 && s.shiftsPerDay === 2, { shifts: s.shifts, perDay: s.shiftsPerDay })
check('зараз відкрито — 1 (закрита зміна не рахується)', s.openNow === 1, s.openNow)
const today = s.daily.at(-1)
check('графік: сьогодні 3 продажі й 2 зміни', today.sales === 3 && today.shifts === 2 && s.salesToday === 3 && s.shiftsToday === 2, today)
check('графік: користувачі на кінець дня', today.users === 1 && s.daily[0].users === 0, [s.daily[0], today])
check('графік: дні підряд, останній — перший день EBox', s.daily.length === CHART_DAYS && today.date === s.startDay
  && s.daily.every((d, i) => i === 0 || Date.parse(d.date) - Date.parse(s.daily[i - 1].date) === 86_400_000), s.daily.map((d) => d.date))

// кеш: нова продажа не видна, доки кеш живий
await put('shifts', 'reg6', { id: 'sh6', mode: 'production', openedAt: iso(10_000), receipts: [sale('r9')] })
check('кеш 2 хвилини', (await publicStats()).sales === 3)
check('після кешу — нові цифри', (await fresh()).sales === 4)

// маршрут через справжній сервер: без входу, лише цифри й дати, ліміт запитів
const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'] })
server.stderr.on('data', (d) => {
  const text = String(d)
  if (!text.startsWith('CLIENT_ERROR')) process.stderr.write(`[server] ${text}`)
})
const base = `http://localhost:${PORT}`
try {
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`${base}/api/health`).catch(() => null)
    if (r?.ok) break
    await new Promise((r2) => setTimeout(r2, 250))
  }
  const res = await fetch(`${base}/api/public/stats`)
  const body = await res.json().catch(() => null)
  check('маршрут без входу — 200', res.status === 200 && body?.users === 1 && body?.sales === 4, { status: res.status, body })
  const text = JSON.stringify(body)
  check('нічого особистого: ні пошти, ні id, ні телефонів', !text.includes('@') && !text.includes(owner.id) && !text.includes('067') && !text.includes('Анна'))
  const keys = ['at', 'daily', 'days', 'openNow', 'sales', 'salesPerDay', 'salesToday', 'shifts', 'shiftsPerDay', 'shiftsToday', 'since', 'startDay', 'users']
  check('лише сумарні поля', JSON.stringify(Object.keys(body ?? {}).sort()) === JSON.stringify(keys), Object.keys(body ?? {}))
  check('день графіка — лише дата й три числа', body?.daily?.every((d) => JSON.stringify(Object.keys(d).sort()) === '["date","sales","shifts","users"]'))
  let last = 0
  for (let i = 0; i < 70 && last !== 429; i += 1) last = (await fetch(`${base}/api/public/stats`)).status
  check('ліміт запитів з однієї адреси — 429', last === 429, last)
} finally {
  server.kill()
}

await pool.end()
await dbServer.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки живих цифр пройдено')
process.exit(failed ? 1 : 0)
