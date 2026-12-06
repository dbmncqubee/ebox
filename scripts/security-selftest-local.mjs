/**
 * Перевірка захисту на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite, у пам’яті) → свій server.js → сценарій через
 * HTTP. Railway і справжня база не зачіпаються.
 *   node scripts/security-selftest-local.mjs
 * Підбір пароля (5 помилок → пауза навіть із правильним паролем), токен у адресі не приймається, одноразовий квиток
 * для «живого» каналу, звіти про помилки (з входом і без, CSP), заголовки безпеки й стиснення файлів збірки.
 */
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
const api = async (path, { token, body, headers = {} } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
/** Запит до «живого» каналу: лише статус (потік одразу закриваємо). */
const eventsStatus = async (query) => {
  const controller = new AbortController()
  const res = await fetch(`${base}/api/sync/events?${query}`, { signal: controller.signal })
  controller.abort()
  return res.status
}

const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), DATABASE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'] })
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
  const reg = await api('/api/auth/register', { body: { lastName: 'Тест', firstName: 'Захист', email, password: 'Passw0rd!' } })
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
  const other = await api('/api/auth/register', { body: { lastName: 'Інший', firstName: 'Акаунт', email: 'other@security.test', password: 'Passw0rd!' } })
  const otherLogin = await api('/api/auth/login', { body: { email: 'other@security.test', password: 'Passw0rd!' } })
  check('інший акаунт з тієї ж адреси входить', other.status === 200 && otherLogin.status === 200)

  // підбір пароля зі сеансу (зміна пошти)
  const pw = []
  for (let i = 0; i < 6; i += 1) pw.push((await api('/api/auth/profile', { token, body: { email: 'new@security.test', password: 'nope' } })).status)
  check('зміна пошти: 5 неправильних паролів — 400, далі — 429', pw.slice(0, 5).every((s) => s === 400) && pw[5] === 429, pw.join(','))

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
  const big = await fetch(`${base}/dps-fs/doc`, { method: 'POST', body: Buffer.alloc(1024 * 1024 + 10) }).catch(() => null)
  check('проксі ДПС: тіло понад 1 МБ — 413', big?.status === 413, String(big?.status))
  check('чек: короткий / вигаданий id — 404', (await api('/api/public/receipt/abc')).status === 404 && (await api('/api/public/receipt/AAAAAAAAAAAAAAAAAAAAAA')).status === 404)

  // --- заголовки й стиснення ---
  const page = await fetch(`${base}/`)
  check('HSTS', /max-age=\d+/.test(page.headers.get('strict-transport-security') ?? ''))
  check('CSP: не вбудовується в чужі сайти', (page.headers.get('content-security-policy') ?? '').includes("frame-ancestors 'self'"))
  check('CSP (звіт): лише свої скрипти', (page.headers.get('content-security-policy-report-only') ?? '').includes("script-src 'self'"))
  const asset = readdirSync('dist/assets').find((f) => f.startsWith('vendor-') && f.endsWith('.js'))
  if (asset) {
    const res = await fetch(`${base}/assets/${asset}`, { headers: { 'Accept-Encoding': 'br, gzip' } })
    await res.arrayBuffer()
    check('файли збірки — brotli', res.headers.get('content-encoding') === 'br')
  } else {
    check('файли збірки — brotli', true, 'збірки немає — пропущено')
  }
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
