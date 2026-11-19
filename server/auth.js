/**
 * Акаунти й входи. Пароль — scrypt із сіллю (crypto Node, без сторонніх пакетів); токен входу —
 * випадкові 32 байти, у базі лише його sha256. Пристрій надсилає «Authorization: Bearer <токен>» — ЛИШЕ в заголовку
 * (у адресі токен не приймаємо: адреси осідають у журналах і історії; «живому» каналу — одноразовий квиток).
 * Підбір пароля обмежено (server/login-guard.js).
 */
import { randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'

import { pool } from './db.js'
import { accountOf, staffReadOnly } from './staff.js'
import { assertAllowed, assertCanRegister, recordFailure, recordSuccess } from './login-guard.js'

const scrypt = promisify(scryptCb)

export class ApiError extends Error {
  constructor(status, message, { code = 'ERROR', field } = {}) {
    super(message)
    this.status = status
    this.code = code
    this.field = field
  }
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase()
const clean = (text, max = 100) => String(text ?? '').trim().slice(0, max)

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await scrypt(String(password), salt, 64)
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`
}

async function checkPassword(password, stored) {
  const [kind, saltB64, hashB64] = String(stored).split('$')
  if (kind !== 'scrypt') return false
  const expected = Buffer.from(hashB64, 'base64')
  const actual = await scrypt(String(password), Buffer.from(saltB64, 'base64'), expected.length)
  return timingSafeEqual(actual, expected)
}

const UUID_RE = /^[0-9a-f-]{8,64}$/i

/** Користувач для пристрою: профіль без пароля (і з поштою — лише для себе). */
export function toAccount(row) {
  const p = row.profile ?? {}
  return {
    id: row.id,
    email: row.email,
    lastName: p.lastName ?? '',
    firstName: p.firstName ?? '',
    middleName: p.middleName ?? '',
    avatarUrl: p.avatarUrl ?? '',
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  }
}
/** Публічні дані для інших (учасники мережі): без пошти. */
export function toPublic(row) {
  const { email: _email, ...rest } = toAccount(row)
  return rest
}

function validatePassword(password, field = 'password') {
  if (String(password ?? '').length < 8) throw new ApiError(400, 'Пароль — щонайменше 8 символів', { code: 'WEAK_PASSWORD', field })
}

export async function createSession(client, userId, device) {
  const token = randomBytes(32).toString('base64url')
  const id = randomUUID()
  await client.query('INSERT INTO sessions (id, user_id, token_hash, device) VALUES ($1, $2, $3, $4)', [
    id,
    userId,
    sha256(token),
    JSON.stringify({ deviceId: clean(device?.deviceId, 64), deviceName: clean(device?.deviceName, 80), deviceType: clean(device?.deviceType, 20) }),
  ])
  return { token, sessionId: id }
}

/**
 * Реєстрація. legacyId / legacyCode — id і ID-код з пристрою (дані, створені до сервера, лишаються
 * дійсними без переписування): беремо, якщо вільні й правильного вигляду.
 */
export async function register(body, ip) {
  const email = normalizeEmail(body.email)
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, 'Перевірте пошту', { code: 'BAD_EMAIL', field: 'email' })
  const lastName = clean(body.lastName)
  const firstName = clean(body.firstName)
  if (!lastName) throw new ApiError(400, 'Введіть прізвище', { field: 'lastName' })
  if (!firstName) throw new ApiError(400, 'Введіть ім’я', { field: 'firstName' })
  validatePassword(body.password)
  assertCanRegister(ip)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if ((await client.query('SELECT 1 FROM users WHERE email = $1', [email])).rowCount) {
      throw new ApiError(409, 'Користувач із такою поштою вже зареєстрований', { code: 'EMAIL_TAKEN', field: 'email' })
    }
    let id = UUID_RE.test(body.legacyId ?? '') ? body.legacyId : randomUUID()
    if ((await client.query('SELECT 1 FROM users WHERE id = $1', [id])).rowCount) id = randomUUID()
    const profile = { lastName, firstName, middleName: clean(body.middleName), avatarUrl: '' }
    const { rows } = await client.query(
      'INSERT INTO users (id, email, password_hash, profile) VALUES ($1, $2, $3, $4) RETURNING *',
      [id, email, await hashPassword(body.password), JSON.stringify(profile)]
    )
    const session = await createSession(client, id, body.device)
    await client.query('COMMIT')
    return { ...session, user: await accountOf(rows[0]) }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function login(body, ip) {
  const email = normalizeEmail(body.email)
  // на паузі після кількох помилок — пароль навіть не перевіряємо
  assertAllowed(email, ip)
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email])
  const user = rows[0]
  if (!user || !(await checkPassword(body.password, user.password_hash))) {
    recordFailure(email, ip)
    throw new ApiError(401, 'Неправильна пошта або пароль', { code: 'INVALID_CREDENTIALS' })
  }
  recordSuccess(email)
  // працівник: звільнено — входу немає; призупинено чи поза робочим часом — вхід є, але лише перегляд (server/api.js)
  if (user.kind === 'staff' && user.status !== 'active' && user.status !== 'paused') throw new ApiError(403, 'Доступ закрито власником бізнесу', { code: 'STAFF_BLOCKED' })
  const session = await createSession(pool, user.id, body.device)
  return { ...session, user: await accountOf(user) }
}

/* ---------- квиток для «живого» каналу (EventSource не вміє заголовків) ---------- */

const TICKET_MS = 60 * 1000
const tickets = new Map() // квиток → { hash: sha256 токена, until }

/** POST /api/sync/events-ticket (з токеном у заголовку) → одноразовий квиток на хвилину. */
export function issueEventsTicket(req) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token) throw new ApiError(401, 'Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  const now = Date.now()
  for (const [key, value] of tickets) if (value.until <= now) tickets.delete(key)
  const ticket = randomBytes(24).toString('base64url')
  tickets.set(ticket, { hash: sha256(token), until: now + TICKET_MS })
  return { ticket }
}

/** Хто робить запит → { user, sessionId } або помилка 401. Токен — лише в заголовку; квиток — лише для «живого» каналу. */
export async function authenticate(req) {
  const header = req.headers.authorization ?? ''
  let tokenHash = header.startsWith('Bearer ') ? sha256(header.slice(7)) : null
  if (!tokenHash) {
    const url = new URL(req.url, 'http://x')
    const ticket = url.pathname === '/api/sync/events' ? url.searchParams.get('ticket') : null
    const entry = ticket ? tickets.get(ticket) : null
    if (entry) tickets.delete(ticket) // одноразовий
    if (entry && entry.until > Date.now()) tokenHash = entry.hash
  }
  if (!tokenHash) throw new ApiError(401, 'Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  // сеанс і людина — одним запитом; «остання активність» пишемо не частіше ніж раз на хвилину (менше записів у базу)
  const { rows } = await pool.query(
    `WITH s AS (SELECT id, user_id, last_active_at FROM sessions WHERE token_hash = $1),
          touch AS (UPDATE sessions SET last_active_at = now()
                    WHERE id = (SELECT id FROM s) AND (SELECT last_active_at FROM s) < now() - interval '1 minute')
     SELECT s.id AS session_id, u.* FROM s LEFT JOIN users u ON u.id = s.user_id`,
    [tokenHash]
  )
  if (!rows[0]) throw new ApiError(401, 'Сеанс завершено — увійдіть знову', { code: 'SESSION_ENDED' })
  const { session_id: sessionId, ...user } = rows[0]
  if (!user.id) throw new ApiError(401, 'Акаунт не знайдено', { code: 'UNAUTHORIZED' })
  // призупинено / неробочий час — readOnly (помилка з текстом): лише читання (server/api.js)
  const readOnly = await staffReadOnly(user)
  return { user, sessionId, readOnly }
}

export async function logout({ sessionId }) {
  await pool.query('DELETE FROM sessions WHERE id = $1', [sessionId])
}

async function assertPassword(user, password, field = 'password') {
  // з відкритого сеансу теж не можна підбирати пароль (зміна пошти / пароля) — лічильник за акаунтом
  const key = `user:${user.id}`
  assertAllowed(key, null)
  if (!(await checkPassword(password ?? '', user.password_hash))) {
    recordFailure(key, null)
    throw new ApiError(400, 'Неправильний пароль', { code: 'WRONG_PASSWORD', field })
  }
  recordSuccess(key)
}

export async function updateProfile({ user }, body) {
  const profile = { ...(user.profile ?? {}) }
  if (body.lastName !== undefined) profile.lastName = clean(body.lastName)
  if (body.firstName !== undefined) profile.firstName = clean(body.firstName)
  if (body.middleName !== undefined) profile.middleName = clean(body.middleName)
  if (body.avatarUrl !== undefined) {
    const avatar = String(body.avatarUrl ?? '')
    if (avatar && !/^data:image\/(png|jpeg|webp|gif);base64,/.test(avatar)) throw new ApiError(400, 'Фото — PNG, JPG, WebP або GIF')
    profile.avatarUrl = avatar.slice(0, 7_000_000)
  }
  let email = user.email
  if (body.email !== undefined && normalizeEmail(body.email) !== user.email) {
    email = normalizeEmail(body.email)
    if (!body.password) throw new ApiError(400, 'Щоб змінити пошту, введіть пароль', { code: 'PASSWORD_REQUIRED', field: 'password' })
    await assertPassword(user, body.password)
    if ((await pool.query('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [email, user.id])).rowCount) {
      throw new ApiError(409, 'Користувач із такою поштою вже зареєстрований', { code: 'EMAIL_TAKEN', field: 'email' })
    }
  }
  const { rows } = await pool.query('UPDATE users SET profile = $2, email = $3 WHERE id = $1 RETURNING *', [user.id, JSON.stringify(profile), email])
  return { user: toAccount(rows[0]) }
}

export async function changePassword({ user }, body) {
  await assertPassword(user, body.currentPassword, 'currentPassword')
  validatePassword(body.newPassword, 'newPassword')
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(body.newPassword)])
  return { ok: true }
}

export async function listSessions({ user, sessionId }) {
  const { rows } = await pool.query('SELECT * FROM sessions WHERE user_id = $1 ORDER BY last_active_at DESC', [user.id])
  return {
    sessions: rows.map((s) => ({
      id: s.id,
      deviceName: s.device?.deviceName || 'Пристрій',
      deviceType: s.device?.deviceType || 'desktop',
      createdAt: s.created_at,
      lastActiveAt: s.last_active_at,
      isCurrent: s.id === sessionId,
    })),
  }
}

export async function revokeSession({ user, sessionId }, body) {
  await assertPassword(user, body.password)
  if (body.all) {
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [user.id, sessionId])
  } else {
    if (body.sessionId === sessionId) throw new ApiError(400, 'Щоб вийти з цього пристрою, скористайтеся «Вийти з профілю»', { code: 'CURRENT_SESSION' })
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND id = $2', [user.id, body.sessionId])
  }
  return { ok: true }
}

