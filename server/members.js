/**
 * Люди мережі (рішення власника 2026-11-29). Акаунт належить людині: власник НЕ створює працівників, а дає одноразове
 * посилання (QR) у свої магазини — людина реєструється (якщо акаунта ще немає) чи входить, і її одразу додано.
 * «Звільнити» прибирає людину лише з ЦІЄЇ мережі: акаунт, пароль, ключ КЕП, свій бізнес і інші роботи лишаються.
 * «Призупинити» й робочий час — теж у кожній мережі окремо (network.staffAccess[id]: paused, hours, allowUntil): поза ним
 * у цій мережі ЛИШЕ ПЕРЕГЛЯД (server/api.js), в інших місцях людина працює як звичайно.
 * Керують людьми власник і довірені (правило мережі «Працівники»); довірених — лише власник.
 *
 * Посилання — у таблиці invites лише sha256 токена; сам токен бачить один раз той, хто запрошує.
 * «Код для роботи» (рішення власника 2026-11-29) — другий шлях для того, хто вже має акаунт: людина бере код у профілі, власник
 * вписує його в «Запросити» → бачить, хто це → «Додати». Код — згода самої людини: без неї нікого не додати.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { normalizeRules, presetRules, rolesOf } from '../src/lib/rules.js'
import { clockIn, isOpenAt, nextOpening } from '../src/lib/work-hours.js'
import { ApiError } from './auth.js'
import { assertAllowed, recordFailure, recordSuccess } from './login-guard.js'
import { loadNetwork, pool } from './db.js'
import { detachMemberFop } from './fops.js'
import { writeServerRecords } from './sync.js'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const LINK_HOURS = 72
const TZ = 'Europe/Kyiv'

const save = (network, userId) => writeServerRecords([{ collection: 'networks', id: network.id, data: network }], userId)
const memberIdsOf = (network) => network.memberIds ?? []
const isTrusted = (network, userId) => Boolean(normalizeRules(network.memberPermissions?.[userId], network).network.members)

/** Хто керує людьми: власник або довірений; довіреного (і себе) — лише власник. */
function assertManager(network, user, targetId = null) {
  const owner = network.ownerId === user.id
  if (!owner && !(memberIdsOf(network).includes(user.id) && isTrusted(network, user.id))) {
    throw new ApiError(403, 'Працівниками керують власник і довірені', { code: 'FORBIDDEN' })
  }
  if (targetId && !owner && (targetId === user.id || isTrusted(network, targetId))) {
    throw new ApiError(403, 'Довірених і себе змінює лише власник', { code: 'FORBIDDEN' })
  }
  if (targetId === network.ownerId) throw new ApiError(400, 'Це власник мережі', { code: 'OWNER' })
}

const places = (network) => [...(network.stores ?? []).map((s) => ({ ...s, kind: 'stores' })), ...(network.warehouses ?? []).map((w) => ({ ...w, kind: 'warehouses' }))]

/* ---------- одноразові посилання ---------- */

const inviteOf = (row) => ({
  id: row.id,
  storeIds: row.store_ids ?? [],
  preset: row.preset ?? null,
  expiresAt: new Date(row.expires_at).toISOString(),
  createdAt: new Date(row.created_at).toISOString(),
})

/**
 * POST /api/members/invite { networkId, storeIds, preset } → { invite, token }. preset — набір правил у цих точках
 * (роль мережі: «seller» … чи своя, lib/rules rolesOf) або null (без доступу — правила потім). Довірений дає лише те, що має сам.
 */
export async function createInvite({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  assertManager(network, user)
  const known = new Set(places(network).map((p) => p.id))
  const storeIds = [...new Set((Array.isArray(body?.storeIds) ? body.storeIds : []).map(String))].filter((id) => known.has(id))
  const preset = rolesOf(network).some((p) => p.key === body?.preset) ? body.preset : null
  const token = randomBytes(24).toString('base64url')
  const { rows } = await pool.query(
    `INSERT INTO invites (hash, id, network_id, created_by, store_ids, preset, expires_at) VALUES ($1, $2, $3, $4, $5, $6, now() + interval '${LINK_HOURS} hours') RETURNING *`,
    [sha256(token), randomUUID(), network.id, user.id, JSON.stringify(storeIds), preset]
  )
  return { invite: inviteOf(rows[0]), token }
}

/** GET /api/members/invites?networkId= → { invites } — дійсні посилання мережі (скасувати). */
export async function listInvites({ user }, url) {
  const network = await loadNetwork(url.searchParams.get('networkId'))
  assertManager(network, user)
  const { rows } = await pool.query('SELECT * FROM invites WHERE network_id = $1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC', [network.id])
  return { invites: rows.map(inviteOf) }
}

/** POST /api/members/invite/cancel { networkId, id }. */
export async function cancelInvite({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  assertManager(network, user)
  await pool.query('DELETE FROM invites WHERE id = $1 AND network_id = $2 AND used_at IS NULL', [String(body?.id ?? ''), network.id])
  return { ok: true }
}

async function inviteByToken(token) {
  const row = (await pool.query('SELECT * FROM invites WHERE hash = $1', [sha256(String(token ?? ''))])).rows[0]
  if (!row || row.used_at || new Date(row.expires_at) <= new Date()) {
    throw new ApiError(410, 'Посилання вже використано або воно застаріло. Попросіть нове.', { code: 'LINK_EXPIRED' })
  }
  return row
}

const ownerLabel = (row) => {
  const p = row?.profile ?? {}
  const initials = [p.firstName, p.middleName].filter(Boolean).map((x) => `${x.trim()[0]}.`).join(' ')
  return [p.lastName, initials].filter(Boolean).join(' ').trim()
}

/** GET /api/members/invite?token= (без входу) → { network, owner, stores, expiresAt } — куди кличуть. */
export async function inviteInfo(token) {
  const row = await inviteByToken(token)
  const network = await loadNetwork(row.network_id)
  const owner = (await pool.query('SELECT profile FROM users WHERE id = $1', [network.ownerId])).rows[0]
  const names = new Map(places(network).map((p) => [p.id, p.name]))
  return {
    network: network.named === false ? null : network.name,
    owner: ownerLabel(owner),
    stores: (row.store_ids ?? []).map((id) => names.get(id)).filter(Boolean),
    expiresAt: new Date(row.expires_at).toISOString(),
  }
}

/** Правила з посилання: набір у вибраних точках; не власник запрошував — лише те, що має сам. */
function rulesFromInvite(network, row) {
  // роль мережі (базова чи своя) — як вона є зараз; роль видалили — без доступу, правила потім
  const preset = rolesOf(network).find((p) => p.key === row.preset)
  const byId = new Map(places(network).map((p) => [p.id, p]))
  const mine = row.created_by === network.ownerId ? null : normalizeRules(network.memberPermissions?.[row.created_by], network)
  const locations = {}
  for (const id of row.store_ids ?? []) {
    const place = byId.get(id)
    if (!place) continue
    let rules = preset ? presetRules(preset, place.kind) : {}
    if (mine) rules = Object.fromEntries(Object.entries(rules).filter(([k]) => mine.locations[id]?.[k]))
    locations[id] = rules
  }
  return { v: 2, network: {}, locations }
}

/**
 * POST /api/members/join { token } (увійшов) → { networkId, storeId } — людину додано в мережу з правилами посилання.
 * Посилання одноразове; своє посилання власник використати не може; уже в мережі — посилання лишається дійсним.
 */
export async function acceptInvite({ user }, body) {
  const row = await inviteByToken(body?.token)
  const network = await loadNetwork(row.network_id)
  if (network.ownerId === user.id) throw new ApiError(409, 'Це ваше запрошення — надішліть його працівнику', { code: 'OWN_INVITE' })
  const storeId = (row.store_ids ?? [])[0] ?? null
  if (memberIdsOf(network).includes(user.id)) return { networkId: network.id, storeId, already: true }
  const used = await pool.query('UPDATE invites SET used_at = now(), used_by = $2 WHERE hash = $1 AND used_at IS NULL RETURNING id', [row.hash, user.id])
  if (!used.rowCount) throw new ApiError(410, 'Посилання вже використано. Попросіть нове.', { code: 'LINK_EXPIRED' })
  const { [user.id]: _old, ...staffAccess } = network.staffAccess ?? {}
  await save(
    {
      ...network,
      memberIds: [...memberIdsOf(network), user.id],
      memberPermissions: { ...(network.memberPermissions ?? {}), [user.id]: rulesFromInvite(network, row) },
      staffAccess,
    },
    row.created_by
  )
  forgetRestrictions(user.id)
  return { networkId: network.id, storeId }
}

/* ---------- «Код для роботи» ---------- */

// без схожих символів (0/O, 1/I/L): 31^6 ≈ 887 млн варіантів; разом з годиною життя, одноразовістю й паузою після 5 помилок — не підібрати
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LEN = 6
const CODE_MINUTES = 60 // година (рішення власника 2026-11-29)
const CODE_ACTIVE_MAX = 5 // дійсних кодів людини одночасно (по одному на пристрій) — найстаріші зайві прибираємо
const cleanCode = (value) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20)

function newCode() {
  const bytes = randomBytes(CODE_LEN * 2)
  let code = ''
  // відкидаємо байти, що дали б перекіс (256 не ділиться на 31)
  for (const b of bytes) if (b < 248 && code.length < CODE_LEN) code += CODE_ABC[b % CODE_ABC.length]
  return code.length === CODE_LEN ? code : newCode()
}

/**
 * POST /api/members/code (увійшов) → { code: 'K7M4QX', expiresAt } — новий код людини на годину. Пристрій тримає його й показує
 * ту саму годину (lib/members getJoinCode); інші дійсні коди людини (інші пристрої) лишаються, доки не застаріють чи людину не додали.
 */
export async function createJoinCode({ user }) {
  const code = newCode()
  await pool.query('DELETE FROM join_codes WHERE expires_at < now() - interval \'1 day\' OR (user_id = $1 AND (used_at IS NOT NULL OR expires_at < now()))', [user.id])
  await pool.query(
    `DELETE FROM join_codes WHERE user_id = $1 AND hash IN (SELECT hash FROM join_codes WHERE user_id = $1 ORDER BY created_at DESC OFFSET ${CODE_ACTIVE_MAX - 1})`,
    [user.id]
  )
  const { rows } = await pool.query(
    `INSERT INTO join_codes (hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${CODE_MINUTES} minutes') RETURNING expires_at`,
    [sha256(code), user.id]
  )
  return { code, expiresAt: new Date(rows[0].expires_at).toISOString() }
}

/** GET /api/members/code?code= (увійшов) → { valid, expiresAt } — чи мій код ще діє (його не використали й він не застарів). */
export async function myJoinCode({ user }, url) {
  const code = cleanCode(url.searchParams.get('code'))
  if (code.length !== CODE_LEN) return { valid: false, expiresAt: null }
  const row = (await pool.query('SELECT expires_at FROM join_codes WHERE hash = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now()', [sha256(code), user.id])).rows[0]
  return { valid: Boolean(row), expiresAt: row ? new Date(row.expires_at).toISOString() : null }
}

/**
 * Код від того, хто керує людьми: пауза після помилок (login-guard: 5 за 15 хв → пауза, що росте) — за акаунтом того, хто вписує,
 * і за адресою. Повертає рядок коду з користувачем або кидає «Код не знайдено…».
 */
async function joinCodeRow(user, ip, value) {
  const key = `join-code:${user.id}`
  assertAllowed(key, ip)
  const code = cleanCode(value)
  const row =
    code.length === CODE_LEN
      ? (await pool.query('SELECT c.*, u.profile FROM join_codes c JOIN users u ON u.id = c.user_id WHERE c.hash = $1 AND c.used_at IS NULL AND c.expires_at > now()', [sha256(code)])).rows[0]
      : null
  if (!row) {
    recordFailure(key, ip)
    throw new ApiError(404, 'Код не знайдено або він застарів. Попросіть у людини новий — у її профілі.', { code: 'BAD_CODE' })
  }
  recordSuccess(key)
  return row
}

/** POST /api/members/code/check { networkId, code } → { name } — хто це (щоб власник побачив, кого додає). */
export async function checkJoinCode({ user, ip }, body) {
  const network = await loadNetwork(body?.networkId)
  assertManager(network, user)
  const row = await joinCodeRow(user, ip, body?.code)
  return { name: ownerLabel(row), already: memberIdsOf(network).includes(row.user_id) || row.user_id === network.ownerId }
}

/**
 * POST /api/members/add { networkId, code, storeIds, preset } → { userId, name } — людину з кодом додано з роллю у вибраних точках
 * (довірений дає лише те, що має сам — як посилання). Код одноразовий.
 */
export async function addByCode({ user, ip }, body) {
  const network = await loadNetwork(body?.networkId)
  assertManager(network, user)
  const row = await joinCodeRow(user, ip, body?.code)
  if (row.user_id === network.ownerId) throw new ApiError(409, 'Це код власника мережі', { code: 'OWNER' })
  if (memberIdsOf(network).includes(row.user_id)) throw new ApiError(409, 'Ця людина вже працює у вас', { code: 'ALREADY_MEMBER' })
  const known = new Set(places(network).map((p) => p.id))
  const storeIds = [...new Set((Array.isArray(body?.storeIds) ? body.storeIds : []).map(String))].filter((id) => known.has(id))
  if (!storeIds.length) throw new ApiError(400, 'Виберіть, де людина працюватиме', { code: 'NO_PLACES' })
  const preset = rolesOf(network).some((p) => p.key === body?.preset) ? body.preset : null
  const used = await pool.query('UPDATE join_codes SET used_at = now() WHERE hash = $1 AND used_at IS NULL RETURNING user_id', [row.hash])
  if (!used.rowCount) throw new ApiError(404, 'Код уже використано. Попросіть у людини новий.', { code: 'BAD_CODE' })
  // людину додано — решта її кодів (інші пристрої) теж уже не потрібні
  await pool.query('DELETE FROM join_codes WHERE user_id = $1 AND hash <> $2', [row.user_id, row.hash])
  const { [row.user_id]: _old, ...staffAccess } = network.staffAccess ?? {}
  await save(
    {
      ...network,
      memberIds: [...memberIdsOf(network), row.user_id],
      memberPermissions: { ...(network.memberPermissions ?? {}), [row.user_id]: rulesFromInvite(network, { preset, store_ids: storeIds, created_by: user.id }) },
      staffAccess,
    },
    user.id
  )
  forgetRestrictions(row.user_id)
  return { userId: row.user_id, name: ownerLabel(row) }
}

/* ---------- призупинити, відновити, звільнити, вийти ---------- */

/** Прибрати людину з мережі (звільнили чи вийшла сама): її ФОП мережі відключається (відкрита зміна — відмова). */
async function removeMember(network, userId, actorId) {
  const next = await detachMemberFop(network, userId)
  const { [userId]: _p, ...memberPermissions } = next.memberPermissions ?? {}
  const { [userId]: _a, ...staffAccess } = next.staffAccess ?? {}
  await save({ ...next, memberIds: memberIdsOf(next).filter((id) => id !== userId), memberPermissions, staffAccess }, actorId)
  await pool.query('DELETE FROM staff_requests WHERE staff_id = $1 AND network_id = $2', [userId, network.id])
  forgetRestrictions(userId)
}

/** POST /api/members/status { networkId, userId, status: 'active' | 'paused' | 'fired' }. */
export async function setMemberStatus({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  const userId = String(body?.userId ?? '')
  assertManager(network, user, userId)
  if (!memberIdsOf(network).includes(userId)) throw new ApiError(404, 'Людини немає в мережі', { code: 'NOT_FOUND' })
  const status = body?.status
  if (status === 'fired') {
    await removeMember(network, userId, user.id)
    return { ok: true }
  }
  if (status !== 'active' && status !== 'paused') throw new ApiError(400, 'Невідомий стан', { code: 'BAD_STATUS' })
  const access = network.staffAccess ?? {}
  const { paused: _p, ...rest } = access[userId] ?? {}
  await save({ ...network, staffAccess: { ...access, [userId]: status === 'paused' ? { ...rest, paused: true } : rest } }, user.id)
  forgetRestrictions(userId)
  return { ok: true }
}

/** POST /api/members/leave { networkId } — людина сама виходить із чужої мережі (як звільнення). */
export async function leaveNetwork({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (network.ownerId === user.id) throw new ApiError(400, 'Власник не може вийти зі своєї мережі', { code: 'OWNER' })
  if (!memberIdsOf(network).includes(user.id)) return { ok: true }
  await removeMember(network, user.id, user.id)
  return { ok: true }
}

/* ---------- робочий час і «лише перегляд» ---------- */

/**
 * Графік людини в мережі (src/lib/networks.js memberHoursOf): свій { days } → 'any' (без обмежень) → загальний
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
const forgetRestrictions = (userId) => cache.delete(userId)

/**
 * Обмеження людини в ЧУЖИХ мережах (на кожен запит, 30 с у пам’яті): { [networkId]: { code, message } } —
 * призупинено (STAFF_PAUSED) чи поза графіком ± 30 хв (OUT_OF_HOURS, навіть з відкритою зміною). У цій мережі — лише
 * перегляд (server/api.js). Ключ '*' — працювати ніде (своїх мереж немає, усі чужі обмежені): профіль на пристрої не
 * відкривається («Хто працює?»).
 */
export async function restrictionsOf(user) {
  const hit = cache.get(user.id)
  if (hit && Date.now() - hit.at < 30000) return hit.result
  const { rows } = await pool.query(
    "SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND ((data->'memberIds') ? $1 OR data->>'ownerId' = $1)",
    [user.id]
  )
  const result = {}
  const clock = clockIn(TZ)
  let free = false
  for (const { id, data } of rows) {
    if (data.ownerId === user.id) {
      free = true
      continue
    }
    if (data.staffAccess?.[user.id]?.paused) result[id] = { code: 'STAFF_PAUSED', message: 'Вашу роботу призупинено власником бізнесу' }
    else if (!hoursAllow(data, user.id, clock)) {
      const next = nextOpening([scheduleOf(data, user.id)].filter(Boolean), clock.weekday, clock.minutes)
      result[id] = { code: 'OUT_OF_HOURS', message: next ? `Зараз неробочий час. Робота — ${next}.` : 'Зараз неробочий час.' }
    } else free = true
  }
  const limited = Object.values(result)
  if (!free && limited.length) result['*'] = limited[0]
  cache.set(user.id, { at: Date.now(), result })
  return result
}

/* ---------- запит «дозвольте працювати» ---------- */

/*
 * Людина в режимі «лише перегляд» у мережі (неробочий час чи призупинено) натискає «Надіслати запит» → власник бачить
 * сповіщення «… просить дозволу працювати» з «Дозволити» / «Відхилити». Дозволив: неробочий час — до кінця дня за Києвом;
 * призупинено — «Відновити». Один запит людини на мережу (останній): pending → approved / declined.
 */
const requestOf = (row) =>
  row
    ? { networkId: row.network_id, kind: row.kind, status: row.status, createdAt: new Date(row.created_at).toISOString(), answeredAt: row.answered_at ? new Date(row.answered_at).toISOString() : null }
    : null

/** POST /api/members/request { networkId } → { request }. */
export async function sendAccessRequest({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (!memberIdsOf(network).includes(user.id)) throw new ApiError(403, 'Запит надсилає працівник мережі', { code: 'FORBIDDEN' })
  forgetRestrictions(user.id)
  const reason = (await restrictionsOf(user))[network.id]
  if (!reason) throw new ApiError(409, 'Ви вже можете працювати', { code: 'ALREADY_ALLOWED' })
  const kind = reason.code === 'STAFF_PAUSED' ? 'paused' : 'hours'
  const { rows } = await pool.query(
    `INSERT INTO staff_requests (staff_id, network_id, owner_id, kind, status, created_at, answered_at) VALUES ($1, $2, $3, $4, 'pending', now(), NULL)
     ON CONFLICT (staff_id, network_id) DO UPDATE SET owner_id = EXCLUDED.owner_id, kind = EXCLUDED.kind, status = 'pending', created_at = now(), answered_at = NULL
     RETURNING *`,
    [user.id, network.id, network.ownerId, kind]
  )
  return { request: requestOf(rows[0]) }
}

/** GET /api/members/request?networkId= → { request | null } — останній запит людини в цю мережу. */
export async function myAccessRequest({ user }, url) {
  const row = (await pool.query('SELECT * FROM staff_requests WHERE staff_id = $1 AND network_id = $2', [user.id, String(url.searchParams.get('networkId') ?? '')])).rows[0]
  return { request: requestOf(row) }
}

/** GET /api/members/requests → { requests: [{ userId, networkId, name, kind, createdAt }] } — що чекає власника. */
export async function listAccessRequests({ user }) {
  const { rows } = await pool.query(
    `SELECT r.*, u.profile FROM staff_requests r JOIN users u ON u.id = r.staff_id
     WHERE r.owner_id = $1 AND r.status = 'pending' ORDER BY r.created_at DESC`,
    [user.id]
  )
  const nameOf = (p = {}) => [p.lastName, p.firstName].filter(Boolean).join(' ').trim() || 'Працівник'
  return { requests: rows.map((row) => ({ userId: row.staff_id, name: nameOf(row.profile ?? {}), ...requestOf(row) })) }
}

/** POST /api/members/request/answer { networkId, userId, allow } → { request } (власник мережі). */
export async function answerAccessRequest({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (network.ownerId !== user.id) throw new ApiError(403, 'Відповідає власник мережі', { code: 'FORBIDDEN' })
  const userId = String(body?.userId ?? '')
  const row = (await pool.query("SELECT * FROM staff_requests WHERE staff_id = $1 AND network_id = $2 AND status = 'pending'", [userId, network.id])).rows[0]
  if (!row) throw new ApiError(404, 'Запит уже розглянуто', { code: 'NOT_FOUND' })
  const allow = body?.allow === true
  if (allow && memberIdsOf(network).includes(userId)) {
    const access = network.staffAccess ?? {}
    const mine = access[userId] ?? {}
    // неробочий час — до кінця сьогоднішнього дня за Києвом (як «Дозволити працювати сьогодні»); призупинено — відновити
    const until = new Date(Date.now() + (24 * 60 - clockIn(TZ).minutes) * 60000 - 60000).toISOString()
    const { paused: _p, ...rest } = mine
    await save({ ...network, staffAccess: { ...access, [userId]: row.kind === 'paused' ? rest : { ...mine, allowUntil: until } } }, user.id)
  }
  forgetRestrictions(userId)
  const { rows } = await pool.query('UPDATE staff_requests SET status = $3, answered_at = now() WHERE staff_id = $1 AND network_id = $2 RETURNING *', [userId, network.id, allow ? 'approved' : 'declined'])
  return { request: requestOf(rows[0]) }
}

/* ---------- перехід зі старої моделі (працівників створював власник) ---------- */

/**
 * Один раз після оновлення (повторно — нічого): акаунти працівників (kind = 'staff') стають звичайними акаунтами людей.
 * Призупинений — призупинено в мережах роботодавця; звільнений — уже не в мережах. Ще не входив (посилання не
 * використано, пароля немає) — акаунт-заготовку видалено й прибрано з мереж: власник надішле нове посилання.
 */
export async function migrateLegacyStaff() {
  const { rows: staff } = await pool.query("SELECT id, employer_id, status, invite_hash FROM users WHERE kind = 'staff'")
  if (!staff.length) return
  for (const person of staff) {
    const { rows: nets } = await pool.query(
      "SELECT data FROM records WHERE collection = 'networks' AND NOT deleted AND (data->'memberIds') ? $1",
      [person.id]
    )
    const placeholder = Boolean(person.invite_hash)
    const updates = []
    for (const { data } of nets) {
      if (placeholder) {
        const { [person.id]: _p, ...memberPermissions } = data.memberPermissions ?? {}
        const { [person.id]: _a, ...staffAccess } = data.staffAccess ?? {}
        updates.push({ ...data, memberIds: memberIdsOf(data).filter((id) => id !== person.id), memberPermissions, staffAccess })
      } else if (person.status === 'paused' && data.ownerId === person.employer_id) {
        const access = data.staffAccess ?? {}
        updates.push({ ...data, staffAccess: { ...access, [person.id]: { ...(access[person.id] ?? {}), paused: true } } })
      }
    }
    if (updates.length) await writeServerRecords(updates.map((data) => ({ collection: 'networks', id: data.id, data })), person.employer_id ?? person.id)
    await pool.query('DELETE FROM staff_requests WHERE staff_id = $1', [person.id])
    if (placeholder) await pool.query('DELETE FROM users WHERE id = $1', [person.id])
    else await pool.query("UPDATE users SET kind = 'owner', employer_id = NULL, status = 'active', invite_hash = NULL, invite_expires = NULL WHERE id = $1", [person.id])
  }
  console.log(`members: ${staff.length} акаунтів працівників переведено на власні акаунти`)
}

