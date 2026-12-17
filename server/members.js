/**
 * Люди мережі (рішення власника 2026-12-01). Сам реєструється лише власник бізнесу. Працівника реєструє власник (чи довірений —
 * правило мережі «Працівники»): вписує прізвище, ім’я, по батькові й пошту, вибирає точки й роль → EBox сам надсилає людині
 * лист із одноразовим посиланням на 7 днів (власник 2026-12-08: «вместо ссылки и кода просто сообщение отправляется ему сразу на
 * почту»; «7 дней») → людина відкриває, створює пароль — і вона вже в мережі з цією роллю, а посилання більше не діє.
 * Перехід із листа доводить пошту: окремого коду не треба. Листа не надіслати (немає ключів пошти) — посилання показується
 * тому, хто запрошує (як раніше, з QR). Акаунт працівника (users.staff_of = мережа) — лише для роботи в цій мережі: свого бізнесу й ключа КЕП не має.
 * «Звільнити» — акаунт працівника видаляється цілком (входи, кошики). Старі акаунти (сам зареєструвався й приєднався до
 * 2026-12-01) — лише прибираються з мережі.
 * «Призупинити» й робочий час — у мережі (network.staffAccess[id]: paused, hoursAt, allowUntil): поза ним ЛИШЕ ПЕРЕГЛЯД
 * (server/api.js). Керують людьми власник і довірені; довірених — лише власник.
 *
 * Посилання — у таблиці invites лише sha256 токена; сам токен бачить ЛИШЕ людина в листі (аудит безпеки 2026-12-09, власник:
 * «только приглашение на почту оставить»): тому, хто запрошує, токен не віддаємо — інакше він сам «приймав» запрошення й займав
 * чужу пошту акаунтом зі своїм паролем. Виняток — пошту не налаштовано (розробка): тоді посилання передають самі.
 * Від однієї людини — до 10 нових запрошень на добу й не частіше одного на 30 с (власник 2026-12-09: «сам подумай сколько лучше
 * в день и с какой периодичностью»): власнику вистачає, щоб за день запросити весь магазин, а розсилати листи на чужі адреси — ні.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { grantedRules, normalizeRules, rolesOf, workplaceRules } from '../src/lib/rules.js'
import { awayOn, clockIn, hasDatesAround, isOpenAny, isOpenOn, nextOpening, nextShiftStart, staffSchedules } from '../src/lib/work-hours.js'
import { ApiError, createSession, hashPassword, toAccount, validatePassword } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { overLimit } from './login-guard.js'
import { appUrl, inviteLetter } from './mail-templates.js'
import { enqueueMail, mailMode } from './outbox.js'
import { announceScopes, writeServer, writeServerRecords } from './sync.js'
import { closeShiftsSignedBy } from './cash.js'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const LINK_HOURS = 7 * 24
const HOUR = 60 * 60 * 1000
const TZ = 'Europe/Kyiv'
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const INVITES_PER_DAY = 10
const INVITE_GAP_MS = 30 * 1000 // між новими запрошеннями однієї людини — щоб через EBox не слали пачки листів
/** Посилання показуємо тому, хто запрошує, лише коли листа не буде (пошту не налаштовано — розробка). */
const revealLink = () => mailMode() !== 'on'
/** Назви в листі (хто кличе, мережа, точки) — коротко й без адрес сайтів: лист від noreply@ не стає листом «від банку». */
const mailText = (text, max = 60) =>
  String(text ?? '')
    .replace(/(https?:\/\/|www\.)\S*/gi, '')
    .replace(/\b[\w-]+(\.[\w-]+)*\.(com|net|org|ua|ru|info|io|me|biz|xyz|top|site|online|link|click)\b\S*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
const normalizeEmail = (email) => String(email ?? '').trim().toLowerCase()
const clean = (text, max = 100) => String(text ?? '').trim().slice(0, max)

/**
 * Змінити запис мережі БЕЗ втрачених змін (аудит 2026-12-13): прочитати свіжий запис уже під замком бази 4242 (той самий, що
 * в push і writeServer), застосувати change(fresh) → новий запис (null / undefined — нічого не міняти) і записати в тій самій
 * транзакції. Раніше мережу читали ДО замка й записували цілком: двоє приймали запрошення одночасно — один зникав з memberIds.
 * Повільне (закрити зміну в ДПС) — ДО цього виклику, не всередині (замок тримає всі записи сервера). → новий запис або null.
 */
export async function updateNetwork(networkId, userId, change) {
  let next = null
  await writeServer([], userId, {
    within: async (client) => {
      const row = (await client.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1 AND NOT deleted", [String(networkId ?? '')])).rows[0]
      if (!row) throw new ApiError(404, 'Мережу не знайдено', { code: 'NOT_FOUND' })
      next = (await change({ ...row.data, id: String(networkId) })) ?? null
      return next ? { entries: [{ collection: 'networks', id: String(networkId), data: next }] } : {}
    },
  })
  return next
}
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

/* ---------- новий працівник: лист з одноразовим посиланням ---------- */

// стан листа запрошення (останній лист із mail_outbox): sent — пішов; queued — у черзі; failed — не надіслано; off — пошту не налаштовано
const mailStateOf = (row) =>
  row.mail_sent_at ? 'sent' : row.mail_failed_at ? (row.mail_error === 'MAIL_OFF' ? 'off' : 'failed') : row.mail_id ? 'queued' : mailMode() === 'off' ? 'off' : 'queued'

const inviteOf = (row) => ({
  id: row.id,
  storeIds: row.store_ids ?? [],
  preset: row.preset ?? null,
  lastName: row.last_name ?? '',
  firstName: row.first_name ?? '',
  middleName: row.middle_name ?? '',
  email: row.email ?? '',
  expiresAt: new Date(row.expires_at).toISOString(),
  createdAt: new Date(row.created_at).toISOString(),
  mailAt: row.mail_at ? new Date(row.mail_at).toISOString() : null,
  mail: mailStateOf(row),
  resends: row.resends ?? 0,
})

const personName = (user) => [user?.profile?.lastName, user?.profile?.firstName].filter(Boolean).join(' ')

/** Лист із посиланням → у чергу (server/outbox.js). → 'queued' | 'off' (листа не буде — посилання показати тому, хто запрошує). */
async function mailInvite(network, user, row, token) {
  if (mailMode() === 'off') return 'off'
  const names = new Map(places(network).map((p) => [p.id, p.name]))
  const role = rolesOf(network).find((r) => r.key === row.preset)?.label ?? ''
  const letter = inviteLetter({
    inviter: mailText(personName(user)),
    network: network.named === false ? '' : mailText(network.name),
    places: mailText((row.store_ids ?? []).map((id) => names.get(id)).filter(Boolean).join(', '), 120),
    role: mailText(role),
    url: `${appUrl()}/#/join?invite=${encodeURIComponent(token)}`,
    expiresAt: row.expires_at,
  })
  await enqueueMail({ to: row.email, kind: 'invite', ref: `invite:${row.id}`, ...letter })
  await pool.query('UPDATE invites SET mail_at = now() WHERE id = $1', [row.id])
  return 'queued'
}

// стан останнього листа кожного запрошення
const WITH_MAIL = `SELECT i.*, m.id AS mail_id, m.sent_at AS mail_sent_at, m.failed_at AS mail_failed_at, m.error AS mail_error
  FROM invites i
  LEFT JOIN LATERAL (SELECT id, sent_at, failed_at, error FROM mail_outbox WHERE ref = 'invite:' || i.id ORDER BY id DESC LIMIT 1) m ON true`

// акаунт працівника, чиєї мережі вже немає (видалили до 2026-12-13, коли працівники ще лишались): пошту не тримає (аудит 2026-12-13)
const ORPHAN_STAFF = `staff_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM records r WHERE r.collection = 'networks' AND r.id = users.staff_of AND NOT r.deleted)`
// пошта зайнята — лише підтвердженим акаунтом (недороблена реєстрація без коду пошту не тримає) і не працівником видаленої мережі
const emailTaken = async (db, email) =>
  (await db.query(`SELECT 1 FROM users WHERE email = $1 AND email_verified_at IS NOT NULL AND NOT (${ORPHAN_STAFF})`, [email])).rowCount > 0

/**
 * POST /api/members/invite { networkId, lastName, firstName, middleName, email, storeIds, preset } → { invite, mail } (+ token, лише
 * коли пошту не налаштовано). mail: 'queued' — лист у черзі; 'off' — пошту не налаштовано, посилання треба передати самому.
 * Людина — до 5 запрошень за добу, мережа — до 30 за годину (щоб через EBox не слали листи на будь-які адреси).
 * preset — роль мережі («seller» … чи своя, lib/rules rolesOf) або null (без доступу — правила потім). Довірений дає лише те,
 * що має сам. Пошта вже є в EBox — відмова (акаунт працівника — новий, лише для цієї мережі). Попереднє посилання на цю
 * пошту в цій мережі перестає діяти.
 */
export async function createInvite({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  assertManager(network, user)
  const lastName = clean(body?.lastName)
  const firstName = clean(body?.firstName)
  const middleName = clean(body?.middleName)
  const email = normalizeEmail(body?.email)
  if (!lastName) throw new ApiError(400, 'Введіть прізвище', { field: 'lastName' })
  if (!firstName) throw new ApiError(400, 'Введіть ім’я', { field: 'firstName' })
  if (!EMAIL_RE.test(email)) throw new ApiError(400, 'Перевірте пошту', { code: 'BAD_EMAIL', field: 'email' })
  if (await emailTaken(pool, email)) throw new ApiError(409, 'Ця пошта вже зареєстрована в EBox — вкажіть іншу пошту працівника', { code: 'EMAIL_TAKEN', field: 'email' })
  const known = new Set(places(network).map((p) => p.id))
  const storeIds = [...new Set((Array.isArray(body?.storeIds) ? body.storeIds : []).map(String))].filter((id) => known.has(id))
  if (!storeIds.length) throw new ApiError(400, 'Виберіть, де людина працюватиме', { code: 'NO_PLACES', field: 'storeIds' })
  const preset = rolesOf(network).some((p) => p.key === body?.preset) ? body.preset : null
  // з бази (переживає перезапуск сервера) і в пам’яті (скасовані запрошення з бази зникають — «скасувати й запросити знову» не обходить)
  const recent = (
    await pool.query(`SELECT count(*)::int AS n, max(created_at) AS last FROM invites WHERE created_by = $1 AND created_at > now() - interval '1 day'`, [user.id])
  ).rows[0]
  const wait = recent?.last ? INVITE_GAP_MS - (Date.now() - new Date(recent.last).getTime()) : 0
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000)
    throw Object.assign(new ApiError(429, `Наступне запрошення — через ${seconds} с`, { code: 'TOO_SOON' }), { retryAfter: seconds })
  }
  if ((recent?.n ?? 0) >= INVITES_PER_DAY || overLimit(`invite-user:${user.id}`, INVITES_PER_DAY, 24 * HOUR)) {
    throw new ApiError(429, `Сьогодні ви вже запросили ${INVITES_PER_DAY} людей. Наступних — завтра.`, { code: 'TOO_MANY_REQUESTS' })
  }
  if (overLimit(`invite-net:${network.id}`, 30, HOUR)) throw new ApiError(429, 'Забагато запрошень за годину. Спробуйте пізніше.', { code: 'TOO_MANY_REQUESTS' })
  await pool.query('DELETE FROM invites WHERE network_id = $1 AND email = $2 AND used_at IS NULL', [network.id, email])
  const token = randomBytes(24).toString('base64url')
  const { rows } = await pool.query(
    `INSERT INTO invites (hash, id, network_id, created_by, store_ids, preset, email, last_name, first_name, middle_name, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + interval '${LINK_HOURS} hours') RETURNING *`,
    [sha256(token), randomUUID(), network.id, user.id, JSON.stringify(storeIds), preset, email, lastName, firstName, middleName]
  )
  const mail = await mailInvite(network, user, rows[0], token)
  return { invite: inviteOf({ ...rows[0], mail_at: mail === 'queued' ? new Date() : null }), ...(revealLink() ? { token } : {}), mail }
}

/**
 * POST /api/members/invite/resend { networkId, id } → { invite, mail } — «Надіслати лист ще раз»: НОВЕ посилання (у базі лише
 * sha256 — старе не відновити), старе перестає діяти, строк — знову 7 днів. Не частіше раз на 60 с і до 5 разів на добу.
 * «Показати посилання» (show: true, + token) — лише коли пошту не налаштовано (аудит безпеки 2026-12-09).
 */
export async function resendInvite({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  assertManager(network, user)
  const id = String(body?.id ?? '')
  const row = (await pool.query('SELECT * FROM invites WHERE id = $1 AND network_id = $2 AND used_at IS NULL', [id, network.id])).rows[0]
  if (!row || !row.email) throw new ApiError(404, 'Запрошення вже немає', { code: 'NOT_FOUND' })
  const show = (body?.show === true && revealLink()) || mailMode() === 'off'
  if (!show) {
    const wait = row.mail_at ? 60_000 - (Date.now() - new Date(row.mail_at).getTime()) : 0
    if (wait > 0) throw new ApiError(429, `Надіслати ще раз можна через ${Math.ceil(wait / 1000)} с`, { code: 'TOO_SOON' })
    if (overLimit(`invite-resend:${id}`, 5, 24 * HOUR)) throw new ApiError(429, 'Сьогодні лист надсилали вже 5 разів. Спробуйте завтра.', { code: 'TOO_MANY_REQUESTS' })
  }
  if (await emailTaken(pool, row.email)) throw new ApiError(409, 'Ця пошта вже зареєстрована в EBox — скасуйте запрошення й запросіть з іншою поштою', { code: 'EMAIL_TAKEN' })
  const token = randomBytes(24).toString('base64url')
  const fresh = (
    await pool.query(
      `UPDATE invites SET hash = $2, expires_at = now() + interval '${LINK_HOURS} hours', resends = resends + $3 WHERE id = $1 AND used_at IS NULL RETURNING *`,
      [id, sha256(token), show ? 0 : 1]
    )
  ).rows[0]
  if (!fresh) throw new ApiError(404, 'Запрошення вже немає', { code: 'NOT_FOUND' })
  const mail = show ? (mailMode() === 'off' ? 'off' : 'shown') : await mailInvite(network, user, fresh, token)
  const listed = (await pool.query(`${WITH_MAIL} WHERE i.id = $1`, [id])).rows[0]
  return { invite: inviteOf(listed ?? fresh), ...(revealLink() ? { token } : {}), mail }
}

/** GET /api/members/invites?networkId= → { invites } — дійсні посилання мережі (хто ще не створив пароль; скасувати). */
export async function listInvites({ user }, url) {
  const network = await loadNetwork(url.searchParams.get('networkId'))
  assertManager(network, user)
  const { rows } = await pool.query(
    `${WITH_MAIL} WHERE i.network_id = $1 AND i.used_at IS NULL AND i.expires_at > now() AND i.email IS NOT NULL ORDER BY i.created_at DESC`,
    [network.id]
  )
  return { invites: rows.map(inviteOf) }
}

/** POST /api/members/invite/cancel { networkId, id }. */
export async function cancelInvite({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  assertManager(network, user)
  await pool.query('DELETE FROM invites WHERE id = $1 AND network_id = $2 AND used_at IS NULL', [String(body?.id ?? ''), network.id])
  return { ok: true }
}

const LINK_EXPIRED = () => new ApiError(410, 'Посилання вже використано або воно застаріло. Попросіть у власника нове.', { code: 'LINK_EXPIRED' })
// посилання старого вигляду (до 2026-12-01, без ПІБ і пошти) — більше не діють
const usable = (row) => row && !row.used_at && new Date(row.expires_at) > new Date() && row.email
// посилання довіреного діє, лише поки він сам у мережі, довірений і не на паузі (аудит 2026-12-08): звільнили чи забрали право
// «Працівники» — його посилання більше нікого не додають
const inviterActive = (network, row) =>
  row.created_by === network.ownerId ||
  (memberIdsOf(network).includes(row.created_by) && isTrusted(network, row.created_by) && !network.staffAccess?.[row.created_by]?.paused)

const ownerLabel = (row) => {
  const p = row?.profile ?? {}
  const initials = [p.firstName, p.middleName].filter(Boolean).map((x) => `${x.trim()[0]}.`).join(' ')
  return [p.lastName, initials].filter(Boolean).join(' ').trim()
}

/** GET /api/members/invite?token= (без входу) → { network, owner, stores, expiresAt, lastName, firstName, middleName, email }. */
export async function inviteInfo(token) {
  const row = (await pool.query('SELECT * FROM invites WHERE hash = $1', [sha256(String(token ?? ''))])).rows[0]
  if (!usable(row)) throw LINK_EXPIRED()
  const network = await loadNetwork(row.network_id)
  if (!inviterActive(network, row)) throw LINK_EXPIRED()
  const owner = (await pool.query('SELECT profile FROM users WHERE id = $1', [network.ownerId])).rows[0]
  const names = new Map(places(network).map((p) => [p.id, p.name]))
  const { lastName, firstName, middleName, email, expiresAt } = inviteOf(row)
  return {
    network: network.named === false ? null : network.name,
    owner: ownerLabel(owner),
    stores: (row.store_ids ?? []).map((id) => names.get(id)).filter(Boolean),
    expiresAt,
    lastName,
    firstName,
    middleName,
    email,
  }
}

/**
 * Правила з посилання — за місцем роботи й роллю (src/lib/rules.js workplaceRules, рішення власника 2026-12-03): роль у вибраних
 * магазинах; на складі — та її частина, що стосується складу (роль з обліком — працює на складі; без обліку — лише бачить залишки
 * складу свого магазину). Не власник запрошував — лише те, що має сам (grantedRules: і точки, і перелік складів із залишками).
 */
function rulesFromInvite(network, row) {
  const full = { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] }
  // роль мережі (базова чи своя) — як вона є зараз; роль видалили — без доступу, правила потім
  const role = rolesOf(full).find((p) => p.key === row.preset) ?? null
  const asked = { v: 2, network: {}, locations: workplaceRules(full, row.store_ids ?? [], role) }
  if (row.created_by === network.ownerId) return asked
  return grantedRules({ before: { v: 2, network: {}, locations: {} }, after: normalizeRules(asked, full), mine: normalizeRules(network.memberPermissions?.[row.created_by], full) })
}

/**
 * POST /api/members/join { token, password, device } (без входу) → { token, sessionId, user, networkId, storeId }.
 * Людина з посилання створює пароль: акаунт працівника з ПІБ і поштою з посилання (users.staff_of = мережа), одразу в мережі
 * з роллю посилання й увійшла на цьому пристрої. Посилання одноразове: використане — більше не діє.
 */
export async function acceptInvite(body) {
  validatePassword(body?.password)
  const hash = sha256(String(body?.token ?? ''))
  // хто запрошував — ще може запрошувати (до транзакції: мережу читаємо окремим запитом)
  const pending = (await pool.query('SELECT network_id, created_by FROM invites WHERE hash = $1', [hash])).rows[0]
  if (pending && !inviterActive(await loadNetwork(pending.network_id).catch(() => ({ ownerId: null })), pending)) throw LINK_EXPIRED()
  const client = await pool.connect()
  let row
  let account
  let session
  try {
    await client.query('BEGIN')
    row = (await client.query('SELECT * FROM invites WHERE hash = $1 FOR UPDATE', [hash])).rows[0]
    if (!usable(row)) throw LINK_EXPIRED()
    if (await emailTaken(client, row.email)) {
      throw new ApiError(409, 'Ця пошта вже зареєстрована в EBox. Попросіть власника нове посилання з іншою поштою.', { code: 'EMAIL_TAKEN' })
    }
    // недороблена реєстрація з цією поштою (код так і не ввели) — прибрати: посилання з листа доводить, чия це пошта
    await client.query('DELETE FROM users WHERE email = $1 AND email_verified_at IS NULL', [row.email])
    // і акаунт працівника видаленої мережі з цією поштою (emailTaken його не рахує) — разом із його кошиками й запитами
    const orphans = (await client.query(`SELECT id FROM users WHERE email = $1 AND ${ORPHAN_STAFF}`, [row.email])).rows.map((r) => r.id)
    if (orphans.length) {
      await client.query("DELETE FROM records WHERE collection = 'carts' AND split_part(id, ':', 1) = ANY($1::text[])", [orphans])
      await client.query('DELETE FROM staff_requests WHERE staff_id = ANY($1::text[])', [orphans])
      await client.query('DELETE FROM workplaces WHERE user_id = ANY($1::text[])', [orphans])
      await client.query('DELETE FROM users WHERE id = ANY($1::text[])', [orphans])
    }
    const id = randomUUID()
    const profile = { lastName: row.last_name, firstName: row.first_name, middleName: row.middle_name ?? '', avatarUrl: '' }
    account = (
      // пошта підтверджена: посилання прийшло на неї (власник 2026-12-08)
      await client.query('INSERT INTO users (id, email, password_hash, profile, staff_of, email_verified_at) VALUES ($1, $2, $3, $4, $5, now()) RETURNING *', [
        id,
        row.email,
        await hashPassword(body.password),
        JSON.stringify(profile),
        row.network_id,
      ])
    ).rows[0]
    await client.query('UPDATE invites SET used_at = now(), used_by = $2 WHERE hash = $1', [hash, id])
    session = await createSession(client, id, body?.device)
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  try {
    // свіжа мережа під замком: двоє приймають запрошення одночасно — обидва в memberIds
    await updateNetwork(row.network_id, row.created_by, (network) => ({
      ...network,
      memberIds: [...new Set([...memberIdsOf(network), account.id])],
      memberPermissions: { ...(network.memberPermissions ?? {}), [account.id]: rulesFromInvite(network, row) },
    }))
  } catch (err) {
    // мережі вже немає чи не вдалося записати — акаунта без мережі не лишаємо, посилання знову дійсне
    await pool.query('DELETE FROM users WHERE id = $1', [account.id]).catch(() => {})
    await pool.query('UPDATE invites SET used_at = NULL, used_by = NULL WHERE hash = $1', [hash]).catch(() => {})
    throw err
  }
  return { ...session, user: toAccount(account), networkId: row.network_id, storeId: (row.store_ids ?? [])[0] ?? null }
}

/* ---------- призупинити, відновити, звільнити, вийти ---------- */

/**
 * Прибрати людину з мережі (звільнили чи вийшла сама). Акаунт працівника ЦІЄЇ мережі (users.staff_of) — видаляємо цілком
 * (рішення власника 2026-12-01): входи, кошики, запити, ключ КЕП. Ім’я лишається в чеках і журналі (там записане текстом).
 * Ключ касира при звільненні видаляється повністю й у старих акаунтів (власник 2026-12-10: «при увольнение ключ тоже полностью
 * удаляется») — крім тих, у кого своя мережа: там цей ключ — ключ його власної організації.
 */
async function removeMember(network, userId, actorId) {
  // відкриті зміни, які підписує ключ цієї людини, — спершу закрити (потім ключа не буде, і каса стане; власник 2026-12-12)
  // (Z-звіт у ДПС — секунди: ДО замка; запис мережі — потім, зі свіжого читання, щоб не затерти чужі зміни за цей час)
  await closeShiftsSignedBy(network, null, { userId })
  await updateNetwork(network.id, actorId, (fresh) => {
    const { [userId]: _p, ...memberPermissions } = fresh.memberPermissions ?? {}
    const { [userId]: _a, ...staffAccess } = fresh.staffAccess ?? {}
    const ownKeySigners = (fresh.ownKeySigners ?? []).filter((id) => id !== userId)
    return { ...fresh, memberIds: memberIdsOf(fresh).filter((id) => id !== userId), memberPermissions, staffAccess, ownKeySigners }
  })
  await pool.query('DELETE FROM staff_requests WHERE staff_id = $1 AND network_id = $2', [userId, network.id])
  await pool.query('DELETE FROM cashier_key_requests WHERE user_id = $1 AND network_id = $2', [userId, network.id])
  await pool.query('DELETE FROM day_requests WHERE user_id = $1 AND network_id = $2', [userId, network.id])
  await (await import('./shift-swaps.js')).forgetPerson(network, userId)
  forgetRestrictions(userId)
  const staff = (await pool.query('SELECT staff_of FROM users WHERE id = $1', [userId])).rows[0]
  if (staff?.staff_of === network.id) return deleteStaffAccount(userId)
  const ownsNetwork = (await pool.query("SELECT 1 FROM records WHERE collection = 'networks' AND data->>'ownerId' = $1 AND NOT deleted LIMIT 1", [userId])).rows.length > 0
  if (!ownsNetwork) await pool.query('DELETE FROM kep_orgs WHERE user_id = $1', [userId])
}

/** Акаунт працівника — геть: входи й ключ КЕП (каскадом), кошики, запити, робочі місця, а тоді сам акаунт. */
async function deleteStaffAccount(userId) {
  await pool.query("DELETE FROM records WHERE collection = 'carts' AND id LIKE $1", [`${userId}:%`])
  await pool.query('DELETE FROM staff_requests WHERE staff_id = $1', [userId])
  await pool.query('DELETE FROM workplaces WHERE user_id = $1', [userId]).catch(() => {})
  await pool.query('DELETE FROM users WHERE id = $1', [userId])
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
  await updateNetwork(network.id, user.id, (fresh) => {
    if (!memberIdsOf(fresh).includes(userId)) return null // тим часом прибрали з мережі
    const access = fresh.staffAccess ?? {}
    const { paused: _p, ...rest } = access[userId] ?? {}
    return { ...fresh, staffAccess: { ...access, [userId]: status === 'paused' ? { ...rest, paused: true } : rest } }
  })
  forgetRestrictions(userId)
  return { ok: true }
}

/** POST /api/members/leave { networkId } — людина сама виходить із чужої мережі (як звільнення). */
export async function leaveNetwork({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (network.ownerId === user.id) throw new ApiError(400, 'Власник не може вийти зі своєї мережі', { code: 'OWNER' })
  if (user.staff_of === network.id) throw new ApiError(400, 'Звільнити працівника може лише власник', { code: 'STAFF' })
  if (!memberIdsOf(network).includes(user.id)) return { ok: true }
  await removeMember(network, user.id, user.id)
  return { ok: true }
}

/* ---------- робочий час і «лише перегляд» ---------- */

/**
 * Графіки людини в мережі (src/lib/work-hours.js staffSchedules): у кожній її точці — свій графік у цій точці
 * (staffAccess[id].hoursAt) або графік точки (network.hours / item.hours; рішення власника 2026-12-04 — загального графіка
 * працівників більше немає).
 */
export function placesOf(network, userId) {
  const rules = normalizeRules(network.memberPermissions?.[userId], { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] })
  return Object.entries(rules.locations ?? {}).filter(([, r]) => r && Object.values(r).some(Boolean)).map(([id]) => id)
}
const schedulesOf = (network, userId) => staffSchedules(network, userId, placesOf(network, userId))

/**
 * Робочий час ПО ТОЧКАХ (рішення власника 2026-12-04: «час людини — на кожному магазині окремо»): { all, closed } — all: зараз
 * не можна ніде (уся мережа — лише перегляд), closed — точки, де зараз неробочий час (там лише перегляд; в інших — працює).
 * «Дозволити сьогодні» — можна всюди. Людина без точок (лише правила мережі) — за графіками всіх точок мережі, як раніше.
 */
function hoursState(network, userId, now = clockIn(TZ)) {
  const allowUntil = network.staffAccess?.[userId]?.allowUntil
  if (allowUntil && new Date(allowUntil) > new Date()) return { all: false, closed: [] }
  const places = placesOf(network, userId)
  // графік за датами (вихідний, відпустка, день у двох точках — staffAccess[id].dates, власник 2026-12-13; постійний графік 2/2, 5/2 — plans): є записи на
  // вчора, сьогодні чи завтра — перевіряємо по днях; інакше — як раніше, за тижнем
  if (now.date && hasDatesAround(network, userId, now.date)) {
    const list = places.length ? places : [...(network.stores ?? []), ...(network.warehouses ?? [])].map((p) => p.id)
    const closed = list.filter((id) => !isOpenOn(network, userId, places, id, now))
    return places.length ? { all: closed.length === places.length, closed } : { all: list.length > 0 && closed.length === list.length, closed: [] }
  }
  if (!places.length) return { all: !isOpenAny(staffSchedules(network, userId, []), now.weekday, now.minutes), closed: [] }
  const closed = places.filter((id) => !isOpenAny(staffSchedules(network, userId, [id]), now.weekday, now.minutes))
  return { all: closed.length === places.length, closed }
}

/**
 * Чи діє обмеження на дію в мережі (server/api.js, server/sync.js): restricted — з restrictionsOf; places — точки, яких дія
 * стосується (каса — магазин, документ — його точки; немає — дія на всю мережу: товари, покупці…). Уся мережа «лише перегляд» —
 * завжди; закриті лише деякі точки — коли дія торкається хоч однієї з них.
 */
export function limitedAt(restricted, networkId, places = []) {
  const r = networkId ? restricted?.[networkId] : null
  if (!r) return null
  if (!r.closed) return r
  return places.some((id) => r.closed.includes(id)) ? r : null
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
    if (data.staffAccess?.[user.id]?.paused) {
      result[id] = { code: 'STAFF_PAUSED', message: 'Вашу роботу призупинено власником бізнесу' }
      continue
    }
    const hours = hoursState(data, user.id, clock)
    if (hours.all) {
      // «Тимчасово не працює» (власник 2026-12-16) — так і кажемо, з останнім днем, якщо він є (початок тексту читає
      // плашка src/components/out-of-hours.jsx)
      const away = awayOn(data, user.id, clock.date)
      if (away) {
        const until = away.to ? ` до ${Number(away.to.slice(8))}.${away.to.slice(5, 7)}${away.to.slice(0, 4) === clock.date.slice(0, 4) ? '' : `.${away.to.slice(0, 4)}`}` : ''
        result[id] = { code: 'OUT_OF_HOURS', message: `Зараз неробочий час. Ви тимчасово не працюєте${until}.` }
        continue
      }
      const next = data.staffAccess?.[user.id]?.dates || data.staffAccess?.[user.id]?.away || data.staffAccess?.[user.id]?.plans
        ? nextShiftStart(data, user.id, placesOf(data, user.id), clock)
        : nextOpening(schedulesOf(data, user.id).filter(Boolean), clock.weekday, clock.minutes)
      result[id] = { code: 'OUT_OF_HOURS', message: next ? `Зараз неробочий час. Робота — ${next}.` : 'Зараз неробочий час.' }
      continue
    }
    free = true
    // частина точок закрита: там — лише перегляд (closed), решта працює
    if (hours.closed.length) {
      const names = hours.closed.map((pid) => [...(data.stores ?? []), ...(data.warehouses ?? [])].find((p) => p.id === pid)?.name).filter(Boolean)
      result[id] = { code: 'OUT_OF_HOURS', closed: hours.closed, message: `Зараз неробочий час${names.length ? `: ${names.join(', ')}` : ''}.` }
    }
  }
  const limited = Object.values(result).filter((r) => !r.closed)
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
  // власнику — одразу («живий» канал), а не за 30 с
  await announceScopes([`user:${network.ownerId}`])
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
    // неробочий час — до кінця сьогоднішнього дня за Києвом (як «Дозволити працювати сьогодні»); призупинено — відновити
    const until = new Date(Date.now() + (24 * 60 - clockIn(TZ).minutes) * 60000 - 60000).toISOString()
    await updateNetwork(network.id, user.id, (fresh) => {
      if (!memberIdsOf(fresh).includes(userId)) return null
      const access = fresh.staffAccess ?? {}
      const mine = access[userId] ?? {}
      const { paused: _p, ...rest } = mine
      return { ...fresh, staffAccess: { ...access, [userId]: row.kind === 'paused' ? rest : { ...mine, allowUntil: until } } }
    })
  }
  forgetRestrictions(userId)
  const { rows } = await pool.query('UPDATE staff_requests SET status = $3, answered_at = now() WHERE staff_id = $1 AND network_id = $2 RETURNING *', [userId, network.id, allow ? 'approved' : 'declined'])
  // працівнику (відповідь) і іншим пристроям власника (запит зникає) — одразу
  await announceScopes([`user:${userId}`, `user:${user.id}`])
  return { request: requestOf(rows[0]) }
}

/* ---------- перехід зі старої моделі (працівників створював власник) ---------- */

/**
 * Один раз після оновлення (повторно — нічого): акаунти працівників старої моделі (kind = 'staff') стають акаунтами працівників
 * нової (users.staff_of — мережа роботодавця). Призупинений — призупинено в мережі роботодавця; звільнений — уже не в мережах.
 * Ще не входив (пароля немає) — акаунт-заготовку видалено й прибрано з мереж: власник надішле нове посилання.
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
    else {
      const employer = nets.find(({ data }) => data.ownerId === person.employer_id)?.data.id ?? null
      await pool.query("UPDATE users SET kind = 'owner', employer_id = NULL, status = 'active', invite_hash = NULL, invite_expires = NULL, staff_of = $2 WHERE id = $1", [person.id, employer])
    }
  }
  console.log(`members: ${staff.length} акаунтів працівників старої моделі переведено`)
}

