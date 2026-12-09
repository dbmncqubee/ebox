/**
 * Пошта в акаунті (власник 2026-12-08, план — email-plan-2026-12-08.md, макети .design-preview/email-2026-12-08):
 *   - реєстрація — код активації (30 хв); акаунт не діє, поки код не введено;
 *   - вхід — код лише з НОВОГО пристрою (10 хв); відомий пристрій (trusted_devices) і відкритий сеанс коду не питають;
 *   - «Забули пароль?» — посилання (30 хв, одноразове) → новий пароль; усі ІНШІ пристрої виходять і стають невідомими;
 *   - нова пошта — спершу код на ТЕПЕРІШНЮ пошту (аудит безпеки 2026-12-09, власник: «просто код на старую почту»), далі код
 *     на НОВУ адресу (по 30 хв); на стару — лист «Пошту змінено» з «Це був не я — повернути пошту» (7 днів).
 * Код — 6 цифр; 5 неправильних — код згорає (надіслати новий). «Надіслати ще раз» — не частіше раз на 60 с і до 5 разів.
 * Листів на адресу — до 5 за годину й 20 за добу, з IP — 30 за годину (server/outbox.js mailBudget).
 * Коди й токени — лише в листі (у журнали не пишемо); у базі — геші. Токени посилань — у #фрагменті адреси (у журнали не потрапляють).
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

import { ApiError, createSession, deviceSecretHash, hashPassword, requireSeasonedDevice, setNewPassword, toAccount, validatePassword } from './auth.js'
import { pool } from './db.js'
import { recordSuccess } from './login-guard.js'
import { activateLetter, appUrl, emailChangedLetter, emailChangeLetter, emailOldLetter, loginLetter, passwordLetter, resetLetter } from './mail-templates.js'
import { devEcho, enqueueMail, mailBudget } from './outbox.js'

const MIN = 60 * 1000
const LIFETIME = { activate: 30 * MIN, login: 10 * MIN, email_old: 30 * MIN, email_change: 30 * MIN, password: 10 * MIN }
const RESET_MS = 30 * MIN
const UNDO_MS = 7 * 24 * 60 * MIN
const RESEND_MS = 60 * 1000
const MAX_SENDS = 5
const MAX_ATTEMPTS = 5
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
// геш коду змішаний із квитком: з копії бази код без квитка (він лише на пристрої) не підібрати
const codeHash = (ticket, code) => createHmac('sha256', ticket).update(String(code)).digest('hex')
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')
const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase()
const clean = (text, max = 100) => String(text ?? '').trim().slice(0, max)
const nameOf = (user) => [user?.profile?.lastName, user?.profile?.firstName].filter(Boolean).join(' ')

const tooManyMails = () => new ApiError(429, 'Забагато листів на цю пошту. Спробуйте через годину.', { code: 'TOO_MANY_MAILS' })
const codeGone = () => new ApiError(410, 'Код більше не діє. Почніть спочатку.', { code: 'CODE_GONE' })
const linkGone = () => new ApiError(410, 'Посилання вже використано або воно застаріло.', { code: 'LINK_EXPIRED' })

function letterFor(purpose, code, user, device, target) {
  if (purpose === 'activate') return activateLetter({ code })
  if (purpose === 'email_old') return emailOldLetter({ code, name: nameOf(user), newEmail: clean(target, 200) })
  if (purpose === 'login') return loginLetter({ code, device: clean(device?.deviceName, 80) })
  if (purpose === 'password') return passwordLetter({ code, name: nameOf(user) })
  return emailChangeLetter({ code, name: nameOf(user) })
}

/**
 * Новий код для дії (activate | login | email_old | email_change | password) → { needCode: true, purpose, ticket, email, resendIn }.
 * target — нова пошта (для email_old: код іде на теперішню, а змінити хочуть на target).
 * Попередній незавершений код тієї ж дії цієї людини перестає діяти. Лист — у черзі (server/outbox.js).
 */
export async function issueCode({ user, purpose, email, device, ip, target = null }) {
  if (await mailBudget(email, ip)) throw tooManyMails()
  await pool.query('DELETE FROM email_codes WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL', [user.id, purpose])
  const ticket = randomBytes(24).toString('base64url')
  const code = newCode()
  await pool.query(
    `INSERT INTO email_codes (ticket_hash, user_id, purpose, code_hash, email, device_hash, expires_at, target)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7), $8)`,
    [sha256(ticket), user.id, purpose, codeHash(ticket, code), email, deviceSecretHash(device), LIFETIME[purpose] / 1000, target]
  )
  const { subject, html, text } = letterFor(purpose, code, user, device, target)
  await enqueueMail({ to: email, kind: purpose, subject, html, text, dropAfterMs: LIFETIME[purpose] })
  return { needCode: true, purpose, ticket, email, resendIn: RESEND_MS / 1000, ...(devEcho() ? { devCode: code } : {}) }
}

/**
 * Перевірити код. Спробу «бронюємо» ДО порівняння (одночасні запити не проскакують повз ліміт 5 спроб), правильний код —
 * одноразовий. → рядок email_codes.
 */
async function takeCode(body, purposes) {
  const ticket = String(body?.ticket ?? '')
  const code = String(body?.code ?? '').replace(/\D/g, '')
  const hash = sha256(ticket)
  const { rows } = await pool.query(
    `UPDATE email_codes SET attempts = attempts + 1
      WHERE ticket_hash = $1 AND used_at IS NULL AND attempts < $2 AND expires_at > now() RETURNING *`,
    [hash, MAX_ATTEMPTS]
  )
  const row = rows[0]
  if (!row) {
    const old = (await pool.query('SELECT * FROM email_codes WHERE ticket_hash = $1', [hash])).rows[0]
    if (!old || old.used_at || !purposes.includes(old.purpose)) throw codeGone()
    if (new Date(old.expires_at) <= new Date()) throw new ApiError(410, 'Код застарів — надішліть новий', { code: 'CODE_EXPIRED', field: 'code' })
    throw new ApiError(429, 'Забагато неправильних спроб — надішліть новий код', { code: 'CODE_BURNED', field: 'code' })
  }
  if (!purposes.includes(row.purpose)) throw codeGone()
  const ok = code.length === 6 && timingSafeEqual(Buffer.from(codeHash(ticket, code), 'hex'), Buffer.from(row.code_hash, 'hex'))
  if (!ok) {
    const left = MAX_ATTEMPTS - row.attempts
    throw new ApiError(400, left > 0 ? `Неправильний код. Залишилось спроб: ${left}` : 'Неправильний код — надішліть новий', {
      code: left > 0 ? 'WRONG_CODE' : 'CODE_BURNED',
      field: 'code',
    })
  }
  const used = await pool.query('UPDATE email_codes SET used_at = now() WHERE ticket_hash = $1 AND used_at IS NULL', [hash])
  if (!used.rowCount) throw codeGone()
  return row
}

/** POST /api/auth/verify { ticket, code, device } (без входу) — активація чи вхід з нового пристрою → { token, sessionId, user }. */
export async function verifyCode(body) {
  const row = await takeCode(body, ['activate', 'login'])
  // квиток — лише з того пристрою, де ввели пароль: код з іншого пристрою не відкриває вхід
  if (row.device_hash && row.device_hash !== deviceSecretHash(body?.device)) throw codeGone()
  const user = (
    await pool.query(
      `UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1 AND email = $2 RETURNING *`,
      [row.user_id, row.email]
    )
  ).rows[0]
  if (!user) throw codeGone()
  recordSuccess(user.email)
  const session = await createSession(pool, user.id, body?.device)
  return { ...session, user: toAccount(user) }
}

/** POST /api/auth/resend { ticket } — той самий квиток, новий код (старий перестає діяти). → { ok, resendIn }. */
export async function resendCode(body, ip) {
  const ticket = String(body?.ticket ?? '')
  const row = (await pool.query('SELECT * FROM email_codes WHERE ticket_hash = $1', [sha256(ticket)])).rows[0]
  if (!row || row.used_at) throw codeGone()
  const wait = RESEND_MS - (Date.now() - new Date(row.sent_at).getTime())
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000)
    throw Object.assign(new ApiError(429, `Надіслати ще раз можна через ${seconds} с`, { code: 'TOO_SOON' }), { retryAfter: seconds })
  }
  if (row.sends >= MAX_SENDS) throw tooManyMails()
  if (await mailBudget(row.email, ip)) throw tooManyMails()
  const user = (await pool.query('SELECT * FROM users WHERE id = $1', [row.user_id])).rows[0]
  if (!user) throw codeGone()
  const code = newCode()
  const updated = await pool.query(
    `UPDATE email_codes SET code_hash = $2, attempts = 0, sends = sends + 1, sent_at = now(), expires_at = now() + make_interval(secs => $3)
      WHERE ticket_hash = $1 AND used_at IS NULL`,
    [row.ticket_hash, codeHash(ticket, code), LIFETIME[row.purpose] / 1000]
  )
  if (!updated.rowCount) throw codeGone()
  const { subject, html, text } = letterFor(row.purpose, code, user, body?.device, row.target)
  await enqueueMail({ to: row.email, kind: row.purpose, subject, html, text, dropAfterMs: LIFETIME[row.purpose] })
  return { ok: true, resendIn: RESEND_MS / 1000, ...(devEcho() ? { devCode: code } : {}) }
}

/* ---------- зміна пароля (власник 2026-12-09: «нажымаес сменить пароль код на почту мы вводим и вписываем новый пароль 2 раза») ---------- */

/** POST /api/auth/password/start { device } (з входу) → код на пошту акаунта. Лише з пристрою, відомого 7 днів. */
export async function startPasswordChange({ user }, body, ip) {
  await requireSeasonedDevice(user, body?.device)
  return issueCode({ user, purpose: 'password', email: user.email, device: body?.device, ip })
}

/**
 * POST /api/auth/password { ticket, code, newPassword, device } (з входу) → { ok, signedOut }. Код — з того ж пристрою;
 * пароль перевіряємо ДО коду (поганий пароль не з’їдає спробу).
 */
export async function changePassword(who, body) {
  await requireSeasonedDevice(who.user, body?.device)
  validatePassword(body?.newPassword, 'newPassword')
  const row = await takeCode(body, ['password'])
  if (row.user_id !== who.user.id || (row.device_hash && row.device_hash !== deviceSecretHash(body?.device))) throw codeGone()
  return setNewPassword(who, body.newPassword, body.device)
}

/* ---------- нова пошта ---------- */

const emailTakenError = () => new ApiError(409, 'Користувач із такою поштою вже зареєстрований', { code: 'EMAIL_TAKEN', field: 'email' })

/**
 * POST /api/auth/email/start { email } (з входу) → код на ТЕПЕРІШНЮ пошту (аудит безпеки 2026-12-09: з одним лише входом —
 * напр. токеном з чужого комп’ютера — пошту не змінити, а з нею й пароль через «Забули пароль?»). Пошта ще не змінюється.
 */
export async function startEmailChange({ user }, body, ip) {
  const email = normalizeEmail(body?.email)
  if (!EMAIL_RE.test(email) || email.length > 200) throw new ApiError(400, 'Перевірте пошту', { code: 'BAD_EMAIL', field: 'email' })
  if (email === user.email) throw new ApiError(400, 'Це вже ваша пошта', { code: 'SAME_EMAIL', field: 'email' })
  if ((await pool.query('SELECT 1 FROM users WHERE email = $1 AND email_verified_at IS NOT NULL', [email])).rowCount) throw emailTakenError()
  return issueCode({ user, purpose: 'email_old', email: user.email, target: email, ip })
}

/**
 * POST /api/auth/email/confirm { ticket, code } (з входу):
 *   код з ТЕПЕРІШНЬОЇ пошти → { needCode, purpose: 'email_change', ticket, email } — далі код на нову;
 *   код з НОВОЇ пошти → { user }. Пошта змінюється лише тепер; нікого не виводить (власник 2026-12-08).
 *   На стару — лист «Пошту змінено» з кнопкою «Це був не я» (7 днів).
 */
export async function confirmEmailChange({ user }, body, ip) {
  const row = await takeCode(body, ['email_old', 'email_change'])
  if (row.user_id !== user.id) throw codeGone()
  if (row.purpose === 'email_old') {
    // код прийшов на пошту, що була в акаунті тоді; її вже змінили — код не діє
    if (row.email !== user.email || !row.target) throw codeGone()
    if ((await pool.query('SELECT 1 FROM users WHERE email = $1 AND email_verified_at IS NOT NULL', [row.target])).rowCount) throw emailTakenError()
    return issueCode({ user, purpose: 'email_change', email: row.target, ip })
  }
  const undo = randomBytes(24).toString('base64url')
  const client = await pool.connect()
  let updated
  try {
    await client.query('BEGIN')
    if ((await client.query('SELECT 1 FROM users WHERE email = $1 AND id <> $2 AND email_verified_at IS NOT NULL', [row.email, user.id])).rowCount) {
      throw new ApiError(409, 'Користувач із такою поштою вже зареєстрований', { code: 'EMAIL_TAKEN', field: 'email' })
    }
    // недороблена реєстрація з цією поштою (без коду) — прибрати: код довів, що пошта ваша
    await client.query('DELETE FROM users WHERE email = $1 AND email_verified_at IS NULL AND id <> $2', [row.email, user.id])
    updated = (
      await client.query('UPDATE users SET email = $2, email_verified_at = now() WHERE id = $1 RETURNING *', [user.id, row.email])
    ).rows[0]
    await client.query(
      `INSERT INTO email_links (token_hash, user_id, purpose, old_email, new_email, expires_at)
       VALUES ($1, $2, 'email_undo', $3, $4, now() + make_interval(secs => $5))`,
      [sha256(undo), user.id, user.email, row.email, UNDO_MS / 1000]
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err?.code === '23505') throw new ApiError(409, 'Користувач із такою поштою вже зареєстрований', { code: 'EMAIL_TAKEN', field: 'email' })
    throw err
  } finally {
    client.release()
  }
  const letter = emailChangedLetter({ name: nameOf(updated), newEmail: row.email, undoUrl: `${appUrl()}/#/email-undo/${undo}` })
  await enqueueMail({ to: user.email, kind: 'email_changed', ...letter })
  return { user: toAccount(updated), ...(devEcho() ? { devToken: undo } : {}) }
}

/**
 * POST /api/auth/email/undo { token } (без входу) — «Це був не я»: повернути стару пошту. Акаунтом, імовірно, заволоділи —
 * усі пристрої виходять і стають невідомими, далі — новий пароль (→ { email, resetToken }: сторінка відкриває /reset).
 */
export async function undoEmailChange(body) {
  const hash = sha256(String(body?.token ?? ''))
  const reset = randomBytes(32).toString('base64url')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const link = (await client.query(`SELECT * FROM email_links WHERE token_hash = $1 AND purpose = 'email_undo' FOR UPDATE`, [hash])).rows[0]
    if (!link || link.used_at || new Date(link.expires_at) <= new Date()) throw linkGone()
    await client.query('DELETE FROM users WHERE email = $1 AND email_verified_at IS NULL AND id <> $2', [link.old_email, link.user_id])
    if ((await client.query('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [link.old_email, link.user_id])).rowCount) {
      throw new ApiError(409, 'Цю пошту вже має інший акаунт EBox.', { code: 'EMAIL_TAKEN' })
    }
    const user = (await client.query('UPDATE users SET email = $2, email_verified_at = now() WHERE id = $1 RETURNING *', [link.user_id, link.old_email])).rows[0]
    if (!user) throw linkGone()
    await client.query(`UPDATE email_links SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [user.id])
    await client.query('DELETE FROM email_codes WHERE user_id = $1 AND used_at IS NULL', [user.id])
    await client.query('DELETE FROM sessions WHERE user_id = $1', [user.id])
    await client.query('DELETE FROM trusted_devices WHERE user_id = $1', [user.id])
    await client.query(
      `INSERT INTO email_links (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, 'reset', now() + make_interval(secs => $3))`,
      [sha256(reset), user.id, RESET_MS / 1000]
    )
    await client.query('COMMIT')
    return { email: user.email, resetToken: reset }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err?.code === '23505') throw new ApiError(409, 'Цю пошту вже має інший акаунт EBox.', { code: 'EMAIL_TAKEN' })
    throw err
  } finally {
    client.release()
  }
}

/* ---------- забули пароль ---------- */

/**
 * POST /api/auth/forgot { email } (без входу) → завжди { ok, resendIn }: з відповіді не видно, чи є такий акаунт.
 * Є — посилання на 30 хв (попереднє перестає діяти); раз на 60 с, ліміти листів — мовчки.
 */
export async function forgotPassword(body, ip) {
  const email = normalizeEmail(body?.email)
  if (!EMAIL_RE.test(email)) throw new ApiError(400, 'Перевірте пошту', { code: 'BAD_EMAIL', field: 'email' })
  const answer = { ok: true, resendIn: RESEND_MS / 1000 }
  const user = (await pool.query('SELECT * FROM users WHERE email = $1', [email])).rows[0]
  if (!user) return answer
  const recent = await pool.query(
    `SELECT 1 FROM email_links WHERE user_id = $1 AND purpose = 'reset' AND created_at > now() - make_interval(secs => $2)`,
    [user.id, RESEND_MS / 1000]
  )
  if (recent.rowCount || (await mailBudget(email, ip))) return answer
  const token = randomBytes(32).toString('base64url')
  await pool.query(`DELETE FROM email_links WHERE user_id = $1 AND purpose = 'reset' AND used_at IS NULL`, [user.id])
  await pool.query(
    `INSERT INTO email_links (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, 'reset', now() + make_interval(secs => $3))`,
    [sha256(token), user.id, RESET_MS / 1000]
  )
  const letter = resetLetter({ email, url: `${appUrl()}/#/reset/${token}` })
  await enqueueMail({ to: email, kind: 'reset', ...letter, dropAfterMs: RESET_MS })
  return { ...answer, ...(devEcho() ? { devToken: token } : {}) }
}

async function resetLink(db, token, lock = false) {
  const row = (
    await db.query(`SELECT * FROM email_links WHERE token_hash = $1 AND purpose = 'reset'${lock ? ' FOR UPDATE' : ''}`, [sha256(String(token ?? ''))])
  ).rows[0]
  if (!row || row.used_at || new Date(row.expires_at) <= new Date()) throw linkGone()
  return row
}

/** POST /api/auth/reset/check { token } → { email } — чий пароль задаємо (сторінка «Новий пароль»). */
export async function resetInfo(body) {
  const link = await resetLink(pool, body?.token)
  const user = (await pool.query('SELECT email FROM users WHERE id = $1', [link.user_id])).rows[0]
  if (!user) throw linkGone()
  return { email: user.email }
}

/**
 * POST /api/auth/reset { token, password, device } → { token, sessionId, user }: новий пароль і вхід на цьому пристрої.
 * Усі інші пристрої виходять і стають невідомими (власник 2026-12-08: «Да, автоматически»). Посилання доводить пошту.
 */
export async function resetPassword(body) {
  validatePassword(body?.password)
  // спершу посилання (мить), потім пароль (scrypt — навмисно повільний): вигадані посилання не займають чергу scrypt, у якій
  // чекає й вхід усіх людей (аудит безпеки 2026-12-09)
  await resetLink(pool, body?.token)
  const passwordHash = await hashPassword(body.password)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const link = await resetLink(client, body?.token, true)
    const user = (
      await client.query('UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1 RETURNING *', [
        link.user_id,
        passwordHash,
      ])
    ).rows[0]
    if (!user) throw linkGone()
    await client.query(`UPDATE email_links SET used_at = now() WHERE user_id = $1 AND purpose = 'reset' AND used_at IS NULL`, [user.id])
    await client.query('DELETE FROM email_codes WHERE user_id = $1 AND used_at IS NULL', [user.id])
    await client.query('DELETE FROM sessions WHERE user_id = $1', [user.id])
    await client.query('DELETE FROM trusted_devices WHERE user_id = $1', [user.id])
    const session = await createSession(client, user.id, body?.device)
    await client.query('COMMIT')
    recordSuccess(user.email)
    return { ...session, user: toAccount(user) }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
