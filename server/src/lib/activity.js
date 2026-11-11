// Журнал дій: log() — записати, describe() — текст. Параметри зберігаються «як є» (JSON), текст збирається при показі.
import { insert, nowSql } from "../db.js";
import { formatMoney, D, num } from "./money.js";
import { t } from "./i18n.js";
import { kyiv } from "./time.js";
import { qtyAt, minAt } from "./model.js";
import { paramsOf } from "./params.js";

const ICONS = {
  "store.create": "add_business", "store.edit": "tune",
  "product.create": "add_box", "product.edit": "edit", "product.delete": "delete",
  "products.export": "download", "products.import": "upload_file",
  "customers.export": "download", "customers.import": "upload_file",
  sale: "point_of_sale", "ws.create": "add_to_queue", "ws.delete": "remove_from_queue",
  "ws.bind": "computer", "ws.unbind": "desktop_access_disabled", return: "assignment_return",
  "member.add": "person_add", "member.perms": "admin_panel_settings", "member.remove": "person_remove",
  "label.print": "print", "receipt.print": "receipt_long", "print.remote": "print_connect", "print.template": "label", "print.receipt": "receipt",
  "store.joined": "hub", "store.left": "hub",
  "product.replace": "sync_alt", "product.sku_moved": "tag",
  "warehouse.add": "warehouse", "warehouse.edit": "warehouse", "warehouse.delete": "warehouse",
  "customer.add": "person_add", "customer.edit": "badge", "customer.delete": "person_remove",
  "bonus.settings": "loyalty", "bonus.receipt": "loyalty", "bonus.return": "loyalty", "bonus.manual": "loyalty",
  "supplier.created": "handshake",
  "category.created": "create_new_folder", "category.edited": "folder", "category.deleted": "folder_delete",
  "stock.income": "add_box", "stock.writeoff": "indeterminate_check_box", "stock.transfer": "local_shipping", "stock.transfer_request": "move_to_inbox", "stock.transfer_send": "local_shipping",
  "stock.transfer_receive": "inventory", "stock.transfer_short": "report", "stock.transfer_reject": "block", "stock.transfer_cancel": "undo", "stock.inventory": "fact_check", "stock.draft_drop": "delete",
  "prro.shift_open": "lock_open", "prro.shift_close": "lock", "prro.shift_moved": "move_down", "ws.register": "receipt_long", "prro.cash_in": "add_card",
  "prro.cash_out": "credit_card_off", "prro.key": "key", "prro.key_deleted": "key_off", "prro.mode": "receipt",
  "prro.link": "badge", "prro.member_key": "key",
  "scale.settings": "scale", "excise.settings": "approval", "products.columns": "view_column",
  "order.accepted": "assignment_turned_in", "order.canceled": "cancel", "order.shipped": "local_shipping", "order.done": "task_alt",
  "order.assigned": "move_down", "order.written": "indeterminate_check_box", "order.returned": "assignment_return",
  "order.ttn": "local_shipping", "np.connect": "local_shipping", "np.settings": "local_shipping", "np.disconnect": "link_off",
  "channel.add": "add_link", "channel.edit": "link", "channel.delete": "link_off", "channel.export": "upload",
  "api.token_add": "key", "api.token_delete": "key_off",
  "prro.auto_close": "schedule", "prro.shift_close_auto": "lock_clock", "prro.shift_close_auto_failed": "error",
};
export const CLIENT_ACTIONS = new Set(["label.print", "receipt.print"]);

export async function log(trx, storeId, user, action, params = {}) {
  await insert(trx, "activity_log", {
    store_id: storeId, user_id: user?.id ?? null, user_name: user?.short_name || "",
    action, params_json: JSON.stringify(params), created_at: nowSql(),
  });
}

// [[ключ_підпису, було, стало], …] лише для змінених полів
export const diff = (before, after) =>
  Object.keys(after).filter((k) => String(before[k] ?? "") !== String(after[k] ?? "")).map((k) => [k, before[k] ?? "", after[k] ?? ""]);

export const money = (v, cur = "UAH") => formatMoney(D(v), cur);

export function productSnapshot(p, whId) {
  let bonus = { inherit: "bonus.mode_inherit", none: "bonus.mode_none" }[p.bonus_mode];
  if (!bonus) bonus = `${num(p.bonus_value)}${p.bonus_mode === "percent" ? "%" : "₴"} bonus.when_${p.bonus_when}`;
  return {
    "product.sku": p.sku, "product.name": p.name,
    "product.purchase_price": money(p.purchase_price, p.purchase_currency),
    "product.sale_price": money(p.sale_price, p.sale_currency),
    "product.market_price": p.market_price !== null && p.market_price !== undefined ? money(p.market_price, p.market_currency || "UAH") : "product.market_same_short",
    "product.quantity": `${num(qtyAt(p, whId))} unit.${p.unit}`,
    "product.min_stock": num(minAt(p, whId)),
    "product.description": (p.description || "").trim().slice(0, 80) || "—",
    "param.title": paramsOf(p).map(([n, v]) => `${n}: ${v}`).join("; ").slice(0, 160) || "—",
    "product.supplier": p.supplier ? p.supplier.name : "—",
    "product.uktzed": p.uktzed || "—",
    "product.excise": p.excise ? "так" : "ні",
    "scale.plu": p.plu || "—",
    "bonus.product_title": bonus,
  };
}
export function bonusSnapshot(n) {
  return {
    "bonus.title": n.bonus_enabled ? "bonus.on" : "bonus.off",
    "bonus.rule": `${num(n.bonus_value)}${n.bonus_mode === "percent" ? "%" : " ₴"}`,
    "bonus.min_total": num(n.bonus_min_total) + " ₴", "bonus.max": num(n.bonus_max) + " ₴",
  };
}
export function storeSnapshot(s, networkName) {
  const manual = num(s.usd_rate_manual).replace(".", ",");
  return {
    "store.name": s.name, "store.address": s.address,
    "currency.usd": s.usd_rate_mode !== "manual" ? "currency.nbu" : `currency.manual ${manual} ₴`,
    "store.network": networkName,
  };
}

const trValue = (v) => String(v).split(" ").map((w) => (/^(unit|currency|bonus|product)\./.test(w) ? t(w) : w)).join(" ");

function describe(e) {
  const p = JSON.parse(e.params_json || "{}");
  if (Array.isArray(p.changes)) {
    const low = (s) => s.slice(0, 1).toLowerCase() + s.slice(1);
    p.changes = p.changes.map(([k, a, b]) => `${low(t(k))}: ${trValue(a)} → ${trValue(b)}`).join("; ");
  }
  if ("perms_on" in p || "perms_off" in p) {
    const on = (p.perms_on || []).map((k) => "+" + t("perm." + k));
    const off = (p.perms_off || []).map((k) => "−" + t("perm." + k));
    delete p.perms_on; delete p.perms_off;
    p.changes = [...on, ...off].join(", ") || "—";
  }
  if ("payment" in p) p.payment = t("cart." + p.payment).toLowerCase();
  const key = "log." + e.action;
  const text = t(key, p);
  return text === key ? e.action : text;
}
export const toJson = (e) => ({
  id: e.id, icon: ICONS[e.action] || "history", text: describe(e),
  user: e.user_name || "—", time: kyiv(e.created_at, "%d.%m.%Y %H:%M:%S"),
});
