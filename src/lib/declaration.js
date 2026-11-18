/**
 * Податкова декларація платника єдиного податку — ФОП: 3 група — F0103309 (квартальна, C_DOC F01 / 033 / 9);
 * 1–2 група — F0103407 (річна, F01 / 034 / 7; ті самі рядки + розділи II–III і військовий збір 1–2 групи,
 * XSD і бланк — tax-xsd/f0103407; annualLines нижче). Обидві — наказ № 578 у ред. № 57 (
 * наказ Мінфіну № 578 у ред. наказу № 57 від 31.01.2025) — XML, який EBox підписує КЕП власника й подає в ДПС
 * (submitDeclaration; кожне подання власник підтверджує сам — DPS-FILING.md).
 * Формат — стандарт № 729: windows-1251, елементи в порядку XSD без пробілів між ними, ім’я файлу 43 знаки.
 * Схема й формули — TAX-REPORTING.md. Дохід — наростаючим підсумком з 1 січня (чеки ПРРО мінус повернення).
 *
 * Рядки: 05 — дохід 3 % (платник ПДВ), 06 — дохід 5 %, 08 = 05 + 06 (+07), 10 = 05 × 3 %, 11 = 06 × 5 %,
 * 12 = 09 + 10 + 11, 13 — рядок 12 попередньої декларації, 14.1 = 12 − 13, 14 = 14.1;
 * військовий збір: 23 = 08 × 1 %, 24 — рядок 23 попередньої, 25 = 23 − 24. Рядки 07 і 09 (15 %) не заповнюємо.
 */
import { round2 } from '@/lib/utils'

export const DECLARATION_PERIODS = [
  { q: 1, label: 'I квартал', flag: 'H1KV', type: 2, month: 3 },
  { q: 2, label: 'Півріччя', flag: 'HHY', type: 3, month: 6 },
  { q: 3, label: '9 місяців', flag: 'H3KV', type: 4, month: 9 },
  { q: 4, label: 'Рік', flag: 'HY', type: 5, month: 12 },
]

/** Межі наростаючого періоду: з 1 січня до кінця кварталу q (не включно) і з якого дня можна подавати. */
export function declarationRange(year, q) {
  const period = DECLARATION_PERIODS[q - 1]
  const to = new Date(year, period.month, 1)
  return { from: new Date(year, 0, 1), to, period, opensAt: to }
}

/** Дохід через ПРРО за [from, to): бойові чеки продажу мінус повернення (події storeEvents усіх магазинів). */
export function prroIncome(events, from, to) {
  let sum = 0
  for (const e of events) {
    if ((e.type !== 'receipt' && e.type !== 'return') || e.receipt.mode !== 'production') continue
    const t = new Date(e.at).getTime()
    if (t < from.getTime() || t >= to.getTime()) continue
    sum += (e.type === 'return' ? -1 : 1) * e.receipt.total
  }
  return round2(sum)
}

/**
 * Рядки декларації.
 * income — дохід з початку року (ПРРО + інший); rate — 3 або 5; prior12 / prior23 — рядки 12 і 23 попередньої
 * декларації цього року (за I квартал — 0).
 * → { R005G3?, R006G3?, R008G3, R010G3?, R011G3?, R012G3, R013G3, R0141G3, R014G3, R023G3, R024G3, R025G3 }
 */
export function declarationLines({ income, rate, prior12 = 0, prior23 = 0 }) {
  const r08 = round2(income)
  const tax = round2((r08 * rate) / 100)
  const r12 = tax
  const r141 = round2(r12 - prior12)
  const r23 = round2(r08 / 100)
  return {
    ...(rate === 3 ? { R005G3: r08 } : { R006G3: r08 }),
    R008G3: r08,
    ...(rate === 3 ? { R010G3: tax } : { R011G3: tax }),
    R012G3: r12,
    R013G3: round2(prior12),
    R0141G3: r141,
    R014G3: r141,
    R023G3: r23,
    R024G3: round2(prior23),
    R025G3: round2(r23 - prior23),
  }
}

/** Мінімальна зарплата на 1 січня (військовий збір 1–2 групи: × 10 % × місяці) і прожитковий мінімум для працездатних
 * на 1 січня (єдиний податок 1 групи — до 10 % від нього; 2 групи — до 20 % мінімальної зарплати). Закон про бюджет. */
export const MIN_WAGE = { 2023: 6700, 2024: 7100, 2025: 8000, 2026: 8647 }
export const LIVING_WAGE = { 2023: 2684, 2024: 3028, 2025: 3028, 2026: 3328 }
const latest = (table, year) => table[year] ?? table[Math.max(...Object.keys(table).map(Number).filter((y) => y <= year))] ?? table[Math.max(...Object.keys(table).map(Number))]
export const minWageOf = (year) => latest(MIN_WAGE, year)
export const livingWageOf = (year) => latest(LIVING_WAGE, year)
/** База ставки ЄП групи: 1 група — прожитковий мінімум, 2 група — мінімальна зарплата (на 1 січня року). */
export const groupTaxBase = (group, year) => (String(group) === '1' ? livingWageOf(year) : minWageOf(year))
/** Ліміт доходу групи за рік (п. 291.4 ПКУ): 1 група — 167 МЗП, 2 група — 834 МЗП, 3 група — 1167 МЗП (на 1 січня). */
export const incomeLimit = (group, year) => round2(minWageOf(year) * ({ 1: 167, 2: 834, 3: 1167 }[String(group)] ?? 1167))
/** Найбільша ставка ЄП на місяць (місцева рада може встановити меншу): 1 група — 10 % ПМ, 2 група — 20 % МЗП. */
export const maxMonthlyTax = (group, year) => round2(String(group) === '1' ? latest(LIVING_WAGE, year) * 0.1 : minWageOf(year) * 0.2)

/**
 * Рядки річної декларації ФОП 1–2 групи (F0103407).
 * group — '1' | '2'; income — дохід за рік; monthly — єдиний податок на місяць; months — місяців на групі в році
 * (останні months місяців: зареєструвались посеред року — з місяця 13 − months); minWage — МЗП на 1 січня.
 * Розділ II (1 група) / III (2 група): щомісячні авансові внески ЄП по кварталах (R02G1…4 / R03G1…4) і дохід
 * (рядок 01 / 03); рядок 08 — увесь дохід; VIII: рядок 22 — військовий збір МЗП × 10 % × місяці, R08G1…12 — позначки
 * місяців, за які сплачено авансом.
 */
export function annualLines({ group, income, monthly, months = 12, minWage }) {
  const m = Math.min(12, Math.max(0, Math.round(Number(months) || 0)))
  const first = 13 - m // перший місяць на групі
  const g = String(group) === '1' ? '02' : '03'
  const out = {}
  for (let q = 1; q <= 4; q++) {
    const inQuarter = [1, 2, 3].map((k) => (q - 1) * 3 + k).filter((month) => month >= first).length
    out[`R${g}G${q}`] = round2(monthly * inQuarter)
  }
  out[g === '02' ? 'R001G3' : 'R003G3'] = round2(income)
  out.R008G3 = round2(income)
  for (let month = first; month <= 12; month++) out[`R08G${month}`] = 1
  out.R022G3 = round2(minWage * 0.1 * m)
  return out
}

/** Підписи рядків — для перегляду в EBox (той самий список, що йде в XML). */
export const LINE_TITLES = {
  R005G3: ['05', 'Дохід, оподаткований за ставкою 3 %'],
  R006G3: ['06', 'Дохід, оподаткований за ставкою 5 %'],
  R008G3: ['08', 'Загальна сума доходу'],
  R010G3: ['10', 'Податок за ставкою 3 %'],
  R011G3: ['11', 'Податок за ставкою 5 %'],
  R012G3: ['12', 'Податок усього за період'],
  R013G3: ['13', 'Податок з попередньої декларації (рядок 12)'],
  R0141G3: ['14.1', 'Різниця (12 − 13)'],
  R014G3: ['14', 'Податок до сплати'],
  R023G3: ['23', 'Військовий збір 1 % (08 × 1 %)'],
  R024G3: ['24', 'Військовий збір з попередньої декларації (рядок 23)'],
  R025G3: ['25', 'Військовий збір до сплати'],
  // 1–2 група (F0103407)
  ...Object.fromEntries([1, 2, 3, 4].flatMap((q) => [
    [`R02G${q}`, ['II', `1 група: єдиний податок, ${['I', 'II', 'III', 'IV'][q - 1]} квартал`]],
    [`R03G${q}`, ['III', `2 група: єдиний податок, ${['I', 'II', 'III', 'IV'][q - 1]} квартал`]],
  ])),
  R001G3: ['01', 'Дохід 1 групи за рік'],
  R003G3: ['03', 'Дохід 2 групи за рік'],
  R022G3: ['22', 'Військовий збір 1–2 групи (МЗП × 10 % × місяці)'],
}
/** Позначки місяців (R08G1…12) — не суми; у переліку рядків не показуємо. */
export const isMonthFlag = (key) => /^R08G[0-9]+$/.test(key)

/* ---------- реквізити ---------- */

const KVED = /^([0-9]{2})(\.)((([0-9])|([0-9]{2}))|((([0-9]{2}))(\.[0-9])))$/
const STI = /^((3070)|(3[1-5]00)|(9001)|(9191)|(9393)|(9494)|(9900)|(9911)|(9970)|(999[1-9])|(2[0-8][0-9]{2})|(1[0-9]{3})|([1-9][0-9]{2}))$/

/** Що не так із реквізитами: { [поле]: текст } (порожньо — усе гаразд). */
export function detailsProblems(d) {
  const out = {}
  if (!/^[0-9]{10}$/.test(d.tin ?? '')) out.tin = 'РНОКПП — 10 цифр'
  if ((d.name ?? '').trim().split(/\s+/).filter(Boolean).length < 2) out.name = 'Вкажіть прізвище, ім’я та по батькові'
  if (!(d.address ?? '').trim()) out.address = 'Вкажіть податкову адресу'
  if (!(d.stiName ?? '').trim()) out.stiName = 'Вкажіть назву податкової'
  if (!STI.test(String(d.stiCode ?? '').padStart(4, '0')) || !/^[0-9]{3,4}$/.test(d.stiCode ?? '')) out.stiCode = 'Код ДПС — 4 цифри (напр. 2650)'
  const kveds = (d.kveds ?? []).filter((k) => k.code.trim() || k.name.trim())
  if (kveds.length === 0) out.kveds = 'Додайте хоча б один КВЕД'
  else if (kveds.some((k) => !KVED.test(k.code.trim()) || !k.name.trim())) out.kveds = 'КВЕД: код у вигляді 47.11 і назва'
  if (d.phone && !/^\+380[0-9]{9}$/.test(d.phone.replace(/[\s()-]/g, ''))) out.phone = 'Телефон: +380 і 9 цифр'
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) out.email = 'Неправильна пошта'
  return out
}

/** «Іван ІВАНЕНКО» з «Іваненко Іван Іванович» — рядок підпису (власне ім’я та прізвище). */
export function signatureName(fullName) {
  const words = fullName.trim().split(/\s+/)
  if (words.length === 1) return words[0].toLocaleUpperCase('uk')
  return `${words[1]} ${words[0].toLocaleUpperCase('uk')}`
}

/* ---------- XML ---------- */

// у тексті елементів — лише & < > (лапки й апостроф лишаються як є, як у зразках ДПС)
const esc = (text) => String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
const ddmmyyyy = (d) => `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`
const tag = (name, value, attrs = '') => `<${name}${attrs}>${esc(value)}</${name}>`
const money = (v) => round2(v).toFixed(2)

/**
 * XML декларації (рядок) та ім’я файлу.
 * details — { tin, name, address, stiName, stiCode, kveds: [{ code, name }], email?, phone?, employees? }
 */
// порядок рядків — як у XSD (DBody), однаковий для F0103309 і F0103407
const LINE_ORDER = [
  'R02G1', 'R02G2', 'R02G3', 'R02G4', 'R001G3', 'R002G3', 'R03G1', 'R03G2', 'R03G3', 'R03G4', 'R003G3', 'R004G3',
  'R005G3', 'R006G3', 'R007G3', 'R008G3', 'R009G3', 'R010G3', 'R011G3', 'R012G3', 'R013G3', 'R0141G3', 'R0142G3', 'R014G3',
  ...Array.from({ length: 12 }, (_, i) => `R08G${i + 1}`),
  'R022G3', 'R023G3', 'R024G3', 'R025G3',
]
export const FORMS = {
  F0103309: { sub: '033', ver: '9' },
  F0103407: { sub: '034', ver: '7' },
}

export function declarationXml({ details, year, q, lines, form = 'F0103309', filled = new Date() }) {
  const period = DECLARATION_PERIODS[q - 1]
  const spec = FORMS[form]
  const sti = String(details.stiCode).padStart(4, '0')
  const cReg = Number(sti.slice(0, 2))
  const cRaj = Number(sti.slice(2))
  const kveds = details.kveds.filter((k) => k.code.trim())
  const fill = ddmmyyyy(filled)
  const phone = details.phone ? details.phone.replace(/[\s()-]/g, '') : ''

  const head = [
    tag('TIN', details.tin),
    tag('C_DOC', 'F01'),
    tag('C_DOC_SUB', spec.sub),
    tag('C_DOC_VER', spec.ver),
    tag('C_DOC_TYPE', '0'),
    tag('C_DOC_CNT', '1'),
    tag('C_REG', cReg),
    tag('C_RAJ', cRaj),
    tag('PERIOD_MONTH', period.month),
    tag('PERIOD_TYPE', period.type),
    tag('PERIOD_YEAR', year),
    tag('C_STI_ORIG', Number(sti)),
    tag('C_DOC_STAN', '1'),
    tag('D_FILL', fill),
    tag('SOFTWARE', 'EBox'),
  ].join('')

  const body = [
    tag('HZ', '1'),
    tag(period.flag, '1'),
    tag('HZY', year),
    tag('HSTI', details.stiName.trim()),
    tag('HNAME', details.name.trim().replace(/^ФОП\s+/i, '')),
    tag('HLOC', details.address.trim()),
    details.email ? tag('HEMAIL', details.email.trim()) : '',
    phone ? tag('HTEL', phone) : '',
    tag('HTIN', details.tin),
    tag('HNACTL', Math.max(0, Math.floor(Number(details.employees) || 0))),
    ...kveds.map((k, i) => tag('T1RXXXXG1S', k.code.trim(), ` ROWNUM="${i + 1}"`)),
    ...kveds.map((k, i) => tag('T1RXXXXG2S', k.name.trim(), ` ROWNUM="${i + 1}"`)),
    ...LINE_ORDER.filter((key) => key in lines).map((key) => tag(key, isMonthFlag(key) ? '1' : money(lines[key]))),
    tag('HFILL', fill),
    tag('HBOS', signatureName(details.name.replace(/^ФОП\s+/i, ''))),
  ].join('')

  const xml =
    '<?xml version="1.0" encoding="windows-1251"?>' +
    `<DECLAR xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="${form}.xsd">` +
    `<DECLARHEAD>${head}</DECLARHEAD><DECLARBODY>${body}</DECLARBODY></DECLAR>`

  // ім’я за стандартом № 729: C_REG C_RAJ TIN F01 033|034 09|07 STAN TYPE CNT PERIOD_TYPE MONTH YEAR C_STI_ORIG
  const fileName =
    `${String(cReg).padStart(2, '0')}${String(cRaj).padStart(2, '0')}${details.tin.padStart(10, '0')}${form}` +
    `1${'00'}${'0000001'}${period.type}${String(period.month).padStart(2, '0')}${year}${sti}.xml`
  return { xml, fileName }
}

/* ---------- перегляд на A4 ---------- */

const htmlEsc = (text) =>
  String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const uah = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const shortDate = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Тип декларації (C_DOC_TYPE): 0 — звітна, 1 — звітна нова, 2 — уточнююча. */
export const DECLARATION_TYPES = { 0: 'Звітна', 1: 'Звітна нова', 2: 'Уточнююча' }

/** «Дохід за способом оплати» на A4: чеки (готівка / картка / інші форми) і оплати на рахунок без чека; немає даних — нічого. */
function incomeTable(income) {
  if (!income) return ''
  const rows = [
    ['Чеки (Z-звіти ПРРО)', income.receipts, true],
    ['— готівка', income.cash],
    ['— картка', income.card],
    ['— інші форми оплати в чеках (переказ тощо)', income.other],
    ['На розрахунковий рахунок без чека', income.account, true],
    ['Увесь дохід', (income.receipts ?? 0) + (income.account ?? 0), true],
  ].filter(([, v, always]) => v != null && (always || Math.abs(v) >= 0.01))
  return `<h2>Дохід за способом оплати</h2>
  <table><tbody>${rows.map(([label, v, bold]) => `<tr><td${bold ? ' style="font-weight:700"' : ''}>${htmlEsc(label)}</td><td class="r" style="width:35mm">${uah.format(v)}</td></tr>`).join('')}</tbody></table>`
}

/** Сформована декларація (запис історії звітів) на A4 — для перегляду й друку. */
export function declarationHtml(record) {
  const d = record.declaration
  const details = d.details
  const period = DECLARATION_PERIODS[d.q - 1]
  const form = d.form ?? 'F0103309'
  const rows = Object.entries(d.lines)
    .filter(([key]) => LINE_TITLES[key] && !isMonthFlag(key))
    .map(([key, value]) => `<tr><td>${LINE_TITLES[key][0]}</td><td>${htmlEsc(LINE_TITLES[key][1])}</td><td class="r">${uah.format(value)}</td></tr>`)
    .join('')
  const kveds = details.kveds.filter((k) => k.code.trim()).map((k) => `${htmlEsc(k.code)} — ${htmlEsc(k.name)}`).join('<br>')
  const status = record.dps
    ? `Подано ${record.filedAt ? shortDate.format(new Date(record.filedAt)) : ''}${record.dps.nreg ? ` · реєстраційний № ${htmlEsc(record.dps.nreg)}` : ''}${record.dps.status ? ` · ${htmlEsc(record.dps.status)}` : ''}`
    : record.filedAt
      ? `Подано ${shortDate.format(new Date(record.filedAt))}${record.filedBy ? ` (${htmlEsc(record.filedBy)})` : ''}`
      : 'Сформовано — ще не подано'
  const fromCabinet = record.source === 'cabinet'
  const typeLabel = DECLARATION_TYPES[d.type] ?? ''
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>Декларація ${form} — ${htmlEsc(period.label)} ${d.year}</title>
<style>
  @page { size: A4; margin: 15mm; }
  * { box-sizing: border-box; margin: 0; }
  html, body { background: #fff; }
  body { width: 180mm; font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 9.5pt; line-height: 1.35; display: flex; flex-direction: column; gap: 4mm; }
  @media screen { body { width: 210mm; padding: 15mm; } }
  h1 { font-size: 14pt; } h2 { font-size: 11pt; margin-top: 2mm; }
  .muted { color: #444; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 0.3mm solid #000; padding: 1mm 1.6mm; text-align: left; vertical-align: top; }
  th { background: #eee; font-weight: 700; width: 45mm; }
  .r { text-align: right; white-space: nowrap; }
</style></head><body>
  <h1>Податкова декларація платника єдиного податку — ${form === 'F0103407' ? `ФОП ${d.group ?? '1–2'} групи` : 'ФОП 3 групи'} (${form})${typeLabel ? ` · ${typeLabel.toLocaleLowerCase('uk')}` : ''}</h1>
  <p><b>Період:</b> ${htmlEsc(period.label)} ${d.year} &nbsp;·&nbsp; ${form === 'F0103407' ? (d.monthly ? `<b>Єдиний податок:</b> ${uah.format(d.monthly)} грн на місяць` : '') : `<b>Ставка:</b> ${d.rate} %`} &nbsp;·&nbsp; <b>Стан:</b> ${htmlEsc(status)}</p>
  <table><tbody>
    <tr><th>Платник</th><td>${htmlEsc(details.name)}</td></tr>
    <tr><th>РНОКПП</th><td>${htmlEsc(details.tin)}</td></tr>
    <tr><th>Податкова адреса</th><td>${htmlEsc(details.address)}</td></tr>
    <tr><th>Податкова (ДПС)</th><td>${htmlEsc(details.stiName)} · код ${htmlEsc(details.stiCode)}</td></tr>
    <tr><th>КВЕД</th><td>${kveds}</td></tr>
  </tbody></table>
  ${incomeTable(d.income)}
  <h2>Рядки декларації</h2>
  <table><thead><tr><th style="width:14mm">Рядок</th><th style="width:auto">Показник</th><th class="r" style="width:35mm">Сума, грн</th></tr></thead><tbody>${rows}</tbody></table>
  <p class="muted">${fromCabinet ? 'Дані — з кабінету ДПС' : `Сформовано в EBox ${htmlEsc(shortDate.format(new Date(record.createdAt)))}${record.createdBy ? ` · ${htmlEsc(record.createdBy)}` : ''}`}</p>
</body></html>`
}

/* ---------- windows-1251 ---------- */

const CP1251 = (() => {
  const map = new Map()
  for (let i = 0; i < 64; i++) map.set(0x0410 + i, 0xc0 + i) // А…я
  const extra = {
    0x0401: 0xa8, 0x0451: 0xb8, 0x0404: 0xaa, 0x0454: 0xba, 0x0406: 0xb2, 0x0456: 0xb3, 0x0407: 0xaf, 0x0457: 0xbf,
    0x0490: 0xa5, 0x0491: 0xb4, 0x2019: 0x92, 0x2018: 0x91, 0x201c: 0x93, 0x201d: 0x94, 0x00ab: 0xab, 0x00bb: 0xbb,
    0x2014: 0x97, 0x2013: 0x96, 0x2116: 0xb9, 0x2026: 0x85, 0x00a0: 0xa0,
  }
  for (const [u, b] of Object.entries(extra)) map.set(Number(u), b)
  return map
})()

/** Текст у байти windows-1251 (невідомий знак — «?»; ʼ → ’). */
export function encode1251(text) {
  const out = new Uint8Array(text.length)
  let n = 0
  for (const ch of text.replace(/ʼ/g, '’')) {
    const code = ch.codePointAt(0)
    out[n++] = code < 0x80 ? code : CP1251.get(code) ?? 0x3f
  }
  return out.slice(0, n)
}

/** Знаки, яких немає у windows-1251 (щоб попередити до збереження). */
export const unsupportedChars = (text) => [...new Set([...text.replace(/ʼ/g, '’')].filter((ch) => ch.codePointAt(0) >= 0x80 && !CP1251.has(ch.codePointAt(0))))]

/* ---------- дані з Електронного кабінету ДПС ---------- */

/**
 * Реквізити платника з кабінету ДПС (сервер EBox підписує запит ключем КЕП власника; лише читання):
 * → { tin, name, address, stiName, stiCode, group, vatPayer, kveds: [{ code, name }] } (порожні — не знайшли).
 */
export async function fetchPayerCard(networkId) {
  const { apiFetch } = await import('@/lib/api')
  const { getAuthSnapshot, getAccountToken } = await import('@/lib/auth')
  const user = getAuthSnapshot()?.currentUser
  const token = user ? getAccountToken(user.id) : null
  if (!token) throw new Error('Увійдіть в акаунт EBox')
  const { card } = await apiFetch('/api/tax/payer-card', { token, body: { networkId } })
  return card
}

/**
 * Подати декларацію в ДПС через сервер EBox (підпис ключем КЕП власника на сервері, DPS-FILING.md).
 * dryRun — лише зібрати й перевірити (нічого не надсилає); confirm — людина натиснула «Подати в ДПС».
 * → { sent, status: 'OK' | 'ERROR_…' | 'DRY_RUN', message, id, kvt1, kvtList }
 */
export async function submitDeclaration({ networkId, xml, fileName, dryRun = false, confirm = false }) {
  const { apiFetch } = await import('@/lib/api')
  const { getAuthSnapshot, getAccountToken } = await import('@/lib/auth')
  const user = getAuthSnapshot()?.currentUser
  const token = user ? getAccountToken(user.id) : null
  if (!token) throw new Error('Увійдіть в акаунт EBox')
  const bytes = encode1251(xml)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return apiFetch('/api/tax/submit', {
    token,
    body: { networkId, fileName, xmlBase64: btoa(binary), dryRun, ...(confirm ? { confirm: 'ПОДАТИ' } : {}) },
  })
}

/**
 * Подані декларації ЄП з Електронного кабінету ДПС (будь-якою програмою; ключ КЕП власника, лише читання).
 * → [{ id, year, q, type, filedAt, nreg, status, declaration: { year, q, rate, lines, details, xml } | null }]
 */
export async function fetchFiledDeclarations(networkId, known = []) {
  const { apiFetch } = await import('@/lib/api')
  const { getAuthSnapshot, getAccountToken } = await import('@/lib/auth')
  const user = getAuthSnapshot()?.currentUser
  const token = user ? getAccountToken(user.id) : null
  if (!token) throw new Error('Увійдіть в акаунт EBox')
  const { filed } = await apiFetch('/api/tax/filed', { token, body: { networkId, known } })
  return filed
}

/**
 * Дохід за Z-звітами УСІХ ПРРО платника з фіскального сервера ДПС (каси EBox, ПРРО в терміналі банку тощо).
 * Сервер читає з ДПС частинами (закриті зміни кешує) — питаємо, доки done. onProgress({ shifts, read }).
 * → { registrars: [{ fiscal, name, object }], zreps: [{ registrar, date 'YYYY-MM-DD', realiz, ret }], open: [{ registrar, realiz, ret }], errors }
 */
export async function fetchDpsIncome(networkId, year, onProgress) {
  const { apiFetch } = await import('@/lib/api')
  const { getAuthSnapshot, getAccountToken } = await import('@/lib/auth')
  const user = getAuthSnapshot()?.currentUser
  const token = user ? getAccountToken(user.id) : null
  if (!token) throw new Error('Увійдіть в акаунт EBox')
  for (let i = 0; i < 40; i++) {
    const reply = await apiFetch('/api/tax/prro-income', { token, body: { networkId, year } })
    onProgress?.(reply.progress)
    if (reply.done) return reply
  }
  throw new Error('ДПС віддає Z-звіти надто довго — спробуйте ще раз пізніше')
}

/** Дохід за Z-звітами ДПС за [from, to): продажі мінус повернення (+ відкриті зміни, якщо період іде зараз). */
export function dpsIncomeFor(data, from, to) {
  if (!data) return null
  const f = toDateKey(from)
  const t = toDateKey(to)
  const byRegistrar = new Map()
  const add = (fiscal, z) => {
    const r = byRegistrar.get(fiscal) ?? { income: 0, cash: 0, card: 0, sales: 0, returns: 0 }
    r.income = round2(r.income + z.realiz - z.ret)
    r.sales = round2(r.sales + z.realiz)
    r.returns = round2(r.returns + z.ret)
    r.cash = round2(r.cash + (z.cash ?? 0))
    r.card = round2(r.card + (z.card ?? 0))
    byRegistrar.set(fiscal, r)
  }
  for (const z of data.zreps) if (z.date >= f && z.date < t) add(z.registrar, z)
  if (new Date() < to) for (const o of data.open ?? []) add(o.registrar, o)
  const empty = { income: 0, cash: 0, card: 0, sales: 0, returns: 0 }
  const registrars = data.registrars.map((r) => ({ ...r, ...(byRegistrar.get(r.fiscal) ?? empty) }))
  return { total: round2(registrars.reduce((a, r) => a + r.income, 0)), registrars }
}
const toDateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
