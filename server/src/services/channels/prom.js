// Prom.ua — публічний API (https://public-api.docs.prom.ua). Токен — з кабінету Prom: Налаштування → Керування API-токенами.
// Сповіщень (webhook) Prom не надсилає — замовлення забираємо самі (services/channels/sync.js).
// Усі дати в API — UTC, фільтри — у вигляді «2015-04-28T12:50:34».
import { t } from "../../lib/i18n.js";

const BASE = () => (process.env.PROM_API_URL || "https://my.prom.ua/api/v1").replace(/\/+$/, "");
const TIMEOUT = 25000;
const PAGE = 100;

export class ChannelError extends Error {
  constructor(message, { auth = false, status = 0 } = {}) { super(message); this.auth = auth; this.status = status; }
}

// текст помилки Prom: буває рядком, об'єктом ({message, code} чи {поле: [помилки]}) або списком — не «[object Object]»
function errDetail(v) {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map(errDetail).filter(Boolean).join("; ");
  if (typeof v === "object") {
    const own = errDetail(v.message ?? v.detail ?? v.description ?? v.error);
    if (own) return own;
    const parts = Object.entries(v).map(([k, x]) => { const d = errDetail(x); return d ? `${k}: ${d}` : ""; }).filter(Boolean);
    return parts.join("; ") || JSON.stringify(v);
  }
  return String(v);
}

const promTime = (d) => new Date(d).toISOString().slice(0, 19);

export class Prom {
  constructor(token) { this.token = String(token || "").trim(); }

  async req(method, path, { query, body } = {}) {
    const url = new URL(BASE() + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "X-LANGUAGE": "uk",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch {
      throw new ChannelError(t("ch.err_network", { name: "Prom" }));
    }
    let data = null;
    try { data = await res.json(); } catch { /* не JSON */ }
    if (res.status === 401 || res.status === 403) throw new ChannelError(t("ch.err_token", { name: "Prom" }), { auth: true, status: res.status });
    if (!res.ok || data?.error || data?.status === "error") {
      const detail = errDetail(data?.error) || errDetail(data?.message) || errDetail(data?.errors) || `HTTP ${res.status}`;
      throw new ChannelError(t("ch.err_remote", { name: "Prom", error: String(detail).slice(0, 300) }), { status: res.status });
    }
    return data || {};
  }

  // перевірка токена: список статусів замовлень є в будь-якої компанії
  async check() { return (await this.req("GET", "/order_status_options/list")).order_status_options || []; }

  // Усі замовлення, змінені після since (Date). Prom віддає новіші першими; далі — сторінками через last_id.
  async ordersSince(since, max = 2000) {
    const out = [];
    let lastId;
    for (;;) {
      const page = (await this.req("GET", "/orders/list", { query: { last_modified_from: promTime(since), limit: PAGE, last_id: lastId } })).orders || [];
      out.push(...page);
      if (page.length < PAGE || out.length >= max) break;
      const min = Math.min(...page.map((o) => Number(o.id)));
      if (!Number.isFinite(min) || min <= 1 || min === lastId) break;
      lastId = min - 1;
    }
    return out;
  }
  async order(id) { return (await this.req("GET", `/orders/${encodeURIComponent(id)}`)).order; }

  // status: received | delivered | canceled | paid; при скасуванні — причина (enum Prom) і текст
  async setStatus(ids, status, extra = {}) {
    return this.req("POST", "/orders/set_status", { body: { ids: ids.map(Number), status, ...extra } });
  }
  async saveTtn(orderId, ttn, deliveryType) {
    return this.req("POST", "/delivery/save_declaration_id", { body: { order_id: Number(orderId), declaration_id: String(ttn), delivery_type: deliveryType } });
  }

  // Товари компанії (усі сторінки) або змінені після since
  async products(since, max = 20000) {
    const out = [];
    let lastId;
    for (;;) {
      const query = { limit: PAGE, last_id: lastId, ...(since ? { last_modified_from: promTime(since) } : {}) };
      const page = (await this.req("GET", "/products/list", { query })).products || [];
      out.push(...page);
      if (page.length < PAGE || out.length >= max) break;
      const min = Math.min(...page.map((p) => Number(p.id)));
      if (!Number.isFinite(min) || min <= 1 || min === lastId) break;
      lastId = min - 1;
    }
    return out;
  }
  // Залишки й ціни: [{id, quantity_in_stock?, presence?, price?}] — частинами по 100
  async editProducts(items) {
    const errors = {};
    for (let i = 0; i < items.length; i += PAGE) {
      const r = await this.req("POST", "/products/edit", { body: items.slice(i, i + PAGE) });
      Object.assign(errors, r.errors || {});
    }
    return errors;
  }

  // Групи товарів сайту Prom (усі сторінки): [{id, name, parent}]. Prom API групи лише показує — не створює й не видаляє.
  async groups(max = 5000) {
    const out = [];
    let lastId;
    for (;;) {
      const page = (await this.req("GET", "/groups/list", { query: { limit: PAGE, last_id: lastId } })).groups || [];
      out.push(...page);
      if (page.length < PAGE || out.length >= max) break;
      const min = Math.min(...page.map((g) => Number(g.id)));
      if (!Number.isFinite(min) || min <= 1 || min === lastId) break;
      lastId = min - 1;
    }
    return out.map((g) => ({ id: String(g.id), name: String(g.name_multilang?.uk || g.name || "").trim(), parent: g.parent_group_id ? String(g.parent_group_id) : "" }))
      .filter((g) => g.name);
  }

  // Чи є товар на Prom насправді (не видалений): 404 або «deleted» — немає
  async exists(id) {
    try {
      const r = await this.req("GET", `/products/${Number(id)}`);
      const p = r.product || r;
      return !!p && String(p.status || "") !== "deleted";
    } catch (e) {
      if (e instanceof ChannelError && e.status === 404) return false;
      throw e;
    }
  }
  // Видалити товари (status = deleted). Чого Prom не видалив — приховуємо: «немає в наявності», залишок 0.
  async deleteProducts(ids) {
    const all = ids.map(String);
    let failed = all;
    try {
      const errors = await this.editProducts(all.map((id) => ({ id: Number(id), status: "deleted" })));
      failed = Object.keys(errors || {}).map(String).filter((id) => all.includes(id));
    } catch (e) {
      if (e instanceof ChannelError && e.auth) throw e;
    }
    if (failed.length) await this.editProducts(failed.map((id) => ({ id: Number(id), presence: "not_available", quantity_in_stock: 0 })));
    return { deleted: all.filter((id) => !failed.includes(id)), hidden: failed };
  }

  // Імпорт товарів з файлу за посиланням (той самий, що «Імпорт → За посиланням» у кабінеті): Prom сам завантажує файл
  // і фото, створює нові товари й оновлює наявні (за id товару у файлі). Повертає номер імпорту.
  // Обмеження Prom: один імпорт водночас — поки триває попередній, новий Prom не приймає (export.js чекає й пробує знову).
  async importUrl(url) {
    // force_update: false — Prom оновлює лише товари, що змінились у файлі: товар, який ви вже переклали в кабінеті
    // в іншу групу, без потреби не чіпається
    const r = await this.req("POST", "/products/import_url", { body: { url, force_update: false, only_available: false, mark_missing_product_as: "none" } });
    const id = r.id ?? r.import_id;
    if (id === undefined || id === null) throw new ChannelError(t("ch.err_remote", { name: "Prom", error: r.message || "import" }));
    return String(id);
  }
  // Стан імпорту: status — SUCCESS / PARTIAL / FATAL (готово) або інше (ще триває); лічильники й помилки
  async importStatus(id) { return this.req("GET", `/products/import/status/${encodeURIComponent(id)}`); }
}

// ---------- Prom → EBox ----------
const PROM_STATUS = { pending: "new", received: "accepted", paid: "accepted", delivered: "done", canceled: "canceled", cancelled: "canceled" };
// стан на майданчику → наш стан; власні статуси (custom-…) і невідомі — null (лишаємо свій)
export const promStatus = (s) => PROM_STATUS[s] || null;
export const PROM_CARRIERS = ["nova_poshta", "meest"];
// причини скасування Prom (POST /orders/set_status → cancellation_reason)
export const PROM_CANCEL = ["not_available", "buyers_request", "duplicate", "invalid_phone_number", "payment_not_received", "no_product_variants", "another"];

const money = (v) => {
  const n = Number(String(v ?? "").replace(/[^\d.,-]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

// Замовлення Prom → наші поля (без магазину й залишків — це вирішує orders.js)
export function fromProm(o) {
  const dp = o.delivery_provider_data || {};
  const name = [o.client_last_name, o.client_first_name, o.client_second_name].filter(Boolean).join(" ").trim();
  return {
    remote_id: String(o.id),
    remote_status: String(o.status || ""),
    remote_status_name: String(o.status_name || ""),
    status: promStatus(o.status),
    customer: { name, phone: String(o.phone || ""), email: String(o.email || ""), note: String(o.client_notes || "") },
    delivery_name: String(o.delivery_option?.name || "").slice(0, 160),
    delivery_provider: String(dp.provider || "").slice(0, 20),
    delivery_address: String(o.delivery_address || ""),
    ttn: String(dp.declaration_number || "").slice(0, 40),
    delivery_type: String(dp.type || "").slice(0, 8),
    delivery_wh: String(dp.recipient_warehouse_id || "").slice(0, 40),
    delivery_status: String(dp.unified_status || "").slice(0, 60),
    payment_name: String(o.payment_option?.name || "").slice(0, 160),
    payment_status: String(o.payment_data?.status || "").slice(0, 16),
    total: money(o.full_price ?? o.price),
    delivery_cost: money(o.delivery_cost),
    cancel_reason: String(o.cancellation?.title || "").slice(0, 255),
    created: o.date_created ? new Date(o.date_created) : null,
    lines: (o.products || []).map((p) => ({
      remote_product_id: String(p.id ?? ""),
      external_id: String(p.external_id || ""),
      sku: String(p.sku || "").slice(0, 64),
      name: String(p.name_multilang?.uk || p.name || "").slice(0, 255),
      image: String(p.image || "").slice(0, 500),
      unit: String(p.measure_unit || "").slice(0, 24),
      qty: Number(p.quantity) || 0,
      price: money(p.price),
      sum: money(p.total_price) || money(p.price) * (Number(p.quantity) || 0),
    })),
  };
}

// Товар Prom → рядок channel_offers
export const offerFromProm = (p) => ({
  remote_id: String(p.id),
  external_id: String(p.external_id || "").slice(0, 64),
  sku: String(p.sku || "").slice(0, 64),
  name: String(p.name_multilang?.uk || p.name || "").slice(0, 255),
  image: String(p.main_image || "").slice(0, 500),
  price: p.price === undefined || p.price === null ? null : Number(p.price),
  currency: String(p.currency || "UAH").slice(0, 3),
  presence: String(p.presence || "").slice(0, 16),
  quantity: p.quantity_in_stock === undefined || p.quantity_in_stock === null ? null : Number(p.quantity_in_stock),
  status: String(p.status || "").slice(0, 24),
  group_name: String(p.group?.name_multilang?.uk || p.group?.name || "").slice(0, 160),
  group_id: p.group?.id === undefined || p.group?.id === null ? "" : String(p.group.id).slice(0, 40),
});
