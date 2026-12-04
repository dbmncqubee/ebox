// Оптимізація кошика (власник 2026-12-03: «давай с самого начала продумай как оптимизировать корзину, посмотри как это сделано у других»).
// Іде ПІСЛЯ mock.js (v=now — демо-дані на знімку справжньої Каси). #o=now|A|B|V|V2&theme=light|dark. Дані демонстраційні.
// now — кошик як зараз (7 товарів); A — щільні рядки (усі поля видно, рядок 2 ряди); B — кошик-таблиця (ПК: ширший кошик, рядок в 1 ряд);
// V — оплата окремим кроком (кошик: товари, покупець, разом → «Оплатити»); V2 — крок оплати.
;(function () {
  const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
  const o = q.o || 'now'
  const phone = innerWidth < 700
  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
  const h = (html) => {
    const t = document.createElement('template')
    t.innerHTML = html.trim()
    return t.content.firstElementChild
  }
  const money = (n) => `${n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`
  const num = (n) => n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const ICON = {
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    pct: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m15 9-6 6M9 9h.01M15 15h.01"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C9 3 12 8 12 8s3-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    right: '<path d="M5 12h14M12 5l7 7-7 7"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    cash: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
    mix: '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 1 1 0 10h-2M8 12h8"/>',
  }
  const ico = (name, cls = 'size-4', st = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${cls}" style="flex-shrink:0;${st}" aria-hidden="true">${ICON[name]}</svg>`

  /* ---------- дані: 7 позицій; знижка покупця 7 % (не на всі групи), заокруглення до 1 ₴ ---------- */
  // назва, ціна, к-сть, знижка %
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
  const RECEIVED = 3500
  const BONUS = 33.87

  /* ---------- місця на сторінці ---------- */
  const ul = $('ul[aria-label="Товари в кошику"]')
  if (!ul) return
  const body = ul.parentElement
  const foot = body.nextElementSibling
  const cartTitle = $$('h2, h3, div, span').find((e) => e.textContent.trim() === 'Кошик' && !e.closest('.sr-only') && !e.children.length)
  const header = cartTitle?.parentElement
  const primaryCls = $$('button').find((b) => b.textContent.startsWith('Оплатити'))?.className ?? ''
  const segGroup = $$('[role="radiogroup"]').find((g) => g.textContent.includes('Готівка'))
  const line = 'var(--gs-line)'
  const clear = $$('button').find((b) => b.textContent.trim() === 'Очистити кошик')
  if (clear) {
    const more = h(`<span role="button" aria-label="Дії з кошиком" style="display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;border-radius:10px"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="size-4"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg></span>`)
    if (phone) clear.replaceWith(more)
    else clear.after(more)
  }
  if (cartTitle) {
    cartTitle.style.whiteSpace = 'nowrap'
    cartTitle.style.minWidth = '80px'
  }
  // столи: «Стіл 1 · … · 14»
  const desk = $$('[role="radiogroup"][aria-label="Робочі столи"] button[role="radio"]')[0]
  if (desk) desk.textContent = desk.textContent.replace(/· \d+$/, `· ${pcs}`)
  // таблиця товарів: у кошику — зелена кнопка з к-стю
  if (!phone) {
    const rows = $$('tbody tr')
    const green = rows.map((r) => r.cells[3]?.querySelector('button')).find((x) => x && /d/.test(x.textContent))
    rows.forEach((r) => {
      const l = L.find((x) => r.getAttribute('aria-label')?.includes(x[0]))
      const btn = r.cells[3]?.querySelector('button')
      if (l && btn && green) {
        const c = green.cloneNode(true)
        c.textContent = l[2]
        btn.replaceWith(c)
      }
    })
  }

  /* ---------- «Зараз»: той самий вигляд рядка, що в застосунку, лише 7 позицій ---------- */
  const fixTotals = () => {
    // числа низу: разом, знижка, до сплати, оплатити — під 7 позицій
    const walk = (el) => {
      for (const n of el.childNodes) {
        if (n.nodeType === 3) {
          n.textContent = n.textContent
            .replace(/2\s610,00/, num(gross))
            .replace(/126,70/, num(off))
            .replace(/2\s483,30/, num(net))
        } else walk(n)
      }
    }
    walk(foot)
    const buyer = $('p', foot)
    $$('p', foot).forEach((p) => {
      if (p.textContent.startsWith('Мельник')) p.textContent = 'Мельник Ірина · знижка 7% · 120 бонусів'
    })
    void buyer
  }
  if (o === 'now' || o === 'K1') {
    const tpl = ul.firstElementChild
    ul.innerHTML = ''
    for (const l of L) {
      const li = tpl.cloneNode(true)
      const top = li.firstElementChild
      const info = top.firstElementChild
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
    // К (власник 2026-12-03: «оставить все как есть… кнопка провести оплату открывается вторая страница панели корзины»):
    // кошик — товари як зараз, «Разом», «Знижка на чек», «До сплати» і «Провести оплату →»
    if (o === 'K1') {
      foot.innerHTML = `<div class="flex items-baseline justify-between gap-2"><span class="text-sm text-muted-foreground">Разом</span><span class="tabular-nums text-lg font-semibold text-muted-foreground line-through">${money(gross)}</span></div>
        <div class="flex items-center justify-between gap-2"><span class="text-sm font-medium" style="text-decoration:underline;text-underline-offset:3px">Знижка на чек</span><span class="text-sm font-semibold tabular-nums" style="color:var(--gs-green-fg)">−${money(off)}</span></div>
        <div class="flex items-baseline justify-between gap-2"><span class="text-sm font-medium">До сплати</span><span class="text-3xl font-bold tabular-nums" style="letter-spacing:-.02em;line-height:1">${money(net)}</span></div>
        <button type="button" class="${primaryCls}" style="width:100%;height:40px;gap:8px">Провести оплату<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button>`
      return
    }
    fixTotals()
    // готівка обрана — «Отримано від покупця» і «Решта», як у застосунку
    const segRow = segGroup?.parentElement === foot ? segGroup : segGroup?.closest('div[role="radiogroup"]')
    if (segRow)
      segRow.after(
        h(`<div class="flex flex-col gap-2"><span class="text-sm font-medium">Отримано від покупця</span><div class="flex h-10 items-center rounded-md px-3 text-sm tabular-nums" style="background:var(--gs-field);justify-content:flex-end">${num(RECEIVED)}</div></div>`),
      )
    const recv = segRow?.nextElementSibling
    recv?.after(h(`<div class="flex items-center justify-between gap-2"><span class="text-sm text-muted-foreground">Решта</span><span class="text-base font-semibold tabular-nums">${money(RECEIVED - net)}</span></div>`))
    return
  }

  /* ---------- спільні шматки нових варіантів ---------- */
  const field = (text, width, extra = '') =>
    `<div class="flex items-center rounded-md text-sm tabular-nums" style="height:40px;${width ? `width:${width}px;flex-shrink:0;` : ''}background:var(--gs-field);padding:0 10px;${extra}">${text}</div>`
  const priceField = (l, w = 104) => field(`<span style="flex:1;text-align:right">${num(l[1])}</span><span style="margin-left:6px;opacity:.55">₴</span>`, w)
  const stepper = (l, w = 112) =>
    `<div class="flex items-center rounded-md text-sm tabular-nums" style="height:40px;width:${w}px;flex-shrink:0;background:var(--gs-field)"><span style="display:flex;width:36px;height:40px;align-items:center;justify-content:center;opacity:.6">${ico('minus')}</span><span style="flex:1;text-align:center"><span style="font-weight:600">${l[2]}</span><span style="opacity:.55;font-size:12px"> шт</span></span><span style="display:flex;width:36px;height:40px;align-items:center;justify-content:center;opacity:.6">${ico('plus')}</span></div>`
  const iconBtn = (name, label, st = '') =>
    `<span role="button" aria-label="${label}" style="display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;border-radius:10px;${st}">${ico(name)}</span>`
  const discBtn = (l) =>
    l[3]
      ? `<span role="button" style="display:flex;height:40px;flex-shrink:0;align-items:center;gap:4px;padding:0 8px;border-radius:10px;color:var(--gs-green-fg);font-size:13px;font-weight:600" class="tabular-nums">${ico('pct')}−${l[3]}%</span>`
      : iconBtn('pct', 'Знижка', 'opacity:.55')
  const sumCell = (l, align = 'right', big = false) =>
    `<span class="tabular-nums" style="display:flex;flex-direction:column;align-items:${align === 'right' ? 'flex-end' : 'flex-start'};flex-shrink:0;line-height:1.15">${l[3] ? `<span class="text-xs text-muted-foreground line-through">${money(grossOf(l))}</span>` : ''}<span class="${big ? 'text-base' : 'text-sm'} font-semibold whitespace-nowrap">${money(netOf(l))}</span></span>`

  // А: рядок у два ряди (~86px): назва · сума → ціна · «− N +» · шт · знижка · ×
  const rowA = (l) => `<li style="display:flex;flex-direction:column;gap:6px;padding:10px 0;border-bottom:1px solid ${line}">
      <div style="display:flex;align-items:flex-end;gap:10px;min-height:20px"><span class="text-sm font-medium" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${l[0]}</span>${
        l[3] ? `<span class="text-xs text-muted-foreground line-through tabular-nums" style="white-space:nowrap">${money(grossOf(l))}</span>` : ''
      }<span class="text-sm font-semibold tabular-nums" style="white-space:nowrap">${money(netOf(l))}</span></div>
      <div style="display:flex;align-items:center;gap:8px">${priceField(l, 100)}${stepper(l)}${discBtn(l)}<span style="flex:1"></span>${iconBtn('x', 'Прибрати')}</div>
    </li>`
  // Б: рядок таблиці в один ряд (56px): назва (до 2 рядків) | ціна | к-сть | сума | % ×
  const COLS = 'grid-template-columns:minmax(0,1fr) 100px 112px 92px 80px'
  const rowB = (l) => `<li style="display:grid;${COLS};align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid ${line};min-height:56px">
      <span style="display:flex;flex-direction:column;min-width:0"><span class="text-sm font-medium" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.25">${l[0]}</span>${
        l[3] ? `<span class="text-xs font-medium tabular-nums" style="color:var(--gs-green-fg)">знижка покупця −${l[3]}%</span>` : ''
      }</span>
      ${priceField(l, 100)}${stepper(l)}<span style="display:flex;justify-content:flex-end">${sumCell(l)}</span>
      <span style="display:flex;justify-content:flex-end">${l[3] ? iconBtn('pct', 'Знижка', 'color:var(--gs-green-fg)') : iconBtn('pct', 'Знижка', 'opacity:.55')}${iconBtn('x', 'Прибрати')}</span>
    </li>`
  const headB = `<li aria-hidden="true" style="display:grid;${COLS};gap:8px;padding:0 0 8px;border-bottom:1px solid ${line}" class="text-xs font-semibold text-muted-foreground"><span style="letter-spacing:.06em">ТОВАР</span><span style="text-align:right;padding-right:10px;letter-spacing:.06em">ЦІНА</span><span style="text-align:center;letter-spacing:.06em">К-СТЬ</span><span style="text-align:right;letter-spacing:.06em">СУМА</span><span></span></li>`

  const label = (t) => `<span class="text-sm font-medium">${t}</span>`
  const phoneBlock = `<div style="display:flex;flex-direction:column;gap:6px">${label('Номер телефону')}${field(
    `<span style="flex:1">+38 067 123 45 67</span><span style="display:flex;opacity:.55">${ico('x')}</span>`,
    0,
    'padding:0 12px',
  )}<span class="text-xs text-muted-foreground tabular-nums" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis"><span class="font-medium" style="color:var(--foreground)">Мельник Ірина</span> · знижка 7% · ${ico('gift', 'size-3.5', 'display:inline;vertical-align:-2px')} 120,00 · <span style="color:var(--gs-green-fg)">+${num(BONUS)} за чек</span></span></div>`
  // разом і знижки ОДНИМ рядком: «Разом 3 514 · Знижка на чек · −127» (з чого знижка — у підказці)
  const totalsLine = `<div class="flex items-center justify-between gap-3 text-sm tabular-nums" style="min-height:24px"><span class="text-muted-foreground" style="white-space:nowrap">Разом <span class="line-through">${money(gross)}</span></span><span class="flex items-center gap-3"><span class="font-medium" style="text-decoration:underline;text-underline-offset:3px;white-space:nowrap">Знижка на чек</span><span class="font-semibold" style="color:var(--gs-green-fg);white-space:nowrap">−${money(off)}</span></span></div>`
  const due = (t = 'До сплати') => `<div class="flex items-baseline justify-between gap-2"><span class="text-sm font-medium">${t}</span><span class="text-3xl font-bold tabular-nums" style="letter-spacing:-.02em;line-height:1">${money(net)}</span></div>`
  const seg = (active = 'Готівка') =>
    `<div class="flex items-center rounded-md" style="height:40px;padding:4px;background:var(--gs-seg-track)">${[
      ['cash', 'Готівка'],
      ['card', 'Картка'],
      ['mix', 'Змішана'],
    ]
      .map(
        ([i, t]) =>
          `<span class="flex flex-1 items-center justify-center gap-2 text-sm font-semibold" style="height:32px;border-radius:8px;${t === active ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);box-shadow:var(--gs-shadow-border)' : 'opacity:.75'}">${ico(i)}${t}</span>`,
      )
      .join('')}</div>`
  const received = `<div style="display:flex;flex-direction:column;gap:6px">${label('Отримано від покупця')}${field(`<span style="flex:1;text-align:right">${num(RECEIVED)}</span><span style="margin-left:6px;opacity:.55">₴</span>`, 0, 'padding:0 12px')}</div><div class="flex items-center justify-between text-sm"><span class="text-muted-foreground">Решта</span><span class="text-base font-semibold tabular-nums">${money(RECEIVED - net)}</span></div>`
  const fiscal = `<div class="flex items-center gap-2 text-sm"><span style="display:flex;width:16px;height:16px;border-radius:4px;background:var(--foreground);align-items:center;justify-content:center;color:var(--background)">${ico('check', 'size-3')}</span>Фіскалізувати чек</div>`
  const payBtn = (t) => `<button type="button" class="${primaryCls}" style="width:100%;height:40px">${t}</button>`
  const col = (html, gap = 10) => `<div style="display:flex;flex-direction:column;gap:${gap}px;padding-top:12px;border-top:1px solid ${line}">${html}</div>`
  foot.style.flexShrink = '0'

  if (o === 'A') {
    ul.innerHTML = L.map(rowA).join('')
    foot.innerHTML = col(`${totalsLine}${phoneBlock}${due()}${seg()}${received}${fiscal}${payBtn(`Оплатити ${money(net)}`)}`)
  }

  if (o === 'B') {
    if (!phone) {
      // кошик ширший (600 замість 384): поля в один ряд з назвою; таблиця товарів вужча, але їй вистачає (назва · залишок · ціна)
      const grid = $$('div').find((e) => getComputedStyle(e).display === 'grid' && /24rem/.test(e.getAttribute('class') || ''))
      if (grid) grid.style.gridTemplateColumns = 'minmax(0,1fr) 600px'
    }
    ul.innerHTML = phone ? L.map(rowA).join('') : headB + L.map(rowB).join('')
    // низ у дві колонки (ПК): ліворуч покупець і знижка, праворуч оплата
    foot.innerHTML = phone
      ? col(`${totalsLine}${phoneBlock}${due()}${seg()}${received}${fiscal}${payBtn(`Оплатити ${money(net)}`)}`)
      : `<div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;padding-top:12px;border-top:1px solid ${line}">
          <div style="display:flex;flex-direction:column;gap:10px">${phoneBlock}${totalsLine}${fiscal}</div>
          <div style="display:flex;flex-direction:column;gap:10px">${due()}${seg()}<div style="display:flex;flex-direction:column;gap:6px">${label('Отримано від покупця')}${field(`<span style="flex:1;text-align:right">${num(RECEIVED)}</span><span style="margin-left:6px;opacity:.55">₴</span>`, 0, 'padding:0 12px')}</div><div class="flex items-center justify-between text-sm"><span class="text-muted-foreground">Решта</span><span class="text-base font-semibold tabular-nums">${money(RECEIVED - net)}</span></div></div>
          <div style="grid-column:1 / -1">${payBtn(`Оплатити ${money(net)}`)}</div>
        </div>`
  }

  if (o === 'V') {
    ul.innerHTML = L.map(rowA).join('')
    foot.innerHTML = col(
      `${phoneBlock}${totalsLine}<button type="button" class="${primaryCls}" style="width:100%;height:40px;justify-content:space-between;padding:0 16px"><span>Оплатити</span><span class="flex items-center gap-2 tabular-nums">${money(net)}${ico('right')}</span></button>`,
    )
  }

  if (o === 'K2') {
    if (header) {
      const shift = $$('button', header).find((b) => b.textContent.includes('Зміна'))
      header.innerHTML = `<span role="button" aria-label="Назад до кошика" style="display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;border-radius:10px;margin-left:-8px">${ico('left', 'size-5')}</span><span class="text-xl font-bold" style="flex:1;align-self:center;letter-spacing:-.01em">Оплата</span>`
      header.style.alignItems = 'center'
      if (phone && shift) header.append(shift)
    }
    const seller = header?.nextElementSibling
    if (seller && seller.textContent.includes('Продає')) seller.remove()
    const toggle = (on) => `<span style="width:36px;height:20px;border-radius:999px;background:${on ? 'var(--gs-green, #2a7a3b)' : 'var(--gs-seg-track)'};position:relative;flex-shrink:0;display:inline-block"><span style="position:absolute;${on ? 'right' : 'left'}:2px;top:2px;width:16px;height:16px;border-radius:999px;background:var(--background)"></span></span>`
    const quick = `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${['Без решти', '3 400', '3 500', '4 000']
      .map((t) => `<span role="button" class="flex items-center justify-center rounded-md text-sm font-medium tabular-nums" style="height:40px;border:1px solid ${line};${t === '3 500' ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);border-color:transparent' : ''}">${t}</span>`)
      .join('')}</div>`
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:14px">
        <div class="flex items-center justify-between gap-2 rounded-md text-sm" style="padding:10px 12px;border:1px solid ${line}"><span class="tabular-nums">${L.length} позицій · ${pcs} шт · <span class="text-muted-foreground">разом <span class="line-through">${money(gross)}</span> · знижка −${money(off)}</span></span><span class="font-medium" style="text-decoration:underline;text-underline-offset:3px;white-space:nowrap">Змінити</span></div>
        <section style="display:flex;flex-direction:column;gap:8px">
          <span class="text-sm font-medium">Номер телефону</span>
          ${field(`<span style="flex:1">+38 067 123 45 67</span><span style="display:flex;opacity:.55">${ico('x')}</span>`, 0, 'padding:0 12px')}
          <div class="flex items-center gap-3 rounded-md" style="padding:10px 12px;border:1px solid ${line}"><span style="display:flex;width:32px;height:32px;flex-shrink:0;align-items:center;justify-content:center;border-radius:999px;background:var(--foreground);color:var(--background);font-size:12px;font-weight:700">МІ</span><span style="flex:1;min-width:0"><span class="text-sm font-semibold" style="display:block">Мельник Ірина</span><span class="text-xs text-muted-foreground tabular-nums">бонусів 120,00 · <span style="color:var(--gs-green-fg)">+${num(BONUS)} за цей чек</span></span></span></div>
          <div class="flex items-center justify-between gap-2 text-sm tabular-nums" style="min-height:40px"><span class="flex items-center gap-2">${toggle(false)}Списати бонуси</span><span class="text-muted-foreground">до 120,00 ₴</span></div>
        </section>
        <div style="height:1px;background:${line}"></div>
        ${due()}
        ${seg()}
        ${received}
        ${quick}
      </div>`
    foot.innerHTML = col(`${fiscal}${payBtn(`Оплатити ${money(net)}`)}`)
  }

  if (o === 'V2') {
    // крок оплати — на місці кошика; «‹ Кошик» повертає (товари не губляться)
    if (header) {
      const shift = $$('button', header).find((b) => b.textContent.includes('Зміна'))
      header.innerHTML = `<span role="button" aria-label="Назад до кошика" style="display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;border-radius:10px;margin-left:-8px">${ico('left', 'size-5')}</span><span class="text-xl font-bold" style="flex:1;align-self:center;letter-spacing:-.01em">Оплата</span>`; header.style.alignItems = 'center'
      if (phone && shift) header.append(shift)
    }
    const seller = header?.nextElementSibling
    if (seller && seller.textContent.includes('Продає')) seller.remove()
    body.innerHTML = `<div style="display:flex;flex-direction:column;gap:12px">
        <div class="flex items-center justify-between gap-2 rounded-md text-sm" style="padding:10px 12px;border:1px solid ${line}"><span>${L.length} позицій · ${pcs} шт · <span class="text-muted-foreground">Мельник Ірина</span></span><span class="font-medium" style="text-decoration:underline;text-underline-offset:3px">Змінити</span></div>
        ${totalsLine}
        <div class="flex items-center justify-between text-sm tabular-nums"><span class="flex items-center gap-2"><span style="width:36px;height:20px;border-radius:999px;background:var(--gs-seg-track);position:relative;flex-shrink:0;display:inline-block"><span style="position:absolute;left:2px;top:2px;width:16px;height:16px;border-radius:999px;background:var(--background)"></span></span>Списати бонуси</span><span class="text-muted-foreground">є 120,00</span></div>
        ${due()}
        ${seg()}
        ${received}
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${['Без решти', '3 400', '3 500', '4 000']
          .map((t) => `<span role="button" class="flex items-center justify-center rounded-md text-sm font-medium tabular-nums" style="height:40px;border:1px solid ${line};${t === '3 500' ? 'background:var(--gs-seg-active);color:var(--gs-seg-active-fg);border-color:transparent' : ''}">${t}</span>`)
          .join('')}</div>
        <p class="text-xs text-muted-foreground">Швидка сума — одним натисканням; «Без решти» = рівно ${money(net)}. Enter — провести.</p>
      </div>`
    foot.innerHTML = col(`${fiscal}${payBtn(`Провести оплату · ${money(net)}`)}`)
  }
})()
