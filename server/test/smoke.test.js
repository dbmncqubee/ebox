// Наскрізна перевірка API: реєстрація → магазин → товари → продаж → повернення → документи запасів → учасники → Excel → XML ПРРО.
// Запуск: npm test (окрема тимчасова SQLite-база, підписка вимкнена).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 5600 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-test-"));
let srv;

class Client {
  constructor() { this.cookie = ""; }
  async req(method, url, body, { form } = {}) {
    const headers = { "X-Requested-With": "fetch", Cookie: this.cookie };
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers, body: payload, redirect: "manual" });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    const type = res.headers.get("content-type") || "";
    const data = type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data };
  }
  get(u) { return this.req("GET", u); }
  post(u, b, o) { return this.req("POST", u, b ?? {}, o); }
}

before(async () => {
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "", DESKTOP_UPLOAD_TOKEN: "upload-secret" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  srv.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start: " + log);
});
after(async () => { if (srv && srv.exitCode === null) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; } fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const owner = new Client(), cashier = new Client();
let store, store2, p1, p2, recipe, saleId;

test("реєстрація і вхід", async () => {
  let r = await owner.post("/api/auth/register", { first_name: "Іван", last_name: "Петренко", username: "ivan.p", email: "ivan@example.com", password: "password1", password2: "password1" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await cashier.post("/api/auth/register", { first_name: "Олена", last_name: "Коваль", username: "olena", email: "olena@example.com", password: "password1", password2: "password1" });
  assert.equal(r.status, 200);
  r = await owner.post("/api/auth/register", { first_name: "", last_name: "x", username: "ab", email: "bad", password: "1", password2: "2" });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.username && r.data.errors.email);
  const me = await owner.get("/api/me");
  assert.equal(me.data.user.username, "ivan.p");
});

test("магазин і мережа", async () => {
  let r = await owner.post("/api/stores", { name: "Кава на розі", address: "Київ" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get("/api/stores");
  store = r.data.stores[0].id;
  const net = r.data.networks[0].id;
  r = await owner.post("/api/stores", { name: "Кава 2", address: "Львів", network_id: String(net) });
  assert.equal(r.status, 200);
  r = await owner.get("/api/stores");
  store2 = r.data.stores.find((s) => s.name === "Кава 2").id;
  const ctx = await owner.get(`/api/stores/${store}/ctx`);
  assert.equal(ctx.data.network.is_chain, true);
  assert.equal(ctx.data.is_owner, true);
});

test("товари: створення, конфлікт артикула, виріб", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.post(`${base}/products`, { name: "Кава мелена", purchase_price: "100", sale_price: "189", quantity: "10", unit: "kg", min_stock: "1" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  p1 = r.data.id;
  r = await owner.post(`${base}/products`, { name: "Молоко", purchase_price: "30", sale_price: "45", quantity: "20", unit: "l", sku: "4820000000001" });
  p2 = r.data.id;
  r = await owner.post(`${base}/products`, { name: "Дубль", sale_price: "1", sku: "4820000000001" });
  assert.equal(r.status, 409);
  assert.equal(r.data.conflict.name, "Молоко");
  r = await owner.post(`${base}/products`, { name: "Капучино", kind: "recipe", sale_price: "60", unit: "portion",
    recipe: JSON.stringify([{ id: p1, qty: "0.018" }, { id: p2, qty: "0.15" }]) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  recipe = r.data.id;
  r = await owner.get(`${base}/products/rows?meta=1`);
  assert.equal(r.data.total, 3);
  const cap = r.data.rows.find((x) => x.id === recipe);
  assert.equal(cap.is_recipe, true);
  assert.equal(cap.qty, "133");          // min(10/0.018=555, 20/0.15=133)
  assert.equal(cap.purchase.uah, "6,30 ₴");   // 1.80 + 4.50
  r = await owner.get(`${base}/products/rows?q=${encodeURIComponent("vjkjrj")}`);   // «молоко» в англ. розкладці
  assert.equal(r.data.total, 1);
  r = await owner.get(`${base}/products/rows?q=4820000000001&scan=1`);
  assert.equal(r.data.sku_id, p2);
  r = await owner.post(`${base}/products/${p2}/edit`, { name: "Молоко 2,5%", purchase_price: "32", sale_price: "45", quantity: "20", unit: "l", sku: "4820000000001", min_stock: "2" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

test("продаж, бонуси, чек, повернення", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.post(`${base}/bonus`, { enabled: true, mode: "percent", value: "5", min_total: "0", max: "0" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: recipe, qty: 2 }, { id: p1, qty: "0.5" }], cash_given: "300", phone: "0671234567", customer_name: "Шевченко Тарас" , dry_run: true });
  assert.equal(r.data.due, "214.50");
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: recipe, qty: 2 }, { id: p1, qty: "0.5" }], cash_given: "300", phone: "0671234567", customer_name: "Шевченко Тарас" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  saleId = r.data.receipt_id;
  assert.match(r.data.message, /Решта|решта|85,50/);
  r = await owner.get(`${base}/receipts/${saleId}`);
  assert.match(r.data.html, /Капучино/);
  assert.match(r.data.html, /РЕШТА/);
  r = await owner.get(`${base}/customers/lookup?phone=067 123 45 67`);
  assert.equal(r.data.found, true);
  assert.equal(r.data.bonus, "10.73");
  r = await owner.get(`${base}/products/rows?ids=${p1}`);
  assert.equal(r.data.rows[0].qty, "9.464");    // 10 − 0.036 − 0.5
  r = await owner.get(`${base}/returns/lookup?number=1`);
  assert.equal(r.data.lines.length, 2);
  r = await owner.post(`${base}/returns`, { receipt_id: saleId, items: [{ idx: 0, qty: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get(`${base}/reports?period=today`);
  assert.equal(r.data.summary.count, 1);
  assert.equal(r.data.summary.returns_count, 1);
  assert.equal(r.data.summary.revenue, "154,50 ₴");
  r = await owner.post(`${base}/sell`, { payment: "card", items: [{ id: p2, qty: 1000 }] });
  assert.equal(r.status, 400);
});

test("рух товару: прихід, списання, перегляд документа", async () => {
  const base = `/api/stores/${store}`;
  const ctx = await owner.get(`${base}/ctx`);
  const wh = ctx.data.warehouses[0].id;
  let r = await owner.post(`${base}/stock`, { kind: "income", warehouse_id: wh, reason: "", lines: [{ id: p2, qty: "5" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.post(`${base}/stock`, { kind: "writeoff", warehouse_id: wh, reason: "", lines: [{ id: p2, qty: "1" }] });
  assert.equal(r.status, 400);                                  // списання без причини
  assert.ok(r.data.errors.comment);
  r = await owner.get(`${base}/stock?kind=income`);
  assert.equal(r.data.docs.length, 1);
  r = await owner.get(`${base}/stock/${r.data.docs[0].id}`);
  assert.equal(r.data.doc.lines.length, 1);
  assert.equal(r.data.doc.lines[0].qty, "5");
});

test("учасники, права, склади, журнал", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.post(`${base}/members`, { username: "@olena" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const m = r.data.members.find((x) => !x.owner);
  r = await cashier.post(`${base}/products`, { name: "X" });
  assert.equal(r.status, 403);
  r = await owner.post(`${base}/members/${m.id}`, { perms: { ...m.perms, product_add: true } });
  assert.equal(r.data.members.find((x) => !x.owner).perms.product_add, true);
  r = await owner.post(`${base}/customers`, { phone: "0501112233", name: "Коваленко Марія", note: "" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.post(`${base}/customers`, { phone: "", name: "Без телефону" });
  assert.equal(r.status, 400);
  r = await owner.get(`${base}/customers/lookup?phone=050 111 22 33`);
  assert.equal(r.data.found, true);
  r = await owner.post(`${base}/warehouses`, { name: "Склад центр", stores: [store, store2] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.warehouses[0].stores.length, 2);
  // склади — окремим розділом: склад двох магазинів мережі — у списку один раз
  r = await owner.get("/api/warehouses");
  assert.equal(r.status, 200);
  assert.equal(r.data.warehouses.filter((w) => w.name === "Склад центр").length, 1);
  const shared = r.data.warehouses.find((w) => w.name === "Склад центр");
  assert.equal(shared.stores.length, 2);
  assert.ok(shared.manage_via);
  r = await cashier.get("/api/warehouses");
  assert.equal(r.data.warehouses.length, 0, "без права «Склади» касир складів не бачить");
  r = await owner.get(`${base}/logs`);
  assert.ok(r.data.entries.length > 5);
  assert.ok(r.data.entries.every((e) => !e.text.startsWith("log.")));
});

test("таблиці Excel: вивантаження і завантаження", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.get(`${base}/products/export`);
  assert.equal(r.status, 200);
  const form = new FormData();
  form.append("file", new Blob([r.data]), "products.xlsx");
  r = await owner.post(`${base}/products/import`, undefined, { form });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.needs_choice, true);
  const form2 = new FormData();
  form2.append("file", new Blob([(await owner.get(`${base}/products/export`)).data]), "products.xlsx");
  form2.append("action", "replace");
  form2.append("selected", r.data.conflicts.map((c) => c.sku).join(","));
  r = await owner.post(`${base}/products/import`, undefined, { form: form2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.message, /оновлено 3/);
  // додаткова ціна в таблиці: своя — число й валюта; порожньо — така сама, як основна
  const p0 = (await owner.get(`${base}/products/rows`)).data.rows[0];
  await owner.post(`${base}/products/${p0.id}/edit`, { ...p0.form, market_same: false, market_price: "77.5", market_currency: "UAH" });
  const xbuf = (await owner.get(`${base}/products/export`)).data;
  const ExcelJS = (await import("exceljs")).default;
  const wbx = new ExcelJS.Workbook(); await wbx.xlsx.load(xbuf);
  const wsx = wbx.worksheets[0];
  let mcol = 0; wsx.getRow(1).eachCell((c, i) => { if (c.value === "Додаткова ціна") mcol = i; });
  assert.ok(mcol, "колонка «Додаткова ціна»");
  const vals = []; for (let i = 2; i <= wsx.rowCount; i++) vals.push(wsx.getRow(i).getCell(mcol).value);
  assert.ok(vals.includes(77.5) && vals.includes(null), "своя — число, решта — порожньо");
  // завантажили з порожньою клітинкою — знову «така сама»
  for (let i = 2; i <= wsx.rowCount; i++) wsx.getRow(i).getCell(mcol).value = null;
  const form3 = new FormData();
  form3.append("file", new Blob([await wbx.xlsx.writeBuffer()]), "products.xlsx");
  form3.append("action", "replace");
  form3.append("selected", (await owner.get(`${base}/products/rows`)).data.rows.map((x) => x.sku).join(","));
  r = await owner.post(`${base}/products/import`, undefined, { form: form3 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await owner.get(`${base}/products/rows`)).data.rows.find((x) => x.id === p0.id).market, null);
  r = await owner.get(`${base}/customers/export`);
  assert.equal(r.status, 200);
});

test("таблиці: категорії з підкатегоріями, характеристики, постачальник, акція й фото-оригінали в ZIP", async () => {
  const ExcelJS = (await import("exceljs")).default;
  const base = `/api/stores/${store}`;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  // фото першому товару — потім воно має повернутися з архіву тим самим файлом
  const pf = new FormData();
  pf.append("photos", new Blob([png], { type: "image/png" }), "a.png");
  let r = await owner.post(`${base}/products/${p1}/photos`, undefined, { form: pf });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // таблиця: категорія «Кава й чай / Мелена / Арабіка» (нова, з підкатегоріями), характеристики, постачальник, акція
  r = await owner.get(`${base}/products/export`);
  assert.equal(r.status, 200);
  const zip = r.data;
  assert.equal(zip.subarray(0, 2).toString("latin1"), "PK");
  const wb = new ExcelJS.Workbook();
  const unzipper = (await import("unzipper")).default;
  const dir = await unzipper.Open.buffer(zip);
  const sheet = dir.files.find((f) => f.path.endsWith(".xlsx"));
  assert.ok(sheet && dir.files.some((f) => /^фото\/.+\/1\.png$/.test(f.path)), dir.files.map((f) => f.path).join(","));
  await wb.xlsx.load(await sheet.buffer());
  const ws = wb.worksheets[0];
  const col = (name) => { let c = 0; ws.getRow(1).eachCell((cell, i) => { if (cell.value === name) c = i; }); assert.ok(c, name); return c; };
  let row = 0;
  for (let i = 2; i <= ws.rowCount; i++) if (String(ws.getRow(i).getCell(col("Фото")).value || "").includes("/1.png")) row = i;
  assert.ok(row);
  const sku = String(ws.getRow(row).getCell(col("Артикул")).value);
  ws.getRow(row).getCell(col("Категорія")).value = "Кава й чай / Мелена / Арабіка";
  ws.getRow(row).getCell(col("Характеристики")).value = "Об'єм: 250 г\nПомел: середній";
  ws.getRow(row).getCell(col("Постачальник")).value = "ТОВ «Зерно»";
  ws.getRow(row).getCell(col("Акція: знижка, %")).value = 10;
  ws.getRow(row).getCell(col("Бонуси за товар")).value = "5%";
  ws.getRow(row).getCell(col("Код товару")).value = "KAVA-250";
  const edited = Buffer.from(await wb.xlsx.writeBuffer());
  const send = async (buf, name) => {
    const f = new FormData();
    f.append("file", new Blob([buf]), name);
    let x = await owner.post(`${base}/products/import`, undefined, { form: f });
    assert.equal(x.status, 200, JSON.stringify(x.data));
    const f2 = new FormData();
    f2.append("file", new Blob([buf]), name);
    f2.append("action", "replace");
    f2.append("selected", x.data.conflicts.map((c) => c.sku).join(","));
    x = await owner.post(`${base}/products/import`, undefined, { form: f2 });
    assert.equal(x.status, 200, JSON.stringify(x.data));
    return x.data.message;
  };
  const msg = await send(edited, "products.xlsx");
  assert.match(msg, /нових категорій 3/);
  r = await owner.get(`${base}/categories`);
  assert.ok(r.data.categories.some((c) => c.path === "Кава й чай / Мелена / Арабіка"));
  r = await owner.get(`${base}/products/rows?q=${sku}`);
  const prod = r.data.rows.find((x) => x.sku === sku);
  assert.deepEqual(prod.params, [["Об'єм", "250 г"], ["Помел", "середній"]]);
  assert.equal(prod.code, "KAVA-250", "код товару з таблиці");
  // пошук і за кодом товару
  assert.ok((await owner.get(`${base}/products/rows?q=kava-250`)).data.rows.some((x) => x.id === prod.id));
  // сама таблиця без архіву фото не чіпає
  r = await owner.get(`${base}/products/${p1}/photos`);
  assert.equal(r.data.photos.length, 1);
  // той самий ZIP назад: фото заміняються файлами з архіву (не дублюються), категорія та сама — нових немає
  const zip2 = (await owner.get(`${base}/products/export`)).data;
  {
    const d2 = await unzipper.Open.buffer(zip2), wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(await d2.files.find((f) => f.path.endsWith(".xlsx")).buffer());
    const ws2 = wb2.worksheets[0];
    let codeCol = 0; ws2.getRow(1).eachCell((c, i) => { if (c.value === "Код товару") codeCol = i; });
    let found = false; for (let i = 2; i <= ws2.rowCount; i++) if (ws2.getRow(i).getCell(codeCol).value === "KAVA-250") found = true;
    assert.ok(found, "код товару — у вивантаженій таблиці");
  }
  const msg2 = await send(zip2, "products.zip");
  assert.doesNotMatch(msg2, /нових категорій/);
  assert.match(msg2, /фото додано/);
  r = await owner.get(`${base}/products/${p1}/photos`);
  assert.equal(r.data.photos.length, 1);
  const back = await owner.get(r.data.photos[0].url);
  assert.ok(back.data.equals(png));
});

test("підакцизний товар: УКТЗЕД, акцизні марки в продажу й поверненні", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.post(`${base}/products`, { name: "Горілка 0,5", sale_price: "200", quantity: "5", unit: "pcs", excise: true });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.uktzed, "без УКТЗЕД підакцизний не зберігається");
  r = await owner.post(`${base}/products`, { name: "Горілка 0,5", sale_price: "200", quantity: "5", unit: "l", excise: true, uktzed: "2208601100" });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.excise, "підакцизний — лише поштучно");
  r = await owner.post(`${base}/products`, { name: "Горілка 0,5", sale_price: "200", quantity: "5", unit: "pcs", excise: true, uktzed: "123" });
  assert.ok(r.data.errors.uktzed, "неправильний код УКТЗЕД");
  r = await owner.post(`${base}/products`, { name: "Молоко", sale_price: "40", quantity: "5", unit: "pcs", excise: true, uktzed: "0401101000" });
  assert.ok(r.data.errors.uktzed, "код не з переліку підакцизних");
  // пальне — підакцизне, але без марок: у літрах, продаж без сканування марки
  r = await owner.post(`${base}/products`, { name: "Бензин А-95", sale_price: "58", quantity: "100", unit: "l", excise: true, uktzed: "2710 12 41 35" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: r.data.id, qty: 10.5 }] });
  assert.equal(r.status, 200, "пальне без марок: " + JSON.stringify(r.data));
  r = await owner.post(`${base}/products`, { name: "Горілка 0,5", sale_price: "200", quantity: "5", unit: "pcs", excise: true, uktzed: "2208 60 11 00" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const vodka = r.data.id;
  r = await owner.get(`${base}/products/rows?ids=${vodka}`);
  assert.equal(r.data.rows[0].form.uktzed, "2208601100");
  assert.equal(r.data.rows[0].cart.excise, true);

  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: vodka, qty: 2, excise: ["AAAB123456"] }] });
  assert.equal(r.status, 400, "марок менше, ніж пляшок");
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: vodka, qty: 2, excise: ["AAAB123456", "aaab 123456"] }] });
  assert.equal(r.status, 400, "та сама марка двічі");
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: vodka, qty: 2, excise: ["AAAB123456", "AAAB123457"] }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const sold = r.data.receipt_id;
  r = await owner.get(`${base}/receipts/${sold}`);
  assert.match(r.data.html, /УКТЗЕД 2208601100/);
  assert.match(r.data.html, /AAAB123457/);
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: vodka, qty: 1, excise: ["AAAB123457"] }] });
  assert.equal(r.status, 400, "продану марку вдруге не приймаємо");
  assert.match(r.data.error, /уже продано/);

  const rcNum = (await owner.get(`${base}/reports?period=today`)).data.rows.find((x) => x.id === sold)?.number;
  r = await owner.get(`${base}/returns/lookup?number=${rcNum}`);
  assert.deepEqual(r.data.lines[0].excise, ["AAAB123456", "AAAB123457"]);
  r = await owner.post(`${base}/returns`, { receipt_id: sold, items: [{ idx: 0, qty: 1, excise: ["AAAB123457"] }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get(`${base}/returns/lookup?number=${rcNum}`);
  assert.deepEqual(r.data.lines[0].excise, ["AAAB123456"], "повернена марка — не серед доступних");
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: vodka, qty: 1, excise: ["AAAB123457"] }] });
  assert.equal(r.status, 200, "повернену марку можна продати знову: " + JSON.stringify(r.data));
  // у чеку — роздрібний акциз окремим рядком і літера Д біля суми
  r = await owner.get(`${base}/receipts/${r.data.receipt_id}`);
  assert.match(r.data.html, /Акцизний податок Д 5%/);
  assert.match(r.data.html, /9,52/, "200 × 5 / 105 = 9,52");
  assert.match(r.data.html, /Без ПДВ/, "не платник ПДВ — позначка «Без ПДВ»");

  // платник ПДВ (налаштування «Податки»): літери А + Д у рядку, ПДВ 20% окремим рядком; ставка товару — своя
  r = await owner.post(`${base}/excise`, { vat_payer: true, vat_rate: "20", retail_excise: true, alc_limit: false, alc_from: "08:00", alc_to: "22:00" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: vodka, qty: 1, excise: ["AAAB123460"] }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get(`${base}/receipts/${r.data.receipt_id}`);
  assert.match(r.data.html, /200,00 АД/);
  assert.match(r.data.html, /ПДВ А 20%/);
  assert.match(r.data.html, /31,75/, "(200 − 9,52) × 20 / 120 = 31,75");
  r = await owner.post(`${base}/excise`, { vat_payer: false, vat_rate: "20", retail_excise: true, alc_limit: false, alc_from: "08:00", alc_to: "22:00" });
  assert.equal(r.status, 200);

  r = await owner.post(`${base}/products`, { name: "Горілка 0,5 мін", sale_price: "120", quantity: "5", unit: "pcs", excise: true, uktzed: "2208601100" });
  const cheap = r.data.id;

  // години продажу алкоголю: поза дозволеним часом — ні в кошик, ні в чек
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Kyiv" }));
  const hh = (h) => String((now.getHours() + h + 24) % 24).padStart(2, "0") + ":00";
  r = await owner.post(`${base}/excise`, { retail_excise: true, alc_limit: true, alc_from: hh(1), alc_to: hh(2) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: cheap, qty: 1, excise: ["AAAB999002"] }] });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /лише з/);
  r = await owner.post(`${base}/excise`, { retail_excise: true, alc_limit: false, alc_from: "08:00", alc_to: "22:00" });
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: cheap, qty: 1, excise: ["AAAB999002"] }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

test("вагові штрихкоди: налаштування, код на вагах, скан етикетки, продаж", async () => {
  const { eanCheck, parseScale, scaleCfg, sampleCode, buildScaleCode } = await import("../../shared/scale.js");
  const base = `/api/stores/${store}`;
  const ean = (d12) => d12 + eanCheck(d12);
  // розбір: префікс 1–3 цифри, код — решта, вага — 5 цифр у грамах, контрольна цифра
  const cfg = scaleCfg({ on: true, prefix: "22" });
  assert.equal(cfg.plu_len, 5);
  assert.equal(eanCheck("220001201234"), "5");
  assert.equal(eanCheck("482000012345"), "7", "EAN-13 відомого коду");
  assert.equal(parseScale("2200012012345", cfg).value, 1234);
  assert.equal(parseScale("2200012012345", cfg).plu, 12);
  assert.equal(parseScale("2200012012344", cfg).error, "check");
  assert.equal(parseScale("2100012012345", cfg), null, "інший префікс — не етикетка");
  const c27 = scaleCfg({ prefix: "27" });
  assert.deepEqual(parseScale(sampleCode(c27), c27).parts, ["27", "00012", "01234", sampleCode(c27)[12]]);
  assert.equal(parseScale(buildScaleCode(c27, 99999, 0.5, "kg"), c27).plu, 99999);
  assert.equal(buildScaleCode(c27, 100000, 0.5, "kg"), null, "код не вміщається в 5 цифр");
  assert.equal(scaleCfg({ prefix: "19" }).prefix, "22", "префікс лише 20–29");
  assert.equal(scaleCfg({ prefix: "abc" }).prefix, "22", "неправильний префікс — стандартний");

  // код на вагах: лише для кг / г, без повторів у мережі
  let r = await owner.post(`${base}/products`, { name: "Яблука Голден", sale_price: "45", quantity: "50", unit: "kg", plu: "12" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const apple = r.data.id;
  r = await owner.post(`${base}/products`, { name: "Груші", sale_price: "60", quantity: "20", unit: "kg", plu: "12" });
  assert.ok(r.data.errors?.plu, "код ваг двічі");
  r = await owner.post(`${base}/products`, { name: "Сир", sale_price: "420", quantity: "10", unit: "kg", plu: "abc" });
  assert.ok(r.data.errors?.plu, "код ваг — число");
  r = await owner.post(`${base}/products`, { name: "Хліб", sale_price: "30", quantity: "10", unit: "pcs", plu: "13" });
  assert.equal(r.status, 200);
  assert.equal((await owner.get(`${base}/products/rows?ids=${r.data.id}`)).data.rows[0].form.plu, "", "штучний товар — без коду ваг");
  // ваговий товар без коду — EBox призначає вільний сам
  r = await owner.post(`${base}/products`, { name: "Помідори", sale_price: "80", quantity: "10", unit: "kg" });
  const autoPlu = Number((await owner.get(`${base}/products/rows?ids=${r.data.id}`)).data.rows[0].form.plu);
  assert.ok(autoPlu > 0 && autoPlu !== 12, "код призначено й не зайнятий");
  // етикетка, яку друкує EBox: штрихкод з вагою розбирається назад у той самий товар і вагу
  assert.equal(buildScaleCode(cfg, 12, 1.234, "kg"), "2200012012345");
  assert.equal(buildScaleCode(cfg, 12, 120, "kg"), null, "120 кг не вміщається в 5 цифр");

  // ваги ввімкнено за замовчуванням; вимкнено — етикетка не розпізнається
  r = await owner.get(`${base}/scales`);
  assert.equal(r.data.cfg.on, true);
  assert.equal(r.data.cfg.prefix, "22");
  await owner.post(`${base}/scales`, { on: false, prefix: "22" });
  r = await owner.get(`${base}/products/rows?scan=1&q=2200012012345`);
  assert.equal(r.data.scale, undefined);
  r = await cashier.post(`${base}/scales`, { on: true, prefix: "22" });
  assert.equal(r.status, 403, "налаштування ваг — лише власник");
  r = await owner.post(`${base}/scales`, { on: true, prefix: "2a" });
  assert.ok(r.data.errors?.prefix, "префікс — лише цифри");
  r = await owner.post(`${base}/scales`, { on: true, prefix: "31" });
  assert.ok(r.data.errors?.prefix, "префікс — 20–29");
  r = await owner.post(`${base}/scales`, { on: true, prefix: "22" });
  assert.equal(r.status, 200);
  assert.ok((await owner.get(`${base}/scales`)).data.plu_count >= 2);

  // скан етикетки: товар у таблиці й вага для кошика
  r = await owner.get(`${base}/products/rows?scan=1&q=2200012012345`);
  assert.equal(r.data.scale.id, apple);
  assert.equal(r.data.scale.qty, 1.234);
  assert.equal(r.data.scale.total, "55,53 ₴");
  assert.equal(r.data.rows.length, 1);
  r = await owner.get(`${base}/products/rows?scan=1&q=${ean("220005700500")}`);
  assert.match(r.data.scale.error, /57/, "невідомий код ваг");
  r = await owner.get(`${base}/products/rows?scan=1&q=2200012012344`);
  assert.match(r.data.scale.error, /помилкою/);
  // продаж двох етикеток — один рядок чека з сумарною вагою; та сама етикетка двічі — ні
  const l1 = "2200012012345", l2 = ean("220001200500");
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: apple, qty: 1.234, label: l1 }, { id: apple, qty: 1.234, label: l1 }] });
  assert.equal(r.status, 400, "етикетка двічі");
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: apple, qty: 1, label: ean("220001300100") }] });
  assert.equal(r.status, 400, "етикетка іншого товару");
  r = await owner.post(`${base}/sell`, { payment: "cash", items: [{ id: apple, qty: 1.234, label: l1 }, { id: apple, qty: 0.5, label: l2 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get(`${base}/products/rows?ids=${apple}`);
  assert.equal(r.data.rows[0].form.quantity, "48.266");

  // вагові етикетки — окремі шаблони зі своїм основним
  r = await owner.post(`${base}/print/labels`, { weighed: true, data: { name: "Моя вагова", w: 58, h: 40, els: [{ type: "weight", x: 2, y: 2, w: 30, h: 6 }] } });
  assert.equal(r.status, 200);
  r = await owner.get(`${base}/print`);
  assert.equal(r.data.weight_labels.length, 1);
  assert.equal(r.data.weight_labels[0].is_default, true);
  assert.ok(!r.data.labels.some((l) => l.name === "Моя вагова"), "вагова — не серед цінників");
});

test("вигляд таблиці товарів: колонки, порядок, жирний і курсив колонок, шрифт, розмір", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.get(`${base}/product-table`);
  assert.equal(r.data.can_edit, true);
  const tb = r.data.table;
  assert.equal(tb.font, "Inter"); assert.equal(tb.size, 14);
  const keys = tb.cols.map(([k]) => k);
  assert.ok(keys.includes("code") && keys.includes("photo"), "усі колонки — у списку");
  assert.deepEqual(tb.cols.find(([k]) => k === "code"), ["code", true, false, false, "c"], "код товару — за замовчуванням увімкнено, звичайним текстом, по центру");
  // свій порядок; невідомі ключі й вимкнена «Назва» — відкидаються / виправляються, пропущені — дописуються;
  // шрифт — лише зі списку, розмір — у межах 12–20
  r = await owner.post(`${base}/product-table`, { cols: [["qty", true, false, false, "r"], ["name", false, true, false, "l"], ["photo", true], ["bogus", true], ["sku", false, false, 1, "x"]], font: "Montserrat", size: 99 });
  assert.equal(r.data.ok, true);
  r = await owner.get(`${base}/ctx`);
  const t1 = r.data.store.table;
  assert.deepEqual(t1.cols.filter(([k]) => ["qty", "name", "photo"].includes(k)), [["qty", true, false, false, "r"], ["name", true, true, false, "l"], ["photo", true, false, false, "c"]], "свій порядок, «Назва» — завжди, жирна, ліворуч");
  assert.deepEqual(t1.cols.find(([k]) => k === "sku"), ["sku", false, false, true, "c"], "курсив — і в вимкненої колонки; незнайоме вирівнювання — по центру");
  assert.equal(t1.cols.length, new Set(t1.cols.map(([k]) => k)).size);
  assert.ok(!t1.cols.some(([k]) => k === "bogus"));
  assert.ok(t1.cols.some(([k]) => k === "min"), "пропущені колонки дописано");
  assert.deepEqual([t1.font, t1.size], ["Montserrat", 20]);
  // картки: поля (як колонки), формат фото зі списку; ширина — завжди стандартна; назва — завжди повна (налаштування рядків немає)
  assert.deepEqual(t1.cards.fields.slice(0, 2).map(([k]) => k), ["name", "sku"], "картки — за замовчуванням");
  r = await owner.post(`${base}/product-table`, { ...t1, cards: { fields: [["sale", true, true], ["name", false]], width: 99, photo: "1/1", fit: "contain", lines: 7, size: 16 } });
  const c1 = (await owner.get(`${base}/product-table`)).data.table.cards;
  assert.deepEqual(c1.fields.filter(([k]) => k === "sale" || k === "name"), [["sale", true, true, false, "l"], ["name", true, false, false, "l"]], "свій порядок, назва — завжди; картки — ліворуч");
  assert.equal(c1.fields.length, 15, "решта полів дописано");
  assert.deepEqual([c1.width, c1.photo, c1.fit, c1.size], [15, "1/1", "contain", 16], "ширина картки не налаштовується — завжди стандартна, лише формат");
  assert.equal(c1.lines, undefined, "старе «рядків назви» відкидається");
  r = await owner.post(`${base}/product-table`, { ...t1, font: "Comic Sans MS", size: 3 });
  r = await owner.get(`${base}/product-table`);
  assert.deepEqual([r.data.table.font, r.data.table.size], ["Inter", 12], "невідомий шрифт — Inter, розмір — не менше 12");
  // права й журнал: лише власник; кнопка у «Таблицях» — теж лише власнику
  r = await cashier.post(`${base}/product-table`, { cols: [["sku", true]] });
  assert.equal(r.status, 403, "вигляд таблиці — лише власник");
  assert.equal((await owner.get(`${base}/tables`)).data.can_look, true);
  r = await owner.get(`${base}/logs`);
  assert.ok(JSON.stringify(r.data).includes("Вигляд товарів"));
  // товар у таблиці має УКТЗЕД і PLU (для колонок)
  r = await owner.get(`${base}/products/rows`);
  assert.ok("uktzed" in r.data.rows[0] && "plu" in r.data.rows[0]);
  await owner.post(`${base}/product-table`, {});
  assert.deepEqual((await owner.get(`${base}/product-table`)).data.table.font, "Inter");
});

test("довідник УКТЗЕД: коди правильні й без повторів", async () => {
  const fs = await import("node:fs");
  const { validUktzed } = await import("../src/lib/excise.js");
  const d = JSON.parse(fs.readFileSync(new URL("../../shared/uktzed.json", import.meta.url), "utf8"));
  assert.ok(d.items.length > 150);
  assert.equal(new Set(d.items.map((x) => x.c)).size, d.items.length);
  for (const it of d.items) {
    assert.ok(validUktzed(it.c), it.c);
    assert.ok(it.n && !/[a-z]і|і[a-z]/.test(it.n), "назва: " + it.c);
    assert.ok(d.short[it.h], "коротка назва позиції " + it.h);
  }
  assert.equal(d.items.find((x) => x.c === "2208601100").n, "2 л або менше");
});

test("автозакриття зміни: налаштування й час", async () => {
  const base = `/api/stores/${store}/prro`;
  let r = await owner.post(`${base}/auto-close`, { auto_close: true, auto_close_at: "25:00" });
  assert.equal(r.status, 400);
  r = await owner.post(`${base}/auto-close`, { auto_close: true, auto_close_at: "23:45" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.get(`${base}/settings`);
  assert.equal(r.data.cfg.auto_close, true);
  assert.equal(r.data.cfg.auto_close_at, "23:45");
  const { isDue } = await import("../src/services/prro/autoclose.js");
  const { kyivToUtc } = await import("../src/lib/time.js");
  const at = (d, tm) => kyivToUtc(d, tm);
  assert.equal(isDue("23:45", at("2026-10-10", "09:00"), at("2026-10-10", "23:44")), false, "ще рано");
  assert.equal(isDue("23:45", at("2026-10-10", "09:00"), at("2026-10-10", "23:46")), true, "час настав");
  assert.equal(isDue("23:45", at("2026-10-10", "23:50"), at("2026-10-10", "23:55")), false, "зміну відкрито вже після часу закриття");
  assert.equal(isDue("23:45", at("2026-10-09", "10:00"), at("2026-10-10", "08:00")), true, "сервер не працював о 23:45 — закриваємо вранці");
  assert.equal(isDue("00:30", at("2026-10-09", "10:00"), at("2026-10-10", "00:31")), true, "час після півночі");
});

test("XML ПРРО відповідає XSD", async () => {
  const xml = await import("../src/services/prro/xmldocs.js");
  const seller = { tin: "3809007252", org_name: "ФОП Тест", point_name: "Магазин", point_addr: "Київ", fiscal_num: "4000000001", local_num: 1, ipn: "" };
  const head = { seller, local_doc_num: 5, cashier: "Петренко І.", testing: true, when: { date: "10102026", time: "120000" }, uid: xml.newUid() };
  const doc = xml.receiptDoc(head, [{ code: "1", name: "Кава & чай <тест>", unit: "шт", qty: "2", price: "10.00", discount: "1.00" }],
    [{ code: 0, amount: "19.00", provided: "20.00", change: "1.00" }]);
  const bytes = await xml.toBytes(doc);
  const exc = xml.receiptDoc(head, [{ code: "7", uktzed: "2208601100", excise: ["AAAB123456", "AAAB123457"], name: "Горілка", unit: "шт", qty: "2", price: "200.00", discount: "0", rexcise: true },
    { code: "8", name: "Яблука", unit: "кг", qty: "1.234", price: "45.00", discount: "0" }],
    [{ code: 0, amount: "455.53" }]);
  const excXml = (await import("iconv-lite")).default.decode(await xml.toBytes(exc), "win1251");
  assert.ok(excXml.length > 300);
  // роздрібний акциз: окремий рядок податку (5/105 від 400 = 19,05) і літера в рядку підакцизного товару
  assert.match(excXml, /<CHECKTAX><ROW ROWNUM="1"><TYPE>1<\/TYPE><NAME>Акцизний податок<\/NAME><LETTER>Д<\/LETTER><PRC>5.00<\/PRC><TURNOVER>400.00<\/TURNOVER><SUM>19.05<\/SUM>/);
  assert.match(excXml, /<LETTERS>Д<\/LETTERS>/);
  assert.match(excXml, /<AMOUNT>1.234<\/AMOUNT>/);
  // платник ПДВ: рядок податку на кожну ставку; акциз не входить у базу ПДВ ((400 − 19,05) × 20 / 120 = 63,49)
  const vat = xml.receiptDoc(head, [{ code: "7", uktzed: "2208601100", excise: ["AAAB123456", "AAAB123457"], name: "Горілка", unit: "шт", qty: "2", price: "200.00", discount: "0", rexcise: true, vat: "20" },
    { code: "8", name: "Яблука", unit: "кг", qty: "1.234", price: "45.00", discount: "0", vat: "free" }],
    [{ code: 0, amount: "455.53" }]);
  const vatXml = (await import("iconv-lite")).default.decode(await xml.toBytes(vat), "win1251");
  assert.match(vatXml, /<ROW ROWNUM="1"><TYPE>0<\/TYPE><NAME>ПДВ 20%<\/NAME><LETTER>А<\/LETTER><PRC>20.00<\/PRC><TURNOVER>400.00<\/TURNOVER><SUM>63.49<\/SUM>/);
  assert.match(vatXml, /<ROW ROWNUM="2"><TYPE>0<\/TYPE><NAME>Без ПДВ<\/NAME><LETTER>Е<\/LETTER><PRC>0.00<\/PRC><TURNOVER>55.53<\/TURNOVER><SUM>0.00<\/SUM>/);
  assert.match(vatXml, /<ROW ROWNUM="3"><TYPE>1<\/TYPE>.*<SUM>19.05<\/SUM>/);
  assert.match(vatXml, /<LETTERS>АД<\/LETTERS>/);
  assert.match(vatXml, /<LETTERS>Е<\/LETTERS>/);
  // знижка на чек (бонуси) зменшує базу податку пропорційно: 100 − 10 = 90 → ПДВ 15,00
  const { receiptTaxes } = await import("../../shared/vat.js");
  assert.deepEqual(receiptTaxes([{ amount: "60", vat: "20" }, { amount: "40", vat: "20" }], 10).map((x) => [x.turnover, x.sum]), [[90, 15]]);
  assert.ok(bytes.length > 300);
  const z = await xml.toBytes(xml.zreportDoc(head, { Real: { Sum: 19, OrdersCount: 1, PayForm: [{ PayFormCode: 0, PayFormName: "ГОТІВКА", Sum: 19 }] }, ServiceInput: 0 }));
  assert.ok(z.length > 200);
  await assert.rejects(xml.toBytes(xml.receiptDoc({ ...head, seller: { ...seller, tin: "" } },
    [{ code: "1", name: "x", unit: "шт", qty: "1", price: "1", discount: "0" }], [{ code: 0, amount: "1" }])));
});

test("офлайн ПРРО: контрольне число ДПС, документи за схемою, перенумерування", async () => {
  const off = await import("../../shared/prro-offline.js");
  // офіційний приклад зі специфікації ДПС
  assert.equal(off.controlNumber("179625192271939,20082020,142338,10,4000002411,10,cdd68bb111f8993f3603f0179341571b35b73a07d5acee9b28fbfb714698e1b3"), 4758);
  const xml = await import("../src/services/prro/xmldocs.js");
  const iconv = (await import("iconv-lite")).default;
  const seller = { tin: "3809007252", org_name: "ФОП Тест", point_name: "Магазин", point_addr: "Київ", fiscal_num: "4000000001", local_num: 1, ipn: "" };
  const h = (n) => ({ seller, local_doc_num: n, cashier: "Петренко І.", testing: false, when: { date: "10102026", time: "120000" }, uid: xml.newUid() });
  const sess = { sessionId: "77001", seed: "5550123" };
  const begin = xml.offlineSessionDoc(h(10), true);
  const fn1 = xml.applyOffline(begin, { ...sess, num: 1 });
  const b1 = await xml.toBytes(begin);
  assert.match(fn1, /^77001\.1\.\d+$/);
  const sale = xml.receiptDoc(h(11), [{ code: "1", name: "Кава", unit: "шт", qty: "1", price: "50.00", discount: "0" }], [{ code: 0, amount: "50.00" }]);
  xml.applyOffline(sale, { ...sess, num: 2 });
  const b2 = await xml.toBytes(sale);
  const third = xml.receiptDoc(h(12), [{ code: "2", name: "Чай", unit: "шт", qty: "2", price: "20.00", discount: "0" }], [{ code: 1, amount: "40.00" }]);
  const fn3 = xml.applyOffline(third, { ...sess, num: 3, prevHash: xml.docHash(b2) });
  const t3 = iconv.decode(await xml.toBytes(third), "win1251");
  assert.match(t3, new RegExp(`<VER>1</VER><ORDERTAXNUM>${fn3.replace(/\./g, "\\.")}</ORDERTAXNUM><OFFLINE>true</OFFLINE><PREVDOCHASH>${xml.docHash(b2)}</PREVDOCHASH>`));
  assert.doesNotMatch(iconv.decode(b1, "win1251"), /PREVDOCHASH/);
  // контрольне число — з полів, як записані, з сумою й гешем
  assert.equal(fn3.split(".")[2], String(off.controlNumber(`5550123,10102026,120000,12,4000000001,1,40.00,${xml.docHash(b2)}`)));
  // номери зайняли онлайн-документи — той самий документ далі в ланцюжку: новий ORDERNUM, нове контрольне число
  const moved = xml.renumberOffline(t3, { orderNum: 99, ...sess, num: 3, prevHash: xml.docHash(b2) });
  assert.match(moved.xml, /<ORDERNUM>99<\/ORDERNUM>/);
  assert.equal(moved.fiscal_num.split(".")[2], String(off.controlNumber(`5550123,10102026,120000,99,4000000001,1,40.00,${xml.docHash(b2)}`)));
  await xml.validate(moved.xml.slice(moved.xml.indexOf("<CHECK")));
  const end = xml.offlineSessionDoc(h(13), false);
  xml.applyOffline(end, { ...sess, num: 4, prevHash: "ab".repeat(32) });
  await xml.toBytes(end);
});

test("каса без зв'язку: стан, синхронізація нових товарів і продажів, розбіжність залишку, повтор", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.post(`${base}/workstations`, { name: "Каса офлайн" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const wsId = r.data.created.id;
  r = await owner.post(`${base}/workstations/${wsId}/bind`, { device: "ПК тест" });
  const ws = { id: wsId, token: r.data.token };
  r = await owner.get(`${base}/offline/state?ws=${wsId}&token=bad`);
  assert.equal(r.status, 400);
  r = await owner.get(`${base}/offline/state`);           // магазин, де цей ПК не каса, — теж без зв'язку
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ws, null);
  r = await owner.get(`${base}/offline/state?ws=${wsId}&token=${ws.token}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sale[p2].sku, "4820000000001");
  assert.equal(r.data.units.pcs, "шт");
  assert.equal(r.data.prro.lease, null);
  r = await owner.get(`${base}/products/rows?all=1&meta=1`);
  assert.equal(r.data.rows.length, r.data.total);
  const milk = Number(r.data.rows.find((x) => x.id === p2).qty);
  r = await owner.get("/api/site/app");
  assert.ok(r.data.version && r.data.files.includes("/index.html") || r.status === 503);
  // без зв'язку: новий товар (тимчасовий id) і продаж ним; ще продаж молока — більше, ніж є на складі (дві каси)
  const at = new Date(Date.now() - 3600000).toISOString();
  const ops = [
    { uid: "u-prod-1", kind: "product", temp_id: "-500", at, body: { name: "Печиво офлайн", sale_price: "35", quantity: "10", unit: "pcs", sku: "" } },
    { uid: "u-sale-1", kind: "sale", at, offline_number: `О${wsId}-1`, payment: "cash", cash_given: "100", total: "70.00",
      lines: [{ product_id: -500, name: "Печиво офлайн", sku: "", qty: "2", unit: "pcs", price: "35.00", sum: "70.00" }] },
    { uid: "u-sale-2", kind: "sale", at, offline_number: `О${wsId}-2`, payment: "card", total: (45 * (milk + 3)).toFixed(2), phone: "0501112233",
      lines: [{ product_id: p2, name: "Молоко 2,5%", sku: "4820000000001", qty: String(milk + 3), unit: "l", price: "45.00", sum: (45 * (milk + 3)).toFixed(2) }] },
  ];
  r = await owner.post(`${base}/offline/sync`, { workstation: ws, ops });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.results.map((x) => x.ok), [true, true, true], JSON.stringify(r.data.results));
  const realId = r.data.ids["-500"];
  assert.ok(realId > 0);
  assert.equal(r.data.results[2].oversold[0].name, "Молоко 2,5%");
  r = await owner.get(`${base}/products/rows?ids=${realId},${p2}`);
  assert.equal(r.data.rows.find((x) => x.id === realId).qty, "8");
  assert.equal(r.data.rows.find((x) => x.id === p2).qty, "-3");      // продали більше, ніж було, — залишок у мінусі
  // повтор тієї самої синхронізації (обірвався зв'язок) — нічого вдруге
  r = await owner.post(`${base}/offline/sync`, { workstation: ws, ops });
  assert.ok(r.data.results.every((x) => x.ok && x.repeat));
  r = await owner.get(`${base}/products/rows?ids=${p2}`);
  assert.equal(r.data.rows[0].qty, "-3");
  // чек шукається за номером, надрукованим на офлайн-чеку; на чеку — «без зв'язку», бонуси нараховано
  r = await owner.get(`${base}/returns/lookup?number=${encodeURIComponent(`О${wsId}-2`)}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.number, `О${wsId}-2`);
  const rc = await owner.get(`${base}/receipts/${r.data.id}`);
  assert.match(rc.data.html, /Продано без зв(&#39;|')язку/);
  assert.match(rc.data.html, /Каса офлайн/);
  r = await owner.get(`${base}/logs`);
  assert.ok(JSON.stringify(r.data).includes("Розбіжність"), "розбіжність у журналі");
  // фіскальні документи без ПРРО не приймаються
  r = await owner.post(`${base}/offline/sync`, { workstation: ws, ops: [{ uid: "u-f-1", kind: "sale", at, payment: "cash", total: "45.00",
    lines: [{ product_id: p2, name: "Молоко", qty: "1", unit: "l", price: "45.00", sum: "45.00" }], fiscal: { docs: [{ kind: "sale", uid: "X", local_num: 1, fiscal_num: "1.1.1", xml: "", signed: "", receipt: true }] } }] });
  assert.equal(r.data.results[0].ok, false);
});

test("каса без зв'язку: зміна й видалення товару, прихід, списання в мінус, інвентаризація — по черзі, без повторів", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.get(`${base}/offline/state`);
  assert.equal(r.data.can.stock_income, true);
  assert.ok(r.data.sale[p2].prices.sale.price);
  r = await owner.get(`${base}/products/rows?ids=${p2}`);
  const form = r.data.rows[0].form, qty0 = Number(r.data.rows[0].qty);
  const at = new Date(Date.now() - 600000).toISOString();
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const ops = [
    { uid: "u-e-prod", kind: "product", temp_id: "-700", at, body: { name: "Сік офлайн", sale_price: "50", quantity: "4", unit: "pcs", sku: "" } },
    // нова ціна й «було qty0, стало qty0 + 5» — на сервер іде лише різниця
    { uid: "u-e-edit", kind: "edit", at, product_id: p2, body: { ...form, name: "Молоко офлайн", sale_price: "47" }, qty_delta: 5 },
    { uid: "u-e-inc", kind: "stock", at, body: { kind: "income", date: day, time: "09:00", lines: [{ id: -700, qty: "6", buy_price: "30", buy_currency: "UAH" }] } },
    { uid: "u-e-wo", kind: "stock", at, body: { kind: "writeoff", comment: "Бій", date: day, time: "09:30", lines: [{ id: p2, qty: String(qty0 + 7) }] } },
    { uid: "u-e-inv", kind: "stock", at, body: { kind: "inventory", date: day, time: "10:00", lines: [{ id: -700, qty: "9" }] } },
  ];
  r = await owner.post(`${base}/offline/sync`, { ops });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.results.map((x) => x.ok), [true, true, true, true, true], JSON.stringify(r.data.results));
  const juice = r.data.ids["-700"];
  assert.equal(r.data.results[3].oversold[0].name, "Молоко офлайн");   // інші каси тим часом продали — у мінус, у журнал
  r = await owner.get(`${base}/products/rows?ids=${p2},${juice}`);
  const milk = r.data.rows.find((x) => x.id === p2);
  assert.equal(milk.name, "Молоко офлайн");
  assert.equal(milk.cart.price, "47.00");
  assert.equal(milk.qty, "-2");                                       // qty0 + 5 − (qty0 + 7)
  assert.equal(r.data.rows.find((x) => x.id === juice).qty, "9");
  r = await owner.get(`${base}/stock?kind=income`);
  assert.equal(r.data.docs[0].positions, 1);
  // повтор — нічого вдруге; видалення (і вже видаленого — теж без помилки)
  r = await owner.post(`${base}/offline/sync`, { ops });
  assert.ok(r.data.results.every((x) => x.ok && x.repeat));
  r = await owner.post(`${base}/offline/sync`, { ops: [{ uid: "u-e-del", kind: "delete", at, product_id: juice }, { uid: "u-e-del2", kind: "delete", at, product_id: juice },
    { uid: "u-e-edit2", kind: "edit", at, product_id: juice, body: { name: "Сік", sale_price: "1" }, qty_delta: 0 }] });
  assert.deepEqual(r.data.results.map((x) => x.ok), [true, true, true], JSON.stringify(r.data.results));
  r = await owner.get(`${base}/products/rows?ids=${juice}`);
  assert.equal(r.data.rows.length, 0);
  // повернути молоко як було (далі тести рахують на нього): картку й кількість
  r = await owner.post(`${base}/products/${p2}/edit`, { ...form, quantity: "" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.post(`${base}/stock`, { kind: "inventory", lines: [{ id: p2, qty: String(Math.max(qty0, 0)) }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

test("каса без зв'язку: категорія, постачальник, клієнт і повернення — тимчасові id стають справжніми, без повторів", async () => {
  const base = `/api/stores/${store}`;
  const at = new Date(Date.now() - 300000).toISOString();
  const phone = "050" + String(Date.now()).slice(-7);
  const ops = [
    { uid: "u-x-cat", kind: "category", action: "create", temp_id: "-900", at, body: { name: "Офлайн-категорія", parent_id: null } },
    { uid: "u-x-sup", kind: "supplier", temp_id: "-901", at, body: { name: "Офлайн-постачальник" } },
    // товар посилається на категорію й постачальника, створених тут же без зв'язку
    { uid: "u-x-prod", kind: "product", temp_id: "-902", at, body: { name: "Фільтр офлайн", sale_price: "100", quantity: "3", unit: "pcs", sku: "", category_id: -900, supplier_id: -901 } },
    { uid: "u-x-cust", kind: "customer", action: "create", temp_id: "-903", at, body: { phone, name: "Офлайн Клієнт" } },
    { uid: "u-x-cust2", kind: "customer", action: "edit", customer_id: -903, at, body: { phone, name: "Офлайн Клієнтка", note: "з каси" } },
    { uid: "u-x-sale", kind: "sale", at, offline_number: "О9-77", payment: "cash", total: "200.00",
      lines: [{ product_id: -902, name: "Фільтр офлайн", sku: "", qty: "2", unit: "pcs", price: "100.00", sum: "200.00" }] },
    { uid: "u-x-ret", kind: "return", at, sale_uid: "u-x-sale", number: "О9-77", items: [{ idx: 0, qty: "1" }], total: "100.00" },
  ];
  let r = await owner.post(`${base}/offline/sync`, { ops });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.results.map((x) => x.ok), ops.map(() => true), JSON.stringify(r.data.results));
  const cat = r.data.cat_ids["-900"], sup = r.data.sup_ids["-901"], prod = r.data.ids["-902"];
  assert.ok(cat > 0 && sup > 0 && prod > 0 && r.data.cust_ids["-903"] > 0);
  r = await owner.get(`${base}/products/rows?ids=${prod}`);
  assert.equal(r.data.rows[0].category_id, cat);
  assert.equal(r.data.rows[0].qty, "2");                                  // 3 − продано 2 + повернуто 1
  r = await owner.get(`${base}/customers.json?q=${phone}`);
  assert.equal(r.data.customers[0].name, "Офлайн Клієнтка");
  assert.equal(r.data.customers[0].note, "з каси");
  r = await owner.get(`${base}/returns/lookup?number=${encodeURIComponent("О9-77")}`);
  assert.equal(r.data.lines[0].available, "1");                           // одну вже повернули
  // повтор — нічого вдруге; та сама категорія з іншої каси — прив'язується до наявної
  r = await owner.post(`${base}/offline/sync`, { ops });
  assert.ok(r.data.results.every((x) => x.ok && x.repeat));
  r = await owner.post(`${base}/offline/sync`, { ops: [{ uid: "u-x-cat-b", kind: "category", action: "create", temp_id: "-950", at, body: { name: "Офлайн-категорія" } }] });
  assert.equal(r.data.results[0].ok, true, JSON.stringify(r.data.results));
  assert.equal(r.data.cat_ids["-950"], cat);
  // кошти й склад — як були (далі тести рахують каталог): видаляємо товар
  r = await owner.post(`${base}/products/${prod}/delete`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

test("API магазину: ключ, товари з цінами й залишками, залишки, категорії, помилки, видалення ключа", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.post(`${base}/api-tokens`, { name: "" });
  assert.ok(r.data.errors?.name);
  r = await owner.post(`${base}/api-tokens`, { name: "Сайт магазину" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const token = r.data.token, tokenId = r.data.item.id;
  assert.match(token, /^ebox_[0-9a-f]{40}$/);
  r = await owner.get(`${base}/api-tokens`);
  assert.equal(r.data.tokens[0].prefix, token.slice(0, 12));
  assert.ok(!JSON.stringify(r.data).includes(token), "у списку ключа немає — лише за запитом «Показати»");
  assert.equal(r.data.tokens[0].stored, true);
  r = await owner.get(`${base}/api-tokens/${tokenId}/reveal`);
  assert.equal(r.data.token, token, "ключ можна показати будь-коли");
  const call = async (p, key = token) => { const res = await fetch(BASE + "/api/v1" + p, { headers: key ? { Authorization: `Bearer ${key}` } : {} }); return { status: res.status, data: await res.json() }; };
  assert.equal((await call("/products", null)).status, 401);
  assert.equal((await call("/products", "ebox_" + "0".repeat(40))).data.error.code, "unauthorized");
  r = await call("/store");
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.store.currency, "UAH");
  r = await call(`/products/${p2}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const it = r.data.item;
  assert.equal(it.sku, "4820000000001");
  assert.equal(typeof it.price, "number");
  assert.ok(Array.isArray(it.warehouses) && Array.isArray(it.photos) && Array.isArray(it.params));
  assert.equal(it.in_stock, it.quantity > 0);
  r = await call(`/products/sku/4820000000001`);
  assert.equal(r.data.item.id, p2);
  r = await call("/products?limit=1&page=1");
  assert.equal(r.data.items.length, 1);
  assert.ok(r.data.total >= 1 && r.data.pages >= 1);
  r = await call(`/products?ids=${p2}`);
  assert.deepEqual(r.data.items.map((x) => x.id), [p2]);
  r = await call("/products?limit=9999");
  assert.equal(r.status, 400);
  assert.equal(r.data.error.field, "limit");
  r = await call(`/stock?ids=${p2}`);
  assert.deepEqual(Object.keys(r.data.items[0]).sort(), ["code", "id", "in_stock", "old_price", "price", "quantity", "sku"]);
  r = await call("/categories");
  assert.equal(r.data.ok, true);
  assert.equal((await call("/products/999999")).status, 404);
  assert.equal((await call("/nope")).data.error.code, "not_found");
  r = await owner.get(`${base}/api-tokens`);
  assert.ok(r.data.tokens[0].requests >= 1 && r.data.tokens[0].used);
  // видалений ключ — більше не працює
  r = await owner.post(`${base}/api-tokens/${tokenId}/delete`);
  assert.equal(r.status, 200);
  assert.equal((await call("/store")).status, 401);
});

test("мережа магазинів: не обов'язкова, створюється окремо й обирається", async () => {
  const c = new Client();
  await c.post("/api/auth/register", { first_name: "Ірина", last_name: "Мережна", username: "iryna_net", email: "iryna@example.com", password: "demo12345", password2: "demo12345" });
  let r = await c.post("/api/stores", { name: "Окремий" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let list = (await c.get("/api/stores")).data;
  assert.equal(list.stores[0].is_chain, false, "без мережі — окремий магазин");
  assert.deepEqual(list.networks.map((n) => [n.name, !!n.standalone]), [["Окремий", true]]);
  r = await c.post("/api/stores/networks", { name: "" });
  assert.ok(r.data.errors?.name);
  r = await c.post("/api/stores/networks", { name: "Мережа «Ромашка»" });
  assert.equal(r.status, 200);
  const net = r.data.id;
  r = await c.post("/api/stores/networks", { name: "Мережа «Ромашка»" });
  assert.ok(r.data.errors?.name, "назва двічі");
  list = (await c.get("/api/stores")).data;
  assert.ok(list.networks.some((n) => n.id === net && n.stores === 0), "порожня мережа — у списку");
  r = await c.post("/api/stores", { name: "Ромашка 1", network_id: String(net) });
  assert.equal(r.status, 200);
  r = await c.post("/api/stores", { name: "Ромашка 2", network_id: String(net) });
  list = (await c.get("/api/stores")).data;
  const inNet = list.stores.filter((s) => s.network_name === "Мережа «Ромашка»");
  assert.equal(inNet.length, 2);
  assert.ok(inNet.every((s) => s.is_chain));
  // до окремого магазину можна приєднати новий — разом вони мережа
  const solo = list.networks.find((n) => n.standalone);
  r = await c.post("/api/stores", { name: "Окремий 2", network_id: String(solo.id) });
  list = (await c.get("/api/stores")).data;
  assert.ok(list.stores.find((s) => s.name === "Окремий 2").is_chain);
  // чужа мережа — ні
  r = await owner.post("/api/stores", { name: "Чужий", network_id: String(net) });
  assert.equal(r.status, 400);
});

test("мережа в налаштуваннях наявного магазину: перейти, конфлікт артикулів, вийти", async () => {
  const c = new Client();
  await c.post("/api/auth/register", { first_name: "Петро", last_name: "Окремий", username: "petro_move", email: "petro@example.com", password: "demo12345", password2: "demo12345" });
  await c.post("/api/stores", { name: "Перший" });
  await c.post("/api/stores", { name: "Другий" });
  let list = (await c.get("/api/stores")).data;
  const s1 = list.stores.find((s) => s.name === "Перший"), s2 = list.stores.find((s) => s.name === "Другий");
  const add = (s, body) => c.post(`/api/stores/${s.id}/products`, body);
  await add(s1, { name: "Чай", sale_price: "50", quantity: "5", sku: "111" });
  await add(s1, { name: "Сир", sale_price: "300", quantity: "2", unit: "kg" });
  await add(s2, { name: "Кава", sale_price: "90", quantity: "3", sku: "111" });
  await add(s2, { name: "Ковбаса", sale_price: "400", quantity: "1", unit: "kg" });
  await c.post(`/api/stores/${s1.id}/suppliers`, { name: "Опт" });
  // телефон постачальника — як скрізь: 10 цифр, «+38 067…» теж приймається; не номер — помилка
  let sp = await c.post(`/api/stores/${s1.id}/suppliers`, { name: "Тел", phone: "+38 (067) 123-45-67" });
  assert.equal(sp.data.supplier.phone, "0671234567");
  sp = await c.post(`/api/stores/${s1.id}/suppliers`, { name: "Тел2", phone: "12345" });
  assert.ok(sp.data.errors?.phone, "неправильний номер — помилка в полі");
  await c.post(`/api/stores/${s2.id}/suppliers`, { name: "опт" });
  await c.post(`/api/stores/${s1.id}/customers`, { phone: "0671234567", name: "Олена" });
  await c.post(`/api/stores/${s2.id}/customers`, { phone: "0671234567", name: "Олена" });
  const edit = (s, extra) => c.post(`/api/stores/${s.id}/edit`, { name: s.name, address: "", usd_rate_mode: "nbu", ...extra });
  // однаковий артикул — не можна
  let r = await edit(s2, { network_id: String(s1.network_id) });
  assert.equal(r.status, 400);
  assert.match(r.data.errors.network_id[0], /111/);
  const kava = (await c.get(`/api/stores/${s2.id}/products/rows?q=111&scan=1`)).data.rows[0];
  r = await c.post(`/api/stores/${s2.id}/products/${kava.id}/edit`, { name: "Кава", sale_price: "90", sku: "222", unit: "pcs" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await edit(s2, { network_id: String(s1.network_id) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.message, /вагах/, "код ваг зайнятий — переписано");
  list = (await c.get("/api/stores")).data;
  const a = list.stores.find((s) => s.name === "Перший"), b = list.stores.find((s) => s.name === "Другий");
  assert.equal(a.network_id, b.network_id);
  assert.ok(a.is_chain && b.is_chain);
  r = (await c.get(`/api/stores/${s1.id}/products/rows`)).data;
  assert.equal(r.total, 4, "спільний каталог");
  const plus = r.rows.filter((x) => x.plu).map((x) => x.plu);
  assert.equal(new Set(plus).size, plus.length, "коди ваг без повторів");
  assert.equal((await c.get(`/api/stores/${s1.id}/suppliers`)).data.rows.length, 2, "постачальники злиті (Опт + Тел)");
  assert.equal((await c.get(`/api/stores/${s1.id}/customers`)).data.total ?? (await c.get(`/api/stores/${s1.id}/customers`)).data.rows.length, 1, "клієнти злиті");
  // у мережі двоє — вийти чи перейти не можна
  r = await edit(b, { network_id: "" });
  assert.equal(r.status, 400);
  // перейменувати мережу
  r = await edit(b, { network_id: String(b.network_id), network_name: "Наша мережа" });
  assert.equal(r.status, 200);
  assert.equal((await c.get("/api/stores")).data.stores[0].network_name, "Наша мережа");
  // окремий магазин у власній мережі → без мережі
  await c.post("/api/stores", { name: "Третій" });
  const n = (await c.post("/api/stores/networks", { name: "Нова" })).data.id;
  const s3 = (await c.get("/api/stores")).data.stores.find((s) => s.name === "Третій");
  r = await edit(s3, { network_id: String(n) });
  assert.equal(r.status, 200);
  let x = (await c.get("/api/stores")).data.stores.find((s) => s.name === "Третій");
  assert.equal(x.network_name, "Нова");
  assert.ok(x.is_chain);
  r = await edit(x, { network_id: "" });
  assert.equal(r.status, 200);
  x = (await c.get("/api/stores")).data.stores.find((s) => s.name === "Третій");
  assert.equal(x.is_chain, false);
});

test("перенесення з 1С: звіт із заголовком, групами, «Итого», двома складами; клієнти", async () => {
  const base = `/api/stores/${store}`;
  const iconv = (await import("iconv-lite")).default;
  const csv = [
    "Остатки товаров на складах;;;;;",
    "Период: 01.10.2026;;;;;",
    "Номенклатура;Штрихкод;Склад;Ед. изм.;Конечный остаток;Цена",
    "1;2;3;4;5;6",
    "Запчасти;;;;;",
    "Поршень 195N;4820001234567;Основной склад;шт.;12;589,84",
    "Поршень 195N;4820001234567;Склад Лозова;шт.;3;589,84",
    "Груша Конференція;;Основной склад;кг;\"25,5\";30",
    "Итого;;;;40,5;",
  ].join("\r\n");
  const upload = (text, kind, name) => {
    const form = new FormData();
    form.append("file", new Blob([iconv.encode(text, "win1251")]), name);
    form.append("kind", kind);
    return owner.post(`${base}/migrate/file`, undefined, { form });
  };
  let r = await upload(csv, "products", "Остатки товаров.csv");
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.file, "Остатки товаров.csv");
  assert.equal(r.data.header, 2, JSON.stringify(r.data));
  assert.equal(r.data.total, 2, JSON.stringify(r.data));
  assert.equal(r.data.create, 2, JSON.stringify(r.data));
  assert.equal(r.data.skipped.groups, 1, JSON.stringify(r.data));
  assert.equal(r.data.skipped.totals, 1, JSON.stringify(r.data));
  assert.deepEqual(r.data.warehouses.map((w) => w.name).sort(), ["Основной склад", "Склад Лозова"]);
  const run = (data, kind) => owner.post(`${base}/migrate/${kind}`, { token: data.token, sheet: data.sheet, header: data.header, map: data.map, existing: "update", target: data.targets?.[0]?.id });
  r = await run(r.data, "products");
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // повторний файл — оновлення без дублів
  r = await upload(csv, "products", "ostatki.csv");
  assert.equal(r.data.create, 0, JSON.stringify(r.data));
  assert.equal(r.data.update, 2, JSON.stringify(r.data));
  // неправильний формат — зрозуміла помилка
  const form = new FormData();
  form.append("file", new Blob([Buffer.from("d0cf11e0a1b11ae1", "hex")]), "old.xls");
  form.append("kind", "products");
  r = await owner.post(`${base}/migrate/file`, undefined, { form });
  assert.equal(r.status, 400);
  // клієнти: ключ — телефон; без телефону й повтори пропускаються
  const cust = ["Наименование;Телефон;Бонусы", "Шевченко Тарас Григорович;+38 (067) 123-45-67;56,10", "Без телефону;;", "Шевченко Т.;0671234567;"].join("\r\n");
  r = await upload(cust, "customers", "kontragenty.csv");
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.total, 1, JSON.stringify(r.data));
  assert.equal(r.data.skipped.no_phone, 1, JSON.stringify(r.data));
  assert.equal(r.data.skipped.dup, 1, JSON.stringify(r.data));
  r = await run(r.data, "customers");
  assert.equal(r.status, 200, JSON.stringify(r.data));
});

test("програма для ПК: публікація й завантаження для Windows; старі збірки для Linux прибираються", async () => {
  const crypto = await import("node:crypto");
  const auth = { Authorization: "Bearer upload-secret" };
  const publish = async (files) => {
    let r = await fetch(BASE + "/download/desktop/publish/start", { method: "POST", headers: auth });
    assert.equal(r.status, 200);
    for (const [name, buf] of Object.entries(files)) {
      r = await fetch(BASE + `/download/desktop/publish/file/${encodeURIComponent(name)}?offset=0`, { method: "PUT", headers: { ...auth, "Content-Type": "application/octet-stream" }, body: buf });
      assert.equal(r.status, 200, name);
    }
    return (await fetch(BASE + "/download/desktop/publish/finish", { method: "POST", headers: auth })).json();
  };
  const feed = (file, buf, v) => Buffer.from(`version: ${v}\npath: ${file}\nsha512: ${crypto.createHash("sha512").update(buf).digest("base64")}\nreleaseDate: '2026-10-29T10:00:00.000Z'\n`);
  const exe = Buffer.from("MZ windows installer");
  // чужий токен — ні
  assert.equal((await fetch(BASE + "/download/desktop/publish/start", { method: "POST", headers: { Authorization: "Bearer nope" } })).status, 403);
  // залишки колишньої збірки для Linux на диску сервера — прибираються з наступною публікацією
  const dir = path.join(tmp, "downloads", "desktop");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "EBox-1.1.0-linux-x64.tar.gz"), "old");
  fs.writeFileSync(path.join(dir, "latest-linux.yml"), "version: 1.1.0\n");
  let j = await publish({ "EBox-Setup-1.2.0.exe": exe, "EBox-Setup-1.2.0.exe.blockmap": Buffer.from("bm"), "latest.yml": feed("EBox-Setup-1.2.0.exe", exe, "1.2.0") });
  assert.ok(j.ok, JSON.stringify(j));
  assert.ok(!fs.existsSync(path.join(dir, "EBox-1.1.0-linux-x64.tar.gz")) && !fs.existsSync(path.join(dir, "latest-linux.yml")));
  const site = await owner.get("/api/site");
  assert.equal(site.data.desktop.version, "1.2.0");
  assert.equal(site.data.desktop_linux, undefined);
  assert.equal((await fetch(BASE + "/download/desktop/linux/latest")).status, 404);
  assert.equal(Buffer.from(await (await fetch(BASE + "/download/desktop/latest")).arrayBuffer()).toString(), "MZ windows installer");
  // архів для Linux не приймається
  await fetch(BASE + "/download/desktop/publish/start", { method: "POST", headers: auth });
  assert.equal((await fetch(BASE + "/download/desktop/publish/file/latest-linux.yml?offset=0", { method: "PUT", headers: auth, body: "x" })).status, 400);
  // пошкоджений інсталятор — версія не змінюється
  j = await publish({ "EBox-Setup-1.2.1.exe": exe, "latest.yml": feed("EBox-Setup-1.2.1.exe", Buffer.from("other"), "1.2.1") });
  assert.equal(j.ok, false);
  assert.equal((await owner.get("/api/site")).data.desktop.version, "1.2.0");
  // недозволена назва файлу
  await fetch(BASE + "/download/desktop/publish/start", { method: "POST", headers: auth });
  assert.equal((await fetch(BASE + "/download/desktop/publish/file/evil.sh?offset=0", { method: "PUT", headers: auth, body: "x" })).status, 400);
});

test("межі знижок: людина, категорія, закупівля, чек", async () => {
  const base = `/api/stores/${store}`;
  let r = await owner.post(`${base}/categories`, { name: "Шоломи" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cat = (await owner.get(`${base}/categories`)).data.categories.find((c) => c.name === "Шоломи").id;
  r = await owner.post(`${base}/products`, { name: "Шолом LS2", purchase_price: "800", sale_price: "1000", quantity: "10", unit: "pcs", category_id: String(cat) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const helmet = r.data.id;
  r = await owner.post(`${base}/products`, { name: "Олива 1 л", purchase_price: "95", sale_price: "100", quantity: "10", unit: "pcs" });
  const oil = r.data.id;
  // Олена: продаж і знижка, своя межа 10% і 150 ₴ на чек
  const m = (await owner.get(`${base}/members`)).data.members.find((x) => !x.owner);
  r = await owner.post(`${base}/members/${m.id}`, { perms: { ...m.perms, sell: true, sell_discount: true },
    discount: { mode: "own", pct: 10, check: 150, whole: true, promo: true, below: false, cats: "all", ids: [] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.members.find((x) => !x.owner).disc_summary, /до 10%/);
  // мережа: «Шоломи» — не більше 5%, не дешевше закупівлі
  r = await owner.post(`${base}/discounts`, { pct: 5, check: null, floor: true, cats: { [cat]: { mode: "max", pct: 5 } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const sell = (items) => cashier.post(`${base}/sell`, { payment: "card", items, dry_run: true });
  r = await sell([{ id: helmet, qty: 1, price: "940" }]);                     // 6% > 5% категорії
  assert.equal(r.status, 400); assert.match(r.data.error, /не нижче 950/);
  r = await sell([{ id: helmet, qty: 1, price: "950" }]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await sell([{ id: helmet, qty: 4, price: "950" }]);                     // 4 × 50 = 200 ₴ > 150 ₴ на чек
  assert.equal(r.status, 400); assert.match(r.data.error, /не більше 150/);
  r = await sell([{ id: oil, qty: 1, price: "94" }]);                         // 10% можна, але закупівля 95
  assert.equal(r.status, 400); assert.match(r.data.error, /не нижче 95/);
  // категорія «без знижки»
  await owner.post(`${base}/discounts`, { pct: 5, check: null, floor: true, cats: { [cat]: { mode: "none" } } });
  r = await sell([{ id: helmet, qty: 1, price: "999" }]);
  assert.equal(r.status, 400); assert.match(r.data.error, /знижку давати не можна/);
  r = await sell([{ id: helmet, qty: 1 }]);                                   // за звичайною ціною — завжди
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // кошик бачить найменшу ціну; власник — без меж
  r = await cashier.get(`${base}/products/cart?ids=${oil}`);
  assert.equal(r.data.items[0].disc_min, "95.00");
  r = await owner.post(`${base}/sell`, { payment: "card", items: [{ id: helmet, qty: 1, price: "500" }], dry_run: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await owner.get(`${base}/ctx`)).data.discount, null);
  // прибрати межі — як було
  await owner.post(`${base}/discounts`, { pct: null, check: null, floor: false, cats: {} });
  await owner.post(`${base}/members/${m.id}`, { perms: { ...m.perms, sell: true, sell_discount: true }, discount: { mode: "default" } });
  r = await sell([{ id: oil, qty: 1, price: "50" }]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
});
