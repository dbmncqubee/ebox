/* Варіант B детально: «було → стане» для кожного екрана, який змінюється. Екрани додаються до SCREENS з mock.js. */

/* ---------- спільне ---------- */
const dim = '<div class="sheet-dim" style="position:fixed"></div>'
/* під назвою вікна підзаголовка немає — як у програмі (sub ігнорується) */
const dlg = (w, title, body, foot = '', sub = '') => `<div class="dlg" style="width:${w}px">
  <div class="ph"><div><h2>${title}</h2></div><div class="btn icon x">${I('x', 18)}</div></div>
  <div class="dbody">${body}</div>${foot ? `<div class="dfoot">${foot}</div>` : ''}</div>`
const overlayPC = (page, dialog) => `${page}${dim}<div class="dwrap">${dialog}</div>`
const sheet = (title, body, foot = '', sub = '') => `<div class="sheet-dim"></div><div class="sheet">
  <div class="grab"></div><div class="ph"><div><h2>${title}</h2></div><div class="btn icon x">${I('x', 18)}</div></div>
  ${body}${foot ? `<div style="display:flex;justify-content:flex-end;gap:12px">${foot}</div>` : ''}</div>`
const field = (label, value, { opt = false, hint = '', end = '', plh = false, icon = '' } = {}) => `<div><span class="lbl">${label}${opt ? ' <span class="muted" style="font-weight:400">· необов’язково</span>' : ''}</span><div class="field ${plh ? 'plh' : ''}">${icon ? I(icon, 15) : ''}${value}${end ? `<span class="end">${end}</span>` : ''}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`
const pills = (label, list, on, hint = '') => `<div>${label ? `<span class="lbl">${label}</span>` : ''}<div class="seg">${list.map((x) => `<div class="${x === on ? 'on' : ''}">${x}</div>`).join('')}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`
const swRow = (t, h, on = true) => `<div style="display:flex;align-items:center;gap:12px"><div style="flex:1"><div style="font-size:14px;font-weight:500">${t}</div>${h ? `<div class="hint" style="margin-top:2px">${h}</div>` : ''}</div><div class="sw ${on ? 'on' : ''}"></div></div>`
const newMark = '<span class="newmark">нове</span>'
const placeholder = (text) => `<div class="none">${I('circle-check', 22)}<div>${text}</div></div>`

/* ---------- 1. Облік: список і «Створити документ» ---------- */
const DOCS = [
  { ic: 'package', t: 'Прихід', n: 'ПН-31', who: 'ТОВ «Оптторг»', cnt: 12, sum: 5400, d: '18 груд', tm: '09:12' },
  { ic: 'file-text', t: 'Видаткова накладна', n: 'ВН-12', who: 'Мінімаркет «Колосок»', cnt: 6, sum: 5866, d: '18 груд', tm: '11:40', pay: 'у борг до 1 січ', vn: 1 },
  { ic: 'file-text', t: 'Видаткова накладна', n: 'ВН-11', who: 'Кафе «Ранок»', cnt: 4, sum: 2310, d: '17 груд', tm: '15:05', pay: 'оплачено', vn: 1 },
  { ic: 'trash-2', t: 'Списання', n: 'СП-7', who: 'Пошкоджено', cnt: 2, sum: 118, d: '17 груд', tm: '12:30' },
  { ic: 'package', t: 'Прихід', n: 'ПН-30', who: 'ФОП Гнатюк О.', cnt: 8, sum: 3120, d: '16 груд', tm: '10:02' },
  { ic: 'file-text', t: 'Видаткова накладна', n: 'ВН-9', who: 'Мінімаркет «Колосок»', cnt: 3, sum: 1200, d: '2 груд', tm: '16:44', pay: 'прострочено', vn: 1 },
  { ic: 'clipboard-list', t: 'Інвентаризація', n: 'ІН-3', who: 'Повна', cnt: 25, sum: 0, d: '1 груд', tm: '08:15' },
]
const payChip = (p) => (p === 'оплачено' ? `<span class="chip ok">${p}</span>` : p === 'прострочено' ? `<span class="chip bad">${p}</span>` : `<span class="chip">${p}</span>`)
function menu(after) {
  const g = [
    [['package', 'Прихід'], ['truck', 'Замовлення постачальнику'], ['archive', 'Повернення постачальнику']],
    ...(after ? [[['file-text', 'Видаткова накладна', 1], ['archive', 'Повернення від покупця', 1]]] : []),
    [['send', 'Переміщення'], ['bell', 'Запит товару']],
    [['trash-2', 'Списання'], ['clipboard-list', 'Інвентаризація'], ['tag', 'Переоцінка']],
  ]
  return `<div class="menu">${g.map((grp) => grp.map(([ic, l, n]) => `<div class="mi ${n ? 'hl' : ''}">${I(ic, 16)}<span style="flex:1">${l}</span>${n ? newMark : ''}</div>`).join('')).join('<div class="msep"></div>')}</div>`
}
function docsPC(after) {
  const list = after ? DOCS : DOCS.filter((d) => !d.vn)
  const tpl = '76px 58px 78px 1.3fr 1.4fr 74px 104px'
  const pl = after ? ['Усі', 'Чекають на вас', 'Приходи', 'Видаткові', 'Переміщення', 'Списання'] : ['Усі', 'Чекають на вас', 'Приходи', 'Переміщення', 'Списання', 'Інвентаризації']
  return `${side('stock')}<main class="main" style="position:relative">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}${after ? 'Номер, постачальник, покупець, товар' : 'Номер, постачальник, товар'}</div><div class="btn acc">${I('plus')}Створити документ ${I('chevron-down', 14)}</div></div>
    <div class="pills">${pl.map((p, i) => `<div class="pill ${i === 0 ? 'on' : ''}">${p}${p === 'Видаткові' ? ' <span class="c">3</span>' : ''}</div>`).join('')}</div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}"><div>Дата</div><div>Час</div><div>Номер</div><div class="l">Документ</div><div>${after ? 'Постачальник / покупець' : 'Постачальник / причина'}</div><div>Позицій</div><div>Сума</div></div>
    ${list.map((d) => `<div class="tr trow ${after && d.vn ? 'mark' : ''}" style="grid-template-columns:${tpl}"><div class="sm">${d.d}</div><div class="sm muted">${d.tm}</div><div class="sm num">${d.n}</div><div class="l"><div class="tname">${d.t}</div>${d.pay ? `<div style="margin-top:3px">${payChip(d.pay)}</div>` : ''}</div><div class="sm">${d.who}</div><div class="sm num">${d.cnt}</div><div class="sm b num">${d.sum ? M(d.sum) : '—'}</div></div>`).join('')}</div>
    <div style="position:absolute;right:12px;top:58px">${menu(after)}</div>
  </main>`
}
function docsPhone(after) {
  const list = after ? DOCS : DOCS.filter((d) => !d.vn)
  return `<div class="pbody">
    <div style="display:flex;gap:12px"><div class="field plh" style="flex:1">${I('search', 15)}Номер або товар</div><div class="btn icon acc">${I('plus', 18)}</div></div>
    <div class="pills" style="padding:0"><div class="pill on">Усі</div><div class="pill">Чекають на вас</div>${after ? '<div class="pill">Видаткові <span class="c">3</span></div>' : '<div class="pill">Приходи</div>'}</div>
    <div class="prows">${list.slice(0, 6).map((d) => `<div class="prow ${after && d.vn ? 'mark' : ''}"><div class="ini" style="border-radius:20px">${I(d.ic, 18)}</div><div class="m"><div class="t">${d.t.replace('Видаткова накладна', 'Видаткова')} ${d.n}</div><div class="s">${d.d} · ${d.who}</div></div><div class="a num">${d.sum ? M(d.sum) : '—'}${d.pay ? `<small class="${d.pay === 'прострочено' ? 'red' : d.pay === 'оплачено' ? 'green' : 'muted'}">${d.pay}</small>` : ''}</div></div>`).join('')}</div>
  </div>${tabbar('stock')}`
}

/* ---------- 2. Чернетка: прихід (було) і видаткова (стане) ---------- */
function receiptDraftPC() {
  const tpl = '1fr 64px 90px 84px 36px'
  const line = (g) => `<div class="hi"><div class="m"><div class="t" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${g.n}</div><div class="s num">закупівля · разом ${M(g.q * g.o * 0.8)}</div></div><div style="display:flex;align-items:center;gap:4px"><div class="btn icon" style="font-size:18px">−</div><div class="field num" style="width:56px;justify-content:center;padding:0">${g.q}</div><div class="btn icon">${I('plus')}</div><div class="field num" style="width:84px;padding:0 10px;justify-content:flex-end">${(g.o * 0.8).toFixed(2).replace('.', ',')}</div></div></div>`
  return `${side('stock')}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Назва, артикул або штрихкод<span class="end">${I('scan-barcode', 16)}</span></div><div class="btn">${I('file-spreadsheet')}Excel</div></div>
    <div class="pills"><div class="pill on">Усі</div><div class="pill">Канцелярія</div><div class="pill">Побутова хімія</div><div class="pill">Посуд</div><div class="pill">Чай і кава</div></div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}"><div class="l">Товар</div><div>Тут</div><div>Закупівля</div><div>Ціна</div><div></div></div>
    ${GOODS.map((g) => `<div class="tr trow" style="grid-template-columns:${tpl}"><div class="l prod">${thumb(g)}<div style="min-width:0"><div class="tname">${g.n}</div><div class="tsub">${g.s}</div></div></div><div class="sm muted num">${g.st} шт</div><div class="sm num">${M(g.o * 0.8)}</div><div class="sm b num">${M(g.r)}</div><div style="color:var(--ink)">${I('plus')}</div></div>`).join('')}</div>
  </main>
  <aside class="panel" style="width:440px;gap:12px">
    <div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px;font-weight:650;white-space:nowrap">Прихід ПН-32</h2><span class="chip">Чернетка</span><div style="margin-left:auto;display:flex"><div class="btn icon">${I('ellipsis', 17)}</div></div></div>
    <div style="display:flex;gap:12px"><div style="flex:1.4">${field('Постачальник', '<span class="b">ТОВ «Оптторг»</span>', { icon: 'truck', end: I('chevron-down', 14) })}</div><div style="flex:1">${field('№ накладної', '1847')}</div></div>
    <div class="hist" style="gap:0">${GOODS.slice(0, 5).map(line).join('')}</div>
    <div style="margin-top:auto;display:flex;flex-direction:column;gap:14px">
      ${pills('Оплата', ['Оплачено', 'Частково', 'У борг'], 'Оплачено')}
      <div class="big"><span class="k">Разом · 100 од.</span><span class="v num">${M(4548)}</span></div>
      <div class="btn acc" style="width:100%">Провести ${I('arrow-right')}</div>
    </div>
  </aside>`
}
function phoneDoc(after) {
  const head = after
    ? `<div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px">Видаткова ВН-12</h2><span class="chip">Чернетка</span><div style="margin-left:auto" class="btn icon">${I('ellipsis', 18)}</div></div>
       ${field('Покупець', '<span class="b">Мінімаркет «Колосок»</span>', { icon: 'users', end: I('chevron-down', 14), hint: `Борг ${M(1584)} · ліміт ${M(8000)} · ціни оптові` })}`
    : `<div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px">Прихід ПН-32</h2><span class="chip">Чернетка</span><div style="margin-left:auto" class="btn icon">${I('ellipsis', 18)}</div></div>
       ${field('Постачальник', '<span class="b">ТОВ «Оптторг»</span>', { icon: 'truck', end: I('chevron-down', 14) })}${field('№ накладної', '1847')}`
  const rows = GOODS.slice(0, after ? 4 : 3).map((g) => `<div class="prow"><div class="m"><div class="t" style="font-size:15px">${g.n}</div><div class="s num">${after ? `${M(g.o)} · разом ${M(g.q * g.o)}` : `закупівля ${M(g.o * 0.8)}`}</div></div><div style="display:flex;align-items:center;gap:2px"><div class="btn icon" style="width:32px">−</div><div class="field num" style="width:48px;justify-content:center;padding:0">${g.q}</div><div class="btn icon" style="width:32px">${I('plus', 15)}</div></div></div>`).join('')
  return `<div class="pbody" style="gap:12px">${head}<div class="field plh">${I('search', 15)}Додати товар<span class="end">${I('scan-barcode', 16)}</span></div><div class="prows">${rows}</div></div>
  <div class="stick">${after
    ? `${pills('', ['Оплачено', 'Частково', 'У борг'], 'У борг')}<div class="field">${I('calendar-days', 15)}Оплатити до 1 січня<span class="end sm">через 14 днів</span></div><div class="big"><span class="k">Разом · 102 од.</span><span class="v num">${M(TOTAL)}</span></div><div class="btn acc" style="width:100%">Провести й друкувати ${I('arrow-right')}</div>`
    : `${pills('', ['Оплачено', 'Частково', 'У борг'], 'Оплачено')}<div class="big"><span class="k">Разом · 100 од.</span><span class="v num">${M(4548)}</span></div><div class="btn acc" style="width:100%">Провести ${I('arrow-right')}</div>`}</div>`
}

/* ---------- 3. Підтвердження «Провести» ---------- */
// та сама накладна, але губок 100 замість 40 — борг вийде за ліміт
function docOver() {
  return docPC()
    .replace('>40<', '>100<').replace(M(1360), M(3400)).replace('Разом · 102 од.', 'Разом · 162 од.').replace(M(TOTAL), M(7906))
    .replace(meter(1584, TOTAL, 8000), meter(1584, 7906, 8000)).replace(M(7450) + ' <span', '<span class="red">' + M(9490) + '</span> <span')
}
const confirmReceipt = dlg(448, 'Провести прихід ПН-32?', `<p class="ptext">Товари додадуться до залишку, ціни закупівлі й продажу оновляться. Проведений документ не змінюється.</p>`, '<div class="btn acc">Провести</div>')
const confirmVN = (over) => dlg(480, 'Провести накладну ВН-12?', `
  <div class="facts">
    <div>${I('package', 16)}<span>Спишеться <b>${over ? 162 : 102} од.</b> зі «Склад на Промисловій»</span></div>
    <div>${I('hand-coins', 16)}<span>Борг «Колосок» стане <b class="${over ? 'red' : ''}">${M(over ? 9490 : 7450)}</b> із ${M(8000)} · оплатити до 1 січня</span></div>
    <div>${I('printer', 16)}<span>Надрукуємо 2 примірники — підпишіть обидва</span></div>
  </div>
  ${over ? `<div class="note bad">${I('lock', 15)}<span><b>Ліміт перевищено на ${M(1490)}.</b> Візьміть частину грошима («Частково») або зменшіть накладну. Провести понад ліміт може лише власник.</span></div>` : ''}
  <p class="ptext muted">Проведений документ не змінюється — помилку виправляє «Повернення від покупця».</p>`,
  over ? '<div class="btn">Повернутись</div><div class="btn danger">Провести понад ліміт</div>' : '<div class="btn acc">Провести й друкувати</div>')

/* ---------- 5. Товар: оптова ціна ---------- */
function productBody(after) {
  const price = (l, v, o) => `<div style="flex:1">${field(l, v, { end: '₴', opt: o })}</div>`
  return `<div style="display:flex;gap:12px"><div style="flex:1">${field('Штрихкоди', '4820100000094', { end: I('scan-barcode', 16) })}</div><div style="flex:1">${field('Артикул', 'KM-250')}</div></div>
    ${field('Назва', 'Кава мелена «Львівська» 250 г')}
    <div style="display:flex;gap:12px">${price('Ціна продажу', '219,00')}${after ? `<div class="markbox" style="flex:1">${field('Оптова ціна', '185,00', { end: '₴' })}</div>` : ''}${price('Ціна закупівлі', '148,00')}</div>
    ${after ? '<div class="hint" style="margin-top:-12px">Оптова — для покупців з оптовими цінами (у видатковій накладній). Порожньо — продаємо за ціною продажу.</div>' : ''}
    <div class="sumlist">${[['package', 'Залишок', '49 шт · мін. 10'], ['percent', 'Податки', 'без ПДВ'], ['file-text', 'Фото', '1 фото'], ['tag', 'Характеристики', 'немає']].map(([ic, t, s]) => `<div class="hi"><div class="tile">${I(ic, 17)}</div><div class="m"><div class="t">${t}</div></div><div class="muted sm">${s}</div><span class="muted">${I('chevron-down', 15)}</span></div>`).join('')}</div>`
}
const productPC = (after) => overlayPC(`${side('goods')}<main class="main"></main>`, dlg(768, 'Кава мелена «Львівська» 250 г', productBody(after), '<div class="btn acc">Зберегти</div>'))
const productPhone = (after) => `<div class="pbody"></div>${tabbar('goods')}${sheet('Кава мелена «Львівська» 250 г', `<div style="display:flex;flex-direction:column;gap:20px">${productBody(after).replace(/<div style="display:flex;gap:12px">/g, '<div style="display:flex;flex-direction:column;gap:20px">')}</div>`, '<div class="btn acc">Зберегти</div>')}`

/* ---------- 6. Покупці: список ---------- */
function custListPC(after) {
  if (!after) return customersPC('now')
  const cols = [{ h: 'Покупець', w: '1.5fr', a: 'l', v: nameCell }, { h: 'Телефон', w: '1fr', v: (b) => `<span class="sm">${b.p}</span>` }, { h: 'Борг', w: '1fr', v: debtCell }, { h: 'Оплатити до', w: '1.1fr', v: dueCell },
    { h: 'Бонуси', w: '.6fr', v: (b) => `<span class="sm num">${b.bonus ?? Math.round(b.sum / 200)}</span>` }, { h: 'Сума покупок', w: '1fr', v: (b) => `<span class="sm num">${M(b.sum)}</span>` }, { h: 'Остання покупка', w: '.9fr', v: (b) => `<span class="sm">${b.last}</span>` }]
  return `${side('customers')}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Ім’я, телефон або примітка</div><div class="btn">${I('file-spreadsheet')}Excel ${I('chevron-down', 14)}</div><div class="btn acc">${I('plus')}Додати покупця</div></div>
    <div class="pills"><div class="pill on">Усі <span class="c">24</span></div><div class="pill mk">Винні нам <span class="c">5</span></div><div class="pill red mk"><span class="pd"></span>Прострочено <span class="c">1</span></div><div class="pill">З бонусами <span class="c">15</span></div><div class="pill">Зі знижкою <span class="c">3</span></div><div class="pill">Не купували 60 днів</div></div>
    ${custTable(cols, BUYERS)}
  </main>`
}
function custListPhone(after) {
  return `<div class="pbody">
    <div class="field plh">${I('search', 15)}Ім’я, телефон або примітка</div>
    <div class="phb" style="display:flex;gap:12px"><div class="btn">${I('file-spreadsheet')}Excel ${I('chevron-down', 14)}</div><div class="btn acc">${I('plus')}Додати покупця</div></div>
    <div class="pills" style="padding:0"><div class="pill on">Усі <span class="c">24</span></div>${after ? '<div class="pill">Винні нам <span class="c">5</span></div><div class="pill red"><span class="pd"></span>Прострочено</div>' : '<div class="pill">З бонусами <span class="c">15</span></div><div class="pill">Зі знижкою</div>'}</div>
    <div class="prows">${BUYERS.slice(0, 6).map((b) => `<div class="prow"><div class="ini">${ini(b.n)}</div><div class="m"><div class="t">${b.n}</div><div class="s">${b.p}${after && b.debt ? (b.over ? ' · <span class="red">прострочено</span>' : ` · до ${b.due}`) : ` · остання ${b.last}`}</div></div><div class="a num">${after && b.debt ? `<span class="${b.over ? 'red' : ''}">${M(b.debt)}</span><small class="muted">борг</small>` : `${M(b.sum)}<small class="muted">бонуси ${b.bonus ?? Math.round(b.sum / 200)}</small>`}</div></div>`).join('')}</div>
  </div>${tabbar('more')}`
}

/* ---------- 7. Покупець: панель ---------- */
function custPanel(after, phone = false) {
  const b = BUYERS[0]
  const dl = (rows) => `<div class="dl">${rows.map(([k, v, c]) => `<div class="${c ?? ''}"><span>${k}</span><span>${v}</span></div>`).join('')}</div>`
  const stats = after
    ? `<div class="stats"><div><span class="k">Борг</span><span class="v red">${M(b.debt)}</span></div><div style="text-align:right"><span class="k">Ліміт</span><span class="v2">${M(b.limit)}</span></div></div>
       <div class="mk" style="display:flex;flex-direction:column;gap:8px">${meter(b.debt, 0, b.limit)}<div class="row"><span class="red sm">прострочено ${M(b.over)} · з 16 груд</span><span class="sm muted">лишилось ${M(b.limit - b.debt)}</span></div>
       <div style="display:flex;gap:12px;justify-content:flex-end"><div class="btn">${I('printer')}Акт звірки</div><div class="btn acc">${I('hand-coins')}Прийняти оплату</div></div></div>`
    : `<div class="stats"><div><span class="k">Бонуси</span><span class="v">482,10</span></div><div style="text-align:right"><span class="k">Покупок</span><span class="v2">38</span></div></div>`
  const rows = after
    ? [['Хто', 'ФОП · РНОКПП 2914507733', 'mk'], ['Телефон', b.p], ['Ціни', 'оптові', 'mk'], ['Відстрочка', '14 днів', 'mk'], ['Сума покупок', M(b.sum)], ['Покупець з', '12.03.26']]
    : [['Телефон', b.p], ['Сума покупок', M(b.sum)], ['Середній чек', M(2537.37)], ['Покупець з', '12.03.26'], ['Знижка покупця', 'немає']]
  const list = after
    ? `<div class="h3">Накладні й оплати</div><div class="hist mk">${[['file-text', 'Видаткова ВН-12', '18 груд · до 1 січня', M(5866, '+'), ''], ['file-text', 'Видаткова ВН-10', '9 груд · до 23 груд', M(384, '+'), ''], ['banknote', 'Оплата готівкою', '10 груд · чек №398', M(2000, '−'), 'green'], ['file-text', 'Видаткова ВН-9', '2 груд · строк минув 16 груд', M(1200, '+'), 'red']]
      .map(([ic, t, s, a, c]) => `<div class="hi"><div class="tile">${I(ic, 17)}</div><div class="m"><div class="t">${t}</div><div class="s ${c === 'red' ? 'red' : ''}">${s}</div></div><div class="a num ${c === 'green' ? 'green' : ''}">${a}</div></div>`).join('')}</div>`
    : `<div class="h3">Покупки</div><div class="box" style="padding:4px 12px">${[['Чек №412 · Магазин на Соборній', '18.12.26, 11:40', 7170], ['Чек №371 · Магазин на Соборній', '02.12.26, 16:44', 1480], ['Чек №339 · Магазин на Соборній', '24.11.26, 10:05', 2210]].map(([t, s, a]) => `<div class="hi"><div class="m"><div class="t sm">${t}</div><div class="s">${s}</div></div><div class="a num sm">${M(a)}</div></div>`).join('')}</div>`
  const foot = `<div class="pfoot"><div class="btn icon red">${I('trash-2', 17)}</div><div class="btn acc">${I('pencil')}Змінити</div></div>`
  const body = `${stats}${dl(rows)}${list}`
  if (phone) return `${custListPhone(after)}<div class="sheet-dim"></div><div class="sheet" style="top:90px"><div class="grab"></div><div class="ph"><h2>${b.n}</h2><div class="btn icon x">${I('x', 18)}</div></div>${body}<div style="margin-top:auto">${foot}</div></div>`
  return `<aside class="panel"><div class="ph"><h2>${b.n}</h2><div class="btn icon x">${I('x', 18)}</div></div>${body}<div style="margin-top:auto">${foot}</div></aside>`
}
function custPanelPC(after) {
  const cols = after
    ? [{ h: 'Покупець', w: '1.4fr', a: 'l', v: (b) => `${nameCell(b)}<div class="tsub">${b.p}</div>` }, { h: 'Борг', w: '1fr', v: debtCell }, { h: 'Оплатити до', w: '1.1fr', v: dueCell }]
    : [{ h: 'Покупець', w: '1.4fr', a: 'l', v: (b) => `${nameCell(b)}<div class="tsub">${b.p}</div>` }, { h: 'Бонуси', w: '.7fr', v: (b) => `<span class="sm num">${b.bonus ?? Math.round(b.sum / 200)}</span>` }, { h: 'Сума покупок', w: '1fr', v: (b) => `<span class="sm num">${M(b.sum)}</span>` }]
  return `${side('customers')}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Ім’я, телефон або примітка</div><div class="btn acc">${I('plus')}Додати покупця</div></div>
    <div class="pills"><div class="pill on">Усі <span class="c">24</span></div>${after ? '<div class="pill">Винні нам <span class="c">5</span></div>' : '<div class="pill">З бонусами <span class="c">15</span></div>'}</div>
    ${custTable(cols, BUYERS.slice(0, 8), 0)}</main>${custPanel(after)}`
}

/* ---------- 8. Покупець: вікно «Зміна покупця» ---------- */
// дані з відкритого реєстру за кодом — лише читання, оновлюються самі
const regCard = (disc) => '<div class="box" style="display:flex;flex-direction:column;gap:8px"><div style="display:flex;align-items:center;gap:8px"><span class="b">' + (disc ? 'ФОП Бондар Наталія Василівна' : 'ФОП Мельник Ігор Петрович') + '</span><span class="chip ok" style="margin-left:auto">діє</span></div>'
  + '<div class="sm muted" style="line-height:1.6">' + (disc ? 'Єдиний податок, 2 група · не платник ПДВ<br>м. Біла Церква, вул. Шевченка, 14' : 'Єдиний податок, 3 група · не платник ПДВ<br>м. Біла Церква, вул. Ярослава Мудрого, 52') + '</div>'
  + '<div class="sm muted" style="display:flex;align-items:center;gap:6px">' + I('refresh-cw', 13) + 'З реєстру ДПС · оновлено 18 груд</div></div>'
function custForm(after, disc = false, stop = false) {
  if (!after) return `${field('Номер телефону', '+38 067 312 45 80')}
    <div style="display:flex;gap:12px"><div style="flex:1">${field('Ім’я', 'Ігор')}</div><div style="flex:1">${field('Прізвище', 'Мельник', { opt: true })}</div></div>
    ${field('Пошта', 'name@example.com', { opt: true, plh: true })}
    ${field('Знижка покупця', '0', { opt: true, end: '%', hint: 'На всі товари, щойно касир введе номер покупця. Може бути більшою за обмеження знижок магазину.' })}
    ${field('Примітка', 'Напр. постійна покупниця', { opt: true, plh: true })}`
  return `<div class="mk" style="display:flex;flex-direction:column;gap:20px">${pills('Хто це', ['Людина', 'ФОП', 'Компанія'], 'ФОП')}
    ${field('РНОКПП', disc ? '3125408862' : '2914507733', { end: '<span class="green sm b" style="display:flex;align-items:center;gap:4px">' + I('circle-check', 14) + 'знайшли</span>', hint: 'Для компанії — код ЄДРПОУ' })}
    ${regCard(disc)}
    ${field('Назва в списку', disc ? 'Магазин «Сусід»' : 'Мінімаркет «Колосок»', { hint: 'Так покупця бачите ви. У накладній — повна назва з реєстру' })}</div>
    ${field('Номер телефону', disc ? '+38 068 402 77 51' : '+38 067 312 45 80')}
    <div class="mk" style="display:flex;flex-direction:column;gap:20px"><div class="h3" style="margin-bottom:-6px">Продаж оптом</div>
    <div style="display:flex;flex-direction:column;gap:20px">${pills('Ціни в накладній', ['Оптові', 'Знижка %', 'Звичайні'], disc ? 'Знижка %' : 'Оптові', disc ? '' : 'Оптова ціна з картки товару; якщо її немає — ціна продажу')}
    ${disc ? field('Знижка покупця', '10', { end: '%', hint: 'Від ціни продажу — однаково в накладній і на касі' }) : ''}</div>
    ${swRow('Можна брати в борг', 'У накладній з’явиться «У борг»')}
    <div style="display:flex;flex-direction:column;gap:20px">${field('Ліміт боргу', disc ? '6 000' : '8 000', { end: '₴', hint: 'Більше — накладна не проведеться, лише власник' })}
    <div class="${stop ? 'mk2' : ''}">${swRow('Стоп при прострочці', 'Є прострочена оплата — у борг не відвантажимо', stop)}</div>
    ${pills('Відстрочка оплати', ['7 днів', '14 днів', '30 днів', 'Інша'], '14 днів')}</div></div>`
}
const sosid = (html) => html.split('Мінімаркет «Колосок»').join('Магазин «Сусід»').split(M(7450)).join(M(1980)).split(M(8000)).join(M(6000)).replace('<span>оптові</span>', '<span>знижка 10%</span>').replace('ФОП · РНОКПП 2914507733', 'ФОП · РНОКПП 3125408862')
const custFormPC = (after, disc, stop) => overlayPC(disc ? sosid(custPanelPC(after)) : custPanelPC(after), dlg(after ? 560 : 448, 'Зміна покупця', custForm(after, disc, stop), '<div class="btn acc">Зберегти</div>'))
const custFormPhone = (after, disc, stop) => `<div class="pbody"></div>${sheet('Зміна покупця', `<div style="display:flex;flex-direction:column;gap:20px;padding:6px;margin:-6px">${custForm(after, disc, stop)}</div>`, '<div class="btn acc">Зберегти</div>')}`

/* ---------- 9. Прийняти оплату ---------- */
function payBody(kind) {
  if (kind === 'cash') return `${field('Сума', '<span class="b">6 000,00</span>', { end: '₴', hint: `Спершу закриє старші: ВН-9 і ВН-10, далі частину ВН-12. Лишиться борг ${M(1450)}` })}
    ${pills('Чим', ['Готівка', 'Картка', 'Рахунок'], 'Готівка')}
    <div class="note warn">${I('banknote', 15)}<span><b>Готівкою від ФОП — до ${M(10000)} на день</b> (НБУ). Сьогодні вже прийнято ${M(4000)}, тому програма поставила ${M(6000)}. Решту ${M(1450)} — на рахунок або карткою.</span></div>
    <div class="note">${I('receipt', 15)}<span>Буде фіскальний чек на «Каса 1» — зміна відкрита.</span></div>`
  return `${field('Сума', '<span class="b">7 450,00</span>', { end: '₴' })}
    ${pills('Чим', ['Готівка', 'Картка', 'Рахунок'], 'Рахунок')}
    ${field('Коли прийшли гроші', '18 грудня 2026', { icon: 'calendar-days', end: I('chevron-down', 14) })}
    <div class="note">${I('landmark', 15)}<span>Без чека — гроші прийшли на рахунок ФОП. Борг стане ${M(0)}.</span></div>`
}
const payPC = () => overlayPC(custPanelPC(true), dlg(448, 'Оплата від «Колосок»', payBody('cash'), `<div class="btn acc">Прийняти ${M(6000)}</div>`, `Борг ${M(7450)} · прострочено ${M(1200)}`))
const payPhone = () => `${custListPhone(true)}${sheet('Оплата від «Колосок»', payBody('bank'), `<div class="btn acc">Прийняти ${M(7450)}</div>`, `Борг ${M(7450)} · прострочено ${M(1200)}`)}`

/* ---------- 10. Акт звірки ---------- */
const ACT = [['1 груд', 'Борг на початок', '', '', 2000, 1], ['2 груд', 'Видаткова ВН-9', 1200, '', 3200], ['9 груд', 'Видаткова ВН-10', 384, '', 3584], ['10 груд', 'Оплата готівкою · чек №398', '', 2000, 1584], ['18 груд', 'Видаткова ВН-12', 5866, '', 7450], ['18 груд', 'Борг на кінець', '', '', 7450, 1]]
function actPC() {
  const tpl = '90px 1fr 140px 140px 140px'
  return `${side('customers')}<main class="main">
    <div class="bar"><div class="crumbs">Покупці ${I('chevron-right', 14)} Мінімаркет «Колосок» ${I('chevron-right', 14)} <b>Акт звірки</b></div><div style="margin-left:auto;display:flex;gap:12px"><div class="btn">${I('file-text')}PDF</div><div class="btn acc">${I('printer')}Друкувати</div></div></div>
    <div class="pills"><div class="pill on">Цей місяць</div><div class="pill">Минулий</div><div class="pill">Цей рік</div><div class="pill">${I('calendar-days', 15)}Свій період</div></div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}"><div>Дата</div><div class="l">Документ</div><div>Відвантажили</div><div>Оплатив</div><div>Борг після</div></div>
    ${ACT.map(([d, t, plus, minus, after, bold]) => `<div class="tr trow" style="grid-template-columns:${tpl}"><div class="sm">${d}</div><div class="l ${bold ? 'b' : ''}">${t}</div><div class="sm num">${plus ? M(plus) : ''}</div><div class="sm num green">${minus ? M(minus) : ''}</div><div class="num ${bold ? 'b' : 'sm'}">${M(after)}</div></div>`).join('')}</div>
    <div style="padding:12px 24px;display:flex;gap:32px" class="sm"><span class="muted">За грудень: відвантажили <b style="color:var(--fg)">${M(7450)}</b> · оплатив <b style="color:var(--fg)">${M(2000)}</b></span></div>
  </main>`
}
function actPhone() {
  return `<div class="pbody"><div class="crumbs">Колосок ${I('chevron-right', 14)} <b>Акт звірки</b></div>
    <div class="pills" style="padding:0"><div class="pill on">Цей місяць</div><div class="pill">Минулий</div><div class="pill">Цей рік</div></div>
    <div class="prows">${ACT.map(([d, t, plus, minus, after, bold]) => `<div class="prow"><div class="m"><div class="t" style="font-size:15px;${bold ? 'font-weight:600' : ''}">${t}</div><div class="s">${d}${plus ? ` · +${M(plus)}` : ''}${minus ? ` · <span class="green">−${M(minus)}</span>` : ''}</div></div><div class="a num">${M(after)}<small class="muted">борг</small></div></div>`).join('')}</div></div>
    <div class="stick" style="flex-direction:row;justify-content:flex-end"><div class="btn">${I('file-text')}PDF</div><div class="btn acc">${I('printer')}Друкувати</div></div>`
}


/* ---------- 11. Акаунт › Організації › ФОП: реквізити для накладних ---------- */
function orgBody(after) {
  const rows = [['Повна назва', 'ФОП Коваленко Олена Іванівна'], ['Тип платника', 'Фізична особа підприємець'], ['Податкова адреса', 'м. Київ, вул. Промислова, 7'], ['Єдиний податок', '3 група'], ['Платник ПДВ', 'Ні'], ['Ключ КЕП', 'ДПС · діє до 14 бер 2027']]
  return `<div style="display:flex;align-items:center;gap:12px"><div class="ini">КО</div><div style="flex:1;min-width:0"><div class="b">ФОП Коваленко О. І.</div><div class="sm muted">РНОКПП 3012345678 · <span class="green">● ключ діє</span></div></div><div class="btn">${I('refresh-cw')}Синхронізувати з ДПС</div><div class="btn icon">${I('ellipsis', 17)}</div></div>
    <div class="h3" style="font-size:17px">Дані з ДПС</div>
    <div class="dl" style="gap:16px">${rows.map(([k, v]) => `<div><span>${k}</span><span class="b" style="font-weight:500">${v}</span></div>`).join('')}</div>
    ${after ? `<div class="mk" style="display:flex;flex-direction:column;gap:20px"><div class="h3" style="font-size:17px">Для накладних і актів</div>
      ${field('Рахунок IBAN', 'UA21 3052 9900 0002 6001 2345 6789 0', { hint: 'Банк — АТ КБ «ПриватБанк» (визначили за номером)' })}
      ${field('Адреса для документів', 'м. Київ, вул. Промислова, 7', { hint: 'Податкова адреса підставилась сама — змініть, якщо відвантажуєте з іншої' })}
      ${field('Телефон', '+38 067 100 20 30', { opt: true })}
      <div style="display:flex;justify-content:flex-end"><div class="btn acc">Зберегти</div></div></div>` : ''}`
}
const ACC_NAV = [['user', 'Профіль'], ['key-round', 'Організації'], ['printer', 'Принтери'], ['credit-card', 'Термінали'], ['bell', 'Сповіщення']]
const orgPC = (after) => overlayPC(`${side('stock')}<main class="main"></main>`, `<div class="dlg" style="width:960px;flex-direction:row;gap:12px;padding:12px">
  <div style="width:220px;display:flex;flex-direction:column;gap:4px">${ACC_NAV.map(([ic, l]) => `<div class="nav ${l === 'Організації' ? 'on' : ''}">${I(ic, 17)}${l}</div>`).join('')}</div>
  <div style="flex:1;display:flex;flex-direction:column;gap:20px;padding:0 0 0 12px"><div style="display:flex;align-items:center"><div class="crumbs">Організації ${I('chevron-right', 14)} <b>ФОП Коваленко О. І.</b></div><div class="btn icon x" style="margin-left:auto">${I('x', 18)}</div></div>${orgBody(after)}</div></div>`)
const orgPhone = (after) => `<div class="pbody" style="gap:20px"><div style="display:flex;align-items:center"><div class="crumbs">Організації ${I('chevron-right', 14)} <b>ФОП Коваленко</b></div><div class="btn icon x" style="margin-left:auto">${I('x', 18)}</div></div>${orgBody(after).replace('<div class="btn">' + I('refresh-cw') + 'Синхронізувати з ДПС</div>', '<div class="btn icon">' + I('refresh-cw') + '</div>').replace(/<div class="dl" style="gap:16px">/, '<div class="dl phonedl" style="gap:12px">')}</div>`


/* ---------- 12. Повернення від покупця ---------- */
// Колосок повертає з ВН-12: 2 пачки кави (помилково замовили) і 4 стрічки (не підійшли); одна стрічка з пом’ятою коробкою — брак
const RET = [{ g: 3, q: 2, st: 'У продаж' }, { g: 4, q: 3, st: 'У продаж' }, { g: 4, q: 1, st: 'Брак' }]
const RET_SUM = 2 * 185 + 4 * 44 // 546
const photoTiles = (phone) => `<div><span class="lbl">Фото <span class="muted" style="font-weight:400">· необов’язково</span></span><div style="display:flex;gap:8px">
  <div class="ph-tile"><div class="ph-img">${I('image', 20)}</div><span>коробка</span></div><div class="ph-tile"><div class="ph-img">${I('image', 20)}</div><span>стрічка</span></div>
  <div class="ph-tile add"><div class="ph-img">${I('camera', 20)}</div><span>Додати</span></div></div>
  <div class="hint">Товар, упаковка, етикетка — щоб потім не сперечатися</div></div>`
const retLine = (r) => { const g = GOODS[r.g]; return `<div class="hi" style="flex-wrap:wrap;row-gap:6px"><div class="m"><div class="t" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${g.n}</div><div class="s num">${M(g.o)} · разом ${M(g.o * r.q)}</div></div><div style="display:flex;align-items:center;gap:4px"><div class="btn icon" style="font-size:18px">−</div><div class="field num" style="width:52px;justify-content:center;padding:0">${r.q}</div><div class="btn icon">${I('plus')}</div></div>
  <div class="seg mini" style="width:100%">${['У продаж', 'Брак'].map((x) => `<div class="${x === r.st ? 'on' : ''}">${x === 'Брак' ? I('package-x', 14) : I('package-check', 14)}${x}</div>`).join('')}</div></div>` }
function returnPC() {
  const tpl = '1fr 96px 96px 36px'
  return `${side('stock')}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Товар з ВН-12 або штрихкод<span class="end">${I('scan-barcode', 16)}</span></div></div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}"><div class="l">Товар з накладної</div><div>Відвантажили</div><div>Повертають</div><div></div></div>
    ${GOODS.map((g, i) => { const back = RET.filter((r) => r.g === i).reduce((a, r) => a + r.q, 0); return `<div class="tr trow ${back ? 'sel' : ''}" style="grid-template-columns:${tpl}"><div class="l prod">${thumb(g)}<div style="min-width:0"><div class="tname">${g.n}</div><div class="tsub">${g.s}</div></div></div><div class="sm num">${g.q} шт</div><div class="sm num ${back ? 'b' : 'muted'}">${back ? back + ' шт' : '—'}</div><div style="color:var(--ink)">${I('plus')}</div></div>` }).join('')}</div>
    <div class="note" style="margin:12px">${I('undo-2', 15)}<span>Повернути можна не більше, ніж відвантажили. Ціна — та, що була в накладній, а не нинішня.</span></div>
  </main>
  <aside class="panel" style="width:460px;gap:14px">
    <div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px;font-weight:650;white-space:nowrap">Повернення ПП-3</h2><span class="chip">Чернетка</span><div style="margin-left:auto" class="btn icon">${I('ellipsis', 17)}</div></div>
    ${field('Покупець · накладна', '<span class="b">«Колосок»</span>&nbsp;· ВН-12 від 18 груд', { icon: 'users', end: I('chevron-down', 14) })}
    ${pills('Причина', ['Помилились', 'Не підійшов', 'Брак'], 'Не підійшов')}
    <div class="hist" style="gap:4px;flex:1;min-height:0;overflow:hidden">${RET.map(retLine).join('')}</div>
    <div style="display:flex;flex-direction:column;gap:12px">
      ${photoTiles(false)}
      ${pills('Гроші', ['Зменшити борг', 'Повернути гроші'], 'Зменшити борг')}
      <div class="big"><span class="k">Повертають 6 од. на ${M(RET_SUM)} · борг стане</span><span class="v num">${M(7450 - RET_SUM)}</span></div>
      <div class="btn acc" style="width:100%">Провести ${I('arrow-right')}</div>
    </div>
  </aside>`
}
function returnPhone() {
  return `<div class="pbody" style="gap:12px">
    <div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px">Повернення ПП-3</h2><span class="chip">Чернетка</span><div style="margin-left:auto" class="btn icon">${I('ellipsis', 18)}</div></div>
    ${field('Покупець · накладна', '<span class="b">«Колосок»</span>&nbsp;· ВН-12', { icon: 'users', end: I('chevron-down', 14) })}
    <div><span class="lbl">Причина</span><div class="seg wrap">${['Помилились', 'Не підійшов', 'Брак'].map((x) => `<div class="${x === 'Не підійшов' ? 'on' : ''}">${x}</div>`).join('')}</div></div>
    <div class="prows">${RET.slice(0, 2).map(retLine).join('').replace(/class="hi"/g, 'class="prow" style="flex-wrap:wrap;row-gap:8px"')}</div>
    ${photoTiles(true)}
  </div>
  <div class="stick">${pills('', ['Зменшити борг', 'Повернути гроші'], 'Зменшити борг')}<div class="big"><span class="k">Борг стане</span><span class="v num">${M(7450 - RET_SUM)}</span></div><div class="btn acc" style="width:100%">Провести ${I('arrow-right')}</div></div>`
}


/* ---------- 2б. Накладна для покупця зі знижкою % (без оптових цін) ---------- */
const DQ = [20, 12, 10, 3, 5, 1]
const DISC = 0.1
const dPrice = (g) => Math.round(g.r * (1 - DISC) * 100) / 100
const D_TOTAL = GOODS.reduce((a, g, i) => a + dPrice(g) * DQ[i], 0) // 3 226,50
const D_UNITS = DQ.reduce((a, q) => a + q, 0)
function discLine(g, i, phone) {
  return `<div class="${phone ? 'prow' : 'hi'}"><div class="m"><div class="t" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis${phone ? ';font-size:15px' : ''}">${g.n}</div><div class="s num"><s class="muted">${M(g.r)}</s> <span class="mkt">${M(dPrice(g))}</span>${phone ? '' : ` · разом ${M(dPrice(g) * DQ[i])}`}</div></div><div style="display:flex;align-items:center;gap:${phone ? 2 : 4}px"><div class="btn icon" style="font-size:18px${phone ? ';width:32px' : ''}">−</div><div class="field num" style="width:${phone ? 48 : 64}px;justify-content:center;padding:0">${DQ[i]}</div><div class="btn icon"${phone ? ' style="width:32px"' : ''}>${I('plus', phone ? 15 : 16)}</div></div></div>`
}
const discBuyer = (short) => `<div><span class="lbl">Покупець</span><div class="field">${I('users', 15)}<span class="b">Магазин «Сусід»</span><span class="end">${I('chevron-down', 14)}</span></div><div class="hint">Борг ${M(1980)} · ліміт ${M(6000)} · <span class="mkt">знижка 10% від ціни продажу</span></div></div>`
function docDiscPC() {
  const tpl = '1fr 64px 84px 96px 36px'
  return `${side('stock')}<main class="main">
    <div class="bar"><div class="field plh" style="flex:1">${I('search', 15)}Назва, артикул або штрихкод<span class="end">${I('scan-barcode', 16)}</span></div><div class="btn">${I('file-spreadsheet')}Excel</div></div>
    <div class="pills"><div class="pill on">Усі</div><div class="pill">Канцелярія</div><div class="pill">Побутова хімія</div><div class="pill">Посуд</div><div class="pill">Чай і кава</div></div>
    <div class="tbl"><div class="tr th" style="grid-template-columns:${tpl}"><div class="l">Товар</div><div>Тут</div><div>Ціна</div><div>Зі знижкою</div><div></div></div>
    ${GOODS.map((g) => `<div class="tr trow" style="grid-template-columns:${tpl}"><div class="l prod">${thumb(g)}<div style="min-width:0"><div class="tname">${g.n}</div><div class="tsub">${g.s}</div></div></div><div class="sm muted num">${g.st} шт</div><div class="sm muted num">${M(g.r)}</div><div class="sm b num">${M(dPrice(g))}</div><div style="color:var(--ink)">${I('plus')}</div></div>`).join('')}</div>
  </main>
  <aside class="panel" style="width:440px;gap:12px">
    <div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px;font-weight:650;white-space:nowrap">Видаткова накладна ВН-13</h2><span class="chip">Чернетка</span><div style="margin-left:auto;display:flex"><div class="btn icon">${I('ellipsis', 17)}</div></div></div>
    ${discBuyer()}
    <div class="hist" style="gap:0;margin-top:-4px">${GOODS.map((g, i) => discLine(g, i)).join('')}</div>
    <div style="margin-top:auto;display:flex;flex-direction:column;gap:14px">
      ${pills('Оплата', ['Оплачено', 'Частково', 'У борг'], 'У борг')}
      <div class="row"><span class="k">Без знижки ${M(D_TOTAL / (1 - DISC))}</span><span class="num mkt">знижка −${M(D_TOTAL / (1 - DISC) - D_TOTAL)}</span></div>
      <div class="big"><span class="k">Разом · ${D_UNITS} од.</span><span class="v num">${M(D_TOTAL)}</span></div>
      ${meter(1980, D_TOTAL, 6000)}
      <div class="row"><span class="k">Борг стане</span><span class="b num">${M(1980 + D_TOTAL)} <span class="muted" style="font-weight:400">із ${M(6000)}</span></span></div>
      <div class="btn acc" style="width:100%">Провести й друкувати ${I('arrow-right')}</div>
    </div>
  </aside>`
}
function docDiscPhone() {
  return `<div class="pbody" style="gap:12px"><div style="display:flex;align-items:center;gap:8px"><h2 style="font-size:17px">Видаткова ВН-13</h2><span class="chip">Чернетка</span><div style="margin-left:auto" class="btn icon">${I('ellipsis', 18)}</div></div>
    ${discBuyer(1)}<div class="field plh">${I('search', 15)}Додати товар<span class="end">${I('scan-barcode', 16)}</span></div>
    <div class="prows">${GOODS.slice(0, 4).map((g, i) => discLine(g, i, 1)).join('')}</div></div>
  <div class="stick">${pills('', ['Оплачено', 'Частково', 'У борг'], 'У борг')}<div class="big"><span class="k">Разом · знижка 10%</span><span class="v num">${M(D_TOTAL)}</span></div><div class="btn acc" style="width:100%">Провести й друкувати ${I('arrow-right')}</div></div>`
}

/* ---------- реєстр ---------- */
Object.assign(SCREENS, {
  'd1-before-pc': () => docsPC(false), 'd1-after-pc': () => docsPC(true), 'd1-before-phone': () => docsPhone(false), 'd1-after-phone': () => docsPhone(true),
  'd2-before-pc': receiptDraftPC, 'd2-after-pc': docPC, 'd2-before-phone': () => phoneDoc(false), 'd2-after-phone': () => phoneDoc(true),
  'd3-before-pc': () => overlayPC(receiptDraftPC(), confirmReceipt), 'd3-after-pc': () => overlayPC(docPC(), confirmVN(false)), 'd3-over-pc': () => overlayPC(docOver(), confirmVN(true)),
  'd3-before-phone': () => `${phoneDoc(false)}${sheet('Провести прихід ПН-32?', '<p class="ptext">Товари додадуться до залишку, ціни закупівлі й продажу оновляться. Проведений документ не змінюється.</p>', '<div class="btn acc">Провести</div>')}`,
  'd3-after-phone': () => `${phoneDoc(true)}${sheet('Провести ВН-12?', confirmVN(false).replace(/^[\s\S]*?<div class="dbody">/, '').replace(/<\/div><div class="dfoot">[\s\S]*$/, ''), '<div class="btn acc">Провести й друкувати</div>')}`,
  'd4-after-pc': printPC, 'd4-after-phone': SCREENS['b-print-phone'],
  'd5-before-pc': () => productPC(false), 'd5-after-pc': () => productPC(true), 'd5-before-phone': () => productPhone(false), 'd5-after-phone': () => productPhone(true),
  'd6-before-pc': () => custListPC(false), 'd6-after-pc': () => custListPC(true), 'd6-before-phone': () => custListPhone(false), 'd6-after-phone': () => custListPhone(true),
  'd7-before-pc': () => custPanelPC(false), 'd7-after-pc': () => custPanelPC(true), 'd7-before-phone': () => custPanel(false, true), 'd7-after-phone': () => custPanel(true, true),
  'd8-before-pc': () => custFormPC(false), 'd8-after-pc': () => custFormPC(true), 'd8-before-phone': () => custFormPhone(false), 'd8-after-phone': () => custFormPhone(true),
  'd9-after-pc': payPC, 'd9-after-phone': payPhone,
  'd10-after-pc': actPC, 'd10-after-phone': actPhone,
  'd2-disc-pc': docDiscPC, 'd2-disc-phone': docDiscPhone, 'd8-disc-pc': () => custFormPC(true, true), 'd8-disc-phone': () => custFormPhone(true, true),
  'd12-after-pc': returnPC, 'd12-after-phone': returnPhone,
  'd11-before-pc': () => orgPC(false), 'd11-after-pc': () => orgPC(true), 'd11-before-phone': () => orgPhone(false), 'd11-after-phone': () => orgPhone(true),
})
if (!window.DEFER2) render()
