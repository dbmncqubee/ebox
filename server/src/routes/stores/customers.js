// База клієнтів мережі та бонусна програма. Одна база на мережу; клієнт шукається за телефоном (10 цифр без +38).
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { D, cents, num, sql2 } from "../../lib/money.js";
import { enc, lookup } from "../../lib/crypto.js";
import { normalizePhone, formatPhone } from "../../../../shared/phones.js";
import { customerFromRow, customerJson, splitName, encName } from "../../lib/customers.js";
import { withNames } from "../../lib/model.js";
import * as bonuses from "../../lib/bonus.js";
import * as activity from "../../lib/activity.js";

const { router, get, post } = namedRouter();

export const bonusSettings = (n) => ({ enabled: !!n.bonus_enabled, mode: n.bonus_mode, value: num(n.bonus_value),
  min_total: num(n.bonus_min_total), max: num(n.bonus_max) });

async function allCustomers(store) {
  return (await db("customers").where({ network_id: store.network_id }).orderBy("id")).map(customerFromRow);
}
async function payload(store, query = "") {
  const all = await allCustomers(store);
  const q = String(query || "").trim().toLowerCase();
  let items = all;
  if (q) {
    const digits = q.replace(/\D+/g, "");
    items = all.filter((c) => (digits && c.phone.includes(digits)) || (!digits && c.full_name.toLowerCase().includes(q)));
  }
  return { ok: true, customers: items.map(customerJson), total: all.length };
}
async function customerOr404(store, id) {
  const c = customerFromRow(await db("customers").where({ id: Number(id), network_id: store.network_id }).first());
  if (!c) fail(404, t("err.bad_request"));
  return c;
}

// Сторінка бази клієнтів
get("/customers", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "customers" });
  const can = (p) => store.can(user, p);
  res.json({ ...(await payload(store)), is_owner: store.isOwner(user), can_bonus: can("bonuses"), can_add: can("customer_add"), can_edit: can("customer_edit"),
    can_delete: can("customer_delete"), can_balance: can("bonus_balance"), bonus: bonusSettings(store.network) });
});

get("/customers.json", async (req, res) => {
  const store = await getStore(req, { perm: "customers" });
  res.json(await payload(store, req.query.q));
});

// Пошук клієнта за телефоном з кошика: ім'я + бонуси
get("/customers/lookup", async (req, res) => {
  const store = await getStore(req, { anyOf: ["sell", "customers"] });
  const phone = normalizePhone(req.query.phone || "");
  if (!phone) return badRequest(res, t("err.phone"));
  const c = customerFromRow(await db("customers").where({ network_id: store.network_id, phone: lookup(phone) }).first());
  if (!c) return res.json({ ok: true, found: false, phone });
  res.json({ ok: true, found: true, ...customerJson(c) });
});

// Перевірка й підготовка полів клієнта. → {row, phone} або {error}
async function prepare(store, data, customer = null) {
  const phone = normalizePhone(data.phone);
  if (!phone) return { error: t("err.phone") };
  const twin = await db("customers").where({ network_id: store.network_id, phone: lookup(phone) }).first("id");
  if (twin && (!customer || twin.id !== customer.id)) return { error: t("customers.exists") };
  const name = splitName(data.name || "");
  return { phone, name, row: { phone: lookup(phone), ...encName(name), note: enc(String(data.note || "").trim().slice(0, 255)) } };
}
const fullName = (n) => withNames({ ...n }).full_name;

// Новий клієнт — і зі сторінки, і з черги каси без зв'язку. → {error} | {id}
export async function customerCreate(store, user, data) {
  const p = await prepare(store, data || {});
  if (p.error) return p;
  let id;
  await db.transaction(async (trx) => {
    id = await insert(trx, "customers", { network_id: store.network_id, ...p.row, bonus_balance: "0", created_at: nowSql() });
    await activity.log(trx, store.id, user, "customer.add", { phone: formatPhone(p.phone), name: fullName(p.name) || "—" });
  });
  return { id };
}
post("stores.customer_create", "/customers", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "customer_add" });
  const r = await customerCreate(store, user, req.body);
  if (r.error) return badRequest(res, r.error);
  res.json(await payload(store));
});

// Зміна клієнта (дані — з правом «Редагувати клієнтів», бонуси — з правом «Бонуси на рахунку»). → {error} | {}
export async function customerUpdate(store, user, customerIn, dataIn) {
  let customer = customerIn;
  const data = dataIn || {};
  const before = customer.full_name;
  let upd = null, name = null;
  if (store.can(user, "customer_edit")) {
    const p = await prepare(store, data, customer);
    if (p.error) return p;
    upd = p.row; name = fullName(p.name);
    customer = { ...customer, phone: p.phone };
  }
  let target = null;
  if ("bonus" in data && store.can(user, "bonus_balance")) {
    target = D(String(data.bonus || 0).replace(",", "."));
    if (target.isNaN()) return { error: t("err.number") };
    target = cents(target);
    if (target.lt(0)) return { error: t("err.not_negative") };
  }
  await db.transaction(async (trx) => {
    if (upd) await trx("customers").where({ id: customer.id }).update(upd);
    if (target !== null) {
      const delta = target.minus(D(customer.bonus_balance));
      if (!delta.isZero()) {
        await bonuses.applyChange(trx, customer, delta, "manual", store.id);
        await activity.log(trx, store.id, user, "bonus.manual", { name: customer.short_name || "—", value: activity.money(target) });
      }
    }
    await activity.log(trx, store.id, user, "customer.edit", { phone: formatPhone(customer.phone), name: (name ?? customer.full_name) || before || "—" });
  });
  return {};
}
post("stores.customer_update", "/customers/:customerId", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: ["customer_edit", "bonus_balance"] });
  const r = await customerUpdate(store, user, await customerOr404(store, req.params.customerId), req.body);
  if (r.error) return badRequest(res, r.error);
  res.json(await payload(store));
});

export async function customerDelete(store, user, c) {
  await db.transaction(async (trx) => {
    await activity.log(trx, store.id, user, "customer.delete", { phone: formatPhone(c.phone), name: c.full_name || "—" });
    await trx("customers").where({ id: c.id }).del();
  });
}
// клієнт мережі за id (без 404) — для черги без зв'язку
export const customerOf = async (store, id) => customerFromRow(await db("customers").where({ id: Number(id) || 0, network_id: store.network_id }).first());
post("stores.customer_delete", "/customers/:customerId/delete", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "customer_delete" });
  await customerDelete(store, user, await customerOr404(store, req.params.customerId));
  res.json(await payload(store));
});

// Бонусна програма мережі
get("/bonus", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "bonuses" });
  res.json({ ok: true, bonus: bonusSettings(store.network) });
});

post("stores.bonus_settings", "/bonus", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "bonuses" });
  const n = store.network;
  const data = req.body || {};
  const val = (k) => {
    const raw = data[k];
    if (raw === undefined || raw === null || raw === "") return D(0);
    return cents(D(String(raw).replace(",", ".")));
  };
  const value = val("value"), minTotal = val("min_total"), cap = val("max");
  if ([value, minTotal, cap].some((x) => x.isNaN())) return badRequest(res, t("err.number"));
  if ([value, minTotal, cap].some((x) => x.lt(0))) return badRequest(res, t("err.not_negative"));
  if (data.mode === "percent" && value.gt(100)) return badRequest(res, t("bonus.percent_range"));
  const before = activity.bonusSnapshot(n);
  const upd = { bonus_enabled: !!data.enabled, bonus_mode: ["percent", "fixed"].includes(data.mode) ? data.mode : "percent",
    bonus_value: sql2(value), bonus_min_total: sql2(minTotal), bonus_max: sql2(cap) };
  const after = { ...n, ...upd };
  await db.transaction(async (trx) => {
    await trx("networks").where({ id: n.id }).update(upd);
    const changes = activity.diff(before, activity.bonusSnapshot(after));
    if (changes.length) await activity.log(trx, store.id, user, "bonus.settings", { changes });
  });
  res.json({ ok: true, bonus: bonusSettings(after) });
});

export default router;
