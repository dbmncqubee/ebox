// Каса — нові варіанти (власник 2026-12-03: «зроби ще варіанти, мені не подобається» А / Б / В):
// Г — стрічка чека, Д — спершу сканер, Е — оплата окремим кроком. mock.html#v=G|D|E|Epay&theme=light|dark&d=pc|phone. Дані демонстраційні.
const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
const v = q.v || 'G'
const d = q.d || 'pc'
document.documentElement.dataset.theme = q.theme || 'light'
if (d === 'phone') document.body.classList.add('phone')

const svg = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`
const I = {
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  pct: svg('<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9.5 9.5h0M14.5 14.5h0"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  save: svg('<path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/>'),
  list: svg('<path d="M8 6h12M8 12h12M8 18h12M4 6h0M4 12h0M4 18h0"/>'),
  cash: svg('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>'),
  card: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>'),
  mix: svg('<path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1 1M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1-1"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  back: svg('<path d="m15 18-6-6 6-6"/>'),
  ret: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  scan: svg('<path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3M7 8v8M11 8v8M15 8v8M18 8v8"/>'),
  grid: svg('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  gift: svg('<path d="M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z"/>'),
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
const inCart = P.filter((p) => p[4] > 0)
const ab = (n) => n.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()
const money = (n) => `${n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`
const lineSum = (p) => Math.round(p[3] * p[4] * (100 - p[5])) / 100
const gross = inCart.reduce((s, p) => s + p[3] * p[4], 0)
const net = inCart.reduce((s, p) => s + lineSum(p), 0)
const pos = inCart.reduce((s, p) => s + p[4], 0)
const thumb = (p, cls = '') => `<span class="thumb ${cls}" style="background:${p[2]}">${ab(p[0])}</span>`
const step = (n) => `<span class="step"><i>−</i>${n}<i>+</i></span>`
const av = '<span class="av">К</span>'

// шапка кошика: «Відкласти» (архів), «Кошики» (усі, з числом відкладених), «Очистити»
const cartTools = `<span class="btn icon" title="Відкласти кошик">${I.save}</span><span class="btn icon ib" title="Усі кошики">${I.list}<span class="badge">4</span></span><span class="btn icon red" title="Очистити">${I.trash}</span>`
const search = (wide = true) => `<div class="row"><div class="field grow">${I.search} Пошук за назвою, артикулом або штрихкодом — Enter</div>${wide ? `<span class="btn">${I.ret} Повернення</span><span class="btn"><span class="av" style="background:var(--green);width:8px;height:8px"></span> Зміна №12</span>` : ''}</div>`
const desks = `<div class="tabs">${[['1', 5, true], ['2', 0], ['3', 2]].map(([n, c, on]) => `<span class="tab${on ? ' on' : ''}">Стіл ${n}${c ? `<span class="n">${c}</span>` : ''}</span>`).join('')}<span class="btn icon">${I.plus}</span></div>`
const products = `<div class="table"><div class="thead prod"><span class="l">Товар</span><span class="c">Залишок</span><span class="c">Ціна</span><span></span></div>${P.map(
  (p) => `<div class="tr prod${p[4] ? ' added' : ''}"><div class="item">${thumb(p)}<span class="ell b">${p[0]}</span></div><span class="c">${p[6]} шт</span><span class="c b">${money(p[3])}</span><span class="addb${p[4] ? ' in' : ''}">${p[4] ? p[4] : I.plus}</span></div>`
).join('')}</div>`
const customer = `<span class="chipbtn grow">${I.user} +38 067 123 45 67 <span class="muted">· Мельник І.</span></span><span class="chipbtn green">${I.pct} −7%</span>`

// Г — стрічка чека: позиція в один рядок «2× назва … сума», натиснута — під нею − N + · знижка · прибрати;
// унизу підсумок і ДВІ великі кнопки оплати (готівка / картка — одразу), «⋯» — змішана, бонуси
const stripLines = () => inCart.map((p, i) => `<div class="sl${i === 1 ? ' open' : ''}"><span class="q">${p[4]}×</span><span style="min-width:0;display:flex;flex-direction:column;gap:2px"><span class="b clamp">${p[0]}</span><span class="small muted">${money(p[3])}${p[5] ? ` · <span class="green b">−${p[5]}%</span>` : ''}</span></span><span class="b">${money(lineSum(p))}</span>${i === 1 ? `<span class="tools">${step(p[4])}<span class="grow"></span><span class="btn icon hl">${I.pct}</span><span class="btn icon hl">${I.trash}</span></span>` : ''}</div>`).join('')
const gFoot = `<div class="foot"><div class="row">${customer}</div><div class="sumrow"><span class="muted">Разом · ${pos} шт</span><span class="strike" style="font-size:14px">${money(gross)}</span></div><div class="sumrow"><span class="b" style="font-size:18px">До сплати</span><span class="total">${money(net)}</span></div>
  <div class="paybig"><span class="btn accent">${I.cash} Готівка<small>решта — у вікні</small></span><span class="btn ink">${I.card} Картка<small>термінал</small></span></div><span class="small muted" style="text-align:center">${I.more} Змішана оплата · бонуси · чек без фіскалізації</span></div>`
const cartG = () => `<div class="cart" style="--cart:400px"><div class="row"><span class="h grow">Кошик <span class="muted" style="font-weight:600">· ${inCart.length}</span></span>${cartTools}</div><div class="row muted small">${av} Продає Коваленко О. П. ${I.down}</div><div class="lines strip">${stripLines()}</div>${gFoot}</div>`

// Д — спершу сканер: кошик — велика таблиця посередині; товари — випадний список під пошуком (і кнопка «Каталог»);
// праворуч — клієнт, підсумок, «Отримано» з швидкими сумами й решта
const dropList = `<div class="drop">${P.slice(5, 8).concat([P[0]]).map((p, i) => `<div class="it${i === 0 ? ' on' : ''}">${thumb(p, 's')}<span style="min-width:0"><span class="ell b" style="display:block">${p[0]}</span><span class="small muted">Арт. ${p[1]}</span></span><span class="c small">${p[6]} шт</span><span class="b" style="text-align:right">${money(p[3])}</span><span class="addb${p[4] ? ' in' : ''}">${p[4] ? p[4] : I.plus}</span></div>`).join('')}<div class="small muted" style="padding:6px 8px">↑ ↓ — вибрати · Enter — у кошик · сканер додає одразу</div></div>`
const dTable = `<div class="table ctab"><div class="thead"><span class="l">Товар · ${inCart.length}</span><span class="c">Ціна</span><span class="c">Кількість</span><span class="c">Знижка</span><span class="c">Сума</span><span></span></div>${inCart.map((p) => `<div class="tr"><div class="item">${thumb(p)}<span style="min-width:0"><span class="ell b" style="display:block">${p[0]}</span><span class="small muted">Арт. ${p[1]}</span></span></div><span class="c">${money(p[3])}</span><span class="c"><span class="step" style="margin:0 auto">${'<i>−</i>' + p[4] + '<i>+</i>'}</span></span><span class="c ${p[5] ? 'green b' : 'muted'}">${p[5] ? `−${p[5]}%` : '—'}</span><span class="c b">${money(lineSum(p))}</span><span class="c muted">${I.x}</span></div>`).join('')}</div>`
const dSide = `<div class="side"><div class="row"><span class="h grow">Оплата</span>${cartTools}</div><div class="lbl2">Клієнт</div><div class="row">${customer}</div>
  <div class="sumrow"><span class="muted">Разом · ${pos} шт</span><span>${money(gross)}</span></div><div class="sumrow"><span class="muted">Знижки</span><span class="green b">−${money(gross - net)}</span></div><div class="sumrow"><span class="b" style="font-size:18px">До сплати</span><span class="total">${money(net)}</span></div>
  <div class="seg"><span class="on">${I.cash} Готівка</span><span>${I.card} Картка</span><span>${I.mix} Змішана</span></div><div class="lbl2">Отримано</div><div class="field val" style="justify-content:flex-end;font-size:18px;font-weight:700">3 000,00 ₴</div><div class="quick"><span>Без решти</span><span>2 800</span><span>3 000</span><span>5 000</span></div>
  <div class="change"><span class="b">Решта</span><b>${money(3000 - net)}</b></div><span class="grow"></span><span class="btn accent big">Оплатити ${money(net)}</span></div>`

// Е — оплата окремим кроком: у кошику лише позиції, клієнт і знижка; одна велика кнопка «Оплатити» → вікно оплати
const eLines = () => inCart.map((p) => `<div class="el"><div class="row" style="align-items:flex-start">${thumb(p, 's')}<span class="grow b clamp">${p[0]}</span><span class="b">${money(lineSum(p))}</span></div><div class="row" style="padding-left:44px">${step(p[4])}<span class="small muted grow" style="white-space:nowrap">× ${money(p[3])}</span>${p[5] ? `<span class="chip g">−${p[5]}%</span>` : ''}<span class="btn icon">${I.more}</span></div></div>`).join('')
const cartE = () => `<div class="cart"><div class="row"><span class="h grow">Кошик <span class="muted" style="font-weight:600">· ${inCart.length}</span></span>${cartTools}</div><div class="row">${customer}</div><div class="lines">${eLines()}</div>
  <div class="foot"><div class="sumrow"><span class="muted">До сплати · ${pos} шт <span class="strike">${money(gross)}</span></span><span class="total">${money(net)}</span></div><span class="btn accent big">Оплатити ${money(net)}</span></div></div>`
const payBody = (phone) => `<div class="${phone ? 'body' : 'right'}"><div class="row"><span class="h grow">Оплата</span>${phone ? '' : `<span class="btn icon">${I.x}</span>`}</div>
  <div class="methods"><span class="on">${I.cash}Готівка</span><span>${I.card}Картка</span><span>${I.mix}Змішана</span></div>
  <div><div class="lbl2" style="margin-bottom:6px">Отримано</div><div class="field val" style="justify-content:flex-end;font-size:18px;font-weight:700">3 000,00 ₴</div></div><div class="quick"><span>Без решти</span><span>2 800</span><span>3 000</span><span>5 000</span></div>
  <div class="change"><span class="b">Решта</span><b>${money(3000 - net)}</b></div>
  <div class="row"><span class="chipbtn grow">${I.gift} Списати бонуси · 120 доступно</span></div>
  <span class="btn accent big">Провести чек · ${money(net)}</span></div>`
const payDlg = `<div class="overlay"><div class="paydlg"><div class="left"><span class="h" style="font-size:18px">Чек</span>${inCart.map((p) => `<div class="sumrow small"><span class="ell" style="max-width:170px">${p[4]}× ${p[0]}</span><span>${money(lineSum(p))}</span></div>`).join('')}<div style="border-top:1px solid var(--line);margin:4px 0"></div><div class="sumrow"><span class="muted">Разом</span><span>${money(gross)}</span></div><div class="sumrow"><span class="muted">Знижки</span><span class="green b">−${money(gross - net)}</span></div><div class="sumrow"><span class="b">До сплати</span><span class="b" style="font-size:20px">${money(net)}</span></div><span class="grow"></span><div class="small muted">${I.user} +38 067 123 45 67 · Мельник І. · знижка 7%</div></div>${payBody(false)}</div></div>`

let html = ''
if (d === 'pc') {
  const left = (extra = '') => `<div class="main">${search()}${desks}${extra}${products}</div>`
  if (v === 'G') html = `<div class="app">${left()}${cartG()}</div>`
  else if (v === 'D') html = `<div class="app"><div class="main"><div class="row"><div class="scan grow"><div class="field">${I.scan} кава<span class="muted" style="font-weight:400">  — штрихкод, назва або артикул</span></div>${dropList}</div><span class="btn" style="height:48px">${I.grid} Каталог</span><span class="btn" style="height:48px">${I.ret} Повернення</span></div>${desks}${dTable}<div class="row small muted">${av} Продає Коваленко О. П. ${I.down}</div></div>${dSide}</div>`
  else html = `<div class="app">${left()}${cartE()}</div>${v === 'Epay' ? payDlg : ''}`
} else {
  const top = (t, extra = '') => `<div class="top"><span class="btn icon">${I.back}</span><span class="h grow">${t}</span>${extra}</div>`
  if (v === 'G') html = `<div class="app">${top(`Кошик <span class="muted">· ${inCart.length}</span>`, cartTools)}<div class="cart" style="padding-bottom:200px"><div class="tabs"><span class="tab on">Стіл 1 · ${av} Коваленко О. ${I.down}<span class="n">5</span></span><span class="tab">Стіл 3<span class="n">2</span></span></div><div class="row">${customer}</div><div class="lines strip">${stripLines()}</div></div></div><div class="pbar"><div class="sumrow"><span class="b">До сплати</span><span class="total">${money(net)}</span></div><div class="paybig"><span class="btn accent">${I.cash} Готівка</span><span class="btn ink">${I.card} Картка</span></div></div>`
  else if (v === 'D') html = `<div class="app">${top('Каса', `<span class="btn icon">${I.grid}</span>`)}<div class="main"><div class="scan"><div class="field">${I.scan} кава</div><div class="drop">${P.slice(5, 8).map((p, i) => `<div class="it${i === 0 ? ' on' : ''}" style="grid-template-columns:32px minmax(0,1fr) auto 40px">${thumb(p, 's')}<span class="ell b">${p[0]}</span><span class="b">${money(p[3])}</span><span class="addb">${I.plus}</span></div>`).join('')}</div></div><div style="height:150px"></div><div class="table">${inCart.slice(0, 4).map((p) => `<div class="tr" style="grid-template-columns:minmax(0,1fr) auto;padding:8px 12px;gap:6px 12px"><span class="b ell">${p[0]}</span><span class="b">${money(lineSum(p))}</span>${step(p[4])}<span class="muted" style="justify-self:end">${I.x}</span></div>`).join('')}</div></div></div><div class="pbar"><span class="btn accent big">Оплатити ${money(net)}</span></div>`
  else if (v === 'E') html = `<div class="app">${top(`Кошик <span class="muted">· ${inCart.length}</span>`, cartTools)}<div class="cart" style="padding-bottom:120px"><div class="row">${customer}</div><div class="lines">${eLines()}</div></div></div><div class="pbar"><span class="btn accent big">Оплатити ${money(net)}</span></div>`
  else html = `<div class="pscreen">${top('Оплата')}<div class="sumrow" style="padding:12px 12px 0"><span class="b">До сплати</span><span class="total">${money(net)}</span></div>${payBody(true)}</div>`
}
document.body.innerHTML = html
