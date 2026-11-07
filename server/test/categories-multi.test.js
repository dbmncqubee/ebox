// Кілька категорій у товару: основна (необов'язкова) + додаткові. Товар видно в кожній — у фільтрі EBox і в API для сайту.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 6100 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-cats-"));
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

test("товар у кількох категоріях", async () => {
  await post("/api/auth/register", { first_name: "Ігор", last_name: "Мото", username: "moto", email: "moto@example.com", password: "password1", password2: "password1" });
  await post("/api/stores", { name: "Мотомагазин", address: "Лозова" });
  const base = `/api/stores/${(await get("/api/stores")).data.stores[0].id}`;
  const cat = async (name, parent_id) => (await post(`${base}/categories`, { name, parent_id })).data.category.id;
  const parts = await cat("Запчастини"), gens = await cat("Генератори"), starters = await cat("Стартери", parts), sale = await cat("Розпродаж");

  let r = await post(`${base}/products`, { name: "Стартер ручний", sale_price: "500", quantity: "2", unit: "pcs",
    category_id: String(starters), extra_categories: [String(gens), String(sale), String(gens), String(starters)] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const id = r.data.id;
  const rowOf = async () => (await get(`${base}/products/rows?ids=${id}`)).data.rows[0];
  assert.deepEqual((await rowOf()).form.extra_categories, [String(gens), String(sale)], "без повторів і без основної");
  const inCat = async (c) => (await get(`${base}/products/rows?cat=${c}`)).data.rows.map((x) => x.id);
  for (const c of [starters, parts, gens, sale]) assert.deepEqual(await inCat(c), [id], `видно в категорії ${c}`);
  const counts = new Map((await get(`${base}/categories`)).data.categories.map((c) => [c.id, c.n]));
  assert.equal(counts.get(gens), 1);

  // основну прибрали — першою стає перша додаткова
  r = await post(`${base}/products/${id}/edit`, { ...(await rowOf()).form, category_id: "", extra_categories: [String(sale)] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await rowOf()).form.category_id, String(sale));
  assert.deepEqual((await rowOf()).form.extra_categories, []);
  assert.deepEqual(await inCat(gens), []);

  // видалили категорію — з додаткових вона просто зникає
  r = await post(`${base}/products/${id}/edit`, { ...(await rowOf()).form, extra_categories: [String(gens)] });
  assert.equal(r.status, 200);
  assert.equal((await req("DELETE", `${base}/categories/${gens}`)).status, 200);
  assert.deepEqual((await rowOf()).form.extra_categories, []);
});
