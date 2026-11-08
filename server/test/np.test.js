// Нова пошта: підключення ключа, звідки відправляє магазин, ТТН — під час прийняття замовлення (з параметрами посилки), друк,
// стан посилки → «Відправлене» / «Виконане» (і на Prom), видалення ТТН, помилка створення ТТН.
// Prom і Нова пошта — вигадані сервери з tools/ (у цьому ж процесі).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { startPromMock, demoProducts, makeOrder, DEMO_TOKEN } from "../../tools/prom-mock.mjs";
import { startNpMock, DEMO_NP_KEY } from "../../tools/np-mock.mjs";

const PORT = 6200 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-np-"));
let srv, prom, np;
const P = demoProducts();

class Client {
  constructor() { this.cookie = ""; }
  async req(method, url, body) {
    const headers = { "X-Requested-With": "fetch", Cookie: this.cookie };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(BASE + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    const type = res.headers.get("content-type") || "";
    return { status: res.status, type, data: type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  get(u) { return this.req("GET", u); }
  post(u, b) { return this.req("POST", u, b ?? {}); }
  del(u) { return this.req("DELETE", u); }
}

before(async () => {
  prom = await startPromMock({ products: P, orders: [] });
  np = await startNpMock();
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "",
      PROM_API_URL: prom.url, NP_API_URL: np.api, NP_PRINT_URL: np.print, CHANNEL_SYNC_IN_PROCESS: "0", NP_SYNC_IN_PROCESS: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start: " + log);
});
after(async () => { if (srv && srv.exitCode === null) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; } prom?.close(); np?.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const owner = new Client();
let A, base, kyivWh12;
const order = async (rid) => {
  const list = (await owner.get(`${base}/orders?status=all`)).data.orders;
  const o = list.find((x) => x.remote_id === String(rid));
  return o && (await owner.get(`${base}/orders/${o.id}`)).data;
};
const sync = async () => {
  const acc = (await owner.get(`${base}/channels`)).data.accounts[0].id;
  const r = await owner.post(`${base}/channels/${acc}/sync`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
};
const lastNpSave = () => np.state.calls.filter((c) => c.calledMethod === "save" && c.modelName === "InternetDocument").at(-1)?.methodProperties;
const qty = async (id) => Number((await owner.get(`${base}/products/find?ids=${id}`)).data.items[0].qty);
let tea;

test("магазин, товари, Prom", async () => {
  await owner.post("/api/auth/register", { first_name: "Олена", last_name: "Ковальчук", username: "olena_k", email: "olena@example.com", password: "password1", password2: "password1" });
  await owner.post("/api/stores", { name: "Чайна лавка", address: "Лозова" });
  A = (await owner.get("/api/stores")).data.stores[0].id;
  base = `/api/stores/${A}`;
  for (const [name, sku, q] of [["Чай чорний «Цейлон» 100 г", "4820000301011", "20"], ["Печиво вівсяне 300 г", "4820000301028", "20"], ["Мед гречаний 0,5 кг", "4820000301035", "5"]]) {
    const r = await owner.post(`${base}/products`, { name, sku, sale_price: "89", purchase_price: "50", quantity: q, unit: "pcs" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    if (!tea) tea = r.data.id;
  }
  const r = await owner.post(`${base}/channels`, { kind: "prom", token: DEMO_TOKEN, route_mode: "fixed", store_id: A, manage: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (let i = 0; i < 50; i++) {
    const c = (await owner.get(`${base}/channels`)).data.accounts[0];
    if (c.synced && !c.syncing) break;
    await new Promise((res) => setTimeout(res, 100));
  }
});

test("підключення Нової пошти: ключ і звідки відправляє магазин", async () => {
  let r = await owner.post(`${base}/np/key`, { key: "abc" });
  assert.equal(r.status, 400);
  r = await owner.post(`${base}/np/key`, { key: "f".repeat(32) });
  assert.equal(r.status, 400);
  assert.match(r.data.errors.key[0], /ключ/);
  r = await owner.post(`${base}/np/key`, { key: DEMO_NP_KEY });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get(`${base}/np`);
  assert.equal(r.data.connected, true);
  assert.match(r.data.sender_name, /Ковальчук/);
  assert.equal(r.data.stores[0].ready, false);
  const contact = (await owner.get(`${base}/np/contacts`)).data.contacts[0];
  assert.equal(contact.phone, "380671112233");
  const city = (await owner.get(`${base}/np/cities?q=Лоз`)).data.cities[0];
  assert.equal(city.short, "Лозова");
  const wh = (await owner.get(`${base}/np/warehouses?city=${city.ref}&q=1`)).data.warehouses[0];
  assert.equal(wh.number, "1");
  const kyiv = (await owner.get(`${base}/np/cities?q=Київ`)).data.cities[0];
  kyivWh12 = (await owner.get(`${base}/np/warehouses?city=${kyiv.ref}&q=12`)).data.warehouses[0].ref;
  r = await owner.post(`${base}/np`, { senders: { [A]: { contact_ref: contact.ref, contact: contact.name, phone: "067 111 22 33", city_ref: city.ref, city: city.name, wh_ref: wh.ref, wh: wh.name } },
    auto_ship: true, auto_done: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await owner.get(`${base}/np`)).data.stores[0].ready, true);
});

test("прийняття з параметрами посилки: замовлення прийнято й ТТН одразу — відділення з адреси Prom, накладений платіж, номер на Prom", async () => {
  prom.addOrder(makeOrder(80001, [{ ...P[0], qty: 2 }, { ...P[1], qty: 1 }], { customer: 0 }));        // Київ, №12, оплата при отриманні
  await sync();
  let d = await order(80001);
  assert.equal(d.order.status, "new", "саме замовлення не приймається");
  assert.equal(d.np.enabled, true);
  assert.equal(d.np.point.wh_ref, kyivWh12, "відділення знайдено за адресою з Prom");
  assert.equal(d.np.defaults.cod, 2 * P[0].price + P[1].price, "накладений платіж — сума замовлення");
  assert.match(d.np.defaults.description, /Чай/, "опис — назви товарів");
  assert.equal(d.order.delivery.ttn, "", "до прийняття ТТН немає");
  assert.equal(prom.state.orders.find((o) => o.id === 80001).status, "pending");
  let r = await owner.post(`${base}/orders/${d.order.id}/np/ttn`, { ...d.np.defaults, why: undefined, weight: "1,5", length: "30", width: "20", height: "10" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  d = await order(80001);
  assert.equal(d.order.status, "accepted");
  assert.equal(prom.state.orders.find((o) => o.id === 80001).status, "received", "прийнято й на Prom");
  assert.ok(d.np.ttn, JSON.stringify(d.np));
  assert.match(d.np.ttn.number, /^2045\d{10}$/);
  const p = lastNpSave();
  assert.equal(p.RecipientAddress, kyivWh12);
  assert.equal(p.RecipientsPhone, "380671234501");
  assert.equal(p.SendersPhone, "380671112233");
  assert.equal(p.Weight, "1.5");
  assert.deepEqual(p.BackwardDeliveryData, [{ PayerType: "Recipient", CargoType: "Money", RedeliveryString: String(2 * P[0].price + P[1].price) }]);
  assert.equal(p.OptionsSeat[0].volumetricVolume, "1.50");
  assert.equal(prom.state.orders.find((o) => o.id === 80001).delivery_provider_data.declaration_number, d.np.ttn.number);
  assert.ok(d.order.events.some((e) => e.kind === "accepted"));
  assert.ok(d.order.events.some((e) => e.kind === "ttn_created"));
  // вага й розміри — запам'ятовуються для наступної посилки
  r = await owner.get(`${base}/np`);
  assert.equal(r.data.cfg.weight, undefined, "параметрів посилки в налаштуваннях немає");
  // друк наліпки
  const pdf = await owner.get(`${base}/orders/${d.order.id}/np/ttn.pdf?form=label`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.type, /pdf/);
  assert.equal(pdf.data.subarray(0, 4).toString(), "%PDF");
});

test("стан посилки: пошта прийняла → «Відправлене» (списання), отримали → «Виконане» і на Prom", async () => {
  let d = await order(80001);
  assert.equal(await qty(tea), 20);
  np.setStatus(d.np.ttn.number, 4);
  await owner.post(`${base}/orders/${d.order.id}/np/track`);
  d = await order(80001);
  assert.equal(d.order.status, "shipped");
  assert.equal(d.np.ttn.stage, "moving");
  assert.equal(d.np.ttn.can_delete, false);
  assert.equal(await qty(tea), 18, "товар списано, коли пошта прийняла посилку");
  const del = await owner.post(`${base}/orders/${d.order.id}/np/ttn-delete`);
  assert.equal(del.status, 400, "передану посилку не видалити");
  assert.equal(d.order.delivery.received_on, null, "посилка в дорозі: термін повернення ще не почався");
  np.setStatus(d.np.ttn.number, 7);
  await owner.post(`${base}/orders/${d.order.id}/np/track`);
  assert.equal((await order(80001)).order.delivery.received_on, null, "лежить у відділенні — ще не отримано");
  np.setStatus(d.np.ttn.number, 9, "28.10.2026 11:53:47");
  await owner.post(`${base}/orders/${d.order.id}/np/track`);
  d = await order(80001);
  assert.equal(d.order.status, "done");
  assert.equal(d.order.delivery.received_on, "2026-10-28", "день отримання — від пошти, а не коли ми дізнались");
  assert.equal(d.order.delivery.return_until, "2026-11-11", "14 днів від отримання");
  assert.equal(prom.state.orders.find((o) => o.id === 80001).status, "delivered");
  const list = (await owner.get(`${base}/orders?status=done`)).data.orders;
  assert.equal(list[0].delivery.np_stage, "received");
});

test("ТТН вручну: інший платник, без післяплати (оплачено), поштомат; видалення й нова", async () => {
  prom.addOrder(makeOrder(80002, [{ ...P[2], qty: 1 }], { customer: 1, payment: "card" }));       // Львів, поштомат 3105, оплачено
  await sync();
  let d = await order(80002);
  assert.equal(d.np.defaults.weight, 1.5, "вага — як у минулій посилці");
  await owner.post(`${base}/orders/${d.order.id}/accept`);
  d = await order(80002);
  assert.equal(d.order.status, "accepted");
  assert.equal(d.np.ttn, null, "просте «Прийняти» ТТН не створює");
  assert.equal(d.np.defaults.cod, 0, "оплачене на Prom — без накладеного платежу");
  assert.match(d.np.point.wh, /Поштомат/);
  let r = await owner.post(`${base}/orders/${d.order.id}/np/ttn`, { ...d.np.defaults, payer: "Sender", weight: "abc" });
  assert.equal(r.status, 400, "вага — не число");
  r = await owner.post(`${base}/orders/${d.order.id}/np/ttn`, { ...d.np.defaults, payer: "Sender", weight: "0,5", description: "Чай і мед" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = lastNpSave();
  assert.equal(p.Weight, "0.5");
  assert.equal(p.PayerType, "Sender");
  assert.equal(p.PaymentMethod, "NonCash");
  assert.equal(p.BackwardDeliveryData, undefined);
  assert.equal(p.Description, "Чай і мед");
  d = await order(80002);
  const first = d.np.ttn.number;
  r = await owner.post(`${base}/orders/${d.order.id}/np/ttn-delete`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  d = await order(80002);
  assert.equal(d.order.delivery.ttn, "");
  assert.equal(d.np.can_create, true);
  r = await owner.post(`${base}/orders/${d.order.id}/np/ttn`, d.np.defaults);
  assert.equal(r.status, 200);
  assert.notEqual((await order(80002)).np.ttn.number, first);
});

test("замовлення приймає лише працівник: навіть коли товар є, саме не приймається й ТТН немає", async () => {
  const acc = (await owner.get(`${base}/channels`)).data.accounts[0];
  const r = await owner.post(`${base}/channels`, { id: acc.id, kind: "prom", route_mode: "fixed", store_id: A, manage: true, auto_accept: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await owner.get(`${base}/channels`)).data.accounts[0].auto_accept, undefined, "налаштування автоматичного підтвердження немає");
  prom.addOrder(makeOrder(80009, [{ ...P[2], qty: 1 }], { customer: 0 }));
  await sync();
  const d = await order(80009);
  assert.equal(d.order.status, "new");
  assert.equal(d.np.ttn, null);
  assert.equal(prom.state.orders.find((o) => o.id === 80009).status, "pending");
});

test("ТТН не вийшла — замовлення лишається новим, причина видна; відділення можна обрати", async () => {
  const o = makeOrder(80003, [{ ...P[1], qty: 1 }], { customer: 2 });
  Object.assign(o, { client_first_name: "John", client_last_name: "Smith" });
  prom.addOrder(o);
  await sync();
  let d = await order(80003);
  assert.equal(d.order.status, "new");
  let r = await owner.post(`${base}/orders/${d.order.id}/np/ttn`, d.np.defaults);
  assert.equal(r.status, 400);
  assert.match(r.data.error, /українськими/);
  d = await order(80003);
  assert.equal(d.order.status, "new", "одержувача не створено — не приймаємо");
  assert.equal(prom.state.orders.find((o) => o.id === 80003).status, "pending");
  assert.equal(d.np.ttn, null);
  r = await owner.post(`${base}/orders/${d.order.id}/np/point`, { city_ref: d.np.point.city_ref, city: d.np.point.city, wh_ref: kyivWh12, wh: "Київ №12" });
  assert.equal(r.status, 200);
  d = await order(80003);
  assert.equal(d.np.error, "");
  assert.equal(d.np.point.wh_ref, kyivWh12);
});

test("оплата й доставка — із замовлення: накладений платіж, хто платить за доставку, онлайн-оплата; відключення", async () => {
  // оплата при отриманні, доставку покупець уже заплатив у замовленні (50 ₴) → накладений платіж на суму замовлення, платить відправник
  const o = makeOrder(80004, [{ ...P[0], qty: 1 }], { customer: 3 });           // Дніпро №41, оплата при отриманні
  Object.assign(o, { delivery_cost: 50, full_price: "139" });
  prom.addOrder(o);
  await sync();
  let d = await order(80004);
  assert.equal(d.np.ttn, null);
  assert.equal((await owner.post(`${base}/orders/${d.order.id}/np/ttn`, d.np.defaults)).status, 200);
  d = await order(80004);
  assert.ok(d.np.ttn, JSON.stringify(d.np));
  const p = lastNpSave();
  assert.equal(p.PayerType, "Sender");
  assert.equal(p.BackwardDeliveryData[0].RedeliveryString, "139");
  assert.equal(p.AfterpaymentOnGoodsCost, undefined);
  // оплата онлайн (Пром-оплата), ще не оплачено → у формі без накладеного, платить покупець; підказка — перевірити оплату
  const on = makeOrder(80005, [{ ...P[0], qty: 1 }], { customer: 0, payment: "card" });
  on.payment_data = { type: "evopay", status: "unpaid" };
  prom.addOrder(on);
  await sync();
  d = await order(80005);
  assert.equal(d.order.status, "new");
  assert.equal(d.np.ttn, null);
  assert.equal(d.np.defaults.cod, 0);
  assert.equal(d.np.defaults.payer, "Recipient");
  assert.equal(d.np.defaults.why.pay, "online");
  assert.equal((await owner.post(`${base}/orders/${d.order.id}/np/ttn`, d.np.defaults)).status, 200);
  assert.ok((await order(80005)).np.ttn);
  assert.equal(lastNpSave().BackwardDeliveryData, undefined);

  const r = await owner.del(`${base}/np`);
  assert.equal(r.status, 200);
  assert.equal((await order(80004)).np.enabled, false);
  assert.equal((await owner.post(`${base}/orders/${d.order.id}/np/ttn`, {})).status, 400);
});
