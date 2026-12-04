// Макет Каси (пропозиція власнику 2026-12-03): зараз → А / Б / В, вікно «Відкласти кошик», «Кошики». Дані демонстраційні.
const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
const v = q.v || 'now'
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
}
// назва, артикул, колір, ціна, у кошику, знижка %
const P = [
  ['Кавоварка гейзерна алюмінієва на 6 чашок, з ручкою з бакеліту', '10421', '#1f3a5f', 1570, 1, 7],
  ['Чай зелений листовий 250 г', '20117', '#5aa51a', 140, 3, 0],
  ['Чашка керамічна 350 мл', '30988', '#c2410c', 190, 2, 0],
  ['Мед липовий 0,5 л', '41203', '#d69e2e', 240, 1, 7],
  ['Печиво вівсяне 400 г', '50311', '#b7791f', 62, 4, 0],
  ['Шоколад чорний 90 г', '60075', '#6b3f2a', 75, 0, 0],
  ['Кава зернова 1 кг', '70012', '#334155', 480, 0, 0],
]
const inCart = P.filter((p) => p[4] > 0)
const ab = (n) => n.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()
const money = (n) => `${n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`
const lineSum = (p) => Math.round(p[3] * p[4] * (100 - p[5])) / 100
const gross = inCart.reduce((s, p) => s + p[3] * p[4], 0)
const net = inCart.reduce((s, p) => s + lineSum(p), 0)
const seller = '<span class="av">К</span>'
const count = `<span class="muted" style="font-weight:600">· ${inCart.length}</span>`

const desks = (withSeller) =>
  `<div class="tabs">${[['1', 5, true], ['2', 0], ['3', 2]]
    .map(([n, c, on]) => `<span class="tab${on ? ' on' : ''}">Стіл ${n}${withSeller && on ? ` · ${seller} Коваленко О. ${I.down}` : ''}${c ? `<span class="n">${c}</span>` : ''}</span>`)
    .join('')}<span class="btn icon">${I.plus}</span></div>`
const search = `<div class="row"><div class="field grow">${I.search} Пошук за назвою, артикулом або штрихкодом — Enter</div><span class="btn">${I.ret} Повернення</span><span class="btn"><span class="av" style="background:var(--green);width:8px;height:8px"></span> Зміна відкрита</span></div>`
const products = `<div class="table"><div class="thead prod"><span class="l">Товар</span><span class="c">Залишок</span><span class="c">Ціна</span><span></span></div>${P.map(
  (p) => `<div class="tr prod${p[4] ? ' added' : ''}"><div class="item"><span class="thumb" style="background:${p[2]}">${ab(p[0])}</span><span class="ell b">${p[0]}</span></div><span class="c">${12 + (p[3] % 9)} шт</span><span class="c b">${money(p[3])}</span>${p[4] ? `<span class="qbadge">${p[4]}</span>` : `<span class="plus">${I.plus}</span>`}</div>`
).join('')}</div>`
const tiles = `<div class="tiles">${P.map(
  (p) => `<div class="tile"><div class="ph" style="background:${p[2]}">${ab(p[0])}</div><span class="b clamp" style="min-height:36px">${p[0]}</span><div class="row"><span class="b grow">${money(p[3])}</span><span class="small muted">${12 + (p[3] % 9)} шт</span></div>${p[4] ? `<span class="qbadge q">${p[4]}</span>` : ''}</div>`
).join('')}</div>`
const pay = `<div class="seg"><span class="on">${I.cash} Готівка</span><span>${I.card} Картка</span><span>${I.mix} Змішана</span></div><span class="btn accent big">Оплатити ${money(net)}</span>`
const customerAndDiscount = `<div class="row"><span class="btn hl grow" style="justify-content:flex-start">${I.user} +38 067 123 45 67</span><span class="btn hl green">${I.pct} −7%</span></div>`
const toPay = `<div class="row"><span class="muted grow">До сплати <span class="strike">${money(gross)}</span></span><span class="total">${money(net)}</span></div>`
const head = (now) =>
  now
    ? `<div class="row"><span class="h grow">Кошик</span><span class="btn red">${I.trash} Очистити кошик</span></div>`
    : `<div class="row"><span class="h grow">Кошик ${count}</span><span class="btn icon" title="Відкласти кошик">${I.save}</span><span class="btn icon" title="Усі кошики">${I.list}</span><span class="btn icon red" title="Очистити">${I.trash}</span></div>`

// Зараз — як у програмі 2026-12-03
const cartNow = () => `<div class="cart">${head(true)}
  <div class="row muted">${seller} Продає Коваленко О. П. ${I.down}</div>
  <div class="lines">${inCart.map((p) => `<div class="line"><div class="row" style="align-items:flex-start"><div class="grow" style="display:flex;flex-direction:column;gap:4px"><span class="b">${p[0]}</span><span class="small muted">${p[1]}</span><span class="small muted">${money(p[3])} × ${p[4]} шт</span>${p[5] ? `<span class="small green b">Знижка −${money((p[3] * p[4] * p[5]) / 100)} (${p[5]}%)</span>` : ''}</div><span class="btn icon hl">${I.pct}</span><span class="btn icon hl">${I.x}</span></div>
    <div class="row"><span class="price">${p[3].toFixed(2).replace('.', ',')} ₴</span><span class="step"><i>−</i>${p[4]}<i>+</i></span><span class="muted">шт</span><span class="grow"></span><span class="sum">${p[5] ? `<span class="strike">${money(p[3] * p[4])}</span>` : ''}<span class="b" style="font-size:16px">${money(lineSum(p))}</span></span></div></div>`).join('')}</div>
  <div class="foot"><div class="row"><span class="muted grow">Разом</span><span class="strike" style="font-size:20px">${money(gross)}</span></div><div class="row"><span class="b grow">Знижка на чек · 7%</span><span class="green b">−${money(gross - net)}</span></div><span class="b">Номер телефону</span><div class="field val">+38 067 123 45 67</div>${pay}</div></div>`

// А — компактні рядки: назва + сума, під нею «− N +» · × ціна · −7% · ⋯ (ціна вручну, знижка, прибрати)
const cartA = () => `<div class="cart">${head()}
  <div class="lines">${inCart.map((p) => `<div class="line"><div class="row" style="align-items:flex-start"><span class="grow b clamp">${p[0]}</span><span class="b">${money(lineSum(p))}</span></div>
    <div class="row"><span class="step"><i>−</i>${p[4]}<i>+</i></span><span class="small muted grow">× ${money(p[3])}</span>${p[5] ? `<span class="chip g">−${p[5]}%</span>` : ''}<span class="btn icon">${I.more}</span></div></div>`).join('')}</div>
  <div class="foot">${customerAndDiscount}${toPay}${pay}</div></div>`

// Б — кошик-таблиця на півекрана (один рядок на товар), товари плитками
const cartB = () => `<div class="cart" style="--cart:600px"><div class="row"><span class="h grow">Кошик ${count}</span><span class="btn">${I.save} Відкласти</span><span class="btn">${I.list} Кошики</span><span class="btn icon red">${I.trash}</span></div>
  <div class="table ctable" style="flex:1;min-height:0"><div class="thead"><span class="l">Товар</span><span class="c">Ціна</span><span class="c">К-сть</span><span class="c">Сума</span><span></span></div>${inCart.map((p) => `<div class="tr"><span class="l" style="min-width:0"><span class="ell b" style="display:block">${p[0]}</span>${p[5] ? `<span class="small green b">−${p[5]}% · −${money((p[3] * p[4] * p[5]) / 100)}</span>` : `<span class="small muted">${p[1]}</span>`}</span><span class="c">${money(p[3])}</span><span class="c"><span class="step" style="margin:0 auto"><i>−</i>${p[4]}<i>+</i></span></span><span class="c b">${money(lineSum(p))}</span><span class="c muted">${I.more}</span></div>`).join('')}</div>
  <div class="foot"><div class="row"><span class="btn hl grow" style="justify-content:flex-start">${I.user} +38 067 123 45 67</span><span class="btn hl green">${I.pct} Знижка на чек −7%</span></div>${toPay}<div class="row"><div class="seg grow">${pay.match(/<div class="seg">([\s\S]*?)<\/div>/)[1]}</div><span class="btn accent big" style="width:260px">Оплатити ${money(net)}</span></div></div></div>`

// В — позиції в один рядок; натиснута розгортається (ціна, кількість, знижка, прибрати)
const cartC = () => `<div class="cart">${head()}
  <div class="lines">${inCart.map((p, i) => i === 0
    ? `<div class="open"><div class="row" style="align-items:flex-start"><span class="grow b">${p[0]}</span><span class="b">${money(lineSum(p))}</span></div><div class="small muted">${p[1]} · ${money(p[3])} × ${p[4]} шт${p[5] ? ` · <span class="green b">знижка −${p[5]}%</span>` : ''}</div><div class="row" style="gap:8px"><span class="price" style="width:96px">${p[3].toFixed(2).replace('.', ',')} ₴</span><span class="step"><i>−</i>${p[4]}<i>+</i></span><span class="grow"></span><span class="btn icon hl green">${I.pct}</span><span class="btn icon hl">${I.trash}</span></div></div>`
    : `<div class="one"><span class="ell b">${p[0]}</span><span class="muted small">${p[4]} × ${money(p[3])}${p[5] ? ` <span class="chip g">−${p[5]}%</span>` : ''}</span><span class="b">${money(lineSum(p))}</span></div>`).join('')}</div>
  <div class="foot">${customerAndDiscount}${toPay}${pay}</div></div>`

const saveDialog = `<div class="overlay"><div class="dlg"><div class="hd"><span class="h" style="font-size:18px">Відкласти кошик</span><span class="btn icon">${I.x}</span></div><div class="bd">
  <div><span class="lbl">Назва</span><div class="field val">Замовлення — кавоварка й мед</div></div>
  <div><span class="lbl">Номер клієнта <span class="req">*</span></span><div class="field val">+38 067 123 45 67</div><span class="small muted" style="display:block;margin-top:6px">Обов’язково — без номера кошик не відкласти. Клієнт: Мельник Ірина · 2 покупки</span></div>
  <div><span class="lbl">Оплата</span><div class="radio">
    <div><span class="dot"></span><span class="grow"><b>Без оплати</b><br><span class="small muted">Заплатить усе, коли забиратиме</span></span></div>
    <div class="on"><span class="dot"></span><span class="grow"><b>Передоплата</b><br><span class="small muted">Решта ${money(net - 500)} — при видачі</span></span><span class="field val" style="width:128px;justify-content:flex-end;padding:0 12px">500,00 ₴</span></div>
    <div><span class="dot"></span><span class="grow"><b>Оплачено повністю</b><br><span class="small muted">${money(net)} — лишається видати товар</span></span></div></div></div>
  <div><span class="lbl">Коли заберуть <span class="muted" style="font-weight:400">· можна порожньо</span></span><div class="field val">05.12.2026</div></div>
  </div><div class="ft"><span class="btn">Скасувати</span><span class="btn accent">${I.cash} Прийняти 500,00 ₴ і відкласти</span></div></div></div>`

const stash = [
  ['ВК-12', 'Замовлення — кавоварка й мед', '+38 067 123 45 67', 'pre', 'передоплата 500,00 ₴', '05.12', 1903.1],
  ['ВК-11', 'Бронь: чайний набір', '+38 050 765 43 21', 'none', 'без оплати', '04.12', 610],
  ['ВК-10', 'Подарунок на ювілей', '+38 093 111 22 33', 'paid', 'оплачено', 'сьогодні', 1240],
  ['ВК-9', 'Офіс — печиво щотижня', '+38 067 222 33 44', 'pre', 'передоплата 200,00 ₴', '06.12', 496],
]
const openDesks = [['Стіл 1', 'Коваленко О. · 5 позицій', net], ['Стіл 3', 'Бондар І. · 2 позиції', 380]]
const listPc = `<div class="main"><div class="row"><span class="btn">${I.back} Каса</span><span class="h grow">Кошики</span><div class="field" style="width:360px">${I.search} Назва, номер, телефон</div></div>
  <div class="pills"><span class="pill on">Усі · 6</span><span class="pill">Відкриті столи · 2</span><span class="pill">Відкладені · 4</span><span class="pill">Видані</span></div>
  <div class="table"><div class="thead listrow"><span class="c">Номер</span><span class="l">Назва</span><span class="c">Клієнт</span><span class="c">Забрати</span><span class="c">Оплата</span><span class="c">Сума</span></div>
  ${openDesks.map((r) => `<div class="tr listrow"><span class="c b">${r[0]}</span><span class="l">${r[1]}</span><span class="c muted">—</span><span class="c muted">—</span><span class="c"><span class="st desk">відкритий стіл</span></span><span class="c b">${money(r[2])}</span></div>`).join('')}
  ${stash.map((r) => `<div class="tr listrow"><span class="c b">${r[0]}</span><span class="l b">${r[1]}</span><span class="c">${r[2]}</span><span class="c">${r[5]}</span><span class="c"><span class="st ${r[3]}">${r[4]}</span></span><span class="c b">${money(r[6])}</span></div>`).join('')}</div>
  <div class="muted small">Натиснули відкладений кошик — він відкривається на вільному столі: доплатити решту й видати, змінити або скасувати (передоплата повертається).</div></div>`
const listPhone = `<div class="top"><span class="btn icon">${I.back}</span><span class="h grow">Кошики</span></div><div class="main"><div class="field">${I.search} Назва, номер, телефон</div><div class="pills"><span class="pill on">Усі · 6</span><span class="pill">Столи · 2</span><span class="pill">Відкладені · 4</span></div>
  <div class="table">${stash.map((r) => `<div class="tr" style="padding:10px 12px;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px"><span class="b ell">${r[0]} · ${r[1]}</span><span class="b">${money(r[6])}</span><span class="small muted ell">${r[2]} · забрати ${r[5]}</span><span class="st ${r[3]}" style="justify-self:end">${r[4]}</span></div>`).join('')}</div></div>`

let html = ''
if (d === 'pc') {
  if (v === 'list') html = `<div class="app">${listPc}</div>`
  else if (v === 'B') html = `<div class="app"><div class="main">${search}${desks(true)}${tiles}</div>${cartB()}</div>`
  else html = `<div class="app"><div class="main">${search}${desks(v !== 'now')}${products}</div>${v === 'now' ? cartNow() : v === 'C' ? cartC() : cartA()}</div>${v === 'save' ? saveDialog : ''}`
} else if (v === 'list') {
  html = listPhone
} else {
  const top = `<div class="top"><span class="btn icon">${I.back}</span><span class="h grow">Кошик${v === 'now' ? '' : ` ${count}`}</span>${v === 'now' ? `<span class="btn icon red">${I.trash}</span>` : `<span class="btn icon">${I.save}</span><span class="btn icon">${I.list}</span><span class="btn icon red">${I.trash}</span>`}</div>`
  let cart = v === 'now' ? cartNow() : v === 'C' ? cartC() : cartA()
  // на телефоні шапка кошика — верхня панель екрана
  cart = cart.replace(/<div class="row"><span class="h grow">Кошик[\s\S]*?<\/span><\/div>/, '')
  if (v !== 'now') cart = cart.replace('<div class="cart">', `<div class="cart"><div class="tabs"><span class="tab on">Стіл 1 · ${seller} Коваленко О. ${I.down}<span class="n">5</span></span><span class="tab">Стіл 3<span class="n">2</span></span></div>`)
  html = `<div class="app">${top}${cart}</div>${v === 'save' ? saveDialog : ''}`
}
document.body.innerHTML = html
