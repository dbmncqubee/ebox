/**
 * Сповіщення про роботу й графік. На пристрої — лише увімкнути чи вимкнути (власник 2026-12-17: «в настройках удали все параметры настрйоки
 * только включить и выключить автоматически в 20:00 … за день до смены упоминания если 2 выходных подрят то 1 раз только прислать с датой
 * от и до … на выходных не прысылать присылать все изменения сразу»):
 *   tomorrow — о 20:00 за Києвом напередодні зміни: «Завтра на роботу». Перед першим вихідним — один раз на всі поспіль: «Вихідні 19–20 грудня»
 *              і коли наступна зміна; посеред вихідних мовчимо, доки завтра не на роботу. Відпустка й «не працює» — так само;
 *   changed  — графік людини змінили: одразу (за 20 секунд після останньої правки — кілька днів поспіль ідуть одним повідомленням).
 * Власнику мережі — про його людей (і про нього самого, якщо задав собі графік):
 *   team     — о 20:00: хто завтра працює, о котрій і де;
 *   staff    — чий графік змінено, якщо змінив не він сам (про власні правки не кажемо).
 * Запити на вихідний (server/day-requests.js) — ask, offer, answer — ідуть тим самим каналом (tell), одразу.
 *
 * ЛИШЕ пуш на пристрій — листів про роботу чи графік немає (власник 2026-12-17: «на почту приходить не должны только пуш на устрйове!
 * при чем на каждом устройстве своя настройка уведомления!»). Телефон і браузер — увімкнено, коли є підписка (server/push.js); програма для
 * Windows показує сповіщення сама й увімкнена, доки її не вимкнули (shift_devices.program). Дзвіночок у EBox — спільний: працівнику —
 * завжди, власнику «хто працює» — коли ввімкнено хоч один пристрій.
 *
 * Мовчимо, коли графік невідомий: точка цілодобова або відчинена щодня, а своїх годин у людини немає — EBox не знає, коли саме
 * вона працює (known). Призупинених не турбуємо.
 *
 * Графік — той самий, що в «Графіку» (src/lib/work-hours.js staffDayOf). Зміни шукаємо порівнянням із тим, що людина вже знає
 * (shift_seen — дні на три місяці вперед), тож не важливо, звідки графік змінили. Раз на 10 секунд: мережі, змінені з минулого разу,
 * і ті, де зміна ще чекає; усі — після запуску й раз на добу (вікно днів зсувається).
 */
import { createHash, randomUUID } from 'node:crypto'

import { toAccount } from './auth.js'
import { pool } from './db.js'
import { placesOf } from './members.js'
import { sendPush, state as pushState } from './push.js'
import { announceScopes } from './sync.js'
import { addDays, clockIn, DAY_FULL, DAY_SHORT, daysOf, hasOwnSchedule, staffDayOf, staffSchedules, toMinutes, weekdayOfKey } from '../src/lib/work-hours.js'
import { rangeText } from '../src/lib/day-request-text.js'
import { formatShortName } from '../src/lib/user-name.js'

const TZ = 'Europe/Kyiv'
const AT = process.env.SHIFT_AT || '20:00' // вечірнє нагадування (SHIFT_AT — лише для перевірок)
const AHEAD = 92 // на скільки днів уперед пам’ятаємо графік людини
const FREE_MAX = 120 // довша перерва — без дати «до»
const SETTLE_MS = Number(process.env.SHIFT_SETTLE_MS) || 20_000 // власник закінчив правити (SHIFT_SETTLE_MS — лише для перевірок)
const TICK_MS = Number(process.env.SHIFT_TICK_MS) || 10_000
const EVENING_MS = Number(process.env.SHIFT_TICK_MS) || 60_000
const LATE_MIN = 120 // сервер не працював о 20:00 — надіслати ще протягом двох годин, пізніше вже ні
const MONTHS_OF = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня']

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
-- evening, at, changes, requests більше не читаються (з 2026-12-17 на пристрої лише «увімкнено»); стовпці лишаються для попередньої версії сервера.
-- Вимикали все — сповіщення вимкнено зовсім
ALTER TABLE shift_devices ADD COLUMN IF NOT EXISTS requests boolean NOT NULL DEFAULT true;
WITH silent AS (
  UPDATE shift_devices SET evening = true, changes = true, requests = true, program = CASE WHEN program IS NOT NULL THEN false END
   WHERE NOT evening AND NOT changes AND NOT requests RETURNING session_id
) DELETE FROM push_subscriptions WHERE session_id IN (SELECT session_id FROM silent);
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
const titleOf = (state) => `Завтра ${TITLES[state]}`
const FREE = { off: 'вихідні', vacation: 'відпустка', sick: 'лікарняний', away: 'перерва' }
const pluralDays = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'дні' : 'днів')

/** «Вихідні 19–20 грудня», «Відпустка і вихідні 15–20 грудня» — усі вільні дні поспіль. */
function freeTitle(kinds, from, to) {
  const text = [...new Set(kinds)].map((k) => FREE[k]).join(' і ')
  return `${text[0].toLocaleUpperCase('uk')}${text.slice(1)} ${rangeText(from, to)}`
}

/** Мережі, де людина працює (не власник, не призупинена). */
const working = (networks, userId) => networks.filter((n) => n.ownerId !== userId && (n.memberIds ?? []).includes(userId) && !n.staffAccess?.[userId]?.paused)

/**
 * Що сказати людині ввечері дня today про завтра: { state, title, body, networkId } або null.
 * Вільні дні — один раз, перед першим (сьогодні працює, завтра ні), з датами «від — до»; лікарняний — мовчимо, людина й так знає.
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
  const freeOf = (days) => days.find((d) => d.kind === 'vacation') ?? days.find((d) => d.kind === 'away') ?? days.find((d) => d.kind === 'off')
  const free = freeOf(next)
  if (!free || next.some((d) => d.kind === 'unknown' || d.kind === 'sick') || !on(today).some((d) => d.kind === 'work')) return null
  const notice = { state: free.kind, title: titleOf(free.kind), body: '', networkId: free.network.id }
  const kinds = [free.kind]
  for (let i = 2; i <= FREE_MAX; i += 1) {
    const key = addDays(today, i)
    const days = on(key)
    const back = days.filter((d) => d.kind === 'work')
    if (back.length) {
      const then = `Наступна зміна — ${longDay(key)}, ${shiftsText(back.flatMap((d) => d.shifts))}`
      if (kinds.length === 1) return { ...notice, body: then }
      return { ...notice, title: freeTitle(kinds, tomorrow, addDays(key, -1)), body: `${kinds.length} ${pluralDays(kinds.length)}. ${then}` }
    }
    if (days.some((d) => d.kind === 'unknown')) break // далі графіка не знаємо
    kinds.push(freeOf(days)?.kind ?? 'sick')
  }
  return notice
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
/** Текст «Графік змінено»: один день — «Чт, 17 грудня: 12:00–20:00 замість 09:00–18:00»; однакові поспіль — «15–18 грудня: відпустка»; різних — три найближчі й «ще N днів». */
export function changeText(network, before, after, keys) {
  const say = (text, names) => DAY_STATE[text] ?? shiftsText(names ? named(network, parseDay(text)) : parseDay(text))
  const places = (text) => parseDay(text).map((s) => s.at).join()
  // назва точки — коли працює не там, де мав (або мав вихідний)
  const moved = (key) => !(after[key] in DAY_STATE) && places(before[key]) !== places(after[key])
  if (keys.length === 1) {
    const [key] = keys
    const was = before[key]
    const old = was === 'unknown' ? '' : ` замість ${was in DAY_STATE ? { off: 'вихідного', vacation: 'відпустки', sick: 'лікарняного', away: 'тимчасової перерви' }[was] : say(was, moved(key))}`
    return `${shortDay(key)}: ${say(after[key], moved(key))}${old}`
  }
  const runs = []
  for (const key of keys) {
    const run = runs.at(-1)
    if (run && addDays(run.to, 1) === key && after[run.to] === after[key]) Object.assign(run, { to: key, days: run.days + 1, names: run.names || moved(key) })
    else runs.push({ from: key, to: key, days: 1, names: moved(key) })
  }
  const rest = runs.slice(3).reduce((sum, r) => sum + r.days, 0)
  return `${runs.slice(0, 3).map((r) => `${r.days === 1 ? shortDay(r.from) : rangeText(r.from, r.to)}: ${say(after[r.from], r.names)}`).join('; ')}${rest ? ` і ще ${rest} ${pluralDays(rest)}` : ''}`
}

/* ---------- надсилання ---------- */

/** Сеанси з увімкненими сповіщеннями: є підписка на пуш або програма для Windows, яку не вимикали. */
const SESSIONS_ON = `sessions s LEFT JOIN shift_devices d ON d.session_id = s.id
  WHERE (COALESCE(d.program, s.device->>'deviceName' LIKE 'Програма EBox%', false) OR EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.session_id = s.id))`

/** Скільки мс лишилось до кінця дня за Києвом: «Завтра…», доставлене вже завтра, збрехало б. */
const untilMidnight = () => Math.max(60_000, (24 * 60 - clockIn(TZ).minutes) * 60_000)

const aboutChange = (kind) => kind === 'changed' || kind === 'staff'

/** Запит на вихідний (server/day-requests.js): ask — просить працівник, offer — пропонує власник, answer — відповіли; swap — колега просить підмінити (server/shift-swaps.js). */
const aboutRequest = (kind) => kind === 'ask' || kind === 'offer' || kind === 'answer' || kind === 'swap'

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

/** Настала 20:00 (і ще дві години після неї — якщо сервер саме тоді не працював). */
const isDue = (minutes) => minutes >= toMinutes(AT) && minutes <= toMinutes(AT) + LATE_MIN

/** Записати в дзвіночок вечірнє сповіщення; розглянули вже раніше (цей пристрій увімкнули пізніше за інші) — оновити, графік міг змінитись. */
const keepEvening = (userId, kind, day, notice) =>
  pool.query(
    `INSERT INTO shift_notices (id, user_id, network_id, kind, day, state, title, body) VALUES ($1, $2, $3, '${kind}', $4, $5, $6, $7)
     ON CONFLICT (user_id, day) WHERE kind = '${kind}' DO UPDATE SET network_id = EXCLUDED.network_id, state = EXCLUDED.state, title = EXCLUDED.title, body = EXCLUDED.body`,
    [randomUUID(), userId, notice?.networkId ?? null, day, notice?.state ?? null, notice?.title ?? '', notice?.body ?? '']
  )

/**
 * Вечірні нагадування о 20:00: увімкнені пристрої, яким про завтра ще не казали, і дзвіночок працівникам, у яких сповіщень не
 * ввімкнено ніде. Увімкнули пристрій між 20:00 і 22:00 — скаже одразу.
 */
export async function sendEvening(now = clockIn(TZ)) {
  if (!isDue(now.minutes)) return 0
  const tomorrow = addDays(now.date, 1)
  const people = new Map() // людина → пристрої
  for (const d of (await pool.query(`SELECT s.id, s.user_id FROM ${SESSIONS_ON} AND d.sent IS DISTINCT FROM $1`, [tomorrow])).rows) people.set(d.user_id, [...(people.get(d.user_id) ?? []), d.id])
  const { rows } = await pool.query(
    `SELECT DISTINCT u.id FROM records r CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.data->'memberIds') = 'array' THEN r.data->'memberIds' ELSE '[]'::jsonb END) m(user_id)
       JOIN users u ON u.id = m.user_id
      WHERE r.collection = 'networks' AND NOT r.deleted
        AND NOT EXISTS (SELECT 1 FROM shift_notices n WHERE n.user_id = u.id AND n.kind = 'tomorrow' AND n.day = $1)`,
    [tomorrow]
  )
  for (const { id } of rows) if (!people.has(id)) people.set(id, [])
  if (!people.size) return 0
  const networks = await networksOf([...people.keys()])
  let count = 0
  for (const [userId, due] of people) {
    try {
      // спершу зайняти пристрої, потім слати: два сервери під час викладки не надішлють двічі
      const sessions = due.length
        ? (await pool.query('INSERT INTO shift_devices (session_id, sent) SELECT unnest($1::text[]), $2::date ON CONFLICT (session_id) DO UPDATE SET sent = EXCLUDED.sent WHERE shift_devices.sent IS DISTINCT FROM EXCLUDED.sent RETURNING session_id', [due, tomorrow])).rows.map((r) => r.session_id)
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
    `SELECT id, data, updated_by FROM records WHERE collection = 'networks' AND NOT deleted AND jsonb_array_length(CASE WHEN jsonb_typeof(data->'memberIds') = 'array' THEN data->'memberIds' ELSE '[]'::jsonb END) > 0
        AND ($1::timestamptz IS NULL OR updated_at > $1::timestamptz - interval '10 seconds' OR id IN (SELECT network_id FROM shift_seen WHERE pending IS NOT NULL))`,
    [full ? null : checkedAt]
  )
  let count = 0
  for (const { id, data, updated_by: editor } of touched) {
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
    // про власні правки власнику не кажемо
    if (changes.length && editor !== network.ownerId) {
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

/** Пристрої людини, де сповіщення ввімкнено. */
const devicesOn = async (userId) => (await pool.query(`SELECT s.id FROM ${SESSIONS_ON} AND s.user_id = $1`, [userId])).rows.map((r) => r.id)

/** Запит на вихідний і відповіді на нього: рядок у дзвіночку — завжди, пуш — на ввімкнені пристрої. Запит уже записано — збій тут його не скасовує. */
export async function tell({ id, userId, networkId, kind, title, body, person, day, tag }) {
  try {
    await pool.query('INSERT INTO shift_notices (id, user_id, network_id, kind, day, state, title, body) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING', [id, userId, networkId, kind, day, person, title, body])
    await deliver({ userId, sessions: await devicesOn(userId), notice: { title, body, networkId, person }, kind, day, tag })
  } catch (err) {
    console.error('Сповіщення про запит на вихідний', err.message)
  }
}

/** Власнику, в якого ввімкнено хоч один пристрій, — чий графік змінено (одне повідомлення на всіх, кого правили разом). */
async function tellOwner(network, changes) {
  const sessions = await devicesOn(network.ownerId)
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
  await deliver({ userId, sessions: await devicesOn(userId), notice, kind: 'changed', day: keys[0] })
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
 * GET /api/shift-notices → { notices: [{ id, kind, networkId, day, title, body, createdAt, person, quiet }] } — дзвіночок: про завтра
 * (а вранці — вже «Сьогодні…») і зміни графіка за останні 3 дні. quiet — сповіщення в цій програмі для Windows вимкнено.
 */
export async function notices({ user, sessionId }) {
  const { date: today } = clockIn(TZ)
  const quiet = (await programOf(sessionId)) === false
  const { rows } = await pool.query(
    `SELECT *, day::text AS day_text FROM shift_notices WHERE user_id = $1 AND title <> ''
        AND ((kind IN ('tomorrow', 'team') AND day >= $2) OR (kind IN ('changed', 'staff', 'answer') AND created_at > now() - interval '3 days')
          -- «просить» і «пропонує» — доки на них чекають: запит той самий і з того часу не змінився (id = запит.rev)
          OR (kind IN ('ask', 'offer') AND EXISTS (SELECT 1 FROM day_requests q WHERE q.id || '.' || q.rev = shift_notices.id AND q.status IN ('owner', 'staff') AND q.last_day >= $2))
          -- підміна (id = прохання.людина.rev): власнику — доки чекає його, колезі — доки не відповів і є дні, яких ніхто не взяв
          OR (kind = 'ask' AND EXISTS (SELECT 1 FROM shift_swaps w WHERE w.id = split_part(shift_notices.id, '.', 1) AND w.rev::text = split_part(shift_notices.id, '.', 3) AND w.status = 'owner' AND w.last_day >= $2))
          OR (kind = 'swap' AND EXISTS (SELECT 1 FROM shift_swaps w WHERE w.id = split_part(shift_notices.id, '.', 1) AND w.status = 'peers' AND w.peers->shift_notices.user_id->>'answer' IS NULL
                AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(w.peers->shift_notices.user_id->'days') d WHERE NOT w.cover ? d AND d::date >= $2)))) ORDER BY created_at DESC LIMIT 20`,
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
      ...(quiet ? { quiet } : {}),
    })),
  }
}

/** Програма для Windows на цьому сеансі: true / false — увімкнули / вимкнули, null — не чіпали. */
const programOf = async (sessionId) => (await pool.query('SELECT program FROM shift_devices WHERE session_id = $1', [sessionId])).rows[0]?.program ?? null

/** POST /api/shift-notices/state { endpoint, app } → { on, key } — цей пристрій. Програма для Windows (app) увімкнена, доки її не вимкнули. */
export async function state(who, body) {
  const push = await pushState(who, body)
  return body?.app === true ? { ...push, on: (await programOf(who.sessionId)) ?? true } : push
}

/** POST /api/shift-notices/prefs { app: true, on } → { on } — увімкнути чи вимкнути програму для Windows (браузер і телефон — підпискою, push.js). */
export async function savePrefs({ sessionId }, body) {
  if (body?.app === true && typeof body.on === 'boolean') {
    await pool.query('INSERT INTO shift_devices (session_id, program) VALUES ($1, $2) ON CONFLICT (session_id) DO UPDATE SET program = EXCLUDED.program', [sessionId, body.on])
  }
  return body?.app === true ? { on: (await programOf(sessionId)) ?? true } : {}
}
