// Сторінка замовлень оновлюється сама: «довгий» запит /orders-changes відповідає одразу після зміни й лише тим, хто бачить замовлення.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 6300 + Math.floor(Math.random() * 250);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-live-"));
let srv;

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
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "", CHANNEL_SYNC_IN_PROCESS: "0", NP_SYNC_IN_PROCESS: "0" },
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
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const owner = new Client();
let base, token, productId;
const api = async (p, body) => {
  const res = await fetch(BASE + "/api/v1" + p, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const newOrder = async (id) => (await api("/orders", { external_id: id, customer: { name: "Покупець", phone: "0671234567" }, items: [{ id: productId, qty: 1 }] })).data.order;
// запит висить, поки щось не зміниться: повертає нову версію й час очікування
const waitChange = (since) => { const t = Date.now(); return owner.get(`${base}/orders-changes?since=${since}`).then((r) => ({ ...r, ms: Date.now() - t })); };

test("магазин, ключ", async () => {
  await owner.post("/api/auth/register", { first_name: "Олена", last_name: "Ковальчук", username: "olena_live", email: "olena-live@example.com", password: "password1", password2: "password1" });
  await owner.post("/api/stores", { name: "Лавка", address: "Лозова" });
  const A = (await owner.get("/api/stores")).data.stores[0].id;
  base = `/api/stores/${A}`;
  productId = (await owner.post(`${base}/products`, { name: "Чай", sku: "4820000301011", sale_price: "100", purchase_price: "40", quantity: "50", unit: "pcs" })).data.id;
  token = (await owner.post(`${base}/api-tokens`, { name: "Сайт" })).data.token;
});

test("перший запит без since відповідає одразу", async () => {
  const r = await waitChange("");
  assert.equal(r.status, 200);
  assert.ok(r.data.version);
  assert.ok(r.ms < 1000, `${r.ms} мс`);
});

test("стара версія — відповідь одразу: вкладка наздоганяє пропущене", async () => {
  const r = await waitChange("stale");
  assert.notEqual(r.data.version, "stale");
  assert.ok(r.ms < 1000, `${r.ms} мс`);
});

test("нове замовлення з сайту будить запит", async () => {
  const v = (await waitChange("")).data.version;
  const pending = waitChange(v);
  await new Promise((r) => setTimeout(r, 150));
  await newOrder("1");
  const r = await pending;
  assert.notEqual(r.data.version, v);
  assert.ok(r.ms < 3000, `${r.ms} мс`);
});

test("покупець скасував на сайті: запит прокидається, у списку статус новий", async () => {
  const o = await newOrder("2");
  const v = (await waitChange("")).data.version;
  const pending = waitChange(v);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await api(`/orders/${o.id}/cancel`, { reason: "передумав" })).status, 200);
  const r = await pending;
  assert.notEqual(r.data.version, v);
  assert.ok(r.ms < 3000, `${r.ms} мс`);
  const list = (await owner.get(`${base}/orders?status=canceled`)).data.orders;
  assert.ok(list.some((x) => x.id === o.id), "у «Скасованих»");
});

test("чужий не отримує навіть версію", async () => {
  const stranger = new Client();
  await stranger.post("/api/auth/register", { first_name: "Іван", last_name: "Чужий", username: "ivan_live", email: "ivan-live@example.com", password: "password1", password2: "password1" });
  const r = await stranger.get(`${base}/orders-changes`);
  assert.ok(r.status === 403 || r.status === 404, `чужий: ${r.status}`);
  assert.equal(r.data.version, undefined);
  const anon = await new Client().get(`${base}/orders-changes`);
  assert.ok(anon.status >= 400, `без входу: ${anon.status}`);
});
