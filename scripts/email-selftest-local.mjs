/**
 * Пошта в акаунті на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite) → свій server.js → свій «Resend» (POST /emails
 * на localhost). Справжня пошта й Railway не зачіпаються.
 *   node scripts/email-selftest-local.mjs
 * Реєстрація з кодом активації, вхід з нового пристрою (код) і з відомого (без коду), неправильний код і «згорілий»,
 * «Надіслати ще раз», «Забули пароль?» (посилання, інші пристрої виходять), зміна пароля в «Безпеці», нова пошта (код на нову,
 * лист на стару, «Це був не я»), ліміт листів на адресу, текст листа стирається після відправки.
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55453
const PORT = 8219
const MAIL_PORT = 8220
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

// --- свій «Resend» ---
const mails = []
const ms = createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => (raw += d))
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/emails' && req.headers.authorization === 'Bearer re_test_key') {
      const m = JSON.parse(raw)
      mails.push({ from: m.from, to: m.to[0], subject: m.subject, html: m.html ?? '', text: m.text, replyTo: m.reply_to })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ id: `mail-${mails.length}` }))
    }
    res.writeHead(404)
    res.end()
  })
})
await new Promise((r) => ms.listen(MAIL_PORT, '127.0.0.1', r))

const base = `http://localhost:${PORT}`
const api = async (path, { token, body } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
/** Дочекатися n-го листа на адресу (черга надсилає асинхронно). */
async function mailTo(to, n = 1) {
  for (let i = 0; i < 60; i += 1) {
    const list = mails.filter((m) => m.to === to)
    if (list.length >= n) return list[n - 1]
    await wait(100)
  }
  return null
}
const codeOf = (mail) => mail?.subject.match(/(\d{6})$/)?.[1]
const linkOf = (mail, path) => mail?.html.match(new RegExp(`#/${path}/([\\w-]+)`))?.[1]
const device = (name) => ({ deviceId: `${name}-id`, deviceName: name, deviceType: 'desktop', secret: `${name}-secret-`.padEnd(40, 'x') })
const PC = device('pc')
const PHONE = device('phone')
const TABLET = device('tablet')

const server = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    DATABASE_URL: url,
    RESEND_API_KEY: 're_test_key',
    MAIL_FROM: 'noreply@ebox.test',
    APP_URL: 'https://ebox.test',
    MAIL_PER_MINUTE: '500', // за хвилину тест шле більше 60 листів — інакше черга чекала б наступної хвилини
    MAIL_API_BASE: `http://127.0.0.1:${MAIL_PORT}`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`))
try {
  for (let i = 0; i < 80; i += 1) {
    const r = await fetch(`${base}/api/health`).catch(() => null)
    if (r?.ok) break
    await wait(250)
  }
  const EMAIL = 'olena@mail.test'
  const PASS = 'Passw0rd!'

  // 1. реєстрація — код активації, без сеансу
  const reg = await api('/api/auth/register', { body: { lastName: 'Петренко', firstName: 'Олена', email: EMAIL, password: PASS, acceptTerms: true, device: PC } })
  check('реєстрація — потрібен код, сеансу ще немає', reg.status === 200 && reg.json?.needCode && reg.json.purpose === 'activate' && !reg.json.token && reg.json.ticket)
  check('у відповіді немає коду (на справжній пошті)', reg.json?.devCode === undefined)
  const activate = await mailTo(EMAIL)
  check('лист активації прийшов', /^Код активації EBox: \d{6}$/.test(activate?.subject ?? ''), activate?.subject)
  check('лист від «EBox <noreply@…>», без «Відповісти»', activate?.from === 'EBox <noreply@ebox.test>' && !activate?.replyTo)
  const beforeVerify = await api('/api/auth/login', { body: { email: EMAIL, password: PASS, device: PC } })
  check('вхід до активації — знову код активації', beforeVerify.json?.needCode && beforeVerify.json.purpose === 'activate')
  const activate2 = await mailTo(EMAIL, 2)
  const oldTicket = await api('/api/auth/verify', { body: { ticket: reg.json.ticket, code: codeOf(activate), device: PC } })
  check('перший квиток після нового входу не діє', oldTicket.status === 410, `HTTP ${oldTicket.status}`)
  const ticket = beforeVerify.json.ticket
  const wrong = await api('/api/auth/verify', { body: { ticket, code: codeOf(activate2) === '000000' ? '111111' : '000000', device: PC } })
  check('неправильний код — 400, лишилось 4 спроби', wrong.status === 400 && wrong.json?.code === 'WRONG_CODE' && /4/.test(wrong.json?.error), wrong.json?.error)
  const ok = await api('/api/auth/verify', { body: { ticket, code: codeOf(activate2), device: PC } })
  check('правильний код — сеанс', ok.status === 200 && ok.json?.token && ok.json.user?.email === EMAIL)
  const tokenPC = ok.json?.token
  check('код одноразовий', (await api('/api/auth/verify', { body: { ticket, code: codeOf(activate2), device: PC } })).status === 410)
  check('та сама пошта ще раз — 409', (await api('/api/auth/register', { body: { lastName: 'x', firstName: 'y', email: EMAIL, password: PASS } })).status === 409)

  // 2. вхід: відомий пристрій — без коду; новий — код
  const known = await api('/api/auth/login', { body: { email: EMAIL, password: PASS, device: PC } })
  check('вхід з відомого пристрою — одразу сеанс', known.status === 200 && known.json?.token && !known.json.needCode)
  const fromPhone = await api('/api/auth/login', { body: { email: EMAIL, password: PASS, device: PHONE } })
  check('вхід з нового пристрою — код входу', fromPhone.json?.needCode && fromPhone.json.purpose === 'login')
  const loginMail = await mailTo(EMAIL, 3)
  check('лист «Код для входу» з назвою пристрою', /^Код для входу в EBox: \d{6}$/.test(loginMail?.subject ?? '') && /phone/.test(loginMail?.html ?? ''))
  const tooSoon = await api('/api/auth/resend', { body: { ticket: fromPhone.json.ticket } })
  check('«Надіслати ще раз» одразу — 429 TOO_SOON', tooSoon.status === 429 && tooSoon.json?.code === 'TOO_SOON')
  const otherDevice = await api('/api/auth/verify', { body: { ticket: fromPhone.json.ticket, code: codeOf(loginMail), device: TABLET } })
  check('код з іншого пристрою не відкриває вхід', otherDevice.status === 410)
  const phone2 = await api('/api/auth/login', { body: { email: EMAIL, password: PASS, device: PHONE } })
  const phoneMail = await mailTo(EMAIL, 4)
  const phoneOk = await api('/api/auth/verify', { body: { ticket: phone2.json.ticket, code: codeOf(phoneMail), device: PHONE } })
  check('телефон з кодом — сеанс', phoneOk.status === 200 && phoneOk.json?.token)
  const tokenPhone = phoneOk.json?.token
  check('телефон тепер відомий — без коду', Boolean((await api('/api/auth/login', { body: { email: EMAIL, password: PASS, device: PHONE } })).json?.token))

  // 3. 5 неправильних — код згорає
  const tablet = await api('/api/auth/login', { body: { email: EMAIL, password: PASS, device: TABLET } })
  const tabletMail = await mailTo(EMAIL, 5)
  const bad = codeOf(tabletMail) === '000000' ? '111111' : '000000'
  for (let i = 0; i < 5; i += 1) await api('/api/auth/verify', { body: { ticket: tablet.json.ticket, code: bad, device: TABLET } })
  const burned = await api('/api/auth/verify', { body: { ticket: tablet.json.ticket, code: codeOf(tabletMail), device: TABLET } })
  check('після 5 помилок і правильний код не діє', burned.status === 429 && burned.json?.code === 'CODE_BURNED', `${burned.status} ${burned.json?.code}`)
  check('ліміт листів: 6-й лист за годину на адресу — 429', (await api('/api/auth/login', { body: { email: EMAIL, password: PASS, device: TABLET } })).json?.code === 'TOO_MANY_MAILS')

  // 4. текст листа стирається після відправки
  const outbox = (await db.query('SELECT count(*) FILTER (WHERE sent_at IS NOT NULL) AS sent, count(*) FILTER (WHERE html IS NOT NULL OR text IS NOT NULL) AS kept FROM mail_outbox')).rows[0]
  check('надіслані листи — без тексту в базі', Number(outbox.sent) >= 5 && Number(outbox.kept) === 0, `надіслано ${outbox.sent}, з текстом ${outbox.kept}`)
  const codesRow = (await db.query('SELECT code_hash FROM email_codes LIMIT 1')).rows[0]
  check('коди в базі — лише геші', /^[0-9a-f]{64}$/.test(codesRow?.code_hash ?? ''))

  // 5. недороблена реєстрація (власник 2026-12-09): пошта зайнята 24 год; той самий пароль — новий код; потім акаунт видаляється
  const half1 = await api('/api/auth/register', { body: { lastName: 'Справжній', firstName: 'Власник', email: 'half@mail.test', password: 'Second-1234', device: PC } })
  const half2 = await api('/api/auth/register', { body: { lastName: 'Ні', firstName: 'Хто', email: 'half@mail.test', password: 'Other-12345', device: PC } })
  const half2same = await api('/api/auth/register', { body: { lastName: 'Справжній', firstName: 'Власник', email: 'half@mail.test', password: 'Second-1234', device: PC } })
  check('повторна реєстрація (будь-який пароль) — 409 EMAIL_PENDING «увійдіть»', half1.json?.needCode && half2.status === 409 && half2.json?.code === 'EMAIL_PENDING' && half2same.status === 409, `HTTP ${half2.status} ${half2.json?.code}`)
  const half3 = await api('/api/auth/login', { body: { email: 'half@mail.test', password: 'Second-1234', device: PC } })
  check('вхід у непідтверджений акаунт — сторінка коду активації', half3.status === 200 && half3.json?.needCode && half3.json?.purpose === 'activate')
  const halfMail = await mailTo('half@mail.test', 2)
  const halfOk = await api('/api/auth/verify', { body: { ticket: half3.json.ticket, code: codeOf(halfMail), device: PC } })
  check('…дані з першої реєстрації не перезаписано', halfOk.json?.user?.lastName === 'Справжній')
  const late = await api('/api/auth/register', { body: { lastName: 'Пізно', firstName: 'Хтось', email: 'late@mail.test', password: 'Late-12345', device: PC } })
  check('реєстрація late@ — код', late.json?.needCode)
  await db.query("UPDATE users SET created_at = now() - interval '25 hours' WHERE email = 'late@mail.test'")
  const lateLogin = await api('/api/auth/login', { body: { email: 'late@mail.test', password: 'Late-12345', device: PC } })
  const lateAgain = await api('/api/auth/register', { body: { lastName: 'Інший', firstName: 'Власник', email: 'late@mail.test', password: 'Fresh-12345', device: PC } })
  check('через 24 год без підтвердження: вхід — 401, пошта вільна для нової реєстрації', lateLogin.status === 401 && lateAgain.status === 200 && lateAgain.json?.needCode, `вхід ${lateLogin.status}, реєстрація ${lateAgain.status}`)

  // 6. «Забули пароль?»
  const unknown = await api('/api/auth/forgot', { body: { email: 'nobody@mail.test' } })
  const knownForgot = await api('/api/auth/forgot', { body: { email: 'half@mail.test' } })
  check('«Забули пароль?» — відповідь однакова, є акаунт чи ні', unknown.status === 200 && knownForgot.status === 200 && JSON.stringify(unknown.json) === JSON.stringify(knownForgot.json))
  const resetMail = await mailTo('half@mail.test', 3)
  await wait(300)
  check('на неіснуючу пошту лист не йде', !mails.some((m) => m.to === 'nobody@mail.test'))
  const resetToken = linkOf(resetMail, 'reset')
  check('лист з посиланням /#/reset/…', resetMail?.subject === 'Відновлення пароля EBox' && Boolean(resetToken) && resetMail.html.includes('https://ebox.test/#/reset/'))
  const halfPhone = await (async () => {
    const r = await api('/api/auth/login', { body: { email: 'half@mail.test', password: 'Second-1234', device: PHONE } })
    const m = await mailTo('half@mail.test', 4)
    return (await api('/api/auth/verify', { body: { ticket: r.json.ticket, code: codeOf(m), device: PHONE } })).json?.token
  })()
  check('(другий пристрій увійшов)', Boolean(halfPhone))
  const info = await api('/api/auth/reset/check', { body: { token: resetToken } })
  check('посилання: чий акаунт', info.json?.email === 'half@mail.test')
  const reset = await api('/api/auth/reset', { body: { token: resetToken, password: 'Third-12345', device: TABLET } })
  check('новий пароль — вхід на цьому пристрої', reset.status === 200 && reset.json?.token)
  check('посилання одноразове', (await api('/api/auth/reset', { body: { token: resetToken, password: 'Fourth-12345' } })).status === 410)
  check('інші пристрої вийшли', (await api('/api/me', { token: halfPhone })).status === 401 && (await api('/api/me', { token: halfOk.json.token })).status === 401)
  check('цей лишився', (await api('/api/me', { token: reset.json.token })).status === 200)
  const pcAfter = await api('/api/auth/login', { body: { email: 'half@mail.test', password: 'Third-12345', device: PC } })
  check('колишній відомий пристрій — знову код', pcAfter.json?.needCode === true && pcAfter.json.purpose === 'login')
  check('старий пароль не діє', (await api('/api/auth/login', { body: { email: 'half@mail.test', password: 'Second-1234', device: TABLET } })).status === 401)

  // 7. зміна пароля в «Безпеці» (власник 2026-12-09): код на пошту → новий пароль; лише з пристрою, відомого 7 днів
  await db.query("UPDATE mail_outbox SET created_at = now() - interval '2 days' WHERE to_email = $1", [EMAIL]) // ліміт листів — не про це
  const young = await api('/api/auth/password/start', { token: tokenPC, body: { device: PC } })
  check('пристрій молодший за 7 днів — 403 DEVICE_TOO_NEW', young.status === 403 && young.json?.code === 'DEVICE_TOO_NEW' && /через 7 дн/.test(young.json?.error ?? ''), JSON.stringify(young.json))
  check('і вийти з інших — теж ні', (await api('/api/auth/sessions/revoke', { token: tokenPC, body: { all: true, device: PC } })).status === 403)
  check('скільки днів чекати — /api/auth/device', (await api('/api/auth/device', { token: tokenPC, body: { device: PC } })).json?.daysLeft === 7)
  await db.query("UPDATE trusted_devices SET created_at = now() - interval '8 days'")
  check('через 7 днів — 0', (await api('/api/auth/device', { token: tokenPC, body: { device: PC } })).json?.daysLeft === 0)
  check('чужий пристрій (той самий сеанс, інший секрет) — ні', (await api('/api/auth/password/start', { token: tokenPC, body: { device: device('stranger') } })).status === 403)
  const mailsBefore = mails.filter((m) => m.to === EMAIL).length
  const pwStart = await api('/api/auth/password/start', { token: tokenPC, body: { device: PC } })
  check('«Змінити пароль» — код на пошту акаунта', pwStart.json?.needCode && pwStart.json.purpose === 'password' && pwStart.json.email === EMAIL, JSON.stringify(pwStart.json))
  const pwMail = await mailTo(EMAIL, mailsBefore + 1)
  check('лист «Код для зміни пароля»', /^Код для зміни пароля EBox: \d{6}$/.test(pwMail?.subject ?? ''), pwMail?.subject)
  const weak = await api('/api/auth/password', { token: tokenPC, body: { ticket: pwStart.json.ticket, code: codeOf(pwMail), newPassword: 'short', device: PC } })
  check('слабкий пароль — помилка поля, код не згорів', weak.status === 400 && weak.json?.field === 'newPassword')
  const pwWrong = await api('/api/auth/password', { token: tokenPC, body: { ticket: pwStart.json.ticket, code: '000000' === codeOf(pwMail) ? '111111' : '000000', newPassword: 'NewPass-123', device: PC } })
  check('неправильний код — 400 WRONG_CODE', pwWrong.status === 400 && pwWrong.json?.code === 'WRONG_CODE')
  const change = await api('/api/auth/password', { token: tokenPC, body: { ticket: pwStart.json.ticket, code: codeOf(pwMail), newPassword: 'NewPass-123', device: PC } })
  check('зміна пароля — 1 інший пристрій вийшов', change.status === 200 && change.json?.signedOut >= 1, JSON.stringify(change.json))
  check('код одноразовий', (await api('/api/auth/password', { token: tokenPC, body: { ticket: pwStart.json.ticket, code: codeOf(pwMail), newPassword: 'NewPass-456', device: PC } })).status === 410)
  check('телефон вийшов', (await api('/api/me', { token: tokenPhone })).status === 401)
  check('цей пристрій лишився', (await api('/api/me', { token: tokenPC })).status === 200)
  check('цей і далі відомий — вхід без коду', Boolean((await api('/api/auth/login', { body: { email: EMAIL, password: 'NewPass-123', device: PC } })).json?.token))
  // ліміт листів на EMAIL уже вичерпано — телефон перевіряємо на іншій адресі нижче

  // 8. нова пошта: спершу код на теперішню (аудит безпеки 2026-12-09), далі на нову, лист на стару, «Це був не я»
  const taken = await api('/api/auth/email/start', { token: reset.json.token, body: { email: EMAIL } })
  check('зайнята пошта — 409', taken.status === 409 && taken.json?.field === 'email')
  await db.query("UPDATE mail_outbox SET created_at = now() - interval '2 days' WHERE to_email = 'half@mail.test'") // ліміт листів — не про це
  const start = await api('/api/auth/email/start', { token: reset.json.token, body: { email: 'New@Mail.test' } })
  check('нова пошта — спершу код на ТЕПЕРІШНЮ', start.json?.needCode && start.json.purpose === 'email_old' && start.json.email === 'half@mail.test', JSON.stringify(start.json))
  let oldCodeMail = null
  for (let i = 0; i < 60 && !oldCodeMail; i += 1) {
    oldCodeMail = mails.find((m) => m.to === 'half@mail.test' && m.subject.startsWith('Код для зміни пошти')) ?? null
    if (!oldCodeMail) await wait(100)
  }
  check('лист на теперішню пошту: код і нова адреса', /^Код для зміни пошти EBox: \d{6}$/.test(oldCodeMail?.subject ?? '') && oldCodeMail.html.includes('new@mail.test'))
  check('на нову пошту ще нічого', !mails.some((m) => m.to === 'new@mail.test'))
  const notMine = await api('/api/auth/email/confirm', { token: tokenPC, body: { ticket: start.json.ticket, code: codeOf(oldCodeMail) } })
  check('чужий сеанс не підтвердить', notMine.status === 410)
  // код уже використано чужим сеансом — починаємо знову
  const again = await api('/api/auth/email/start', { token: reset.json.token, body: { email: 'new@mail.test' } })
  let againMail = null
  for (let i = 0; i < 60 && !againMail; i += 1) {
    againMail = mails.filter((m) => m.to === 'half@mail.test' && m.subject.startsWith('Код для зміни пошти'))[1] ?? null
    if (!againMail) await wait(100)
  }
  const step2 = await api('/api/auth/email/confirm', { token: reset.json.token, body: { ticket: again.json.ticket, code: codeOf(againMail) } })
  check('код з теперішньої — далі код на нову', step2.status === 200 && step2.json?.needCode && step2.json.purpose === 'email_change' && step2.json.email === 'new@mail.test', JSON.stringify(step2.json))
  const newMail = await mailTo('new@mail.test')
  check('лист «Код для зміни пошти» на нову', /^Код для зміни пошти EBox: \d{6}$/.test(newMail?.subject ?? ''))
  check('пошта ще не змінилась', (await api('/api/me', { token: reset.json.token })).json?.user?.email === 'half@mail.test')
  check('код з теперішньої одноразовий', (await api('/api/auth/email/confirm', { token: reset.json.token, body: { ticket: again.json.ticket, code: codeOf(againMail) } })).status === 410)
  const oldMails = mails.filter((m) => m.to === 'half@mail.test').length // лист на стару пошту може прийти ще до відповіді
  const confirm = await api('/api/auth/email/confirm', { token: reset.json.token, body: { ticket: step2.json.ticket, code: codeOf(newMail) } })
  check('код з нової — пошту змінено, ніхто не вийшов', confirm.status === 200 && confirm.json?.user?.email === 'new@mail.test' && (await api('/api/me', { token: reset.json.token })).status === 200)
  const notice = await mailTo('half@mail.test', oldMails + 1)
  const undoToken = linkOf(notice, 'email-undo')
  check('на стару пошту — «Пошту змінено» з «Це був не я»', notice?.subject === 'Пошту акаунта EBox змінено' && Boolean(undoToken))
  check('вхід з новою поштою (відомий пристрій)', Boolean((await api('/api/auth/login', { body: { email: 'new@mail.test', password: 'Third-12345', device: TABLET } })).json?.token))
  const undo = await api('/api/auth/email/undo', { body: { token: undoToken } })
  check('«Це був не я» — стару пошту повернуто, далі новий пароль', undo.status === 200 && undo.json?.email === 'half@mail.test' && Boolean(undo.json?.resetToken))
  check('…і всі пристрої вийшли', (await api('/api/me', { token: reset.json.token })).status === 401)
  check('посилання «Це був не я» одноразове', (await api('/api/auth/email/undo', { body: { token: undoToken } })).status === 410)
  check('посилання з «Це був не я» задає пароль', (await api('/api/auth/reset', { body: { token: undo.json.resetToken, password: 'Fifth-12345', device: TABLET } })).status === 200)

  // 9. профіль більше не змінює пошту напряму
  const profile = await api('/api/auth/profile', { token: tokenPC, body: { lastName: 'Петренко', firstName: 'Олена', email: 'sneaky@mail.test' } })
  check('«Профіль» не змінює пошту без коду', profile.status === 200 && profile.json?.user?.email === EMAIL)
} catch (err) {
  failed += 1
  console.log('FAIL неочікувана помилка —', err?.stack ?? err)
} finally {
  server.kill()
  ms.close()
  await dbServer.stop()
  await db.close()
}
console.log(failed ? `\n✗ Не пройшло перевірок: ${failed}` : '\n✓ Пошта в акаунті: усі перевірки пройшли')
process.exit(failed ? 1 : 0)
