// ТТН Нової пошти для замовлень: куди (місто й відділення з адреси майданчика), створення, видалення, друк,
// стан посилки. ТТН створюється, коли працівник приймає замовлення й вказує параметри посилки; далі сама: «Відправлене»,
// коли посилку прийняла Нова пошта, «Виконане», коли одержувач її забрав (і на Prom теж).
import { db, nowSql, bool } from "../../db.js";
import { dec, vaultDecrypt } from "../../lib/crypto.js";
import { t } from "../../lib/i18n.js";
import { D, sql2 } from "../../lib/money.js";
import * as activity from "../../lib/activity.js";
import { kyivToday } from "../../lib/time.js";
import { NovaPoshta, NpError, npPhone, npDate, npStage, parsePoint, splitFio } from "./novaposhta.js";
import * as ord from "../channels/orders.js";
import { networkHas } from "../billing/access.js";

const CARRIER = "nova_poshta";
const TRACK_EVERY = 20 * 60 * 1000;         // одну посилку перевіряємо не частіше, ніж раз на 20 хвилин
const RECEIPT_WATCH = 60 * 86400000;        // виконане вручну до отримання: чекаємо дату від пошти до 60 днів
const COD_RE =/отриманн|наклад|налож|післяплат|при получен|cash on delivery|оплата на пошті|готівк|наличн/i;

// ---------- налаштування мережі ----------
function settingsFromRow(r) {
  if (!r) return null;
  let senders = {};
  try { senders = JSON.parse(r.senders_json || "{}") || {}; } catch { /* порожньо */ }
  return { ...r, senders, weight: Number(r.weight) || 1, length: Number(r.length) || 30, width: Number(r.width) || 20, height: Number(r.height) || 10,
    auto_ship: bool(r.auto_ship), auto_done: bool(r.auto_done) };
}
export async function npSettings(networkId, trx = db) {
  return settingsFromRow(await trx("np_settings").where({ network_id: networkId }).first());
}
export const npClient = (s) => new NovaPoshta(vaultDecrypt(s.key_enc).toString());
// Відправлення магазину заповнено повністю (контакт, телефон, місто, відділення)
export const senderOf = (s, storeId) => {
  const x = s?.senders?.[String(storeId)];
  return x && x.contact_ref && npPhone(x.phone) && x.city_ref && x.wh_ref ? x : null;
};

const fail = (key, params) => { throw new ord.OrderError(t(key, params)); };

// ---------- куди ----------
// Місто й відділення одержувача: збережене або з адреси майданчика (номер відділення / поштомату);
// ref відділення від майданчика (delivery_wh) — у пріоритеті, якщо збігається з довідником НП
async function resolvePoint(np, order) {
  if (order.np_wh_ref) return { city_ref: order.np_city_ref, city: order.np_city, wh_ref: order.np_wh_ref, wh: order.np_wh };
  const { city, number } = parsePoint(dec(order.delivery_address));
  let found = null;
  if (city) {
    const cities = await np.cities(city);
    const low = city.toLocaleLowerCase("uk");
    const ordered = [...cities.filter((c) => c.short?.toLocaleLowerCase("uk") === low), ...cities.filter((c) => c.short?.toLocaleLowerCase("uk") !== low)].slice(0, 3);
    for (const c of ordered) {
      const whs = number ? await np.warehouses(c.ref, { number }) : order.delivery_wh ? await np.warehouses(c.ref) : [];
      const w = whs.find((x) => x.ref === order.delivery_wh) || (number ? whs.find((x) => x.number === String(number)) : null);
      if (w) { found = { city_ref: c.ref, city: c.name, wh_ref: w.ref, wh: w.name }; break; }
    }
  }
  // "" — шукали й не знайшли (не шукаємо щоразу знову; людина обере сама)
  await db("orders").where({ id: order.id }).update(found
    ? { np_city_ref: found.city_ref, np_city: found.city.slice(0, 160), np_wh_ref: found.wh_ref, np_wh: found.wh.slice(0, 255) }
    : { np_wh_ref: "" });
  return found;
}
export async function setPoint(order, user, p) {
  if (order.np_ref) fail("np.err_has_ttn");
  if (!p.city_ref || !p.wh_ref) fail("np.err_point");
  await db("orders").where({ id: order.id }).update({ np_city_ref: String(p.city_ref).slice(0, 40), np_city: String(p.city || "").slice(0, 160),
    np_wh_ref: String(p.wh_ref).slice(0, 40), np_wh: String(p.wh || "").slice(0, 255), np_error: null });
  await ord.event(db, order.id, "np_point", { wh: [p.city, p.wh].filter(Boolean).join(", ") }, user);
}

// ---------- умови накладної ----------
const isPrepaid = (o) => ["paid", "paid_out"].includes(o.payment_status);
// Як покупець платить — із замовлення: оплатив на майданчику (карткою онлайн) — без накладеного платежу;
// оплата при отриманні (готівкою чи карткою на пошті) або спосіб не вказано — накладений платіж на суму замовлення
function paymentOf(order) {
  if (isPrepaid(order)) return "paid";
  const name = String(order.payment_name || "").trim();
  return !name || COD_RE.test(name) ? "cod" : "online";
}
// Хто платить за доставку — із замовлення: вартість доставки вже є в замовленні (покупець заплатив її вам) — платите ви
// (відправник); інакше — покупець на пошті
const deliveryPaid = (order) => D(order.delivery_cost || 0).gt(0);
function ttnDefaults(s, order, lines) {
  const total = D(order.total).toNumber();
  const pay = paymentOf(order);
  const cod = pay === "cod" ? total : 0;
  const names = lines.map((l) => l.name).join(", ");
  return {
    payer: deliveryPaid(order) ? "Sender" : "Recipient", cod, cost: Math.max(1, Math.round(total)),
    weight: s.weight, length: s.length, width: s.width, height: s.height, seats: 1,          // вага й розміри — як у минулій посилці
    description: (names || t("np.desc_default")).slice(0, 100),
    // звідки взялось — підказки у формі накладної
    why: { pay, delivery_paid: deliveryPaid(order), delivery_cost: D(order.delivery_cost || 0).toFixed(2), payment_name: order.payment_name || "" },
  };
}
const num = (v, min, max) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

// ---------- створення / видалення ----------
export async function createTtn(order, user, input = {}) {
  const s = await npSettings(order.network_id);
  if (!s) fail("np.err_not_connected");
  if (order.np_ref || (order.ttn && order.delivery_provider === CARRIER)) fail("np.err_has_ttn");
  if (!["new", "accepted"].includes(order.status)) fail("ord.err_state");
  if (!order.store_id) fail("np.err_no_store");
  const sender = senderOf(s, order.store_id);
  if (!sender) fail("np.err_sender");
  const np = npClient(s);
  const point = input.wh_ref ? { city_ref: input.city_ref, city: input.city, wh_ref: input.wh_ref, wh: input.wh } : await resolvePoint(np, order);
  if (!point?.wh_ref || !point.city_ref) fail("np.err_point");
  const phone = npPhone(dec(order.customer_phone));
  if (!phone) fail("np.err_phone");
  const fio = splitFio(dec(order.customer_name));
  if (!fio.lastName) fail("np.err_name");
  const lines = await db("order_lines").where({ order_id: order.id });
  const d = { ...ttnDefaults(s, order, lines), ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== "")) };
  const weight = num(d.weight, 0.1, 1000), cost = num(d.cost, 1, 1000000), cod = num(d.cod ?? 0, 0, 1000000), seats = Math.round(num(d.seats ?? 1, 1, 50) || 0);
  const dims = ["length", "width", "height"].map((k) => num(d[k], 1, 300));
  if (weight === null || cost === null || cod === null || !seats || dims.includes(null)) fail("np.err_params");
  const payer = d.payer === "Sender" ? "Sender" : "Recipient";
  const description = String(d.description || "").trim().slice(0, 100) || t("np.desc_default");

  // одержувач у Новій пошті — до прийняття: не вийшло (скажімо, ім'я латиницею) — замовлення лишається новим
  const [recipient, contact] = await np.recipient({ ...fio, phone });
  // замовлення ще нове — приймаємо (на майданчику теж): параметри посилки вказано, його вже збирають
  if (order.status === "new") { await ord.accept(order, user); order = await db("orders").where({ id: order.id }).first(); }
  const seat = { volumetricVolume: (dims[0] * dims[1] * dims[2] / 4000).toFixed(2), volumetricLength: String(dims[0]), volumetricWidth: String(dims[1]),
    volumetricHeight: String(dims[2]), weight: String(+(weight / seats).toFixed(3)) };
  const props = {
    PayerType: payer, PaymentMethod: payer === "Sender" ? "NonCash" : "Cash", DateTime: npDate(), CargoType: "Parcel", ServiceType: "WarehouseWarehouse",
    SeatsAmount: String(seats), Weight: String(weight), Description: description, Cost: String(Math.round(cost)),
    CitySender: sender.city_ref, Sender: s.sender_ref, SenderAddress: sender.wh_ref, ContactSender: sender.contact_ref, SendersPhone: npPhone(sender.phone),
    CityRecipient: point.city_ref, Recipient: recipient, RecipientAddress: point.wh_ref, ContactRecipient: contact, RecipientsPhone: phone, RecipientType: "PrivatePerson",
    OptionsSeat: Array.from({ length: seats }, () => seat),
    AdditionalInformation: ord.orderLabel(order),
  };
  // накладений платіж — грошовим переказом (працює в усіх, договір з Новою поштою не потрібен)
  if (cod > 0) props.BackwardDeliveryData = [{ PayerType: "Recipient", CargoType: "Money", RedeliveryString: String(Math.round(cod)) }];
  let ttn;
  try { ttn = await np.createTtn(props); }
  catch (e) {
    // замовлення вже прийнято — причину видно в ньому, ТТН можна створити ще раз кнопкою
    const msg = String(e?.message || e).slice(0, 500);
    await db("orders").where({ id: order.id }).update({ np_error: msg });
    await ord.event(db, order.id, "ttn_failed", { error: msg.slice(0, 200) }, user);
    throw e;
  }
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: order.id }).update({ ttn: ttn.number, delivery_provider: CARRIER, np_ref: ttn.ref, np_cost: sql2(ttn.cost), np_eta: ttn.eta.slice(0, 20),
      np_cod: cod > 0 ? sql2(cod) : null, np_status_code: 1, np_status: t("np.st_created"), np_error: null, np_checked_at: nowSql(),
      np_city_ref: point.city_ref, np_city: String(point.city || "").slice(0, 160), np_wh_ref: point.wh_ref, np_wh: String(point.wh || "").slice(0, 255), updated_at: nowSql() });
    await ord.event(trx, order.id, "ttn_created", { ttn: ttn.number }, user);
    await activity.log(trx, order.store_id, user, "order.ttn", { order: ord.orderLabel(order), ttn: ttn.number });
    // вага й розміри запам'ятовуємо — у наступному замовленні форма відкриється з ними
    await trx("np_settings").where({ id: s.id }).update({ weight: String(weight), length: Math.round(dims[0]), width: Math.round(dims[1]), height: Math.round(dims[2]) });
  });
  // номер — у замовлення на майданчику (не вийшло — ТТН усе одно є; покажемо в історії)
  const r = await ord.remote(order);
  if (r) {
    try {
      const rs = await r.ad.ttn(r.api, order, ttn.number, CARRIER);
      if (rs) await db("orders").where({ id: order.id }).update({ remote_status: rs });
    }
    catch (e) { await ord.event(db, order.id, "ttn_push_failed", { error: e.message.slice(0, 200) }); }
  }
  return ttn;
}

export async function deleteTtn(order, user) {
  if (!order.np_ref) fail("np.err_no_ttn");
  if (order.np_status_code && Number(order.np_status_code) !== 1) fail("np.err_ttn_moving");
  const s = await npSettings(order.network_id);
  if (!s) fail("np.err_not_connected");
  await npClient(s).deleteTtn(order.np_ref);
  await db.transaction(async (trx) => {
    await trx("orders").where({ id: order.id }).update({ ttn: "", np_ref: null, np_cost: null, np_eta: null, np_cod: null, np_status_code: null, np_status: null, updated_at: nowSql() });
    await ord.event(trx, order.id, "ttn_deleted", { ttn: order.ttn }, user);
  });
}

export async function pdf(order, form) {
  if (!order.np_ref) fail("np.err_no_ttn");
  const s = await npSettings(order.network_id);
  if (!s) fail("np.err_not_connected");
  return npClient(s).pdf(order.np_ref, form === "a4" ? "a4" : "label");
}

// ---------- стан посилок ----------
// Стан посилок → замовлення. ids — лише ці замовлення (кнопка «Оновити стан»), інакше всі, що час перевірити.
export async function track({ networkId = null, ids = null, force = false } = {}) {
  // виконане вручну до того, як покупець забрав посилку, теж стежимо: від дня отримання рахується термін повернення
  const recent = nowSql(new Date(Date.now() - RECEIPT_WATCH));
  let q = db("orders").where({ delivery_provider: CARRIER }).whereNot("ttn", "")
    .where((w) => w.whereIn("status", ["new", "accepted", "shipped"]).orWhere((d) => d.where({ status: "done" }).whereNull("received_on").where("created_at", ">", recent)));
  if (ids) q = q.whereIn("id", ids);
  if (networkId) q = q.where({ network_id: networkId });
  if (!force) q = q.where((w) => w.whereNull("np_checked_at").orWhere("np_checked_at", "<", nowSql(new Date(Date.now() - TRACK_EVERY))));
  const rows = await q.limit(1000);
  const byNet = new Map();
  for (const o of rows) byNet.set(o.network_id, [...(byNet.get(o.network_id) || []), o]);
  let changed = 0;
  for (const [net, orders] of byNet) {
    const s = await npSettings(net);
    // продажі онлайн не входять у тариф власника — посилки не відстежуємо
    if (!s || !(await networkHas(net, "online"))) continue;
    const np = npClient(s);
    for (let i = 0; i < orders.length; i += 100) {
      const part = orders.slice(i, i + 100);
      let data;
      try { data = await np.track(part.map((o) => o.ttn)); }
      catch (e) { await db("np_settings").where({ id: s.id }).update({ last_error: String(e.message).slice(0, 500) }); continue; }
      for (const o of part) {
        const d = data.find((x) => String(x.Number) === String(o.ttn));
        if (!d) continue;
        if (await applyStatus(s, o, d)) changed++;
      }
    }
  }
  return changed;
}

// День отримання від Нової пошти: «21.12.2026 11:53:47» або «2026-12-21 11:53:47»; немає — сьогодні (стан перевіряємо що 20 хвилин)
export function receivedDay(raw) {
  const s = String(raw || "");
  const de = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(s), iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const day = de ? `${de[3]}-${de[2]}-${de[1]}` : iso ? iso[0] : "";
  return day && day <= kyivToday() ? day : kyivToday();
}

async function applyStatus(s, o, d) {
  const code = Number(d.StatusCode) || 0;
  const was = o.np_status_code === null ? null : Number(o.np_status_code);
  await db("orders").where({ id: o.id }).update({ np_status_code: code, np_status: String(d.Status || "").slice(0, 255),
    np_eta: String(d.ScheduledDeliveryDate || o.np_eta || "").slice(0, 20), np_checked_at: nowSql(),
    ...(npStage(code) === "received" && !o.received_on ? { received_on: receivedDay(d.RecipientDateTime) } : {}) });
  if (code === was) return false;
  const stage = npStage(code), before = was === null ? null : npStage(was);
  if (stage !== before && stage !== "created") await ord.event(db, o.id, "np_" + stage, { status: String(d.Status || "") });
  const cur = await db("orders").where({ id: o.id }).first();
  try {
    if (["moving", "arrived"].includes(stage) && s.auto_ship && ["new", "accepted"].includes(cur.status) && cur.store_id) {
      await ord.ship(cur, ord.SYSTEM, { ttn: cur.ttn, carrier: CARRIER, push: false });
    } else if (stage === "received" && s.auto_done && ord.actionsOf(cur).complete) {
      await ord.complete(cur, ord.SYSTEM);
    } else if (stage === "deleted" && cur.np_ref) {
      await db("orders").where({ id: o.id }).update({ ttn: "", np_ref: null, np_cost: null, np_eta: null, np_cod: null });
    }
  } catch (e) {
    await ord.event(db, o.id, "np_follow_failed", { error: String(e.message).slice(0, 200) });
  }
  return true;
}

// Окремо від обміну з майданчиками: стан посилок раз на 5 хвилин (кожна — не частіше, ніж раз на 20 хвилин)
export function startNpSync() {
  if (process.env.NP_SYNC_IN_PROCESS === "0") return;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await track(); } catch (e) { console.error(new Date().toISOString(), "стан посилок НП:", e); }
    finally { busy = false; }
  }, Number(process.env.NP_SYNC_MS || 5 * 60000)).unref();
}

// Для вікна замовлення: що з Новою поштою
export async function npJson(order, isOwner) {
  const s = await npSettings(order.network_id);
  if (!s) return { enabled: false };
  const lines = await db("order_lines").where({ order_id: order.id });
  let point = order.np_wh_ref ? { city_ref: order.np_city_ref, city: order.np_city, wh_ref: order.np_wh_ref, wh: order.np_wh } : null;
  // ще не шукали (null) — шукаємо зараз за адресою з майданчика
  if (!point && order.np_wh_ref === null && order.delivery_provider === CARRIER && !order.ttn && ["new", "accepted"].includes(order.status)) {
    try { point = await resolvePoint(npClient(s), order); } catch { point = null; }
  }
  return {
    enabled: true, sender_ready: !!senderOf(s, order.store_id), is_owner: !!isOwner,
    point, defaults: ttnDefaults(s, order, lines),
    ttn: order.np_ref ? { number: order.ttn, cost: order.np_cost === null ? null : D(order.np_cost).toFixed(2), cod: order.np_cod === null ? null : D(order.np_cod).toFixed(2),
      eta: order.np_eta || "", status: order.np_status || "", code: order.np_status_code, stage: npStage(order.np_status_code),
      can_delete: !order.np_status_code || Number(order.np_status_code) === 1 } : null,
    tracked: order.ttn && order.delivery_provider === CARRIER ? { status: order.np_status || "", stage: order.np_status_code === null ? null : npStage(order.np_status_code), eta: order.np_eta || "" } : null,
    error: order.np_error || "",
    can_create: !order.ttn && ["new", "accepted"].includes(order.status) && !!order.store_id,
  };
}
export { NpError };
