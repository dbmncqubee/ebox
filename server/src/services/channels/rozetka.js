// Rozetka Маркетплейс — API продавця (https://api-seller.rozetka.com.ua/apidoc). Вхід — логін і пароль кабінету продавця:
// POST /sites {username, password: base64} → access_token (Bearer; діє 24 год і продовжується, поки ним користуються).
// Відповіді: {success, content} або {success: false, errors: {message, code, details}}.
// Сповіщень Rozetka не надсилає — замовлення забираємо самі (sync.js). Дати — за Києвом «YYYY-MM-DD HH:MM:SS».
import crypto from "node:crypto";
import { t } from "../../lib/i18n.js";
import { kyiv, kyivToUtc } from "../../lib/time.js";
import { ChannelError } from "./prom.js";

const BASE = () => (process.env.ROZETKA_API_URL || "https://api-seller.rozetka.com.ua").replace(/\/+$/, "");
const TIMEOUT = 25000;
const PAGE = 100;
const NAME = "Rozetka";
const tokens = new Map();          // хеш логіна й пароля → токен (вхід раз на добу, а не на кожен запит)

export class Rozetka {
  constructor({ username, password }) {
    this.username = String(username || "").trim();
    this.password = String(password || "");
    this.key = crypto.createHash("sha256").update(`${this.username}\n${this.password}`).digest("hex");
  }

  async raw(method, path, { query, body, token } = {}) {
    const url = new URL(BASE() + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { Accept: "application/json", "Content-Language": "uk", ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch {
      throw new ChannelError(t("ch.err_network", { name: NAME }));
    }
    let data = null;
    try { data = await res.json(); } catch { /* не JSON */ }
    return { status: res.status, data };
  }

  async login() {
    const { status, data } = await this.raw("POST", "/sites", { body: { username: this.username, password: Buffer.from(this.password).toString("base64") } });
    if (!data?.success || !data.content?.access_token) {
      const err = errorOf(data);
      if (status === 401 || [1004, 1020, 1021].includes(err.code)) throw new ChannelError(t("ch.err_login", { name: NAME }), { auth: true, status });
      throw new ChannelError(t("ch.err_remote", { name: NAME, error: err.message || `HTTP ${status}` }), { status });
    }
    tokens.set(this.key, data.content.access_token);
    return data.content;
  }

  // Запит із токеном; токен протух — входимо ще раз і повторюємо
  async req(method, path, opts = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!tokens.has(this.key)) await this.login();
      const { status, data } = await this.raw(method, path, { ...opts, token: tokens.get(this.key) });
      const err = errorOf(data);
      if (status === 401 || err.code === 1018 || /token/i.test(err.message || "")) { tokens.delete(this.key); continue; }
      if (status >= 400 || (data && data.success === false && !opts.allowErrors)) {
        throw new ChannelError(t("ch.err_remote", { name: NAME, error: (err.message || `HTTP ${status}`).slice(0, 300) }), { status });
      }
      return data || {};
    }
    throw new ChannelError(t("ch.err_login", { name: NAME }), { auth: true });
  }

  // перевірка логіна: назва магазину на Rozetka
  async check() { const c = await this.login(); return c.market?.title || ""; }

  // Замовлення, змінені після since. Фільтр Rozetka — лише за датою, тож беремо від початку дня й відсіюємо самі.
  async ordersSince(since, maxPages = 50) {
    const from = kyiv(since, "%Y-%m-%d %H:%M:%S");
    const out = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await this.req("GET", "/orders/search", { query: { changed_from: kyiv(since, "%Y-%m-%d"), sort: "-changed", page,
        expand: "delivery,purchases,status_data,is_payed,payment_type_name" } });
      const list = r.content?.orders || [];
      out.push(...list.filter((o) => String(o.changed || o.created || "") >= from));
      const meta = r.content?._meta || {};
      if (!list.length || page >= Number(meta.pageCount || 1) || String(list.at(-1).changed || "") < from) break;
    }
    return out;
  }
  // status — код Rozetka (2 — прийнято, 3 — передано в доставку з ТТН, 61 — ТТН додано…)
  setStatus(id, status, extra = {}) { return this.req("PUT", `/orders/${encodeURIComponent(id)}`, { body: { status, ...extra } }); }

  // Усі товари продавця (сторінками)
  async products(_since, maxPages = 200) {
    const out = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await this.req("GET", "/goods/all", { query: { page, pageSize: PAGE } });
      const items = r.content?.items || [];
      out.push(...items);
      if (!items.length || page >= Number(r.content?._meta?.pageCount || 1)) break;
    }
    return out;
  }
  // Залишки й ціни: [{item_rz_id, price?, stock_quantity?}] → {rz_id: помилка}
  async editProducts(items) {
    const errors = {};
    for (let i = 0; i < items.length; i += PAGE) {
      const r = await this.req("PUT", "/items/mass-update", { body: { items: items.slice(i, i + PAGE) }, allowErrors: true });
      if (r.success === false) Object.assign(errors, r.errors && typeof r.errors === "object" && !("message" in r.errors) ? r.errors : Object.fromEntries(items.slice(i, i + PAGE).map((x) => [x.item_rz_id, r.errors])));
    }
    return errors;
  }
}

function errorOf(data) {
  const e = Array.isArray(data?.errors) ? data.errors[0] : data?.errors;
  return { code: Number(e?.code) || 0, message: String(e?.description || e?.message || (typeof e?.details === "string" ? e.details : "") || "") };
}

// ---------- Rozetka → EBox ----------
// Групи статусів Rozetka: 1 — в обробці, 2 — успішні, 3 — неуспішні (скасовані). Усередині «в обробці» — нові, прийняті й ті, що в дорозі.
const NEW = [1, 52, 53];
const SHIPPING = [3, 4, 5, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 69, 73, 76, 78, 80, 81, 82];
function rozetkaStatus(code, group) {
  const c = Number(code), g = Number(group);
  if (g === 2) return "done";
  if (g === 3) return "canceled";
  if (NEW.includes(c)) return "new";
  if (SHIPPING.includes(c)) return "shipped";
  return c ? "accepted" : null;
}
// Причини скасування EBox → статуси Rozetka
export const ROZETKA_CANCEL = { not_available: 42, buyers_request: 40, duplicate: 31, invalid_phone_number: 28, payment_not_received: 50, no_product_variants: 20 };

const money = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
const PROVIDERS = [[/nova|нова|новая/i, "nova_poshta"], [/meest|міст/i, "meest"], [/rozetka|розетк/i, "rozetka"]];
const providerOf = (d) => PROVIDERS.find(([re]) => re.test(`${d?.name_logo || ""} ${d?.delivery_service_name || ""}`))?.[1] || "";
const phone = (p) => { const d = String(p || "").replace(/\D+/g, ""); return d ? (d.startsWith("380") ? "+" + d : d) : ""; };
const kyivTime = (s) => { const [d, tm] = String(s || "").split(" "); return kyivToUtc(d, (tm || "00:00").slice(0, 8)); };

export function fromRozetka(o) {
  const d = o.delivery || {};
  const name = (d.recipient_title || [d.recipient_last_name, d.recipient_first_name, d.recipient_second_name].filter(Boolean).join(" ")
    || o.user_title?.full_name || [o.user_title?.last_name, o.user_title?.first_name, o.user_title?.second_name].filter(Boolean).join(" ")).trim();
  const city = d.city?.name_ua || d.city?.city_name || d.city?.name || d.city?.title || "";
  const isPost = Number(d.pickup_type) === 2;
  const point = d.place_number ? `${isPost ? "Поштомат" : "Відділення"} №${d.place_number}` : "";
  const address = [city, point].filter(Boolean).join(", ") + (d.place_street ? `: ${[d.place_street, d.place_house].filter(Boolean).join(", ")}` : "");
  const paid = o.is_payed === true || o.is_payed === 1;
  return {
    remote_id: String(o.id),
    remote_status: String(o.status ?? ""),
    remote_status_name: String(o.status_data?.name_uk || o.status_data?.name || "").slice(0, 120),
    status: rozetkaStatus(o.status, o.status_group ?? o.status_data?.status_group),
    customer: { name, phone: phone(d.recipient_phone || o.recipient_phone || o.user_phone), email: String(d.email || ""), note: String(o.comment || "") },
    delivery_name: String(d.delivery_service_name || "").slice(0, 160),
    delivery_provider: providerOf(d),
    delivery_address: address,
    ttn: String(o.ttn || "").slice(0, 40),
    delivery_type: Number(d.delivery_method_id) === 2 ? "W2D" : "W2W",
    delivery_wh: /^[0-9a-f-]{36}$/i.test(String(d.ref_id || "")) ? String(d.ref_id) : "",
    delivery_status: "",
    payment_name: String(o.payment_type_name || o.payment_type || "").slice(0, 160),
    payment_status: paid ? "paid" : "",
    total: money(o.amount_with_discount ?? o.amount),
    delivery_cost: money(d.cost),
    cancel_reason: rozetkaStatus(o.status, o.status_group) === "canceled" ? String(o.status_data?.name_uk || "").slice(0, 255) : "",
    created: o.created ? kyivTime(o.created) : null,
    lines: (o.purchases || []).filter((p) => Number(p.status ?? 1) !== 0).map((p) => ({
      remote_product_id: String(p.item_id ?? p.item?.id ?? ""),
      external_id: String(p.item?.price_offer_id || "").slice(0, 64),
      sku: String(p.item?.article || "").slice(0, 64),
      name: String(p.item?.name_ua || p.item_name || p.item?.name || "").slice(0, 255),
      image: String(p.item?.photo_preview || "").slice(0, 500),
      unit: "",
      qty: Number(p.quantity) || 0,
      price: money(p.price_with_discount ?? p.price),
      sum: money(p.cost_with_discount ?? p.cost),
    })),
  };
}

export const offerFromRozetka = (p) => ({
  remote_id: String(p.rz_item_id ?? p.id ?? ""),
  external_id: String(p.price_offer_id || "").slice(0, 64),
  sku: String(p.article || "").slice(0, 64),
  name: String(p.name_ua || p.name || "").slice(0, 255),
  image: String((Array.isArray(p.photo_preview) ? p.photo_preview[0] : p.photo_preview) || "").slice(0, 500),
  price: p.price === undefined || p.price === null ? null : Number(p.price),
  currency: "UAH",
  presence: Number(p.available) === 1 ? "available" : Number(p.available) === 0 ? "not_available" : "",
  quantity: p.stock_quantity === undefined || p.stock_quantity === null ? null : Number(p.stock_quantity),
  status: Number(p.available) === 2 ? "deleted" : String(p.rz_sell_status ?? ""),
});
