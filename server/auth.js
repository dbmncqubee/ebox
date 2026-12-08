/**
 * Акаунти й входи. Пароль — scrypt із сіллю (crypto Node, без сторонніх пакетів); токен входу —
 * випадкові 32 байти, у базі лише його sha256. Пристрій надсилає «Authorization: Bearer <токен>» — ЛИШЕ в заголовку
 * (у адресі токен не приймаємо: адреси осідають у журналах і історії; «живому» каналу — одноразовий квиток).
 * Підбір пароля обмежено (server/login-guard.js).
 */
import { PRIVACY_VERSION, TERMS_VERSION } from '../src/lib/legal-version.js'
import { randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'

import { pool } from './db.js'
import { assertAllowed, assertCanRegister, holdAttempt, recordFailure, recordSuccess } from './login-guard.js'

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

/**
 * Перевірки пароля (scrypt: ~16 МБ і потік із пулу Node кожна) — не більше 4 одночасно, у черзі — до 200, решта — 429
 * (аудит 2026-12-06: сотні одночасних входів займали пул, яким сервер віддає й файли сайту, — сайт гальмував у всіх).
 */
const SCRYPT_AT_ONCE = 4
const SCRYPT_QUEUE = 200
let scryptBusy = 0
const scryptWaiting = []
async function scryptSlot(fn) {
  if (scryptBusy >= SCRYPT_AT_ONCE) {
    if (scryptWaiting.length >= SCRYPT_QUEUE) throw new ApiError(429, 'Сервер зайнятий. Спробуйте за хвилину.', { code: 'TOO_MANY_ATTEMPTS' })
    await new Promise((resolve) => scryptWaiting.push(resolve))
  }
  scryptBusy++
  try {
    return await fn()
  } finally {
    scryptBusy--
    scryptWaiting.shift()?.()
  }
}

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await scryptSlot(() => scrypt(String(password), salt, 64))
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`
}

async function checkPassword(password, stored) {
  const [kind, saltB64, hashB64] = String(stored).split('$')
  if (kind !== 'scrypt') return false
  const expected = Buffer.from(hashB64, 'base64')
  const actual = await scryptSlot(() => scrypt(String(password), Buffer.from(saltB64, 'base64'), expected.length))
  return timingSafeEqual(actual, expected)
}

// пошти немає — пароль перевіряємо проти «порожнього» геша: відповідь так само довга, за часом не видно, чи є така пошта
const DUMMY_HASH = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`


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
    // акаунт працівника — мережа, у якій він працює (власник створив його за посиланням, server/members.js); null — власник бізнесу
    staffOf: row.staff_of ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  }
}
/** Публічні дані для інших (учасники мережі): без пошти. */
export function toPublic(row) {
  const { email: _email, ...rest } = toAccount(row)
  return rest
}

export function validatePassword(password, field = 'password') {
  if (String(password ?? '').length < 8) throw new ApiError(400, 'Пароль — щонайменше 8 символів', { code: 'WEAK_PASSWORD', field })
  // верхня межа (аудит 2026-12-08): дуже довгий пароль — лише навантаження на сервер під час перевірки
  if (String(password ?? '').length > 256) throw new ApiError(400, 'Пароль — не довше 256 символів', { code: 'LONG_PASSWORD', field })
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
    // id — завжди новий (аудит 2026-12-06): свій id із пристрою (legacyId) дозволяв зайняти id видаленого працівника й успадкувати
    // його сліди в журналі й чеках; дані з часів до сервера стерто (2026-12-04)
    const id = randomUUID()
    // акцепт оферти й згода з політикою — реєстрацією (договір, розд. «Укладення договору»): яку редакцію прийнято і коли
    const legal = { terms: TERMS_VERSION, privacy: PRIVACY_VERSION, at: new Date().toISOString(), accepted: body.acceptTerms === true }
    const profile = { lastName, firstName, middleName: clean(body.middleName), avatarUrl: '', legal }
    const { rows } = await client.query(
      'INSERT INTO users (id, email, password_hash, profile) VALUES ($1, $2, $3, $4) RETURNING *',
      [id, email, await hashPassword(body.password), JSON.stringify(profile)]
    )
    const session = await createSession(client, id, body.device)
    await client.query('COMMIT')
    return { ...session, user: toAccount(rows[0]) }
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
  // спробу рахуємо ДО перевірки пароля: одночасні запити не проскакують повз лічильник (аудит 2026-12-06)
  const release = holdAttempt(email)
  let user
  try {
    user = (await pool.query('SELECT * FROM users WHERE email = $1', [email])).rows[0]
    const ok = await checkPassword(body.password, user?.password_hash ?? DUMMY_HASH)
    if (!user || !ok) {
      recordFailure(email, ip)
      throw new ApiError(401, 'Неправильна пошта або пароль', { code: 'INVALID_CREDENTIALS' })
    }
    recordSuccess(email)
  } finally {
    release()
  }
  const session = await createSession(pool, user.id, body.device)
  return { ...session, user: toAccount(user) }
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
  return { user, sessionId }
}

export async function logout({ sessionId }) {
  await pool.query('DELETE FROM sessions WHERE id = $1', [sessionId])
}

/** Пароль людини (дії з її ключем КЕП, зміна пошти й пароля) — з лічильником спроб на акаунт. */
export async function confirmPassword(user, password, field = 'password') {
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
    await confirmPassword(user, body.password)
    if ((await pool.query('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [email, user.id])).rowCount) {
      throw new ApiError(409, 'Користувач із такою поштою вже зареєстрований', { code: 'EMAIL_TAKEN', field: 'email' })
    }
  }
  const { rows } = await pool.query('UPDATE users SET profile = $2, email = $3 WHERE id = $1 RETURNING *', [user.id, JSON.stringify(profile), email])
  return { user: toAccount(rows[0]) }
}

export async function changePassword({ user }, body) {
  await confirmPassword(user, body.currentPassword, 'currentPassword')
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
  await confirmPassword(user, body.password)
  if (body.all) {
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [user.id, sessionId])
  } else {
    if (body.sessionId === sessionId) throw new ApiError(400, 'Щоб вийти з цього пристрою, скористайтеся «Вийти з профілю»', { code: 'CURRENT_SESSION' })
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND id = $2', [user.id, body.sessionId])
  }
  return { ok: true }
}

