/**
 * ЕЛЕКТРОННИЙ ЧЕК: у кожного чека (продаж і повернення) — publicId, 22 випадкові символи (src/lib/ereceipt.js).
 * GET /api/public/receipt/<publicId> — БЕЗ входу (посилання / QR для покупця): чек і реквізити продавця для показу.
 * Не віддаємо зайвого: покупець — лише ім’я (телефону немає: покупець його знає, а посилання можуть переслати), без id людей.
 * Лише чеки, які провів сам сервер (runtime = server; з пристроїв такі зміни не приймаються — server/access.js guardPut): інакше
 * будь-хто після реєстрації надсилав би вигаданий «чек» будь-якого магазину й показував його за адресою ebox.org.ua (аудит безпеки 2026-12-09).
 * Чек ще не на сервері (проведено без зв’язку, пристрій ще не синхронізувався) — 404 «Чек ще не надійшов».
 */
import { ApiError } from './auth.js'
import { pool } from './db.js'
import { findReceipts, shiftHeaders } from './receipts.js'

const ID_RE = /^[A-Za-z0-9_-]{22}$/ // 16 випадкових байтів base64url (server/cash.js safePublicId)

/** Реквізити продавця для чека (як lib/prro receiptPlace; вигляд чека — layoutRaw, нормалізує сторінка). */
function placeOf(network, storeId, prroId) {
  const prro = network?.prro?.source === 'dps' ? network.prro : null
  const unit = prro?.units?.find((u) => u.storeId === storeId) ?? null
  // ПРРО зміни (каса EBox має свій id; стара зміна — id каси = id ПРРО)
  const registrar = unit?.registrars?.find((r) => r.id === prroId)
  const store = network?.stores?.find((s) => s.id === storeId)
  const taxId = unit?.tin ?? prro?.subject?.taxId ?? null
  return {
    subject: unit?.orgName ?? prro?.subject?.name ?? null,
    unitName: unit?.name ?? store?.name ?? null,
    address: String(unit?.address ?? '').trim() || store?.address || '',
    taxLine: unit?.ipn ? `ПН ${unit.ipn}` : taxId ? `ІД ${taxId}` : null,
    vatPayer: Boolean(unit?.ipn),
    fiscalNumber: registrar?.fiscalNumber ?? null,
    // назва каси — назва ПРРО з ДПС (src/lib/kasy-core.js)
    registrarName: registrar ? String(registrar.name ?? '').trim() || `ФН ${registrar.fiscalNumber}` : null,
    storeName: store?.name ?? null,
  }
}

/** Лише перелічені поля об’єкта (порожні — геть). */
const pick = (obj, keys) => {
  if (!obj || typeof obj !== 'object') return undefined
  const out = {}
  for (const key of keys) if (obj[key] !== undefined && obj[key] !== null) out[key] = obj[key]
  return Object.keys(out).length ? out : undefined
}

const RECEIPT_FIELDS = ['type', 'number', 'localNumber', 'fiscalNumber', 'offline', 'controlNumber', 'mac', 'mode', 'createdAt', 'total', 'fiscalSum', 'subtotal', 'discount', 'manualDiscount', 'vatPayer', 'nofiscal', 'publicId', 'method', 'cashierName']
const LINE_FIELDS = ['name', 'code', 'sku', 'quantity', 'price', 'discount', 'unit', 'vat', 'serials', 'uktzed', 'excise', 'stamps']

/**
 * Чек для покупця — ЛИШЕ те, що надруковано на чеку (аудит 2026-12-06: раніше віддавали все, крім кількох полів, — і залишок бонусів
 * покупця, причину повернення, хто повертав, внутрішні id; посилання пересилають). Покупець — лише ім’я, без телефону й залишку бонусів.
 */
function publicReceipt(r) {
  return {
    ...pick(r, RECEIPT_FIELDS),
    lines: (Array.isArray(r.lines) ? r.lines : []).map((l) => pick(l, LINE_FIELDS) ?? {}),
    payments: pick(r.payments, ['cash', 'card', 'received', 'change', 'rounding']),
    card: pick(r.card, ['paymentSystem', 'pan', 'authCode', 'rrn', 'terminalId', 'acquirer', 'bank', 'merchant']),
    partPay: pick(r.partPay, ['kind', 'order', 'paid']),
    refundOf: pick(r.refundOf, ['fiscalNumber', 'number']),
    bonus: pick(r.bonus, ['accrued', 'spent', 'withdrawn', 'restored']),
    ...(r.customer?.name ? { customer: { name: String(r.customer.name).split(' ')[0] } } : {}),
  }
}

export async function publicReceiptById(id) {
  if (!ID_RE.test(String(id ?? ''))) throw new ApiError(404, 'Чек не знайдено', { code: 'NOT_FOUND' })
  // чек — окремим записом або всередині старої зміни (server/receipts.js); зміна — заради мережі, магазину й ПРРО
  const hit = (await findReceipts({ publicId: id }, { limit: 1 }))[0]
  const shift = hit ? (await shiftHeaders([hit])).get(hit.shiftId)?.shift : null
  const receipt = shift ? hit.receipt : null
  if (!receipt) throw new ApiError(404, 'Чек ще не надійшов. Спробуйте за хвилину.', { code: 'NOT_FOUND' })
  const network = (await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1 AND NOT deleted", [shift.networkId])).rows[0]?.data
  return {
    receipt: publicReceipt({ ...receipt, mode: receipt.mode ?? shift.mode }),
    place: placeOf(network, shift.storeId, shift.prroId ?? shift.registrarId),
  }
}
