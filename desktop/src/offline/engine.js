// Сервер EBox «у мініатюрі» для каси без зв'язку: той самий сайт (його копія в програмі) робить ті самі запити /api/…,
// а відповідає їм цей модуль — з даних, збережених, поки зв'язок був (див. index.js).
//   * читання (магазини, контекст, категорії, шаблони друку) — збережені відповіді сервера як є;
//   * товари — збережений каталог із пошуком, категоріями й залишками мінус продане без зв'язку;
//   * продаж — за тими самими правилами, що на сервері (ціна, акція, знижка лише з правом, ПДВ, акциз, години алкоголю);
//     фіскальний (каса з офлайн-режимом ПРРО) — з офлайн-документом ДПС; чек одразу можна надрукувати;
//   * новий товар — з тимчасовим id (від'ємним), на сервері стане справжнім; зміна й видалення товару;
//   * «Запаси»: прихід, списання, інвентаризація (журнал — збережений з сервера плюс проведене без зв'язку);
//     спільні незавершені документи — останній відомий стан плюс свої дії без зв'язку (drafts.js);
//   * усе інше — «без зв'язку недоступно».
// Таблиця товарів без зв'язку — збережений каталог, поверх якого по черзі накладено операції з черги (зміни карток,
// видалення, продане, документи запасів).
// Кожна зміна — операція в черзі (queue-<магазин>.json), яку index.js відправляє на сервер, щойно зв'язок з'явиться.
import crypto from "node:crypto";
import QRCode from "qrcode";
import { D, ZERO, cents, num, formatMoney, uaQty } from "../vendor/server/src/lib/money.js";
import { vatCode } from "../vendor/shared/vat.js";
import { needsStamps, isAlcohol } from "../vendor/shared/excise.js";
import { WHOLE_UNITS } from "../vendor/shared/data.js";
import { normalizePhone, fullPhone } from "../vendor/shared/phones.js";
import { receiptData, checkUrl } from "../vendor/shared/receipt.js";
import { renderReceipt } from "../vendor/shared/print.js";
import { kyivNow, whyNot, issue, signWith, docLines, docPayments, receiptDoc } from "./fiscal.js";
import { OfflineExtra } from "./extra.js";
import { OfflineDrafts } from "./drafts.js";

const PAGE = 50;
const WEIGHT = new Set(["kg", "g"]);
const ok = (json) => ({ status: 200, json: { ok: true, ...json } });
// помилка дії — 200 з ok:false (а не 5xx): сайт показує текст, а не «немає зв'язку»
const no = (error, extra = {}) => ({ status: 200, json: { ok: false, error, offline: true, ...extra } });
const n3 = (v) => Math.round(Number(String(v ?? 0).replace(",", ".")) * 1000) / 1000;
const low = (s) => String(s || "").toLocaleLowerCase("uk");
const toUah = (amount, cur, rate) => cents(D(String(amount || 0).replace(",", ".")).times(cur === "USD" ? rate : 1));
const STOCK_LABEL = { income: "Прихід", writeoff: "Списання", inventory: "Інвентаризацію" };
const NOT_OK = (s) => !/^\d+(\.\d+)?$/.test(String(s ?? "").trim().replace(",", "."));
// акційна ціна картки (як promoPrice на сервері): акція діє сьогодні й на основну ціну, і вона нижча за основну
function promoOf(f, catalog, rate, today) {
  const v = D(String(f.promo_value || 0).replace(",", "."));
  if (!["percent", "price"].includes(f.promo_mode) || v.isNaN() || v.isZero()) return null;
  if ((f.promo_from && today < f.promo_from) || (f.promo_to && today > f.promo_to)) return null;
  if (!f.market_same && f.promo_scope === "market") return null;
  const price = f.promo_mode === "percent" ? cents(catalog.times(D(100).minus(v)).div(100)) : toUah(v, f.sale_currency, rate);
  return price.gte(0) && price.lt(catalog) ? price : null;
}

export class OfflineEngine {
  // m — OfflineManager: global(), snap(id), queue(id), saveQueue(id, q), key(id), unavailable
  constructor(m) { this.m = m; this.x = new OfflineExtra(m); this.d = new OfflineDrafts(m, this); }

  async handle(method, url, body) {
    const u = new URL(url);
    const p = u.pathname, q = Object.fromEntries(u.searchParams);
    if (p === "/api/auth/ping") return ok({ offline: true });
    if (p === "/api/offline/status") return ok(this.m.status());
    const g = this.m.global();
    if (method === "GET" && p === "/api/me") return g?.me ? ok({ ...g.me, offline: true }) : no(this.m.unavailable);
    const sm = /^\/api\/stores\/(\d+)(\/.*)?$/.exec(p);
    const id = sm ? Number(sm[1]) : null, rest = sm?.[2] || "";
    if (id && method === "GET") {
      if (rest === "/products/rows") return this.rows(id, q);
      if (rest === "/products/cart") return this.cart(id, q);
      if (rest === "/products/find") return this.find(id, q);
      if (rest === "/products/param-names") return ok({ names: [] });
      // товар, створений без зв'язку, ще без варіантів (картка відкривається без помилки)
      if (/^\/products\/-\d+\/variant$/.test(rest)) return ok({ group: null });
      // клієнти, категорії, постачальники, повернення — extra.js (збережене + черга)
      if (rest === "/customers/lookup") return this.x.customerLookup(id, q.phone);
      if (rest === "/customers") return this.x.customersPayload(id);
      if (rest === "/customers.json") return this.x.customersPayload(id, q.q);
      if (rest === "/categories") return ok({ categories: this.x.categories(id) });
      if (rest === "/suppliers") return ok({ rows: this.x.suppliers(id) });
      if (rest === "/returns/lookup") return this.x.returnLookup(id, q.number);
      if (rest === "/reports") { const r = this.m.cached(`/api/stores/${id}/reports`); if (r) return { status: 200, json: { ...r, offline: true } }; }
      if (rest === "/stock") return this.stockList(id, q);
      // спільні незавершені документи «Запасів» — drafts.js; живих змін без зв'язку немає (сайт перепитає пізніше)
      if (rest === "/stock/drafts") return this.d.list(id, q);
      if (rest === "/stock/drafts-changes") return no(this.m.unavailable);
      const sd = /^\/stock\/drafts\/([\w-]{1,40})$/.exec(rest);
      if (sd) return this.d.get(id, sd[1]);
      const su = /^\/stock\/drafts\/([\w-]{1,40})\/uncounted$/.exec(rest);
      if (su) return this.d.uncounted(id, su[1], q);
      const rm = /^\/receipts\/(o-[\w-]+)$/.exec(rest);
      if (rm) return this.receipt(id, rm[1].slice(2));
      const dm = /^\/stock\/(o-[\w-]+)$/.exec(rest);
      if (dm) return this.stockDoc(id, dm[1].slice(2));
      const ph = /^\/products\/(-?\d+)\/photos$/.exec(rest);
      if (ph) { const r = this.allRows(id).find((x) => x.id === Number(ph[1])); return ok({ photos: r?.photo ? [{ id: 0, url: r.photo }] : [] }); }
    }
    if (id && method === "POST") {
      if (rest === "/sell") return this.sell(id, body || {});
      if (rest === "/products") return this.addProduct(id, body || {});
      if (rest === "/stock") return this.stockPost(id, body || {});
      const sp = /^\/stock\/drafts\/([\w-]{1,40})\/(ops|post|drop)$/.exec(rest);
      if (sp) return sp[2] === "ops" ? this.d.ops(id, sp[1], body || {}) : sp[2] === "post" ? this.d.post(id, sp[1], body || {}) : this.d.drop(id, sp[1]);
      if (rest === "/customers") return this.x.customerSave(id, null, body || {});
      const cm = /^\/customers\/(-?\d+)(\/delete)?$/.exec(rest);
      if (cm) return cm[2] ? this.x.customerDelete(id, Number(cm[1])) : this.x.customerSave(id, Number(cm[1]), body || {});
      if (rest === "/categories") return this.x.categorySave(id, null, body || {});
      const km = /^\/categories\/(-?\d+)$/.exec(rest);
      if (km) return this.x.categorySave(id, Number(km[1]), body || {});
      if (rest === "/suppliers") return this.x.supplierCreate(id, body || {});
      if (rest === "/returns") return this.x.returnCreate(id, body || {});
      const pm = /^\/products\/(-?\d+)\/(edit|delete)$/.exec(rest);
      if (pm) return pm[2] === "edit" ? this.editProduct(id, Number(pm[1]), body || {}, q) : this.deleteProduct(id, Number(pm[1]));
      if (rest === "/log") return ok({});
      if (/^\/workstations\/\d+\/ping$/.test(rest)) return ok({});
    }
    if (method === "GET") {
      const hit = this.m.cached(p + u.search) ?? this.m.cached(p);
      if (hit) return { status: 200, json: hit };
    }
    this.m.log?.info("офлайн: без зв'язку недоступно", method, p);
    return no(this.m.unavailable);
  }

  // --- каталог ---
  // Рядки таблиці: збережений каталог + нові товари, і поверх — операції черги по порядку: зміни карток, видалення,
  // продане (виріб — інгредієнтами), документи запасів (прихід +, списання −, інвентаризація — фактична кількість)
  allRows(id) {
    const snap = this.m.snap(id), qd = this.m.queue(id), st = snap?.state;
    const rows = new Map();
    for (const r of [...(snap?.rows || []), ...Object.values(qd.temps || {})]) rows.set(r.id, r);
    const qty = new Map();
    const cur = (pid) => (qty.has(pid) ? qty.get(pid) : Number(rows.get(pid)?.qty ?? 0));
    const add = (pid, d) => qty.set(pid, n3(cur(pid) + d));
    for (const op of qd.ops) {
      if (op.kind === "sale") {
        for (const ln of op.lines) {
          const recipe = st?.sale?.[ln.product_id]?.recipe;
          if (recipe) for (const [cid, k] of recipe) add(cid, -Number(k) * Number(ln.qty));
          else add(ln.product_id, -Number(ln.qty));
        }
      } else if (op.kind === "stock") {
        for (const l of op.doc.lines) {
          if (op.body.kind === "inventory") qty.set(l.id, n3(l.qty)); else add(l.id, op.body.kind === "income" ? Number(l.qty) : -Number(l.qty));
          if (l.patch && rows.has(l.id)) rows.set(l.id, { ...rows.get(l.id), ...l.patch.row });
        }
      } else if (op.kind === "edit") {
        if (rows.has(op.product_id)) rows.set(op.product_id, { ...rows.get(op.product_id), ...op.patch.row });
        if (op.qty_delta) add(op.product_id, Number(op.qty_delta));
      } else if (op.kind === "delete") rows.delete(op.product_id);
      else if (op.kind === "return") for (const it of op.items || []) if (it.product_id) add(it.product_id, Number(it.qty));   // повернене — назад на склад
    }
    return [...rows.values()].map((r) => {
      if (!qty.has(r.id) || r.is_recipe) return r;
      const v = qty.get(r.id);
      const row = { ...r, qty: String(v), qty_positive: v > 0, low: r.min !== null && r.min !== undefined ? v <= Number(r.min) : r.low };
      if (r.cart) row.cart = { ...r.cart, stock: String(Math.max(v, 0)) };
      if (r.form) row.form = { ...r.form, quantity: String(v) };
      return row;
    });
  }
  // Правила продажу кожного товару (id → як у /offline/state) з урахуванням змін і видалень без зв'язку
  saleInfo(id) {
    const st = this.m.snap(id)?.state, qd = this.m.queue(id);
    const out = { ...(st?.sale || {}) };
    for (const t of Object.values(qd.temps || {})) out[t.id] = t._sale;
    for (const op of qd.ops) {
      if (op.kind === "edit" && out[op.product_id]) out[op.product_id] = { ...out[op.product_id], ...op.patch.sale };
      else if (op.kind === "delete") delete out[op.product_id];
      else if (op.kind === "stock") for (const l of op.doc.lines) if (l.patch && out[l.id]) out[l.id] = { ...out[l.id], ...l.patch.sale };
    }
    return out;
  }
  rate(id) { return Number(this.m.cached(`/api/stores/${id}/ctx`)?.store?.rate || 0); }
  today() { const d = kyivNow().date; return `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`; }

  // Нова картка товару поверх старої: що показати в таблиці (row) і за якими правилами продавати (sale) — як на сервері
  cardPatch(id, row, body) {
    const st = this.m.snap(id)?.state, rate = this.rate(id);
    const f = { ...(row.form || {}), ...body };
    const name = String(f.name ?? row.name).trim(), sku = String(f.sku || row.sku).trim();
    const unit = String(f.unit || row.unit), unitLabel = st?.units?.[unit] || unit, weighed = WEIGHT.has(unit) && !row.is_recipe;
    const catalog = toUah(f.sale_price, f.sale_currency, rate);
    const promo = promoOf(f, catalog, rate, this.today());
    const badge = promo ? `−${catalog.isZero() ? 0 : catalog.minus(promo).div(catalog).times(100).toFixed(0)}%` : "";
    const sell = promo ?? catalog;
    const money = (a, c) => ({ uah: formatMoney(toUah(a, c, rate)), orig: c === "USD" ? formatMoney(D(String(a || 0).replace(",", ".")), "USD") : null });
    let params = row.params;
    try { if (body.params !== undefined) params = JSON.parse(body.params || "[]"); } catch { /* як було */ }
    const ctxVat = this.m.cached(`/api/stores/${id}/ctx`)?.store?.vat;
    const out = {
      name, sku, code: String(f.code || ""), uktzed: String(f.uktzed || ""), excise: !!f.excise, unit, unit_label: unitLabel,
      min: f.min_stock !== undefined && String(f.min_stock).trim() !== "" ? String(n3(f.min_stock)) : row.min,
      sale: money(f.sale_price, f.sale_currency),
      purchase: row.purchase && f.purchase_price !== undefined ? money(f.purchase_price, f.purchase_currency) : row.purchase,
      promo: promo ? { price: formatMoney(promo), badge, until: f.promo_to || null } : null,
      description: String(f.description || "").trim() ? f.description : "", category_id: f.category_id ? Number(f.category_id) : null, params,
    };
    if (row.form) out.form = { ...row.form, ...Object.fromEntries(Object.keys(row.form).filter((k) => body[k] !== undefined).map((k) => [k, body[k]])) };
    if (row.cart) out.cart = { ...row.cart, name, sku, price: sell.toFixed(2), base_price: promo ? catalog.toFixed(2) : null, promo: badge, whole: WHOLE_UNITS.has(unit), unitLabel, weighed };
    if (row.label) out.label = { ...row.label, name, sku, unit: unitLabel, unit_key: unit, weighed, price: sell.toFixed(2), old_price: promo ? catalog.toFixed(2) : null };
    const code = out.uktzed.replace(/\D/g, "");
    const sale = { name, sku, unit, catalog: catalog.toFixed(2), promo: promo ? promo.toFixed(2) : null, uktzed: code,
      vat: ctxVat ? vatCode(f.vat, ctxVat) : "", stamps: !!(f.excise && needsStamps(code)), alcohol: isAlcohol(code),
      prices: { buy: f.purchase_price !== undefined ? { price: String(f.purchase_price), currency: f.purchase_currency || "UAH" } : null,
        sale: { price: String(f.sale_price ?? "0"), currency: f.sale_currency || "UAH" } } };
    return { row: out, sale };
  }
  rows(id, q) {
    const snap = this.m.snap(id);
    if (!snap) return no(this.m.unavailable);
    let rows = this.allRows(id);
    const out = { next: null };
    if (q.ids) {
      const want = q.ids.split(",").map(Number);
      const by = new Map(rows.map((r) => [r.id, r]));
      rows = want.map((i) => by.get(i)).filter(Boolean);
      out.total = rows.length;
    } else {
      const text = String(q.q || "").trim();
      if (q.scan && text) {
        const hit = rows.find((r) => r.sku === text || r.code === text);
        out.sku_id = hit ? hit.id : null;
      }
      const words = low(text).split(/\s+/).filter(Boolean);
      if (words.length) rows = rows.filter((r) => { const hay = low(`${r.name} ${r.sku} ${r.code || ""}`); return words.every((w) => hay.includes(w)); });
      if (q.cat) {
        if (q.cat === "none") rows = rows.filter((r) => !r.category_id);
        else {
          const keep = new Set([Number(q.cat)]);
          for (const c of this.m.cached(`/api/stores/${id}/categories`)?.categories || []) if (c.parent_id && keep.has(c.parent_id)) keep.add(c.id);
          rows = rows.filter((r) => keep.has(r.category_id));
        }
      }
      const name = low(q.name).split(/\s+/).filter(Boolean);
      if (name.length) rows = rows.filter((r) => name.every((w) => low(r.name).includes(w)));
      if (q.sort === "name") rows = [...rows].sort((a, b) => a.name.localeCompare(b.name, "uk"));
      out.total = rows.length;
      const offset = Math.max(Number(q.offset) || 0, 0);
      rows = rows.slice(offset, offset + PAGE);
      if (offset + PAGE < out.total) out.next = offset + PAGE;
    }
    if (q.meta) Object.assign(out, this.meta(id));
    return ok({ rows, ...out });
  }
  meta(id) {
    const snap = this.m.snap(id), qd = this.m.queue(id);
    const m = snap?.meta || {};
    // наступний артикул з урахуванням товарів, створених без зв'язку
    const sku = m.next_sku && /^\d+$/.test(m.next_sku) ? String(BigInt(m.next_sku) + BigInt(Object.keys(qd.temps || {}).length)) : m.next_sku;
    return { next_sku: sku || "", next_plu: m.next_plu || "", wh: m.wh, wh_view: false };
  }
  cart(id, q) {
    const want = new Set(String(q.ids || "").split(",").map(Number));
    return ok({ items: this.allRows(id).filter((r) => want.has(r.id) && r.cart).map((r) => r.cart) });
  }

  // --- продаж ---
  async sell(id, data) {
    const snap = this.m.snap(id), g = this.m.global();
    const st = snap?.state;
    if (!st || !g?.me?.user) return no(this.m.unavailable);
    if (!st.can.sell) return no("Недостатньо прав для цієї дії");
    const qd = this.m.queue(id);
    const payment = data.payment;
    if (!["cash", "card", "mixed"].includes(payment)) return no("Оберіть спосіб оплати");
    if (data.bonus_spend && Number(data.bonus_spend) > 0) return no("Списати бонуси можна, коли буде зв'язок (баланс покупця міг змінитись на іншій касі). Нарахуються — автоматично.");
    // ПРРО: фіскальний чек без зв'язку — лише на касі з офлайн-режимом ПРРО; «без фіскалізації» — лише з правом
    const prroOn = st.prro.mode !== "off";
    let fiscal = prroOn && !(data.fiscal === false && st.can.fiscal_choice);
    const key = fiscal ? this.m.key(id) : null;
    if (fiscal) {
      const why = whyNot(st.prro.lease, qd.chain, key);
      if (why) return no(why + (st.can.fiscal_choice ? " Можна продати без фіскалізації (галочка в кошику)." : ""));
    }
    const infos = this.saleInfo(id);
    const info = (pid) => infos[pid] || null;
    const wanted = new Map(), custom = new Map(), stamps = new Map(), labels = new Map();
    for (const it of data.items || []) {
      const pid = Number(it.id), qty = D(String(it.qty));
      if (!Number.isInteger(pid) || qty.isNaN()) return no("Некоректні дані — оновіть сторінку");
      wanted.set(pid, (wanted.get(pid) || ZERO).plus(qty));
      if (Array.isArray(it.excise)) stamps.set(pid, [...(stamps.get(pid) || []), ...it.excise.map((s) => String(s).replace(/\s+/g, "").toUpperCase())]);
      if (it.label !== undefined && it.label !== null && it.label !== "") labels.set(pid, [...(labels.get(pid) || []), String(it.label).slice(0, 32)]);
      if (it.price !== undefined && it.price !== null && it.price !== "") custom.set(pid, cents(D(String(it.price))));
    }
    if (!wanted.size) return no("Кошик порожній");
    const left = new Map(this.allRows(id).map((r) => [r.id, Number(r.qty)]));
    const lines = [];
    let total = ZERO, manual = ZERO;
    const hm = kyivNow().hm;
    for (const [pid, qty] of wanted) {
      const p = info(pid);
      if (!p) return no("Товар не знайдено — оновіть сторінку");
      if (qty.lte(0)) return no("Некоректні дані — оновіть сторінку");
      if (WHOLE_UNITS.has(p.unit) && !qty.isInteger()) return no("Для цієї одиниці — лише ціле число");
      if (!p.recipe && qty.gt(Math.max(left.get(pid) ?? 0, 0))) return no(`Недостатньо «${p.name}»: на цій касі в наявності ${num(Math.max(left.get(pid) ?? 0, 0))}`);
      const catalog = D(p.catalog), allowed = p.promo ? D(p.promo) : catalog;
      const price = custom.get(pid) ?? allowed;
      if (price.isNaN() || price.lt(0)) return no("Некоректні дані — оновіть сторінку");
      if (price.gt(catalog)) return no(`Ціна «${p.name}» не може бути вищою за основну`);
      if (price.lt(allowed) && !st.can.discount) return no("Недостатньо прав для цієї дії");
      // межі знижок (налаштування «Знижки»): найменша ціна одиниці для цієї людини
      if (price.lt(allowed) && p.min && price.lt(D(p.min))) return no(`«${p.name}»: знижка понад дозволену — ціна не нижче ${formatMoney(D(p.min))}`);
      if (price.lt(allowed)) manual = manual.plus(allowed.minus(price).times(qty));
      // години продажу алкоголю — як alcoholAllowed на сервері
      const alc = st.store.alc;
      if (p.alcohol && alc && alc.from !== alc.to && !(alc.from < alc.to ? hm >= alc.from && hm < alc.to : hm >= alc.from || hm < alc.to)) {
        return no(`Алкоголь продається лише з ${alc.from} до ${alc.to}`);
      }
      const sum = cents(price.times(qty));
      total = total.plus(sum);
      const row = { product_id: pid, number: p.number, sku: p.sku, name: p.name, qty: qty.toString(), unit: p.unit, price: price.toFixed(2), sum: sum.toFixed(2) };
      if (price.lt(catalog)) { row.original_price = catalog.toFixed(2); row.discount = cents(catalog.minus(price).times(qty)).toFixed(2); }
      if (p.uktzed) { row.uktzed = p.uktzed; if (p.rexcise) row.rexcise = 1; }
      if (p.vat) row.vat = p.vat;
      if (labels.has(pid)) row.labels = labels.get(pid);
      if (p.stamps) {
        const list = stamps.get(pid) || [];
        if (list.length !== qty.toNumber()) return no(`«${p.name}»: на ${num(qty)} шт потрібно ${num(qty)} акцизних марок, відскановано ${list.length}`);
        row.excise = list;
      }
      lines.push(row);
    }
    if (st.discount?.check != null && cents(manual).gt(D(st.discount.check))) return no(`Знижка на чек — не більше ${formatMoney(D(st.discount.check))}`);
    const all = lines.flatMap((l) => l.excise || []);
    const dup = all.find((s, i) => all.indexOf(s) !== i);
    if (dup) return no(`Марку ${dup} відскановано двічі`);
    const phone = normalizePhone(data.phone);
    if (data.phone && !phone) return no("Некоректний номер телефону");
    let cashGiven = null, change = null, cashPart = null;
    if (payment === "mixed") {
      cashPart = cents(D(String(data.cash_part ?? "")));
      if (cashPart.isNaN() || !(cashPart.gt(0) && cashPart.lt(total))) return no("Готівкою — більше нуля й менше за суму до сплати; решта піде на картку");
    }
    if (payment === "cash" && data.cash_given !== undefined && data.cash_given !== null && data.cash_given !== "") {
      cashGiven = cents(D(String(data.cash_given)));
      if (cashGiven.isNaN()) return no("Некоректні дані — оновіть сторінку");
      if (cashGiven.lt(total)) return no("Отримано менше за суму до сплати");
      change = cashGiven.minus(total);
    }
    const cardAmount = payment === "card" ? total : payment === "mixed" ? total.minus(cashPart) : ZERO;
    if (data.dry_run) return ok({ due: total.toFixed(2), card_amount: cardAmount.toFixed(2) });
    const tx = data.card_tx || {};
    if (data.card_tx && !D(String(tx.amount)).eq(cardAmount)) return no(`Сума на терміналі ${formatMoney(tx.amount)} не збігається з сумою до сплати ${formatMoney(cardAmount)}`);

    const uid = crypto.randomUUID();
    const ws = st.ws;
    const rc = {
      payment, total: total.toFixed(2), cash_given: cashGiven?.toFixed(2) ?? null, change: change?.toFixed(2) ?? null, cash_part: cashPart?.toFixed(2) ?? null,
      cash_amount: payment === "cash" ? total : payment === "mixed" ? cashPart : ZERO, card_amount: cardAmount,
      card_rrn: tx.rrn || null, card_auth: tx.auth || null, card_pan: tx.pan || null, card_tid: tx.tid || null, card_bank: tx.bank || null,
    };
    let docs = [];
    if (fiscal) {
      try {
        docs = await issue({ lease: st.prro.lease, chain: qd.chain, sign: this.m.signer?.(key) || signWith(key), kind: "sale", amount: total,
          build: receiptDoc(docLines(lines, st.units || {}), docPayments(rc)) });
      } catch (e) { return no("Не вдалося підписати офлайн-чек ключем КЕП: " + (e?.message || e)); }
    }
    qd.seq = (qd.seq || 0) + 1;
    const doc = docs.find((d) => d.receipt);
    const op = {
      uid, kind: "sale", at: new Date().toISOString(), user_id: st.user.id, cashier: st.prro.lease?.shift?.signer_name && doc ? st.prro.lease.shift.signer_name : st.user.short_name,
      // номер на чеку: каса цього ПК (або постійний номер цього ПК для магазину, де він не прив'язаний як каса)
      offline_number: `О${ws?.id ?? qd.pc ?? 9000}-${qd.seq}`, lines, total: total.toFixed(2), payment, cash_given: rc.cash_given, cash_part: rc.cash_part,
      phone: phone || "", customer_name: String(data.customer_name || "").trim().slice(0, 120), card_tx: data.card_tx || null,
      fiscal: docs.length ? { docs } : null, when: doc?.when || kyivNow(), testing: !!st.prro.lease?.testing,
    };
    qd.ops.push(op);
    this.m.saveQueue(id, qd);                // черга й ланцюжок номерів ПРРО — одним записом
    const shown = doc ? doc.fiscal_num : op.offline_number;
    let message = `Продаж №${shown} проведено на ${formatMoney(total)}`;
    if (change && !change.isZero()) message += ` · Решта: ${formatMoney(change)}`;
    this.m.changed();
    return ok({ number: shown, receipt_id: `o-${uid}`, receipt_url: `/api/stores/${id}/receipts/o-${uid}`, message, warning: null });
  }

  // Чек продажу без зв'язку (HTML для вікна й друку)
  async receipt(id, uid) {
    const snap = this.m.snap(id), st = snap?.state;
    const op = this.m.queue(id).ops.find((o) => o.uid === uid) || this.m.recent(id, uid);
    if (!op || !st) return no("Чек уже відправлено на сервер — він з'явиться у звітах, щойно буде зв'язок.");
    const doc = op.fiscal?.docs.find((d) => d.receipt);
    const total = D(op.total);
    const cash = op.payment === "cash" ? total : op.payment === "mixed" ? D(op.cash_part) : ZERO;
    const rc = {
      items: op.lines, is_return: false, total: op.total, bonus_spent: "0", bonus_earned: "0", money_total: total, cash_amount: cash, card_amount: total.minus(cash),
      payment: op.payment, cash_given: op.cash_given, change: op.cash_given ? D(op.cash_given).minus(total).toFixed(2) : null, cashier: op.cashier,
      workstation_name: st.ws?.name || null, customer_phone: op.phone || null, customer_phone_text: fullPhone(op.phone || ""), customer_name: op.customer_name || null,
      card_rrn: op.card_tx?.rrn, card_auth: op.card_tx?.auth, card_pan: op.card_tx?.pan, card_tid: op.card_tx?.tid, card_bank: op.card_tx?.bank,
      fiscal_status: doc ? "offline" : "none", fiscal_offline: doc?.fiscal_num || null, fiscal_number: null, fiscal: !!doc, offline_fiscal: !!doc,
      fiscal_testing: !!(doc && op.testing), prro_fn: doc ? st.prro.lease?.fiscal_num : null, offline_number: doc ? null : op.offline_number,
      shown_number: doc ? doc.fiscal_num : op.offline_number,
    };
    const w = op.when || kyivNow(new Date(op.at));
    const when = { date: `${w.date.slice(0, 2)}.${w.date.slice(2, 4)}.${w.date.slice(4)}`, time: `${w.time.slice(0, 2)}:${w.time.slice(2, 4)}:${w.time.slice(4)}`,
      ymd: w.date.slice(4) + w.date.slice(2, 4) + w.date.slice(0, 2), hm: w.time.slice(0, 4) };
    let qr = null;
    if (doc && !rc.fiscal_testing) {
      const svg = await QRCode.toString(checkUrl(rc, when), { type: "svg", margin: 1, errorCorrectionLevel: "M" });
      qr = svg.slice(svg.indexOf("<svg")).replace("<svg ", '<svg style="width:28mm;height:28mm" ');
    }
    const store = { name: st.store.name, address: st.store.address };
    const html = renderReceipt(receiptData(store, rc, st.prro.fp, null, { unit: (u) => st.units?.[u] || u, when, qr }), st.template);
    return ok({ number: rc.shown_number, html });
  }

  // --- новий товар (тимчасовий id < 0; на сервері — справжній, або вже наявний з тим самим штрихкодом) ---
  addProduct(id, body) {
    const snap = this.m.snap(id), st = snap?.state;
    if (!st) return no(this.m.unavailable);
    if (!st.can.product_add) return no("Недостатньо прав для цієї дії");
    const name = String(body.name || "").trim();
    if (!name) return no("Заповніть назву товару", { errors: { name: ["Заповніть це поле"] } });
    if (body.kind === "recipe") return no("Виріб (техкарту) можна створити, коли буде зв'язок.");
    const price = D(String(body.sale_price ?? "0").replace(",", "."));
    if (price.isNaN() || price.lt(0)) return no("Некоректна ціна", { errors: { sale_price: ["Некоректне число"] } });
    const qd = this.m.queue(id);
    qd.temps ||= {};
    const meta = this.meta(id);
    let sku = String(body.sku || "").trim();
    const auto = !sku || sku === meta.next_sku;           // артикул EBox, а не штрихкод — сервер видасть свій
    if (!sku) sku = meta.next_sku || "";
    const rows = this.allRows(id);
    if (sku && !auto && rows.some((r) => r.sku === sku)) return no(`Артикул ${sku} уже є в каталозі`, { errors: { sku: [`Артикул ${sku} уже є в каталозі`] } });
    const tempId = -(Date.now() % 1e9) - Object.keys(qd.temps).length;
    const rate = Number(this.m.cached(`/api/stores/${id}/ctx`)?.store?.rate || 0);
    const uah = cents(body.sale_currency === "USD" ? price.times(rate) : price);
    const unit = String(body.unit || "pcs"), qty = n3(String(body.quantity ?? "0").replace(",", "."));
    const unitLabel = st.units?.[unit] || unit;
    const ctxVat = this.m.cached(`/api/stores/${id}/ctx`)?.store?.vat;
    const sale = { number: 0, sku, name, unit, catalog: uah.toFixed(2), promo: null, stock: String(qty), uktzed: "", rexcise: false,
      vat: ctxVat ? vatCode(body.vat, ctxVat) : "", stamps: false, alcohol: false, recipe: null,
      prices: { buy: st.can.see_cost ? { price: String(body.purchase_price || "0"), currency: body.purchase_currency || "UAH" } : null,
        sale: { price: String(body.sale_price || "0"), currency: body.sale_currency || "UAH" } } };
    const cart = { id: tempId, name, sku, price: uah.toFixed(2), base_price: null, promo: "", stock: String(qty), whole: WHOLE_UNITS.has(unit),
      bonus: { mode: "inherit", value: "0", when: "always" }, unitLabel, excise: false, weighed: WEIGHT.has(unit), alcohol: false };
    qd.temps[tempId] = {
      id: tempId, number: 0, sku, code: "", uktzed: "", plu: null, name, is_recipe: false, excise: false, unit, unit_label: unitLabel,
      qty: String(qty), qty_positive: qty > 0, low: false, min: "1", purchase: null, sale: { uah: formatMoney(uah), orig: body.sale_currency === "USD" ? formatMoney(price, "USD") : null },
      market: null, market_promo: null, promo: null, description: "", photo_count: 0, photo: null, category_id: body.category_id ? Number(body.category_id) : null, params: [],
      cart, can_delete: !!st.can.product_delete, label: { id: tempId, name, sku, unit: unitLabel, unit_key: unit, weighed: WEIGHT.has(unit), plu: null, price: uah.toFixed(2), old_price: null, bc: "", modules: 0 },
      // картку нового товару теж можна відкрити й змінити без зв'язку
      form: st.can.product_edit ? { ...Object.fromEntries(Object.entries(body).filter(([k]) => k !== "on_conflict")), sku, quantity: String(qty) } : undefined,
      offline: true, _sale: sale,
    };
    // акція, ПДВ, марки, мінімум — за тими самими правилами, що й зміна картки
    const p = this.cardPatch(id, qd.temps[tempId], { ...body, sku });
    Object.assign(qd.temps[tempId], p.row, { _sale: { ...sale, ...p.sale } });
    qd.ops.push({ uid: crypto.randomUUID(), kind: "product", at: new Date().toISOString(), user_id: st.user.id, temp_id: String(tempId),
      body: { ...body, sku: auto ? "" : sku } });
    this.m.saveQueue(id, qd);
    this.m.changed();
    return ok({ id: tempId, message: "Товар додано" });
  }

  // --- зміна картки товару ---
  // Кількість у картці — «скільки стало»; на сервер іде різниця (qty_delta): інші каси тим часом теж продавали.
  editProduct(id, pid, body, q) {
    const st = this.m.snap(id)?.state;
    if (!st) return no(this.m.unavailable);
    if (!st.can.product_edit) return no("Недостатньо прав для цієї дії");
    const rows = this.allRows(id);
    const row = rows.find((r) => r.id === pid);
    if (!row) return no("Товар не знайдено — оновіть сторінку");
    if (row.is_recipe || body.kind === "recipe") return no("Виріб (техкарту) можна змінити, коли буде зв'язок.");
    const errors = {};
    const name = String(body.name || "").trim(), sku = String(body.sku || "").trim();
    if (!name) errors.name = ["Заповніть це поле"];
    if (sku && !/^\d{1,32}$/.test(sku)) errors.sku = ["Лише цифри"];
    else if (sku && rows.some((r) => r.id !== pid && r.sku === sku)) errors.sku = [`Артикул ${sku} уже є в каталозі`];
    for (const k of ["sale_price", "purchase_price", "quantity", "min_stock", "promo_value", "bonus_value"]) {
      if (k === "quantity" && n3(body[k]) === Number(row.qty)) continue;     // не змінювали (і може бути в мінусі)
      if (body[k] !== undefined && String(body[k]).trim() !== "" && NOT_OK(body[k])) errors[k] = ["Некоректне число"];
    }
    const unit = String(body.unit || row.unit);
    if (!errors.quantity && WHOLE_UNITS.has(unit) && !Number.isInteger(n3(body.quantity))) errors.quantity = ["Для цієї одиниці — лише ціле число"];
    if (Object.keys(errors).length) return no(Object.values(errors)[0][0], { errors });
    const delta = body.quantity !== undefined && String(body.quantity).trim() !== "" ? n3(n3(body.quantity) - Number(row.qty)) : 0;
    const patch = this.cardPatch(id, row, body);
    const qd = this.m.queue(id);
    // кожна зміна — окремою операцією в черзі (видно в журналі й у лічильнику), навіть для товару, створеного без зв'язку:
    // сервер у тій самій пачці спершу створить товар, потім застосує зміну (тимчасовий id → справжній).
    // Артикул, який видала каса новому товару, не надсилаємо — сервер дасть свій
    const tempSku = pid < 0 ? qd.temps?.[pid]?.sku : null;
    qd.ops.push({ uid: crypto.randomUUID(), kind: "edit", at: new Date().toISOString(), user_id: st.user.id, product_id: pid, wh: q.wh || null,
      body: { ...body, ...(tempSku && sku === tempSku ? { sku: "" } : {}), on_conflict: "" }, qty_delta: delta, patch });
    this.m.saveQueue(id, qd);
    this.m.changed();
    return ok({ id: pid, message: "Товар збережено" });
  }

  deleteProduct(id, pid) {
    const st = this.m.snap(id)?.state;
    if (!st) return no(this.m.unavailable);
    if (!st.can.product_delete) return no("Недостатньо прав для цієї дії");
    if (!this.allRows(id).some((r) => r.id === pid)) return no("Товар не знайдено — оновіть сторінку");
    const qd = this.m.queue(id);
    const used = (o) => (o.lines || []).some((l) => Number(l.product_id) === pid) || (o.doc?.lines || []).some((l) => l.id === pid);
    const create = pid < 0 ? qd.ops.find((o) => o.kind === "product" && Number(o.temp_id) === pid) : null;
    if (create && !qd.ops.some(used)) {
      // новий товар без жодної операції — на сервер його й не відправляємо
      qd.ops = qd.ops.filter((o) => o !== create && !(o.kind === "edit" && o.product_id === pid));
      delete qd.temps[pid];
    } else qd.ops.push({ uid: crypto.randomUUID(), kind: "delete", at: new Date().toISOString(), user_id: st.user.id, product_id: pid,
      name: this.allRows(id).find((r) => r.id === pid)?.name || "" });   // назва — для журналу «що зроблено без зв'язку»
    this.m.saveQueue(id, qd);
    this.m.changed();
    return ok({ message: "Товар видалено" });
  }

  // --- пошук товару (рядки документа «Запасів», склад виробу) ---
  find(id, q) {
    const st = this.m.snap(id)?.state;
    if (!st) return no(this.m.unavailable);
    let rows = this.allRows(id).filter((r) => !r.is_recipe);
    if (q.ids) {
      const by = new Map(rows.map((r) => [r.id, r]));
      rows = q.ids.split(",").map(Number).map((i) => by.get(i)).filter(Boolean);
    } else {
      const text = String(q.q || "").trim();
      const words = low(text).split(/\s+/).filter(Boolean);
      if (!words.length) rows = [];
      const exact = rows.filter((r) => r.sku === text || r.code === text);
      rows = [...exact, ...rows.filter((r) => !exact.includes(r) && words.every((w) => low(`${r.name} ${r.sku} ${r.code || ""}`).includes(w)))].slice(0, 20);
    }
    const infos = this.saleInfo(id), rate = this.rate(id), seeCost = !!st.can.see_cost;
    const items = rows.map((r) => {
      const pr = infos[r.id]?.prices || {};
      const buy = r.form?.purchase_price !== undefined ? { price: String(r.form.purchase_price), currency: r.form.purchase_currency || "UAH" } : pr.buy;
      const sale = r.form ? { price: String(r.form.sale_price), currency: r.form.sale_currency || "UAH" } : pr.sale;
      return { id: r.id, name: r.name, sku: r.sku, unit: r.unit_label, whole: WHOLE_UNITS.has(r.unit), unit_code: r.unit, qty: num(r.qty),
        cost: seeCost && buy ? toUah(buy.price, buy.currency, rate).toFixed(2) : null,
        ...(q.doc ? { buy: seeCost ? buy || null : null, sale: sale || null } : {}) };
    });
    return ok({ items });
  }

  // --- «Запаси» ---
  warehouses(id) {
    const c = this.m.cached(`/api/stores/${id}/stock?kind=income`) || this.m.cached(`/api/stores/${id}/stock?kind=writeoff`) || this.m.cached(`/api/stores/${id}/stock?kind=inventory`);
    const ctx = this.m.cached(`/api/stores/${id}/ctx`), wh = this.m.snap(id)?.meta?.wh;
    return c?.warehouses || ctx?.warehouses?.map((w) => ({ id: w.id, name: w.name, is_store: w.is_store }))
      || (wh ? [{ id: wh.id, name: wh.name, is_store: wh.is_store }] : []);
  }
  stockList(id, q) {
    const st = this.m.snap(id)?.state;
    const kind = ["income", "writeoff", "inventory"].includes(q.kind) ? q.kind : "income";
    const base = this.m.cached(`/api/stores/${id}/stock?kind=${kind}`);
    if (!st && !base) return no(this.m.unavailable);
    const mine = this.m.queue(id).ops.filter((o) => o.kind === "stock" && o.body.kind === kind).reverse().map((o) => o.doc.row);
    const out = base ? { ...base } : { ok: true, kind, docs: [], see_cost: !!st.can.see_cost, warehouses: this.warehouses(id), rate: this.rate(id).toFixed(2) };
    out.can = { income: !!st?.can.stock_income, writeoff: !!st?.can.stock_writeoff, inventory: !!st?.can.stock_inventory };
    out.docs = [...mine, ...(base?.docs || [])];
    return { status: 200, json: out };
  }
  stockDoc(id, uid) {
    const op = this.m.queue(id).ops.find((o) => o.uid === uid && o.kind === "stock") || this.m.recent(id, uid);
    if (!op?.doc) return no("Документ уже відправлено на сервер — він з'явиться в журналі, щойно буде зв'язок.");
    return ok({ doc: { ...op.doc.row, see_cost: op.doc.see_cost, lines: op.doc.view } });
  }
  stockPost(id, body) {
    const st = this.m.snap(id)?.state;
    if (!st) return no(this.m.unavailable);
    const kind = ["income", "writeoff", "inventory"].includes(body.kind) ? body.kind : null;
    if (!kind) return no("Некоректні дані — оновіть сторінку");
    if (!st.can["stock_" + kind]) return no("Недостатньо прав для цієї дії");
    const seeCost = !!st.can.see_cost, canPrice = !!st.can.product_edit, rate = this.rate(id);
    const whs = this.warehouses(id);
    const wh = whs.find((w) => String(w.id) === String(body.warehouse_id)) || whs[0] || { id: null, name: "", is_store: true };
    const comment = String(body.comment || "").trim().slice(0, 255);
    if (kind === "writeoff" && !comment) return no("Вкажіть причину списання", { errors: { comment: ["Вкажіть причину списання"] } });
    const now = new Date(), pad = (n) => String(n).padStart(2, "0");
    const local = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || "")) ? body.date : local.slice(0, 10);
    const time = /^\d{2}:\d{2}$/.test(String(body.time || "")) ? body.time : local.slice(11);
    if (`${date}T${time}` > local) return no("Дата документа не може бути в майбутньому", { errors: { date: ["Дата документа не може бути в майбутньому"] } });
    const raw = Array.isArray(body.lines) ? body.lines.slice(0, 1000) : [];
    if (!raw.length) return no("Додайте хоча б один товар");
    const rows = new Map(this.allRows(id).map((r) => [r.id, r]));
    const infos = this.saleInfo(id);
    const lines = [], view = [];
    let total = ZERO;
    for (const [i, l] of raw.entries()) {
      const r = rows.get(Number(l.id));
      if (!r || r.is_recipe) return no("Товар не знайдено — оновіть сторінку");
      const at = (msg) => no(`${r.name}: ${msg}`, { line: i });
      if (NOT_OK(l.qty)) return at("некоректне число");
      const qty = n3(l.qty);
      if (kind !== "inventory" && qty <= 0) return at("кількість має бути більшою за нуль");
      if (WHOLE_UNITS.has(r.unit) && !Number.isInteger(qty)) return at("для цієї одиниці — лише ціле число");
      if (lines.some((x) => x.id === r.id)) return no("Товар у документі двічі — залиште один рядок");
      const before = Number(r.qty);
      if (kind === "writeoff" && qty > before) return at(`на складі лише ${uaQty(before)} ${r.unit_label}`);
      const after = kind === "income" ? n3(before + qty) : kind === "writeoff" ? n3(before - qty) : qty;
      const pr = infos[r.id]?.prices || {};
      const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";
      const buy = kind === "income" && seeCost && has(l.buy_price) && !NOT_OK(l.buy_price) ? { price: String(l.buy_price), currency: l.buy_currency === "USD" ? "USD" : "UAH" } : null;
      const sale = kind === "income" && canPrice && has(l.sale_price) && !NOT_OK(l.sale_price) ? { price: String(l.sale_price), currency: l.sale_currency === "USD" ? "USD" : "UAH" } : null;
      const costBuy = buy || pr.buy || (r.form?.purchase_price !== undefined ? { price: r.form.purchase_price, currency: r.form.purchase_currency } : null);
      const cost = costBuy ? toUah(costBuy.price, costBuy.currency, rate) : ZERO;
      const amount = kind === "inventory" ? D(after).minus(before) : D(qty);
      total = total.plus(cost.times(amount));
      // прихід із цінами — нові ціни картки (як на сервері)
      const card = {};
      if (buy) Object.assign(card, { purchase_price: buy.price, purchase_currency: buy.currency });
      if (sale) Object.assign(card, { sale_price: sale.price, sale_currency: sale.currency });
      const patch = Object.keys(card).length ? this.cardPatch(id, r, { ...(r.form || { sale_price: pr.sale?.price, sale_currency: pr.sale?.currency }), ...card }) : null;
      lines.push({ id: r.id, qty: String(qty), patch });
      const diff = n3(after - before);
      view.push({ name: r.name, sku: r.sku, unit: r.unit_label, qty: uaQty(qty), before: uaQty(before), after: uaQty(after),
        diff: (diff > 0 ? "+" : "") + uaQty(diff), diff_sign: Math.sign(diff),
        buy: seeCost && buy ? formatMoney(D(buy.price), buy.currency) : null, sale: sale ? formatMoney(D(sale.price), sale.currency) : null,
        sum: seeCost ? formatMoney(cost.times(kind === "inventory" ? D(diff) : D(qty))) : null });
    }
    const qd = this.m.queue(id);
    qd.seq = (qd.seq || 0) + 1;
    const uid = crypto.randomUUID();
    const number = `О${st.ws?.id ?? qd.pc ?? 9000}-${qd.seq}`;
    const signed = kind === "writeoff" ? total.negated() : total;
    const suppliers = this.m.cached(`/api/stores/${id}/suppliers`)?.rows || [];
    const row = { id: `o-${uid}`, kind, number, time: `${date} ${time}`, date: `${date.slice(8)}.${date.slice(5, 7)}.${date.slice(0, 4)}`, clock: time,
      warehouse: wh.name, is_store: !!wh.is_store, supplier: kind === "income" ? suppliers.find((s) => String(s.id) === String(body.supplier_id))?.name || "" : "",
      comment, author: st.user.short_name || "", total: formatMoney(signed), total_sign: signed.isZero() ? 0 : signed.gt(0) ? 1 : -1, positions: lines.length, offline: true };
    qd.ops.push({ uid, kind: "stock", at: now.toISOString(), user_id: st.user.id,
      body: { kind, warehouse_id: wh.id, supplier_id: body.supplier_id || null, comment, date, time,
        lines: raw.map((l) => ({ id: Number(l.id), qty: l.qty, buy_price: l.buy_price, buy_currency: l.buy_currency, sale_price: l.sale_price, sale_currency: l.sale_currency })) },
      doc: { row, see_cost: seeCost, view, lines } });
    this.m.saveQueue(id, qd);
    this.m.changed();
    return ok({ id: row.id, number, message: `${STOCK_LABEL[kind]} №${number} проведено` });
  }
}
