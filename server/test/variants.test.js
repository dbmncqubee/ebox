// Варіанти у вікні товару: властивості й залишки зберігаються разом із карткою, кожен варіант — свій товар зі своїм залишком.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 6500 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-variants-"));
let srv, cookie = "";

const req = async (method, url, body) => {
  const headers = { "X-Requested-With": "fetch", Cookie: cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: res.status, data: await res.json() };
};
const get = (u) => req("GET", u), post = (u, b = {}) => req("POST", u, b);

before(async () => {
  srv = spawn(process.execPath, ["src/index.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start");
});
after(() => { srv?.kill(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows тримає файл бази */ } });

test("варіанти в картці товару: окремі залишки, спільні поля, API", async () => {
  await post("/api/auth/register", { first_name: "Ігор", last_name: "Мото", username: "moto", email: "moto@example.com", password: "password1", password2: "password1" });
  await post("/api/stores", { name: "Мотомагазин", address: "Лозова" });
  const base = `/api/stores/${(await get("/api/stores")).data.stores[0].id}`;
  const card = { name: "Шолом MX", sale_price: "3000", unit: "pcs", quantity: "0", description: "Ендуро" };
  const OPTS = [{ name: "Колір", values: ["Чорний", "Червоний", "чорний"], photos: true }, { name: "Розмір", values: ["S", "M", "L"] }];

  // помилка властивостей: картка не зберігається взагалі
  const countAll = async () => (await get(`${base}/products/rows`)).data.total;
  let r = await post(`${base}/products`, { ...card, variant_options: [{ name: "Колір", values: ["Чорний"] }, { name: "колір", values: ["Білий"] }] });
  assert.equal(r.status, 400);
  assert.ok(r.data.errors.variant_options);
  r = await post(`${base}/products`, { ...card, variant_options: [{ name: "Розмір", values: Array.from({ length: 50 }, (_, i) => `S${i}`) }, { name: "Колір", values: Array.from({ length: 7 }, (_, i) => `C${i}`) }] });
  assert.equal(r.status, 400, "не більше 300 поєднань");
  assert.equal(await countAll(), 0);

  // новий товар із варіантами: одна кнопка збереження створює всі поєднання
  r = await post(`${base}/products`, { ...card, variant_options: OPTS,
    variant_stock: [{ vals: ["Чорний", "M"], qty: "5" }, { vals: ["Червоний", "L"], qty: "2" }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const first = r.data.id;
  const group = async (id = first) => (await get(`${base}/products/${id}/variant`)).data.group;
  let g = await group();
  assert.equal(g.items.length, 6);
  assert.equal(g.name, "Шолом MX");
  assert.deepEqual(g.options[0].values, ["Чорний", "Червоний"]);
  assert.equal(new Set(g.items.map((x) => x.sku)).size, 6, "у кожного варіанта свій артикул");
  const cell = (c, s) => g.items.find((x) => x.vals[0] === c && x.vals[1] === s);
  assert.equal(cell("Чорний", "S").product_id, first, "цей товар — перше поєднання");
  assert.equal(cell("Чорний", "S").name, "Шолом MX Чорний S");
  assert.equal(cell("Чорний", "M").qty, 5);
  assert.equal(cell("Чорний", "L").qty, 0);
  assert.equal(cell("Червоний", "L").qty, 2);

  // картка варіанта: ціна й опис — на всю модель, залишок — лише свого поєднання
  const form = async (id) => (await get(`${base}/products/rows?ids=${id}`)).data.rows[0].form;
  const M = cell("Чорний", "M").product_id, L = cell("Червоний", "L").product_id;
  r = await post(`${base}/products/${M}/edit`, { ...(await form(M)), sale_price: "3500", description: "Новий опис" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(Number((await form(L)).sale_price), 3500, "ціна спільна");
  assert.equal((await form(L)).description, "Новий опис");
  assert.equal((await form(L)).name, "Шолом MX Червоний L", "назва — своя");
  assert.equal((await form(L)).sku, cell("Червоний", "L").sku, "артикул — свій");
  g = await group();
  assert.equal(cell("Чорний", "M").qty, 5);
  assert.equal(cell("Червоний", "L").qty, 2);

  // нове значення: товари лише на нові поєднання, залишки не скидаються; ціна за кольором
  const opts = () => g.options.map((o) => ({ ...o }));
  let next = opts();
  next[1].values = ["S", "M", "L", "XL"];
  next[0].price = true;
  r = await post(`${base}/products/${M}/edit`, { ...(await form(M)), variant_options: next, variant_stock: [{ vals: ["Чорний", "XL"], qty: 3 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  g = await group();
  assert.equal(g.items.length, 8);
  assert.equal(cell("Чорний", "XL").qty, 3);
  assert.equal(cell("Чорний", "M").qty, 5);
  r = await post(`${base}/products/${M}/edit`, { ...(await form(M)), sale_price: "4000" });
  assert.equal(r.status, 200);
  assert.equal(Number((await form(cell("Чорний", "S").product_id)).sale_price), 4000, "той самий колір");
  assert.equal(Number((await form(L)).sale_price), 3500, "інший колір — своя ціна");

  // значення з товарами прибрати не можна, кількість властивостей змінити теж; картка не зберігається
  const before = (await form(M)).description;
  next = opts();
  next[0].values = ["Чорний"];
  r = await post(`${base}/products/${M}/edit`, { ...(await form(M)), description: "Не збережеться", variant_options: next });
  assert.equal(r.status, 400, "значення з товарами");
  assert.ok(r.data.errors.variant_options);
  assert.equal((await form(M)).description, before, "транзакція відкотилась");
  r = await post(`${base}/products/${M}/edit`, { ...(await form(M)), variant_options: [opts()[0]] });
  assert.equal(r.status, 400, "кількість властивостей");

  // перейменування моделі: назви всіх варіантів
  r = await post(`${base}/products/${M}/edit`, { ...(await form(M)), variant_options: opts(), variant_name: "Шолом Enduro" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  g = await group();
  assert.equal(cell("Червоний", "L").name, "Шолом Enduro Червоний L");

  // наявний товар із залишком стає моделлю: його залишок — у першому поєднанні, лишній не з'являється
  r = await post(`${base}/products`, { name: "Рукавички", sale_price: "500", quantity: "4", unit: "pcs" });
  const gloves = r.data.id;
  r = await post(`${base}/products/${gloves}/edit`, { ...(await form(gloves)), variant_options: [{ name: "Розмір", values: ["M", "L"] }], variant_stock: [{ vals: ["L"], qty: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const gg = await group(gloves);
  assert.equal(gg.items.find((x) => x.product_id === gloves).qty, 4);
  assert.deepEqual(gg.items.find((x) => x.product_id === gloves).vals, ["M"]);
  assert.equal(gg.items.find((x) => x.vals[0] === "L").qty, 1);

  // кожен варіант — окремий товар: свій id, артикул і код
  g = await group();
  assert.equal(new Set(g.items.map((x) => x.product_id)).size, g.items.length, "id у кожного свій");
  assert.equal(new Set(g.items.map((x) => x.sku)).size, g.items.length, "артикул у кожного свій");
  // артикул і код змінюються в картці конкретного товару й не поширюються на сусідів
  const MM = cell("Чорний", "M");
  r = await post(`${base}/products/${M}/edit`, { ...(await form(M)), sku: "4820000000128", code: "HELM-BLK-M" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await form(M)).sku, "4820000000128");
  assert.equal((await form(M)).code, "HELM-BLK-M");
  assert.equal((await form(L)).code, "", "код не поширюється на інші варіанти");
  assert.notEqual((await form(L)).sku, "4820000000128");
  g = await group();
  assert.equal(cell("Чорний", "M").sku, "4820000000128");
  assert.equal(cell("Чорний", "M").qty, MM.qty, "зміна артикула не чіпає залишок");
  // збереження сусідньої картки не затирає чужі артикул і код
  r = await post(`${base}/products/${L}/edit`, { ...(await form(L)), description: "Ще один опис" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await form(M)).code, "HELM-BLK-M");
  // той самий код в іншому варіанті не приймаємо
  r = await post(`${base}/products/${L}/edit`, { ...(await form(L)), code: "HELM-BLK-M" });
  assert.equal(r.status, 400, "код зайнятий");

  // картка без рядків поєднань не чіпає залишки: перше поєднання нової моделі лишається із залишком товару
  const boots = (await post(`${base}/products`, { name: "Чоботи", sale_price: "900", quantity: "7", unit: "pcs", code: "BOOT-1" })).data.id;
  r = await post(`${base}/products/${boots}/edit`, { ...(await form(boots)), variant_options: [{ name: "Розмір", values: ["41", "42"] }], variant_stock: [] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const bg = await group(boots);
  const b41 = bg.items.find((x) => x.vals[0] === "41"), b42 = bg.items.find((x) => x.vals[0] === "42");
  assert.equal(b41.product_id, boots);
  assert.equal(b41.qty, 7, "залишок товару збережено");
  assert.equal((await form(boots)).code, "BOOT-1", "код лишився в цього товару");
  assert.equal(b42.qty, 0);
  assert.equal((await form(b42.product_id)).code, "", "код не копіюється на інший варіант");
  assert.notEqual(b42.sku, b41.sku);

  // фото: варіант без своїх показує фото моделі. Властивість без «своє фото» — спільне на всю модель; із ним — лише той самий колір
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const upload = async (id) => {
    const fd = new FormData();
    fd.append("photos", new Blob([PNG], { type: "image/png" }), "p.png");
    const res = await fetch(`${BASE}${base}/products/${id}/photos`, { method: "POST", headers: { "X-Requested-With": "fetch", Cookie: cookie }, body: fd });
    assert.equal(res.status, 200, await res.clone().text());
  };
  const rowOf = async (id) => (await get(`${base}/products/rows?ids=${id}`)).data.rows[0];
  assert.equal((await rowOf(b42.product_id)).photo, null, "поки фото немає ні в кого");
  await upload(boots);
  let shared = await rowOf(b42.product_id);
  assert.ok(shared.photo, "ползунок вимкнено — фото спільне");
  assert.equal(shared.photo_from, boots);
  assert.equal(shared.photo_count, 1);
  assert.equal((await rowOf(boots)).photo_from, null, "у самого товару фото своє");
  await upload(b42.product_id);
  shared = await rowOf(b42.product_id);
  assert.equal(shared.photo_from, null, "своє фото важливіше за спільне");
  assert.ok(shared.photo.includes(`/${b42.product_id}/`));
  // колір із «своє фото»: чорні — спільне, червоні — ні
  g = await group();
  assert.equal(g.options[0].photos, true);
  await upload(cell("Чорний", "S").product_id);
  assert.equal((await rowOf(cell("Чорний", "L").product_id)).photo_from, cell("Чорний", "S").product_id, "той самий колір");
  assert.equal((await rowOf(cell("Червоний", "S").product_id)).photo, null, "інший колір — без фото");

  // приєднати наявний товар
  const own = (await post(`${base}/products`, { name: "Шолом старий", sale_price: "100", quantity: "3", unit: "pcs" })).data.id;
  r = await post(`${base}/variants/${g.id}/link`, { product_id: own, vals: ["чорний", "s"] });
  assert.equal(r.status, 400, "поєднання вже є");
  r = await post(`${base}/variants/${g.id}/link`, { product_id: gloves, vals: ["Чорний", "XXL"] });
  assert.equal(r.status, 400, "товар уже в іншій моделі");
  r = await post(`${base}/variants/${g.id}/link`, { product_id: own, vals: ["чорний", "XXL"] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  g = await group();
  assert.deepEqual(g.items.find((x) => x.product_id === own).vals, ["Чорний", "XXL"], "написання — як у групі");
  assert.equal(g.items.find((x) => x.product_id === own).qty, 3, "залишок не змінився");

  // публічне API
  const token = (await post(`${base}/api-tokens`, { name: "Сайт" })).data.token;
  const api = async (p) => (await fetch(BASE + "/api/v1" + p, { headers: { Authorization: `Bearer ${token}` } })).json();
  const item = (await api(`/products/${M}`)).item;
  assert.equal(item.variant.group_id, g.id);
  assert.deepEqual(item.variant.values, [{ name: "Колір", value: "Чорний" }, { name: "Розмір", value: "M" }]);
  assert.equal(item.variant.options[0].photos, true);
  assert.equal(item.quantity, 5);

  // від'єднання: товар лишається звичайним, залишок на місці
  assert.equal((await req("DELETE", `${base}/variants/${g.id}/link/${own}`)).status, 200);
  assert.equal((await api(`/products/${own}`)).item.variant, null);
  assert.equal((await api(`/products/${own}`)).item.quantity, 3);
});
