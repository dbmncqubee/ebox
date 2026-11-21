// Магазин ФОРСАЖ: кошик (у браузері), вибір варіанту й фото на сторінці товару, меню категорій на телефоні.
const CART_KEY = 'forsazh.cart'
const money = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const CUR = { UAH: '₴', USD: '$', EUR: '€' }
const fmt = (amount, currency = 'UAH') => (amount == null || amount <= 0 ? 'Ціну уточнюйте' : `${money.format(amount)} ${CUR[currency] ?? currency}`)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function readCart() {
  try {
    const list = JSON.parse(localStorage.getItem(CART_KEY) || '[]')
    return Array.isArray(list) ? list.filter((l) => l && l.id && l.qty > 0) : []
  } catch {
    return []
  }
}
function writeCart(list) {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(list))
  } catch {}
  updateBadge()
}
function updateBadge() {
  const n = readCart().reduce((s, l) => s + l.qty, 0)
  document.querySelectorAll('[data-cart-count]').forEach((b) => {
    b.textContent = n > 99 ? '99+' : String(n)
    b.hidden = n === 0
  })
}
function toast(text) {
  const t = document.createElement('div')
  t.className = 'toast'
  t.textContent = text
  document.body.append(t)
  setTimeout(() => t.remove(), 1800)
}

/* меню категорій на телефоні */
function setupNav() {
  const nav = document.querySelector('[data-nav]')
  const dim = document.querySelector('.nav-dim')
  const open = (on) => {
    nav?.classList.toggle('open', on)
    dim?.classList.toggle('open', on)
  }
  document.querySelectorAll('[data-open-nav]').forEach((b) => b.addEventListener('click', () => open(true)))
  document.querySelectorAll('[data-close-nav]').forEach((b) => b.addEventListener('click', () => open(false)))
}

/* сторінка товару */
function setupProduct() {
  const root = document.querySelector('[data-product]')
  if (!root) return
  const { variants, current } = JSON.parse(root.dataset.product)
  const picked = { ...current }
  let item = variants.find((v) => Object.entries(picked).every(([k, val]) => v.options[k] === val)) ?? variants[0]
  const big = root.querySelector('[data-big]')
  root.querySelectorAll('[data-thumb]').forEach((t) =>
    t.addEventListener('click', () => {
      if (big) big.src = t.dataset.thumb
      root.querySelectorAll('[data-thumb]').forEach((x) => x.classList.toggle('on', x === t))
    })
  )
  const show = () => {
    root.querySelector('[data-price]').textContent = fmt(item.price, item.currency)
    root.querySelector('[data-stock]').innerHTML = item.stock > 0 ? '<span class="stock in">В наявності</span>' : '<span class="stock">Під замовлення</span>'
    root.querySelector('[data-add]').dataset.add = item.id
    if (item.photo && big) big.src = item.photo
    root.querySelectorAll('[data-attr]').forEach((b) => {
      const on = picked[b.dataset.attr] === b.dataset.value
      b.classList.toggle('on', on)
      b.setAttribute('aria-checked', on)
      // значення, якого немає з уже вибраними, — блідіше
      const exists = variants.some((v) => v.options[b.dataset.attr] === b.dataset.value && Object.entries(picked).every(([k, val]) => k === b.dataset.attr || v.options[k] === val))
      b.classList.toggle('off', !exists)
    })
    history.replaceState(null, '', `/p/${encodeURIComponent(item.id)}`)
    document.title = `${item.name} — ${document.title.split(' — ').pop()}`
    const row = (key, text) => {
      const r = root.querySelector(`[data-row="${key}"]`)
      if (!r) return
      r.hidden = !text
      r.querySelector('dd').textContent = text || ''
    }
    row('sku', item.sku)
    row('code', item.code)
    row('left', item.stock > 0 ? `${new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 }).format(item.stock)} шт` : '')
  }
  root.querySelectorAll('[data-attr]').forEach((b) =>
    b.addEventListener('click', () => {
      picked[b.dataset.attr] = b.dataset.value
      item = variants.find((v) => Object.entries(picked).every(([k, val]) => v.options[k] === val)) ?? variants.find((v) => v.options[b.dataset.attr] === b.dataset.value) ?? item
      Object.assign(picked, item.options)
      show()
    })
  )
  const qtyInput = root.querySelector('[data-qty]')
  root.querySelectorAll('[data-step]').forEach((b) =>
    b.addEventListener('click', () => {
      qtyInput.value = Math.max(1, (parseInt(qtyInput.value, 10) || 1) + Number(b.dataset.step))
    })
  )
  root.querySelector('[data-add]').addEventListener('click', (e) => {
    const id = e.currentTarget.dataset.add
    const qty = Math.max(1, parseInt(qtyInput.value, 10) || 1)
    const list = readCart()
    const line = list.find((l) => l.id === id)
    if (line) line.qty += qty
    else list.push({ id, qty })
    writeCart(list)
    toast('Додано в кошик')
  })
}

/* товари кошика з сервера (ціни й залишки — актуальні) */
async function loadItems() {
  const ids = readCart().map((l) => l.id)
  if (!ids.length) return new Map()
  const res = await fetch('/api/items?ids=' + encodeURIComponent(ids.join(','))).then((r) => r.json()).catch(() => ({ items: [] }))
  return new Map(res.items.map((i) => [i.id, i]))
}

const ICONS = {
  box: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zM12 22V12M3.29 7 12 12l8.71-5"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  cart: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
}
const photoOf = (it) => (it?.photo ? `<img src="${esc(it.photo)}" alt="" loading="lazy">` : `<span class="noph">${ICONS.box}</span>`)
const goods = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'товар' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'товари' : 'товарів'}`

/** Підсумок (кошик і оформлення): сума, кількість, бонуси за покупку. Сума 0 (ціни уточнюються) — «уточнить менеджер». */
function renderTotals(root, list, items) {
  let total = 0
  let unknown = 0
  let count = 0
  for (const l of list) {
    const it = items.get(l.id)
    count += l.qty
    if (it.price?.amount > 0) total += it.price.amount * l.qty
    else unknown++
  }
  const text = total > 0 ? fmt(total) + (unknown ? ' +' : '') : 'уточнить менеджер'
  root.querySelectorAll('[data-subtotal]').forEach((el) => (el.textContent = total > 0 ? fmt(total) : '—'))
  root.querySelectorAll('[data-total]').forEach((el) => (el.textContent = text))
  root.querySelectorAll('[data-count-label]').forEach((el) => (el.textContent = `Товари (${count})`))
  const line = root.querySelector('[data-bonus]')
  if (line) {
    const b = JSON.parse(line.dataset.bonus)
    let n = 0
    if (!(b.minReceipt && total < b.minReceipt)) n = b.type === 'percent' ? (total * b.percent) / 100 : b.amount
    if (b.maxBonus) n = Math.min(n, b.maxBonus)
    n = Math.round(n * 100) / 100
    line.hidden = !(n > 0)
    line.textContent = `+${money.format(n)} бонусів за цю покупку (1 бонус = 1 ₴)`
  }
  return { total, count }
}

/* кошик */
async function setupCart() {
  const root = document.querySelector('[data-cart]')
  if (!root) return
  const listBox = root.querySelector('[data-cart-list]')
  const summary = root.querySelector('[data-summary]')
  const countText = document.querySelector('[data-cart-count-text]')
  let items = await loadItems()
  const render = () => {
    const list = readCart().filter((l) => items.has(l.id))
    root.classList.toggle('is-empty', !list.length)
    summary.hidden = !list.length
    if (!list.length) {
      if (countText) countText.textContent = ''
      listBox.innerHTML = `<div class="empty">${ICONS.cart}<b>Кошик порожній</b><span class="muted">Додайте товари з каталогу — вони збережуться тут</span><a class="pill primary" href="/">До каталогу</a></div>`
      return
    }
    listBox.innerHTML = list
      .map((l) => {
        const it = items.get(l.id)
        const sum = it.price?.amount > 0 ? it.price.amount * l.qty : null
        return `<div class="cart-row" data-id="${esc(l.id)}">
          ${photoOf(it)}
          <div><a class="name" href="/p/${encodeURIComponent(l.id)}">${esc(it.name)}</a><div class="muted small">${fmt(it.price?.amount, it.price?.currency)} · ${it.stock > 0 ? 'в наявності' : 'під замовлення'}</div></div>
          <div class="stepper"><button type="button" data-d="-1" aria-label="Менше">−</button><input value="${l.qty}" inputmode="numeric" data-q aria-label="Кількість"><button type="button" data-d="1" aria-label="Більше">+</button></div>
          <span class="sum">${sum == null ? '—' : fmt(sum, it.price.currency)}</span>
          <button type="button" class="remove" data-remove aria-label="Прибрати з кошика">${ICONS.x}</button>
        </div>`
      })
      .join('')
    const { count } = renderTotals(root, list, items)
    if (countText) countText.textContent = goods(count)
  }
  const setQty = (id, qty) => {
    const list = readCart()
    const line = list.find((l) => l.id === id)
    if (!line) return
    if (qty <= 0) list.splice(list.indexOf(line), 1)
    else line.qty = Math.min(9999, qty)
    writeCart(list)
    render()
  }
  listBox.addEventListener('click', (e) => {
    const row = e.target.closest('[data-id]')
    if (!row) return
    if (e.target.closest('[data-remove]')) return setQty(row.dataset.id, 0)
    const b = e.target.closest('[data-d]')
    if (!b) return
    const line = readCart().find((l) => l.id === row.dataset.id)
    setQty(row.dataset.id, (line?.qty ?? 1) + Number(b.dataset.d))
  })
  listBox.addEventListener('change', (e) => {
    if (e.target.matches('[data-q]')) setQty(e.target.closest('[data-id]').dataset.id, parseInt(e.target.value, 10) || 0)
  })
  render()
}

/* телефон: +380 XX XXX XX XX */
function maskPhone(input) {
  const format = () => {
    let d = input.value.replace(/\D/g, '')
    if (d.startsWith('380')) d = d.slice(3)
    else if (d.startsWith('80')) d = d.slice(2)
    // після +380 номер не починається з 0: «067…» і «+380 0…» → 67…
    d = d.replace(/^0+/, '').slice(0, 9)
    const parts = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean)
    input.value = d.length || document.activeElement === input ? '+380 ' + parts.join(' ') : ''
  }
  input.addEventListener('input', format)
  input.addEventListener('focus', () => !input.value && (input.value = '+380 '))
  input.addEventListener('blur', () => input.value.replace(/\D/g, '') === '380' && (input.value = ''))
  if (input.value) format()
}
const phoneOk = (v) => v.replace(/\D/g, '').length === 12

/* оформлення */
const SAVED = 'forsazh.checkout'
async function setupCheckout() {
  const form = document.querySelector('[data-checkout]')
  if (!form) return
  const items = await loadItems()
  const list = readCart().filter((l) => items.has(l.id))
  if (!list.length) return location.replace('/cart')
  form.querySelector('[data-mini-list]').innerHTML = list
    .map((l) => {
      const it = items.get(l.id)
      return `<div class="mini">${photoOf(it)}<span class="nm">${esc(it.name)}<br><span class="muted">${l.qty} × ${fmt(it.price?.amount, it.price?.currency)}</span></span><b>${it.price?.amount > 0 ? fmt(it.price.amount * l.qty) : '—'}</b></div>`
    })
    .join('')
  renderTotals(form, list, items)

  // збережені дані з минулого замовлення (лише в цьому браузері)
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) || '{}')
    for (const k of ['firstName', 'lastName', 'phone', 'city', 'branch']) if (saved[k] && form.elements[k]) form.elements[k].value = saved[k]
    if (saved.deliveryType === 'pickup') form.querySelector('[name=deliveryType][value=pickup]').checked = true
  } catch {}
  const phone = form.querySelector('[data-phone]')
  maskPhone(phone)

  const np = form.querySelector('[data-np]')
  const pickup = form.querySelector('[data-pickup]')
  const cost = form.querySelector('[data-delivery-cost]')
  const syncDelivery = () => {
    const isPickup = form.elements.deliveryType.value === 'pickup'
    np.hidden = isPickup
    pickup.hidden = !isPickup
    cost.textContent = isPickup ? 'безкоштовно' : 'за тарифами перевізника'
  }
  form.addEventListener('change', (e) => e.target.name === 'deliveryType' && syncDelivery())
  syncDelivery()

  const setError = (name, text) => {
    const input = form.elements[name]
    input.classList.toggle('bad', Boolean(text))
    let hint = input.parentElement.querySelector('.field-error')
    if (text && !hint) input.insertAdjacentHTML('afterend', `<span class="field-error">${esc(text)}</span>`)
    else if (hint && !text) hint.remove()
    else if (hint) hint.textContent = text
  }
  form.addEventListener('input', (e) => e.target.classList.contains('bad') && setError(e.target.name, ''))

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(form))
    const errors = {}
    if (!data.firstName.trim()) errors.firstName = 'Вкажіть ім’я'
    if (!data.lastName.trim()) errors.lastName = 'Вкажіть прізвище'
    if (!phoneOk(data.phone)) errors.phone = 'Номер повністю: +380 XX XXX XX XX'
    if (data.deliveryType === 'np' && !data.city.trim()) errors.city = 'Вкажіть місто'
    if (data.deliveryType === 'np' && !data.branch.trim()) errors.branch = 'Вкажіть відділення або поштомат'
    for (const k of ['firstName', 'lastName', 'phone', 'city', 'branch']) setError(k, errors[k] ?? '')
    const first = Object.keys(errors)[0]
    if (first) return form.elements[first].focus()

    const btn = form.querySelector('[type=submit]')
    btn.disabled = true
    btn.textContent = 'Надсилаємо…'
    form.querySelector('.error')?.remove()
    try {
      const res = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, useBonus: data.useBonus === '1', lines: readCart() }) })
      const out = await res.json()
      if (!res.ok) {
        if (out.field && form.elements[out.field]) {
          setError(out.field, out.error)
          form.elements[out.field].focus()
          throw new Error('')
        }
        throw new Error(out.error || 'Не вдалося оформити замовлення')
      }
      try {
        localStorage.setItem(SAVED, JSON.stringify({ firstName: data.firstName, lastName: data.lastName, phone: data.phone, city: data.city, branch: data.branch, deliveryType: data.deliveryType }))
      } catch {}
      writeCart([])
      form.hidden = true
      document.querySelector('.head')?.setAttribute('hidden', '')
      document.querySelector('.crumbs')?.setAttribute('hidden', '')
      const done = document.querySelector('[data-done]')
      done.hidden = false
      done.innerHTML = `<span class="done-icon">${ICONS.check}</span>
        <h1>Дякуємо! Замовлення № ${out.number} прийнято</h1>
        <p class="muted">Ми зателефонуємо найближчим часом, щоб підтвердити замовлення.</p>
        <dl>
          <dt>Отримувач</dt><dd>${esc(data.firstName)} ${esc(data.lastName)}, ${esc(data.phone)}</dd>
          <dt>Доставка</dt><dd>${esc(out.delivery ?? '')}</dd>
          <dt>Оплата</dt><dd>При отриманні</dd>
          ${out.total > 0 ? `<dt>Сума</dt><dd>${fmt(out.total)}</dd>` : ''}
          ${out.bonus > 0 ? `<dt>Бонуси</dt><dd>+${money.format(out.bonus)} після покупки</dd>` : ''}
        </dl>
        <div class="row"><a class="pill primary" href="/">Продовжити покупки</a>${out.phone ? `<a class="pill" href="tel:${esc(out.phone.replace(/[^\d+]/g, ''))}">${esc(out.phone)}</a>` : ''}</div>`
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      if (err.message) btn.insertAdjacentHTML('beforebegin', `<p class="error small">${esc(err.message)}</p>`)
      btn.disabled = false
      btn.textContent = 'Підтвердити замовлення'
    }
  })
}

/* підказки пошуку: товари й категорії, поки людина друкує */
function setupSuggest() {
  const form = document.querySelector('.search')
  const input = form?.querySelector('input')
  if (!input) return
  const box = document.createElement('div')
  box.className = 'suggest'
  box.hidden = true
  box.id = 'search-suggest'
  box.setAttribute('role', 'listbox')
  form.append(box)
  input.setAttribute('aria-controls', box.id)
  input.setAttribute('aria-autocomplete', 'list')
  let timer = null
  let seq = 0
  let active = -1
  const words = () => input.value.trim().toLocaleLowerCase('uk').split(/\s+/).filter((w) => w.length > 1)
  const mark = (text) => {
    let out = esc(text)
    for (const w of words()) out = out.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`)
    return out
  }
  const priceText = (it) => (it.priceMin > 0 ? (it.priceMin === it.priceMax ? fmt(it.priceMin, it.currency) : `від ${fmt(it.priceMin, it.currency)}`) : 'Ціну уточнюйте')
  const links = () => [...box.querySelectorAll('a')]
  const highlight = (i) => {
    const all = links()
    active = all.length ? (i + all.length) % all.length : -1
    all.forEach((a, j) => a.classList.toggle('on', j === active))
    all[active]?.scrollIntoView({ block: 'nearest' })
  }
  const close = () => {
    box.hidden = true
    active = -1
  }
  const load = async () => {
    const q = input.value.trim()
    if (q.length < 2) return close()
    const my = ++seq
    const data = await fetch('/api/suggest?q=' + encodeURIComponent(q)).then((r) => r.json()).catch(() => null)
    if (my !== seq || !data) return
    const cats = data.cats.map((c) => `<a class="sg-item cat" role="option" href="/c/${esc(c.slug)}"><span><span class="sg-name">${mark(c.name)}</span>${c.path ? `<span class="sg-sub">${esc(c.path)}</span>` : ''}</span><span class="sg-sub">${c.count}</span></a>`).join('')
    const items = data.items
      .map((it) => `<a class="sg-item" role="option" href="/p/${encodeURIComponent(it.id)}">${photoOf(it)}<span><span class="sg-name">${mark(it.name)}</span>${it.group ? `<span class="sg-sub">${esc(it.group)}</span>` : ''}</span><span class="sg-price">${priceText(it)}${it.stock > 0 ? '<span class="in">в наявності</span>' : ''}</span></a>`)
      .join('')
    box.innerHTML =
      (cats ? `<div class="sg-title">Категорії</div>${cats}` : '') +
      (items ? `<div class="sg-title">Товари</div>${items}` : '') +
      (data.total ? `<a class="sg-all" href="/search?q=${encodeURIComponent(q)}">Усі результати (${data.total})</a>` : `<div class="sg-empty">Нічого не знайдено за «${esc(q)}» — спробуйте інше слово або артикул</div>`)
    box.hidden = false
    active = -1
  }
  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(load, 150)
  })
  input.addEventListener('focus', () => input.value.trim().length >= 2 && load())
  // стрілки й Enter у полі пошуку — звичайна робота зі списком підказок
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      highlight(active + (e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      location.href = links()[active].href
    } else if (e.key === 'Escape') close()
  })
  document.addEventListener('click', (e) => !form.contains(e.target) && close())
}

/* тема: перемикач світла ↔ темна (запам’ятовується в браузері; за замовчуванням — як у системі) */
function setupTheme() {
  const root = document.documentElement
  document.querySelectorAll('[data-theme-toggle]').forEach((b) =>
    b.addEventListener('click', () => {
      const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
      root.dataset.theme = dark ? 'light' : 'dark'
      try {
        localStorage.setItem('forsazh.theme', root.dataset.theme)
      } catch {}
    })
  )
}

document.addEventListener('DOMContentLoaded', () => {
  updateBadge()
  setupTheme()
  setupNav()
  setupSuggest()
  setupProduct()
  setupCart()
  setupCheckout()
})
