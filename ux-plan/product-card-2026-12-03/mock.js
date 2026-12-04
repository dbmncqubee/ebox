// Картка товару в Касі (пропозиція власнику 2026-12-03): зараз → А (вікно) / Б (у правій панелі) / В (розгортається під рядком).
// mock.html#v=now|A|B|C&theme=light|dark&d=pc|phone. Дані демонстраційні.
const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
const v = q.v || 'now'
const d = q.d || 'pc'
document.documentElement.dataset.theme = q.theme || 'light'
if (d === 'phone') document.body.classList.add('phone')
if (v !== 'now') document.body.classList.add('card-mode')

const svg = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`
const I = {
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  up: svg('<path d="m18 15-6-6-6 6"/>'),
  pct: svg('<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9.5 9.5h0M14.5 14.5h0"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  cash: svg('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>'),
  card: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>'),
  mix: svg('<path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1 1M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1-1"/>'),
  back: svg('<path d="m15 18-6-6 6-6"/>'),
  ret: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  cart: svg('<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h11L21 7H6.2"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h0"/>'),
  ptr: '<svg viewBox="0 0 24 24"><path d="M4 2l16 10-7 1.5L9 21z"/></svg>',
}
// назва, артикул, колір, ціна, у кошику, знижка %, залишок
const P = [
  ['Кавоварка гейзерна алюмінієва на 6 чашок, з ручкою з бакеліту', '10421', '#1f3a5f', 1570, 1, 7, 14],
  ['Чай зелений листовий 250 г', '20117', '#5aa51a', 140, 3, 0, 32],
  ['Чашка керамічна 350 мл', '30988', '#c2410c', 190, 2, 0, 18],
  ['Мед липовий 0,5 л', '41203', '#d69e2e', 240, 1, 7, 9],
  ['Печиво вівсяне 400 г', '50311', '#b7791f', 62, 4, 0, 40],
  ['Шоколад чорний 90 г', '60075', '#6b3f2a', 75, 0, 0, 25],
  ['Кава зернова 1 кг', '70012', '#334155', 480, 0, 0, 6],
  ['Турка мідна 500 мл', '70388', '#9a3412', 890, 0, 0, 3],
]
const SEL = 0 // товар, картку якого відкрили
const inCart = P.filter((p) => p[4] > 0)
const ab = (n) => n.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()
const money = (n) => `${n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`
const lineSum = (p) => Math.round(p[3] * p[4] * (100 - p[5])) / 100
const gross = inCart.reduce((s, p) => s + p[3] * p[4], 0)
const net = inCart.reduce((s, p) => s + lineSum(p), 0)
const seller = '<span class="av">К</span>'
const step = (n) => `<span class="step"><i>−</i>${n}<i>+</i></span>`
const ph = (p, h, fs = 40) => `<div class="ph" style="background:${p[2]};height:${h}px;font-size:${fs}px">${ab(p[0])}</div>`
const thumbsRow = (p) => `<div class="thumbs"><span class="on" style="background:${p[2]}"></span><span style="background:#2c4f7c"></span><span style="background:#4b5563"></span></div>`
const cursorAt = (x, y) => `<span class="cursor" style="left:${x}px;top:${y}px">${I.ptr}</span>`

// характеристики (вкладка «Характеристики» картки товару) — тут і є важливе, що треба сказати покупцю
const SPECS = [
  ['Матеріал', 'Алюміній харчовий'],
  ['Об’єм', '300 мл · 6 чашок'],
  ['Плити', '<span class="warn">Газова, електрична — НЕ для індукційної</span>'],
  ['Ручка', 'Бакеліт, не нагрівається'],
  ['Мити', 'Лише вручну, без засобів'],
  ['Країна', 'Італія'],
  ['Гарантія', '12 місяців'],
]
const dl = (rows) => `<dl class="dl">${rows.map(([k, val]) => `<dt>${k}</dt><dd>${val}</dd>`).join('')}</dl>`
const sel = P[SEL]
const stats = `<div class="stats"><div><div class="lab">Ціна продажу</div><div class="big">${money(sel[3])}</div></div><div style="text-align:right"><div class="lab">Тут</div><div class="b green" style="font-size:18px">${sel[6]} шт</div></div></div>`
const facts = dl([['Артикул', sel[1]], ['Штрихкод', '4820000104214'], ['Група', 'Посуд › Для кави'], ['Знижка', 'До 10%']])
const places = `<div class="places"><div><span>Склад</span><span class="b">8 шт</span></div><div><span>Магазин на Садовій</span><span class="b">2 шт</span></div></div>`
const inCartNote = `<span class="muted small">${I.cart} У кошику вже ${sel[4]} шт</span>`

const search = `<div class="row"><div class="field grow">${I.search} Пошук за назвою, артикулом або штрихкодом — Enter</div><span class="btn">${I.ret} Повернення</span><span class="btn"><span class="av" style="background:var(--green);width:8px;height:8px"></span> Зміна відкрита</span></div>`
const desks = `<div class="tabs">${[['1', 5, true], ['2', 0], ['3', 2]].map(([n, c, on]) => `<span class="tab${on ? ' on' : ''}">Стіл ${n}${c ? `<span class="n">${c}</span>` : ''}</span>`).join('')}<span class="btn icon">${I.plus}</span></div>`

// таблиця товарів: зараз — натискання рядка додає, «+» лише значок, фото — на весь екран; нове — рядок відкриває картку, «+» — кнопка
function products() {
  const rows = P.map((p, i) => {
    const mark = v === 'now'
      ? p[4] ? `<span class="qbadge">${p[4]}</span>` : `<span class="plus">${I.plus}</span>`
      : `<span class="addb${p[4] ? ' in' : ''}${i === 5 ? ' hov' : ''}" title="Додати в кошик">${p[4] ? p[4] : I.plus}</span>`
    const cls = ['tr', 'prod', p[4] ? 'added' : '', v !== 'now' && i === SEL && v !== 'A' ? 'sel' : '', v === 'now' && i === 5 ? 'hov' : ''].join(' ')
    const row = `<div class="${cls}"><div class="item"><span class="thumb" style="background:${p[2]}">${ab(p[0])}</span><span class="ell b">${p[0]}</span></div><span class="c">${p[6]} шт</span><span class="c b">${money(p[3])}</span>${mark}</div>`
    if (v === 'C' && i === SEL) return row + expand()
    return row
  })
  return `<div class="table rel">${'<div class="thead prod"><span class="l">Товар</span><span class="c">Залишок</span><span class="c">Ціна</span><span></span></div>'}${rows.join('')}</div>`
}

// В — під рядком: фото | дані й характеристики у дві колонки | ціна, кількість, «Додати»
const expand = () => `<div class="exp"><div class="col">${ph(sel, 150)}${thumbsRow(sel)}</div>
  <div class="col"><div class="sec">Характеристики</div>${dl(SPECS.slice(0, 6))}<div class="small muted">Арт. ${sel[1]} · Штрихкод 4820000104214 · Склад — 8 шт · Магазин на Садовій — 2 шт</div></div>
  <div class="col"><div><div class="lab">Ціна продажу</div><div class="big">${money(sel[3])}</div></div><div class="b green">Тут ${sel[6]} шт</div><div class="row" style="gap:8px">${step(1)}<span class="btn accent grow">${I.plus} Додати</span></div>${inCartNote}<span class="btn" style="align-self:flex-start">${I.up} Згорнути</span></div></div>`

// кошик: у новому вигляді — фото 40px ліворуч від назви, натискання відкриває картку товару
function cart(withThumbs) {
  return `<div class="cart"><div class="row"><span class="h grow">Кошик</span><span class="btn red">${I.trash} Очистити кошик</span></div>
  <div class="row muted">${seller} Продає Коваленко О. П. ${I.down}</div>
  <div class="lines">${inCart.map((p) => `<div class="line"><div class="cl">${withThumbs ? `<span class="thumb" style="background:${p[2]}">${ab(p[0])}</span>` : ''}<div class="grow" style="display:flex;flex-direction:column;gap:4px;min-width:0"><span class="b clamp">${p[0]}</span><span class="small muted">${p[1]} · ${money(p[3])} × ${p[4]} шт</span>${p[5] ? `<span class="small green b">Знижка −${money((p[3] * p[4] * p[5]) / 100)} (${p[5]}%)</span>` : ''}</div><span class="btn icon hl">${I.x}</span></div>
    <div class="row">${step(p[4])}<span class="muted">шт</span><span class="grow"></span><span class="b" style="font-size:16px">${money(lineSum(p))}</span></div></div>`).join('')}</div>
  <div class="foot"><div class="row"><span class="muted grow">До сплати</span><span class="total">${money(net)}</span></div><div class="seg"><span class="on">${I.cash} Готівка</span><span>${I.card} Картка</span><span>${I.mix} Змішана</span></div><span class="btn accent big">Оплатити ${money(net)}</span></div></div>`
}

// Б — картка в правій панелі замість кошика; унизу — смужка «Кошик · 5 · сума», що повертає кошик
const panelCard = () => `<div class="cart pcart" style="--cart:440px"><div class="row"><span class="btn">${I.back} Кошик</span><span class="grow"></span><span class="btn icon">${I.x}</span></div>
  <div class="scroll"><span class="h" style="font-size:18px">${sel[0]}</span>${ph(sel, 200)}${thumbsRow(sel)}${stats}<div class="sec">Характеристики</div>${dl(SPECS)}<div class="sec">В інших точках</div>${places}</div>
  <div class="row" style="gap:8px">${step(1)}<span class="btn accent grow">${I.plus} Додати в кошик</span></div>
  <div class="minicart"><span class="muted grow">${I.cart} Кошик · ${inCart.length} позицій</span><span class="b">${money(net)}</span></div></div>`

// А — вікно поверх Каси: фото ліворуч, праворуч ціна, залишок, характеристики, де ще є; унизу кількість і «Додати в кошик»
const dialog = () => `<div class="overlay"><div class="pdlg"><div class="hd"><div class="grow"><div class="h" style="font-size:18px">${sel[0]}</div><div class="small muted" style="margin-top:2px">Арт. ${sel[1]} · Штрихкод 4820000104214 · Посуд › Для кави</div></div><span class="btn icon">${I.x}</span></div>
  <div class="bd"><div class="col">${ph(sel, 270, 56)}${thumbsRow(sel)}<div class="sec">В інших точках</div>${places}</div>
  <div class="col">${stats}<div class="sec">Характеристики</div>${dl(SPECS)}<div class="small desc">Ціна до знижок. Знижка на касі — до 10%.</div></div></div>
  <div class="ft">${inCartNote}<span class="grow"></span>${step(1)}<span class="btn accent" style="min-width:260px">${I.plus} Додати в кошик · ${money(sel[3])}</span></div></div></div>`

// телефон: список товарів (як у програмі); нове — «+» окремою кнопкою, смуга відкриває картку
function phoneList() {
  return `<div class="plist">${P.map((p, i) => {
    const row = `<div class="prow${p[4] ? ' added' : ''}"><span class="thumb" style="background:${p[2]}">${ab(p[0])}</span><span class="grow" style="min-width:0;display:flex;flex-direction:column;gap:2px"><span class="b ell2 small" style="font-size:14px">${p[0]}</span><span class="small muted">Арт. ${p[1]} · <span class="green">● ${p[6]} шт</span>${p[4] ? ` · у кошику ${p[4]}` : ''}</span></span><span class="b">${money(p[3])}</span>${v === 'now' ? `<span class="plus" style="margin:0">${I.plus}</span>` : `<span class="addb${p[4] ? ' in' : ''}" style="margin:0">${p[4] ? p[4] : I.plus}</span>`}</div>`
    if (v === 'C' && i === SEL) return row + `<div class="pexp">${ph(sel, 170)}${thumbsRow(sel)}<div class="sec">Характеристики</div>${dl(SPECS.slice(0, 5))}<div class="row" style="gap:8px">${step(1)}<span class="btn accent grow">${I.plus} Додати</span></div><span class="btn" style="align-self:center">${I.up} Згорнути</span></div>`
    return row
  }).join('')}</div>`
}
const phoneTop = `<div class="top"><span class="btn icon">${I.back}</span><span class="h grow">Каса</span><span class="btn">${I.cart} 5 · ${money(net)}</span></div>`
const phoneSheet = () => `<div class="sheet"><div class="top" style="background:var(--card)"><span class="btn icon">${I.back}</span><span class="b grow ell2">${sel[0]}</span></div>
  <div class="scroll">${ph(sel, 240, 56)}${thumbsRow(sel)}${stats}<div class="sec">Характеристики</div>${dl(SPECS)}<div class="sec">В інших точках</div>${places}</div>
  <div class="bar">${step(1)}<span class="btn accent grow">${I.plus} Додати · ${money(sel[3])}</span></div></div>`

let html = ''
if (d === 'pc') {
  const main = `<div class="main">${search}${desks}${products()}</div>`
  if (v === 'now') html = `<div class="app">${main}${cart(false)}</div>`
  else if (v === 'A') html = `<div class="app">${main}${cart(true)}</div>${dialog()}`
  else if (v === 'B') html = `<div class="app">${main}${panelCard()}</div>`
  else html = `<div class="app">${main}${cart(true)}</div>`
} else {
  const body = `<div class="app">${phoneTop}<div class="main" style="overflow:hidden">${`<div class="field">${I.search} Пошук або штрихкод</div>`}${phoneList()}</div></div>`
  html = v === 'A' ? body + phoneSheet() : body
}
document.body.innerHTML = html
