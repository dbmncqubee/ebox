/**
 * Запит на вихідний (власник 2026-12-17: «сотрудник в графике мог сам себе просить выходной больничный … сперва как запрос дальше
 * владелец оченивает … если нет может отредактировать и снова преслать на рассмотрение сотруднику а он решит»; варіант A «В календарі»).
 *
 *   працівник просить (вихідний, відпустка, лікарняний, інші години; з … по …; коментар) → status 'owner' — чекає власника;
 *   власник: погодити → графік змінюється сам; відхилити → графік, як був; запропонувати інше → status 'staff' — чекає працівника;
 *   працівник: погодитись → графік змінюється сам; «не потрібно» чи забрати запит → графік, як був.
 *
 * Графік міняється ЛИШЕ коли згодні обоє; відповідь і графік — в одній транзакції. rev росте з кожною зміною запиту: погодитись можна
 * лише з тим, що людина бачить на екрані (інакше 409 — «запит змінився»). Погоджені дні одразу йдуть і в shift_seen, тож окремого
 * «Графік змінено» про них не буде. Сповіщення — пуш на пристрої із «Запитами на вихідний» і дзвіночок, без листів (shift-notices.js).
 */
import { randomUUID } from 'node:crypto'

import { ApiError, toAccount } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { assertRate } from './login-guard.js'
import { placesOf } from './members.js'
import { normalizeRules } from '../src/lib/rules.js'
import { scheduleOf, tell } from './shift-notices.js'
import { announceScopes, writeServer } from './sync.js'
import { agreedTitle, declinedTitle, MAX_COMMENT, MAX_REQUEST_AHEAD, MAX_REQUEST_DAYS, rangeText, REQUEST_KINDS, REQUEST_WANT, wantText, whatText } from '../src/lib/day-request-text.js'
import { addDays, clockIn, putDates, staffDayOf, toMinutes } from '../src/lib/work-hours.js'

const TZ = 'Europe/Kyiv'
const OPEN = "('owner', 'staff')"
const MAX_OPEN = 10 // запитів однієї людини, що чекають відповіді

export const DAY_REQUESTS_SCHEMA = `
-- запит працівника на вихідний (server/day-requests.js). ask і offer — { kind, from, to, shifts?, comment? }: що просить людина й що
-- натомість пропонує власник. status: owner / staff — чия відповідь потрібна; agreed, declined, refused, withdrawn — закрито.
-- first_day, last_day — дні того, що зараз на розгляді
CREATE TABLE IF NOT EXISTS day_requests (
  id         text PRIMARY KEY,
  network_id text NOT NULL,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ask        jsonb NOT NULL,
  offer      jsonb,
  status     text NOT NULL DEFAULT 'owner',
  rev        integer NOT NULL DEFAULT 1,
  first_day  date NOT NULL,
  last_day   date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS day_requests_open ON day_requests(network_id, user_id) WHERE status IN ('owner', 'staff');
`

const CHANGED = () => new ApiError(409, 'Запит уже змінився — подивіться ще раз', { code: 'REQUEST_CHANGED' })
const bad = (message, code = 'BAD_REQUEST') => new ApiError(400, message, { code })

const placesOfNetwork = (network) => [...(network.stores ?? []), ...(network.warehouses ?? [])]
export const namesOfPlaces = (network) => new Map(placesOfNetwork(network).map((p) => [p.id, p.name]))
export const isMember = (network, userId) => network.ownerId !== userId && (network.memberIds ?? []).includes(userId)

/**
 * Хто відповідає на запити графіка: власник і працівники з правилом мережі «Графік» (власник 2026-12-20) — крім самої людини, тих, хто
 * в цій домовленості (except: хто підміняє), і призупинених.
 */
export function deciders(network, except = []) {
  const full = { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] }
  const ids = [network.ownerId]
  for (const id of network.memberIds ?? []) {
    if (network.staffAccess?.[id]?.paused) continue
    if (normalizeRules(network.memberPermissions?.[id], full).network.schedule) ids.push(id)
  }
  return [...new Set(ids)].filter((id) => id && !except.includes(id))
}
export const decides = (network, userId, except = []) => deciders(network, except).includes(userId)
const cap = (text) => text[0].toLocaleUpperCase('uk') + text.slice(1)
export const today = () => clockIn(TZ).date

/** Справжня дата «2026-12-17» (31 лютого — ні). */
export const isDay = (key) => /^\d{4}-\d{2}-\d{2}$/.test(key) && addDays(key, 0) === key
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
export const keysOf = (p) => Array.from({ length: daysBetween(p.from, p.to) }, (_, i) => addDays(p.from, i))

/** Зміни накладаються? (нічна — до ранку наступного дня) */
function overlap(shifts) {
  const spans = shifts.map((s) => [toMinutes(s.from), toMinutes(s.to) <= toMinutes(s.from) ? toMinutes(s.to) + 1440 : toMinutes(s.to)])
  return spans.some((x, i) => spans.some((y, j) => i < j && x[0] < y[1] && y[0] < x[1]))
}

/** Що просять чи пропонують → чисте { kind, from, to, shifts?, comment? }; зіпсоване — відмова зі словами для людини. */
function readProposal(network, userId, body) {
  const kind = String(body?.kind ?? '')
  if (!REQUEST_KINDS.includes(kind)) throw bad('Оберіть, що просите')
  const from = String(body?.from ?? '')
  const to = String(body?.to ?? from)
  if (!isDay(from) || !isDay(to)) throw bad('Оберіть дні')
  if (to < from) throw bad('Останній день раніше за перший')
  if (from < today()) throw bad('Цей день уже минув', 'PAST')
  if (daysBetween(from, to) > MAX_REQUEST_DAYS) throw bad(`Один запит — не більше ${MAX_REQUEST_DAYS} днів`)
  if (to > addDays(today(), MAX_REQUEST_AHEAD)) throw bad('Можна просити не далі ніж на рік уперед')
  const comment = String(body?.comment ?? '').trim().slice(0, MAX_COMMENT)
  const proposal = { kind, from, to, ...(comment ? { comment } : {}) }
  if (kind !== 'work') return proposal
  const mine = placesOf(network, userId)
  const allowed = new Set(mine.length ? mine : placesOfNetwork(network).map((p) => p.id))
  const shifts = (Array.isArray(body?.shifts) ? body.shifts : []).map((s) => ({ at: String(s?.at ?? ''), from: String(s?.from ?? ''), to: String(s?.to ?? '') }))
  const time = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
  if (!shifts.length || shifts.length > 3 || shifts.some((s) => !time(s.from) || !time(s.to) || s.from === s.to)) throw bad('Вкажіть години')
  if (shifts.some((s) => !allowed.has(s.at))) throw bad('Оберіть магазин чи склад, де ви працюєте')
  if (overlap(shifts)) throw bad('Зміни накладаються — одна людина не може бути у двох місцях одночасно')
  return { ...proposal, shifts }
}

const hoursOf = (shifts) => shifts.map((s) => `${s.allDay ? 'allDay' : `${s.from}-${s.to}`}@${s.at}`).sort().join('|')
/** У ці дні графік і так саме такий: вихідний у вихідний, ті самі години там само? */
const changesNothing = (network, userId, p) =>
  keysOf(p).every((key) => {
    const day = staffDayOf(network, userId, placesOf(network, userId), key)
    return day.kind === p.kind && (p.kind !== 'work' || hoursOf(day.shifts) === hoursOf(p.shifts))
  })
const ALREADY = { off: 'у графіку вже вихідний', vacation: 'у графіку вже відпустка', sick: 'у графіку вже лікарняний', work: 'у графіку вже ці години' }

const sameProposal = (a, b) => a.kind === b.kind && a.from === b.from && a.to === b.to && JSON.stringify(a.shifts ?? []) === JSON.stringify(b.shifts ?? [])

export const fullName = (row) => {
  const account = toAccount(row)
  return [account.lastName, account.firstName].filter(Boolean).join(' ').trim() || 'Працівник'
}
const nameOf = async (userId) => {
  const row = (await pool.query('SELECT * FROM users WHERE id = $1', [userId])).rows[0]
  return row ? fullName(row) : 'Працівник'
}

const requestOf = (row, name) => ({
  id: row.id,
  rev: row.rev,
  networkId: row.network_id,
  userId: row.user_id,
  ...(name ? { name } : {}),
  status: row.status,
  ask: row.ask,
  offer: row.offer,
  createdAt: new Date(row.created_at).toISOString(),
  updatedAt: new Date(row.updated_at).toISOString(),
})

/** GET /api/day-requests → { requests } — що чекає відповіді: свої запити й запити людей у своїх мережах (минулі дні — вже ні). */
export async function list({ user }) {
  const { rows } = await pool.query(
    `SELECT q.*, n.data AS net, u.id AS uid, u.email, u.profile FROM day_requests q
       JOIN records n ON n.collection = 'networks' AND n.id = q.network_id AND NOT n.deleted
       JOIN users u ON u.id = q.user_id
      WHERE q.status IN ${OPEN} AND q.last_day >= $2 AND (q.user_id = $1 OR n.data->>'ownerId' = $1 OR n.data->'memberIds' ? $1)
      ORDER BY q.first_day, q.created_at`,
    [user.id, today()]
  )
  // чужі — лише тому, хто на них відповідає (власник, правило «Графік»)
  const seen = rows.filter((r) => r.user_id === user.id || decides(r.net, user.id, [r.user_id]))
  return { requests: seen.map((r) => requestOf(r, r.user_id !== user.id ? fullName({ ...r, id: r.uid }) : null)) }
}

/** Чи чекає вже інший запит людини (чи її прохання підмінити — shift-swaps.js) на котрийсь із цих днів. */
export const ownDaysBusy = async (client, networkId, userId, p, except = '') =>
  (await client.query("SELECT 1 FROM shift_swaps WHERE network_id = $1 AND user_id = $2 AND status IN ('peers', 'owner') AND first_day <= $4 AND last_day >= $3 LIMIT 1", [networkId, userId, p.from, p.to])).rowCount > 0 ||
  (await client.query(`SELECT 1 FROM day_requests WHERE network_id = $1 AND user_id = $2 AND id <> $3 AND status IN ${OPEN} AND first_day <= $5 AND last_day >= $4 LIMIT 1`, [networkId, userId, except, p.from, p.to])).rowCount > 0

/** В одній транзакції під замком цієї людини: два одночасні запити на ті самі дні — лишиться один. */
export async function locked(userId, work) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(4243, hashtext($1))', [userId])
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/** POST /api/day-requests { networkId, kind, from, to, shifts?, comment? } → { request } — працівник просить. */
export async function create({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (!isMember(network, user.id)) throw new ApiError(403, 'Просить працівник мережі', { code: 'FORBIDDEN' })
  if (network.staffAccess?.[user.id]?.paused) throw new ApiError(403, 'Роботу призупинено — зверніться до власника', { code: 'STAFF_PAUSED' })
  const ask = readProposal(network, user.id, body)
  if (changesNothing(network, user.id, ask)) throw bad(`${rangeText(ask.from, ask.to)} ${ALREADY[ask.kind]}`, 'NOTHING_TO_CHANGE')
  assertRate(`day-request:${user.id}`, 30, 60 * 60_000)
  const row = await locked(user.id, async (client) => {
    if (await ownDaysBusy(client, network.id, user.id, ask)) throw new ApiError(409, 'На ці дні запит уже надіслано', { code: 'REQUEST_EXISTS' })
    const open = (await client.query(`SELECT count(*)::int AS n FROM day_requests WHERE network_id = $1 AND user_id = $2 AND status IN ${OPEN} AND last_day >= $3`, [network.id, user.id, today()])).rows[0].n
    if (open >= MAX_OPEN) throw new ApiError(409, 'Забагато запитів чекають відповіді', { code: 'TOO_MANY' })
    return (await client.query('INSERT INTO day_requests (id, network_id, user_id, ask, first_day, last_day) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [randomUUID(), network.id, user.id, JSON.stringify(ask), ask.from, ask.to])).rows[0]
  })
  const asker = await nameOf(user.id)
  for (const to of deciders(network, [user.id]))
    await notify(row, network, {
      to,
      kind: 'ask',
      title: `${asker} просить ${REQUEST_WANT[ask.kind]}`,
      body: [whatText(ask, namesOfPlaces(network)), ask.comment && `«${ask.comment}»`].filter(Boolean).join(' · '),
    })
  await announceScopes([`user:${user.id}`, ...deciders(network, [user.id]).map((id) => `user:${id}`)])
  return { request: requestOf(row) }
}

/** Погоджене → у графік. У транзакції: стан запиту, графік людини й те, що вона «вже знає» (shift_seen). → оновлений запит. */
async function agree(row, network, status) {
  const proposal = row.status === 'staff' ? row.offer : row.ask
  let done = null
  // запис мережі — від імені власника: графік змінюється за його згодою
  await writeServer([], network.ownerId, {
    within: async (client) => {
      done = (await client.query('UPDATE day_requests SET status = $4, rev = rev + 1, updated_at = now() WHERE id = $1 AND status = $2 AND rev = $3 RETURNING *', [row.id, row.status, row.rev, status])).rows[0]
      if (!done) throw CHANGED()
      const fresh = (await client.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1 AND NOT deleted", [network.id])).rows[0]?.data
      if (!fresh || !isMember(fresh, row.user_id)) throw new ApiError(404, 'Людини вже немає в мережі', { code: 'NOT_FOUND' })
      const names = namesOfPlaces(fresh)
      if (proposal.shifts?.some((s) => !names.has(s.at))) throw new ApiError(409, 'Цієї точки вже немає — запропонуйте іншу', { code: 'PLACE_GONE' })
      // запит міг чекати довго: минулі дні не чіпаємо
      const keys = keysOf(proposal).filter((key) => key >= today())
      if (!keys.length) throw bad('Ці дні вже минули', 'PAST')
      const day = proposal.kind === 'work' ? { shifts: proposal.shifts } : { off: proposal.kind }
      const access = fresh.staffAccess ?? {}
      const next = { ...fresh, id: network.id, staffAccess: { ...access, [row.user_id]: putDates(access[row.user_id], Object.fromEntries(keys.map((key) => [key, day])), addDays(today(), -62)) } }
      const known = scheduleOf(next, row.user_id, today())
      const told = Object.fromEntries(keys.filter((key) => key in known).map((key) => [key, known[key]]))
      await client.query('UPDATE shift_seen SET days = days || $3::jsonb WHERE user_id = $1 AND network_id = $2', [row.user_id, network.id, JSON.stringify(told)])
      return { entries: [{ collection: 'networks', id: network.id, data: next }] }
    },
  })
  // у сповіщенні — лише дні, які справді змінено
  return { row: done, proposal: proposal.from < today() ? { ...proposal, from: today() } : proposal }
}

/** Закрити запит без змін у графіку. */
async function close(row, status) {
  const done = (await pool.query('UPDATE day_requests SET status = $4, rev = rev + 1, updated_at = now() WHERE id = $1 AND status = $2 AND rev = $3 RETURNING *', [row.id, row.status, row.rev, status])).rows[0]
  if (!done) throw CHANGED()
  return done
}

/** Пуш і дзвіночок одній людині. id — запит і його rev: «просить» і «пропонує» видно, лише доки на них чекають (shift-notices.js). */
const notify = (row, network, { to, kind, title, body }) =>
  // власнику й самій людині — запит.rev (як раніше); іншим, хто відповідає (правило «Графік»), — ще й .людина: id сповіщення унікальний
  tell({ id: to === network.ownerId || to === row.user_id ? `${row.id}.${row.rev}` : `${row.id}.${row.rev}.${to}`, userId: to, networkId: network.id, kind, title, body, person: to !== row.user_id ? row.user_id : null, day: (row.offer ?? row.ask).from, tag: `day-request-${row.id}` })

/**
 * POST /api/day-requests/answer { id, rev, action, … } → { request }.
 * Власник: agree, decline, offer { kind, from, to, shifts?, comment? }; працівник: agree і refuse (на пропозицію), withdraw (забрати).
 */
export async function answer({ user }, body) {
  const row = (await pool.query(`SELECT * FROM day_requests WHERE id = $1 AND status IN ${OPEN}`, [String(body?.id ?? '')])).rows[0]
  const gone = () => new ApiError(404, 'На цей запит уже відповіли', { code: 'NOT_FOUND' })
  if (!row) throw gone()
  const network = await loadNetwork(row.network_id)
  // owner — хто відповідає (власник чи правило «Графік»), не сама людина
  const owner = row.user_id !== user.id && decides(network, user.id, [row.user_id])
  if (!owner && row.user_id !== user.id) throw gone() // чужий запит — ніби його немає
  const boss = network.ownerId === user.id ? 'Власник' : await nameOf(user.id)
  const bosses = deciders(network, [row.user_id])
  if (Number(body?.rev) !== row.rev) throw CHANGED()
  const names = namesOfPlaces(network)
  const action = String(body?.action ?? '')
  const person = owner ? null : await nameOf(user.id)
  let done
  if (owner && action === 'agree' && row.status === 'owner') {
    const { row: next, proposal } = await agree(row, network, 'agreed')
    done = next
    await notify(done, network, { to: row.user_id, kind: 'answer', title: agreedTitle(proposal.kind), body: `${whatText(proposal, names)}. Графік уже змінено` })
  } else if (owner && action === 'decline') {
    done = await close(row, 'declined')
    await notify(done, network, { to: row.user_id, kind: 'answer', title: declinedTitle(row.ask.kind), body: `${whatText(row.ask, names)}. Графік без змін` })
  } else if (owner && action === 'offer') {
    const offer = readProposal(network, row.user_id, body)
    if (sameProposal(offer, row.ask)) throw bad('Це те саме, про що просять, — натисніть «Погодити»', 'SAME_AS_ASKED')
    done = await locked(row.user_id, async (client) => {
      if (await ownDaysBusy(client, network.id, row.user_id, offer, row.id)) throw new ApiError(409, 'На ці дні є інший запит цієї людини', { code: 'REQUEST_EXISTS' })
      return (
        await client.query("UPDATE day_requests SET offer = $3, status = 'staff', rev = rev + 1, first_day = $4, last_day = $5, updated_at = now() WHERE id = $1 AND rev = $2 AND status IN ('owner', 'staff') RETURNING *", [row.id, row.rev, JSON.stringify(offer), offer.from, offer.to])
      ).rows[0]
    })
    if (!done) throw CHANGED()
    await notify(done, network, {
      to: row.user_id,
      kind: 'offer',
      title: `${boss} пропонує ${wantText(offer, names)}`,
      body: [`Замість: ${row.ask.kind === offer.kind ? whatText(row.ask, names) : wantText(row.ask, names)}`, offer.comment && `«${offer.comment}»`].filter(Boolean).join(' · '),
    })
  } else if (!owner && action === 'agree' && row.status === 'staff') {
    const { row: next, proposal } = await agree(row, network, 'agreed')
    done = next
    for (const to of bosses) await notify(done, network, { to, kind: 'answer', title: `${person} погоджується`, body: `${cap(wantText(proposal, names))}. Графік уже змінено` })
  } else if (!owner && action === 'refuse' && row.status === 'staff') {
    done = await close(row, 'refused')
    for (const to of bosses) await notify(done, network, { to, kind: 'answer', title: `${person} відмовляється`, body: `${cap(wantText(row.offer, names))}. Графік без змін` })
  } else if (!owner && action === 'withdraw') {
    done = await close(row, 'withdrawn')
  } else throw bad('Так відповісти на цей запит не можна')
  await announceScopes([...new Set([row.user_id, ...bosses])].map((id) => `user:${id}`))
  return { request: requestOf(done) }
}
