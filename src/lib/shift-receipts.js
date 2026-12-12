/**
 * Чеки каси окремими записами (server/receipts.js, з 2026-12-12) → у зміни локальної копії (src/lib/sync.js applyRemote).
 * Сервер віддає зміну нового виду (receiptsApart) шапкою, а кожен чек — своїм записом 'receipts' з позначками, де він (shiftId…);
 * екрани ж читають shift.receipts, як і раніше: синхронізація вкладає чек у його зміну. Без залежностей — перевірка в Node
 * (scripts/shift-receipts-selftest.mjs).
 */

// поля місця чека в записі сервера — у зміні на пристрої чек без них (як у старих змінах)
const RECEIPT_PLACE = ['shiftId', 'registrarId', 'storeId', 'networkId', 'noCost']

/** Зміна нового виду: чеки — окремими записами, шапка приходить без них. */
export const apartShift = (shift) => shift?.receiptsApart === true

/** Порядок чеків у зміні — як вони йшли (номер, потім час). */
export const byReceiptNumber = (a, b) => (Number(a.number) || 0) - (Number(b.number) || 0) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))

/**
 * Чек із запису сервера → як у зміні: без полів місця; собівартість приховано (noCost), а тут вона відома (спільний пристрій,
 * інший профіль її бачить) — лишаємо відому.
 */
export function receiptForShift(data, local, shared) {
  const out = { ...data }
  for (const key of RECEIPT_PLACE) delete out[key]
  if (data.noCost && shared && local) {
    out.lines = (out.lines ?? []).map((l, i) => (local.lines?.[i] && 'cost' in local.lines[i] ? { ...l, cost: local.lines[i].cost } : l))
  }
  return out
}

/**
 * Вкласти чеки в зміни колекції. map — Map(ключ → зміна): shifts — за id каси, shiftsHistory — за id зміни (міняється на місці,
 * новими об’єктами змін). pending — Map(id чека → { id, data, deleted }): вкладені звідси зникають, решта чекає своєї зміни.
 * others — мережі, які бачить ще один профіль пристрою; same(a, b) — однакові дані. → чи змінилось щось.
 */
export function attachReceipts(map, pending, others, same) {
  if (!pending.size) return false
  const keyOf = new Map()
  for (const [key, shift] of map) if (shift?.id) keyOf.set(shift.id, key)
  const touched = new Map() // ключ зміни → { list, at: Map(id чека → позиція) }
  for (const [id, r] of pending) {
    const shiftId = r.data?.shiftId
    const key = shiftId ? keyOf.get(shiftId) : null
    if (key == null) continue
    pending.delete(id)
    let entry = touched.get(key)
    if (!entry) {
      const list = [...(map.get(key).receipts ?? [])]
      entry = { list, at: new Map(list.map((x, i) => [x.id, i])), changed: false }
      touched.set(key, entry)
    }
    const at = entry.at.get(id)
    if (r.deleted) {
      if (at === undefined) continue
      entry.list[at] = null
      entry.at.delete(id)
    } else {
      const receipt = receiptForShift(r.data, at === undefined ? null : entry.list[at], others.has(r.data.networkId))
      if (at !== undefined && same(entry.list[at], receipt)) continue
      if (at !== undefined) entry.list[at] = receipt
      else entry.at.set(id, entry.list.push(receipt) - 1)
    }
    entry.changed = true
  }
  let changed = false
  for (const [key, { list, changed: dirty }] of touched) {
    if (!dirty) continue
    map.set(key, { ...map.get(key), receipts: list.filter(Boolean).sort(byReceiptNumber) })
    changed = true
  }
  return changed
}
