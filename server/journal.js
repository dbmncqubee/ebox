/**
 * ЖУРНАЛ ДІЙ мережі: хто, коли й що зробив. Записи складає САМ СЕРВЕР зі змін, які він зберігає
 * (server/sync.js — дії пристроїв, writeServerRecords — каса на сервері): з пристрою їх не підробити,
 * і вони однакові для всіх кас, телефонів і ПК.
 *
 * Що потрапляє (порівнюємо запис «до» і «після»):
 *   товари    — додав, видалив, змінив ціну продажу / закупівлі, назву й інші поля;
 *   облік     — провів прихід, списання, інвентаризацію (нестача / надлишок), переміщення;
 *   каса      — відкрив / закрив зміну, повернення, чек зі знижкою чи з ціною, зміненою вручну, службове внесення / видача;
 *   покупці   — новий, змінив, видалив, знижка покупця;
 *   гроші     — оплата постачальнику, борг (kind 'money'); замовлення постачальнику — «облік»;
 *   налаштування — учасники, їхні правила, налаштування мережі.
 * Звичайні чеки без знижки сюди не пишемо — вони на сторінці «Чеки».
 *
 * important — те, про що варто сказати власнику («Журнал» показує лічильник нових): повернення,
 * знижка касира, ціна вручну, знижка покупця, видача з каси, видалений товар, списання, нестача в інвентаризації, закрита зміна.
 *
 * Таблиця journal (server/db.js). Бачить власник мережі й учасник із правилом мережі «Журнал дій».
 */
import { ApiError, toAccount } from './auth.js'
import { accessOf } from './access.js'
import { pool } from './db.js'
import { normalizeRules } from '../src/lib/rules.js'
import { formatShortName } from '../src/lib/user-name.js'

const DOC_LABEL = { receipt: 'прихід', writeoff: 'списання', inventory: 'інвентаризацію', transfer: 'переміщення', reprice: 'переоцінку', supplierReturn: 'повернення постачальнику', sale: 'видаткову накладну' }
// більше стількох однакових дій з товарами за раз (імпорт з Excel, дія над кількома) — одним записом
const COLLAPSE = 8

const n2 = (v) => Math.round((Number(v) || 0) * 100) / 100
const money = (v) => `${n2(v).toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`
const qty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000).replace('.', ',')
/** «Назва»; лапки вже є в назві (ТОВ «Чиста оселя») — без других. */
const quote = (s) => {
  const name = String(s ?? '').trim() || 'без назви'
  return /[«»]/.test(name) ? name : `«${name}»`
}
const price = (v, currency) => (currency && currency !== 'UAH' ? `${qty(v)} ${currency}` : money(v))

const PRODUCT_FIELDS = {
  sku: 'артикул',
  code: 'код',
  unit: 'одиницю',
  photos: 'фото',
  mainPhoto: 'головне фото',
  groupId: 'групу',
  discount: 'знижку товару',
  vat: 'ПДВ',
  minStock: 'мінімальний залишок',
  description: 'опис',
}

const NETWORK_FIELDS = {
  name: 'назву мережі',
  currencies: 'валюти',
  bonusProgram: 'бонусну програму',
  discountPolicy: 'знижки',
  productGroups: 'групи товарів',
  rounding: 'заокруглення',
  prro: 'каси ДПС',
  labelTemplates: 'шаблони етикеток',
  mainLabelTemplate: 'шаблони етикеток',
  staffHours: 'робочий час працівників',
  hours: 'робочий час магазинів і складів',
  staffAccess: 'доступ працівників',
  cashSettings: 'налаштування каси',
  devices: 'прив’язані комп’ютери',
  links: 'пов’язані точки',
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/*
 * need — що потрібно людині, щоб бачити запис (ті самі правила, що в server/access.js; аудит 2026-12-13: журнал віддавав
 * працівнику з правилом «Журнал дій» усе — ціни закупівлі, гроші постачальникам, виручку чужих магазинів):
 *   'purchase'      — ціна закупівлі або сума документа за цінами закупівлі (access.purchase);
 *   'suppliers'     — постачальники (access.suppliers);
 *   'supplierMoney' — оплати й борги постачальникам (правило мережі «Постачальники», як колекція supplierMoney);
 *   'revenue'       — виручка закритої зміни (бачить закриті зміни точки або сам у ній працював);
 *   ''              — решта (видно за видом запису й точкою — sightSql нижче).
 * Старі записи без need — server/db.js розставляє за видом і текстом (обережно: коли не ясно — приховати).
 */

/* ---------- що сталося: запис «до» і «після» → [{ kind, text, storeId?, important?, at?, need? }] ---------- */

function productEvents(old, now) {
  if (!old && now) return [{ kind: 'products', text: `Додав товар ${quote(now.name)}`, group: 'add' }]
  if (old && !now) return [{ kind: 'products', text: `Видалив товар ${quote(old.name)}`, important: true, group: 'delete' }]
  const out = []
  const name = quote(now.name)
  if (n2(old.salePrice) !== n2(now.salePrice) || (old.saleCurrency ?? 'UAH') !== (now.saleCurrency ?? 'UAH')) {
    out.push({ kind: 'prices', text: `Ціна ${name}: ${price(old.salePrice, old.saleCurrency)} → ${price(now.salePrice, now.saleCurrency)}`, group: 'price' })
  }
  if (n2(old.purchasePrice) !== n2(now.purchasePrice) || (old.purchaseCurrency ?? 'UAH') !== (now.purchaseCurrency ?? 'UAH')) {
    out.push({
      kind: 'prices',
      text: `Ціна закупівлі ${name}: ${price(old.purchasePrice, old.purchaseCurrency)} → ${price(now.purchasePrice, now.purchaseCurrency)}`,
      group: 'purchase',
      need: 'purchase',
    })
  }
  if ((old.name ?? '') !== (now.name ?? '')) out.push({ kind: 'products', text: `Перейменував товар ${quote(old.name)} → ${name}`, group: 'edit' })
  const fields = [...new Set(Object.entries(PRODUCT_FIELDS).filter(([k]) => !same(old[k], now[k])).map(([, label]) => label))]
  if (fields.length) out.push({ kind: 'products', text: `Змінив товар ${name}: ${fields.join(', ')}`, group: 'edit' })
  return out
}

function docTotal(lines) {
  return n2((lines ?? []).reduce((acc, l) => acc + (Number(l.quantity) || 0) * (Number(l.price) || 0), 0))
}

const linesWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'позиція' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'позиції' : 'позицій')

function stockDocEvents(old, now) {
  if (!now) {
    if (old && ['draft', 'request-draft'].includes(old.status)) {
      // переміщення — точка, де складали чернетку (storeId у ньому немає)
      const where = old.storeId ?? (old.status === 'request-draft' ? old.toId : old.fromId)
      return [{ kind: 'stock', text: `Видалив чернетку «${old.number ?? DOC_LABEL[old.type] ?? 'документ'}»`, storeId: where }]
    }
    return []
  }
  if (old?.status === now.status) return []
  const lines = now.lines ?? []
  const count = `${lines.length} ${linesWord(lines.length)}`
  const number = now.number ? ` ${now.number}` : ''
  const at = now.postedAt ?? now.updatedAt
  if (now.type === 'order') {
    // замовлення постачальнику: надіслане, отримане, скасоване (чернетка — ні)
    const who = now.supplier ? ` у «${now.supplier}»` : ''
    const total = `${count} на ${money(docTotal(lines))}`
    if (now.status === 'ordered') return [{ kind: 'stock', text: `Замовив товар${number}${who}: ${total}`, storeId: now.storeId, need: 'purchase' }]
    if (now.status === 'done') return [{ kind: 'stock', text: `Замовлення${number}${who} ${now.closedAt && !now.allReceived ? 'закрито' : 'отримано'}`, storeId: now.storeId }]
    if (now.status === 'cancelled') return [{ kind: 'stock', text: `Скасував замовлення${number}${who}`, storeId: now.storeId }]
    return []
  }
  if (now.status === 'posted') {
    if (now.type === 'receipt') {
      const supplier = now.supplier ? ` від «${now.supplier}»` : ''
      const debt = now.payment && now.payment.mode !== 'paid' ? (now.payment.mode === 'part' ? `, оплачено ${money(now.payment.amount)}, решта — у борг` : ', у борг') : ''
      return [{ kind: 'stock', text: `Провів прихід${number}${supplier}: ${count} на ${money(docTotal(lines))}${debt}`, storeId: now.storeId, at, need: 'purchase' }]
    }
    if (now.type === 'reprice') {
      return [{ kind: 'stock', text: `Провів переоцінку${number}: ${count}`, storeId: now.storeId, at }]
    }
    if (now.type === 'sale') {
      const who = now.customer ? ` «${now.customer}»` : ''
      const debt = now.payment && now.payment.mode !== 'paid' ? (now.payment.mode === 'part' ? `, оплачено ${money(now.payment.amount)}, решта — у борг` : ', у борг') : ''
      return [{ kind: 'stock', text: `Відвантажив покупцю${who}${number}: ${count} на ${money(docTotal(lines))}${debt}`, storeId: now.storeId, at }]
    }
    if (now.type === 'supplierReturn') {
      const who = now.supplier ? ` «${now.supplier}»` : ''
      const how = now.refund === 'debt' ? ', борг зменшено' : ', гроші повернули'
      return [{ kind: 'stock', text: `Повернув постачальнику${who}${number}: ${count} на ${money(docTotal(lines))}${how}`, storeId: now.storeId, at, need: 'purchase' }]
    }
    if (now.type === 'writeoff') {
      const reason = now.reason ? ` (${now.reason})` : ''
      return [{ kind: 'stock', text: `Списав${number}: ${count} на ${money(docTotal(lines))}${reason}`, storeId: now.storeId, at, important: true, need: 'purchase' }]
    }
    if (now.type === 'inventory') {
      let short = 0
      let shortSum = 0
      let extra = 0
      for (const l of lines) {
        const diff = (Number(l.quantity) || 0) - (Number(l.expected) || 0)
        if (diff < -0.0005) {
          short += -diff
          shortSum += -diff * (Number(l.price) || 0)
        } else if (diff > 0.0005) extra += diff
      }
      const parts = [short ? `нестача ${qty(short)} од.${shortSum ? ` на ${money(shortSum)}` : ''}` : '', extra ? `надлишок ${qty(extra)} од.` : ''].filter(Boolean)
      return [
        {
          kind: 'stock',
          text: `Провів інвентаризацію${number}: ${count}${parts.length ? `, ${parts.join(', ')}` : ', без розбіжностей'}`,
          storeId: now.storeId,
          at,
          important: short > 0,
          ...(shortSum ? { need: 'purchase' } : {}),
        },
      ]
    }
  }
  if (now.type === 'transfer') {
    const text = {
      requested: `Попросив товар${number}: ${count}`,
      sent: `Відправив переміщення${number}: ${count}`,
      received: `Прийняв переміщення${number}: ${count}`,
      rejected: `Відхилив запит${number}${now.reason ? ` (${now.reason})` : ''}`,
    }[now.status]
    if (text) return [{ kind: 'stock', text, storeId: now.status === 'received' || now.status === 'requested' ? now.toId : now.fromId, at: now.updatedAt }]
  }
  return []
}

function receiptEvent(r, storeId) {
  const number = r.number ? ` № ${r.number}` : ''
  if (r.type === 'return') {
    const of = r.refundOf?.number ? ` (чек продажу № ${r.refundOf.number})` : ''
    return { kind: 'sale', text: `Повернення${number} на ${money(r.total)}${of}`, storeId, at: r.createdAt, important: true }
  }
  // знижка касира (знижку покупця — customerDiscount — задає власник у «Покупцях», її не пишемо)
  const cashier = n2(n2(r.manualDiscount) - n2(r.customerDiscount) - n2(r.promoDiscount))
  // ціну ввели в кошику вручну (правило «Змінювати ціну товару в кошику») — власнику варто знати: яка стала й яка в картці
  const manual = r.type === 'sale' ? (r.lines ?? []).filter((l) => l?.priceManual === true) : []
  const priced = manual.length
    ? `ціну змінено вручну — ${quote(manual[0].name)} ${money(manual[0].price)}${Number(manual[0].listPrice) > 0 ? ` замість ${money(manual[0].listPrice)}` : ''}${manual.length > 1 ? ` і ще ${manual.length - 1}` : ''}`
    : ''
  if (r.type === 'sale' && cashier > 0) {
    const base = n2(r.subtotal) || n2(r.total) + n2(r.discount)
    const pct = base > 0 ? ` (${Math.round((cashier / base) * 1000) / 10}%)`.replace('.', ',') : ''
    return { kind: 'sale', text: `Чек${number} на ${money(r.total)} зі знижкою ${money(cashier)}${pct}${priced ? `; ${priced}` : ''}`, storeId, at: r.createdAt, important: true }
  }
  if (priced) return { kind: 'sale', text: `Чек${number} на ${money(r.total)}: ${priced}`, storeId, at: r.createdAt, important: true }
  return null
}

function shiftEvents(old, now) {
  if (!now) return [] // закрита зміна приходить у shiftsHistory
  const out = []
  const fresh = !old || old.id !== now.id
  if (fresh) out.push({ kind: 'sale', text: `Зміну відкрито (касир ${now.cashierName ?? '—'})`, storeId: now.storeId, at: now.openedAt })
  const seen = new Set(fresh ? [] : (old.receipts ?? []).map((r) => r.id))
  for (const r of now.receipts ?? []) {
    if (seen.has(r.id)) continue
    const e = receiptEvent(r, now.storeId)
    if (e) out.push(e)
  }
  const seenService = new Set(fresh ? [] : (old.service ?? []).map((s) => s.id))
  for (const s of now.service ?? []) {
    if (seenService.has(s.id)) continue
    out.push({
      kind: 'sale',
      text: s.type === 'in' ? `Службове внесення ${money(s.amount)}` : `Службова видача з каси ${money(s.amount)}`,
      storeId: now.storeId,
      at: s.at,
      important: s.type === 'out',
    })
  }
  return out
}

/** Чек окремим записом (зміна нового виду, server/receipts.js): новий — як новий чек у зміні; змінювати чеки ніхто не змінює. */
function receiptRecordEvents(old, now) {
  if (old || !now) return []
  const e = receiptEvent(now, now.storeId)
  return e ? [e] : []
}

function closedShiftEvents(old, now) {
  if (old || !now) return []
  const sign = (r) => (r.type === 'return' ? -1 : 1)
  // зміна нового виду — підсумки в шапці (summary), чеки окремо
  const net = now.summary ? Number(now.summary.net) || 0 : (now.receipts ?? []).reduce((acc, r) => acc + sign(r) * (Number(r.total) || 0), 0)
  const count = now.summary ? Number(now.summary.sales) || 0 : (now.receipts ?? []).filter((r) => r.type === 'sale').length
  const how = now.autoClosed ? 'Зміну закрито автоматично' : 'Зміну закрито'
  return [{ kind: 'sale', text: `${how}: виручка ${money(net)}, чеків ${count} (касир ${now.cashierName ?? '—'})`, storeId: now.storeId, at: now.closedAt, important: true, need: 'revenue' }]
}

/** Відкладені кошики (замовлення / бронь, власник 2026-12-03) — у «Каса». */
function savedCartEvents(old, now) {
  const label = (c) => `${c.number ?? ''} «${c.name ?? ''}»`.trim()
  const where = (c) => ({ kind: 'sale', storeId: c.storeId })
  if (!old && now) return [{ ...where(now), text: `Відклав кошик ${label(now)}${now.paid ? ` — оплачено ${money(now.paid.amount ?? 0)}` : ''}` }]
  if (old && !now) return [{ ...where(old), text: `Видалив відкладений кошик ${label(old)}`, important: true }]
  if (old.status !== now.status && now.status === 'issued') return [{ ...where(now), text: `Видав відкладений кошик ${label(now)}` }]
  if (old.status !== now.status && now.status === 'cancelled') return [{ ...where(now), text: `Скасував відкладений кошик ${label(now)}`, important: true }]
  return [{ ...where(now), text: `Змінив відкладений кошик ${label(now)}` }]
}

function customerEvents(old, now) {
  const name = (c) => [c?.firstName, c?.lastName].filter(Boolean).join(' ') || c?.phone || 'покупець'
  if (!old && now && now.opening?.bonus > 0) {
    return [{ kind: 'customers', text: `Новий покупець «${name(now)}» з бонусами ${qty(now.opening.bonus)} — перенесено з іншої програми`, important: true }]
  }
  if (!old && now) return [{ kind: 'customers', text: `Новий покупець «${name(now)}»` }]
  if (old && !now) return [{ kind: 'customers', text: `Видалив покупця «${name(old)}»`, important: true }]
  const out = []
  // ручна зміна бонусів («Покупці»): adjust — остання, з власним id
  if (now.adjust?.id && now.adjust.id !== old.adjust?.id) {
    const a = now.adjust
    const sign = a.amount > 0 ? '+' : ''
    out.push({
      kind: 'customers',
      text: `Бонуси «${name(now)}»: ${sign}${qty(a.amount)} → ${qty(now.bonus)}${a.note ? ` (${a.note})` : ''}`,
      important: true,
    })
  }
  // знижка покупця (понад правила магазину) — важливе
  if (n2(old.discount) !== n2(now.discount)) {
    out.push({ kind: 'customers', text: `Знижка покупця «${name(now)}»: ${qty(old.discount ?? 0)}% → ${qty(now.discount ?? 0)}%`, important: true })
  }
  const changed = ['firstName', 'lastName', 'phone', 'email', 'note', 'birthday'].filter((k) => (old[k] ?? '') !== (now[k] ?? ''))
  if (changed.length) out.push({ kind: 'customers', text: `Змінив покупця «${name(now)}»` })
  return out
}

function supplierEvents(old, now) {
  if (!old && now) return [{ kind: 'stock', text: `Додав постачальника ${quote(now.name)}`, need: 'suppliers' }]
  if (old && !now) return [{ kind: 'stock', text: `Видалив постачальника ${quote(old.name)}`, important: true, need: 'suppliers' }]
  const changed = ['name', 'phone', 'contact', 'taxId', 'note'].some((k) => (old[k] ?? '') !== (now[k] ?? ''))
  return changed ? [{ kind: 'stock', text: `Змінив постачальника ${quote(now.name)}`, need: 'suppliers' }] : []
}

/** Гроші постачальнику: оплата / борг без приходу. */
function supplierMoneyEvents(old, now) {
  const what = (m) => `${price(m.amount, m.currency)}${m.note ? ` (${m.note})` : ''}`
  if (!old && now) {
    return [{ kind: 'money', text: now.kind === 'pay' ? `Оплатив постачальнику ${quote(now.supplierName)}: ${what(now)}` : `Додав борг постачальнику ${quote(now.supplierName)}: ${what(now)}`, important: true, need: 'supplierMoney' }]
  }
  if (old && !now) return [{ kind: 'money', text: `Видалив ${old.kind === 'pay' ? 'оплату постачальнику' : 'борг постачальнику'} ${quote(old.supplierName)}: ${what(old)}`, important: true, need: 'supplierMoney' }]
  return []
}

function networkEvents(old, now, names) {
  if (!old || !now) return []
  const out = []
  const person = (id) => names.get(id) ?? 'учасник'
  const before = new Set(old.memberIds ?? [])
  const after = new Set(now.memberIds ?? [])
  for (const id of after) if (!before.has(id)) out.push({ kind: 'settings', text: `Додав учасника ${person(id)}`, important: true })
  for (const id of before) if (!after.has(id)) out.push({ kind: 'settings', text: `Прибрав учасника ${person(id)}`, important: true })
  for (const id of after) {
    if (!before.has(id)) continue
    const a = normalizeRules(old.memberPermissions?.[id], old)
    const b = normalizeRules(now.memberPermissions?.[id], now)
    if (!same(a, b)) out.push({ kind: 'settings', text: `Змінив правила: ${person(id)}`, important: true })
  }
  for (const kind of ['stores', 'warehouses']) {
    const word = kind === 'stores' ? 'магазин' : 'склад'
    const was = new Map((old[kind] ?? []).map((x) => [x.id, x]))
    const is = new Map((now[kind] ?? []).map((x) => [x.id, x]))
    for (const [id, x] of is) {
      if (!was.has(id)) out.push({ kind: 'settings', text: `Створив ${word} ${quote(x.name)}` })
      else if ((was.get(id).name ?? '') !== (x.name ?? '')) out.push({ kind: 'settings', text: `Перейменував ${word} ${quote(was.get(id).name)} → ${quote(x.name)}` })
    }
    for (const [id, x] of was) if (!is.has(id)) out.push({ kind: 'settings', text: `Прибрав ${word} ${quote(x.name)}`, important: true })
  }
  const fields = [...new Set(Object.entries(NETWORK_FIELDS).filter(([k]) => !same(old[k], now[k])).map(([, label]) => label))]
  if (fields.length) out.push({ kind: 'settings', text: `Змінив налаштування: ${fields.join(', ')}` })
  return out
}

/**
 * Записи журналу для однієї зміненої колекції: old / now — дані «до» і «після» (null — немає / видалено).
 * names — Map(userId → коротке ім’я) для учасників мережі.
 */
export function describe(collection, old, now, names = new Map()) {
  switch (collection) {
    case 'products':
      return productEvents(old, now)
    case 'stockDocs':
      return stockDocEvents(old, now)
    case 'shifts':
      return shiftEvents(old, now)
    case 'shiftsHistory':
      return closedShiftEvents(old, now)
    case 'receipts':
      return receiptRecordEvents(old, now)
    case 'customers':
      return customerEvents(old, now)
    case 'savedCarts':
      return savedCartEvents(old, now)
    case 'suppliers':
      return supplierEvents(old, now)
    case 'supplierMoney':
      return supplierMoneyEvents(old, now)
    case 'networks':
      return networkEvents(old, now, names)
    default:
      return []
  }
}

/* ---------- запис у базу ---------- */

/** Коротке ім’я людини з бази. */
async function nameOf(client, userId, cache) {
  if (!userId) return 'EBox'
  if (cache.has(userId)) return cache.get(userId)
  const row = (await client.query('SELECT * FROM users WHERE id = $1', [userId])).rows[0]
  const name = row ? formatShortName(toAccount(row)) : '—'
  cache.set(userId, name)
  return name
}

/**
 * Збирач записів однієї транзакції: add(...) для кожної зміни, flush(client) — у базу (тією ж транзакцією).
 * Багато однакових дій з товарами (імпорт, дія над кількома) — одним записом.
 */
export function createJournal(userId) {
  const items = []
  const names = new Map()
  return {
    async add(client, { collection, networkId, old, now }) {
      if (!networkId) return
      let list
      try {
        if (collection === 'networks') {
          const ids = [...new Set([...(old?.memberIds ?? []), ...(now?.memberIds ?? [])])]
          for (const id of ids) await nameOf(client, id, names)
        }
        list = describe(collection, old, now, names)
      } catch (err) {
        console.error('journal describe', collection, err)
        return
      }
      for (const e of list) items.push({ ...e, collection, networkId })
    },
    async flush(client) {
      if (!items.length) return
      const out = []
      const groups = new Map()
      for (const e of items) {
        if (e.collection !== 'products' || !e.group) {
          out.push(e)
          continue
        }
        const key = `${e.networkId}|${e.group}`
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(e)
      }
      const WORD = { add: 'Додав', delete: 'Видалив', price: 'Змінив ціну', purchase: 'Змінив ціну закупівлі', edit: 'Змінив' }
      for (const list of groups.values()) {
        if (list.length <= COLLAPSE) out.push(...list)
        else {
          const first = list[0]
          out.push({
            ...first,
            text: `${WORD[first.group]} ${list.length} товарів (${list.slice(0, 3).map((e) => e.text.match(/«[^»]*»/)?.[0] ?? '').filter(Boolean).join(', ')} …)`,
          })
        }
      }
      const who = await nameOf(client, userId, names)
      const when = (e) => (e.at && !Number.isNaN(Date.parse(e.at)) && Date.parse(e.at) <= Date.now() + 60_000 ? new Date(e.at) : new Date())
      // усі рядки — одним запитом (імпорт 500 покупців — не 500 запитів під спільним замком)
      await client.query(
        `INSERT INTO journal (network_id, store_id, at, user_id, user_name, kind, text, important, need)
         SELECT t.network_id, t.store_id, t.at, $1, $2, t.kind, t.text, t.important, t.need
           FROM unnest($3::text[], $4::text[], $5::timestamptz[], $6::text[], $7::text[], $8::boolean[], $9::text[])
                WITH ORDINALITY AS t(network_id, store_id, at, kind, text, important, need, n) ORDER BY t.n`,
        [
          userId ?? null,
          who,
          out.map((e) => e.networkId),
          out.map((e) => e.storeId ?? null),
          out.map((e) => when(e).toISOString()),
          out.map((e) => e.kind),
          out.map((e) => e.text.slice(0, 500)),
          out.map((e) => Boolean(e.important)),
          out.map((e) => e.need ?? ''),
        ]
      )
      items.length = 0
    },
  }
}

/* ---------- читання ---------- */

/** Мережі, журнал яких людина бачить: власник або правило мережі «Журнал дій». → Map(id → мережа) */
export async function journalNetworks(userId) {
  const { rows } = await pool.query(
    `SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted
       AND (data->>'ownerId' = $1 OR (data->'memberIds') ? $1)`,
    [userId]
  )
  const out = new Map()
  for (const r of rows) {
    const n = r.data
    if (n.ownerId === userId || normalizeRules(n.memberPermissions?.[userId], n).network.journal) out.set(r.id, n)
  }
  return out
}

/**
 * Умова SQL: які записи журналу мереж nets (Map id → мережа) видно людині userId — ті самі правила, що server/access.js
 * (accessOf): ціни закупівлі — лише з доступом до них, гроші постачальникам — з правилом «Постачальники», записи точок —
 * лише своїх точок (облік — де бачить документи, каса — де бачить зміни, виручка закритої зміни — де бачить закриті зміни
 * або сам у ній працював), товари / покупці — з правилами, де вони потрібні. Власнику — уся мережа. params доповнюється.
 */
export function sightSql(nets, userId, params) {
  const p = (v) => {
    params.push(v)
    return `$${params.length}`
  }
  const parts = []
  for (const [id, n] of nets) {
    const a = accessOf({ ...n, id }, userId)
    const net = `network_id = ${p(id)}`
    if (a.owner) {
      parts.push(`(${net})`)
      continue
    }
    const needs = ['', 'revenue']
    if (a.purchase) needs.push('purchase')
    if (a.suppliers) needs.push('suppliers')
    if (a.net('suppliers')) needs.push('supplierMoney')
    const kinds = [`kind = 'settings'`, `kind = 'money'`]
    if (a.products) kinds.push(`kind IN ('products', 'prices')`)
    if (a.customers) kinds.push(`kind = 'customers'`)
    kinds.push(`(kind = 'stock' AND (store_id = ANY(${p([...a.docsAt])}::text[]) OR (store_id IS NULL AND need = 'suppliers')))`)
    kinds.push(
      `(kind = 'sale' AND CASE WHEN need = 'revenue' THEN store_id = ANY(${p([...a.shiftsAllAt])}::text[]) OR user_id = ${p(userId)}` +
        ` ELSE store_id = ANY(${p([...a.shiftsAt])}::text[]) END)`
    )
    parts.push(`(${net} AND COALESCE(need, '') = ANY(${p(needs)}::text[]) AND (${kinds.join(' OR ')}))`)
  }
  return parts.length ? `(${parts.join(' OR ')})` : 'FALSE'
}

/**
 * GET /api/journal?networkId=&storeId=&kind=&userId=&important=1&from=&to=&before=<id>
 * → { entries: [{ id, networkId, storeId, at, userId, userName, kind, text, important }], more }
 * Без networkId — усі мережі, журнал яких людина бачить. Нові зверху, по 100.
 */
export async function listJournal({ user }, url) {
  const p = url.searchParams
  const nets = await journalNetworks(user.id)
  const wanted = p.get('networkId') ? [p.get('networkId')].filter((id) => nets.has(id)) : [...nets.keys()]
  if (p.get('networkId') && !wanted.length) throw new ApiError(403, 'Немає доступу до журналу цієї мережі')
  if (!wanted.length) return { entries: [], more: false }
  const params = [wanted]
  let sql = 'SELECT id, network_id, store_id, at, user_id, user_name, kind, text, important FROM journal WHERE network_id = ANY($1)'
  // лише те, що людині дозволено бачити (аудит 2026-12-13)
  sql += ` AND ${sightSql(new Map(wanted.map((id) => [id, nets.get(id)])), user.id, params)}`
  const add = (cond, value) => {
    params.push(value)
    sql += ` AND ${cond.replace('?', `$${params.length}`)}`
  }
  if (p.get('storeId')) add('store_id = ?', p.get('storeId'))
  if (p.get('kind')) add('kind = ?', p.get('kind'))
  if (p.get('userId')) add('user_id = ?', p.get('userId'))
  if (p.get('important') === '1') sql += ' AND important'
  if (p.get('from') && !Number.isNaN(Date.parse(p.get('from')))) add('at >= ?', new Date(p.get('from')))
  if (p.get('to') && !Number.isNaN(Date.parse(p.get('to')))) add('at < ?', new Date(p.get('to')))
  if (Number(p.get('before')) > 0) add('id < ?', Number(p.get('before')))
  sql += ' ORDER BY id DESC LIMIT 101'
  const { rows } = await pool.query(sql, params)
  return {
    entries: rows.slice(0, 100).map((r) => ({
      id: Number(r.id),
      networkId: r.network_id,
      storeId: r.store_id,
      at: r.at instanceof Date ? r.at.toISOString() : r.at,
      userId: r.user_id,
      userName: r.user_name,
      kind: r.kind,
      text: r.text,
      important: r.important,
    })),
    more: rows.length > 100,
  }
}

/**
 * GET /api/journal/unread?after=<id> → { count, last } — скільки ВАЖЛИВИХ записів (не своїх) після after
 * у мережах, журнал яких людина бачить; last — найновіший id (позначити прочитаним).
 */
export async function unreadJournal({ user }, url) {
  const map = await journalNetworks(user.id)
  const nets = [...map.keys()]
  if (!nets.length) return { count: 0, last: 0, allowed: false }
  const after = Math.max(0, Number(url.searchParams.get('after')) || 0)
  // лише видимі людині записи (sightSql — так само, як у listJournal), інакше лічильник кликав би на приховане
  const params = [nets, after, user.id]
  const sight = sightSql(map, user.id, params)
  // лічимо лише нове (id > after — за індексом journal_network), а не весь журнал мережі; найновіший id — окремо (з індексу)
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM journal WHERE network_id = ANY($1) AND id > $2 AND important AND user_id IS DISTINCT FROM $3 AND ${sight})::int AS count,
            (SELECT COALESCE(max(id), 0) FROM journal WHERE network_id = ANY($1))::bigint AS last`,
    params
  )
  // найновіший важливий (не свій) — для спливного повідомлення «Нове в журналі»
  let latest = null
  if (rows[0].count > 0) {
    const top = await pool.query(
      `SELECT text, user_name FROM journal WHERE network_id = ANY($1) AND important AND id > $2 AND user_id IS DISTINCT FROM $3 AND ${sight}
       ORDER BY id DESC LIMIT 1`,
      params
    )
    if (top.rows[0]) latest = { text: top.rows[0].text, userName: top.rows[0].user_name }
  }
  return { count: rows[0].count, last: Number(rows[0].last), latest, allowed: true }
}
