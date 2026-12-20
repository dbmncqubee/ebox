/**
 * Синхронізація даних (SYNC.md): записи (records) з областями видимості (scopes), залишки (stock)
 * рухами, черга дій пристрою (push), зміни для пристрою (pull) і «живий» канал (events).
 *
 * Область запису: `net:<мережа>` (усе мережі) і/або `user:<людина>` (особисте: кошики, запрошення).
 * Людина бачить і змінює записи мереж, де вона власник або учасник (+ свої `user:`), а в них — лише те, що дозволяють
 * її правила (server/access.js): запис, якого не видно, пристрій не отримує; заборонені зміни не зберігаються.
 */
import { randomUUID } from 'node:crypto'
import { underLocks } from './locks.js'
import pg from 'pg'

import { accessOf, forbidden, guardDelete, guardPut, hideCost, isOpening, lightReceipt, lightShift, partialShift, seesForeignReturn, seesHave, seesStock, shiftSight, viewReceipt, viewRecord, withoutPartial } from './access.js'
import { ApiError, toPublic } from './auth.js'
import { nextSeq, pool, ssl } from './db.js'
import { createJournal } from './journal.js'
import { apart, findReceipts, receiptById, RECEIPTS, receiptsOfShifts, shiftHeaders } from './receipts.js'
import { checkPhotoCount, droppedPhotos, dropUnused, markUsed, photoIds } from './photos.js'
import { applyMoves, checkDocQty, countNow, currentStock, docMoves, guardMoves } from './stock.js'
import { applyPaths, validPaths } from '../src/lib/record-paths.js'
import { normalizeRules } from '../src/lib/rules.js'

// savedCarts — відкладені кошики (замовлення / бронь, власник 2026-12-03): видно й змінюють ті, хто продає в їхньому магазині (server/access.js)
// receipts — чеки каси окремими записами (server/receipts.js): пише лише сервер, видно — як їхню зміну (viewRows)
const NET_COLLECTIONS = new Set(['products', 'stockDocs', 'shifts', 'shiftsHistory', 'receipts', 'customers', 'suppliers', 'savedCarts', 'customerMoney'])
// гроші бізнесу — окремою областю мережі: лише власник і учасники з правилом мережі (інші їх не отримують і не змінять)
const RULE_SCOPES = { sup: 'suppliers' } // префікс області → правило мережі (src/lib/rules.js)
const RULE_COLLECTIONS = { supplierMoney: 'sup' }
export const COLLECTIONS = new Set(['networks', 'carts', ...NET_COLLECTIONS, ...Object.keys(RULE_COLLECTIONS)])
// до 10 000 записів за запит: тисячі товарів і чеків приходять кількома стиснутими відповідями, а не десятками запитів один за
// одним (кожен — ще й дорога до сервера й новий перебір області в базі; по 2 000 мережа на 60 000 записів ішла 27 запитами)
const FIRST_PAGE = 10000 // перше отримання (since=0)
// SYNC_PAGE — менша сторінка для перевірки переходу між сторінками (scripts/sync-selftest-local.mjs)
const PAGE = Number(process.env.SYNC_PAGE) || 10000
/*
 * Готовий знімок першого отримання: людина входить на другому пристрої, оновлює програму (нова схема — усе заново) чи
 * змінились її права — сервер віддає вже зібране, не перечитуючи базу, поки в базі нічого не змінилось (change_seq той самий).
 * Ключ — людина й область (що видно, залежить від її прав); живе 5 хв; до 16 знімків (найстаріший — геть).
 */
const SNAPSHOT_TTL_MS = 5 * 60 * 1000
const SNAPSHOT_MAX = 16
const snapshots = new Map()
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

/* ---------- чеки й зміни для пристрою ---------- */

const isShift = (collection) => collection === 'shifts' || collection === 'shiftsHistory'
/** Шапка зміни нового виду «без грошей» — без чеків (вони приходять окремими записами). */
const lightHeader = (access, shift) => {
  const { receipts: _r, ...head } = lightShift(access, { ...shift, receipts: [] })
  return { ...head, receiptsApart: true }
}

/**
 * Сторінка записів очима людини. Чеки окремими записами (server/receipts.js) видно так само, як їхню зміну (shiftSight): уся зміна —
 * чек приходить сам; лише повернення за чеками своїх магазинів (чужий магазин) — зміна приходить шапкою з цими поверненнями, як
 * раніше; нічого — не приходить. legacy (стара вкладка) — зміна нового виду приходить зібраною з усіма чеками.
 */
async function viewRows(page, access, legacy) {
  const receiptRows = page.filter((r) => r.collection === RECEIPTS && !r.deleted && r.data)
  const apartRows = page.filter((r) => isShift(r.collection) && !r.deleted && apart(r.data))
  if (!receiptRows.length && !apartRows.length) return page.map((r) => forPerson(r, access)).filter(Boolean)
  const headers = await shiftHeaders(receiptRows.map((r) => r.data))
  // зміни, які віддаємо зібраними: shiftId → { header, open, seq, sight }
  const assemble = new Map()
  // що видно більше: уся зміна > «без грошей» > лише повернення
  const RANK = { full: 3, light: 2, returns: 1 }
  const want = (header, open, seq, sight) => {
    const was = assemble.get(header.id)
    assemble.set(header.id, { header, open, seq: Math.max(was?.seq ?? 0, seq), sight: was && RANK[was.sight] >= RANK[sight] ? was.sight : sight })
  }
  const out = []
  for (const row of page) {
    if (row.collection === RECEIPTS && !row.deleted && row.data) {
      const a = access(row.data.networkId)
      if (!a) continue
      const known = headers.get(row.data.shiftId)
      // шапки немає (не мало б бути) — як закрита зміна цього магазину
      const header = known?.shift ?? { id: row.data.shiftId, registrarId: row.data.registrarId, storeId: row.data.storeId, networkId: row.data.networkId, receiptsApart: true }
      const open = known?.open ?? false
      const sight = shiftSight(a, header, !open)
      if (sight === 'full') {
        if (legacy) want(header, open, Number(row.seq), 'full')
        else out.push({ collection: RECEIPTS, id: row.id, deleted: false, seq: Number(row.seq), data: viewReceipt(a, row.data) })
      } else if (sight === 'light') {
        if (legacy) want(header, open, Number(row.seq), 'light')
        else out.push({ collection: RECEIPTS, id: row.id, deleted: false, seq: Number(row.seq), data: { ...lightReceipt(a, row.data), partial: true } })
      } else if (sight === 'returns' && seesForeignReturn(a, row.data)) want(header, open, Number(row.seq), 'returns')
      continue
    }
    if (isShift(row.collection) && !row.deleted && apart(row.data)) {
      const a = access(row.data.networkId)
      if (!a) continue
      const open = row.collection === 'shifts'
      const sight = shiftSight(a, row.data, !open)
      if (sight === 'full' && !legacy) out.push({ collection: row.collection, id: row.id, deleted: false, seq: Number(row.seq), data: row.data })
      // шапка «без грошей» (чеки прийдуть окремо, кожен — lightReceipt)
      else if (sight === 'light' && !legacy) out.push({ collection: row.collection, id: row.id, deleted: false, seq: Number(row.seq), data: lightHeader(a, row.data) })
      else if (sight) want(row.data, open, Number(row.seq), sight)
      continue
    }
    const seen = forPerson(row, access)
    if (seen) out.push(seen)
  }
  if (!assemble.size) return out
  const receipts = await receiptsOfShifts([...assemble.keys()])
  for (const [shiftId, { header, open, seq, sight }] of assemble) {
    const a = access(header.networkId)
    const all = receipts.get(shiftId) ?? []
    const record = { collection: open ? 'shifts' : 'shiftsHistory', id: open ? header.registrarId : header.id, deleted: false, seq }
    if (sight === 'full') {
      const full = { ...header, receipts: all }
      out.push({ ...record, data: a.owner || a.purchase ? full : hideCost(full) })
      continue
    }
    if (sight === 'light') {
      out.push({ ...record, data: lightShift(a, { ...header, receipts: all }) })
      continue
    }
    const returns = all.filter((r) => seesForeignReturn(a, r))
    if (returns.length) out.push({ ...record, data: a.purchase ? partialShift(header, returns) : hideCost(partialShift(header, returns)) })
  }
  return out
}

/* ---------- pull ---------- */

/**
 * GET /api/sync?since=N[&scope=net:X] → { scopes, access, records, stock, have, users, next, more }.
 * have — залишки точок, де людині видно лише «є / немає»: [{ productId, locationId, networkId, have }] (без кількості).
 * scope — лише ця область і з самого початку (нова мережа на пристрої або змінилися права).
 * access — { мережа: відбиток видимого }: змінився — пристрій отримує цю мережу заново (server/access.js).
 * rx=1 — пристрій сам вкладає чеки (записи 'receipts') у зміни (src/lib/sync.js); без нього (стара вкладка) зміна нового виду
 * приходить зібраною з чеками, як раніше (server/receipts.js).
 */
export async function pull({ user }, url) {
  const since = Math.max(0, Number(url.searchParams.get('since')) || 0)
  const only = url.searchParams.get('scope')
  const legacy = url.searchParams.get('rx') !== '1'
  if (since > 0) return pullPage(user, since, only, legacy)
  const seq = Number((await pool.query('SELECT last_value FROM change_seq')).rows[0]?.last_value ?? 0)
  const key = `${user.id}|${only ?? ''}|${legacy ? 'old' : 'rx'}`
  const hit = snapshots.get(key)
  if (hit && hit.seq === seq && Date.now() - hit.at < SNAPSHOT_TTL_MS) return hit.result
  const result = await pullPage(user, 0, only, legacy)
  snapshots.delete(key)
  if (!result.more) {
    snapshots.set(key, { seq, at: Date.now(), result })
    if (snapshots.size > SNAPSHOT_MAX) snapshots.delete(snapshots.keys().next().value)
  }
  return result
}

/**
 * Читання одним знімком бази: номери змін (seq) беруть під спільним замком записів, тож у знімку немає «дірок» — усе з меншим номером
 * уже є. Раніше записи й залишки читались двома окремими запитами: чек, записаний між ними, давав залишок з більшим номером, курсор
 * перескакував сам чек (чи документ, чи ціну) — і пристрій його не отримував (аудит 2026-12-13).
 */
async function inSnapshot(read) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const result = await read(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

async function pullPage(user, since, only, legacy) {
  const { nets, scopes, access, page, more, stock, cursor, users } = await inSnapshot((db) => readPage(db, user, since, only))
  return {
    scopes,
    access: Object.fromEntries(nets.map((n) => [n.id, access(n.id).stamp])),
    records: await viewRows(page, access, legacy),
    stock: stock.filter((s) => seesStock(access(s.network_id), s.location_id)).map((s) => ({ productId: s.product_id, locationId: s.location_id, networkId: s.network_id, qty: s.qty, seq: Number(s.seq) })),
    have: stock.filter((s) => seesHave(access(s.network_id), s.location_id)).map((s) => ({ productId: s.product_id, locationId: s.location_id, networkId: s.network_id, have: Number(s.qty) > 0 })),
    users,
    next: cursor,
    more,
  }
}

async function readPage(db, user, since, only) {
  const { nets, scopes } = await scopesOf(db, user.id)
  if (only && !scopes.includes(only)) throw new ApiError(403, 'Немає доступу до цих даних')
  const access = accessMap(nets, user.id)
  const wanted = only ? [only] : scopes

  // люди, яких показують на пристрої: власники й учасники мереж
  const people = new Set([user.id])
  for (const n of nets) {
    if (n.data?.ownerId) people.add(n.data.ownerId)
    for (const m of n.data?.memberIds ?? []) people.add(m)
  }
  // хтось із них змінив профіль (ім’я, фото) після since — номер його зміни (береться під тим самим замком, що й записи — peopleChanged)
  const peopleSeq = since > 0 ? Number((await db.query('SELECT max(seq) AS s FROM users WHERE id = ANY($1) AND seq > $2', [[...people], since])).rows[0]?.s ?? 0) : 0

  const limit = since === 0 ? FIRST_PAGE : PAGE
  const { rows } = await db.query(
    `SELECT collection, id, data, deleted, seq FROM records
     WHERE scopes && $1 AND seq > $2 AND collection = ANY($3) ORDER BY seq LIMIT ${limit + 1}`,
    [wanted, since, [...COLLECTIONS]]
  )
  const more = rows.length > limit
  const page = rows.slice(0, limit)
  const next = page.length ? Number(page[page.length - 1].seq) : since

  const netIds = (only ? [only] : scopes).filter((s) => s.startsWith('net:')).map((s) => s.slice(4))
  // ще є сторінки записів — залишки лише до останнього запису сторінки (решта прийде з наступною сторінкою);
  // інакше курсор перескочив би записи, яких пристрій ще не отримав
  const stock = (
    await db.query(
      `SELECT product_id, location_id, network_id, qty::float8 AS qty, seq FROM stock
       WHERE network_id = ANY($1) AND seq > $2${more ? ' AND seq <= $3' : ''}`,
      more ? [netIds, since, next] : [netIds, since]
    )
  ).rows
  // ще є сторінки — курсор лише до записів сторінки (номер людини його не пересуває: інакше перескочили б записи)
  const cursor = stock.reduce((max, s) => Math.max(max, Number(s.seq)), Math.max(next, since, more ? 0 : peopleSeq))

  // нічого нового (звичайний запасний опит) — людей не перечитуємо: пристрій тримає їх з попередніх відповідей;
  // хтось змінив ім’я чи фото — люди приходять і без змін записів
  const quiet = since > 0 && !page.length && !stock.length && !peopleSeq
  const users = quiet ? [] : (await db.query('SELECT * FROM users WHERE id = ANY($1)', [[...people]])).rows.map(toPublic)

  return { nets, scopes, access, page, more, stock, cursor, users }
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
/**
 * Точки, з яких дії запиту можуть забрати товар (списання, повернення постачальнику, відправлене переміщення — і одразу «прийняте»:
 * надіслали й прийняли офлайн, обидва кроки прийшли одним, server/stock.js docMoves) → ключі замків
 * stock:<мережа>:<точка> (server/locks.js). Їх тримає й продаж на касі від перевірки залишку до запису чека (server/cash.js), тож
 * списання останньої одиниці не проскочить, поки чек іде в ДПС. Беремо ДО замка бази 4242 — той самий порядок, що й у каси.
 */
function takingKeys(ops) {
  const keys = []
  for (const op of ops) {
    const d = op?.type === 'put' && op.collection === 'stockDocs' ? op.data : null
    if (!d || typeof d.networkId !== 'string') continue
    const place = d.type === 'transfer' ? (d.status === 'sent' || d.status === 'received' ? d.fromId : null) : (d.type === 'writeoff' || d.type === 'supplierReturn' || d.type === 'sale') && d.status === 'posted' ? d.storeId : null
    if (typeof place === 'string' && place) keys.push(`stock:${d.networkId}:${place}`)
  }
  return keys
}

export async function push(context, body) {
  const ops = Array.isArray(body?.ops) ? body.ops.slice(0, 2000) : []
  const keys = takingKeys(ops)
  return keys.length ? underLocks(keys, () => pushOps(context, ops)) : pushOps(context, ops)
}

async function pushOps({ user, restricted = {} }, ops) {
  const touched = new Set()
  const nets = new Set() // мережі, чий запис змінився: людям цих мереж «живий» канал перераховує області (учасники, правила)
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
    // записи, яких стосуються дії, — теж одним запитом (раніше — запит на кожну дію: 1000 товарів з Excel — 1000 запитів)
    const rows = new Map() // «колекція|id» → { scopes, data, deleted }
    const wanted = ops.filter((op) => op && op.type !== 'stock' && op.collection && op.id)
    if (wanted.length) {
      const found = await client.query(
        'SELECT collection, id, scopes, data, deleted FROM records WHERE (collection, id) IN (SELECT * FROM unnest($1::text[], $2::text[]))',
        [wanted.map((op) => String(op.collection)), wanted.map((op) => String(op.id))]
      )
      for (const r of found.rows) rows.set(`${r.collection}|${r.id}`, { scopes: r.scopes, data: r.data, deleted: r.deleted })
      for (const op of wanted) if (!rows.has(`${op.collection}|${op.id}`)) rows.set(`${op.collection}|${op.id}`, null)
    }
    const done = [] // виконані дії — у ops одним записом наприкінці (та сама транзакція)
    const refuse = async (op, opId, err) => {
      // запис міг змінитись до помилки й повернутись — наступна дія з ним прочитає його з бази
      if (op?.collection) rows.delete(`${op.collection}|${op.id}`)
      const known = err instanceof ApiError
      rejected.push({
        opId,
        message: known ? err.message : 'Не вдалося зберегти',
        ...(known && err.code === 'FORBIDDEN' ? { code: err.code, ...(await currentFor(client, op, access, user)) } : {}),
      })
      if (!known) console.error('push op', op?.type, op?.collection, err)
    }
    const accept = (opId) => {
      done.push(opId)
      applied.push(opId)
      seen.add(opId) // та сама дія двічі в шматку — вдруге не виконується
    }

    /*
     * Товари — пачкою (2026-12-15): переоцінка й імпорт сотень товарів — один запис у базу, а не три запити на кожен товар. Увесь цей
     * час тримається спільний замок 4242, тобто каси чекали б. applyOp усе перевіряє як завжди, а сам запис кладе сюди (later); пачка
     * пишеться перед будь-якою іншою дією й наприкінці — порядок номерів змін той самий. База відмовила пачці (зіпсований символ в
     * одному товарі) — ті самі товари по одному, і відмову отримає лише винний.
     */
    const batch = [] // { op, opId, id, scope, data, photos, after }
    const batched = { ids: new Set(), opIds: new Set() }
    const flushBatch = async () => {
      if (!batch.length) return
      const list = batch.splice(0)
      batched.ids.clear()
      batched.opIds.clear()
      const save = async (part) => {
        await client.query('SAVEPOINT batch')
        try {
          await upsertProducts(client, part, user.id)
          await markUsed(client, part.flatMap((x) => x.photos))
          await client.query('RELEASE SAVEPOINT batch')
          return null
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT batch')
          return err
        }
      }
      const whole = await save(list)
      for (const x of list) {
        const err = whole && (await save([x]))
        if (err) {
          await refuse(x.op, x.opId, err)
          continue
        }
        await x.after()
        accept(x.opId)
      }
    }
    const later = (entry) => {
      batch.push(entry)
      batched.ids.add(entry.id)
      batched.opIds.add(entry.opId)
    }

    for (const op of ops) {
      const opId = String(op?.opId ?? '')
      if (!ID_RE.test(opId)) {
        rejected.push({ opId, message: 'Дія без id' })
        continue
      }
      const product = op.type === 'put' && op.collection === 'products'
      if (!product || batched.opIds.has(opId) || batched.ids.has(String(op.id ?? ''))) await flushBatch()
      if (seen.has(opId)) {
        applied.push(opId)
        continue
      }
      // чужа мережа «лише перегляд» (неробочий час, призупинено — server/members.js): дія чекає в черзі пристрою.
      // Видалення даних не несе — мережу й точки беремо із запису на сервері (інакше «лише перегляд» обходили видаленням).
      // Робочий час по точках: закрита лише частина точок — відмова, коли дія торкається такої точки
      // Зміна полів (put з fields) — теж за записом на сервері: і яким він був, і яким стане (аудит 2026-12-08: без networkId
      // у даних дії «лише перегляд» не спрацьовував, а сервер усе одно брав мережу з бази)
      let opData = op.data
      let checks = [opData]
      if (op.type !== 'stock' && Object.keys(restricted).length) {
        const stored = (await client.query('SELECT data, deleted FROM records WHERE collection = $1 AND id = $2', [String(op.collection ?? ''), String(op.id ?? '')])).rows[0]
        const was = stored && !stored.deleted ? stored.data : null
        if (op.type === 'delete') checks = [was]
        else if (was && op.data && typeof op.data === 'object') checks = [was, mergeFields(was, op.data, op.fields, String(op.collection ?? ''))]
      }
      let limited = null
      for (const data of checks) {
        const opNet = op.type === 'stock' ? op.networkId : networkIdOf(String(op.collection), String(op.id), data)
        limited = limitedAt(restricted, opNet, op.type === 'stock' ? [String(op.locationId ?? '')] : placesOfRecord(String(op.collection), data))
        if (limited) break
      }
      if (limited) {
        rejected.push({ opId, message: limited.message, code: limited.code })
        continue
      }
      if (product && rows.has(`products|${op.id}`) && !losesPhotos(rows.get(`products|${op.id}`), op)) {
        // без запитів до бази до самої пачки — SAVEPOINT тут не потрібен: відмова (права, фото) нічого не записала
        try {
          await applyOp(client, user, op, { can, access, touched, journal, moved, ignored, rows, later: (entry) => later({ ...entry, op, opId }) })
        } catch (err) {
          await refuse(op, opId, err)
        }
        continue
      }
      await flushBatch()
      await client.query('SAVEPOINT op')
      try {
        await applyOp(client, user, op, { can, access, touched, journal, moved, ignored, rows })
        await client.query('RELEASE SAVEPOINT op')
        accept(opId)
        // змінилися мережі — оновити, що людині доступно (нова мережа)
        if (op.collection === 'networks') {
          nets.add(String(op.id))
          mine = await scopesOf(client, user.id)
          access = accessMap(mine.nets, user.id)
        }
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT op')
        await refuse(op, opId, err)
      }
    }
    await flushBatch()
    if (done.length) await client.query('INSERT INTO ops (op_id, user_id) SELECT unnest($1::text[]), $2', [done, user.id])
    await journal.flush(client)
    const stock = []
    const unmatched = [...ignored.entries()].filter(([key, x]) => !moved.has(key) && access(x.networkId) && seesStock(access(x.networkId), x.locationId)).map(([, x]) => x)
    for (const networkId of new Set(unmatched.map((x) => x.networkId))) stock.push(...(await currentStock(client, networkId, unmatched.filter((x) => x.networkId === networkId))))
    if (touched.size) await announce(client, touched, nets)
    await client.query('COMMIT')
    // свої пристрої — одразу після збереження (інші копії сервера дізнаються через LISTEN)
    if (touched.size) notifyListeners([...touched], [...nets])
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
  const where = `collection = 'stockDocs' AND NOT deleted AND id <> $1 AND data->>'networkId' = $2 AND data->>'type' = $3${transfer ? '' : " AND data->>'storeId' = $4"}`
  const params = transfer ? [id, data.networkId, data.type] : [id, data.networkId, data.type, data.storeId]
  // спершу — чи зайнятий саме цей номер (індекс records_doc_number); усі номери точки перечитуємо, лише коли зайнятий
  const taken = await client.query(`SELECT 1 FROM records WHERE ${where} AND data->>'number' = $${params.length + 1} LIMIT 1`, [...params, String(data.number)])
  if (!taken.rowCount) return data
  const { rows } = await client.query(`SELECT (data->>'seq')::int AS seq FROM records WHERE ${where} AND data->>'number' IS NOT NULL`, params)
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

// чеки старої версії каси не знали свого відкладеного кошика (немає поля savedCartId) — такі приймаємо ще до цієї дати
const CARTLESS_UNTIL = '2027-02-01'

/**
 * Оплата відкладеного кошика (paid, payments, видача за чеком) — лише чеком, який справді пробила серверна каса цієї мережі, на ту саму
 * суму (аудит 2026-12-08) і САМЕ ЗА ЦИМ кошиком (власник 2026-12-16: «чтобы её можно было продать если конкретно её выбрать а не
 * сделать одинаковый набор товар в обычной корзине»): чек звичайного продажу з такими самими товарами чужий кошик не оплачує.
 */
async function checkCartPayments(client, old, data) {
  const fresh = []
  if (data.paid && !old?.paid) fresh.push({ receiptId: data.paid.receiptId, amount: data.paid.amount })
  if (Array.isArray(data.payments)) fresh.push(...data.payments.slice((old?.payments ?? []).length))
  const issuedNow = data.status === 'issued' && old?.status !== 'issued'
  if (issuedNow) {
    // видати неоплачений — лише разом із чеком цього кошика
    if (data.receiptId) fresh.push({ receiptId: data.receiptId })
    else if (!data.paid) throw forbidden('Спершу оплатіть відкладений кошик')
    // усі гроші за оплачений уже повернули — товар без нової оплати не видаємо
    if (data.paid) {
      const back = await findReceipts({ type: 'return', refundOf: { receiptId: String(data.paid.receiptId) } }, { networkId: data.networkId, db: client })
      const sum = back.reduce((acc, { receipt }) => acc + (Number(receipt.total) || 0), 0)
      if (back.length && sum >= Number(data.paid.amount) - 0.005) throw forbidden('Чек оплати цього кошика повернуто — видати його не можна')
    }
  }
  const wrong = () => forbidden('Оплату відкладеного кошика записує лише чек каси')
  for (const p of fresh) {
    const receiptId = String(p?.receiptId ?? '')
    const r = receiptId ? (await receiptById(data.networkId, receiptId, client))?.receipt : null
    if (!r || r.type === 'return' || (p.amount !== undefined && Math.abs(Number(r.total) - Number(p.amount)) > 0.005)) throw wrong()
    const cartId = r.savedCartId ?? r.partPay?.savedCartId
    if (cartId ? String(cartId) !== String(data.id) : 'savedCartId' in r || String(r.createdAt ?? '') >= CARTLESS_UNTIL) {
      throw forbidden('Цей чек — за іншим кошиком. Відкрийте відкладений кошик і оплатіть саме його.')
    }
  }
}

/** Бонуси покупця, якого каса вже записала в чек, а його картка прийшла щойно: за чеками відкритих змін. null — чеків немає. */
async function earnedBonus(client, networkId, customerId) {
  const rows = (await findReceipts({ customer: { id: customerId } }, { networkId, openOnly: true, anyRuntime: true, db: client })).map(({ receipt }) => receipt)
  if (!rows.length) return null
  const sum = rows.reduce((acc, { type, bonus }) => acc + (type === 'return' ? (Number(bonus?.restored) || 0) - (Number(bonus?.withdrawn) || 0) : (Number(bonus?.accrued) || 0) - (Number(bonus?.spent) || 0)), 0)
  return Math.max(0, Math.round(sum * 100) / 100)
}

/**
 * Мережа: id усередині даних — завжди id самого запису (аудит 2026-12-08, критичне): раніше власник міг записати у свою мережу
 * data.id = id чужої мережі, а сервер (members, fops, cash, workplace…) брав network.id із даних і писав / читав чужий бізнес.
 * Лише мережі: в інших записах id даних навмисно інший (зміна: запис — за касою, registrarId, а id — самої зміни).
 */
export const withOwnId = (collection, id, data) => (collection === 'networks' && data && typeof data === 'object' ? { ...data, id } : data)

/** Записати (створити / замінити) запис. */
function upsertRecord(client, { collection, id, scopes, data, seq, userId }) {
  data = withOwnId(collection, id, data)
  return client.query(
    `INSERT INTO records (collection, id, scopes, data, deleted, seq, updated_by) VALUES ($1, $2, $3, $4, false, COALESCE($5::bigint, nextval('change_seq')), $6)
     ON CONFLICT (collection, id) DO UPDATE SET scopes = EXCLUDED.scopes, data = EXCLUDED.data, deleted = false,
       seq = EXCLUDED.seq, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [collection, id, scopes, JSON.stringify(data), seq, userId]
  )
}

/** Товари однією пачкою (різні id): [{ id, scope, data }] — номери змін підряд, у порядку списку. */
function upsertProducts(client, list, userId) {
  return client.query(
    `INSERT INTO records (collection, id, scopes, data, deleted, seq, updated_by)
     SELECT 'products', x.id, ARRAY[x.scope], x.data::jsonb, false, nextval('change_seq'), $4
       FROM (SELECT * FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY AS t(id, scope, data, n) ORDER BY n) x
     ON CONFLICT (collection, id) DO UPDATE SET scopes = EXCLUDED.scopes, data = EXCLUDED.data, deleted = false,
       seq = EXCLUDED.seq, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [list.map((x) => x.id), list.map((x) => x.scope), list.map((x) => JSON.stringify(x.data)), userId]
  )
}

/** Дія прибирає з товару фото (їх ще й стирати з сервера, dropUnused) — такий товар пишемо сам, не пачкою. */
const losesPhotos = (existing, op) =>
  Boolean(existing && !existing.deleted && op.data && typeof op.data === 'object' && droppedPhotos(existing.data, mergeFields(existing.data, op.data, op.fields, 'products', op.paths)).length)

/**
 * Акаунти працівників видаленої мережі — геть (аудит 2026-12-13), як «Звільнити» (server/members.js deleteStaffAccount), але в
 * транзакції видалення: кошики, запити, робочі місця, невикористані запрошення мережі, а тоді акаунт — входи, відомі пристрої й
 * ключ КЕП ідуть каскадом. Ім’я лишається в чеках і журналі (там записане текстом).
 */
async function dropNetworkStaff(client, networkId) {
  await client.query('DELETE FROM invites WHERE network_id = $1 AND used_at IS NULL', [networkId])
  const ids = (await client.query('SELECT id FROM users WHERE staff_of = $1', [networkId])).rows.map((r) => r.id)
  if (!ids.length) return
  await client.query("DELETE FROM records WHERE collection = 'carts' AND split_part(id, ':', 1) = ANY($1::text[])", [ids])
  await client.query('DELETE FROM staff_requests WHERE staff_id = ANY($1::text[])', [ids])
  await client.query('DELETE FROM workplaces WHERE user_id = ANY($1::text[])', [ids])
  await client.query('DELETE FROM users WHERE id = ANY($1::text[])', [ids])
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

// later — товар не писати тут, а покласти в пачку (pushOps): { id, scope, data, photos, after } (after — журнал і «кому сказати»)
async function applyOp(client, user, op, { can, access, touched, journal, moved, ignored, rows = new Map(), later = null }) {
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
  const rowKey = `${collection}|${id}`
  const existing = rows.has(rowKey) ? (rows.get(rowKey) ?? undefined) : (await client.query('SELECT scopes, data, deleted FROM records WHERE collection = $1 AND id = $2', [collection, id])).rows[0]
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
    rows.set(rowKey, { ...existing, deleted: true })
    // мережу видалено — її працівники (users.staff_of) теж: інакше акаунти лишались назавжди без мережі, а пошта — «зайнятою»
    if (collection === 'networks' && !existing.deleted) await dropNetworkStaff(client, id)
    // фото видаленого товару, яких немає в інших товарах, — стерти з сервера (server/photos.js)
    if (collection === 'products' && !existing.deleted) await dropUnused(client, droppedPhotos(existing.data, null))
    if (!existing.deleted) await journal?.add(client, { collection, networkId: networkIdOf(collection, id, existing.data), old: existing.data, now: null })
    oldScopes.forEach((s) => touched.add(s))
    return
  }

  if (op.type !== 'put') throw new ApiError(400, 'Невідома дія')
  if (!op.data || typeof op.data !== 'object') throw new ApiError(400, 'Порожній запис')
  const old = existing && !existing.deleted ? existing.data : null
  // пристрій прислав, які поля змінив, — лише вони беруться з нього, решта лишається як у базі (дві людини правлять різні
  // поля того самого запису одночасно — не затирають одна одну); запису ще немає — береться цілком
  // id у даних — лише id запису (усі перевірки нижче — вже з правильним); чернетка документа обліку — рядки обох (draftLines)
  let data = withOwnId(collection, id, old ? mergeFields(old, op.data, op.fields, collection, op.paths) : op.data)
  const scopes = scopesFor(collection, id, data)

  if (collection === 'networks') {
    const isNew = !existing || existing.deleted
    if (isNew) {
      if (data.ownerId !== user.id) throw forbidden('Нову мережу створює її власник')
      // видалена мережа: відновити її може лише той самий власник — інакше хтось інший з тим самим id став би власником і
      // отримав старі покупців, зміни, документи (вони лишаються в області net:id)
      if (existing?.deleted && existing.data?.ownerId !== user.id) throw forbidden('Мережу з таким id вже було видалено')
      // акаунт працівника (створив власник за посиланням, server/members.js) — лише для роботи в мережі власника
      if (user.staff_of) throw forbidden('Акаунт працівника не може створити свій бізнес')
      // нова мережа — без людей, прав і доходу ФОП із пристрою (аудит 2026-12-06): раніше memberIds приймались як є — можна було
      // «вписати» в свою мережу чужого користувача й підписувати документи ДПС його ключем КЕП (server/cash.js keyDirectory).
      // Людей додає лише сервер (запрошення, server/members.js); ФОП — server/fops.js
      data = guardPut({ owner: true }, collection, null, { ...withoutPartial(data), memberIds: [], memberPermissions: {}, staffAccess: {} })
    } else {
      const owner = existing.data?.ownerId
      if (data.ownerId !== owner) throw forbidden('Власника мережі змінити не можна')
      if (!can(`net:${id}`)) throw noNetwork()
      data = guardPut(access(id), collection, old, data)
      await checkRemovedStores(client, id, old, data)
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
      if (collection === 'savedCarts' && !a.owner) await checkCartPayments(client, old, data)
      if (collection === 'stockDocs') {
        // кількість — за точністю одиниці товару (штуки лише цілі, кг — до 3 знаків); лише нові числа, старі документи — як були
        // (давні документи власника під час першого входу — як були)
        if (!(op.history && a.owner)) await checkDocQty(client, old, data, forbidden)
        if (!old && isOpening(a, data)) await checkOpening(client, data)
        if (!a.owner && !a.purchase && data.type !== 'receipt' && data.type !== 'order') data = await fillPrices(client, data)
        data = await uniqueDocNumber(client, id, old, data)
        // інвентаризація: облік рядків, яких не рахували (і «Кількість» у картці, імпорт), — залишок на сервері зараз
        if (!op.history) data = await countNow(client, old, data)
      }
    }
  }

  if (collection === 'products') checkPhotoCount(old, data)
  const after = async () => {
    await journal?.add(client, { collection, networkId: networkIdOf(collection, id, data), old, now: data })
    ;[...scopes, ...oldScopes].forEach((s) => touched.add(s))
  }
  if (later && collection === 'products') {
    later({ id, scope: scopes[0], data, photos: photoIds(data.photos), after })
    rows.set(rowKey, { scopes, data, deleted: false })
    return
  }
  // номер зміни — у тому самому запиті (nextval), а не окремим запитом
  await upsertRecord(client, { collection, id, scopes, data, seq: null, userId: user.id })
  rows.set(rowKey, { scopes, data, deleted: false })
  // документ став проведеним / надісланим / прийнятим — залишки змінює сервер (history — давні документи власника під час першого входу)
  if (collection === 'stockDocs' && !(op.history && access(data.networkId)?.owner)) {
    // списання й відправлення — не понад залишок (під замком залишків точки, у цій самій транзакції)
    const moves = await guardMoves(client, access(data.networkId)?.network, old, data, docMoves(old, data), forbidden)
    if (moves.length) {
      await applyMoves(client, data.networkId, moves, await nextSeq(client))
      for (const m of moves) moved.add(`${m.productId}|${m.locationId}`)
    }
  }
  if (collection === 'products') {
    // прибрали фото з товару — стерти одразу, якщо його немає в інших; фото знову в товарі — не стирати
    await dropUnused(client, droppedPhotos(old, data))
    await markUsed(client, photoIds(data.photos))
  }
  await after()
}

const MAX_FIELDS = 64
const FIELD_RE = /^[A-Za-z_$][\w$]{0,63}$/
const BAD_FIELDS = new Set(['__proto__', 'constructor', 'prototype'])
/**
 * Запис бази + змінені поля з пристрою (поля, якого немає в даних пристрою, — прибрати). fields неправильні — запис цілком, як раніше.
 * Чернетка документа обліку (stockDocs) — ще й рядки обох: draftLines.
 */
export function mergeFields(old, data, fields, collection = null, paths = null) {
  const merged = changedOnly(old, data, fields, collection, paths)
  return collection === 'stockDocs' ? draftLines(old, data, merged) : merged
}

// paths (мережа) — що саме змінено всередині поля: застарілий пристрій не затирає прав і кас, змінених деінде (src/lib/record-paths.js)
function changedOnly(old, data, fields, collection, paths) {
  if (!Array.isArray(fields) || !fields.length || fields.length > MAX_FIELDS) return data
  if (!fields.every((k) => typeof k === 'string' && FIELD_RE.test(k) && !BAD_FIELDS.has(k))) return data
  if (collection === 'networks' && validPaths(paths, fields)) return applyPaths(old, data, paths)
  const merged = { ...old }
  for (const k of fields) {
    if (Object.hasOwn(data, k)) merged[k] = data[k]
    else delete merged[k]
  }
  return merged
}

const DRAFT_STATUSES = new Set(['draft', 'request-draft'])
const MAX_REMOVED_LINES = 500
const lineKey = (line) => (line && typeof line === 'object' && line.productId != null && line.productId !== '' ? String(line.productId) : null)
const timeOf = (value) => {
  const t = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(t) ? t : null
}
/** removedLines з пристрою → { товар: коли } (лише правильні, найсвіжіші MAX_REMOVED_LINES). */
function removedOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const list = Object.entries(value).filter(([id, at]) => id.length <= 64 && !BAD_FIELDS.has(id) && timeOf(at) !== null)
  return Object.fromEntries(list.sort((a, b) => timeOf(b[1]) - timeOf(a[1])).slice(0, MAX_REMOVED_LINES))
}

/**
 * Чернетку документа обліку правлять двоє одночасно (інвентаризація з двох телефонів): рядки — не «хто останній зберіг», а обох
 * (власник: рядки другої людини зникали). Рядок — за товаром (productId):
 *   є лише в одного — лишається (крім прибраного: removedLines — товар → коли прибрали; рядок, змінений пізніше, — повертається);
 *   є в обох — з пристрою, крім випадку, коли на сервері рядок змінено пізніше (editedAt — src/lib/stock-docs.js stampedLines):
 *   застарілий рядок з телефона, який ще не отримав чужу правку, її не затирає.
 * Рядок без editedAt (старі версії програми) — як раніше: з пристрою; прибраний — прибраний.
 * Лише коли документ і був, і лишається чернеткою: проведення, надсилання — рядки як у того, хто проводить (що бачив, те й провів);
 * проведений документ не змінюється взагалі (server/access.js sealStockDoc).
 */
function draftLines(old, data, merged) {
  if (!old || !merged || typeof merged !== 'object' || merged.type !== old.type) return merged
  if (!DRAFT_STATUSES.has(old.status) || !DRAFT_STATUSES.has(merged.status)) return merged
  if (!Array.isArray(old.lines) || !Array.isArray(merged.lines)) return merged
  const removed = new Map(Object.entries(removedOf(old.removedLines)))
  for (const [id, at] of Object.entries(removedOf(data?.removedLines))) if (!removed.has(id) || timeOf(at) > timeOf(removed.get(id))) removed.set(id, at)
  const alive = (line) => {
    const at = removed.get(lineKey(line))
    if (at === undefined) return true
    const edited = timeOf(line.editedAt)
    return edited !== null && edited > timeOf(at)
  }
  const oldByKey = new Map(old.lines.map((l) => [lineKey(l), l]).filter(([k]) => k))
  const lines = []
  const seen = new Set()
  for (const line of merged.lines) {
    const k = lineKey(line)
    if (k && seen.has(k)) continue
    if (k) seen.add(k)
    const was = k ? oldByKey.get(k) : null
    const serverNewer = was && timeOf(was.editedAt) !== null && (timeOf(line?.editedAt) ?? -Infinity) < timeOf(was.editedAt)
    const pick = serverNewer ? was : line
    if (!k || alive(pick)) lines.push(pick)
  }
  // рядок лише в сервера повертаємо, тільки якщо його поставив новий пристрій (editedAt): старий пристрій, прибравши рядок,
  // не пише removedLines — без мітки рядок вважаємо прибраним, як і раніше
  for (const line of old.lines) {
    const k = lineKey(line)
    if (k && !seen.has(k) && timeOf(line.editedAt) !== null && alive(line)) {
      seen.add(k)
      lines.push(line)
    }
  }
  const list = [...removed].sort((a, b) => timeOf(b[1]) - timeOf(a[1])).slice(0, MAX_REMOVED_LINES)
  const next = { ...merged, lines }
  if (list.length) next.removedLines = Object.fromEntries(list)
  else delete next.removedLines
  return next
}

/**
 * Магазин прибрали з мережі (в архів, видалили, винесли в нову мережу — чи застарілий запис без нього) — не можна, поки в ньому відкрита
 * зміна каси чи чекають відкладені кошики, за які вже взяли гроші (аудит 2026-12-04; пристрій перевіряє те саме — lib/networks storeBusy).
 * Магазин чи склад — і поки до нього або з нього йде переміщення «в дорозі» (власник 2026-12-12: товар зависав назавжди).
 */
async function checkRemovedStores(client, networkId, old, data) {
  const keptAll = new Set([...(data?.stores ?? []), ...(data?.warehouses ?? [])].map((s) => String(s.id)))
  const goneAll = [...(old?.stores ?? []), ...(old?.warehouses ?? [])].map((s) => String(s.id)).filter((sid) => !keptAll.has(sid))
  if (goneAll.length) {
    const { rows: moving } = await client.query(
      "SELECT data->>'number' AS number FROM records WHERE collection = 'stockDocs' AND NOT deleted AND data->>'networkId' = $1 AND data->>'type' = 'transfer' AND data->>'status' = 'sent' AND (data->>'fromId' = ANY($2) OR data->>'toId' = ANY($2)) ORDER BY data->>'number'",
      [String(networkId), goneAll]
    )
    if (moving.length) throw forbidden(transitMessage(moving.map((r) => r.number)))
  }
  const kept = new Set((data?.stores ?? []).map((s) => String(s.id)))
  const gone = (old?.stores ?? []).map((s) => String(s.id)).filter((sid) => !kept.has(sid))
  if (!gone.length) return
  const { rows } = await client.query(
    "SELECT collection, data FROM records WHERE collection IN ('shifts', 'savedCarts') AND NOT deleted AND data->>'networkId' = $1 AND data->>'storeId' = ANY($2)",
    [String(networkId), gone]
  )
  if (rows.some((r) => r.collection === 'shifts' && r.data)) throw forbidden('У магазині відкрита зміна. Спершу закрийте її.')
  const paid = rows.filter((r) => r.collection === 'savedCarts' && r.data?.status === 'waiting' && (r.data.paid || (r.data.payments ?? []).length))
  if (paid.length) throw forbidden('У магазині чекають оплачені відкладені кошики — спершу видайте їх чи поверніть гроші')
}

/** «Спершу прийміть або скасуйте переміщення № ПМ-3» (кілька — через кому). Той самий текст — на пристрої (lib/networks). */
const transitMessage = (numbers) => `Спершу прийміть або скасуйте переміщення № ${numbers.filter(Boolean).join(', ') || '—'}`

/** Мережа запису (для журналу дій); кошики — особисті, у журнал не йдуть. */
const networkIdOf = (collection, id, data) => (collection === 'networks' ? id : collection === 'carts' ? null : (data?.networkId ?? null))

/** Точки, яких стосується запис (документ — його точки, зміна й відкладений кошик — магазин); інше — уся мережа ([]). */
const placesOfRecord = (collection, data) =>
  !data ? [] : collection === 'stockDocs' ? [data.storeId, data.fromId, data.toId].filter(Boolean).map(String) : ['shifts', 'savedCarts'].includes(collection) && data.storeId ? [String(data.storeId)] : []

/** Як server/members.js limitedAt: уся мережа «лише перегляд» — завжди; закриті лише деякі точки — коли дія їх торкається. */
function limitedAt(restricted, networkId, places = []) {
  const r = networkId ? restricted?.[networkId] : null
  if (!r) return null
  if (!r.closed) return r
  return places.some((id) => r.closed.includes(id)) ? r : null
}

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
  const nets = new Set() // мережі, чий запис змінився (учасники, правила) — «живий» канал перераховує області їхніх людей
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
      if (collection === 'networks') nets.add(String(id))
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
    if (touched.size) await announce(client, touched, nets)
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  if (touched.size) notifyListeners([...touched], [...nets])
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
// пінг «живого» каналу; пристрій, що не чув каналу 35 с, перепідключається (src/lib/sync.js EVENTS_SILENT_MS)
const PING_MS = 15 * 1000

/**
 * Сказати «є зміни» пристроям, яким видно хоч одну з областей. Спершу — одразу всім, чиї області вже відомі, без запитів до бази
 * (раніше на кожну зміну кожен пристрій ІНШОЇ мережі по черзі перераховував свої області — продаж доходив із запізненням).
 * nets — мережі, чий запис змінився (учасники, правила): області перераховуємо лише людям цих мереж — у фоні, після розсилки.
 * Чужим «є зміни» не йде: області пристрою — лише з бази (scopesOf), а не з того, що він просить.
 * data — що сказати разом із «є зміни»: { notice: true } — змінились запити працівників / робоче місце (не записи).
 */
function notifyListeners(changed, nets = [], data = {}) {
  const told = new Set()
  for (const l of listeners) {
    if (!changed.some((s) => l.scopes.has(s))) continue
    l.send('changed', data)
    told.add(l)
  }
  if (nets.length) recheckScopes(nets, told).catch((err) => console.error('scopes', err.message))
}

/** Запис мереж змінився: людям цих мереж (і тим, хто з них вибув) — області заново; кого додали — теж «є зміни». */
async function recheckScopes(nets, told) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = ANY($1)", [nets])
  const people = new Set()
  for (const { data } of rows) {
    if (data?.ownerId) people.add(data.ownerId)
    for (const m of data?.memberIds ?? []) people.add(m)
  }
  const affected = [...listeners].filter((l) => people.has(l.userId) || nets.some((id) => l.scopes.has(`net:${id}`)))
  // одна людина на кількох пристроях — області рахуємо один раз
  const byUser = new Map()
  for (const l of affected) if (!byUser.has(l.userId)) byUser.set(l.userId, scopesOf(pool, l.userId).then((r) => r.scopes, () => null))
  for (const l of affected) {
    const scopes = await byUser.get(l.userId)
    if (!scopes || !listeners.has(l)) continue
    l.scopes = new Set(scopes)
    if (!told.has(l) && nets.some((id) => l.scopes.has(`net:${id}`))) l.send('changed', {})
  }
}

/** Повідомити інші копії сервера (LISTEN) — у транзакції запису, перед COMMIT; nets — мережі, чий запис змінився. */
const announce = (client, touched, nets = new Set()) =>
  client.query('SELECT pg_notify($1, $2)', ['ebox_changes', JSON.stringify({ instance: INSTANCE, scopes: [...touched], ...(nets.size ? { nets: [...nets] } : {}) })])

/**
 * Профіль людини змінився (ім’я, фото): номер зміни людині (pull віддасть людей, а не «нічого нового») і «є зміни» всім її мережам
 * та її пристроям — ім’я в чеках, журналі й списках оновлюється в усіх одразу.
 */
export async function peopleChanged(userIds) {
  const ids = [...new Set(userIds.filter(Boolean).map(String))]
  if (!ids.length || !pool) return
  const touched = new Set()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // той самий замок, що й записи: номер зміни людини не обганяє номерів записів, яких пристрій ще не бачив
    await client.query('SELECT pg_advisory_xact_lock(4242)')
    await client.query('UPDATE users SET seq = $2 WHERE id = ANY($1)', [ids, await nextSeq(client)])
    for (const id of ids) {
      touched.add(`user:${id}`)
      for (const n of await networksOf(client, id)) touched.add(`net:${n.id}`)
    }
    await announce(client, touched)
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  notifyListeners([...touched])
}

/** Не запис бази, а «щось змінилось» в областях (запити працівників, робоче місце): пристрої оновлять свої списки. */
export async function announceScopes(scopes) {
  const list = [...new Set(scopes.filter(Boolean).map(String))]
  if (!list.length || !pool) return
  await pool.query('SELECT pg_notify($1, $2)', ['ebox_changes', JSON.stringify({ instance: INSTANCE, scopes: list, notice: true })]).catch(() => {})
  notifyListeners(list, [], { notice: true })
}

/** Комп’ютери з терміналами (програма для Windows), яким видно область: [{ hostId }] — кожен один раз (server/terminals.js). */
export function hostsOf(scope) {
  const out = new Map()
  for (const l of listeners) if (l.hostId && l.scopes.has(scope)) out.set(l.hostId, { hostId: l.hostId, userId: l.userId })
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

// LISTEN уже раз працював: після його обриву сповіщення інших копій сервера могли загубитися
let listenedBefore = false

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
  client.on('end', retry)
  try {
    await client.connect()
    await client.query('LISTEN ebox_changes')
  } catch (err) {
    client.end().catch(() => {})
    retry()
    throw err
  }
  // знову слухаємо після обриву: поки LISTEN не було, сповіщення інших копій сервера губилися — усім пристроям «є зміни»
  // (вони зроблять pull — без змін він порожній і дешевий)
  if (listenedBefore) for (const l of listeners) l.send('changed', {})
  listenedBefore = true
  client.on('notification', (msg) => {
    let payload = null
    try {
      payload = JSON.parse(msg.payload)
    } catch {
      return
    }
    if (payload?.instance === INSTANCE) return // свої вже розіслані
    notifyListeners(Array.isArray(payload?.scopes) ? payload.scopes : [], Array.isArray(payload?.nets) ? payload.nets.map(String) : [], payload?.notice ? { notice: true } : {})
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
  const entry = { userId: user.id, scopes, send, ...(/^[\w-]{16,64}$/.test(hostId) ? { hostId } : {}) }
  listeners.add(entry)
  res.write('retry: 5000\n\n')
  send('hello', {})
  // «ping» — подія (не коментар): пристрій бачить, що канал живий, і перепідключається, якщо пінгів немає 35 с (src/lib/sync.js)
  const ping = setInterval(() => send('ping', {}), PING_MS)
  req.on('close', () => {
    clearInterval(ping)
    listeners.delete(entry)
  })
}
