/**
 * ЧЕКИ КАСИ — ОКРЕМІ ЗАПИСИ (2026-12-12; власник: «каждая продажа тормозит все кассы к вечеру»).
 *
 * Було: усі чеки лежали всередині запису зміни (data.receipts) — кожен продаж переписував у базі зміну з сотнями чеків, а кожен
 * пристрій мережі тягнув її знову цілком. Тепер зміна, відкрита сервером після цього дня (receiptsApart: true), — лише шапка
 * (службові внесення й видачі лишаються в ній, їх мало), а кожен чек — свій запис колекції 'receipts' (id запису = id чека) з
 * позначками, де він: shiftId, registrarId, storeId, networkId. Продаж пише один невеликий запис, pull приносить лише його.
 * Закрита зміна несе підсумки (summary: чеків, виручка, останній номер) — для журналу й нумерації, без самих чеків.
 *
 * Старі зміни (чеки всередині) лишаються як були: кожен пошук тут дивиться в ОБИДВА місця. Пристрій збирає зміну з чеками сам
 * (src/lib/sync.js) — екрани бачать shift.receipts, як і раніше; старому пристрою (без rx=1 у pull) сервер віддає зміну зібраною.
 */
import { pool } from './db.js'

export const RECEIPTS = 'receipts'
/** Чеки всередині старих змін — вираз індексу records_old_receipts (server/db.js): має збігатися з ним слово в слово. */
const OLD_RECEIPTS = "(CASE WHEN collection IN ('shifts', 'shiftsHistory') THEN data->'receipts' END)"
/** Поля місця чека в записі (на пристрої й у старих кодах чек — без них). */
const PLACE = ['shiftId', 'registrarId', 'storeId', 'networkId']

/** Зміна з чеками окремими записами. */
export const apart = (shift) => shift?.receiptsApart === true

/** Запис чека для бази: чек + де він. */
export function receiptEntry(receipt, shift) {
  return {
    collection: RECEIPTS,
    id: receipt.id,
    data: { ...receipt, mode: receipt.mode ?? shift.mode, shiftId: shift.id, registrarId: shift.registrarId, storeId: shift.storeId, networkId: shift.networkId },
  }
}

/** Чек без полів місця — такий, як у старих змінах. */
export function bare(data) {
  if (!data || typeof data !== 'object' || !('shiftId' in data)) return data
  const out = { ...data }
  for (const key of PLACE) delete out[key]
  return out
}

/** Порядок чеків у зміні — як вони йшли (номер, потім час). */
export const byNumber = (a, b) => (Number(a.number) || 0) - (Number(b.number) || 0) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))

/** Чеки однієї зміни (обох видів), по порядку. */
export async function shiftReceipts(shift, db = pool) {
  if (!shift) return []
  if (!apart(shift)) return shift.receipts ?? []
  const { rows } = await db.query(`SELECT data FROM records WHERE collection = '${RECEIPTS}' AND NOT deleted AND data->>'shiftId' = $1 AND data->>'networkId' = $2`, [String(shift.id), String(shift.networkId)])
  return rows.map((r) => bare(r.data)).sort(byNumber)
}

/** Чеки кількох змін нового виду: Map(shiftId → [чеки]). */
export async function receiptsOfShifts(shiftIds, db = pool) {
  const out = new Map(shiftIds.map((id) => [id, []]))
  if (!shiftIds.length) return out
  const { rows } = await db.query(`SELECT data FROM records WHERE collection = '${RECEIPTS}' AND NOT deleted AND data->>'shiftId' = ANY($1)`, [shiftIds])
  for (const { data } of rows) out.get(data.shiftId)?.push(bare(data))
  for (const list of out.values()) list.sort(byNumber)
  return out
}

/** Зміна з її чеками (для Z-звіту, друку, старого пристрою). */
export async function withReceipts(shift, db = pool) {
  return apart(shift) ? { ...shift, receipts: await shiftReceipts(shift, db) } : shift
}

/**
 * Чеки мережі, що містять like (JSON-«схожість», як data @>): [{ receipt, storeId, shiftId, registrarId, open }] з обох місць.
 *   networkId — null: у всіх мережах (електронний чек за publicId);
 *   openOnly — лише у відкритих змінах;
 *   anyRuntime — і старі зміни, що вів пристрій (лише щоб id не повторився); інакше старі зміни — лише ті, що вів сервер
 *   (runtime = server): «продаж», дописаний колись пристроєм, не рахується (аудит 2026-12-06).
 */
export async function findReceipts(like, { networkId = null, openOnly = false, anyRuntime = false, limit = 0, db = pool } = {}) {
  const net = networkId == null ? null : String(networkId)
  const cap = limit ? ` LIMIT ${Number(limit)}` : ''
  const fresh = await db.query(
    `SELECT data, EXISTS (SELECT 1 FROM records s WHERE s.collection = 'shifts' AND s.id = records.data->>'registrarId' AND NOT s.deleted
        AND s.data->>'id' = records.data->>'shiftId') AS open
       FROM records WHERE collection = '${RECEIPTS}' AND NOT deleted AND data @> $1::jsonb${cap}`,
    [JSON.stringify(net ? { ...like, networkId: net } : like)]
  )
  const out = fresh.rows
    .filter((r) => !openOnly || r.open)
    .map((r) => ({ receipt: bare(r.data), storeId: r.data.storeId, shiftId: r.data.shiftId, registrarId: r.data.registrarId, open: r.open }))
  // без LIMIT і без умов, що тягнуть інший індекс (networkId — як jsonb): інакше база перебирає всі зміни мережі замість
  // records_old_receipts; рядків тут — одиниці (like — id чека, publicId, номер)
  const old = await db.query(
    `SELECT r AS receipt, data->>'storeId' AS store_id, data->>'id' AS shift_id, data->>'registrarId' AS registrar_id, collection
       FROM records, jsonb_array_elements(data->'receipts') r
      WHERE ${OLD_RECEIPTS} @> $1::jsonb AND NOT deleted ${anyRuntime ? '' : "AND data->>'runtime' = 'server'"}
        ${net ? "AND data->'networkId' = to_jsonb($3::text)" : ''} AND r @> $2::jsonb`,
    [JSON.stringify([like]), JSON.stringify(like), ...(net ? [net] : [])]
  )
  for (const r of old.rows.filter((x) => !openOnly || x.collection === 'shifts').slice(0, limit || undefined)) out.push({ receipt: r.receipt, storeId: r.store_id, shiftId: r.shift_id, registrarId: r.registrar_id, open: r.collection === 'shifts' })
  return out
}

/** Один чек за id: { receipt, storeId, shiftId } або null. */
export async function receiptById(networkId, id, db = pool) {
  if (typeof id !== 'string' || !id) return null
  const { rows } = await db.query(`SELECT data FROM records WHERE collection = '${RECEIPTS}' AND id = $1 AND NOT deleted`, [id])
  const data = rows[0]?.data
  if (data) return data.networkId === String(networkId) ? { receipt: bare(data), storeId: data.storeId, shiftId: data.shiftId } : null
  return (await findReceipts({ id }, { networkId, limit: 1, db }))[0] ?? null
}

/** Шапки змін за id (відкриті й закриті): Map(shiftId → { shift, open }). registrarOf — id каси для відкритої зміни. */
export async function shiftHeaders(pairs, db = pool) {
  const out = new Map()
  const ids = [...new Set(pairs.map((p) => p.shiftId))]
  if (!ids.length) return out
  const registrars = [...new Set(pairs.map((p) => p.registrarId).filter(Boolean))]
  const { rows } = await db.query(
    `SELECT collection, data FROM records WHERE NOT deleted AND ((collection = 'shiftsHistory' AND id = ANY($1)) OR (collection = 'shifts' AND id = ANY($2)))`,
    [ids, registrars]
  )
  for (const { collection, data } of rows) {
    if (!data?.id || !ids.includes(data.id)) continue
    // закрита копія важить більше: між записом історії й видаленням відкритої зміни бачимо обидві
    if (collection === 'shiftsHistory' || !out.has(data.id)) out.set(data.id, { shift: data, open: collection === 'shifts' })
  }
  return out
}

/** Підсумки закритої зміни (журнал, нумерація наступних змін — без самих чеків). */
export function shiftSummary(receipts) {
  const sign = (r) => (r.type === 'return' ? -1 : 1)
  return {
    receipts: receipts.length,
    sales: receipts.filter((r) => r.type === 'sale').length,
    net: Math.round(receipts.reduce((acc, r) => acc + sign(r) * (Number(r.total) || 0), 0) * 100) / 100,
    lastNumber: receipts.reduce((m, r) => Math.max(m, Number(r.number) || 0), 0),
  }
}

/** Найбільший номер чека відкритої зміни нового виду. */
export async function lastNumberOf(shift, db = pool) {
  const { rows } = await db.query(
    `SELECT max((data->>'number')::numeric) AS n FROM records WHERE collection = '${RECEIPTS}' AND NOT deleted AND data->>'shiftId' = $1 AND data->>'networkId' = $2 AND data->>'number' ~ '^[0-9]+$'`,
    [String(shift.id), String(shift.networkId)]
  )
  return Number(rows[0]?.n) || 0
}
