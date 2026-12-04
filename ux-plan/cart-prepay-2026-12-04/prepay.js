// Кошик в одній панелі + передоплата (власник 2026-12-04: «разделить корзину на товар и оплату не очень идея… где предоплата вариант?
// …товар должен быть вид в корзине как и сейчас: кнопка скидки, 2 поля, удалить товар»). Іде ПІСЛЯ mock.js на знімку справжньої Каси.
// #o=A|B|D|P|L|L2|F&s=1&theme=light|dark. Дані демонстраційні.
//  A  — один кошик, низ стиснутий (ПК і телефон)
//  B  — один кошик, усе гортається разом, «До сплати / Оплатити» завжди внизу (s=1 — прокручено до оплати)
//  D  — «Відкласти кошик»: Без оплати · Передоплата · Повністю; сума передоплати, 20 / 30 / 50 %
//  P  — прийняти передоплату: той самий кошик, «До сплати зараз 1 020», кнопка «Прийняти передоплату»
//  L  — «Відкладені кошики»: у рядку «Передоплата 1 020 з 3 387 · залишок 2 367»
//  L2 — картка відкладеного: внесено / залишок, платежі, «Видати — доплатити», «Внести ще», «Скасувати й повернути»
//  F  — видача: кошик зі столу, «Передоплата −1 020», «До сплати 2 367», «Доплатити й видати»
;(function () {
  const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
  const o = q.o || 'A'
  const phone = innerWidth < 700
  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
  const h = (html) => {
    const t = document.createElement('template')
    t.innerHTML = html.trim()
    return t.content.firstElementChild
  }
  const num = (n) => n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const money = (n) => `${num(n)} ₴`
  const ICON = {
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    pct: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m15 9-6 6M9 9h.01M15 15h.01"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    cash: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
    mix: '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 1 1 0 10h-2M8 12h8"/>',
    archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
    dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    cal: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8H8M16 12H8M13 16H8"/>',
  }
  const ico = (name, cls = 'size-4', st = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${cls}" style="flex-shrink:0;${st}" aria-hidden="true">${ICON[name]}</svg>`

  /* ---------- дані ---------- */
  const L = [
    ['Кавоварка гейзерна алюмінієва на 6 чашок', 1570, 1, 7],
    ['Чай зелений листовий 250 г', 140, 3, 0],
    ['Чашка керамічна 350 мл', 190, 2, 0],
    ['Мед липовий 0,5 л', 240, 1, 7],
    ['Печиво вівсяне 400 г', 62, 2, 0],
    ['Шоколад чорний 90 г', 75, 4, 0],
    ['Кава зернова 1 кг', 480, 1, 0],
  ]
  const grossOf = (l) => l[1] * l[2]
  const netOf = (l) => (l[3] ? Math.round(grossOf(l) * (1 - l[3] / 100)) : grossOf(l))
  const gross = L.reduce((s, l) => s + grossOf(l), 0) // 3 514
  const net = L.reduce((s, l) => s + netOf(l), 0) // 3 387
  const off = gross - net
  const pcs = L.reduce((s, l) => s + l[2], 0)
  const PRE = 1020 // 30 % від 3 387, до 10 ₴ вгору
  const REM = net - PRE // 2 367
  const ORDER = 'Замовлення — кавоварка і мед'
  const PHONE = '+38 067 123 45 67'

  /* ---------- місця на сторінці ---------- */
  const ul = $('ul[aria-label="Товари в кошику"]')
  if (!ul) return
  const body = ul.parentElement
  const foot = body.nextElementSibling
  const cartTitle = $$('h2, h3, div, span').find((e) => e.textContent.trim() === 'Кошик' && !e.closest('.sr-only') && !e.children.length)
  const header = cartTitle?.parentElement
  const primaryCls = $$('button').find((b) => b.textContent.startsWith('Оплатити'))?.className ?? ''
  const line = 'var(--gs-line)'
  const btnBase = 'display:inline-flex;height:40px;flex-shrink:0;align-items:center;justify-content:center;gap:8px;border-radius:10px;font-size:14px;font-weight:600;white-space:nowrap'
  const iconBtn = (name, label, st = '') => `<span role="button" aria-label="${label}" style="${btnBase};width:40px;${st}">${ico(name)}</span>`
  const outlineBtn = (html, st = '') => `<span role="button" style="${btnBase};padding:0 16px;border:1px solid ${line};${st}">${html}</span>`

  // шапка: ПК — «Кошик · [фото Коваленко О. ⌄] · ⋯» (як зараз на сайті), рядок «Продає …» — лише телефон
  const clear = $$('button').find((b) => b.textContent.trim() === 'Очистити кошик')
  const more = iconBtn('dots', 'Дії з кошиком')
  const sellerBtn = `<span role="button" style="${btnBase};padding:0 16px 0 12px;max-width:208px"><span style="display:flex;width:24px;height:24px;border-radius:999px;align-items:center;justify-content:center;background:var(--foreground);color:var(--background);font-size:12px;font-weight:700">К</span>Коваленко О.${ico('down', 'size-4', 'opacity:.6')}</span>`
  if (clear) {
    if (phone) {
      const m = h(more)
      clear.remove()
      const shift = $$('button', header).find((b) => b.textContent.includes('Зміна'))
      if (shift) shift.after(m)
      else header?.append(m)
    }
    else {
      const wrap = h(`<span style="display:flex;align-items:center;gap:12px">${sellerBtn}${more}</span>`)
      clear.replaceWith(wrap)
    }
  }
  if (!phone) $$('[aria-label^="Продає"]').forEach((e) => (e.closest('div.shrink-0') || e).remove())
  if (cartTitle) {
    cartTitle.style.whiteSpace = 'nowrap'
    cartTitle.style.minWidth = '80px'
  }
  const desk = $$('[role="radiogroup"][aria-label="Робочі столи"] button[role="radio"]')[0]
  if (desk) desk.textContent = desk.textContent.replace(/· \d+$/, `· ${pcs}`)
  if (!phone) {
    const rows = $$('tbody tr')
    const green = rows.map((r) => r.cells[3]?.querySelector('button')).find((x) => x && /\d/.test(x.textContent))
    rows.forEach((r) => {
      const l = L.find((x) => r.getAttribute('aria-label')?.includes(x[0]))
      const btn = r.cells[3]?.querySelector('button')
      if (l && btn && green && !['L', 'L2'].includes(o)) {
        const c = green.cloneNode(true)
        c.textContent = l[2]
        btn.replaceWith(c)
      }
    })
  }

  /* ---------- рядки кошика — ТОЧНО як зараз (знижка, ціна, «− N +», ×) ---------- */
  const tpl = ul.firstElementChild.cloneNode(true)
  const rowsNow = () => {
    ul.innerHTML = ''
    for (const l of L) {
      const li = tpl.cloneNode(true)
      const info = li.firstElementChild.firstElementChild
      info.children[0].textContent = l[0]
      info.children[1].textContent = `${money(l[1])} × ${l[2]} шт`
      $$('span', info).forEach((s, i) => i > 1 && s.textContent.startsWith('Знижка') && s.remove())
      if (l[3]) info.append(h(`<span class="text-xs font-medium text-gs-green-fg tabular-nums">Знижка −${money(grossOf(l) - netOf(l))} (${l[3]}%)</span>`))
      const inputs = $$('input', li)
      if (inputs[0]) inputs[0].setAttribute('value', num(l[1]).replace(/\s/g, ''))
      if (inputs[1]) inputs[1].setAttribute('value', String(l[2]))
      const sum = li.lastElementChild.lastElementChild
      sum.innerHTML = `${l[3] ? `<span class="text-xs text-muted-foreground line-through">${money(grossOf(l))}</span>` : ''}<span class="text-base font-semibold">${money(netOf(l))}</span>`
      ul.append(li)
    }
  }

  /* ---------- шматки низу ---------- */
  const label = (t, extra = '') => `<span class="text-sm font-medium" style="${extra}">${t}</span>`
  const field = (text, extra = '') => `<div class="flex items-center rounded-md text-sm tabular-nums" style="height:40px;background:var(--gs-field);padding:0 12px;${extra}">${text}</div>`
  const moneyField = (n, extra = '') => field(`<span style="flex:1;text-align:right">${num(n)}</span><span style="margin-left:6px;opacity:.55">₴</span>`, extra)
  const kv = (k, v, vst = '', kst = '') => `<div class="flex items-center justify-between gap-3 text-sm tabular-nums" style="min-height:22px"><span class="text-muted-foreground" style="${kst}">${k}</span><span style="white-space:nowrap;${vst}">${v}</span></div>`
  const totals = (extra = '') =>
    `<div style="display:flex;flex-direction:column;gap:4px">${kv('Разом', `<span class="line-through">${money(gross)}</span>`)}${kv('Знижка покупця · 7 %', `−${money(off)}`, 'color:var(--gs-green-fg);font-weight:600')}<div class="flex items-center justify-between gap-3 text-sm" style="min-height:22px"><span role="button" class="font-medium" style="display:inline-flex;align-items:center;gap:6px;text-decoration:underline;text-underline-offset:3px">${ico('pct', 'size-4')}Знижка на чек</span><span class="text-muted-foreground">—</span></div>${extra}</div>`
  const customer = (compact = false) =>
    `<div style="display:flex;flex-direction:column;gap:6px">${compact ? '' : label('Номер телефону')}${field(`<span style="flex:1">${PHONE}</span><span style="display:flex;opacity:.55">${ico('x')}</span>`)}<span class="text-xs text-muted-foreground tabular-nums" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis"><span class="font-medium" style="color:var(--foreground)">Мельник Ірина</span> · знижка 7 % · бонусів 120,00 · <span style="color:var(--gs-green-fg)">+33,87 за чек</span></span></div>`
  const due = (n, t = 'До сплати') => `<div class="flex items-baseline justify-between gap-2"><span class="text-sm font-medium">${t}</span><span class="text-3xl font-bold tabular-nums" style="letter-spacing:-.02em;line-height:1">${money(n)}</span></div>`
  const seg = (items, active, st = '') =>
    `<div class="flex items-center rounded-md" style="height:40px;padding:4px;background:var(--gs-seg-track);${st}">${items
      .map(([i, t]) => `<span class="flex flex-1 items-center justify-center gap-2 text-sm font-semibold" style="height:32px;border-radius:8px;white-space:nowrap;${t === active ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);box-shadow:var(--gs-shadow-border)' : 'opacity:.75'}">${i ? ico(i) : ''}${t}</span>`)
      .join('')}</div>`
  const methods = seg([['cash', 'Готівка'], ['card', 'Картка'], ['mix', 'Змішана']], 'Готівка')
  // «Отримано» і «Решта» — в один ряд (ПК і телефон): поле ліворуч, решта праворуч — видно разом
  const cashRow = (got, change) =>
    `<div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:end"><div style="display:flex;flex-direction:column;gap:6px">${label('Отримано від покупця')}${moneyField(got)}</div><div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end;min-width:96px">${label('Решта', 'color:var(--muted-foreground);font-weight:500')}<span class="tabular-nums" style="height:40px;display:flex;align-items:center;font-size:20px;font-weight:700">${money(change)}</span></div></div>`
  const quick = (vals, on) =>
    `<div style="display:grid;grid-template-columns:repeat(${vals.length},1fr);gap:8px">${vals
      .map((t) => `<span role="button" class="flex items-center justify-center rounded-md text-sm font-medium tabular-nums" style="height:40px;border:1px solid ${line};white-space:nowrap;${t === on ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);border-color:transparent' : ''}">${t}</span>`)
      .join('')}</div>`
  const fiscal = `<div class="flex items-center gap-2 text-sm"><span style="display:flex;width:16px;height:16px;border-radius:4px;background:var(--foreground);align-items:center;justify-content:center;color:var(--background)">${ico('check', 'size-3')}</span>Фіскалізувати чек</div>`
  const primary = (t, st = '') => `<button type="button" class="${primaryCls}" style="height:40px;flex:1;min-width:0;${st}">${t}</button>`
  // унизу: «Відкласти» (і передоплата) — поруч з «Оплатити», не лише в ⋯
  const payRow = (t) => `<div style="display:flex;gap:12px">${outlineBtn(`${ico('archive')}Відкласти`)}${primary(t)}</div>`
  const col = (html, gap = 12) => `<div style="display:flex;flex-direction:column;gap:${gap}px">${html}</div>`
  const sep = `<div style="height:1px;background:${line};flex-shrink:0"></div>`
  // рядок відкладеного кошика над товарами (як зараз у застосунку)
  const savedBar = (sub) =>
    `<li style="list-style:none"><div class="flex items-center gap-3 rounded-md" style="padding:8px 12px;border:1px solid ${line}">${ico('archive', 'size-4', 'opacity:.7')}<span style="flex:1;min-width:0"><span class="text-sm font-semibold" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">ВК-3 · ${ORDER}</span><span class="text-xs text-muted-foreground tabular-nums" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${sub}</span></span>${ico('right', 'size-4', 'opacity:.6')}</div></li>`
  const pill = (t, tone) => {
    const c = { amber: 'var(--gs-amber-fg)', green: 'var(--gs-green-fg)', muted: 'var(--muted-foreground)' }[tone]
    return `<span class="text-xs font-semibold tabular-nums" style="display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:999px;border:1px solid ${c};color:${c};white-space:nowrap">${t}</span>`
  }
  const bar = (part) => `<div style="height:8px;border-radius:999px;background:var(--gs-seg-track);overflow:hidden"><div style="height:100%;width:${Math.round(part * 100)}%;background:var(--gs-amber)"></div></div>`
  foot.style.flexShrink = '0'

  /* ---------- A: один кошик, низ стиснутий ---------- */
  if (o === 'A') {
    rowsNow()
    foot.innerHTML = col(`${totals()}${customer()}${due(net)}${methods}${cashRow(3500, 3500 - net)}${quick(['Без решти', '3 400', '3 500', '4 000'], '3 500')}${fiscal}${payRow(`Оплатити ${money(net)}`)}`)
  }

  /* ---------- B: усе гортається разом, «До сплати / Оплатити» завжди внизу ---------- */
  if (o === 'B') {
    rowsNow()
    body.append(
      h(`<div style="display:flex;flex-direction:column;gap:12px;padding-top:4px">${sep}${totals()}${customer()}${methods}${cashRow(3500, 3500 - net)}${quick(['Без решти', '3 400', '3 500', '4 000'], '3 500')}${fiscal}<div style="height:4px"></div></div>`),
    )
    foot.innerHTML = col(`${sep}<div class="flex items-baseline justify-between gap-2"><span class="text-sm text-muted-foreground tabular-nums">${L.length} позицій · ${pcs} шт · решта ${money(3500 - net)}</span><span class="text-2xl font-bold tabular-nums" style="letter-spacing:-.02em;line-height:1">${money(net)}</span></div>${payRow(`Оплатити ${money(net)}`)}`)
    if (q.s) requestAnimationFrame(() => (body.scrollTop = body.scrollHeight))
  }

  /* ---------- D: «Відкласти кошик» з передоплатою ---------- */
  if (o === 'D') {
    rowsNow()
    foot.innerHTML = col(`${totals()}${customer()}${due(net)}${methods}${payRow(`Оплатити ${money(net)}`)}`)
    const dlg = `
      <div style="display:flex;align-items:center;gap:12px"><span class="text-xl font-bold" style="flex:1;letter-spacing:-.01em">Відкласти кошик</span>${iconBtn('x', 'Закрити')}</div>
      <div class="text-sm text-muted-foreground tabular-nums" style="margin-top:-6px">${L.length} позицій · ${pcs} шт · ${money(net)}</div>
      <div style="display:flex;flex-direction:column;gap:6px">${label('Назва')}${field(ORDER)}</div>
      <div style="display:flex;flex-direction:column;gap:6px">${label('Телефон клієнта')}${field(`<span style="flex:1">${PHONE}</span><span style="display:flex;opacity:.55">${ico('x')}</span>`)}<span class="text-xs text-muted-foreground">Мельник Ірина — з кошика</span></div>
      <div style="display:flex;flex-direction:column;gap:6px">${label('Коли заберуть <span class="text-muted-foreground" style="font-weight:400">· необов’язково</span>')}${field(`<span style="flex:1">12.12.2026</span>${ico('cal', 'size-4', 'opacity:.6')}`)}</div>
      <div style="display:flex;flex-direction:column;gap:6px">${label('Оплата')}${seg([[null, 'Без оплати'], [null, 'Передоплата'], [null, 'Повністю']], 'Передоплата')}</div>
      <div style="display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:10px;border:1px solid ${line}">
        <div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:end"><div style="display:flex;flex-direction:column;gap:6px">${label('Сума передоплати')}${moneyField(PRE)}</div><div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end;min-width:104px">${label('Залишок при видачі', 'color:var(--muted-foreground);font-weight:500;white-space:nowrap')}<span class="tabular-nums" style="height:40px;display:flex;align-items:center;font-size:18px;font-weight:700">${money(REM)}</span></div></div>
        ${quick(['20 %', '30 %', '50 %', 'Вся сума'], '30 %')}
      </div>
      <p class="text-xs text-muted-foreground" style="margin:0;line-height:1.45">Далі — чек передоплати на ${money(PRE)} (фіскальний, у ньому всі товари замовлення). Залишок ${money(REM)} доплатять при видачі — остаточним чеком з номером чека передоплати.</p>
      <div style="display:flex;gap:12px">${outlineBtn('Скасувати')}${primary(`Далі — прийняти ${money(PRE)}`)}</div>`
    const overlay = h(`<div style="position:fixed;inset:0;z-index:100;background:rgba(10,10,12,.5);display:flex;align-items:${phone ? 'flex-end' : 'center'};justify-content:center"><div style="width:${phone ? '100%' : '480px'};background:var(--popover);color:var(--foreground);border-radius:${phone ? '20px 20px 0 0' : '16px'};padding:16px;display:flex;flex-direction:column;gap:12px;box-shadow:0 20px 60px rgba(0,0,0,.35);max-height:${phone ? '92vh' : '880px'};overflow:hidden">${phone ? '<span style="align-self:center;width:40px;height:4px;border-radius:999px;background:var(--gs-line);margin:-6px 0 -2px"></span>' : ''}${dlg}</div></div>`)
    document.body.append(overlay)
  }

  /* ---------- P: прийняти передоплату — той самий кошик ---------- */
  if (o === 'P') {
    rowsNow()
    ul.prepend(h(savedBar(`${PHONE} · забрати 12.12 · відкладеться після передоплати`)))
    foot.innerHTML = col(`${totals(kv('Сума замовлення', money(net), 'font-weight:700'))}
      <div style="display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:10px;border:1px solid var(--gs-amber)">
        <div class="flex items-center justify-between gap-3 text-sm"><span class="font-semibold">Передоплата · 30 %</span><span role="button" class="font-medium" style="text-decoration:underline;text-underline-offset:3px">Змінити</span></div>
        ${kv('Залишок при видачі', money(REM), 'font-weight:600')}
      </div>
      ${due(PRE, 'До сплати зараз')}${methods}${cashRow(1100, 1100 - PRE)}${quick(['Без решти', '1 100', '1 500', '2 000'], '1 100')}${fiscal}
      <div style="display:flex;gap:12px">${outlineBtn('Не відкладати')}${primary(`Прийняти ${money(PRE)}`)}</div>`)
  }

  /* ---------- F: видача — доплата залишку ---------- */
  if (o === 'F') {
    rowsNow()
    ul.prepend(h(savedBar(`внесено ${money(PRE)} · склад зафіксовано передоплатою`)))
    // після передоплати склад не змінюють (чек передоплати вже має всі товари): рядки ті самі, поля й кнопки неактивні
    $$('li', ul).slice(1).forEach((li) => $$('input, button, [role=button]', li).forEach((e) => (e.style.opacity = '.45')))
    foot.innerHTML = col(`${totals(`${kv('Сума замовлення', money(net), 'font-weight:700')}${kv(`Передоплата · чек №4471 · 04.12`, `−${money(PRE)}`, 'font-weight:600')}`)}${customer(true)}${due(REM, 'До сплати')}${methods}${cashRow(2400, 2400 - REM)}${quick(['Без решти', '2 400', '2 500', '3 000'], '2 400')}${fiscal}
      <div style="display:flex;gap:12px">${primary(`Доплатити ${money(REM)} і видати`)}</div>`)
  }

  /* ---------- L / L2: «Відкладені кошики» на місці кошика ---------- */
  if (o === 'L' || o === 'L2') {
    if (header) {
      $$('button, span[role=button]', header).forEach((b) => {
        const t = b.textContent + (b.getAttribute('aria-label') || '')
        if (!/Закрити/.test(t)) b.remove()
      })
      $$('span', header).forEach((s) => !s.querySelector('svg') && /Коваленко/.test(s.textContent) && s.remove())
      if (cartTitle) {
        cartTitle.textContent = o === 'L' ? 'Відкладені кошики' : 'ВК-3'
        cartTitle.style.whiteSpace = 'normal'
        if (o === 'L2') cartTitle.before(h(iconBtn('left', 'Назад до списку', 'margin-left:-4px')))
      }
    }
    $$('[aria-label^="Продає"]').forEach((e) => (e.closest('div.shrink-0') || e).remove())
    if (o === 'L') {
      const row = (n, name, total, sub, p) =>
        `<li style="list-style:none;padding:10px 0;border-bottom:1px solid ${line};display:flex;flex-direction:column;gap:6px"><div class="flex items-baseline justify-between gap-3"><span class="text-sm font-semibold" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${n} · ${name}</span><span class="text-sm font-semibold tabular-nums" style="white-space:nowrap">${money(total)}</span></div><div class="flex items-center justify-between gap-3"><span class="text-xs text-muted-foreground tabular-nums" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${sub}</span>${p}</div></li>`
      ul.outerHTML = `<div style="display:flex;flex-direction:column;gap:12px">${field(`${ico('search', 'size-4', 'opacity:.55;margin-right:8px')}<span class="text-muted-foreground">Назва, номер або телефон</span>`)}${seg([[null, 'Очікують · 3'], [null, 'Видані й скасовані']], 'Очікують · 3')}
        <ul style="margin:0;padding:0">
          ${row('ВК-3', ORDER, net, `${PHONE} · забрати 12.12`, pill(`внесено ${num(PRE)} · залишок ${num(REM)}`, 'amber'))}
          ${row('ВК-2', 'Бронь — 3 пачки чаю', 420, '+38 050 765 43 21 · забрати 06.12', pill('без оплати', 'muted'))}
          ${row('ВК-1', 'Подарунковий набір', 1290, '+38 093 222 11 00', pill('оплачено', 'green'))}
        </ul></div>`
      foot.innerHTML = ''
    } else {
      const items = L.map((l) => `<div class="flex items-baseline justify-between gap-3 text-sm tabular-nums"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${l[0]}</span><span class="text-muted-foreground" style="white-space:nowrap">${l[2]} × ${num(l[1])}</span></div>`).join('')
      ul.outerHTML = `<div style="display:flex;flex-direction:column;gap:12px">
        <div><div class="text-base font-semibold">${ORDER}</div><div class="text-sm text-muted-foreground tabular-nums">${PHONE} · Мельник Ірина</div><div class="text-sm text-muted-foreground">забрати 12.12.2026 · відклав Коваленко О. 04.12, 14:20</div></div>
        <div style="display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:10px;border:1px solid ${line}">
          <div class="flex items-baseline justify-between gap-3"><span class="text-sm font-semibold">Внесено ${money(PRE)}</span><span class="text-sm text-muted-foreground tabular-nums">з ${money(net)}</span></div>
          ${bar(PRE / net)}
          <div class="flex items-baseline justify-between gap-3"><span class="text-sm text-muted-foreground">Залишок</span><span class="text-xl font-bold tabular-nums">${money(REM)}</span></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px"><span class="text-xs font-semibold text-muted-foreground" style="letter-spacing:.06em">ПЛАТЕЖІ</span>
          <div class="flex items-center gap-3 text-sm tabular-nums">${ico('receipt', 'size-4', 'opacity:.6')}<span style="flex:1;min-width:0">Передоплата · готівка<span class="text-xs text-muted-foreground" style="display:block">04.12, 14:21 · чек №4471</span></span><span class="font-semibold">${money(PRE)}</span></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px"><span class="text-xs font-semibold text-muted-foreground" style="letter-spacing:.06em">ТОВАРИ · ${L.length}</span>${items}</div>
      </div>`
      foot.innerHTML = col(`${primary(`Видати — доплатити ${money(REM)}`, 'flex:none;width:100%')}<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">${outlineBtn('Внести ще…')}${outlineBtn(`${ico('undo')}Скасувати`, 'color:var(--gs-red-fg)')}</div><p class="text-xs text-muted-foreground" style="margin:0">«Скасувати» — повернення чека передоплати (${money(PRE)} покупцю) і кошик скасовано.</p>`)
    }
  }
})()
