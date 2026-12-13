/**
 * Акаунти й входи. Пароль — scrypt із сіллю (crypto Node, без сторонніх пакетів); токен входу —
 * випадкові 32 байти, у базі лише його sha256. Пристрій надсилає «Authorization: Bearer <токен>» — ЛИШЕ в заголовку
 * (у адресі токен не приймаємо: адреси осідають у журналах і історії; «живому» каналу — підписаний квиток на хвилину).
 * Підбір пароля обмежено (server/login-guard.js).
 */
import { PRIVACY_VERSION, TERMS_VERSION } from '../src/lib/legal-version.js'
import { createHmac, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'

import { pool } from './db.js'
import { issueCode } from './email-auth.js'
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

// сила геша (аудит 2026-12-08): N=2^15, r=8, p=3 — рівноцінно рекомендації OWASP (2^17, r=8, p=1), але 32 МБ пам’яті, а не 128.
// Параметри — у самому рядку геша (scrypt$N$r$p$сіль$геш); старі «scrypt$сіль$геш» — 2^14/8/1, після входу переписуються
const COST = { N: 2 ** 15, r: 8, p: 3 }
const MAXMEM = 96 * 1024 * 1024
const AVATAR_MAX_CHARS = 300_000 // data-URL фото профілю (256×256 — це ≈20–40 КБ, з великим запасом)

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await scryptSlot(() => scrypt(String(password), salt, 64, { ...COST, maxmem: MAXMEM }))
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${hash.toString('base64')}`
}

function parseHash(stored) {
  const parts = String(stored).split('$')
  if (parts[0] !== 'scrypt') return null
  if (parts.length === 3) return { N: 2 ** 14, r: 8, p: 1, salt: parts[1], hash: parts[2] }
  const [N, r, p] = parts.slice(1, 4).map(Number)
  // лише відомі параметри: рядок геша не повинен змусити сервер рахувати гігабайти
  if (parts.length !== 6 || ![2 ** 14, 2 ** 15, 2 ** 16].includes(N) || r !== 8 || !(p >= 1 && p <= 4)) return null
  return { N, r, p, salt: parts[4], hash: parts[5] }
}

/** Геш старої сили — переписати після вдалого входу. */
function weakHash(stored) {
  const h = parseHash(stored)
  return Boolean(h) && (h.N !== COST.N || h.r !== COST.r || h.p !== COST.p)
}

async function checkPassword(password, stored) {
  const h = parseHash(stored)
  if (!h) return false
  const expected = Buffer.from(h.hash, 'base64')
  const params = { N: h.N, r: h.r, p: h.p, maxmem: MAXMEM }
  const actual = await scryptSlot(() => scrypt(String(password), Buffer.from(h.salt, 'base64'), expected.length, params))
  return timingSafeEqual(actual, expected)
}

// пошти немає — пароль перевіряємо проти «порожнього» геша: відповідь так само довга, за часом не видно, чи є така пошта
const DUMMY_HASH = `scrypt$${COST.N}$${COST.r}$${COST.p}$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`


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

/** Секрет пристрою з запиту (device.secret, 32–128 символів) → sha256 або ''. */
export const deviceSecretHash = (device) => {
  const secret = typeof device?.secret === 'string' ? device.secret : ''
  return /^[\w-]{32,128}$/.test(secret) ? sha256(`device:${secret}`) : ''
}

/**
 * Запам’ятати пристрій як відомий; на людину — до 50 останніх. Лише після доказу пошти (власник 2026-12-08): код з листа,
 * посилання запрошення чи відновлення пароля — або вхід з уже відомого пристрою (оновлює «останній раз»).
 */
async function rememberDevice(client, userId, device) {
  const hash = deviceSecretHash(device)
  if (!hash) return
  await client.query(
    `INSERT INTO trusted_devices (user_id, secret_hash) VALUES ($1, $2) ON CONFLICT (user_id, secret_hash) DO UPDATE SET last_at = now()`,
    [userId, hash]
  )
  await client.query(
    `DELETE FROM trusted_devices WHERE user_id = $1 AND secret_hash NOT IN (SELECT secret_hash FROM trusted_devices WHERE user_id = $1 ORDER BY last_at DESC LIMIT 50)`,
    [userId]
  )
}

/**
 * Змінити пароль чи вийти з інших пристроїв — лише з пристрою, відомого щонайменше 7 днів (власник 2026-12-09: «пароль можно
 * сменить или отвязать устройство только при условии что устройство … уже 7 дней привязанно»). Відновлення пароля посиланням
 * з пошти («Забули пароль?») — без цього правила.
 */
// DEVICE_TRUST_DAYS у середовищі — лише для локальної перевірки (scripts/dev-api-local.mjs); на сервері не задаємо
const trustDaysEnv = Number(process.env.DEVICE_TRUST_DAYS)
export const DEVICE_TRUST_DAYS = process.env.DEVICE_TRUST_DAYS && Number.isFinite(trustDaysEnv) ? trustDaysEnv : 7

/**
 * Відбиток пристрою, з якого діє людина (аудит 2026-12-13): сеанс прив’язаний до пристрою входу (sessions.device_hash) — пристрій
 * має надіслати той самий секрет, інакше він невідомий (''): сеанс не може назватися іншим, уже відомим пристроєм. Старий сеанс
 * без відбитка — те, що надіслав пристрій.
 */
function actingDevice(user, device) {
  const given = deviceSecretHash(device)
  const bound = user?.session_device_hash
  if (!bound) return given
  return given === bound ? bound : ''
}

/** Скільки днів ще чекати цьому пристрою (0 — можна). Невідомий пристрій — усі 7. hash — уже готовий відбиток (замість device). */
export async function deviceDaysLeft(userId, device, hash = deviceSecretHash(device)) {
  const row = hash
    ? (
        await pool.query(
          'SELECT EXTRACT(EPOCH FROM now() - created_at) / 86400 AS days FROM trusted_devices WHERE user_id = $1 AND secret_hash = $2',
          [userId, hash]
        )
      ).rows[0]
    : null
  if (!row) return Math.ceil(DEVICE_TRUST_DAYS)
  // вік рахує сама база (її годинник), не годинник сервера
  const days = Number(row.days)
  return Math.max(0, Math.ceil(DEVICE_TRUST_DAYS - days))
}

/** Пристрій ще не відомий 7 днів → 403 DEVICE_TOO_NEW (скільки днів — у тексті). */
export async function requireSeasonedDevice(user, device) {
  const daysLeft = await deviceDaysLeft(user.id, null, actingDevice(user, device))
  if (daysLeft > 0) {
    throw new ApiError(
      403,
      `Змінити пароль чи вийти з інших пристроїв можна з пристрою, на якому ви входите щонайменше 7 днів. Тут — через ${daysLeft} дн.`,
      { code: 'DEVICE_TOO_NEW' }
    )
  }
}

/**
 * POST /api/auth/device → { ok, daysLeft } — скільки днів цьому пристрою ще чекати (вкладка «Безпека»).
 * Запам’ятати пристрій як відомий — ЛИШЕ для старого сеансу без відбитка пристрою (увійшли до появи «відомих пристроїв» чи до
 * 2026-12-13): один раз, і сеанс відтепер прив’язаний до цього пристрою. Аудит 2026-12-13: раніше будь-який сеанс (і забутий на
 * чужому комп’ютері) робив свій пристрій відомим і запускав відлік 7 днів; уже відомому — не продовжуємо й не скидаємо.
 */
export async function trustDevice(who, body) {
  const bound = who.deviceHash ?? who.user?.session_device_hash ?? null
  if (!bound) {
    const hash = deviceSecretHash(body?.device)
    if (hash) {
      await pool.query('INSERT INTO trusted_devices (user_id, secret_hash) VALUES ($1, $2) ON CONFLICT (user_id, secret_hash) DO NOTHING', [who.user.id, hash])
      await pool.query('UPDATE sessions SET device_hash = $2 WHERE id = $1 AND device_hash IS NULL', [who.sessionId, hash])
    }
    return { ok: true, daysLeft: await deviceDaysLeft(who.user.id, body?.device) }
  }
  return { ok: true, daysLeft: await deviceDaysLeft(who.user.id, null, actingDevice({ session_device_hash: bound }, body?.device)) }
}

export async function createSession(client, userId, device) {
  await rememberDevice(client, userId, device)
  const token = randomBytes(32).toString('base64url')
  const id = randomUUID()
  // device_hash — відбиток секрету пристрою (аудит 2026-12-13): вийшли з цього сеансу з іншого пристрою — пристрій стає невідомим
  await client.query('INSERT INTO sessions (id, user_id, token_hash, device, device_hash) VALUES ($1, $2, $3, $4, $5)', [
    id,
    userId,
    sha256(token),
    JSON.stringify({ deviceId: clean(device?.deviceId, 64), deviceName: clean(device?.deviceName, 80), deviceType: clean(device?.deviceType, 20) }),
    deviceSecretHash(device) || null,
  ])
  return { token, sessionId: id }
}

/** Скільки триває непідтверджена реєстрація (власник 2026-12-09): далі акаунт видаляється. */
export const PENDING_HOURS = 24

/** Непідтверджена реєстрація старша за 24 години — видалити (пошта знову вільна). Працівників (staff_of) не чіпаємо. */
async function dropStalePending(email) {
  await pool.query(
    `DELETE FROM users WHERE email = $1 AND email_verified_at IS NULL AND staff_of IS NULL AND created_at < now() - make_interval(hours => $2)`,
    [email, PENDING_HOURS]
  )
}

const pendingTaken = () =>
  new ApiError(
    409,
    'Акаунт із цією поштою вже є, але пошту не підтверджено. Увійдіть — і введіть код з листа.',
    { code: 'EMAIL_PENDING', field: 'email' }
  )

/**
 * Реєстрація (власник 2026-12-08): акаунт створюється неактивним — пошту підтверджує код з листа (server/email-auth.js
 * verifyCode), лише тоді вхід. → { needCode, purpose: 'activate', ticket, email, resendIn }.
 * Пошту вже вписали, але код так і не ввели (власник 2026-12-09): пошта зайнята 24 години — повторна реєстрація відмовляє
 * (EMAIL_PENDING: «акаунт уже є — увійдіть»), а вхід із поштою й паролем веде на сторінку коду. Не підтвердили за 24 години —
 * акаунт видаляється (тут, при вході й прибиранням server/housekeeping.js), і пошту можна зареєструвати знову.
 */
export async function register(body, ip) {
  const email = normalizeEmail(body.email)
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) throw new ApiError(400, 'Перевірте пошту', { code: 'BAD_EMAIL', field: 'email' })
  const lastName = clean(body.lastName)
  const firstName = clean(body.firstName)
  if (!lastName) throw new ApiError(400, 'Введіть прізвище', { field: 'lastName' })
  if (!firstName) throw new ApiError(400, 'Введіть ім’я', { field: 'firstName' })
  validatePassword(body.password)
  assertCanRegister(ip)
  const taken = () => new ApiError(409, 'Користувач із такою поштою вже зареєстрований', { code: 'EMAIL_TAKEN', field: 'email' })
  await dropStalePending(email)
  const existing = (await pool.query('SELECT id, email_verified_at FROM users WHERE email = $1', [email])).rows[0]
  if (existing?.email_verified_at) throw taken()
  if (existing) throw pendingTaken()
  // акцепт оферти й згода з політикою — реєстрацією (договір, розд. «Укладення договору»): яку редакцію прийнято і коли
  const legal = { terms: TERMS_VERSION, privacy: PRIVACY_VERSION, at: new Date().toISOString(), accepted: body.acceptTerms === true }
  const profile = JSON.stringify({ lastName, firstName, middleName: clean(body.middleName), avatarUrl: '', legal })
  const passwordHash = await hashPassword(body.password)
  let user
  try {
    // id — завжди новий (аудит 2026-12-06): свій id із пристрою дозволяв зайняти id видаленого працівника
    user = (await pool.query('INSERT INTO users (id, email, password_hash, profile, email_verified_at) VALUES ($1, $2, $3, $4, NULL) RETURNING *', [randomUUID(), email, passwordHash, profile])).rows[0]
  } catch (err) {
    if (err?.code === '23505') throw taken()
    throw err
  }
  if (!user) throw taken()
  return issueCode({ user, purpose: 'activate', email, device: body.device, ip })
}

export async function login(body, ip) {
  const email = normalizeEmail(body.email)
  // реєстрацію не підтвердили за 24 години — акаунта вже немає
  await dropStalePending(email)
  const user = (await pool.query('SELECT * FROM users WHERE email = $1', [email])).rows[0]
  // відомий пристрій (аудит 2026-12-08): уже входив у цей акаунт із правильним паролем → свій лічильник помилок. Інакше
  // будь-хто, ввівши 5 неправильних паролів, блокував би вхід власнику (пауза діяла на пошту для всіх пристроїв)
  const hash = deviceSecretHash(body.device)
  const trusted = Boolean(
    user && hash && (await pool.query('SELECT 1 FROM trusted_devices WHERE user_id = $1 AND secret_hash = $2', [user.id, hash])).rowCount
  )
  const key = trusted ? `${email}#${hash.slice(0, 24)}` : email
  const from = trusted ? null : ip // пауза за адресою — для невідомих пристроїв
  // на паузі після кількох помилок — пароль навіть не перевіряємо
  assertAllowed(key, from)
  // спробу рахуємо ДО перевірки пароля: одночасні запити не проскакують повз лічильник (аудит 2026-12-06)
  const release = holdAttempt(key)
  try {
    const ok = await checkPassword(body.password, user?.password_hash ?? DUMMY_HASH)
    if (!user || !ok) {
      recordFailure(key, from)
      throw new ApiError(401, 'Неправильна пошта або пароль', { code: 'INVALID_CREDENTIALS' })
    }
    recordSuccess(key)
  } finally {
    release()
  }
  if (weakHash(user.password_hash)) {
    // старий слабший геш — переписуємо тим самим паролем (сеанси не чіпаємо)
    const fresh = await hashPassword(body.password).catch(() => null)
    if (fresh) await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1 AND password_hash = $3', [user.id, fresh, user.password_hash]).catch(() => {})
  }
  // пошту не підтверджено (реєстрацію не завершили) — код активації; новий пристрій — код входу (власник 2026-12-08)
  if (!user.email_verified_at) return issueCode({ user, purpose: 'activate', email: user.email, device: body.device, ip })
  if (!trusted) return issueCode({ user, purpose: 'login', email: user.email, device: body.device, ip })
  const session = await createSession(pool, user.id, body.device)
  return { ...session, user: toAccount(user) }
}

/* ---------- квиток для «живого» каналу (EventSource не вміє заголовків) ---------- */

/*
 * Квиток — підписаний сервером (HMAC-SHA256), а не запис у пам’яті: з кількома копіями сервера квиток, виданий однією, приймає
 * будь-яка інша (раніше — 401). У квитку: людина, сеанс, «дійсний до» (хвилина) і випадкове число; ключ — EVENTS_SECRET або
 * KEP_SECRET (той самий на всіх копіях). Вийшли з пристрою — сеансу немає, квиток не діє. Одноразовий у межах копії сервера.
 */
const TICKET_MS = 60 * 1000
const SKEW_MS = 30 * 1000 // годинники копій сервера можуть трохи розходитись
const ticketKey = createHash('sha256').update(`events-ticket:${process.env.EVENTS_SECRET || process.env.KEP_SECRET || randomBytes(32).toString('hex')}`).digest()
const ticketMac = (body) => createHmac('sha256', ticketKey).update(body).digest('base64url')
const usedTickets = new Map() // випадкове число → «дійсний до» (повтор того самого квитка на цій копії — ні)

/** POST /api/sync/events-ticket (з токеном у заголовку) → квиток на хвилину. */
export function issueEventsTicket({ user, sessionId }) {
  const body = Buffer.from(JSON.stringify({ u: user.id, s: sessionId, e: Date.now() + TICKET_MS, n: randomBytes(12).toString('base64url') })).toString('base64url')
  return { ticket: `${body}.${ticketMac(body)}` }
}

/** Квиток → { userId, sessionId } або null (підробка, прострочено, уже використано). */
export function readEventsTicket(ticket) {
  const [body, mark, extra] = String(ticket ?? '').split('.')
  if (!body || !mark || extra !== undefined || body.length > 400) return null
  const expected = Buffer.from(ticketMac(body))
  const given = Buffer.from(mark)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let data
  try {
    data = JSON.parse(Buffer.from(body, 'base64url').toString())
  } catch {
    return null
  }
  const now = Date.now()
  if (!data?.u || !data?.s || !data?.n || !(Number(data.e) > now) || Number(data.e) > now + TICKET_MS + SKEW_MS) return null
  for (const [key, until] of usedTickets) if (until <= now) usedTickets.delete(key)
  if (usedTickets.has(data.n)) return null
  usedTickets.set(data.n, Number(data.e))
  return { userId: String(data.u), sessionId: String(data.s) }
}

/** Хто робить запит → { user, sessionId } або помилка 401. Токен — лише в заголовку; квиток — лише для «живого» каналу. */
export async function authenticate(req) {
  const header = req.headers.authorization ?? ''
  const tokenHash = header.startsWith('Bearer ') ? sha256(header.slice(7)) : null
  let byTicket = null
  if (!tokenHash) {
    const url = new URL(req.url, 'http://x')
    const ticket = url.pathname === '/api/sync/events' ? url.searchParams.get('ticket') : null
    byTicket = ticket ? readEventsTicket(ticket) : null
  }
  if (!tokenHash && !byTicket) throw new ApiError(401, 'Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  // сеанс і людина — одним запитом; «остання активність» пишемо не частіше ніж раз на хвилину (менше записів у базу)
  const { rows } = await pool.query(
    `WITH s AS (SELECT id, user_id, last_active_at, device_hash FROM sessions WHERE ${tokenHash ? 'token_hash = $1' : 'id = $1 AND user_id = $2'}),
          touch AS (UPDATE sessions SET last_active_at = now()
                    WHERE id = (SELECT id FROM s) AND (SELECT last_active_at FROM s) < now() - interval '1 minute')
     SELECT s.id AS session_id, s.device_hash AS session_device_hash, u.* FROM s LEFT JOIN users u ON u.id = s.user_id`,
    tokenHash ? [tokenHash] : [byTicket.sessionId, byTicket.userId]
  )
  if (!rows[0]) throw new ApiError(401, 'Сеанс завершено — увійдіть знову', { code: 'SESSION_ENDED' })
  const { session_id: sessionId, ...user } = rows[0]
  if (!user.id) throw new ApiError(401, 'Акаунт не знайдено', { code: 'UNAUTHORIZED' })
  // user.session_device_hash — пристрій сеансу (null — старий сеанс): з ним перевіряють «відомий 7 днів» (requireSeasonedDevice)
  return { user, sessionId, deviceHash: user.session_device_hash ?? null }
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
    // фото профілю — 256×256 (lib/image.js), ≈20–40 КБ; старе замінюється одразу (воно лише в профілі)
    if (avatar.length > AVATAR_MAX_CHARS) throw new ApiError(413, 'Фото профілю завелике — виберіть інше', { code: 'PHOTO_TOO_BIG' })
    profile.avatarUrl = avatar
  }
  // пошта тут не змінюється: лише кодом на нову адресу (server/email-auth.js startEmailChange / confirmEmailChange)
  const { rows } = await pool.query('UPDATE users SET profile = $2 WHERE id = $1 RETURNING *', [user.id, JSON.stringify(profile)])
  return { user: toAccount(rows[0]) }
}

/**
 * Новий пароль (після коду з пошти — server/email-auth.js changePassword). Усі ІНШІ пристрої виходять і стають невідомими
 * (там знову потрібен код з пошти) — власник 2026-12-08: «Да, автоматически». Цей лишається. → { ok, signedOut }.
 */
export async function setNewPassword({ user, sessionId }, newPassword, device) {
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(newPassword)])
  const signedOut = (await pool.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [user.id, sessionId])).rowCount
  await pool.query('DELETE FROM trusted_devices WHERE user_id = $1 AND secret_hash <> $2', [user.id, actingDevice(user, device)])
  return { ok: true, signedOut }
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

/**
 * Вийти з пристрою чи з усіх інших — без пароля, але лише з пристрою, відомого 7 днів (власник 2026-12-09). Пристрій, з якого
 * вийшли, стає невідомим (аудит 2026-12-13): увійти там знову — лише з кодом з пошти, а не самим паролем. «З усіх інших» — усі
 * інші пристрої невідомі, як після зміни пароля. Старий сеанс без відбитка пристрою (до 2026-12-13) — лише виходить.
 */
export async function revokeSession({ user, sessionId }, body) {
  await requireSeasonedDevice(user, body?.device)
  const mine = actingDevice(user, body?.device)
  if (body.all) {
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [user.id, sessionId])
    await pool.query('DELETE FROM trusted_devices WHERE user_id = $1 AND secret_hash <> $2', [user.id, mine])
  } else {
    if (body.sessionId === sessionId) throw new ApiError(400, 'Щоб вийти з цього пристрою, скористайтеся «Вийти з профілю»', { code: 'CURRENT_SESSION' })
    const gone = (await pool.query('DELETE FROM sessions WHERE user_id = $1 AND id = $2 RETURNING device_hash', [user.id, String(body.sessionId ?? '')])).rows[0]
    if (gone?.device_hash && gone.device_hash !== mine) {
      await pool.query('DELETE FROM trusted_devices WHERE user_id = $1 AND secret_hash = $2', [user.id, gone.device_hash])
    }
  }
  return { ok: true }
}

