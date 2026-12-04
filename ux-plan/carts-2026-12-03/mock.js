// Відкладені кошики — варіанти Ж / З / И на СПРАВЖНІЙ Касі (збережена сторінка застосунку + демо-дані).
// Сторінка: pc.html / phone.html (знімок Каси з тестового акаунта, стилі застосунку), цей скрипт — у кінці сторінки.
// #v=now|J1|J2|OPEN|Z1|I1|I2&theme=light|dark. Дані демонстраційні.
;(function () {
  const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
  const v = q.v || 'now'
  const phone = innerWidth < 700
  document.documentElement.dataset.theme = q.theme || 'light'
  document.documentElement.classList.toggle('dark', q.theme === 'dark')

  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
  const byText = (sel, text, root = document) => $$(sel, root).find((e) => e.textContent.trim() === text)
  const byAria = (label) => $(`[aria-label="${label}"]`)
  const h = (html) => {
    const t = document.createElement('template')
    t.innerHTML = html.trim()
    return t.content.firstElementChild
  }
  const money = (n) => `${n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`
  const ICON = {
    save: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    list: '<path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13"/>',
    trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C9 3 12 8 12 8s3-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
    userPlus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
    right: '<path d="M5 12h14M12 5l7 7-7 7"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 12 0v1"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    pkg: '<path d="M16.5 9.4 7.55 4.24M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05M12 22.08V12"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>',
  }
  const ico = (name, cls = 'size-4') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${cls}" aria-hidden="true">${ICON[name]}</svg>`

  // класи кнопок — з самої сторінки
  const refundBtn = byAria('Повернення')
  const CLS = {
    secondary: refundBtn?.className.replace(/\bh-\d+\b/g, '') ?? '',
    icon: byAria('Прибрати «Чай зелений» з кошика')?.className ?? '',
    danger: byText('button', 'Очистити кошик')?.className ?? '',
    primary: $$('button').find((b) => b.textContent.startsWith('Оплатити'))?.className ?? '',
  }
  const btn = (kind, inner, extra = '') => `<button type="button" class="${CLS[kind]} ${extra}">${inner}</button>`
  const chip = (tone, text) => {
    const color = { amber: 'var(--color-gs-amber-fg, #9a5a00)', green: 'var(--color-gs-green-fg, #2a7a3b)', muted: 'currentColor' }[tone]
    return `<span class="inline-flex h-6 shrink-0 items-center rounded-sm px-2 text-xs font-semibold whitespace-nowrap" style="color:${color};background:color-mix(in srgb, ${color} ${tone === 'muted' ? 8 : 14}%, transparent)">${text}</span>`
  }

  /* ---------- демо-дані ---------- */
  // назва, артикул, колір, ціна, залишок, у кошику, знижка %
  const P = [
    ['Кавоварка гейзерна алюмінієва на 6 чашок', '10421', '#1f3a5f', 1570, 14, 1, 7],
    ['Чай зелений листовий 250 г', '20117', '#5aa51a', 140, 32, 3, 0],
    ['Чашка керамічна 350 мл', '30988', '#c2410c', 190, 18, 2, 0],
    ['Мед липовий 0,5 л', '41203', '#b7791f', 240, 9, 1, 7],
    ['Печиво вівсяне 400 г', '50311', '#8a5a2b', 62, 40, 0, 0],
    ['Шоколад чорний 90 г', '60075', '#6b3f2a', 75, 25, 0, 0],
    ['Кава зернова 1 кг', '70012', '#334155', 480, 6, 0, 0],
    ['Турка мідна 500 мл', '70388', '#9a3412', 890, 0, 0, 0],
  ]
  const inCart = P.filter((p) => p[5] > 0)
  const gross = inCart.reduce((s, p) => s + p[3] * p[5], 0)
  const lineOff = (p) => Math.round(p[3] * p[5] * p[6]) / 100
  const off = inCart.reduce((s, p) => s + lineOff(p), 0)
  const net = Math.round((gross - off) * 100) / 100
  const letters = (n) => n.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  const STASH = [
    ['ВК-12', 'Замовлення — кавоварка й мед', '+38 067 123 45 67', 'Мельник І.', 4, '05.12', ['amber', 'передоплата 500,00 ₴'], net],
    ['ВК-11', 'Бронь: чайний набір', '+38 050 765 43 21', 'Шевчук О.', 2, '04.12', ['muted', 'без оплати'], 610],
    ['ВК-10', 'Подарунок на ювілей', '+38 093 111 22 33', 'Ткаченко Н.', 3, 'сьогодні', ['green', 'оплачено'], 1240],
    ['ВК-9', 'Офіс — печиво щотижня', '+38 067 222 33 44', 'Бойко А.', 1, '06.12', ['amber', 'передоплата 200,00 ₴'], 496],
  ]

  /* ---------- спільне: демо-дані на сторінці ---------- */
  const SELLER = 'Коваленко О.'
  $$('span, button, p, div').forEach((e) => {
    if (e.children.length) return
    if (e.textContent.includes('Тестовий В.')) e.textContent = e.textContent.replace('Тестовий В.', SELLER)
    if (e.textContent.trim() === 'Тестова мережа') e.textContent = 'Моя мережа'
  })
  $$('span').filter((s) => !s.children.length && s.textContent.trim() === 'В').forEach((s) => (s.textContent = 'К'))
  // зміна відкрита
  const shift = $$('button').find((b) => b.textContent.trim() === 'Зміна закрита')
  if (shift) {
    shift.lastChild.textContent = 'Зміна №12'
    shift.firstElementChild.style.background = 'var(--color-gs-green, #2a7a3b)'
  }
  // столи: «Стіл 1 · Коваленко О. · 7», «Стіл 2 · Бондар І. · 2»
  $$('[role="radiogroup"][aria-label="Робочі столи"] button[role="radio"]').forEach((b, i) => {
    b.textContent = i === 0 ? `Стіл 1 · ${SELLER} · ${inCart.reduce((s, p) => s + p[5], 0)}` : 'Стіл 2 · Бондар І. · 2'
  })

  const thumbHtml = (p) =>
    `<span class="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md text-xs font-bold text-white" style="background:${p[2]}">${letters(p[0])}</span>`

  // таблиця товарів (ПК)
  const tbody = $('tbody')
  if (tbody && !phone) {
    const rows = $$('tr', tbody)
    const tpl = rows.find((r) => r.getAttribute('aria-label')?.includes('Чай')) ?? rows[0]
    const offRow = rows.find((r) => r !== tpl)
    const plusBtn = offRow?.querySelector('button[aria-label^="Додати"]')
    tbody.innerHTML = ''
    for (const p of P) {
      const r = tpl.cloneNode(true)
      r.setAttribute('aria-label', `Картка товару «${p[0]}»`)
      const nameCell = r.cells[0]
      const img = nameCell.querySelector('img')
      ;(img?.closest('span[class*="size-10"]') ?? img)?.replaceWith(h(thumbHtml(p)))
      const nm = nameCell.querySelector('.line-clamp-2')
      if (nm) nm.textContent = p[0]
      if (!p[4]) nameCell.firstElementChild.classList.add('opacity-55')
      const stock = r.cells[1]
      const leaf = [...stock.querySelectorAll('*')].reverse().find((e) => !e.children.length) ?? stock
      leaf.textContent = p[4] ? `${p[4]} шт` : 'Немає'
      if (!p[4]) leaf.closest('span').style.color = 'var(--color-gs-red-fg, #c42a31)'
      r.cells[2].querySelector('.font-semibold').textContent = money(p[3])
      const add = r.cells[3]
      if (!p[5] && plusBtn) {
        const b = plusBtn.cloneNode(true)
        if (p[4]) b.removeAttribute('disabled')
        add.innerHTML = ''
        add.append(b)
      } else add.querySelector('button').textContent = p[5]
      tbody.append(r)
    }
  }

  // кошик
  const ul = $('ul[aria-label="Товари в кошику"]')
  if (ul) {
    const tpl = ul.firstElementChild
    ul.innerHTML = ''
    for (const p of inCart) {
      const li = tpl.cloneNode(true)
      const top = li.firstElementChild
      const info = top.firstElementChild
      info.children[0].textContent = p[0]
      info.children[1].textContent = `${money(p[3])} × ${p[5]} шт`
      if (p[6]) info.append(h(`<span class="text-xs font-medium text-gs-green-fg tabular-nums">Знижка −${money(lineOff(p))} (${p[6]}%)</span>`))
      top.querySelector('button[aria-label^="Знижка"]')?.removeAttribute('disabled')
      const inputs = $$('input', li)
      if (inputs[0]) inputs[0].setAttribute('value', p[3].toFixed(2).replace('.', ','))
      if (inputs[1]) inputs[1].setAttribute('value', String(p[5]))
      const sum = li.lastElementChild.lastElementChild
      sum.innerHTML = `${p[6] ? `<span class="text-xs text-muted-foreground line-through">${money(p[3] * p[5])}</span>` : ''}<span class="text-base font-semibold">${money(p[3] * p[5] - lineOff(p))}</span>`
      ul.append(li)
    }
  }
  // низ кошика: разом, знижка, покупець, до сплати, оплата
  const totalLabel = byText('span', 'Разом')
  const totalRow = totalLabel?.parentElement
  if (totalRow) {
    totalRow.lastElementChild.className = 'tabular-nums text-lg font-semibold text-muted-foreground line-through'
    totalRow.lastElementChild.textContent = money(gross)
    totalRow.after(h(`<div class="flex items-center justify-between gap-2"><span class="text-sm text-muted-foreground">Знижка</span><span class="text-sm font-semibold text-gs-green-fg tabular-nums">−${money(off)}</span></div>`))
  }
  const phoneInput = $('input[id$="-phone"]')
  if (phoneInput) phoneInput.setAttribute('value', '+38 067 123 45 67')
  const buyer = $('section[aria-label="Покупець"]')
  const dueRow = h(`<div class="flex items-center justify-between gap-2"><span class="text-sm font-medium">До сплати</span><span class="text-3xl font-bold tracking-tight leading-none tabular-nums">${money(net)}</span></div>`)
  buyer?.after(dueRow)
  buyer?.append(h(`<p class="text-sm text-muted-foreground">Мельник Ірина · знижка 7% · 120 бонусів</p>`))
  const payBtn = $$('button').find((b) => b.textContent.startsWith('Оплатити'))
  if (payBtn) {
    payBtn.removeAttribute('disabled')
    payBtn.textContent = `Оплатити ${money(net)}`
  }
  const cash = $$('[role="radio"]').find((r) => r.textContent.trim() === 'Готівка')
  if (cash) {
    cash.setAttribute('aria-checked', 'true')
    cash.dataset.state = 'checked'
  }
  $$('[role="radiogroup"]').forEach((g) => g.querySelectorAll('[disabled]').forEach((e) => e.removeAttribute('disabled')))

  /* ---------- місця для варіантів ---------- */
  const cartTitle = $$('h2, h3, div, span').find((e) => e.textContent.trim() === 'Кошик' && !e.closest('.sr-only') && !e.children.length)
  const header = cartTitle?.parentElement // назва → дії → ×
  const clearBtn = byText('button', 'Очистити кошик')
  const panelBody = ul?.parentElement
  const panelFoot = panelBody?.nextElementSibling
  // телефон: назва «Кошик» стискалась у стовпчик (кнопки забирали ширину) — у макеті назва займає свій рядок
  // телефон: перший рядок — «Кошик · Зміна · ×», другий — дії кошика (на всю ширину)
  const phoneHeader = () => {
    if (!phone || !header) return
    const kids = [...header.children]
    const box = kids.find((c, i) => c !== cartTitle && i < kids.length - 1 && c.querySelector('button'))
    header.classList.add('flex-wrap')
    cartTitle.style.whiteSpace = 'nowrap'
    cartTitle.style.flex = '1 1 auto'
    const top = () => { for (let el = header; el; el = el.parentElement) el.scrollTop = 0 }
    top()
    setTimeout(top, 300)
    setTimeout(top, 1200)
    if (box) {
      box.style.flexBasis = '100%'
      box.style.order = '9'
      box.style.justifyContent = 'flex-start'
      box.style.gap = '8px'
      for (const b of box.querySelectorAll('button')) {
        if (b.textContent.includes('Зміна')) { b.style.marginLeft = 'auto'; continue }
        if (!b.textContent.trim()) continue
        b.style.setProperty('width', 'auto', 'important')
        b.style.setProperty('padding', '0 12px', 'important')
        b.style.setProperty('gap', '6px', 'important')
        b.style.flexShrink = '0'
      }
      const shift = [...box.querySelectorAll('button')].find((b) => b.textContent.includes('Зміна'))
      if (shift) { const w = shift.parentElement === box ? shift : shift.parentElement; w.style.marginLeft = '0'; w.style.alignSelf = 'center'; cartTitle.after(w) }
    }
  }

  const headerActions = (html) => {
    const box = clearBtn?.parentElement
    if (!box) return
    clearBtn.remove()
    box.prepend(...[...h(`<div>${html}</div>`).children])
  }
  // ПК: «Відкласти» — у рядку «Продає …» праворуч (у шапці місця на три кнопки немає — назва стискається)
  const sellerSave = () => {
    const sellerRow = header?.nextElementSibling
    if (!sellerRow || phone) return
    sellerRow.classList.add('flex', 'items-center', 'justify-between', 'gap-3')
    sellerRow.append(h(btn('secondary', ico('save') + 'Відкласти', 'h-10 px-3 shrink-0')))
  }
  const tools = phone
    ? btn('secondary', ico('save') + 'Відкласти', 'h-10 px-3') + btn('secondary', `${ico('list')}Кошики ${chip('muted', '4')}`, 'h-10 px-3') + btn('icon', ico('trash'), 'size-10 text-gs-red-fg')
    : btn('secondary', `${ico('list')}Кошики ${chip('muted', '4')}`, 'h-10 px-3') + `<span title="Очистити кошик">${btn('icon', ico('trash'), 'size-10 text-gs-red-fg')}</span>`

  const listRows = (withDesks) =>
    (withDesks
      ? [
          ['Стіл 1', `${SELLER} · 4 позиції`, null, null, ['accent', 'відкритий стіл'], net],
          ['Стіл 2', 'Бондар І. · 2 позиції', null, null, ['accent', 'відкритий стіл'], 380],
        ]
      : []
    )
      .concat(STASH.map((s) => [s[0], s[1], s[2], s[5], s[6], s[7], s[3], s[4]]))
      .map(
        ([no, name, tel, when, st, sum, who, n]) => `<li class="flex items-start gap-3 py-3 first:pt-0">
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <span class="text-sm font-medium break-words"><span class="text-muted-foreground">${no}</span> · ${name}</span>
        ${tel ? `<span class="text-xs text-muted-foreground tabular-nums">${who} · ${tel}</span><span class="text-xs text-muted-foreground">${n} позиції · забрати ${when}</span>` : ''}
      </div>
      <div class="flex shrink-0 flex-col items-end gap-1"><span class="text-base font-semibold tabular-nums">${money(sum)}</span>${st[0] === 'accent' ? `<span class="inline-flex h-6 items-center rounded-sm bg-gs-accent px-2 text-xs font-semibold text-gs-accent-fg">${st[1]}</span>` : chip(st[0], st[1])}</div>
    </li>`
      )
      .join('')

  const pills = (active) =>
    `<div class="flex gap-2">${[['Усі · 6'], ['Столи · 2'], ['Відкладені · 4']]
      .map(([t], i) => `<span class="inline-flex h-10 items-center rounded-md px-3 text-sm font-semibold whitespace-nowrap ${i === active ? 'bg-gs-accent text-gs-accent-fg' : ''}">${t}</span>`)
      .join('')}</div>`
  const cardBg = () => getComputedStyle($('tbody td')).backgroundColor || '#fffdf8'
  const lineColor = () => getComputedStyle($('table').parentElement).borderTopColor || '#ddd6c9'
  const field = (text) => `<div class="flex h-10 items-center gap-2 rounded-md bg-gs-field px-3 text-sm text-muted-foreground">${ico('search')}${text}</div>`

  // відкритий відкладений кошик (видача): смуга над товарами + передоплата в підсумку + «Доплатити й видати»
  const openSaved = () => {
    const tabs = $('[role="radiogroup"][aria-label="Робочі столи"]')
    if (tabs) {
      const first = tabs.firstElementChild
      const tab = first.cloneNode(true)
      tab.querySelector('button[role="radio"]').innerHTML = `<span class="inline-flex items-center gap-1.5">${ico('save')}ВК-12 · Мельник І.</span>`
      first.after(tab)
      // стіл 1 — не вибраний
      first.className = tabs.children[2]?.className ?? first.className
      first.querySelector('button[role="radio"]').textContent = `Стіл 1 · ${SELLER} · 3`
    }
    if (cartTitle) cartTitle.textContent = 'ВК-12'
    panelBody?.prepend(
      h(`<section class="flex flex-col gap-1 rounded-lg border border-gs-line p-3">
        <span class="flex items-center justify-between gap-2"><span class="text-sm font-semibold">Замовлення — кавоварка й мед</span>${chip('amber', 'відкладений')}</span>
        <span class="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">${ico('phone', 'size-3.5')}Мельник Ірина · +38 067 123 45 67</span>
        <span class="flex items-center gap-1.5 text-xs text-muted-foreground">${ico('clock', 'size-3.5')}Забрати 05.12 · відклала Бондар І. 03.12 о 14:20</span>
      </section>`)
    )
    const prepay = 500
    dueRow.before(h(`<div class="flex items-center justify-between gap-2"><span class="flex items-center gap-1.5 text-sm text-muted-foreground">${ico('receipt', 'size-3.5')}Передоплата · чек №1324</span><span class="text-sm font-semibold text-gs-green-fg tabular-nums">−${money(prepay)}</span></div>`))
    dueRow.lastElementChild.textContent = money(net - prepay)
    dueRow.firstElementChild.textContent = 'Доплатити'
    if (payBtn) payBtn.textContent = `Доплатити ${money(net - prepay)} і видати`
    headerActions(btn('secondary', 'Зберегти', 'h-10 px-3') + btn('icon', ico('more'), 'size-10'))
  }

  if (v === 'J1') {
    headerActions(tools)
    sellerSave()
    phoneHeader()
  }
  if (v === 'J2') {
    headerActions(btn('icon', ico('x'), 'size-10'))
    if (cartTitle) cartTitle.textContent = 'Кошики'
    $$('button[aria-label="Закрити"]').forEach((b) => b.remove())
    const sellerRow = header?.nextElementSibling
    if (sellerRow && sellerRow !== panelBody) sellerRow.remove()
    if (panelBody) {
      panelBody.innerHTML = `${field('Назва, номер, телефон')}${pills(0)}<ul class="flex flex-col divide-y">${listRows(true)}</ul>
        <p class="text-xs text-muted-foreground">Натиснули кошик — він відкривається на вільному столі: доплатити й видати, змінити або скасувати.</p>`
    }
    panelFoot?.remove()
  }
  if (v === 'OPEN') {
    openSaved()
    phoneHeader()
  }
  if (v === 'Z1') {
    headerActions(`<span title="Очистити кошик">${btn('icon', ico('trash'), 'size-10 text-gs-red-fg')}</span>`)
    sellerSave()
    const tabs = $('[role="radiogroup"][aria-label="Робочі столи"]')
    const bar = tabs?.parentElement
    if (bar) {
      const plus = bar.lastElementChild
      const pick = h(`<div class="relative shrink-0">${btn('secondary', `${ico('save')}Відкладені ${chip('amber', '4')}${ico('down')}`, 'h-10 px-3 bg-gs-a200')}
        <div class="absolute top-12 right-0 z-40 flex flex-col gap-1 rounded-xl p-2" style="width:460px;background:${cardBg()};border:1px solid ${lineColor()};box-shadow:0 12px 32px #0c0c0d33">
          ${STASH.map(
            (s, i) => `<div class="flex items-start gap-3 rounded-md px-2 py-2 ${i === 0 ? 'bg-gs-a100' : ''}">
              <div class="flex min-w-0 flex-1 flex-col gap-0.5"><span class="text-sm font-medium"><span class="text-muted-foreground">${s[0]}</span> · ${s[1]}</span><span class="text-xs text-muted-foreground tabular-nums">${s[3]} · ${s[2]} · забрати ${s[5]}</span></div>
              <div class="flex shrink-0 flex-col items-end gap-1"><span class="text-sm font-semibold tabular-nums">${money(s[7])}</span>${chip(s[6][0], s[6][1])}</div></div>`
          ).join('')}
          <div class="px-2 pt-1 text-xs text-muted-foreground">Вибрали — кошик відкривається окремим столом (жовтим): доплатити й видати, змінити чи скасувати.</div>
        </div></div>`)
      plus.before(pick)
    }
  }
  if (v === 'I1') {
    phoneHeader()
    payBtn?.parentElement?.append(h(btn('secondary', `${ico('save')}Відкласти як замовлення`, 'h-10 w-full mt-1 border border-gs-line')))
    if (!payBtn?.parentElement) payBtn?.after(h(btn('secondary', `${ico('save')}Відкласти як замовлення`, 'h-10 w-full border border-gs-line')))
    navOrders(false)
  }
  if (v === 'I2') {
    navOrders(true)
    ordersPage()
  }

  function navOrders(active) {
    const cheky = $$('a').find((a) => a.textContent.trim() === 'Чеки')
    if (!cheky) return
    const a = cheky.cloneNode(true)
    a.querySelector('svg').outerHTML = ico('pkg')
    a.querySelector('span').textContent = 'Замовлення'
    a.append(h(chip('amber', '4')))
    cheky.after(a)
    if (active) {
      const kasa = $$('a').find((x) => x.textContent.trim() === 'Каса')
      if (kasa) {
        const cls = kasa.className
        kasa.className = cheky.className
        a.className = cls
      }
    }
  }

  function ordersPage() {
    const frame = $('table')?.parentElement
    const mainSearch = $$('input[type="search"]').find((i) => (i.placeholder ?? '').includes('артикулом'))
    let column = frame?.parentElement
    while (column && mainSearch && !column.contains(mainSearch)) column = column.parentElement
    // ліва частина: «Замовлення» замість товарів
    if (column) {
      let keep = frame
      while (keep.parentElement !== column) keep = keep.parentElement
      ;[...column.children].forEach((e) => {
        if (e !== keep) e.style.display = 'none'
      })
      frame.style.overflow = 'hidden'
      const head = h(`<div class="flex flex-col gap-3">
        <div class="flex items-center gap-3"><h1 class="min-w-0 flex-1 text-2xl font-bold tracking-tight">Замовлення</h1><div class="w-80">${field('Назва, номер, телефон')}</div></div>
        <div class="flex gap-2">${['Очікують · 4', 'Видані', 'Скасовані'].map((t, i) => `<span class="inline-flex h-10 items-center rounded-md px-3 text-sm font-semibold ${i === 0 ? 'bg-gs-accent text-gs-accent-fg' : ''}">${t}</span>`).join('')}</div></div>`)
      head.style.position = 'relative'
      head.style.zIndex = '21'
      keep.before(head)
      column.style.setProperty('--glass-top', '0px')
      column.style.setProperty('--glass-head', '0px')
      for (let el = frame; el && el !== column.parentElement; el = el.parentElement) {
        el.style.setProperty('mask-image', 'none', 'important')
        el.style.setProperty('-webkit-mask-image', 'none', 'important')
      }
      column.scrollTop = 0
    }
    const table = $('table')
    if (table) {
      for (const el of [table.tHead, table.tHead.rows[0], ...table.tHead.rows[0].cells]) {
        el.style.setProperty('position', 'static', 'important')
        el.style.setProperty('top', 'auto', 'important')
        el.style.setProperty('transform', 'none', 'important')
        el.style.setProperty('visibility', 'visible', 'important')
        el.style.setProperty('opacity', '1', 'important')
      }
      const thead = table.tHead.rows[0]
      const thCls = thead.cells[1].className
      const thStart = thead.cells[0].className
      thead.innerHTML = ['Номер', 'Назва', 'Клієнт', 'Забрати', 'Оплата', 'Сума'].map((t, i) => `<th class="${i === 1 ? thStart : thCls}" ${i === 1 ? 'data-align="start"' : ''}>${t}</th>`).join('')
      const tdCls = tbody.rows[0]?.cells[1].className ?? ''
      const tdStart = (tbody.rows[0]?.cells[0].className ?? '').replace(/min-w-\S+/g, '')
      const trCls = tbody.rows[0]?.className ?? ''
      table.tHead.style.setProperty('display', 'none', 'important')
      const headCells = ['Номер', 'Назва', 'Клієнт', 'Забрати', 'Оплата', 'Сума']
        .map((t, i) => `<td class="${i === 1 ? tdStart : tdCls}" ${i === 1 ? 'data-align="start"' : ''} style="height:44px;padding-top:0;padding-bottom:0;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;opacity:.6">${t}</td>`)
        .join('')
      tbody.innerHTML = `<tr class="${trCls}" style="background:color-mix(in srgb, currentColor 5%, transparent)">${headCells}</tr>` + STASH.map(
        (s, i) => `<tr class="${trCls} ${i === 0 ? 'bg-gs-a100' : ''}"><td class="${tdCls} font-semibold">${s[0]}</td><td class="${tdStart}" data-align="start"><span class="font-medium">${s[1]}</span><span class="block text-xs text-muted-foreground">${s[4]} позиції · відклала Бондар І.</span></td><td class="${tdCls} tabular-nums">${s[3]}<span class="block text-xs text-muted-foreground">${s[2]}</span></td><td class="${tdCls}">${s[5]}</td><td class="${tdCls}">${chip(s[6][0], s[6][1])}</td><td class="${tdCls} font-semibold tabular-nums">${money(s[7])}</td></tr>`
      ).join('')
    }
    // праворуч — картка замовлення
    if (cartTitle) cartTitle.textContent = 'ВК-12'
    headerActions(btn('icon', ico('x'), 'size-10'))
    const sellerRow = header?.nextElementSibling
    if (sellerRow && sellerRow !== panelBody) sellerRow.remove()
    if (panelBody) {
      panelBody.innerHTML = `<section class="flex flex-col gap-1"><span class="text-base font-semibold">Замовлення — кавоварка й мед</span>
          <span class="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">${ico('phone', 'size-3.5')}Мельник Ірина · +38 067 123 45 67</span>
          <span class="flex items-center gap-1.5 text-sm text-muted-foreground">${ico('clock', 'size-3.5')}Забрати 05.12 · відклала Бондар І. 03.12 о 14:20</span></section>
        <ul class="flex flex-col divide-y">${inCart.map((p) => `<li class="flex items-start gap-3 py-2.5">${thumbHtml(p)}<span class="flex min-w-0 flex-1 flex-col"><span class="text-sm font-medium">${p[0]}</span><span class="text-xs text-muted-foreground tabular-nums">${money(p[3])} × ${p[5]} шт${p[6] ? ` · −${p[6]}%` : ''}</span></span><span class="text-sm font-semibold tabular-nums">${money(p[3] * p[5] - lineOff(p))}</span></li>`).join('')}</ul>
        <div class="flex flex-col gap-2 rounded-lg border border-gs-line p-3">
          <div class="flex items-center justify-between"><span class="text-sm text-muted-foreground">Сума замовлення</span><span class="text-sm font-semibold tabular-nums">${money(net)}</span></div>
          <div class="flex items-center justify-between"><span class="flex items-center gap-1.5 text-sm text-muted-foreground">${ico('receipt', 'size-3.5')}Передоплата · чек №1324 · 03.12</span><span class="text-sm font-semibold text-gs-green-fg tabular-nums">−${money(500)}</span></div>
          <div class="flex items-center justify-between"><span class="text-sm font-medium">Доплатити при видачі</span><span class="text-2xl font-bold tabular-nums">${money(net - 500)}</span></div>
        </div>`
    }
    if (panelFoot) {
      panelFoot.innerHTML = `${btn('primary', `${ico('check')}Видати в касі`, 'h-10 w-full')}<div class="grid grid-cols-2 gap-3">${btn('secondary', 'Змінити', 'h-10 w-full border border-gs-line')}${btn('secondary', 'Скасувати', 'h-10 w-full border border-gs-line text-gs-red-fg')}</div>`
    }
  }

  /* ---------- компактний кошик: C (сама структура), K (меню ⋯), L / L2 (розділена кнопка оплати й форма «Відкласти»),
     M1 / M2 (вкладки «Кошик · Відкладені»), O (виданий відкладений) ---------- */
  const LAYOUT = ['A', 'A2', 'A3', 'B', 'B2', 'V', 'V2'].includes(v)
  const COMPACT = LAYOUT || ['C', 'K', 'L', 'L2', 'M1', 'M2', 'O', 'P', 'R'].includes(v)
    // П / Р (власник 2026-12-03: «товар всегда развернутый… придумай удобнее»): усе видно одразу; суми — із заокругленням до 1 ₴
    const ALWAYS = v === 'P' || v === 'R' || LAYOUT
  if (COMPACT && header && ul) {
    const panel = header.parentElement
    const sellerRow = header.nextElementSibling?.textContent.includes('Продає') ? header.nextElementSibling : null
    const body = ul.parentElement
    const foot = body.nextElementSibling
    const fieldCls = 'text-sm'
    const fieldSt = 'height:40px;border:0;outline:0;border-radius:10px;background:var(--gs-field);padding:0 12px;color:inherit;font:inherit;font-size:14px;'
    const segGroup = cash?.closest('[role="radiogroup"]')
    const pcs = inCart.reduce((s, p) => s + p[5], 0)
    const line = 'var(--gs-line)'
    const menuBox = (html, pos) =>
      `<div style="position:absolute;${pos};z-index:60;min-width:264px;padding:6px;border-radius:14px;background:var(--card);border:1px solid ${line};box-shadow:var(--gs-shadow-menu)">${html}</div>`
    const menuItem = (icon, text, extra = '', tone = '') =>
      `<div class="flex h-10 items-center gap-3 rounded-md px-3 text-sm font-medium" style="${tone}">${icon ? ico(icon) : ''}<span class="flex-1">${text}</span>${extra}</div>`
    const menuSep = `<div style="height:1px;background:${line};margin:6px 4px"></div>`
    const opened = v === 'O'
    const prepay = 500

    // шапка: назва · кількість · продавець · ⋯ (на телефоні ще зміна і ×)
    const seller = `<button type="button" class="${CLS.secondary} h-10 px-2" style="gap:6px;max-width:${phone ? 64 : 176}px"><span style="display:flex;width:24px;height:24px;flex-shrink:0;align-items:center;justify-content:center;border-radius:999px;background:var(--foreground);color:var(--background);font-size:11px;font-weight:700">К</span>${phone ? '' : `<span class="truncate text-sm">${SELLER}</span>`}${ico('down', 'size-4 shrink-0 opacity-60')}</button>`
    const title = opened ? 'ВК-12' : 'Кошик'
    const tabs = v.startsWith('M')
      ? `<div class="flex h-10 flex-1 items-center rounded-md p-1" style="background:var(--gs-seg-track);min-width:0">${[
          ['Кошик', pcs],
          ['Відкладені', 4],
        ]
          .map(
            ([t, n], i) =>
              `<span class="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-sm text-sm font-semibold whitespace-nowrap" style="height:32px;${(v === 'M1') === (i === 0) ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);box-shadow:var(--gs-shadow-border)' : 'opacity:.75'}">${t} <span class="tabular-nums opacity-60">${n}</span></span>`
          )
          .join('')}</div>`
      : `<span class="flex min-w-0 flex-1 items-baseline gap-2"><span class="text-xl font-bold tracking-tight">${title}</span><span class="text-sm text-muted-foreground tabular-nums whitespace-nowrap">${opened ? 'відкладений' : `${pcs} шт`}</span></span>`
    const shiftChip = phone ? `<span class="flex h-10 shrink-0 items-center gap-1.5 px-1 text-sm font-semibold whitespace-nowrap"><span style="width:8px;height:8px;border-radius:999px;background:var(--gs-green)"></span>№12</span>` : ''
    header.style.position = 'relative'
    header.style.alignItems = 'center'
    header.style.flexWrap = 'nowrap'
    header.innerHTML = `${tabs}${v === 'M2' ? '' : seller}${shiftChip}${btn('icon', ico('more'), 'size-10' + (v === 'K' ? ' bg-gs-field' : ''))}${phone ? btn('icon', ico('x'), 'size-10') : ''}`
    if (v === 'K')
      header.insertAdjacentHTML(
        'beforeend',
        menuBox(
          menuItem('save', 'Відкласти кошик…') +
            menuItem('list', 'Відкладені кошики', chip('muted', '4')) +
            menuSep +
            menuItem('', '<span class="flex items-center gap-3"><span style="width:16px;height:16px;border-radius:4px;border:2px solid currentColor;flex-shrink:0"></span>Фіскалізувати чек</span>') +
            menuItem('trash', 'Очистити кошик', '', 'color:var(--gs-red-fg)'),
          'right:12px;top:56px'
        )
      )
    sellerRow?.remove()

    // товари: рядок ~64px — назва (2 рядки) і ціна × кількість, лічильник, сума; натиснутий рядок розкривається
    const stepper = (n) =>
      `<div class="flex h-10 shrink-0 items-center rounded-md" style="background:var(--gs-field)"><span style="display:flex;width:32px;height:40px;align-items:center;justify-content:center;font-size:18px;opacity:.6">−</span><span class="text-sm font-semibold tabular-nums" style="width:26px;text-align:center">${n}</span><span style="display:flex;width:32px;height:40px;align-items:center;justify-content:center;font-size:18px;opacity:.6">+</span></div>`
    const roundOff = (p) => (p[6] ? p[3] * p[5] - Math.round(p[3] * p[5] - lineOff(p)) : 0)
    const priceField = (p, w) => `<div class="flex h-10 shrink-0 items-center justify-between gap-1 rounded-md px-3 text-sm" style="background:var(--gs-field);width:${w}"><span class="font-semibold tabular-nums">${p[3].toLocaleString('uk-UA')}</span><span class="text-muted-foreground">₴</span></div>`
    const pctBtn = (p) => p[6] ? `<button type="button" class="${CLS.secondary} h-10 shrink-0 px-3 tabular-nums" style="color:var(--gs-green-fg);gap:4px">−${p[6]}%</button>` : btn('secondary', '%', 'h-10 w-10 shrink-0 px-0')
    const trashBtn = btn('secondary', ico('trash'), 'h-10 w-10 shrink-0 px-0" style="color:var(--gs-red-fg)')
    const rows = inCart
      .map((p, i) => {
        if (ALWAYS) {
          const sumR = p[3] * p[5] - roundOff(p)
          const old = p[6] ? `<div class="text-xs text-muted-foreground line-through tabular-nums">${money(p[3] * p[5])}</div>` : ''
          const sumHtml = `<div style="text-align:right;flex-shrink:0">${old}<div class="text-sm font-semibold tabular-nums whitespace-nowrap">${money(sumR)}</div></div>`
          const name = `<div class="text-sm font-medium" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:18px">${p[0]}</div>`
          const meta = `<div class="text-xs text-muted-foreground tabular-nums" style="margin-top:2px">Арт. ${p[1]}${p[6] ? ` · <span style="color:var(--gs-green-fg)">знижка −${money(roundOff(p))}</span>` : ''}</div>`
          if (v === 'P' || LAYOUT)
            return `<li style="padding:10px 0;border-bottom:1px solid ${line}">
              <div class="flex items-start gap-3"><div style="min-width:0;flex:1">${name}${meta}</div>${sumHtml}</div>
              <div class="flex items-center gap-2" style="margin-top:8px">${priceField(p, phone ? '96px' : '112px')}${stepper(p[5])}<span style="flex:1"></span>${pctBtn(p)}${trashBtn}</div>
            </li>`
          return `<li style="padding:12px;border:1px solid ${line};border-radius:12px;margin-bottom:8px">
              <div class="flex items-start gap-3"><div style="min-width:0;flex:1">${name}${meta}</div>${sumHtml}</div>
              <div class="flex items-center gap-2" style="margin-top:8px">${priceField(p, phone ? '92px' : '104px')}${stepper(p[5])}${pctBtn(p)}<span style="flex:1"></span>${btn('secondary', ico('x'), 'h-10 w-10 shrink-0 px-0" style="border:0;color:var(--gs-red-fg)')}</div>
            </li>`
        }
        const sum = p[3] * p[5] - lineOff(p)
        const expanded = v === 'C' && i === 0
        return `<li style="padding:8px 0;border-bottom:1px solid ${line}">
          <div style="display:grid;grid-template-columns:minmax(0,1fr) auto ${phone ? 84 : 92}px;gap:8px;align-items:center">
            <div style="min-width:0">
              <div class="text-sm font-medium" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:18px">${p[0]}</div>
              <div class="text-xs text-muted-foreground tabular-nums" style="margin-top:2px">${money(p[3])}${p[6] ? ` · <span style="color:var(--gs-green-fg)">−${p[6]}%</span>` : ''}</div>
            </div>
            ${stepper(p[5])}
            <div style="text-align:right">${p[6] ? `<div class="text-xs text-muted-foreground line-through tabular-nums">${money(p[3] * p[5])}</div>` : ''}<div class="text-sm font-semibold tabular-nums whitespace-nowrap">${money(sum)}</div></div>
          </div>
          ${
            expanded
              ? `<div class="flex items-center gap-2" style="margin-top:8px">
              <div class="flex h-10 flex-1 items-center justify-between rounded-md px-3 text-sm" style="background:var(--gs-field)"><span class="text-muted-foreground">Ціна</span><span class="font-semibold tabular-nums">1570,00 ₴</span></div>
              ${btn('secondary', phone ? '%' : '% Знижка', 'h-10 shrink-0 px-3')}${btn('icon', ico('trash'), 'size-10 text-gs-red-fg')}
            </div>`
              : ''
          }
        </li>`
      })
      .join('')
    const savedRows = STASH.map(
      (s) => `<li style="padding:10px 0;border-bottom:1px solid ${line}">
        <div class="flex items-center justify-between gap-3"><span class="min-w-0 truncate text-sm font-medium"><span class="text-muted-foreground">${s[0]}</span> · ${s[1]}</span><span class="shrink-0 text-sm font-semibold tabular-nums">${money(s[7])}</span></div>
        <div class="flex items-center justify-between gap-3" style="margin-top:4px"><span class="min-w-0 truncate text-xs text-muted-foreground tabular-nums">${s[3]} · ${s[2]} · забрати ${s[5]}</span>${chip(s[6][0], s[6][1])}</div>
      </li>`
    ).join('')
    const openedCard = `<section class="flex flex-col gap-1 rounded-lg p-3" style="border:1px solid var(--gs-amber);margin-bottom:4px">
        <span class="flex items-center justify-between gap-2"><span class="truncate text-sm font-semibold">Замовлення — кавоварка й мед</span><span class="text-xs text-muted-foreground whitespace-nowrap">забрати 05.12</span></span>
        <span class="truncate text-xs text-muted-foreground tabular-nums">Мельник Ірина · +38 067 123 45 67 · відклала Бондар І.</span>
      </section>`
    body.innerHTML =
      v === 'M2'
        ? `<div class="flex h-10 items-center gap-2 rounded-md px-3 text-sm text-muted-foreground" style="background:var(--gs-field);margin-bottom:4px">${ico('search')}Назва, номер, телефон</div><ul>${savedRows}</ul><p class="text-xs text-muted-foreground" style="margin-top:10px">Натиснули — кошик відкривається на вільному столі: доплатити й видати, змінити або скасувати.</p>`
        : `${opened ? openedCard : ''}<ul aria-label="Товари в кошику">${rows}</ul>`

    // низ: підсумок одним рядком, покупець одним рядком, до сплати, спосіб, отримано · решта, оплата
    const seg = segGroup ? segGroup.outerHTML : ''
    const netR = inCart.reduce((a, p) => a + p[3] * p[5] - (ALWAYS ? roundOff(p) : lineOff(p)), 0)
    const offR = gross - netR
    const sumLine = `<div class="flex items-center justify-between gap-2 text-sm text-muted-foreground tabular-nums"><span>Разом <span class="line-through">${money(gross)}</span></span><span>знижка <span class="font-semibold" style="color:var(--gs-green-fg)">−${money(ALWAYS ? offR : off)}</span></span></div>`
    const client = `<div class="flex h-10 items-center gap-2 rounded-md px-3 text-sm" style="background:var(--gs-field)"><span style="display:flex;width:24px;height:24px;flex-shrink:0;align-items:center;justify-content:center;border-radius:999px;background:var(--foreground);color:var(--background);font-size:10px;font-weight:700">МІ</span><span class="min-w-0 flex-1 truncate"><span class="font-medium">Мельник Ірина</span> <span class="text-muted-foreground tabular-nums">· 067 123 45 67</span></span><span class="shrink-0 text-xs font-semibold tabular-nums" style="color:var(--gs-green-fg)">+24,83 бон.</span></div>`
    const dueVal = opened ? netR - prepay : netR
    const due = `<div class="flex items-baseline justify-between gap-2"><span class="text-sm font-medium">${opened ? 'Доплатити' : 'До сплати'}</span><span class="text-3xl font-bold tracking-tight leading-none tabular-nums">${money(dueVal)}</span></div>`
    const prepayLine = `<div class="flex items-center justify-between gap-2 text-sm text-muted-foreground tabular-nums"><span class="flex items-center gap-1.5">${ico('receipt', 'size-3.5')}Передоплата · чек №1324</span><span class="font-semibold" style="color:var(--gs-green-fg)">−${money(prepay)}</span></div>`
    const receivedOld = `<div class="flex items-center gap-3"><input class="${fieldCls}" style="${fieldSt}flex:1;min-width:0" value="2 500,00" aria-label="Отримано"><span class="shrink-0 text-sm text-muted-foreground whitespace-nowrap">Решта <span class="font-semibold text-foreground tabular-nums">16,70 ₴</span></span></div>`
    const received = ALWAYS ? `<div style="display:flex;flex-direction:column;gap:6px"><span class="text-sm font-medium">Отримано</span><input class="${fieldCls}" style="${fieldSt}text-align:right" value="3 000,00 ₴" aria-label="Отримано"></div><div class="flex items-center justify-between text-sm"><span class="text-muted-foreground">Решта</span><span class="text-base font-semibold tabular-nums">${money(3000 - dueVal)}</span></div>` : receivedOld
    const clientNew = `<div style="display:flex;flex-direction:column;gap:6px"><span class="text-sm font-medium">Номер телефону</span><input class="${fieldCls}" style="${fieldSt}" value="+38 067 123 45 67" aria-label="Номер телефону"><span class="text-xs text-muted-foreground tabular-nums"><span class="font-medium text-foreground">Мельник Ірина</span> · знижка 7% · бонусів 120,00 · <span style="color:var(--gs-green-fg)">+24,83 за чек</span></span></div>`
    const payText = opened ? `Доплатити ${money(dueVal)} і видати` : `Оплатити ${money(dueVal)}`
    const pay =
      v === 'L'
        ? `<div class="flex gap-1"><button type="button" class="${CLS.primary}" style="flex:1;border-top-right-radius:4px;border-bottom-right-radius:4px">${payText}</button><button type="button" class="${CLS.primary}" style="width:48px;flex:0 0 48px;padding:0;border-top-left-radius:4px;border-bottom-left-radius:4px" aria-label="Інші способи">${ico('down', 'size-5')}</button></div>`
        : v === 'M1'
          ? `<div class="flex gap-2">${btn('secondary', ico('save', 'size-5'), 'shrink-0 px-0" style="width:48px;height:auto;border:1px solid var(--gs-line)')}<button type="button" class="${CLS.primary}" style="flex:1">${payText}</button></div>`
          : `<button type="button" class="${CLS.primary}" style="width:100%">${payText}</button>`
    const gap = 'display:flex;flex-direction:column;gap:10px'
    foot.style.overflow = 'visible'
    foot.style.position = 'relative'
    foot.style.flexShrink = '0'
    if (v === 'M2') foot.remove()
    else if (v === 'L2') {
      // форма «Відкласти» на місці низу кошика — товари лишаються видно
      foot.innerHTML = `<div style="${gap};padding-top:12px;border-top:1px solid ${line}">
        <div class="flex items-center gap-2">${btn('icon', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="size-4"><path d="m15 18-6-6 6-6"/></svg>', 'size-10')}<span class="flex-1 text-base font-semibold">Відкласти кошик</span><span class="text-base font-bold tabular-nums">${money(net)}</span></div>
        <input class="${fieldCls}" style="${fieldSt}" value="Замовлення — кавоварка й мед" aria-label="Назва">
        <div class="flex gap-2"><input class="${fieldCls}" style="${fieldSt}flex:1;min-width:0" value="+38 067 123 45 67" aria-label="Телефон клієнта"><input class="${fieldCls}" style="${fieldSt}width:${phone ? 108 : 120}px" value="Пт, 05.12" aria-label="Забрати"></div>
        <div class="flex h-10 items-center rounded-md p-1" style="background:var(--gs-seg-track)">${['Без оплати', 'Передоплата', 'Повністю']
          .map((t, i) => `<span class="flex h-8 flex-1 items-center justify-center rounded-sm text-sm font-semibold" style="height:32px;${i === 1 ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);box-shadow:var(--gs-shadow-border)' : 'opacity:.75'}">${t}</span>`)
          .join('')}</div>
        <div class="flex gap-2"><input class="${fieldCls}" style="${fieldSt}flex:1;min-width:0" value="500,00 ₴" aria-label="Сума передоплати"><div class="flex h-10 items-center rounded-md p-1" style="background:var(--gs-seg-track)">${['Готівка', 'Картка']
          .map((t, i) => `<span class="flex h-8 items-center justify-center rounded-sm px-3 text-sm font-semibold" style="height:32px;${i === 0 ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);box-shadow:var(--gs-shadow-border)' : 'opacity:.75'}">${t}</span>`)
          .join('')}</div></div>
        <p class="text-xs text-muted-foreground">Залишок до сплати при видачі — ${money(net - 500)}. Чек передоплати — у ДПС одразу.</p>
        <button type="button" class="${CLS.primary}" style="width:100%">Відкласти · взяти 500,00 ₴</button>
      </div>`
    } else {
      foot.innerHTML = `<div style="${gap};padding-top:12px;border-top:1px solid ${line}">${sumLine}${ALWAYS ? clientNew : client}${opened ? prepayLine : ''}${due}${seg}${received}${pay}</div>`
      if (v === 'L')
        foot.insertAdjacentHTML(
          'beforeend',
          menuBox(
            menuItem('save', 'Відкласти без оплати') +
              menuItem('receipt', 'Взяти передоплату й відкласти') +
              menuItem('check', 'Оплатити повністю — видати пізніше') +
              menuSep +
              menuItem('list', 'Відкладені кошики', chip('muted', '4')),
            'right:0;bottom:60px'
          )
        )
    }

    /* ---------- А / Б / В (власник 2026-12-03: «блок покупателя вынести куда-то, должно быть место для товаров»):
       А — покупець кнопкою в шапці кошика (A2 — відкрите віконце з номером; A3 — новий покупець),
       Б — покупець над товарами: ПК — у рядку столів зліва, телефон — рядок угорі кошика (B2 — новий покупець),
       В — оплата окремим кроком: у кошику лише товари й «До оплати →» (V2 — крок оплати) ---------- */
    if (LAYOUT) {
      const gapCol = 'display:flex;flex-direction:column;gap:10px'
      const av = (t, size = 24) =>
        `<span style="display:flex;width:${size}px;height:${size}px;flex-shrink:0;align-items:center;justify-content:center;border-radius:999px;background:var(--gs-accent, #c6f43c);color:#111;font-size:${size > 24 ? 12 : 10}px;font-weight:700">${t}</span>`
      const isNew = v === 'A3' || v === 'B2'
      const buyerLine = `<span class="text-xs text-muted-foreground tabular-nums"><span class="font-medium text-foreground">Мельник Ірина</span> · знижка 7% · ${ico('gift', 'size-3.5 inline -mt-0.5')} 120,00 · <span style="color:var(--gs-green-fg)">+24,83 за чек</span></span>`
      const phoneField = (value, extra = '') =>
        `<div class="flex items-center rounded-md text-sm" style="height:40px;background:var(--gs-field);padding:0 4px 0 12px;${extra}"><span class="flex-1 tabular-nums">${value}</span>${value.length > 4 ? `<span class="flex size-8 items-center justify-center opacity-60">${ico('x')}</span>` : ''}</div>`
      const label = (t, opt = '') => `<span class="text-sm font-medium">${t}${opt ? ` <span class="font-normal text-muted-foreground">· ${opt}</span>` : ''}</span>`
      const bonusRow = `<div class="flex items-center gap-2"><span style="width:36px;height:20px;border-radius:999px;background:var(--gs-seg-track);position:relative;flex-shrink:0"><span style="position:absolute;left:2px;top:2px;width:16px;height:16px;border-radius:999px;background:var(--background)"></span></span><span class="text-sm">Списати бонуси <span class="text-muted-foreground tabular-nums">· є 120,00</span></span></div>`
      const payBtn = (t) => `<button type="button" class="${CLS.primary}" style="width:100%">${t}</button>`
      const dueBig = due
      const sumOne = sumLine

      // --- шапка кошика
      const chipEmpty = `<button type="button" class="${CLS.secondary} h-10 shrink-0 px-3" style="gap:6px">${ico('userPlus')}${phone ? '' : '<span class="text-sm">Покупець</span>'}</button>`
      const chipFound = `<button type="button" class="${CLS.secondary} h-10 min-w-0 px-2" style="gap:6px;max-width:${phone ? 999 : 168}px;${v === 'A2' ? 'background:var(--gs-field)' : ''}">${av('МІ')}<span class="truncate text-sm">Мельник І.</span><span class="shrink-0 text-xs font-semibold" style="color:var(--gs-green-fg)">−7%</span></button>`
      if (v.startsWith('A')) {
        const chip = v === 'A' || v === 'A2' ? chipFound : chipEmpty
        if (phone) {
          // телефон: у шапці тісно (назва · продавець · зміна · ⋯ · ×) — покупець рядком під шапкою, на всю ширину
          header.insertAdjacentHTML(
            'afterend',
            `<div class="px-3" style="padding-bottom:8px"><button type="button" class="${CLS.secondary} h-10 w-full justify-start px-3" style="gap:8px">${v === 'A3' ? `${ico('userPlus')}<span class="text-sm">Покупець · +38 050 765 43 21 · новий</span>` : `${av('МІ')}<span class="min-w-0 flex-1 truncate text-left text-sm"><span class="font-medium">Мельник Ірина</span> <span class="text-muted-foreground">· 120,00 бон.</span></span><span class="shrink-0 text-xs font-semibold" style="color:var(--gs-green-fg)">−7%</span>`}</button></div>`
          )
        } else header.innerHTML = `${tabs.replace(/<span class="text-sm text-muted-foreground tabular-nums whitespace-nowrap">[^<]*<\/span>/, '')}${chip}${seller.replace('max-width:176px', 'max-width:64px').replace(/<span class="truncate text-sm">[^<]*<\/span>/, '')}${btn('icon', ico('more'), 'size-10')}`
        if (v === 'A2' || v === 'A3') {
          // віконце покупця під кнопкою
          const inner =
            v === 'A2'
              ? `${label('Номер телефону')}${phoneField('+38 067 123 45 67')}
                 <div class="flex items-center gap-3 rounded-md" style="padding:10px 12px;border:1px solid ${line}">${av('МІ', 32)}<div class="min-w-0 flex-1"><div class="text-sm font-semibold">Мельник Ірина</div><div class="text-xs text-muted-foreground tabular-nums">знижка 7% · бонусів 120,00 · <span style="color:var(--gs-green-fg)">+24,83 за чек</span></div></div></div>
                 ${bonusRow}
                 <div class="flex items-center justify-between gap-2" style="margin-top:2px"><span class="text-sm font-semibold" style="color:var(--gs-red-fg)">Прибрати покупця</span>${payBtn('Готово').replace('width:100%', 'width:auto;padding:0 20px')}</div>`
              : `${label('Номер телефону')}${phoneField('+38 050 765 43 21')}
                 <div class="flex items-center gap-2 text-sm font-medium">${ico('userPlus')}Новий покупець — створимо з чеком</div>
                 <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div style="${gapCol};gap:6px">${label('Ім’я')}<input style="${fieldSt}" value="Олена"></div><div style="${gapCol};gap:6px">${label('Прізвище', 'необов’язково')}<input style="${fieldSt}" value=""></div></div>
                 <p class="text-xs text-muted-foreground">Бонуси з цього чека: +24,83 — нараховуються новому покупцю.</p>
                 <div class="flex justify-end">${payBtn('Готово').replace('width:100%', 'width:auto;padding:0 20px')}</div>`
          const pop = `<div style="position:absolute;${phone ? 'left:12px;right:12px;top:108px' : 'right:60px;top:56px;width:340px'};z-index:60;padding:12px;border-radius:14px;background:var(--card);border:1px solid ${line};box-shadow:var(--gs-shadow-menu);${gapCol}">${inner}</div>`
          if (getComputedStyle(panel).position === 'static') panel.style.position = 'relative'
          panel.insertAdjacentHTML('beforeend', pop)
        }
        foot.innerHTML = `<div style="${gap};padding-top:12px;border-top:1px solid ${line}">${sumOne}${v === 'A' ? `<div class="flex items-center justify-between text-sm"><span class="text-muted-foreground">Списати бонуси · є 120,00</span><span class="font-medium">ні</span></div>` : ''}${dueBig}${seg}${received}${payBtn(`Оплатити ${money(dueVal)}`)}</div>`
      }

      if (v.startsWith('B')) {
        if (!phone) {
          // ПК: покупець — у рядку столів над товарами (там вільно), кошик праворуч — лише товари й оплата
          const desks = $('[role="radiogroup"][aria-label="Робочі столи"]')
          const row = desks?.parentElement
          if (row) {
            const strip =
              v === 'B2'
                ? `<div class="flex items-center gap-3" style="position:relative;z-index:5">${ico('userPlus', 'size-5 shrink-0 opacity-60')}${phoneField('+38 050 765 43 21', 'width:210px;flex-shrink:0')}<input style="${fieldSt}width:180px" value="Олена" placeholder="Ім’я"><input style="${fieldSt}width:200px" value="" placeholder="Прізвище · необов’язково"><span class="text-xs text-muted-foreground">Новий покупець — створимо з чеком, бонуси +24,83 — йому</span></div>`
                : `<div class="flex items-center gap-3" style="position:relative;z-index:5">${ico('user', 'size-5 shrink-0 opacity-60')}${phoneField('+38 067 123 45 67', 'width:210px;flex-shrink:0')}${av('МІ', 32)}<span class="flex min-w-0 flex-col" style="line-height:17px"><span class="text-sm font-semibold">Мельник Ірина</span><span class="text-xs text-muted-foreground tabular-nums">знижка 7% · бонусів 120,00 · <span style="color:var(--gs-green-fg)">+24,83 за чек</span></span></span><span style="flex:1"></span>${bonusRow}</div>`
            row.style.flexWrap = 'wrap'
            row.style.height = 'auto'
            row.style.rowGap = '12px'
            row.insertAdjacentHTML('beforeend', strip.replace('style="position:relative;z-index:5"', 'style="flex-basis:100%"'))
          }
        } else {
          body.insertAdjacentHTML(
            'afterbegin',
            `<div style="${gapCol};gap:6px;padding-bottom:10px;border-bottom:1px solid ${line};margin-bottom:2px">${phoneField(v === 'B2' ? '+38 050 765 43 21' : '+38 067 123 45 67')}${
              v === 'B2'
                ? `<input style="${fieldSt}" value="Олена" placeholder="Ім’я нового покупця"><span class="text-xs text-muted-foreground">Новий покупець — створимо з чеком</span>`
                : buyerLine
            }</div>`
          )
        }
        foot.innerHTML = `<div style="${gap};padding-top:12px;border-top:1px solid ${line}">${sumOne}${dueBig}${seg}${received}${payBtn(`Оплатити ${money(dueVal)}`)}</div>`
      }

      if (v === 'V') {
        // кошик: покупець рядком угорі, товари на всю висоту, низ — підсумок і одна кнопка «До оплати»
        body.insertAdjacentHTML(
          'afterbegin',
          `<button type="button" class="${CLS.secondary} h-10 w-full justify-start px-3" style="gap:8px;margin-bottom:4px">${av('МІ')}<span class="min-w-0 flex-1 truncate text-left text-sm"><span class="font-medium">Мельник Ірина</span> <span class="text-muted-foreground tabular-nums">· 067 123 45 67 · 120,00 бон.</span></span><span class="shrink-0 text-xs font-semibold" style="color:var(--gs-green-fg)">−7%</span></button>`
        )
        foot.innerHTML = `<div style="${gap};padding-top:12px;border-top:1px solid ${line}">${sumOne}<button type="button" class="${CLS.primary}" style="width:100%;justify-content:space-between;padding:0 16px"><span>До оплати</span><span class="flex items-center gap-2 tabular-nums">${money(dueVal)}${ico('right')}</span></button></div>`
      }
      if (v === 'V2') {
        // крок оплати: та сама панель, товари згорнуто в один рядок
        header.innerHTML = `${btn('secondary', ico('left'), 'h-10 w-10 shrink-0 px-0" style="border:0')}<span class="flex min-w-0 flex-1 items-baseline gap-2"><span class="text-xl font-bold tracking-tight">Оплата</span><span class="text-sm text-muted-foreground tabular-nums">${pcs} шт</span></span>${seller}${phone ? btn('icon', ico('x'), 'size-10') : ''}`
        body.innerHTML = `<div style="${gapCol}">
          <div class="flex items-center justify-between gap-2 rounded-md text-sm" style="padding:10px 12px;border:1px solid ${line}"><span>${pcs} товарів · ${inCart.length} позиції</span><span class="font-medium" style="text-decoration:underline;text-underline-offset:3px">Змінити</span></div>
          ${label('Номер телефону')}${phoneField('+38 067 123 45 67')}${buyerLine}
          ${bonusRow}
          ${sumOne}
        </div>`
        foot.innerHTML = `<div style="${gap};padding-top:12px;border-top:1px solid ${line}">${dueBig}${seg}${received}<div class="flex items-center gap-2 text-sm"><span style="width:16px;height:16px;border-radius:4px;background:var(--foreground);display:flex;align-items:center;justify-content:center;color:var(--background)">${ico('check', 'size-3')}</span>Фіскалізувати чек</div>${payBtn(`Оплатити ${money(dueVal)}`)}</div>`
      }
    }
  }
})()
