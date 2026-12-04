// Рядки форм у картках налаштувань: зараз → А / Б / В (пропозиція власнику 2026-12-03). Дані демонстраційні.
const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
const v = q.v || 'now'
const d = q.d || 'pc'
document.documentElement.dataset.theme = q.theme || 'light'
if (d === 'phone') document.body.classList.add('phone')

const svg = (p) => `<svg viewBox="0 0 24 24">${p}</svg>`
const I = {
  eye: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  file: svg('<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 17v-6M9 14l3-3 3 3"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V13M12 17h0"/>'),
  ok: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
  no: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h0"/>'),
  up: svg('<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>'),
  print: svg('<path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M6 14h12v7H6z"/>'),
}

// поле: { label, hint, kind, value, opt (необов’язково), pair (група — у ряд у Б), wide (у В на 2 колонки) }
const forms = [
  {
    title: 'Пароль',
    fields: [
      { label: 'Поточний пароль', kind: 'password' },
      { label: 'Новий пароль', hint: 'Щонайменше 8 символів, літери та цифри', kind: 'password', pair: 'new' },
      { label: 'Повторіть новий пароль', kind: 'password', pair: 'new' },
    ],
    action: 'Змінити пароль',
  },
  {
    title: `Додати організацію <span class="muted">${I.help}</span>`,
    fields: [
      { label: 'Файл ключа', hint: 'Key-6.dat, .pfx, .p12, .jks, .zs2 або .pk8, до 1 МБ', kind: 'file', pair: 'key' },
      { label: 'Пароль ключа', kind: 'password', pair: 'key' },
    ],
    action: `${I.file} Додати організацію`,
  },
  {
    title: 'Особисті дані',
    fields: [
      { label: 'Прізвище', kind: 'input', value: 'Коваленко', pair: 'name' },
      { label: 'Ім’я', kind: 'input', value: 'Олена', pair: 'name' },
      { label: 'По батькові', kind: 'input', opt: true, pair: 'mail' },
      { label: 'Електронна пошта', hint: 'Щоб змінити пошту, потрібно буде ввести пароль', kind: 'input', value: 'olena@example.com', pair: 'mail' },
    ],
    action: 'Зберегти',
    quiet: true,
  },
  {
    title: 'Принтери',
    fields: [
      { label: 'Етикетки', kind: 'select', value: 'Xprinter XP-365B', pair: 'p1' },
      { label: 'Чеки', kind: 'select', value: 'Xprinter XP-58', pair: 'p1' },
      { label: 'Документи (A4)', hint: 'Накладні, акти, звіти', kind: 'select', value: 'Типовий принтер системи', pair: 'p2' },
      { label: 'Ширина чека', kind: 'seg', value: ['58 мм', '80 мм'], pair: 'p2' },
      { label: 'Друкувати чек після оплати', hint: 'Інакше — лише за кнопкою «Друкувати»', kind: 'switch', on: true },
      { label: 'Друкувати етикетку на прихід', kind: 'switch', on: false },
    ],
  },
  {
    title: 'Звук',
    fields: [
      { label: 'Звук під час сканування', hint: 'Сигнал, коли товар за штрихкодом знайдено або не знайдено', kind: 'switch', on: true },
      { label: 'Перевірити звук', hint: 'Послухати обидва сигнали', kind: 'buttons' },
    ],
  },
]

const control = (f) => {
  if (f.kind === 'password') return `<div class="field"><span class="end">${I.eye}</span></div>`
  if (f.kind === 'file') return `<div class="field ph">${I.up} Оберіть файл</div>`
  if (f.kind === 'select') return `<div class="field">${f.value}<span class="end">${I.down}</span></div>`
  if (f.kind === 'seg') return `<div class="seg">${f.value.map((x, i) => `<span class="${i === 0 ? 'on' : ''}">${x}</span>`).join('')}</div>`
  if (f.kind === 'buttons') return `<div class="row"><span class="btn quiet">${I.ok} Знайдено</span><span class="btn quiet">${I.no} Не знайдено</span></div>`
  return `<div class="field${f.value ? '' : ' ph'}">${f.value ?? ''}</div>`
}
const labelOf = (f) => `${f.label}${f.opt ? ' <i>· необов’язково</i>' : ''}`

// ЗАРАЗ: назва й пояснення ліворуч → поле праворуч (360px); перемикач — праворуч; кнопка — окремим рядком
function now(form) {
  const rows = form.fields.map((f) => {
    const c = f.kind === 'switch' ? `<span class="sw${f.on ? '' : ' off'}"></span>` : control(f)
    return `<div class="r"><span class="t"><b>${f.label}</b>${f.opt ? '<span class="small muted">Необов’язково</span>' : ''}${f.hint ? `<span class="small muted">${f.hint}</span>` : ''}</span><span class="c" style="${f.kind === 'switch' || f.kind === 'buttons' ? 'width:auto' : ''}">${c}</span></div>`
  })
  if (form.action) rows.push(`<div class="r act"><span class="btn ${form.quiet ? 'quiet' : 'accent'}">${form.action}</span></div>`)
  return `<h2>${form.title}</h2><div class="card now">${rows.join('')}</div>`
}

// поле з назвою зверху (А / Б / В)
const stacked = (f, cls = '') =>
  f.kind === 'switch'
    ? `<label class="tg ${cls}"><span class="sw${f.on ? '' : ' off'}"></span><span><b class="b">${f.label}</b>${f.hint ? `<span class="small muted">${f.hint}</span>` : ''}</span></label>`
    : `<div class="f ${cls}"><span class="lb">${labelOf(f)}</span>${control(f)}${f.hint ? `<span class="hint">${f.hint}</span>` : ''}</div>`

// А: одна колонка — назва над полем на всю ширину; кнопка — праворуч під лінією
function A(form) {
  const items = form.fields.map((f) => stacked(f))
  if (form.action) items.push(`<div class="act"><span class="btn ${form.quiet ? 'quiet' : 'accent'}">${form.action}</span></div>`)
  return `<h2>${form.title}</h2><div class="card A"><div class="st">${items.join('')}</div></div>`
}

// Б: пов’язані поля — по два в ряд (пара), решта — на половину ширини; перемикачі — на всю ширину; кнопка — праворуч під лінією
function B(form) {
  const items = []
  const fs = form.fields
  for (let i = 0; i < fs.length; i++) {
    const f = fs[i]
    if (f.kind === 'switch' || f.kind === 'buttons') items.push(stacked(f, 'full'))
    else if (f.pair && fs[i + 1]?.pair === f.pair) {
      items.push(stacked(f), stacked(fs[i + 1]))
      i++
    } else items.push(stacked(f), '<span></span>')
  }
  if (form.action) items.push(`<div class="act full"><span class="btn ${form.quiet ? 'quiet' : 'accent'}">${form.action}</span></div>`)
  return `<h2>${form.title}</h2><div class="card B"><div class="st${d === 'phone' ? '' : ''}">${items.join('')}</div></div>`
}

// В: найщільніше — до трьох у ряд; кнопка в ряду останнього поля (без окремого рядка), перемикачі — по два в ряд
function C(form) {
  const fs = form.fields
  const cols = d === 'phone' ? 1 : 3
  const items = []
  const plain = fs.filter((f) => f.kind !== 'switch' && f.kind !== 'buttons')
  const toggles = fs.filter((f) => f.kind === 'switch')
  const other = fs.filter((f) => f.kind === 'buttons')
  plain.forEach((f) => items.push(stacked(f)))
  let used = plain.length % cols
  if (form.action) {
    const btn = `<div class="act" style="justify-content:flex-start;align-self:start;padding-top:${d === 'phone' || used === 0 ? 0 : 26}px"><span class="btn ${form.quiet ? 'quiet' : 'accent'}"${d === 'phone' ? ' style="flex:1"' : ''}>${form.action}</span></div>`
    if (used === 0 && cols > 1) items.push(`<span style="grid-column:1 / -2"></span>`)
    items.push(btn)
    used = 0
  } else if (used) items.push(`<span style="grid-column:span ${cols - used}"></span>`)
  if (toggles.length) items.push(`<div class="full" style="display:grid;grid-template-columns:${d === 'phone' ? '1fr' : '1fr 1fr'};gap:0 12px">${toggles.map((f) => stacked(f)).join('')}</div>`)
  other.forEach((f) => items.push(stacked(f, 'full')))
  return `<h2>${form.title}</h2><div class="card C"><div class="st" style="grid-template-columns:repeat(${cols}, minmax(0, 1fr))">${items.join('')}</div></div>`
}

const render = { now, A, B, C }[v]
document.body.innerHTML = forms.map(render).join('')
// телефон, Б: пари полів — у два стовпчики, лише якщо обидва короткі (паролі); решта — одна колонка
if (d === 'phone' && v === 'B') {
  for (const st of document.querySelectorAll('.B .st')) st.style.gridTemplateColumns = '1fr'
  for (const sp of document.querySelectorAll('.B .st > span:empty')) sp.remove()
}
