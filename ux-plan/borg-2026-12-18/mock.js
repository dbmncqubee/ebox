/* Макети «Продаж у борг» — екрани за #адресою: now-pc, a-pay-phone … Лише для знімків, у продукт не йде. */
const I = (n, s = 16, cls = '') => `<svg class="i ${cls}" data-i="${n}" viewBox="0 0 24 24" style="width:${s}px;height:${s}px">${ICONS[n] ?? ''}</svg>`
const M = (v, sign = '') => sign + v.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ |\s/g, ' ') + ' ₴'

/* ---------- ліва панель ---------- */
function side(active, { debts = false } = {}) {
  const item = (key, icon, label, extra = '') => `<div class="nav ${active === key ? 'on' : ''}">${I(icon, 16)}${label}${extra}</div>`
  return `<aside class="side">
    <div class="top"><div class="srow"><div class="search">${I('search', 15)}Пошук · Ctrl K</div><div class="ib">${I('panel-left-close', 17)}</div></div>
    <div class="net">${I('store', 16, 'muted')}<div style="min-width:0;flex:1"><div class="t1">Затишок Опт</div><div class="t2"><span class="dot"></span>Склад на Промисловій</div></div><span class="muted">${I('chevrons-up-down', 15)}</span></div></div>
    <div class="grp">${item('sale', 'shopping-cart', 'Каса')}${item('receipts', 'receipt', 'Чеки')}${item('goods', 'package', 'Товари')}${item('stock', 'clipboard-list', 'Облік')}${item('customers', 'users', 'Покупці')}${item('schedule', 'calendar-days', 'Графік')}</div>
    <div class="grp"><div class="gt">ГРОШІ</div>${debts ? item('debts', 'hand-coins', 'Борги', '<span class="new">нове</span>') : ''}${item('suppliers', 'truck', 'Постачальники')}${item('reports', 'chart-column', 'Звіти')}</div>
    <div class="grp"><div class="gt">МЕРЕЖА</div>${item('places', 'store', 'Магазини й склади')}</div>
    <div class="foot"><div class="me"><div class="av">О</div>Коваленко О. <span class="muted">${I('chevrons-up-down', 14)}</span></div><div class="ib">${I('bell', 17)}<span class="badge">1</span></div><div class="ib">${I('settings', 17)}</div></div>
  </aside>`
}
const tabbar = (active) => `<div class="tabbar">${[['sale', 'shopping-cart', 'Каса'], ['receipts', 'receipt', 'Чеки'], ['goods', 'package', 'Товари'], ['stock', 'clipboard-list', 'Облік'], ['more', 'ellipsis', 'Ще']]
  .map(([k, ic, l]) => `<div class="tab ${active === k ? 'on' : ''}">${I(ic, 19)}${l}${k === 'more' ? '<span class="rd"></span>' : ''}</div>`).join('')}</div>`

/* ---------- дані ---------- */
const BUYERS = [
  { n: 'Мінімаркет «Колосок»', p: '067 312 45 80', debt: 7450, due: '1 січня', over: 1200, limit: 8000, cnt: 38, sum: 96420, last: '18 груд' },
  { n: 'Кафе «Ранок»', p: '093 551 20 14', debt: 4820, due: '24 грудня', limit: 8000, cnt: 21, sum: 51300, last: '16 груд' },
  { n: 'ФОП Петренко С.', p: '050 774 31 09', debt: 3600, due: '27 грудня', limit: 5000, cnt: 14, sum: 38900, last: '15 груд' },
  { n: 'Магазин «Сусід»', p: '068 402 77 51', debt: 1980, due: '29 грудня', limit: 6000, cnt: 17, sum: 29740, last: '12 груд' },
  { n: 'Їдальня «Смачно»', p: '097 118 62 30', debt: 800, due: '22 грудня', limit: 3000, cnt: 9, sum: 12650, last: '10 груд' },
  { n: 'Ольга Ткачук', p: '063 905 44 12', debt: 0, cnt: 6, sum: 2310, last: '9 груд', bonus: 46 },
  { n: 'Андрій Савчук', p: '066 230 18 75', debt: 0, cnt: 4, sum: 1480, last: '3 груд', bonus: 29 },
  { n: 'Ірина Ковальчук', p: '095 617 03 98', debt: 0, cnt: 11, sum: 4920, last: '28 лист', bonus: 98 },
  { n: 'Віктор Лисенко', p: '073 448 90 21', debt: 0, cnt: 2, sum: 640, last: '20 лист', bonus: 12 },
]
const GOODS = [
  { e: '🧽', bg: '#fff3d6', n: 'Губки кухонні, 5 шт', s: 'Арт. GK-5', q: 40, r: 42, o: 34, st: 167 },
  { e: '🧴', bg: '#fde7ee', n: 'Засіб для миття посуду 500 мл', s: 'Арт. ZP-500', q: 24, r: 79, o: 64, st: 83 },
  { e: '📓', bg: '#e8e9fb', n: 'Зошит 96 аркушів, клітинка', s: 'Арт. ZS-96', q: 20, r: 62, o: 50, st: 75 },
  { e: '☕', bg: '#f1e7df', n: 'Кава мелена «Львівська» 250 г', s: 'Арт. KM-250', q: 6, r: 219, o: 185, st: 49 },
  { e: '📦', bg: '#f6ecdf', n: 'Клейка стрічка 48 мм × 50 м', s: 'Арт. KS-48', q: 10, r: 55, o: 44, st: 33 },
  { e: '🍯', bg: '#fdf0d8', n: 'Мед липовий 500 г', s: 'Арт. MD-500', q: 2, r: 245, o: 210, st: 13 },
]
// разом за оптовими цінами: 40×34 + 24×64 + 20×50 + 6×185 + 10×44 + 2×210 = 1360+1536+1000+1110+440+420 = 5866
const TOTAL = GOODS.reduce((a, g) => a + g.q * g.o, 0)
const ini = (n) => n.replace(/[«»]/g, '').split(/\s+/).filter((w) => /^[А-ЯҐЄІЇA-Z]/.test(w)).slice(0, 2).map((w) => w[0]).join('')
const thumb = (g, s = 36) => `<div class="thumb" style="background:${g.bg};width:${s}px;height:${s}px">${g.e}</div>`

/* ---------- спільні шматки ---------- */
function custTable(cols, rows, sel) {
  const tpl = cols.map((c) => c.w).join(' ')
  return `<div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}">${cols.map((c) => `<div class="${c.a ?? ''}">${c.h}</div>`).join('')}</div>
  ${rows.map((b, i) => `<div class="tr trow ${sel === i ? 'sel' : ''}" style="grid-template-columns:${tpl}">${cols.map((c) => `<div class="${c.a ?? ''}">${c.v(b)}</div>`).join('')}</div>`).join('')}</div>`
}
const nameCell = (b) => `<div class="tname">${b.n}</div>`
const debtCell = (b) => (b.debt ? `<span class="b num ${b.over ? 'red' : ''}">${M(b.debt)}</span>` : '<span class="muted">—</span>')
const dueCell = (b) => (b.over ? `<span class="red sm">прострочено ${M(b.over)}</span>` : b.debt ? `<span class="sm">до ${b.due}</span>` : '<span class="muted">—</span>')
const meter = (used, add, limit) => {
  const u = Math.min(100, (used / limit) * 100), a = Math.min(100 - u, (add / limit) * 100), cls = (used + add) / limit > 1 ? 'bad' : (used + add) / limit >= 0.9 ? 'warn' : ''
  return `<div class="meter ${cls}"><i style="width:${u}%"></i>${add ? `<i class="add" style="width:${a}%"></i>` : ''}</div>`
}

/* панель покупця (A — проста, B — з накладними й актом звірки) */
function buyerPanel(kind) {
  const b = BUYERS[0]
  const hist = kind === 'a'
    ? [['shopping-cart', 'Продаж у борг · №412', '18 груд · Каса 1 · до 1 січня', M(5866, '+'), ''],
       ['banknote', 'Оплата готівкою', '10 груд · фіскальний чек №398', M(2000, '−'), 'green'],
       ['shopping-cart', 'Продаж у борг · №371', '2 груд · Каса 1 · строк минув 16 груд', M(1200, '+'), 'red'],
       ['landmark', 'Оплата на рахунок', '28 лист · без чека', M(3500, '−'), 'green']]
    : [['file-text', 'Видаткова накладна ВН-12', '18 груд · оплатити до 1 січня', M(5866, '+'), ''],
       ['banknote', 'Оплата готівкою', '10 груд · фіскальний чек №398', M(2000, '−'), 'green'],
       ['file-text', 'Видаткова накладна ВН-9', '2 груд · строк минув 16 груд', M(1200, '+'), 'red'],
       ['landmark', 'Оплата на рахунок', '28 лист · без чека', M(3500, '−'), 'green']]
  return `<aside class="panel">
    <div class="ph"><div><h2>${b.n}</h2><div class="muted sm" style="margin-top:4px">${b.p} · ${kind === 'b' ? 'оптові ціни · відстрочка 14 днів' : 'можна в борг'}</div></div><div class="btn icon x">${I('x', 18)}</div></div>
    <div class="box" style="display:flex;flex-direction:column;gap:10px">
      <div class="big"><span class="k">Борг</span><span class="v num red">${M(b.debt)}</span></div>
      <div class="row"><span class="k">З них прострочено</span><span class="red b num">${M(b.over)}</span></div>
      ${meter(b.debt, 0, b.limit)}
      <div class="row"><span class="k">Ліміт ${M(b.limit)}</span><span class="num">лишилось ${M(b.limit - b.debt)}</span></div>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end">${kind === 'b' ? `<div class="btn">${I('printer')}Акт звірки</div>` : ''}<div class="btn ${kind === 'b' ? 'icon' : ''}">${I('send')}${kind === 'b' ? '' : 'Нагадати'}</div><div class="btn acc">${I('hand-coins')}Прийняти оплату</div></div>
    <div class="h3">${kind === 'b' ? 'Накладні й оплати' : 'Продажі в борг і оплати'}</div>
    <div class="hist">${hist.map(([ic, t, s, a, c]) => `<div class="hi"><div class="tile">${I(ic, 17)}</div><div class="m"><div class="t">${t}</div><div class="s ${c === 'red' ? 'red' : ''}">${s}</div></div><div class="a num ${c === 'green' ? 'green' : ''}">${a}</div></div>`).join('')}</div>
  </aside>`
}

function customersPC(kind) {
  const withPanel = kind !== 'now'
  const pills = kind === 'now'
    ? [['Усі', 24, 'on'], ['З бонусами', 15], ['Зі знижкою', 3], ['Не купували 60 днів', 4], ['Без покупок', 2]]
    : [['Усі', 24, ''], ['Винні нам', 5, 'on'], ['Прострочено', 1, 'red'], ['З бонусами', 15], ['Зі знижкою', 3]]
  const cols = kind === 'now'
    ? [{ h: 'Покупець', w: '1.6fr', a: 'l', v: nameCell }, { h: 'Телефон', w: '1fr', v: (b) => `<span class="sm">${b.p}</span>` }, { h: 'Знижка', w: '.6fr', v: (b) => (b.debt ? '<span class="sm">5%</span>' : '<span class="muted">—</span>') },
       { h: 'Бонуси', w: '.6fr', v: (b) => `<span class="sm num">${b.bonus ?? Math.round(b.sum / 200)}</span>` }, { h: 'Покупок', w: '.6fr', v: (b) => `<span class="sm num">${b.cnt}</span>` }, { h: 'Сума покупок', w: '1fr', v: (b) => `<span class="sm num">${M(b.sum)}</span>` }, { h: 'Остання покупка', w: '1fr', v: (b) => `<span class="sm">${b.last}</span>` }]
    : [{ h: 'Покупець', w: '1.5fr', a: 'l', v: (b) => `${nameCell(b)}<div class="tsub">${b.p}</div>` }, { h: 'Борг', w: '1fr', v: debtCell }, { h: 'Оплатити', w: '1.15fr', v: dueCell }, { h: 'Купував', w: '.9fr', v: (b) => `<span class="sm">${b.last}</span>` }]
  const rows = kind === 'now' ? BUYERS : BUYERS.filter((b) => b.debt)
  return `${side('customers')}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Ім’я, телефон або назва</div><div class="btn">${I('file-spreadsheet')}Excel ${I('chevron-down', 14)}</div><div class="btn acc">${I('plus')}Додати покупця</div></div>
    <div class="pills">${pills.map(([l, c, s = '']) => `<div class="pill ${s}">${s === 'red' ? '<span class="pd"></span>' : ''}${l} <span class="c">${c}</span></div>`).join('')}</div>
    ${kind === 'now' ? custTable(cols, rows) : custTable(cols, rows, 0)}
    ${kind !== 'now' ? `<div style="padding:12px 24px" class="row"><span class="k">Разом нам винні</span><span class="b num">${M(rows.reduce((a, b) => a + b.debt, 0))}</span></div>` : ''}
  </main>${withPanel ? buyerPanel(kind) : ''}`
}

/* ---------- Каса: список товарів зліва ---------- */
function saleCentre() {
  return `<main class="main" style="border-right:1px solid var(--line)">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Назва, артикул або штрихкод<span class="end">${I('scan-barcode', 16)}</span></div><div class="btn"><span class="dot"></span>Зміна ${I('chevron-down', 14)}</div></div>
    <div class="bar" style="padding-top:0"><div class="pill on">Стіл 1 · Коваленко О. ${I('chevron-down', 14)}</div><div class="btn">${I('plus')}Новий стіл</div></div>
    <div class="pills"><div class="pill on">Усі</div><div class="pill">Канцелярія</div><div class="pill">Побутова хімія</div><div class="pill">Посуд</div><div class="pill">Чай і кава</div></div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:1fr 90px 100px 40px"><div class="l">Товар</div><div>Залишок</div><div>Ціна</div><div></div></div>
    ${GOODS.map((g) => `<div class="tr trow" style="grid-template-columns:1fr 90px 100px 40px"><div class="l prod">${thumb(g)}<div style="min-width:0"><div class="tname">${g.n}</div><div class="tsub">${g.s}</div></div></div><div class="sm muted num">${g.st} шт</div><div class="sm b num">${M(g.r)}</div><div class="muted" style="color:var(--ink)">${I('plus')}</div></div>`).join('')}</div>
  </main>`
}

/* оплата «У борг» на касі — вміст (і для ПК, і для телефона) */
function payDebt() {
  const b = BUYERS[0], before = b.debt - 5866
  return `
    <div class="field" style="border-radius:20px;background:transparent;border:1px solid var(--line);justify-content:space-between"><span class="num sm">6 позицій <span class="muted">· <s>${M(7170)}</s> · знижка −18%</span></span><span class="sm b" style="text-decoration:underline;text-underline-offset:4px">Змінити</span></div>
    <div><span class="lbl">Покупець</span><div class="field">${I('user', 15)}<span class="b">Мінімаркет «Колосок»</span><span class="end">${I('x', 15)}</span></div><div class="hint">Борг ${M(before)} · ліміт ${M(b.limit)}</div></div>
    <div><span class="lbl">Спосіб оплати</span><div class="seg"><div>Готівка</div><div>Картка</div><div>Змішана</div><div class="on">У борг</div></div></div>
    <div><span class="lbl">Оплатити до</span><div class="field">${I('calendar-days', 15)}1 січня 2027<span class="end">${I('chevron-down', 14)}</span></div><div class="hint">Через 14 днів — як у картці покупця</div></div>
    <div style="display:flex;flex-direction:column;gap:8px">
      <div class="row"><span class="k">Борг був</span><span class="num">${M(before)}</span></div>
      <div class="row"><span class="k">Цей продаж</span><span class="num">${M(TOTAL, '+')}</span></div>
      ${meter(before, TOTAL, b.limit)}
      <div class="row"><span class="k">Борг стане</span><span class="b num">${M(b.debt)} <span class="muted" style="font-weight:400">із ${M(b.limit)}</span></span></div>
    </div>
    <div class="note">${I('file-text', 15)}<span>Фіскального чека не буде — надрукуємо накладну з підписом покупця. Чек — коли він принесе гроші.</span></div>`
}

/* ---------- Видаткова накладна (B) ---------- */
function docPC() {
  // як «Прихід» у свіжій версії: ліворуч товари мережі (рядок — +1), праворуч на всю висоту — сам документ
  const tpl = "1fr 64px 90px 84px 36px"
  const line = (g) => `<div class="hi"><div class="m"><div class="t" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${g.n}</div><div class="s num">${M(g.o)} · разом ${M(g.q * g.o)}</div></div><div style="display:flex;align-items:center;gap:4px"><div class="btn icon" style="font-size:18px">−</div><div class="field num" style="width:64px;justify-content:center;padding:0">${g.q}</div><div class="btn icon">${I("plus")}</div></div></div>`
  return `${side("stock")}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I("search", 15)}Назва, артикул або штрихкод<span class="end">${I("scan-barcode", 16)}</span></div><div class="btn">${I("file-spreadsheet")}Excel</div></div>
    <div class="pills"><div class="pill on">Усі</div><div class="pill">Канцелярія</div><div class="pill">Побутова хімія</div><div class="pill">Посуд</div><div class="pill">Чай і кава</div></div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}"><div class="l">Товар</div><div>Тут</div><div>Опт</div><div>Роздріб</div><div></div></div>
    ${GOODS.map((g) => `<div class="tr trow" style="grid-template-columns:${tpl}"><div class="l prod">${thumb(g)}<div style="min-width:0"><div class="tname">${g.n}</div><div class="tsub">${g.s}</div></div></div><div class="sm muted num">${g.st} шт</div><div class="sm b num">${M(g.o)}</div><div class="sm muted num">${M(g.r)}</div><div style="color:var(--ink)">${I("plus")}</div></div>`).join("")}</div>
  </main>
  <aside class="panel" style="width:440px;gap:12px">
    <div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px;font-weight:650;white-space:nowrap">Видаткова накладна ВН-12</h2><span class="chip">Чернетка</span><div style="margin-left:auto;display:flex"><div class="btn icon">${I("ellipsis", 17)}</div></div></div>
    <div><span class="lbl">Покупець</span><div class="field">${I("users", 15)}<span class="b">Мінімаркет «Колосок»</span><span class="end">${I("chevron-down", 14)}</span></div><div class="hint">Борг ${M(1584)} · ліміт ${M(8000)} · ціни оптові</div></div>
    <div class="hist" style="gap:0;margin-top:-4px">${GOODS.map(line).join("")}</div>
    <div style="margin-top:auto;display:flex;flex-direction:column;gap:14px">
      <div><span class="lbl">Оплата</span><div class="seg"><div>Оплачено</div><div>Частково</div><div class="on">У борг</div></div></div>
      <div class="field">${I("calendar-days", 15)}Оплатити до 1 січня 2027<span class="end muted sm">через 14 днів</span></div>
      <div class="big"><span class="k">Разом · 102 од.</span><span class="v num">${M(TOTAL)}</span></div>
      ${meter(1584, TOTAL, 8000)}
      <div class="row"><span class="k">Борг стане</span><span class="b num">${M(7450)} <span class="muted" style="font-weight:400">із ${M(8000)}</span></span></div>
      <div class="btn acc" style="width:100%">Провести й друкувати ${I("arrow-right")}</div>
    </div>
  </aside>`
}
function docPhone() {
  return `<div class="pbody" style="gap:14px">
    <div style="display:flex;align-items:center;gap:8px"><div class="crumbs">Облік ${I('chevron-right', 14)} <b>ВН-12</b></div><span class="chip">Чернетка</span><div style="margin-left:auto;display:flex"><div class="btn icon">${I('printer', 18)}</div><div class="btn icon">${I('ellipsis', 18)}</div></div></div>
    <div><span class="lbl">Покупець</span><div class="field">${I('users', 15)}<span class="b">Мінімаркет «Колосок»</span><span class="end">${I('chevron-down', 14)}</span></div><div class="hint">Борг ${M(1584)} · ліміт ${M(8000)}</div></div>
    <div><span class="lbl">Ціни</span><div class="seg"><div class="on">Оптові</div><div>Роздрібні</div></div></div>
    <div class="field plh">${I('search', 15)}Додати товар<span class="end">${I('scan-barcode', 16)}</span></div>
    <div class="prows">${GOODS.slice(0, 3).map((g) => `<div class="prow">${thumb(g, 40)}<div class="m"><div class="t">${g.n}</div><div class="s num">${g.q} шт × ${M(g.o)}</div></div><div class="a num">${M(g.q * g.o)}</div></div>`).join('')}<div class="muted sm" style="padding:6px 0 0 52px">і ще 3 товари</div></div>
  </div>
  <div class="stick">
    <div><span class="lbl">Оплата</span><div class="seg"><div>Оплачено</div><div>Частково</div><div class="on">У борг</div></div><div class="hint">Оплатити до 1 січня · борг стане ${M(7450)} із ${M(8000)}</div></div>
    <div class="big"><span class="k">Разом</span><span class="v num">${M(TOTAL)}</span></div>
    <div class="btn acc" style="width:100%">Провести й друкувати ${I('arrow-right')}</div>
  </div>`
}

/* друкована накладна (папір A4) */
function paper(scale = 1) {
  const tpl = '24px 1fr 46px 40px 72px 80px'
  return `<div style="width:595px;transform:scale(${scale});transform-origin:top left;background:#fff;box-shadow:0 1px 3px #0002,0 8px 24px -8px #0003;padding:36px 40px;font-size:10.5px;line-height:1.45;color:#111">
    <div style="text-align:center;font-weight:700;font-size:14px">Видаткова накладна № ВН-12</div><div style="text-align:center;margin-bottom:16px">від 18 грудня 2026 р.</div>
    <div style="display:grid;grid-template-columns:90px 1fr;gap:4px 10px;margin-bottom:14px">
      <span style="color:#555">Постачальник:</span><span><b>ФОП Коваленко Олена Іванівна</b>, РНОКПП 3012345678<br>м. Київ, вул. Промислова, 7 · IBAN UA21 3052 9900 0002 6001 2345 6789 0</span>
      <span style="color:#555">Покупець:</span><span><b>ФОП Мельник Ігор Петрович</b> («Мінімаркет «Колосок»), РНОКПП 2914507733<br>м. Біла Церква, вул. Ярослава Мудрого, 52 · тел. 067 312 45 80</span>
      <span style="color:#555">Склад:</span><span>Склад на Промисловій</span>
      <span style="color:#555">Оплата:</span><span>у борг, до 1 січня 2027 р.</span></div>
    <div style="display:grid;grid-template-columns:${tpl};border-top:1px solid #111;border-bottom:1px solid #111;font-weight:600;padding:4px 0"><span>№</span><span>Товар</span><span style="text-align:center">К-сть</span><span>Од.</span><span style="text-align:right">Ціна</span><span style="text-align:right">Сума</span></div>
    ${GOODS.map((g, i) => `<div style="display:grid;grid-template-columns:${tpl};padding:3px 0;border-bottom:1px solid #ddd"><span>${i + 1}</span><span>${g.n}</span><span style="text-align:center">${g.q}</span><span>шт</span><span style="text-align:right">${g.o.toFixed(2).replace('.', ',')}</span><span style="text-align:right">${(g.q * g.o).toLocaleString('uk-UA', { minimumFractionDigits: 2 })}</span></div>`).join('')}
    <div style="text-align:right;margin-top:8px"><b>Разом: ${M(TOTAL)}</b><br>Без ПДВ</div>
    <div style="margin-top:6px">Всього на суму: <b>п’ять тисяч вісімсот шістдесят шість гривень 00 копійок</b></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:34px"><div>Відвантажив(ла): ____________________<br><span style="color:#555;padding-left:90px">Коваленко О. І.</span></div><div>Отримав(ла): ____________________<br><span style="color:#555;padding-left:80px">підпис, ПІБ</span></div></div>
    <div style="margin-top:16px;color:#555">За довіреністю № ______ від __________</div>
  </div>`
}
function printPC() {
  return `${side('stock')}<main class="main" style="background:var(--g100)">
    <div class="bar" style="background:var(--bg);border-bottom:1px solid var(--line)"><div class="crumbs">Облік ${I('chevron-right', 14)} Видаткова накладна ВН-12 ${I('chevron-right', 14)} <b>Друк</b></div><span class="chip ok">Проведено</span>
      <div style="margin-left:auto;display:flex;gap:8px;align-items:center"><div class="seg" style="width:220px"><div class="on">2 примірники</div><div>1</div></div><div class="btn">${I('file-text')}PDF</div><div class="btn acc">${I('printer')}Друкувати</div></div></div>
    <div style="display:flex;justify-content:center;padding:20px 0;gap:24px;align-items:flex-start">${paper(1.05)}</div>
  </main>`
}

/* ---------- C: розділ «Борги» ---------- */
function debtsPC() {
  const cols = [{ h: 'Покупець', w: '1.5fr', a: 'l', v: (b) => `${nameCell(b)}<div class="tsub">${b.p}</div>` }, { h: 'Борг', w: '1fr', v: debtCell },
    { h: 'Ліміт', w: '1.2fr', v: (b) => `<div style="display:flex;flex-direction:column;gap:5px;align-items:stretch">${meter(b.debt, 0, b.limit)}<span class="small muted num">${Math.round((b.debt / b.limit) * 100)}% із ${M(b.limit)}</span></div>` },
    { h: 'Оплатити', w: '1.2fr', v: dueCell }, { h: '', w: '140px', v: (b) => `<div class="btn ${b.over ? 'hov' : ''}" style="height:40px">${I('send')}Нагадати</div>` }]
  return `${side('debts', { debts: true })}<main class="main">
    <div class="bar"><div class="seg" style="width:300px"><div class="on">Нам винні</div><div>Ми винні</div></div><div class="field plh" style="flex:1">${I('search', 15)}Покупець або телефон</div><div class="btn">${I('file-spreadsheet')}Excel</div><div class="btn acc">${I('plus')}Видаткова накладна</div></div>
    <div class="tiles" style="grid-template-columns:repeat(4,1fr)">
      <div class="ti"><div class="k">${I('hand-coins', 14)}Нам винні</div><div class="v num">${M(18650)}</div><div class="s">5 покупців</div></div>
      <div class="ti"><div class="k red">${I('clock', 14)}Прострочено</div><div class="v num red">${M(1200)}</div><div class="s">1 покупець · 2 дні</div></div>
      <div class="ti"><div class="k">${I('calendar-clock', 14)}Мають віддати за 7 днів</div><div class="v num">${M(5600)}</div><div class="s">2 покупці</div></div>
      <div class="ti"><div class="k">${I('truck', 14)}Ми винні постачальникам</div><div class="v num">${M(23400)}</div><div class="s">3 постачальники</div></div>
    </div>
    <div class="pills"><div class="pill on">Усі <span class="c">5</span></div><div class="pill red"><span class="pd"></span>Прострочено <span class="c">1</span></div><div class="pill">Цього тижня <span class="c">2</span></div><div class="pill amber"><span class="pd"></span>Ліміт майже вичерпано <span class="c">1</span></div></div>
    ${custTable(cols, BUYERS.filter((b) => b.debt))}
  </main>`
}
function debtsPhone() {
  return `<div class="pbody">
    <div class="seg"><div class="on">Нам винні</div><div>Ми винні</div></div>
    <div class="tiles" style="grid-template-columns:1fr 1fr;padding:0">
      <div class="ti"><div class="k">Нам винні</div><div class="v num" style="font-size:18px">${M(18650)}</div><div class="s">5 покупців</div></div>
      <div class="ti"><div class="k red">Прострочено</div><div class="v num red" style="font-size:18px">${M(1200)}</div><div class="s">1 покупець</div></div></div>
    <div class="pills" style="padding:0"><div class="pill on">Усі <span class="c">5</span></div><div class="pill red"><span class="pd"></span>Прострочено <span class="c">1</span></div><div class="pill">Цього тижня <span class="c">2</span></div></div>
    <div class="prows">${BUYERS.filter((b) => b.debt).map((b) => `<div class="prow"><div class="ini">${ini(b.n)}</div><div class="m"><div class="t">${b.n}</div><div class="s ${b.over ? 'red' : ''}">${b.over ? `прострочено ${M(b.over)}` : `до ${b.due}`} · ${Math.round((b.debt / b.limit) * 100)}% ліміту</div></div><div class="a num ${b.over ? 'red' : ''}">${M(b.debt)}</div></div>`).join('')}</div>
  </div>${tabbar('more')}`
}
function limitsPage(phone) {
  const body = `
    <div class="crumbs">Покупці ${I('chevron-right', 14)} Мінімаркет «Колосок» ${I('chevron-right', 14)} <b>Борг і ціни</b></div>
    <div style="display:flex;align-items:center;gap:12px"><div style="flex:1"><div class="b" style="font-size:14px">Можна брати в борг</div><div class="hint" style="margin-top:2px">На касі й у накладній з’явиться «У борг»</div></div><div class="sw on"></div></div>
    <div><span class="lbl">Ліміт боргу</span><div class="field num">8 000<span class="end">₴</span></div><div class="hint">Більше — продаж у борг зупиниться, дозволити зможе лише власник</div></div>
    <div><span class="lbl">Відстрочка оплати</span><div class="seg"><div>7 днів</div><div class="on">14 днів</div><div>30 днів</div><div>Інша</div></div></div>
    <div><span class="lbl">Ціни для нього</span><div class="seg"><div class="on">Оптові</div><div>Роздрібні</div></div><div class="hint">Оптову ціну задають у картці товару, поруч з роздрібною</div></div>
    <div style="display:flex;align-items:center;gap:12px"><div style="flex:1"><div class="b" style="font-size:14px">Нагадати мені в день оплати</div><div class="hint" style="margin-top:2px">Сповіщення о 10:00, якщо борг не повернули</div></div><div class="sw on"></div></div>
    <div style="display:flex;justify-content:flex-end"><div class="btn acc">Зберегти</div></div>`
  return phone ? `<div class="pbody" style="gap:24px">${body}</div>${tabbar('more')}` : `${side('customers', { debts: true })}<main class="main"><div style="padding:12px 24px;display:flex;flex-direction:column;gap:24px">${body}</div></main>`
}

/* ---------- екрани ---------- */
const SCREENS = {
  'now-pc': () => customersPC('now'),
  'now-phone': () => `<div class="pbody">
    <div class="field plh">${I('search', 15)}Ім’я, телефон або назва</div>
    <div style="display:flex;gap:12px" class="phb"><div class="btn">${I('file-spreadsheet')}Excel ${I('chevron-down', 14)}</div><div class="btn acc">${I('plus')}Додати</div></div>
    <div class="pills" style="padding:0"><div class="pill on">Усі <span class="c">24</span></div><div class="pill">З бонусами <span class="c">15</span></div><div class="pill">Зі знижкою <span class="c">3</span></div></div>
    <div class="prows">${BUYERS.map((b) => `<div class="prow"><div class="ini">${ini(b.n)}</div><div class="m"><div class="t">${b.n}</div><div class="s">${b.p} · ${b.cnt} покупок</div></div><div class="a num">${M(b.sum)}<small class="muted">${b.last}</small></div></div>`).join('')}</div>
  </div>${tabbar('more')}`,
  'now-pay-pc': () => `${side('sale')}${saleCentre()}<aside class="panel">
    <div class="ph"><h2>Оплата</h2></div>
    <div class="field" style="border-radius:12px;background:transparent;border:1px solid var(--line);justify-content:space-between"><span class="num sm">6 позицій · 102 од. <span class="muted">· разом ${M(GOODS.reduce((a, g) => a + g.q * g.r, 0))}</span></span><span class="sm b" style="text-decoration:underline;text-underline-offset:4px">Змінити</span></div>
    <div><span class="lbl">Покупець</span><div class="field">${I('user', 15)}<span class="b">Мінімаркет «Колосок»</span><span class="end">${I('x', 15)}</span></div></div>
    <div><span class="lbl">Спосіб оплати</span><div class="seg"><div class="on">Готівка</div><div>Картка</div><div>Змішана</div></div></div>
    <div><span class="lbl">Отримано від покупця</span><div class="field plh num">0,00<span class="end">₴</span></div></div>
    <div class="big" style="margin-top:auto"><span class="k">До сплати</span><span class="v num">${M(GOODS.reduce((a, g) => a + g.q * g.r, 0))}</span></div>
    <div class="btn acc" style="width:100%">Оплатити</div></aside>`,

  'a-pay-pc': () => `${side('sale')}${saleCentre()}<aside class="panel" style="gap:16px"><div class="ph"><h2>Оплата</h2></div>${payDebt()}
    <div class="big" style="margin-top:auto"><span class="k">У борг</span><span class="v num">${M(TOTAL)}</span></div>
    <div class="btn acc" style="width:100%">${I('printer')}Віддати в борг і друкувати накладну</div></aside>`,
  'a-pay-phone': () => `<div class="pbody" style="gap:14px"><div style="display:flex;align-items:center;gap:8px"><div class="btn icon">${I('arrow-left', 18)}</div><h2 style="font-size:18px">Оплата</h2></div>${payDebt()}</div>
    <div class="stick"><div class="big"><span class="k">У борг</span><span class="v num">${M(TOTAL)}</span></div><div class="btn acc" style="width:100%">Віддати в борг і друкувати</div></div>`,
  'a-cust-pc': () => customersPC('a'),
  'a-cust-phone': () => `<div class="pbody">
    <div class="field plh">${I('search', 15)}Ім’я, телефон або назва</div>
    <div class="pills" style="padding:0"><div class="pill">Усі <span class="c">24</span></div><div class="pill on">Винні нам <span class="c">5</span></div><div class="pill red"><span class="pd"></span>Прострочено <span class="c">1</span></div></div>
    <div class="prows">${BUYERS.filter((b) => b.debt).map((b) => `<div class="prow"><div class="ini">${ini(b.n)}</div><div class="m"><div class="t">${b.n}</div><div class="s ${b.over ? 'red' : ''}">${b.over ? `прострочено ${M(b.over)}` : `до ${b.due}`}</div></div><div class="a num ${b.over ? 'red' : ''}">${M(b.debt)}</div></div>`).join('')}</div>
  </div>${tabbar('more')}<div class="sheet-dim"></div>
  <div class="sheet"><div class="grab"></div>
    <div class="ph"><div><h2>Оплата від «Колосок»</h2><div class="muted sm" style="margin-top:4px">Борг ${M(7450)} · прострочено ${M(1200)}</div></div><div class="btn icon x">${I('x', 18)}</div></div>
    <div><span class="lbl">Сума</span><div class="field num b">7 450,00<span class="end">₴</span></div></div>
    <div><span class="lbl">Чим</span><div class="seg"><div class="on">Готівка</div><div>Картка</div><div>Рахунок</div></div><div class="hint">Готівка й картка — з фіскальним чеком, на рахунок — без чека</div></div>
    <div style="display:flex;justify-content:flex-end"><div class="btn acc">Прийняти ${M(7450)}</div></div>
  </div>`,

  'b-doc-pc': docPC,
  'b-doc-phone': docPhone,
  'b-print-pc': printPC,
  'b-print-phone': () => `<div class="pbody"><div style="display:flex;align-items:center;gap:8px"><div class="crumbs">ВН-12 ${I('chevron-right', 14)} <b>Друк</b></div><span class="chip ok">Проведено</span></div>
    <div style="height:520px;overflow:hidden;background:var(--g100);border-radius:20px;padding:12px">${paper(0.552)}</div></div>
    <div class="stick"><div class="seg"><div class="on">2 примірники</div><div>1</div></div><div style="display:flex;gap:8px;justify-content:flex-end"><div class="btn">${I('send')}Надіслати PDF</div><div class="btn acc">${I('printer')}Друкувати</div></div></div>`,
  'b-cust-pc': () => customersPC('b'),
  'b-cust-phone': () => {
    const b = BUYERS[0]
    return `<div class="pbody" style="gap:14px"><div class="crumbs">Покупці ${I('chevron-right', 14)} <b>Мінімаркет «Колосок»</b></div>
    <div class="box" style="display:flex;flex-direction:column;gap:10px"><div class="big"><span class="k">Борг</span><span class="v num red">${M(b.debt)}</span></div><div class="row"><span class="k">Прострочено</span><span class="red b num">${M(b.over)}</span></div>${meter(b.debt, 0, b.limit)}<div class="row"><span class="k">Ліміт ${M(b.limit)}</span><span class="num">лишилось ${M(b.limit - b.debt)}</span></div></div>
    <div style="display:flex;gap:4px;justify-content:flex-end"><div class="btn">${I('printer')}Акт звірки</div><div class="btn acc">${I('hand-coins')}Прийняти оплату</div></div>
    <div class="h3">Накладні й оплати</div>
    <div class="hist">${[['file-text', 'ВН-12', '18 груд · до 1 січня', M(5866, '+'), ''], ['banknote', 'Оплата готівкою', '10 груд · чек №398', M(2000, '−'), 'green'], ['file-text', 'ВН-9', '2 груд · строк минув 16 груд', M(1200, '+'), 'red'], ['landmark', 'На рахунок', '28 лист · без чека', M(3500, '−'), 'green']]
      .map(([ic, t, s, a, c]) => `<div class="hi"><div class="tile">${I(ic, 17)}</div><div class="m"><div class="t">${t}</div><div class="s ${c === 'red' ? 'red' : ''}">${s}</div></div><div class="a num ${c === 'green' ? 'green' : ''}">${a}</div></div>`).join('')}</div>
    </div>${tabbar('more')}`
  },

  'c-debts-pc': debtsPC,
  'c-debts-phone': debtsPhone,
  'c-limit-pc': () => limitsPage(false),
  'c-limit-phone': () => limitsPage(true),
}

function render() {
  const id = location.hash.slice(1) || 'now-pc'
  document.body.className = id.endsWith('phone') ? 'phone' : 'pc'
  document.body.innerHTML = SCREENS[id]()
  if (window.unify) unify()
}
if (!window.DEFER) render()
