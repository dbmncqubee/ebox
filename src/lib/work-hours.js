/**
 * Робочий час працівників за днями тижня — спільне для програми й сервера (server/members.js).
 * network.hours / item.hours / staffAccess[id].hoursAt[точка] = { days: [Пн, Вт, Ср, Чт, Пт, Сб, Нд] }, кожен день — { from: "09:00", to: "21:00" } або null (вихідний).
 * Старий формат { from, to } — однаково щодня. Немає workHours — без обмежень.
 * Кінець раніше за початок — нічна зміна через північ (до ранку наступного дня).
 */

export const GRACE_MIN = 30 // запас до початку й після кінця робочого часу

export const DAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']
export const DAY_FULL = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П’ятниця', 'Субота', 'Неділя']
// «у понеділок з 09:00»
const DAY_AT = ['у понеділок', 'у вівторок', 'у середу', 'у четвер', 'у п’ятницю', 'у суботу', 'у неділю']

const TIME_RE = /^(\d{1,2}):(\d{2})$/

export const toMinutes = (hhmm) => {
  const m = TIME_RE.exec(String(hhmm ?? ''))
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

const validDay = (day) => (day && toMinutes(day.from) != null && toMinutes(day.to) != null ? { from: day.from, to: day.to } : null)

/** Дні тижня (7, з понеділка) або null — без обмежень. */
export function daysOf(workHours) {
  if (!workHours) return null
  if (Array.isArray(workHours.days)) return Array.from({ length: 7 }, (_, i) => validDay(workHours.days[i]))
  const one = validDay(workHours)
  return one ? Array.from({ length: 7 }, () => ({ ...one })) : null
}

/** Заготовки: щодня або пн–пт (сб, нд — вихідні) з тим самим часом. */
export function presetDays(kind, time = { from: '09:00', to: '21:00' }) {
  return Array.from({ length: 7 }, (_, i) => (kind === 'weekdays' && i >= 5 ? null : { from: time.from, to: time.to }))
}

/** Яка заготовка підходить до днів: 'everyday' | 'weekdays' | 'custom'. */
export function presetOf(days) {
  if (!days) return 'custom'
  const first = days.find(Boolean)
  if (!first) return 'custom'
  const same = (d) => d && d.from === first.from && d.to === first.to
  if (days.every(same)) return 'everyday'
  if (days.slice(0, 5).every(same) && !days[5] && !days[6]) return 'weekdays'
  return 'custom'
}

/** «Пн–Пт 09:00–21:00 · Сб, Нд вихідні» — підряд однакові дні разом. */
export function hoursSummary(days) {
  if (!days) return 'Без обмежень'
  if (!days.some(Boolean)) return 'Усі дні вихідні'
  const key = (d) => (d ? `${d.from}–${d.to}` : 'вихідні')
  const runs = []
  days.forEach((d, i) => {
    const last = runs[runs.length - 1]
    if (last && last.key === key(d)) last.end = i
    else runs.push({ key: key(d), start: i, end: i })
  })
  const label = (r) => (r.start === r.end ? DAY_SHORT[r.start] : r.end - r.start === 1 ? `${DAY_SHORT[r.start]}, ${DAY_SHORT[r.end]}` : `${DAY_SHORT[r.start]}–${DAY_SHORT[r.end]}`)
  if (runs.length === 1) return `Щодня ${runs[0].key === 'вихідні' ? 'вихідні' : runs[0].key}`
  return runs.map((r) => `${label(r)} ${r.key}`).join(' · ')
}

/** Відрізок дня в хвилинах від початку цього дня (нічна зміна — кінець > 1440), із запасом. */
function windowOf(day, grace) {
  const from = toMinutes(day.from)
  let to = toMinutes(day.to)
  if (to <= from) to += 1440
  return [from - grace, to + grace]
}

/**
 * Чи відкрито зараз. weekday — 0 = понеділок … 6 = неділя, minutes — хвилини від півночі (Київ).
 * Враховує нічну зміну вчорашнього дня й ранній запас завтрашнього.
 */
export function isOpenAt(workHours, weekday, minutes, grace = GRACE_MIN) {
  const days = daysOf(workHours)
  if (!days) return true
  for (const [offset, at] of [
    [0, minutes],
    [-1, minutes + 1440],
    [1, minutes - 1440],
  ]) {
    const day = days[(weekday + offset + 7) % 7]
    if (!day) continue
    const [start, end] = windowOf(day, grace)
    if (at >= start && at <= end) return true
  }
  return false
}

/** Найближчий початок роботи серед кількох графіків: «з 09:00» / «завтра з 09:00» / «у понеділок з 09:00» або null. */
export function nextOpening(list, weekday, minutes) {
  let best = null
  for (const workHours of list) {
    const days = daysOf(workHours)
    if (!days) continue
    for (let offset = 0; offset < 7; offset += 1) {
      const d = (weekday + offset) % 7
      const day = days[d]
      if (!day) continue
      const from = toMinutes(day.from)
      if (offset === 0 && from <= minutes) continue
      const at = offset * 1440 + from
      if (!best || at < best.at) best = { at, offset, d, from: day.from }
      break
    }
  }
  if (!best) return null
  if (best.offset === 0) return `з ${best.from}`
  if (best.offset === 1) return `завтра з ${best.from}`
  return `${DAY_AT[best.d]} з ${best.from}`
}

/*
 * Робочий час точок (рішення власника 2026-12-01: «різний час роботи може бути»): network.hours = { days } — загальний графік
 * магазинів і складів (немає — цілодобово); у точки item.hours — свій { days }, 'any' (цілодобово) або немає (як у мережі).
 * Працівники (рішення власника 2026-12-04: «завжди як у магазину, якщо людині вручну не вказано; час людини налаштовується на
 * кожному магазині окремо»): у кожній своїй точці — за її графіком або за своїм у цій точці staffAccess[id].hoursAt[точка].
 * Загального графіка працівників (network.staffHours) більше немає — не діє.
 */

/** Графік точки: { kind: 'network' | 'own' | 'any', days } — days, що діють (null — цілодобово). */
export function pointHoursOf(network, item) {
  const own = item?.hours
  if (own === 'any') return { kind: 'any', days: null }
  if (own?.days) return { kind: 'own', days: daysOf(own) }
  return { kind: 'network', days: daysOf(network?.hours) }
}

/**
 * Графіки, за якими людина може працювати (досить будь-якого; null у списку — без обмежень). Для кожної її точки (locationIds;
 * порожньо — усі точки мережі): свій графік у цій точці staffAccess[id].hoursAt[точка] → інакше графік точки (pointHoursOf).
 * Старі записи (до 2026-12-04): staffAccess[id].hours = { days } — свій в усіх точках, 'any' — без обмежень; діють, доки власник
 * не збереже графік людини заново (тоді старе поле прибирається — lib/networks setMemberHours).
 * Власник (власник 2026-12-17: «он же тоже может быть работником»): за годинами точок не працює — лише там і тоді, де задав собі
 * сам; решта днів — вихідні. Доступу це не обмежує (server/members.js restrictionsOf власника не перевіряє).
 */
export function staffSchedules(network, userId, locationIds = []) {
  const access = network?.staffAccess?.[userId]
  if (access?.hours === 'any') return [null]
  const legacy = access?.hours?.days ? access.hours : null
  const at = access?.hoursAt ?? {}
  const places = [...(network?.stores ?? []), ...(network?.warehouses ?? [])]
  const mine = locationIds.length ? places.filter((p) => locationIds.includes(p.id)) : places
  if (!mine.length) return [legacy ?? (network?.hours?.days ? network.hours : null)]
  return mine.map((p) => {
    if (at[p.id]?.days) return at[p.id]
    if (legacy) return legacy
    if (userId && userId === network.ownerId) return { days: Array(7).fill(null) }
    const { days } = pointHoursOf(network, p)
    return days ? { days } : null
  })
}

/** Чи відкрито зараз хоч за одним графіком зі списку (порожній список — без обмежень). */
export const isOpenAny = (list, weekday, minutes, grace = GRACE_MIN) => !list.length || list.some((s) => isOpenAt(s, weekday, minutes, grace))

/** День тижня (0 = понеділок) і хвилини від півночі в часовому поясі. */
export function clockIn(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date)
  const get = (type) => parts.find((p) => p.type === type)?.value
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday'))
  // date — «2026-12-13» у тому самому поясі (графік за датами: staffDayOf, isOpenOn)
  return { weekday, minutes: Number(get('hour')) * 60 + Number(get('minute')), date: todayIn(timeZone, date) }
}

/*
 * Графік за датами (власник 2026-12-13: «видеть свой график: выходные, в каком магазине, до скольки … день на два магазини»):
 * network.staffAccess[id].dates = { 'YYYY-MM-DD': день } — день людини, що діє замість звичайного тижня:
 *   { off: 'off' | 'vacation' | 'sick' } — не працює (вихідний, відпустка, лікарняний);
 *   { shifts: [{ at: точка, from: '08:00', to: '12:00' }, …] } — працює, можна в кількох точках по черзі.
 * Немає запису — як щотижня: у кожній своїй точці свій графік (hoursAt) або графік точки. Лише власник (lib/networks).
 */

export const DAY_OFF = ['off', 'vacation', 'sick']

/*
 * «Тимчасово не працює» (власник 2026-12-16: «сюда нужна кнопка типо временно не работаем»): staffAccess[id].away =
 * [{ from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' | null (дати повернення немає), except?: [дати] }] — періоди ПОВЕРХ графіка: тиждень і
 * записи на дати лишаються й діють знову, коли період скінчився. except — дні, які власник усередині періоду задав окремо.
 */

const pad = (n) => String(n).padStart(2, '0')
/** «2026-12-13» ↔ дата (UTC, без часових поясів). */
export const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`
const utcOf = (key) => {
  const [y, m, d] = String(key).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
export const addDays = (key, n) => {
  const t = new Date(utcOf(key) + n * 86400000)
  return keyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}
/** День тижня дати: 0 = понеділок. */
export const weekdayOfKey = (key) => (new Date(utcOf(key)).getUTCDay() + 6) % 7

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const awayList = (list) => (Array.isArray(list) ? list.filter((p) => DATE_RE.test(p?.from ?? '') && (p.to == null || (DATE_RE.test(p.to) && p.to >= p.from))) : [])

/** Період «Тимчасово не працює», що діє на дату: { from, to | null } або null. */
export function awayOn(network, userId, key) {
  return awayList(network?.staffAccess?.[userId]?.away).find((p) => p.from <= key && (p.to == null || key <= p.to) && !p.except?.includes?.(key)) ?? null
}

/** Період без днів від key і далі; увесь після key — null. */
const cutAway = (p, key) => {
  if (p.from >= key) return null
  const { except, ...rest } = p
  const left = (except ?? []).filter((k) => k < key)
  return { ...rest, to: p.to != null && p.to < key ? p.to : addDays(key, -1), ...(left.length ? { except: left } : {}) }
}

/** Періоди впритул один за одним — один період: інакше «до 19 грудня», а людина й 20-го не працює. */
const joinAway = (list) =>
  list.reduce((out, p) => {
    const last = out[out.length - 1]
    if (!last || last.to == null || addDays(last.to, 1) < p.from) return [...out, p]
    const except = [...new Set([...(last.except ?? []), ...(p.except ?? [])])].sort()
    return [...out.slice(0, -1), { from: last.from, to: p.to ?? null, ...(except.length ? { except } : {}) }]
  }, [])

/** Додати період: новий важливіший — той, що з ним перетинається, діє лише до його початку; давно минулі (до oldest) — забуваємо.
 * instead — початок періоду, який змінюють (новий — замість нього цілком). */
export function putAway(list, { from, to = null, instead = null }, oldest = '') {
  const kept = awayList(list).filter((p) => p.from !== instead).map((p) => ((p.to == null || p.to >= from) && (to == null || p.from <= to) ? cutAway(p, from) : p))
  return joinAway([...kept.filter((p) => p && (p.to == null || p.to >= oldest)), { from, to }].sort((a, b) => (a.from < b.from ? -1 : 1)))
}

/** «Знову працює» з дати key: період, що діє на неї, закінчується напередодні. */
export const endAway = (list, key) => awayList(list).map((p) => (p.from <= key && (p.to == null || key <= p.to) ? cutAway(p, key) : p)).filter(Boolean)

/** Ці дати власник задав окремо — період «Тимчасово не працює» на них не діє. */
export const exceptAway = (list, keys) =>
  awayList(list).map((p) => {
    const inside = keys.filter((k) => p.from <= k && (p.to == null || k <= p.to))
    return inside.length ? { ...p, except: [...new Set([...(p.except ?? []), ...inside])].sort() } : p
  })

/**
 * Задати людині дні окремо: access — її запис staffAccess, byKey — { дата: { off } | { shifts } | null (прибрати, як у графіку) }.
 * Дні всередині «Тимчасово не працює» діють як задано; давніші за oldest забуваємо. → новий запис (порожні поля прибрано).
 */
export function putDates(access, byKey, oldest = '') {
  const dates = Object.fromEntries(Object.entries(access?.dates ?? {}).filter(([key]) => key >= oldest && !(key in byKey)))
  for (const [key, day] of Object.entries(byKey)) if (day) dates[key] = cleanDay(day)
  const away = exceptAway(access?.away, Object.keys(byKey))
  const { dates: _d, away: _a, ...rest } = access ?? {}
  return { ...rest, ...(Object.keys(dates).length ? { dates } : {}), ...(away.length ? { away } : {}) }
}

/** Запис дня з даних → чистий: { off } | { shifts } | null (немає чи зіпсований). */
export function cleanDay(day) {
  if (!day || typeof day !== 'object') return null
  if (DAY_OFF.includes(day.off)) return { off: day.off }
  if (!Array.isArray(day.shifts)) return null
  const shifts = day.shifts.filter((s) => s && typeof s.at === 'string' && toMinutes(s.from) != null && toMinutes(s.to) != null).map((s) => ({ at: s.at, from: s.from, to: s.to }))
  return shifts.length ? { shifts } : { off: 'off' }
}

/*
 * ПОСТІЙНИЙ ГРАФІК (власник 2026-12-17: «почему нельзя настроить график на каждую неделю на протяжение всего времени ?!», вибрав
 * варіант B «Готові графіки»): staffAccess[id].plans = [{ from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' | null (без кінця), tpl, days }] —
 * повторюється по колу від дня from: days[0] — сам from, days[1] — наступний день…, кожен — [{ at, from, to }, …] або [] (вихідний).
 * Тиждень (5/2, 6/1, «Свій тиждень») — 7 днів, зміни 2/2 — 4 дні, «через день» — 2. tpl — яку плитку вибрано (лише для вікна).
 * Сильніше за план — запис на дату й «Тимчасово не працює»; слабше — старий тиждень hoursAt і години точки (діють, де плану немає).
 * Плани на ті самі дні — діє останній у списку: «до дати» лягає поверх безкінечного, після неї знову діє він.
 */
export const MAX_PLAN_DAYS = 62

const cleanShifts = (list) => (Array.isArray(list) ? list.filter((s) => s && typeof s.at === 'string' && toMinutes(s.from) != null && toMinutes(s.to) != null).map((s) => ({ at: s.at, from: s.from, to: s.to })) : [])
const planList = (list) => (Array.isArray(list) ? list.filter((p) => DATE_RE.test(p?.from ?? '') && (p.to == null || (DATE_RE.test(p.to) && p.to >= p.from)) && Array.isArray(p.days) && p.days.length > 0 && p.days.length <= MAX_PLAN_DAYS) : [])

/** Постійний графік, що діє на дату, або null. */
export const planOn = (network, userId, key) => planList(network?.staffAccess?.[userId]?.plans).reverse().find((p) => p.from <= key && (p.to == null || key <= p.to)) ?? null

/** Найближчий постійний графік, що почнеться після дати key, або null. */
export const nextPlan = (network, userId, key) => planList(network?.staffAccess?.[userId]?.plans).filter((p) => p.from > key).sort((a, b) => (a.from < b.from ? -1 : 1))[0] ?? null

/** Зміни плану на дату (від p.from і далі), за часом. */
export const planShifts = (plan, key) => cleanShifts(plan.days[Math.round((utcOf(key) - utcOf(plan.from)) / 86400000) % plan.days.length]).sort((a, b) => toMinutes(a.from) - toMinutes(b.from))

/** Додати план: без кінця — попередні діють лише до його початку; до дати — лягає поверх. Давно минулі (до oldest) — забуваємо. */
export function putPlan(list, { from, to = null, tpl, days }, oldest = '') {
  const kept = planList(list)
    .map((p) => {
      if (p.from >= from && (to == null || (p.to != null && p.to <= to))) return null
      return to == null && (p.to == null || p.to >= from) ? { ...p, to: addDays(from, -1) } : p
    })
    .filter((p) => p && (p.to == null || p.to >= oldest))
  return [...kept, { from, to, ...(tpl ? { tpl } : {}), days: days.map(cleanShifts) }]
}

/*
 * ШАБЛОНИ ЗМІН (власник 2026-12-17: «можно создавать шаблоны смен свои к примеру смена в сети магазин А и её можно выбрать у
 * сотрудников потом сеть магазин А смена 2»): network.shifts = [{ id, at: точка, name: 'Перша', from, to }]. Графік людини зберігає самі
 * години, а не номер шаблону: день належить зміні, коли збігаються точка й години. Тож двох змін з однаковими годинами в точці немає,
 * а нові години зміни переписуються в графіки людей (replaceShifts).
 */

/** Чи це та сама зміна: точка й години. */
export const sameShift = (a, b) => a.at === b.at && a.from === b.from && a.to === b.to

/** Шаблони змін мережі (точок, яких уже немає, — ні), за точкою й початком. */
export function shiftsOf(network) {
  const places = allPlaces(network).map((p) => p.id)
  return (Array.isArray(network?.shifts) ? network.shifts : [])
    .filter((s) => s?.id && s.name && places.includes(s.at) && toMinutes(s.from) != null && toMinutes(s.to) != null)
    .sort((a, b) => places.indexOf(a.at) - places.indexOf(b.at) || toMinutes(a.from) - toMinutes(b.from) || toMinutes(a.to) - toMinutes(b.to))
}

/** Чи працює людина в цю зміну з дня key — за постійним графіком (один змінений день не робить зміну її). */
export function worksShift(access, shift, key) {
  const has = (list) => cleanShifts(list).some((s) => sameShift(s, shift))
  return planList(access?.plans).some((p) => (p.to == null || p.to >= key) && p.days.some(has))
}

/** Переписати зміни людини з дня key: change(зміни дня) → нові. До того дня — як було. dates — і в днях, заданих окремо. */
export function replaceShifts(access, key, change, { dates = true } = {}) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const swap = (list) => {
    const shifts = cleanShifts(list)
    return shifts.length ? change(shifts) : shifts
  }
  const plans = planList(access?.plans).flatMap((p) => {
    if (p.to != null && p.to < key) return [p]
    const days = p.days.map(swap)
    if (same(days, p.days.map(cleanShifts))) return [p]
    if (p.from >= key) return [{ ...p, days }]
    // графік уже діє: до key — старі години, з key — нові, черга днів та сама
    const at = Math.round((utcOf(key) - utcOf(p.from)) / 86400000) % days.length
    return [{ ...p, to: addDays(key, -1) }, { ...p, from: key, days: [...days.slice(at), ...days.slice(0, at)] }]
  })
  const next = { ...access, ...(plans.length ? { plans } : {}) }
  if (dates && access?.dates) next.dates = Object.fromEntries(Object.entries(access.dates).map(([k, day]) => [k, k >= key && Array.isArray(day?.shifts) ? { ...day, shifts: swap(day.shifts) } : day]))
  return next
}

/**
 * Постійний графік людини, де з дня key стоїть зміна shift: дні в цій точці, а не працює в ній зовсім — усі робочі дні. Графіка немає —
 * тиждень за годинами її точок (усе вихідні — Пн–Пт). → plans.
 */
export function plansWithShift(network, userId, placeIds, shift, key) {
  const access = network?.staffAccess?.[userId]
  const put = { at: shift.at, from: shift.from, to: shift.to }
  const live = planList(access?.plans).filter((p) => p.to == null || p.to >= key)
  if (live.length) {
    const here = live.some((p) => p.days.some((d) => cleanShifts(d).some((s) => s.at === shift.at)))
    const change = (shifts) => (!here ? [put] : shifts.some((s) => s.at === shift.at) ? [...shifts.filter((s) => s.at !== shift.at), put].sort((a, b) => toMinutes(a.from) - toMinutes(b.from)) : shifts)
    return replaceShifts(access, key, change, { dates: false }).plans
  }
  const bare = { ...network, staffAccess: { ...network.staffAccess, [userId]: { ...access, dates: undefined, away: undefined } } }
  const keys = Array.from({ length: 7 }, (_, i) => addDays(key, i))
  const open = keys.map((k) => staffDayOf(bare, userId, placeIds, k).kind === 'work')
  const days = keys.map((k, i) => ((open.some(Boolean) ? open[i] : weekdayOfKey(k) < 5) ? [put] : []))
  return putPlan(access?.plans, { from: key, to: null, tpl: 'week', days })
}

/** Через скільки днів від дня at починається робоча частина графіка змінами (2/2, 1/3): 0 — саме цього дня. */
export function cycleStart(plan, at) {
  const on = (key) => planShifts(plan, key).length > 0
  // на коло раніше — щоб не вийти за початок плану
  const from = addDays(at, plan.days.length)
  for (let i = 0; i < plan.days.length; i += 1) if (on(addDays(from, i)) && !on(addDays(from, i - 1))) return i
  return 0
}

const allPlaces = (network) => [...(network?.stores ?? []), ...(network?.warehouses ?? [])]

/**
 * День людини на дату: { kind: 'work' | 'off' | 'vacation' | 'sick' | 'away', shifts: [{ at, from, to, allDay? }], dated } —
 * dated: так задано саме на цю дату; planned — за постійним графіком (інакше — старий тиждень чи години точки). placeIds — точки людини (порожньо — усі точки мережі).
 * Точка без обмежень (цілодобово) — зміна allDay 00:00–00:00. away — «Тимчасово не працює», until — по який день (null — без дати).
 */
export function staffDayOf(network, userId, placeIds, key) {
  const access = network?.staffAccess?.[userId]
  const away = awayOn(network, userId, key)
  if (away) return { kind: 'away', shifts: [], dated: true, until: away.to ?? null }
  const dated = cleanDay(access?.dates?.[key])
  if (dated?.off) return { kind: dated.off, shifts: [], dated: true }
  if (dated?.shifts) return { kind: 'work', shifts: [...dated.shifts].sort((a, b) => toMinutes(a.from) - toMinutes(b.from)), dated: true }
  const plan = planOn(network, userId, key)
  if (plan) {
    const shifts = planShifts(plan, key)
    return { kind: shifts.length ? 'work' : 'off', shifts, dated: false, planned: true }
  }
  const weekday = weekdayOfKey(key)
  const places = placeIds.length ? allPlaces(network).filter((p) => placeIds.includes(p.id)) : allPlaces(network)
  const shifts = []
  for (const p of places) {
    const [schedule] = staffSchedules(network, userId, [p.id])
    const days = daysOf(schedule)
    if (!days) shifts.push({ at: p.id, from: '00:00', to: '00:00', allDay: true })
    else if (days[weekday]) shifts.push({ at: p.id, from: days[weekday].from, to: days[weekday].to })
  }
  shifts.sort((a, b) => toMinutes(a.from) - toMinutes(b.from))
  return { kind: shifts.length ? 'work' : 'off', shifts, dated: false }
}

/** Чи задано людині свій графік (тижнем, на дати чи «Тимчасово не працює») — власник без нього в графіку не показаний робочим. */
export function hasOwnSchedule(network, userId) {
  const access = network?.staffAccess?.[userId]
  return Boolean(access && (Object.values(access.hoursAt ?? {}).some((h) => h?.days) || planList(access.plans).length || Object.keys(access.dates ?? {}).length || awayList(access.away).length))
}

/** Тривалість зміни в хвилинах (нічна — через північ; цілодобово — 0, у підсумки не йде). */
export function shiftMinutes(s) {
  if (s.allDay) return 0
  const from = toMinutes(s.from)
  let to = toMinutes(s.to)
  if (to <= from) to += 1440
  return to - from
}

/** Скільки хвилин людина працює за день: години, що збігаються в кількох магазинах, — один раз. */
export function dayMinutes(shifts) {
  const spans = shifts.filter((s) => !s.allDay).map((s) => [toMinutes(s.from), toMinutes(s.from) + shiftMinutes(s)]).sort((a, b) => a[0] - b[0])
  let total = 0
  let end = -Infinity
  for (const [from, to] of spans) {
    total += Math.max(0, to - Math.max(from, end))
    end = Math.max(end, to)
  }
  return total
}

/** Чи є на ці дати записи чи постійний графік — тоді сервер перевіряє за датами (інакше — як раніше, за тижнем). */
export const hasDatesAround = (network, userId, key) => {
  const dates = network?.staffAccess?.[userId]?.dates
  return [-1, 0, 1].some((n) => dates?.[addDays(key, n)] || awayOn(network, userId, addDays(key, n)) || planOn(network, userId, addDays(key, n)))
}

/**
 * Чи можна зараз працювати в точці за графіком із датами: сьогоднішні зміни в цій точці, нічна вчорашня й ранній запас завтрашньої.
 * now — clockIn (date, minutes).
 */
export function isOpenOn(network, userId, placeIds, placeId, now, grace = GRACE_MIN) {
  for (const [offset, at] of [
    [0, now.minutes],
    [-1, now.minutes + 1440],
    [1, now.minutes - 1440],
  ]) {
    const day = staffDayOf(network, userId, placeIds, addDays(now.date, offset))
    for (const s of day.shifts) {
      if (s.at !== placeId) continue
      if (s.allDay) {
        if (offset === 0) return true
        continue
      }
      const [start, end] = windowOf(s, grace)
      if (at >= start && at <= end) return true
    }
  }
  return false
}

/** Найближчий початок зміни за датами (на 14 днів уперед): «з 09:00» / «завтра з 09:00» / «у понеділок з 09:00» або null. */
export function nextShiftStart(network, userId, placeIds, now) {
  for (let offset = 0; offset < 14; offset += 1) {
    const key = addDays(now.date, offset)
    const day = staffDayOf(network, userId, placeIds, key)
    const next = day.shifts.filter((s) => !s.allDay && (offset > 0 || toMinutes(s.from) > now.minutes))[0]
    if (!next) continue
    if (offset === 0) return `з ${next.from}`
    if (offset === 1) return `завтра з ${next.from}`
    if (offset < 7) return `${DAY_AT[weekdayOfKey(key)]} з ${next.from}`
    const [, m, d] = key.split('-').map(Number)
    return `${d}.${pad(m)} з ${next.from}`
  }
  return null
}

/** Сьогодні в часовому поясі: «2026-12-13». */
export function todayIn(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const get = (type) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}
