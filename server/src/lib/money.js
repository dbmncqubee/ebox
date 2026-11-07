// Гроші й кількості — лише через Decimal (як Decimal у Python): без похибок округлення.
import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export { Decimal };

export const D = (v) => {
  if (v instanceof Decimal) return v;
  if (v === null || v === undefined || v === "") return new Decimal(0);
  try { return new Decimal(String(v).replace(",", ".").trim()); } catch { return new Decimal(NaN); }
};
export const ZERO = new Decimal(0);
export const cents = (v) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
// Число без зайвих нулів: 1.500 → «1.5»
export const num = (v) => {
  const d = D(v);
  return d.isNaN() ? "0" : d.toFixed();
};
// Рядок для бази (decimal) з потрібною кількістю знаків
export const sql2 = (v) => cents(v).toFixed(2);
export const sql3 = (v) => D(v).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);

// «4 200,00 ₴» (українська: вузький нерозривний пробіл між розрядами, кома)
function groupUk(value, places = 2) {
  const d = cents(value);
  const neg = d.isNeg() && !d.isZero();
  const [i, f] = d.abs().toFixed(places).split(".");
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (neg ? "-" : "") + int + (places ? "," + f : "");
}
export function formatMoney(amount, currency = "UAH") {
  if (currency === "USD") return "$" + groupUk(amount);
  return `${groupUk(amount)} ${currency === "UAH" ? "₴" : currency}`;
}
// 7 550,00 — суми в чеку без знака валюти
export const uaNum = (v) => groupUk(v);
// 1,5 — кількість у чеку
export const uaQty = (v) => num(v).replace(".", ",");
