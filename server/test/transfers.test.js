// Переміщення між складами — у два кроки, з підтвердженням іншої сторони: відправили — товар у дорозі (знято зі
// складу «звідки», на «куди» ще не додано); прийняли — додано стільки, скільки прийшло (менше — нестача). Запит —
// склад «звідки» відправляє сам (не більше, ніж є) або відхиляє; скасувати відправлене — товар повертається.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 7960 + Math.floor(Math.random() * 30);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-transfers-"));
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

const owner = new Client(), petro = new Client();
let base, tea, shop, wh;
const qtyAt = async (whId) => Number((await owner.get(`${base}/products/find?doc=1&wh=${whId}&ids=${tea}`)).data.items[0].qty);
const view = async (who, id) => (await who.get(`${base}/stock/${id}`)).data.doc;
const lineId = async (id) => (await view(owner, id)).lines[0].id;

test("магазин зі складом, склад мережі, касир без права на переміщення", async () => {
  const reg = (c, first, last, username) => c.post("/api/auth/register", { first_name: first, last_name: last, username, email: `${username}@example.com`, password: "password1", password2: "password1" });
  await reg(owner, "Олена", "Ковальчук", "olena_tr");
  await reg(petro, "Петро", "Сидоренко", "petro_tr");
  await owner.post("/api/stores", { name: "Лавка", address: "Лозова" });
  base = `/api/stores/${(await owner.get("/api/stores")).data.stores[0].id}`;
  tea = (await owner.post(`${base}/products`, { name: "Чай", sku: "4820000501016", sale_price: "100", purchase_price: "40", quantity: "10", unit: "pcs" })).data.id;
  const w = await owner.post(`${base}/warehouses`, { name: "Центральний склад" });
  assert.equal(w.status, 200, JSON.stringify(w.data));
  const s = (await owner.get(`${base}/stock?kind=transfer`)).data;
  shop = s.warehouses[0].id;
  wh = s.targets.find((x) => !x.is_store).id;
  const r = await owner.post(`${base}/members`, { username: "@petro_tr" });
  const m = r.data.members.find((x) => !x.owner);
  const none = Object.fromEntries(Object.keys(m.perms).map((k) => [k, false]));
  await owner.post(`${base}/members/${m.id}`, { perms: { ...none, stock_docs: true, stock_writeoff: true } });
  assert.equal(await qtyAt(shop), 10);
});

test("відправили 4: у магазині 6, на складі ще 0 — у дорозі; прийняти може лише той, хто має право", async () => {
  const r = await owner.post(`${base}/stock`, { kind: "transfer", warehouse_id: shop, to_warehouse_id: wh, lines: [{ id: tea, qty: "4" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await qtyAt(shop), 6);
  assert.equal(await qtyAt(wh), 0);
  const d = await view(owner, r.data.id);
  assert.equal(d.status, "transit");
  assert.equal(d.acts.receive, true);
  assert.equal((await owner.get(`${base}/ctx`)).data.stock_waiting, 1, "лічильник «чекає на вас»");
  const p = await petro.post(`${base}/stock/${r.data.id}/receive`, {});
  assert.equal(p.status, 400, "без права на переміщення — не приймає");
  // прийшло 3 з 4 — нестача 1, видно в журналі
  const got = await owner.post(`${base}/stock/${r.data.id}/receive`, { lines: [{ id: await lineId(r.data.id), qty: "3" }] });
  assert.equal(got.status, 200, JSON.stringify(got.data));
  assert.equal(await qtyAt(wh), 3);
  const after = await view(owner, r.data.id);
  assert.equal(after.status, "received");
  assert.equal(after.lines[0].short, "1");
  const list = (await owner.get(`${base}/stock?kind=transfer`)).data.docs;
  assert.equal(list.find((x) => x.id === r.data.id).short, true);
  assert.equal((await owner.post(`${base}/stock/${r.data.id}/receive`, {})).status, 400, "двічі не приймається");
  assert.equal((await owner.get(`${base}/ctx`)).data.stock_waiting, 0);
});

test("прийняти більше, ніж відправили, не можна", async () => {
  const r = await owner.post(`${base}/stock`, { kind: "transfer", warehouse_id: shop, to_warehouse_id: wh, lines: [{ id: tea, qty: "1" }] });
  const bad = await owner.post(`${base}/stock/${r.data.id}/receive`, { lines: [{ id: await lineId(r.data.id), qty: "2" }] });
  assert.equal(bad.status, 400);
  assert.equal((await view(owner, r.data.id)).status, "transit");
  await owner.post(`${base}/stock/${r.data.id}/receive`, {});
  assert.equal(await qtyAt(shop), 5);
  assert.equal(await qtyAt(wh), 4);
});

test("запит: залишки не змінюються; склад відправляє не більше, ніж є; скасоване відправлення повертає товар", async () => {
  const r = await owner.post(`${base}/stock`, { kind: "transfer", request: true, warehouse_id: wh, to_warehouse_id: shop, lines: [{ id: tea, qty: "6" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await qtyAt(wh), 4);
  const d = await view(owner, r.data.id);
  assert.equal(d.status, "requested");
  assert.equal(d.lines[0].req, "6");
  assert.equal(d.lines[0].have, 4);
  assert.deepEqual({ send: d.acts.send, reject: d.acts.reject }, { send: true, reject: true });
  const id = d.lines[0].id;
  assert.equal((await owner.post(`${base}/stock/${r.data.id}/send`, { lines: [{ id, qty: "6" }] })).status, 400, "на складі лише 4");
  assert.equal((await owner.post(`${base}/stock/${r.data.id}/send`, { lines: [{ id, qty: "0" }] })).status, 400, "нічого не відправлено");
  const s = await owner.post(`${base}/stock/${r.data.id}/send`, { lines: [{ id, qty: "2" }] });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(await qtyAt(wh), 2);
  assert.equal(await qtyAt(shop), 5, "у дорозі — у магазині ще не додано");
  const c = await owner.post(`${base}/stock/${r.data.id}/cancel`, { reason: "передумали" });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(await qtyAt(wh), 4, "товар повернувся на склад");
  const v = await view(owner, r.data.id);
  assert.equal(v.status, "canceled");
  assert.equal(v.reply, "передумали");
});

test("запит відхиляють з причиною; касир без права не може ні просити, ні відправляти", async () => {
  const r = await owner.post(`${base}/stock`, { kind: "transfer", request: true, warehouse_id: wh, to_warehouse_id: shop, lines: [{ id: tea, qty: "1" }] });
  assert.equal((await petro.post(`${base}/stock/${r.data.id}/send`, {})).status, 400);
  assert.equal((await petro.post(`${base}/stock`, { kind: "transfer", request: true, warehouse_id: wh, to_warehouse_id: shop, lines: [{ id: tea, qty: "1" }] })).status, 403);
  const x = await owner.post(`${base}/stock/${r.data.id}/reject`, { reason: "немає в наявності" });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  const v = await view(owner, r.data.id);
  assert.equal(v.status, "rejected");
  assert.equal(v.reply, "немає в наявності");
  assert.equal(await qtyAt(wh), 4);
});
