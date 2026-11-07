// Нова пошта — API 2.0 (https://developers.novaposhta.ua). Один адрес для всіх методів:
// POST https://api.novaposhta.ua/v2.0/json/  {apiKey, modelName, calledMethod, methodProperties} → {success, data[], errors[]}.
// Ключ API — з бізнес-кабінету: «Налаштування» → «Безпека» → «API-ключ».
import { t } from "../../lib/i18n.js";

const API = () => (process.env.NP_API_URL || "https://api.novaposhta.ua/v2.0/json/").replace(/\/*$/, "/");
const PRINT = () => (process.env.NP_PRINT_URL || "https://my.novaposhta.ua").replace(/\/+$/, "");
const TIMEOUT = 25000;

export class NpError extends Error {
  constructor(message, { auth = false } = {}) { super(message); this.auth = auth; }
}

// Телефон у форматі НП: 380XXXXXXXXX
export function npPhone(raw) {
  const d = String(raw || "").replace(/\D+/g, "");
  if (/^380\d{9}$/.test(d)) return d;
  if (/^80\d{9}$/.test(d)) return "3" + d;
  if (/^0\d{9}$/.test(d)) return "38" + d;
  return "";
}
// «12.10.2026» — дата відправлення в НП
export const npDate = (d = new Date()) => new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);

export class NovaPoshta {
  constructor(apiKey) { this.key = String(apiKey || "").trim(); }

  async call(modelName, calledMethod, methodProperties = {}) {
    let res;
    try {
      res = await fetch(API(), {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ apiKey: this.key, modelName, calledMethod, methodProperties }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch {
      throw new NpError(t("np.err_network"));
    }
    let data = null;
    try { data = await res.json(); } catch { /* не JSON */ }
    if (!data) throw new NpError(t("np.err_network"));
    if (!data.success) {
      const msg = [...(data.errors || []), ...(data.warnings || [])].map(String).filter(Boolean)[0] || `HTTP ${res.status}`;
      // 20000200068 — «API key expired / invalid»
      const auth = (data.errorCodes || []).some((c) => String(c).startsWith("200002000")) || /api ?key/i.test(msg);
      throw new NpError(auth ? t("np.err_key") : t("np.err_remote", { error: msg.slice(0, 300) }), { auth });
    }
    return data.data || [];
  }

  // ---------- відправник ----------
  senders() { return this.call("Counterparty", "getCounterparties", { CounterpartyProperty: "Sender", Page: "1" }); }
  contacts(senderRef) { return this.call("Counterparty", "getCounterpartyContactPersons", { Ref: senderRef, Page: "1" }); }

  // ---------- довідники ----------
  // Населені пункти, де є Нова пошта: [{ref (місто для накладної), name, area}]
  async cities(q) {
    const data = await this.call("Address", "searchSettlements", { CityName: String(q || "").slice(0, 60), Limit: "20", Page: "1" });
    return (data[0]?.Addresses || []).filter((a) => a.DeliveryCity && Number(a.Warehouses) > 0)
      .map((a) => ({ ref: a.DeliveryCity, name: a.Present || a.MainDescription, short: a.MainDescription, area: a.Area }));
  }
  // Відділення й поштомати міста: [{ref, name, number, postomat}]
  async warehouses(cityRef, { q = "", number = null, limit = 500 } = {}) {
    const props = { CityRef: cityRef, Limit: String(limit), Page: "1", Language: "UA" };
    if (number) props.WarehouseId = String(number);
    else if (q) props.FindByString = String(q).slice(0, 60);
    return (await this.call("Address", "getWarehouses", props)).map((w) => ({ ref: w.Ref, name: w.Description, number: String(w.Number || ""),
      city_ref: w.CityRef, city: w.CityDescription, postomat: /поштомат/i.test(w.Description || "") || /postomat/i.test(w.CategoryOfWarehouse || "") }));
  }

  // ---------- накладні ----------
  // Одержувач — приватна особа: [ref контрагента, ref контактної особи]
  async recipient({ lastName, firstName, middleName, phone }) {
    const [c] = await this.call("Counterparty", "save", { FirstName: firstName, MiddleName: middleName || "", LastName: lastName, Phone: phone,
      Email: "", CounterpartyType: "PrivatePerson", CounterpartyProperty: "Recipient" });
    const contact = c?.ContactPerson?.data?.[0]?.Ref;
    if (!c?.Ref || !contact) throw new NpError(t("np.err_recipient"));
    return [c.Ref, contact];
  }
  async createTtn(props) {
    const [d] = await this.call("InternetDocument", "save", props);
    if (!d?.IntDocNumber) throw new NpError(t("np.err_remote", { error: "—" }));
    return { ref: d.Ref, number: String(d.IntDocNumber), cost: Number(d.CostOnSite) || 0, eta: d.EstimatedDeliveryDate || "" };
  }
  deleteTtn(ref) { return this.call("InternetDocument", "delete", { DocumentRefs: [ref] }); }
  // Стан посилок (до 100 за раз): [{Number, StatusCode, Status, ScheduledDeliveryDate, …}]
  track(numbers) { return this.call("TrackingDocument", "getStatusDocuments", { Documents: numbers.map((n) => ({ DocumentNumber: String(n), Phone: "" })) }); }

  // PDF для друку: label — наліпка 100×100 (термопринтер), a4 — накладна на аркуші
  async pdf(ref, form = "label") {
    const path = form === "a4" ? `orders/printDocument/orders[]/${ref}/type/pdf` : `orders/printMarking100x100/orders[]/${ref}/type/pdf`;
    let res;
    try { res = await fetch(`${PRINT()}/${path}/apiKey/${encodeURIComponent(this.key)}`, { signal: AbortSignal.timeout(TIMEOUT) }); }
    catch { throw new NpError(t("np.err_network")); }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!res.ok || buf.subarray(0, 4).toString() !== "%PDF") throw new NpError(t("np.err_print"));
    return buf;
  }
}

// Коди стану посилки → наш вид: created | moving | arrived | received | refused | deleted | unknown
export function npStage(code) {
  const c = Number(code);
  if (c === 1) return "created";
  if (c === 2 || c === 3) return "deleted";
  if ([4, 41, 5, 6, 12, 101, 104, 111, 112].includes(c)) return "moving";
  if ([7, 8].includes(c)) return "arrived";
  if ([9, 10, 11, 106].includes(c)) return "received";
  if ([102, 103, 105, 108].includes(c)) return "refused";
  return "unknown";
}

// Адреса доставки з Prom («Київ, Відділення №12 (до 30 кг): вул. …», «Львів, Поштомат №3105») → місто й номер відділення
export function parsePoint(text) {
  const s = String(text || "").replace(/^\s*(нова\s+пошта|nova\s+poshta)\s*[:,-]?\s*/i, "").trim();
  const city = (s.split(/[,(:]/)[0] || "").replace(/^(м\.|місто|с\.|смт\.?|село|г\.)\s*/i, "").trim();
  const num = /(?:№|N|#|відділення|поштомат|отделение|почтомат)\s*№?\s*(\d{1,6})/i.exec(s)?.[1] || null;
  return { city, number: num };
}

// ПІБ для НП (лише українською): «Прізвище Ім'я По батькові»
export function splitFio(full) {
  const p = String(full || "").trim().split(/\s+/).filter(Boolean);
  return { lastName: p[0] || "", firstName: p[1] || p[0] || "", middleName: p.slice(2).join(" ") };
}
