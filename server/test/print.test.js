// Шаблони етикеток у мережі: спільні для всіх магазинів, а основний кожен магазин обирає свій; чек — свій у кожного.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = 7300 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-print-"));
let srv;
before(async () => {
  srv = spawn(process.execPath, ["src/index.js"], { cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: tmp, BILLING_ENABLED: "0", SECRET_KEY: "test-secret", DATABASE_URL: "",
      CHANNEL_SYNC_IN_PROCESS: "0", NP_SYNC_IN_PROCESS: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  for (let i = 0; i < 100; i++) { try { await fetch(BASE + "/api/me"); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(async () => { if (srv && srv.exitCode === null) { const gone = new Promise((r) => srv.once("exit", r)); srv.kill(); await gone; } fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

let cookie = "";
async function req(method, url, body) {
  const res = await fetch(BASE + url, { method, headers: { "X-Requested-With": "fetch", "Content-Type": "application/json", Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: res.status, data: await res.json() };
}
const label = (name) => ({ name, w: 58, h: 40, els: [] });

test("етикетка, створена в одному магазині мережі, є в усіх, але основною стає лише там, де її обрали", async () => {
  await req("POST", "/api/auth/register", { first_name: "Олена", last_name: "Ковальчук", username: "olena_pr", email: "o@example.com", password: "password1", password2: "password1" });
  await req("POST", "/api/stores", { name: "Магазин А" });
  let r = await req("GET", "/api/stores");
  const A = r.data.stores[0].id;
  await req("POST", "/api/stores", { name: "Магазин Б", network_id: String(r.data.networks[0].id) });
  const B = (await req("GET", "/api/stores")).data.stores.find((s) => s.name === "Магазин Б").id;
  // окремий магазин (інша мережа) — чужих шаблонів не бачить
  await req("POST", "/api/stores", { name: "Окремий" });
  const C = (await req("GET", "/api/stores")).data.stores.find((s) => s.name === "Окремий").id;

  r = await req("POST", `/api/stores/${A}/print/labels`, { data: label("Цінник А") });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const la = r.data.id;
  let a = (await req("GET", `/api/stores/${A}/print`)).data;
  let b = (await req("GET", `/api/stores/${B}/print`)).data;
  assert.equal(a.labels.find((l) => l.id === la).is_default, true);          // перший шаблон у магазині А — основний там
  const inB = b.labels.find((l) => l.id === la);
  assert.ok(inB, "шаблон є в магазині Б");
  assert.equal(inB.is_default, false);                                        // у Б — лише у виборі; основний — стандартний
  assert.equal(inB.own, false);
  assert.equal(inB.store_name, "Магазин А");
  assert.equal(b.is_chain, true);
  assert.equal((await req("GET", `/api/stores/${C}/print`)).data.labels.length, 0);

  // Б створює свій і обирає основним шаблон з А — в А основний не змінюється
  r = await req("POST", `/api/stores/${B}/print/labels`, { data: label("Цінник Б") });
  const lb = r.data.id;
  b = (await req("GET", `/api/stores/${B}/print`)).data;
  assert.equal(b.labels.find((l) => l.id === lb).is_default, true);
  r = await req("POST", `/api/stores/${B}/print/labels/${la}/default`);
  assert.equal(r.status, 200);
  b = (await req("GET", `/api/stores/${B}/print`)).data;
  a = (await req("GET", `/api/stores/${A}/print`)).data;
  assert.equal(b.labels.find((l) => l.id === la).is_default, true);
  assert.equal(a.labels.find((l) => l.id === la).is_default, true);
  assert.equal(a.labels.find((l) => l.id === lb).is_default, false);
  // Б може змінити шаблон з А (власник мережі) — зміна видна всім
  r = await req("POST", `/api/stores/${B}/print/labels`, { id: la, data: label("Цінник мережі") });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await req("GET", `/api/stores/${A}/print`)).data.labels.find((l) => l.id === la).name, "Цінник мережі");
  // окремий магазин не може чіпати шаблони мережі
  assert.equal((await req("POST", `/api/stores/${C}/print/labels/${la}/default`)).status, 404);
  // видалили — зникає в усіх; у Б основним стає свій перший
  r = await req("POST", `/api/stores/${A}/print/labels/${la}/delete`);
  assert.equal(r.status, 200);
  b = (await req("GET", `/api/stores/${B}/print`)).data;
  assert.deepEqual(b.labels.map((l) => [l.id, l.is_default]), [[lb, true]]);
  assert.equal((await req("GET", `/api/stores/${A}/print`)).data.labels.find((l) => l.id === la), undefined);
});
