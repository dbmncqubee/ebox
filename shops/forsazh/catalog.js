/**
 * Каталог магазину — копія товарів з EBox у пам’яті (і на диску, щоб після перезапуску сайт одразу показував товари).
 * Перший раз — GET /catalog, далі кожні кілька секунд GET /changes?since=<cursor>: приходять лише змінені товари.
 * Покупці отримують сторінки з цієї копії — миттєво, без запитів до EBox.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const API = (process.env.EBOX_API_URL || 'https://ebox-web-production.up.railway.app/api/v1').replace(/\/+$/, '')
const KEY = process.env.EBOX_API_KEY || ''
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data')
const CACHE = path.join(DATA_DIR, 'ebox-catalog-v1.json')
const EVERY = Math.max(2, Number(process.env.EBOX_SYNC_SECONDS) || 5) * 1000

const state = { items: new Map(), cursor: 0, network: null, settings: null, syncedAt: 0, error: null, version: 0 }
let index = null

export const catalog = () => state

async function api(route) {
  const res = await fetch(API + route, { headers: { Authorization: `Bearer ${KEY}`, 'Accept-Encoding': 'gzip' }, signal: AbortSignal.timeout(30000) })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`)
  return json
}

/** Замовлення в EBox (POST /orders; ключ «Каталог, замовлення й бонуси»). → відповідь EBox або помилка зі status. */
export async function sendOrder(body) {
  const res = await fetch(API + '/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw Object.assign(new Error(json?.error || `HTTP ${res.status}`), { status: res.status })
  return json
}

function save() {
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    writeFileSync(CACHE, JSON.stringify({ items: [...state.items.values()], cursor: state.cursor, network: state.network, settings: state.settings }))
  } catch (err) {
    console.error('catalog cache:', err.message)
  }
}

function loadCache() {
  try {
    const saved = JSON.parse(readFileSync(CACHE, 'utf8'))
    state.items = new Map(saved.items.map((i) => [i.id, i]))
    state.cursor = saved.cursor
    state.network = saved.network
    state.settings = saved.settings
    changed()
    console.log(`catalog: з диска ${state.items.size} товарів`)
  } catch {
    // кешу ще немає — перший запуск
  }
}

function changed() {
  state.version++
  index = null
}

async function full() {
  const data = await api('/catalog')
  state.items = new Map(data.items.map((i) => [i.id, i]))
  state.cursor = data.cursor
  state.network = data.network
  state.settings = data.settings
  changed()
  save()
  console.log(`catalog: ${state.items.size} товарів, cursor ${state.cursor}`)
}

// після запуску — один раз увесь каталог: оновлені налаштування (бонуси, точка залишків, новий ключ); до того сторінки — з копії на диску
let fresh = false
async function tick() {
  try {
    if (!state.cursor || !fresh) {
      await full()
      fresh = true
    }
    else {
      const ch = await api(`/changes?since=${state.cursor}`)
      if (ch.resync) await full()
      else if (ch.items.length || ch.removed.length) {
        for (const item of ch.items) state.items.set(item.id, item)
        for (const id of ch.removed) state.items.delete(id)
        state.cursor = ch.cursor
        changed()
        save()
      } else state.cursor = ch.cursor
    }
    state.syncedAt = Date.now()
    state.error = null
  } catch (err) {
    state.error = err.message
    console.error('catalog sync:', err.message)
  } finally {
    setTimeout(tick, EVERY)
  }
}

export function startCatalog() {
  if (!KEY) console.error('EBOX_API_KEY не задано — товари не завантажуються')
  loadCache()
  tick()
}

/* ---------- покажчики для сторінок ---------- */

const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ye', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'yi', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'yu', я: 'ya', '’': '', "'": '' }
export const slug = (text) =>
  String(text)
    .toLowerCase()
    .split('')
    .map((c) => TRANSLIT[c] ?? c)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)

/**
 * Дерево категорій (з шляхів груп «Розділ / Підрозділ / Вид»), картки (варіанти одного товару — одна картка) і пошук.
 * Будується раз після кожної зміни каталогу.
 */
export function getIndex() {
  if (index) return index
  const root = { name: '', path: '', slug: '', children: new Map(), count: 0, inStock: 0 }
  const cards = new Map() // ключ картки → { key, items, group }
  for (const item of state.items.values()) {
    const key = item.variant?.groupId ? `v:${item.variant.groupId}` : item.id
    const card = cards.get(key) ?? { key, items: [] }
    card.items.push(item)
    cards.set(key, card)
  }
  for (const card of cards.values()) {
    const first = card.items[0]
    card.name = first.variant ? first.variant.base : first.name
    card.stock = card.items.reduce((s, i) => s + (i.stock > 0 ? i.stock : 0), 0)
    const prices = card.items.map((i) => i.price?.amount).filter((p) => p > 0)
    card.priceMin = prices.length ? Math.min(...prices) : null
    card.priceMax = prices.length ? Math.max(...prices) : null
    card.currency = first.price?.currency || 'UAH'
    card.photo = card.items.find((i) => i.photos?.length)?.photos[0] ?? null
    card.groupPath = first.group?.path ?? 'Інше'
    card.id = first.variant ? first.id : first.id
    card.search = (card.name + ' ' + card.items.map((i) => [i.name, i.sku, i.code].filter(Boolean).join(' ')).join(' ')).toLowerCase()
    // у дерево
    let node = root
    node.count++
    if (card.stock > 0) node.inStock++
    const parts = card.groupPath.split(' / ')
    let p = ''
    for (const part of parts) {
      p = p ? `${p} / ${part}` : part
      let child = node.children.get(part)
      if (!child) {
        child = { name: part, path: p, slug: (node.slug ? node.slug + '/' : '') + slug(part), children: new Map(), count: 0, inStock: 0, parent: node }
        node.children.set(part, child)
      }
      child.count++
      if (card.stock > 0) child.inStock++
      node = child
    }
    card.node = node
  }
  const bySlug = new Map()
  const walk = (n) => {
    if (n.slug) bySlug.set(n.slug, n)
    n.list = [...n.children.values()].sort((a, b) => a.name.localeCompare(b.name, 'uk'))
    n.list.forEach(walk)
  }
  walk(root)
  const byItem = new Map()
  for (const card of cards.values()) for (const i of card.items) byItem.set(i.id, card)
  index = { root, bySlug, cards: [...cards.values()], byItem }
  return index
}

/** Картки в категорії (з підкатегоріями): спершу ті, що в наявності, далі за назвою. */
export function cardsIn(node, { q = '' } = {}) {
  const { cards } = getIndex()
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const prefix = node?.path ? node.path : ''
  return cards
    .filter((c) => !prefix || c.groupPath === prefix || c.groupPath.startsWith(prefix + ' / '))
    .filter((c) => words.every((w) => c.search.includes(w)))
    .sort((a, b) => (b.stock > 0) - (a.stock > 0) || a.name.localeCompare(b.name, 'uk'))
}
