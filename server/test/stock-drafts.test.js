// Спільні незавершені документи «Запасів»: бачать усі з правом на цей вид документа, наживо; продовжити може будь-хто;
// робота без зв'язку зливається по товарах, а розбіжності — лише з вибором людини (нічого не губиться й не задвоюється).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 7700 + Math.floor(Math.random() * 250);      // свій діапазон: інші тести займають 5600–7600
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-drafts-"));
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

const owner = new Client(), ivan = new Client(), petro = new Client();
let base, tea, coffee, sugar;
let seq = 0;
const op = (type, extra) => ({ uid: `op-${++seq}`, type, ...extra });
const send = (who, uid, body) => who.post(`${base}/stock/drafts/${uid}/ops`, body);
const draft = async (who, uid) => (await who.get(`${base}/stock/drafts/${uid}`)).data.draft;
const qtyOf = (d, id) => d.state.lines.find((l) => l.id === id)?.qty ?? null;
const stockOf = async (id) => (await owner.get(`${base}/products/find?doc=1&ids=${id}`)).data.items[0].qty;

test("магазин, товари, учасники з різними правами", async () => {
  const reg = (c, first, last, username) => c.post("/api/auth/register", { first_name: first, last_name: last, username, email: `${username}@example.com`, password: "password1", password2: "password1" });
  await reg(owner, "Олена", "Ковальчук", "olena_sd");
  await reg(ivan, "Іван", "Петренко", "ivan_sd");
  await reg(petro, "Петро", "Сидоренко", "petro_sd");
  await owner.post("/api/stores", { name: "Лавка", address: "Лозова" });
  base = `/api/stores/${(await owner.get("/api/stores")).data.stores[0].id}`;
  const add = async (name, sku, qty) => (await owner.post(`${base}/products`, { name, sku, sale_price: "100", purchase_price: "40", quantity: qty, unit: "pcs" })).data.id;
  tea = await add("Чай", "4820000401011", "10");
  coffee = await add("Кава", "4820000401028", "4");
  sugar = await add("Цукор", "4820000401035", "20");
  let r = await owner.post(`${base}/members`, { username: "@ivan_sd" });
  r = await owner.post(`${base}/members`, { username: "@petro_sd" });
  const [mi, mp] = ["ivan_sd", "petro_sd"].map((u) => r.data.members.find((m) => !m.owner && JSON.stringify(m).includes(u)) || null);
  const ms = r.data.members.filter((m) => !m.owner);
  const iv = mi || ms[0], pe = mp || ms[1];
  const none = Object.fromEntries(Object.keys(iv.perms).map((k) => [k, false]));
  await owner.post(`${base}/members/${iv.id}`, { perms: { ...none, sell: true, stock_docs: true, stock_income: true, stock_writeoff: true, stock_inventory: true } });
  await owner.post(`${base}/members/${pe.id}`, { perms: { ...none, stock_docs: true, stock_writeoff: true } });
  assert.ok(tea && coffee && sugar);
});

test("Олена почала прихід — Іван бачить, хто почав і які товари скільки вже додано; Петро без права на прихід — не бачить", async () => {
  const r = await send(owner, "D1", { kind: "income", src: "A", base: 0, ops: [op("add", { id: tea, d: "1" }), op("add", { id: tea, d: "1" }), op("add", { id: coffee, d: "3" })] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(qtyOf(r.data.draft, tea), "2");
  assert.equal(qtyOf(r.data.draft, coffee), "3");
  const list = (await ivan.get(`${base}/stock/drafts?kind=income`)).data.drafts;
  const d = list.find((x) => x.uid === "D1");
  assert.ok(d, "Іван бачить документ");
  assert.equal(d.author, "Ковальчук О.");
  assert.equal(d.positions, 2);
  assert.equal(d.items[tea].name, "Чай");
  assert.equal(qtyOf(d, coffee), "3");
  assert.equal((await petro.get(`${base}/stock/drafts?kind=income`)).data.drafts.length, 0);
  assert.equal((await send(petro, "D1", { src: "P", base: 1, ops: [op("add", { id: tea, d: "1" })] })).status, 403);
  assert.equal((await petro.get(`${base}/stock/drafts/D1`)).status, 403);
});

test("наживо: довгий запит Івана прокидається, щойно Олена додала товар", async () => {
  const v = (await ivan.get(`${base}/stock/drafts-changes`)).data.version;
  const t0 = Date.now();
  const pending = ivan.get(`${base}/stock/drafts-changes?since=${v}`);
  await new Promise((r) => setTimeout(r, 150));
  await send(owner, "D1", { src: "A", base: 1, ops: [op("add", { id: sugar, d: "1" })] });
  const r = await pending;
  assert.notEqual(r.data.version, v);
  assert.ok(Date.now() - t0 < 3000);
  assert.ok((await petro.get(`${base}/stock/drafts-changes`)).status === 200, "журнал запасів Петру дозволено");
  assert.ok((await new Client().get(`${base}/stock/drafts-changes`)).status >= 400, "без входу — ні");
});

test("Іван продовжує той самий документ; повтор тієї самої дії (відповідь не дійшла) не задвоює", async () => {
  const one = op("add", { id: tea, d: "1" });
  let r = await send(ivan, "D1", { src: "B", base: 2, ops: [one] });
  assert.equal(qtyOf(r.data.draft, tea), "3");
  r = await send(ivan, "D1", { src: "B", base: 2, ops: [one] });
  assert.equal(qtyOf(r.data.draft, tea), "3");
  assert.deepEqual(r.data.draft.people.sort(), ["Ковальчук О.", "Петренко І."].sort());
});

// обидва бачили версію v документа, потім працювали без зв'язку
async function fresh(uid, kind = "income", ops = [op("add", { id: sugar, d: "1" })]) {
  const r = await send(owner, uid, { kind, src: "A", base: 0, ops });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.draft.version;
}

test("без зв'язку однакова кількість від різних людей — питаємо: врахувати один раз чи кожне", async () => {
  const v = await fresh("D2");
  let r = await send(owner, "D2", { src: "A", base: v, offline: true, ops: [op("add", { id: tea, d: "5" })] });
  assert.equal(qtyOf(r.data.draft, tea), "5", "перша пачка — без розбіжності");
  r = await send(ivan, "D2", { src: "B", base: v, offline: true, ops: [op("add", { id: tea, d: "5" }), op("add", { id: coffee, d: "2" })] });
  const d = r.data.draft;
  assert.equal(d.conflicts, 1);
  const c = d.state.conflicts[0];
  assert.equal(c.type, "qty");
  assert.equal(c.same, true);
  assert.deepEqual([c.a.value, c.b.value], ["5", "5"]);
  assert.deepEqual([c.a.who, c.b.who], [["Ковальчук О."], ["Петренко І."]]);
  assert.equal(qtyOf(d, tea), "5", "поки не вибрали — не рахуємо двічі");
  assert.equal(qtyOf(d, coffee), "2", "товар, якого більше ніхто не змінював, — одразу");
  // з розбіжністю не проводиться
  r = await owner.post(`${base}/stock/drafts/D2/post`, { version: d.version });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /розбіжн/i);
  // «один раз»
  r = await send(owner, "D2", { src: "A", base: d.version, ops: [op("resolve", { conflict: c.id, pick: "a" })] });
  assert.equal(qtyOf(r.data.draft, tea), "5");
  assert.equal(r.data.draft.conflicts, 0);
});

test("однакова кількість — «кожне»: рахуємо обидва рази; онлайн-зміни, зроблені, поки чекали вибору, зберігаються", async () => {
  const v = await fresh("D3");
  await send(owner, "D3", { src: "A", base: v, offline: true, ops: [op("add", { id: tea, d: "5" })] });
  let r = await send(ivan, "D3", { src: "B", base: v, offline: true, ops: [op("add", { id: tea, d: "5" })] });
  const c = r.data.draft.state.conflicts[0];
  r = await send(owner, "D3", { src: "A", base: r.data.draft.version, ops: [op("add", { id: tea, d: "1" })] });
  assert.equal(qtyOf(r.data.draft, tea), "6");
  r = await send(ivan, "D3", { src: "B", base: r.data.draft.version, ops: [op("resolve", { conflict: c.id, pick: "both" })] });
  assert.equal(qtyOf(r.data.draft, tea), "11", "5 + 5 + 1, доданий онлайн");
  // повторний вибір (хтось натиснув одночасно) нічого не змінює
  r = await send(owner, "D3", { src: "A", base: r.data.draft.version, ops: [op("resolve", { conflict: c.id, pick: "a" })] });
  assert.equal(qtyOf(r.data.draft, tea), "11");
});

test("різна кількість: обидва варіанти з іменами; залишити одне з двох або врахувати обидва", async () => {
  const v = await fresh("D4");
  await send(owner, "D4", { src: "A", base: v, offline: true, ops: [op("add", { id: coffee, d: "2" })] });
  let r = await send(ivan, "D4", { src: "B", base: v, offline: true, ops: [op("add", { id: coffee, d: "3" })] });
  const c = r.data.draft.state.conflicts[0];
  assert.equal(c.same, false);
  assert.deepEqual({ a: c.a.value, aw: c.a.who, b: c.b.value, bw: c.b.who }, { a: "2", aw: ["Ковальчук О."], b: "3", bw: ["Петренко І."] });
  assert.equal(qtyOf(r.data.draft, coffee), "2");
  r = await send(owner, "D4", { src: "A", base: r.data.draft.version, ops: [op("resolve", { conflict: c.id, pick: "b" })] });
  assert.equal(qtyOf(r.data.draft, coffee), "3", "залишили значення Івана");
  // ще раз — «обидва»
  const v2 = r.data.draft.version;
  await send(owner, "D4", { src: "A", base: v2, offline: true, ops: [op("add", { id: tea, d: "4" })] });
  r = await send(ivan, "D4", { src: "B", base: v2, offline: true, ops: [op("add", { id: tea, d: "1" })] });
  const c2 = r.data.draft.state.conflicts[0];
  r = await send(ivan, "D4", { src: "B", base: r.data.draft.version, ops: [op("resolve", { conflict: c2.id, pick: "both" })] });
  assert.equal(qtyOf(r.data.draft, tea), "5");
});

test("без зв'язку один прибрав рядок, інший додав — лише вибір одного з двох", async () => {
  const v = await fresh("D5", "income", [op("add", { id: tea, d: "2" })]);
  await send(owner, "D5", { src: "A", base: v, offline: true, ops: [op("del", { id: tea })] });
  let r = await send(ivan, "D5", { src: "B", base: v, offline: true, ops: [op("add", { id: tea, d: "1" })] });
  const c = r.data.draft.state.conflicts[0];
  assert.equal(c.a.value, null);
  assert.equal(c.b.value, "3");
  assert.equal(qtyOf(r.data.draft, tea), null);
  r = await send(owner, "D5", { src: "A", base: r.data.draft.version, ops: [op("resolve", { conflict: c.id, pick: "b" })] });
  assert.equal(qtyOf(r.data.draft, tea), "3");
});

test("ціни приходу, змінені без зв'язку обома по-різному, — теж вибір", async () => {
  const v = await fresh("D6", "income", [op("add", { id: tea, d: "1" })]);
  await send(owner, "D6", { src: "A", base: v, offline: true, ops: [op("price", { id: tea, buy: "40" })] });
  let r = await send(ivan, "D6", { src: "B", base: v, offline: true, ops: [op("price", { id: tea, buy: "45" })] });
  const c = r.data.draft.state.conflicts.find((x) => x.type === "price");
  assert.ok(c);
  assert.equal(r.data.draft.state.lines.find((l) => l.id === tea).buy, "40");
  r = await send(owner, "D6", { src: "A", base: r.data.draft.version, ops: [op("resolve", { conflict: c.id, pick: "b" })] });
  assert.equal(r.data.draft.state.lines.find((l) => l.id === tea).buy, "45");
});

test("інвентаризація: двоє порахували по-різному без зв'язку — показуємо обидва числа", async () => {
  const v = await fresh("D7", "inventory", [op("set", { id: coffee, qty: "4" })]);
  await send(owner, "D7", { src: "A", base: v, offline: true, ops: [op("set", { id: coffee, qty: "7" })] });
  let r = await send(ivan, "D7", { src: "B", base: v, offline: true, ops: [op("set", { id: coffee, qty: "9" })] });
  const c = r.data.draft.state.conflicts[0];
  assert.deepEqual([c.base, c.a.value, c.b.value, c.same], ["4", "7", "9", false]);
  r = await send(ivan, "D7", { src: "B", base: r.data.draft.version, ops: [op("resolve", { conflict: c.id, pick: "a" })] });
  assert.equal(qtyOf(r.data.draft, coffee), "7");
  r = await owner.post(`${base}/stock/drafts/D7/post`, { version: r.data.draft.version });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await stockOf(coffee), "7");
});

test("інвентаризація: розбіжність — лише між пристроями, які справді рахували товар", async () => {
  const v = await fresh("D7a", "inventory", [op("set", { id: sugar, qty: "1" })]);
  // ноутбук лише відкрив товар (рядок «0», якого не було) — телефон без зв'язку порахував 5: без питань, 5
  await send(owner, "D7a", { src: "laptop", base: v, offline: true, ops: [op("set", { id: coffee, qty: "0" })] });
  let r = await send(ivan, "D7a", { src: "phone", base: v, offline: true, ops: [op("add", { id: coffee, d: "5" })] });
  assert.equal(r.data.draft.conflicts, 0, JSON.stringify(r.data.draft.state.conflicts));
  assert.equal(qtyOf(r.data.draft, coffee), "5");
  // навпаки: телефон уже порахував 5, ноутбук без зв'язку лише завів порожній рядок — 5 лишається
  r = await send(owner, "D7a", { src: "laptop", base: r.data.draft.version, offline: true, ops: [op("set", { id: tea, qty: "0" })] });
  const v2 = r.data.draft.version;
  await send(ivan, "D7a", { src: "phone", base: v2, ops: [op("set", { id: tea, qty: "5" })] });
  r = await send(owner, "D7a", { src: "laptop", base: v2, offline: true, ops: [op("set", { id: tea, qty: "0" })] });
  assert.equal(r.data.draft.conflicts, 0);
  assert.equal(qtyOf(r.data.draft, tea), "5");
  // ноутбук додав і прибрав (+1, −1) — це теж не підрахунок
  const v3 = r.data.draft.version;
  await send(owner, "D7a", { src: "laptop", base: v3, ops: [op("add", { id: coffee, d: "1" }), op("add", { id: coffee, d: "-1" })] });
  r = await send(ivan, "D7a", { src: "phone", base: v3, offline: true, ops: [op("add", { id: coffee, d: "2" })] });
  assert.equal(r.data.draft.conflicts, 0);
  assert.equal(qtyOf(r.data.draft, coffee), "7");
});

test("провести: за старою версією — ні (документ щойно змінили); двоє одночасно — проводить один", async () => {
  let d = await draft(owner, "D1");
  const before = Number(await stockOf(tea));
  let r = await owner.post(`${base}/stock/drafts/D1/post`, { version: d.version - 1 });
  assert.equal(r.status, 400);
  assert.equal(r.data.changed, true);
  assert.equal(r.data.draft.version, d.version, "у відповіді — свіжий стан");
  const both = await Promise.all([owner.post(`${base}/stock/drafts/D1/post`, { version: d.version }), ivan.post(`${base}/stock/drafts/D1/post`, { version: d.version })]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 400]);
  assert.equal(Number(await stockOf(tea)), before + 3, "прихід врахований один раз");
  d = await draft(ivan, "D1");
  assert.equal(d.status, "posted");
  assert.ok(!(await ivan.get(`${base}/stock/drafts?kind=income`)).data.drafts.some((x) => x.uid === "D1"));
});

test("документ провели, поки хтось працював без зв'язку, — його дії стають документом-продовженням, не губляться", async () => {
  const batch = { src: "B", base: 2, offline: true, ops: [op("add", { id: coffee, d: "6" })] };
  let r = await send(ivan, "D1", batch);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.moved, true);
  const cont = r.data.draft;
  assert.notEqual(cont.uid, "D1");
  assert.equal(cont.state.note.after, "posted");
  assert.ok(cont.state.note.number);
  assert.equal(qtyOf(cont, coffee), "6");
  assert.equal(cont.status, "open");
  // повтор тієї самої пачки — той самий документ-продовження, а не ще один
  r = await send(ivan, "D1", batch);
  assert.equal(r.data.draft.uid, cont.uid);
  assert.equal((await owner.get(`${base}/stock/drafts?kind=income`)).data.drafts.filter((x) => x.state.note).length, 1);
});

test("списання: причина з шапки документа, проведення зменшує залишок; Петро продовжує списання, бо має на нього право", async () => {
  await send(owner, "W1", { kind: "writeoff", src: "A", base: 0, ops: [op("add", { id: sugar, d: "2" })] });
  let r = await send(petro, "W1", { src: "P", base: 1, ops: [op("add", { id: sugar, d: "1" }), op("head", { head: { comment: "Пошкоджено" } })] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const before = Number(await stockOf(sugar));
  r = await petro.post(`${base}/stock/drafts/W1/post`, { version: r.data.draft.version });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(Number(await stockOf(sugar)), before - 3);
  const docs = (await owner.get(`${base}/stock?kind=writeoff`)).data.docs;
  assert.equal(docs[0].comment, "Пошкоджено");
});

test("каса без зв'язку (черга програми для ПК): дії й «провести» однією операцією; видалити документ, у якому працювали інші, — не видаляє", async () => {
  const v = await fresh("D8");
  // інший пристрій тим часом змінив документ онлайн
  await send(ivan, "D8", { src: "B", base: v, ops: [op("add", { id: coffee, d: "1" })] });
  let r = await owner.post(`${base}/offline/sync`, { ops: [{ uid: "q-drop", kind: "draft", draft: "D8", dkind: "income", base: v, src: "PC", ops: [], drop: true, at: new Date().toISOString() }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.results[0].ok, true);
  assert.ok(r.data.results[0].note);
  assert.equal((await draft(owner, "D8")).status, "open");
  // дії + «провести»: розбіжностей немає — проводиться
  const v2 = (await draft(owner, "D8")).version;
  r = await owner.post(`${base}/offline/sync`, { ops: [{ uid: "q-post", kind: "draft", draft: "D8", dkind: "income", base: v2, src: "PC",
    ops: [op("add", { id: tea, d: "2" })], post: true, at: new Date().toISOString() }] });
  const res = r.data.results[0];
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(res.number, JSON.stringify(res));
  assert.equal(res.draft.status, "posted");
  // з розбіжністю — не проводиться, документ лишається відкритим, черга не зупиняється
  const v3 = await fresh("D9");
  await send(ivan, "D9", { src: "B", base: v3, offline: true, ops: [op("add", { id: tea, d: "1" })] });
  r = await owner.post(`${base}/offline/sync`, { ops: [{ uid: "q-post2", kind: "draft", draft: "D9", dkind: "income", base: v3, src: "PC",
    ops: [op("add", { id: tea, d: "2" })], post: true, at: new Date().toISOString() }, { uid: "q-after", kind: "draft", draft: "D10", dkind: "income", base: 0, src: "PC", ops: [op("add", { id: tea, d: "1" })] }] });
  assert.deepEqual(r.data.results.map((x) => x.ok), [true, true]);
  assert.match(r.data.results[0].note, /розбіжн/i);
  assert.equal(r.data.results[0].draft.status, "open");
  assert.equal(r.data.results[0].draft.conflicts, 1);
});

test("інвентаризація категорії: скільки всього, що ще не пораховано; непораховане «вважати нулем» — лише за вибором", async () => {
  const cat = (await owner.post(`${base}/categories`, { name: "Напої" })).data.category.id;
  const add = async (name, sku, qty) => (await owner.post(`${base}/products`, { name, sku, sale_price: "30", purchase_price: "10", quantity: qty, unit: "pcs", category_id: String(cat) })).data.id;
  const water = await add("Вода 1,5 л", "4820000601011", "5"), juice = await add("Сік 1 л", "4820000601028", "3"), cola = await add("Кола 0,5 л", "4820000601035", "0");
  let r = await send(owner, "INV1", { kind: "inventory", src: "A", base: 0, ops: [op("head", { head: { scope: String(cat), blind: "1" } }), op("set", { id: water, qty: "4" })] });
  assert.equal(r.data.draft.state.head.blind, "1");
  r = await owner.get(`${base}/stock/drafts/INV1/uncounted`);
  assert.deepEqual([r.data.total, r.data.counted, r.data.left], [3, 1, 2]);
  assert.deepEqual(r.data.items.map((p) => p.name).sort(), ["Кола 0,5 л", "Сік 1 л"]);
  assert.equal((await petro.get(`${base}/stock/drafts/INV1/uncounted`)).status, 403);
  // «вважати нулем»: непорахований сік обнуляється, порахована вода — як порахували
  const v = (await draft(owner, "INV1")).version;
  r = await owner.post(`${base}/stock/drafts/INV1/post`, { version: v, rest: "zero" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await stockOf(water), "4");
  assert.equal(await stockOf(juice), "0", "непорахований сік — нуль");
  assert.equal(await stockOf(cola), "0");
  const doc = (await owner.get(`${base}/stock/${r.data.id}`)).data.doc;
  assert.equal(doc.lines.length, 2, "кола й так 0 — у документ не потрапила");
  // ще раз, без «нулем»: непораховане лишається
  await owner.post(`${base}/stock/drafts/INV2/ops`, { kind: "inventory", src: "A", base: 0, ops: [op("head", { head: { scope: String(cat) } }), op("set", { id: water, qty: "6" })] });
  await owner.post(`${base}/products/${juice}/edit`, { ...(await owner.get(`${base}/products/rows?ids=${juice}`)).data.rows[0].form, quantity: "2" });
  r = await owner.post(`${base}/stock/drafts/INV2/post`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await stockOf(juice), "2");
});

test("невідомий штрихкод: записати його як код наявного товару; зайнятий код — ні; свій код замінюємо лише з підтвердженням", async () => {
  let r = await owner.post(`${base}/stock/attach-code`, { product_id: tea, code: "2000000000017" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get(`${base}/products/find?doc=1&q=2000000000017`);
  assert.equal(r.data.items[0].id, tea);
  assert.equal(r.data.items[0].code, "2000000000017");
  assert.equal((await owner.post(`${base}/stock/attach-code`, { product_id: coffee, code: "2000000000017" })).status, 400);
  assert.equal((await owner.post(`${base}/stock/attach-code`, { product_id: coffee, code: "4820000401011" })).status, 400, "чужий артикул");
  r = await owner.post(`${base}/stock/attach-code`, { product_id: tea, code: "2000000000024" });
  assert.equal(r.status, 409);
  assert.equal(r.data.has_code, "2000000000017");
  assert.equal((await owner.post(`${base}/stock/attach-code`, { product_id: tea, code: "2000000000024", replace: true })).status, 200);
  assert.equal((await petro.post(`${base}/stock/attach-code`, { product_id: tea, code: "2000000000031" })).status, 403, "без права змінювати товари");
});

test("останні додавання в документі — щоб інші бачили, хто що щойно додав", async () => {
  await send(owner, "R1", { kind: "income", src: "A", base: 0, ops: [op("add", { id: tea, d: "1" })] });
  const r = await send(ivan, "R1", { src: "B", base: 1, ops: [op("add", { id: coffee, d: "3" })] });
  const last = r.data.draft.recent[0];
  assert.deepEqual({ who: last.who, src: last.src, product: last.product, d: last.d }, { who: "Петренко І.", src: "B", product: coffee, d: "3" });
});

test("скан піднімає рядок: щойно відсканований товар — останній у документі (на екрані — угорі); «+» і вписана кількість порядок не змінюють", async () => {
  const { emptyState, applyOp } = await import("../../shared/stockDraft.js");
  const s = emptyState();
  for (const id of [1, 2, 3]) applyOp(s, { type: "add", id, d: "1" });
  applyOp(s, { type: "add", id: 1, d: "1", top: true });          // скан товару 1
  assert.deepEqual(s.lines.map((l) => l.id), [2, 3, 1]);
  assert.equal(s.lines.find((l) => l.id === 1).qty, "2");
  applyOp(s, { type: "add", id: 2, d: "1" });                     // «+» у рядку
  applyOp(s, { type: "set", id: 3, qty: "7" });                   // вписали кількість
  assert.deepEqual(s.lines.map((l) => l.id), [2, 3, 1]);
});
