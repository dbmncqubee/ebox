// Майданчики: однаковий набір дій для кожного (Prom, Rozetka) — EBox працює із замовленнями й товарами однаково,
// а як це передати майданчику, знає його адаптер.
//   client(secret)         — клієнт API (secret — розшифрований вміст token_enc)
//   secretOf(body, old)    — дані входу з форми підключення: [secret | null, помилки полів]
//   mapOrder / mapOffer    — замовлення / товар майданчика → наші поля
//   item(remoteId, want)   — рядок оновлення залишку / ціни ({qty?, price?, presence?})
//   accept / cancel / ttn / shipped / done — дії із замовленням (повертають новий код стану на майданчику або undefined)
import { Prom, fromProm, offerFromProm, promStatus, PROM_CARRIERS, PROM_CANCEL } from "./prom.js";
import { Rozetka, fromRozetka, offerFromRozetka, ROZETKA_CANCEL } from "./rozetka.js";

const prom = {
  kind: "prom", name: "Prom",
  canExport: true,                   // товари EBox можна вигрузити на Prom (export.js)
  client: (secret) => new Prom(secret),
  secretOf(b, old) {
    const token = String(b.token || "").trim();
    if (!token) return old ? [null, {}] : [null, { token: "err.required" }];
    return [token, {}];
  },
  authField: "token",
  mapOrder: (raw) => (raw.status === "draft" ? null : fromProm(raw)),
  mapOffer: offerFromProm,
  // Prom: кількість і наявність («під замовлення» не чіпаємо), ціна — гривні з копійками
  item(remoteId, want, offer) {
    const it = { id: Number(remoteId) };
    if (want.qty !== undefined) {
      it.quantity_in_stock = want.qty;
      if (["available", "not_available", ""].includes(offer.presence)) it.presence = want.qty > 0 ? "available" : "not_available";
    }
    if (want.price !== undefined) it.price = Number(want.price.toFixed(2));
    return it;
  },
  itemKey: (it) => String(it.id),
  carriers: PROM_CARRIERS,
  reasons: PROM_CANCEL,
  showRemoteName: (o) => !promStatus(o.remote_status),
  async accept(api, o) { await api.setStatus([o.remote_id], "received"); return "received"; },
  async cancel(api, o, reason, text) {
    await api.setStatus([o.remote_id], "canceled", { cancellation_reason: reason, ...(text ? { cancellation_text: String(text).slice(0, 500) } : {}) });
    return "canceled";
  },
  async ttn(api, o, ttn, carrier) { if (PROM_CARRIERS.includes(carrier)) await api.saveTtn(o.remote_id, ttn, carrier); },
  async shipped(api, o, ttn, carrier) { if (ttn && PROM_CARRIERS.includes(carrier)) await api.saveTtn(o.remote_id, ttn, carrier); },
  async done(api, o) { await api.setStatus([o.remote_id], "delivered"); return "delivered"; },
};

const rozetka = {
  kind: "rozetka", name: "Rozetka",
  client(secret) {
    let c = {};
    try { c = JSON.parse(secret); } catch { /* порожньо */ }
    return new Rozetka(c);
  },
  secretOf(b, old) {
    const username = String(b.username || "").trim(), password = String(b.password || "");
    if (!username && !password && old) return [null, {}];
    const errors = {};
    if (!username) errors.username = "err.required";
    if (!password) errors.password = "err.required";
    return Object.keys(errors).length ? [null, errors] : [JSON.stringify({ username, password }), {}];
  },
  authField: "password",
  mapOrder: fromRozetka,
  mapOffer: offerFromRozetka,
  // Rozetka: ціна — цілі гривні, кількість — ціле
  item(remoteId, want) {
    const it = { item_rz_id: Number(remoteId) };
    if (want.qty !== undefined) it.stock_quantity = want.qty;
    if (want.price !== undefined) it.price = Math.round(want.price.toNumber());
    return it;
  },
  itemKey: (it) => String(it.item_rz_id),
  carriers: PROM_CARRIERS,
  reasons: Object.keys(ROZETKA_CANCEL),
  // у Rozetka багато проміжних станів доставки — показуємо їх, крім очевидних (нове, прийнято, виконано)
  showRemoteName: (o) => !["1", "2", "6", ""].includes(String(o.remote_status)),
  async accept(api, o) { await api.setStatus(o.remote_id, 2); return "2"; },
  async cancel(api, o, reason, text) {
    const code = ROZETKA_CANCEL[reason];
    await api.setStatus(o.remote_id, code, text ? { seller_comment: String(text).slice(0, 500) } : {});
    return String(code);
  },
  // ТТН додано до прийнятого замовлення — Rozetka сама переводить його в «Заплановано передачу перевізникові» (61)
  async ttn(api, o, ttn) { await api.setStatus(o.remote_id, 61, { ttn: String(ttn) }); return "61"; },
  // «Передано в службу доставки» — лише з ТТН (вимога Rozetka); без ТТН — лише в EBox
  async shipped(api, o, ttn) { if (ttn) { await api.setStatus(o.remote_id, 3, { ttn: String(ttn) }); return "3"; } return undefined; },
  // «Виконано» Rozetka ставить сама за даними перевізника
  async done() { return undefined; },
};

// Власний сайт магазину: замовлення приходять через API (/api/v1/orders), підключення немає — дії лише в EBox.
// Не майданчик, тому не в KINDS (його не підключають у «Продажах онлайн»).
const site = {
  kind: "site", name: "Сайт",
  reasons: PROM_CANCEL,
  showRemoteName: () => false,
};

const ADAPTERS = { prom, rozetka };
export const KINDS = Object.keys(ADAPTERS);
export const adapter = (kind) => ADAPTERS[kind] || (kind === "site" ? site : prom);
export const sourceName = (kind) => ADAPTERS[kind]?.name || (kind === "site" ? site.name : kind);
