/**
 * API інтернет-магазину (етап 1, рішення власника 2026-11-21): сайт власника бачить товари мережі — ціни, залишки, фото —
 * за КЛЮЧЕМ мережі. Налаштування — network.shop (вкладка «Інтернет-магазин», src/lib/shop-core.js).
 *
 * Ключі (з входом; власник або учасник із правилом мережі «Інтернет-магазин»):
 *   GET  /api/shop/keys?networkId=     — список (без самих ключів: лише «ebx_live_••••7Qk2»)
 *   POST /api/shop/keys                — { networkId, name, rights } → { key (ПОВНИЙ, один раз), item }
 *   POST /api/shop/keys/revoke         — { networkId, id }
 * Публічне API (без входу; заголовок Authorization: Bearer <ключ> або X-Api-Key):
 *   GET /api/v1/catalog                — увесь каталог { network, settings, items, cursor }
 *   GET /api/v1/changes?since=<cursor> — лише змінене після cursor { items, removed, cursor, resync? }
 * Сайт тримає свою копію каталогу і питає /changes — у відповідь кілька рядків, без тормозів. У ключі зберігаємо лише sha256.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'

import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { getRates } from './rates.js'
import { resolveRate, toUah } from '../src/lib/currencies.js'
import { roundingOf, roundPrice } from '../src/lib/rounding-core.js'
import { normalizeRules } from '../src/lib/rules.js'
import { KEY_RIGHTS, placesOf, shopOf, stockPlaceIds } from '../src/lib/shop-core.js'

const gzipAsync = promisify(gzip)
const PREFIX = 'ebx_live_'
const sha = (value) => createHash('sha256').update(value).digest('hex')

// ключ можна завжди подивитись і скопіювати в програмі (рішення власника 2026-11-21): зберігаємо його ЗАШИФРОВАНИМ
// (AES-256-GCM, ключ шифрування — з KEP_SECRET, окрема «сіль» ebox-shop); перевірка запитів — як і раніше, за sha256
const SECRET = process.env.KEP_SECRET || ''
const ENC_KEY = SECRET ? createHash('sha256').update(`ebox-shop:${SECRET}`).digest() : null
function seal(id, value) {
  if (!ENC_KEY) return null
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', ENC_KEY, iv)
  cipher.setAAD(Buffer.from(`shop:${id}`))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
function unseal(id, text) {
  if (!ENC_KEY || !text) return null
  try {
    const raw = Buffer.from(text, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', ENC_KEY, raw.subarray(0, 12))
    decipher.setAAD(Buffer.from(`shop:${id}`))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

// таблиця shop_keys — у server/db.js (SCHEMA)

/* ---------- ключі (з входом) ---------- */

async function requireShopRight(user, networkId) {
  const network = await loadNetwork(networkId)
  const owner = network.ownerId === user.id
  if (!owner && !(network.memberIds ?? []).includes(user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі')
  if (!owner && !normalizeRules(network.memberPermissions?.[user.id], network).network.shop) {
    throw new ApiError(403, 'Потрібне правило «Інтернет-магазин»')
  }
  return network
}

const publicKey = (r) => ({
  id: r.id,
  name: r.name,
  rights: r.rights,
  hint: r.hint,
  // повний ключ — лише людині з правом «Інтернет-магазин» (цей список так само захищений); старі ключі — після першого запиту сайту
  key: unseal(r.id, r.key_enc),
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
})

export async function listKeys({ user }, url) {
  const networkId = String(url.searchParams.get('networkId') ?? '')
  await requireShopRight(user, networkId)
  const { rows } = await pool.query('SELECT * FROM shop_keys WHERE network_id = $1 AND revoked_at IS NULL ORDER BY created_at', [networkId])
  return { keys: rows.map(publicKey) }
}

export async function createKey({ user }, body) {
  const networkId = String(body?.networkId ?? '')
  await requireShopRight(user, networkId)
  const name = String(body?.name ?? '').trim().slice(0, 80)
  if (!name) throw new ApiError(400, 'Вкажіть назву ключа', { field: 'name' })
  const rights = KEY_RIGHTS[body?.rights] ? body.rights : 'catalog'
  const count = Number((await pool.query('SELECT count(*) AS c FROM shop_keys WHERE network_id = $1 AND revoked_at IS NULL', [networkId])).rows[0].c)
  if (count >= 20) throw new ApiError(400, 'Не більше 20 ключів на мережу — відкличте зайві')
  const key = PREFIX + randomBytes(24).toString('base64url')
  const id = 'k' + randomBytes(8).toString('hex')
  const hint = `${PREFIX}••••${key.slice(-4)}`
  const { rows } = await pool.query(
    'INSERT INTO shop_keys (id, network_id, name, rights, key_hash, hint, created_by, key_enc) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
    [id, networkId, name, rights, sha(key), hint, user.id, seal(id, key)]
  )
  return { key, item: publicKey(rows[0]) }
}

export async function revokeKey({ user }, body) {
  const networkId = String(body?.networkId ?? '')
  await requireShopRight(user, networkId)
  await pool.query('UPDATE shop_keys SET revoked_at = now() WHERE id = $1 AND network_id = $2 AND revoked_at IS NULL', [String(body?.id ?? ''), networkId])
  return { ok: true }
}

/* ---------- публічне API (за ключем) ---------- */

// ліміт: 60 запитів за 10 с на ключ (сайт питає /changes раз на кілька секунд — з запасом)
const buckets = new Map()
function rateLimit(keyId) {
  const now = Date.now()
  const b = buckets.get(keyId) ?? { at: now, n: 0 }
  if (now - b.at > 10_000) {
    b.at = now
    b.n = 0
  }
  b.n++
  buckets.set(keyId, b)
  if (b.n > 60) throw new ApiError(429, 'Забагато запитів — не частіше 60 за 10 секунд')
}

const lastTouch = new Map()
async function authenticateKey(req) {
  const raw = String(req.headers['x-api-key'] ?? req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!raw.startsWith(PREFIX)) throw new ApiError(401, 'Потрібен ключ API (Authorization: Bearer ebx_live_…)')
  const { rows } = await pool.query('SELECT * FROM shop_keys WHERE key_hash = $1', [sha(raw)])
  const key = rows[0]
  if (!key || key.revoked_at) throw new ApiError(401, 'Ключ недійсний або відкликаний')
  rateLimit(key.id)
  // ключ, створений до оновлення, — зберегти зашифрованим з першого ж запиту сайту (щоб його можна було подивитись у програмі)
  if (!key.key_enc && ENC_KEY) pool.query('UPDATE shop_keys SET key_enc = $1 WHERE id = $2 AND key_enc IS NULL', [seal(key.id, raw), key.id]).catch(() => {})
  const network = await loadNetwork(key.network_id).catch(() => null)
  if (!network) throw new ApiError(404, 'Мережу не знайдено')
  if (!shopOf(network).enabled) throw new ApiError(403, 'Інтернет-магазин вимкнено в налаштуваннях мережі')
  // «востаннє» — не частіше разу на хвилину (без запису на кожен запит)
  if (Date.now() - (lastTouch.get(key.id) ?? 0) > 60_000) {
    lastTouch.set(key.id, Date.now())
    pool.query('UPDATE shop_keys SET last_used_at = now() WHERE id = $1', [key.id]).catch(() => {})
  }
  return { key, network }
}

/** Назви груп товарів мережі: «Мотоблоки / Запчастини». */
function groupNames(network) {
  const list = Array.isArray(network.productGroups) ? network.productGroups.filter((g) => g && typeof g.id === 'string') : []
  const byId = new Map(list.map((g) => [g.id, g]))
  const path = (id) => {
    const names = []
    const seen = new Set()
    for (let g = byId.get(id); g && !seen.has(g.id); g = byId.get(g.parentId)) {
      seen.add(g.id)
      names.unshift(String(g.name ?? '').trim())
    }
    return names.join(' / ')
  }
  return { path, ids: new Set(list.map((g) => g.id)), byId }
}

/** Група та всі її підгрупи (для «Вибрані групи»). */
function withChildren(groups, ids) {
  const out = new Set(ids)
  let grew = true
  while (grew) {
    grew = false
    for (const g of groups.byId.values()) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) (out.add(g.id), (grew = true))
  }
  return out
}

async function context(req, network) {
  const shop = shopOf(network)
  const places = stockPlaceIds(network, shop)
  const groups = groupNames(network)
  const rates = shop.price === 'uah' ? await getRates() : null
  const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0]
  const origin = `${proto}://${req.headers['x-forwarded-host'] ?? req.headers.host}`
  return {
    network,
    shop,
    places,
    groups,
    allowedGroups: shop.show === 'groups' ? withChildren(groups, shop.groups) : null,
    rates,
    rounding: roundingOf(network),
    origin,
  }
}

const photoUrl = (ctx, ref) => (typeof ref === 'string' && /^ph:[0-9a-f]{64}$/.test(ref) ? `${ctx.origin}/api/photos/${ref.slice(3)}` : null)

/** Товар для сайту; null — сайту його не показуємо (фільтр «лише в наявності» / «вибрані групи»). */
function toItem(ctx, p, stockOf) {
  const stock = Math.round(ctx.places.reduce((sum, id) => sum + (stockOf.get(`${p.id}|${id}`) ?? 0), 0) * 1000) / 1000
  if (ctx.shop.show === 'instock' && !(stock > 0)) return null
  if (ctx.allowedGroups && !ctx.allowedGroups.has(p.groupId)) return null
  const amount = p.salePrice == null ? null : Number(p.salePrice)
  const currency = p.saleCurrency || 'UAH'
  let price
  if (ctx.shop.price === 'uah') {
    const rate = resolveRate(ctx.network.currencies ?? [], currency, ctx.rates)
    const uah = amount == null ? null : currency === 'UAH' ? amount : roundPrice(toUah(amount, rate), ctx.rounding)
    price = { amount: uah, currency: 'UAH' }
  } else {
    price = { amount, currency }
  }
  const v = p.variant?.groupId ? p.variant : null
  return {
    id: p.id,
    name: p.name,
    sku: p.sku || null,
    code: p.code || null,
    unit: p.unit || 'pcs',
    group: p.groupId && ctx.groups.ids.has(p.groupId) ? { id: p.groupId, path: ctx.groups.path(p.groupId) } : null,
    price,
    stock,
    photos: (Array.isArray(p.photos) ? p.photos : []).map((ref) => photoUrl(ctx, ref)).filter(Boolean),
    variant: v ? { groupId: v.groupId, base: v.base || p.name, options: Array.isArray(v.options) ? v.options.map((o) => ({ name: o.name, value: o.value })) : [] } : null,
  }
}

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

async function catalog(req, network) {
  const ctx = await context(req, network)
  const cursor = await maxSeq(network.id)
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'products' AND scopes && $1 AND NOT deleted", [[`net:${network.id}`]])
  const stockOf = await stockMap(network.id)
  const items = rows.map((r) => toItem(ctx, r.data, stockOf)).filter(Boolean)
  return {
    network: { id: network.id, name: network.name },
    settings: settingsOut(ctx),
    items,
    cursor,
  }
}

function settingsOut(ctx) {
  const name = (id) => placesOf(ctx.network).find((p) => p.id === id)?.name ?? null
  return {
    stockFrom: ctx.shop.stockFrom === 'all' ? { type: 'network' } : { type: 'place', id: ctx.shop.stockFrom, name: name(ctx.shop.stockFrom) },
    price: ctx.shop.price,
    show: ctx.shop.show,
  }
}

async function changes(req, network, url) {
  const since = Math.max(0, Math.floor(Number(url.searchParams.get('since')) || 0))
  const cursor = await maxSeq(network.id)
  if (!since) return { resync: true, cursor }
  // змінились налаштування мережі (точка залишків, валюти, групи, вимикач) — сайту краще взяти каталог заново
  const net = await pool.query("SELECT seq FROM records WHERE collection = 'networks' AND id = $1", [network.id])
  if (Number(net.rows[0]?.seq ?? 0) > since) return { resync: true, cursor }
  const ctx = await context(req, network)
  const changedRecords = (
    await pool.query("SELECT id, data, deleted FROM records WHERE collection = 'products' AND scopes && $1 AND seq > $2 AND seq <= $3", [[`net:${network.id}`], since, cursor])
  ).rows
  const stockIds = (await pool.query('SELECT DISTINCT product_id FROM stock WHERE network_id = $1 AND seq > $2 AND seq <= $3', [network.id, since, cursor])).rows.map((r) => r.product_id)
  const known = new Set(changedRecords.map((r) => r.id))
  const extra = stockIds.filter((id) => !known.has(id))
  const extraRecords = extra.length ? (await pool.query("SELECT id, data, deleted FROM records WHERE collection = 'products' AND id = ANY($1)", [extra])).rows : []
  const all = [...changedRecords, ...extraRecords]
  const stockOf = await stockMap(network.id, all.map((r) => r.id))
  const items = []
  const removed = []
  for (const r of all) {
    const item = r.deleted ? null : toItem(ctx, r.data, stockOf)
    if (item) items.push(item)
    else removed.push(r.id)
  }
  return { items, removed, cursor }
}

const PUBLIC_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, X-Api-Key, Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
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

/** /api/v1/* — публічне API для сайту. true — оброблено. */
export async function handlePublicShop(req, res, url) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, PUBLIC_CORS)
    res.end()
    return true
  }
  try {
    if (req.method !== 'GET') throw new ApiError(405, 'Лише GET')
    const { network } = await authenticateKey(req)
    if (url.pathname === '/api/v1/catalog') return await sendJson(req, res, 200, await catalog(req, network)), true
    if (url.pathname === '/api/v1/changes') return await sendJson(req, res, 200, await changes(req, network, url)), true
    throw new ApiError(404, 'Невідома адреса API')
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500
    if (!(err instanceof ApiError)) console.error('shop api', err)
    await sendJson(req, res, status, { error: err instanceof ApiError ? err.message : 'Помилка сервера' })
    return true
  }
}
