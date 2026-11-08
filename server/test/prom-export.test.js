// Вигрузка товарів EBox на Prom: вибір товарів, файл товарів (YML) і фото, імпорт через API, автоматичне зіставлення
// створених товарів, ціна й залишок з EBox, оновлення фото, зняття з продажу, товар, що вже був на Prom.
// Prom — вигаданий сервер з tools/prom-mock.mjs (імпорт за посиланням справді завантажує файл з EBox).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { startPromMock, DEMO_TOKEN, parseFeed } from "../../tools/prom-mock.mjs";

const sharp = createRequire(import.meta.url)("sharp");
const PORT = 6900 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-pexp-"));
let srv, prom;

class Client {
  constructor() { this.cookie = ""; }
  async req(method, url, body, form) {
    const headers = { "X-Requested-With": "fetch", Cookie: this.cookie };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(BASE + url, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    return { status: res.status, data: await res.json() };
  }
  get(u) { return this.req("GET", u); }
  post(u, b) { return this.req("POST", u, b ?? {}); }
  del(u) { return this.req("DELETE", u); }
  upload(u, form) { return this.req("POST", u, undefined, form); }
}

before(async () => {
  // на Prom уже є «Мед гречаний» (той самий артикул, що в EBox) — його EBox не вигружає вдруге
  prom = await startPromMock({ products: [
    { id: 1500103, external_id: "", sku: "4820000301035", name: "Мед гречаний 0,5 кг", price: 230, presence: "available", quantity_in_stock: 1, status: "on_display" },
  ] });
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "",
      PUBLIC_URL: BASE, PROM_API_URL: prom.url, CHANNEL_SYNC_IN_PROCESS: "0", NP_SYNC_IN_PROCESS: "0", PROM_IMPORT_GAP_MS: "0", EXPORT_POLL_MS: "30", EXPORT_MATCH_POLL_MS: "50", EXPORT_AWAIT_MS: "0", EXPORT_LOST_MS: "2500", PROM_BUSY_RETRY_MS: "300", OFFERS_VERIFY_MS: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start: " + log);
});
after(async () => { if (srv && srv.exitCode === null) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; } prom?.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const owner = new Client();
let base, acc, tea, cookie, honey;
const P = {};
const idle = async () => {
  for (let i = 0; i < 100; i++) {
    if (!(await owner.get(`${base}/channels`)).data.accounts[0]?.syncing) return;
    await new Promise((r) => setTimeout(r, 50));
  }
};
const sync = async () => { await idle(); const r = await owner.post(`${base}/channels/${acc}/sync`); assert.equal(r.status, 200, JSON.stringify(r.data)); await idle(); return r.data; };
const exp = async (q = "") => (await owner.get(`${base}/channels/${acc}/export${q}`)).data;
const remote = (pid) => prom.state.products.find((x) => x._fileId === `EB${pid}`);
// «Відправити на Prom» і дочекатися кінця кроків (відправлення йде, поки товари не з'являться на Prom)
const cats = async (fresh = false) => (await owner.get(`${base}/channels/${acc}/export/categories${fresh ? "?fresh=1" : ""}`)).data.categories;
const catId = async (path) => (await cats()).find((c) => c.path === path)?.id;
const row = async (id) => (await exp(`?ids=${id}`)).items[0];         // стан товару EBox (і того, що вже на Prom)
const job = async () => (await owner.get(`${base}/channels/${acc}/export/job`)).data.job;
const start = async (body = {}) => {
  const r = await owner.post(`${base}/channels/${acc}/export`, body);
  assert.equal(r.status, 200, JSON.stringify(r.data));
};
const finish = async () => {
  for (let i = 0; i < 400; i++) {
    const j = await job();
    if (j && j.state !== "running") { assert.equal(j.state, "done", JSON.stringify(j)); return Object.fromEntries(j.steps.map((st) => [st.key, st])); }
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error("відправлення не закінчилось");
};
const send = async (body = {}) => { await start(body); return finish(); };
// дочекатися, поки відправлення дійде до кроку
const reach = async (key) => {
  for (let i = 0; i < 400; i++) {
    const st = (await job())?.steps.find((x) => x.key === key);
    if (st) return st;
    await new Promise((res) => setTimeout(res, 25));
  }
  throw new Error("крок " + key + " не почався");
};
const webp = (color) => sharp({ create: { width: 64, height: 64, channels: 3, background: color } }).webp().toBuffer();
const photo = async (pid, color) => {
  const form = new FormData();
  form.append("photos", new Blob([await webp(color)], { type: "image/webp" }), "photo.webp");
  const r = await owner.upload(`${base}/products/${pid}/photos`, form);
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
};
const feed = async () => {
  const url = (await exp()).export.feed_url;
  assert.ok(url.startsWith(`${BASE}/feeds/prom/`), url);
  const res = await fetch(url);
  assert.equal(res.status, 200);
  return { url, xml: await res.text() };
};

test("магазин, товари й підключення Prom (без оновлення залишків і цін)", async () => {
  await owner.post("/api/auth/register", { first_name: "Олена", last_name: "Ковальчук", username: "olena_px", email: "olena@example.com", password: "password1", password2: "password1" });
  await owner.post("/api/stores", { name: "Чайна лавка", address: "Лозова" });
  base = `/api/stores/${(await owner.get("/api/stores")).data.stores[0].id}`;
  for (const [key, name, sku, q, price, description] of [
    ["tea", "Чай чорний «Цейлон» & м'ята", "4820000301011", "10", "89", "Листовий чай.\n\nЗаварювати 3–5 хв <95°C>."],
    ["cookie", "Печиво вівсяне 300 г", "4820000301028", "6", "52.50", ""],
    ["honey", "Мед гречаний 0,5 кг", "4820000301035", "3", "245", ""],
  ]) {
    const r = await owner.post(`${base}/products`, { name, sku, sale_price: price, purchase_price: "40", quantity: q, unit: "pcs", description });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    P[key] = r.data.id;
  }
  ({ tea, cookie, honey } = P);
  await photo(tea, "#2e7d32");
  let r = await owner.post(`${base}/channels`, { kind: "prom", token: DEMO_TOKEN, route_mode: "fixed", manage: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  acc = r.data.id;
  await idle();
  // вкладка «Товари EBox» — лише товари, яких ще немає на Prom (мед уже зіставлено з товаром Prom)
  const d = await exp();
  assert.deepEqual(d.items.map((x) => x.id).sort(), [tea, cookie].sort());
  assert.equal(d.export.on, 0);
  assert.equal((await row(honey)).prom, "linked");
  assert.equal((await row(tea)).prom, "none");
  // групи Prom (без кореневої) видно лише у вікні Prom («p<номер>»); категоріями EBox самі не стають
  const c = await cats(true);
  assert.deepEqual(c.map((x) => [x.path, x.depth, x.prom]), [["Мед і солодощі", 0, true], ["Подарункові набори", 0, true], ["Чай і кава", 0, true]]);
  assert.ok(c.every((x) => /^p\d+$/.test(x.id)));
  assert.deepEqual((await owner.get(`${base}/categories`)).data.categories, [], "у EBox — лише ваші категорії");
  // категорія EBox з тією самою назвою знаходить свою групу на Prom (пара, а не копія)
  let r1 = await owner.post(`${base}/categories`, { name: "чай і кава" });
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  const c2 = await cats(true);
  // спершу ваші категорії, далі групи Prom
  assert.deepEqual(c2.map((x) => [x.path, x.prom]), [["чай і кава", false], ["Мед і солодощі", true], ["Подарункові набори", true]]);
  assert.deepEqual((await cats(true)).map((x) => x.id), c2.map((x) => x.id), "вдруге — ті самі, без копій");
  // категорія EBox: підкатегорія в «Чай і кава», назва в межах батька не повторюється
  const tk = r1.data.category.id;
  let r2 = await owner.post(`${base}/categories`, { name: "Зелений чай", parent_id: tk });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  assert.equal(r2.data.category.path, "чай і кава / Зелений чай");
  assert.equal((await owner.post(`${base}/categories`, { name: "зелений  чай", parent_id: tk })).status, 400);
  assert.equal((await owner.post(`${base}/categories/${tk}`, { name: "чай і кава", parent_id: r2.data.category.id })).status, 400, "у свою ж підкатегорію — ні");
  assert.equal(prom.state.imports.length, 0, "нічого не відправлено");
});

test("«Відправити на Prom»: кроки, файл товарів і фото, імпорт, зіставлення, ціна й залишок", async () => {
  prom.state.noExternalId = true;
  assert.equal((await owner.post(`${base}/channels/${acc}/export`, { add: [tea], category: 999999 })).status, 400, "немає такої категорії");
  const honeyCat = await catId("Мед і солодощі");
  const st = await send({ add: [tea, cookie, honey], category: honeyCat });
  assert.equal(st.save.detail, "додано: 3");
  assert.equal(st.delete, undefined);                                   // нічого не видаляли — такого кроку й немає
  assert.equal(st.file.detail, "товарів: 2, фото: 1");             // мед уже на Prom — у файл не йде
  assert.equal(st.upload.state, "done");
  assert.equal(st.upload.detail, "створено 2, оновлено 0");
  assert.equal(st.match.detail, "зіставлено: 2");
  assert.equal(st.push.state, "done");
  assert.equal(prom.state.imports.length, 1);
  let d = await exp();
  assert.equal(d.export.on, 3);
  assert.equal(d.items.length, 0, "усі вже на Prom — у вкладці «Товари EBox» нічого");
  assert.equal(d.export.import.status, "done");
  assert.equal(d.export.pending, 0);
  assert.equal((await row(tea)).prom, "sent");
  // обрали групу Prom — вона стала категорією EBox (з тим самим місцем), товар — у ній
  const honeyNow = (await cats()).find((c) => c.path === "Мед і солодощі");
  assert.equal(honeyNow.prom, false);
  assert.equal((await row(tea)).category_id, honeyNow.id, "категорія — і в EBox");
  assert.ok((await owner.get(`${base}/categories`)).data.categories.some((c) => c.name === "Мед і солодощі"));

  // файл: лише свої товари, id «EB…», ціна, залишок, артикул, опис (HTML), фото .jpg з webp
  const { url, xml } = await feed();
  assert.equal(prom.state.imports[0].url, url);
  const offers = parseFeed(xml);
  assert.deepEqual(offers.map((o) => o.id).sort(), [`EB${cookie}`, `EB${tea}`].sort());
  const o = offers.find((x) => x.id === `EB${tea}`);
  assert.equal(o.name, "Чай чорний «Цейлон» & м'ята");
  assert.equal(o.price, "89.00");
  assert.equal(o.quantity, "10");
  assert.equal(o.sku, "4820000301011");
  assert.equal(o.description, "<p>Листовий чай.</p><p>Заварювати 3–5 хв &lt;95°C&gt;.</p>");
  assert.match(o.pictures[0], /\/img\/\d+\.jpg$/);
  const img = await fetch(o.pictures[0]);
  assert.equal(img.headers.get("content-type"), "image/jpeg");
  const buf = Buffer.from(await img.arrayBuffer());
  assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8);
  // категорія — у файлі групою з номером Prom, і товари на Prom у ній; усе — й українською (name_ua, description_ua)
  assert.ok(xml.includes('<category id="502">Мед і солодощі</category>'), xml.slice(0, 600));
  assert.ok(xml.includes("<categoryId>502</categoryId>"));
  assert.ok(xml.includes("<name_ua>Чай чорний «Цейлон» &amp; м&apos;ята</name_ua>"));
  assert.ok(xml.includes("<description_ua><![CDATA[<p>Листовий чай.</p>"));
  assert.equal(remote(tea).group.id, 502);
  assert.equal((await row(tea)).group_wrong, false);
  assert.equal(prom.state.groups.filter((x) => x.name === "Мед і солодощі").length, 1, "копії групи немає");
  assert.equal(remote(tea).quantity_in_stock, 10);
  // «Керувати товарами з EBox» вимкнено — EBox не чіпає залишок і ціну «Меду» (що вже був на Prom)
  const touched = () => prom.state.calls.some((c) => c.path.endsWith("/products/edit") && c.body.some((x) => x.id === 1500103));
  assert.equal(touched(), false);
  // увімкнули — залишок і ціна з EBox ідуть на Prom (і вигруженим, і зіставленим товарам)
  const on = await owner.post(`${base}/channels`, { id: acc, kind: "prom", route_mode: "fixed", manage: true });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  await sync();
  const h = prom.state.products.find((x) => x.id === 1500103);
  assert.equal(h.quantity_in_stock, 3);
  assert.equal(h.price, 245);
  // зміна в EBox → на Prom без імпорту
  const r = await owner.post(`${base}/products/${tea}/edit`, { name: "Чай чорний «Цейлон» & м'ята", sku: "4820000301011", sale_price: "95", purchase_price: "40", quantity: "7", unit: "pcs",
    description: "Листовий чай.\n\nЗаварювати 3–5 хв <95°C>." });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await sync();
  assert.equal(remote(tea).quantity_in_stock, 7);
  assert.equal(remote(tea).price, 95);
  assert.equal(prom.state.imports.length, 1);
  // нічого не змінено — відправлення не йде на Prom вдруге
  const again = await send({});
  assert.deepEqual(Object.keys(again), ["save", "push"]);
  assert.equal(prom.state.imports.length, 1);
});

test("нове фото — EBox відправляє сам; прибраний товар — видаляється з Prom, повернутий — знову там", async () => {
  await photo(tea, "#c62828");
  assert.equal((await exp()).export.pending, 1);
  await sync();                                                         // запускає імпорт
  assert.equal(prom.state.imports.length, 2);
  await sync();                                                         // імпорт завершено
  assert.equal(remote(tea).images.length, 2);
  assert.equal((await exp()).export.pending, 0);

  let st = await send({ remove: [cookie, honey] });
  assert.equal(st.save.detail, "прибрано: 2");
  assert.deepEqual(Object.keys(st), ["save", "delete", "push"]);         // видалення — без кроків створення товарів
  assert.equal(st.delete.detail, "видалено: 1, були на Prom до EBox, не видаляли: 1");
  assert.equal(remote(cookie).status, "deleted");
  assert.equal(prom.state.products.find((x) => x.id === 1500103).status, "on_display");   // мед був до EBox — лишився
  assert.ok(!parseFeed((await feed()).xml).some((x) => x.id === `EB${cookie}`));
  const qBefore = remote(cookie).quantity_in_stock;
  await sync();
  assert.equal(remote(cookie).quantity_in_stock, qBefore);              // видалений товар EBox більше не чіпає
  // повернули — знову на Prom і зіставлений
  st = await send({ add: [cookie] });
  assert.equal(st.upload.state, "done");
  assert.equal(remote(cookie).status, "on_display");
  assert.equal((await row(cookie)).prom, "sent");
});

test("Prom створює товари пізніше — EBox знаходить і зіставляє їх сам, а видаляє як свої", async () => {
  const r = await owner.post(`${base}/products`, { name: "Кава зернова 1 кг", sku: "4820000301099", sale_price: "520", purchase_price: "300", quantity: "4", unit: "pcs" });
  const coffee = r.data.id;
  prom.state.later = true;
  await start({ add: [coffee] });
  // імпорт «готово», а товару на Prom ще немає — відправлення не закінчується, чекає
  const m = await reach("match");
  assert.equal(m.state, "running");
  await new Promise((res) => setTimeout(res, 200));
  assert.match((await job()).steps.find((x) => x.key === "match").detail, /чекаємо, поки з'являться на Prom: 1/);
  assert.equal((await job()).state, "running");
  assert.equal((await exp("?q=зернова")).items[0].prom, "processing");  // ще не на Prom — у вкладці «Товари EBox»
  // вікно оновлює лише показані рядки (?ids=…) — товар стає «На Prom», щойно з'явився, не чекаючи кінця відправлення
  assert.deepEqual((await exp(`?ids=${coffee},999999`)).items.map((x) => [x.id, x.prom]), [[coffee, "processing"]]);
  prom.state.later = false;
  prom.state.flush();                                                   // Prom нарешті створив товар
  const st = await finish();
  assert.equal(st.upload.state, "done");
  assert.equal(st.match.state, "done");
  assert.match(st.match.detail, /зіставлено: 1/);
  await sync();
  assert.equal((await row(coffee)).prom, "sent");
  assert.equal((await exp("?q=зернова")).items.length, 0, "на Prom — уже не у вкладці «Товари EBox»");
  assert.equal(remote(coffee).quantity_in_stock, 4);
  const del = await send({ remove: [coffee] });
  assert.equal(del.delete.detail, "видалено: 1");
  assert.equal(remote(coffee).status, "deleted");
});

test("товари, створені імпортом, Prom не віддає серед «змінених» — EBox забирає увесь список і знаходить їх", async () => {
  const r = await owner.post(`${base}/products`, { name: "Кава мелена 250 г", sku: "4820000301120", sale_price: "180", purchase_price: "100", quantity: "3", unit: "pcs" });
  const ground = r.data.id;
  prom.state.honorModified = true; prom.state.quietImport = true;
  const st = await send({ add: [ground] });
  prom.state.honorModified = false; prom.state.quietImport = false;
  assert.equal(st.match.state, "done", JSON.stringify(st.match));
  assert.match(st.match.detail, /зіставлено: 1/);
  assert.equal((await row(ground)).prom, "sent");
  // товари Prom — фільтр за категорією: «Мед і солодощі» — товари з цієї групи Prom; «none» — у групах без категорії
  const hc = await catId("Мед і солодощі");
  const off = (await owner.get(`${base}/channels/${acc}/offers?cat=${hc}`)).data;
  assert.ok(off.offers.length > 0 && off.offers.every((o) => o.category === "Мед і солодощі"), JSON.stringify(off.offers.map((o) => o.group)));
  const none = (await owner.get(`${base}/channels/${acc}/offers?cat=none`)).data;
  assert.ok(none.offers.some((o) => o.group === "Товари з EBox"));
  assert.ok(off.by_category[hc] > 0);
});

test("Prom так і не створив товар — «Prom не створив», а не вічне очікування; вибрали знову — відправляється ще раз", async () => {
  const r = await owner.post(`${base}/products`, { name: "Какао 200 г", sku: "4820000301105", sale_price: "120", purchase_price: "70", quantity: "3", unit: "pcs" });
  const cocoa = r.data.id;
  prom.state.later = true;
  await start({ add: [cocoa] });
  await reach("match");
  assert.equal((await exp("?q=какао")).items[0].prom, "processing");
  prom.state.later = false;
  prom.state.pending = null;                                            // Prom товар відкинув
  const done = await finish();                                          // чекали EXPORT_LOST_MS і закінчили з попередженням
  assert.equal(done.match.state, "warn");
  assert.match(done.match.detail, /Prom так і не створив: 1/);
  assert.equal((await exp("?q=какао")).items[0].prom, "missing");
  const st = await send({ add: [cocoa] });
  assert.match(st.save.detail, /додано: 1/);
  assert.equal(st.upload.state, "done");
  await sync();
  assert.equal((await row(cocoa)).prom, "sent");
});

test("категорії: нова категорія EBox стає групою Prom, перенесення, копія групи; пошук, видалення товару з EBox і захист посилань", async () => {
  // нова категорія EBox (без відправки) — на Prom групи ще немає; відправили товар у неї — Prom створює групу з файлу,
  // і далі EBox пише у файл той самий номер (без копії)
  let r = await owner.post(`${base}/categories`, { name: "Чайна лавка" });
  const shop = r.data.category.id;
  assert.equal(prom.state.groups.some((x) => x.name === "Чайна лавка"), false, "лише створили — на Prom нічого не йде");
  let st = await send({ add: [tea], category: shop });
  assert.match(st.save.detail, /у групу своєї категорії: 1/);
  assert.equal(st.match.state, "done", JSON.stringify(st.match));
  assert.equal(remote(tea).group.name, "Чайна лавка");
  const { url, xml } = await feed();
  assert.ok(xml.includes(`<category id="c${shop}">Чайна лавка</category>`), "категорія EBox — з номером EBox");
  assert.deepEqual((await cats(true)).filter((x) => x.path === "Чайна лавка").map((x) => x.id), [shop], "група Prom — та сама категорія, без копії");
  await send({ add: [tea], category: shop });                           // ще раз — та сама група, копії немає
  assert.equal(prom.state.groups.filter((x) => x.name === "Чайна лавка").length, 1);
  // підкатегорія: на Prom — підгрупа в групі «Чайна лавка»
  r = await owner.post(`${base}/categories`, { name: "Улун", parent_id: shop });
  st = await send({ add: [tea], category: r.data.category.id });
  const sub = prom.state.groups.find((x) => x.name === "Улун");
  assert.equal(prom.state.groups.find((x) => x.id === sub.parent_group_id).name, "Чайна лавка");
  // імпорт у кабінеті Prom не оновлює групу наявних товарів («Оновлювати тільки» без «Група») — EBox бачить, що товар
  // не в тій групі; вибрали його й відправили ще раз (після зміни налаштування на Prom) — переходить
  prom.state.keepGroups = true;
  st = await send({ add: [tea], category: shop });
  assert.equal(st.match.state, "warn", JSON.stringify(st.match));
  assert.equal((await row(tea)).group_wrong, true);
  prom.state.keepGroups = false;
  st = await send({ add: [tea] });                                      // «як у товарі» — та сама категорія, відправили ще раз
  assert.match(st.save.detail, /у групу своєї категорії: 1/);
  assert.equal(remote(tea).group.name, "Чайна лавка");
  assert.equal((await row(tea)).group_wrong, false);
  // зміна категорії в картці товару — EBox сам відправляє товар у нову групу («Керувати товарами з EBox»); категорію
  // з такою назвою створили в EBox — вона й група Prom одна пара
  const giftsNew = await owner.post(`${base}/categories`, { name: "Подарункові набори" });
  assert.equal(giftsNew.status, 200, JSON.stringify(giftsNew.data));
  await cats(true);
  const gifts = await catId("Подарункові набори");
  assert.equal(gifts, giftsNew.data.category.id);
  r = await owner.post(`${base}/products/${tea}/edit`, { name: "Чай чорний «Цейлон» & м'ята", sku: "4820000301011", sale_price: "95", purchase_price: "40", quantity: "7", unit: "pcs",
    description: "Листовий чай.\n\nЗаварювати 3–5 хв <95°C>.", category_id: String(gifts) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await exp()).export.pending, 1);
  // Prom не впізнав групу з кабінету (зробив копію) — EBox показує це біля товару й у кроках
  prom.state.strictExt = true;
  st = await send({});
  prom.state.strictExt = false;
  assert.equal(st.match.state, "warn", JSON.stringify(st.match));
  assert.match(st.match.detail, /не в ту групу: [12]/);         // і печиво: вигаданий Prom оновлює групу всім товарам файлу
  const rw = await row(tea);
  assert.equal(rw.group_wrong, true);
  assert.equal(rw.group_on_prom, "Подарункові набори");
  await send({ add: [tea], category: shop });                           // назад у «Чайна лавка»
  // Prom оновлює лише змінені товари — переставлені в кабінеті в іншу групу без потреби не чіпаються
  assert.equal(prom.state.importBodies.at(-1).force_update, false);
  assert.ok((await exp()).export.import.result.raw.includes("SUCCESS"));     // відповідь Prom видно у вікні
  assert.equal((await exp()).export.pending, 0);
  // товари категорії в каталозі EBox — з підкатегоріями
  const inShop = (await owner.get(`${base}/products/rows?cat=${shop}`)).data.rows.map((x) => x.id);
  assert.deepEqual(inShop, [tea]);
  // фільтри: назва (усі слова, будь-який порядок), ціна від / до, дата додавання, сортування
  const ids = async (qs) => (await owner.get(`${base}/products/rows?${qs}`)).data.rows.map((x) => x.id);
  assert.deepEqual(await ids(`name=${encodeURIComponent("цейлон ЧАЙ")}`), [tea]);
  assert.deepEqual(await ids("name=nothing-like-this"), []);
  assert.ok((await ids("price_from=95&price_to=95")).includes(tea));
  assert.ok(!(await ids("price_from=95.01")).includes(tea));
  assert.ok(!(await ids("date_to=2000-01-01")).includes(tea));
  const all = await ids("");
  const asc = await ids("sort=price_asc"), desc = await ids("sort=price_desc");
  assert.equal(asc.length, all.length);
  assert.deepEqual(new Set(asc), new Set(all));
  assert.notDeepEqual(asc, desc);
  assert.deepEqual(await ids("sort=old"), [...(await ids("sort=new"))].reverse());
  // видалили категорію — її підкатегорії й товари переходять на рівень вище
  r = await owner.del(`${base}/categories/${shop}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await row(tea)).category_id, null);
  assert.equal(r.data.categories.find((x) => x.name === "Улун").depth, 0);
  // товар видалили з EBox — з Prom він теж зникає
  r = await owner.post(`${base}/products/${cookie}/delete`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (let i = 0; i < 50 && remote(cookie).status !== "deleted"; i++) await new Promise((res) => setTimeout(res, 50));
  assert.equal(remote(cookie).status, "deleted");
  // чужий токен, фото товару, що не вигружається, — 404
  assert.equal((await fetch(url.replace(/[a-f0-9]{40}/, "0".repeat(40)))).status, 404);
  const pic = parseFeed(xml).find((x) => x.id === `EB${tea}`).pictures[0];
  assert.equal((await fetch(pic.replace(/img\/\d+/, "img/99999"))).status, 404);
  const log = (await owner.get(`${base}/logs`)).data;
  assert.ok(JSON.stringify(log).includes("Вигрузка товарів на Prom"), JSON.stringify(log).slice(0, 300));
});

test("Prom ще виконує попередній імпорт — не помилка: EBox чекає й відправляє сам", async () => {
  const r = await owner.post(`${base}/products`, { name: "Чай зелений 100 г", sku: "4820000301112", sale_price: "99", purchase_price: "50", quantity: "5", unit: "pcs" });
  const green = r.data.id;
  prom.state.busy = 2;                                                  // Prom двічі відповідає «обмеження на одночасні імпорти»
  const before = prom.state.imports.length;
  await start({ add: [green] });
  const up = await reach("upload");
  for (let i = 0; i < 100 && !/попередній імпорт/.test((await job()).steps.find((x) => x.key === "upload").detail); i++) await new Promise((res) => setTimeout(res, 20));
  assert.match((await job()).steps.find((x) => x.key === "upload").detail, /Prom ще виконує попередній імпорт/);
  assert.equal(up.key, "upload");
  assert.equal((await exp()).export.import.error, "", "це не помилка");
  const st = await finish();
  assert.equal(st.upload.state, "done");
  assert.equal(prom.state.imports.length, before + 1);
  assert.equal(prom.state.busy, 0);
  assert.equal((await row(green)).prom, "sent");
});

test("товари Prom: відкрили список — EBox звіряє з Prom, і товарів, яких там уже немає, не показує", async () => {
  const list = async (fresh) => (await owner.get(`${base}/channels/${acc}/offers${fresh ? "?fresh=1" : ""}`)).data;
  // товар, створений у кабінеті Prom, — EBox його бачить
  const src = prom.state.products[0];
  prom.state.products.push({ ...src, id: 1777001, _fileId: undefined, external_id: "", sku: "OIL-5100", name: "Моторна олива 5100 10W-40 (1 л)", date_modified: new Date().toISOString() });
  const shown = await list(true);
  const victim = shown.offers.find((o) => o.remote_id === "1777001");
  assert.ok(victim, "товар Prom у списку");
  // товар видалили в кабінеті Prom (EBox ще не знає: повний список — раз на кілька годин)
  prom.state.products = prom.state.products.filter((x) => String(x.id) !== String(victim.remote_id));
  assert.ok((await list(false)).offers.some((o) => o.id === victim.id), "без звірки — ще в списку");
  const fresh = await list(true);
  assert.ok(fresh.verify && !fresh.verify.error, JSON.stringify(fresh.verify));
  assert.ok(!fresh.offers.some((o) => o.id === victim.id), "звірили з Prom — товару немає");
  assert.equal(fresh.counts.all, shown.counts.all - 1);
});

test("нова категорія: Prom не створив групу з імпортом — EBox так і каже; дії з вибраними товарами Prom", async () => {
  const r = await owner.post(`${base}/products`, { name: "Чай пуер 100 г", sku: "4820000301129", sale_price: "150", purchase_price: "80", quantity: "4", unit: "pcs" });
  const c = await owner.post(`${base}/categories`, { name: "Пуер" });
  prom.state.noNewGroups = true;
  const st = await send({ add: [r.data.id], category: c.data.category.id });
  prom.state.noNewGroups = false;
  assert.equal(st.match.state, "warn");
  assert.match(st.match.detail, /Prom не створив групу «Пуер»/);
  // вкладка «Товари Prom»: вибрані — перенести в категорію (товар EBox іде в її групу) чи видалити з Prom
  const offers = (await owner.get(`${base}/channels/${acc}/offers`)).data.offers;
  const pu = offers.find((o) => o.product?.id === r.data.id);
  const honeyOffer = offers.find((o) => o.remote_id === "1500103");
  assert.equal(pu.mine, true);
  assert.equal(honeyOffer.mine, false);
  const gifts = await catId("Подарункові набори");
  let b = await owner.post(`${base}/channels/${acc}/offers/bulk`, { ids: [pu.id], action: "category", category: gifts });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  await finish();
  assert.equal(remote(r.data.id).group.name, "Подарункові набори");
  assert.equal((await owner.post(`${base}/channels/${acc}/offers/bulk`, { ids: [honeyOffer.id], action: "delete" })).status, 400, "мед був на Prom до EBox");
  b = await owner.post(`${base}/channels/${acc}/offers/bulk`, { ids: [pu.id, honeyOffer.id], action: "delete" });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  const del = await finish();
  assert.match(del.delete.detail, /видалено: 1/);
  assert.equal(remote(r.data.id).status, "deleted");
  // закрита картка відправлення більше не показується
  assert.ok(await job());
  await owner.post(`${base}/channels/${acc}/export/job/dismiss`);
  assert.equal(await job(), null);
});

test("характеристики товару — як на Prom: <param> у файлі, змінили — EBox відправляє сам; артикул теж", async () => {
  const body = { name: "Чай чорний «Цейлон» & м'ята", sku: "4820000301011", sale_price: "95", purchase_price: "40", quantity: "7", unit: "pcs", description: "Листовий чай." };
  let r = await owner.post(`${base}/products/${tea}/edit`, { ...body, params: JSON.stringify([["Вага", "100 г"], ["", ""]]) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await owner.post(`${base}/products/${tea}/edit`, { ...body, params: JSON.stringify([["Вага", ""]]) })).status, 400, "без значення — ні");
  assert.equal((await owner.post(`${base}/products/${tea}/edit`, { ...body, params: JSON.stringify([["Вага", "1"], ["вага", "2"]]) })).status, 400, "двічі — ні");
  assert.equal((await exp()).export.pending, 1);
  let st = await send({});
  assert.equal(st.upload.state, "done");
  assert.ok((await feed()).xml.includes('<param name="Вага">100 г</param>'));
  // підказки назв і значень для інших товарів
  const names = (await owner.get(`${base}/products/param-names`)).data.names;
  assert.deepEqual(names[0], { name: "Вага", sections: [""], values: ["100 г"] });
  // змінили артикул — на Prom теж (vendorCode)
  r = await owner.post(`${base}/products/${tea}/edit`, { ...body, sku: "4820000309999", params: JSON.stringify([["Вага", "100 г"]]) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  st = await send({});
  assert.equal(remote(tea).sku, "4820000309999");
  // свій код товару — на Prom замість артикула («Код товару»); повтор коду в іншого товару — ні
  r = await owner.post(`${base}/products/${tea}/edit`, { ...body, sku: "4820000309999", code: "TEA-100", params: JSON.stringify([["Вага", "100 г"]]) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok((await feed()).xml.includes("<vendorCode>TEA-100</vendorCode>"));
  st = await send({});
  assert.equal(remote(tea).sku, "TEA-100");
  const other = (await owner.get(`${base}/products/rows`)).data.rows.find((x) => x.id !== tea);
  r = await owner.post(`${base}/products/${other.id}/edit`, { ...other.form, code: "TEA-100" });
  assert.equal(r.status, 400);
  assert.match(r.data.errors.code[0], /TEA-100/);
  // додаткова ціна: на Prom — вона (за замовчуванням підключення вивантажує її), у магазині — ціна продажу
  const teaBody = { ...body, sku: "4820000309999", code: "TEA-100", params: JSON.stringify([["Вага", "100 г"]]) };
  r = await owner.post(`${base}/products/${tea}/edit`, { ...teaBody, market_same: false, market_price: "" });
  assert.equal(r.status, 200, "додаткова ціна не обов'язкова: порожня — така сама, як основна");
  assert.equal((await owner.get(`${base}/products/rows`)).data.rows.find((x) => x.id === tea).form.market_same, true);
  r = await owner.post(`${base}/products/${tea}/edit`, { ...teaBody, market_same: false, market_price: "4", market_currency: "USD" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rate = Number((await owner.get(`${base}/ctx`)).data.store.rate);
  const usd = (4 * rate).toFixed(2);
  assert.ok((await feed()).xml.includes(`<price>${usd}</price>`), "на Prom — додаткова ціна в гривнях за курсом");
  const row = (await owner.get(`${base}/products/rows`)).data.rows.find((x) => x.id === tea);
  assert.match(row.sale.uah, /^95,00/, "у магазині — основна ціна");
  assert.ok(row.market && row.form.market_same === false && row.form.market_currency === "USD");
  // підключення вивантажує ціну продажу
  const accRow = (await owner.get(`${base}/channels`)).data.accounts.find((x) => x.id === acc);
  assert.equal(accRow.price_kind, "market");
  r = await owner.post(`${base}/channels`, { id: acc, kind: "prom", route_mode: accRow.route_mode, store_id: accRow.store_id, manage: accRow.manage, price_kind: "main" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok((await feed()).xml.includes("<price>95.00</price>"), "на Prom — ціна продажу");
  // у магазині (кошик) — завжди основна
  assert.equal((await owner.get(`${base}/products/cart?ids=${tea}`)).data.items[0].price, "95.00", "у кошику — основна ціна");
  // з вікна «Товари» — знову додаткова; ціна в списку товарів EBox — та, що піде на Prom
  r = await owner.post(`${base}/channels/${acc}/price-kind`, { price_kind: "market" });
  assert.equal(r.data.price_kind, "market");
  assert.ok((await feed()).xml.includes(`<price>${usd}</price>`));
  assert.equal((await owner.get(`${base}/channels`)).data.accounts.find((x) => x.id === acc).price_kind, "market");
  // акція: на яку ціну — основну (магазин), додаткову (майданчики) чи обидві (лише коли додаткова така сама, як основна)
  const own = { ...teaBody, market_same: false, market_price: "4", market_currency: "USD" };
  r = await owner.post(`${base}/products/${tea}/edit`, { ...own, promo_mode: "percent", promo_value: "10", promo_scope: "both" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await owner.get(`${base}/products/rows`)).data.rows.find((x) => x.id === tea).form.promo_scope, "main", "окрема додаткова — «обидві» стають «основну»");
  r = await owner.post(`${base}/products/${tea}/edit`, { ...teaBody, market_same: true, promo_mode: "percent", promo_value: "10", promo_scope: "market" });
  assert.equal((await owner.get(`${base}/products/rows`)).data.rows.find((x) => x.id === tea).form.promo_scope, "both", "ціни однакові — лише «обидві»");
  r = await owner.post(`${base}/products/${tea}/edit`, { ...own, promo_mode: "percent", promo_value: "10", promo_scope: "market" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const disc = (4 * rate * 0.9).toFixed(2);
  let xml = (await feed()).xml;
  assert.ok(xml.includes(`<price>${disc}</price>`) && xml.includes(`<oldprice>${usd}</oldprice>`), "на Prom — акція на додаткову");
  assert.equal((await owner.get(`${base}/products/cart?ids=${tea}`)).data.items[0].price, "95.00", "у магазині акції немає");
  let trow = (await owner.get(`${base}/products/rows`)).data.rows.find((x) => x.id === tea);
  assert.ok(trow.market_promo && trow.promo === null && trow.form.promo_scope === "market");
  // акційна ціна на додаткову — у її валюті й нижча за неї
  r = await owner.post(`${base}/products/${tea}/edit`, { ...own, promo_mode: "price", promo_value: "5", promo_scope: "market" });
  assert.equal(r.status, 400, "акційна ціна вища за додаткову");
  r = await owner.post(`${base}/products/${tea}/edit`, { ...own, promo_mode: "percent", promo_value: "10", promo_scope: "main" });
  assert.equal((await owner.get(`${base}/products/cart?ids=${tea}`)).data.items[0].price, "85.50", "у магазині — акція на основну");
  xml = (await feed()).xml;
  assert.ok(xml.includes(`<price>${usd}</price>`) && !xml.includes("<oldprice>"), "на Prom акції немає");
  // обидві — з однаковими цінами: і в магазині, і на Prom
  r = await owner.post(`${base}/products/${tea}/edit`, { ...teaBody, market_same: true, promo_mode: "percent", promo_value: "10", promo_scope: "both" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await owner.get(`${base}/products/cart?ids=${tea}`)).data.items[0].price, "85.50");
  assert.ok((await feed()).xml.includes("<price>85.50</price>"));
  // «така сама» без акції — знову одна ціна
  r = await owner.post(`${base}/products/${tea}/edit`, { ...teaBody, market_same: true });
  assert.ok((await feed()).xml.includes("<price>95.00</price>"));
});
