/**
 * Підміна (власник 2026-12-17: «попросить кого-то подменить выбираем дни и нам показываются сотрудники которые работают с нами но у
 * них выходной … именно выходной только не отпуск и болезно»; варіант A — своя плитка «Підміна» в режимі «Редагування»).
 *
 *   працівник вибирає дні → бачить колег, у яких тоді саме вихідний (free), і просить одного чи кількох → status 'peers';
 *   колега погоджується → ці дні його, в решти прохання про них зникає; усі дні розібрано (чи більше нікого чекати) → 'owner';
 *   власник погоджує → обидва графіки змінюються самі; відхиляє → усе, як було.
 *
 * Доки власник не погодив, зміна лишається за тим, хто просив; він може забрати прохання, а колега — передумати. Перед зміною графіка
 * все перевіряється ще раз: чийсь день тим часом змінився → домовленість не діє ('stale'), і обом сказано чому.
 * Працівник про колегу дізнається лише ім’я й що ці дні вільні — чужого графіка йому не віддаємо (server/access.js viewNetwork).
 */
import { randomUUID } from 'node:crypto'

import { ApiError } from './auth.js'
import { deciders, fullName, isDay, isMember, keysOf, locked, namesOfPlaces, ownDaysBusy, today } from './day-requests.js'
import { loadNetwork, pool } from './db.js'
import { assertRate } from './login-guard.js'
import { placesOf } from './members.js'
import { scheduleOf, tell } from './shift-notices.js'
import { announceScopes, writeServer } from './sync.js'
import { daysText, MAX_COMMENT, MAX_REQUEST_AHEAD, MAX_REQUEST_DAYS, shiftDaysText } from '../src/lib/day-request-text.js'
import { addDays, clockIn, putDates, shiftMinutes, staffDayOf, toMinutes } from '../src/lib/work-hours.js'

const OPEN = "('peers', 'owner')"
const MAX_OPEN = 10 // прохань однієї людини, що чекають відповіді
const MAX_PEERS = 30

export const SHIFT_SWAPS_SCHEMA = `
-- прохання підмінити (server/shift-swaps.js). days — { день: зміни }, які просять взяти (такі, як були в графіку); peers — { людина:
-- { days: [дні, коли в неї вихідний], answer: 'yes' | 'no' | немає } }; cover — { день: людина, що погодилась }. status: peers — чекає
-- колег, owner — чекає власника; agreed, declined, refused (ніхто не зміг), withdrawn, stale (графік тим часом змінився) — закрито
CREATE TABLE IF NOT EXISTS shift_swaps (
  id         text PRIMARY KEY,
  network_id text NOT NULL,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  days       jsonb NOT NULL,
  peers      jsonb NOT NULL,
  cover      jsonb NOT NULL DEFAULT '{}',
  comment    text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'peers',
  rev        integer NOT NULL DEFAULT 1,
  first_day  date NOT NULL,
  last_day   date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shift_swaps_open ON shift_swaps(network_id) WHERE status IN ('peers', 'owner');
`

const bad = (message, code = 'BAD_REQUEST') => new ApiError(400, message, { code })
const gone = () => new ApiError(404, 'На це прохання вже відповіли', { code: 'NOT_FOUND' })
const changed = () => new ApiError(409, 'Прохання вже змінилось — подивіться ще раз', { code: 'REQUEST_CHANGED' })

const hoursOf = (shifts) => shifts.map((s) => `${s.from}-${s.to}@${s.at}`).sort().join('|')
const only = (map, keep) => Object.fromEntries(Object.entries(map).filter(([key, value]) => keep(key, value)))
/** Дні з { день: … } — за порядком. */
const daysIn = (map) => Object.keys(map).sort()

/** Дні людини, які можна віддати: робочі, з годинами (цілодобова точка без графіка — годин не знаємо) і ще не почались. */
function givenDays(network, userId, keys) {
  const now = clockIn('Europe/Kyiv')
  const places = placesOf(network, userId)
  return Object.fromEntries(
    keys.flatMap((key) => {
      const { kind, shifts } = staffDayOf(network, userId, places, key)
      if (kind !== 'work' || shifts.some((s) => s.allDay) || (key === now.date && toMinutes(shifts[0].from) <= now.minutes)) return []
      return [[key, shifts.map(({ at, from, to }) => ({ at, from, to }))]]
    })
  )
}

/** Чи може людина взяти ці зміни: працює в тих самих точках, того дня саме вихідний, і сусідні зміни (нічна) не накладаються. */
function canTake(network, userId, key, shifts) {
  if (!isMember(network, userId) || network.staffAccess?.[userId]?.paused) return false
  const places = placesOf(network, userId)
  if (!shifts.every((s) => places.includes(s.at))) return false
  const day = (n) => staffDayOf(network, userId, places, addDays(key, n))
  if (day(0).kind !== 'off') return false
  const span = (s, n) => [n * 1440 + toMinutes(s.from), n * 1440 + toMinutes(s.from) + shiftMinutes(s)]
  const near = [-1, 1].flatMap((n) => day(n).shifts.filter((s) => !s.allDay).map((s) => span(s, n)))
  return shifts.map((s) => span(s, 0)).every(([a, b]) => near.every(([c, d]) => b <= c || d <= a))
}

/** Дні, на які люди вже щось просять чи пообіцяли вийти: Set «людина день». except — це саме прохання. */
async function busyDays(client, networkId, from, to, except = '') {
  const asked = await client.query("SELECT user_id, first_day::text AS a, last_day::text AS b FROM day_requests WHERE network_id = $1 AND status IN ('owner', 'staff') AND first_day <= $3 AND last_day >= $2", [networkId, from, to])
  const promised = await client.query(`SELECT cover FROM shift_swaps WHERE network_id = $1 AND id <> $4 AND status IN ${OPEN} AND first_day <= $3 AND last_day >= $2`, [networkId, from, to, except])
  return new Set([
    ...asked.rows.flatMap((r) => keysOf({ from: r.a, to: r.b }).map((key) => `${r.user_id} ${key}`)),
    ...promised.rows.flatMap((r) => Object.entries(r.cover).map(([key, id]) => `${id} ${key}`)),
  ])
}

async function ownNetwork(user, networkId) {
  const network = await loadNetwork(networkId)
  if (!isMember(network, user.id)) throw new ApiError(403, 'Просить працівник мережі', { code: 'FORBIDDEN' })
  if (network.staffAccess?.[user.id]?.paused) throw new ApiError(403, 'Роботу призупинено — зверніться до власника', { code: 'STAFF_PAUSED' })
  return network
}

function readRange(body) {
  const from = String(body?.from ?? '')
  const to = String(body?.to ?? from)
  if (!isDay(from) || !isDay(to)) throw bad('Оберіть дні')
  if (to < from) throw bad('Останній день раніше за перший')
  if (from < today()) throw bad('Цей день уже минув', 'PAST')
  if (to > addDays(today(), MAX_REQUEST_AHEAD)) throw bad('Можна просити не далі ніж на рік уперед')
  const keys = keysOf({ from, to })
  if (keys.length > MAX_REQUEST_DAYS) throw bad(`Одне прохання — не більше ${MAX_REQUEST_DAYS} днів`)
  return keys
}

/** Колеги, в яких котрогось із цих днів вихідний: Map людина → дні. */
async function freePeople(client, network, userId, days) {
  const keys = daysIn(days)
  if (!keys.length) return new Map()
  const busy = await busyDays(client, network.id, keys[0], keys.at(-1))
  return new Map(
    (network.memberIds ?? [])
      .filter((id) => id !== userId)
      .map((id) => [id, keys.filter((key) => !busy.has(`${id} ${key}`) && canTake(network, id, key, days[key]))])
      .filter(([, list]) => list.length)
  )
}

const namesOf = async (ids) => new Map((await pool.query('SELECT * FROM users WHERE id = ANY($1)', [[...new Set(ids)]])).rows.map((u) => [u.id, fullName(u)]))

/** POST /api/shift-swaps/free { networkId, from, to } → { days, people: [{ id, name, days }] } — робочі дні, які можна віддати, і хто тоді вільний. */
export async function free({ user }, body) {
  const network = await ownNetwork(user, body?.networkId)
  assertRate(`shift-swap-free:${user.id}`, 600, 60 * 60_000)
  const days = givenDays(network, user.id, readRange(body))
  const people = await freePeople(pool, network, user.id, days)
  const names = await namesOf([...people.keys()])
  return {
    days: daysIn(days),
    // спершу — хто може взяти більше днів
    people: [...people]
      .filter(([id]) => names.has(id))
      .map(([id, list]) => ({ id, name: names.get(id), days: list }))
      .sort((a, b) => b.days.length - a.days.length || a.name.localeCompare(b.name, 'uk')),
  }
}

/* ---------- стан прохання ---------- */

/** Дні зі списку, які ще ніхто не взяв (минулі — вже ні). */
const uncovered = (swap, list = daysIn(swap.days)) => list.filter((key) => !swap.cover[key] && key >= today())
/** Хто ще може відповісти: не відповів, і є дні, які ніхто не взяв. */
const waitingPeers = (swap) => Object.keys(swap.peers).filter((id) => !swap.peers[id].answer && uncovered(swap, swap.peers[id].days).length)
const coverPeople = (swap) => [...new Set(daysIn(swap.cover).map((key) => swap.cover[key]))]
const daysOfPeer = (swap, id) => daysIn(swap.cover).filter((key) => swap.cover[key] === id)
/** Зміни вибраних днів словами: «25–26 грудня, 09:00–21:00 · Центр». */
const whatText = (swap, network, keys) => shiftDaysText(only(swap.days, (key) => keys.includes(key)), namesOfPlaces(network))

/** Після чиєїсь відповіді: ще чекаємо колег → вирішує власник → ніхто не зміг. */
const nextStatus = (swap) => (waitingPeers(swap).length ? 'peers' : daysIn(swap.cover).length ? 'owner' : 'refused')

const save = async (client, swap, status) =>
  (await client.query('UPDATE shift_swaps SET peers = $2, cover = $3, status = $4, rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING *', [swap.id, JSON.stringify(swap.peers), JSON.stringify(swap.cover), status])).rows[0]

/** Пуш і дзвіночок. Прохання колезі («swap») і власнику («ask») видно, лише доки на них чекають (shift-notices.js: id — прохання.людина.rev). */
const notify = (swap, network, { to, kind, title, body, day = daysIn(swap.days)[0] }) =>
  tell({ id: `${swap.id}.${to}.${swap.rev}`, userId: to, networkId: network.id, kind, title, body, person: bossesOf(swap, network).includes(to) ? swap.user_id : null, day, tag: `shift-swap-${swap.id}` })

/** Хто підтверджує підміну: власник і правило «Графік» — не той, хто просив, і не той, хто підміняє. */
const bossesOf = (swap, network) => deciders(network, [swap.user_id, ...Object.keys(swap.peers ?? {})])

const announce = (swap, network) => announceScopes([...new Set([swap.user_id, ...bossesOf(swap, network), ...Object.keys(swap.peers)])].map((id) => `user:${id}`))

async function askPeers(swap, network, ids) {
  if (!ids.length) return
  const asker = (await namesOf([swap.user_id])).get(swap.user_id)
  for (const id of ids) {
    const keys = uncovered(swap, swap.peers[id].days)
    await notify(swap, network, { to: id, kind: 'swap', title: `${asker} просить підмінити`, body: [whatText(swap, network, keys), swap.comment && `«${swap.comment}»`].filter(Boolean).join(' · '), day: keys[0] })
  }
}

async function askOwner(swap, network) {
  const people = coverPeople(swap)
  const names = await namesOf([swap.user_id, ...people])
  for (const to of bossesOf(swap, network))
  await notify(swap, network, {
    to,
    kind: 'ask',
    title: `Підміна: ${names.get(swap.user_id)} → ${people.map((id) => names.get(id)).join(', ')}`,
    body: `${whatText(swap, network, daysIn(swap.cover))} · чекає вашого підтвердження`,
    day: daysIn(swap.cover)[0],
  })
}

/**
 * Колега відповів (чи його звільнили): сказати тому, хто просив, і — коли настала черга — власнику.
 * took — дні, які щойно взяли; quit — хто передумав (раніше погодився).
 */
async function afterAnswer(swap, before, network, { took = [], who = null, quit = null } = {}) {
  const left = uncovered(swap)
  const tellAsker = (title, body) => notify(swap, network, { to: swap.user_id, kind: 'answer', title, body })
  const nobody = left.length ? `На ${daysText(left)} нікого немає — ця зміна лишається за вами. ` : ''
  const next = swap.status === 'peers' ? `На ${daysText(left)} ще чекаємо відповіді` : `${nobody}Чекаємо підтвердження власника`
  if (swap.status === 'refused') await tellAsker('Підмінити ніхто не зміг', `${daysText(daysIn(swap.days))}. Зміна лишається за вами — можна попросити вихідний у власника`)
  else if (took.length) await tellAsker(`${who} погоджується вас підмінити`, `${daysText(took)}. ${next}`)
  else if (quit) await tellAsker(`${quit} не зможе вас підмінити`, next)
  else if (swap.status === 'owner' && before === 'peers') await tellAsker('Не всі дні є кому підмінити', next)
  if (swap.status === 'owner') await askOwner(swap, network)
}

/** POST /api/shift-swaps { networkId, from, to, people: [id], comment? } → { request } — попросити колег. */
export async function create({ user }, body) {
  const network = await ownNetwork(user, body?.networkId)
  const keys = readRange(body)
  const people = [...new Set((Array.isArray(body?.people) ? body.people : []).map(String))]
  if (!people.length) throw bad('Оберіть, кого попросити')
  if (people.length > MAX_PEERS) throw bad('Забагато людей в одному проханні')
  const comment = String(body?.comment ?? '').trim().slice(0, MAX_COMMENT)
  assertRate(`shift-swap:${user.id}`, 30, 60 * 60_000)
  const row = await locked(user.id, async (client) => {
    const mine = givenDays(network, user.id, keys)
    if (!daysIn(mine).length) throw new ApiError(409, 'У ці дні ви не працюєте', { code: 'NOT_FREE' })
    const able = await freePeople(client, network, user.id, mine)
    const peers = Object.fromEntries(people.filter((id) => able.has(id)).map((id) => [id, { days: able.get(id) }]))
    // просимо лише про дні, які хтось із вибраних може взяти; решта — як у графіку
    const days = only(mine, (key) => Object.values(peers).some((p) => p.days.includes(key)))
    const asked = daysIn(days)
    if (!asked.length) throw new ApiError(409, 'У цих колег уже не вихідний — виберіть інших', { code: 'NOT_FREE' })
    if (await ownDaysBusy(client, network.id, user.id, { from: asked[0], to: asked.at(-1) })) throw new ApiError(409, 'На ці дні запит уже надіслано', { code: 'REQUEST_EXISTS' })
    const open = (await client.query(`SELECT count(*)::int AS n FROM shift_swaps WHERE network_id = $1 AND user_id = $2 AND status IN ${OPEN} AND last_day >= $3`, [network.id, user.id, today()])).rows[0].n
    if (open >= MAX_OPEN) throw new ApiError(409, 'Забагато прохань чекають відповіді', { code: 'TOO_MANY' })
    return (
      await client.query('INSERT INTO shift_swaps (id, network_id, user_id, days, peers, comment, first_day, last_day) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *', [
        randomUUID(),
        network.id,
        user.id,
        JSON.stringify(days),
        JSON.stringify(peers),
        comment,
        asked[0],
        asked.at(-1),
      ])
    ).rows[0]
  })
  await askPeers(row, network, Object.keys(row.peers))
  await announce(row, network)
  return { request: await viewOf(row, network, user.id) }
}

/* ---------- що кому видно ---------- */

/**
 * Прохання очима людини або null. role: asker — просив (бачить усі відповіді), peer — кого просять (лише свої дні), owner — лише коли
 * черга його. wait — чекає саме її відповіді.
 */
async function viewOf(swap, network, userId) {
  const names = await namesOf([swap.user_id, ...Object.keys(swap.peers)])
  const role = swap.user_id === userId ? 'asker' : bossesOf(swap, network).includes(userId) ? 'owner' : 'peer'
  const me = swap.peers[userId]
  const agreed = role === 'peer' && me?.answer === 'yes'
  const mine = role !== 'peer' ? null : agreed ? daysOfPeer(swap, userId) : me && !me.answer && swap.status === 'peers' ? uncovered(swap, me.days) : []
  if ((role === 'owner' && swap.status !== 'owner') || mine?.length === 0) return null
  const seen = (key) => (role === 'asker' ? true : role === 'owner' ? Boolean(swap.cover[key]) : mine.includes(key))
  const shown = (id) => (role === 'asker' ? true : role === 'owner' ? coverPeople(swap).includes(id) : id === userId)
  return {
    id: swap.id,
    rev: swap.rev,
    swap: true,
    role,
    wait: role === 'owner' || (role === 'peer' && !agreed),
    networkId: swap.network_id,
    userId: swap.user_id,
    name: names.get(swap.user_id) ?? 'Працівник',
    status: swap.status,
    comment: swap.comment,
    days: only(swap.days, seen),
    cover: role === 'peer' ? only(swap.cover, (_, id) => id === userId) : swap.cover,
    people: Object.entries(swap.peers).filter(([id]) => shown(id)).map(([id, p]) => ({ id, name: names.get(id) ?? 'Працівник', days: p.days, answer: p.answer ?? null })),
    createdAt: new Date(swap.created_at).toISOString(),
  }
}

/** Прохання, що чекають: свої, до мене й (власнику) на підтвердження. */
export async function list({ user }) {
  const { rows } = await pool.query(
    `SELECT w.*, n.data AS net FROM shift_swaps w JOIN records n ON n.collection = 'networks' AND n.id = w.network_id AND NOT n.deleted
      WHERE w.status IN ${OPEN} AND w.last_day >= $2 AND (w.user_id = $1 OR w.peers ? $1 OR n.data->>'ownerId' = $1 OR n.data->'memberIds' ? $1) ORDER BY w.first_day, w.created_at`,
    [user.id, today()]
  )
  const mine = rows.filter((r) => r.user_id === user.id || r.peers?.[user.id] || bossesOf(r, r.net).includes(user.id))
  return (await Promise.all(mine.map((r) => viewOf(r, r.net, user.id)))).filter(Boolean)
}

/* ---------- відповіді ---------- */

/** В одній транзакції під замком прохання: двоє погодились водночас — день дістанеться першому. */
async function change(id, work) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const swap = (await client.query(`SELECT * FROM shift_swaps WHERE id = $1 AND status IN ${OPEN} FOR UPDATE`, [id])).rows[0]
    if (!swap) throw gone()
    const before = swap.status
    const result = await work(client, swap)
    await client.query('COMMIT')
    return { before, ...result }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/** Колега погоджується: бере всі свої дні, яких ще ніхто не взяв і в які він справді вільний. */
const cover = (id, network, userId) =>
  change(id, async (client, swap) => {
    // два прохання різних людей на той самий день: пообіцяти можна лише одне
    await client.query('SELECT pg_advisory_xact_lock(4244, hashtext($1))', [userId])
    const me = swap.peers[userId]
    if (!me) throw gone()
    if (me.answer === 'yes') throw changed()
    const left = uncovered(swap, me.days)
    if (!left.length || swap.status !== 'peers') throw new ApiError(409, 'Уже погодився хтось інший', { code: 'REQUEST_CHANGED' })
    const busy = await busyDays(client, network.id, left[0], left.at(-1), swap.id)
    const took = left.filter((key) => !busy.has(`${userId} ${key}`) && canTake(network, userId, key, swap.days[key]))
    if (!took.length) throw new ApiError(409, 'У вас на ці дні вже не вихідний', { code: 'NOT_FREE' })
    me.answer = 'yes'
    for (const key of took) swap.cover[key] = userId
    return { took, row: await save(client, swap, nextStatus(swap)) }
  })

/** Колега не може — чи передумав, доки власник не погодив: його дні знову вільні для решти. */
const refuse = (id, userId) =>
  change(id, async (client, swap) => {
    const me = swap.peers[userId]
    if (!me || me.answer === 'no' || (!me.answer && swap.status !== 'peers')) throw gone()
    const asked = waitingPeers(swap)
    const quit = me.answer === 'yes'
    me.answer = 'no'
    swap.cover = only(swap.cover, (_, person) => person !== userId)
    const row = await save(client, swap, nextStatus(swap))
    // кого тепер просимо знову: їхні дні вже були взяті
    return { row, quit, again: waitingPeers(row).filter((x) => !asked.includes(x)) }
  })

/** Закрити без змін у графіку. */
const close = (id, rev, from, status) =>
  change(id, async (client, swap) => {
    if (swap.rev !== rev || !from.includes(swap.status)) throw changed()
    return { row: await save(client, swap, status) }
  })

const stale = (message) => new ApiError(409, message, { code: 'SWAP_STALE' })

/** Власник погодив → обидва графіки й те, що люди «вже знають» (shift_seen), — однією транзакцією. */
async function agree(swap, network) {
  let done = null
  await writeServer([], network.ownerId, {
    within: async (client) => {
      done = (await client.query("UPDATE shift_swaps SET status = 'agreed', rev = rev + 1, updated_at = now() WHERE id = $1 AND status = 'owner' AND rev = $2 RETURNING *", [swap.id, swap.rev])).rows[0]
      if (!done) throw changed()
      const fresh = (await client.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1 AND NOT deleted", [network.id])).rows[0]?.data
      const keys = daysIn(done.cover).filter((key) => key >= today())
      if (!fresh || !keys.length) throw stale('Ці дні вже минули')
      // хтось тим часом змінив графік — домовленість уже не про те
      const given = givenDays(fresh, done.user_id, keys)
      const moved = keys.filter((key) => !given[key] || hoursOf(given[key]) !== hoursOf(done.days[key]) || !canTake(fresh, done.cover[key], key, done.days[key]))
      if (moved.length) throw stale(`Графік на ${daysText(moved)} тим часом змінився — підміна вже не діє`)
      const oldest = addDays(today(), -62)
      const staffAccess = { ...(fresh.staffAccess ?? {}) }
      // людина → її дні, що змінюються
      const people = new Map([[done.user_id, keys], ...coverPeople(done).map((id) => [id, keys.filter((key) => done.cover[key] === id)])])
      for (const [id, list] of people) staffAccess[id] = putDates(staffAccess[id], Object.fromEntries(list.map((key) => [key, id === done.user_id ? { off: 'off' } : { shifts: done.days[key] }])), oldest)
      const next = { ...fresh, id: network.id, staffAccess }
      for (const [id, list] of people) {
        const known = scheduleOf(next, id, today())
        const told = Object.fromEntries(list.filter((key) => key in known).map((key) => [key, known[key]]))
        await client.query('UPDATE shift_seen SET days = days || $3::jsonb WHERE user_id = $1 AND network_id = $2', [id, network.id, JSON.stringify(told)])
      }
      return { entries: [{ collection: 'networks', id: network.id, data: next }] }
    },
  })
  return done
}

/** Сказати тому, хто просив (asker), і тим, хто погодився: peer(«25–26 грудня, 09:00–21:00 · Центр»). */
async function tellBoth(swap, network, { title, asker, peer }) {
  if (asker) await notify(swap, network, { to: swap.user_id, kind: 'answer', title, body: asker })
  for (const id of coverPeople(swap)) {
    const keys = daysOfPeer(swap, id)
    await notify(swap, network, { to: id, kind: 'answer', title, body: peer(whatText(swap, network, keys)), day: keys[0] })
  }
}

/**
 * POST /api/shift-swaps/answer { id, rev, action } → { request }. Колега: cover (погоджуюсь), cant (не можу, передумав); хто просив:
 * withdraw; власник: agree, decline.
 */
export async function answer({ user }, body) {
  const row = (await pool.query(`SELECT * FROM shift_swaps WHERE id = $1 AND status IN ${OPEN}`, [String(body?.id ?? '')])).rows[0]
  if (!row) throw gone()
  const network = await loadNetwork(row.network_id)
  const owner = bossesOf(row, network).includes(user.id)
  const asker = row.user_id === user.id
  const peer = !owner && !asker && Boolean(row.peers[user.id]) && isMember(network, user.id)
  if (!owner && !asker && !peer) throw gone() // чуже прохання — ніби його немає
  const action = String(body?.action ?? '')
  const rev = Number(body?.rev)
  let done
  if (peer && action === 'cover') {
    const { row: next, took, before } = await cover(row.id, network, user.id)
    done = next
    await afterAnswer(done, before, network, { took, who: (await namesOf([user.id])).get(user.id) })
  } else if (peer && action === 'cant') {
    const { row: next, again, quit, before } = await refuse(row.id, user.id)
    done = next
    await askPeers(done, network, again)
    await afterAnswer(done, before, network, { quit: quit && (await namesOf([user.id])).get(user.id) })
  } else if (asker && action === 'withdraw') {
    done = (await close(row.id, rev, ['peers', 'owner'], 'withdrawn')).row
    await tellBoth(done, network, { title: 'Підміна вже не потрібна', peer: (what) => `${what}. Прохання забрали, ваш графік без змін` })
  } else if (owner && action === 'decline') {
    done = (await close(row.id, rev, ['owner'], 'declined')).row
    await tellBoth(done, network, { title: 'Підміну не погоджено', asker: `${daysText(daysIn(done.cover))}. Зміна лишається за вами`, peer: (what) => `${what}. Ваш графік без змін` })
  } else if (owner && action === 'agree') {
    if (row.rev !== rev || row.status !== 'owner') throw changed()
    try {
      done = await agree(row, network)
    } catch (err) {
      if (err.code !== 'SWAP_STALE') throw err
      const closed = (await close(row.id, rev, ['owner'], 'stale')).row
      await tellBoth(closed, network, { title: 'Підміна не відбулась', asker: `${err.message}. Попросіть ще раз, якщо потрібно`, peer: () => err.message })
      await announce(closed, network)
      throw err
    }
    const names = await namesOf(coverPeople(done))
    const who = coverPeople(done).map((id) => `${daysText(daysOfPeer(done, id))} — ${names.get(id)}`).join('; ')
    await tellBoth(done, network, { title: 'Підміну погоджено', asker: `Замість вас: ${who}. У вас вихідний, графік уже змінено`, peer: (what) => `${what}. Графік уже змінено` })
  } else throw bad('Так відповісти на це прохання не можна')
  await announce(done, network)
  return { request: ['peers', 'owner'].includes(done.status) ? await viewOf(done, network, user.id) : { id: done.id, status: done.status } }
}

/** Людину звільнили: її прохання — геть, а в чужих вона вже не відповість. */
export async function forgetPerson(network, userId) {
  await pool.query('DELETE FROM shift_swaps WHERE user_id = $1 AND network_id = $2', [userId, network.id])
  const { rows } = await pool.query(`SELECT id FROM shift_swaps WHERE network_id = $1 AND status IN ${OPEN} AND peers ? $2 AND COALESCE(peers->$2->>'answer', '') <> 'no'`, [network.id, userId])
  for (const { id } of rows) {
    try {
      const { row, again, quit, before } = await refuse(id, userId)
      await askPeers(row, network, again)
      await afterAnswer(row, before, network, { quit: quit && (await namesOf([userId])).get(userId) })
      await announce(row, network)
    } catch (err) {
      if (err.code !== 'NOT_FOUND') throw err
    }
  }
}
