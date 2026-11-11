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

// Друк з телефона на принтері каси: каса в тій самій мережі — одразу; в іншій (VPN, мобільний інтернет) — з позначкою far;
// немає жодної, що віддає принтер, — причина (no_share / no_till), щоб телефон пояснив, а не мовчав
test("друк з телефона: каса в іншій мережі — far, не віддає принтер — no_share, завдання доходить до каси", async () => {
  const A = (await req("GET", "/api/stores")).data.stores.find((s) => s.name === "Магазин А").id;
  const base = `/api/stores/${A}`;
  const ipReq = async (method, url, body, ip) => {
    const res = await fetch(BASE + url, { method, headers: { "X-Requested-With": "fetch", "Content-Type": "application/json", Cookie: cookie, "X-Real-IP": ip }, body: body ? JSON.stringify(body) : undefined });
    return res.json();
  };
  let r = await ipReq("GET", `${base}/remote-printers?kind=label`, null, "10.0.0.1");
  assert.deepEqual([r.items.length, r.reason], [0, "none"], "кас немає — телефон друкує через браузер, як раніше");
  r = await req("POST", `${base}/workstations`, { name: "Каса 1" });
  const wsId = r.data.created.id;
  r = await req("POST", `${base}/workstations/${wsId}/bind`, { device: "ПК тест" });
  const token = r.data.token;
  r = await ipReq("GET", `${base}/remote-printers?kind=label`, null, "10.0.0.1");
  assert.equal(r.reason, "no_till", "каса є, але ПК не на зв'язку");
  // ПК стукає, але віддає лише принтер чеків
  await ipReq("POST", `${base}/workstations/${wsId}/print-poll`, { token, share: true, printers: { receipt: { name: "XP-58" } } }, "10.0.0.1");
  r = await ipReq("GET", `${base}/remote-printers?kind=label`, null, "10.0.0.1");
  assert.deepEqual([r.items.length, r.reason], [0, "no_share"]);
  // віддає й етикетки; телефон — в іншій мережі
  await ipReq("POST", `${base}/workstations/${wsId}/print-poll`, { token, share: true, printers: { receipt: { name: "XP-58" }, label: { name: "Xprinter 365B" } } }, "10.0.0.1");
  r = await ipReq("GET", `${base}/remote-printers?kind=label`, null, "77.1.2.3");
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].far, true);
  r = await ipReq("GET", `${base}/remote-printers?kind=label`, null, "10.0.0.1");
  assert.equal(r.items[0].far, false);
  r = await ipReq("POST", `${base}/print-jobs`, { workstation_id: wsId, kind: "label", html: "<html><body>x</body></html>", opts: { width: 58, height: 40 } }, "77.1.2.3");
  assert.equal(r.ok, true, "з іншої мережі теж можна");
  r = await ipReq("POST", `${base}/workstations/${wsId}/print-poll`, { token, share: true, printers: { label: { name: "Xprinter 365B" } } }, "10.0.0.1");
  assert.equal(r.jobs.length, 1);
  assert.equal(r.jobs[0].printer, "Xprinter 365B");
});

// Каса — в іншому магазині користувача (не відкритому на телефоні): телефон її бачить; черга — у телефона й на касі
test("друк з телефона: каса іншого магазину, черга з місцем, скасування й повтор", async () => {
  const stores = (await req("GET", "/api/stores")).data.stores;
  const A = stores.find((s) => s.name === "Магазин А").id, C = stores.find((s) => s.name === "Окремий").id;
  const ipReq = async (method, url, body, ip = "10.0.0.5") => {
    const res = await fetch(BASE + url, { method, headers: { "X-Requested-With": "fetch", "Content-Type": "application/json", Cookie: cookie, "X-Real-IP": ip }, body: body ? JSON.stringify(body) : undefined });
    return res.json();
  };
  let r = await req("POST", `/api/stores/${C}/workstations`, { name: "Каса Ц" });
  const wsId = r.data.created.id;
  const token = (await req("POST", `/api/stores/${C}/workstations/${wsId}/bind`, { device: "ПК" })).data.token;
  const poll = () => ipReq("POST", `/api/stores/${C}/workstations/${wsId}/print-poll`, { token, share: true, printers: { label: { name: "Zebra" } } });
  await poll();
  r = await ipReq("GET", `/api/stores/${A}/remote-printers?kind=label`);
  const item = r.items.find((x) => x.ws_id === wsId);
  assert.ok(item, "каса іншого магазину видна з магазину А");
  assert.equal(item.ws_name, "ПК", "у списку — сам комп'ютер (ім'я з програми), а не каса");
  assert.equal(item.far, false);
  const send = (title) => ipReq("POST", `/api/stores/${A}/print-jobs`, { workstation_id: wsId, kind: "label", html: "<html><body>x</body></html>", title, opts: { copies: 2 } });
  const j1 = (await send("Кава")).id, j2 = (await send("Чай")).id;
  r = await ipReq("GET", `/api/stores/${A}/print-queue`);
  const q = Object.fromEntries(r.items.map((x) => [x.id, x]));
  assert.deepEqual([q[j1].place, q[j2].place, q[j1].till, q[j1].copies], [1, 2, "ПК", 2]);
  // скасувати друге; перше забирає каса й повідомляє про помилку → можна надіслати ще раз
  assert.equal((await ipReq("POST", `/api/stores/${A}/print-jobs/${j2}/cancel`, {})).ok, true);
  r = await poll();
  assert.deepEqual(r.jobs.map((x) => x.id), [j1], "скасоване каса не забирає");
  r = await ipReq("POST", `/api/stores/${A}/print-jobs/${j1}/cancel`, {});
  assert.equal(r.ok, false, "те, що друкується, не скасувати");
  await ipReq("POST", `/api/stores/${C}/workstations/${wsId}/print-jobs/${j1}/done`, { token, ok: false, error: "Немає паперу" });
  r = await ipReq("POST", `/api/stores/${C}/workstations/${wsId}/print-queue`, { token });
  const t1 = r.items.find((x) => x.id === j1);
  assert.deepEqual([t1.state, t1.error, t1.from], ["error", "Немає паперу", "Ковальчук О."]);
  assert.equal(r.items.find((x) => x.id === j2).state, "cancelled");
  assert.equal((await ipReq("POST", `/api/stores/${A}/print-jobs/${j1}/retry`, {})).ok, true);
  r = await poll();
  assert.deepEqual(r.jobs.map((x) => x.id), [j1], "після «Ще раз» каса забирає завдання знову");
  await ipReq("POST", `/api/stores/${C}/workstations/${wsId}/print-jobs/${j1}/done`, { token, ok: true });
  r = await ipReq("GET", `/api/stores/${A}/print-queue`);
  assert.equal(r.items.find((x) => x.id === j1).state, "done");
});

// Каса з підтвердженням: завдання не забирає сама — людина на касі «Друкувати» (accept) чи «Відхилити»; свої каси ПК не бачить (exclude)
test("каса з підтвердженням: accept / reject, exclude своїх кас", async () => {
  const stores = (await req("GET", "/api/stores")).data.stores;
  const A = stores.find((s) => s.name === "Магазин А").id;
  const ipReq = async (method, url, body, ip = "10.0.0.7") => {
    const res = await fetch(BASE + url, { method, headers: { "X-Requested-With": "fetch", "Content-Type": "application/json", Cookie: cookie, "X-Real-IP": ip }, body: body ? JSON.stringify(body) : undefined });
    return res.json();
  };
  const wsId = (await req("POST", `/api/stores/${A}/workstations`, { name: "Каса Пит" })).data.created.id;
  const token = (await req("POST", `/api/stores/${A}/workstations/${wsId}/bind`, { device: "ПК" })).data.token;
  const base = `/api/stores/${A}/workstations/${wsId}`;
  const poll = () => ipReq("POST", `${base}/print-poll`, { token, share: true, printers: { label: { name: "Godex", ask: true }, receipt: { name: "POS" } } });
  await poll();
  let r = await ipReq("GET", `/api/stores/${A}/remote-printers?kind=label`);
  const it = r.items.find((x) => x.ws_id === wsId);
  assert.equal(it.ask, true);
  r = await ipReq("GET", `/api/stores/${A}/remote-printers?kind=label&exclude=${wsId}`);
  assert.ok(!r.items.some((x) => x.ws_id === wsId), "свою касу ПК не пропонує");
  const send = (title) => ipReq("POST", `/api/stores/${A}/print-jobs`, { workstation_id: wsId, kind: "label", html: "<html><body>y</body></html>", title });
  const j1 = (await send("Кава")).id, j2 = (await send("Чай")).id;
  r = await poll();
  assert.deepEqual([r.jobs.length, r.waiting], [0, 2], "з підтвердженням каса нічого не забирає сама");
  r = await ipReq("GET", `/api/stores/${A}/print-queue`);
  assert.equal(r.items.find((x) => x.id === j1).hold, true);
  r = await ipReq("POST", `${base}/print-jobs/${j1}/accept`, { token });
  assert.equal(r.job.html, "<html><body>y</body></html>");
  await ipReq("POST", `${base}/print-jobs/${j1}/done`, { token, ok: true });
  r = await ipReq("POST", `${base}/print-jobs/${j2}/reject`, { token });
  assert.equal(r.ok, true);
  r = await ipReq("POST", `${base}/print-queue`, { token });
  const q = Object.fromEntries(r.items.map((x) => [x.id, x]));
  assert.deepEqual([q[j1].state, q[j2].state, q[j2].hold], ["done", "rejected", false]);
  assert.equal((await ipReq("POST", `${base}/print-jobs/${j2}/accept`, { token })).ok, false, "відхилене вже не надрукувати");
  // «Приймати друк» вимкнено — каси немає в списку
  await ipReq("POST", `${base}/print-poll`, { token, share: false, off: true, printers: {} });
  r = await ipReq("GET", `/api/stores/${A}/remote-printers?kind=label`);
  assert.ok(!r.items.some((x) => x.ws_id === wsId), "вимкнена каса не в списку");
  await poll();
  // чеки на цій касі — одразу: каса забирає сама
  r = await ipReq("GET", `/api/stores/${A}/remote-printers?kind=receipt`);
  assert.equal(r.items.find((x) => x.ws_id === wsId).ask, false);
  const j3 = (await ipReq("POST", `/api/stores/${A}/print-jobs`, { workstation_id: wsId, kind: "receipt", html: "<html><body>z</body></html>", title: "Чек" })).id;
  r = await poll();
  assert.deepEqual(r.jobs.map((x) => x.id), [j3], "чеки — одразу, етикетки — з підтвердженням");
});
