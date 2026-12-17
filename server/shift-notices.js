/**
 * Сповіщення про зміни (власник 2026-12-16: «пуш уведомления для работников чтобы они понимали когда им на работу когда
 * выходной предуприждать за день»; вибрав варіант A «Спокійний»):
 *   tomorrow — увечері (типово о 19:00 за Києвом, час людина вибирає сама): «Завтра на роботу» або — лише перед ПЕРШИМ вихідним —
 *              «Завтра вихідний» з датою наступної зміни. Довга відпустка — одне повідомлення, а не щовечора;
 *   changed  — графік людини змінили: одразу (за 20 секунд після останньої правки — кілька днів поспіль ідуть одним повідомленням).
 * Налаштування — однакові в усіх (власник 2026-12-16: «не у владельца а абсолютно у всех пользователей просто чтобы он мог настроить
 * себе напоминания»): «Нагадувати про завтра» з часом і «Зміни в графіку». Власнику мережі — про його людей (і про нього самого, якщо задав собі графік):
 *   team     — увечері: хто завтра працює, о котрій і де;
 *   staff    — чий графік змінено.
 * Власнику — лише коли сам зберіг налаштування (є рядок у shift_prefs) і без листів: пуш, програма й дзвіночок.
 * Куди: пуш на кожен пристрій, де людина його ввімкнула (server/push.js); не ввімкнула ніде — лист на пошту; і завжди — у дзвіночок.
 *
 * Мовчимо, коли графік невідомий: точка цілодобова або відчинена щодня, а своїх годин у людини немає — EBox не знає, коли саме
 * вона працює (known). Призупинених і власника не турбуємо.
 *
 * Графік — той самий, що в «Графіку» (src/lib/work-hours.js staffDayOf). Зміни шукаємо порівнянням із тим, що людина вже знає
 * (shift_seen — дні на 5 тижнів уперед), тож не важливо, звідки графік змінили. Раз на 10 секунд: мережі, змінені з минулого разу,
 * і ті, де зміна ще чекає; усі — після запуску й раз на добу (вікно днів зсувається).
 */
import { createHash, randomUUID } from 'node:crypto'

import { toAccount } from './auth.js'
import { pool } from './db.js'
import { shiftLetter } from './mail-templates.js'
import { placesOf } from './members.js'
import { enqueueMail, mailMode } from './outbox.js'
import { sendPush } from './push.js'
import { announceScopes } from './sync.js'
import { addDays, clockIn, DAY_FULL, DAY_SHORT, daysOf, hasOwnSchedule, staffDayOf, staffSchedules, toMinutes, weekdayOfKey } from '../src/lib/work-hours.js'
import { formatShortName } from '../src/lib/user-name.js'

const TZ = 'Europe/Kyiv'
const AHEAD = 35 // на скільки днів уперед пам’ятаємо графік людини
const SETTLE_MS = Number(process.env.SHIFT_SETTLE_MS) || 20_000 // власник закінчив правити (SHIFT_SETTLE_MS — лише для перевірок)
const TICK_MS = Number(process.env.SHIFT_TICK_MS) || 10_000
const EVENING_MS = Number(process.env.SHIFT_TICK_MS) || 60_000
const LATE_MIN = 120 // сервер не працював о 19:00 — надіслати ще протягом двох годин, пізніше вже ні
const MONTHS_OF = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']

export const DEFAULT_PREFS = { evening: true, at: '19:00', changes: true, mail: true }

export const SHIFT_NOTICES_SCHEMA = `
-- сповіщення про зміни (server/shift-notices.js): налаштування людини
CREATE TABLE IF NOT EXISTS shift_prefs (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  evening boolean NOT NULL DEFAULT true,
  at      text NOT NULL DEFAULT '19:00',
  changes boolean NOT NULL DEFAULT true,
  mail    boolean NOT NULL DEFAULT true
);
ALTER TABLE shift_prefs ADD COLUMN IF NOT EXISTS evening boolean NOT NULL DEFAULT true;
-- перші години 2026-12-16 «не нагадувати» було порожнім часом
UPDATE shift_prefs SET evening = false, at = '19:00' WHERE at = '';
-- а у власника були свої перемикачі (team, team_at, empty): перенести вибір у спільні. Хто ще й працює в чужій мережі — лишається, як був
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'shift_prefs' AND column_name = 'team') THEN
    UPDATE shift_prefs p SET evening = COALESCE(p.team, false), at = p.team_at, changes = COALESCE(p.team, false)
      WHERE (p.team IS NOT NULL OR p.empty IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM records r WHERE r.collection = 'networks' AND NOT r.deleted AND r.data->'memberIds' @> to_jsonb(p.user_id));
    ALTER TABLE shift_prefs DROP COLUMN team, DROP COLUMN team_at, DROP COLUMN empty;
  END IF;
END $$;
-- що надіслано (дзвіночок — останні дні). state: tomorrow — work/off/vacation/away, staff — чий графік змінено. tomorrow чи team з порожнім title — увечері сказати було нічого, але цей день уже розглянуто
CREATE TABLE IF NOT EXISTS shift_notices (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network_id text,
  kind       text NOT NULL,
  day        date NOT NULL,
  state      text,
  title      text NOT NULL DEFAULT '',
  body       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS shift_notices_once ON shift_notices(user_id, day) WHERE kind = 'tomorrow';
CREATE UNIQUE INDEX IF NOT EXISTS shift_notices_team_once ON shift_notices(user_id, day) WHERE kind = 'team';
CREATE INDEX IF NOT EXISTS shift_notices_user ON shift_notices(user_id, created_at);
-- графік, який людина вже знає; pending — відбиток нового, що чекає, поки власник закінчить правити
CREATE TABLE IF NOT EXISTS shift_seen (
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network_id text NOT NULL,
  days       jsonb NOT NULL,
  pending    text,
  pending_at timestamptz,
  PRIMARY KEY (user_id, network_id)
);
CREATE INDEX IF NOT EXISTS shift_seen_pending ON shift_seen(network_id) WHERE pending IS NOT NULL;
`

/* ---------- графік людини ---------- */

/**
 * День людини, яким ми його ЗНАЄМО: { kind: 'work' | 'off' | 'vacation' | 'sick' | 'away' | 'unknown', shifts }. Зміна відома, якщо її
 * задано на дату, у людини свій графік у цій точці або точка має вихідні (тобто це справжній розклад, а не «відчинено щодня»).
 */
export function knownDay(network, userId, placeIds, key) {
  const day = staffDayOf(network, userId, placeIds, key)
  if (day.dated) return { kind: day.kind, shifts: day.shifts }
  if (!placeIds.length) return { kind: 'unknown', shifts: [] }
  if (!day.shifts.length) return { kind: 'off', shifts: [] }
  const access = network.staffAccess?.[userId]
  const known = day.shifts.filter((s) => {
    if (s.allDay) return false
    if (access?.hoursAt?.[s.at]?.days || access?.hours?.days) return true
    return (daysOf(staffSchedules(network, userId, [s.at])[0]) ?? []).some((d) => !d)
  })
  return known.length ? { kind: 'work', shifts: known } : { kind: 'unknown', shifts: [] }
}

const placeName = (network, id) => [...(network.stores ?? []), ...(network.warehouses ?? [])].find((p) => p.id === id)?.name ?? ''

/** «09:00–13:00 · Центр, 14:00–20:00 · Ринок»; той самий час у кількох точках — «09:00–18:00 · Центр, Ринок». */
function shiftsText(list) {
  const groups = new Map()
  for (const s of [...list].sort((a, b) => toMinutes(a.from) - toMinutes(b.from))) {
    const time = `${s.from}–${s.to}`
    groups.set(time, [...(groups.get(time) ?? []), s.name].filter(Boolean))
  }
  return [...groups].map(([time, names]) => [time, [...new Set(names)].join(', ')].filter(Boolean).join(' · ')).join(', ')
}
const named = (network, shifts) => shifts.map((s) => ({ ...s, name: placeName(network, s.at) }))

const dateText = (key) => `${Number(key.slice(8))} ${MONTHS_OF[Number(key.slice(5, 7)) - 1]}`
const longDay = (key) => `${DAY_FULL[weekdayOfKey(key)].toLocaleLowerCase('uk')}, ${dateText(key)}`
const shortDay = (key) => `${DAY_SHORT[weekdayOfKey(key)]}, ${dateText(key)}`

const TITLES = { work: 'на роботу', off: 'вихідний', vacation: 'відпустка', away: 'ви не працюєте' }
export const titleOf = (state) => `Завтра ${TITLES[state]}`

/** Мережі, де людина працює (не власник, не призупинена). */
const working = (networks, userId) => networks.filter((n) => n.ownerId !== userId && (n.memberIds ?? []).includes(userId) && !n.staffAccess?.[userId]?.paused)

/**
 * Що сказати людині ввечері дня today про завтра: { state, title, body, networkId } або null.
 * Вихідний — лише перший (сьогодні працює, завтра ні); лікарняний — мовчимо, людина й так знає.
 */
export function tomorrowNotice(networks, userId, today) {
  const mine = working(networks, userId).map((network) => ({ network, placeIds: placesOf(network, userId) }))
  const on = (key) => mine.map(({ network, placeIds }) => ({ network, ...knownDay(network, userId, placeIds, key) }))
  const tomorrow = addDays(today, 1)
  const next = on(tomorrow)
  const works = next.filter((d) => d.kind === 'work')
  if (works.length) {
    return { state: 'work', title: titleOf('work'), body: shiftsText(works.flatMap((d) => named(d.network, d.shifts))), networkId: works[0].network.id }
  }
  const free = next.find((d) => d.kind === 'vacation') ?? next.find((d) => d.kind === 'away') ?? next.find((d) => d.kind === 'off')
  if (!free || next.some((d) => d.kind === 'unknown' || d.kind === 'sick') || !on(today).some((d) => d.kind === 'work')) return null
  let body = ''
  for (let i = 2; i <= 62 && !body; i += 1) {
    const key = addDays(today, i)
    const days = on(key)
    const back = days.filter((d) => d.kind === 'work')
    if (back.length) body = `Наступна зміна — ${longDay(key)}, ${shiftsText(back.flatMap((d) => d.shifts))}`
    else if (days.some((d) => d.kind === 'unknown')) break // далі графіка не знаємо
  }
  return { state: free.kind, title: titleOf(free.kind), body, networkId: free.network.id }
}

/** Працівники мережі, крім призупинених. */
const activeStaff = (network) => (network.memberIds ?? []).filter((id) => id !== network.ownerId && !network.staffAccess?.[id]?.paused)

/** Власнику про завтра: { title, body: «Центр: Лисенко О. 09:00–18:00, …», networkId } або null — нікого не знаємо. names — id → «Лисенко О.». */
export function teamNotice(networks, ownerId, today, names) {
  const tomorrow = addDays(today, 1)
  const people = new Set()
  const places = new Map() // точка → { name, list: [[з котрої, текст]] }
  let first = null
  for (const network of networks.filter((n) => n.ownerId === ownerId)) {
    // власник, що задав графік і собі (власник 2026-12-17: «он же тоже может быть работником»), — у тому самому списку
    for (const id of [...(hasOwnSchedule(network, ownerId) ? [ownerId] : []), ...activeStaff(network)]) {
      const day = id === ownerId ? staffDayOf(network, id, [], tomorrow) : knownDay(network, id, placesOf(network, id), tomorrow)
      if (day.kind !== 'work') continue
      people.add(id)
      first ??= network
      for (const s of day.shifts) {
        const place = `${network.id}/${s.at}`
        if (!places.has(place)) places.set(place, { name: placeName(network, s.at), list: [] })
        places.get(place).list.push([toMinutes(s.from), `${names.get(id) ?? '—'} ${s.from}–${s.to}`])
      }
    }
  }
  if (!people.size) return null
  const body = [...places.values()].map((p) => [p.name, p.list.sort((a, b) => a[0] - b[0]).map(([, text]) => text).join(', ')].filter(Boolean).join(': ')).join('\n')
  return { title: `Завтра працюють: ${people.size}`, body, networkId: first.id }
}

/** Власнику про змінений графік людей: changes — [{ userId, day, text }]. Одна людина — відкриває її графік на тому дні. */
export function staffNotice(network, changes, names) {
  const name = (c) => names.get(c.userId) ?? '—'
  const day = changes.map((c) => c.day).sort()[0]
  if (changes.length === 1) return { title: `Графік змінено: ${name(changes[0])}`, body: changes[0].text, networkId: network.id, person: changes[0].userId, day }
  return { title: `Графік змінено: ${changes.length} ${changes.length < 5 ? 'людини' : 'людей'}`, body: changes.map((c) => `${name(c)} — ${c.text}`).join('\n'), networkId: network.id, person: null, day }
}

/** Графік людини на AHEAD днів: { 'YYYY-MM-DD': 'off' | 'vacation' | 'sick' | 'away' | 'unknown' | '09:00-18:00@точка|…' }. */
export function scheduleOf(network, userId, today) {
  const placeIds = placesOf(network, userId)
  const days = {}
  for (let i = 0; i < AHEAD; i += 1) {
    const key = addDays(today, i)
    const day = knownDay(network, userId, placeIds, key)
    days[key] = day.kind === 'work' ? day.shifts.map((s) => `${s.from}-${s.to}@${s.at}`).join('|') : day.kind
  }
  return days
}

/** Дні, що змінились для людини: були відомі інакше або стали відомі. Розклад зник (unknown) чи день нового тижня — не зміна. */
export const changedDays = (before, after, today) =>
  Object.keys(after).filter((key) => key >= today && key in before && before[key] !== after[key] && after[key] !== 'unknown').sort()

const DAY_STATE = { off: 'вихідний', vacation: 'відпустка', sick: 'лікарняний', away: 'тимчасова перерва' }
const parseDay = (text) => (text in DAY_STATE || text === 'unknown' ? [] : text.split('|').map((s) => ({ from: s.slice(0, 5), to: s.slice(6, 11), at: s.slice(12) })))
const pluralDays = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'дні' : 'днів')

/** Текст «Графік змінено»: один день — «Чт, 17 грудня: 12:00–20:00 замість 09:00–18:00»; більше — два найближчі й «ще N днів». */
export function changeText(network, before, after, keys) {
  const say = (text, names) => DAY_STATE[text] ?? shiftsText(names ? named(network, parseDay(text)) : parseDay(text))
  const places = (text) => parseDay(text).map((s) => s.at).join()
  const one = (key, full) => {
    const was = before[key]
    // назва точки — коли працює не там, де мав (або мав вихідний)
    const names = !(after[key] in DAY_STATE) && places(was) !== places(after[key])
    const old = full && was !== 'unknown' ? ` замість ${was in DAY_STATE ? { off: 'вихідного', vacation: 'відпустки', sick: 'лікарняного', away: 'тимчасової перерви' }[was] : say(was, names)}` : ''
    return `${shortDay(key)}: ${say(after[key], names)}${old}`
  }
  if (keys.length === 1) return one(keys[0], true)
  const rest = keys.length - 2
  return `${keys.slice(0, 2).map((k) => one(k, false)).join('; ')}${rest ? ` і ще ${rest} ${pluralDays(rest)}` : ''}`
}

/* ---------- надсилання ---------- */

const prefsOf = (row) => ({ evening: row?.evening ?? DEFAULT_PREFS.evening, at: row?.at ?? DEFAULT_PREFS.at, changes: row?.changes ?? DEFAULT_PREFS.changes, mail: row?.mail ?? DEFAULT_PREFS.mail })

/** Скільки мс лишилось до кінця дня за Києвом: «Завтра…», доставлене вже завтра, збрехало б. */
const untilMidnight = () => Math.max(60_000, (24 * 60 - clockIn(TZ).minutes) * 60_000)

const aboutChange = (kind) => kind === 'changed' || kind === 'staff'

async function deliver({ userId, email, prefs, notice, kind, day }) {
  const url = `/#/networks/${notice.networkId}/schedule${notice.person ? `/people/${notice.person}` : ''}${kind === 'changed' || notice.person ? `?day=${day}` : ''}`
  const ttlMs = aboutChange(kind) ? 24 * 60 * 60_000 : untilMidnight()
  // дзвіночок на відкритих пристроях — одразу («живий» канал)
  await announceScopes([`user:${userId}`])
  // пуш має межу 4 КБ: довгий список обрізаємо, повний — у дзвіночку
  const body = notice.body.length > 900 ? `${notice.body.slice(0, 900)}…` : notice.body
  const sent = await sendPush(userId, { title: notice.title, body, url, tag: `shift-${kind}` }, { ttl: Math.round(ttlMs / 1000) })
  if (sent || kind === 'team' || kind === 'staff' || !prefs.mail || !email || mailMode() === 'off') return
  await enqueueMail({ to: email, kind: 'shift', ...shiftLetter({ title: notice.title, text: notice.body, path: url }), dropAfterMs: ttlMs })
}

const loadNetworks = async (ids) =>
  ids.length ? (await pool.query("SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND id = ANY($1)", [ids])).rows.map((r) => ({ ...r.data, id: r.id })) : []

/** id → «Лисенко О.» */
const namesOf = async (ids) => new Map((await pool.query('SELECT * FROM users WHERE id = ANY($1)', [ids])).rows.map((u) => [u.id, formatShortName(toAccount(u))]))

/** Настав вибраний час (і ще дві години після нього — якщо сервер саме тоді не працював). */
function isDue(time, minutes) {
  const at = toMinutes(time)
  return at != null && minutes >= at && minutes <= at + LATE_MIN
}

/** Власникам, що ввімкнули: хто завтра працює. */
export async function sendTeam(now = clockIn(TZ)) {
  const tomorrow = addDays(now.date, 1)
  const { rows } = await pool.query(
    `SELECT p.*, array_agg(r.id) AS networks FROM shift_prefs p JOIN records r ON r.collection = 'networks' AND NOT r.deleted AND r.data->>'ownerId' = p.user_id
      WHERE p.evening AND NOT EXISTS (SELECT 1 FROM shift_notices n WHERE n.user_id = p.user_id AND n.kind = 'team' AND n.day = $1)
      GROUP BY p.user_id`,
    [tomorrow]
  )
  let count = 0
  for (const row of rows.filter((r) => isDue(prefsOf(r).at, now.minutes))) {
    try {
      const networks = await loadNetworks(row.networks)
      const notice = teamNotice(networks, row.user_id, now.date, await namesOf([...new Set([row.user_id, ...networks.flatMap((n) => n.memberIds ?? [])])]))
      const claim = await pool.query(
        `INSERT INTO shift_notices (id, user_id, network_id, kind, day, title, body) VALUES ($1, $2, $3, 'team', $4, $5, $6) ON CONFLICT DO NOTHING`,
        [randomUUID(), row.user_id, notice?.networkId ?? null, tomorrow, notice?.title ?? '', notice?.body ?? '']
      )
      if (!claim.rowCount || !notice) continue
      await deliver({ userId: row.user_id, prefs: prefsOf(row), notice, kind: 'team', day: tomorrow })
      count += 1
    } catch (err) {
      console.error('Сповіщення про зміни: власнику', err.message)
    }
  }
  return count
}

/** Вечірні нагадування: усі, чий час настав і про чиє завтра ще не думали. */
export async function sendEvening(now = clockIn(TZ)) {
  const tomorrow = addDays(now.date, 1)
  const { rows } = await pool.query(
    `SELECT u.id, CASE WHEN u.email_verified_at IS NULL THEN NULL ELSE u.email END AS email, p.evening, p.at, p.changes, p.mail, array_agg(r.id) AS networks
       FROM records r CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.data->'memberIds') = 'array' THEN r.data->'memberIds' ELSE '[]'::jsonb END) m(user_id)
       JOIN users u ON u.id = m.user_id LEFT JOIN shift_prefs p ON p.user_id = u.id
      WHERE r.collection = 'networks' AND NOT r.deleted
        AND NOT EXISTS (SELECT 1 FROM shift_notices n WHERE n.user_id = u.id AND n.kind = 'tomorrow' AND n.day = $1)
      GROUP BY u.id, u.email, u.email_verified_at, p.evening, p.at, p.changes, p.mail`,
    [tomorrow]
  )
  const due = rows.filter((row) => prefsOf(row).evening && isDue(prefsOf(row).at, now.minutes))
  if (!due.length) return 0
  const networks = new Map((await loadNetworks([...new Set(due.flatMap((r) => r.networks))])).map((n) => [n.id, n]))
  let count = 0
  for (const row of due) {
    try {
      const notice = tomorrowNotice(row.networks.map((id) => networks.get(id)).filter(Boolean), row.id, now.date)
      // спершу записати, потім слати: два сервери під час викладки не надішлють двічі
      const claim = await pool.query(
        `INSERT INTO shift_notices (id, user_id, network_id, kind, day, state, title, body) VALUES ($1, $2, $3, 'tomorrow', $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
        [randomUUID(), row.id, notice?.networkId ?? null, tomorrow, notice?.state ?? null, notice?.title ?? '', notice?.body ?? '']
      )
      if (!claim.rowCount || !notice) continue
      await deliver({ userId: row.id, email: row.email, prefs: prefsOf(row), notice, kind: 'tomorrow', day: tomorrow })
      count += 1
    } catch (err) {
      console.error('Сповіщення про зміни: завтра', err.message)
    }
  }
  return count
}

const hashOf = (days) => createHash('sha256').update(JSON.stringify(Object.entries(days).sort())).digest('hex').slice(0, 24)

let checkedAt = null // час бази на минулій перевірці
let checkedDay = null

/** Зміни графіка: порівняти з тим, що людина вже знає. */
export async function sendChanges(today = clockIn(TZ).date) {
  const full = checkedDay !== today
  const started = (await pool.query('SELECT now() AS at')).rows[0].at
  const { rows: touched } = await pool.query(
    `SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND jsonb_array_length(CASE WHEN jsonb_typeof(data->'memberIds') = 'array' THEN data->'memberIds' ELSE '[]'::jsonb END) > 0
        AND ($1::timestamptz IS NULL OR updated_at > $1::timestamptz - interval '10 seconds' OR id IN (SELECT network_id FROM shift_seen WHERE pending IS NOT NULL))`,
    [full ? null : checkedAt]
  )
  let count = 0
  for (const { id, data } of touched) {
    const network = { ...data, id }
    const seen = new Map((await pool.query('SELECT *, pending_at <= now() - make_interval(secs => $2) AS settled FROM shift_seen WHERE network_id = $1', [id, SETTLE_MS / 1000])).rows.map((r) => [r.user_id, r]))
    const changes = []
    for (const userId of network.memberIds) {
      try {
        const change = await checkPerson(network, userId, seen.get(userId), today)
        if (change) changes.push(change)
      } catch (err) {
        if (err.code !== '23503') console.error('Сповіщення про зміни: графік', err.message) // 23503 — акаунта вже немає
      }
    }
    count += changes.length
    if (changes.length) {
      try {
        await tellOwner(network, changes)
      } catch (err) {
        console.error('Сповіщення про зміни: власнику', err.message)
      }
    }
    // людину звільнили — її графік у цій мережі більше не пам’ятаємо
    const gone = [...seen.keys()].filter((userId) => !network.memberIds.includes(userId))
    if (gone.length) await pool.query('DELETE FROM shift_seen WHERE network_id = $1 AND user_id = ANY($2)', [id, gone])
  }
  checkedAt = started
  checkedDay = today
  return count
}

/** Власник увімкнув «Зміни в графіку» — чий графік змінено (одне повідомлення на всіх, кого правили разом). */
async function tellOwner(network, changes) {
  const row = (await pool.query('SELECT * FROM shift_prefs WHERE user_id = $1 AND changes', [network.ownerId])).rows[0]
  if (!row) return
  const notice = staffNotice(network, changes, await namesOf(changes.map((c) => c.userId)))
  await pool.query(`INSERT INTO shift_notices (id, user_id, network_id, kind, day, state, title, body) VALUES ($1, $2, $3, 'staff', $4, $5, $6, $7)`, [randomUUID(), network.ownerId, network.id, notice.day, notice.person, notice.title, notice.body])
  await deliver({ userId: network.ownerId, prefs: prefsOf(row), notice, kind: 'staff', day: notice.day })
}

/** Графік людини змінився й правки закінчено → сказати їй (якщо не вимкнула) і повернути { userId, day, text }. */
async function checkPerson(network, userId, row, today) {
  const days = scheduleOf(network, userId, today)
  const json = JSON.stringify(days)
  // уперше бачимо людину в мережі — просто запам’ятати
  if (!row) return void (await pool.query('INSERT INTO shift_seen (user_id, network_id, days) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [userId, network.id, json]))
  const keys = changedDays(row.days, days, today)
  if (!keys.length || network.staffAccess?.[userId]?.paused) {
    // змін немає (або повернули, як було) — лише зсунути вікно днів
    if (row.pending || hashOf(row.days) !== hashOf(days)) await pool.query('UPDATE shift_seen SET days = $3, pending = NULL, pending_at = NULL WHERE user_id = $1 AND network_id = $2', [userId, network.id, json])
    return
  }
  const hash = hashOf(days)
  if (row.pending !== hash) {
    await pool.query('UPDATE shift_seen SET pending = $3, pending_at = now() WHERE user_id = $1 AND network_id = $2', [userId, network.id, hash])
    return
  }
  if (!row.settled) return
  const done = await pool.query('UPDATE shift_seen SET days = $3, pending = NULL, pending_at = NULL WHERE user_id = $1 AND network_id = $2 AND pending = $4', [userId, network.id, json, hash])
  if (!done.rowCount) return
  const person = (await pool.query('SELECT CASE WHEN u.email_verified_at IS NULL THEN NULL ELSE u.email END AS email, p.* FROM users u LEFT JOIN shift_prefs p ON p.user_id = u.id WHERE u.id = $1', [userId])).rows[0]
  if (!person) return
  const prefs = prefsOf(person)
  const change = { userId, day: keys[0], text: changeText(network, row.days, days, keys) }
  if (!prefs.changes) return change
  const notice = { title: 'Графік змінено', body: change.text, networkId: network.id }
  await pool.query(`INSERT INTO shift_notices (id, user_id, network_id, kind, day, title, body) VALUES ($1, $2, $3, 'changed', $4, $5, $6)`, [randomUUID(), userId, network.id, keys[0], notice.title, notice.body])
  await deliver({ userId, email: person.email, prefs, notice, kind: 'changed', day: keys[0] })
  return change
}

let running = false
let eveningAt = 0
export async function tick() {
  if (running || !pool) return
  running = true
  try {
    await sendChanges()
    // вечірні — раз на хвилину: частіше немає сенсу
    if (Date.now() - eveningAt < EVENING_MS) return
    eveningAt = Date.now()
    await sendEvening()
    await sendTeam()
  } catch (err) {
    console.error('Сповіщення про зміни', err.message)
  } finally {
    running = false
  }
}

/** Після підготовки бази: раз на 10 секунд (SHIFT_TICK_MS — лише для перевірок). */
export function startShiftNotices() {
  setInterval(tick, TICK_MS).unref?.()
}

/* ---------- API ---------- */

/**
 * GET /api/shift-notices → { notices: [{ id, kind, networkId, day, title, body, createdAt, person }] } — дзвіночок: про завтра (а
 * вранці — вже «Сьогодні…») і зміни графіка за останні 3 дні.
 */
export async function notices({ user }) {
  const today = clockIn(TZ).date
  const { rows } = await pool.query(
    `SELECT *, day::text AS day_text FROM shift_notices WHERE user_id = $1 AND title <> ''
        AND ((kind IN ('tomorrow', 'team') AND day >= $2) OR (kind IN ('changed', 'staff') AND created_at > now() - interval '3 days')) ORDER BY created_at DESC LIMIT 20`,
    [user.id, today]
  )
  return {
    notices: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      networkId: r.network_id,
      day: r.day_text,
      ...(r.kind === 'staff' && r.state ? { person: r.state } : {}),
      title: !aboutChange(r.kind) && r.day_text === today ? r.title.replace(/^Завтра/, 'Сьогодні') : r.title,
      body: r.body,
      createdAt: new Date(r.created_at).toISOString(),
    })),
  }
}

/** Налаштування людини. chosen — уже зберігала; власнику без чужих мереж доти все вимкнено. */
export async function readPrefs(user) {
  const row = (await pool.query('SELECT * FROM shift_prefs WHERE user_id = $1', [user.id])).rows[0]
  const common = { mailReady: mailMode() !== 'off', chosen: Boolean(row) }
  if (row) return { ...prefsOf(row), ...common }
  const { rows } = await pool.query("SELECT 1 FROM records WHERE collection = 'networks' AND NOT deleted AND data->'memberIds' @> to_jsonb($1::text) LIMIT 1", [user.id])
  return { ...DEFAULT_PREFS, ...(rows.length ? {} : { evening: false, changes: false }), ...common }
}

const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

/** POST /api/shift-notices/prefs { evening?, at?, changes?, mail? } → налаштування; зіпсоване — лишається, як було. */
export async function savePrefs({ user }, body) {
  const now = await readPrefs(user)
  const flag = (key) => (typeof body?.[key] === 'boolean' ? body[key] : now[key])
  const next = {
    // сторінка, відкрита до 2026-12-16, «не нагадувати» ще надсилає порожнім часом
    evening: body?.at === '' ? false : flag('evening'),
    at: isTime(body?.at) ? body.at : now.at,
    changes: flag('changes'),
    mail: flag('mail'),
  }
  await pool.query(
    `INSERT INTO shift_prefs (user_id, evening, at, changes, mail) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE SET evening = EXCLUDED.evening, at = EXCLUDED.at, changes = EXCLUDED.changes, mail = EXCLUDED.mail`,
    [user.id, next.evening, next.at, next.changes, next.mail]
  )
  return { ...next, mailReady: now.mailReady, chosen: true }
}
