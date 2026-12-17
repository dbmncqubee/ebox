/**
 * Сповіщення про зміни (власник 2026-12-16: «пуш уведомления для работников чтобы они понимали когда им на работу когда
 * выходной предуприждать за день»; вибрав варіант A «Спокійний»):
 *   tomorrow — увечері (типово о 19:00 за Києвом, час людина вибирає сама): «Завтра на роботу» або — лише перед ПЕРШИМ вихідним —
 *              «Завтра вихідний» з датою наступної зміни. Довга відпустка — одне повідомлення, а не щовечора;
 *   changed  — графік людини змінили: одразу (за 20 секунд після останньої правки — кілька днів поспіль ідуть одним повідомленням).
 * Власнику мережі — про його людей (і про нього самого, якщо задав собі графік):
 *   team     — увечері: хто завтра працює, о котрій і де;
 *   staff    — чий графік змінено.
 * Запити на вихідний (server/day-requests.js) — ask, offer, answer — ідуть тим самим каналом (tell).
 *
 * ЛИШЕ пуш на пристрій — листів про роботу чи графік немає (власник 2026-12-17: «уведомелние про работу или график на почту приходить
 * не должны только пуш на устрйове! при чем на каждом устройстве своя настройка уведомления!»). Налаштування — у КОЖНОГО ПРИСТРОЮ свої
 * (shift_devices, ключ — сеанс): «Нагадувати про завтра» з часом і «Зміни в графіку». Телефон і браузер — пуш (server/push.js);
 * програма для Windows показує сповіщення сама — за своїми налаштуваннями (later / quiet у notices).
 * Дзвіночок у EBox — спільний: працівнику — завжди (про завтра — з 19:00 або з часу найранішого пристрою), власнику — коли
 * ввімкнув хоч на одному пристрої.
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
import { placesOf } from './members.js'
import { sendPush, state as pushState } from './push.js'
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

export const DEFAULT_PREFS = { evening: true, at: '19:00', changes: true, requests: true }

export const SHIFT_NOTICES_SCHEMA = `
-- що сказано (дзвіночок — останні дні). state: tomorrow — work/off/vacation/away, staff — чий графік змінено. tomorrow чи team з порожнім title — увечері сказати було нічого, але цей день уже розглянуто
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
-- сповіщення про зміни (server/shift-notices.js): налаштування ПРИСТРОЮ (сеансу). program — програма для Windows: увімкнено / вимкнено
-- (у браузері й на телефоні це — підписка, push_subscriptions). sent — про який день цьому пристрою вже нагадали
DO $$ BEGIN
  IF to_regclass('shift_devices') IS NULL THEN
    CREATE TABLE shift_devices (
      session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      program    boolean,
      evening    boolean NOT NULL DEFAULT true,
      at         text NOT NULL DEFAULT '19:00',
      changes    boolean NOT NULL DEFAULT true,
      sent       date
    );
    INSERT INTO shift_devices (session_id, sent)
      SELECT DISTINCT p.session_id, (SELECT max(n.day) FROM shift_notices n WHERE n.user_id = p.user_id AND n.kind IN ('tomorrow', 'team')) FROM push_subscriptions p;
    -- до 2026-12-17 налаштування були спільні для всіх пристроїв людини (shift_prefs): перенести на ті, де вона вже ввійшла.
    -- Стара таблиця лишається недоторкана (повернути попередню версію сервера) — більше ніде не вживається
    IF to_regclass('shift_prefs') IS NOT NULL THEN
      INSERT INTO shift_devices (session_id, program, evening, at, changes)
        SELECT s.id, CASE WHEN s.device->>'deviceName' LIKE 'Програма EBox%' THEN p.evening OR p.changes END, p.evening, p.at, p.changes
          FROM shift_prefs p JOIN sessions s ON s.user_id = p.user_id
        ON CONFLICT (session_id) DO UPDATE SET evening = EXCLUDED.evening, at = EXCLUDED.at, changes = EXCLUDED.changes;
    END IF;
    -- листи про зміни, що ще чекали в черзі, — уже ні
    DELETE FROM mail_outbox WHERE kind = 'shift' AND sent_at IS NULL;
  END IF;
END $$;
-- запити на вихідний і відповіді на них (server/day-requests.js) — свій перемикач на кожному пристрої (власник 2026-12-17)
ALTER TABLE shift_devices ADD COLUMN IF NOT EXISTS requests boolean NOT NULL DEFAULT true;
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
 * задано на дату чи постійним графіком, у людини свій графік у цій точці або точка має вихідні (тобто це справжній розклад, а не «відчинено щодня»).
 */
export function knownDay(network, userId, placeIds, key) {
  const day = staffDayOf(network, userId, placeIds, key)
  if (day.dated || day.planned) return { kind: day.kind, shifts: day.shifts }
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

const prefsOf = (row) => ({ evening: row?.evening ?? DEFAULT_PREFS.evening, at: row?.at ?? DEFAULT_PREFS.at, changes: row?.changes ?? DEFAULT_PREFS.changes, requests: row?.requests ?? DEFAULT_PREFS.requests })

/** Пристрій d увімкнено: підписка на пуш або програма для Windows. */
const DEVICE_ON = '(d.program OR EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.session_id = d.session_id))'

/** Скільки мс лишилось до кінця дня за Києвом: «Завтра…», доставлене вже завтра, збрехало б. */
const untilMidnight = () => Math.max(60_000, (24 * 60 - clockIn(TZ).minutes) * 60_000)

const aboutChange = (kind) => kind === 'changed' || kind === 'staff'

/** Запит на вихідний (server/day-requests.js): ask — просить працівник, offer — пропонує власник, answer — відповіли. */
const aboutRequest = (kind) => kind === 'ask' || kind === 'offer' || kind === 'answer'

/** Пуш на пристрої sessions (програма для Windows дізнається «живим» каналом і покаже сама). */
async function deliver({ userId, sessions, notice, kind, day, tag = `shift-${kind}` }) {
  // дзвіночок на відкритих пристроях — одразу
  await announceScopes([`user:${userId}`])
  if (!sessions.length) return
  const url = `/#/networks/${notice.networkId}/schedule${notice.person ? `/people/${notice.person}` : ''}${kind === 'changed' || aboutRequest(kind) || notice.person ? `?day=${day}` : ''}`
  const ttlMs = aboutChange(kind) || aboutRequest(kind) ? 24 * 60 * 60_000 : untilMidnight()
  // пуш має межу 4 КБ: довгий список обрізаємо, повний — у дзвіночку
  const body = notice.body.length > 900 ? `${notice.body.slice(0, 900)}…` : notice.body
  await sendPush(sessions, { title: notice.title, body, url, tag }, { ttl: Math.round(ttlMs / 1000) })
}

/** Мережі, де ці люди — власники чи працівники. */
const networksOf = async (userIds) =>
  (await pool.query("SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND (data->>'ownerId' = ANY($1) OR data->'memberIds' ?| $1)", [userIds])).rows.map((r) => ({ ...r.data, id: r.id }))

/** id → «Лисенко О.» */
const namesOf = async (ids) => new Map((await pool.query('SELECT * FROM users WHERE id = ANY($1)', [ids])).rows.map((u) => [u.id, formatShortName(toAccount(u))]))

/** Настав вибраний час (і ще дві години після нього — якщо сервер саме тоді не працював). */
function isDue(time, minutes) {
  const at = toMinutes(time)
  return at != null && minutes >= at && minutes <= at + LATE_MIN
}

/** Записати в дзвіночок вечірнє сповіщення; розглянули вже раніше (інший пристрій — на ранішу годину) — оновити, графік міг змінитись. */
const keepEvening = (userId, kind, day, notice) =>
  pool.query(
    `INSERT INTO shift_notices (id, user_id, network_id, kind, day, state, title, body) VALUES ($1, $2, $3, '${kind}', $4, $5, $6, $7)
     ON CONFLICT (user_id, day) WHERE kind = '${kind}' DO UPDATE SET network_id = EXCLUDED.network_id, state = EXCLUDED.state, title = EXCLUDED.title, body = EXCLUDED.body`,
    [randomUUID(), userId, notice?.networkId ?? null, day, notice?.state ?? null, notice?.title ?? '', notice?.body ?? '']
  )

/**
 * Вечірні нагадування: пристрої, чий час настав і яким про завтра ще не казали; о 19:00 — ще й дзвіночок працівникам, у яких
 * сповіщень не ввімкнено ніде. Текст — щоразу свіжий: між 18:00 одного пристрою і 22:00 іншого графік могли змінити.
 */
export async function sendEvening(now = clockIn(TZ)) {
  const tomorrow = addDays(now.date, 1)
  const devices = (
    await pool.query(`SELECT d.session_id, d.at, s.user_id FROM shift_devices d JOIN sessions s ON s.id = d.session_id WHERE d.evening AND d.sent IS DISTINCT FROM $1 AND ${DEVICE_ON}`, [tomorrow])
  ).rows.filter((d) => isDue(d.at, now.minutes))
  const people = new Map() // людина → пристрої, яким час
  for (const d of devices) people.set(d.user_id, [...(people.get(d.user_id) ?? []), d.session_id])
  if (isDue(DEFAULT_PREFS.at, now.minutes)) {
    const { rows } = await pool.query(
      `SELECT DISTINCT u.id FROM records r CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.data->'memberIds') = 'array' THEN r.data->'memberIds' ELSE '[]'::jsonb END) m(user_id)
         JOIN users u ON u.id = m.user_id
        WHERE r.collection = 'networks' AND NOT r.deleted
          AND NOT EXISTS (SELECT 1 FROM shift_notices n WHERE n.user_id = u.id AND n.kind = 'tomorrow' AND n.day = $1)`,
      [tomorrow]
    )
    for (const { id } of rows) if (!people.has(id)) people.set(id, [])
  }
  if (!people.size) return 0
  const networks = await networksOf([...people.keys()])
  let count = 0
  for (const [userId, due] of people) {
    try {
      // спершу зайняти пристрої, потім слати: два сервери під час викладки не надішлють двічі
      const sessions = due.length
        ? (await pool.query('UPDATE shift_devices SET sent = $2 WHERE session_id = ANY($1) AND sent IS DISTINCT FROM $2 RETURNING session_id', [due, tomorrow])).rows.map((r) => r.session_id)
        : []
      if (due.length && !sessions.length) continue
      const mine = networks.filter((n) => (n.memberIds ?? []).includes(userId))
      const owned = networks.filter((n) => n.ownerId === userId)
      const found = [
        mine.length && ['tomorrow', tomorrowNotice(mine, userId, now.date)],
        // власнику — лише коли ввімкнув на пристрої
        owned.length && sessions.length && ['team', teamNotice(owned, userId, now.date, await namesOf([...new Set([userId, ...owned.flatMap((n) => n.memberIds ?? [])])]))],
      ].filter(Boolean)
      for (const [kind, notice] of found) {
        await keepEvening(userId, kind, tomorrow, notice)
        if (!notice) continue
        await deliver({ userId, sessions, notice, kind, day: tomorrow })
        count += 1
      }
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
        const change = await checkPerson(network, userId, seen.get(userId), today, started)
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

/** Пристрої людини, де ввімкнено «Зміни в графіку» (changes) чи «Запити на вихідний» (requests). */
const devicesWith = async (column, userId) =>
  (await pool.query(`SELECT d.session_id FROM shift_devices d JOIN sessions s ON s.id = d.session_id WHERE s.user_id = $1 AND d.${column} AND ${DEVICE_ON}`, [userId])).rows.map((r) => r.session_id)
const changeDevices = (userId) => devicesWith('changes', userId)

/** Запит на вихідний і відповіді на нього: рядок у дзвіночку — завжди, пуш — на пристрої з «Запитами на вихідний». Запит уже записано — збій тут його не скасовує. */
export async function tell({ id, userId, networkId, kind, title, body, person, day, tag }) {
  try {
    await pool.query('INSERT INTO shift_notices (id, user_id, network_id, kind, day, state, title, body) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING', [id, userId, networkId, kind, day, person, title, body])
    await deliver({ userId, sessions: await devicesWith('requests', userId), notice: { title, body, networkId, person }, kind, day, tag })
  } catch (err) {
    console.error('Сповіщення про запит на вихідний', err.message)
  }
}

/** Власник увімкнув «Зміни в графіку» хоч на одному пристрої — чий графік змінено (одне повідомлення на всіх, кого правили разом). */
async function tellOwner(network, changes) {
  const sessions = await changeDevices(network.ownerId)
  if (!sessions.length) return
  const notice = staffNotice(network, changes, await namesOf(changes.map((c) => c.userId)))
  await pool.query(`INSERT INTO shift_notices (id, user_id, network_id, kind, day, state, title, body) VALUES ($1, $2, $3, 'staff', $4, $5, $6, $7)`, [randomUUID(), network.ownerId, network.id, notice.day, notice.person, notice.title, notice.body])
  await deliver({ userId: network.ownerId, sessions, notice, kind: 'staff', day: notice.day })
}

/**
 * Графік людини змінився й правки закінчено → сказати їй і повернути { userId, day, text }.
 * at — час перевірки, один на всіх: кого змінили разом, у тих і очікування скінчиться разом (власнику — одне повідомлення).
 */
async function checkPerson(network, userId, row, today, at) {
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
    await pool.query('UPDATE shift_seen SET pending = $3, pending_at = $4 WHERE user_id = $1 AND network_id = $2', [userId, network.id, hash, at])
    return
  }
  if (!row.settled) return
  const done = await pool.query('UPDATE shift_seen SET days = $3, pending = NULL, pending_at = NULL WHERE user_id = $1 AND network_id = $2 AND pending = $4', [userId, network.id, json, hash])
  if (!done.rowCount) return
  const change = { userId, day: keys[0], text: changeText(network, row.days, days, keys) }
  const notice = { title: 'Графік змінено', body: change.text, networkId: network.id }
  await pool.query(`INSERT INTO shift_notices (id, user_id, network_id, kind, day, title, body) VALUES ($1, $2, $3, 'changed', $4, $5, $6)`, [randomUUID(), userId, network.id, keys[0], notice.title, notice.body])
  await deliver({ userId, sessions: await changeDevices(userId), notice, kind: 'changed', day: keys[0] })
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
 * GET /api/shift-notices → { notices: [{ id, kind, networkId, day, title, body, createdAt, person, later, quiet }] } — дзвіночок: про
 * завтра (а вранці — вже «Сьогодні…») і зміни графіка за останні 3 дні. Програмі для Windows, яка показує їх сама: later — час
 * нагадування на цьому пристрої ще не настав, quiet — на ньому вимкнено.
 */
export async function notices({ user, sessionId }) {
  const { date: today, minutes } = clockIn(TZ)
  const device = await deviceRow(sessionId)
  const prefs = prefsOf(device)
  const about = (r) => {
    // запити — і власнику, доки сам не вимкнув (власник 2026-12-17: «запроссы и ответы … показывай пуш как на телефоне браузере и пк»)
    if (aboutRequest(r.kind)) return device?.program === false || !prefs.requests ? { quiet: true } : {}
    const change = aboutChange(r.kind)
    // не вмикали й не вимикали — працівнику показуємо, власнику ні
    if (!(device?.program ?? (r.kind === 'tomorrow' || r.kind === 'changed')) || !(change ? prefs.changes : prefs.evening)) return { quiet: true }
    return !change && r.day_text !== today && minutes < toMinutes(prefs.at) ? { later: true } : {}
  }
  const { rows } = await pool.query(
    `SELECT *, day::text AS day_text FROM shift_notices WHERE user_id = $1 AND title <> ''
        AND ((kind IN ('tomorrow', 'team') AND day >= $2) OR (kind IN ('changed', 'staff', 'answer') AND created_at > now() - interval '3 days')
          -- «просить» і «пропонує» — доки на них чекають: запит той самий і з того часу не змінився (id = запит.rev)
          OR (kind IN ('ask', 'offer') AND EXISTS (SELECT 1 FROM day_requests q WHERE q.id || '.' || q.rev = shift_notices.id AND q.status IN ('owner', 'staff') AND q.last_day >= $2))) ORDER BY created_at DESC LIMIT 20`,
    [user.id, today]
  )
  return {
    notices: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      networkId: r.network_id,
      day: r.day_text,
      ...((r.kind === 'staff' || aboutRequest(r.kind)) && r.state ? { person: r.state } : {}),
      title: !aboutChange(r.kind) && !aboutRequest(r.kind) && r.day_text === today ? r.title.replace(/^Завтра/, 'Сьогодні') : r.title,
      body: r.body,
      createdAt: new Date(r.created_at).toISOString(),
      ...about(r),
    })),
  }
}

const deviceRow = async (sessionId) => (await pool.query('SELECT * FROM shift_devices WHERE session_id = $1', [sessionId])).rows[0]

/** Налаштування ЦЬОГО пристрою. Програмі для Windows (app) — ще й on: доки не чіпали, працівнику ввімкнено все, власнику — лише запити. */
export async function readPrefs({ user, sessionId }, body) {
  const row = await deviceRow(sessionId)
  if (body?.app !== true) return prefsOf(row)
  if (row?.program != null) return { ...prefsOf(row), on: row.program }
  const staff = (await pool.query("SELECT 1 FROM records WHERE collection = 'networks' AND NOT deleted AND data->'memberIds' @> to_jsonb($1::text) LIMIT 1", [user.id])).rowCount > 0
  return { ...prefsOf(row), ...(staff ? {} : { evening: false, changes: false }), on: true }
}

const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

/** POST /api/shift-notices/state { endpoint, app } → { evening, at, changes, requests, on, key } — цей пристрій. */
export const state = async (who, body) => ({ ...(await pushState(who, body)), ...(await readPrefs(who, body)) })

/** POST /api/shift-notices/prefs { evening?, at?, changes?, requests?, app?, on? } → налаштування цього пристрою; зіпсоване — лишається, як було. */
export async function savePrefs(who, body) {
  const now = await readPrefs(who, body)
  const flag = (key) => (typeof body?.[key] === 'boolean' ? body[key] : now[key])
  const next = { evening: flag('evening'), at: isTime(body?.at) ? body.at : now.at, changes: flag('changes'), requests: flag('requests'), ...(body?.app === true ? { on: flag('on') } : {}) }
  await pool.query(
    `INSERT INTO shift_devices (session_id, program, evening, at, changes, requests) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (session_id) DO UPDATE SET program = COALESCE(EXCLUDED.program, shift_devices.program), evening = EXCLUDED.evening, at = EXCLUDED.at, changes = EXCLUDED.changes, requests = EXCLUDED.requests`,
    [who.sessionId, next.on ?? null, next.evening, next.at, next.changes, next.requests]
  )
  return next
}
