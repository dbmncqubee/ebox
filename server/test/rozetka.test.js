// Rozetka: вхід логіном і паролем (і повторний вхід, коли токен протух), товари й зіставлення, залишки й ціни,
// замовлення (статуси Rozetka → наші), дії (прийняти, скасувати з причиною, відправити з ТТН), ТТН Нової пошти → Rozetka.
// Rozetka і Нова пошта — вигадані сервери з tools/.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { startRozetkaMock, demoGoods, makeRzOrder, DEMO_RZ } from "../../tools/rozetka-mock.mjs";
import { startNpMock, DEMO_NP_KEY } from "../../tools/np-mock.mjs";

const PORT = 6600 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-rz-"));
let srv, rz, np;
const G = demoGoods();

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
}

before(async () => {
  rz = await startRozetkaMock({ goods: G });
  np = await startNpMock();
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "",
      ROZETKA_API_URL: rz.url, NP_API_URL: np.api, NP_PRINT_URL: np.print, CHANNEL_SYNC_IN_PROCESS: "0", NP_SYNC_IN_PROCESS: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start: " + log);
});
after(async () => { if (srv && srv.exitCode === null) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; } rz?.close(); np?.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const owner = new Client();
let A, base, acc, tea;
const sync = async () => { const r = await owner.post(`${base}/channels/${acc}/sync`); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const order = async (rid) => {
  const o = (await owner.get(`${base}/orders?status=all`)).data.orders.find((x) => x.remote_id === String(rid));
  return o && (await owner.get(`${base}/orders/${o.id}`)).data;
};
const puts = (id) => rz.state.calls.filter((c) => c.method === "PUT" && c.path === `/orders/${id}`).map((c) => c.body);
const qty = async (id) => Number((await owner.get(`${base}/products/find?ids=${id}`)).data.items[0].qty);

test("магазин і товари", async () => {
  await owner.post("/api/auth/register", { first_name: "Олена", last_name: "Ковальчук", username: "olena_rz", email: "olena@example.com", password: "password1", password2: "password1" });
  await owner.post("/api/stores", { name: "Чайна лавка", address: "Лозова" });
  A = (await owner.get("/api/stores")).data.stores[0].id;
  base = `/api/stores/${A}`;
  for (const [name, sku, q, price] of [["Чай чорний «Цейлон» 100 г", "4820000301011", "10", "89"], ["Печиво вівсяне 300 г", "4820000301028", "10", "52.50"], ["Мед гречаний 0,5 кг", "4820000301035", "3", "245"]]) {
    const r = await owner.post(`${base}/products`, { name, sku, sale_price: price, purchase_price: "40", quantity: q, unit: "pcs" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    tea ??= r.data.id;
  }
});

test("підключення Rozetka: логін і пароль, товари, залишки й ціни", async () => {
  let r = await owner.post(`${base}/channels`, { kind: "rozetka", username: DEMO_RZ.username, password: "wrong", route_mode: "fixed", store_id: A, manage: true });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.password);
  r = await owner.post(`${base}/channels`, { kind: "rozetka", username: "", password: "" });
  assert.ok(r.data.errors.username && r.data.errors.password);
  r = await owner.post(`${base}/channels`, { kind: "rozetka", username: DEMO_RZ.username, password: DEMO_RZ.password, route_mode: "fixed", store_id: A, manage: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  acc = r.data.id;
  for (let i = 0; i < 50; i++) {
    const c = (await owner.get(`${base}/channels`)).data.accounts[0];
    if (c.synced && !c.syncing) break;
    await new Promise((res) => setTimeout(res, 100));
  }
  const a = (await owner.get(`${base}/channels`)).data.accounts[0];
  assert.equal(a.kind, "rozetka");
  assert.equal(a.title, "Rozetka");
  assert.equal(a.offers, 3);
  assert.equal(a.matched, 2, "за артикулом і за кодом у прайсі");
  assert.equal(a.error, "");
  assert.equal(G[0].stock_quantity, 10);
  assert.equal(G[0].price, 89);
  assert.equal(G[1].price, 53, "Rozetka — цілі гривні");
  // ще раз той самий майданчик не підключити
  r = await owner.post(`${base}/channels`, { kind: "rozetka", username: DEMO_RZ.username, password: DEMO_RZ.password });
  assert.equal(r.status, 400);
});

test("замовлення з Rozetka: покупець, доставка, резерв, позначка «не вистачає»", async () => {
  rz.addOrder(makeRzOrder(900001, [{ ...G[0], qty: 2 }, { ...G[2], qty: 1 }], { customer: 0 }));
  rz.addOrder(makeRzOrder(900002, [{ ...G[1], qty: 2 }], { customer: 1, paid: true }));
  const s = await sync();
  assert.equal(s.stats.created, 2);
  const d = await order(900001);
  assert.equal(d.order.title, "Rozetka №900001");
  assert.equal(d.order.status, "new");
  assert.equal(d.order.short, true, "мед на Rozetka не зіставлено");
  assert.equal(d.order.customer.name, "Литвиненко Оксана");
  assert.equal(d.order.customer.phone, "+380671230001");
  assert.match(d.order.delivery.address, /^Київ, Відділення №12/);
  assert.equal(d.order.delivery.provider, "nova_poshta");
  assert.equal(d.order.payment.name, "Готівкою при отриманні");
  assert.deepEqual(d.reasons, ["not_available", "buyers_request", "duplicate", "invalid_phone_number", "payment_not_received", "no_product_variants"]);
  assert.equal(G[0].stock_quantity, 8, "резерв: на Rozetka 10 − 2");
  assert.equal((await order(900002)).order.payment.status, "paid");
});

test("дії: прийняти, скасувати з причиною Rozetka", async () => {
  let d = await order(900001);
  let r = await owner.post(`${base}/orders/${d.order.id}/accept`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(puts(900001).at(-1), { status: 2 });
  d = await order(900002);
  r = await owner.post(`${base}/orders/${d.order.id}/cancel`, { reason: "another", text: "x" });
  assert.equal(r.status, 400, "такої причини в Rozetka немає");
  r = await owner.post(`${base}/orders/${d.order.id}/cancel`, { reason: "not_available", text: "Закінчилось" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(puts(900002).at(-1), { status: 42, seller_comment: "Закінчилось" });
  assert.equal((await order(900002)).order.status, "canceled");
});

test("ТТН Нової пошти для замовлення Rozetka: номер іде на Rozetka, стан посилки — у EBox", async () => {
  await owner.post(`${base}/np/key`, { key: DEMO_NP_KEY });
  const contact = (await owner.get(`${base}/np/contacts`)).data.contacts[0];
  const city = (await owner.get(`${base}/np/cities?q=Лоз`)).data.cities[0];
  const wh = (await owner.get(`${base}/np/warehouses?city=${city.ref}&q=1`)).data.warehouses[0];
  await owner.post(`${base}/np`, { senders: { [A]: { contact_ref: contact.ref, contact: contact.name, phone: contact.phone, city_ref: city.ref, city: city.name, wh_ref: wh.ref, wh: wh.name } },
    payer: "Recipient", cod: "money", description: "", weight: "1", length: "30", width: "20", height: "10", auto: "off", auto_ship: true, auto_done: true });
  // мед зіставили вручну — нестачі немає
  const offer = (await owner.get(`${base}/channels/${acc}/offers?filter=unmatched`)).data.offers[0];
  const honey = (await owner.get(`${base}/products/find?q=Мед`)).data.items[0];
  await owner.post(`${base}/channels/${acc}/offers/${offer.id}`, { product_id: honey.id });
  let d = await order(900001);
  assert.equal(d.order.short, false);
  assert.match(d.np.point.wh, /Відділення №12/);
  assert.equal(d.np.defaults.cod, 427, "готівкою при отриманні — накладений платіж на суму замовлення");
  const r = await owner.post(`${base}/orders/${d.order.id}/np/ttn`, d.np.defaults);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  d = await order(900001);
  assert.deepEqual(puts(900001).at(-1), { status: 61, ttn: d.np.ttn.number });
  const before = rz.state.calls.length;
  np.setStatus(d.np.ttn.number, 5);
  await owner.post(`${base}/orders/${d.order.id}/np/track`);
  d = await order(900001);
  assert.equal(d.order.status, "shipped");
  assert.equal(await qty(tea), 8);
  np.setStatus(d.np.ttn.number, 9);
  await owner.post(`${base}/orders/${d.order.id}/np/track`);
  assert.equal((await order(900001)).order.status, "done");
  assert.equal(rz.state.calls.filter((c) => c.method === "PUT").length, rz.state.calls.slice(0, before).filter((c) => c.method === "PUT").length,
    "«Виконано» Rozetka ставить сама — EBox її не чіпає");
});

test("зміни на Rozetka, протухлий токен, «відправлено» з ТТН", async () => {
  rz.addOrder(makeRzOrder(900003, [{ ...G[0], qty: 1 }], { customer: 2 }));
  await sync();
  rz.setStatus(900003, 6);
  rz.expireTokens();
  const logins = rz.state.logins;
  await sync();
  assert.equal(rz.state.logins, logins + 1, "увійшли ще раз");
  assert.equal((await order(900003)).order.status, "done");
  assert.equal(await qty(tea), 7);
  rz.addOrder(makeRzOrder(900004, [{ ...G[0], qty: 1 }], { customer: 0 }));
  await sync();
  const d = await order(900004);
  let r = await owner.post(`${base}/orders/${d.order.id}/ship`, { carrier: "nova_poshta", ttn: "20450099887766" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const calls = puts(900004);
  assert.deepEqual(calls.at(-2), { status: 2 });
  assert.deepEqual(calls.at(-1), { status: 3, ttn: "20450099887766" });
  await sync();
  r = await owner.get(`${base}/orders?status=shipped`);
  assert.equal(r.data.orders.find((o) => o.remote_id === "900004").remote_status_name, "Передано в службу доставки");
});
