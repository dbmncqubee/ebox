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

/* кошик */
async function setupCart() {
  const root = document.querySelector('[data-cart]')
  if (!root) return
  const listBox = root.querySelector('[data-cart-list]')
  const form = root.querySelector('[data-order]')
  let items = new Map()
  const render = () => {
    const list = readCart().filter((l) => items.has(l.id))
    if (!list.length) {
      listBox.innerHTML = '<div class="empty"><b>Кошик порожній</b><a class="pill" href="/">До каталогу</a></div>'
      form.hidden = true
      return
    }
    form.hidden = false
    let total = 0
    listBox.innerHTML = list
      .map((l) => {
        const it = items.get(l.id)
        const sum = it.price?.amount != null ? it.price.amount * l.qty : null
        if (sum != null) total += sum
        return `<div class="cart-row" data-id="${esc(l.id)}">
          ${it.photo ? `<img src="${esc(it.photo)}" alt="">` : '<span class="noph"></span>'}
          <div><a class="name" href="/p/${encodeURIComponent(l.id)}">${esc(it.name)}</a><div class="muted small">${fmt(it.price?.amount, it.price?.currency)} · ${it.stock > 0 ? 'в наявності' : 'під замовлення'}</div></div>
          <div class="stepper"><button type="button" data-d="-1" aria-label="Менше">−</button><input value="${l.qty}" inputmode="numeric" data-q aria-label="Кількість"><button type="button" data-d="1" aria-label="Більше">+</button></div>
          <span class="sum">${sum == null ? '—' : fmt(sum, it.price.currency)}</span>
        </div>`
      })
      .join('')
    root.querySelector('[data-total]').textContent = fmt(total)
  }
  const setQty = (id, qty) => {
    const list = readCart()
    const line = list.find((l) => l.id === id)
    if (!line) return
    if (qty <= 0) list.splice(list.indexOf(line), 1)
    else line.qty = qty
    writeCart(list)
    render()
  }
  listBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-d]')
    if (!b) return
    const row = b.closest('[data-id]')
    const line = readCart().find((l) => l.id === row.dataset.id)
    setQty(row.dataset.id, (line?.qty ?? 1) + Number(b.dataset.d))
  })
  listBox.addEventListener('change', (e) => {
    if (e.target.matches('[data-q]')) setQty(e.target.closest('[data-id]').dataset.id, parseInt(e.target.value, 10) || 0)
  })
  const ids = readCart().map((l) => l.id)
  if (ids.length) {
    const res = await fetch('/api/items?ids=' + encodeURIComponent(ids.join(','))).then((r) => r.json()).catch(() => ({ items: [] }))
    items = new Map(res.items.map((i) => [i.id, i]))
  }
  render()
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(form))
    const btn = form.querySelector('[type=submit]')
    btn.disabled = true
    form.querySelector('.error')?.remove()
    try {
      const res = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, lines: readCart() }) })
      const out = await res.json()
      if (!res.ok) throw new Error(out.error || 'Не вдалося оформити')
      writeCart([])
      root.hidden = true
      const done = document.querySelector('[data-done]')
      done.hidden = false
      done.innerHTML = `<h2>Замовлення № ${out.number} прийнято</h2><p class="muted">Ми зателефонуємо найближчим часом, щоб підтвердити.${out.phone ? ` Питання — <a href="tel:${esc(out.phone.replace(/[^\d+]/g, ''))}"><b>${esc(out.phone)}</b></a>` : ''}</p><a class="pill" href="/">Продовжити покупки</a>`
    } catch (err) {
      btn.insertAdjacentHTML('beforebegin', `<p class="error small">${esc(err.message)}</p>`)
    } finally {
      btn.disabled = false
    }
  })
}

document.addEventListener('DOMContentLoaded', () => {
  updateBadge()
  setupNav()
  setupProduct()
  setupCart()
})
