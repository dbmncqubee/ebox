/**
 * Сторінки магазину (HTML на сервері — швидко й добре для пошуковиків). Вигляд — як у програмі EBox:
 * шрифт Geist, нейтральні кольори (світла й темна тема за системою), «пігулки» 32px, панелі з кутом 24px без рамок.
 */
/** +380755053703 → +380 75 505 37 03; інші формати — як є. */
function phoneText(p) {
  const d = String(p).replace(/\D/g, '')
  const m = d.length === 12 && d.startsWith('380') ? d.match(/^380(\d{2})(\d{3})(\d{2})(\d{2})$/) : null
  return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : String(p).trim()
}
const STORE = {
  name: process.env.STORE_NAME || 'ФОРСАЖ',
  phone: phoneText(process.env.STORE_PHONE || ''),
  address: process.env.STORE_ADDRESS || '',
  hours: process.env.STORE_HOURS || '',
}
export const store = STORE

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const money = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const CUR = { UAH: '₴', USD: '$', EUR: '€' }
export function price(min, max, currency = 'UAH') {
  if (min == null || min <= 0) return 'Ціну уточнюйте'
  const c = CUR[currency] ?? currency
  return min === max || max == null ? `${money.format(min)} ${c}` : `від ${money.format(min)} ${c}`
}
const qty = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
const telHref = (p) => 'tel:' + String(p).replace(/[^\d+]/g, '')

const ICON = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  cart: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16M4 6h16M4 18h16"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
  box: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zM12 22V12M3.29 7 12 12l8.71-5"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 4.99-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 14.99 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  truck: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>',
  store: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4M2 7h20M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/></svg>',
  cash: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  moon: '<svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  sun: '<svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
}

/** Каркас сторінки: шапка (назва, пошук, кошик) → [категорії ліворуч | вміст] → підвал з контактами. */
export function layout({ title, description = '', body, nav = '', q = '', canonical = '' }) {
  const t = title ? `${title} — ${STORE.name}` : `${STORE.name} — запчастини до мотоблоків, генераторів і мототехніки`
  return `<!doctype html>
<html lang="uk"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(t)}</title>
<meta name="description" content="${esc(description || 'Запчастини до мотоблоків, мототракторів і генераторів, шоломи, оливи. Ціни й наявність — актуальні.')}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/static/favicon.svg" type="image/svg+xml">
<script>try{var t=localStorage.getItem('forsazh.theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}</script>
<link rel="stylesheet" href="/static/app.css?v=12">
<script src="/static/app.js?v=12" defer></script>
</head><body>
<header class="top">
  <div class="top-in">
    <div class="top-side">
      ${nav ? `<button class="icon-btn only-mobile" type="button" data-open-nav aria-label="Категорії">${ICON.menu}</button>` : ''}
      <a class="brand" href="/"><span class="logo">${esc(STORE.name.slice(0, 1))}</span><span>${esc(STORE.name)}</span></a>
    </div>
    <form class="search" action="/search" role="search">
      ${ICON.search}
      <input type="search" name="q" value="${esc(q)}" placeholder="Пошук за назвою, артикулом або кодом" aria-label="Пошук товарів" autocomplete="off">
    </form>
    <div class="top-side end">
      <button class="icon-btn theme-btn" type="button" data-theme-toggle aria-label="Змінити тему" title="Змінити тему">${ICON.moon}${ICON.sun}</button>
      <a class="pill cart-link" href="/cart" aria-label="Кошик">${ICON.cart}<span class="hide-mobile">Кошик</span><span class="badge" data-cart-count hidden>0</span></a>
    </div>
  </div>
</header>
<div class="shell${nav ? '' : ' solo'}">
  ${nav ? `<aside class="nav" data-nav>
    <div class="nav-head only-mobile"><b>Категорії</b><button class="icon-btn" type="button" data-close-nav aria-label="Закрити">${ICON.x}</button></div>
    ${nav}
  </aside>
  <div class="nav-dim" data-close-nav></div>` : ''}
  <main class="main">${body}</main>
</div>
<footer class="foot">
  <div class="foot-in">
    <div><b>${esc(STORE.name)}</b><span class="muted">Ціни й наявність оновлюються автоматично з магазину</span></div>
    <div class="contacts">
      ${STORE.phone ? `<a href="${telHref(STORE.phone)}">${ICON.phone}${esc(STORE.phone)}</a>` : ''}
      ${STORE.address ? `<span>${ICON.pin}${esc(STORE.address)}</span>` : ''}
      ${STORE.hours ? `<span>${ICON.clock}${esc(STORE.hours)}</span>` : ''}
    </div>
  </div>
</footer>
</body></html>`
}

/** Дерево категорій ліворуч: розділи; відкритий шлях розгорнуто, поточна — підсвічена. */
export function navTree(root, current) {
  const open = new Set()
  for (let n = current; n; n = n.parent) open.add(n.path)
  const item = (n, depth) => {
    const active = current && current.path === n.path
    const kids = n.list.length && open.has(n.path) ? `<ul>${n.list.map((c) => item(c, depth + 1)).join('')}</ul>` : ''
    return `<li><a class="nav-item${active ? ' on' : ''}" href="/c/${n.slug}" style="--d:${depth}"><span>${esc(n.name)}</span><span class="count">${n.count}</span></a>${kids}</li>`
  }
  return `<nav aria-label="Категорії"><a class="nav-item${current ? '' : ' on'}" href="/" style="--d:0"><span>Усі товари</span></a><ul>${root.list.map((n) => item(n, 0)).join('')}</ul></nav>`
}

function stockBadge(stock) {
  return stock > 0 ? `<span class="stock in">В наявності</span>` : `<span class="stock">Під замовлення</span>`
}

export function cardHtml(card) {
  const many = card.items.length > 1
  return `<a class="card" href="/p/${encodeURIComponent(card.id)}">
    <div class="ph">${card.photo ? `<img src="${esc(card.photo)}" alt="${esc(card.name)}" loading="lazy" decoding="async">` : `<span class="noph">${ICON.box}</span>`}</div>
    <div class="card-body">
      <span class="card-name">${esc(card.name)}</span>
      ${many ? `<span class="muted small">${card.items.length} варіанти</span>` : ''}
      <span class="card-foot"><b>${price(card.priceMin, card.priceMax, card.currency)}</b>${stockBadge(card.stock)}</span>
    </div>
  </a>`
}

function crumbs(node) {
  const list = []
  for (let n = node; n && n.path; n = n.parent) list.unshift(n)
  return `<nav class="crumbs" aria-label="Шлях"><a href="/">Головна</a>${list.map((n) => `${ICON.chevron}<a href="/c/${n.slug}">${esc(n.name)}</a>`).join('')}</nav>`
}

export function listPage({ node, cards, page, per, title, q, base, note = '' }) {
  const pages = Math.max(1, Math.ceil(cards.length / per))
  const shown = cards.slice((page - 1) * per, page * per)
  const link = (p) => `${base}${base.includes('?') ? '&' : '?'}page=${p}`
  const sub = node?.list?.length
    ? `<div class="chips">${node.list.map((c) => `<a class="pill" href="/c/${c.slug}">${esc(c.name)}<span class="count">${c.count}</span></a>`).join('')}</div>`
    : ''
  return `${node ? crumbs(node) : ''}
  <div class="head"><h1>${esc(title)}</h1><span class="muted">${cards.length} ${plural(cards.length, 'товар', 'товари', 'товарів')}</span></div>
  ${note}
  ${sub}
  ${shown.length ? `<div class="grid">${shown.map(cardHtml).join('')}</div>` : `<div class="empty panel">${ICON.search}<b>Нічого не знайдено</b><span class="muted">Спробуйте інше слово або артикул</span></div>`}
  ${pager(page, pages, link)}`
}

/** Номери сторінок: ‹ 1 … 4 5 [6] 7 8 … 20 › — на будь-яку сторінку одним натиском. */
function pager(page, pages, link) {
  if (pages <= 1) return ''
  const nums = new Set([1, pages])
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= pages) nums.add(p)
  const list = [...nums].sort((x, y) => x - y)
  let out = ''
  let prev = 0
  for (const p of list) {
    if (p - prev === 2) out += `<a class="page" href="${link(prev + 1)}">${prev + 1}</a>`
    else if (p - prev > 2) out += '<span class="page gap" aria-hidden="true">…</span>'
    out += p === page ? `<span class="page on" aria-current="page">${p}</span>` : `<a class="page" href="${link(p)}">${p}</a>`
    prev = p
  }
  const arrow = (p, label, icon) => (p >= 1 && p <= pages ? `<a class="page arrow" href="${link(p)}" aria-label="${label}">${icon}</a>` : `<span class="page arrow off" aria-hidden="true">${icon}</span>`)
  return `<nav class="pager" aria-label="Сторінки">${arrow(page - 1, 'Попередня сторінка', ICON.back)}${out}${arrow(page + 1, 'Наступна сторінка', ICON.chevron)}</nav>`
}

export function plural(n, one, few, many) {
  const t = n % 100
  if (t % 10 === 1 && t !== 11) return one
  if (t % 10 >= 2 && t % 10 <= 4 && (t < 12 || t > 14)) return few
  return many
}

/** Головна: привітання з контактами → розділи плитками → що є в наявності. */
export function homePage({ root, inStock }) {
  return `<section class="hero panel">
    <div><h1>${esc(STORE.name)}</h1><p class="muted">Запчастини до мотоблоків, мототракторів і генераторів, шоломи й оливи. Ціни й наявність — завжди актуальні.</p></div>
    <div class="contacts">
      ${STORE.phone ? `<a class="pill primary" href="${telHref(STORE.phone)}">${ICON.phone}${esc(STORE.phone)}</a>` : ''}
      ${STORE.address ? `<span class="pill ghost">${ICON.pin}${esc(STORE.address)}</span>` : ''}
      ${STORE.hours ? `<span class="pill ghost">${ICON.clock}${esc(STORE.hours)}</span>` : ''}
    </div>
  </section>
  <div class="head"><h2>Категорії</h2></div>
  <div class="tiles">${root.list.map((n) => `<a class="tile panel" href="/c/${n.slug}"><b>${esc(n.name)}</b><span class="muted">${n.count} ${plural(n.count, 'товар', 'товари', 'товарів')}${n.inStock ? ` · ${n.inStock} в наявності` : ''}</span></a>`).join('')}</div>
  ${inStock.length ? `<div class="head"><h2>Є в наявності</h2></div><div class="grid">${inStock.map(cardHtml).join('')}</div>` : ''}`
}

/** Сторінка товару: фото → назва, ціна, наявність → варіанти (для товару з варіантами) → кількість і «У кошик». */
export function productPage({ card, item, node }) {
  const photos = item.photos?.length ? item.photos : card.items.find((i) => i.photos?.length)?.photos ?? []
  const attrs = []
  if (card.items.length > 1) {
    for (const i of card.items) for (const o of i.variant?.options ?? []) {
      let a = attrs.find((x) => x.name === o.name)
      if (!a) attrs.push((a = { name: o.name, values: [] }))
      if (!a.values.includes(o.value)) a.values.push(o.value)
    }
  }
  const variants = card.items.map((i) => ({ id: i.id, options: Object.fromEntries((i.variant?.options ?? []).map((o) => [o.name, o.value])), price: i.price?.amount ?? null, currency: i.price?.currency ?? 'UAH', stock: i.stock, name: i.name, photo: i.photos?.[0] ?? null, sku: i.sku ?? '', code: i.code ?? '' }))
  const current = Object.fromEntries((item.variant?.options ?? []).map((o) => [o.name, o.value]))
  return `${crumbs(node)}
  <article class="product" data-product='${esc(JSON.stringify({ variants, current }))}'>
    <div class="gallery panel">
      <div class="big">${photos.length ? `<img data-big src="${esc(photos[0])}" alt="${esc(item.name)}">` : `<span class="noph">${ICON.box}</span>`}</div>
      ${photos.length > 1 ? `<div class="thumbs">${photos.map((p, i) => `<button type="button" class="thumb${i ? '' : ' on'}" data-thumb="${esc(p)}"><img src="${esc(p)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
    </div>
    <div class="info">
      <h1 data-name>${esc(card.items.length > 1 ? card.name : item.name)}</h1>
      <div class="price-row"><b class="price" data-price>${price(item.price?.amount ?? null, null, item.price?.currency)}</b><span data-stock>${stockBadge(item.stock)}</span></div>
      ${attrs
        .map(
          (a) => `<div class="field"><span class="label">${esc(a.name)}</span><div class="seg" role="radiogroup" aria-label="${esc(a.name)}">${a.values
            .map((v) => `<button type="button" role="radio" class="opt${current[a.name] === v ? ' on' : ''}" aria-checked="${current[a.name] === v}" data-attr="${esc(a.name)}" data-value="${esc(v)}">${esc(v)}</button>`)
            .join('')}</div></div>`
        )
        .join('')}
      <div class="buy panel">
        <div class="stepper" aria-label="Кількість"><button type="button" data-step="-1" aria-label="Менше">−</button><input data-qty inputmode="numeric" value="1" aria-label="Кількість"><button type="button" data-step="1" aria-label="Більше">+</button></div>
        <button type="button" class="pill primary grow" data-add="${esc(item.id)}">${ICON.cart}У кошик</button>
      </div>
      <dl class="specs panel">
        <div data-row="sku"${item.sku ? '' : ' hidden'}><dt>Артикул</dt><dd data-sku>${esc(item.sku ?? '')}</dd></div>
        <div data-row="code"${item.code ? '' : ' hidden'}><dt>Код</dt><dd data-code>${esc(item.code ?? '')}</dd></div>
        <div><dt>Категорія</dt><dd><a href="/c/${node.slug}">${esc(node.name)}</a></dd></div>
        <div data-row="left"${item.stock > 0 ? '' : ' hidden'}><dt>Залишок</dt><dd data-left>${qty.format(Math.max(0, item.stock ?? 0))} шт</dd></div>
      </dl>
    </div>
  </article>`
}

/** Бонуси за покупку (1 бонус = 1 ₴) — опис для покупця. */
function bonusText(b) {
  if (!b?.enabled) return ''
  const rule = b.type === 'percent' ? `${String(b.percent).replace('.', ',')}% від суми` : `${b.amount} бонусів за покупку`
  return `Бонуси: ${rule}${b.minReceipt ? ` (від ${b.minReceipt} ₴)` : ''}. 1 бонус = 1 ₴, ними можна платити в магазині.`
}

/** Кошик: позиції ліворуч, підсумок праворуч (на телефоні — під позиціями) → «Оформити замовлення» — окрема сторінка. */
export function cartPage({ bonus } = {}) {
  return `<div class="head"><h1>Кошик</h1><span class="muted" data-cart-count-text></span></div>
  <div class="cart is-empty" data-cart>
    <div class="panel cart-list" data-cart-list><div class="empty">${ICON.cart}<b>Завантажуємо…</b></div></div>
    <aside class="panel summary" data-summary hidden>
      <h2>Разом</h2>
      <div class="sum-row"><span data-count-label>Товари</span><span data-subtotal>0 ₴</span></div>
      <div class="sum-row"><span>Доставка</span><span class="muted">за тарифами перевізника</span></div>
      <div class="sum-row total"><span>До сплати</span><b data-total>0 ₴</b></div>
      ${bonus?.enabled ? `<p class="bonus-line" data-bonus='${esc(JSON.stringify(bonus))}' hidden></p>` : ''}
      <a class="pill primary cta" href="/checkout">Оформити замовлення</a>
      <ul class="perks">
        <li>${ICON.truck}Нова пошта або самовивіз</li>
        <li>${ICON.cash}Оплата при отриманні</li>
      </ul>
    </aside>
  </div>`
}

/** Оформлення: 1 контакти → 2 доставка → 3 оплата → коментар; праворуч — ваше замовлення й «Підтвердити». */
export function checkoutPage({ bonus } = {}) {
  const pickup = STORE.address ? `${esc(STORE.address)}${STORE.hours ? `<br><span class="muted">${esc(STORE.hours)}</span>` : ''}` : 'Адресу магазину підкаже менеджер'
  return `<nav class="crumbs" aria-label="Шлях"><a href="/cart">${ICON.back}Кошик</a></nav>
  <div class="head"><h1>Оформлення замовлення</h1></div>
  <form class="checkout" data-checkout novalidate>
    <div class="steps">
      <section class="panel step">
        <h2><span class="num">1</span>Контактні дані</h2>
        <div class="grid2">
          <label class="field"><span class="label">Ім’я</span><input class="input" name="firstName" required autocomplete="given-name" maxlength="40"></label>
          <label class="field"><span class="label">Прізвище</span><input class="input" name="lastName" required autocomplete="family-name" maxlength="40"></label>
          <label class="field"><span class="label">Телефон</span><input class="input" name="phone" required type="tel" inputmode="tel" autocomplete="tel" placeholder="+380 __ ___ __ __" data-phone></label>
        </div>
      </section>
      <section class="panel step">
        <h2><span class="num">2</span>Доставка</h2>
        <div class="choices" role="radiogroup" aria-label="Спосіб доставки">
          <label class="choice"><input type="radio" name="deliveryType" value="np" checked><span class="choice-icon">${ICON.truck}</span><span class="choice-text"><b>Нова пошта</b><span class="muted">У відділення або поштомат, за тарифами перевізника</span></span></label>
          <label class="choice"><input type="radio" name="deliveryType" value="pickup"><span class="choice-icon">${ICON.store}</span><span class="choice-text"><b>Самовивіз з магазину</b><span class="muted">Безкоштовно</span></span></label>
        </div>
        <div class="grid2" data-np>
          <label class="field"><span class="label">Місто</span><input class="input" name="city" required autocomplete="address-level2" maxlength="60" placeholder="Напр., Лозова"></label>
          <label class="field"><span class="label">Відділення або поштомат</span><input class="input" name="branch" required maxlength="80" placeholder="Напр., Відділення № 1"></label>
        </div>
        <div class="note" data-pickup hidden>${ICON.pin}<span>${pickup}</span></div>
      </section>
      <section class="panel step">
        <h2><span class="num">3</span>Оплата</h2>
        <div class="choices">
          <label class="choice"><input type="radio" name="payment" value="cod" checked><span class="choice-icon">${ICON.cash}</span><span class="choice-text"><b>Оплата при отриманні</b><span class="muted">Готівкою або карткою — на пошті чи в магазині</span></span></label>
        </div>
      </section>
      <section class="panel step">
        <h2>Коментар <span class="muted">— необов’язково</span></h2>
        <textarea class="input" name="comment" rows="3" maxlength="500" placeholder="Побажання до замовлення, зручний час для дзвінка"></textarea>
      </section>
    </div>
    <aside class="panel summary">
      <h2>Ваше замовлення</h2>
      <div class="mini-list" data-mini-list></div>
      <a class="small link" href="/cart">Змінити кошик</a>
      <div class="sum-row"><span data-count-label>Товари</span><span data-subtotal>0 ₴</span></div>
      <div class="sum-row"><span>Доставка</span><span class="muted" data-delivery-cost>за тарифами перевізника</span></div>
      <div class="sum-row total"><span>До сплати</span><b data-total>0 ₴</b></div>
      ${bonus?.enabled ? `<p class="bonus-line" data-bonus='${esc(JSON.stringify(bonus))}' hidden></p>
      <label class="check"><input type="checkbox" name="useBonus" value="1"><span>Списати мої бонуси — менеджер перевірить і врахує, коли зателефонує</span></label>` : ''}
      <button class="pill primary cta" type="submit">Підтвердити замовлення</button>
      <p class="muted small">Ми зателефонуємо, щоб підтвердити замовлення. Платите лише при отриманні.</p>
    </aside>
  </form>
  <section class="panel done" data-done hidden></section>`
}
