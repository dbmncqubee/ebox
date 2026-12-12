/**
 * ЖИВІ ЦИФРИ ДЛЯ ГОЛОВНОЇ (власник 2026-12-09: «не ври только в цифрах бери правду чтобы была реал лайв»).
 * GET /api/public/stats — БЕЗ входу: лише три сумарні числа з бази продакшну, нічого особистого (ні імен, ні мереж, ні сум).
 *
 *   users        — усі акаунти з підтвердженою поштою: власники разом із працівниками (непідтверджені реєстрації — не люди);
 *   salesPerDay  — чеків продажу за день у середньому (повернення не рахуються);
 *   shiftsPerDay — відкритих змін за день у середньому;
 *   openNow / salesToday / shiftsToday — наживо: зміни, відкриті зараз; продажі й зміни сьогодні (за Києвом);
 *   daily        — останні 14 днів (за Києвом): { date, sales, shifts, users } — для графіків; startDay — перший день у базі.
 *
 * «У середньому за день» — за останні 30 днів, а якщо база молодша (очищалась 2026-12-04 і 2026-12-08) — від першого акаунта:
 * ділимо на повні й неповні календарні дні періоду (days), а не лише на дні, коли були продажі, — щоб не прикрашати.
 * Лише зміни, які веде сам сервер (runtime = server; з пристроїв такі не приймаються — server/access.js guardPut): «продажі»,
 * надіслані пристроєм, не накручують цифри (аудит безпеки 2026-12-09).
 * Тестовий режим ДПС (mode 'test') — не справжні продажі, не рахуються; рахуються 'production' (фіскальні) і 'off' (без ПРРО).
 * Кеш — 2 хвилини: головну відкривають часто, а рахунок іде по всіх змінах.
 */
import { pool } from './db.js'

export const STATS_WINDOW_DAYS = 30
const CACHE_MS = 2 * 60_000
const DAY_MS = 24 * 60 * 60_000
// графік на головній — останні 14 днів (за Києвом)
export const CHART_DAYS = 14
const TZ = 'Europe/Kyiv'

let cached = null // { at, value }
let pending = null

/** Справжній режим каси (як src/lib/fiscal/docs.js modeOf): усе, крім 'production' і 'off', — тестовий. */
const REAL_MODES = ['production', 'off']

/** Дата ISO (toISOString); зіпсований запис не рахується й не ламає приведення до часу. */
const ISO = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}'

/** День за Києвом з рядка ISO; не ISO — NULL. */
const kyivDay = (expr) => `CASE WHEN ${expr} ~ '${ISO}' THEN ((${expr})::timestamptz AT TIME ZONE '${TZ}')::date END`

/*
 * Зміни (одна копія за id зміни: відкрита лежить у 'shifts' за id каси, закрита — у 'shiftsHistory') і чеки продажу з $1.
 * Дати — рядки ISO (toISOString): «з $1» порівнюємо як текст.
 */
const SHIFTS_CTE = `
  s AS (
    SELECT DISTINCT ON (data->>'id') data, collection FROM records
    WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted AND jsonb_typeof(data) = 'object'
      AND data->>'runtime' = 'server' AND data->>'mode' = ANY($2) AND (data->>'closedAt' IS NULL OR data->>'closedAt' >= $1)
    ORDER BY data->>'id', (collection = 'shiftsHistory') DESC
  ),
  opened AS (SELECT data->>'openedAt' AS at FROM s WHERE data->>'openedAt' >= $1 AND data->>'openedAt' ~ '${ISO}'),
  sold AS (
    SELECT r->>'createdAt' AS at FROM s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.data->'receipts') = 'array' THEN s.data->'receipts' ELSE '[]'::jsonb END) r
    WHERE r->>'type' = 'sale' AND r->>'createdAt' >= $1 AND r->>'createdAt' ~ '${ISO}'
    -- чеки окремими записами (зміни з 2026-12-12, server/receipts.js)
    UNION ALL
    SELECT data->>'createdAt' FROM records
    WHERE collection = 'receipts' AND NOT deleted AND data->>'type' = 'sale' AND data->>'mode' = ANY($2)
      AND data->>'createdAt' >= $1 AND data->>'createdAt' ~ '${ISO}'
  )`

async function compute(now = Date.now()) {
  const users = await pool.query(
    `SELECT count(*)::int AS n, min(created_at) AS first, (min(created_at) AT TIME ZONE '${TZ}')::date::text AS start_day
     FROM users WHERE email_verified_at IS NOT NULL`
  )
  const first = users.rows[0].first ? new Date(users.rows[0].first).getTime() : now
  const since = Math.max(now - STATS_WINDOW_DAYS * DAY_MS, first)
  const days = Math.max(1, Math.ceil((now - since) / DAY_MS))
  const sinceIso = new Date(since).toISOString()
  // з запасом на графік (14 днів за Києвом) і середнє (30 днів)
  const fromIso = new Date(now - (Math.max(STATS_WINDOW_DAYS, CHART_DAYS) + 2) * DAY_MS).toISOString()
  const { rows } = await pool.query(
    `WITH ${SHIFTS_CTE}
     SELECT
       (SELECT count(*)::int FROM opened WHERE at >= $3) AS shifts,
       (SELECT count(*)::int FROM sold WHERE at >= $3) AS sales,
       (SELECT count(*)::int FROM s WHERE collection = 'shifts' AND data->>'closedAt' IS NULL) AS open_now`,
    [fromIso, REAL_MODES, sinceIso]
  )
  // по днях за Києвом: продажі, відкриті зміни й користувачі (усього на кінець дня) — для графіків
  const daily = await pool.query(
    `WITH ${SHIFTS_CTE},
     d AS (SELECT generate_series((now() AT TIME ZONE '${TZ}')::date - ${CHART_DAYS - 1}, (now() AT TIME ZONE '${TZ}')::date, '1 day')::date AS day)
     SELECT d.day::text AS date,
       (SELECT count(*)::int FROM sold WHERE ${kyivDay('sold.at')} = d.day) AS sales,
       (SELECT count(*)::int FROM opened WHERE ${kyivDay('opened.at')} = d.day) AS shifts,
       (SELECT count(*)::int FROM users WHERE email_verified_at IS NOT NULL AND (created_at AT TIME ZONE '${TZ}')::date <= d.day) AS users
     FROM d ORDER BY d.day`,
    [fromIso, REAL_MODES]
  )
  const per = (n) => Math.round((n / days) * 10) / 10
  const today = daily.rows.at(-1) ?? { sales: 0, shifts: 0 }
  return {
    users: users.rows[0].n,
    salesPerDay: per(rows[0].sales),
    shiftsPerDay: per(rows[0].shifts),
    sales: rows[0].sales,
    shifts: rows[0].shifts,
    days,
    since: sinceIso,
    // наживо: каси з відкритою зміною зараз, продажі й зміни сьогодні (за Києвом)
    openNow: rows[0].open_now,
    salesToday: today.sales,
    shiftsToday: today.shifts,
    // перший день EBox у цій базі (за Києвом): дні графіка до нього — «ще не працював», а не нуль
    startDay: users.rows[0].start_day,
    daily: daily.rows,
    at: new Date(now).toISOString(),
  }
}

/** Цифри з кешу (2 хв); одночасні запити чекають один і той самий підрахунок. */
export async function publicStats() {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value
  if (!pending) {
    pending = compute()
      .then((value) => {
        cached = { at: Date.now(), value }
        return value
      })
      .finally(() => {
        pending = null
      })
  }
  return pending
}

/** Для перевірок: скинути кеш. */
export function resetPublicStats() {
  cached = null
}
