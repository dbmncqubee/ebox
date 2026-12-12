/**
 * Гроші повернення — тим самим способом, що й оплата (власник 2026-12-12: «если картой оплатили значит только на карту можно
 * вернуть также для наличных и смешанный платеж»). Чисті функції без залежностей — одні й ті самі для каси на пристрої
 * (lib/shifts refundSplit) і для сервера (server/cash.js checkReturn): сервер звіряє, що термінал запропонував правильно.
 */
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100

/** Частини оплати чека: { cash, card } (старі чеки — за способом оплати). */
export function paymentParts(receipt) {
  if (receipt?.payments) return { cash: Number(receipt.payments.cash) || 0, card: Number(receipt.payments.card) || 0 }
  const total = Number(receipt?.total) || 0
  return receipt?.method === 'card' ? { cash: 0, card: total } : { cash: total, card: 0 }
}

/**
 * Як виплатити повернення amount за чеком продажу original, коли за ним уже є повернення previous (чеки повернення):
 * спершу на картку — скільки ще не повернуто з карткової частини оплати, решта — готівкою. Отже: оплатили карткою — усе на
 * картку; готівкою — усе готівкою; змішано — спершу картка, потім готівка. → { cash, card } (готівку каса ще заокруглює до 10 коп.)
 */
export function refundSplitOf(original, previous, amount) {
  const paid = paymentParts(original)
  const back = (previous ?? []).reduce((acc, r) => acc + paymentParts(r).card, 0)
  const cardLeft = Math.max(0, round2(paid.card - back))
  const card = round2(Math.min(round2(amount), cardLeft))
  return { cash: round2(round2(amount) - card), card }
}
