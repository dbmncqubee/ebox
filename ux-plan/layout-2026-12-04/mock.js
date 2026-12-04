// Розкладка, таблиці, палітра — зараз → 1 / 2 / 3 (пропозиція власнику 2026-12-04). Дані демонстраційні.
const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
const v = q.v || 'now'
const s = q.s || 'net'
const phone = q.d === 'phone'
document.documentElement.dataset.theme = q.theme || 'dark'
document.documentElement.dataset.p = q.p || v
if (phone) document.body.classList.add('phone')

const svg = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`
const I = {
  store: svg('<path d="M3 9l1.5-5h15L21 9M4 9v11h16V9M3 9h18M9 20v-6h6v6"/>'),
  box: svg('<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V13M12 17h0"/>'),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  x: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  up: svg('<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>'),
  shield: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'),
  doc: svg('<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/>'),
  eye: svg('<circle cx="12" cy="12" r="3"/><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/>'),
  vol: svg('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9a4 4 0 0 1 0 6"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h0"/>'),
  print: svg('<path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M6 14h12v7H6z"/>'),
  card: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>'),
  pc: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  out: svg('<path d="M10 17l-5-5 5-5M5 12h11M14 4h5v16h-5"/>'),
  back: svg('<path d="M15 6l-6 6 6 6"/>'),
  cart: svg('<path d="M3 4h2l2 12h11l2-8H6"/><circle cx="9" cy="20" r="1"/><circle cx="17" cy="20" r="1"/>'),
  rec: svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
  more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
}

const STORES = [
  { name: 'Магазин на Садовій', addr: 'м. Полтава, вул. Садова, 12', kasy: '2 каси', today: 'Олена К., Іван П.', on: 2 },
  { name: 'Магазин на ринку', addr: 'м. Полтава, Центральний ринок, пав. 4', kasy: '1 каса', today: 'Марія С.', on: 1 },
  { name: 'Склад на Заводській', addr: 'м. Полтава, вул. Заводська, 3', kasy: '—', today: '—', wh: true },
  { name: 'Магазин у ТЦ «Київ»', addr: 'м. Полтава, вул. Зіньківська, 6', kasy: '1 каса', today: '—' },
]
const DAYS = [
  ['Понеділок', null], ['Вівторок', ['08:00', '15:00']], ['Середа', ['08:00', '15:00']], ['Четвер', ['08:00', '15:00']],
  ['П’ятниця', ['08:00', '15:00']], ['Субота', ['08:00', '15:00']], ['Неділя', ['08:00', '14:00']],
]

const sw = (on) => `<span class="sw${on ? ' on' : ''}"></span>`
const time = (t) => `<span class="field time">${t}<span class="ic">${I.clock}</span></span>`
const seg = (items, on, full) => `<span class="seg${full ? ' full' : ''}">${items.map((x, i) => `<span class="${i === on ? 'on' : ''}">${x}</span>`).join('')}</span>`
const btn = (label, cls = '', icon = '') => `<span class="btn ${cls}">${icon}${label}</span>`

// ── оболонка ──
function shell(content, title) {
  const rail = `<aside class="rail"><span class="logo">E</span>${[I.cart, I.rec, I.box, I.user, I.store].map((x, i) => `<i class="${i === 4 ? 'on' : ''}">${x}</i>`).join('')}</aside>`
  const top = `<div class="topbar">${I.menu}<span>${title}</span></div>`
  const tabs = `<nav class="tabbar">${[['Каса', I.cart], ['Чеки', I.rec], ['Товари', I.box], ['Облік', I.doc], ['Ще', I.more, 1]].map(([t, ic, on]) => `<span class="${on ? 'on' : ''}">${ic}${t}</span>`).join('')}</nav>`
  return `<div class="app">${rail}${top}<main class="main L-${v}">${content}</main>${tabs}</div>`
}

// ── таблиця магазинів ──
function storesTable() {
  if (phone) {
    const items = STORES.map((x) => `<div class="pitem">${v === 'now' ? '' : `<span class="ico-tile">${x.wh ? I.box : I.store}</span>`}
      <div class="x"><b>${x.name}</b><small>${x.addr}</small>
      <div class="meta">${x.kasy !== '—' ? `<span class="chip">${x.kasy}</span>` : ''}${x.on ? `<span class="chip"><span class="dot"></span>працюють ${x.on}</span>` : `<span class="chip">сьогодні нікого</span>`}</div></div></div>`).join('')
    return `<div class="tablewrap plist pl-${v}">${items}</div>`
  }
  const name = (x) => (v === 'now' ? `${x.name}` : `<span class="namecell"><span class="ico-tile">${x.wh ? I.box : I.store}</span><div><b>${x.name}</b><small>${x.wh ? 'склад' : 'магазин'}</small></div></span>`)
  const today = (x) => (x.on ? (v === 'now' ? x.today : `<span class="chip"><span class="dot"></span>${x.today}</span>`) : '<span class="dash">—</span>')
  const rows = STORES.map((x) => `<tr><td class="${v === 'now' ? '' : 'l'}">${name(x)}</td><td class="${v === 'now' ? '' : 'l'} muted">${x.addr}</td><td>${x.kasy}</td><td>${today(x)}</td></tr>`).join('')
  const th = v === 'now' ? ['Назва', 'Адреса', 'Каси', 'Сьогодні працюють'] : ['Назва', 'Адреса', 'Каси', 'Сьогодні працюють']
  return `<div class="tablewrap t-${v}"><table><thead><tr>${th.map((t, i) => `<th class="${v !== 'now' && i < 2 ? 'l' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
}

const head = () => `<div class="head"><div><h1>Магазини й склади</h1><div class="sub">Мережа «Мій магазин» · 3 магазини й склад. Натисніть рядок, щоб відкрити точку.</div></div>${btn('Додати магазин чи склад', 'accent', I.plus)}</div>`

// ── розклад: різний вигляд у кожній розкладці ──
function daysRows() {
  return DAYS.map(([d, t]) => `<div class="row"><div class="day" style="flex:1">${phone ? `<span class="n">${d}</span>${sw(!!t)}<span class="times">${t ? `${time(t[0])}<span class="dash">–</span>${time(t[1])}` : '<span class="muted">Вихідний</span>'}</span>` : `<span class="n">${d}</span>${sw(!!t)}${t ? `${time(t[0])}<span class="dash">–</span>${time(t[1])}` : '<span class="muted">Вихідний</span>'}`}</div></div>`).join('')
}

// ── «Магазини й склади» ──
function net() {
  if (v === 'now') {
    const days = `<div class="days-now">${DAYS.map(([d, t]) => `<div class="d"><span class="n">${d}</span><div class="day">${sw(!!t)}${t ? `${time(t[0])}<span class="dash">–</span>${time(t[1])}` : '<span class="muted">Вихідний</span>'}</div></div>`).join('')}</div>`
    const card = (inner) => `<div class="card" style="padding:16px;display:flex;flex-direction:column;gap:14px">${inner}</div>`
    return `<div class="page">${head()}${storesTable()}
      <div class="sec"><h2>Робочий час <span class="help">${I.help}</span></h2>${card(`<div class="day">${sw(true)}<div class="t"><b>Графік роботи</b><div class="muted">Свій графік — дні й час нижче</div></div></div><b>Дні</b>${seg(['Щодня', 'Пн–Пт', 'Свій графік'], 2)}${days}`)}</div>
      <div class="sec"><h2>Робочий час працівників <span class="help">${I.help}</span></h2>${card(`<b>Графік працівників</b>${seg(['Як у точок', 'Окремий графік'], 0)}<span class="muted">Працюють, коли відкрито їхній магазин чи склад. Без графіка точок — будь-коли</span>`)}</div>
      <div class="sec"><h2>Назва мережі <span class="help">${I.help}</span></h2>${card(`<div class="row" style="padding:0;min-height:0"><b>Мій магазин</b>${btn('Змінити', '', I.pen)}</div>`)}</div>
      <div class="sec"><h2 style="color:var(--red)">Видалення</h2><div class="card" style="padding:16px;border-color:var(--red)"><div class="row" style="padding:0;min-height:0"><div class="t"><b>Видалити мережу</b><small>Зникнуть усі магазини, склади, товари й залишки. Повернути не можна.</small></div>${btn('Видалити мережу', 'danger', I.trash)}</div></div></div>
    </div>`
  }

  const hoursCard = `<div class="card rows">
      <div class="row"><div class="t"><b>Графік роботи</b><small>Без графіка магазини працюють цілодобово</small></div><div class="c">${sw(true)}</div></div>
      <div class="row"><div class="t"><b>Дні</b><small>Однаково щодня, будні чи свій для кожного дня</small></div><div class="c">${seg(['Щодня', 'Пн–Пт', 'Свій'], 2, phone)}</div></div>
      ${daysRows()}
    </div>`
  const staffCard = `<div class="card rows"><div class="row"><div class="t"><b>Графік працівників</b><small>Як у точок — працюють, коли відкрито їхній магазин чи склад</small></div><div class="c">${seg(['Як у точок', 'Окремий'], 0, phone)}</div></div></div>`
  const nameCard = `<div class="card rows"><div class="row"><div class="t"><small>Назва мережі</small><b>Мій магазин</b></div><div class="c">${btn('Змінити', 'ghost-line', I.pen)}</div></div></div>`
  const delCard = `<div class="card rows" style="border-color:color-mix(in srgb, var(--red) 55%, var(--line))"><div class="row"><div class="t"><b>Видалити мережу</b><small>Зникнуть усі магазини, склади, товари й залишки. Повернути не можна.</small></div><div class="c">${btn('Видалити', 'danger ghost-line', I.trash)}</div></div></div>`

  if (v === '1') {
    const sec = (title, inner, red) => `<section class="sec"><h2${red ? ' style="color:var(--red)"' : ''}>${title}</h2>${inner}</section>`
    return `<div class="page">${head()}${storesTable()}${sec('Робочий час', hoursCard)}${sec('Робочий час працівників', staffCard)}${sec('Мережа', nameCard)}${sec('Видалення', delCard, true)}</div>`
  }
  if (v === '2') {
    const sec = (title, about, inner, red) => `<section class="sec"><div class="about"><h2${red ? ' style="color:var(--red)"' : ''}>${title}</h2><p>${about}</p></div><div>${inner}</div></section>`
    return `<div class="page">${head()}${storesTable()}
      ${sec('Робочий час', 'Коли працюють магазини й склади мережі. Магазин може мати свій графік на своїй сторінці.', hoursCard)}
      ${sec('Робочий час працівників', 'Коли працівники можуть продавати й вести облік.', staffCard)}
      ${sec('Мережа', 'Назва — у лівій панелі, у чеках і в запрошеннях.', nameCard)}
      ${sec('Видалення', 'Назавжди, разом з усіма даними.', delCard, true)}</div>`
  }
  // 3 — сітка карток
  const box = (title, inner, extra = '') => `<div class="box ${extra}"><div class="head" style="align-items:center"><h2>${title}</h2><span class="help">${I.help}</span></div>${inner}</div>`
  const rowsOnly = (html) => html.replace('<div class="card rows"', '<div class="rows"').replace(/<div class="card rows" style="[^"]*"/, '<div class="rows"')
  return `<div class="page">${head()}${storesTable()}<div class="grid">
      ${box('Робочий час', rowsOnly(hoursCard))}
      <div class="col">${box('Робочий час працівників', rowsOnly(staffCard))}${box('Мережа', rowsOnly(nameCard))}${box('<span style="color:var(--red)">Видалення</span>', rowsOnly(delCard))}</div>
    </div></div>`
}

// ── «Профіль» (вікно налаштувань акаунта) ──
function profile() {
  const navItem = (ic, t, on) => `<a class="${on ? 'on' + (v === 'now' ? '' : ' acc') : ''}">${ic}${t}</a>`
  const nav = `<nav><div class="g">Обліковий запис</div>${navItem(I.user, 'Профіль', 1)}${navItem(I.shield, 'Безпека')}${navItem(I.doc, 'Організації')}
    <div class="g">Програма</div>${navItem(I.eye, 'Вигляд')}${navItem(I.vol, 'Звук')}${navItem(I.info, 'Про програму')}
    <div class="g">Цей пристрій</div>${navItem(I.print, 'Принтери')}${navItem(I.card, 'Термінали')}${navItem(I.pc, 'Система')}
    <a class="out">${I.out}Вийти з акаунта</a></nav>`
  const bhead = `<div class="bhead">${phone ? `<span style="display:flex;gap:8px;align-items:center">${I.back}<b style="font-size:16px">Профіль</b></span>` : '<h1 style="font-size:24px">Профіль</h1>'}<span class="muted">${I.x}</span></div>`
  const photoRow = `<div class="row"><div style="display:flex;gap:14px;align-items:center"><span class="avatar">ОК</span><div class="t"><b>Фото не додано</b><small>JPG, PNG, WebP або GIF, до 5 МБ</small></div></div><div class="c">${btn('Завантажити', 'ghost-line', I.up)}</div></div>`
  const input = (val) => `<span class="field">${val}</span>`
  let content
  let foot = `<div class="foot">${btn('Скасувати')}${btn('Зберегти', 'accent')}</div>`
  if (v === 'now') {
    const f = (l, val, hint) => `<label class="lab"><span>${l}</span>${input(val)}${hint ? `<small>${hint}</small>` : ''}</label>`
    content = `<h2>Фото профілю</h2><div class="card">${photoRow}</div><h2>Особисті дані</h2>
      <div class="card" style="padding:16px;display:grid;grid-template-columns:${phone ? '1fr' : '1fr 1fr'};gap:16px">
      ${f('Прізвище', 'Коваленко')}${f('Ім’я', 'Олена')}${f('По батькові <span class="muted" style="font-weight:400">· необов’язково</span>', 'Петрівна')}${f('Електронна пошта', 'olena@example.com', 'Щоб змінити пошту, потрібно буде ввести пароль')}
      <div style="grid-column:1/-1;display:flex;justify-content:flex-end;border-top:1px solid var(--line);padding-top:16px">${btn('Зберегти', '', '').replace('class="btn ', 'class="btn ghost-line ')}</div></div>`
    foot = ''
  } else if (v === '1') {
    const r = (l, val, hint) => `<div class="formrow"><div class="k">${l}</div><div class="lab" style="gap:6px">${input(val)}${hint ? `<small>${hint}</small>` : ''}</div></div>`
    content = `<h2>Фото</h2><div class="card rows">${photoRow}</div><h2>Особисті дані</h2>
      <div class="card rows">${r('Прізвище', 'Коваленко')}${r('Ім’я', 'Олена')}${r('По батькові<small>необов’язково</small>', 'Петрівна')}${r('Електронна пошта', 'olena@example.com', 'Щоб змінити пошту, потрібно буде ввести пароль')}</div>`
  } else if (v === '2') {
    const f = (l, val, hint) => `<label class="lab"><span>${l}</span>${input(val)}${hint ? `<small>${hint}</small>` : ''}</label>`
    const sec = (t, about, inner) => `<div style="display:grid;grid-template-columns:${phone ? '1fr' : '220px minmax(0,1fr)'};gap:${phone ? '12px' : '32px'};padding-bottom:24px;border-bottom:1px solid var(--line)"><div class="lab" style="gap:4px"><h2>${t}</h2><small>${about}</small></div>${inner}</div>`
    content = `${sec('Фото', 'Видно колегам у мережі й у журналі дій.', `<div class="card rows">${photoRow}</div>`)}
      ${sec('Особисті дані', 'Ім’я — у чеках як касир і в лівій панелі.', `<div style="display:flex;flex-direction:column;gap:16px;max-width:440px">${f('Прізвище', 'Коваленко')}${f('Ім’я', 'Олена')}${f('По батькові · необов’язково', 'Петрівна')}${f('Електронна пошта', 'olena@example.com', 'Щоб змінити пошту, потрібно буде ввести пароль')}</div>`)}`
  } else {
    const f = (l, val, hint) => `<label class="lab"><span>${l}</span>${input(val)}${hint ? `<small>${hint}</small>` : ''}</label>`
    content = `<div class="card" style="padding:20px;display:flex;flex-direction:column;gap:20px;border-radius:24px">
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><span class="avatar" style="width:64px;height:64px;font-size:20px">ОК</span><div class="t" style="flex:1;display:flex;flex-direction:column;gap:2px;min-width:0"><b style="font-size:18px">Олена Коваленко</b><small class="muted">olena@example.com</small></div>${btn('Змінити фото', 'ghost-line', I.up)}</div>
      <div style="display:grid;grid-template-columns:${phone ? '1fr' : '1fr 1fr'};gap:16px">${f('Прізвище', 'Коваленко')}${f('Ім’я', 'Олена')}${f('По батькові · необов’язково', 'Петрівна')}${f('Електронна пошта', 'olena@example.com', 'Щоб змінити пошту, потрібно буде ввести пароль')}</div></div>`
  }
  return `<div class="overlay"><div class="dlg">${nav}<div class="body">${bhead}<div class="scroll">${content}</div>${foot}</div></div></div>`
}

document.getElementById('root').innerHTML = s === 'profile' ? `<div class="L-${v}">${profile()}</div>` : shell(net(), 'Магазини й склади')
