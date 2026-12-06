/**
 * Чеки для друку й вікна чека — за Положенням про форму та зміст розрахункових документів
 * (наказ Мінфіну від 21.01.2016 № 13, ред. наказу № 601 від 22.11.2024) і Вимогами до ПРРО (п. 17 —
 * Z-звіт). Реквізити йдуть у порядку Положення:
 *   1   найменування суб’єкта господарювання;
 *   2–3 назва й адреса господарської одиниці;
 *   4–5 «ПН <ІПН>» (платник ПДВ) або «ІД <податковий номер>» (неплатник ПДВ);
 *   6   кількість × ціна; 8 — артикул (штрихкод); 11 — назва товару, вартість;
 *   18  форма оплати («ГОТІВКА» / «БЕЗГОТІВКОВА») і сума з валютою; 19 — засіб оплати («Платіжна картка», праворуч —
 *       платіжна система з термінала, напр. VISA; без термінала — лише назва);
 *   20  «СУМА»; п. 9 — готівка, сума не кратна 10 коп.: «Заокруглення» → «До сплати» (рядки 23–24);
 *   25  решта (лише готівка; перед нею — скільки отримано);
 *   26  «ЧЕК № <фіскальний номер>»; 27 — дата й час;
 *   29  QR-код для перевірки чека в кабінеті ДПС;
 *   31  режим роботи ПРРО, в якому створено чек: «ОНЛАЙН» / «ОФЛАЙН» — ЗАВЖДИ (і в тестовому);
 *   32  «КОНТРОЛЬНЕ ЧИСЛО» — лише чек, створений офлайн; 33 — заводського номера ПРРО немає;
 *   34  «ФН ПРРО <фіскальний номер каси>»; 35 — «ФІСКАЛЬНИЙ ЧЕК» і назва програми.
 * Видатковий чек (розд. III) — ті самі реквізити; унизу «ВИДАТКОВИЙ ЧЕК» і назва програми.
 * Суми — з валютою («грн»). Тестовий режим каси — чек не фіскальний: позначка під продавцем,
 * без QR і фіскального номера.
 * place — реквізити продавця з receiptPlace() (lib/prro.js); place.layout — шаблон чека мережі
 * (lib/receipt-layout.js): папір і шрифт + блоки в порядку друку (обов’язкові реквізити — завжди,
 * «Фіскальні дані» — останні). Кожен блок загорнутий у <div data-block="<id блока>"> —
 * конструктор чека підсвічує вибраний і відкриває його натисканням.
 */
import qrcode from 'qrcode-generator'

import { googleFontsUrl } from '@/lib/google-fonts'
import { escapeHtml, getPrinterSettings, printHtml } from '@/lib/printers'
import { UNITS } from '@/lib/products'
import { phoneLabel } from '@/lib/customers'
import { receiptUrl } from '@/lib/ereceipt'
import { normalizeReceiptLayout, TEXT_SIZES } from '@/lib/receipt-layout'
import { receiptParts, serviceTotals, shiftNumberOf, shiftTotals } from '@/lib/shifts'
import { receiptTaxes, sumTaxes, VAT_RATES, vatKey } from '@/lib/vat'
import { round2 } from '@/lib/utils'
import { qtyFormat as qty } from '@/lib/format'

/** Назва програми (виробника) — останній рядок фіскального чека. */
const SOFTWARE = 'EBox'

const money2 = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dateFmt = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const at = (iso) => {
  const date = new Date(iso ?? Date.now())
  return `${dateFmt.format(date)} ${timeFmt.format(date)}`
}
const pad = (n) => String(n).padStart(2, '0')
/** Сума з валютою (Положення № 13: суми зазначаються з валютою) — «1 234,50 грн». */
/** Тестова каса (порожній режим — тестова, як до трьох положень); вимкнена й робоча — ні. */
const isTestMode = (mode) => mode !== 'production' && mode !== 'off'

const uah = (value) => `${money2.format(Math.round((value ?? 0) * 100) / 100)} грн`
/** Вид часткової сплати (receipt.partPay.kind) — рядком над СУМОЮ. */
const PART_LABEL = { prepay: 'ПЕРЕДОПЛАТА', next: 'ЧЕРГОВА СПЛАТА', final: 'ОСТАТОЧНИЙ РОЗРАХУНОК' }
const signed = (value) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${uah(Math.abs(value))}`

/**
 * Посилання для QR-коду (перевірка чека в Електронному кабінеті ДПС, Положення № 13, рядок 29): mac — геш документа, лише чек,
 * створений ПРРО офлайн; ФН чека, ФН ПРРО, дата, час, сума. Лише для фіскальних чеків (бойовий режим, є фіскальний номер від ДПС).
 */
export function checkUrl(receipt, prroFiscalNumber) {
  if (receipt.mode !== 'production' || !receipt.fiscalNumber || !prroFiscalNumber) return null
  const d = new Date(receipt.createdAt)
  const date = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  const sum = (receipt.total ?? 0).toFixed(2)
  const mac = receipt.offline && receipt.mac ? `mac=${encodeURIComponent(receipt.mac)}&` : ''
  return `https://cabinet.tax.gov.ua/cashregs/check?${mac}id=${encodeURIComponent(receipt.fiscalNumber)}&fn=${encodeURIComponent(prroFiscalNumber)}&date=${date}&time=${time}&sm=${sum}`
}

/** «Локальний №» — лише нефіскального документа (тестовий, без ДПС); номер документа ПРРО, а старі — номер EBox. */
const localNo = (doc) => {
  const n = doc.localNumber ?? doc.number
  return n != null && n !== '' ? row('Локальний №', escapeHtml(String(n))) : null
}

const row = (left, right, cls = '') => `<div class="row ${cls}"><span>${left}</span><span>${right}</span></div>`

/**
 * Реквізити безготівкової оплати з банківського термінала (receipt.card, lib/terminal.js): платіжна система, ЕПЗ
 * (маскований номер картки), код авторизації, RRN, термінал, еквайр, торговець, вид операції. Порожні — не друкуються.
 */
const cardRows = (card, isReturn) =>
  [
    ['ЕПЗ', card.pan],
    ['Код авторизації', card.authCode],
    ['RRN', card.rrn],
    ['Термінал', card.terminalId],
    ['Еквайр', card.acquirer || card.bank],
    ['Торговець', card.merchant],
    ['Операція', isReturn ? 'Повернення' : 'Оплата'],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => row(label, escapeHtml(String(value))))

/** Блок чека (обгортка для конструктора); порожній — не виводиться. */
const wrap = (id, items) => {
  const inner = items.filter(Boolean).join('')
  return inner ? `<div class="blk" data-block="${escapeHtml(id)}">${inner}</div>` : null
}

export const layoutOf = (place) => normalizeReceiptLayout(place?.layout ?? {})

const sizeEm = (size) => TEXT_SIZES.find((s) => s.value === size)?.factor ?? 1

/** Реквізити продавця: суб’єкт → ГО → адреса → ПН/ІД (рядки 1–5). */
function sellerLines(place, align = 'center') {
  return [
    place.subject && `<div class="${align} bold">${escapeHtml(place.subject)}</div>`,
    place.unitName && `<div class="${align}">${escapeHtml(place.unitName)}</div>`,
    place.address && `<div class="${align}">${escapeHtml(place.address)}</div>`,
    place.taxLine && `<div class="${align}">${escapeHtml(place.taxLine)}</div>`,
  ]
}

/** Шапка Z-звіту: продавець і (тестовий режим) позначка. */
function header(place, testMode, testText) {
  return [wrap('seller', sellerLines(place)), testMode && `<div class="center bold">${testText}</div>`]
}

/**
 * Підвал фіскального документа: режим роботи «ОНЛАЙН» / «ОФЛАЙН» (рядок 31, завжди) →
 * «КОНТРОЛЬНЕ ЧИСЛО» (рядок 32, лише офлайн) → «ФН ПРРО» (34) → назва документа і програми (35).
 * doc — чек або Z-звіт: offline, controlNumber (документ створено в офлайн режимі ПРРО, lib/fiscal).
 */
function fiscalTail(place, doc, title) {
  return [
    // режим роботи з ДПС — лише для документів, що йдуть у ДПС (не для бойової каси без ДПС)
    !doc?.unfiscal && `<div class="center">${doc?.offline ? 'ОФЛАЙН' : 'ОНЛАЙН'}</div>`,
    doc?.offline && doc.controlNumber && `<div class="center">КОНТРОЛЬНЕ ЧИСЛО ${escapeHtml(doc.controlNumber)}</div>`,
    // нефіскальний документ (вимкнена каса, без ДПС) — без «ФН ПРРО»: щоб не скидався на фіскальний чек
    !doc?.unfiscal && place.fiscalNumber && `<div class="center">ФН ПРРО ${escapeHtml(place.fiscalNumber)}</div>`,
    `<div class="center bold">${title}</div>`,
    `<div class="center muted">${SOFTWARE}</div>`,
  ]
}

function footer(place, doc, title) {
  return [wrap('fiscal', fiscalTail(place, doc, title))]
}

/**
 * Чекова стрічка (ширина з шаблону, висота за вмістом): шрифт із шаблону —
 * лише відкриті шрифти Google, без системних запасних; розмір у px, поля збоку й відступ знизу в мм,
 * лінія-роздільник — пунктир / суцільна / крапки.
 */
function tapeHtml(title, parts, layout = normalizeReceiptLayout()) {
  const width = layout.width
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${googleFontsUrl([{ family: layout.font, weights: layout.fontWeights }])}">
<style>
  @page { size: ${width}mm auto; margin: 0; }
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${width}mm; }
  body { padding: 3mm ${layout.margin}mm ${layout.feed}mm; font-family: '${layout.font}';
         color: #000; background: #fff; font-size: ${layout.fontSize}px; line-height: 1.35;
         display: flex; flex-direction: column; gap: 1.2mm; }
  .blk { display: flex; flex-direction: column; gap: 0.4mm; }
  .logo { display: block; height: auto; max-width: 100%; margin: 0 auto; }
  .text { white-space: pre-line; overflow-wrap: anywhere; }
  .left { text-align: left; }
  .center { text-align: center; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .big { font-size: 1.45em; font-weight: 700; }
  .muted { color: #333; }
  .row { display: flex; justify-content: space-between; gap: 2mm; }
  .row span:last-child { text-align: right; white-space: nowrap; }
  .line { display: flex; flex-direction: column; gap: 0.2mm; }
  .line + .line { margin-top: 1mm; }
  .qr { align-self: center; width: min(32mm, 55%); }
  .qr svg { width: 100%; height: auto; display: block; }
  hr { border: 0; border-top: 1px ${layout.separator} #000; }
</style></head><body>
${parts.filter(Boolean).join('\n')}
</body></html>`
}

/** Рядок податку чека: «ПДВ А 20%» → податок; звільнені від ПДВ — «Без ПДВ Д» → обіг. */
function taxRow(t) {
  return t.exempt ? row(`Без ПДВ ${t.letter}`, uah(t.sourceSum)) : row(`ПДВ ${t.letter} ${t.prc}%`, uah(t.sum))
}

/** QR-код як SVG: рівень корекції M, розмір — автоматично, «тиха зона» 4 модулі (за стандартом QR). */
export function qrSvg(text) {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  return qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true })
}

/**
 * Фіскальний чек продажу (ФКЧ-1) або видатковий чек повернення (ФКЧ-2) — блоки в порядку шаблону.
 * receipt — як у lib/shifts; place — receiptPlace().
 */
export function receiptHtml(receipt, place = {}) {
  const isReturn = receipt.type === 'return'
  const testMode = isTestMode(receipt.mode)
  // вимкнена каса або чек не зареєстровано в ДПС — не «фіскальний»
  const unfiscal = !testMode && !receipt.fiscalNumber
  const layout = layoutOf(place)
  const pay = receipt.payments ?? {}
  const parts = receiptParts(receipt)
  const title = isReturn ? 'ВИДАТКОВИЙ ЧЕК' : 'ФІСКАЛЬНИЙ ЧЕК'
  const number = receipt.fiscalNumber ?? receipt.number ?? ''
  const url = checkUrl(receipt, place.fiscalNumber)
  // нефіскальний чек (тестовий, без ДПС) — свій QR: сторінка чека на сайті EBox (#/r/<publicId>, lib/ereceipt), з підписом,
  // щоб не сплутати з QR податкової (власник 2026-12-06: «можно добавить наш код который будет вести на сайт с чеком»)
  const siteUrl = !receipt.fiscalNumber && receipt.publicId && !place.publicView ? receiptUrl(receipt.publicId) : null

  const render = {
    logo: (b) => layout.logo && `<img class="logo" style="width:${b.width}%" src="${escapeHtml(layout.logo)}" alt="">`,
    storeName: (b) => {
      const text = (b.text || place.storeName || place.unitName || '').trim()
      return (
        text &&
        `<div class="text ${b.align}${b.bold ? ' bold' : ''}" style="font-size:${sizeEm(b.size)}em">${escapeHtml(text)}</div>`
      )
    },
    seller: (b) =>
      [
        ...sellerLines(place, b.align),
        // тестовий режим і повернення — одразу під продавцем
        testMode && `<div class="center bold">ТЕСТОВИЙ НЕФІСКАЛЬНИЙ ДОКУМЕНТ</div>`,
        unfiscal && `<div class="center bold">НЕФІСКАЛЬНИЙ ДОКУМЕНТ · БЕЗ ДПС</div>`,
        isReturn && '<div class="center bold">ПОВЕРНЕННЯ</div>',
        isReturn &&
          receipt.refundOf &&
          `<div class="center">до чека № ${escapeHtml(receipt.refundOf.fiscalNumber ?? receipt.refundOf.number)}</div>`,
      ]
        .filter(Boolean)
        .join(''),
    cashier: () =>
      [
        receipt.cashierName && row('Касир', escapeHtml(receipt.cashierName)),
        // «Продавець» у чеку не друкуємо (власник 2026-12-04: «зачем в чеке продавец, если он не официально работает — будут вопросы
        // у налоговой»): у чеку лише офіційний касир зміни, як у ДПС (CASHIER). Хто продав — лишається в «Чеках» і звітах EBox
        place.registrarName && row('Каса', escapeHtml(place.registrarName)),
      ]
        .filter(Boolean)
        .join(''),
    lines: (b) =>
      (receipt.lines ?? [])
        .map((l) => {
          const unit = escapeHtml(UNITS[l.unit]?.short ?? '')
          const sum = uah(Math.round((l.price ?? 0) * l.quantity * 100) / 100)
          // артикул (рядок 8) і штрихкод — як налаштовано в блоці «Товари»
          const ids = [
            b.showSku && l.sku && `Арт. ${escapeHtml(l.sku)}`,
            b.showCode && l.code && `ШК ${escapeHtml(l.code)}`,
          ].filter(Boolean)
          // старі чеки з унікальними номерами (прибрано 2026-12-01): копія — як оригінал, кожен номер рядком під назвою
          const serials = (Array.isArray(l.serials) ? l.serials : []).filter((x) => x?.value).map((x) => `<div class="muted">${escapeHtml(x.name)}: ${escapeHtml(x.value)}</div>`).join('')
          return `<div class="line"><div${b.boldName ? ' class="bold"' : ''}>${escapeHtml(l.name)}</div>${
            ids.length ? `<div class="muted">${ids.join(' · ')}</div>` : ''
          }${serials}${row(`${qty.format(l.quantity)} ${unit} × ${uah(l.price ?? 0)}`, receipt.vatPayer ? `${sum} ${VAT_RATES[vatKey(l.vat)].letter}` : sum)}${
            // знижка позиції на касі — рядком під нею
            Number(l.discount) > 0 ? row('Знижка', `−${uah(l.discount)}`) : ''
          }</div>`
        })
        .join(''),
    // знижки: сума без знижок → «ЗНИЖКА» (на касі) → «ЗНИЖКА (бонуси)» → СУМА до сплати
    total: (b) =>
      [
        receipt.discount > 0 && row('Сума', uah(receipt.subtotal ?? receipt.total)),
        receipt.manualDiscount > 0 && row('ЗНИЖКА', `−${uah(receipt.manualDiscount)}`),
        round2(receipt.discount - (receipt.manualDiscount ?? 0)) > 0 && row('ЗНИЖКА (бонуси)', `−${uah(round2(receipt.discount - (receipt.manualDiscount ?? 0)))}`),
        // часткова сплата відкладеного кошика: сума замовлення, раніше внесене, ця частина (СУМА) і що лишилось
        ...(receipt.partPay
          ? [
              row('СУМА ЗАМОВЛЕННЯ', uah(receipt.partPay.order)),
              receipt.partPay.paid > 0 && row('Раніше сплачено', uah(receipt.partPay.paid)),
              row(PART_LABEL[receipt.partPay.kind] ?? 'Часткова сплата', ''),
            ]
          : []),
        row('СУМА', uah(receipt.total ?? 0), b.big ? 'big' : 'bold'),
        receipt.partPay && receipt.partPay.kind !== 'final' && !isReturn && row('Залишок до сплати', uah(round2(receipt.partPay.order - receipt.partPay.paid - (receipt.total ?? 0)))),
        // платник ПДВ: податок за кожною ставкою (літера як біля товарів), звільнені — обіг
        ...(receipt.vatPayer ? receiptTaxes(receipt.lines, receipt.discount ?? 0).map(taxRow) : []),
      ]
        .filter(Boolean)
        .join(''),
    payment: () =>
      [
        // готівка, сума не кратна 10 коп. (п. 9): «Заокруглення» → «До сплати» (рядки 23–24)
        pay.rounding ? row('Заокруглення', signed(pay.rounding)) : null,
        pay.rounding ? row(isReturn ? 'До видачі' : 'До сплати', uah(round2((receipt.total ?? 0) + pay.rounding)), 'bold') : null,
        // форма оплати з сумою (18) і засіб оплати (19); отримано й решта — для готівки (25)
        parts.card > 0 && row('БЕЗГОТІВКОВА', uah(parts.card)),
        parts.card > 0 && row('Платіжна картка', escapeHtml(String(receipt.card?.paymentSystem ?? ''))),
        ...(parts.card > 0 && receipt.card ? cardRows(receipt.card, isReturn) : []),
        parts.cash > 0 && row('ГОТІВКА', uah(parts.cash)),
        !isReturn && pay.change > 0 && row('Отримано', uah(pay.received)),
        !isReturn && pay.change > 0 && row('РЕШТА', uah(pay.change)),
      ]
        .filter(Boolean)
        .join(''),
    // покупець і бонуси (бонусна програма мережі): нараховано / списано → залишок
    bonuses: () => {
      if (!receipt.customer) return ''
      const bonus = receipt.bonus ?? {}
      const bonusText = (value) => money2.format(Math.round((value ?? 0) * 100) / 100)
      return [
        '<div class="center bold">БОНУСИ</div>',
        // покупець: ім’я та прізвище (якщо є) і повний номер телефону
        receipt.customer.name && row('Покупець', escapeHtml(receipt.customer.name)),
        receipt.customer.phone && row('Телефон', phoneLabel(receipt.customer.phone)),
        isReturn && bonus.restored > 0 && row('Повернено', `+${bonusText(bonus.restored)}`),
        isReturn
          ? bonus.withdrawn > 0 && row('Списано', `−${bonusText(bonus.withdrawn)}`)
          : row('Нараховано', bonusText(bonus.accrued)),
        !isReturn && bonus.spent > 0 && row('Списано', `−${bonusText(bonus.spent)}`),
        row('Залишок бонусів', bonusText(bonus.balance), 'bold'),
      ]
        .filter(Boolean)
        .join('')
    },
    text: (b) => {
      const text = b.text?.trim()
      return (
        text &&
        `<div class="text ${b.align}${b.bold ? ' bold' : ''}" style="font-size:${sizeEm(b.size)}em">${escapeHtml(text)}</div>`
      )
    },
    separator: () => '<hr>',
    fiscal: () =>
      [
        // фіскальний чек — «ЧЕК №» (фіскальний номер, рядок 26 Положення № 13); «Локального №» на ньому немає — серед 35 реквізитів
        // його нема. Нефіскальний (тестовий, без ДПС) — лише «Локальний №»: «ЧЕК №» означає фіскальний (власник 2026-12-06)
        receipt.fiscalNumber ? row('ЧЕК №', escapeHtml(receipt.fiscalNumber)) : localNo(receipt),
        row('Дата, час', at(receipt.createdAt)),
        url && `<div class="qr">${qrSvg(url)}</div>`,
        siteUrl && `<div class="qr">${qrSvg(siteUrl)}</div><div class="center">Чек на сайті EBox</div>`,
        ...fiscalTail(place, unfiscal ? { unfiscal: true } : receipt, testMode ? `${title} · ТЕСТОВИЙ` : unfiscal ? (isReturn ? 'ЧЕК ПОВЕРНЕННЯ · НЕ ФІСКАЛЬНИЙ' : 'ЧЕК · НЕ ФІСКАЛЬНИЙ') : title),
      ]
        .filter(Boolean)
        .join(''),
  }

  const html = layout.blocks.map((b) => wrap(b.id, [render[b.type]?.(b)]))
  return tapeHtml(`${isReturn ? 'Видатковий чек' : 'Чек'} № ${number}`, html, layout)
}

/**
 * Z-звіт — фіскальний звітний чек закриття зміни (Вимоги до ПРРО, п. 17):
 * шапка (суб’єкт, ГО, адреса, ПН/ІД) → «Z-ЗВІТ», зміна, відкрито / закрито →
 * продажі за формами оплати → повернення за формами оплати → обіг і податок за групами
 * (продаж / повернення) → службове внесення й видача → кількість чеків, видаткових, номер
 * останнього чека → касир, каса → «ОНЛАЙН», «ФН ПРРО», «ФІСКАЛЬНИЙ ЗВІТНИЙ ЧЕК».
 * shift — закрита зміна з lib/shifts.
 * x: true — X-ЗВІТ: проміжні підсумки ВІДКРИТОЇ зміни на момент at (зміну не закриває, нічого не
 * обнуляє, у ДПС не йде) — «Сформовано» замість «Закрито», без номера Z-звіту, «X-ЗВІТ · НЕ ФІСКАЛЬНИЙ».
 */
export function zReportHtml(fullShift, place = {}, { x = false, at: madeAt = null } = {}) {
  // чеки без фіскалізації (галочку «Фіскалізувати чек» знято — nofiscal) у ДПС не йшли — ні в суми, ні в кількість чеків,
  // ні в «Готівку в касі» звіту не входять, як і в Z-звіт, що йде в ДПС (fiscal/docs zReportDocument). Власник 2026-12-05:
  // «почему в чеку пишется сумма и количество чеков которые я делал не фискальными»
  const shift = { ...fullShift, receipts: (fullShift.receipts ?? []).filter((r) => !r.nofiscal) }
  const testMode = isTestMode(shift.mode)
  // вимкнена каса чи зміна без ДПС (у ДПС не відкривали) — звіт не фіскальний; X-звіт — завжди не фіскальний
  const unfiscal = x || (!testMode && !shift.fiscal)
  const receipts = shift.receipts
  const sales = receipts.filter((r) => r.type !== 'return')
  const returns = receipts.filter((r) => r.type === 'return')
  const round = round2
  const byForm = (list) =>
    list.reduce(
      (acc, r) => {
        const parts = receiptParts(r)
        acc.cash = round(acc.cash + parts.cash)
        acc.card = round(acc.card + parts.card)
        acc.total = round(acc.total + (r.total ?? 0))
        acc.rounding = round(acc.rounding + (r.payments?.rounding ?? 0))
        return acc
      },
      { cash: 0, card: 0, total: 0, rounding: 0 }
    )
  const sold = byForm(sales)
  const back = byForm(returns)
  const totals = shiftTotals(shift)
  const service = serviceTotals(shift)
  // останній чек зміни — номер ДПС (фіскальний), без ДПС — внутрішній номер EBox
  const lastReceipt = [...receipts].sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))).at(-1)
  const last = lastReceipt ? receiptNoOf(lastReceipt) : null
  // групи оподаткування: без даних про ПДВ товарів — одна група «Без ПДВ»
  const group = place.vatPayer ? 'Група оподаткування' : 'Без ПДВ'
  // платник ПДВ: обіг і податок за кожною ставкою (з рядків чеків); інакше — одна група «Без ПДВ»
  const taxesOf = (list) => sumTaxes(list.filter((r) => r.vatPayer).map((r) => receiptTaxes(r.lines, r.discount ?? 0)))
  const groups = (label, list, total) => {
    const taxes = taxesOf(list)
    if (!taxes.length) return [row(`${label} · ${group}`, uah(total)), row('Податок', uah(0))]
    return taxes.flatMap((t) => [row(`${label} · ${t.letter} ${VAT_RATES[t.key].label}`, uah(t.sourceSum)), row('Податок', uah(t.sum))])
  }
  const html = [
    ...header(
      place,
      testMode || unfiscal,
      x ? 'НЕФІСКАЛЬНИЙ ДОКУМЕНТ' : unfiscal ? 'НЕФІСКАЛЬНИЙ ДОКУМЕНТ · БЕЗ ДПС' : 'ТЕСТОВИЙ НЕФІСКАЛЬНИЙ ДОКУМЕНТ'
    ),
    '<hr>',
    `<div class="center big">${x ? 'X-ЗВІТ' : 'Z-ЗВІТ'}</div>`,
    `<div class="center">Зміна № ${escapeHtml(shiftNumberOf(shift))}</div>`,
    row('Відкрито', at(shift.openedAt)),
    x ? row('Сформовано', at(madeAt)) : row('Закрито', at(shift.closedAt)),
    x && '<div class="center">Зміна відкрита — підсумки на цей момент</div>',
    shift.autoClosed && '<div>Закрито автоматично</div>',
    '<hr>',
    '<div class="bold">ПРОДАЖ</div>',
    row('ГОТІВКА', uah(sold.cash)),
    row('БЕЗГОТІВКОВА', uah(sold.card)),
    sold.rounding ? row('Заокруглення', signed(sold.rounding)) : null,
    row('Усього', uah(sold.total), 'bold'),
    '<div class="bold">ПОВЕРНЕННЯ</div>',
    row('ГОТІВКА', uah(back.cash)),
    row('БЕЗГОТІВКОВА', uah(back.card)),
    back.rounding ? row('Заокруглення', signed(back.rounding)) : null,
    row('Усього', uah(back.total), 'bold'),
    '<hr>',
    '<div class="bold">ОБІГ ЗА ГРУПАМИ</div>',
    ...groups('Продаж', sales, sold.total),
    ...groups('Повернення', returns, back.total),
    '<hr>',
    row('Службове внесення', uah(service.in)),
    row('Службова видача', uah(service.out)),
    row('Готівка в касі', uah(round(totals.cash + service.in - service.out))),
    '<hr>',
    row('Чеків усього', String(receipts.length)),
    row('Видаткових чеків', String(returns.length)),
    row('Останній чек №', last ? escapeHtml(String(last)) : '—'),
    shift.cashierName && row('Касир', escapeHtml(shift.cashierName)),
    place.registrarName && row('Каса', escapeHtml(place.registrarName)),
    // фіскальний номер Z-звіту — від ДПС (онлайн) або офлайн сесії
    !x && shift.fiscal?.zFiscalNumber && row('Z-ЗВІТ №', escapeHtml(shift.fiscal.zFiscalNumber)),
    row('Дата, час', at(x ? madeAt : shift.closedAt)),
    ...footer(
      place,
      unfiscal ? { unfiscal: true } : { offline: shift.fiscal?.zOffline, controlNumber: shift.fiscal?.zControlNumber },
      x ? 'X-ЗВІТ · НЕ ФІСКАЛЬНИЙ' : testMode ? 'ФІСКАЛЬНИЙ ЗВІТНИЙ ЧЕК · ТЕСТОВИЙ' : unfiscal ? 'ЗВІТ · НЕ ФІСКАЛЬНИЙ' : 'ФІСКАЛЬНИЙ ЗВІТНИЙ ЧЕК'
    ),
  ]
  // звіт зміни — без блоків шаблону, але папір і шрифт ті самі
  return tapeHtml(`${x ? 'X' : 'Z'}-звіт · зміна № ${shiftNumberOf(shift)}`, html, layoutOf(place))
}

/** Номер чека для людей: фіскальний номер ДПС, а без ДПС — внутрішній номер EBox. */
export const receiptNoOf = (receipt) => receipt?.fiscalNumber || receipt?.number || ''

/** Надрукувати чек принтером чеків (або через системне вікно друку). */
export function printReceipt(receipt, place) {
  return printDocument({ kind: 'receipt', receipt }, place)
}

/**
 * Документ для вікна чека й друку: { kind: 'receipt', receipt } — чек продажу чи повернення;
 * { kind: 'z', shift } — Z-звіт закритої зміни; { kind: 'x', shift, at } — X-звіт відкритої зміни на момент at.
 */
export function documentHtml(doc, place) {
  if (doc.kind === 'service') return serviceHtml(doc.op, place)
  if (doc.kind === 'x') return zReportHtml(doc.shift, place, { x: true, at: doc.at })
  return doc.kind === 'z' ? zReportHtml(doc.shift, place) : receiptHtml(doc.receipt, place)
}

/**
 * Службовий чек (службове внесення / службова видача): продавець → (тестовий режим) → назва операції →
 * СУМА → ЧЕК №, дата → касир, каса → ОНЛАЙН / ОФЛАЙН (+ контрольне число) → ФН ПРРО → «СЛУЖБОВИЙ ЧЕК».
 */
export function serviceHtml(op, place = {}) {
  const testMode = isTestMode(op.mode)
  const unfiscal = !testMode && !op.fiscalNumber
  const title = op.type === 'in' ? 'СЛУЖБОВЕ ВНЕСЕННЯ' : 'СЛУЖБОВА ВИДАЧА'
  const number = op.fiscalNumber ?? op.number ?? ''
  const html = [
    ...header(place, testMode || unfiscal, unfiscal ? 'НЕФІСКАЛЬНИЙ ДОКУМЕНТ · БЕЗ ДПС' : 'ТЕСТОВИЙ НЕФІСКАЛЬНИЙ ДОКУМЕНТ'),
    '<hr>',
    `<div class="center big">${title}</div>`,
    row('СУМА', uah(op.amount), 'bold'),
    '<hr>',
    op.fiscalNumber ? row('ЧЕК №', escapeHtml(op.fiscalNumber)) : localNo(op),
    row('Дата, час', at(op.at)),
    op.cashierName && row('Касир', escapeHtml(op.cashierName)),
    place.registrarName && row('Каса', escapeHtml(place.registrarName)),
    ...footer(place, unfiscal ? { unfiscal: true } : op, testMode ? 'СЛУЖБОВИЙ ЧЕК · ТЕСТОВИЙ' : unfiscal ? 'СЛУЖБОВИЙ ЧЕК · НЕ ФІСКАЛЬНИЙ' : 'СЛУЖБОВИЙ ЧЕК'),
  ]
  return tapeHtml(`${op.type === 'in' ? 'Службове внесення' : 'Службова видача'} № ${number}`, html, layoutOf(place))
}

/** Ширина стрічки, мм — із шаблону чека мережі (place.layout). */
export function tapeWidth(place) {
  return layoutOf(place).width
}

/** Надрукувати документ (чек або Z-звіт) принтером чеків цього пристрою. */
export function printDocument(doc, place) {
  const settings = getPrinterSettings()
  return printHtml(documentHtml(doc, place), { printer: settings.receiptPrinter, width: tapeWidth(place) })
}
