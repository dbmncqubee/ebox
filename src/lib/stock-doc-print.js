/**
 * Друковані форми документів «Облік» на A4: прибуткова накладна, акт списання,
 * інвентаризаційний опис. Таблиця позицій, підсумки, підписи.
 * ctx — { subject, storeName, address, currencies } (subject — суб’єкт господарювання).
 */
import { formatAmount, formatUah, kindOf } from '@/lib/currencies'
import { escapeHtml, printA4 } from '@/lib/printers'
import { UNITS } from '@/lib/products'
import { DOC_TYPES } from '@/lib/stock-docs'
import { round2 } from '@/lib/utils'

const qty = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
const dateTime = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'short', timeStyle: 'short' })

/** Сума за валютами: «1 250,00 ₴ + 10,00 $». */
export function sumByCurrency(items, currencies = []) {
  const totals = new Map()
  for (const { amount, currency } of items) {
    if (amount == null || !Number.isFinite(amount)) continue
    const code = currency || 'UAH'
    totals.set(code, round2((totals.get(code) ?? 0) + amount))
  }
  if (totals.size === 0) return formatUah(0)
  return [...totals]
    .map(([code, value]) => (code === 'UAH' ? formatUah(value) : formatAmount(value, code, kindOf(currencies, code))))
    .join(' + ')
}

const money = (value, currency, currencies) =>
  value === 0 && Object.is(value, -0) ? money(0, currency, currencies) :
  value != null && value < 0 ? `−${money(-value, currency, currencies)}` :
  value == null ? '—' : currency && currency !== 'UAH' ? formatAmount(value, currency, kindOf(currencies, currency)) : formatUah(value)

/** HTML документа на A4. */
export function stockDocHtml(doc, ctx = {}) {
  const type = DOC_TYPES[doc.type]
  const currencies = ctx.currencies ?? []
  const inventory = doc.type === 'inventory'
  const transfer = doc.type === 'transfer'
  // переміщення: надіслано, а після приймання ще й «прийнято»; запит — «просять»
  const received = transfer && doc.status === 'received'
  // замовлення: стовпець «Прийшло», щойно щось прийшло
  const arrived = doc.type === 'order' && doc.lines.some((l) => l.received > 0)
  const head = transfer
    ? `<th>№</th><th>Артикул</th><th>Назва</th><th>Од.</th><th class="r">${doc.number ? 'Надіслано' : 'Просять'}</th>${received ? '<th class="r">Прийнято</th>' : ''}<th class="r">Ціна</th><th class="r">Сума</th>`
    : inventory
    ? '<th>№</th><th>Артикул</th><th>Назва</th><th>Од.</th><th class="r">Облік</th><th class="r">Факт</th><th class="r">Різниця</th><th class="r">Ціна</th><th class="r">Сума різниці</th>'
    : '<th>№</th><th>Артикул</th><th>Назва</th><th>Од.</th><th class="r">Кількість</th>' + (arrived ? '<th class="r">Прийшло</th>' : '') + '<th class="r">Ціна</th><th class="r">Сума</th>'
  const rows = doc.lines
    .map((l, i) => {
      const unit = escapeHtml(UNITS[l.unit]?.short ?? '')
      if (inventory) {
        const diff = Math.round((l.quantity - (l.expected ?? 0)) * 1000) / 1000
        const sum = l.price != null ? round2(diff * l.price) : null
        return `<tr><td>${i + 1}</td><td>${escapeHtml(l.sku || l.code || '')}</td><td>${escapeHtml(l.name)}</td><td>${unit}</td><td class="r">${qty.format(l.expected ?? 0)}</td><td class="r">${qty.format(l.quantity)}</td><td class="r">${diff > 0 ? '+' : diff < 0 ? '−' : ''}${qty.format(Math.abs(diff))}</td><td class="r">${money(l.price, l.currency, currencies)}</td><td class="r">${money(sum, l.currency, currencies)}</td></tr>`
      }
      if (transfer) {
        const got = received ? (l.received ?? l.quantity) : l.quantity
        const sumT = l.price != null ? round2(got * l.price) : null
        return `<tr><td>${i + 1}</td><td>${escapeHtml(l.sku || l.code || '')}</td><td>${escapeHtml(l.name)}</td><td>${unit}</td><td class="r">${qty.format(l.quantity)}</td>${received ? `<td class="r">${qty.format(got)}</td>` : ''}<td class="r">${money(l.price, l.currency, currencies)}</td><td class="r">${money(sumT, l.currency, currencies)}</td></tr>`
      }
      const sum = l.price != null ? round2(l.quantity * l.price) : null
      return `<tr><td>${i + 1}</td><td>${escapeHtml(l.sku || l.code || '')}</td><td>${escapeHtml(l.name)}</td><td>${unit}</td><td class="r">${qty.format(l.quantity)}</td>${arrived ? `<td class="r">${qty.format(l.received ?? 0)}</td>` : ''}<td class="r">${money(l.price, l.currency, currencies)}</td><td class="r">${money(sum, l.currency, currencies)}</td></tr>`
    })
    .join('')

  let totals
  if (inventory) {
    const diffs = doc.lines.map((l) => ({ d: (l.quantity - (l.expected ?? 0)) * (l.price ?? 0), currency: l.currency }))
    const shortage = sumByCurrency(diffs.filter((x) => x.d < 0).map((x) => ({ amount: -x.d, currency: x.currency })), currencies)
    const surplus = sumByCurrency(diffs.filter((x) => x.d > 0).map((x) => ({ amount: x.d, currency: x.currency })), currencies)
    totals = `<p><b>Нестача:</b> ${shortage} &nbsp;·&nbsp; <b>Надлишок:</b> ${surplus}</p>`
  } else {
    const q = (l) => (received ? (l.received ?? l.quantity) : l.quantity)
    const sum = sumByCurrency(doc.lines.map((l) => ({ amount: l.price != null ? q(l) * l.price : null, currency: l.currency })), currencies)
    totals = `<p><b>Усього позицій:</b> ${doc.lines.length} &nbsp;·&nbsp; <b>На суму:</b> ${sum}</p>`
  }

  const details = [
    doc.type === 'receipt' && doc.supplier && `<p><b>Постачальник:</b> ${escapeHtml(doc.supplier)}${doc.invoice ? ` · накладна № ${escapeHtml(doc.invoice)}` : ''}</p>`,
    doc.type === 'receipt' && doc.orderNumber && `<p><b>За замовленням:</b> ${escapeHtml(doc.orderNumber)}</p>`,
    doc.type === 'receipt' && doc.payment && `<p><b>Оплата:</b> ${doc.payment.mode === 'paid' ? 'оплачено' : doc.payment.mode === 'part' ? `оплачено ${money(doc.payment.amount, doc.payment.currency, currencies)}, решта — у борг` : 'у борг'}</p>`,
    doc.type === 'order' && `<p><b>Постачальник:</b> ${escapeHtml(doc.supplier || '—')}</p>`,
    doc.type === 'writeoff' && doc.reason && `<p><b>Причина:</b> ${escapeHtml(doc.reason)}</p>`,
    inventory && `<p><b>Вид:</b> ${doc.mode === 'full' ? 'повна (усі товари)' : 'часткова (лише пораховані)'}</p>`,
    transfer && `<p><b>Звідки:</b> ${escapeHtml(doc.fromName || '—')} &nbsp;→&nbsp; <b>Куди:</b> ${escapeHtml(doc.toName || '—')}</p>`,
    transfer && doc.requestedAt && `<p><b>Запит:</b> ${escapeHtml(doc.requestedBy ?? '')}, ${dateTime.format(new Date(doc.requestedAt))}</p>`,
    transfer && doc.sentAt && `<p><b>Відправив:</b> ${escapeHtml(doc.sentBy ?? '')}, ${dateTime.format(new Date(doc.sentAt))}</p>`,
    transfer && doc.receivedAt && `<p><b>Прийняв:</b> ${escapeHtml(doc.receivedBy ?? '')}, ${dateTime.format(new Date(doc.receivedAt))}</p>`,
    transfer && doc.status === 'rejected' && `<p><b>Відхилено:</b> ${escapeHtml(doc.rejectedBy ?? '')}, ${dateTime.format(new Date(doc.rejectedAt))}</p>`,
  ]
    .filter(Boolean)
    .join('')
  const signatures =
    doc.type === 'receipt' || transfer
      ? [transfer ? 'Відпустив' : 'Здав', 'Прийняв']
      : doc.type === 'writeoff' || doc.type === 'order'
        ? ['Склав', 'Затвердив']
        : ['Матеріально відповідальна особа', 'Члени комісії']
  const title = transfer && !doc.number ? 'Запит товару' : type.title

  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>${escapeHtml(title)}${doc.number ? ` № ${escapeHtml(doc.number)}` : ''}</title>
<style>
  @page { size: A4; margin: 15mm; }
  * { box-sizing: border-box; margin: 0; }
  html, body { background: #fff; }
  body { width: 180mm; font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 10pt; line-height: 1.35;
         display: flex; flex-direction: column; gap: 4mm; padding: 0; }
  @media screen { body { width: 210mm; padding: 15mm; } }
  h1 { font-size: 15pt; }
  .muted { color: #444; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 0.3mm solid #000; padding: 1.2mm 1.6mm; text-align: left; vertical-align: top; }
  th { background: #eee; font-weight: 700; }
  .r { text-align: right; white-space: nowrap; }
  .signs { display: flex; gap: 12mm; margin-top: 6mm; }
  .signs div { flex: 1; border-top: 0.3mm solid #000; padding-top: 1mm; font-size: 8.5pt; }
</style></head><body>
  <div>
    ${ctx.subject ? `<p class="muted">${escapeHtml(ctx.subject)}</p>` : ''}
    <p class="muted">${escapeHtml(ctx.storeName ?? '')}${ctx.address ? `, ${escapeHtml(ctx.address)}` : ''}</p>
  </div>
  <h1>${escapeHtml(title)}${doc.number ? ` № ${escapeHtml(doc.number)}` : transfer ? '' : ' № чернетка'}</h1>
  <p>від ${dateTime.format(new Date(doc.postedAt ?? doc.orderedAt ?? doc.updatedAt))} · склав ${escapeHtml(doc.authorName ?? '')}</p>
  ${details}
  <table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
  ${totals}
  <div class="signs">${signatures.map((s) => `<div>${s}</div>`).join('')}</div>
</body></html>`
}

/** Надрукувати документ на A4 — принтер «Документи (A4)» з налаштувань «Принтери». */
export function printStockDoc(doc, ctx) {
  return printA4(stockDocHtml(doc, ctx))
}

/** Замовлення текстом — надіслати постачальнику в месенджер чи поштою (без цін закупівлі). */
export function orderText(doc, ctx = {}) {
  return [
    `Замовлення ${doc.number ?? ''}${ctx.storeName ? ` · ${ctx.storeName}` : ''}`.trim(),
    ...doc.lines.map((l, i) => `${i + 1}. ${l.name}${l.sku ? ` (${l.sku})` : ''} — ${qty.format(l.quantity)} ${UNITS[l.unit]?.short ?? ''}`.trim()),
  ].join('\n')
}
