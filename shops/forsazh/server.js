/**
 * Інтернет-магазин ФОРСАЖ. Товари, ціни, залишки й фото — з EBox через API інтернет-магазину (EBOX_API_KEY);
 * сайт тримає свою копію каталогу (catalog.js) і віддає сторінки миттєво.
 * Замовлення — у DATA_DIR/shop-orders.jsonl з номером (ORDER_START), магазин телефонує покупцю.
 * Змінні: EBOX_API_URL, EBOX_API_KEY, EBOX_SYNC_SECONDS, DATA_DIR, ORDER_START, STORE_NAME, STORE_PHONE, STORE_ADDRESS, STORE_HOURS, PORT.
 */
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

import { cardsIn, catalog, getIndex, sendOrder, startCatalog } from './catalog.js'
import { cartPage, checkoutPage, homePage, layout, listPage, navTree, productPage, store } from './views.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = path.join(here, 'public')
const DATA_DIR = process.env.DATA_DIR || path.join(here, 'data')
const PORT = Number(process.env.PORT) || 8080
const PER = 36
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' }
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=31536000',
}

function send(req, res, status, html, type = 'text/html; charset=utf-8', extra = {}) {
  let body = Buffer.from(html)
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache', ...SECURITY, ...extra }
  if (body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
    body = gzipSync(body)
    headers['Content-Encoding'] = 'gzip'
    headers.Vary = 'Accept-Encoding'
  }
  headers['Content-Length'] = body.length
  res.writeHead(status, headers)
  res.end(req.method === 'HEAD' ? undefined : body)
}

const json = (req, res, status, data) => send(req, res, status, JSON.stringify(data), 'application/json; charset=utf-8')

/** Сторінка в каркасі; solo — без категорій ліворуч (кошик, оформлення — на всю ширину). */
function page(req, res, status, { title, description, body, node = null, q = '', solo = false }) {
  const { root } = getIndex()
  send(req, res, status, layout({ title, description, body, q, nav: solo ? '' : navTree(root, node) }))
}

function waiting(req, res) {
  const st = catalog()
  page(req, res, 503, {
    title: 'Оновлюємо каталог',
    body: `<div class="empty panel"><b>Каталог завантажується</b><span class="muted">${st.error ? 'Не вдалося отримати товари: ' + st.error.replace(/[<>&]/g, '') : 'Кілька секунд — і товари з’являться'}</span><a class="pill" href="">Оновити</a></div>`,
  })
}

let orderNo = null
function nextOrderNumber() {
  if (orderNo == null) {
    orderNo = Number(process.env.ORDER_START) || 1000
    try {
      for (const line of readFileSync(path.join(DATA_DIR, 'shop-orders.jsonl'), 'utf8').split('\n')) if (line.startsWith('{')) orderNo = Math.max(orderNo, Number(JSON.parse(line).number) || 0)
    } catch {
      // замовлень ще немає
    }
  }
  return ++orderNo
}

async function readBody(req, limit = 64 * 1024) {
  let size = 0
  const parts = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('too big')
    parts.push(chunk)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')
}

startCatalog()

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const p = decodeURIComponent(url.pathname)

    if (p.startsWith('/static/')) {
      const file = path.normalize(path.join(PUBLIC, p.slice('/static/'.length)))
      if (!file.startsWith(PUBLIC + path.sep) || !existsSync(file) || !statSync(file).isFile()) return send(req, res, 404, 'Not found', 'text/plain')
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'public, max-age=86400', ...SECURITY })
      return createReadStream(file).pipe(res)
    }
    if (p === '/health') return json(req, res, 200, { ok: true, items: catalog().items.size, syncedAt: catalog().syncedAt, error: catalog().error })
    if (p === '/robots.txt') return send(req, res, 200, 'User-agent: *\nAllow: /\nDisallow: /cart\nDisallow: /checkout\n', 'text/plain')

    // підказки пошуку: /api/suggest?q= → до 6 товарів і 3 категорій, що підходять
    if (p === '/api/suggest') {
      const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 100)
      if (q.length < 2 || !catalog().items.size) return json(req, res, 200, { items: [], cats: [], total: 0 })
      const idx = getIndex()
      const found = cardsIn(null, { q })
      const words = q.toLocaleLowerCase('uk').split(/\s+/).filter(Boolean)
      const cats = [...idx.bySlug.values()]
        .filter((n) => words.every((w) => n.name.toLocaleLowerCase('uk').includes(w)))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3)
        .map((n) => ({ slug: n.slug, name: n.name, path: n.parent?.path ? n.parent.path : '', count: n.count }))
      const items = found.slice(0, 6).map((c) => ({ id: c.id, name: c.name, priceMin: c.priceMin, priceMax: c.priceMax, currency: c.currency, photo: c.photo, stock: c.stock, group: c.node?.name ?? '' }))
      return json(req, res, 200, { items, cats, total: found.length })
    }
    // товари для кошика: /api/items?ids=a,b
    if (p === '/api/items') {
      const ids = String(url.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 100)
      const items = ids.map((id) => catalog().items.get(id)).filter(Boolean).map((i) => ({ id: i.id, name: i.name, price: i.price, stock: i.stock, photo: i.photos?.[0] ?? null }))
      return json(req, res, 200, { items })
    }
    // замовлення: { name, phone, comment, lines: [{ id, qty }] }
    if (p === '/api/order' && req.method === 'POST') {
      const body = await readBody(req)
      const firstName = String(body.firstName ?? '').trim().slice(0, 40)
      const lastName = String(body.lastName ?? '').trim().slice(0, 40)
      const name = [firstName, lastName].filter(Boolean).join(' ') || String(body.name ?? '').trim().slice(0, 80)
      const phone = String(body.phone ?? '').replace(/[^\d+]/g, '').slice(0, 16)
      const digits = phone.replace(/\D/g, '')
      if (!name) return json(req, res, 400, { error: 'Вкажіть ім’я й прізвище', field: 'firstName' })
      if (!/^(380|0)\d{9}$/.test(digits.startsWith('380') ? digits : digits.replace(/^8/, ''))) return json(req, res, 400, { error: 'Вкажіть номер телефону повністю: +380 XX XXX XX XX', field: 'phone' })
      const deliveryType = body.deliveryType === 'pickup' ? 'pickup' : 'np'
      const city = String(body.city ?? '').trim().slice(0, 60)
      const branch = String(body.branch ?? '').trim().slice(0, 80)
      if (deliveryType === 'np' && !city) return json(req, res, 400, { error: 'Вкажіть місто', field: 'city' })
      if (deliveryType === 'np' && !branch) return json(req, res, 400, { error: 'Вкажіть відділення або поштомат', field: 'branch' })
      const lines = (Array.isArray(body.lines) ? body.lines : [])
        .slice(0, 100)
        .map((l) => ({ item: catalog().items.get(String(l.id)), qty: Math.min(9999, Math.max(1, Math.floor(Number(l.qty) || 1))) }))
        .filter((l) => l.item)
      if (!lines.length) return json(req, res, 400, { error: 'Кошик порожній' })
      const delivery = deliveryType === 'pickup' ? 'Самовивіз з магазину' : `Нова пошта: ${city}, ${branch}`
      const payment = 'cod'
      const comment = String(body.comment ?? '').trim().slice(0, 500)
      const useBonus = body.useBonus === true || body.useBonus === '1'
      const localNo = nextOrderNumber()
      // замовлення — у EBox (сторінка «Замовлення», резерв товару); не вийшло (ключ лише для каталогу, немає зв’язку) — лишаємо в себе
      let ebox = null
      let eboxError = null
      try {
        ebox = await sendOrder({ customer: { name, phone }, lines: lines.map(({ item, qty }) => ({ id: item.id, qty })), delivery, payment, comment, useBonus, externalId: `site-${localNo}` })
      } catch (err) {
        eboxError = err.message
        console.error('order → EBox:', err.message)
      }
      const order = {
        number: ebox?.number ?? localNo,
        local: localNo,
        ebox: ebox ? { id: ebox.id, number: ebox.number } : null,
        eboxError,
        at: new Date().toISOString(),
        name,
        phone,
        delivery,
        payment,
        comment,
        useBonus,
        lines: lines.map(({ item, qty }) => ({ id: item.id, name: item.name, sku: item.sku, code: item.code, qty, price: item.price?.amount ?? null, currency: item.price?.currency ?? 'UAH' })),
      }
      order.total = order.lines.reduce((s, l) => s + (l.price ?? 0) * l.qty, 0)
      mkdirSync(DATA_DIR, { recursive: true })
      appendFileSync(path.join(DATA_DIR, 'shop-orders.jsonl'), JSON.stringify(order) + '\n')
      console.log(`order #${order.number}${ebox ? ' (EBox)' : ' (лише на сайті)'}: ${order.lines.length} поз., ${order.total} UAH`)
      return json(req, res, 200, { number: order.number, phone: store.phone, bonus: ebox?.bonus?.willAccrue ?? 0, delivery, total: order.total })
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, 'Method not allowed', 'text/plain')
    if (!catalog().items.size) return waiting(req, res)
    const idx = getIndex()
    const pageNo = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1))

    if (p === '/' || p === '') {
      const inStock = idx.cards.filter((c) => c.stock > 0).slice(0, 24)
      return page(req, res, 200, { body: homePage({ root: idx.root, inStock }) })
    }
    if (p === '/cart') return page(req, res, 200, { title: 'Кошик', solo: true, body: cartPage({ bonus: catalog().settings?.bonus }) })
    if (p === '/checkout') return page(req, res, 200, { title: 'Оформлення замовлення', solo: true, body: checkoutPage({ bonus: catalog().settings?.bonus }) })
    if (p === '/search') {
      const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 100)
      const cards = q ? cardsIn(null, { q }) : []
      return page(req, res, 200, { title: q ? `Пошук: ${q}` : 'Пошук', q, body: listPage({ node: null, cards, page: pageNo, per: PER, title: q ? `Пошук: «${q}»` : 'Пошук', q, base: `/search?q=${encodeURIComponent(q)}` }) })
    }
    if (p.startsWith('/c/')) {
      const node = idx.bySlug.get(p.slice(3).replace(/\/+$/, ''))
      if (!node) return page(req, res, 404, { title: 'Категорію не знайдено', body: `<div class="empty panel"><b>Такої категорії немає</b><a class="pill" href="/">До каталогу</a></div>` })
      const cards = cardsIn(node)
      return page(req, res, 200, { title: node.name, description: `${node.path}: ${cards.length} товарів`, node, body: listPage({ node, cards, page: pageNo, per: PER, title: node.name, base: `/c/${node.slug}` }) })
    }
    if (p.startsWith('/p/')) {
      const item = catalog().items.get(p.slice(3))
      const card = item && idx.byItem.get(item.id)
      if (!card) return page(req, res, 404, { title: 'Товар не знайдено', body: `<div class="empty panel"><b>Товару вже немає</b><a class="pill" href="/">До каталогу</a></div>` })
      return page(req, res, 200, { title: item.name, description: `${item.name} — ${item.group?.path ?? ''}`, node: card.node, body: productPage({ card, item, node: card.node }) })
    }
    return page(req, res, 404, { title: 'Сторінку не знайдено', body: `<div class="empty panel"><b>Сторінку не знайдено</b><a class="pill" href="/">На головну</a></div>` })
  } catch (err) {
    console.error(err)
    if (!res.headersSent) send(req, res, 500, 'Помилка сервера', 'text/plain; charset=utf-8')
  }
}).listen(PORT, () => console.log(`${store.name}: http://localhost:${PORT}`))
