// Термін повернення: 14 днів від дня, коли покупець отримав товар. Закрили замовлення раніше, ніж забрали посилку, — день уточнює пошта.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { startNpMock, DEMO_NP_KEY } from "../../tools/np-mock.mjs";

const PORT = 6100 + Math.floor(Math.random() * 190);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-ret-"));
let srv, np;
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv" }).format(new Date());
const plus = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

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
  np = await startNpMock();
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "", NP_API_URL: np.api, NP_PRINT_URL: np.print, CHANNEL_SYNC_IN_PROCESS: "0", NP_SYNC_IN_PROCESS: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start: " + log);
});
after(async () => {
  if (srv) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; }
  np?.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const owner = new Client();
let base, token, productId, ext = 0;
const api = async (method, p, body) => {
  const res = await fetch(BASE + "/api/v1" + p, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
};
const newOrder = async () => (await api("POST", "/orders", { external_id: String(++ext), customer: { name: "Покупець", phone: "0671234567" }, items: [{ id: productId, qty: 1 }] })).data.order;
const detail = async (id) => (await owner.get(`${base}/orders/${id}`)).data;
const act = async (id, action, body = {}) => { const r = await owner.post(`${base}/orders/${id}/${action}`, body); assert.equal(r.status, 200, JSON.stringify(r.data)); };

test("магазин", async () => {
  await owner.post("/api/auth/register", { first_name: "Олена", last_name: "Ковальчук", username: "olena_ret", email: "olena-ret@example.com", password: "password1", password2: "password1" });
  await owner.post("/api/stores", { name: "Лавка", address: "Лозова" });
  const A = (await owner.get("/api/stores")).data.stores[0].id;
  base = `/api/stores/${A}`;
  productId = (await owner.post(`${base}/products`, { name: "Чай", sku: "4820000301011", sale_price: "100", purchase_price: "40", quantity: "50", unit: "pcs" })).data.id;
  token = (await owner.post(`${base}/api-tokens`, { name: "Сайт" })).data.token;
});

test("нове й відправлене: терміну ще немає", async () => {
  const o = await newOrder();
  assert.equal((await api("GET", `/orders/${o.id}`)).data.order.delivery.return_until, null);
  await act(o.id, "ship", { ttn: "", carrier: "" });
  const r = (await api("GET", `/orders/${o.id}`)).data.order.delivery;
  assert.equal(r.received_on, null);
  assert.equal(r.return_until, null);
});

test("без посилки Нової пошти: отримано в день «Виконано», 14 днів не враховуючи цей день", async () => {
  const o = await newOrder();
  await act(o.id, "complete");
  const r = (await api("GET", `/orders/${o.id}`)).data.order.delivery;
  assert.equal(r.received_on, today());
  assert.equal(r.return_until, plus(today(), 14));
  const inBox = (await detail(o.id)).order.delivery;
  assert.equal(inBox.return_until, plus(today(), 14), "у вікні замовлення EBox те саме");
});

test("посилка Нової пошти: закрили вручну раніше, ніж забрали, — термін чекає на дату від пошти", async () => {
  const k = await owner.post(`${base}/np/key`, { key: DEMO_NP_KEY });
  assert.equal(k.status, 200, JSON.stringify(k.data));
  const o = await newOrder();
  const ttn = "20450099990001";
  np.state.docs.push({ IntDocNumber: ttn, code: 7 });
  await act(o.id, "ship", { ttn, carrier: "nova_poshta" });
  await act(o.id, "complete");
  let d = (await api("GET", `/orders/${o.id}`)).data.order.delivery;
  assert.equal(d.received_on, null, "посилка ще у відділенні: «Виконано» не починає термін");
  await owner.post(`${base}/orders/${o.id}/np/track`);
  assert.equal((await api("GET", `/orders/${o.id}`)).data.order.delivery.received_on, null, "досі у відділенні");
  np.setStatus(ttn, 9, "28.10.2026 11:53:47");
  await owner.post(`${base}/orders/${o.id}/np/track`);
  d = (await api("GET", `/orders/${o.id}`)).data.order.delivery;
  assert.equal(d.received_on, "2026-10-28");
  assert.equal(d.return_until, "2026-11-11");
  np.setStatus(ttn, 9, "30.10.2026 09:00:00");
  await owner.post(`${base}/orders/${o.id}/np/track`);
  assert.equal((await api("GET", `/orders/${o.id}`)).data.order.delivery.received_on, "2026-10-28", "дата не переписується");
});

test("пошта не дала дату або дала майбутню — беремо сьогодні", async () => {
  for (const [i, raw] of ["", "01.01.2099 10:00:00"].entries()) {
    const o = await newOrder();
    const ttn = `2045009999100${i}`;
    np.state.docs.push({ IntDocNumber: ttn, code: 7 });
    await act(o.id, "ship", { ttn, carrier: "nova_poshta" });
    np.setStatus(ttn, 9, raw);
    await owner.post(`${base}/orders/${o.id}/np/track`);
    assert.equal((await api("GET", `/orders/${o.id}`)).data.order.delivery.received_on, today(), raw || "порожньо");
  }
});

test("скасоване не отримує термін", async () => {
  const o = await newOrder();
  await act(o.id, "cancel", { reason: "another", text: "тест" });
  assert.equal((await api("GET", `/orders/${o.id}`)).data.order.delivery.return_until, null);
});
