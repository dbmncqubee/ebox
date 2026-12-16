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
 * place — реквізити продавця з receiptPlace() (lib/prro.js).
 * Вигляд чека один і будується сам (конструктор чеків прибрано — власник 2026-12-10: «полностью удаляй констурктор чеков…
 * чек будем сам строится»): у чеку лише те, що є в цьому продажі (знижки, бонуси, картка, акциз, марки…).
 * Ширина стрічки — з налаштувань принтера чеків цього пристрою (58 / 80 мм).
 */
import qrcode from 'qrcode-generator'

import { googleFontsUrl } from '@/lib/google-fonts'
import { escapeHtml, getPrinterSettings, printTape, RECEIPT_WIDTHS, tapePage } from '@/lib/printers'
import { UNITS } from '@/lib/products'
import { printAtTill, printTillId } from '@/lib/till-print'
import { phoneLabel } from '@/lib/customers'
import { receiptUrl } from '@/lib/ereceipt'
import { receiptParts, serviceTotals, shiftNumberOf, shiftTotals } from '@/lib/shifts'
import { lineLetters, receiptTaxesOf, sumTaxes, VAT_RATES } from '@/lib/vat'
import { checkUrl } from '@/lib/fiscal/docs'
import { kyivStamp } from '@/lib/fiscal/xml'
import { formatUktzed } from '@/lib/excise'
import { round2 } from '@/lib/utils'
import { qtyFormat as qty } from '@/lib/format'

/** Назва програми (виробника) — останній рядок фіскального чека. */
const SOFTWARE = 'Сервіс EBox'

const money2 = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/**
 * Дата й час документа — за київським часом, як у документі ДПС (ORDERDATE / ORDERTIME, lib/fiscal/xml kyivStamp), а не за
 * часовим поясом пристрою: чек, надрукований за кордоном чи на комп’ютері з іншим поясом, показує той самий час, що й ДПС.
 */
const at = (iso) => {
  const { date, time } = kyivStamp(new Date(iso ?? Date.now()))
  return `${date.slice(0, 2)}.${date.slice(2, 4)}.${date.slice(4)} ${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}`
}
/** Сума з валютою (Положення № 13: суми зазначаються з валютою) — «1 234,50 грн». */
/** Тестова каса (порожній режим — тестова, як до трьох положень); вимкнена й робоча — ні. */
const isTestMode = (mode) => mode !== 'production' && mode !== 'off'

const uah = (value) => `${money2.format(Math.round((value ?? 0) * 100) / 100)} грн`
/** Вид часткової сплати (receipt.partPay.kind) — рядком над СУМОЮ. */
const PART_LABEL = { prepay: 'ПЕРЕДОПЛАТА', next: 'ЧЕРГОВА СПЛАТА', final: 'ОСТАТОЧНИЙ РОЗРАХУНОК' }
const signed = (value) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${uah(Math.abs(value))}`

export { checkUrl }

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

/** Блок чека; порожній — не виводиться. */
const wrap = (items) => {
  const inner = items.filter(Boolean).join('')
  return inner ? `<div class="blk">${inner}</div>` : null
}

/**
 * Шрифт і поля чека — однакові для всіх (шрифт — відкритий Google, без системних запасних). head — скільки міліметрів стрічки друкує
 * головка принтера: папір 80 мм — 72, 58 мм — 48; решта по боках — біла, туди принтер не дістає (власник 2026-12-16: «данные не
 * влежают просто обрезанные с правой стороны также присутствует смещение с левой»). margin — запас усередині цієї смуги.
 * Вигляд — варіант B «Вузький шрифт» (власник 2026-12-16: «на чек уходит слишком много бумаги … но чтобы не ухудшить качество»):
 * вузький шрифт рідше переносить назви, звичайний текст — 500 (тонший на термопринтері блідне), усе чорне: сірого принтер не має.
 */
const TAPE = { font: 'Roboto Condensed', fontWeights: '58', fontSize: 11.5, margin: 1, feed: 3, head: { 80: 72, 58: 48 } }

/** Ширина стрічки, мм — з налаштувань принтера чеків каси на цьому пристрої (58 / 80 мм; типово 80). */
export function tapeWidth(place) {
  const value = getPrinterSettings(printTillId(place)).receiptWidth
  return RECEIPT_WIDTHS.find((w) => w.value === value)?.width ?? 80
}

/**
 * Висота аркуша чека на екрані, px (96 на дюйм) — та сама, що піде на принтер (tapePage): предпросмотр має бути «точно такой как в
 * самом чеке» (власник 2026-12-16). bottom — низ вмісту сторінки, px.
 */
export function sheetHeight(bottom, place) {
  const mm = (bottom * 25.4) / 96
  return (Math.max(mm, tapePage(mm, TAPE.head[tapeWidth(place)])) * 96) / 25.4
}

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
  return [wrap(sellerLines(place)), testMode && `<div class="center bold">${testText}</div>`]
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
    `<div class="center">${SOFTWARE}</div>`,
  ]
}

function footer(place, doc, title) {
  return [wrap(fiscalTail(place, doc, title))]
}

/**
 * Чекова стрічка: ширина — з налаштувань принтера, висота — за вмістом. Сторінка — така, як папір у драйвері: в одних це смуга друку
 * («80(72)mm», POS-80) — чек на всю ширину з самого краю; в інших уся стрічка (80 мм) — по центру, 4 мм (58 мм — 5) від краю;
 * ширший папір (A4) — теж від краю стрічки. Перегляд на екрані — уся стрічка.
 */
function tapeHtml(title, parts, place) {
  const layout = TAPE
  const width = tapeWidth(place)
  // смуга друку — цілими пікселями: екран і принтер по-різному округлюють 48 мм (181,4 px), і довгий рядок переносився б інакше
  const head = Math.floor((layout.head[width] * 96) / 25.4)
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${googleFontsUrl([{ family: layout.font, weights: layout.fontWeights }])}">
<style>
  @page { margin: 0; }
  * { box-sizing: border-box; margin: 0; }
  body { width: min(100%, ${head}px); margin-left: clamp(0px, (100% - ${head}px) / 2, (${width}mm - ${head}px) / 2); overflow-wrap: anywhere;
         padding: 1mm ${layout.margin}mm ${layout.feed}mm; font-family: '${layout.font}'; font-weight: 500;
         color: #000; background: #fff; font-size: ${layout.fontSize}px; line-height: 1.1;
         display: flex; flex-direction: column; gap: 0.5mm; }
  .blk { display: flex; flex-direction: column; }
  .text { white-space: pre-line; overflow-wrap: anywhere; }
  .left { text-align: left; }
  .center { text-align: center; }
  .right { text-align: right; }
  .bold { font-weight: 800; }
  .big { font-size: 1.4em; font-weight: 800; }
  .title { font-size: 1.2em; font-weight: 800; }
  /* підпис і значення не вмістились в один рядок — значення нижче, праворуч; довге (торговець, ПІБ) переноситься, а не обрізається */
  .row { display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 2mm; }
  .row span { min-width: 0; }
  .row span:last-child { margin-left: auto; text-align: right; }
  /* дуже довгий чек — кілька аркушів: рядок товару й підвал не розриваються між ними */
  .line, .row, .qr, .blk:last-child { break-inside: avoid; }
  .line { display: flex; flex-direction: column; }
  .line + .line { margin-top: 0.5mm; }
  .qr { align-self: center; width: 24mm; }
  .qr svg { width: 100%; height: auto; display: block; }
  hr { border: 0; border-top: 1px dashed #000; }
</style></head><body>
${parts.filter(Boolean).join('\n')}
</body></html>`
}

/** Рядок податку чека: «ПДВ А 20%» → податок; звільнені від ПДВ — «Без ПДВ Д» → обіг; акциз — «Акциз Е 5%» → податок. */
function taxRow(t) {
  return t.exempt ? row(`Без ПДВ ${t.letter}`, uah(t.sourceSum)) : row(`${t.name} ${t.letter} ${t.prc}%`, uah(t.sum))
}

/** QR-код як SVG: рівень корекції M, розмір — автоматично, «тиха зона» 4 модулі (за стандартом QR). */
export function qrSvg(text) {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  return qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true })
}

/**
 * Фіскальний чек продажу (ФКЧ-1) або видатковий чек повернення (ФКЧ-2) — реквізити в порядку Положення № 13.
 * receipt — як у lib/shifts; place — receiptPlace().
 */
export function receiptHtml(receipt, place = {}) {
  const isReturn = receipt.type === 'return'
  const testMode = isTestMode(receipt.mode)
  // вимкнена каса або чек не зареєстровано в ДПС — не «фіскальний»
  const unfiscal = !testMode && !receipt.fiscalNumber
  const pay = receipt.payments ?? {}
  const parts = receiptParts(receipt)
  const title = isReturn ? 'ВИДАТКОВИЙ ЧЕК' : 'ФІСКАЛЬНИЙ ЧЕК'
  const number = receipt.fiscalNumber ?? receipt.number ?? ''
  const url = checkUrl(receipt, place.fiscalNumber)
  // нефіскальний чек (тестовий, без ДПС) — свій QR: сторінка чека на сайті EBox (#/r/<publicId>, lib/ereceipt), з підписом,
  // щоб не сплутати з QR податкової (власник 2026-12-06: «можно добавить наш код который будет вести на сайт с чеком»)
  const siteUrl = !receipt.fiscalNumber && receipt.publicId && !place.publicView ? receiptUrl(receipt.publicId) : null

  const render = {
    // назва магазину — великим угорі, якщо не та сама, що назва господарської одиниці з ДПС (та — рядком нижче)
    storeName: () => {
      const text = (place.storeName || '').trim()
      return text && text !== (place.unitName || '').trim() && `<div class="text center title">${escapeHtml(text)}</div>`
    },
    seller: () =>
      [
        ...sellerLines(place),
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
    lines: () =>
      (receipt.lines ?? [])
        .map((l) => {
          const unit = escapeHtml(UNITS[l.unit]?.short ?? '')
          const sum = uah(Math.round((l.price ?? 0) * l.quantity * 100) / 100)
          // артикул (рядок 8); немає артикула — штрихкод
          const ids = [l.sku ? `Арт. ${escapeHtml(l.sku)}` : l.code && `ШК ${escapeHtml(l.code)}`].filter(Boolean)
          // старі чеки з унікальними номерами (прибрано 2026-12-01): копія — як оригінал, кожен номер рядком під назвою
          const serials = (Array.isArray(l.serials) ? l.serials : []).filter((x) => x?.value).map((x) => `<div>${escapeHtml(x.name)}: ${escapeHtml(x.value)}</div>`).join('')
          // підакцизний: код УКТЗЕД (рядок 7 Положення № 13) і марки акцизу — серія й номер (рядок 9), кожна рядком
          const excise = [
            l.uktzed && `<div>УКТЗЕД ${escapeHtml(formatUktzed(l.uktzed))}</div>`,
            ...(Array.isArray(l.stamps) ? l.stamps : []).map((s) => `<div>Марка ${escapeHtml(String(s))}</div>`),
          ]
            .filter(Boolean)
            .join('')
          const letters = lineLetters(l, receipt.vatPayer)
          return `<div class="line"><div class="bold">${escapeHtml(l.name)}</div>${
            ids.length ? `<div>${ids.join(' · ')}</div>` : ''
          }${serials}${excise}${row(`${qty.format(l.quantity)} ${unit} × ${money2.format(Math.round((l.price ?? 0) * 100) / 100)}`, letters ? `${sum} ${letters}` : sum)}${
            // знижка позиції на касі — рядком під нею
            Number(l.discount) > 0 ? row('Знижка', `−${uah(l.discount)}`) : ''
          }</div>`
        })
        .join(''),
    // знижки: сума без знижок → «ЗНИЖКА» (на касі) → «ЗНИЖКА (бонуси)» → СУМА до сплати
    total: () =>
      [
        receipt.discount > 0 && row('Сума', uah(receipt.subtotal ?? receipt.total)),
        receipt.manualDiscount > 0 && row('ЗНИЖКА', `−${uah(receipt.manualDiscount)}`),
        round2(receipt.discount - (receipt.manualDiscount ?? 0)) > 0 && row('ЗНИЖКА (бонуси)', `−${uah(round2(receipt.discount - (receipt.manualDiscount ?? 0)))}`),
        // часткова сплата відкладеного кошика: сума замовлення, раніше внесене, ця частина (СУМА) і що лишилось
        ...(receipt.partPay
          ? [
              row('СУМА ЗАМОВЛЕННЯ', uah(receipt.partPay.order)),
              !isReturn && receipt.partPay.paid > 0 && row('Раніше сплачено', uah(receipt.partPay.paid)),
              row(PART_LABEL[receipt.partPay.kind] ?? 'Часткова сплата', ''),
            ]
          : []),
        row('СУМА', uah(receipt.total ?? 0), 'big'),
        receipt.partPay && receipt.partPay.kind !== 'final' && !isReturn && row('Залишок до сплати', uah(round2(receipt.partPay.order - receipt.partPay.paid - (receipt.total ?? 0)))),
        // платник ПДВ: податок за кожною ставкою (літера як біля товарів), звільнені — обіг; підакцизне — акциз 5 % (будь-хто)
        // часткова сплата — податок лише з цієї частини, як у чеку ДПС (lib/vat receiptTaxesOf)
        ...receiptTaxesOf(receipt).map(taxRow),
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
    thanks: () => `<div class="center">${isReturn ? 'Дякуємо!' : 'Дякуємо за покупку!'}</div>`,
    fiscal: () =>
      [
        // фіскальний чек — «ЧЕК №» (фіскальний номер, рядок 26 Положення № 13); «Локального №» на ньому немає — серед 35 реквізитів
        // його нема. Нефіскальний (тестовий, без ДПС) — лише «Локальний №»: «ЧЕК №» означає фіскальний (власник 2026-12-06)
        receipt.fiscalNumber ? row('ЧЕК №', escapeHtml(receipt.fiscalNumber)) : localNo(receipt),
        row('Дата', at(receipt.createdAt)),
        url && `<div class="qr">${qrSvg(url)}</div>`,
        siteUrl && `<div class="qr">${qrSvg(siteUrl)}</div><div class="center">Чек на сайті EBox</div>`,
        ...fiscalTail(place, unfiscal ? { unfiscal: true } : receipt, testMode ? (isReturn ? 'ТЕСТОВИЙ ЧЕК ПОВЕРНЕННЯ · НЕ ФІСКАЛЬНИЙ' : 'ТЕСТОВИЙ НЕФІСКАЛЬНИЙ ЧЕК') : unfiscal ? (isReturn ? 'ЧЕК ПОВЕРНЕННЯ · НЕ ФІСКАЛЬНИЙ' : 'ЧЕК · НЕ ФІСКАЛЬНИЙ') : title),
      ]
        .filter(Boolean)
        .join(''),
  }

  // порядок чека — один для всіх; порожні частини (немає бонусів, картки…) не друкуються
  const ORDER = ['storeName', 'seller', '|', 'cashier', '|', 'lines', '|', 'total', '|', 'payment', 'bonuses', 'thanks', '|', 'fiscal']
  const html = ORDER.map((key) => (key === '|' ? '<hr>' : wrap([render[key]()])))
  return tapeHtml(`${isReturn ? 'Видатковий чек' : 'Чек'} № ${number}`, html, place)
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
  // старі чеки без фіскалізації (nofiscal — галочку «Фіскалізувати чек» прибрано 2026-12-12) у ДПС не йшли — ні в суми, ні в кількість чеків,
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
  // часткова сплата — податок лише з її частини (як у Z-звіті ДПС, lib/fiscal/docs): замовлення — один раз, а не з кожної частини
  const taxesOf = (list) => sumTaxes(list.map((r) => receiptTaxesOf(r, { forZ: true })))
  const groups = (label, list, total) => {
    const taxes = taxesOf(list)
    // неплатник ПДВ: обіг «Без ПДВ» і, якщо продавали підакцизне, — акциз окремим рядком
    const vatRows = taxes.filter((t) => t.key !== 'excise')
    const base = vatRows.length
      ? vatRows.flatMap((t) => [row(`${label} · ${t.letter} ${VAT_RATES[t.key].label}`, uah(t.sourceSum)), row('Податок', uah(t.sum))])
      : [row(`${label} · ${group}`, uah(total)), row('Податок', uah(0))]
    const excise = taxes.find((t) => t.key === 'excise')
    return excise ? [...base, row(`${label} · ${excise.letter} ${excise.label}`, uah(excise.sourceSum)), row('Акциз', uah(excise.sum))] : base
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
    row('Дата', at(x ? madeAt : shift.closedAt)),
    ...footer(
      place,
      unfiscal ? { unfiscal: true } : { offline: shift.fiscal?.zOffline, controlNumber: shift.fiscal?.zControlNumber },
      x ? 'X-ЗВІТ · НЕ ФІСКАЛЬНИЙ' : testMode ? 'ТЕСТОВИЙ ЗВІТ · НЕ ФІСКАЛЬНИЙ' : unfiscal ? 'ЗВІТ · НЕ ФІСКАЛЬНИЙ' : 'ФІСКАЛЬНИЙ ЗВІТНИЙ ЧЕК'
    ),
  ]
  return tapeHtml(`${x ? 'X' : 'Z'}-звіт · зміна № ${shiftNumberOf(shift)}`, html, place)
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
    row('Дата', at(op.at)),
    op.cashierName && row('Касир', escapeHtml(op.cashierName)),
    place.registrarName && row('Каса', escapeHtml(place.registrarName)),
    ...footer(place, unfiscal ? { unfiscal: true } : op, testMode ? 'СЛУЖБОВИЙ ЧЕК · ТЕСТОВИЙ' : unfiscal ? 'СЛУЖБОВИЙ ЧЕК · НЕ ФІСКАЛЬНИЙ' : 'СЛУЖБОВИЙ ЧЕК'),
  ]
  return tapeHtml(`${op.type === 'in' ? 'Службове внесення' : 'Службова видача'} № ${number}`, html, place)
}

/**
 * Надрукувати документ (чек або Z-звіт) на принтері вибраної каси: програма для Windows — сама; телефон і сайт — на комп’ютері
 * каси (власник 2026-12-16) → { tillName, printerName }, а немає його на зв’язку — через системне вікно друку.
 */
export async function printDocument(doc, place) {
  const done = await printAtTill(doc, place)
  if (done) return done
  // аркуш для принтера — смуга друку головки на довжину чека: без розміру програма просила A4, і чек виходив обрізаний праворуч
  return printTape(documentHtml(doc, place), { printer: getPrinterSettings(printTillId(place)).receiptPrinter, width: TAPE.head[tapeWidth(place)] })
}
