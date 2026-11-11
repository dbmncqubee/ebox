// ПДВ у чеку (платник ПДВ — налаштування магазину → «Податки»). Ціни в EBox уже містять ПДВ (роздріб),
// тож податок виділяємо з суми: ПДВ = база × ставка / (100 + ставка) — так само рахують Checkbox, Вчасно.Каса й інші ПРРО.
// Літера ставки — біля суми кожного рядка й у підсумку (Положення №13 про форму чека; XML ПРРО: LETTERS, CHECKTAX).
// Літери — за звичною для українських ПРРО схемою; Д — роздрібний акциз (shared/excise.js).
import { RETAIL_EXCISE } from "./excise.js";

export const VAT_RATES = {
  "20": { letter: "А", prc: 20, name: "ПДВ 20%" },
  "7": { letter: "Б", prc: 7, name: "ПДВ 7%" },
  "14": { letter: "В", prc: 14, name: "ПДВ 14%" },
  "0": { letter: "Г", prc: 0, name: "ПДВ 0%" },
  free: { letter: "Е", prc: 0, name: "Без ПДВ" },        // звільнені операції (ст. 197 ПКУ)
};
// порядок літер (Object.keys поставив би числові ключі за зростанням: 0, 7, 14, 20)
export const VAT_CODES = ["20", "7", "14", "0", "free"];
export const DEFAULT_VAT = "20";
// ставка рядка: своя в товару ("" — як у магазині), інакше — ставка магазину
export const vatCode = (own, storeDefault) => (VAT_RATES[own] ? own : VAT_RATES[storeDefault] ? storeDefault : DEFAULT_VAT);

const cents = (v) => Math.round(Number(v) * 100);

// Податки чека. items: [{amount — сума рядка після знижки, vat — код ставки ("" — не платник), rexcise}],
// checkDiscount — знижка на весь чек (оплата бонусами), ділиться між рядками пропорційно сумі.
// Повертає рядки податків: [{type: 0 — ПДВ | 1 — акциз, name, letter, prc, turnover, sum}] (суми — числа в гривнях).
export function receiptTaxes(items, checkDiscount = 0) {
  const amounts = items.map((it) => cents(it.amount));
  const total = amounts.reduce((a, b) => a + b, 0);
  const disc = cents(checkDiscount);
  let rest = Math.min(disc, total);
  // частка знижки на чек — пропорційно; остача копійок — на останній рядок
  const net = amounts.map((a, i) => {
    if (!total || !rest) return a;
    const share = i === amounts.length - 1 ? rest : Math.min(rest, Math.round((disc * a) / total));
    rest -= share;
    return a - share;
  });
  const rows = [];
  for (const code of VAT_CODES) {
    const idx = items.map((it, i) => (it.vat === code ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    const r = VAT_RATES[code];
    const turnover = idx.reduce((a, i) => a + net[i], 0);
    // роздрібний акциз не входить у базу ПДВ (п. 188.1 ПКУ): віднімаємо його з підакцизних рядків
    const excise = idx.reduce((a, i) => a + (items[i].rexcise ? (net[i] * RETAIL_EXCISE.prc) / (100 + RETAIL_EXCISE.prc) : 0), 0);
    rows.push({ type: 0, name: r.name, letter: r.letter, prc: r.prc, turnover: turnover / 100, sum: Math.round(((turnover - excise) * r.prc) / (100 + r.prc)) / 100 });
  }
  const exBase = items.reduce((a, it, i) => a + (it.rexcise ? net[i] : 0), 0);
  if (exBase > 0) {
    rows.push({ type: 1, name: RETAIL_EXCISE.name, letter: RETAIL_EXCISE.letter, prc: RETAIL_EXCISE.prc, turnover: exBase / 100,
      sum: Math.round((exBase * RETAIL_EXCISE.prc) / (100 + RETAIL_EXCISE.prc)) / 100 });
  }
  return rows;
}
// літери рядка чека: ставка ПДВ + Д для підакцизного
export const lineLetters = (it) => (VAT_RATES[it.vat]?.letter || "") + (it.rexcise ? RETAIL_EXCISE.letter : "");
