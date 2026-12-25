/* Варіант B — доповнення, як у великих оптовиків: 13 замовлення покупця з резервом, 14 аванс, 15 борги за строками й «Нагадати»,
   16 стоп при прострочці, 17 ТТН Нової пошти, 18 підпис накладної КЕП. Екрани додаються до SCREENS з mock.js / mock2.js. */

// вирізає поле <div class="field">…</div>, у якому є текст
const cutField = (html, text) => { const i = html.indexOf(text); if (i < 0) return html; const a = html.lastIndexOf('<div class="field">', i); const b = html.indexOf('</div>', i) + 6; return html.slice(0, a) + html.slice(b) }
const lock = (t) => `<div class="dis">${I('lock', 13)}${t}</div>`

/* ---------- 13. Замовлення покупця з резервом ---------- */
// «Кафе «Ранок»» замовило телефоном: кава 10, мед 4, губки 20 — за оптовими цінами
const ORD = [{ g: 3, q: 10 }, { g: 5, q: 4 }, { g: 0, q: 20 }]
const ORD_SUM = ORD.reduce((a, r) => a + GOODS[r.g].o * r.q, 0) // 1850 + 840 + 680 = 3370
function orderPC() {
  const tpl = '1fr 64px 72px 84px 36px'
  const res = (i) => ORD.find((r) => r.g === i)?.q ?? 0
  return `${side('stock')}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Назва, артикул або штрихкод<span class="end">${I('scan-barcode', 16)}</span></div><div class="btn">${I('file-spreadsheet')}Excel</div></div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}"><div class="l">Товар</div><div>Тут</div><div>Вільно</div><div>Опт</div><div></div></div>
    ${GOODS.map((g, i) => `<div class="tr trow ${res(i) ? 'sel' : ''}" style="grid-template-columns:${tpl}"><div class="l prod">${thumb(g)}<div style="min-width:0"><div class="tname">${g.n}</div><div class="tsub">${g.s}</div></div></div><div class="sm muted num">${g.st} шт</div><div class="sm num ${res(i) ? 'b mkt' : ''}">${g.st - res(i)} шт</div><div class="sm num">${M(g.o)}</div><div style="color:var(--ink)">${I('plus')}</div></div>`).join('')}</div>
    <div class="note" style="margin:12px">${I('bookmark-check', 15)}<span>«Вільно» = на складі мінус те, що в резерві відкритих замовлень. Резерв не продасться на касі й не піде в іншу накладну.</span></div>
  </main>
  <aside class="panel" style="width:440px;gap:14px">
    <div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px;font-weight:650;white-space:nowrap">Замовлення покупця ЗП-5</h2><span class="chip">Резерв</span><div style="margin-left:auto" class="btn icon">${I('ellipsis', 17)}</div></div>
    ${field('Покупець', '<span class="b">Кафе «Ранок»</span>', { icon: 'users', end: I('chevron-down', 14), hint: `Борг ${M(4820)} · ліміт ${M(8000)} · ціни оптові` })}
    ${field('Відвантажити до', '20 грудня, субота', { icon: 'calendar-days', end: I('chevron-down', 14) })}
    <div class="hist" style="gap:0">${ORD.map((r) => { const g = GOODS[r.g]; return `<div class="hi"><div class="m"><div class="t" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${g.n}</div><div class="s num">${M(g.o)} · разом ${M(g.o * r.q)}</div></div><div style="display:flex;align-items:center;gap:4px"><div class="btn icon" style="font-size:18px">−</div><div class="field num" style="width:64px;justify-content:center;padding:0">${r.q}</div><div class="btn icon">${I('plus')}</div></div></div>` }).join('')}</div>
    <div style="margin-top:auto;display:flex;flex-direction:column;gap:14px">
      ${pills('Стан', ['Нове', 'Зібрано', 'Відвантажено'], 'Нове')}
      <div class="note warn">${I('hand-coins', 15)}<span>Після відвантаження борг стане ${M(4820 + ORD_SUM)} — <b>більше ліміту на ${M(4820 + ORD_SUM - 8000)}</b>. Попросіть оплату заздалегідь.</span></div>
      <div class="big"><span class="k">Разом · ${ORD.reduce((a, r) => a + r.q, 0)} од.</span><span class="v num">${M(ORD_SUM)}</span></div>
      <div class="btn acc" style="width:100%">${I('file-text')}Зробити накладну</div>
    </div>
  </aside>`
}
function orderPhone() {
  return `<div class="pbody" style="gap:12px">
    <div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px">Замовлення ЗП-5</h2><span class="chip">Резерв</span><div style="margin-left:auto" class="btn icon">${I('ellipsis', 18)}</div></div>
    ${field('Покупець', '<span class="b">Кафе «Ранок»</span>', { icon: 'users', end: I('chevron-down', 14), hint: `Борг ${M(4820)} · ліміт ${M(8000)}` })}
    ${field('Відвантажити до', '20 грудня', { icon: 'calendar-days', end: I('chevron-down', 14) })}
    <div class="prows">${ORD.map((r) => { const g = GOODS[r.g]; return `<div class="prow"><div class="m"><div class="t" style="font-size:15px">${g.n}</div><div class="s num">вільно ${g.st - r.q} шт · ${M(g.o)}</div></div><div style="display:flex;align-items:center;gap:2px"><div class="btn icon" style="width:32px">−</div><div class="field num" style="width:48px;justify-content:center;padding:0">${r.q}</div><div class="btn icon" style="width:32px">${I('plus', 15)}</div></div></div>` }).join('')}</div>
  </div>
  <div class="stick">${pills('', ['Нове', 'Зібрано', 'Відвантажено'], 'Нове')}<div class="big"><span class="k">Разом · 34 од.</span><span class="v num">${M(ORD_SUM)}</span></div><div class="btn acc" style="width:100%">${I('file-text')}Зробити накладну</div></div>`
}

/* ---------- 14. Аванс: переплата й зарахування ---------- */
// «Колосок» переказав 10 000 на рахунок при боргу 7 450 → аванс 2 550; наступна накладна ВН-14 на 5 866 → до сплати 3 316
const PAY_IN = 10000, ADV = PAY_IN - 7450, NEXT_DUE = TOTAL - ADV
const advBody = `${field('Сума', '<span class="b">10 000,00</span>', { end: '₴', hint: `Закриє весь борг ${M(7450)}` })}
  ${pills('Чим', ['Готівка', 'Картка', 'Рахунок'], 'Рахунок')}
  ${field('Коли прийшли гроші', '18 грудня 2026', { icon: 'calendar-days', end: I('chevron-down', 14) })}
  <div class="note mkbox">${I('wallet', 15)}<span><b>Переплата ${M(ADV)} — це аванс.</b> Зарахуємо в наступну накладну «Колоска» сам. Можна й повернути гроші — у «⋯» біля аванса.</span></div>`
const advPayPC = () => overlayPC(custPanelPC(true), dlg(448, 'Оплата від «Колосок»', advBody, `<div class="btn acc">Прийняти ${M(PAY_IN)}</div>`, `Борг ${M(7450)} · прострочено ${M(1200)}`))
const advPayPhone = () => `${custListPhone(true)}${sheet('Оплата від «Колосок»', advBody, `<div class="btn acc">Прийняти ${M(PAY_IN)}</div>`, `Борг ${M(7450)}`)}`
function advDocPC() {
  return docPC()
    .replace('Видаткова накладна ВН-12', 'Видаткова накладна ВН-14')
    .replace(`Борг ${M(1584)} · ліміт ${M(8000)} · ціни оптові`, `<span class="mkt">Аванс ${M(ADV)}</span> · ліміт ${M(8000)} · ціни оптові`)
    .replace('<div class="big"><span class="k">Разом · 102 од.</span>', `<div class="row mkbox" style="padding:8px 10px;border-radius:12px"><span class="k">Разом ${M(TOTAL)} · аванс зараховано</span><span class="num mkt b">−${M(ADV)}</span></div><div class="big"><span class="k">До сплати</span>`)
    .replace(M(TOTAL) + '</span></div>', M(NEXT_DUE) + '</span></div>')
    .replace(meter(1584, TOTAL, 8000), '')
    .replace(/<div class="row"><span class="k">Борг стане<\/span>.*?<\/div>/, '')
}
function advDocPhone() {
  return phoneDoc(true)
    .replace('Видаткова ВН-12', 'Видаткова ВН-14')
    .replace(`Борг ${M(1584)} · ліміт ${M(8000)} · ціни оптові`, `<span class="mkt">Аванс ${M(ADV)}</span> · ліміт ${M(8000)}`)
    .replace(`<div class="big"><span class="k">Разом · 102 од.</span><span class="v num">${M(TOTAL)}</span></div>`, `<div class="row mkbox" style="padding:8px 10px;border-radius:12px"><span class="k">Разом ${M(TOTAL)} · аванс</span><span class="num mkt b">−${M(ADV)}</span></div><div class="big"><span class="k">До сплати</span><span class="v num">${M(NEXT_DUE)}</span></div>`)
}

/* ---------- 15. Борги за строками й «Нагадати» ---------- */
// хто винен (дані ті самі, що в «Покупцях»); прострочено лише «Колосок»: ВН-9, строк минув 16 груд (2 дні)
const AGING = [
  { n: 'Мінімаркет «Колосок»', p: '067 312 45 80', all: 7450, ok: 6250, d7: 1200, d30: 0, d99: 0 },
  { n: 'Кафе «Ранок»', p: '093 551 20 14', all: 4820, ok: 4820, d7: 0, d30: 0, d99: 0, soon: 'до 24 груд' },
  { n: 'ФОП Петренко С.', p: '050 774 31 09', all: 3600, ok: 3600, d7: 0, d30: 0, d99: 0 },
  { n: 'Магазин «Сусід»', p: '068 402 77 51', all: 1980, ok: 1980, d7: 0, d30: 0, d99: 0 },
  { n: 'Їдальня «Смачно»', p: '097 118 62 30', all: 800, ok: 800, d7: 0, d30: 0, d99: 0, soon: 'до 22 груд' },
]
const ALL_DEBT = AGING.reduce((a, b) => a + b.all, 0) // 18 650
const cell = (v, red) => `<div class="sm num ${v && red ? 'red b' : v ? '' : 'muted'}">${v ? M(v) : '—'}</div>`
const tiles = () => `<div class="tiles" style="padding:0 12px;grid-template-columns:repeat(4,1fr)">${[['hand-coins', 'Нам винні', M(ALL_DEBT), ''], ['clock', 'Прострочено', M(1200), 'red'], ['calendar-days', 'Мають віддати за 7 днів', M(5620), ''], ['wallet', 'Аванси покупців', M(0), '']].map(([ic, k, v, c]) => `<div class="ti"><div class="k">${I(ic, 15)}${k}</div><div class="v num ${c}">${v}</div></div>`).join('')}</div>`
function agingPC() {
  const tpl = '1.5fr 1fr 1.1fr 1fr 1fr 1fr 130px'
  return `${side('reports')}<main class="main">
    <div class="bar"><div class="crumbs">Звіти ${I('chevron-right', 14)} <b>Борги покупців</b></div><div style="margin-left:auto;display:flex;gap:12px"><div class="btn">${I('file-spreadsheet')}Excel</div></div></div>
    ${tiles()}
    <div class="tbl" style="margin-top:12px"><div class="tr th" style="grid-template-columns:${tpl}"><div class="l">Покупець</div><div>Усього</div><div>Строк не настав</div><div>Прострочено 1–7 дн</div><div>8–30 дн</div><div>Понад 30 дн</div><div></div></div>
    ${AGING.map((b) => `<div class="tr trow" style="grid-template-columns:${tpl}"><div class="l"><div class="tname">${b.n}</div><div class="tsub">${b.p}</div></div><div class="sm b num">${M(b.all)}</div>${cell(b.ok)}${cell(b.d7, 1)}${cell(b.d30, 1)}${cell(b.d99, 1)}<div>${b.d7 + b.d30 + b.d99 ? `<div class="btn mk" style="height:40px">${I('message-circle')}Нагадати</div>` : ''}</div></div>`).join('')}
    <div class="tr trow" style="grid-template-columns:${tpl}"><div class="l b">Разом</div><div class="sm b num">${M(ALL_DEBT)}</div>${cell(17450)}${cell(1200, 1)}${cell(0)}${cell(0)}<div></div></div></div>
  </main>`
}
function agingPhone() {
  const msg = `Добрий день! Нагадуємо: за накладною ВН-9 від 2 грудня строк оплати минув 16 грудня, сума ${M(1200)}. Загальний борг — ${M(7450)}. Акт звірки — у вкладенні. Дякуємо! «Затишок Опт»`
  return `<div class="pbody"><div class="crumbs">Звіти ${I('chevron-right', 14)} <b>Борги покупців</b></div>
    <div class="prows">${AGING.slice(0, 4).map((b) => `<div class="prow"><div class="ini">${ini(b.n)}</div><div class="m"><div class="t">${b.n}</div><div class="s">${b.d7 ? '<span class="red">прострочено 1 200 · 2 дні</span>' : b.soon ?? 'строк не настав'}</div></div><div class="a num">${M(b.all)}</div></div>`).join('')}</div></div>
    ${sheet('Нагадати «Колосок»', `<div class="box" style="font-size:14px;line-height:1.5">${msg}</div>
      <div style="display:flex;align-items:center;gap:10px" class="sm"><div class="tile">${I('file-text', 16)}</div>Акт звірки за грудень.pdf</div>
      <div class="seg" style="gap:8px">${['Viber', 'Telegram', 'Пошта', 'Копіювати'].map((x, i) => `<div class="${i === 0 ? 'on' : ''}">${x}</div>`).join('')}</div>`, '', 'Текст можна змінити перед відправкою')}`
}

/* ---------- 16. Стоп у борг при прострочці ---------- */
function stopDocPC() {
  return cutField(docPC(), 'Оплатити до 1 січня 2027')
    .replace('<div><span class="lbl">Оплата</span><div class="seg"><div>Оплачено</div><div>Частково</div><div class="on">У борг</div></div></div>',
      `<div><span class="lbl">Оплата</span><div class="seg"><div class="on">Оплачено</div><div>Частково</div><div class="off">${I('lock', 14)}У борг</div></div></div>
       <div class="note bad">${I('ban', 15)}<span><b>У борг не можна:</b> прострочено ${M(1200)} за ВН-9 з 16 грудня. Візьміть оплату або попросіть власника.</span></div>`)
    .replace(meter(1584, TOTAL, 8000), '')
    .replace(/<div class="row"><span class="k">Борг стане<\/span>.*?<\/div>/, '')
    .replace('Провести й друкувати', 'Прийняти оплату й провести')
}
function stopDocPhone() {
  return cutField(phoneDoc(true), 'Оплатити до 1 січня')
    .replace(pills('', ['Оплачено', 'Частково', 'У борг'], 'У борг'), `<div class="seg"><div class="on">Оплачено</div><div>Частково</div><div class="off">${I('lock', 14)}У борг</div></div><div class="note bad">${I('ban', 15)}<span><b>У борг не можна:</b> прострочено ${M(1200)} з 16 груд</span></div>`)
    .replace('Провести й друкувати', 'Прийняти оплату й провести')
}

/* ---------- 17. ТТН Нової пошти ---------- */
const npBody = (phone) => `${field('Отримувач', '<span class="b">Мельник Ігор</span>&nbsp;· +38 067 312 45 80', { icon: 'users', hint: 'З картки покупця' })}
  ${field('Місто', 'Біла Церква', { icon: 'map-pin', end: I('chevron-down', 14) })}
  ${field('Відділення', '№ 7, вул. Ярослава Мудрого, 40', { end: I('chevron-down', 14) })}
  <div style="display:flex;gap:12px;${phone ? 'flex-direction:column;gap:20px' : ''}"><div style="flex:1">${field('Місць', '2')}</div><div style="flex:1">${field('Вага', '18', { end: 'кг' })}</div></div>
  ${pills('Доставку оплачує', ['Отримувач', 'Ми'], 'Отримувач')}
  ${swRow('Накладений платіж', 'Покупець заплатить на пошті — гроші прийдуть на рахунок і закриють борг', false)}`
const npPC = () => overlayPC(printPC(), dlg(480, 'ТТН Нової пошти', npBody(), `<div class="btn acc">${I('truck')}Створити ТТН</div>`, 'Накладна ВН-12 · Мінімаркет «Колосок»'))
const npPhone = () => `<div class="pbody"></div>${sheet('ТТН Нової пошти', npBody(1), `<div class="btn acc">${I('truck')}Створити ТТН</div>`, 'ВН-12 · «Колосок»')}`

/* ---------- 18. Підпис накладної КЕП ---------- */
const signBody = `<div class="facts">
    <div>${I('shield-check', 16)}<span>Підпишемо ключем <b>ФОП Коваленко О. І.</b> (ключ уже в EBox)</span></div>
    <div>${I('link', 16)}<span>Покупець отримає посилання: відкриє накладну й підпише своїм КЕП або Дія.Підписом — без реєстрації</span></div>
  </div>
  ${field('Кому', 'kolosok@example.com', { icon: 'mail', hint: 'Пошта з картки покупця. Можна й у Viber — посиланням' })}
  ${swRow('Надіслати й акт звірки', 'Підпишуть обидва документи разом', false)}
  <div class="steps-line"><span class="chip ok">${I('pen-line', 12)}ми</span><span class="muted">→</span><span class="chip">${I('clock', 12)}покупець</span><span class="muted">→</span><span class="chip">підписано обома</span></div>`
const signPC = () => overlayPC(printPC(), dlg(480, 'Підписати КЕП і надіслати', signBody, `<div class="btn acc">${I('pen-line')}Підписати й надіслати</div>`, 'Видаткова накладна ВН-12 · без паперу'))
const signPhone = () => `<div class="pbody"></div>${sheet('Підписати КЕП', signBody, `<div class="btn acc">${I('pen-line')}Підписати й надіслати</div>`, 'ВН-12 · «Колосок»')}`


/* ================= Обмін у EBox (етап 2): 19 зв’язок, 20 замовлення напряму, 21 накладна приходить сама ================= */
// ми — «Затишок Опт» (ФОП Коваленко О. І.), постачальник — ТОВ «Оптторг» (ЄДРПОУ 41234567), теж в EBox
const inEbox = '<span class="chip ok">' + I('link', 12) + ' в EBox</span>'
const shareList = (phone) => '<div class="cols2' + (phone ? ' one' : '') + '"><div class="box"><div class="b sm" style="margin-bottom:6px">Побачить</div><div class="sm muted" style="line-height:1.6">Вашу назву й код · ваші замовлення йому · його накладні, оплати, повернення · акт звірки з ним</div></div><div class="box"><div class="b sm" style="margin-bottom:6px">Не побачить</div><div class="sm muted" style="line-height:1.6">Ваші залишки й продажі · інших постачальників і покупців · ціни продажу</div></div></div>'
const found = '<div class="hi" style="border:1px solid var(--line);border-radius:20px;padding:10px 12px"><div class="ini">ОТ</div><div class="m"><div class="t">ТОВ «Оптторг»</div><div class="s">ЄДРПОУ 41234567 · Київ · ключ КЕП перевірено</div></div>' + inEbox + '</div>'
const askBody = (phone) => field('ЄДРПОУ або РНОКПП постачальника', '41234567', { hint: 'Узяли з картки постачальника' }) + found
  + field('Зв’язати з карткою', '<span class="b">ТОВ «Оптторг»</span>&nbsp;· борг ' + M(3120), { icon: 'truck', end: I('chevron-down', 14), hint: 'Історія з ним лишиться, нові документи підуть через EBox' })
  + shareList(phone)
const askPC = () => overlayPC(side('suppliers') + '<main class="main"></main>', dlg(560, 'Підключити постачальника в EBox', askBody(), '<div class="btn acc">' + I('send') + 'Надіслати запит</div>', 'Він отримає запит і вирішить, на яких умовах працювати'))
const askPhone = () => '<div class="pbody"></div>' + sheet('Підключити в EBox', askBody(1), '<div class="btn acc">' + I('send') + 'Надіслати запит</div>')
// сторона постачальника: запит прийшов
const acceptBody = (phone) => '<div class="hi" style="border:1px solid var(--line);border-radius:20px;padding:10px 12px"><div class="ini">ЗО</div><div class="m"><div class="t">Затишок Опт</div><div class="s">ФОП Коваленко О. І. · РНОКПП 3012345678 · ключ КЕП перевірено</div></div></div>'
  + field('Це ваш покупець', '<span class="b">Затишок Опт</span>&nbsp;· знайшли за кодом', { icon: 'users', end: I('chevron-down', 14), hint: 'Або «Новий покупець»' })
  + pills('Ціни для нього', ['Оптові', 'Знижка %', 'Звичайні'], 'Оптові')
  + '<div style="display:flex;flex-direction:column;gap:20px">' + swRow('Можна брати в борг', 'Ліміт ' + M(20000) + ' · відстрочка 14 днів — як у картці') + '</div>'
  + pills('Наявність у каталозі', ['Є / мало / немає', 'Кількість', 'Не показувати'], 'Є / мало / немає', 'Каталог і ціни він побачить за обраними вище умовами')
const acceptPC = () => overlayPC(side('customers') + '<main class="main"></main>', dlg(560, 'Запит від «Затишок Опт»', acceptBody(), '<div class="btn">Відхилити</div><div class="btn acc">' + I('circle-check') + 'Прийняти</div>', 'Хоче купувати у вас через EBox · 18 груд, 10:12'))
const acceptPhone = () => '<div class="pbody"></div>' + sheet('Запит від «Затишок Опт»', acceptBody(1), '<div class="btn">Відхилити</div><div class="btn acc">Прийняти</div>')

// 20. Замовлення напряму: зліва — каталог «Оптторгу» з його цінами для нас і наявністю
const CAT = [
  { n: 'Губки кухонні, 5 шт', s: 'Арт. GK-5', g: 0, have: '167 шт', av: 'є', p: 27.2, q: 100 },
  { n: 'Засіб для миття посуду 500 мл', s: 'Арт. ZP-500', g: 1, have: '83 шт', av: 'мало', p: 51.2, q: 48 },
  { n: 'Мед липовий 500 г', s: 'Арт. MD-500', g: 5, have: '13 шт', av: 'мало', p: 168, q: 4 },
  { n: 'Серветки паперові, 100 шт', s: 'Арт. SP-100', g: 2, have: '—', av: 'є', p: 18, q: 30, isNew: 1 },
  { n: 'Кава мелена «Львівська» 250 г', s: 'Арт. KM-250', g: 3, have: '49 шт', av: 'немає', p: 148, q: 0 },
]
const ORDERED = CAT.filter((c) => c.q)
const ORDER_SUM = ORDERED.reduce((a, c) => a + c.p * c.q, 0) // 2720 + 2457,6 + 672 + 540 = 6389,60
const avChip = (a) => '<span class="chip ' + (a === 'є' ? 'ok' : a === 'мало' ? 'warnc' : 'bad') + '">' + a + '</span>'
const timeline = (at) => '<div class="tl">' + ['Надіслано', 'Прийняв', 'Відвантажив', 'Прихід'].map((t, i) => '<div class="' + (i < at ? 'done' : i === at ? 'now' : '') + '"><i></i>' + t + '</div>').join('') + '</div>'
function supOrderPC() {
  const tpl = '1fr 70px 76px 86px 36px'
  return side('stock') + '<main class="main">'
    + '<div class="bar"><div class="field plh" style="flex:1">' + I('search', 15) + 'Каталог «Оптторг»: назва або штрихкод</div>' + inEbox + '</div>'
    + '<div class="tbl"><div class="tr th" style="grid-template-columns:' + tpl + '"><div class="l">Товар постачальника</div><div>У вас</div><div>У нього</div><div>Ціна для вас</div><div></div></div>'
    + CAT.map((c) => '<div class="tr trow ' + (c.q ? 'sel' : '') + '" style="grid-template-columns:' + tpl + '"><div class="l prod">' + thumb(GOODS[c.g]) + '<div style="min-width:0"><div class="tname">' + c.n + '</div><div class="tsub">' + c.s + '</div></div></div><div class="sm num ' + (c.isNew ? 'mkt' : 'muted') + '">' + (c.isNew ? 'немає' : c.have) + '</div><div>' + avChip(c.av) + '</div><div class="sm b num">' + M(c.p) + '</div><div style="color:var(--ink)">' + (c.av === 'немає' ? '' : I('plus')) + '</div></div>').join('') + '</div>'
    + '<div class="note" style="margin:12px">' + I('link', 15) + '<span>Каталог і ціни — прямо з EBox постачальника, завжди свіжі. Точних залишків він не показує, лише «є / мало / немає».</span></div>'
    + '</main><aside class="panel" style="width:440px;gap:14px">'
    + '<div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px;font-weight:650;white-space:nowrap">Замовлення ЗМ-8</h2><span class="chip">Чернетка</span><div style="margin-left:auto" class="btn icon">' + I('ellipsis', 17) + '</div></div>'
    + field('Постачальник', '<span class="b">ТОВ «Оптторг»</span>', { icon: 'truck', end: inEbox, hint: 'Ми винні ' + M(3120) + ' · відстрочка 14 днів' })
    + '<div class="hist" style="gap:0">' + ORDERED.map((c) => '<div class="hi"><div class="m"><div class="t" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + c.n + '</div><div class="s num">' + M(c.p) + ' · разом ' + M(c.p * c.q) + (c.isNew ? ' · <span class="mkt">новий для вас</span>' : '') + '</div></div><div style="display:flex;align-items:center;gap:4px"><div class="btn icon" style="font-size:18px">−</div><div class="field num" style="width:64px;justify-content:center;padding:0">' + c.q + '</div><div class="btn icon">' + I('plus') + '</div></div></div>').join('') + '</div>'
    + '<div style="margin-top:auto;display:flex;flex-direction:column;gap:14px">' + timeline(-1)
    + '<div class="big"><span class="k">Разом · 182 од.</span><span class="v num">' + M(ORDER_SUM) + '</span></div>'
    + '<div class="btn acc" style="width:100%">' + I('send') + 'Надіслати постачальнику</div></div></aside>'
}
function supOrderPhone() {
  const lines = ORDERED.map((c) => { const ch = c.g === 5; return '<div class="prow"><div class="m"><div class="t" style="font-size:15px">' + c.n + '</div><div class="s num">' + M(c.p) + (ch ? ' · <span class="amber">є лише 3</span>' : '') + '</div></div><div class="a num">' + (ch ? '<s class="muted">4</s> <b class="amber">3</b>' : c.q) + '<small class="muted">шт</small></div></div>' }).join('')
  return '<div class="pbody" style="gap:12px"><div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px">Замовлення ЗМ-8</h2>' + inEbox + '</div>'
    + '<div class="sm muted">ТОВ «Оптторг» · надіслано 18 груд, 10:20</div>' + timeline(1)
    + '<div class="note warn">' + I('message-circle', 15) + '<span><b>Прийняв із змінами:</b> меду є лише 3 шт. Відвантажить завтра до 12:00.</span></div>'
    + '<div class="prows">' + lines + '</div></div>'
    + '<div class="stick" style="flex-direction:row;gap:12px"><div class="btn" style="flex:1">' + I('message-circle') + 'Написати</div><div class="btn acc" style="flex:1">Погодитись</div></div>'
}

// 21. Накладна постачальника приходить сама — чернетка приходу
const RCV = [
  { n: 'Губки кухонні, 5 шт', g: 0, ord: 100, got: 100, p: 27.2 },
  { n: 'Засіб для миття посуду 500 мл', g: 1, ord: 48, got: 48, p: 51.2, note: 'у нього «Засіб «Чиста хвиля» 500 мл» — зіставили за штрихкодом' },
  { n: 'Мед липовий 500 г', g: 5, ord: 4, got: 3, p: 168 },
  { n: 'Серветки паперові, 100 шт', g: 2, ord: 30, got: 30, p: 18, isNew: 1 },
]
const RCV_SUM = RCV.reduce((a, r) => a + r.p * r.got, 0) // 6221,60
const rcvLine = (r, phone) => '<div class="' + (phone ? 'prow' : 'hi') + '" style="flex-wrap:wrap;row-gap:6px"><div class="m"><div class="t" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis' + (phone ? ';font-size:15px' : '') + '">' + r.n + '</div><div class="s num">' + (r.got !== r.ord ? '<span class="amber">замовили ' + r.ord + ' · прийшло ' + r.got + '</span>' : M(r.p) + ' · разом ' + M(r.p * r.got)) + '</div>' + (r.note && !phone ? '<div class="s mkt">' + r.note + '</div>' : '') + '</div>'
  + (r.isNew ? '<div class="btn mk" style="height:40px">' + I('plus') + 'Створити товар</div>' : '<div class="field num" style="width:64px;justify-content:center;padding:0">' + r.got + '</div>') + '</div>'
function rcvPC() {
  return side('stock') + '<main class="main"><div class="bar"><div class="field plh" style="flex:1">' + I('search', 15) + 'Назва, артикул або штрихкод<span class="end">' + I('scan-barcode', 16) + '</span></div></div>'
    + '<div style="padding:0 12px"><div class="note">' + I('bell', 16) + '<span><b>«Оптторг» відвантажив за замовленням ЗМ-8</b> — накладна ВН-27 на ' + M(RCV_SUM) + '. Товари, кількість і ціни вже в приході — перевірте, що привезли, і проведіть.</span></div></div></main>'
    + '<aside class="panel" style="width:460px;gap:14px">'
    + '<div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px;font-weight:650;white-space:nowrap">Прихід ПН-33</h2><span class="chip">Чернетка</span>' + inEbox + '<div style="margin-left:auto" class="btn icon">' + I('ellipsis', 17) + '</div></div>'
    + field('Постачальник · накладна', '<span class="b">ТОВ «Оптторг»</span>&nbsp;· ВН-27 від 19 груд', { icon: 'truck', hint: 'За замовленням ЗМ-8 · прийшло в EBox' })
    + '<div class="hist" style="gap:4px">' + RCV.map((r) => rcvLine(r)).join('') + '</div>'
    + '<div style="margin-top:auto;display:flex;flex-direction:column;gap:12px">'
    + '<div class="note">' + I('message-circle', 15) + '<span>Привезли не стільки? Змініть кількість — «Оптторг» побачить розбіжність і виправить накладну.</span></div>'
    + '<div class="row"><span class="k">Оплата — як у його накладній</span><span class="b">у борг до 2 січня</span></div>'
    + '<div class="big"><span class="k">Разом · 181 од.</span><span class="v num">' + M(RCV_SUM) + '</span></div>'
    + '<div class="btn acc" style="width:100%">Провести ' + I('arrow-right') + '</div></div></aside>'
}
function rcvPhone() {
  return '<div class="pbody" style="gap:12px"><div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px">Прихід ПН-33</h2>' + inEbox + '</div>'
    + '<div class="sm muted">ТОВ «Оптторг» · ВН-27 · за замовленням ЗМ-8</div>'
    + '<div class="prows">' + RCV.map((r) => rcvLine(r, 1)).join('') + '</div></div>'
    + '<div class="stick"><div class="row"><span class="k">У борг до 2 січня</span><span class="b num">' + M(RCV_SUM) + '</span></div><div class="btn acc" style="width:100%">Провести ' + I('arrow-right') + '</div></div>'
}

Object.assign(SCREENS, {
  'd19-ask-pc': askPC, 'd19-ask-phone': askPhone, 'd19-accept-pc': acceptPC, 'd19-accept-phone': acceptPhone,
  'd20-after-pc': supOrderPC, 'd20-after-phone': supOrderPhone, 'd21-after-pc': rcvPC, 'd21-after-phone': rcvPhone,
  'd13-after-pc': orderPC, 'd13-after-phone': orderPhone,
  'd14-pay-pc': advPayPC, 'd14-pay-phone': advPayPhone, 'd14-doc-pc': advDocPC, 'd14-doc-phone': advDocPhone,
  'd15-after-pc': agingPC, 'd15-after-phone': agingPhone,
  'd16-after-pc': stopDocPC, 'd16-after-phone': stopDocPhone, 'd16-form-pc': () => custFormPC(true, false, true), 'd16-form-phone': () => custFormPhone(true, false, true),
  'd17-after-pc': npPC, 'd17-after-phone': npPhone,
  'd18-after-pc': signPC, 'd18-after-phone': signPhone,
})
render()
