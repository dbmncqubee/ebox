/**
 * Перевірка захисту на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite, у пам’яті) → свій server.js → сценарій через
 * HTTP. Railway і справжня база не зачіпаються.
 *   node scripts/security-selftest-local.mjs
 * Підбір пароля (5 помилок → пауза навіть із правильним паролем), токен у адресі не приймається, одноразовий квиток
 * для «живого» каналу, звіти про помилки (з входом і без, CSP), заголовки безпеки й стиснення файлів збірки.
 */
import { createHash, randomBytes, scryptSync } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55445 // свій порт (55441 — у server-cash-selftest)
const PORT = 8211
const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()
const url = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`

let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`)
}
const base = `http://localhost:${PORT}`
// ключі адміністратора — окремі (аудит 2026-12-08): ключ завантаження програми не відкриває повернення фото
const UPLOAD_KEY = 'upload-key-'.padEnd(48, 'u')
const PHOTO_KEY = 'photo-key-'.padEnd(48, 'p')
const apiRaw = async (path, { token, body, headers = {} } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
// реєстрація й вхід з нового пристрою чекають код із пошти (server/email-auth.js): у перевірці сервер віддає код сам
// (MAIL_DEV_ECHO=1, лише без ключів пошти й не на Railway) — і ми одразу його вводимо
const api = async (path, opts = {}) => {
  const r = await apiRaw(path, opts)
  if (!r.json?.needCode || !r.json.devCode) return r
  return apiRaw('/api/auth/verify', { ...opts, token: undefined, body: { ticket: r.json.ticket, code: r.json.devCode, device: opts.body?.device } })
}
/** Запит до «живого» каналу: лише статус (потік одразу закриваємо). */
const eventsStatus = async (query) => {
  const controller = new AbortController()
  const res = await fetch(`${base}/api/sync/events?${query}`, { signal: controller.signal })
  controller.abort()
  return res.status
}

const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, MAIL_DEV_ECHO: '1', PORT: String(PORT), DATABASE_URL: url, DESKTOP_UPLOAD_TOKEN: UPLOAD_KEY, PHOTO_ADMIN_TOKEN: PHOTO_KEY }, stdio: ['ignore', 'pipe', 'pipe'] })
server.stderr.on('data', (d) => {
  const text = String(d)
  if (!text.startsWith('CLIENT_ERROR')) process.stderr.write(`[server] ${text}`)
})
try {
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`${base}/api/health`).catch(() => null)
    if (r?.ok) break
    await new Promise((r2) => setTimeout(r2, 250))
  }

  // --- підбір пароля ---
  const email = 'guard@security.test'
  // секрет пристрою власника (src/lib/auth.js getDeviceSecret): з ним пристрій стає «відомим»
  const ownDevice = { deviceId: 'own-pc', secret: 'own-device-secret-0123456789abcdefghij' }
  const reg = await api('/api/auth/register', { body: { lastName: 'Тест', firstName: 'Захист', email, password: 'Passw0rd!', device: ownDevice } })
  check('реєстрація', reg.status === 200 && reg.json?.token)
  const token = reg.json.token
  // ключ КЕП лише завантажується: віддати файл і пароль назад сервер не може навіть власнику
  const keyBack = await api('/api/kep?taxId=3012345678', { token })
  check('ключ КЕП назад не віддається', keyBack.status === 404 && !keyBack.json?.material, `HTTP ${keyBack.status}`)
  const statuses = []
  for (let i = 0; i < 6; i += 1) statuses.push((await api('/api/auth/login', { body: { email, password: 'wrong-password' } })).status)
  check('5 помилок — 401, шоста — 429', statuses.slice(0, 5).every((s) => s === 401) && statuses[5] === 429, statuses.join(','))
  const locked = await api('/api/auth/login', { body: { email, password: 'Passw0rd!' } })
  check('на паузі навіть правильний пароль — 429', locked.status === 429 && locked.json?.code === 'TOO_MANY_ATTEMPTS')
  // відомі пристрої (аудит 2026-12-08): чужі помилки не блокують власника з його пристрою
  const ownLogin = await api('/api/auth/login', { body: { email, password: 'Passw0rd!', device: ownDevice } })
  check('свій пристрій входить, хоч чужі помилки поставили паузу', ownLogin.status === 200 && ownLogin.json?.token, `HTTP ${ownLogin.status}`)
  const fake = await api('/api/auth/login', { body: { email, password: 'Passw0rd!', device: { deviceId: 'x', secret: 'not-trusted-secret-0123456789abcdefghij' } } })
  check('вигаданий секрет пристрою — пауза діє', fake.status === 429)
  const ownWrong = []
  for (let i = 0; i < 6; i += 1) ownWrong.push((await api('/api/auth/login', { body: { email, password: 'wrong-password', device: ownDevice } })).status)
  check('і зі свого пристрою — 5 помилок, далі пауза', ownWrong.slice(0, 5).every((x) => x === 401) && ownWrong[5] === 429, ownWrong.join(','))
  // аудит 2026-12-13: сеанс прив’язаний до пристрою входу — інший пристрій ним «відомим» не стає
  const laterDevice = { deviceId: 'tablet', secret: 'tablet-device-secret-0123456789abcdefgh' }
  const laterHash = createHash('sha256').update(`device:${laterDevice.secret}`).digest('hex')
  const trustedCount = async (hash) => Number((await db.query('SELECT count(*)::int AS n FROM trusted_devices WHERE secret_hash = $1', [hash])).rows[0].n)
  check('сеанс з пристроєм не запам’ятовує інший пристрій', (await api('/api/auth/device', { token, body: { device: laterDevice } })).status === 200 && (await trustedCount(laterHash)) === 0)
  // уже увійшов до «відомих пристроїв» (старий сеанс без відбитка пристрою) — запам’ятати за сеансом, один раз
  await db.query('UPDATE sessions SET device_hash = NULL WHERE token_hash = $1', [createHash('sha256').update(token).digest('hex')])
  check('старий сеанс: пристрій запам’ятовується', (await api('/api/auth/device', { token, body: { device: laterDevice } })).status === 200 && (await trustedCount(laterHash)) === 1)
  const thirdDevice = { deviceId: 'phone3', secret: 'third-device-secret-0123456789abcdefghi' }
  const thirdHash = createHash('sha256').update(`device:${thirdDevice.secret}`).digest('hex')
  await api('/api/auth/device', { token, body: { device: thirdDevice } })
  check('…але лише один раз (сеанс тепер прив’язаний)', (await trustedCount(thirdHash)) === 0)
  const tabletLogin = await api('/api/auth/login', { body: { email, password: 'Passw0rd!', device: laterDevice } })
  check('і з нього вхід не заблоковано', tabletLogin.status === 200, `HTTP ${tabletLogin.status}`)
  check('запам’ятати пристрій без входу — 401', (await api('/api/auth/device', { body: { device: laterDevice } })).status === 401)
  const other = await api('/api/auth/register', { body: { lastName: 'Інший', firstName: 'Акаунт', email: 'other@security.test', password: 'Passw0rd!' } })
  const otherLogin = await api('/api/auth/login', { body: { email: 'other@security.test', password: 'Passw0rd!' } })
  check('інший акаунт з тієї ж адреси входить', other.status === 200 && otherLogin.status === 200)

  // зміна пароля й вихід з інших пристроїв — без пароля (код з пошти), лише з пристрою, відомого 7 днів (власник 2026-12-09)
  check('зміна пароля з нового пристрою — 403', (await api('/api/auth/password', { token, body: { ticket: 'x', code: '123456', newPassword: 'Whatever-123', device: laterDevice } })).status === 403)
  check('код для зміни пароля з нового пристрою — 403', (await api('/api/auth/password/start', { token, body: { device: laterDevice } })).status === 403)
  check('вийти з інших з нового пристрою — 403', (await api('/api/auth/sessions/revoke', { token, body: { all: true, device: laterDevice } })).status === 403)
  // аудит 2026-12-13: вийшли з пристрою з іншого (відомого 7 днів) — той пристрій стає невідомим (знову код з пошти)
  await db.query("UPDATE trusted_devices SET created_at = now() - interval '8 days'")
  const ownToken = ownLogin.json.token
  const ownHash = createHash('sha256').update(`device:${ownDevice.secret}`).digest('hex')
  check('сеанс відомого пристрою з чужим секретом — 403', (await api('/api/auth/sessions/revoke', { token: ownToken, body: { all: true, device: laterDevice } })).status === 403)
  const revoked = await api('/api/auth/sessions/revoke', { token: ownToken, body: { sessionId: tabletLogin.json.sessionId, device: ownDevice } })
  check('вийти з пристрою — так', revoked.status === 200, `HTTP ${revoked.status}`)
  check('той пристрій більше не відомий', (await trustedCount(laterHash)) === 0)
  check('свій лишився відомим', (await trustedCount(ownHash)) === 1)
  check('вийшли з пристрою — його сеанс не діє', (await api('/api/me', { token: tabletLogin.json.token })).status === 401)

  // --- токен лише в заголовку; квиток для «живого» каналу ---
  check('токен у адресі не приймається', (await eventsStatus(`token=${encodeURIComponent(token)}`)) === 401)
  const ticket = (await api('/api/sync/events-ticket', { token, body: {} })).json?.ticket
  check('квиток видано', typeof ticket === 'string' && ticket.length > 20)
  check('канал за квитком відкривається', (await eventsStatus(`ticket=${encodeURIComponent(ticket)}`)) === 200)
  check('квиток одноразовий', (await eventsStatus(`ticket=${encodeURIComponent(ticket)}`)) === 401)
  check('квиток без входу не видається', (await api('/api/sync/events-ticket', { body: {} })).status === 401)

  // --- звіти про помилки ---
  check('звіт з входом прийнято', (await api('/api/client-errors', { token, body: { kind: 'render', message: 'Каса не відкрилась', url: '/#/sale' } })).status === 200)
  check('звіт без входу прийнято', (await api('/api/client-errors', { body: { kind: 'error', message: 'До входу' } })).status === 200)
  check('порожній звіт — 400', (await api('/api/client-errors', { body: { kind: 'error' } })).status === 400)
  const csp = await api('/api/client-errors/csp', { body: { 'csp-report': { 'violated-directive': 'script-src', 'blocked-uri': 'https://evil.example' } }, headers: { 'Content-Type': 'application/csp-report' } })
  check('звіт CSP прийнято', csp.status === 200)
  const mine = (await api('/api/client-errors', { token })).json?.errors ?? []
  check('свої помилки видно (без чужих і без звітів до входу)', mine.length === 1 && mine[0].message === 'Каса не відкрилась', JSON.stringify(mine))
  check('список помилок без входу — 401', (await api('/api/client-errors')).status === 401)

  // --- аудит 2026-12-06: криві адреси, проксі ДПС, посилання на чек ---
  const bad = await fetch(`${base}/%E0%A4%A`).catch(() => null)
  check('крива адреса — не падаємо', bad && bad.status < 500 && (await fetch(`${base}/api/health`)).ok, String(bad?.status))
  check('проксі ДПС: лише POST', (await fetch(`${base}/dps-fs/doc`)).status === 404)
  check('проксі ДПС: лише /doc і /cmd', (await fetch(`${base}/dps-fs/admin`, { method: 'POST', body: 'x' })).status === 404)
  // аудит безпеки 2026-12-09: проксі ДПС — лише з входом (інакше будь-хто слав би в ДПС з адреси нашого сервера)
  check('проксі ДПС: без входу — 401', (await fetch(`${base}/dps-fs/doc`, { method: 'POST', body: 'x' })).status === 401)
  check('проксі ДПС: з чужим токеном — 401', (await fetch(`${base}/dps-fs/cmd`, { method: 'POST', body: 'x', headers: { Authorization: 'Bearer nope' } })).status === 401)
  const big = await fetch(`${base}/dps-fs/doc`, { method: 'POST', body: Buffer.alloc(1024 * 1024 + 10), headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
  check('проксі ДПС: тіло понад 1 МБ — 413', big?.status === 413, String(big?.status))
  check('чек: короткий / вигаданий id — 404', (await api('/api/public/receipt/abc')).status === 404 && (await api('/api/public/receipt/AAAAAAAAAAAAAAAAAAAAAA')).status === 404)

  // --- ключі адміністратора ---
  check('повернення фото ключем завантаження програми — 401', (await api('/api/photos/restore/missing', { token: UPLOAD_KEY, body: { ids: [] } })).status === 401)
  check('повернення фото своїм ключем — 200', (await api('/api/photos/restore/missing', { token: PHOTO_KEY, body: { ids: [] } })).status === 200)

  // --- заголовки й стиснення ---
  const page = await fetch(`${base}/`)
  check('HSTS', /max-age=\d+/.test(page.headers.get('strict-transport-security') ?? ''))
  check('CSP: не вбудовується в чужі сайти', (page.headers.get('content-security-policy') ?? '').includes("frame-ancestors 'self'"))
  check('CSP обов’язкова: лише свої скрипти', (page.headers.get('content-security-policy') ?? '').includes("script-src 'self'") && !page.headers.get('content-security-policy-report-only'))
  const asset = readdirSync('dist/assets').find((f) => f.startsWith('vendor-') && f.endsWith('.js'))
  if (asset) {
    const res = await fetch(`${base}/assets/${asset}`, { headers: { 'Accept-Encoding': 'br, gzip' } })
    await res.arrayBuffer()
    check('файли збірки — brotli', res.headers.get('content-encoding') === 'br')
  } else {
    check('файли збірки — brotli', true, 'збірки немає — пропущено')
  }

  // --- сила геша пароля: старий «scrypt$сіль$геш» входить і переписується новим (scrypt$N$r$p$…) ---
  const oldEmail = `old-${Date.now()}@test.local`
  const oldUser = await api('/api/auth/register', { body: { lastName: 'Старий', firstName: 'Геш', email: oldEmail, password: 'Passw0rd!' } })
  const fresh = (await db.query('SELECT password_hash FROM users WHERE id = $1', [oldUser.json.user.id])).rows[0].password_hash
  check('новий пароль — scrypt 2^15/8/3', fresh.startsWith('scrypt$32768$8$3$'), fresh.slice(0, 20))
  const salt = randomBytes(16)
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [oldUser.json.user.id, `scrypt$${salt.toString('base64')}$${scryptSync('Passw0rd!', salt, 64).toString('base64')}`])
  check('старий геш: вхід працює', (await api('/api/auth/login', { body: { email: oldEmail, password: 'Passw0rd!' } })).status === 200)
  const rehashed = (await db.query('SELECT password_hash FROM users WHERE id = $1', [oldUser.json.user.id])).rows[0].password_hash
  check('…і переписаний новим', rehashed.startsWith('scrypt$32768$8$3$'), rehashed.slice(0, 20))
  check('…і новий теж входить', (await api('/api/auth/login', { body: { email: oldEmail, password: 'Passw0rd!' } })).status === 200)

  // --- ліміт запитів без входу: 60 за хвилину з адреси, далі 429 (останнім: далі запитів без входу в цій перевірці немає) ---
  const codes = []
  for (let i = 0; i < 62; i += 1) codes.push((await api('/api/members/invite?token=nope')).status)
  check('без входу: понад 60 за хвилину — 429', codes.at(-1) === 429 && codes[0] !== 429, codes.slice(-3))
} catch (err) {
  failed += 1
  console.log('FAIL неочікувана помилка —', err?.stack ?? err)
} finally {
  server.kill()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `\n✗ Не пройшло перевірок: ${failed}` : '\n✓ Захист: усі перевірки пройшли')
process.exit(failed ? 1 : 0)
