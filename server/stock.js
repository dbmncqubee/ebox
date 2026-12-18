/**
 * ЗАЛИШКИ РАХУЄ СЕРВЕР (рішення власника 2026-11-25): за чеками (server/cash.js) і документами «Обліку» (server/sync.js) — у тій самій
 * транзакції, що й сам чек чи документ. Рухи залишку, які надсилає пристрій (op.type 'stock'), на сервері НЕ діють: вони лише для
 * миттєвого вигляду на самому пристрої. Виняток — власник переносить залишки без документа (op.v === 2: «Винести в нову мережу»).
 */
import { modeOf } from '../src/lib/fiscal/docs.js'
import { qtyError } from '../src/lib/units.js'

const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000
const positive = (v) => Math.max(0, round3(v))

/**
 * Рухи документа під час переходу old → now: [{ locationId, productId, delta }]. Прихід / списання / інвентаризація — коли стає
 * проведеним; переміщення — мінус відправнику, коли надіслано, і плюс отримувачу, коли прийнято (кілька кроків офлайн приходять одним);
 * скасоване в дорозі (власник 2026-12-12: «чтобы можно было отменить») — окремий зворотний рух: плюс відправнику (історію не стираємо).
 */
const goneOut = (status) => status === 'sent' || status === 'received' || status === 'cancelled'
export function docMoves(old, now) {
  const lines = (now?.lines ?? []).filter((l) => l?.productId)
  if (now?.type === 'transfer') {
    const out = goneOut(now.status) && !goneOut(old?.status) ? lines.map((l) => ({ locationId: now.fromId, productId: l.productId, delta: -positive(l.quantity) })) : []
    const came = now.status === 'received' && old?.status !== 'received' ? lines.map((l) => ({ locationId: now.toId, productId: l.productId, delta: positive(l.received ?? l.quantity) })) : []
    const back = now.status === 'cancelled' && old?.status !== 'cancelled' ? lines.map((l) => ({ locationId: now.fromId, productId: l.productId, delta: positive(l.quantity) })) : []
    return merge([...out, ...came, ...back])
  }
  if (now?.status !== 'posted' || old?.status === 'posted') return []
  const locationId = now.storeId
  if (now.type === 'receipt') return merge(lines.map((l) => ({ locationId, productId: l.productId, delta: positive(l.quantity) })))
  if (now.type === 'writeoff' || now.type === 'supplierReturn' || now.type === 'sale') return merge(lines.map((l) => ({ locationId, productId: l.productId, delta: -positive(l.quantity) })))
  // інвентаризація: факт − облік. Облік рядка — залишок у мить, коли рядок порахували (countedAt; продане після підрахунку так і
  // лишається проданим); рядок без countedAt (не порахований у повній, давня чернетка, «Кількість» у картці товару, імпорт з Excel) —
  // залишок на сервері в мить проведення (його ставить countNow нижче)
  if (now.type === 'inventory') return merge(lines.map((l) => ({ locationId, productId: l.productId, delta: round3(positive(l.quantity) - (Number(l.expected) || 0)) })))
  return []
}

/**
 * Чек тестової каси ДПС (receipt.mode 'test'; порожній — теж тестовий, lib/fiscal/docs modeOf) — навчання: залишку не міняє
 * (власник 2026-12-12: «на тестовом режиме просто реальное списание не происходит»).
 */
export const testReceipt = (receipt) => modeOf(receipt?.mode) === 'test'

/** Рухи чека: продаж — мінус у магазині, повернення — плюс там, де повернули. Чек тестової каси — без руху (testReceipt).
 * Передоплата й чергова сплата (і їхнє повернення) — без руху: товар списує остаточний чек замовлення (receipt.partPay). Частина
 * позиції, продана понад залишок (l.unstocked, «Продавати товар, якого немає»), залишку не міняє — ні в продажі, ні в поверненні. */
export const receiptMoves = (receipt, storeId) => (testReceipt(receipt) ? [] : draftMoves(receipt, storeId))

/** Рухи позицій чека без огляду на режим каси — для перевірки залишку ще до чека (і на тестовій касі продаж — не більше, ніж є). */
export const draftMoves = (receipt, storeId) =>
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

/**
 * Залишки точки під замком (до кінця транзакції): Map productId → кількість (запису немає — 0). Замок на точку
 * (pg_advisory_xact_lock) + рядки залишку FOR UPDATE: два документи, чи чек і документ, не заберуть той самий останній товар двічі.
 * Викликати в ТІЙ САМІЙ транзакції, що й запис руху, і ПІСЛЯ спільного замка записів (4242 — push і writeServer, server/sync.js),
 * інакше можливе взаємне блокування.
 */
export async function lockStock(client, storeId, productIds) {
  const ids = [...new Set((productIds ?? []).filter(Boolean).map(String))].sort()
  const out = new Map(ids.map((id) => [id, 0]))
  if (!storeId || !ids.length) return out
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`stock:${storeId}`])
  const { rows } = await client.query(
    'SELECT product_id, qty::float8 AS qty FROM stock WHERE location_id = $1 AND product_id = ANY($2::text[]) ORDER BY product_id FOR UPDATE',
    [String(storeId), ids]
  )
  for (const r of rows) out.set(r.product_id, Number(r.qty))
  return out
}

/**
 * Інвентаризацію проводять: рядкам без countedAt облік (expected) — залишок на сервері зараз, під замком (не те, що бачив пристрій:
 * його залишок міг відстати). Так «Кількість» у картці товару й імпорт з Excel ставлять саме ту кількість, а не різницю від застарілого.
 * Рядки з countedAt — як порахували (облік у мить підрахунку). → документ (той самий, якщо міняти нічого).
 */
export async function countNow(client, old, data) {
  if (data?.type !== 'inventory' || data.status !== 'posted' || old?.status === 'posted') return data
  const lines = data.lines ?? []
  const ids = lines.filter((l) => l?.productId && !l.countedAt).map((l) => l.productId)
  if (!ids.length) return data
  const have = await lockStock(client, data.storeId, ids)
  return { ...data, lines: lines.map((l) => (l?.productId && !l.countedAt ? { ...l, expected: round3(have.get(String(l.productId)) ?? 0) } : l)) }
}

/**
 * Не нижче нуля (власник 2026-12-12: «если 2 кассира продают 1 … сделай по уму»). Рухи, що забирають товар (списання, повернення
 * постачальнику, відправлене переміщення), звіряються із залишком під замком: точка без «Продавати товар, якого немає»
 * (store.sellAtZero; у складу такого налаштування немає — мінус не можна) — понад залишок відмова «“Товар”: залишок лише N»;
 * з ним — забирається лише те, що є (як продаж, server/cash.js), залишок у мінус не йде. Інвентаризація — підсумок не нижче нуля
 * (після підрахунку продали більше, ніж нарахували, — залишок 0). fail(message) → помилка для відмови. → рухи для запису.
 */
export async function guardMoves(client, network, old, now, moves, fail) {
  if (!moves.length || !now) return moves
  const inventory = now.type === 'inventory'
  const taking =
    now.type === 'transfer'
      ? goneOut(now.status) && !goneOut(old?.status) && now.status !== 'cancelled'
        ? now.fromId
        : null
      : (now.type === 'writeoff' || now.type === 'supplierReturn' || now.type === 'sale') && now.status === 'posted' && old?.status !== 'posted'
        ? now.storeId
        : null
  if (!taking && !inventory) return moves
  const checked = moves.filter((m) => m.delta < 0 && (inventory || m.locationId === taking))
  if (!checked.length) return moves
  const byPlace = new Map()
  for (const m of checked) byPlace.set(m.locationId, [...(byPlace.get(m.locationId) ?? []), m.productId])
  const have = new Map()
  for (const [locationId, ids] of byPlace) have.set(locationId, await lockStock(client, locationId, ids))
  const atZero = (locationId) => (network?.stores ?? []).some((s) => s.id === locationId && s.sellAtZero === true)
  const nameOf = (productId) => (now.lines ?? []).find((l) => String(l?.productId) === String(productId))?.name || 'Товар'
  const out = []
  for (const m of moves) {
    const qty = m.delta < 0 ? have.get(m.locationId)?.get(String(m.productId)) : undefined
    if (qty === undefined || round3(qty + m.delta) >= 0) {
      out.push(m)
      continue
    }
    // переміщення — завжди не більше залишку: відправити те, чого немає, не можна (інакше отримувач отримав би товар «нізвідки»,
    // а скасування повернуло б відправникові більше, ніж списано)
    if (!inventory && (now.type === 'transfer' || !atZero(m.locationId))) throw fail(`«${nameOf(m.productId)}»: залишок лише ${round3(Math.max(0, qty))}`)
    // лише те, що є; від’ємний залишок далі не зменшується
    const delta = -Math.max(0, round3(qty))
    if (delta !== 0) out.push({ ...m, delta })
  }
  return out
}

/**
 * Кількість за точністю одиниці товару (src/lib/units; власник 2026-12-12: «если штука только полные числа… если кг то допустимо
 * грамы»): штуки, упаковки, грами — лише цілі, кг / л / м — до 3 знаків, м² — до 2. Текст помилки «“Товар”: штуки — лише цілі
 * числа» або null. lines — [{ name, quantity, unit }] (unit — одиниця товару, яку знає сервер; немає — не перевіряємо).
 */
export function qtyProblem(lines) {
  for (const l of lines) {
    if (!l?.unit) continue
    const problem = qtyError(Number(l.quantity) || 0, l.unit)
    if (problem) return `«${l.name || 'Товар'}»: ${problem.charAt(0).toLocaleLowerCase('uk')}${problem.slice(1)}`
  }
  return null
}

/**
 * Документ «Обліку» (прихід, списання, інвентаризація, переміщення і «прийнято», повернення постачальнику, замовлення): кількість
 * рядків — за точністю одиниці товару з каталогу мережі. Перевіряємо лише нове: рядок, чия кількість не змінилась (старі документи з
 * «1,5 шт»), лишається як був; рядок без товару з каталогу (одиниця невідома) і переоцінка (там кількість — лише знімок залишку) — без
 * перевірки. fail(message) — помилка запису.
 */
export async function checkDocQty(client, old, now, fail) {
  if (!now || now.type === 'reprice' || !Array.isArray(now.lines)) return
  const before = new Map((old?.lines ?? []).filter((l) => l?.productId).map((l) => [String(l.productId), l]))
  const same = (a, b) => a == null ? b == null : b != null && Math.abs(Number(a) - Number(b)) < 0.0000005
  const fresh = []
  for (const l of now.lines) {
    if (!l?.productId) continue
    const was = before.get(String(l.productId))
    for (const field of ['quantity', 'received']) {
      if (l[field] == null || (was && same(l[field], was[field]))) continue
      // «прийнято» стільки, скільки надіслали (стару «1,5 шт» приймають цілком) — не нове число
      if (field === 'received' && was && same(l.quantity, was.quantity) && same(l.received, l.quantity)) continue
      fresh.push({ productId: String(l.productId), name: l.name, quantity: l[field] })
    }
  }
  if (!fresh.length) return
  const { rows } = await client.query("SELECT id, data->>'unit' AS unit, data->>'name' AS name FROM records WHERE collection = 'products' AND id = ANY($1) AND data->>'networkId' = $2", [
    [...new Set(fresh.map((l) => l.productId))],
    String(now.networkId ?? ''),
  ])
  const units = new Map(rows.map((r) => [r.id, r]))
  const problem = qtyProblem(fresh.map((l) => ({ ...l, name: l.name || units.get(l.productId)?.name, unit: units.get(l.productId) ? units.get(l.productId).unit || 'pcs' : null })))
  if (problem) throw fail(problem)
}
