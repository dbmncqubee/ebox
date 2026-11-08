// Каса без зв'язку: клієнти, категорії, постачальники й повернення (доповнення до engine.js).
// Як і з товарами: список — збережена відповідь сервера, поверх якої по черзі накладено операції з черги;
// кожна дія — операція в черзі (queue-<магазин>.json), сервер приймає її в /offline/sync. Нові записи — з тимчасовим
// від'ємним id: сервер дає справжній і повертає відповідність (cat_ids, sup_ids, cust_ids), index.js підставляє її
// в ще не відправлені операції.
import crypto from "node:crypto";
import { normalizePhone } from "../vendor/shared/phones.js";
import { WHOLE_UNITS } from "../vendor/shared/data.js";

const ok = (json) => ({ status: 200, json: { ok: true, ...json } });
const no = (error, extra = {}) => ({ status: 200, json: { ok: false, error, offline: true, ...extra } });
const low = (s) => String(s || "").trim().toLocaleLowerCase("uk");
const tempId = () => -(1 + crypto.randomInt(2_000_000_000));
const fmtPhone = (p) => (/^\d{10}$/.test(p) ? [p.slice(0, 3), p.slice(3, 6), p.slice(6, 8), p.slice(8)].join(" ") : p);
const splitName = (text) => {
  const parts = String(text || "").split(/\s+/).filter(Boolean).slice(0, 3);
  return parts.length === 1 ? ["", parts[0], ""] : [parts[0] || "", parts[1] || "", parts[2] || ""];
};
const n3 = (v) => Math.round(Number(String(v ?? 0).replace(",", ".")) * 1000) / 1000;

export class OfflineExtra {
  constructor(m) { this.m = m; }
  push(id, op) {
    const qd = this.m.queue(id);
    qd.ops.push({ uid: crypto.randomUUID(), at: new Date().toISOString(), user_id: this.m.snap(id)?.state?.user?.id, ...op });
    this.m.saveQueue(id, qd);
    this.m.changed();
  }
  can(id, ...perms) { const c = this.m.cached(`/api/stores/${id}/ctx`)?.can || {}; return perms.some((p) => c[p]); }

  // ---------- клієнти ----------
  customers(id) {
    const base = this.m.cached(`/api/stores/${id}/customers`) || {};
    const list = new Map((base.customers || []).map((c) => [c.id, { ...c }]));
    for (const op of this.m.queue(id).ops) {
      if (op.kind !== "customer") continue;
      if (op.action === "create") list.set(op.temp_id, this.customerRow(op.temp_id, op.body, "0.00"));
      else if (op.action === "edit" && list.has(op.customer_id)) {
        const c = list.get(op.customer_id);
        list.set(op.customer_id, { ...this.customerRow(c.id, { phone: op.body.phone ?? c.phone, name: op.body.name ?? c.name, note: op.body.note ?? c.note }, c.bonus),
          ...("bonus" in op.body ? { bonus: Number(String(op.body.bonus).replace(",", ".") || 0).toFixed(2) } : {}) });
      } else if (op.action === "delete") list.delete(op.customer_id);
    }
    return { base, list: [...list.values()] };
  }
  customerRow(cid, body, bonus) {
    const phone = normalizePhone(body.phone) || String(body.phone || "");
    const [last, first, middle] = splitName(body.name);
    const name = [last, first, middle].filter(Boolean).join(" ");
    const short = [last, first && `${first[0]}.`, middle && `${middle[0]}.`].filter(Boolean).join(" ");
    return { id: cid, phone, phone_text: fmtPhone(phone), name, short_name: short || name, initials: (first || last || "?")[0].toUpperCase(),
      bonus: bonus ?? "0.00", note: String(body.note || "").trim().slice(0, 255) };
  }
  customersPayload(id, q = "") {
    const { base, list } = this.customers(id);
    const s = low(q), digits = s.replace(/\D+/g, "");
    const items = s ? list.filter((c) => (digits && c.phone.includes(digits)) || (!digits && low(c.name).includes(s))) : list;
    return ok({ ...base, customers: items, total: list.length });
  }
  customerLookup(id, raw) {
    const phone = normalizePhone(raw);
    if (!phone) return no("Некоректний номер телефону");
    const c = this.customers(id).list.find((x) => x.phone === phone);
    return ok(c ? { found: true, ...c } : { found: false, phone });
  }
  customerSave(id, cid, body = {}) {
    const phone = normalizePhone(body.phone);
    if (cid === null && !this.can(id, "customer_add")) return no("Недостатньо прав для цієї дії");
    if (cid !== null && !this.can(id, "customer_edit", "bonus_balance")) return no("Недостатньо прав для цієї дії");
    const list = this.customers(id).list;
    if (cid !== null && !list.some((c) => c.id === cid)) return no("Клієнта не знайдено — оновіть сторінку");
    if (this.can(id, "customer_edit") || cid === null) {
      if (!phone) return no("Вкажіть телефон у форматі 067 123 45 67");
      if (list.some((c) => c.phone === phone && c.id !== cid)) return no("Клієнт із таким телефоном уже є");
    }
    const data = { phone: phone || body.phone, name: String(body.name || "").trim(), note: String(body.note || "").trim() };
    if ("bonus" in body && String(body.bonus).trim() !== "") data.bonus = body.bonus;
    if (cid === null) this.push(id, { kind: "customer", action: "create", temp_id: tempId(), body: data });
    else this.push(id, { kind: "customer", action: "edit", customer_id: cid, body: data });
    return this.customersPayload(id);
  }
  customerDelete(id, cid) {
    if (!this.can(id, "customer_delete")) return no("Недостатньо прав для цієї дії");
    const qd = this.m.queue(id);
    const create = qd.ops.find((o) => o.kind === "customer" && o.action === "create" && o.temp_id === cid);
    if (create) {
      // новий клієнт, ще не відправлений, — на сервер його й не надсилаємо
      qd.ops = qd.ops.filter((o) => !(o.kind === "customer" && (o.temp_id === cid || o.customer_id === cid)));
      this.m.saveQueue(id, qd); this.m.changed();
    } else this.push(id, { kind: "customer", action: "delete", customer_id: cid, name: this.customers(id).list.find((c) => c.id === cid)?.name || "" });
    return this.customersPayload(id);
  }

  // ---------- категорії ----------
  categories(id) {
    const tree = (this.m.cached(`/api/stores/${id}/categories`)?.categories || []).map((c) => ({ ...c }));
    const byId = new Map(tree.map((c) => [c.id, c]));
    for (const op of this.m.queue(id).ops) {
      if (op.kind !== "category") continue;
      const parentId = op.body.parent_id ? Number(op.body.parent_id) : null;
      const parent = parentId ? byId.get(parentId) : null;
      const row = { name: op.body.name, parent_id: parentId, path: parent ? `${parent.path} / ${op.body.name}` : op.body.name, depth: parent ? parent.depth + 1 : 0 };
      if (op.action === "create") { const c = { id: op.temp_id, n: 0, ...row }; tree.push(c); byId.set(c.id, c); }
      else if (byId.has(op.category_id)) Object.assign(byId.get(op.category_id), row);
    }
    return tree.sort((a, b) => a.path.localeCompare(b.path, "uk"));
  }
  categorySave(id, catId, body = {}) {
    if (!this.can(id, "product_add", "product_edit")) return no("Недостатньо прав для цієї дії");
    const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 120);
    const parentId = body.parent_id ? Number(body.parent_id) : null;
    const tree = this.categories(id);
    if (!name) return no("Заповніть це поле", { errors: { name: ["Заповніть це поле"] } });
    if (parentId && !tree.some((c) => c.id === parentId)) return no("Батьківську категорію не знайдено", { errors: { parent_id: ["Батьківську категорію не знайдено"] } });
    if (tree.some((c) => c.id !== catId && (c.parent_id || null) === parentId && low(c.name) === low(name))) {
      return no("Така категорія вже є", { errors: { name: ["Така категорія вже є"] } });
    }
    const op = catId === null ? { kind: "category", action: "create", temp_id: tempId(), body: { name, parent_id: parentId } }
      : { kind: "category", action: "edit", category_id: catId, body: { name, parent_id: parentId } };
    this.push(id, op);
    const categories = this.categories(id);
    const category = categories.find((c) => c.id === (op.temp_id ?? catId));
    return ok({ category, categories, message: `Категорію «${category?.path || name}» збережено (без зв'язку — збережеться на сервері сам)` });
  }

  // ---------- постачальники ----------
  suppliers(id) {
    const rows = (this.m.cached(`/api/stores/${id}/suppliers`)?.rows || []).map((s) => ({ ...s }));
    for (const op of this.m.queue(id).ops) if (op.kind === "supplier") rows.push({ id: op.temp_id, name: op.body.name, phone: op.body.phone || "", email: op.body.email || "", note: op.body.note || "" });
    return rows;
  }
  supplierCreate(id, body = {}) {
    if (!this.can(id, "product_add", "product_edit")) return no("Недостатньо прав для цієї дії");
    const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 120);
    const rawPhone = String(body.phone || "").trim(), phone = rawPhone ? normalizePhone(rawPhone) : "";
    const errors = {};
    if (!name) errors.name = ["Заповніть це поле"];
    else if (this.suppliers(id).some((s) => low(s.name) === low(name))) errors.name = ["Такий постачальник уже є"];
    if (rawPhone && !phone) errors.phone = ["Некоректний номер телефону"];
    if (Object.keys(errors).length) return no(Object.values(errors)[0][0], { errors });
    const supplier = { id: tempId(), name, phone: phone || "", email: String(body.email || "").trim().slice(0, 120), note: String(body.note || "").trim().slice(0, 255) };
    this.push(id, { kind: "supplier", temp_id: supplier.id, body: { name, phone: supplier.phone, email: supplier.email, note: supplier.note } });
    return ok({ supplier, message: `Постачальника «${name}» додано (без зв'язку — збережеться на сервері сам)` });
  }

  // ---------- повернення ----------
  // Чек за номером: збережені з сервера (за 15 днів) або продаж, зроблений без зв'язку (ще в черзі чи щойно відправлений).
  // Скільки ще можна повернути — мінус повернення, що чекають у черзі.
  findSale(id, number) {
    const n = String(number || "").trim();
    const back = (key) => {   // повернено без зв'язку (ще в черзі): idx → кількість
      const out = new Map();
      for (const op of this.m.queue(id).ops) {
        if (op.kind !== "return" || (op.receipt_id ?? `o-${op.sale_uid}`) !== key) continue;
        for (const it of op.items) out.set(it.idx, (out.get(it.idx) || 0) + Number(it.qty));
      }
      return out;
    };
    const cached = (this.m.cached(`/api/stores/${id}/offline/receipts`)?.receipts || [])
      .find((r) => r.number === n || r.offline_number === n || r.eb_number === n);
    if (cached) {
      const b = back(cached.id);
      return { ...cached, lines: cached.lines.map((l) => ({ ...l, available: String(Math.max(0, n3(Number(l.available) - (b.get(l.idx) || 0)))) })) };
    }
    const op = [...this.m.queue(id).ops, ...(this.m.recents?.get(id) || [])].find((o) => o.kind === "sale" && o.offline_number === n);
    if (!op) return null;
    const key = `o-${op.uid}`, b = back(key);
    const lines = op.lines.map((l, idx) => ({ idx, name: l.name, sku: l.sku, product_id: l.product_id, unit: l.unit || "", whole: WHOLE_UNITS.has(l.unit),
      price: l.price, sold: String(l.qty), available: String(Math.max(0, n3(Number(l.qty) - (b.get(idx) || 0)))), excise: l.excise?.length ? l.excise : null }));
    return { ok: true, id: key, number: n, allowed: true, date: String(op.when || op.at).replace("T", " ").slice(0, 16), deadline: "",
      payment: op.payment === "cash" ? "Готівка" : op.payment === "card" ? "Картка" : "Змішана", payment_code: op.payment, total: op.total, lines, sale_uid: op.uid };
  }
  returnLookup(id, number) {
    if (!this.can(id, "returns")) return no("Недостатньо прав для цієї дії");
    const s = this.findSale(id, number);
    if (!s) return no(`Чек ${String(number || "").trim()} не знайдено серед збережених на цьому ПК. Повернення за старішим чеком — коли буде зв'язок.`);
    return ok(s);
  }
  returnCreate(id, body = {}) {
    if (!this.can(id, "returns")) return no("Недостатньо прав для цієї дії");
    if (body.dry_run) return no("Повернення на картку — коли буде зв'язок.");
    const key = String(body.receipt_id ?? "");
    const all = this.m.cached(`/api/stores/${id}/offline/receipts`)?.receipts || [];
    const sale = all.find((r) => String(r.id) === key) || (key.startsWith("o-")
      ? (() => { const op = [...this.m.queue(id).ops, ...(this.m.recents?.get(id) || [])].find((o) => o.kind === "sale" && `o-${o.uid}` === key); return op ? this.findSale(id, op.offline_number) : null; })()
      : null);
    if (!sale) return no("Чек не знайдено — оновіть сторінку");
    const fresh = this.findSale(id, sale.number) || sale;
    if (!fresh.allowed) return no(`Строк повернення минув ${fresh.deadline}`);
    // без зв'язку — лише готівкою (повернення на картку потребує банку)
    if (fresh.payment_code !== "cash") return no("Повернення на картку — коли буде зв'язок. Без зв'язку повертаємо лише готівкою.");
    const items = [];
    let total = 0;
    for (const it of body.items || []) {
      const l = fresh.lines.find((x) => x.idx === Number(it.idx));
      const qty = n3(it.qty);
      if (!l || !(qty > 0)) continue;
      if (qty > Number(l.available)) return no(`«${l.name}»: можна повернути не більше ${l.available}`);
      if (l.excise?.length) return no(`«${l.name}» з акцизними марками повертаємо, коли буде зв'язок.`);
      items.push({ idx: l.idx, qty: String(qty), product_id: l.product_id ?? null, name: l.name });
      total += qty * Number(l.price);
    }
    if (!items.length) return no("Позначте, що повертаємо");
    const sum = (Math.round(total * 100) / 100).toFixed(2);
    this.push(id, { kind: "return", ...(key.startsWith("o-") ? { sale_uid: key.slice(2) } : { receipt_id: Number(key) }), number: fresh.number, items, total: sum });
    return ok({ number: "", receipt_url: null, message: `Повернення ${sum} ₴ за чеком ${fresh.number} збережено без зв'язку — оформиться на сервері, щойно з'явиться зв'язок` });
  }
}
