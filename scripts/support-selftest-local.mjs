/**
 * «Підтримка» і листи на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite) → свій server.js → свій «Microsoft» (токен і
 * Graph sendMail на localhost). Справжня пошта й Railway не зачіпаються.
 *   node scripts/support-selftest-local.mjs
 * Звернення з входом (пошта з акаунта, а не з запиту) і без (потрібна пошта), перевірка полів, пастка для роботів,
 * ліміт 5 за годину з адреси, лист на support@ з «Відповісти» людині, звіт «Надіслати розробнику» — теж листом.
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55447
const PORT = 8213
const MS_PORT = 8214
const db = await PGlite.create()
const dbServer = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await dbServer.start()
const url = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`

let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// --- свій «Microsoft»: видає токен і приймає листи ---
const mails = []
let tokens = 0
const ms = createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => (raw += d))
  req.on('end', () => {
    if (req.method === 'POST' && /\/oauth2\/v2\.0\/token$/.test(req.url)) {
      tokens += 1
      const form = new URLSearchParams(raw)
      const ok = form.get('client_secret') === 'test-secret' && form.get('grant_type') === 'client_credentials'
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify(ok ? { access_token: 'graph-token', expires_in: 3600 } : { error: 'invalid_client' }))
    }
    const m = req.url.match(/^\/v1\.0\/users\/([^/]+)\/sendMail$/)
    if (req.method === 'POST' && m && req.headers.authorization === 'Bearer graph-token') {
      // ліміт Microsoft (~30 листів за хвилину) — 429 з Retry-After
      if (raw.includes('THROTTLE')) {
        res.writeHead(429, { 'Retry-After': '7' })
        return res.end(JSON.stringify({ error: { code: 'ApplicationThrottled' } }))
      }
      mails.push({ from: decodeURIComponent(m[1]), ...JSON.parse(raw) })
      res.writeHead(202)
      return res.end()
    }
    res.writeHead(404)
    res.end()
  })
})
await new Promise((r) => ms.listen(MS_PORT, '127.0.0.1', r))

const base = `http://localhost:${PORT}`
const apiRaw = async (path, { token, body } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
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

const server = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env, MAIL_DEV_ECHO: '1',
    PORT: String(PORT),
    DATABASE_URL: url,
    MS_TENANT_ID: 'test-tenant',
    MS_CLIENT_ID: 'test-client',
    MS_CLIENT_SECRET: 'test-secret',
    MAIL_FROM: 'noreply@ebox.test',
    SUPPORT_EMAIL: 'support@ebox.test',
    MAIL_LOGIN_BASE: `http://127.0.0.1:${MS_PORT}`,
    MAIL_GRAPH_BASE: `http://127.0.0.1:${MS_PORT}`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
server.stderr.on('data', (d) => {
  const text = String(d)
  if (!/^(CLIENT_ERROR|SUPPORT_)/.test(text)) process.stderr.write(`[server] ${text}`)
})
try {
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`${base}/api/health`).catch(() => null)
    if (r?.ok) break
    await wait(250)
  }
  // реєстрація — з кодом із листа (тут пошта «справжня» — свій Microsoft, тож код беремо з листа)
  const started = await api('/api/auth/register', { body: { lastName: 'Шевченко', firstName: 'Тарас', email: 'owner@support.test', password: 'Passw0rd!' } })
  for (let i = 0; i < 50 && !mails.length; i += 1) await wait(100)
  const code = mails[0]?.message?.subject?.match(/(\d{6})$/)?.[1]
  const reg = await api('/api/auth/verify', { body: { ticket: started.json?.ticket, code } })
  check('реєстрація (код активації з листа)', reg.status === 200 && reg.json?.token)
  const token = reg.json.token
  mails.length = 0 // далі — лише листи підтримки

  // 1. з входом: пошта — з акаунта, навіть якщо в запиті інша
  const signed = await api('/api/support', { token, body: { message: 'Не друкує чек', email: 'evil@spoof.test', source: 'desktop', page: '#/networks/x/sale' } })
  check('з входом — прийнято', signed.status === 200 && signed.json?.ok, `HTTP ${signed.status}`)
  const row1 = (await db.query('SELECT * FROM support_messages ORDER BY id LIMIT 1')).rows[0]
  check('з входом — пошта з акаунта, не з запиту', row1?.email === 'owner@support.test' && row1?.name === 'Шевченко Тарас', row1?.email)
  check('звідки — програма для Windows', row1?.source === 'Програма для Windows')
  const mail1 = mails[0]
  check('лист пішов від noreply на support', mail1?.from === 'noreply@ebox.test' && mail1?.message?.toRecipients?.[0]?.emailAddress?.address === 'support@ebox.test')
  check('«Відповісти» — людині', mail1?.message?.replyTo?.[0]?.emailAddress?.address === 'owner@support.test')
  check('у листі — текст і хто пише', /Не друкує чек/.test(mail1?.message?.body?.content) && /Шевченко Тарас, owner@support\.test/.test(mail1?.message?.body?.content))
  check('позначено «надіслано»', Boolean((await db.query('SELECT sent_at FROM support_messages WHERE id = $1', [row1.id])).rows[0]?.sent_at))

  // 2. без входу: потрібна пошта
  const anon = await api('/api/support', { body: { message: 'Скільки коштує?', email: 'Buyer@Shop.test' } })
  check('без входу з поштою — прийнято', anon.status === 200)
  check('без входу — «Відповісти» на його пошту', mails[1]?.message?.replyTo?.[0]?.emailAddress?.address === 'buyer@shop.test')
  const noEmail = await api('/api/support', { body: { message: 'Питання без пошти' } })
  check('без входу й без пошти — 400 (поле email)', noEmail.status === 400 && noEmail.json?.field === 'email')
  const empty = await api('/api/support', { token, body: { message: ' ' } })
  check('порожнє повідомлення — 400 (поле message)', empty.status === 400 && empty.json?.field === 'message')

  // 3. пастка для роботів: «гаразд», але нічого не зберігаємо й не шлемо
  const before = Number((await db.query('SELECT count(*) AS n FROM support_messages')).rows[0].n)
  const bot = await api('/api/support', { body: { message: 'Купіть рекламу', email: 'bot@spam.test', website: 'http://spam.test' } })
  const after = Number((await db.query('SELECT count(*) AS n FROM support_messages')).rows[0].n)
  check('пастка: відповідь «гаразд», звернення немає', bot.status === 200 && after === before, `${before} → ${after}`)

  // 4. чужа мережа: назву з запиту не беремо
  const stranger = await api('/api/support', { token, body: { message: 'Мережа?', networkId: 'not-mine' } })
  const row5 = (await db.query('SELECT network FROM support_messages ORDER BY id DESC LIMIT 1')).rows[0]
  check('неіснуюча / чужа мережа — без назви', stranger.status === 200 && row5?.network === '')

  // 5. ліміт: 5 за годину з адреси (усі спроби, крім пастки) — шоста 429
  const sixth = await api('/api/support', { body: { message: 'Ще одне', email: 'more@shop.test' } })
  check('шосте звернення за годину — 429', sixth.status === 429 && sixth.json?.code === 'TOO_MANY_REQUESTS', `HTTP ${sixth.status}`)

  // 6. «Надіслати розробнику» з вікна помилки програми — ще й листом
  const sentBefore = mails.length
  const crash = await api('/api/client-errors', { body: { kind: 'desktop', message: 'Програма не запустилась', url: 'desktop:start', version: '0.1.52', device: { os: 'Windows 11', comment: 'Відкривав касу' } } })
  for (let i = 0; i < 20 && mails.length === sentBefore; i += 1) await wait(100)
  const crashMail = mails.at(-1)
  check('звіт про збій прийнято', crash.status === 200)
  check('звіт про збій — листом на support', mails.length === sentBefore + 1 && /Збій програми для Windows/.test(crashMail?.message?.subject ?? '') && /Відкривав касу/.test(crashMail?.message?.body?.content ?? ''))
  check('токен Microsoft — один на всі листи', tokens === 1, `видано ${tokens}`)

  // 7. server/mail.js напряму: 429 від Microsoft — код MAIL_THROTTLED і скільки чекати
  Object.assign(process.env, { MS_TENANT_ID: 't', MS_CLIENT_ID: 'c', MS_CLIENT_SECRET: 'test-secret', MAIL_FROM: 'noreply@ebox.test', MAIL_LOGIN_BASE: `http://127.0.0.1:${MS_PORT}`, MAIL_GRAPH_BASE: `http://127.0.0.1:${MS_PORT}` })
  const mail = await import('../server/mail.js')
  const throttled = await mail.sendMail({ to: 'a@b.test', subject: 'THROTTLE', text: 'x' }).then(() => null, (e) => e)
  check('429 від Microsoft — MAIL_THROTTLED, чекати 7 с', throttled?.code === 'MAIL_THROTTLED' && throttled?.retryAfter === 7, `${throttled?.code} ${throttled?.retryAfter}`)
} catch (err) {
  failed += 1
  console.log('FAIL неочікувана помилка —', err?.stack ?? err)
} finally {
  server.kill()
  ms.close()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `\n✗ Не пройшло перевірок: ${failed}` : '\n✓ Підтримка й листи: усі перевірки пройшли')
process.exit(failed ? 1 : 0)
