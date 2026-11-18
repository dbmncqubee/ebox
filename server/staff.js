/**
 * Працівники власника (не реєструються самі): власник додає людину в «Команді» → одноразове посилання (72 год) →
 * працівник сам задає пароль і входить. Працівник НЕ може мати своїх мереж (sync.js: нову мережу створює лише власник
 * бізнесу). «Призупинити» — входу немає, у команді лишається; «Звільнити» — входу немає, з мереж прибрано, а ім’я в
 * чеках і звітах лишається (документи не змінюємо). Робочий час працівника (загальний network.staffHours або
 * свій network.staffAccess[id].hours) — поза ним (± 30 хв) працівник не працює, навіть з відкритою зміною; власник може «Дозволити зараз» (network.staffAccess[id].allowUntil).
 *
 * У базі посилання — лише sha256 токена (users.invite_hash), сам токен бачить тільки власник один раз.
 */
import { randomBytes, randomUUID, createHash } from 'node:crypto'

import { ApiError, createSession, hashPassword, toAccount, toPublic } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { writeServerRecords } from './sync.js'
import { clockIn, isOpenAt, nextOpening } from '../src/lib/work-hours.js'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const clean = (text, max = 100) => String(text ?? '').trim().slice(0, max)
const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase()
const LINK_HOURS = 72
const TZ = 'Europe/Kyiv'

/** «ФОП Власник О. І.» — підпис роботодавця для перемикача профілів. */
export function employerLabel(row) {
  const p = row?.profile ?? {}
  const initials = [p.firstName, p.middleName].filter(Boolean).map((x) => `${x.trim()[0]}.`).join(' ')
  return `ФОП ${[p.lastName, initials].filter(Boolean).join(' ')}`.trim()
}

/** Акаунт для пристрою: + вид (owner / staff) і для працівника — на кого працює. */
export async function accountOf(row) {
  const account = { ...toAccount(row), kind: row.kind === 'staff' ? 'staff' : 'owner' }
  if (account.kind === 'staff' && row.employer_id) {
    const employer = (await pool.query('SELECT * FROM users WHERE id = $1', [row.employer_id])).rows[0]
    if (employer) account.employer = { id: employer.id, label: employerLabel(employer) }
  }
  return account
}


/** Мережа власника, у якій він додає / керує працівниками. */
async function ownNetwork(user, networkId) {
  const network = await loadNetwork(networkId)
  if (network.ownerId !== user.id) throw new ApiError(403, 'Працівників додає лише власник мережі', { code: 'FORBIDDEN' })
  return network
}

/** Працівник цього власника. */
async function ownStaff(user, staffId) {
  const row = (await pool.query("SELECT * FROM users WHERE id = $1 AND kind = 'staff' AND employer_id = $2", [String(staffId ?? ''), user.id])).rows[0]
  if (!row) throw new ApiError(404, 'Працівника не знайдено', { code: 'NOT_FOUND' })
  return row
}

async function newLink(userId) {
  const token = randomBytes(24).toString('base64url')
  const expires = new Date(Date.now() + LINK_HOURS * 3600 * 1000)
  await pool.query('UPDATE users SET invite_hash = $2, invite_expires = $3 WHERE id = $1', [userId, sha256(token), expires])
  return { token, expiresAt: expires.toISOString() }
}

/**
 * POST /api/staff/create { networkId, lastName, firstName, middleName, email } → { staff, link: { token, expiresAt } }.
 * Та сама пошта звільненого працівника цього власника — повертаємо його (нове посилання).
 */
export async function createStaff({ user }, body) {
  if (user.kind === 'staff') throw new ApiError(403, 'Працівник не може додавати працівників', { code: 'FORBIDDEN' })
  const network = await ownNetwork(user, body?.networkId)
  const email = normalizeEmail(body?.email)
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, 'Перевірте пошту', { code: 'BAD_EMAIL', field: 'email' })
  const lastName = clean(body?.lastName)
  const firstName = clean(body?.firstName)
  if (!lastName) throw new ApiError(400, 'Введіть прізвище', { field: 'lastName' })
  if (!firstName) throw new ApiError(400, 'Введіть ім’я', { field: 'firstName' })
  const profile = { lastName, firstName, middleName: clean(body?.middleName), avatarUrl: '' }

  let row = (await pool.query('SELECT * FROM users WHERE email = $1', [email])).rows[0]
  if (row && !(row.kind === 'staff' && row.employer_id === user.id)) {
    throw new ApiError(409, 'Ця пошта вже зайнята. Для роботи у вас потрібна окрема пошта.', { code: 'EMAIL_TAKEN', field: 'email' })
  }
  if (row) {
    const { rows } = await pool.query("UPDATE users SET profile = profile || $2::jsonb, status = 'active' WHERE id = $1 RETURNING *", [row.id, JSON.stringify(profile)])
    row = rows[0]
  } else {
    // пароля ще немає: випадковий (ніхто не знає), працівник задає свій за посиланням
    const { rows } = await pool.query(
      `INSERT INTO users (id, email, password_hash, profile, kind, employer_id, status)
       VALUES ($1, $2, $3, $4, 'staff', $5, 'active') RETURNING *`,
      [randomUUID(), email, await hashPassword(randomBytes(24).toString('hex')), JSON.stringify(profile), user.id]
    )
    row = rows[0]
  }
  // у мережу — учасником (правила власник ставить у вікні «Учасник»)
  if (!(network.memberIds ?? []).includes(row.id)) {
    await writeServerRecords([{ collection: 'networks', id: network.id, data: { ...network, memberIds: [...(network.memberIds ?? []), row.id] } }], user.id)
  }
  return { staff: staffInfo(row), link: await newLink(row.id) }
}

const staffInfo = (row) => ({
  ...toPublic(row),
  email: row.email,
  status: row.status ?? 'active',
  // увійшов: задав пароль за посиланням (тоді посилання вже не потрібне)
  joined: !row.invite_hash && row.status !== 'fired',
  linkPending: Boolean(row.invite_hash) && new Date(row.invite_expires) > new Date(),
  linkExpiresAt: row.invite_expires instanceof Date ? row.invite_expires.toISOString() : row.invite_expires ?? null,
})

/** GET /api/staff → працівники цього власника (усі статуси). */
export async function listStaff({ user }) {
  const { rows } = await pool.query("SELECT * FROM users WHERE kind = 'staff' AND employer_id = $1 ORDER BY created_at", [user.id])
  return { staff: rows.map(staffInfo) }
}

/** POST /api/staff/link { staffId } → нове одноразове посилання (забув пароль, посилання минуло). */
export async function renewLink({ user }, body) {
  const row = await ownStaff(user, body?.staffId)
  if (row.status === 'fired') throw new ApiError(409, 'Працівника звільнено', { code: 'FIRED' })
  if (!row.invite_hash) throw new ApiError(409, 'Працівник уже увійшов — посилання більше не потрібне', { code: 'ALREADY_JOINED' })
  return { link: await newLink(row.id) }
}

/**
 * POST /api/staff/status { staffId, status: 'active' | 'paused' | 'fired' }.
 * paused — профіль лишається на пристроях, але не відкривається («Вашу роботу призупинено…», 403 STAFF_PAUSED), «Відновити» —
 * знову працює без нового входу; fired — вихід з усіх пристроїв (профіль прибирається) і прибрано з усіх мереж власника.
 */
export async function setStaffStatus({ user }, body) {
  const row = await ownStaff(user, body?.staffId)
  const status = ['active', 'paused', 'fired'].includes(body?.status) ? body.status : null
  if (!status) throw new ApiError(400, 'Невідомий стан', { code: 'BAD_STATUS' })
  if (status === 'active' && row.status === 'fired') throw new ApiError(409, 'Звільненого додають знову через «Додати працівника»', { code: 'FIRED' })
  await pool.query('UPDATE users SET status = $2, invite_hash = CASE WHEN $2 = $3 THEN NULL ELSE invite_hash END WHERE id = $1', [row.id, status, 'fired'])
  if (status === 'fired') await pool.query('DELETE FROM sessions WHERE user_id = $1', [row.id])
  cache.delete(row.id)
  if (status === 'fired') {
    const { rows } = await pool.query(
      "SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND data->>'ownerId' = $1 AND (data->'memberIds') ? $2",
      [user.id, row.id]
    )
    const updates = rows.map(({ id, data }) => {
      const { [row.id]: _p, ...memberPermissions } = data.memberPermissions ?? {}
      const { [row.id]: _a, ...staffAccess } = data.staffAccess ?? {}
      return { collection: 'networks', id, data: { ...data, memberIds: (data.memberIds ?? []).filter((m) => m !== row.id), memberPermissions, staffAccess } }
    })
    if (updates.length) await writeServerRecords(updates, user.id)
  }
  const fresh = (await pool.query('SELECT * FROM users WHERE id = $1', [row.id])).rows[0]
  return { staff: staffInfo(fresh) }
}

async function byToken(token) {
  const hash = sha256(String(token ?? ''))
  const row = (await pool.query("SELECT * FROM users WHERE invite_hash = $1 AND kind = 'staff'", [hash])).rows[0]
  if (!row || new Date(row.invite_expires) <= new Date() || row.status === 'fired') {
    throw new ApiError(410, 'Посилання вже використано або воно застаріло. Попросіть власника створити нове.', { code: 'LINK_EXPIRED' })
  }
  return row
}

/** GET /api/staff/invite?token= → хто й куди запрошує (без входу). */
export async function inviteInfo(token) {
  const row = await byToken(token)
  const employer = (await pool.query('SELECT * FROM users WHERE id = $1', [row.employer_id])).rows[0]
  const { rows } = await pool.query(
    "SELECT data->>'name' AS name FROM records WHERE collection = 'networks' AND NOT deleted AND (data->'memberIds') ? $1",
    [row.id]
  )
  return { name: toPublic(row), email: row.email, employer: employerLabel(employer), networks: rows.map((r) => r.name) }
}

/** POST /api/staff/accept { token, password, device } → вхід (як login). */
export async function acceptInvite(body) {
  const row = await byToken(body?.token)
  if (String(body?.password ?? '').length < 8) throw new ApiError(400, 'Пароль — щонайменше 8 символів', { code: 'WEAK_PASSWORD', field: 'password' })
  const { rows } = await pool.query(
    "UPDATE users SET password_hash = $2, invite_hash = NULL, invite_expires = NULL, status = 'active' WHERE id = $1 RETURNING *",
    [row.id, await hashPassword(body.password)]
  )
  const session = await createSession(pool, row.id, body?.device)
  return { ...session, user: await accountOf(rows[0]) }
}

/* ---------- робочий час ---------- */


/**
 * Графік працівника в мережі (src/lib/networks.js memberHoursOf): свій { days } → 'any' (без обмежень) → загальний
 * network.staffHours → немає — без обмежень (null).
 */
function scheduleOf(network, userId) {
  const own = network.staffAccess?.[userId]?.hours
  if (own === 'any') return null
  if (own?.days) return own
  return network.staffHours?.days ? network.staffHours : null
}

/** Чи можна працювати в цій мережі зараз: «Дозволити сьогодні» або за графіком (src/lib/work-hours.js, ± 30 хв). */
function hoursAllow(network, userId, now = clockIn(TZ)) {
  const allowUntil = network.staffAccess?.[userId]?.allowUntil
  if (allowUntil && new Date(allowUntil) > new Date()) return true
  return isOpenAt(scheduleOf(network, userId), now.weekday, now.minutes)
}

const cache = new Map() // userId → { at, result }

/**
 * Перевірка працівника на кожен запит: звільнено — вхід закрито (кидає помилку). Призупинено чи поза його графіком
 * (± 30 хв, навіть з відкритою зміною) — повертає помилку STAFF_PAUSED / OUT_OF_HOURS («Робота — завтра з 09:00»):
 * це ЛИШЕ ПЕРЕГЛЯД (рішення власника 2026-11-17) — читати можна, змінювати ні (server/api.js). null — працює.
 * Результат графіка — на 30 с.
 */
export async function staffReadOnly(user) {
  if (user.kind !== 'staff') return null
  if (user.status === 'paused') return new ApiError(403, 'Вашу роботу призупинено власником бізнесу', { code: 'STAFF_PAUSED' })
  if (user.status && user.status !== 'active') throw new ApiError(401, 'Доступ закрито власником', { code: 'SESSION_ENDED' })
  const hit = cache.get(user.id)
  if (hit && Date.now() - hit.at < 30000) return hit.error
  const { rows } = await pool.query(
    "SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND (data->'memberIds') ? $1",
    [user.id]
  )
  let error = null
  // поза графіком — не працює й з відкритою зміною (рішення власника 2026-11-16: скінчився робочий час — вихід;
  // зміну закриє автозакриття або власник)
  if (rows.length && !rows.some(({ data }) => hoursAllow(data, user.id))) {
    const clock = clockIn(TZ)
    const next = nextOpening(rows.map((r) => scheduleOf(r.data, user.id)).filter(Boolean), clock.weekday, clock.minutes)
    error = new ApiError(403, next ? `Зараз неробочий час. Робота — ${next}.` : 'Зараз неробочий час.', { code: 'OUT_OF_HOURS' })
  }
  cache.set(user.id, { at: Date.now(), error })
  return error
}

/* ---------- запит «дозвольте працювати» ---------- */

/*
 * Працівник у режимі «лише перегляд» (неробочий час або призупинено) натискає «Надіслати запит» → власник бачить
 * сповіщення «… просить дозволу працювати» з «Дозволити» / «Відхилити». Дозволив: неробочий час — «Дозволити сьогодні»
 * (до кінця дня за Києвом) в усіх його мережах, де є працівник; призупинено — «Відновити». Один запит на працівника
 * (останній): pending → approved / declined. Працівник бачить відповідь на плашці (опитує GET /api/staff/request).
 */
const requestOf = (row) =>
  row ? { kind: row.kind, status: row.status, createdAt: new Date(row.created_at).toISOString(), answeredAt: row.answered_at ? new Date(row.answered_at).toISOString() : null } : null

/** POST /api/staff/request → { request } (працівник; можна й у режимі «лише перегляд»). */
export async function sendAccessRequest({ user }) {
  if (user.kind !== 'staff' || !user.employer_id) throw new ApiError(403, 'Запит надсилає лише працівник', { code: 'FORBIDDEN' })
  cache.delete(user.id)
  const reason = await staffReadOnly(user)
  if (!reason) throw new ApiError(409, 'Ви вже можете працювати', { code: 'ALREADY_ALLOWED' })
  const kind = reason.code === 'STAFF_PAUSED' ? 'paused' : 'hours'
  const { rows } = await pool.query(
    `INSERT INTO staff_requests (staff_id, owner_id, kind, status, created_at, answered_at) VALUES ($1, $2, $3, 'pending', now(), NULL)
     ON CONFLICT (staff_id) DO UPDATE SET owner_id = EXCLUDED.owner_id, kind = EXCLUDED.kind, status = 'pending', created_at = now(), answered_at = NULL
     RETURNING *`,
    [user.id, user.employer_id, kind]
  )
  return { request: requestOf(rows[0]) }
}

/** GET /api/staff/request → { request | null } — останній запит цього працівника. */
export async function myAccessRequest({ user }) {
  const row = (await pool.query('SELECT * FROM staff_requests WHERE staff_id = $1', [user.id])).rows[0]
  return { request: requestOf(row) }
}

/** GET /api/staff/requests → { requests: [{ staffId, name, kind, createdAt }] } — запити, що чекають власника. */
export async function listAccessRequests({ user }) {
  const { rows } = await pool.query(
    `SELECT r.*, u.profile FROM staff_requests r JOIN users u ON u.id = r.staff_id
     WHERE r.owner_id = $1 AND r.status = 'pending' AND u.status <> 'fired' ORDER BY r.created_at DESC`,
    [user.id]
  )
  const nameOf = (p = {}) => [p.lastName, p.firstName].filter(Boolean).join(' ').trim() || 'Працівник'
  return { requests: rows.map((row) => ({ staffId: row.staff_id, name: nameOf(row.profile ?? {}), ...requestOf(row) })) }
}

/** POST /api/staff/request/answer { staffId, allow } → { request } (власник). */
export async function answerAccessRequest({ user }, body) {
  const staffRow = await ownStaff(user, body?.staffId)
  const row = (await pool.query("SELECT * FROM staff_requests WHERE staff_id = $1 AND owner_id = $2 AND status = 'pending'", [staffRow.id, user.id])).rows[0]
  if (!row) throw new ApiError(404, 'Запит уже розглянуто', { code: 'NOT_FOUND' })
  const allow = body?.allow === true
  if (allow && row.kind === 'paused') {
    if (staffRow.status === 'fired') throw new ApiError(409, 'Працівника звільнено', { code: 'FIRED' })
    await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [staffRow.id])
  }
  if (allow && row.kind === 'hours') {
    // до кінця сьогоднішнього дня за Києвом — як «Дозволити працювати сьогодні» в «Команді»
    const until = new Date(Date.now() + (24 * 60 - clockIn(TZ).minutes) * 60000 - 60000).toISOString()
    const { rows: nets } = await pool.query(
      "SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND data->>'ownerId' = $1 AND (data->'memberIds') ? $2",
      [user.id, staffRow.id]
    )
    const updates = nets.map(({ id, data }) => {
      const access = data.staffAccess ?? {}
      return { collection: 'networks', id, data: { ...data, staffAccess: { ...access, [staffRow.id]: { ...(access[staffRow.id] ?? {}), allowUntil: until } } } }
    })
    if (updates.length) await writeServerRecords(updates, user.id)
  }
  cache.delete(staffRow.id)
  const { rows } = await pool.query("UPDATE staff_requests SET status = $2, answered_at = now() WHERE staff_id = $1 RETURNING *", [staffRow.id, allow ? 'approved' : 'declined'])
  return { request: requestOf(rows[0]) }
}
