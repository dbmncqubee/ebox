// Нарахування бонусів:
//  * у мережі одна програма: відсоток від суми або фіксована сума за чек, з мінімальною сумою чека і стелею;
//  * товар може мати власне правило (відсоток від рядка, фіксована сума за одиницю або «без бонусів»);
//  * власне правило діє завжди або лише коли чек дотягнув до мінімальної суми мережі;
//  * стеля мережі застосовується до підсумку.
import { D, ZERO, cents, Decimal } from "./money.js";
import { insert, nowSql } from "../db.js";

// lines: [{product, sum, qty}] — уже з урахуванням знижок
export function compute(network, lines, total) {
  if (!network || !network.bonus_enabled) return ZERO;
  total = D(total);
  const minTotal = D(network.bonus_min_total);
  const minOk = minTotal.lte(0) || total.gte(minTotal);
  const value = D(network.bonus_value);
  let earned = ZERO, shared = ZERO;
  for (const ln of lines) {
    const p = ln.product;
    const mode = p ? p.bonus_mode : "inherit";
    if (mode === "none") continue;
    if (mode !== "percent" && mode !== "fixed") { shared = shared.plus(D(ln.sum)); continue; }
    if (p.bonus_when === "min" && !minOk) continue;
    const own = D(p.bonus_value);
    earned = earned.plus(mode === "percent" ? cents(D(ln.sum).times(own).div(100)) : cents(own.times(D(ln.qty))));
  }
  if (shared.gt(0) && minOk && value.gt(0)) {
    earned = earned.plus(network.bonus_mode === "percent" ? cents(shared.times(value).div(100)) : cents(value));
  }
  const cap = D(network.bonus_max);
  if (cap.gt(0) && earned.gt(cap)) earned = cap;
  return cents(Decimal.max(earned, 0));
}

// Змінює баланс клієнта і пише рух. amount зі знаком (+ нараховано, − списано). Повертає новий баланс.
export async function applyChange(trx, customer, amount, kind, storeId = null, receiptId = null) {
  amount = cents(amount);
  if (!customer || amount.isZero()) return D(customer?.bonus_balance);
  const balance = cents(D(customer.bonus_balance).plus(amount));
  await trx("customers").where({ id: customer.id }).update({ bonus_balance: balance.toFixed(2) });
  customer.bonus_balance = balance.toFixed(2);
  await insert(trx, "bonus_entries", {
    customer_id: customer.id, store_id: storeId, receipt_id: receiptId, kind, amount: amount.toFixed(2), created_at: nowSql(),
  });
  return balance;
}
