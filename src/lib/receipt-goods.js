/**
 * Що в чеку — коротко, для списків «Чеки» й «Повернення» (власник 2026-12-16: видно, що продали, а не слово «Продаж»):
 * перші max назв із кількістю (одна штука — без «×1») і скільки ще позицій.
 */
export function goodsText(receipt, max = 2) {
  const lines = receipt?.lines ?? []
  const names = lines.slice(0, max).map((l) => (l.quantity === 1 ? l.name : `${l.name} ×${String(l.quantity).replace('.', ',')}`))
  return names.join(', ') + (lines.length > max ? ` і ще ${lines.length - max}` : '')
}
