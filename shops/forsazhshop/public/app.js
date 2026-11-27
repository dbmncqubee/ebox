/**
 * forsazhshop — сторінки магазину (без збирання, звичайний JS).
 * Каталог береться з сервера магазину (/api/catalog), зміни — наживо (/api/events).
 * Кошик — у браузері (localStorage), без входу; улюблені й «Мої замовлення» — після входу за телефоном.
 */

/* ---------- дрібниці ---------- */

const $ = (sel, el = document) => el.querySelector(sel)
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)]
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return many
  if (b === 1) return one
  if (b >= 2 && b <= 4) return few
  return many
}
const numFmt = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 })
const money = (n) => `${numFmt.format(n)} ₴`
const qtyFmt = (n) => new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 }).format(n)
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key)
      return v == null ? fallback : JSON.parse(v)
    } catch {
      return fallback
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {}
  },
}

const PATHS = {
  heart: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/>',
  bag: '<path d="M6 7h12l-1 13H7L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  photo: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
}
const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`
const NO_PHOTO = `<div class="no-photo">${icon('photo')}</div>`
window.__noPhoto = NO_PHOTO
const img = (src, alt, eager = false) =>
  src ? `<img src="${esc(src)}" alt="${esc(alt)}" ${eager ? '' : 'loading="lazy"'} decoding="async" onerror="this.outerHTML=window.__noPhoto">` : NO_PHOTO

async function api(path, body, method) {
  const res = await fetch(path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data?.error?.message || 'Не вдалося. Перевірте інтернет і спробуйте ще раз')
    Object.assign(err, { status: res.status, field: data?.error?.field, code: data?.error?.code, problems: data?.error?.problems })
    throw err
  }
  return data
}

/* ---------- стан ---------- */

const S = {
  loaded: false,
  shop: { name: '' },
  network: null,
  groups: [],
  groupById: new Map(),
  products: new Map(),
  items: new Map(), // id у кошику → { card, variant }
  counts: new Map(),
  version: -1,
  status: 'starting',
  user: null,
  customer: null, // покупець з «Покупців» EBox: ім’я, пошта, бонуси, улюблені, адреси
  favorites: new Set(),
  cart: store.get('forsazhshop.cart', []).filter((l) => l && typeof l.id === 'string' && l.qty > 0),
}

/** Ціна 0 — у програмі не задана: показуємо «Ціну уточнюйте» й не продаємо за нуль. */
function fixPrices(card) {
  const ok = (p) => (p && p.amount > 0 ? p : null)
  if (card.type === 'variants') {
    for (const v of card.variants ?? []) v.price = ok(v.price)
    const amounts = (card.variants ?? []).map((v) => v.price?.amount).filter((a) => a > 0)
    card.price = amounts.length ? { from: Math.min(...amounts), to: Math.max(...amounts), currency: 'UAH' } : null
  } else card.price = ok(card.price)
  return card
}

function indexCatalog() {
  S.groupById = new Map(S.groups.map((g) => [g.id, g]))
  S.items = new Map()
  for (const card of S.products.values()) {
    if (card.type === 'variants') for (const v of card.variants ?? []) S.items.set(v.id, { card, variant: v })
    else S.items.set(card.id, { card, variant: null })
  }
  // кількість товарів у групі — разом із підгрупами
  const counts = new Map()
  for (const card of S.products.values()) {
    for (let g = S.groupById.get(card.group?.id); g; g = S.groupById.get(g.parentId)) counts.set(g.id, (counts.get(g.id) ?? 0) + 1)
  }
  S.counts = counts
}

async function loadCatalog() {
  const data = await api('/api/catalog')
  S.shop = data.shop ?? { name: '' }
  S.network = data.network
  S.groups = data.groups ?? []
  S.products = new Map((data.products ?? []).map((p) => [p.id, fixPrices(p)]))
  S.version = data.version
  S.status = data.status
  S.loaded = true
  indexCatalog()
  paintChrome()
}

function listen() {
  const es = new EventSource('/api/events')
  es.addEventListener('hello', (e) => {
    const d = JSON.parse(e.data)
    S.status = d.status
    if (d.version !== S.version) loadCatalog().then(() => render({ live: true })).catch(() => {})
    else paintChrome()
  })
  es.addEventListener('changes', (e) => {
    const d = JSON.parse(e.data)
    if (d.version !== S.version + 1) return void loadCatalog().then(() => render({ live: true })).catch(() => {})
    S.version = d.version
    for (const id of d.removed ?? []) S.products.delete(id)
    for (const card of d.products ?? []) S.products.set(card.id, fixPrices(card))
    indexCatalog()
    render({ live: true, changed: new Set([...(d.products ?? []).map((p) => p.id), ...(d.removed ?? [])]) })
  })
  es.addEventListener('reload', () => loadCatalog().then(() => render({ live: true })).catch(() => {}))
  es.addEventListener('status', (e) => {
    S.status = JSON.parse(e.data).status
    paintChrome()
  })
  es.onerror = () => {
    if (S.status === 'live') {
      S.status = 'reconnecting'
      paintChrome()
    }
  }
}

/* ---------- кошик (на цьому пристрої, без входу) ---------- */

function saveCart() {
  store.set('forsazhshop.cart', S.cart)
  paintCounts()
}
const maxQty = (it) => (it?.stock?.quantity != null ? it.stock.quantity : 999)
const isDecimal = (card) => ['kg', 'g', 'l', 'ml', 'm', 'cm', 'm2', 'm3'].includes(card?.unit?.code)
function cartQty(id) {
  return S.cart.find((l) => l.id === id)?.qty ?? 0
}
function addToCart(id, qty = 1) {
  const found = S.items.get(id)
  if (!found) return
  const it = found.variant ?? found.card
  const line = S.cart.find((l) => l.id === id)
  const next = Math.min(maxQty(it), (line?.qty ?? 0) + qty)
  if (line) line.qty = next
  else S.cart.push({ id, qty: next })
  saveCart()
  const capped = (line?.qty ?? 0) !== next - qty && next === maxQty(it)
  toast(
    `${icon('check')}<span>${capped ? `У кошику — усе, що є: ${qtyFmt(next)} ${esc(found.card.unit?.name ?? 'шт')}` : 'Додано в кошик'}</span><a class="btn" href="/cart" data-link>Перейти до кошика</a>`
  )
}
function setQty(id, qty) {
  const line = S.cart.find((l) => l.id === id)
  if (!line) return
  const found = S.items.get(id)
  const q = found && !isDecimal(found.card) ? Math.floor(qty) : Math.round(qty * 1000) / 1000
  if (!(q > 0)) return removeLine(id)
  line.qty = found ? Math.min(q, maxQty(found.variant ?? found.card)) : q
  saveCart()
}
function removeLine(id) {
  S.cart = S.cart.filter((l) => l.id !== id)
  saveCart()
}
window.addEventListener('storage', (e) => {
  if (e.key === 'forsazhshop.cart') {
    S.cart = store.get('forsazhshop.cart', [])
    paintCounts()
    if (['cart', 'checkout'].includes(route().name)) render({ live: true })
  }
})

/** Рядки кошика з поточного каталогу (ціни й наявність — свіжі). */
function cartLines() {
  return S.cart.map((l) => {
    const found = S.items.get(l.id)
    if (!found) return { ...l, missing: true }
    const it = found.variant ?? found.card
    const price = it.price?.amount ?? null
    let problem = null
    if (it.stock?.status === 'out_of_stock') problem = 'Немає в наявності'
    else if (price == null) problem = 'Ціну уточнюйте — оформити не вийде'
    else if (it.stock?.quantity != null && l.qty > it.stock.quantity) problem = `В наявності лише ${qtyFmt(it.stock.quantity)} ${found.card.unit?.name ?? 'шт'}`
    return { ...l, card: found.card, variant: found.variant, it, price, sum: price == null ? 0 : Math.round(price * l.qty * 100) / 100, problem }
  })
}

/* ---------- улюблені (після входу) ---------- */

async function toggleFav(cardId) {
  if (!S.user) {
    try {
      sessionStorage.setItem('forsazhshop.pendingFav', cardId)
    } catch {}
    return navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}&why=fav`)
  }
  // покупця в EBox ще немає — спершу ім’я (крок входу)
  if (!S.customer) return navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
  const on = S.favorites.has(cardId)
  // одразу на екрані, потім — на сервер
  if (on) S.favorites.delete(cardId)
  else S.favorites.add(cardId)
  paintFavButtons(cardId)
  paintCounts()
  try {
    const data = await api(on ? '/api/favorites/remove' : '/api/favorites', { id: cardId })
    S.favorites = new Set(data.favorites)
    if (!on) toast(`${icon('heart', 'fav-on')}<span>Додано в улюблені</span><a class="btn" href="/favorites" data-link>Улюблені</a>`)
  } catch (err) {
    if (on) S.favorites.add(cardId)
    else S.favorites.delete(cardId)
    if (err.status === 401) {
      S.user = null
      return toggleFav(cardId)
    }
    toast(esc(err.message))
  }
  paintFavButtons(cardId)
  paintCounts()
  if (route().name === 'favorites') render({ live: true })
}
function paintFavButtons(cardId) {
  for (const b of $$(`[data-action="fav"][data-id="${CSS.escape(cardId)}"]`)) {
    const on = S.favorites.has(cardId)
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', String(on))
    b.setAttribute('aria-label', on ? 'Прибрати з улюблених' : 'В улюблені')
    if (b.dataset.label) b.querySelector('span').textContent = on ? 'В улюблених' : 'В улюблені'
  }
}

/* ---------- шапка, підвал, сповіщення ---------- */

function paintCounts() {
  const n = S.cart.length
  $('#cartCount').textContent = n ? String(n) : ''
  $('#favCount').textContent = S.user && S.favorites.size ? String(S.favorites.size) : ''
  const acc = $('#accountBtn')
  acc.setAttribute('aria-label', S.user ? 'Мій кабінет' : 'Вхід')
  acc.title = S.user ? `Мій кабінет · ${S.user.phone}` : 'Вхід'
}

function paintTheme() {
  const dark = document.documentElement.dataset.theme === 'dark'
  $('#themeBtn').innerHTML = icon(dark ? 'sun' : 'moon')
  $('#themeBtn').setAttribute('aria-label', dark ? 'Світла тема' : 'Темна тема')
  $('#themeBtn').title = dark ? 'Світла тема' : 'Темна тема'
  $('meta[name="theme-color"]').content = dark ? '#000000' : '#fafafa'
}

function paintChrome() {
  const name = S.shop.name || 'Інтернет-магазин'
  $('#shopName').textContent = name
  $('.logo-mark').textContent = (name.trim()[0] || 'F').toUpperCase()
  paintFooter(name)
  const note = !S.products.size && S.loaded && S.status !== 'live' ? 'Каталог тимчасово недоступний — спробуйте за кілька хвилин.' : ''
  $('#statusNote').innerHTML = note ? `<div class="status-note"><div>${note}</div></div>` : ''
  paintCounts()
}

/* ---------- підвал: контакти й графік (дані власника 2026-11-26) ---------- */

const CONTACTS = {
  phone: '+380755053703',
  // графік: щодня 8:00–15:00, понеділок — вихідний (0 — неділя … 6 — субота)
  open: '08:00',
  close: '15:00',
  daysOff: [1],
}
const DAY_NAMES = ['неділя', 'понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота']
const hm = (t) => t.replace(/^0/, '')

/** Чи відчинено зараз — за київським часом. */
function openNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  )
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday)
  const now = `${parts.hour}:${parts.minute}`
  return !CONTACTS.daysOff.includes(day) && now >= CONTACTS.open && now < CONTACTS.close
}

function paintFooter(name) {
  const stores = (S.network?.places ?? []).filter((p) => p.type === 'store')
  const open = openNow()
  const cap = (t) => t[0].toUpperCase() + t.slice(1)
  const off = cap(CONTACTS.daysOff.map((d) => DAY_NAMES[d]).join(', '))
  // робочі дні по черзі з понеділка: «Вівторок – неділя»
  const work = [1, 2, 3, 4, 5, 6, 0].filter((d) => !CONTACTS.daysOff.includes(d))
  const days = work.length === 7 ? 'Щодня' : cap(`${DAY_NAMES[work[0]]} – ${DAY_NAMES[work.at(-1)]}`)
  // компактний підвал (рішення власника 2026-11-27): один рядок — назва, телефон, графік, магазин, ©
  $('#foot').innerHTML = `
    <div class="foot-row">
      <a href="/" class="foot-brand"><span class="logo-mark">${esc((name.trim()[0] || 'F').toUpperCase())}</span><span>${esc(name)}</span></a>
      <a class="foot-item foot-link" href="tel:${CONTACTS.phone}">${icon('phone')}<span>${esc(fmtPhone(CONTACTS.phone))}</span></a>
      <span class="foot-item">${icon('clock')}<span>${days} ${hm(CONTACTS.open)}–${hm(CONTACTS.close)} · ${off.toLowerCase()} — вихідний</span><span class="pill ${open ? 'open' : 'closed'}">${open ? 'Відчинено' : 'Зачинено'}</span></span>
      ${stores.map((p) => `<span class="foot-item">${icon('pin')}<span>${esc(p.name)}${p.address ? ` · <span class="muted">${esc(p.address)}</span>` : ''}</span></span>`).join('')}
      <span class="foot-copy">© ${new Date().getFullYear()} ${esc(name)}</span>
    </div>`
}

let toastTimer = null
function toast(html, ms = 3500) {
  clearTimeout(toastTimer)
  $('#toastHost').innerHTML = `<div class="toast" role="status">${html}</div>`
  toastTimer = setTimeout(() => ($('#toastHost').innerHTML = ''), ms)
}

/* ---------- маршрути ---------- */

function route() {
  const p = location.pathname
  const params = new URLSearchParams(location.search)
  if (p === '/' || p === '') return { name: 'catalog', params }
  let m
  if ((m = p.match(/^\/p\/([^/]+)$/))) return { name: 'product', id: decodeURIComponent(m[1]), params }
  const name = { '/cart': 'cart', '/checkout': 'checkout', '/login': 'login', '/favorites': 'favorites', '/account': 'account' }[p.replace(/\/+$/, '')]
  return { name: name ?? 'notfound', params }
}

function navigate(url, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
  render()
  if (!replace) window.scrollTo(0, 0)
}
window.addEventListener('popstate', () => render())

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]')
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return
  const href = a.getAttribute('href')
  if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/api/')) return
  e.preventDefault()
  closeDrawer()
  $('#toastHost').innerHTML = ''
  navigate(href)
})

let leaveView = null
function render(opts = {}) {
  const r = route()
  const view = $('#view')
  if (!opts.live) {
    leaveView?.()
    leaveView = null
  }
  // поки людина заповнює форму — живі зміни каталогу її не перемальовують
  if (opts.live && ['checkout', 'login', 'account'].includes(r.name)) return
  // змінились окремі товари — перемальовуємо лише те, чого це стосується (кнопки під курсором не «зникають»)
  if (opts.changed) {
    if (r.name === 'product' && !opts.changed.has(P.id)) return
    if (r.name === 'cart' && !cartLines().some((l) => l.missing || opts.changed.has(l.card.id))) return
    if (r.name === 'catalog' || r.name === 'favorites') {
      for (const id of opts.changed) {
        const el = view.querySelector(`[data-card="${CSS.escape(id)}"]`)
        const card = S.products.get(id)
        if (el && card) el.outerHTML = cardHtml(card)
        else if (el) el.remove()
      }
      return
    }
  }
  syncSearch(r)
  const views = { catalog: viewCatalog, product: viewProduct, cart: viewCart, checkout: viewCheckout, login: viewLogin, favorites: viewFavorites, account: viewAccount, notfound: viewNotFound }
  views[r.name](view, r, opts)
}
const setTitle = (t) => (document.title = t ? `${t} — ${S.shop.name || 'Інтернет-магазин'}` : S.shop.name || 'Інтернет-магазин')

/* ---------- пошук у шапці ---------- */

function syncSearch(r) {
  const q = $('#q')
  if (document.activeElement !== q) q.value = r.name === 'catalog' ? r.params.get('q') ?? '' : ''
  $('#qClear').hidden = !q.value
}
let searchTimer = null
$('#q').addEventListener('input', () => {
  $('#qClear').hidden = !$('#q').value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => applySearch(), 150)
})
$('#q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    clearTimeout(searchTimer)
    applySearch()
    $('#q').blur()
  }
})
$('#qClear').addEventListener('click', () => {
  $('#q').value = ''
  applySearch()
  $('#q').focus()
})
function applySearch() {
  const q = $('#q').value.trim()
  const r = route()
  const params = r.name === 'catalog' ? new URLSearchParams(location.search) : new URLSearchParams()
  if (q) params.set('q', q)
  else params.delete('q')
  params.delete('page')
  const url = '/' + (params.size ? `?${params}` : '')
  if (r.name === 'catalog') {
    history.replaceState(null, '', url)
    render({ keepScroll: true })
  } else navigate(url)
}

/* ---------- тема ---------- */

$('#themeBtn').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  try {
    localStorage.setItem('forsazhshop.theme', next)
  } catch {}
  paintTheme()
})

/* ---------- випадний список (як Select у програмі: меню з тінню, пункти 36px, галочка біля вибраного) ---------- */

function selectHtml(action, value, options, label) {
  const current = options.find(([v]) => v === value) ?? options[0]
  return `<div class="select" data-select="${esc(action)}" data-value="${esc(current[0])}">
    <button class="select-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}"><span>${esc(current[1])}</span>${icon('down')}</button>
    <div class="menu" role="listbox" hidden>${options
      .map(([v, text]) => `<button type="button" role="option" class="menu-item" data-v="${esc(v)}" aria-selected="${v === current[0]}"><span>${esc(text)}</span>${v === current[0] ? icon('check') : ''}</button>`)
      .join('')}</div>
  </div>`
}
function closeSelects(except) {
  for (const box of $$('.select')) {
    if (box === except) continue
    $('.menu', box).hidden = true
    $('.select-trigger', box).setAttribute('aria-expanded', 'false')
  }
}
document.addEventListener('click', (e) => {
  const trigger = e.target.closest('.select-trigger')
  const item = e.target.closest('.select .menu-item')
  if (trigger) {
    const box = trigger.closest('.select')
    const menu = $('.menu', box)
    closeSelects(box)
    menu.hidden = !menu.hidden
    trigger.setAttribute('aria-expanded', String(!menu.hidden))
    if (!menu.hidden) ($('[aria-selected="true"]', menu) ?? $('.menu-item', menu))?.focus()
    return
  }
  if (item) {
    const box = item.closest('.select')
    closeSelects()
    if (item.dataset.v !== box.dataset.value) onSelect(box.dataset.select, item.dataset.v)
    return
  }
  closeSelects()
})
document.addEventListener('keydown', (e) => {
  const menu = e.target.closest?.('.select .menu')
  if (e.key === 'Escape' && $$('.select .menu').some((m) => !m.hidden)) {
    const open = $$('.select .menu').find((m) => !m.hidden)
    closeSelects()
    $('.select-trigger', open.closest('.select')).focus()
    return
  }
  if (!menu || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
  e.preventDefault()
  const items = $$('.menu-item', menu)
  const i = items.indexOf(document.activeElement)
  items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus()
})
function onSelect(action, value) {
  if (action === 'sort') setParam('sort', value === 'name' ? '' : value)
}

/* ---------- шторка груп (телефон) ---------- */

$('#groupsBtn').addEventListener('click', openDrawer)
function openDrawer() {
  const r = route()
  const d = $('#drawer')
  d.innerHTML = `<div class="shade" data-close></div><div class="panel" role="dialog" aria-label="Групи товарів">
    <div class="panel-head"><div class="section-title" style="margin:0">Групи</div><button class="btn icon" data-close aria-label="Закрити">${icon('x')}</button></div>
    ${groupsTree(r.name === 'catalog' ? r.params.get('g') : null)}</div>`
  d.classList.add('open')
  document.body.style.overflow = 'hidden'
}
function closeDrawer() {
  $('#drawer').classList.remove('open')
  $('#drawer').innerHTML = ''
  document.body.style.overflow = ''
}
$('#drawer').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) closeDrawer()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#drawer').classList.contains('open')) closeDrawer()
})

/* ---------- спільні шматки ---------- */

const STOCK_TEXT = { in_stock: 'Є в наявності', low_stock: 'Закінчується', out_of_stock: 'Немає в наявності' }
function stockHtml(stock, unit, { short = false } = {}) {
  if (!stock) return ''
  const qty = stock.quantity != null && stock.status !== 'out_of_stock' ? ` · ${qtyFmt(stock.quantity)} ${esc(unit?.name ?? 'шт')}` : ''
  const text = short && stock.status === 'out_of_stock' ? 'Немає' : STOCK_TEXT[stock.status] ?? ''
  return `<span class="stock ${esc(stock.status)}">${text}${qty}</span>`
}
function priceHtml(price, big = false) {
  if (!price) return `<span class="muted">Ціну уточнюйте</span>`
  let text
  if (price.from != null) text = price.from === price.to ? money(price.from) : `від ${money(price.from)}`
  else if (price.amount == null) return `<span class="muted">Ціну уточнюйте</span>`
  else text = money(price.amount)
  return `<span class="price ${big ? 'big' : ''}">${text}</span>`
}
const productUrl = (card, variantId) => `/p/${encodeURIComponent(card.id)}${variantId ? `?v=${encodeURIComponent(variantId)}` : ''}`
const favBtn = (card, extra = '') => {
  const on = S.favorites.has(card.id)
  return `<button class="btn icon ${on ? 'on' : ''} ${extra}" type="button" data-action="fav" data-id="${esc(card.id)}" aria-pressed="${on}" aria-label="${on ? 'Прибрати з улюблених' : 'В улюблені'}">${icon('heart')}</button>`
}

function cardHtml(card) {
  const url = productUrl(card)
  const variants = card.type === 'variants' ? card.variants?.length ?? 0 : 0
  const canAdd = card.type !== 'variants' && card.price?.amount != null && card.stock?.status !== 'out_of_stock'
  return `<article class="card surface" data-card="${esc(card.id)}">
    ${favBtn(card, 'fav-btn')}
    <a class="ph" href="${url}" tabindex="-1" aria-hidden="true">${img(card.photos?.[0], card.name)}</a>
    <div class="body">
      <a class="name" href="${url}" title="${esc(card.name)}">${esc(card.name)}</a>
      ${stockHtml(card.stock, card.unit, { short: true })}
      ${variants > 1 ? `<span class="small faint">${variants} ${plural(variants, 'варіант', 'варіанти', 'варіантів')}</span>` : ''}
      <div class="foot">
        ${priceHtml(card.price)}
        ${
          canAdd
            ? `<button class="btn icon" type="button" data-action="add" data-id="${esc(card.id)}" aria-label="У кошик" title="У кошик">${icon('bag')}</button>`
            : card.type === 'variants' && card.stock?.status !== 'out_of_stock'
              ? `<a class="btn icon" href="${url}" aria-label="Вибрати варіант" title="Вибрати варіант">${icon('chevron')}</a>`
              : ''
        }
      </div>
    </div>
  </article>`
}

function groupsTree(current) {
  const kids = new Map()
  for (const g of S.groups) {
    const k = g.parentId && S.groupById.has(g.parentId) ? g.parentId : null
    if (!kids.has(k)) kids.set(k, [])
    kids.get(k).push(g)
  }
  for (const list of kids.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'uk'))
  const params = (g) => {
    const p = new URLSearchParams(route().name === 'catalog' ? location.search : '')
    if (g) p.set('g', g)
    else p.delete('g')
    p.delete('page')
    return '/' + (p.size ? `?${p}` : '')
  }
  const branch = (parent, depth = 0) =>
    `<ul>${(kids.get(parent) ?? [])
      .filter((g) => S.counts.get(g.id))
      .map(
        (g) =>
          `<li><a class="group-link" href="${params(g.id)}" aria-current="${g.id === current}" style="--d:${depth}" title="${esc(g.name)}"><span class="name">${esc(g.name)}</span><span class="count">${S.counts.get(g.id)}</span></a>${branch(g.id, depth + 1)}</li>`
      )
      .join('')}</ul>`
  return `<nav class="groups-nav"><ul><li><a class="group-link" href="${params(null)}" aria-current="${!current}"><span class="name">Усі товари</span><span class="count">${S.products.size}</span></a></li></ul>${branch(null)}</nav>`
}

function skeleton(view) {
  view.innerHTML = `<div class="empty"><span class="muted">Завантажуємо каталог…</span></div>`
}

/* ---------- каталог ---------- */

function descendants(id) {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const g of S.groups) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) (out.add(g.id), (grew = true))
  }
  return out
}
function haystack(card) {
  if (card._hay) return card._hay
  const parts = [card.name, card.sku, card.barcode, card.group?.path, ...(card.specs ?? []).map((s) => `${s.name} ${s.value}`)]
  for (const v of card.variants ?? []) parts.push(v.name, v.sku, v.barcode, ...(v.options ?? []).map((o) => o.value))
  return (card._hay = parts.filter(Boolean).join(' ').toLowerCase().replace(/ё/g, 'е'))
}
const minPrice = (c) => (c.price?.from ?? c.price?.amount ?? Infinity)

function viewCatalog(view, r, opts) {
  if (!S.loaded) return skeleton(view)
  const g = r.params.get('g')
  const group = g ? S.groupById.get(g) : null
  const q = (r.params.get('q') ?? '').trim()
  const sort = r.params.get('sort') ?? 'name'
  const onlyStock = r.params.get('stock') === '1'
  let list = [...S.products.values()]
  if (group) {
    const ids = descendants(group.id)
    list = list.filter((c) => ids.has(c.group?.id))
  }
  if (q) {
    const words = q.toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean)
    list = list.filter((c) => words.every((w) => haystack(c).includes(w)))
  }
  if (onlyStock) list = list.filter((c) => c.stock?.status !== 'out_of_stock')
  const byName = (a, b) => a.name.localeCompare(b.name, 'uk')
  // те, що є, — вище того, чого немає
  const avail = (c) => (c.stock?.status === 'out_of_stock' ? 1 : 0)
  list.sort((a, b) => avail(a) - avail(b) || (sort === 'cheap' ? minPrice(a) - minPrice(b) : sort === 'dear' ? minPrice(b) - minPrice(a) : 0) || byName(a, b))
  const title = q ? `Пошук «${q}»` : group ? group.name : 'Усі товари'
  setTitle(q || group ? title : '')
  const pages = Math.max(1, Math.ceil(list.length / PAGE))
  const page = Math.min(pages, Math.max(1, Number.parseInt(r.params.get('page') ?? '1', 10) || 1))
  const shown = list.slice((page - 1) * PAGE, page * PAGE)
  const scroll = window.scrollY
  view.innerHTML = `<div class="catalog">
    <aside class="groups">${groupsTree(group?.id)}</aside>
    <section>
      ${group ? `<div class="crumbs"><a href="/">Каталог</a>${crumbs(group)}</div>` : ''}
      <div class="toolbar">
        <div class="grow"><h1 class="page-title">${esc(title)}</h1><div class="small muted">${list.length} ${plural(list.length, 'товар', 'товари', 'товарів')}</div></div>
        <label class="switch"><input type="checkbox" data-action="stock" ${onlyStock ? 'checked' : ''}>Лише в наявності</label>
        ${selectHtml('sort', sort, [['name', 'За назвою'], ['cheap', 'Спершу дешевші'], ['dear', 'Спершу дорожчі']], 'Порядок')}
      </div>
      ${
        list.length
          ? `<div class="grid">${shown.map(cardHtml).join('')}</div>
             ${pagerHtml(page, pages)}`
          : `<div class="empty surface">${icon('search')}<h2>${S.products.size ? 'Нічого не знайшли' : 'Товарів поки немає'}</h2>${
              q || onlyStock || group ? `<p class="muted">Спробуйте інше слово або приберіть фільтри</p><a class="btn" href="/">Усі товари</a>` : ''
            }</div>`
      }
    </section>
  </div>`
  if (opts.live || opts.keepScroll) window.scrollTo(0, scroll)
}
/* ---------- сторінки каталогу: «‹ Назад», номери, «Вперед ›» ---------- */

const PAGE = 48
function pageUrl(n) {
  const p = new URLSearchParams(location.search)
  if (n > 1) p.set('page', String(n))
  else p.delete('page')
  return '/' + (p.size ? `?${p}` : '')
}
/** Номери: перша, остання й дві поруч із поточною; між ними «…». */
function pageNumbers(page, pages) {
  const set = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages))
  if (page <= 3) [2, 3, 4].forEach((n) => n <= pages && set.add(n))
  if (page >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach((n) => n >= 1 && set.add(n))
  const out = []
  let prev = 0
  for (const n of [...set].sort((a, b) => a - b)) {
    if (n - prev > 1) out.push(null)
    out.push(n)
    prev = n
  }
  return out
}
function pagerHtml(page, pages) {
  if (pages <= 1) return ''
  const nav = (n, html, label, cls = '') =>
    n < 1 || n > pages
      ? `<span class="btn ${cls}" aria-disabled="true">${html}</span>`
      : `<a class="btn ${cls}" href="${pageUrl(n)}" aria-label="${label}">${html}</a>`
  return `<nav class="pager" aria-label="Сторінки">
    ${nav(page - 1, `${icon('back')}<span class="pager-text">Назад</span>`, 'Попередня сторінка', 'pager-step')}
    <div class="pager-pages">${pageNumbers(page, pages)
      .map((n) =>
        n == null
          ? '<span class="pager-gap" aria-hidden="true">…</span>'
          : n === page
            ? `<span class="btn on" aria-current="page">${n}</span>`
            : `<a class="btn" href="${pageUrl(n)}" aria-label="Сторінка ${n}">${n}</a>`
      )
      .join('')}</div>
    ${nav(page + 1, `<span class="pager-text">Вперед</span>${icon('chevron')}`, 'Наступна сторінка', 'pager-step')}
  </nav>`
}

function crumbs(group) {
  const chain = []
  for (let g = group; g; g = S.groupById.get(g.parentId)) chain.unshift(g)
  return chain.map((g) => `${icon('chevron')}<a href="/?g=${encodeURIComponent(g.id)}">${esc(g.name)}</a>`).join('')
}
function setParam(name, value) {
  const p = new URLSearchParams(location.search)
  if (value) p.set(name, value)
  else p.delete(name)
  p.delete('page')
  history.replaceState(null, '', '/' + (p.size ? `?${p}` : ''))
  render({ keepScroll: true })
}

/* ---------- картка товару ---------- */

let P = { id: null, sel: {}, photo: 0, qty: 1 }
const matches = (v, sel) => Object.entries(sel).every(([n, val]) => v.options.some((o) => o.name === n && o.value === val))
const fullSel = (v) => Object.fromEntries(v.options.map((o) => [o.name, o.value]))

function viewProduct(view, r) {
  if (!S.loaded) return skeleton(view)
  const card = S.products.get(r.id) ?? S.items.get(r.id)?.card
  if (!card) {
    setTitle('Товару немає')
    view.innerHTML = `<div class="empty surface">${icon('box')}<h2>Цього товару немає</h2><p class="muted">Можливо, його прибрали з продажу</p><a class="btn" href="/">До каталогу</a></div>`
    return
  }
  if (P.id !== card.id) {
    P = { id: card.id, sel: {}, photo: 0, qty: 1 }
    if (card.type === 'variants') {
      const want = r.params.get('v') ?? (S.items.get(r.id)?.variant?.id || null)
      const v = card.variants.find((x) => x.id === want) ?? card.variants.find((x) => x.stock?.status !== 'out_of_stock') ?? card.variants[0]
      if (v) P.sel = fullSel(v)
    }
  }
  const variant = card.type === 'variants' ? card.variants.find((v) => matches(v, P.sel) && v.options.length === Object.keys(P.sel).length) ?? null : null
  const it = card.type === 'variants' ? variant : card
  const photos = variant?.photos?.length ? [...variant.photos, ...(card.photos ?? []).filter((p) => !variant.photos.includes(p))] : card.photos ?? []
  if (P.photo >= photos.length) P.photo = 0
  setTitle(card.name)
  const places = S.network?.places ?? []
  const placeRows = (it?.stock?.places ?? [])
    .map((sp) => {
      const place = places.find((p) => p.id === sp.id)
      if (!place) return ''
      return `<div class="row place-row"><div><div>${esc(place.name)}</div>${place.address ? `<span class="sub">${esc(place.address)}</span>` : ''}</div><div class="v">${stockHtml(sp, card.unit)}</div></div>`
    })
    .join('')
  const canBuy = it && it.price?.amount != null && it.stock?.status !== 'out_of_stock'
  const inCart = it ? cartQty(it.id) : 0
  const max = maxQty(it)
  if (P.qty > max && max > 0) P.qty = max
  const options = (card.options ?? [])
    .map((a) => {
      const pills = a.values
        .map((val) => {
          const cand = card.variants.find((v) => matches(v, { ...P.sel, [a.name]: val }))
          const na = !cand || cand.stock?.status === 'out_of_stock'
          const on = P.sel[a.name] === val
          return `<button class="btn ${on ? 'on' : ''} ${na && !on ? 'na' : ''}" type="button" data-action="opt" data-name="${esc(a.name)}" data-value="${esc(val)}" aria-pressed="${on}">${esc(val)}</button>`
        })
        .join('')
      return `<div><div class="opt-name">${esc(a.name)}: <b>${esc(P.sel[a.name] ?? '—')}</b></div><div class="pills">${pills}</div></div>`
    })
    .join('')
  view.innerHTML = `
    <div class="crumbs"><a href="/">Каталог</a>${card.group && S.groupById.get(card.group.id) ? crumbs(S.groupById.get(card.group.id)) : ''}</div>
    <div class="product">
      <div class="gallery">
        <div class="main surface">${img(photos[P.photo], card.name, true)}</div>
        ${
          photos.length > 1
            ? `<div class="thumbs">${photos.map((src, i) => `<button type="button" data-action="photo" data-i="${i}" aria-current="${i === P.photo}" aria-label="Фото ${i + 1}">${img(src, '')}</button>`).join('')}</div>`
            : ''
        }
      </div>
      <div class="info">
        <div>
          <h1>${esc(card.name)}</h1>
          <div class="meta">
            ${(it ?? card).sku ? `<span>Артикул: ${esc((it ?? card).sku)}</span>` : ''}
            ${(it ?? card).barcode ? `<span>Штрихкод: ${esc((it ?? card).barcode)}</span>` : ''}
          </div>
        </div>
        <div>
          <div>${priceHtml(it ? it.price : card.price, true)}</div>
          <div style="margin-top:4px">${it ? stockHtml(it.stock, card.unit) : '<span class="muted small">Такого варіанту немає — виберіть інший</span>'}</div>
        </div>
        ${options}
        <div class="buy">
          ${
            canBuy
              ? `<div class="stepper">
                  <button class="bare" type="button" data-action="pqty" data-d="-1" aria-label="Менше">${icon('minus')}</button>
                  <input type="number" inputmode="${isDecimal(card) ? 'decimal' : 'numeric'}" min="1" ${max < 999 ? `max="${max}"` : ''} value="${P.qty}" data-action="pqty-input" aria-label="Кількість">
                  <button class="bare" type="button" data-action="pqty" data-d="1" aria-label="Більше">${icon('plus')}</button>
                </div>
                <button class="btn primary add" type="button" data-action="add" data-id="${esc(it.id)}" data-qty="1">${icon('bag')}Додати в кошик</button>`
              : `<button class="btn primary add" type="button" disabled>${it && it.price?.amount == null && it.stock?.status !== 'out_of_stock' ? 'Ціну уточнюйте' : 'Немає в наявності'}</button>`
          }
          <button class="btn ${S.favorites.has(card.id) ? 'on' : ''}" type="button" data-action="fav" data-id="${esc(card.id)}" data-label="1" aria-pressed="${S.favorites.has(card.id)}">${icon('heart')}<span>${S.favorites.has(card.id) ? 'В улюблених' : 'В улюблені'}</span></button>
        </div>
        ${inCart ? `<div class="small muted">У кошику: ${qtyFmt(inCart)} ${esc(card.unit?.name ?? 'шт')} · <a class="link" href="/cart">Перейти до кошика</a></div>` : ''}
        ${placeRows ? `<section class="surface block-list"><h2 class="section-title">Наявність у магазинах</h2><div class="rows">${placeRows}</div></section>` : ''}
        ${specsBlock(card.specs)}
      </div>
    </div>`
}

/**
 * «Характеристики» розділами, як у програмі EBox (рішення власника 2026-11-27): спершу без розділу, далі «Електрика»,
 * «Загальні», «Розміри», «Сумісність»… — сірий підзаголовок, під ним рядки «назва · значення». Порядок — як віддає EBox
 * (за абеткою); на всяк випадок сортуємо так само.
 */
const specCollator = new Intl.Collator('uk', { numeric: true, sensitivity: 'base' })
function specsBlock(specs) {
  if (!specs?.length) return ''
  const sorted = [...specs].sort(
    (a, b) => (a.group ? 1 : 0) - (b.group ? 1 : 0) || specCollator.compare(a.group ?? '', b.group ?? '') || specCollator.compare(a.name, b.name)
  )
  const sections = []
  for (const s of sorted) {
    const group = s.group ?? ''
    if (sections.at(-1)?.group === group) sections.at(-1).items.push(s)
    else sections.push({ group, items: [s] })
  }
  const rows = (items) => items.map((s) => `<div class="row"><div class="k">${esc(s.name)}</div><div class="v">${esc(s.value)}</div></div>`).join('')
  return `<section class="surface block-list specs"><h2 class="section-title">Характеристики</h2>${sections
    .map((sec) => `<div class="spec-section">${sec.group ? `<h3 class="spec-group">${esc(sec.group)}</h3>` : ''}<div class="rows">${rows(sec.items)}</div></div>`)
    .join('')}</section>`
}

/* ---------- кошик ---------- */

function lineHtml(l) {
  if (l.missing)
    return `<div class="line"><div class="ph">${NO_PHOTO}</div><div><div class="name">Товар прибрали з продажу</div><div class="warn">Його більше немає в каталозі</div></div>
      <div class="sum"><button class="btn icon" type="button" data-action="remove" data-id="${esc(l.id)}" aria-label="Прибрати">${icon('x')}</button></div></div>`
  const opts = l.variant ? l.variant.options.map((o) => `${esc(o.name)}: ${esc(o.value)}`).join(' · ') : ''
  const photo = l.variant?.photos?.[0] ?? l.card.photos?.[0]
  const url = productUrl(l.card, l.variant?.id)
  return `<div class="line" data-line="${esc(l.id)}">
    <a class="ph" href="${url}" tabindex="-1" aria-hidden="true">${img(photo, '')}</a>
    <div>
      <a class="name" href="${url}">${esc(l.card.name)}</a>
      ${opts ? `<div class="small muted">${opts}</div>` : ''}
      <div class="small muted">${l.price != null ? `${money(l.price)} / ${esc(l.card.unit?.name ?? 'шт')}` : ''}</div>
      ${l.problem ? `<div class="warn">${esc(l.problem)}</div>` : ''}
      <div class="controls">
        <div class="stepper">
          <button class="bare" type="button" data-action="qty" data-id="${esc(l.id)}" data-d="-1" aria-label="Менше">${icon('minus')}</button>
          <input type="number" inputmode="${isDecimal(l.card) ? 'decimal' : 'numeric'}" min="1" value="${l.qty}" data-action="qty-input" data-id="${esc(l.id)}" aria-label="Кількість">
          <button class="bare" type="button" data-action="qty" data-id="${esc(l.id)}" data-d="1" aria-label="Більше" ${l.qty >= maxQty(l.it) ? 'disabled' : ''}>${icon('plus')}</button>
        </div>
      </div>
    </div>
    <div class="sum">
      <span class="price">${l.price != null ? money(l.sum) : ''}</span>
      <button class="btn icon" type="button" data-action="remove" data-id="${esc(l.id)}" aria-label="Прибрати з кошика" title="Прибрати">${icon('x')}</button>
    </div>
  </div>`
}

function viewCart(view, r, opts) {
  setTitle('Кошик')
  if (!S.loaded) return skeleton(view)
  const lines = cartLines()
  if (!lines.length) {
    view.innerHTML = `<h1 class="page-title" style="margin-bottom:12px">Кошик</h1><div class="empty surface">${icon('bag')}<h2>Кошик порожній</h2><p class="muted">Додайте товари з каталогу — кошик збережеться на цьому пристрої, навіть якщо закрити браузер</p><a class="btn primary" href="/">До каталогу</a></div>`
    return
  }
  const total = lines.reduce((s, l) => s + (l.sum || 0), 0)
  const blocked = lines.some((l) => l.missing || l.problem)
  const count = lines.length
  const scroll = window.scrollY
  view.innerHTML = `<h1 class="page-title" style="margin-bottom:12px">Кошик</h1>
    <div class="cart">
      <div class="surface">${lines.map(lineHtml).join('')}</div>
      <aside class="summary surface">
        <div class="row" style="padding:0;box-shadow:none"><span class="muted">${count} ${plural(count, 'позиція', 'позиції', 'позицій')}</span><span>${money(total)}</span></div>
        <div class="total"><span>Разом</span><span>${money(total)}</span></div>
        ${blocked ? `<div class="warn" style="margin:0">Приберіть або змініть позиції з позначкою — тоді можна оформити</div>` : ''}
        <a class="btn primary wide" href="/checkout" ${blocked ? 'aria-disabled="true" tabindex="-1"' : ''}>Оформити замовлення</a>
        <div class="small faint">Кошик зберігається на цьому пристрої — без входу</div>
      </aside>
    </div>`
  if (opts.live) window.scrollTo(0, scroll)
}

/* ---------- адреса доставки: поля (оформлення й профіль) ---------- */

/**
 * Шаблон доставки — лише Нова пошта (рішення власника 2026-11-26): місто й відділення / поштомат з довідника, отримувач.
 * Зберігається в «Покупцях» EBox (/customer/addresses, method: 'novaposhta', cityRef / pointRef — для накладних).
 */
function addressFields(prefix, a = {}) {
  const f = (name, label, value, attrs = '', combo = false) =>
    `<div class="form-row" data-field="${name}"><label class="label" for="${prefix}-${name}">${label}</label>${
      combo
        ? `<div class="combo"><input class="input" id="${prefix}-${name}" name="${name}" value="${esc(value ?? '')}" autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list" ${attrs}><div class="menu combo-menu" role="listbox" hidden></div></div>`
        : `<input class="input" id="${prefix}-${name}" name="${name}" value="${esc(value ?? '')}" ${attrs}>`
    }<div class="error" data-err="${name}"></div></div>`
  return `<div class="addr-fields" data-addr="${prefix}">
    <input type="hidden" name="method" value="novaposhta">
    <input type="hidden" name="cityRef" value="${esc(a.cityRef ?? '')}">
    <input type="hidden" name="pointRef" value="${esc(a.pointRef ?? '')}">
    ${f('city', 'Місто', a.city, 'placeholder="Почніть вводити назву"', true)}
    ${f('point', 'Відділення чи поштомат', a.point, 'placeholder="Номер або адреса"', true)}
    <div class="error" data-err="address"></div>
  </div>`
}
function readAddress(box) {
  const v = (n) => $(`[name="${n}"]`, box)?.value.trim() ?? ''
  return {
    method: 'novaposhta',
    city: v('city'),
    ...(v('cityRef') ? { cityRef: v('cityRef') } : {}),
    point: v('point'),
    ...(v('pointRef') ? { pointRef: v('pointRef') } : {}),
  }
}
/** Доставка Новою поштою — лише коли в EBox підключено ключ Нової пошти (рішення власника 2026-11-26); інакше — лише самовивіз. */
const npOn = () => S.network?.settings?.novaposhta === true

/** Текст шаблону: місто, відділення; отримувач — окремо. */
const templateText = (a) => [a.city, a.point].filter(Boolean).join(', ') || a.text

/* ---------- Нова пошта: підказки міста й відділення (довідник через EBox) ---------- */

const npWarehouses = new Map() // cityRef → відділення міста (раз на місто, далі шукаємо тут)
let npDown = false // довідник недоступний — можна вписати вручну
const WTYPE = { postomat: 'Поштомат', store: 'Пункт' }

/** Поле з підказками: список під полем, ↑ ↓ Enter, Escape, клік. */
function combo(input, { search, item, pick, openOnFocus = () => true }) {
  const menu = input.parentNode.querySelector('.combo-menu')
  let items = []
  let active = -1
  let timer = null
  let seq = 0
  const close = () => {
    menu.hidden = true
    input.setAttribute('aria-expanded', 'false')
    active = -1
  }
  const paint = () => {
    menu.innerHTML = items.length
      ? items.map((it, i) => `<button type="button" class="menu-item combo-item" data-i="${i}" role="option" aria-selected="${i === active}" tabindex="-1">${item(it)}</button>`).join('')
      : '<div class="combo-empty">Нічого не знайшли</div>'
    menu.hidden = false
    input.setAttribute('aria-expanded', 'true')
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }
  const run = async () => {
    const my = ++seq
    try {
      const list = await search(input.value.trim())
      if (my !== seq || document.activeElement !== input) return
      if (list == null) return close()
      items = list
      active = -1
      paint()
    } catch (err) {
      if (my !== seq) return
      npDown = true
      close()
      const err$ = input.closest('.form-row').querySelector('.error')
      if (err$) err$.textContent = err.message
    }
  }
  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(run, 200)
  })
  // вибране вже стоїть — список лише коли почнуть міняти
  input.addEventListener('focus', () => openOnFocus() && run())
  input.addEventListener('blur', () => setTimeout(close, 150))
  input.addEventListener('keydown', (e) => {
    if (menu.hidden || !items.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      active = e.key === 'ArrowDown' ? (active + 1) % items.length : active <= 0 ? items.length - 1 : active - 1
      paint()
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      pick(items[active])
      close()
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  })
  menu.addEventListener('mousedown', (e) => e.preventDefault())
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]')
    if (!b) return
    pick(items[Number(b.dataset.i)])
    close()
  })
}

/** Підказки в полях адреси (лише для Нової пошти). */
function bindAddressFields(box) {
  if (!box || box.dataset.bound) return
  box.dataset.bound = '1'
  const city = $('[name="city"]', box)
  const point = $('[name="point"]', box)
  const cityRef = $('[name="cityRef"]', box)
  const pointRef = $('[name="pointRef"]', box)
  const np = () => true
  // ввели інше місто вручну — вибране відділення вже не те
  city.addEventListener('input', () => {
    if (cityRef.value) {
      cityRef.value = ''
      point.value = ''
      pointRef.value = ''
    }
  })
  point.addEventListener('input', () => (pointRef.value = ''))
  combo(city, {
    search: async (q) => (np() && q.length >= 2 ? (await api(`/api/np/cities?q=${encodeURIComponent(q)}`)).cities : null),
    item: (c) => `<span><span class="w500">${esc(c.name)}</span><span class="small muted block">${esc([c.type, c.area && `${c.area} обл.`].filter(Boolean).join(' · '))}</span></span>`,
    openOnFocus: () => !cityRef.value,
    pick: (c) => {
      city.value = c.name
      cityRef.value = c.ref
      point.value = ''
      pointRef.value = ''
      clearErrors(box)
      point.focus()
    },
  })
  combo(point, {
    search: async (q) => {
      if (!np() || !cityRef.value) return null
      let list = npWarehouses.get(cityRef.value)
      if (!list) {
        list = (await api(`/api/np/warehouses?city=${encodeURIComponent(cityRef.value)}`)).warehouses
        npWarehouses.set(cityRef.value, list)
      }
      const t = q.toLowerCase().replace(/^№\s*/, '')
      if (!t) return list
      // число — номер відділення (точно, далі ті, що з нього починаються); текст — у назві чи адресі
      if (/^\d+$/.test(t)) return [...list.filter((w) => w.number === t), ...list.filter((w) => w.number !== t && w.number.startsWith(t))]
      return list.filter((w) => `${w.name} ${w.address}`.toLowerCase().includes(t))
    },
    item: (w) => `<span><span class="w500">${w.type !== 'branch' ? `${WTYPE[w.type] ?? ''} ` : ''}${esc(w.name)}</span></span>`,
    openOnFocus: () => !pointRef.value,
    pick: (w) => {
      point.value = w.name
      pointRef.value = w.ref
      clearErrors(box)
    },
  })
}
/** Обов’язкові поля шаблону: місто й відділення (з довідника, поки він працює). */
function addressError(a) {
  if (!a.city) return { field: 'city', message: 'Вкажіть місто' }
  if (!a.point) return { field: 'point', message: 'Вкажіть відділення чи поштомат' }
  if (!npDown) {
    if (!a.cityRef) return { field: 'city', message: 'Виберіть місто зі списку' }
    if (!a.pointRef) return { field: 'point', message: 'Виберіть відділення чи поштомат зі списку' }
  }
  return null
}
function clearErrors(root) {
  for (const el of $$('[data-err]', root)) el.textContent = ''
  for (const el of $$('.invalid', root)) el.classList.remove('invalid')
}
/** Помилку — під поле (або загальну), поле — червоним. */
function showError(root, err, fallback = 'form') {
  const field = err.field && $(`[data-err="${err.field}"]`, root) ? err.field : fallback
  const box = $(`[data-err="${field}"]`, root)
  if (box) box.textContent = err.message
  const input = $(`[name="${field}"]`, root)
  ;(input?.closest('.phone-field') ?? input)?.classList.add('invalid')
}
const customerName = (c) => [c?.firstName, c?.lastName].filter(Boolean).join(' ')
const postAddresses = (list) => (list ?? []).filter((a) => a.method === 'novaposhta')
/** Вибір шаблону (оформлення): місто й відділення, нижче — отримувач. */
const templateChoice = (a, c, checked) =>
  `<label class="choice"><input type="radio" name="addressId" value="${esc(a.id)}" ${checked ? 'checked' : ''}><span><b class="w500">${esc(templateText(a))}</b>${a.id === c?.defaultAddressId ? ' <span class="pill">Основний</span>' : ''}<span class="small muted block">Нова пошта</span></span></label>`

/* ---------- оформлення ---------- */

let lastOrder = null
function viewCheckout(view) {
  setTitle('Оформлення замовлення')
  if (lastOrder) return orderDone(view, lastOrder)
  if (!S.loaded) return skeleton(view)
  const lines = cartLines()
  if (!lines.length) return navigate('/cart', { replace: true })
  if (lines.some((l) => l.missing || l.problem)) return navigate('/cart', { replace: true })
  const saved = store.get('forsazhshop.contact', {})
  const c = S.customer
  const phone10 = phoneDigits(S.user?.phone ?? saved.phone ?? '')
  const stores = (S.network?.places ?? []).filter((p) => p.type === 'store')
  const type = saved.type === 'delivery' && npOn() ? 'delivery' : 'pickup'
  const total = Math.round(lines.reduce((s, l) => s + l.sum, 0) * 100) / 100
  const addrs = S.user ? postAddresses(c?.addresses) : []
  const defAddr = addrs.find((a) => a.id === c?.defaultAddressId) ?? addrs[0]
  const bonusFree = S.user && c?.bonus ? Math.max(0, Math.min(c.bonus.available, total)) : 0
  view.innerHTML = `
    <div class="crumbs"><a href="/cart">${icon('back')} Кошик</a></div>
    <h1 class="page-title" style="margin-bottom:12px">Оформлення замовлення</h1>
    <form class="cart" id="checkout" novalidate>
      <div class="stack">
        <section class="surface pad">
          <h2 class="section-title">Контакти</h2>
          <div class="form-pair">
            <div class="form-row"><label class="label" for="c-first">Ім’я</label><input class="input" id="c-first" name="firstName" autocomplete="given-name" value="${esc(c?.firstName || saved.firstName || '')}"><div class="error" data-err="firstName"></div></div>
            <div class="form-row"><label class="label" for="c-last">Прізвище</label><input class="input" id="c-last" name="lastName" autocomplete="family-name" value="${esc(c?.lastName || saved.lastName || '')}"><div class="error" data-err="lastName"></div></div>
          </div>
          <div class="form-row"><label class="label" for="c-phone">Телефон</label>
            ${
              S.user
                ? phoneFieldReadonly(S.user.phone, 'name="phone"')
                : phoneField('c-phone', phone10, 'name="phone"')
            }
            <div class="error" data-err="phone"></div>
          </div>
          ${S.user ? '' : `<div class="small muted" style="margin-top:12px"><a class="link" href="/login?next=%2Fcheckout">Увійдіть</a>, щоб списати бонуси й вибрати збережену адресу</div>`}
        </section>
        <section class="surface pad">
          <h2 class="section-title">Отримання</h2>
          ${
            npOn()
              ? `<div class="segmented" role="group" aria-label="Отримання">
            <button type="button" data-action="dtype" data-type="pickup" aria-pressed="${type === 'pickup'}">Самовивіз</button>
            <button type="button" data-action="dtype" data-type="delivery" aria-pressed="${type === 'delivery'}">Доставка</button>
          </div>`
              : '<div class="small muted">Самовивіз з магазину</div>'
          }
          <div data-part="pickup" ${type === 'pickup' ? '' : 'hidden'} style="margin-top:12px">
            ${
              stores.length
                ? stores
                    .map(
                      (p, i) =>
                        `<label class="choice"><input type="radio" name="place" value="${esc(p.id)}" ${saved.placeId === p.id || (!saved.placeId && i === 0) ? 'checked' : ''}><span><b class="w500">${esc(p.name)}</b>${p.address ? `<span class="small muted block">${esc(p.address)}</span>` : ''}</span></label>`
                    )
                    .join('')
                : '<div class="muted">Адресу самовивозу підкаже менеджер, коли зателефонує</div>'
            }
            <div class="error" data-err="place"></div>
          </div>
          ${npOn() ? '' : '<!--'}<div data-part="delivery" ${type === 'delivery' ? '' : 'hidden'} style="margin-top:12px">
            <div class="small muted" style="margin-bottom:12px">Нова пошта — у відділення чи поштомат</div>
            ${
              addrs.length
                ? `${addrs.map((a) => templateChoice(a, c, a.id === defAddr?.id)).join('')}
                  <label class="choice"><input type="radio" name="addressId" value="new"><span><b class="w500">Інша адреса</b><span class="small muted block">Нове місто чи відділення</span></span></label>`
                : ''
            }
            <div data-part="newaddr" ${addrs.length ? 'hidden' : ''} style="${addrs.length ? 'margin-top:12px' : ''}">
              ${addressFields('c', S.user ? {} : saved.address ?? {})}
              ${S.user ? '<label class="check" style="margin-top:12px"><input type="checkbox" name="saveAddress" checked>Зберегти як шаблон доставки</label>' : ''}
            </div>
          </div>${npOn() ? '' : '-->'}
        </section>
        <section class="surface pad">
          <h2 class="section-title">Оплата</h2>
          <label class="choice"><input type="radio" name="payment" value="cod" checked><span><b class="w500">При отриманні</b><span class="small muted block">Оплачуєте, коли заберете чи отримаєте замовлення</span></span></label>
        </section>
        ${
          bonusFree > 0
            ? `<section class="surface pad">
                <h2 class="section-title">Бонуси</h2>
                <label class="switch"><input type="checkbox" name="useBonus" data-action="use-bonus">Списати бонуси</label>
                <div class="small muted">Можна списати до ${numFmt.format(bonusFree)} · 1 бонус = 1 ₴</div>
                <div class="form-row" data-part="bonus" hidden><label class="label" for="c-bonus">Скільки списати</label><input class="input" id="c-bonus" name="bonusSpend" type="number" inputmode="decimal" min="0" max="${bonusFree}" step="1" value="${bonusFree}" data-action="bonus-amount" style="max-width:200px"><div class="error" data-err="bonusSpend"></div></div>
              </section>`
            : ''
        }
        <section class="surface pad">
          <h2 class="section-title">Коментар</h2>
          <textarea class="input" name="comment" rows="3" placeholder="Необов’язково"></textarea>
        </section>
      </div>
      <aside class="summary surface">
        <h2 class="section-title" style="margin:0">Ваше замовлення</h2>
        <div>${lines
          .map(
            (l) =>
              `<div class="row" style="padding:8px 0"><div class="k">${esc(l.card.name)}${l.variant ? ` <span class="faint">· ${l.variant.options.map((o) => esc(o.value)).join(' · ')}</span>` : ''} <span class="faint nowrap">× ${qtyFmt(l.qty)}</span></div><div class="v nowrap">${money(l.sum)}</div></div>`
          )
          .join('')}</div>
        <div class="total"><span>Разом</span><span>${money(total)}</span></div>
        <div data-part="bonus-sum" hidden>
          <div class="row" style="padding:0;box-shadow:none"><span class="muted">Бонусами</span><span class="nowrap" data-out="bonus"></span></div>
          <div class="total" style="margin-top:10px"><span>До сплати</span><span data-out="topay"></span></div>
        </div>
        <div class="error" data-err="form"></div>
        <button class="btn primary wide" type="submit">Підтвердити замовлення</button>
        <div class="small faint">Менеджер зателефонує, щоб підтвердити замовлення</div>
      </aside>
    </form>`
  const form = $('#checkout')
  form.dataset.total = String(total)
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    submitOrder(form)
  })
  form.addEventListener('change', (e) => {
    if (e.target.name === 'addressId') $('[data-part="newaddr"]', form).hidden = e.target.value !== 'new'
  })
  if ($('#c-phone')) bindPhoneField($('#c-phone'))
  if (npOn()) bindAddressFields($('[data-addr="c"]', form))
}

/** Сума бонусів у підсумку («Бонусами −X», «До сплати»). */
function paintBonus(form) {
  const on = $('[name="useBonus"]', form)?.checked
  const input = $('[name="bonusSpend"]', form)
  if (!input) return
  $('[data-part="bonus"]', form).hidden = !on
  const total = Number(form.dataset.total)
  const spend = on ? Math.max(0, Math.min(Number(input.max), Math.floor(Number(input.value) || 0))) : 0
  $('[data-part="bonus-sum"]', form).hidden = !(spend > 0)
  $('[data-out="bonus"]', form).textContent = `−${money(spend)}`
  $('[data-out="topay"]', form).textContent = money(Math.round((total - spend) * 100) / 100)
}

async function submitOrder(form) {
  const f = new FormData(form)
  const type = $('[data-action="dtype"][aria-pressed="true"]', form)?.dataset.type ?? 'pickup'
  clearErrors(form)
  const btn = $('button[type="submit"]', form)
  const fail = (err) => {
    btn.disabled = false
    btn.textContent = 'Підтвердити замовлення'
    showError(form, err)
    if (err.code === 'CART') $('[data-err="form"]', form).innerHTML = `${esc(err.message)}. <a class="link" href="/cart">Повернутися до кошика</a>`
    ;($('.invalid', form) ?? $('[data-err]:not(:empty)', form))?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  if (!String(f.get('firstName') ?? '').trim()) return fail({ field: 'firstName', message: 'Вкажіть ім’я' })
  btn.disabled = true
  btn.textContent = 'Надсилаємо…'
  const delivery = { type, placeId: f.get('place') }
  const chosen = f.get('addressId')
  let address = null
  try {
    if (type === 'delivery') {
      if (chosen && chosen !== 'new') delivery.addressId = chosen
      else {
        address = readAddress($('[data-addr="c"]', form))
        const bad = addressError(address)
        if (bad) return fail(bad)
        // після входу — нова адреса одразу в профіль (EBox), у замовлення — її id
        if (S.user && f.get('saveAddress')) {
          const before = new Set((S.customer?.addresses ?? []).map((a) => a.id))
          const out = await api('/api/addresses', { add: address })
          S.customer = { ...S.customer, addresses: out.addresses, defaultAddressId: out.defaultAddressId }
          delivery.addressId = out.addresses.find((a) => !before.has(a.id))?.id
        } else delivery.address = address
      }
    }
    const spend = f.get('useBonus') ? Math.floor(Number(f.get('bonusSpend')) || 0) : 0
    const body = {
      name: [f.get('firstName'), f.get('lastName')].map((v) => String(v ?? '').trim()).filter(Boolean).join(' '),
      phone: '+38' + phoneDigits(f.get('phone')),
      delivery,
      comment: f.get('comment'),
      payment: f.get('payment') || 'cod',
      bonusSpend: spend,
      items: S.cart.map((l) => ({ id: l.id, qty: l.qty })),
      // один номер на одне оформлення: повторне натискання чи обрив зв’язку не створять друге замовлення в EBox
      externalId: (form.dataset.ext ||= 'fs-' + (crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2))),
    }
    const out = await api('/api/orders', body)
    store.set('forsazhshop.orders', [out.order.id, ...store.get('forsazhshop.orders', []).filter((id) => id !== out.order.id)].slice(0, 20))
    store.set('forsazhshop.contact', { firstName: f.get('firstName'), lastName: f.get('lastName'), phone: body.phone, type, placeId: delivery.placeId, ...(S.user ? {} : { address }) })
    S.cart = []
    saveCart()
    if (S.user) refreshCustomer()
    lastOrder = out
    render()
    window.scrollTo(0, 0)
  } catch (err) {
    fail(err)
  }
}

function orderDone(view, { order, shortage, phone, delivery }) {
  const where = delivery?.method === 'Самовивіз' ? `Самовивіз${delivery.place ? `: ${esc(delivery.place)}` : ''}` : `Доставка: ${esc(order.delivery ?? '')}`
  view.innerHTML = `<div class="empty surface" style="max-width:560px;margin:24px auto">
    ${icon('check')}
    <h2>Замовлення № ${esc(order.number)} прийнято</h2>
    <p class="muted">Ми зателефонуємо на ${esc(fmtPhone(phone))}, щоб підтвердити.<br>${where}<br>Оплата при отриманні</p>
    ${shortage?.length ? '<p class="warn" style="margin:0">Частини товару може не вистачити — менеджер уточнить, коли зателефонує</p>' : ''}
    ${order.bonusSpend > 0 ? `<div class="muted">Бонусами: −${money(order.bonusSpend)}</div>` : ''}
    <div class="price big">${money(order.toPay ?? order.total)}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
      <a class="btn primary" href="/">До каталогу</a>
      ${S.user ? '<a class="btn" href="/account">Мої замовлення</a>' : ''}
    </div>
  </div>`
  leaveView = () => (lastOrder = null)
}

/** Свіжий покупець з EBox (бонуси, адреси, улюблені). */
async function refreshCustomer() {
  try {
    const me = await api('/api/me')
    S.user = me.user
    S.customer = me.customer
    S.favorites = new Set(me.customer?.favorites ?? [])
    paintCounts()
  } catch {}
}

/* ---------- вхід ---------- */

/*
 * Телефон — як у програмі (EBox src/components/phone-input.jsx): ОДНЕ поле, «+38» постійна частина перед номером
 * «067 123 45 67» тим самим шрифтом і розміром; × праворуч усередині, коли щось введено.
 */
/** Цифри номера після «+38» (10, з 0 на початку); вставили з «+380…» / «380…» — без коду країни. */
function phoneDigits(text) {
  let d = String(text ?? '').replace(/\D/g, '')
  if (d.length > 10 && d.startsWith('38')) d = d.slice(2)
  return d.slice(0, 10)
}
function parsePhone(text) {
  let d = phoneDigits(text)
  if (d && !d.startsWith('0')) d = `0${d}`.slice(0, 10)
  return d
}
const formatPhone = (digits) => {
  const d = phoneDigits(digits)
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8, 10)].filter(Boolean).join(' ')
}
/** «+38 067 123 45 67». */
const fmtPhone = (p) => `+38 ${formatPhone(p)}`
const phoneField = (id, digits, attrs = '') =>
  `<div class="phone-field${digits ? ' filled' : ''}" data-box="phone"><span class="pre" aria-hidden="true">+38</span><input id="${id}" ${attrs} type="tel" inputmode="tel" autocomplete="off" placeholder="067 123 45 67" value="${esc(formatPhone(digits))}"><button class="clear" type="button" aria-label="Очистити номер" ${digits ? '' : 'hidden'}>${icon('x')}</button></div>`
const phoneFieldReadonly = (phone, attrs = '') =>
  `<div class="phone-field filled readonly" title="Номер, з яким ви увійшли"><span class="pre" aria-hidden="true">+38</span><input ${attrs} type="tel" value="${esc(formatPhone(phone))}" readonly tabindex="-1" aria-readonly="true"></div>`
function bindPhoneField(input) {
  const box = input.closest('.phone-field')
  const clear = box.querySelector('.clear')
  const sync = () => {
    box.classList.toggle('filled', !!input.value)
    clear.hidden = !input.value
  }
  input.addEventListener('input', () => {
    input.value = formatPhone(parsePhone(input.value))
    sync()
  })
  clear.addEventListener('click', () => {
    input.value = ''
    sync()
    input.focus()
  })
}

let L = { step: 'phone', phone: '', sentAt: 0 }
/** Після входу: улюблене, яке натиснули до входу, — і далі, куди йшли. */
async function afterLogin(r) {
  let pending = null
  try {
    pending = sessionStorage.getItem('forsazhshop.pendingFav')
    sessionStorage.removeItem('forsazhshop.pendingFav')
  } catch {}
  paintCounts()
  if (pending && !S.favorites.has(pending)) await toggleFav(pending)
  navigate(r.params.get('next') || '/account', { replace: true })
}
function viewLogin(view, r) {
  setTitle('Вхід')
  // увійшов, але в «Покупцях» EBox його ще немає — спершу ім’я
  if (S.user && !S.customer) L.step = 'name'
  else if (S.user) return navigate(r.params.get('next') || '/account', { replace: true })
  const why = r.params.get('why')
  if (L.step === 'name') {
    view.innerHTML = `<div class="auth surface">
      <h1>Як вас звати?</h1>
      <p class="muted">Ви вперше в нашому магазині. Ім’я потрібне, щоб зберігати улюблені, адреси й бонуси.</p>
      <form id="nameForm" novalidate>
        <div class="form-row"><label class="label" for="n-first">Ім’я</label><input class="input" id="n-first" name="firstName" autocomplete="given-name" autofocus><div class="error" data-err="firstName"></div></div>
        <div class="form-row"><label class="label" for="n-last">Прізвище</label><input class="input" id="n-last" name="lastName" autocomplete="family-name" placeholder="Необов’язково"></div>
        <div class="error" data-err="form"></div>
        <button class="btn primary wide" type="submit" style="margin-top:12px">Продовжити</button>
      </form>
    </div>`
    $('#n-first').focus()
    $('#nameForm').addEventListener('submit', async (e) => {
      e.preventDefault()
      const form = e.target
      clearErrors(form)
      const firstName = form.firstName.value.trim()
      if (!firstName) return showError(form, { field: 'firstName', message: 'Вкажіть ім’я' })
      const btn = $('button[type="submit"]', form)
      btn.disabled = true
      try {
        const { customer } = await api('/api/profile', { firstName, lastName: form.lastName.value.trim() })
        S.customer = customer
        S.favorites = new Set(customer.favorites ?? [])
        L = { step: 'phone', phone: '', sentAt: 0 }
        await afterLogin(r)
      } catch (err) {
        btn.disabled = false
        showError(form, err)
      }
    })
    return
  }
  if (L.step === 'phone') {
    view.innerHTML = `<div class="auth surface">
      <h1>Вхід</h1>
      <p class="muted">${why === 'fav' ? 'Улюблені товари — після входу.' : 'Улюблені, адреси, бонуси й ваші замовлення — після входу.'} Пароль не потрібен: надішлемо код на номер телефону.</p>
      <form id="loginForm" novalidate>
        <label class="label" for="l-phone">Номер телефону</label>
        ${phoneField('l-phone', phoneDigits(L.phone))}
        <div class="error" id="l-err"></div>
        <button class="btn primary wide" type="submit" style="margin-top:12px">Отримати код</button>
      </form>
    </div>`
    const input = $('#l-phone')
    bindPhoneField(input)
    input.focus()
    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault()
      const btn = $('button[type="submit"]', e.target)
      btn.disabled = true
      $('#l-err').textContent = ''
      $('[data-box="phone"]').classList.remove('invalid')
      try {
        const data = await api('/api/auth/start', { phone: '+38' + phoneDigits(input.value) })
        L = { step: 'code', phone: data.phone, sentAt: Date.now() }
        viewLogin(view, r)
      } catch (err) {
        btn.disabled = false
        $('#l-err').textContent = err.message
        $('[data-box="phone"]').classList.add('invalid')
      }
    })
    return
  }
  view.innerHTML = `<div class="auth surface">
    <h1>Введіть код</h1>
    <p class="muted">Код надіслано на ${esc(fmtPhone(L.phone))}. <button class="link" type="button" id="l-change">Змінити номер</button></p>
    <form id="codeForm" novalidate>
      <label class="label" for="l-code">Код з SMS</label>
      <input class="input code-input" id="l-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••">
      <div class="error" id="l-err"></div>
      <button class="btn primary wide" type="submit" style="margin-top:12px">Увійти</button>
      <div style="margin-top:12px;text-align:center"><button class="link small" type="button" id="l-resend" disabled></button></div>
    </form>
  </div>`
  const input = $('#l-code')
  input.focus()
  const resend = $('#l-resend')
  const tick = () => {
    if (!document.body.contains(resend)) return
    const left = Math.ceil((L.sentAt + 60_000 - Date.now()) / 1000)
    resend.disabled = left > 0
    resend.textContent = left > 0 ? `Надіслати ще раз через ${left} с` : 'Надіслати код ще раз'
    if (left > 0) setTimeout(tick, 1000)
  }
  tick()
  resend.addEventListener('click', async () => {
    try {
      await api('/api/auth/start', { phone: L.phone })
      L.sentAt = Date.now()
      tick()
      toast('Код надіслано ще раз')
    } catch (err) {
      $('#l-err').textContent = err.message
    }
  })
  $('#l-change').addEventListener('click', () => {
    L.step = 'phone'
    viewLogin(view, r)
  })
  const submit = async () => {
    const btn = $('#codeForm button[type="submit"]')
    btn.disabled = true
    $('#l-err').textContent = ''
    input.classList.remove('invalid')
    try {
      const data = await api('/api/auth/verify', { phone: L.phone, code: input.value })
      S.user = data.user
      S.customer = data.customer
      S.favorites = new Set(data.customer?.favorites ?? [])
      paintCounts()
      if (!data.customer) {
        L.step = 'name'
        return viewLogin(view, r)
      }
      L = { step: 'phone', phone: '', sentAt: 0 }
      await afterLogin(r)
    } catch (err) {
      btn.disabled = false
      $('#l-err').textContent = err.message
      input.classList.add('invalid')
      input.select()
      if (err.code === 'EXPIRED') {
        L.sentAt = 0
        tick()
      }
    }
  }
  $('#codeForm').addEventListener('submit', (e) => {
    e.preventDefault()
    submit()
  })
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '').slice(0, 6)
    if (input.value.length === 6) submit()
  })
}

/* ---------- улюблені ---------- */

function viewFavorites(view) {
  setTitle('Улюблені')
  if (!S.user) {
    view.innerHTML = `<h1 class="page-title" style="margin-bottom:12px">Улюблені</h1><div class="empty surface">${icon('heart')}<h2>Улюблені — після входу</h2><p class="muted">Увійдіть за номером телефону — улюблені збережуться й будуть на будь-якому пристрої</p><a class="btn primary" href="/login?next=%2Ffavorites">Увійти</a></div>`
    return
  }
  if (!S.loaded) return skeleton(view)
  const cards = [...S.favorites].map((id) => S.products.get(id)).filter(Boolean)
  view.innerHTML = `<h1 class="page-title" style="margin-bottom:12px">Улюблені</h1>${
    cards.length
      ? `<div class="grid">${cards.map(cardHtml).join('')}</div>`
      : `<div class="empty surface">${icon('heart')}<h2>Поки порожньо</h2><p class="muted">Натисніть ♡ на товарі, щоб зберегти його тут</p><a class="btn primary" href="/">До каталогу</a></div>`
  }`
}

/* ---------- кабінет: профіль, адреси, бонуси, замовлення й покупки (усе — у «Покупцях» EBox) ---------- */

const dateFmt = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const ttnUrl = (n) => `https://novaposhta.ua/tracking/?cargo_number=${encodeURIComponent(n)}`
const dayFmt = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' })
/** Орієнтовна дата доставки: дата — «29 листопада», інакше як прийшло. */
const estimateText = (v) => {
  const d = v ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? dayFmt.format(d) : String(v ?? '')
}
function ttnHtml(ttn) {
  if (!ttn?.number) return ''
  return `<div class="ttn">
    ${icon('box')}
    <span>ТТН Нової пошти <a class="link" href="${ttnUrl(ttn.number)}" target="_blank" rel="noopener">${esc(ttn.number)}</a>${
      ttn.estimate ? `<span class="small muted block">Орієнтовна доставка: ${esc(estimateText(ttn.estimate))}</span>` : ''
    }</span>
  </div>`
}
function orderHtml(o) {
  const st = o.status === 'done' && o.receipt?.number ? `${esc(o.statusText)} · чек № ${esc(o.receipt.number)}` : esc(o.statusText ?? o.status)
  return `<details class="order">
    <summary>
      <b>№ ${esc(o.number)}</b>
      <span class="muted">${esc(dateFmt.format(new Date(o.createdAt)))}</span>
      <span class="pill ${esc(o.status)}">${st}</span>
      ${o.ttn?.number ? `<span class="pill">ТТН ${esc(o.ttn.number)}</span>` : ''}
      <span class="price" style="margin-left:auto">${money(o.receipt?.total ?? o.toPay ?? o.total)}</span>
    </summary>
    <div class="items">
      ${ttnHtml(o.ttn)}
      ${o.store ? `<div class="muted">Магазин: ${esc(o.store.name)}${o.store.address ? `, ${esc(o.store.address)}` : ''}</div>` : ''}
      ${o.delivery ? `<div class="muted">Отримання: ${esc(o.delivery)}</div>` : ''}
      ${(o.lines ?? []).map((i) => `<div class="row" style="padding:4px 0;box-shadow:none"><div class="k">${esc(i.name)} × ${qtyFmt(i.qty)}</div><div class="v nowrap">${money(Math.round(i.price * i.qty * 100) / 100)}</div></div>`).join('')}
      ${o.bonusSpend > 0 ? `<div class="row" style="padding:4px 0;box-shadow:none"><div class="k">Бонусами</div><div class="v nowrap">−${money(o.bonusSpend)}</div></div>` : ''}
      ${o.status === 'cancelled' && o.cancelReason ? `<div class="muted">Причина: ${esc(o.cancelReason)}</div>` : ''}
    </div>
  </details>`
}
function purchaseHtml(p) {
  const ret = p.type === 'return'
  return `<details class="order">
    <summary>
      <b>${ret ? 'Повернення' : 'Чек'} № ${esc(p.number)}</b>
      <span class="muted">${esc(dateFmt.format(new Date(p.at)))}</span>
      ${p.store ? `<span class="pill">${esc(p.store.name)}</span>` : ''}
      <span class="price" style="margin-left:auto">${ret ? '−' : ''}${money(p.total)}</span>
    </summary>
    <div class="items">
      ${(p.lines ?? []).map((i) => `<div class="row" style="padding:4px 0;box-shadow:none"><div class="k">${esc(i.name)} × ${qtyFmt(i.qty)}</div><div class="v nowrap">${money(Math.round((i.price * i.qty - (i.discount || 0)) * 100) / 100)}</div></div>`).join('')}
      ${p.bonus?.spent > 0 ? `<div class="muted">Списано бонусів: ${numFmt.format(p.bonus.spent)}</div>` : ''}
      ${p.bonus?.accrued > 0 ? `<div class="muted">Нараховано бонусів: ${numFmt.format(p.bonus.accrued)}</div>` : ''}
    </div>
  </details>`
}

let A = { tab: 'orders', adding: false, editing: null }
const templateForm = (a) => `<form id="addrForm" class="addr-form" novalidate data-id="${esc(a?.id ?? '')}">
    <div class="form-title">${a ? 'Змінити шаблон' : 'Новий шаблон'}</div>
    ${addressFields('p', a ?? {})}
    <div class="error" data-err="form"></div>
    <div class="form-actions"><button class="btn primary" type="submit">Зберегти шаблон</button><button class="btn" type="button" data-action="addr-cancel">Скасувати</button></div>
  </form>`
function addressListHtml(c) {
  const list = postAddresses(c?.addresses)
  return `${
    list.length
      ? `<div class="tpl-list">${list
          .map((a) =>
            A.editing === a.id
              ? templateForm(a)
              : `<div class="tpl">
              <div class="tpl-text">
                <div class="w500">${esc(templateText(a))}${a.id === c.defaultAddressId ? ' <span class="pill">Основний</span>' : ''}</div>
                <div class="small muted">Нова пошта</div>
              </div>
              <div class="tpl-actions">
                ${a.id === c.defaultAddressId ? '' : `<button class="btn" type="button" data-action="addr-default" data-id="${esc(a.id)}">Зробити основним</button>`}
                <button class="btn" type="button" data-action="addr-edit" data-id="${esc(a.id)}">Змінити</button>
                <button class="btn icon" type="button" data-action="addr-remove" data-id="${esc(a.id)}" aria-label="Видалити шаблон" title="Видалити">${icon('x')}</button>
              </div>
            </div>`
          )
          .join('')}</div>`
      : A.adding
        ? ''
        : '<div class="muted">Шаблонів поки немає. Додайте місто й відділення Нової пошти — і вибирайте їх при оформленні замовлення.</div>'
  }
  ${
    A.adding
      ? templateForm(null)
      : A.editing || list.length >= 10
        ? ''
        : `<button class="btn" type="button" data-action="addr-add" style="margin-top:12px">${icon('plus')}Додати шаблон</button>`
  }`
}

async function viewAccount(view) {
  setTitle('Мій кабінет')
  if (!S.user) return navigate('/login?next=%2Faccount', { replace: true })
  if (!S.customer) return navigate('/login?next=%2Faccount', { replace: true })
  const c = S.customer
  const bonus = c.bonus
  view.innerHTML = `<h1 class="page-title" style="margin-bottom:12px">Мій кабінет</h1>
    <div class="cart">
      <div class="stack">
        <section>
          <form class="surface pad" id="profileForm" novalidate>
            <h2 class="section-title">Профіль</h2>
            <div class="form-pair">
              <div class="form-row"><label class="label" for="p-first">Ім’я</label><input class="input" id="p-first" name="firstName" autocomplete="given-name" value="${esc(c.firstName)}"><div class="error" data-err="firstName"></div></div>
              <div class="form-row"><label class="label" for="p-last">Прізвище</label><input class="input" id="p-last" name="lastName" autocomplete="family-name" value="${esc(c.lastName)}"></div>
            </div>
            <div class="form-row"><label class="label" for="p-email">Пошта</label><input class="input" id="p-email" name="email" type="email" autocomplete="email" placeholder="name@example.com" value="${esc(c.email ?? '')}"><div class="error" data-err="email"></div></div>
            <div class="form-row"><label class="label" for="p-phone">Телефон</label>${phoneFieldReadonly(S.user.phone, 'id="p-phone"')}</div>
            <div class="error" data-err="form"></div>
            <div class="form-actions"><button class="btn primary" type="submit">Зберегти</button></div>
          </form>
        </section>
        ${
          npOn()
            ? `<section class="surface pad">
          <h2 class="section-title">Шаблони доставки</h2>
          <div id="addrBox">${addressListHtml(c)}</div>
        </section>`
            : ''
        }
        <section class="surface hist">
          <div class="section-head">
            <h2 class="section-title" style="margin:0">Історія</h2>
            <div class="segmented" role="group" aria-label="Історія">
              <button type="button" data-action="hist-tab" data-tab="orders" aria-pressed="${A.tab === 'orders'}">Замовлення</button>
              <button type="button" data-action="hist-tab" data-tab="purchases" aria-pressed="${A.tab === 'purchases'}">Покупки в магазині</button>
            </div>
          </div>
          <div id="history"><div class="order muted">Завантажуємо…</div></div>
        </section>
      </div>
      <aside class="stack">
        ${
          bonus
            ? `<section class="summary surface" style="position:static"><h2 class="section-title" style="margin:0">Бонуси</h2><div>
                <div class="price big">${numFmt.format(bonus.balance)}</div>
                ${bonus.available < bonus.balance ? `<div class="small muted">Вільні: ${numFmt.format(bonus.available)} — решту тримають відкриті замовлення</div>` : ''}
                <div class="small faint">1 бонус = 1 ₴ · списати можна при оформленні замовлення</div>
              </div></section>`
            : ''
        }
        <section class="summary surface" style="position:static"><h2 class="section-title" style="margin:0">Акаунт</h2><div class="stack" style="gap:12px">
          <a class="btn wide" href="/favorites">${icon('heart')}Улюблені${S.favorites.size ? ` · ${S.favorites.size}` : ''}</a>
          <button class="btn wide" type="button" data-action="logout">Вийти</button>
        </div></section>
      </aside>
    </div>`
  $('#profileForm').addEventListener('submit', async (e) => {
    e.preventDefault()
    const form = e.target
    clearErrors(form)
    const btn = $('button[type="submit"]', form)
    btn.disabled = true
    try {
      const { customer } = await api('/api/profile', { firstName: form.firstName.value.trim(), lastName: form.lastName.value.trim(), email: form.email.value.trim() })
      S.customer = customer
      toast(`${icon('check')}<span>Профіль збережено</span>`)
    } catch (err) {
      showError(form, err)
    }
    btn.disabled = false
  })
  loadHistory()
}

let H = null
async function loadHistory() {
  const box = () => $('#history')
  try {
    H = await api('/api/history')
  } catch (err) {
    if (err.status === 401) {
      S.user = null
      paintCounts()
      return navigate('/login?next=%2Faccount', { replace: true })
    }
    if (box()) box().innerHTML = `<div class="order error">${esc(err.message)}</div>`
    return
  }
  paintHistory()
}
function paintHistory() {
  const box = $('#history')
  if (!box || !H) return
  const list = A.tab === 'orders' ? H.orders ?? [] : H.purchases ?? []
  box.innerHTML = list.length
    ? list.map(A.tab === 'orders' ? orderHtml : purchaseHtml).join('')
    : `<div class="empty">${icon('box')}<span class="muted">${A.tab === 'orders' ? 'Замовлень з сайту поки немає' : 'Покупок у магазині поки немає'}</span></div>`
}

/** Дії з адресами в кабінеті (EBox: /customer/addresses). */
async function addressAction(payload) {
  try {
    const out = await api('/api/addresses', payload)
    S.customer = { ...S.customer, addresses: out.addresses, defaultAddressId: out.defaultAddressId }
    return true
  } catch (err) {
    toast(esc(err.message))
    return false
  }
}
function paintAddresses() {
  const box = $('#addrBox')
  if (!box) return
  box.innerHTML = addressListHtml(S.customer)
  const form = $('#addrForm', box)
  if (!form) return
  bindAddressFields($('[data-addr="p"]', form))
  if (!form.dataset.id) $('input[name="city"]', form)?.focus()
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    clearErrors(form)
    const btn = $('button[type="submit"]', form)
    btn.disabled = true
    const address = readAddress(form)
    const bad = addressError(address)
    if (bad) {
      btn.disabled = false
      return showError(form, bad, 'address')
    }
    try {
      const id = form.dataset.id
      const out = await api('/api/addresses', id ? { update: { id, ...address } } : { add: address })
      S.customer = { ...S.customer, addresses: out.addresses, defaultAddressId: out.defaultAddressId }
      A.adding = false
      A.editing = null
      paintAddresses()
      toast(`${icon('check')}<span>Шаблон збережено</span>`)
    } catch (err) {
      btn.disabled = false
      showError(form, err, 'address')
    }
  })
}

function viewNotFound(view) {
  setTitle('Сторінки немає')
  view.innerHTML = `<div class="empty surface">${icon('search')}<h2>Такої сторінки немає</h2><a class="btn primary" href="/">До каталогу</a></div>`
}

/* ---------- дії (одна обробка на всю сторінку) ---------- */

$('#view').addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]')
  if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return
  const a = el.dataset.action
  if (a === 'add') {
    const qty = el.dataset.qty ? P.qty : 1
    addToCart(el.dataset.id, qty)
    if (route().name === 'product') render({ live: true })
  } else if (a === 'fav') {
    e.preventDefault()
    toggleFav(el.dataset.id)
  } else if (a === 'groups') openDrawer()
  else if (a === 'opt') {
    const card = S.products.get(P.id)
    const next = { ...P.sel, [el.dataset.name]: el.dataset.value }
    const exact = card.variants.find((v) => matches(v, next))
    // такого поєднання немає — беремо перший варіант з цим значенням
    const v = exact ?? card.variants.find((x) => matches(x, { [el.dataset.name]: el.dataset.value }) && x.stock?.status !== 'out_of_stock') ?? card.variants.find((x) => matches(x, { [el.dataset.name]: el.dataset.value }))
    P.sel = v ? fullSel(v) : next
    P.photo = 0
    P.qty = 1
    history.replaceState(null, '', productUrl(card, v?.id))
    render({ live: true })
  } else if (a === 'photo') {
    P.photo = Number(el.dataset.i)
    render({ live: true })
  } else if (a === 'pqty') {
    const input = $('[data-action="pqty-input"]')
    P.qty = Math.max(1, Math.min(Number(input.max) || 999, (Number(input.value) || 1) + Number(el.dataset.d)))
    input.value = P.qty
  } else if (a === 'qty') {
    const line = S.cart.find((l) => l.id === el.dataset.id)
    if (line) setQty(line.id, line.qty + Number(el.dataset.d))
    render({ live: true })
  } else if (a === 'remove') {
    removeLine(el.dataset.id)
    render({ live: true })
  } else if (a === 'dtype') {
    const form = el.closest('form')
    for (const b of $$('[data-action="dtype"]', form)) b.setAttribute('aria-pressed', String(b === el))
    $('[data-part="pickup"]', form).hidden = el.dataset.type !== 'pickup'
    $('[data-part="delivery"]', form).hidden = el.dataset.type !== 'delivery'
  } else if (a === 'hist-tab') {
    A.tab = el.dataset.tab
    for (const b of $$('[data-action="hist-tab"]')) b.setAttribute('aria-pressed', String(b === el))
    paintHistory()
  } else if (a === 'addr-add') {
    A.adding = true
    A.editing = null
    paintAddresses()
  } else if (a === 'addr-edit') {
    A.editing = el.dataset.id
    A.adding = false
    paintAddresses()
  } else if (a === 'addr-cancel') {
    A.adding = false
    A.editing = null
    paintAddresses()
  } else if (a === 'addr-remove') {
    if (await addressAction({ remove: [el.dataset.id] })) paintAddresses()
  } else if (a === 'addr-default') {
    if (await addressAction({ default: el.dataset.id })) paintAddresses()
  } else if (a === 'logout') {
    await api('/api/auth/logout', {}).catch(() => {})
    S.user = null
    S.customer = null
    S.favorites = new Set()
    H = null
    paintCounts()
    navigate('/')
  }
})
$('#view').addEventListener('input', (e) => {
  if (e.target.dataset.action === 'bonus-amount') paintBonus(e.target.closest('form'))
})
$('#view').addEventListener('change', async (e) => {
  const el = e.target
  const a = el.dataset.action
  if (a === 'stock') setParam('stock', el.checked ? '1' : '')
  else if (a === 'qty-input') {
    setQty(el.dataset.id, Number(el.value))
    render({ live: true })
  } else if (a === 'use-bonus') {
    paintBonus(el.closest('form'))
  } else if (a === 'pqty-input') {
    P.qty = Math.max(1, Math.min(Number(el.max) || 999, Number(el.value) || 1))
    el.value = P.qty
  }
})

/* ---------- старт ---------- */

paintTheme()
paintCounts()
skeleton($('#view'))
setInterval(() => S.loaded && paintFooter(S.shop.name || 'Інтернет-магазин'), 60_000)
Promise.all([
  loadCatalog().catch(() => {
    S.loaded = true
    paintChrome()
  }),
  api('/api/me')
    .then((me) => {
      S.user = me.user
      S.customer = me.customer
      S.favorites = new Set(me.customer?.favorites ?? [])
    })
    .catch(() => {}),
]).then(() => {
  paintCounts()
  render()
  listen()
})
