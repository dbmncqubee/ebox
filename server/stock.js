/**
 * ЗАЛИШКИ РАХУЄ СЕРВЕР (рішення власника 2026-11-25): за чеками (server/cash.js) і документами «Обліку» (server/sync.js) — у тій самій
 * транзакції, що й сам чек чи документ. Рухи залишку, які надсилає пристрій (op.type 'stock'), на сервері НЕ діють: вони лише для
 * миттєвого вигляду на самому пристрої. Виняток — власник переносить залишки без документа (op.v === 2: «Винести в нову мережу»).
 */
const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000
const positive = (v) => Math.max(0, round3(v))

/**
 * Рухи документа під час переходу old → now: [{ locationId, productId, delta }]. Прихід / списання / інвентаризація — коли стає
 * проведеним; переміщення — мінус відправнику, коли надіслано, і плюс отримувачу, коли прийнято (кілька кроків офлайн приходять одним).
 */
export function docMoves(old, now) {
  const lines = (now?.lines ?? []).filter((l) => l?.productId)
  if (now?.type === 'transfer') {
    const gone = (status) => status === 'sent' || status === 'received'
    const out = gone(now.status) && !gone(old?.status) ? lines.map((l) => ({ locationId: now.fromId, productId: l.productId, delta: -positive(l.quantity) })) : []
    const came = now.status === 'received' && old?.status !== 'received' ? lines.map((l) => ({ locationId: now.toId, productId: l.productId, delta: positive(l.received ?? l.quantity) })) : []
    return merge([...out, ...came])
  }
  if (now?.status !== 'posted' || old?.status === 'posted') return []
  const locationId = now.storeId
  if (now.type === 'receipt') return merge(lines.map((l) => ({ locationId, productId: l.productId, delta: positive(l.quantity) })))
  if (now.type === 'writeoff' || now.type === 'supplierReturn') return merge(lines.map((l) => ({ locationId, productId: l.productId, delta: -positive(l.quantity) })))
  // інвентаризація: факт − облік (облік — залишок на момент підрахунку: продажі після нього не губляться)
  if (now.type === 'inventory') return merge(lines.map((l) => ({ locationId, productId: l.productId, delta: round3(positive(l.quantity) - (Number(l.expected) || 0)) })))
  return []
}

/** Рухи чека: продаж — мінус у магазині, повернення — плюс там, де повернули. Передоплата й чергова сплата (і їхнє повернення) —
 * без руху: товар списує остаточний чек замовлення (receipt.partPay). Частина позиції, продана понад залишок (l.unstocked,
 * «Продавати товар, якого немає»), залишку не міняє — ні в продажі, ні в поверненні. */
export const receiptMoves = (receipt, storeId) =>
  receipt?.partPay && receipt.partPay.kind !== 'final'
    ? []
    : merge((receipt?.lines ?? []).filter((l) => l?.productId).map((l) => ({ locationId: storeId, productId: l.productId, delta: (receipt.type === 'return' ? 1 : -1) * round3(positive(l.quantity) - Math.min(positive(l.quantity), positive(l.unstocked))) })))

/** Пари товар–точка чека (для читання залишку), навіть якщо руху немає. */
export const receiptPlaces = (receipt, storeId) => [...new Set((receipt?.lines ?? []).filter((l) => l?.productId).map((l) => String(l.productId)))].map((productId) => ({ productId, locationId: storeId }))

/**
 * «Продавати товар, якого немає (залишок 0)» — налаштування магазину store.sellAtZero (власник 2026-12-05, SYNC.md «Продаж
 * при нулі»). Продаж: із залишку списується лише те, що є (не нижче нуля; від’ємний залишок далі не зменшується), решта позиції —
 * unstocked: продано понад облік, залишок не міняє. have — Map productId → залишок у магазині зараз. Кілька позицій того самого
 * товару — по черзі. Пристрою не віримо: його unstocked відкидаємо й рахуємо наново.
 */
export function saleUnstocked(lines, have) {
  const left = new Map()
  return (lines ?? []).map(({ unstocked: _u, ...l }) => {
    if (!l.productId) return l
    const id = String(l.productId)
    const free = left.has(id) ? left.get(id) : positive(have.get(id))
    const qty = positive(l.quantity)
    const take = Math.min(qty, free)
    left.set(id, round3(free - take))
    const rest = round3(qty - take)
    return rest > 0 ? { ...l, unstocked: rest } : l
  })
}

/**
 * Повернення за чеком, де частину продали понад залишок: спершу повертається саме ця частина (без руху — її й не списували), на
 * залишок — решта. Продаж і повне повернення разом залишку не міняють. sold — чек продажу; back — Map lineIndex → unstocked, уже
 * повернутий так раніше. Налаштування магазину тут не важить (його могли вимкнути): вирішує позначка в чеку продажу.
 */
export function returnUnstocked(lines, sold, back = new Map()) {
  const used = new Map()
  return (lines ?? []).map(({ unstocked: _u, ...l }) => {
    const pool = round3(positive(sold?.lines?.[l.lineIndex]?.unstocked) - (back.get(l.lineIndex) ?? 0) - (used.get(l.lineIndex) ?? 0))
    const take = Math.min(positive(l.quantity), Math.max(0, pool))
    if (!(take > 0)) return l
    used.set(l.lineIndex, round3((used.get(l.lineIndex) ?? 0) + take))
    return { ...l, unstocked: round3(take) }
  })
}

/** Той самий товар у тій самій точці — один рух; нульові — геть. */
function merge(moves) {
  const out = new Map()
  for (const m of moves) {
    if (!m.locationId) continue
    const key = `${m.productId}|${m.locationId}`
    out.set(key, { ...m, delta: round3((out.get(key)?.delta ?? 0) + m.delta) })
  }
  return [...out.values()].filter((m) => m.delta !== 0)
}

const wire = (networkId) => (r) => ({ productId: r.product_id, locationId: r.location_id, networkId, qty: Number(r.qty), seq: Number(r.seq) })

/** Записати рухи (лише товари цієї мережі) одним запитом → [{ productId, locationId, networkId, qty, seq }]. */
export async function applyMoves(client, networkId, moves, seq) {
  if (!moves.length) return []
  const { rows } = await client.query(
    `INSERT INTO stock (product_id, location_id, network_id, qty, seq)
     SELECT m.product_id, m.location_id, $4, round(m.delta::numeric, 3), $5
       FROM unnest($1::text[], $2::text[], $3::float8[]) AS m(product_id, location_id, delta)
       JOIN records r ON r.collection = 'products' AND r.id = m.product_id AND r.scopes @> ARRAY['net:' || $4::text]
     ON CONFLICT (product_id, location_id) DO UPDATE SET qty = stock.qty + EXCLUDED.qty, seq = EXCLUDED.seq
     RETURNING product_id, location_id, qty::float8 AS qty, seq`,
    [moves.map((m) => m.productId), moves.map((m) => m.locationId), moves.map((m) => m.delta), networkId, seq]
  )
  return rows.map(wire(networkId))
}

/** Залишки зараз: pairs — [{ productId, locationId }]; запису немає — 0. */
export async function currentStock(client, networkId, pairs) {
  if (!pairs.length) return []
  const { rows } = await client.query(
    `SELECT m.product_id, m.location_id, coalesce(s.qty, 0)::float8 AS qty, coalesce(s.seq, 0) AS seq
       FROM unnest($1::text[], $2::text[]) AS m(product_id, location_id)
       LEFT JOIN stock s ON s.product_id = m.product_id AND s.location_id = m.location_id AND s.network_id = $3`,
    [pairs.map((p) => p.productId), pairs.map((p) => p.locationId), networkId]
  )
  return rows.map(wire(networkId))
}
