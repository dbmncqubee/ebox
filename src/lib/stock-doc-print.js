/**
 * Друковані форми документів «Облік» на A4: прибуткова накладна, акт списання,
 * інвентаризаційний опис, акт переоцінки, накладна на повернення постачальнику, видаткова накладна покупцю. Таблиця позицій, підсумки, підписи. Довгий документ сам ділиться на сторінки
 * (lib/a4-pages.js): шапка таблиці на кожній, «Стор. 2 з 5» угорі праворуч.
 * ctx — { subject, storeName, address, currencies } (subject — суб’єкт господарювання).
 */
import { a4Document } from '@/lib/a4-pages'
import { formatAmount, formatRateLine, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { getRatesSnapshot } from '@/lib/rates'
import { escapeHtml } from '@/lib/printers'
import { UNITS } from '@/lib/products'
import { DOC_TYPES } from '@/lib/stock-docs'
import { getCustomersSnapshot } from '@/lib/customers'
import { round2 } from '@/lib/utils'
import { qtyFormat as qty, dateTimeShort as dateTime } from '@/lib/format'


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

/**
 * Іноземні суми в гривнях за курсом мережі (власник 2026-12-12): «≈ 1 331,32 ₴ (1 USD = 41,50 ₴)».
 * Усе в гривнях — порожньо; курсу немає — «курс недоступний».
 */
export function uahNote(items, currencies = [], rates = getRatesSnapshot()) {
  let total = 0
  const lines = new Map()
  for (const { amount, currency } of items) {
    if (amount == null || !Number.isFinite(amount) || amount === 0) continue
    const code = currency || 'UAH'
    if (code === 'UAH') {
      total += amount
      continue
    }
    const info = resolveRate(currencies, code, rates)
    const part = toUah(amount, info)
    if (part == null) return 'курс недоступний'
    total += part
    lines.set(code, formatRateLine(code, info.rate))
  }
  if (lines.size === 0) return ''
  return `≈ ${formatUah(round2(total))} (${[...lines.values()].join('; ')})`
}

// сума для HTML — завжди екранована (код валюти приходить з даних, аудит 2026-12-06)
const money = (value, currency, currencies) => escapeHtml(rawMoney(value, currency, currencies))
const rawMoney = (value, currency, currencies) =>
  value === 0 && Object.is(value, -0) ? rawMoney(0, currency, currencies) :
  value != null && value < 0 ? `−${rawMoney(-value, currency, currencies)}` :
  value == null ? '—' : currency && currency !== 'UAH' ? formatAmount(value, currency, kindOf(currencies, currency)) : formatUah(value)

/** HTML документа на A4, поділений на сторінки. */
export function stockDocHtml(doc, ctx = {}) {
  const type = DOC_TYPES[doc.type]
  const currencies = ctx.currencies ?? []
  const inventory = doc.type === 'inventory'
  const transfer = doc.type === 'transfer'
  // переміщення: надіслано, а після приймання ще й «прийнято»; запит — «просять»
  const received = transfer && doc.status === 'received'
  // замовлення: стовпець «Прийшло», щойно щось прийшло
  const arrived = doc.type === 'order' && doc.lines.some((l) => l.received > 0)
  // переоцінка: ціна продажу до й після, залишок тут і на скільки змінилась його вартість
  const reprice = doc.type === 'reprice'
  const head = reprice
    ? '<th>№</th><th>Артикул</th><th>Назва</th><th>Од.</th><th class="r">Залишок</th><th class="r">Стара ціна</th><th class="r">Нова ціна</th><th class="r">Різниця</th><th class="r">Сума різниці</th>'
    : transfer
    ? `<th>№</th><th>Артикул</th><th>Назва</th><th>Од.</th><th class="r">${doc.number ? 'Надіслано' : 'Просять'}</th>${received ? '<th class="r">Прийнято</th>' : ''}<th class="r">Ціна</th><th class="r">Сума</th>`
    : inventory
    ? '<th>№</th><th>Артикул</th><th>Назва</th><th>Од.</th><th class="r">Облік</th><th class="r">Факт</th><th class="r">Різниця</th><th class="r">Ціна</th><th class="r">Сума різниці</th>'
    : '<th>№</th><th>Артикул</th><th>Назва</th><th>Од.</th><th class="r">Кількість</th>' + (arrived ? '<th class="r">Прийшло</th>' : '') + '<th class="r">Ціна</th><th class="r">Сума</th>'
  const rows = doc.lines
    .map((l, i) => {
      const unit = escapeHtml(UNITS[l.unit]?.short ?? '')
      if (reprice) {
        const diff = l.salePrice != null && l.oldPrice != null ? round2(l.salePrice - l.oldPrice) : null
        const cur = l.saleCurrency || 'UAH'
        return `<tr><td>${i + 1}</td><td>${escapeHtml(l.sku || l.code || '')}</td><td>${escapeHtml(l.name)}</td><td>${unit}</td><td class="r">${qty.format(l.quantity || 0)}</td><td class="r">${money(l.oldPrice, cur, currencies)}</td><td class="r">${money(l.salePrice, cur, currencies)}</td><td class="r">${diff != null && diff > 0 ? '+' : ''}${money(diff, cur, currencies)}</td><td class="r">${diff != null ? `${diff > 0 ? '+' : ''}${money(round2(diff * (l.quantity || 0)), cur, currencies)}` : '—'}</td></tr>`
      }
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

  let totals
  if (reprice) {
    const sum = sumByCurrency(doc.lines.map((l) => ({ amount: l.salePrice != null && l.oldPrice != null ? (l.salePrice - l.oldPrice) * (l.quantity || 0) : null, currency: l.saleCurrency })), currencies)
    const repriceUah = uahNote(doc.lines.map((l) => ({ amount: l.salePrice != null && l.oldPrice != null ? (l.salePrice - l.oldPrice) * (l.quantity || 0) : null, currency: l.saleCurrency })), currencies)
    totals = `<p><b>Усього позицій:</b> ${doc.lines.length} &nbsp;·&nbsp; <b>Переоцінка залишку:</b> ${escapeHtml(sum)}${repriceUah ? ` ${escapeHtml(repriceUah)}` : ''}</p>${doc.note ? `<p><b>Коментар:</b> ${escapeHtml(doc.note)}</p>` : ''}`
  } else if (inventory) {
    const diffs = doc.lines.map((l) => ({ d: (l.quantity - (l.expected ?? 0)) * (l.price ?? 0), currency: l.currency }))
    const shortage = sumByCurrency(diffs.filter((x) => x.d < 0).map((x) => ({ amount: -x.d, currency: x.currency })), currencies)
    const surplus = sumByCurrency(diffs.filter((x) => x.d > 0).map((x) => ({ amount: x.d, currency: x.currency })), currencies)
    const shortUah = uahNote(diffs.filter((x) => x.d < 0).map((x) => ({ amount: -x.d, currency: x.currency })), currencies)
    const overUah = uahNote(diffs.filter((x) => x.d > 0).map((x) => ({ amount: x.d, currency: x.currency })), currencies)
    totals = `<p><b>Нестача:</b> ${escapeHtml(shortage)}${shortUah ? ` ${escapeHtml(shortUah)}` : ''} &nbsp;·&nbsp; <b>Надлишок:</b> ${escapeHtml(surplus)}${overUah ? ` ${escapeHtml(overUah)}` : ''}</p>`
  } else {
    const q = (l) => (received ? (l.received ?? l.quantity) : l.quantity)
    const sum = sumByCurrency(doc.lines.map((l) => ({ amount: l.price != null ? q(l) * l.price : null, currency: l.currency })), currencies)
    const sumUah = uahNote(doc.lines.map((l) => ({ amount: l.price != null ? q(l) * l.price : null, currency: l.currency })), currencies)
    totals = `<p><b>Усього позицій:</b> ${doc.lines.length} &nbsp;·&nbsp; <b>На суму:</b> ${escapeHtml(sum)}${sumUah ? ` ${escapeHtml(sumUah)}` : ''}</p>`
  }

  // видаткова накладна: покупець з реквізитами (код, адреса) — з картки покупця
  const buyer = doc.type === 'sale' ? getCustomersSnapshot().find((c) => c.id === doc.customerId) : null
  const due = doc.dueDate ? new Date(`${doc.dueDate}T12:00:00`).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*р\.$/, '') : ''
  const details = [
    doc.type === 'sale' && ctx.subject && `<p><b>Постачальник:</b> ${escapeHtml(ctx.subject)}</p>`,
    doc.type === 'sale' && `<p><b>Покупець:</b> ${escapeHtml(doc.customer || '—')}${buyer?.taxId ? ` · ${buyer.taxId.length === 8 ? 'ЄДРПОУ' : 'РНОКПП'} ${escapeHtml(buyer.taxId)}` : ''}${buyer?.address ? `, ${escapeHtml(buyer.address)}` : ''}</p>`,
    doc.type === 'sale' && doc.payment && `<p><b>Оплата:</b> ${doc.payment.mode === 'paid' ? 'оплачено' : doc.payment.mode === 'part' ? `оплачено ${money(doc.payment.amount, 'UAH', currencies)}, решта — у борг` : 'у борг'}${doc.payment.mode !== 'paid' && due ? ` · оплатити до ${escapeHtml(due)}` : ''}</p>`,
    doc.type === 'receipt' && doc.supplier && `<p><b>Постачальник:</b> ${escapeHtml(doc.supplier)}${doc.invoice ? ` · накладна № ${escapeHtml(doc.invoice)}` : ''}</p>`,
    doc.type === 'receipt' && doc.orderNumber && `<p><b>За замовленням:</b> ${escapeHtml(doc.orderNumber)}</p>`,
    doc.type === 'receipt' && doc.payment && `<p><b>Оплата:</b> ${doc.payment.mode === 'paid' ? 'оплачено' : doc.payment.mode === 'part' ? `оплачено ${money(doc.payment.amount, doc.payment.currency, currencies)}, решта — у борг` : 'у борг'}</p>`,
    doc.type === 'order' && `<p><b>Постачальник:</b> ${escapeHtml(doc.supplier || '—')}</p>`,
    doc.type === 'writeoff' && doc.reason && `<p><b>Причина:</b> ${escapeHtml(doc.reason)}</p>`,
    doc.type === 'supplierReturn' && `<p><b>Постачальник:</b> ${escapeHtml(doc.supplier || '—')}${doc.receiptNumber ? ` · за приходом ${escapeHtml(doc.receiptNumber)}` : ''}</p>`,
    doc.type === 'supplierReturn' && doc.reason && `<p><b>Причина:</b> ${escapeHtml(doc.reason)}</p>`,
    doc.type === 'supplierReturn' && `<p><b>Гроші:</b> ${doc.refund === 'debt' ? 'зменшити борг постачальнику' : 'повернули'}</p>`,
    reprice && '<p>Нові ціни діють в усіх магазинах і складах мережі.</p>',
    inventory && `<p><b>Вид:</b> ${doc.mode === 'full' ? 'повна (усі товари)' : 'часткова (лише пораховані)'}</p>`,
    transfer && `<p><b>Звідки:</b> ${escapeHtml(doc.fromName || '—')} &nbsp;→&nbsp; <b>Куди:</b> ${escapeHtml(doc.toName || '—')}</p>`,
    transfer && doc.requestedAt && `<p><b>Запит:</b> ${escapeHtml(doc.requestedBy ?? '')}, ${dateTime.format(new Date(doc.requestedAt))}</p>`,
    transfer && doc.sentAt && `<p><b>Відправив:</b> ${escapeHtml(doc.sentBy ?? '')}, ${dateTime.format(new Date(doc.sentAt))}</p>`,
    transfer && doc.receivedAt && `<p><b>Прийняв:</b> ${escapeHtml(doc.receivedBy ?? '')}, ${dateTime.format(new Date(doc.receivedAt))}</p>`,
    transfer && doc.status === 'rejected' && `<p><b>Відхилено:</b> ${escapeHtml(doc.rejectedBy ?? '')}, ${dateTime.format(new Date(doc.rejectedAt))}</p>`,
    transfer && doc.status === 'cancelled' && doc.cancelledAt && `<p><b>Скасовано, товар повернувся відправнику:</b> ${escapeHtml(doc.cancelledBy ?? '')}, ${dateTime.format(new Date(doc.cancelledAt))}</p>`,
  ]
    .filter(Boolean)
    .join('')
  const signatures =
    doc.type === 'receipt' || transfer || doc.type === 'supplierReturn' || doc.type === 'sale'
      ? [transfer || doc.type === 'supplierReturn' || doc.type === 'sale' ? 'Відпустив' : 'Здав', doc.type === 'sale' ? 'Отримав' : 'Прийняв']
      : doc.type === 'writeoff' || doc.type === 'order' || reprice
        ? ['Склав', 'Затвердив']
        : ['Матеріально відповідальна особа', 'Члени комісії']
  const title = transfer && !doc.number ? 'Запит товару' : type.title

  const name = `${title}${doc.number ? ` № ${doc.number}` : ''}`
  return a4Document({
    title: name,
    css: `
  .signs { display: flex; gap: 12mm; margin-top: 6mm; }
  .signs div { flex: 1; border-top: 0.3mm solid #000; padding-top: 1mm; font-size: 8.5pt; }`,
    top: `${ctx.subject ? `<p class="muted">${escapeHtml(ctx.subject)}</p>` : ''}<p class="muted">${escapeHtml(ctx.storeName ?? '')}${ctx.address ? `, ${escapeHtml(ctx.address)}` : ''}</p>`,
    intro: `<h1>${escapeHtml(title)}${doc.number ? ` № ${escapeHtml(doc.number)}` : transfer ? '' : ' № чернетка'}</h1>
  <p>від ${dateTime.format(new Date(doc.postedAt ?? doc.orderedAt ?? doc.updatedAt))} · склав ${escapeHtml(doc.authorName ?? '')}</p>
  ${details}`,
    running: name,
    tableHead: head,
    rows,
    tail: `${totals}<div class="signs">${signatures.map((s) => `<div>${s}</div>`).join('')}</div>`,
  })
}

/** Замовлення текстом — надіслати постачальнику в месенджер чи поштою (без цін закупівлі). */
export function orderText(doc, ctx = {}) {
  return [
    `Замовлення ${doc.number ?? ''}${ctx.storeName ? ` · ${ctx.storeName}` : ''}`.trim(),
    ...doc.lines.map((l, i) => `${i + 1}. ${l.name}${l.sku ? ` (${l.sku})` : ''} — ${qty.format(l.quantity)} ${UNITS[l.unit]?.short ?? ''}`.trim()),
  ].join('\n')
}
