// Prom: підключення, товари й зіставлення, замовлення (маршрут у магазин, резерв, списання, скасування, повернення),
// залишки й ціни на Prom. Prom — підставний сервер у цьому ж процесі (PROM_API_URL), обмін запускаємо вручну.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";

const PORT = 5900 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-prom-"));
const TOKEN = "good-token";
let srv, mock, mockUrl;

// ---------- підставний Prom ----------
const prom = {
  auth: true,
  products: [
    { id: 501, external_id: "1001", sku: "", name: "Кава зернова 1 кг", price: 500, presence: "available", quantity_in_stock: 1, status: "on_display" },
    { id: 502, external_id: "", sku: "1002", name: "Чай зелений", price: 120, presence: "available", quantity_in_stock: 9, status: "on_display" },
    { id: 503, external_id: "", sku: "PROM-503", name: "Кава мелена (Prom)", price: 450, presence: "order", quantity_in_stock: null, status: "on_display" },
  ],
  orders: [],
  calls: [],
};
const ts = () => new Date().toISOString().slice(0, 19);
function addOrder(id, products, extra = {}) {
  prom.orders.push({ id, date_created: new Date().toISOString(), modified: ts(), status: "pending", status_name: "Нове",
    client_first_name: "Олег", client_last_name: "Шевченко", phone: "+380671112233", email: "o@example.com", client_notes: "Зателефонуйте",
    delivery_option: { id: 1, name: "Нова Пошта" }, delivery_address: "Київ, Відділення №5",
    delivery_provider_data: { provider: "nova_poshta", type: "W2W", declaration_number: null, unified_status: null },
    payment_option: { id: 2, name: "Накладений платіж" }, payment_data: null,
    price: "0", full_price: String(products.reduce((s, p) => s + p.price * p.quantity, 0)), delivery_cost: 0,
    products: products.map((p) => ({ id: p.id, external_id: p.external_id || "", sku: p.sku || "", name: p.name, quantity: p.quantity, price: String(p.price), total_price: String(p.price * p.quantity), measure_unit: "шт." })),
    ...extra });
}
const remoteSet = (id, patch) => Object.assign(prom.orders.find((o) => o.id === id), patch, { modified: ts() });
function page(list, q) {
  let out = [...list].sort((a, b) => b.id - a.id);
  if (q.get("last_id")) out = out.filter((x) => x.id <= Number(q.get("last_id")));
  return out.slice(0, Number(q.get("limit") || 100));
}
function startMock() {
  return new Promise((resolve) => {
    mock = http.createServer(async (req, res) => {
      let body = "";
      for await (const c of req) body += c;
      const url = new URL(req.url, "http://x");
      const send = (code, data) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (!prom.auth || req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: "Unauthorized" });
      const json = body ? JSON.parse(body) : null;
      prom.calls.push({ method: req.method, path: url.pathname, body: json });
      const p = url.pathname.replace(/^\/api\/v1/, "");
      if (p === "/order_status_options/list") return send(200, { order_status_options: [{ id: 1, name: "pending", title: "Нове", type: "default" }] });
      if (p === "/products/list") return send(200, { products: page(prom.products, url.searchParams) });
      if (p === "/orders/list") {
        const from = url.searchParams.get("last_modified_from") || "";
        return send(200, { orders: page(prom.orders.filter((o) => o.modified >= from), url.searchParams) });
      }
      if (p === "/orders/set_status") {
        for (const id of json.ids) remoteSet(id, { status: json.status, ...(json.status === "canceled" ? { cancellation: { title: json.cancellation_reason, initiator: "company" } } : {}) });
        return send(200, { processed_ids: json.ids });
      }
      if (p === "/delivery/save_declaration_id") {
        if (!/^\d+$/.test(json.declaration_id)) return send(400, { status: "error", message: "bad", errors: { declaration_id: "digits" } });
        const o = prom.orders.find((x) => x.id === json.order_id);
        o.delivery_provider_data.declaration_number = json.declaration_id;
        return send(200, { status: "success" });
      }
      if (p === "/products/edit") {
        for (const it of json) Object.assign(prom.products.find((x) => x.id === it.id) || {}, it);
        return send(200, { processed_ids: json.map((x) => x.id) });
      }
      send(404, { error: "not found" });
    });
    mock.listen(0, "127.0.0.1", () => { mockUrl = `http://127.0.0.1:${mock.address().port}/api/v1`; resolve(); });
  });
}

class Client {
  constructor() { this.cookie = ""; }
  async req(method, url, body) {
    const headers = { "X-Requested-With": "fetch", Cookie: this.cookie };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(BASE + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    return { status: res.status, data: await res.json() };
  }
  get(u) { return this.req("GET", u); }
  post(u, b) { return this.req("POST", u, b ?? {}); }
  del(u) { return this.req("DELETE", u); }
}

before(async () => {
  await startMock();
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "",
      PROM_API_URL: mockUrl, CHANNEL_SYNC_IN_PROCESS: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start: " + log);
});
after(async () => { if (srv && srv.exitCode === null) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; } mock?.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const owner = new Client(), staff = new Client();
let A, B, P1, P2, acc;
const qtyIn = async (store, id) => Number((await owner.get(`/api/stores/${store}/products/find?ids=${id}`)).data.items[0].qty);
const list = async (store, q = "") => (await owner.get(`/api/stores/${store}/orders?status=all${q}`)).data;
const byRemote = (d, rid) => d.orders.find((o) => o.remote_id === String(rid));
async function syncAll() {
  const r = await owner.post(`/api/stores/${A}/channels/${acc}/sync`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
const pushed = (id) => prom.calls.filter((c) => c.path.endsWith("/products/edit")).flatMap((c) => c.body).filter((x) => x.id === id).at(-1);

test("мережа з двох магазинів і товари", async () => {
  await owner.post("/api/auth/register", { first_name: "Іван", last_name: "Петренко", username: "ivan.p", email: "ivan@example.com", password: "password1", password2: "password1" });
  await staff.post("/api/auth/register", { first_name: "Олена", last_name: "Коваль", username: "olena", email: "olena@example.com", password: "password1", password2: "password1" });
  await owner.post("/api/stores", { name: "Центр", address: "Київ" });
  let r = await owner.get("/api/stores");
  A = r.data.stores[0].id;
  await owner.post("/api/stores", { name: "Поділ", address: "Київ", network_id: String(r.data.networks[0].id) });
  B = (await owner.get("/api/stores")).data.stores.find((s) => s.name === "Поділ").id;
  r = await owner.post(`/api/stores/${A}/products`, { name: "Кава зернова", sku: "1001", purchase_price: "300", sale_price: "520", quantity: "5", unit: "pcs" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  P1 = r.data.id;
  r = await owner.post(`/api/stores/${A}/products`, { name: "Чай зелений", sku: "1002", purchase_price: "60", sale_price: "110", quantity: "0", unit: "pcs" });
  P2 = r.data.id;
  r = await owner.post(`/api/stores/${B}/stock`, { kind: "income", lines: [{ id: P2, qty: "3" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await qtyIn(B, P2), 3);
});

test("підключення Prom: перевірка токена, товари, залишки й ціни на Prom", async () => {
  let r = await owner.post(`/api/stores/${A}/channels`, { kind: "prom", token: "wrong", route_mode: "stock", store_ids: [A, B], manage: true });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.token);
  r = await owner.post(`/api/stores/${A}/channels`, { kind: "prom", token: TOKEN, route_mode: "stock", store_ids: [A, B], manage: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  acc = r.data.id;
  // перше завантаження йде у фоні — чекаємо, поки закінчиться
  for (let i = 0; i < 50; i++) {
    const c = (await owner.get(`/api/stores/${A}/channels`)).data.accounts[0];
    if (c.synced && !c.syncing) break;
    await new Promise((res) => setTimeout(res, 100));
  }
  r = await owner.get(`/api/stores/${A}/channels`);
  const a = r.data.accounts[0];
  assert.equal(a.offers, 3);
  assert.equal(a.matched, 2, "1001 — за external_id, 1002 — за артикулом");
  assert.equal(a.error, "");
  // на Prom: кава — 5 (обидва магазини), чай — 3 (лише в «Поділ»); ціна — з EBox; «під замовлення» не чіпаємо
  assert.equal(pushed(501).quantity_in_stock, 5);
  assert.equal(pushed(501).presence, "available");
  assert.equal(pushed(501).price, 520);
  assert.equal(pushed(502).quantity_in_stock, 3);
  assert.equal(pushed(503), undefined);
  // співробітник без права «Замовлення» налаштувань і замовлень не бачить
  await owner.post(`/api/stores/${A}/members`, { username: "@olena" });
  assert.equal((await staff.get(`/api/stores/${A}/orders`)).status, 403);
  assert.equal((await staff.get(`/api/stores/${A}/channels`)).status, 403);
});

test("замовлення: вибір магазину, резерв, позначка «не вистачає»", async () => {
  addOrder(9001, [{ id: 501, external_id: "1001", name: "Кава зернова 1 кг", quantity: 2, price: 500 }]);
  addOrder(9002, [{ id: 502, sku: "1002", name: "Чай зелений", quantity: 2, price: 120 }]);
  addOrder(9003, [{ id: 503, sku: "PROM-503", name: "Кава мелена (Prom)", quantity: 1, price: 450 }]);
  prom.calls.length = 0;
  const s = await syncAll();
  assert.equal(s.stats.created, 3);
  const net = await list(A, "&scope=network");
  const o1 = byRemote(net, 9001), o2 = byRemote(net, 9002), o3 = byRemote(net, 9003);
  assert.equal(o1.store_id, A, "кава є в першому магазині");
  assert.equal(o2.store_id, B, "чаю немає в «Центр» — замовлення йде в «Поділ»");
  assert.equal(o3.short, true, "товар не зіставлено");
  assert.equal(o1.status, "new");
  assert.equal(o1.customer.phone, "+380671112233");
  assert.equal((await owner.get(`/api/stores/${A}/ctx`)).data.orders_new, 2);
  // резерв: на Prom кава 5 − 2 = 3, чай 3 − 2 = 1; на складі ще нічого не списано
  assert.equal(pushed(501).quantity_in_stock, 3);
  assert.equal(pushed(502).quantity_in_stock, 1);
  assert.equal(await qtyIn(A, P1), 5);
  // зіставили товар Prom 503 вручну → у замовленні з'явився товар, нестачі немає
  const offers = (await owner.get(`/api/stores/${A}/channels/${acc}/offers?filter=unmatched`)).data.offers;
  assert.equal(offers.length, 1);
  let r = await owner.post(`/api/stores/${A}/channels/${acc}/offers/${offers[0].id}`, { product_id: P1 });
  assert.equal(r.status, 200);
  const d = (await owner.get(`/api/stores/${A}/orders/${o3.id}`)).data.order;
  assert.equal(d.short, false);
  assert.equal(d.lines[0].product.id, P1);
  // повторна перевірка не дублює замовлення
  await syncAll();
  assert.equal((await list(A, "&scope=network")).orders.length, 3);
});

test("дії: прийняти, відправити з ТТН (списання), скасувати з причиною", async () => {
  const net = await list(A, "&scope=network");
  const o1 = byRemote(net, 9001), o2 = byRemote(net, 9002);
  let r = await owner.post(`/api/stores/${A}/orders/${o1.id}/accept`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(prom.orders.find((o) => o.id === 9001).status, "received");
  r = await owner.post(`/api/stores/${A}/orders/${o1.id}/ship`, { carrier: "nova_poshta", ttn: "2045 0000 0000 01" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(prom.orders.find((o) => o.id === 9001).delivery_provider_data.declaration_number, "20450000000001");
  assert.equal(await qtyIn(A, P1), 3, "кава списана при відправленні");
  const docs = (await owner.get(`/api/stores/${A}/stock?kind=writeoff`)).data.docs;
  assert.match(docs[0].comment, /Prom №9001/);
  // ТТН з літерами для Нової пошти — помилка, нічого не змінюється
  r = await owner.post(`/api/stores/${B}/orders/${o2.id}/ship`, { carrier: "nova_poshta", ttn: "AB12" });
  assert.equal(r.status, 400);
  // «Інше» без пояснення — не можна
  r = await owner.post(`/api/stores/${B}/orders/${o2.id}/cancel`, { reason: "another", text: "" });
  assert.equal(r.status, 400);
  r = await owner.post(`/api/stores/${B}/orders/${o2.id}/cancel`, { reason: "not_available" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const call = prom.calls.filter((c) => c.path.endsWith("/orders/set_status")).at(-1);
  assert.deepEqual(call.body, { ids: [9002], status: "canceled", cancellation_reason: "not_available" });
  const d = (await owner.get(`/api/stores/${B}/orders/${o2.id}`)).data.order;
  assert.equal(d.status, "canceled");
  assert.equal(d.stock_state, "none");
  assert.equal(await qtyIn(B, P2), 3, "чай не списувався");
});

test("зміни на Prom: виконано, скасування після відправлення й повернення на склад", async () => {
  // бонусна програма: 5 % від чека від 400 ₴; покупці замовлень — у клієнти з бонусами
  let b = await owner.post(`/api/stores/${A}/bonus`, { enabled: true, mode: "percent", value: "5", min_total: "400", max: "0" });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  // «Бонуси покупцям» — у налаштуваннях підключення Prom (бонусна програма мережі ввімкнена)
  let ch = (await owner.get(`/api/stores/${A}/channels`)).data;
  assert.equal(ch.bonus_on, true);
  assert.equal(ch.accounts[0].bonus, false);
  b = await owner.post(`/api/stores/${A}/channels`, { id: acc, route_mode: "stock", store_ids: [A, B], manage: true, bonus: true });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  ch = (await owner.get(`/api/stores/${A}/channels`)).data;
  assert.equal(ch.accounts[0].bonus, true);
  remoteSet(9003, { status: "delivered", status_name: "Виконано" });
  remoteSet(9001, { status: "canceled", status_name: "Скасовано" });
  prom.calls.length = 0;
  await syncAll();
  const net = await list(A, "&scope=network");
  const o1 = byRemote(net, 9001), o3 = byRemote(net, 9003);
  assert.equal(o3.status, "done");
  assert.equal(await qtyIn(A, P1), 2, "виконане на Prom замовлення списало товар");
  // покупець виконаного замовлення (450 ₴) — у базі клієнтів з бонусами 5 % = 22,50; повторний обмін не нараховує вдруге
  await syncAll();
  const cs = (await owner.get(`/api/stores/${A}/customers`)).data;
  const oleg = cs.customers.find((c) => c.phone === "0671112233");
  assert.ok(oleg, JSON.stringify(cs.customers));
  assert.equal(oleg.bonus, "22.50");
  assert.match(oleg.name, /Шевченко/);
  const d3 = (await owner.get(`/api/stores/${A}/orders/${o3.id}`)).data.order;
  assert.ok(d3.events.some((e) => e.kind === "bonus"));
  assert.equal(o1.status, "canceled");
  assert.equal(o1.stock_state, "written");
  assert.equal(o1.actions.return, true);
  let r = await owner.post(`/api/stores/${A}/orders/${o1.id}/return`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await qtyIn(A, P1), 4);
  // чай знову вільний (замовлення скасоване) → на Prom 3
  assert.equal(pushed(502).quantity_in_stock, 3);
  // журнал дій магазину
  const logs = (await owner.get(`/api/stores/${A}/logs`)).data;
  assert.ok(JSON.stringify(logs).includes("Prom №9001"));
});

test("Prom не приймає токен — помилка видна, обмін повторюється пізніше", async () => {
  prom.auth = false;
  const r = await owner.post(`/api/stores/${A}/channels/${acc}/sync`, {});
  assert.equal(r.status, 400);
  const a = (await owner.get(`/api/stores/${A}/channels`)).data.accounts[0];
  assert.match(a.error, /токен/);
  const o = await list(A);
  assert.ok(o.channels[0].error);
  prom.auth = true;
  await syncAll();
  assert.equal((await owner.get(`/api/stores/${A}/channels`)).data.accounts[0].error, "");
});

test("відключення: замовлення лишаються", async () => {
  const r = await owner.del(`/api/stores/${A}/channels/${acc}`);
  assert.equal(r.status, 200);
  assert.equal((await list(A, "&scope=network")).orders.length, 3);
});
