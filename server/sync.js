/**
 * Синхронізація даних (SYNC.md): записи (records) з областями видимості (scopes), залишки (stock)
 * рухами, черга дій пристрою (push), зміни для пристрою (pull) і «живий» канал (events).
 *
 * Область запису: `net:<мережа>` (усе мережі) і/або `user:<людина>` (особисте: кошики, запрошення).
 * Людина бачить і змінює записи мереж, де вона власник або учасник (+ свої `user:`), а в них — лише те, що дозволяють
 * її правила (server/access.js): запис, якого не видно, пристрій не отримує; заборонені зміни не зберігаються.
 */
import { randomUUID } from 'node:crypto'
import pg from 'pg'

import { accessOf, forbidden, guardDelete, guardPut, isOpening, seesHave, seesStock, viewRecord, withoutPartial } from './access.js'
import { ApiError, toPublic } from './auth.js'
import { clientIp } from './login-guard.js'
import { nextSeq, pool, ssl } from './db.js'
import { createJournal } from './journal.js'
import { droppedPhotos, markUnused, markUsed, photoIds } from './photos.js'
import { applyMoves, currentStock, docMoves } from './stock.js'
import { normalizeRules } from '../src/lib/rules.js'
import { findInIndex, instanceIndex, instancesOf, mergeInstances, normalizeInstances, serialFields, takenMessage } from '../src/lib/serial-core.js'

const NET_COLLECTIONS = new Set(['products', 'stockDocs', 'shifts', 'shiftsHistory', 'customers', 'reports', 'suppliers'])
// гроші бізнесу — окремою областю мережі: лише власник і учасники з правилом мережі (інші їх не отримують і не змінять)
const RULE_SCOPES = { sup: 'suppliers', fin: 'finance' } // префікс області → правило мережі (src/lib/rules.js)
const RULE_COLLECTIONS = { supplierMoney: 'sup', expenses: 'fin' }
export const COLLECTIONS = new Set(['networks', 'carts', ...NET_COLLECTIONS, ...Object.keys(RULE_COLLECTIONS)])
// до 2000 змін за запит: перша синхронізація тисяч товарів — 2–3 запити, а не десяток (кожен запит — ще й дорога до сервера)
const PAGE = 2000
const ID_RE = /^[\w:#.-]{1,200}$/

/** Області запису з його даних. */
function scopesFor(collection, id, data) {
  if (collection === 'networks') return [`net:${id}`]
  if (collection === 'carts') return [`user:${String(id).split(':')[0]}`]
  if (NET_COLLECTIONS.has(collection)) {
    if (!data?.networkId) throw new ApiError(400, `Запис ${collection} без мережі`)
    return [`net:${data.networkId}`]
  }
  if (RULE_COLLECTIONS[collection]) {
    if (!data?.networkId) throw new ApiError(400, `Запис ${collection} без мережі`)
    return [`${RULE_COLLECTIONS[collection]}:${data.networkId}`]
  }
  throw new ApiError(400, `Невідомий вид даних: ${collection}`)
}

/** Мережі людини: [{ id, data }] (власник або учасник). */
async function networksOf(db, userId) {
  const { rows } = await db.query(
    `SELECT id, data FROM records
     WHERE collection = 'networks' AND NOT deleted
       AND (data->>'ownerId' = $1 OR (data->'memberIds') ? $1)`,
    [userId]
  )
  return rows
}

async function scopesOf(db, userId) {
  const nets = await networksOf(db, userId)
  const scopes = [`user:${userId}`, ...nets.map((n) => `net:${n.id}`)]
  for (const n of nets) {
    const owner = n.data?.ownerId === userId
    const rules = owner ? null : normalizeRules(n.data?.memberPermissions?.[userId], n.data).network
    for (const [prefix, rule] of Object.entries(RULE_SCOPES)) if (owner || rules[rule]) scopes.push(`${prefix}:${n.id}`)
  }
  return { nets, scopes }
}

/** Доступ людини до її мереж: (id мережі) → accessOf або null (мережі немає / не її). */
function accessMap(nets, userId) {
  const byId = new Map(nets.map((n) => [n.id, n.data]))
  const cache = new Map()
  return (id) => {
    if (!cache.has(id)) cache.set(id, byId.has(id) ? accessOf({ ...byId.get(id), id }, userId) : null)
    return cache.get(id)
  }
}

/** Запис бази таким, яким його видно людині: { collection, id, data, deleted, seq } або null. */
function forPerson(row, access) {
  const base = { collection: row.collection, id: row.id, deleted: row.deleted, seq: Number(row.seq) }
  if (row.deleted) return { ...base, data: null }
  const net = networkIdOf(row.collection, row.id, row.data)
  if (!net) return { ...base, data: row.data } // кошик — свій (область user:)
  const a = access(net)
  const data = a ? viewRecord(a, row.collection, row.data) : null
  return data ? { ...base, data } : null
}

/* ---------- pull ---------- */

/**
 * GET /api/sync?since=N[&scope=net:X] → { scopes, access, records, stock, have, users, next, more }.
 * have — залишки точок, де людині видно лише «є / немає»: [{ productId, locationId, networkId, have }] (без кількості).
 * scope — лише ця область і з самого початку (нова мережа на пристрої або змінилися права).
 * access — { мережа: відбиток видимого }: змінився — пристрій отримує цю мережу заново (server/access.js).
 */
export async function pull({ user }, url) {
  const since = Math.max(0, Number(url.searchParams.get('since')) || 0)
  const only = url.searchParams.get('scope')
  const { nets, scopes } = await scopesOf(pool, user.id)
  if (only && !scopes.includes(only)) throw new ApiError(403, 'Немає доступу до цих даних')
  const access = accessMap(nets, user.id)
  const wanted = only ? [only] : scopes

  const { rows } = await pool.query(
    `SELECT collection, id, data, deleted, seq FROM records
     WHERE scopes && $1 AND seq > $2 ORDER BY seq LIMIT ${PAGE + 1}`,
    [wanted, since]
  )
  const more = rows.length > PAGE
  const page = rows.slice(0, PAGE)
  const next = page.length ? Number(page[page.length - 1].seq) : since

  const netIds = (only ? [only] : scopes).filter((s) => s.startsWith('net:')).map((s) => s.slice(4))
  // ще є сторінки записів — залишки лише до останнього запису сторінки (решта прийде з наступною сторінкою);
  // інакше курсор перескочив би записи, яких пристрій ще не отримав
  const stock = (
    await pool.query(
      `SELECT product_id, location_id, network_id, qty::float8 AS qty, seq FROM stock
       WHERE network_id = ANY($1) AND seq > $2${more ? ' AND seq <= $3' : ''}`,
      more ? [netIds, since, next] : [netIds, since]
    )
  ).rows
  const cursor = stock.reduce((max, s) => Math.max(max, Number(s.seq)), Math.max(next, since))

  // люди, яких показують на пристрої: власники й учасники мереж
  const people = new Set([user.id])
  for (const n of nets) {
    if (n.data?.ownerId) people.add(n.data.ownerId)
    for (const m of n.data?.memberIds ?? []) people.add(m)
  }
  const users = (await pool.query('SELECT * FROM users WHERE id = ANY($1)', [[...people]])).rows.map(toPublic)

  return {
    scopes,
    access: Object.fromEntries(nets.map((n) => [n.id, access(n.id).stamp])),
    records: page.map((r) => forPerson(r, access)).filter(Boolean),
    stock: stock.filter((s) => seesStock(access(s.network_id), s.location_id)).map((s) => ({ productId: s.product_id, locationId: s.location_id, networkId: s.network_id, qty: s.qty, seq: Number(s.seq) })),
    have: stock.filter((s) => seesHave(access(s.network_id), s.location_id)).map((s) => ({ productId: s.product_id, locationId: s.location_id, networkId: s.network_id, have: Number(s.qty) > 0 })),
    users,
    next: cursor,
    more,
  }
}

/* ---------- push ---------- */

/**
 * POST /api/sync/push { ops } → { applied, rejected: [{ opId, message, code, record?, stock? }], stock }.
 * Рухи залишку з пристроїв не діють — залишки рахує сервер за чеками й документами (server/stock.js); stock — справжні залишки там, де
 * пристрій надіслав рух, а документа чи чека до нього в цьому запиті немає.
 * code FORBIDDEN — немає прав (повторювати марно): record / stock — що зараз на сервері (пристрій повертає своє до цього).
 * Усі дії — однією транзакцією по черзі; повтор (той самий opId) пропускається.
 * Записи пишуться по одному (pg_advisory_xact_lock) — тоді номери змін ідуть строго по порядку.
 */
export async function push({ user, restricted = {} }, body) {
  const ops = Array.isArray(body?.ops) ? body.ops.slice(0, 2000) : []
  const touched = new Set()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(4242)')
    const applied = []
    const rejected = []
    let mine = await scopesOf(client, user.id)
    let access = accessMap(mine.nets, user.id)
    const can = (scope) => mine.scopes.includes(scope)
    const journal = createJournal(user.id)
    const moved = new Set() // що змінили документи цього запиту: "товар|точка"
    const ignored = new Map() // рухи з пристрою, які не діють: "товар|точка" → { networkId, productId, locationId }

    // які дії вже виконано раніше (повтор після обриву) — одним запитом на весь шматок, а не по одному
    const opIds = ops.map((op) => String(op?.opId ?? '')).filter((id) => ID_RE.test(id))
    const seen = new Set(opIds.length ? (await client.query('SELECT op_id FROM ops WHERE op_id = ANY($1::text[])', [opIds])).rows.map((r) => r.op_id) : [])

    for (const op of ops) {
      const opId = String(op?.opId ?? '')
      if (!ID_RE.test(opId)) {
        rejected.push({ opId, message: 'Дія без id' })
        continue
      }
      if (seen.has(opId)) {
        applied.push(opId)
        continue
      }
      // чужа мережа «лише перегляд» (неробочий час, призупинено — server/members.js): дія чекає в черзі пристрою
      const opNet = op.type === 'stock' ? op.networkId : networkIdOf(String(op.collection), String(op.id), op.data)
      const limited = opNet && restricted[opNet]
      if (limited) {
        rejected.push({ opId, message: limited.message, code: limited.code })
        continue
      }
      await client.query('SAVEPOINT op')
      try {
        await applyOp(client, user, op, { can, access, touched, journal, moved, ignored })
        await client.query('INSERT INTO ops (op_id, user_id) VALUES ($1, $2)', [opId, user.id])
        await client.query('RELEASE SAVEPOINT op')
        applied.push(opId)
        seen.add(opId) // та сама дія двічі в шматку — вдруге не виконується
        // змінилися мережі — оновити, що людині доступно (нова мережа)
        if (op.collection === 'networks') {
          mine = await scopesOf(client, user.id)
          access = accessMap(mine.nets, user.id)
        }
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT op')
        const known = err instanceof ApiError
        rejected.push({
          opId,
          message: known ? err.message : 'Не вдалося зберегти',
          ...(known && err.code === 'FORBIDDEN' ? { code: err.code, ...(await currentFor(client, op, access, user)) } : {}),
        })
        if (!(err instanceof ApiError)) console.error('push op', op?.type, op?.collection, err)
      }
    }
    await journal.flush(client)
    const stock = []
    const unmatched = [...ignored.entries()].filter(([key, x]) => !moved.has(key) && access(x.networkId) && seesStock(access(x.networkId), x.locationId)).map(([, x]) => x)
    for (const networkId of new Set(unmatched.map((x) => x.networkId))) stock.push(...(await currentStock(client, networkId, unmatched.filter((x) => x.networkId === networkId))))
    if (touched.size) {
      await client.query('SELECT pg_notify($1, $2)', ['ebox_changes', JSON.stringify({ instance: INSTANCE, scopes: [...touched] })])
    }
    await client.query('COMMIT')
    // свої пристрої — одразу після збереження (інші копії сервера дізнаються через LISTEN)
    if (touched.size) notifyListeners([...touched])
    return { applied, rejected, stock }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/** Що зараз на сервері для відхиленої дії (очима цієї людини): { record } або { stock }. */
async function currentFor(client, op, access, user) {
  if (op.type === 'stock') {
    const a = access(op.networkId)
    if (!a || !seesStock(a, op.locationId)) return {}
    const row = (await client.query('SELECT qty::float8 AS qty FROM stock WHERE product_id = $1 AND location_id = $2 AND network_id = $3', [String(op.productId), String(op.locationId), String(op.networkId)])).rows[0]
    return { stock: { productId: op.productId, locationId: op.locationId, networkId: op.networkId, qty: row?.qty ?? 0 } }
  }
  const row = (await client.query('SELECT collection, id, scopes, data, deleted, seq FROM records WHERE collection = $1 AND id = $2', [String(op.collection ?? ''), String(op.id ?? '')])).rows[0]
  const gone = { collection: op.collection, id: op.id, data: null, deleted: true }
  if (!row) return { record: gone }
  // чужий кошик, чужа мережа — лише «тут цього немає»
  if (row.collection === 'carts' && !row.scopes.includes(`user:${user.id}`)) return { record: gone }
  return { record: forPerson(row, access) ?? gone }
}

/**
 * Номер документа, який щойно отримав його на пристрої: пристрій рахує за тими документами, що бачить (учасник — не всі,
 * а офлайн двоє могли взяти той самий), тому зайнятий номер тут стає наступним вільним.
 */
async function uniqueDocNumber(client, id, old, data) {
  if (!data.number || old?.number) return data
  const transfer = data.type === 'transfer' // переміщення — наскрізні по мережі, решта — у своїй точці
  const { rows } = await client.query(
    `SELECT data->>'number' AS number, (data->>'seq')::int AS seq FROM records
     WHERE collection = 'stockDocs' AND NOT deleted AND id <> $1 AND data->>'networkId' = $2 AND data->>'type' = $3 AND data->>'number' IS NOT NULL${transfer ? '' : " AND data->>'storeId' = $4"}`,
    transfer ? [id, data.networkId, data.type] : [id, data.networkId, data.type, data.storeId]
  )
  if (!rows.some((r) => r.number === data.number)) return data
  const seq = rows.reduce((max, r) => Math.max(max, r.seq || 0), 0) + 1
  return { ...data, seq, number: `${String(data.number).split('-')[0]}-${seq}` }
}

/** Рядки без ціни закупівлі (людина її не бачить) — ціна з товару: сума списання й накладної рахується правильно. */
async function fillPrices(client, data) {
  const missing = (data.lines ?? []).filter((l) => l?.price == null && l?.productId)
  if (!missing.length) return data
  const { rows } = await client.query("SELECT id, data->'purchasePrice' AS price, data->>'purchaseCurrency' AS currency FROM records WHERE collection = 'products' AND id = ANY($1) AND data->>'networkId' = $2", [
    missing.map((l) => String(l.productId)),
    data.networkId,
  ])
  const prices = new Map(rows.filter((r) => r.price != null).map((r) => [r.id, r]))
  return { ...data, lines: data.lines.map((l) => (l?.price == null && prices.has(l.productId) ? { ...l, price: Number(prices.get(l.productId).price), currency: prices.get(l.productId).currency ?? 'UAH' } : l)) }
}

/** «Початковий залишок» (правило «Додавати товари») — лише для нового товару: рухів залишку в нього ще не було. */
async function checkOpening(client, data) {
  const ids = (data.lines ?? []).map((l) => String(l?.productId ?? ''))
  const { rows } = await client.query('SELECT 1 FROM stock WHERE product_id = ANY($1) AND network_id = $2 LIMIT 1', [ids, data.networkId])
  if (rows.length) throw forbidden('«Початковий залишок» — лише для нового товару')
}

/** Бонуси покупця, якого каса вже записала в чек, а його картка прийшла щойно: за чеками відкритих змін. null — чеків немає. */
async function earnedBonus(client, networkId, customerId) {
  const { rows } = await client.query(
    `SELECT r->>'type' AS type, r->'bonus' AS bonus FROM records, jsonb_array_elements(data->'receipts') r
     WHERE collection = 'shifts' AND NOT deleted AND data->>'networkId' = $1 AND r->'customer'->>'id' = $2`,
    [networkId, customerId]
  )
  if (!rows.length) return null
  const sum = rows.reduce((acc, { type, bonus }) => acc + (type === 'return' ? (Number(bonus?.restored) || 0) - (Number(bonus?.withdrawn) || 0) : (Number(bonus?.accrued) || 0) - (Number(bonus?.spent) || 0)), 0)
  return Math.max(0, Math.round(sum * 100) / 100)
}

/* ---------- унікальні номери (src/lib/serial-core.js) ---------- */

const instanceRefused = (message) => new ApiError(409, message, { code: 'FORBIDDEN' })
/** Назва точки мережі (для повідомлень про зайнятий номер). */
const placeNamer = (network) => (id) => [...(network?.stores ?? []), ...(network?.warehouses ?? [])].find((l) => l.id === id)?.name ?? ''

/** Товари мережі з екземплярами — і видалені (номер не повторюється ніколи), крім exceptIds. */
async function serialProducts(client, networkId, exceptIds = []) {
  const { rows } = await client.query(
    `SELECT id, data FROM records WHERE collection = 'products' AND data->>'networkId' = $1 AND NOT (id = ANY($2::text[]))
       AND jsonb_typeof(data->'instances') = 'array' AND jsonb_array_length(data->'instances') > 0`,
    [networkId, exceptIds]
  )
  return rows.map((r) => ({ ...r.data, id: r.id }))
}

/**
 * Номери нових і змінених екземплярів не повторюються ні в самому товарі, ні в мережі (серед проданих теж). Повтор — відмова
 * з кодом FORBIDDEN: дія зникає з черги пристрою, запис там повертається до того, що на сервері, людина бачить причину.
 */
async function checkInstanceValues(client, network, product, changed) {
  if (!changed.length) return
  const fields = serialFields(product)
  const own = new Map()
  for (const item of instancesOf(product)) {
    fields.forEach((field, i) => {
      const value = item.values?.[i]
      if (!value) return
      const k = `${i}\u0000${value.toLocaleLowerCase('uk')}`
      if (own.has(k) && own.get(k) !== item.id) throw instanceRefused(`${field} ${value} повторюється в цьому товарі`)
      own.set(k, item.id)
    })
  }
  const index = instanceIndex(await serialProducts(client, product.networkId, [product.id]), product.networkId)
  for (const item of changed) {
    fields.forEach((field, i) => {
      const hit = findInIndex(index, field, item.values?.[i])
      if (hit) throw instanceRefused(takenMessage(field, item.values[i], hit, placeNamer(network)))
    })
  }
}

/** Запис товару з пристрою → екземпляри за правилами serial-core mergeInstances; нові — лише в точках мережі. */
async function guardInstances(client, access, old, data) {
  if (data.instances === undefined && data.serial === undefined && data.instancesRemoved === undefined && !old?.instances && !old?.serial) return data
  const { data: next, changed } = mergeInstances(old, data)
  const places = new Set([...(access.network?.stores ?? []), ...(access.network?.warehouses ?? [])].map((l) => l.id))
  const known = new Set(instancesOf(old).map((x) => x.id))
  if (changed.some((x) => !known.has(x.id) && !places.has(x.locationId))) throw instanceRefused('Екземпляр товару — не в точці цієї мережі')
  await checkInstanceValues(client, access.network, next, changed)
  return next
}

/**
 * Документ «Обліку», що стає проведеним / надісланим, з товарами з унікальними номерами: прихід — номер кожного екземпляра
 * (кількість = скільки номерів); списання й переміщення таких товарів поки недоступні (екземпляр продає каса, змінює вікно товару).
 */
async function checkDocInstances(client, old, data) {
  const moving = (s) => s === 'sent' || s === 'received'
  const posting = data.type === 'transfer' ? moving(data.status) && !moving(old?.status) : (data.type === 'receipt' || data.type === 'writeoff') && data.status === 'posted' && old?.status !== 'posted'
  if (!posting) return data
  const ids = [...new Set((data.lines ?? []).map((l) => String(l?.productId ?? '')).filter(Boolean))]
  if (!ids.length) return data
  const { rows } = await client.query("SELECT id, data FROM records WHERE collection = 'products' AND id = ANY($1) AND NOT deleted AND data->>'networkId' = $2", [ids, data.networkId])
  const serial = new Map(rows.filter((r) => serialFields(r.data).length).map((r) => [r.id, r.data]))
  if (!serial.size) return data
  if (data.type !== 'receipt') {
    const first = serial.values().next().value
    throw instanceRefused(`«${first.name}» — товар з унікальними номерами: ${data.type === 'writeoff' ? 'списання' : 'переміщення'} таких товарів поки недоступне`)
  }
  const lines = data.lines.map((l) => {
    const product = serial.get(String(l?.productId ?? ''))
    if (!product) return l
    const list = normalizeInstances(l.instances, serialFields(product).length)
    if (!list.length || list.some((x) => x.values.some((v) => !v))) throw instanceRefused(`«${product.name}»: впишіть номери кожного екземпляра`)
    return { ...l, quantity: list.length, instances: list.map(({ id, values }) => ({ id, values })) }
  })
  return { ...data, lines }
}

/** Проведений прихід: екземпляри з рядків — у товар, «у залишку» в точці документа (уже відомі за id — не вдруге). */
async function addDocInstances(client, network, doc, userId, touched) {
  const lines = (doc.lines ?? []).filter((l) => Array.isArray(l?.instances) && l.instances.length)
  for (const productId of new Set(lines.map((l) => String(l.productId)))) {
    const row = (await client.query("SELECT data FROM records WHERE collection = 'products' AND id = $1 AND NOT deleted AND data->>'networkId' = $2", [productId, doc.networkId])).rows[0]
    if (!row || !serialFields(row.data).length) continue
    const at = doc.postedAt ?? new Date().toISOString()
    const incoming = lines.filter((l) => String(l.productId) === productId).flatMap((l) => l.instances).map((x) => ({ ...x, locationId: doc.storeId, createdAt: at }))
    const { data: next, changed } = mergeInstances(row.data, { ...row.data, instances: [...instancesOf(row.data), ...incoming] })
    if (!changed.length) continue
    await checkInstanceValues(client, network, next, changed)
    await upsertRecord(client, { collection: 'products', id: productId, scopes: [`net:${doc.networkId}`], data: next, seq: await nextSeq(client), userId })
    touched.add(`net:${doc.networkId}`)
  }
}

/** Записати (створити / замінити) запис. */
function upsertRecord(client, { collection, id, scopes, data, seq, userId }) {
  return client.query(
    `INSERT INTO records (collection, id, scopes, data, deleted, seq, updated_by) VALUES ($1, $2, $3, $4, false, $5, $6)
     ON CONFLICT (collection, id) DO UPDATE SET scopes = EXCLUDED.scopes, data = EXCLUDED.data, deleted = false,
       seq = EXCLUDED.seq, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [collection, id, scopes, JSON.stringify(data), seq, userId]
  )
}

/** Позначити запис видаленим. */
function markDeleted(client, { collection, id, seq, userId }) {
  return client.query('UPDATE records SET deleted = true, seq = $3, updated_at = now(), updated_by = $4 WHERE collection = $1 AND id = $2', [
    collection,
    id,
    seq,
    userId,
  ])
}

async function applyOp(client, user, op, { can, access, touched, journal, moved, ignored }) {
  const noNetwork = () => forbidden('Немає доступу до цієї мережі')

  if (op.type === 'stock') {
    const { networkId, productId, locationId } = op
    const delta = Number(op.delta)
    if (!ID_RE.test(productId ?? '') || !ID_RE.test(locationId ?? '') || !Number.isFinite(delta)) throw new ApiError(400, 'Неправильний рух залишку')
    if (!can(`net:${networkId}`)) throw noNetwork()
    const a = access(networkId)
    // v: 2 — власник переносить залишок без документа; решта рухів — лише для вигляду на пристрої
    if (!(op.v === 2 && a?.owner)) {
      ignored.set(`${productId}|${locationId}`, { networkId, productId, locationId })
      return
    }
    await applyMoves(client, networkId, [{ productId, locationId, delta }], await nextSeq(client))
    touched.add(`net:${networkId}`)
    return
  }

  const collection = String(op.collection ?? '')
  const id = String(op.id ?? '')
  if (!COLLECTIONS.has(collection) || !ID_RE.test(id)) throw new ApiError(400, 'Неправильна дія')
  const existing = (await client.query('SELECT scopes, data, deleted FROM records WHERE collection = $1 AND id = $2', [collection, id])).rows[0]
  const oldScopes = existing && !existing.deleted ? existing.scopes : []

  if (op.type === 'delete') {
    if (!existing) return // нічого видаляти
    if (!oldScopes.every(can)) throw noNetwork()
    if (collection === 'networks' && existing.data?.ownerId !== user.id) throw forbidden('Мережу видаляє лише власник')
    if (!existing.deleted && collection !== 'networks') {
      const a = access(networkIdOf(collection, id, existing.data))
      if (a) guardDelete(a, collection, existing.data)
    }
    await markDeleted(client, { collection, id, seq: await nextSeq(client), userId: user.id })
    // фото видаленого товару, яких немає в інших товарах, — стерти з сервера (server/photos.js)
    if (collection === 'products' && !existing.deleted) await markUnused(client, droppedPhotos(existing.data, null))
    if (!existing.deleted) await journal?.add(client, { collection, networkId: networkIdOf(collection, id, existing.data), old: existing.data, now: null })
    oldScopes.forEach((s) => touched.add(s))
    return
  }

  if (op.type !== 'put') throw new ApiError(400, 'Невідома дія')
  if (!op.data || typeof op.data !== 'object') throw new ApiError(400, 'Порожній запис')
  let data = op.data
  const old = existing && !existing.deleted ? existing.data : null
  const scopes = scopesFor(collection, id, data)

  if (collection === 'networks') {
    const isNew = !existing || existing.deleted
    if (isNew) {
      if (data.ownerId !== user.id) throw forbidden('Нову мережу створює її власник')
      data = withoutPartial(data)
    } else {
      const owner = existing.data?.ownerId
      if (data.ownerId !== owner) throw forbidden('Власника мережі змінити не можна')
      if (!can(`net:${id}`)) throw noNetwork()
      data = guardPut(access(id), collection, old, data)
    }
  } else {
    // кошик — лише свій; решта — мережі, доступні людині (і стара, і нова)
    if (collection === 'carts' && !scopes.includes(`user:${user.id}`)) throw noNetwork()
    if (![...new Set([...scopes, ...oldScopes])].every(can)) throw noNetwork()
    const a = access(networkIdOf(collection, id, data))
    if (a) {
      data = guardPut(a, collection, old, data)
      if (collection === 'customers' && !old) {
        // перенесені з іншої програми бонуси (opening, імпорт «Покупці»; не власнику guardPut уже лишив лише дозволене) + зароблені чеками
        const opening = Number(data.opening?.bonus)
        const carried = Number.isFinite(opening) && opening > 0 ? Math.min(1_000_000, Math.round(opening * 100) / 100) : 0
        if (carried) data = { ...data, opening: { bonus: carried, at: String(data.opening?.at ?? new Date().toISOString()).slice(0, 40) } }
        else delete data.opening
        const earned = await earnedBonus(client, data.networkId, id)
        data = { ...data, bonus: earned != null ? Math.round((earned + carried) * 100) / 100 : carried || (a.owner ? Number(data.bonus) || 0 : 0) }
      }
      // унікальні номери: продане не змінює ніхто, прибране не повертається, номер не повторюється в мережі
      if (collection === 'products') data = await guardInstances(client, a, old, data)
      if (collection === 'stockDocs') {
        if (!old && isOpening(a, data)) await checkOpening(client, data)
        if (!a.owner && !a.purchase && data.type !== 'receipt' && data.type !== 'order') data = await fillPrices(client, data)
        data = await uniqueDocNumber(client, id, old, data)
        data = await checkDocInstances(client, old, data)
      }
    }
  }

  await upsertRecord(client, { collection, id, scopes, data, seq: await nextSeq(client), userId: user.id })
  // документ став проведеним / надісланим / прийнятим — залишки змінює сервер (history — давні документи власника під час першого входу)
  if (collection === 'stockDocs' && !(op.history && access(data.networkId)?.owner)) {
    const moves = docMoves(old, data)
    if (moves.length) {
      await applyMoves(client, data.networkId, moves, await nextSeq(client))
      for (const m of moves) moved.add(`${m.productId}|${m.locationId}`)
    }
    // проведений прихід товару з унікальними номерами — його екземпляри «у залишку» в цій точці (тією самою транзакцією)
    if (data.type === 'receipt' && data.status === 'posted' && old?.status !== 'posted') await addDocInstances(client, access(data.networkId)?.network, data, user.id, touched)
  }
  if (collection === 'products') {
    // прибрали фото з товару — стерти, якщо його немає в інших; фото знову в товарі — не стирати
    await markUnused(client, droppedPhotos(existing && !existing.deleted ? existing.data : null, data))
    await markUsed(client, photoIds(data.photos))
  }
  await journal?.add(client, { collection, networkId: networkIdOf(collection, id, data), old: existing && !existing.deleted ? existing.data : null, now: data })
  ;[...scopes, ...oldScopes].forEach((s) => touched.add(s))
}

/** Мережа запису (для журналу дій); кошики — особисті, у журнал не йдуть. */
const networkIdOf = (collection, id, data) => (collection === 'networks' ? id : collection === 'carts' ? null : (data?.networkId ?? null))

/* ---------- записи від сервера (каса на сервері) ---------- */

/**
 * Записати колекції від імені сервера (зміни й чеки серверної каси): entries — [{ collection, id, data | null }]
 * (null — видалити). Номери змін — по черзі (той самий замок, що й push), пристроям — «є зміни».
 * → [{ collection, id, data, deleted, seq }] — для відповіді пристрою (застосувати одразу, без очікування pull).
 */
export async function writeServerRecords(entries, userId) {
  return (await writeServer(entries, userId)).written
}

/**
 * Те саме з рухами залишку (чек): within(client) — у транзакції, до запису → { entries, moves, networkId } (покупець з новими бонусами,
 * рухи товару). → { written, stock }.
 */
export async function writeServer(entries, userId, { within } = {}) {
  const touched = new Set()
  const written = []
  const stock = []
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(4242)')
    const journal = createJournal(userId)
    const extra = (await within?.(client)) ?? {}
    for (const { collection, id, data } of [...entries, ...(extra.entries ?? [])]) {
      const seq = await nextSeq(client)
      // один запит: дані для журналу й області для видалення
      const before = (await client.query('SELECT scopes, data, deleted FROM records WHERE collection = $1 AND id = $2', [collection, id])).rows[0]
      const was = before && !before.deleted ? before.data : null
      await journal.add(client, { collection, networkId: networkIdOf(collection, id, data ?? was), old: was, now: data ?? null })
      if (data == null) {
        const old = before
        if (!old) continue
        await markDeleted(client, { collection, id, seq, userId })
        old.scopes.forEach((s) => touched.add(s))
        written.push({ collection, id, data: null, deleted: true, seq })
        continue
      }
      const scopes = scopesFor(collection, id, data)
      await upsertRecord(client, { collection, id, scopes, data, seq, userId })
      scopes.forEach((s) => touched.add(s))
      written.push({ collection, id, data, deleted: false, seq })
    }
    if (extra.moves?.length) {
      stock.push(...(await applyMoves(client, extra.networkId, extra.moves, await nextSeq(client))))
      touched.add(`net:${extra.networkId}`)
    }
    await journal.flush(client)
    if (touched.size) await client.query('SELECT pg_notify($1, $2)', ['ebox_changes', JSON.stringify({ instance: INSTANCE, scopes: [...touched] })])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  if (touched.size) notifyListeners([...touched])
  return { written, stock }
}

/** Записи колекції мережі (для каси на сервері: зміни, історія змін) — без перевірки прав (сервер сам). */
export async function readRecords(collection, where = {}) {
  const params = [collection]
  let sql = 'SELECT id, data FROM records WHERE collection = $1 AND NOT deleted'
  for (const [field, value] of Object.entries(where)) {
    params.push(String(value))
    sql += ` AND data->>'${field.replace(/[^\w]/g, '')}' = $` + params.length
  }
  return (await pool.query(sql, params)).rows
}

/* ---------- «живий» канал ---------- */

const listeners = new Set() // { userId, scopes: Set, send, hostId? } — hostId: комп’ютер із програмою, що вміє з’єднатися з терміналом
let listening = null
// ця копія сервера: свої зміни вона розсилає сама, а з LISTEN бере лише чужі (інших копій)
const INSTANCE = randomUUID()

/** Сказати «є зміни» пристроям, яким видно хоч одну з областей. */
async function notifyListeners(changed) {
  // одна людина на кількох пристроях — області рахуємо один раз за сповіщення
  const fresh = new Map()
  for (const l of listeners) {
    // мережі могли змінитися (додали в учасники) — перерахувати
    if (changed.some((s) => !s.startsWith('user:') && !l.scopes.has(s))) {
      if (!fresh.has(l.userId)) fresh.set(l.userId, scopesOf(pool, l.userId).then((r) => r.scopes, () => null))
      const scopes = await fresh.get(l.userId)
      if (scopes) l.scopes = new Set(scopes)
    }
    if (changed.some((s) => l.scopes.has(s))) l.send('changed', {})
  }
}

/** Комп’ютери з терміналами (програма для Windows), яким видно область: [{ hostId }] — кожен один раз (server/terminals.js). */
export function hostsOf(scope) {
  const out = new Map()
  for (const l of listeners) if (l.hostId && l.scopes.has(scope)) out.set(l.hostId, { hostId: l.hostId, userId: l.userId, ip: l.ip })
  return [...out.values()]
}
/** Подія terminal комп’ютеру каси; true — він на зв’язку. */
export function sendToHost(hostId, data) {
  let sent = false
  for (const l of listeners) {
    if (l.hostId !== hostId) continue
    l.send('terminal', data)
    sent = true
  }
  return sent
}

async function startListening() {
  if (listening || !process.env.DATABASE_URL) return
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ssl,
  })
  listening = client
  // з’єднання впало (і під час підключення теж) — забути його й спробувати ще раз за 5 с
  const retry = () => {
    if (listening !== client) return
    listening = null
    setTimeout(() => startListening().catch(() => {}), 5000)
  }
  client.on('error', retry)
  try {
    await client.connect()
    await client.query('LISTEN ebox_changes')
  } catch (err) {
    client.end().catch(() => {})
    retry()
    throw err
  }
  client.on('notification', (msg) => {
    let payload = null
    try {
      payload = JSON.parse(msg.payload)
    } catch {
      return
    }
    if (payload?.instance === INSTANCE) return // свої вже розіслані
    notifyListeners(payload?.scopes ?? [])
  })
}

/** GET /api/sync/events?ticket=… — «є зміни» (пристрій тоді робить pull); квиток — POST /api/sync/events-ticket. */
export async function events(req, res, { user }) {
  await startListening().catch((err) => console.error('LISTEN', err.message))
  // до заголовків: якщо база не відповіла — звичайна помилка запиту, а не обірваний потік
  const scopes = new Set((await scopesOf(pool, user.id)).scopes)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    // програма для Windows (app://ebox) підключається з іншого джерела — без цього канал не працює
    'Access-Control-Allow-Origin': '*',
  })
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  const hostId = String(new URL(req.url, 'http://x').searchParams.get('host') ?? '')
  const entry = { userId: user.id, scopes, send, ...(/^[\w-]{16,64}$/.test(hostId) ? { hostId, ip: clientIp(req) } : {}) }
  listeners.add(entry)
  res.write('retry: 5000\n\n')
  send('hello', {})
  // «ping» — подія (не коментар): пристрій бачить, що канал живий, і перепідключається, якщо пінгів немає
  const ping = setInterval(() => send('ping', {}), 25000)
  req.on('close', () => {
    clearInterval(ping)
    listeners.delete(entry)
  })
}
