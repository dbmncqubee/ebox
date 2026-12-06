/**
 * ЕЛЕКТРОННИЙ ЧЕК: у кожного чека (продаж і повернення) — publicId, 22 випадкові символи (src/lib/ereceipt.js).
 * GET /api/public/receipt/<publicId> — БЕЗ входу (посилання / QR для покупця): чек і реквізити продавця для показу.
 * Не віддаємо зайвого: покупець — лише ім’я (телефону немає: покупець його знає, а посилання можуть переслати), без id людей.
 * Чек ще не на сервері (проведено без зв’язку, пристрій ще не синхронізувався) — 404 «Чек ще не надійшов».
 */
import { ApiError } from './auth.js'
import { pool } from './db.js'

const ID_RE = /^[A-Za-z0-9_-]{16,64}$/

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
    address: unit?.address || store?.address || '',
    taxLine: unit?.ipn ? `ПН ${unit.ipn}` : taxId ? `ІД ${taxId}` : null,
    vatPayer: Boolean(unit?.ipn),
    fiscalNumber: registrar?.fiscalNumber ?? null,
    // назва каси — назва ПРРО з ДПС (src/lib/kasy-core.js)
    registrarName: registrar ? String(registrar.name ?? '').trim() || `ФН ${registrar.fiscalNumber}` : null,
    storeName: store?.name ?? null,
    layoutRaw: network?.receiptLayout ?? {},
  }
}

/** Чек для покупця: без id людей, без телефону покупця й без собівартості. */
function publicReceipt(r) {
  const { sellerId: _s, refundedById: _r, customer, ...rest } = r
  return {
    ...rest,
    lines: (rest.lines ?? []).map(({ cost: _c, ...l }) => l),
    ...(customer ? { customer: { name: String(customer.name ?? '').split(' ')[0] } } : {}),
  }
}

export async function publicReceiptById(id) {
  if (!ID_RE.test(String(id ?? ''))) throw new ApiError(404, 'Чек не знайдено', { code: 'NOT_FOUND' })
  const { rows } = await pool.query(
    `SELECT data FROM records
     WHERE collection IN ('shifts', 'shiftsHistory') AND NOT deleted
       AND data->'receipts' @> $1::jsonb
     LIMIT 1`,
    [JSON.stringify([{ publicId: id }])]
  )
  const shift = rows[0]?.data
  const receipt = shift?.receipts?.find((r) => r.publicId === id)
  if (!receipt) throw new ApiError(404, 'Чек ще не надійшов. Спробуйте за хвилину.', { code: 'NOT_FOUND' })
  const network = (await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1 AND NOT deleted", [shift.networkId])).rows[0]?.data
  return {
    receipt: publicReceipt({ ...receipt, mode: receipt.mode ?? shift.mode }),
    place: placeOf(network, shift.storeId, shift.prroId ?? shift.registrarId),
  }
}
