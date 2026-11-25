/**
 * «МОЄ РОБОЧЕ МІСЦЕ» (рішення власника 2026-11-25): у якому магазині людина сьогодні продає з цього пристрою.
 *
 *   Комп’ютер магазину — прив’язує власник (network.devices: [{ deviceId, name, storeId, registrarId?, at }]): з нього продають лише
 *   в цьому магазині, хто б не увійшов.
 *   Телефон і неприв’язаний комп’ютер — людина вибирає магазин раз на день серед тих, де має правило «Продавати»; поки в неї
 *   відкрита зміна, змінити не можна.
 *   Мережа магазину (LAN) — зовнішні адреси, з яких працюють його прив’язані комп’ютери (store_lans). Телефон не з неї — за правилом
 *   працівника (memberPermissions[id].outside): allow — нічого; немає (за замовчуванням) — попередження й сповіщення власнику;
 *   deny — продавати не можна. У магазину немає прив’язаного комп’ютера — мережа невідома, не перевіряємо.
 *   Немає правила «Продавати» в магазині — «Попросити доступ на сьогодні»: власник дозволяє — правила копіюються з магазину, де
 *   людина продає, до кінця дня (locations[id].until, src/lib/rules.js).
 *
 * Перевіряє сервер: каса (server/cash.js) без цього не відкриє зміну й не проведе чек.
 */
import { randomUUID } from 'node:crypto'

import { ApiError, toAccount } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { writeServerRecords } from './sync.js'
import { lanOf } from './terminals.js'
import { normalizeRules, presetRules, RULE_PRESETS } from '../src/lib/rules.js'
import { formatShortName } from '../src/lib/user-name.js'
import { clockIn } from '../src/lib/work-hours.js'

const TZ = 'Europe/Kyiv'
const LAN_DAYS = 14

export const WORKPLACE_SCHEMA = `
-- де людина сьогодні продає з пристрою (server/workplace.js); day — за Києвом
CREATE TABLE IF NOT EXISTS workplaces (
  user_id    text NOT NULL,
  device_id  text NOT NULL,
  network_id text NOT NULL,
  store_id   text NOT NULL,
  day        date NOT NULL,
  inside     boolean,
  device     jsonb NOT NULL DEFAULT '{}',
  started_at timestamptz NOT NULL DEFAULT now(),
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id, network_id)
);
CREATE INDEX IF NOT EXISTS workplaces_network ON workplaces(network_id, day);
-- зовнішні адреси прив’язаних комп’ютерів магазину — «мережа магазину»
CREATE TABLE IF NOT EXISTS store_lans (
  network_id text NOT NULL,
  store_id   text NOT NULL,
  lan        text NOT NULL,
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, store_id, lan)
);
-- сповіщення власнику: request — просить доступ на сьогодні, outside — почав роботу не в мережі магазину
CREATE TABLE IF NOT EXISTS workplace_notices (
  id          text PRIMARY KEY,
  network_id  text NOT NULL,
  owner_id    text NOT NULL,
  user_id     text NOT NULL,
  store_id    text NOT NULL,
  kind        text NOT NULL,
  reason      text,
  status      text NOT NULL DEFAULT 'pending',
  day         date NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);
CREATE INDEX IF NOT EXISTS workplace_notices_owner ON workplace_notices(owner_id, status);
`

const str = (v, max = 100) => String(v ?? '').trim().slice(0, max)
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
/** Кінець сьогоднішнього дня за Києвом. */
const endOfDay = () => new Date(Date.now() + (24 * 60 - clockIn(TZ).minutes) * 60000 - 60000).toISOString()
const nameOf = (row) => formatShortName(toAccount(row))

/* ---------- пристрій, магазин, права ---------- */

const devices = new Map() // sessionId → { deviceId, name, type } (сеанс пристрою не змінюється)

/** Пристрій, з якого увійшли (записано під час входу). Без id — сам сеанс. */
async function deviceOf({ sessionId }) {
  if (devices.has(sessionId)) return devices.get(sessionId)
  const row = (await pool.query('SELECT device FROM sessions WHERE id = $1', [sessionId])).rows[0]
  const d = row?.device ?? {}
  const device = { id: d.deviceId || `session:${sessionId}`, name: d.deviceName || 'Пристрій', type: d.deviceType || 'desktop' }
  if (devices.size > 5000) devices.clear()
  devices.set(sessionId, device)
  return device
}

const boundOf = (network, deviceId) => (network.devices ?? []).find((d) => d.deviceId === deviceId) ?? null

function accessIn(network, userId) {
  const owner = network.ownerId === userId
  if (!owner && !(network.memberIds ?? []).includes(userId)) throw new ApiError(403, 'Немає доступу до цієї мережі', { code: 'FORBIDDEN' })
  const rules = owner ? null : normalizeRules(network.memberPermissions?.[userId], network)
  return { owner, rules, sells: (storeId) => owner || Boolean(rules.locations[storeId]?.sell), policy: owner ? 'allow' : (rules.outside ?? 'notify') }
}

const storeOf = (network, storeId) => (network.stores ?? []).find((s) => s.id === storeId) ?? null

/** Чи пристрій у мережі магазину: true / false / null — мережа магазину невідома. */
async function insideOf(networkId, storeId, ip) {
  const { rows } = await pool.query(`SELECT lan FROM store_lans WHERE network_id = $1 AND store_id = $2 AND seen_at > now() - interval '${LAN_DAYS} days'`, [networkId, storeId])
  if (!rows.length) return null
  return rows.some((r) => r.lan === lanOf(ip))
}

/** Прив’язаний комп’ютер на зв’язку — запам’ятати мережу його магазину. */
async function learnLan(network, storeId, ip) {
  const lan = lanOf(ip)
  if (!lan || lan === 'unknown') return
  await pool.query('INSERT INTO store_lans (network_id, store_id, lan) VALUES ($1, $2, $3) ON CONFLICT (network_id, store_id, lan) DO UPDATE SET seen_at = now()', [network.id, storeId, lan])
  await pool.query(`DELETE FROM store_lans WHERE network_id = $1 AND store_id = $2 AND seen_at < now() - interval '${LAN_DAYS} days'`, [network.id, storeId])
}

/** Сьогоднішнє місце людини на цьому пристрої. */
async function currentOf(userId, deviceId, networkId) {
  return (await pool.query('SELECT *, day::text AS day_text FROM workplaces WHERE user_id = $1 AND device_id = $2 AND network_id = $3 AND day = $4', [userId, deviceId, networkId, today()])).rows[0] ?? null
}

/** Своя відкрита зміна людини в мережі (сама відкрила): { storeId } або null. */
async function ownShift(networkId, userId) {
  const { rows } = await pool.query(
    "SELECT data FROM records WHERE collection = 'shifts' AND NOT deleted AND data->>'networkId' = $1 AND data->>'openedBy' = $2",
    [networkId, userId]
  )
  return rows[0]?.data ?? null
}

const note = (network, storeId, user, text, important = false) =>
  pool.query("INSERT INTO journal (network_id, store_id, at, user_id, user_name, kind, text, important) VALUES ($1, $2, now(), $3, $4, 'sale', $5, $6)", [
    network.id,
    storeId,
    user.id,
    nameOf(user),
    text.slice(0, 500),
    important,
  ])

/** Почати роботу: записати місце; не в мережі магазину — журнал і сповіщення власнику (раз на день за магазин). */
async function record(network, user, device, storeId, inside, notify) {
  const before = await currentOf(user.id, device.id, network.id)
  await pool.query(
    `INSERT INTO workplaces (user_id, device_id, network_id, store_id, day, inside, device) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id, device_id, network_id) DO UPDATE SET store_id = EXCLUDED.store_id, day = EXCLUDED.day, inside = EXCLUDED.inside,
       device = EXCLUDED.device, started_at = now(), seen_at = now()`,
    [user.id, device.id, network.id, storeId, today(), inside, JSON.stringify({ name: device.name, type: device.type })]
  )
  if (before?.store_id === storeId) return
  const store = storeOf(network, storeId)
  if (before) await note(network, storeId, user, `Змінив робоче місце: «${storeOf(network, before.store_id)?.name ?? '—'}» → «${store.name}»`)
  if (inside !== false || !notify) return
  await note(network, storeId, user, `Почав роботу в «${store.name}» не з мережі цього магазину (${device.name})`, true)
  const known = await pool.query("SELECT 1 FROM workplace_notices WHERE kind = 'outside' AND user_id = $1 AND network_id = $2 AND store_id = $3 AND day = $4", [user.id, network.id, storeId, today()])
  if (known.rowCount) return
  await pool.query("INSERT INTO workplace_notices (id, network_id, owner_id, user_id, store_id, kind, day) VALUES ($1, $2, $3, $4, $5, 'outside', $6)", [
    randomUUID(), network.id, network.ownerId, user.id, storeId, today(),
  ])
}

/* ---------- каса ---------- */

/**
 * Перед дією каси: продавати тут із цього пристрою можна? Прив’язаний комп’ютер — лише його магазин; працівник — лише в
 * сьогоднішньому місці й за правилом «не в мережі магазину». Місця ще немає (старий інтерфейс) — записуємо саме.
 */
export async function requireWorkplace(who, network, storeId, registrarId = null) {
  const device = await deviceOf(who)
  const bound = boundOf(network, device.id)
  if (bound && storeOf(network, bound.storeId) && bound.storeId !== storeId) {
    throw new ApiError(403, `Цей комп’ютер — лише для «${storeOf(network, bound.storeId).name}»`, { code: 'BOUND' })
  }
  // комп’ютер прив’язано до однієї каси (і вона ще є) — лише вона
  const registrars = (network.prro?.units ?? []).find((u) => u.storeId === storeId)?.registrars ?? []
  if (bound?.registrarId && registrarId && registrarId !== bound.registrarId && registrars.some((r) => r.id === bound.registrarId && !r.closed)) {
    throw new ApiError(403, 'Цей комп’ютер прив’язано до іншої каси', { code: 'BOUND' })
  }
  const access = accessIn(network, who.user.id)
  if (access.owner || !access.sells(storeId)) return // не продає тут — відмовить сама каса
  const inside = bound ? true : await insideOf(network.id, storeId, who.ip)
  if (inside === false && access.policy === 'deny') throw new ApiError(403, 'Продавати можна лише в мережі цього магазину', { code: 'OUTSIDE' })
  const current = await currentOf(who.user.id, device.id, network.id)
  if (current && current.store_id !== storeId) {
    throw new ApiError(409, `Сьогодні ви працюєте в «${storeOf(network, current.store_id)?.name ?? 'іншому магазині'}» — спершу змініть робоче місце`, { code: 'OTHER_WORKPLACE' })
  }
  if (!current) await record(network, who.user, device, storeId, inside, access.policy === 'notify')
  else if (Date.now() - new Date(current.seen_at).getTime() > 60000) {
    await pool.query('UPDATE workplaces SET seen_at = now() WHERE user_id = $1 AND device_id = $2 AND network_id = $3', [who.user.id, device.id, network.id])
  }
}

/* ---------- API ---------- */

/**
 * GET /api/workplace?networkId → { day, bound: { storeId, registrarId } | null, current: { storeId, startedAt, inside } | null,
 *   shift: { storeId } | null, stores: [{ storeId, inside }], requests: [{ storeId, status }] }
 * Прив’язаний комп’ютер заодно оновлює мережу свого магазину.
 */
export async function state(who, url) {
  const network = await loadNetwork(url.searchParams.get('networkId'))
  const access = accessIn(network, who.user.id)
  const device = await deviceOf(who)
  const bound = boundOf(network, device.id)
  if (bound && storeOf(network, bound.storeId)) await learnLan(network, bound.storeId, who.ip)
  const current = await currentOf(who.user.id, device.id, network.id)
  if (current) await pool.query('UPDATE workplaces SET seen_at = now() WHERE user_id = $1 AND device_id = $2 AND network_id = $3', [who.user.id, device.id, network.id])
  const stores = []
  for (const s of network.stores ?? []) {
    if (access.sells(s.id)) stores.push({ storeId: s.id, inside: bound?.storeId === s.id ? true : await insideOf(network.id, s.id, who.ip) })
  }
  const shift = access.owner ? null : await ownShift(network.id, who.user.id)
  const requests = access.owner
    ? []
    : (await pool.query("SELECT store_id, status FROM workplace_notices WHERE kind = 'request' AND user_id = $1 AND network_id = $2 AND day = $3 ORDER BY created_at", [who.user.id, network.id, today()])).rows
  return {
    day: today(),
    policy: access.policy,
    bound: bound ? { storeId: bound.storeId, registrarId: bound.registrarId ?? null, name: bound.name } : null,
    current: current ? { storeId: current.store_id, startedAt: current.started_at, inside: current.inside } : null,
    shift: shift ? { storeId: shift.storeId } : null,
    stores,
    requests: requests.map((r) => ({ storeId: r.store_id, status: r.status })),
  }
}

/** POST /api/workplace/start { networkId, storeId, confirmed? } → { current }; CONFIRM_OUTSIDE — спершу спитати людину. */
export async function start(who, body) {
  const network = await loadNetwork(body?.networkId)
  const storeId = str(body?.storeId)
  const store = storeOf(network, storeId)
  if (!store) throw new ApiError(404, 'Магазин не знайдено', { code: 'NOT_FOUND' })
  const access = accessIn(network, who.user.id)
  if (!access.sells(storeId)) throw new ApiError(403, 'Ви не продаєте в цьому магазині', { code: 'FORBIDDEN' })
  const device = await deviceOf(who)
  const bound = boundOf(network, device.id)
  if (bound && storeOf(network, bound.storeId) && bound.storeId !== storeId) {
    throw new ApiError(403, `Цей комп’ютер — лише для «${storeOf(network, bound.storeId).name}»`, { code: 'BOUND' })
  }
  if (!access.owner) {
    const shift = await ownShift(network.id, who.user.id)
    if (shift && shift.storeId !== storeId) {
      throw new ApiError(409, `Спершу закрийте зміну в «${storeOf(network, shift.storeId)?.name ?? 'іншому магазині'}»`, { code: 'SHIFT_OPEN' })
    }
  }
  const inside = bound ? true : await insideOf(network.id, storeId, who.ip)
  if (inside === false && access.policy === 'deny') throw new ApiError(403, `Продавати в «${store.name}» можна лише в мережі цього магазину`, { code: 'OUTSIDE' })
  if (inside === false && access.policy === 'notify' && body?.confirmed !== true) {
    throw new ApiError(409, `Ви не в мережі магазину «${store.name}»`, { code: 'CONFIRM_OUTSIDE' })
  }
  await record(network, who.user, device, storeId, inside, access.policy === 'notify')
  return { current: { storeId, startedAt: new Date().toISOString(), inside } }
}

/** POST /api/workplace/request { networkId, storeId, reason } → { status } — «Попросити доступ на сьогодні». */
export async function request(who, body) {
  const network = await loadNetwork(body?.networkId)
  const storeId = str(body?.storeId)
  const store = storeOf(network, storeId)
  if (!store) throw new ApiError(404, 'Магазин не знайдено', { code: 'NOT_FOUND' })
  const access = accessIn(network, who.user.id)
  if (access.sells(storeId)) throw new ApiError(409, 'Ви вже можете тут працювати', { code: 'ALREADY_ALLOWED' })
  const pending = (await pool.query("SELECT id FROM workplace_notices WHERE kind = 'request' AND status = 'pending' AND user_id = $1 AND network_id = $2 AND store_id = $3 AND day = $4", [who.user.id, network.id, storeId, today()])).rows[0]
  const reason = str(body?.reason, 200)
  if (pending) await pool.query('UPDATE workplace_notices SET reason = $2, created_at = now() WHERE id = $1', [pending.id, reason])
  else {
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM workplace_notices WHERE kind = 'request' AND user_id = $1 AND day = $2", [who.user.id, today()])
    if (rows[0].n >= 10) throw new ApiError(429, 'Забагато запитів за день', { code: 'TOO_MANY' })
    await pool.query("INSERT INTO workplace_notices (id, network_id, owner_id, user_id, store_id, kind, reason, day) VALUES ($1, $2, $3, $4, $5, 'request', $6, $7)", [
      randomUUID(), network.id, network.ownerId, who.user.id, storeId, reason, today(),
    ])
  }
  return { status: 'pending' }
}

/** GET /api/workplace/notices → { notices: [{ id, kind, userId, name, networkId, network, storeId, store, reason, createdAt }] } — власнику. */
export async function notices({ user }) {
  // запит — лише на сьогодні; вчорашній без відповіді вже не потрібен
  const { rows } = await pool.query(
    `SELECT n.*, u.profile, u.email, u.created_at AS user_created, r.data AS network FROM workplace_notices n
       JOIN users u ON u.id = n.user_id JOIN records r ON r.collection = 'networks' AND r.id = n.network_id AND NOT r.deleted
     WHERE n.owner_id = $1 AND n.status = 'pending' AND (n.kind <> 'request' OR n.day = $2) AND n.created_at > now() - interval '14 days'
     ORDER BY n.created_at DESC LIMIT 50`,
    [user.id, today()]
  )
  const fullName = (p = {}) => [p.lastName, p.firstName].filter(Boolean).join(' ').trim() || 'Працівник'
  return {
    notices: rows
      .filter((r) => r.network?.ownerId === user.id && storeOf(r.network, r.store_id))
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        userId: r.user_id,
        name: fullName(r.profile ?? {}),
        networkId: r.network_id,
        network: r.network.name,
        storeId: r.store_id,
        store: storeOf(r.network, r.store_id).name,
        reason: r.reason ?? '',
        createdAt: new Date(r.created_at).toISOString(),
      })),
  }
}

/** Правила для тимчасового доступу: як у магазині, де людина продає (немає — набір «Продавець»), до кінця дня. */
function temporaryRules(network, userId) {
  const rules = normalizeRules(network.memberPermissions?.[userId], network)
  const source = (network.stores ?? []).map((s) => rules.locations[s.id]).find((r) => r?.sell && !r.until)
  const base = source ?? presetRules(RULE_PRESETS.find((p) => p.key === 'seller'), 'stores')
  return { ...base, until: endOfDay() }
}

/** POST /api/workplace/answer { id, action: 'allow' | 'decline' | 'seen' } → { ok } (власник мережі). */
export async function answer({ user }, body) {
  const row = (await pool.query("SELECT *, day::text AS day_text FROM workplace_notices WHERE id = $1 AND owner_id = $2 AND status = 'pending'", [str(body?.id), user.id])).rows[0]
  if (!row) throw new ApiError(404, 'Запит уже розглянуто', { code: 'NOT_FOUND' })
  const allow = body?.action === 'allow' && row.kind === 'request'
  if (allow) {
    if (row.day_text !== today()) throw new ApiError(409, 'Запит був на інший день', { code: 'OLD' })
    const network = await loadNetwork(row.network_id)
    if (network.ownerId !== user.id || !(network.memberIds ?? []).includes(row.user_id) || !storeOf(network, row.store_id)) throw new ApiError(409, 'Доступу вже не надати: працівника чи магазину немає', { code: 'GONE' })
    const rules = normalizeRules(network.memberPermissions?.[row.user_id], network)
    if (!rules.locations[row.store_id]?.sell) {
      const next = { ...rules, locations: { ...rules.locations, [row.store_id]: temporaryRules(network, row.user_id) } }
      await writeServerRecords([{ collection: 'networks', id: network.id, data: { ...network, memberPermissions: { ...(network.memberPermissions ?? {}), [row.user_id]: next } } }], user.id)
    }
  }
  await pool.query('UPDATE workplace_notices SET status = $2, answered_at = now() WHERE id = $1', [row.id, row.kind === 'outside' ? 'seen' : allow ? 'approved' : 'declined'])
  return { ok: true }
}

/** GET /api/workplace/now?networkId → { people: [{ userId, name, storeId, startedAt, device: { name, type }, inside }] } — хто сьогодні де працює. */
export async function now({ user }, url) {
  const network = await loadNetwork(url.searchParams.get('networkId'))
  const access = accessIn(network, user.id)
  const sees = (storeId) => access.owner || access.rules.network.members || access.rules.network.cash || access.rules.locations[storeId]?.editLocation
  const { rows } = await pool.query(
    'SELECT w.*, u.profile, u.email, u.created_at FROM workplaces w JOIN users u ON u.id = w.user_id WHERE w.network_id = $1 AND w.day = $2 ORDER BY w.started_at',
    [network.id, today()]
  )
  return {
    people: rows
      .filter((r) => sees(r.store_id))
      .map((r) => ({ userId: r.user_id, name: nameOf({ ...r, id: r.user_id }), storeId: r.store_id, startedAt: new Date(r.started_at).toISOString(), device: { name: r.device?.name ?? '', type: r.device?.type ?? 'desktop' }, inside: r.inside })),
  }
}
