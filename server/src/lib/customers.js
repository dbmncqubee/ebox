// Клієнт бази мережі. Телефон — 10 цифр (0XXXXXXXXX), унікальний у межах мережі; ПІБ і нотатка — зашифровані.
import { dec, enc, lookup, unlookup } from "./crypto.js";
import { insert, nowSql } from "../db.js";
import { formatPhone } from "../../../shared/phones.js";
import { D, sql2 } from "./money.js";
import { withNames } from "./model.js";

export function customerFromRow(r) {
  if (!r) return null;
  const c = { ...r, phone: unlookup(r.phone) || "", last_name: dec(r.last_name) || "", first_name: dec(r.first_name) || "",
    middle_name: dec(r.middle_name) || "", note: dec(r.note) || "" };
  withNames(c);
  c.initials = (((c.first_name[0] || c.last_name[0]) || "") + (c.first_name ? (c.last_name[0] || "") : "")).toUpperCase();
  return c;
}
// Одне поле «Прізвище Ім'я По батькові»: скільки слів ввели — стільки й розберемо
export function splitName(text) {
  const parts = String(text || "").split(/\s+/).filter(Boolean).slice(0, 3);
  if (parts.length === 1) return { last_name: "", first_name: parts[0], middle_name: "" };
  return { last_name: parts[0] || "", first_name: parts[1] || "", middle_name: parts[2] || "" };
}
export const encName = (n) => ({ last_name: enc(n.last_name), first_name: enc(n.first_name), middle_name: enc(n.middle_name) });
// Клієнт із таблиці (ключ — телефон): немає — додаємо (add), є — оновлюємо (edit); бонуси — лише з правом bonus.
// → "created" | "updated" | "skipped"
export async function upsertCustomer(trx, networkId, c, { add, edit, bonus }) {
  const found = await trx("customers").where({ network_id: networkId, phone: lookup(c.phone) }).first("id");
  const fields = { ...encName(c), note: enc(c.note) };
  if (bonus && c.bonus_balance !== null && c.bonus_balance !== undefined) fields.bonus_balance = sql2(c.bonus_balance);
  if (!found) {
    if (!add) return "skipped";
    await insert(trx, "customers", { network_id: networkId, phone: lookup(c.phone), bonus_balance: "0", created_at: nowSql(), ...fields });
    return "created";
  }
  if (!edit) return "skipped";
  await trx("customers").where({ id: found.id }).update(fields);
  return "updated";
}
export const customerJson = (c) => ({
  id: c.id, phone: c.phone, phone_text: formatPhone(c.phone), name: c.full_name, short_name: c.short_name,
  initials: c.initials || "?", bonus: D(c.bonus_balance).toFixed(2), note: c.note,
});
