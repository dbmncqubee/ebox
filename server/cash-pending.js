/**
 * Документ каси «відправляється» в ДПС (власник 2026-12-12: «Налоговая чек приняла, а наша база не записала исправь»).
 *
 * Чек, службова операція й відкриття зміни йдуть спершу в ДПС, потім — у базу EBox. Упав запис після ДПС (помилка транзакції,
 * перезапуск сервера) — у ДПС документ є, а в нас немає: Z-звіт менший, готівки в касі більше, а повтор того самого чека слав
 * у ДПС ДРУГИЙ. Тепер (таблиця cash_pending, server/db.js):
 *   1) до ДПС — чернетка документа (hold), з усім, що треба, щоб дописати його без пристрою;
 *   2) рушій ДПС перед відправкою — локальний номер (sent; офлайн документ — ще й його фіскальний номер, planned);
 *   3) відповідь ДПС — у чернетку (answered), і лише тоді запис у базу; чернетка зникає тією ж транзакцією, що й запис (drop).
 * Повтор, наступна дія каси й закриття зміни знаходять чернетку (server/cash.js settle…): відповідь є — дописують; номер є —
 * питають ДПС (DocumentInfoByLocalNum, server/fiscal/engine.js documentByLocal): є — дописують з номером ДПС, немає — чернетку
 * геть і (повтор) шлють як новий. Касир бачить звичайне «Чек проведено».
 * Нумерація кас — одна копія сервера (як і черга inQueue у server/cash.js): чернетка каси, що зараз у ДПС, — лише в її черзі.
 */
import { pool } from './db.js'

const row = (r) =>
  r && {
    kind: r.kind,
    id: r.id,
    registrarId: r.registrar_id,
    networkId: r.network_id,
    body: r.body,
    localNum: r.local_num,
    offline: r.offline,
    planned: r.planned,
    result: r.result,
    createdAt: r.created_at,
  }

/** Чернетка до ДПС (та сама — заново: попередню спробу ДПС не прийняла чи до неї не дійшло). */
export async function hold({ kind, id, registrarId, networkId, body }) {
  await pool.query(
    `INSERT INTO cash_pending (kind, id, registrar_id, network_id, body) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (kind, id) DO UPDATE SET registrar_id = EXCLUDED.registrar_id, network_id = EXCLUDED.network_id, body = EXCLUDED.body,
       local_num = NULL, offline = NULL, planned = NULL, result = NULL, created_at = now()`,
    [kind, String(id), String(registrarId), String(networkId), body]
  )
}

/** Рушій ДПС узяв локальний номер (onLocal у register): з ним документ іде в ДПС. */
export async function sent(kind, id, { localNum, offline, planned = null }) {
  await pool.query('UPDATE cash_pending SET local_num = $3, offline = $4, planned = $5 WHERE kind = $1 AND id = $2', [kind, String(id), localNum, Boolean(offline), planned])
}

/** Відповідь ДПС (фіскальний номер тощо) — до запису в базу. */
export async function answered(kind, id, result) {
  await pool.query('UPDATE cash_pending SET result = $3 WHERE kind = $1 AND id = $2', [kind, String(id), result])
}

/** Документ записано (client — та сама транзакція, що й запис) або точно не в ДПС. */
export async function drop(kind, id, client = pool) {
  await client.query('DELETE FROM cash_pending WHERE kind = $1 AND id = $2', [kind, String(id)])
}

export async function pendingOf(kind, id) {
  const { rows } = await pool.query('SELECT * FROM cash_pending WHERE kind = $1 AND id = $2', [kind, String(id)])
  return row(rows[0])
}

/** Чернетки каси (старші — першими). */
export async function pendingFor(registrarId) {
  const { rows } = await pool.query('SELECT * FROM cash_pending WHERE registrar_id = $1 ORDER BY created_at, local_num NULLS FIRST', [String(registrarId)])
  return rows.map(row)
}

/**
 * Повернення за чеком продажу, що вже пішли в ДПС (є локальний номер), а в базу ще не записані, — будь-якої каси мережі: інша каса
 * мусить їх рахувати, інакше той самий товар повернуть двічі (аудит 2026-12-13).
 */
export async function pendingReturnsOf(networkId, saleId) {
  const { rows } = await pool.query(
    "SELECT * FROM cash_pending WHERE kind = 'receipt' AND network_id = $1 AND local_num IS NOT NULL AND body->'receipt'->>'type' = 'return' AND body->'receipt'->'refundOf'->>'receiptId' = $2",
    [String(networkId), String(saleId)]
  )
  return rows.map(row)
}

/** Продажі за відкладеним кошиком, що вже пішли в ДПС, а в базу ще не записані (будь-яка каса мережі): другого такого не проводимо. */
export async function pendingCartSales(networkId, cartId) {
  const { rows } = await pool.query(
    "SELECT * FROM cash_pending WHERE kind = 'receipt' AND network_id = $1 AND local_num IS NOT NULL AND body->'receipt'->>'type' = 'sale' AND body->'receipt'->>'savedCartId' = $2",
    [String(networkId), String(cartId)]
  )
  return rows.map(row)
}

/** Каси з чернетками, старшими за ageMs: відповідь загубилась, а каса відтоді мовчить (server/cash.js settleForgotten). */
export async function forgottenTills(ageMs) {
  const { rows } = await pool.query("SELECT DISTINCT registrar_id, network_id FROM cash_pending WHERE kind IN ('receipt', 'service') AND created_at < now() - $1 * interval '1 millisecond'", [ageMs])
  return rows.map((r) => ({ registrarId: r.registrar_id, networkId: r.network_id }))
}

/** onLocal для fiscalEngine().register: номер (і офлайн — фіскальний номер) у чернетку до ДПС. */
export const onLocalFor = (kind, id) => (info) => sent(kind, id, info)
