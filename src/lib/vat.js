/**
 * ПДВ у чеках платника ПДВ (Положення № 13: літера ставки біля товару й підсумки податку за
 * ставками; ДПС: CHECKTAX / LETTERS у чеку, TAXES у Z-звіті). Ціни в EBox — З ПДВ (податок усередині ціни).
 *
 * Ставка — у картці товару (product.vat), літера — фіксована для всіх мереж EBox:
 *   А — ПДВ 20 %, Б — ПДВ 7 %, В — ПДВ 14 %, Г — ПДВ 0 %, Д — без ПДВ (звільнено / не об’єкт).
 * Платник ПДВ — господарська одиниця з ІПН (unit.ipn з ДПС). Неплатнику ставки не потрібні.
 * Роздрібний акциз 5 % (ПКУ 215.3.10; алкоголь і пиво — платить магазин, і платник ПДВ, і ні): літера Е, у CHECKTAX — TYPE 1
 * «Акциз». Акциз усередині ціни: акциз = база × 5 / 105; база ПДВ такого товару — без акцизу (ПКУ 214.1.4), як в офіційному
 * прикладі ДПС «Два податки»: ціна 259,90 → акциз 12,38, ПДВ (259,90 − 12,38) × 20 / 120 = 41,25.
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
/** Роздрібний акциз (рядок чека line.excise = 5). */
export const EXCISE_TAX = { key: 'excise', type: 1, letter: 'Е', prc: 5, name: 'Акциз', label: 'Акциз 5 %' }
const TAX_ORDER = [...VAT_ORDER, 'excise']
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

/** Рядок чека з роздрібним акцизом. */
const hasExcise = (line) => Number(line?.excise) === EXCISE_TAX.prc

/**
 * Податки чека: lines [{ price, quantity, vat, excise? }], discount — знижка на весь чек (бонуси),
 * ділиться між ставками пропорційно вартості. Як в офіційних прикладах ДПС:
 *   TURNOVER — обіг за ставкою (до знижки), SOURCESUM — база після знижки, SUM — податок з бази
 *   (усередині ціни: база × ставка / (100 + ставка)); база ПДВ підакцизного — без акцизу.
 * vatPayer: false — лише акциз (неплатнику ПДВ ставки ПДВ не потрібні).
 * → [{ key, type, letter, prc, name, exempt, turnover, sourceSum, sum }] у порядку А, Б, В, Г, Д, Е (акциз).
 */
export function receiptTaxes(lines = [], discount = 0, { vatPayer = true } = {}) {
  // знижка позиції на касі (line.discount) — у своїй ставці; решта знижки чека (бонуси) — пропорційно
  const groups = new Map()
  const own = new Map()
  // підакцизне в кожній ставці: обіг і сума після знижок позицій
  const exciseGross = new Map()
  const exciseNet = new Map()
  for (const line of lines) {
    const key = vatKey(line.vat)
    const gross = round2((line.price ?? 0) * (line.quantity ?? 0))
    const off = Number(line.discount) > 0 ? Number(line.discount) : 0
    groups.set(key, round2((groups.get(key) ?? 0) + gross))
    own.set(key, round2((own.get(key) ?? 0) + off))
    if (hasExcise(line)) {
      exciseGross.set(key, round2((exciseGross.get(key) ?? 0) + gross))
      exciseNet.set(key, round2((exciseNet.get(key) ?? 0) + gross - off))
    }
  }
  const ownTotal = round2([...own.values()].reduce((acc, v) => acc + v, 0))
  const net = new Map([...groups].map(([key, sum]) => [key, round2(sum - (own.get(key) ?? 0))]))
  const total = round2([...net.values()].reduce((acc, v) => acc + v, 0))
  const rest = Math.max(0, round2((discount || 0) - ownTotal))
  const keys = VAT_ORDER.filter((key) => groups.has(key))
  let left = round2(Math.min(rest, total))
  const excise = { ...EXCISE_TAX, exempt: false, turnover: 0, sourceSum: 0, sum: 0 }
  const vat = keys.map((key, index) => {
    const rate = VAT_RATES[key]
    const turnover = groups.get(key)
    const share = index === keys.length - 1 ? left : total > 0 ? round2((rest * net.get(key)) / total) : 0
    left = round2(left - share)
    const base = round2(net.get(key) - share)
    // акциз цієї ставки: частка бази, що припадає на підакцизне (знижка чека — пропорційно)
    let exciseSum = 0
    if (exciseNet.has(key)) {
      const exciseBase = net.get(key) > 0 ? round2((base * exciseNet.get(key)) / net.get(key)) : 0
      exciseSum = round2((exciseBase * EXCISE_TAX.prc) / (100 + EXCISE_TAX.prc))
      excise.turnover = round2(excise.turnover + exciseGross.get(key))
      excise.sourceSum = round2(excise.sourceSum + exciseBase)
      excise.sum = round2(excise.sum + exciseSum)
    }
    const sourceSum = round2(base - exciseSum)
    return {
      key,
      type: 0,
      letter: rate.letter,
      prc: rate.prc,
      name: rate.exempt ? 'Без ПДВ' : 'ПДВ',
      exempt: Boolean(rate.exempt),
      turnover,
      sourceSum,
      sum: rate.prc ? round2((sourceSum * rate.prc) / (100 + rate.prc)) : 0,
    }
  })
  return [...(vatPayer ? vat : []), ...(exciseGross.size ? [excise] : [])]
}

/** Літери рядка чека: ставка ПДВ (платник) і «Е» — акциз. */
export function lineLetters(line, vatPayer) {
  return [vatPayer ? VAT_RATES[vatKey(line.vat)].letter : '', hasExcise(line) ? EXCISE_TAX.letter : ''].join('') || null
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
  return TAX_ORDER.filter((key) => byKey.has(key)).map((key) => byKey.get(key))
}
