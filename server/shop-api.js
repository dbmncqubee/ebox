/**
 * API ДЛЯ САЙТУ (рішення власника 2026-11-26): інтернет-магазин бере з EBox товари мережі — групи, ціни, характеристики, варіанти,
 * фото й залишки. Змінили товар у програмі — сайт отримує зміну одразу (потік /api/v1/stream). Документація — сторінка #/api у програмі
 * (src/pages/api-docs-page.jsx). Налаштування — network.api (src/lib/api-core.js), сторінка «Сайт і API».
 *
 * Ключі — ЛИШЕ на всю мережу (на окремий магазин мережі ключа немає); з входом, власник або учасник із правилом мережі «Сайт і API»:
 *   GET  /api/site-keys?networkId=     — список: { keys: [{ id, name, hint, key?, createdAt, lastUsedAt }] }
 *   POST /api/site-keys                — { networkId, name } → { key (повний), item }
 *   POST /api/site-keys/revoke         — { networkId, id }
 * Ключ зберігаємо як sha256 (перевірка) і зашифрованим (AES-256-GCM, KEP_SECRET) — щоб власник міг подивитись його ще раз.
 *
 * Публічне API (заголовок Authorization: Bearer ebx_… або X-Api-Key), лише читання:
 *   GET /api/v1/catalog                — усе одразу: { network, groups, products, cursor }
 *   GET /api/v1/network                — мережа, точки, налаштування
 *   GET /api/v1/groups                 — групи товарів
 *   GET /api/v1/products[?group=]      — картки товарів (група — разом із підгрупами)
 *   GET /api/v1/products/<id>          — одна картка (id картки або варіанту)
 *   GET /api/v1/changes?since=<cursor> — змінене після курсора: { products, removed, cursor } або { resync: true, cursor }
 *   GET /api/v1/stream?since=<cursor>  — те саме «наживо» (Server-Sent Events): подія changes щойно щось змінилось
 *   POST /api/v1/orders                — замовлення з сайту → сторінка «Замовлення» в програмі (lib/orders-core.js)
 *   GET  /api/v1/orders/<id>           — стан замовлення; зміни стану — і в /changes та /stream (orders)
 * Покупці сайту — у «Покупцях» EBox (у сайту своєї бази немає; рішення власника 2026-11-26). Номер перевіряє САЙТ (код на телефон),
 * далі діє від імені цього номера; телефон — лише в тілі запиту, не в адресі:
 *   POST /api/v1/customer              — { phone } → { customer | null }: ім’я, пошта, бонуси, улюблені
 *   POST /api/v1/customer/save         — { phone, firstName?, lastName?, email? } → { customer } (немає — створюємо)
 *   POST /api/v1/customer/history      — { phone } → { orders, purchases } (замовлення з сайту й чеки в магазинах)
 *   POST /api/v1/customer/favorites    — { phone, add?: [id картки], remove?: [...] } → { favorites }
 *   POST /api/v1/customer/addresses    — { phone, add?, update?, remove?, default? } → { addresses, defaultAddressId } (адреси доставки)
 *   GET  /api/v1/novaposhta/cities?q=, /novaposhta/warehouses?city=&q=&type= — міста й відділення Нової пошти (server/novaposhta.js)
 * Бонуси в замовленні: bonusSpend у POST /orders — резерв бонусів покупця; списуються чеком на касі, скасували — не списуються.
 * Відкриті замовлення резервують товар: залишок для сайту — мінус резерв.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'

import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { officialRates } from './fx.js'
import { onScopesChanged, writeServer } from './sync.js'
import * as novaposhta from './novaposhta.js'
import { apiFingerprint, apiOf, apiPlaceIds, apiPlacesOf, makeCursor, minStockOf, MAX_API_KEYS, parseCursor, stockStatus } from '../src/lib/api-core.js'
import { BASE_CURRENCY, resolveRate, toUah } from '../src/lib/currencies.js'
import { groupsOf } from '../src/lib/discounts-core.js'
import { addressText, bonusReservedOf, MAX_ADDRESSES, normalizeAddress, ORDER_STATUSES, orderPhone, orderTotal, pickOrderStore, reservedOf } from '../src/lib/orders-core.js'
import { bonusProgramOf } from '../src/lib/bonus-core.js'
import { roundingOf, roundPrice } from '../src/lib/rounding-core.js'
import { normalizeRules } from '../src/lib/rules.js'
import { UNITS } from '../src/lib/units.js'

const gzipAsync = promisify(gzip)
const PREFIX = 'ebx_'
const sha = (value) => createHash('sha256').update(value).digest('hex')
const SECRET = process.env.KEP_SECRET || ''
const ENC_KEY = SECRET ? createHash('sha256').update(`ebox-site-api:${SECRET}`).digest() : null

// таблиця api_keys — у server/db.js (SCHEMA). Стара shop_keys (видалене API 2026-11-21) не використовується: її ключі не оживають.

function seal(id, value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', ENC_KEY, iv)
  cipher.setAAD(Buffer.from(id))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
function unseal(id, text) {
  if (!ENC_KEY || !text) return null
  try {
    const raw = Buffer.from(text, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', ENC_KEY, raw.subarray(0, 12))
    decipher.setAAD(Buffer.from(id))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/* ---------- ключі (з входом) ---------- */

async function requireApiRight(user, networkId) {
  const network = await loadNetwork(networkId)
  const owner = network.ownerId === user.id
  if (!owner && !(network.memberIds ?? []).includes(user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі', { code: 'FORBIDDEN' })
  if (!owner && !normalizeRules(network.memberPermissions?.[user.id], network).network.api) {
    throw new ApiError(403, 'Потрібне правило «Сайт і API»', { code: 'FORBIDDEN' })
  }
  return network
}

const keyOut = (r) => ({
  id: r.id,
  name: r.name,
  hint: r.hint,
  key: unseal(r.id, r.key_enc),
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
})

export async function listKeys({ user }, url) {
  const networkId = String(url.searchParams.get('networkId') ?? '')
  await requireApiRight(user, networkId)
  const { rows } = await pool.query('SELECT * FROM api_keys WHERE network_id = $1 AND revoked_at IS NULL ORDER BY created_at', [networkId])
  return { keys: rows.map(keyOut) }
}

export async function createKey({ user }, body) {
  const networkId = String(body?.networkId ?? '')
  await requireApiRight(user, networkId)
  const name = String(body?.name ?? '').trim().slice(0, 60)
  if (!name) throw new ApiError(400, 'Вкажіть назву ключа, наприклад: «Сайт»', { field: 'name' })
  const count = Number((await pool.query('SELECT count(*) AS c FROM api_keys WHERE network_id = $1 AND revoked_at IS NULL', [networkId])).rows[0].c)
  if (count >= MAX_API_KEYS) throw new ApiError(400, `Не більше ${MAX_API_KEYS} ключів — видаліть зайві`)
  const key = PREFIX + randomBytes(24).toString('base64url')
  const id = 'k' + randomBytes(8).toString('hex')
  const hint = `${PREFIX}••••${key.slice(-4)}`
  const { rows } = await pool.query(
    'INSERT INTO api_keys (id, network_id, name, key_hash, key_enc, hint, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
    [id, networkId, name, sha(key), ENC_KEY ? seal(id, key) : null, hint, user.id]
  )
  return { key, item: { ...keyOut(rows[0]), key } }
}

export async function revokeKey({ user }, body) {
  const networkId = String(body?.networkId ?? '')
  await requireApiRight(user, networkId)
  const id = String(body?.id ?? '')
  await pool.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND network_id = $2 AND revoked_at IS NULL', [id, networkId])
  // відкритий потік цього ключа — закрити одразу
  for (const s of streams) if (s.keyId === id) s.close()
  return { ok: true }
}

/* ---------- публічне API (за ключем) ---------- */

// ліміт: 120 запитів за хвилину на ключ (сайт тримає свою копію й слухає потік — з великим запасом)
const LIMIT = 120
const buckets = new Map()
function rateLimit(keyId) {
  const now = Date.now()
  const b = buckets.get(keyId) ?? { at: now, n: 0 }
  if (now - b.at > 60_000) {
    b.at = now
    b.n = 0
  }
  b.n++
  buckets.set(keyId, b)
  if (b.n > LIMIT) throw new ApiError(429, `Забагато запитів: не більше ${LIMIT} за хвилину. Тримайте копію каталогу й слухайте /api/v1/stream`, { code: 'RATE_LIMIT' })
}

const lastTouch = new Map()
async function authenticateKey(req) {
  const raw = String(req.headers['x-api-key'] ?? req.headers.authorization ?? '')
    .replace(/^Bearer\s+/i, '')
    .trim()
  if (!raw.startsWith(PREFIX)) throw new ApiError(401, 'Потрібен ключ API: заголовок Authorization: Bearer ebx_…', { code: 'UNAUTHORIZED' })
  const { rows } = await pool.query('SELECT * FROM api_keys WHERE key_hash = $1', [sha(raw)])
  const key = rows[0]
  if (!key || key.revoked_at) throw new ApiError(401, 'Ключ недійсний або видалений', { code: 'UNAUTHORIZED' })
  rateLimit(key.id)
  let network = await loadNetwork(key.network_id).catch(() => null)
  if (!network) throw new ApiError(401, 'Мережу ключа видалено', { code: 'UNAUTHORIZED' })
  // позначка «Нову пошту підключено» — за справжнім ключем (його могли підключити раніше, ніж з’явилась позначка)
  network = await novaposhta.syncFlag(network).catch(() => network)
  if (!apiOf(network).enabled) throw new ApiError(403, 'API вимкнено в EBox: «Сайт і API» → «API працює»', { code: 'API_DISABLED' })
  // «востаннє» — не частіше разу на хвилину
  if (Date.now() - (lastTouch.get(key.id) ?? 0) > 60_000) {
    lastTouch.set(key.id, Date.now())
    pool.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [key.id]).catch(() => {})
  }
  return { key, network }
}

/* ---------- картки товарів ---------- */

const ORIGIN_RE = /^[\w.-]+(:\d+)?$/
function originOf(req) {
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim()
  const proto = String(req.headers['x-forwarded-proto'] ?? (req.socket?.encrypted ? 'https' : 'http')).split(',')[0].trim()
  return ORIGIN_RE.test(host) ? `${proto === 'https' ? 'https' : 'http'}://${host}` : ''
}

/** Групи мережі: [{ id, name, parentId, path }] у порядку дерева. */
function groupsOut(network) {
  const list = groupsOf(network)
  const byId = new Map(list.map((g) => [g.id, g]))
  const pathOf = (id) => {
    const names = []
    for (let g = byId.get(id); g; g = byId.get(g.parentId)) names.unshift(g.name)
    return names.join(' / ')
  }
  return list.map((g) => ({ id: g.id, name: g.name, parentId: g.parentId, path: pathOf(g.id) })).sort((a, b) => a.path.localeCompare(b.path, 'uk'))
}

/** Курси потрібні, лише коли в мережі є валюта з офіційним курсом. */
const needsRates = (network) => (network.currencies ?? []).some((c) => c?.rateMode !== 'manual')

async function contextOf(req, network) {
  const api = apiOf(network)
  const groups = groupsOut(network)
  return {
    network,
    api,
    places: apiPlaceIds(network, api),
    groups,
    groupById: new Map(groups.map((g) => [g.id, g])),
    rates: needsRates(network) ? await officialRates().catch(() => ({ fiat: {}, crypto: {} })) : { fiat: {}, crypto: {} },
    rounding: roundingOf(network),
    origin: originOf(req),
    reserved: await reservedMap(network.id),
  }
}

/** Резерв відкритих замовлень мережі: Map(«товар|магазин» → кількість). */
async function reservedMap(networkId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'orders' AND scopes && $1 AND NOT deleted AND data->>'status' IN ('new', 'accepted')", [[`net:${networkId}`]])
  return reservedOf(rows.map((r) => r.data))
}

const round3 = (v) => Math.round(Number(v) * 1000) / 1000
const filled = (v) => v != null && String(v).trim() !== ''

/** Ціна для сайту — у гривнях (валютну переводимо за курсом мережі й її заокругленням); original — як у картці товару. */
function priceOf(ctx, p) {
  if (!filled(p.salePrice) || !Number.isFinite(Number(p.salePrice))) return null
  const amount = Number(p.salePrice)
  const currency = p.saleCurrency || BASE_CURRENCY
  if (currency === BASE_CURRENCY) return { amount, currency: BASE_CURRENCY }
  const uah = toUah(amount, resolveRate(ctx.network.currencies ?? [], currency, ctx.rates))
  return { amount: uah == null ? null : roundPrice(uah, ctx.rounding), currency: BASE_CURRENCY, original: { amount, currency } }
}

/** Фото: головне першим; адреси незмінні (фото з іншим вмістом — інша адреса). */
function photosOf(ctx, p) {
  const refs = (Array.isArray(p.photos) ? p.photos : []).filter((ref) => typeof ref === 'string' && /^ph:[0-9a-f]{64}$/.test(ref))
  const main = Math.min(Math.max(0, Number(p.mainPhoto) || 0), Math.max(0, refs.length - 1))
  const ordered = refs.length ? [refs[main], ...refs.filter((_, i) => i !== main)] : []
  return ordered.map((ref) => `${ctx.origin}/api/photos/${ref.slice(3)}`)
}

/** Залишок для сайту: стан (завжди), кількість (лише «Точна кількість»), по точках. */
function stockOf(ctx, products, stock) {
  const exact = ctx.api.stock === 'exact'
  // «закінчується» — лише за «Мінімальним залишком» товару (у варіантів — сума мінімальних), як у програмі; не задано — «є» чи «немає»
  let total = 0
  let totalMin = 0
  const places = ctx.places.map((placeId) => {
    // вільний залишок: мінус резерв відкритих замовлень цього магазину
    const qty = round3(products.reduce((sum, p) => sum + Math.max(0, (stock.get(`${p.id}|${placeId}`) ?? 0) - (ctx.reserved?.get(`${p.id}|${placeId}`) ?? 0)), 0))
    const min = products.reduce((sum, p) => sum + minStockOf(p, placeId), 0)
    total += qty
    totalMin += min
    return { id: placeId, status: stockStatus(qty, min), ...(exact ? { quantity: qty } : {}) }
  })
  total = round3(total)
  return { status: stockStatus(total, totalMin), ...(exact ? { quantity: total } : {}), places }
}

const unitOf = (p) => ({ code: UNITS[p.unit] ? p.unit : 'pcs', name: (UNITS[p.unit] ?? UNITS.pcs).short })
// характеристики за абеткою, як у програмі (lib/products sortSpecs): без розділу першими, далі розділи, у них назви;
// group — розділ («Розміри») або null
const specCollator = new Intl.Collator('uk', { numeric: true, sensitivity: 'base' })
const specsOf = (p) =>
  (Array.isArray(p.specs) ? p.specs.filter((s) => s?.name && s?.value) : [])
    .map((s) => ({ group: s.group ? String(s.group) : null, name: String(s.name), value: String(s.value) }))
    .sort((a, b) => (a.group ? 1 : 0) - (b.group ? 1 : 0) || specCollator.compare(a.group ?? '', b.group ?? '') || specCollator.compare(a.name, b.name))
const groupOf = (ctx, p) => {
  const g = p.groupId ? ctx.groupById.get(p.groupId) : null
  return g ? { id: g.id, name: g.name, path: g.path } : null
}

/** Картки з записів товарів: звичайний товар — одна картка, варіанти одного товару — одна картка з variants. */
function buildCards(ctx, products, stock) {
  const groups = new Map()
  const cards = []
  for (const p of products) {
    const gid = p.variant?.groupId
    if (!gid) {
      cards.push({ key: p.id, items: [p] })
      continue
    }
    if (!groups.has(gid)) {
      const entry = { key: gid, items: [] }
      groups.set(gid, entry)
      cards.push(entry)
    }
    groups.get(gid).items.push(p)
  }
  return cards.map((c) => (c.items.length === 1 && !c.items[0].variant?.groupId ? simpleCard(ctx, c.items[0], stock) : variantsCard(ctx, c.key, c.items, stock))).filter(Boolean)
}

function simpleCard(ctx, p, stock) {
  const s = stockOf(ctx, [p], stock)
  if (ctx.api.onlyInStock && s.status === 'out_of_stock') return null
  return {
    id: p.id,
    type: 'simple',
    name: p.name,
    sku: p.sku || null,
    barcode: p.code || null,
    unit: unitOf(p),
    group: groupOf(ctx, p),
    price: priceOf(ctx, p),
    stock: s,
    specs: specsOf(p),
    photos: photosOf(ctx, p),
  }
}

/** Порядок варіантів — як значення характеристик у товарі (S, M, L — не за абеткою). */
function variantOrder(attributes) {
  return (p) => (attributes ?? []).map((a) => {
    const value = (p.variant?.options ?? []).find((o) => o.name === a.name)?.value
    const i = a.values.indexOf(value)
    return i < 0 ? 999 : i
  })
}

function variantsCard(ctx, groupId, items, stock) {
  // спільне — з варіанту без своїх фото й ціни (він показує те, що задано для всього товару)
  const first = items.find((p) => !p.variant?.own?.photos && !p.variant?.own?.sale) ?? items[0]
  const attributes = (first.variant?.attributes ?? []).map((a) => ({ name: a.name, values: [...a.values] }))
  const order = variantOrder(attributes)
  const sorted = [...items].sort((a, b) => {
    const x = order(a)
    const y = order(b)
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]
    return String(a.name).localeCompare(String(b.name), 'uk')
  })
  const variants = sorted
    .map((p) => {
      const s = stockOf(ctx, [p], stock)
      if (ctx.api.onlyInStock && s.status === 'out_of_stock') return null
      return {
        id: p.id,
        name: p.name,
        sku: p.sku || null,
        barcode: p.code || null,
        options: (p.variant?.options ?? []).map((o) => ({ name: o.name, value: o.value })),
        price: priceOf(ctx, p),
        stock: s,
        photos: photosOf(ctx, p),
      }
    })
    .filter(Boolean)
  if (!variants.length) return null
  const amounts = variants.map((v) => v.price?.amount).filter((a) => a != null)
  return {
    id: groupId,
    type: 'variants',
    name: first.variant?.base || first.name,
    unit: unitOf(first),
    group: groupOf(ctx, first),
    price: amounts.length ? { from: Math.min(...amounts), to: Math.max(...amounts), currency: BASE_CURRENCY } : null,
    stock: stockOf(ctx, sorted.filter((p) => variants.some((v) => v.id === p.id)), stock),
    specs: specsOf(first),
    photos: photosOf(ctx, first),
    options: attributes,
    variants,
  }
}

/* ---------- запити до бази ---------- */

async function stockMap(networkId, productIds) {
  const params = [networkId]
  let sql = 'SELECT product_id, location_id, qty::float8 AS qty FROM stock WHERE network_id = $1'
  if (productIds) {
    params.push(productIds)
    sql += ' AND product_id = ANY($2)'
  }
  const { rows } = await pool.query(sql, params)
  return new Map(rows.map((r) => [`${r.product_id}|${r.location_id}`, Number(r.qty)]))
}

async function maxSeq(networkId) {
  const { rows } = await pool.query(
    `SELECT GREATEST(
       COALESCE((SELECT max(seq) FROM records WHERE scopes && $1), 0),
       COALESCE((SELECT max(seq) FROM stock WHERE network_id = $2), 0)) AS s`,
    [[`net:${networkId}`], networkId]
  )
  return Number(rows[0].s)
}

/** Товари мережі за порядком назви. */
async function allProducts(networkId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'products' AND scopes && $1 AND NOT deleted", [[`net:${networkId}`]])
  return rows.map((r) => r.data).sort((a, b) => String(a.name).localeCompare(String(b.name), 'uk'))
}

/** Товари карток: id звичайних товарів і груп варіантів. */
async function productsOfCards(networkId, cardIds) {
  if (!cardIds.length) return []
  const { rows } = await pool.query(
    "SELECT data FROM records WHERE collection = 'products' AND scopes && $1 AND NOT deleted AND (id = ANY($2) OR data->'variant'->>'groupId' = ANY($2))",
    [[`net:${networkId}`], cardIds]
  )
  return rows.map((r) => r.data).sort((a, b) => String(a.name).localeCompare(String(b.name), 'uk'))
}

function networkOut(ctx) {
  const n = ctx.network
  const counted = new Set(ctx.places)
  return {
    id: n.id,
    name: n.name,
    currency: BASE_CURRENCY,
    places: apiPlacesOf(n)
      .filter((p) => counted.has(p.id))
      .map((p) => ({ id: p.id, type: p.kind, name: p.name, address: p.address || null })),
    settings: { stock: ctx.api.stock, onlyInStock: ctx.api.onlyInStock, novaposhta: ctx.api.novaposhta },
  }
}

async function cursorOf(network) {
  return makeCursor(await maxSeq(network.id), apiFingerprint(network))
}

async function catalog(req, network) {
  const cursor = await cursorOf(network)
  const ctx = await contextOf(req, network)
  const products = buildCards(ctx, await allProducts(network.id), await stockMap(network.id))
  return { network: networkOut(ctx), groups: ctx.groups, products, cursor }
}

/** Група й усі її підгрупи. */
function withChildren(groups, id) {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const g of groups) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) (out.add(g.id), (grew = true))
  }
  return out
}

async function products(req, network, url) {
  const ctx = await contextOf(req, network)
  const group = url.searchParams.get('group')
  if (group && !ctx.groupById.has(group)) throw new ApiError(404, 'Такої групи немає', { code: 'NOT_FOUND' })
  let list = await allProducts(network.id)
  if (group) {
    const ids = withChildren(ctx.groups, group)
    list = list.filter((p) => ids.has(p.groupId))
  }
  return { products: buildCards(ctx, list, await stockMap(network.id, group ? list.map((p) => p.id) : undefined)) }
}

async function oneProduct(req, network, id) {
  // id картки або варіанту
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'products' AND id = $1 AND scopes && $2 AND NOT deleted", [id, [`net:${network.id}`]])
  const cardId = rows[0]?.data?.variant?.groupId || rows[0]?.data?.id || id
  const ctx = await contextOf(req, network)
  const list = await productsOfCards(network.id, [cardId])
  const card = buildCards(ctx, list, await stockMap(network.id, list.map((p) => p.id))).find((c) => c.id === cardId)
  if (!card) throw new ApiError(404, 'Товару немає (або його не показуємо: «лише в наявності»)', { code: 'NOT_FOUND' })
  return { product: card }
}

/** Змінене після курсора. Змінились налаштування, точки, групи чи валюти — { resync: true }: сайту взяти /catalog заново. */
async function changes(req, network, since, key = null) {
  const cursor = await cursorOf(network)
  const from = parseCursor(since)
  if (!from || from.fingerprint !== apiFingerprint(network)) return { resync: true, cursor }
  const to = parseCursor(cursor).seq
  if (from.seq >= to) return { products: [], removed: [], orders: [], cursor }
  const changed = (
    await pool.query("SELECT id, data FROM records WHERE collection = 'products' AND scopes && $1 AND seq > $2 AND seq <= $3", [[`net:${network.id}`], from.seq, to])
  ).rows
  // замовлення: змінився стан — сайту, що його надіслав, — новий стан; змінився резерв — товари з новим вільним залишком
  const orderRows = (
    await pool.query("SELECT data FROM records WHERE collection = 'orders' AND scopes && $1 AND seq > $2 AND seq <= $3 AND NOT deleted", [[`net:${network.id}`], from.seq, to])
  ).rows.map((r) => r.data)
  const orders = key ? orderRows.filter((o) => o.keyId === key.id).map((o) => orderOut(network, o)) : []
  const known = new Set(changed.map((r) => r.id))
  const stockIds = [
    ...new Set([
      ...(await pool.query('SELECT DISTINCT product_id FROM stock WHERE network_id = $1 AND seq > $2 AND seq <= $3', [network.id, from.seq, to])).rows.map((r) => r.product_id),
      ...orderRows.flatMap((o) => (o.lines ?? []).map((l) => l.productId)),
    ]),
  ].filter((id) => id && !known.has(id))
  const extra = stockIds.length ? (await pool.query("SELECT id, data FROM records WHERE collection = 'products' AND id = ANY($1)", [stockIds])).rows : []
  // картки, яких торкнулись: сам товар і його група варіантів (варіант міг стати звичайним товаром чи навпаки)
  const touched = new Set()
  for (const r of [...changed, ...extra]) {
    touched.add(r.id)
    if (r.data?.variant?.groupId) touched.add(r.data.variant.groupId)
  }
  if (!touched.size) return { products: [], removed: [], orders, cursor }
  const ctx = await contextOf(req, network)
  const list = await productsOfCards(network.id, [...touched])
  const cards = buildCards(ctx, list, await stockMap(network.id, list.map((p) => p.id))).filter((c) => touched.has(c.id))
  const present = new Set(cards.map((c) => c.id))
  // id варіантів — не картки: їх у removed не кладемо
  const variantIds = new Set(list.filter((p) => p.variant?.groupId).map((p) => p.id))
  const removed = [...touched].filter((id) => !present.has(id) && !variantIds.has(id))
  return { products: cards, removed, orders, cursor }
}

/* ---------- замовлення з сайту ---------- */

const clean = (value, max) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

/** Замовлення для сайту. */
function orderOut(network, o) {
  const store = (network.stores ?? []).find((s) => s.id === o.storeId)
  return {
    id: o.id,
    number: o.number,
    externalId: o.externalId ?? null,
    status: o.status,
    statusText: ORDER_STATUSES[o.status] ?? o.status,
    total: o.total,
    bonusSpend: o.bonusSpend ?? 0,
    toPay: Math.round(((o.total ?? 0) - (o.bonusSpend ?? 0)) * 100) / 100,
    lines: (o.lines ?? []).map((l) => ({ id: l.productId, name: l.name, qty: l.qty, price: l.price })),
    store: store ? { id: store.id, name: store.name, address: store.address || null } : null,
    receipt: o.receipt ? { number: o.receipt.number, total: o.receipt.total, at: o.receipt.at } : null,
    // ТТН Нової пошти (server/novaposhta.js): номер для відстеження
    ttn: o.ttn?.number && !o.ttn.deleted ? { number: o.ttn.number, estimate: o.ttn.estimate ?? null } : null,
    cancelReason: o.status === 'cancelled' ? o.cancelReason || null : null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  }
}

const MAX_BODY = 64 * 1024
async function readJson(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new ApiError(413, 'Завеликий запит', { code: 'BAD_REQUEST' })
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    throw new ApiError(400, 'Тіло запиту — не JSON', { code: 'BAD_REQUEST' })
  }
}

/**
 * POST /api/v1/orders { customer: { name, phone }, lines: [{ id, qty }], comment?, delivery?, payment?, externalId? }
 * id — товар або ВАРІАНТ (не картка з варіантами). Ціни — з EBox на цю мить. Той самий externalId — те саме замовлення (повтор запиту).
 */
async function createOrder(req, network, key, body) {
  const api = apiOf(network)
  if (!api.orders) throw new ApiError(403, 'Замовлення з сайту вимкнено в EBox: «Сайт і API» → «Приймати замовлення з сайту»', { code: 'ORDERS_DISABLED' })
  if (!(network.stores ?? []).length) throw new ApiError(409, 'У мережі немає магазину, що виконає замовлення', { code: 'NO_STORE' })
  const name = clean(body?.customer?.name, 80)
  const phone = orderPhone(body?.customer?.phone)
  if (!name) throw new ApiError(400, 'Вкажіть ім’я покупця (customer.name)', { code: 'BAD_REQUEST', field: 'customer.name' })
  if (!phone) throw new ApiError(400, 'Вкажіть український номер телефону (customer.phone)', { code: 'BAD_REQUEST', field: 'customer.phone' })
  const externalId = body?.externalId == null ? null : clean(body.externalId, 80) || null
  const wanted = new Map()
  for (const l of Array.isArray(body?.lines) ? body.lines.slice(0, 200) : []) {
    const id = String(l?.id ?? '')
    const qty = round3(l?.qty)
    if (!/^[\w:#.-]{1,200}$/.test(id) || !(qty > 0) || qty > 100000) throw new ApiError(400, 'Позиція: { id, qty } — id товару чи варіанту і кількість більше нуля', { code: 'BAD_REQUEST', field: 'lines' })
    wanted.set(id, round3((wanted.get(id) ?? 0) + qty))
  }
  if (!wanted.size) throw new ApiError(400, 'Немає товарів у замовленні (lines: [{ id, qty }])', { code: 'BAD_REQUEST', field: 'lines' })

  const ctx = await contextOf(req, network)
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'products' AND scopes && $1 AND NOT deleted AND id = ANY($2)", [[`net:${network.id}`], [...wanted.keys()]])
  const byId = new Map(rows.map((r) => [r.data.id, r.data]))
  const lines = []
  for (const [id, qty] of wanted) {
    const p = byId.get(id)
    if (!p) {
      const group = (await pool.query("SELECT 1 FROM records WHERE collection = 'products' AND scopes && $1 AND NOT deleted AND data->'variant'->>'groupId' = $2 LIMIT 1", [[`net:${network.id}`], id])).rows[0]
      throw new ApiError(400, group ? `«${id}» — товар з варіантами: вкажіть id варіанту (variants[].id)` : `Товару «${id}» немає`, { code: group ? 'VARIANT_REQUIRED' : 'NOT_FOUND', field: 'lines' })
    }
    const price = priceOf(ctx, p)?.amount
    if (price == null) throw new ApiError(409, `У товару «${p.name}» немає ціни — його не продати через сайт`, { code: 'NO_PRICE', field: 'lines' })
    lines.push({ productId: id, name: p.name, sku: p.sku || null, barcode: p.code || null, unit: UNITS[p.unit] ? p.unit : 'pcs', qty, price })
  }
  // бонуси: лише покупцю з «Покупців» (номер перевірив сайт), не більше вільного залишку (мінус резерв інших відкритих замовлень) і суми
  const customer = await customerByPhone(network.id, phone)
  const total = orderTotal(lines)
  const askSpend = Math.round((Number(body?.bonusSpend) || 0) * 100) / 100
  if (askSpend < 0) throw new ApiError(400, 'bonusSpend — не менше нуля', { code: 'BAD_REQUEST', field: 'bonusSpend' })
  if (askSpend > 0) {
    if (!bonusProgramOf(network).enabled) throw new ApiError(409, 'Бонусна програма вимкнена', { code: 'BONUS_OFF', field: 'bonusSpend' })
    if (!customer) throw new ApiError(409, 'Покупця з таким номером немає — бонусів немає', { code: 'BONUS_NOT_ENOUGH', field: 'bonusSpend' })
    const free = await freeBonus(network.id, customer)
    if (askSpend > free) throw new ApiError(409, `Можна списати не більше ${free} бонусів`, { code: 'BONUS_NOT_ENOUGH', field: 'bonusSpend', available: free })
    if (askSpend > total) throw new ApiError(409, 'Бонусів більше, ніж сума замовлення', { code: 'BONUS_NOT_ENOUGH', field: 'bonusSpend' })
  }
  // адреса з профілю покупця
  let address = null
  if (body?.addressId != null) {
    address = (customer?.addresses ?? []).find((a) => a.id === body.addressId) ?? null
    if (!address) throw new ApiError(404, 'Такої адреси в покупця немає (addressId)', { code: 'NOT_FOUND', field: 'addressId' })
  }
  const stock = await stockMap(network.id, [...wanted.keys()])
  const free = (productId, storeId) => (stock.get(`${productId}|${storeId}`) ?? 0) - (ctx.reserved.get(`${productId}|${storeId}`) ?? 0)
  const storeId = pickOrderStore(network, lines, free, api.orderStore)
  const now = new Date().toISOString()
  const order = {
    id: 'o' + randomBytes(10).toString('hex'),
    networkId: network.id,
    number: 0,
    source: 'site',
    keyId: key.id,
    keyName: key.name,
    externalId,
    status: 'new',
    customer: { name, phone, ...(customer ? { id: customer.id } : {}) },
    ...(askSpend > 0 ? { bonusSpend: askSpend } : {}),
    comment: clean(body?.comment, 1000),
    // збережена адреса покупця (addressId) або текст / об’єкт delivery
    ...(address ? { address } : {}),
    delivery: address ? addressText(address) : clean(body?.delivery && typeof body.delivery === 'object' ? Object.values(body.delivery).filter(Boolean).join(', ') : body?.delivery, 300),
    payment: ['cod', 'card', 'prepaid'].includes(body?.payment) ? body.payment : null,
    lines,
    total,
    storeId,
    history: [{ at: now, status: 'new', by: `Сайт «${key.name}»` }],
    createdAt: now,
    updatedAt: now,
  }
  let existing = null
  // номер по черзі й повтор за externalId — під тим самим замком, що й запис
  await writeServer([], null, {
    within: async (client) => {
      if (externalId) {
        const dup = await client.query(
          "SELECT data FROM records WHERE collection = 'orders' AND scopes && $1 AND NOT deleted AND data->>'keyId' = $2 AND data->>'externalId' = $3 LIMIT 1",
          [[`net:${network.id}`], key.id, externalId]
        )
        if (dup.rows[0]) {
          existing = dup.rows[0].data
          return {}
        }
      }
      const last = await client.query("SELECT max((data->>'number')::int) AS n FROM records WHERE collection = 'orders' AND scopes && $1", [[`net:${network.id}`]])
      order.number = (Number(last.rows[0]?.n) || 0) + 1
      return { entries: [{ collection: 'orders', id: order.id, data: order }] }
    },
  })
  if (existing) return { order: orderOut(network, existing), repeated: true }
  const shortage = lines.filter((l) => free(l.productId, storeId) < l.qty).map((l) => ({ id: l.productId, available: Math.max(0, round3(free(l.productId, storeId))) }))
  return { order: orderOut(network, order), shortage }
}

/* ---------- покупці сайту (у «Покупцях» EBox) ---------- */

async function customerByPhone(networkId, phone) {
  const { rows } = await pool.query(
    "SELECT data FROM records WHERE collection = 'customers' AND scopes && $1 AND NOT deleted AND data->>'phone' = $2 LIMIT 1",
    [[`net:${networkId}`], phone]
  )
  return rows[0]?.data ?? null
}

/** Вільні бонуси: залишок мінус ті, що тримають відкриті замовлення з сайту. */
async function freeBonus(networkId, customer) {
  const { rows } = await pool.query(
    "SELECT data FROM records WHERE collection = 'orders' AND scopes && $1 AND NOT deleted AND data->>'status' IN ('new', 'accepted') AND data->'customer'->>'phone' = $2",
    [[`net:${networkId}`], customer.phone]
  )
  return Math.max(0, Math.round(((Number(customer.bonus) || 0) - bonusReservedOf(rows.map((r) => r.data))) * 100) / 100)
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

async function customerOut(network, c) {
  if (!c) return null
  const program = bonusProgramOf(network)
  return {
    id: c.id,
    phone: c.phone,
    firstName: c.firstName || '',
    lastName: c.lastName || '',
    email: c.email || null,
    // бонуси — лише коли програма ввімкнена; available — мінус резерв відкритих замовлень
    bonus: program.enabled ? { balance: Number(c.bonus) || 0, available: await freeBonus(network.id, c) } : null,
    favorites: Array.isArray(c.favorites) ? c.favorites : [],
    addresses: (Array.isArray(c.addresses) ? c.addresses : []).map((a) => ({ ...a, text: addressText(a) })),
    defaultAddressId: c.defaultAddressId ?? null,
    createdAt: c.createdAt ?? null,
  }
}

/**
 * Адреси доставки: add — нова адреса (→ id), update — { id, …поля } (замінює адресу цілком), remove — [id], default — id адреси за
 * замовчуванням. Перша адреса стає основною сама.
 */
async function customerAddresses(network, body) {
  const phone = phoneOf(body)
  const current = await customerByPhone(network.id, phone)
  if (!current) throw new ApiError(404, 'Покупця з таким номером немає — спершу POST /customer/save', { code: 'NOT_FOUND' })
  let list = Array.isArray(current.addresses) ? [...current.addresses] : []
  let def = current.defaultAddressId ?? null
  const fail = (error) => {
    throw new ApiError(400, error, { code: 'BAD_REQUEST', field: 'address' })
  }
  if (body?.add) {
    if (list.length >= MAX_ADDRESSES) throw new ApiError(409, `Не більше ${MAX_ADDRESSES} адрес`, { code: 'TOO_MANY' })
    const { address, error } = normalizeAddress(body.add, 'a' + randomBytes(6).toString('hex'))
    if (error) fail(error)
    list.push(address)
  }
  if (body?.update) {
    const i = list.findIndex((a) => a.id === body.update.id)
    if (i < 0) throw new ApiError(404, 'Такої адреси немає', { code: 'NOT_FOUND' })
    const { address, error } = normalizeAddress(body.update, list[i].id)
    if (error) fail(error)
    list[i] = address
  }
  if (Array.isArray(body?.remove)) list = list.filter((a) => !body.remove.includes(a.id))
  if (body?.default !== undefined) {
    if (body.default !== null && !list.some((a) => a.id === body.default)) throw new ApiError(404, 'Такої адреси немає', { code: 'NOT_FOUND' })
    def = body.default
  }
  if (!list.some((a) => a.id === def)) def = list[0]?.id ?? null
  const next = { ...current, addresses: list, defaultAddressId: def }
  if (!list.length) {
    delete next.addresses
    delete next.defaultAddressId
  }
  await saveCustomer(next)
  return { addresses: list.map((a) => ({ ...a, text: addressText(a) })), defaultAddressId: def }
}

function phoneOf(body) {
  const phone = orderPhone(body?.phone)
  if (!phone) throw new ApiError(400, 'Вкажіть український номер телефону (phone)', { code: 'BAD_REQUEST', field: 'phone' })
  return phone
}

/** Записати покупця (сервер; бонуси не чіпаємо — їх рахують чеки). */
async function saveCustomer(next) {
  await writeServer([{ collection: 'customers', id: next.id, data: next }], null)
  return next
}

async function customerSave(network, body) {
  const phone = phoneOf(body)
  const current = await customerByPhone(network.id, phone)
  const patch = {}
  for (const f of ['firstName', 'lastName']) if (body?.[f] !== undefined) patch[f] = clean(body[f], 60)
  if (body?.email !== undefined) {
    const email = clean(body.email, 254).toLowerCase()
    if (email && !EMAIL_RE.test(email)) throw new ApiError(400, 'Неправильна адреса пошти', { code: 'BAD_REQUEST', field: 'email' })
    patch.email = email || undefined
  }
  if (!current && !patch.firstName) throw new ApiError(400, 'Новому покупцю потрібне ім’я (firstName)', { code: 'BAD_REQUEST', field: 'firstName' })
  if (current && patch.firstName === '') throw new ApiError(400, 'Ім’я не може бути порожнім', { code: 'BAD_REQUEST', field: 'firstName' })
  const next = current
    ? { ...current, ...patch }
    : { id: randomUUID(), networkId: network.id, phone, firstName: patch.firstName, lastName: patch.lastName ?? '', ...(patch.email ? { email: patch.email } : {}), bonus: 0, source: 'site', createdAt: new Date().toISOString() }
  if (next.email === undefined) delete next.email
  return { customer: await customerOut(network, await saveCustomer(next)) }
}

async function customerHistory(network, body) {
  const phone = phoneOf(body)
  const customer = await customerByPhone(network.id, phone)
  const orders = (
    await pool.query(
      "SELECT data FROM records WHERE collection = 'orders' AND scopes && $1 AND NOT deleted AND data->'customer'->>'phone' = $2",
      [[`net:${network.id}`], phone]
    )
  ).rows
    .map((r) => r.data)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 100)
    .map((o) => orderOut(network, o))
  const purchases = []
  if (customer) {
    const { rows } = await pool.query(
      "SELECT data FROM records WHERE collection IN ('shifts', 'shiftsHistory') AND scopes && $1 AND NOT deleted AND data->'receipts' @> $2::jsonb",
      [[`net:${network.id}`], JSON.stringify([{ customer: { id: customer.id } }])]
    )
    const storeName = (id) => (network.stores ?? []).find((s) => s.id === id)?.name ?? null
    for (const { data: shift } of rows) {
      for (const r of shift.receipts ?? []) {
        if (r.customer?.id !== customer.id) continue
        purchases.push({
          id: r.publicId ?? r.id,
          type: r.type === 'return' ? 'return' : 'sale',
          number: r.number,
          at: r.createdAt,
          total: r.total,
          store: shift.storeId ? { id: shift.storeId, name: storeName(shift.storeId) } : null,
          bonus: r.bonus ? { accrued: r.bonus.accrued ?? 0, spent: r.bonus.spent ?? 0 } : null,
          lines: (r.lines ?? []).map((l) => ({ id: l.productId ?? null, name: l.name, qty: l.quantity, price: l.price, discount: l.discount ?? 0 })),
        })
      }
    }
    purchases.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  }
  return { orders, purchases: purchases.slice(0, 100) }
}

const MAX_FAVORITES = 500
async function customerFavorites(network, body) {
  const phone = phoneOf(body)
  const current = await customerByPhone(network.id, phone)
  const ids = (list) => (Array.isArray(list) ? list.map(String).filter((id) => /^[\w:#.-]{1,200}$/.test(id)).slice(0, MAX_FAVORITES) : [])
  const add = ids(body?.add)
  const remove = new Set(ids(body?.remove))
  if (!add.length && !remove.size) return { favorites: Array.isArray(current?.favorites) ? current.favorites : [] }
  if (!current) throw new ApiError(404, 'Покупця з таким номером немає — спершу POST /customer/save', { code: 'NOT_FOUND' })
  const next = [...new Set([...(current.favorites ?? []), ...add])].filter((id) => !remove.has(id)).slice(-MAX_FAVORITES)
  await saveCustomer({ ...current, favorites: next })
  return { favorites: next }
}

async function orderStatus(network, key, id) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'orders' AND id = $1 AND scopes && $2 AND NOT deleted", [id, [`net:${network.id}`]])
  const order = rows[0]?.data
  if (!order || order.keyId !== key.id) throw new ApiError(404, 'Такого замовлення немає', { code: 'NOT_FOUND' })
  return { order: orderOut(network, order) }
}

/* ---------- «живий» потік (Server-Sent Events) ---------- */

const streams = new Set() // { keyId, networkId, cursor, close, wake }
const MAX_STREAMS_PER_KEY = 5

// будь-яка зміна мережі (товар, залишок, налаштування) — потокам цієї мережі перевірити зміни
onScopesChanged((scopes) => {
  for (const s of streams) if (scopes.includes(`net:${s.networkId}`)) s.wake()
})

async function stream(req, res, key, network, since) {
  if ([...streams].filter((s) => s.keyId === key.id).length >= MAX_STREAMS_PER_KEY) {
    throw new ApiError(429, `Не більше ${MAX_STREAMS_PER_KEY} потоків на ключ`, { code: 'RATE_LIMIT' })
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...PUBLIC_CORS,
  })
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  const entry = { keyId: key.id, networkId: network.id, cursor: since || (await cursorOf(network)) }
  let timer = null
  let busy = false
  let again = false
  let closed = false
  const check = async () => {
    if (busy) return void (again = true)
    busy = true
    try {
      const fresh = await loadNetwork(network.id).catch(() => null)
      if (!fresh || !apiOf(fresh).enabled) return entry.close()
      const out = await changes(req, fresh, entry.cursor, key)
      if (closed) return
      if (out.resync) send('changes', { resync: true, cursor: out.cursor })
      else if (out.products.length || out.removed.length || out.orders.length) send('changes', out)
      entry.cursor = out.cursor
    } catch (err) {
      console.error('site api stream', err.message)
    } finally {
      busy = false
      if (again) {
        again = false
        entry.wake()
      }
    }
  }
  // зміни йдуть пачкою (чек — кілька записів) — збираємо 150 мс
  entry.wake = () => {
    clearTimeout(timer)
    timer = setTimeout(check, 150)
  }
  const ping = setInterval(() => send('ping', { at: new Date().toISOString() }), 25_000)
  entry.close = () => {
    if (closed) return
    closed = true
    clearInterval(ping)
    clearTimeout(timer)
    streams.delete(entry)
    res.end()
  }
  streams.add(entry)
  req.on('close', entry.close)
  res.write('retry: 3000\n\n')
  send('ready', { cursor: entry.cursor })
  // пропущене, поки сайт був відключений
  if (since) check()
}

/* ---------- відповіді ---------- */

const PUBLIC_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, X-Api-Key, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
}

async function sendJson(req, res, status, body) {
  const json = Buffer.from(JSON.stringify(body))
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding', ...PUBLIC_CORS }
  if (json.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    const packed = await gzipAsync(json)
    res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': packed.length })
    return res.end(packed)
  }
  res.writeHead(status, { ...headers, 'Content-Length': json.length })
  res.end(json)
}

/** /api/v1/* — публічне API для сайту. */
export async function handleSiteApi(req, res, url) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, PUBLIC_CORS)
    res.end()
    return
  }
  try {
    const path = url.pathname.replace(/\/+$/, '')
    const POSTS = ['/api/v1/orders', '/api/v1/customer', '/api/v1/customer/save', '/api/v1/customer/history', '/api/v1/customer/favorites', '/api/v1/customer/addresses']
    const posting = req.method === 'POST' && POSTS.includes(path)
    if (req.method !== 'GET' && !posting) throw new ApiError(405, 'Метод GET (POST — лише /orders і /customer…)', { code: 'METHOD' })
    if (req.method === 'GET' && path.startsWith('/api/v1/customer')) throw new ApiError(405, 'Покупець — лише POST (телефон у тілі запиту, не в адресі)', { code: 'METHOD' })
    const { key, network } = await authenticateKey(req)
    if (posting && path === '/api/v1/orders') return await sendJson(req, res, 201, await createOrder(req, network, key, await readJson(req)))
    if (path === '/api/v1/customer') return await sendJson(req, res, 200, { customer: await customerOut(network, await customerByPhone(network.id, phoneOf(await readJson(req)))) })
    if (path === '/api/v1/customer/save') return await sendJson(req, res, 200, await customerSave(network, await readJson(req)))
    if (path === '/api/v1/customer/history') return await sendJson(req, res, 200, await customerHistory(network, await readJson(req)))
    if (path === '/api/v1/customer/favorites') return await sendJson(req, res, 200, await customerFavorites(network, await readJson(req)))
    if (path === '/api/v1/customer/addresses') return await sendJson(req, res, 200, await customerAddresses(network, await readJson(req)))
    if (path.startsWith('/api/v1/orders/')) return await sendJson(req, res, 200, await orderStatus(network, key, decodeURIComponent(path.slice('/api/v1/orders/'.length))))
    const since = url.searchParams.get('since')
    if (path === '/api/v1/catalog') return await sendJson(req, res, 200, await catalog(req, network))
    if (path === '/api/v1/network') return await sendJson(req, res, 200, { network: networkOut(await contextOf(req, network)), cursor: await cursorOf(network) })
    if (path === '/api/v1/groups') return await sendJson(req, res, 200, { groups: groupsOut(network) })
    if (path === '/api/v1/products') return await sendJson(req, res, 200, await products(req, network, url))
    if (path.startsWith('/api/v1/products/')) return await sendJson(req, res, 200, await oneProduct(req, network, decodeURIComponent(path.slice('/api/v1/products/'.length))))
    if (path === '/api/v1/changes') {
      if (!since) throw new ApiError(400, 'Потрібен параметр since — курсор з /catalog або попередніх /changes', { code: 'BAD_REQUEST' })
      return await sendJson(req, res, 200, await changes(req, network, since, key))
    }
    if (path === '/api/v1/stream') return await stream(req, res, key, network, since)
    if (path === '/api/v1/novaposhta/cities') return await sendJson(req, res, 200, await novaposhta.cities(network.id, url))
    if (path === '/api/v1/novaposhta/warehouses') return await sendJson(req, res, 200, await novaposhta.warehouses(network.id, url))
    throw new ApiError(404, 'Немає такої адреси API — див. документацію', { code: 'NOT_FOUND' })
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500
    if (!(err instanceof ApiError)) console.error('site api', err)
    if (res.headersSent) return void res.end()
    await sendJson(req, res, status, { error: { code: err instanceof ApiError ? err.code : 'SERVER', message: err instanceof ApiError ? err.message : 'Помилка сервера' } })
  }
}
