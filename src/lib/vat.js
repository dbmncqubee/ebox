/**
 * ПДВ у чеках платника ПДВ (Положення № 13: літера ставки біля товару й підсумки податку за
 * ставками; ДПС: CHECKTAX / LETTERS у чеку, TAXES у Z-звіті). Ціни в EBox — З ПДВ (податок усередині ціни).
 *
 * Ставка — у картці товару (product.vat), літера — фіксована для всіх мереж EBox:
 *   А — ПДВ 20 %, Б — ПДВ 7 %, В — ПДВ 14 %, Г — ПДВ 0 %, Д — без ПДВ (звільнено / не об’єкт).
 * Платник ПДВ — господарська одиниця з ІПН (unit.ipn з ДПС). Неплатнику ставки не потрібні.
 * Без залежностей від решти програми — перевіряється в Node (scripts/fiscal-selftest.mjs).
 */

export const VAT_RATES = {
  20: { letter: 'А', prc: 20, label: 'ПДВ 20 %' },
  7: { letter: 'Б', prc: 7, label: 'ПДВ 7 %' },
  14: { letter: 'В', prc: 14, label: 'ПДВ 14 %' },
  0: { letter: 'Г', prc: 0, label: 'ПДВ 0 %' },
  free: { letter: 'Д', prc: 0, label: 'Без ПДВ', exempt: true },
}
export const VAT_ORDER = ['20', '7', '14', '0', 'free']
export const DEFAULT_VAT = '20'

/** Ставка товару / рядка чека (не задано — 20 %). */
export const vatKey = (value) => (VAT_RATES[value] ? String(value) : DEFAULT_VAT)

/** Значення з Excel / тексту: «20», «20%», «7 %», «0», «без ПДВ» → ключ або null (не розпізнано). */
export function parseVat(text) {
  const clean = String(text ?? '').trim().toLocaleLowerCase('uk').replace(/\s|%|пдв/g, '')
  if (!clean) return null
  if (/^(без|звільн|необ|free|-)/.test(clean)) return 'free'
  return VAT_RATES[clean] && clean !== 'free' ? clean : null
}

const round2 = (value) => Math.round(value * 100) / 100

/**
 * Податки чека за ставками: lines [{ price, quantity, vat }], discount — знижка на весь чек (бонуси),
 * ділиться між ставками пропорційно вартості. Як в офіційних прикладах ДПС:
 *   TURNOVER — обіг за ставкою (до знижки), SOURCESUM — база після знижки, SUM — податок з бази
 *   (усередині ціни: база × ставка / (100 + ставка)).
 * → [{ key, letter, prc, name, exempt, turnover, sourceSum, sum }] у порядку А, Б, В, Г, Д.
 */
export function receiptTaxes(lines = [], discount = 0) {
  // знижка позиції на касі (line.discount) — у своїй ставці; решта знижки чека (бонуси) — пропорційно
  const groups = new Map()
  const own = new Map()
  for (const line of lines) {
    const key = vatKey(line.vat)
    groups.set(key, round2((groups.get(key) ?? 0) + round2((line.price ?? 0) * (line.quantity ?? 0))))
    own.set(key, round2((own.get(key) ?? 0) + (Number(line.discount) > 0 ? Number(line.discount) : 0)))
  }
  const ownTotal = round2([...own.values()].reduce((acc, v) => acc + v, 0))
  const net = new Map([...groups].map(([key, sum]) => [key, round2(sum - (own.get(key) ?? 0))]))
  const total = round2([...net.values()].reduce((acc, v) => acc + v, 0))
  const rest = Math.max(0, round2((discount || 0) - ownTotal))
  const keys = VAT_ORDER.filter((key) => groups.has(key))
  let left = round2(Math.min(rest, total))
  return keys.map((key, index) => {
    const rate = VAT_RATES[key]
    const turnover = groups.get(key)
    const share = index === keys.length - 1 ? left : total > 0 ? round2((rest * net.get(key)) / total) : 0
    left = round2(left - share)
    const sourceSum = round2(net.get(key) - share)
    return {
      key,
      letter: rate.letter,
      prc: rate.prc,
      name: rate.exempt ? 'Без ПДВ' : 'ПДВ',
      exempt: Boolean(rate.exempt),
      turnover,
      sourceSum,
      sum: rate.prc ? round2((sourceSum * rate.prc) / (100 + rate.prc)) : 0,
    }
  })
}

/** Податки кількох чеків разом (Z-звіт): суми за літерами. */
export function sumTaxes(lists) {
  const byKey = new Map()
  for (const list of lists) {
    for (const tax of list) {
      const acc = byKey.get(tax.key) ?? { ...tax, turnover: 0, sourceSum: 0, sum: 0 }
      acc.turnover = round2(acc.turnover + tax.turnover)
      acc.sourceSum = round2(acc.sourceSum + tax.sourceSum)
      acc.sum = round2(acc.sum + tax.sum)
      byKey.set(tax.key, acc)
    }
  }
  return VAT_ORDER.filter((key) => byKey.has(key)).map((key) => byKey.get(key))
}
