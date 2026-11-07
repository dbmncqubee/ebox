// Вагові штрихкоди на сервері: етикетка ваг → товар і кількість (формат — shared/scale.js, налаштування — у рядку магазину)
import { db } from "../db.js";
import { t, unitLabel } from "./i18n.js";
import { loadProducts, priceUah, promoPrice } from "./model.js";
import { D, formatMoney } from "./money.js";
import { scaleCfg, parseScale, scaleQty, WEIGHT_UNITS } from "../../../shared/scale.js";

// Розбір етикетки для кошика. null — не етикетка ваг (або ваги вимкнено);
// {error} — етикетка, але продати не можна; {id, qty, label, unit} — товар і вага
export async function scaleScan(store, code, trx = db) {
  const cfg = scaleCfg(store);
  if (!cfg.on) return null;
  const parsed = parseScale(code, cfg);
  if (!parsed) return null;
  if (parsed.error === "check") return { error: t("scale.err_check") };
  if (parsed.error === "plu") return { error: t("scale.err_no_plu") };
  const [p] = await loadProducts(trx, { network_id: store.network_id, plu: parsed.plu });
  if (!p) return { error: t("scale.err_unknown", { plu: parsed.plu }) };
  if (parsed.error === "zero") return { error: t("scale.err_zero", { name: p.name }) };
  if (!WEIGHT_UNITS.has(p.unit)) return { error: t("scale.err_unit", { name: p.name, unit: unitLabel(p.unit) }) };
  const price = promoPrice(p, store) ?? priceUah(p, store);
  const qty = scaleQty(parsed, p.unit);
  // сума рядка: вага × ціна з картки товару (у штрихкоді — лише вага)
  const total = D(price).times(qty);
  return { id: p.id, plu: parsed.plu, qty, label: parsed.code, name: p.name, unit: unitLabel(p.unit), total: formatMoney(total) };
}

// Перевірка етикеток у чеку: кожна — один раз, код товару збігається з товаром рядка
export function checkLabels(store, lines) {
  const cfg = scaleCfg(store);
  const seen = new Set();
  for (const { product, label } of lines) {
    const parsed = parseScale(label, cfg);
    if (!parsed || parsed.error || parsed.plu !== product.plu) return t("scale.err_label", { name: product.name });
    if (seen.has(parsed.code)) return t("scale.err_dup", { code: parsed.code });
    seen.add(parsed.code);
  }
  return null;
}
