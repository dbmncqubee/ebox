/**
 * forsazhshop — інтернет-магазин на товарах EBox.
 *
 * СВОЇХ ДАНИХ У МАГАЗИНУ НЕМАЄ (рішення власника 2026-11-26): товари, замовлення, покупці, бонуси — у програмі EBox,
 * магазин бере й надсилає їх через API. Замовлення → POST /api/v1/orders (сторінка «Замовлення» в EBox).
 * Вхід — підписаний cookie (без бази). Покупець (ім’я, пошта, бонуси, улюблені, адреси, історія) — «Покупці» EBox: POST /api/v1/customer*.
 *
 * Змінні середовища:
 *   EBOX_API_KEY    — ключ API мережі з EBox («Сайт і API»), обов’язково
 *   EBOX_API_URL    — адреса API (за замовчуванням https://ebox.org.ua/api/v1)
 *   SESSION_SECRET  — секрет підпису входу (без нього — з ключа API)
 *   SHOP_NAME       — назва магазину (за замовчуванням — назва мережі в EBox)
 *   PORT            — порт (Railway задає сам)
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

import { createCatalog } from './ebox.js'
import { checkCode, sendCode } from './sms.js'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = path.join(ROOT, 'public')
const PORT = Number(process.env.PORT) || 8080
const API_URL = (process.env.EBOX_API_URL || 'https://ebox.org.ua/api/v1').replace(/\/+$/, '')
const API_KEY = process.env.EBOX_API_KEY || ''
const SESSION_SECRET = process.env.SESSION_SECRET || createHash('sha256').update('forsazhshop-session:' + API_KEY).digest('hex')

if (!API_KEY) console.warn('⚠ EBOX_API_KEY не задано — каталог не завантажиться')

const catalog = createCatalog({ base: API_URL, key: API_KEY })
const cat = catalog.state

/* ---------- допоміжне ---------- */

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message)
    this.status = status
    Object.assign(this, extra)
  }
}

const accepts = (req, enc) => new RegExp(`\\b${enc}\\b`).test(String(req.headers['accept-encoding'] ?? ''))

function sendJson(req, res, status, body, extraHeaders = {}) {
  const json = Buffer.from(JSON.stringify(body))
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders }
  if (json.length > 1024 && accepts(req, 'gzip')) {
    const packed = gzipSync(json)
    res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': packed.length, Vary: 'Accept-Encoding' })
    return res.end(packed)
  }
  res.writeHead(status, { ...headers, 'Content-Length': json.length })
  res.end(json)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 64 * 1024) throw new HttpError(413, 'Забагато даних')
    chunks.push(chunk)
  }
  if (!size) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'Неправильні дані')
  }
}

function cookies(req) {
  const out = {}
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

const isHttps = (req) => String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https'
function cookie(req, name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps(req) ? '; Secure' : ''}`
}

const ipOf = (req) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim()

/** Простий ліміт: не більше max подій за windowMs на ключ. */
function limiter(max, windowMs) {
  const hits = new Map()
  setInterval(() => {
    const now = Date.now()
    for (const [k, v] of hits) if (now - v.at > windowMs) hits.delete(k)
  }, windowMs).unref()
  return (key) => {
    const now = Date.now()
    const h = hits.get(key)
    if (!h || now - h.at > windowMs) return void hits.set(key, { at: now, n: 1 })
    if (++h.n > max) throw new HttpError(429, 'Забагато спроб. Спробуйте за кілька хвилин')
  }
}
const limitCodeByIp = limiter(10, 10 * 60_000)
const limitCodeByPhone = limiter(5, 10 * 60_000)
const limitOrders = limiter(10, 10 * 60_000)

/** Номер України → +380XXXXXXXXX або null. */
export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('380')) d = d.slice(3)
  else if (d.length === 11 && d.startsWith('80')) d = d.slice(2)
  else if (d.length === 10 && d.startsWith('0')) d = d.slice(1)
  if (d.length !== 9) return null
  return '+380' + d
}

const clean = (v, max) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, max)

/* ---------- вхід за кодом ---------- */

const pending = new Map() // phone → { until, attempts }
const SESSION_COOKIE = 'fs_sid'
const SESSION_MAX_AGE = 180 * 86400

const sign = (value) => createHmac('sha256', SESSION_SECRET).update(value).digest('base64url')
/** Вхід без бази: cookie «телефон.до-коли.підпис». */
function sessionToken(phone) {
  const value = `${phone}.${Date.now() + SESSION_MAX_AGE * 1000}`
  return `${value}.${sign(value)}`
}
async function userOf(req) {
  const [phone, exp, sig] = String(cookies(req)[SESSION_COOKIE] ?? '').split('.')
  if (!phone || !exp || !sig || Number(exp) < Date.now()) return null
  const a = Buffer.from(sig)
  const b = Buffer.from(sign(`${phone}.${exp}`))
  return a.length === b.length && timingSafeEqual(a, b) && normalizePhone(phone) === phone ? { phone } : null
}
async function requireUser(req) {
  const user = await userOf(req)
  if (!user) throw new HttpError(401, 'Увійдіть за номером телефону', { code: 'LOGIN' })
  return user
}

async function authStart(req) {
  const body = await readBody(req)
  const phone = normalizePhone(body.phone)
  if (!phone) throw new HttpError(400, 'Вкажіть номер телефону: +380 і 9 цифр', { field: 'phone' })
  limitCodeByIp(ipOf(req))
  limitCodeByPhone(phone)
  await sendCode(phone)
  pending.set(phone, { until: Date.now() + 10 * 60_000, attempts: 0 })
  return { ok: true, phone }
}

async function authVerify(req, res) {
  const body = await readBody(req)
  const phone = normalizePhone(body.phone)
  const p = phone && pending.get(phone)
  if (!p || p.until < Date.now()) throw new HttpError(400, 'Код застарів — надішліть новий', { field: 'code', code: 'EXPIRED' })
  if (++p.attempts > 5) {
    pending.delete(phone)
    throw new HttpError(429, 'Забагато спроб — надішліть новий код', { field: 'code', code: 'EXPIRED' })
  }
  if (!(await checkCode(phone, body.code))) throw new HttpError(400, 'Неправильний код', { field: 'code' })
  pending.delete(phone)
  res.setHeader('Set-Cookie', cookie(req, SESSION_COOKIE, sessionToken(phone), SESSION_MAX_AGE))
  return { user: { phone }, customer: await customerOrNull(phone) }
}

async function logout(req, res) {
  res.setHeader('Set-Cookie', cookie(req, SESSION_COOKIE, '', 0))
  return { ok: true }
}

/* ---------- замовлення → EBox (POST /api/v1/orders) ---------- */

async function ebox(method, pathname, body) {
  const res = await fetch(API_URL + pathname, {
    method,
    headers: { Authorization: `Bearer ${API_KEY}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const err = new Error(data?.error?.message || `EBox: HTTP ${res.status}`)
    err.status = res.status
    err.code = data?.error?.code
    const m = err.message
    err.field = /адреса пошти|email/i.test(m) ? 'email' : /firstName|ім’я/i.test(m) ? 'firstName' : /bonusSpend|бонус/i.test(m) ? 'bonusSpend' : /адрес|city|місто|відділ|вулиц|будин/i.test(m) ? 'address' : null
    throw err
  }
  return data
}

const EBOX_ERRORS = {
  ORDERS_DISABLED: 'Замовлення через сайт тимчасово не приймаються — зателефонуйте нам, будь ласка',
  API_DISABLED: 'Магазин тимчасово не приймає замовлення — спробуйте за кілька хвилин',
  NO_STORE: 'Магазин тимчасово не приймає замовлення — зателефонуйте нам, будь ласка',
}

/* ---------- покупець — у «Покупцях» EBox (POST /customer…; телефон лише в тілі) ---------- */

/** Помилка EBox → відповідь сайту з тим самим текстом (він для людей), поле — щоб підсвітити. */
function relay(err) {
  if (err instanceof HttpError) return err
  if (EBOX_ERRORS[err.code]) return new HttpError(503, EBOX_ERRORS[err.code], { code: err.code })
  if ([400, 404, 409].includes(err.status)) return new HttpError(err.status === 404 ? 409 : err.status, err.message, { code: err.code, field: err.field })
  console.error('EBox:', err.status, err.code, err.message)
  return new HttpError(502, 'Не вдалося — спробуйте ще раз за хвилину')
}
const eboxCall = (pathname, body) => ebox('POST', pathname, body).catch((err) => Promise.reject(relay(err)))

async function customerOrNull(phone) {
  try {
    return (await eboxCall('/customer', { phone })).customer ?? null
  } catch (err) {
    console.error('EBox /customer:', err.message)
    return null
  }
}

/** Профіль: ім’я, прізвище, пошта (новому покупцю — ім’я обов’язкове). */
async function saveProfile(req) {
  const user = await requireUser(req)
  const body = await readBody(req)
  const patch = { phone: user.phone }
  for (const k of ['firstName', 'lastName', 'email']) if (body[k] != null) patch[k] = clean(body[k], k === 'email' ? 200 : 60)
  return eboxCall('/customer/save', patch)
}

async function favorites(req, remove) {
  const user = await requireUser(req)
  const id = clean((await readBody(req)).id, 100)
  if (!id) throw new HttpError(400, 'Немає товару')
  return eboxCall('/customer/favorites', { phone: user.phone, ...(remove ? { remove: [id] } : { add: [id] }) })
}

// cityRef / pointRef — довідник Нової пошти (для накладних у EBox)
const ADDRESS_FIELDS = ['method', 'city', 'cityRef', 'point', 'pointRef', 'street', 'house', 'apartment', 'note']
const cleanAddress = (a) => Object.fromEntries(ADDRESS_FIELDS.filter((k) => a?.[k] != null).map((k) => [k, clean(a[k], 120)]))

/** Адреси доставки в профілі: add | update | remove | default. */
async function addresses(req) {
  const user = await requireUser(req)
  const body = await readBody(req)
  const payload = { phone: user.phone }
  if (body.add) payload.add = cleanAddress(body.add)
  if (body.update) payload.update = { id: clean(body.update.id, 40), ...cleanAddress(body.update) }
  if (Array.isArray(body.remove)) payload.remove = body.remove.map((id) => clean(id, 40))
  if (body.default) payload.default = clean(body.default, 40)
  return eboxCall('/customer/addresses', payload)
}

/* ---------- Нова пошта: підказки міста й відділення (EBox GET /novaposhta/…, довідник; у нас — кеш на годину) ---------- */

const npCache = new Map()
const limitNp = limiter(90, 60_000)
async function novaposhta(req, url, kind) {
  limitNp(ipOf(req))
  let path
  if (kind === 'cities') {
    const q = clean(url.searchParams.get('q'), 60)
    if (q.length < 2) return { cities: [] }
    path = `/novaposhta/cities?q=${encodeURIComponent(q)}`
  } else {
    const city = clean(url.searchParams.get('city'), 60)
    if (!/^[\w-]{8,60}$/.test(city)) throw new HttpError(400, 'Спершу виберіть місто')
    path = `/novaposhta/warehouses?city=${encodeURIComponent(city)}`
  }
  const hit = npCache.get(path)
  if (hit && Date.now() - hit.at < 3600_000) return hit.data
  let data
  try {
    data = await ebox('GET', path)
  } catch (err) {
    if (EBOX_ERRORS[err.code]) throw new HttpError(503, 'Довідник Нової пошти зараз недоступний — впишіть вручну', { code: 'NP_UNAVAILABLE' })
    throw new HttpError(502, 'Довідник Нової пошти зараз недоступний — впишіть вручну', { code: 'NP_UNAVAILABLE' })
  }
  if (npCache.size > 2000) npCache.delete(npCache.keys().next().value)
  npCache.set(path, { at: Date.now(), data })
  return data
}

/** Замовлення для покупця — лише те, що йому треба бачити. */
const orderOut = (o) => ({
  id: o.id,
  number: o.number,
  status: o.status,
  statusText: o.statusText,
  total: o.total,
  bonusSpend: o.bonusSpend ?? 0,
  toPay: o.toPay ?? o.total,
  delivery: o.delivery ?? null,
  lines: o.lines,
  store: o.store,
  receipt: o.receipt,
  ttn: o.ttn ?? null,
  cancelReason: o.cancelReason,
  createdAt: o.createdAt,
  updatedAt: o.updatedAt,
})

async function createOrder(req) {
  limitOrders(ipOf(req))
  const body = await readBody(req)
  const name = clean(body.name, 80)
  if (!name) throw new HttpError(400, 'Вкажіть ім’я', { field: 'name' })
  const phone = normalizePhone(body.phone)
  if (!phone) throw new HttpError(400, 'Вкажіть номер телефону: +380 і 9 цифр', { field: 'phone' })
  const user = await userOf(req)
  const own = user && user.phone === phone
  const stores = (cat.network?.places ?? []).filter((p) => p.type === 'store')
  let delivery
  let addressId
  if (body.delivery?.type === 'delivery' && body.delivery?.addressId && own) {
    addressId = clean(body.delivery.addressId, 40)
    delivery = { method: 'Доставка' }
  } else if (body.delivery?.type === 'delivery' && body.delivery?.address && typeof body.delivery.address === 'object') {
    const a = cleanAddress(body.delivery.address)
    const METHODS = { novaposhta: 'Нова пошта', ukrposhta: 'Укрпошта', courier: 'Кур’єр' }
    if (!METHODS[a.method]) throw new HttpError(400, 'Виберіть спосіб доставки', { field: 'method' })
    if (!a.city) throw new HttpError(400, 'Вкажіть місто', { field: 'city' })
    if (a.method === 'courier' && (!a.street || !a.house)) throw new HttpError(400, 'Вкажіть вулицю й будинок', { field: a.street ? 'house' : 'street' })
    if (a.method !== 'courier' && !a.point) throw new HttpError(400, 'Вкажіть відділення чи поштомат', { field: 'point' })
    delivery = {
      method: METHODS[a.method],
      city: a.city,
      ...(a.method === 'courier' ? { street: a.street, house: a.house && `буд. ${a.house}`, apartment: a.apartment && `кв. ${a.apartment}` } : { point: a.point }),
    }
  } else if (body.delivery?.type === 'delivery') {
    const city = clean(body.delivery?.city, 80)
    const address = clean(body.delivery?.address, 200)
    if (!city) throw new HttpError(400, 'Вкажіть місто', { field: 'city' })
    if (!address) throw new HttpError(400, 'Вкажіть відділення пошти або адресу', { field: 'address' })
    delivery = { method: 'Доставка', city, address }
  } else {
    const place = stores.find((p) => p.id === body.delivery?.placeId) ?? (stores.length === 1 ? stores[0] : null)
    if (stores.length > 1 && !place) throw new HttpError(400, 'Виберіть магазин, де заберете замовлення', { field: 'place' })
    delivery = { method: 'Самовивіз', place: place ? [place.name, place.address].filter(Boolean).join(', ') : '' }
  }
  const lines = []
  for (const line of Array.isArray(body.items) ? body.items.slice(0, 200) : []) {
    const found = cat.items.get(String(line?.id ?? ''))
    if (!found) throw new HttpError(409, 'Одного з товарів більше немає — перевірте кошик', { code: 'CART' })
    const it = found.variant ?? found.card
    if (!(it.price?.amount > 0)) throw new HttpError(409, `«${found.card.name}»: ціну уточнюйте — приберіть з кошика`, { code: 'CART' })
    if (it.stock?.status === 'out_of_stock') throw new HttpError(409, `«${found.card.name}»: немає в наявності`, { code: 'CART' })
    const qty = Number(line.qty)
    if (qty > 0) lines.push({ id: it.id, qty })
  }
  if (!lines.length) throw new HttpError(400, 'Кошик порожній')
  try {
    const out = await ebox('POST', '/orders', {
      externalId: clean(body.externalId, 80) || undefined,
      customer: { name, phone },
      lines,
      ...(addressId ? { addressId } : { delivery }),
      ...(own && Number(body.bonusSpend) > 0 ? { bonusSpend: Math.round(Number(body.bonusSpend) * 100) / 100 } : {}),
      comment: clean(body.comment, 1000),
      // поки що — лише оплата при отриманні (рішення власника 2026-11-26)
      payment: 'cod',
    })
    console.log(`Замовлення №${out.order.number} → EBox (${lines.length} поз.)`)
    return { order: orderOut(out.order), shortage: out.shortage ?? [], phone, delivery }
  } catch (err) {
    console.error('EBox orders:', err.code, err.message)
    if (EBOX_ERRORS[err.code]) throw new HttpError(503, EBOX_ERRORS[err.code], { code: err.code })
    if (err.field === 'bonusSpend' || err.code === 'BONUS_NOT_ENOUGH' || err.code === 'BONUS_OFF') throw new HttpError(409, err.message, { code: err.code, field: 'bonusSpend' })
    if (err.field === 'address' || /addressId/.test(err.message)) throw new HttpError(409, err.message, { field: 'address' })
    if (err.status === 400 || err.status === 409) throw new HttpError(409, err.message, { code: 'CART' })
    throw new HttpError(502, 'Не вдалося надіслати замовлення — спробуйте ще раз за хвилину')
  }
}

/** Стан замовлень, надісланих з цього пристрою (id — у браузері; свого списку магазин не тримає). */
async function ordersState(url) {
  const ids = String(url.searchParams.get('ids') ?? '')
    .split(',')
    .filter((id) => /^[\w-]{4,64}$/.test(id))
    .slice(0, 20)
  const list = await Promise.all(ids.map((id) => ebox('GET', `/orders/${encodeURIComponent(id)}`).then((d) => orderOut(d.order), () => null)))
  return { orders: list.filter(Boolean) }
}

/* ---------- каталог для браузера ---------- */

let catalogCache = { version: -1, json: null, gz: null }
function catalogBody() {
  if (catalogCache.version !== cat.version) {
    const json = Buffer.from(
      JSON.stringify({
        shop: { name: process.env.SHOP_NAME || cat.network?.name || 'forsazhshop' },
        network: cat.network,
        groups: cat.groups,
        products: [...cat.products.values()],
        version: cat.version,
        status: cat.status,
      })
    )
    catalogCache = { version: cat.version, json, gz: gzipSync(json) }
  }
  return catalogCache
}

// браузери слухають зміни (SSE)
const clients = new Set()
catalog.on((event) => {
  const payload =
    event.type === 'changes'
      ? { type: 'changes', version: event.version, products: event.products, removed: event.removed }
      : event.type === 'reload'
        ? { type: 'reload', version: event.version }
        : { type: 'status', version: event.version, status: event.status }
  const data = `event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`
  for (const c of clients) c.write(data)
})
setInterval(() => {
  for (const c of clients) c.write(': ping\n\n')
}, 25_000).unref()

function events(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
  res.write('retry: 3000\n\n')
  res.write(`event: hello\ndata: ${JSON.stringify({ version: cat.version, status: cat.status })}\n\n`)
  clients.add(res)
  req.on('close', () => clients.delete(res))
}

/* ---------- статичні файли ---------- */

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
}
const fileCache = new Map()
let assetVersion = ''
const DEV = process.env.SHOP_DEV === '1' // розробка: файли щоразу з диска
async function loadFile(rel) {
  if (fileCache.has(rel) && !DEV) return fileCache.get(rel)
  const full = path.join(PUBLIC, rel)
  if (!full.startsWith(PUBLIC)) return null
  let buf
  try {
    buf = await readFile(full)
  } catch {
    return null
  }
  const ext = path.extname(rel)
  if (ext === '.html') buf = Buffer.from(buf.toString('utf8').replaceAll('__V__', DEV ? String(Date.now()) : assetVersion))
  const text = /^(text|application\/(json|manifest)|image\/svg)/.test(TYPES[ext] ?? '')
  const entry = { buf, gz: text ? gzipSync(buf) : null, type: TYPES[ext] ?? 'application/octet-stream', ext }
  fileCache.set(rel, entry)
  return entry
}
{
  const h = createHash('sha256')
  for (const f of ['app.js', 'app.css']) h.update(await readFile(path.join(PUBLIC, f)))
  assetVersion = h.digest('hex').slice(0, 10)
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/+/, '')
  let entry = rel && !rel.includes('..') ? await loadFile(rel) : null
  if (!entry) {
    // адреси сторінок магазину (/p/…, /cart, /login…) — одна сторінка
    if (path.extname(rel)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('Не знайдено')
    }
    rel = 'index.html'
    entry = await loadFile(rel)
  }
  const cache =
    entry.ext === '.html' ? 'no-cache' : entry.ext === '.woff2' || req.url.includes('?v=') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
  const headers = { 'Content-Type': entry.type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' }
  if (entry.ext === '.html') headers['Referrer-Policy'] = 'same-origin'
  if (entry.gz && accepts(req, 'gzip')) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': entry.gz.length, Vary: 'Accept-Encoding' })
    return res.end(req.method === 'HEAD' ? undefined : entry.gz)
  }
  res.writeHead(200, { ...headers, 'Content-Length': entry.buf.length })
  res.end(req.method === 'HEAD' ? undefined : entry.buf)
}

/* ---------- маршрути ---------- */

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname.replace(/\/+$/, '')}`
  switch (route) {
    case 'GET /api/catalog': {
      const body = catalogBody()
      const gz = accepts(req, 'gzip')
      const buf = gz ? body.gz : body.json
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': buf.length,
        Vary: 'Accept-Encoding',
        ...(gz ? { 'Content-Encoding': 'gzip' } : {}),
      })
      return res.end(buf)
    }
    case 'GET /api/events':
      return events(req, res)
    case 'GET /api/health':
      return sendJson(req, res, 200, {
        ok: true,
        ebox: cat.status,
        error: cat.error,
        products: cat.products.size,
        updatedAt: cat.updatedAt,
      })
    case 'GET /api/me': {
      const user = await userOf(req)
      return sendJson(req, res, 200, { user, customer: user ? await customerOrNull(user.phone) : null })
    }
    case 'POST /api/profile':
      return sendJson(req, res, 200, await saveProfile(req))
    case 'POST /api/addresses':
      return sendJson(req, res, 200, await addresses(req))
    case 'GET /api/np/cities':
      return sendJson(req, res, 200, await novaposhta(req, url, 'cities'))
    case 'GET /api/np/warehouses':
      return sendJson(req, res, 200, await novaposhta(req, url, 'warehouses'))
    case 'GET /api/history': {
      const user = await requireUser(req)
      return sendJson(req, res, 200, await eboxCall('/customer/history', { phone: user.phone }))
    }
    case 'POST /api/auth/start':
      return sendJson(req, res, 200, await authStart(req))
    case 'POST /api/auth/verify':
      return sendJson(req, res, 200, await authVerify(req, res))
    case 'POST /api/auth/logout':
      return sendJson(req, res, 200, await logout(req, res))
    case 'POST /api/favorites':
      return sendJson(req, res, 200, await favorites(req, false))
    case 'POST /api/favorites/remove':
      return sendJson(req, res, 200, await favorites(req, true))
    case 'POST /api/orders':
      return sendJson(req, res, 200, await createOrder(req))
    case 'GET /api/orders':
      return sendJson(req, res, 200, await ordersState(url))
  }
  throw new HttpError(404, 'Немає такої адреси')
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  try {
    if (url.pathname.startsWith('/api/')) {
      // лише свій сайт може надсилати дані (захист від підробки запитів з чужих сторінок)
      if (req.method === 'POST') {
        const origin = req.headers.origin
        const host = req.headers['x-forwarded-host'] ?? req.headers.host
        if (origin && new URL(origin).host !== String(host).split(',')[0].trim()) throw new HttpError(403, 'Чужий сайт')
      }
      return await api(req, res, url)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не підтримується')
    return await serveStatic(req, res, url.pathname)
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500
    if (!(err instanceof HttpError)) console.error(err)
    if (res.headersSent) return void res.end()
    sendJson(req, res, status, {
      error: { message: err instanceof HttpError ? err.message : 'Помилка сервера', code: err.code ?? null, field: err.field ?? null, problems: err.problems },
    })
  }
})

server.listen(PORT, () => console.log(`forsazhshop: http://localhost:${PORT}`))
catalog.start()

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    catalog.stop()
    for (const c of clients) c.end()
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 3000).unref()
  })
}
