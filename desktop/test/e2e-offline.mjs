// Наскрізна перевірка офлайн-режиму в справжньому Electron (не входить у npm test — запускати вручну):
//   npx electron test/e2e-offline.mjs
// Сервер EBox (локально, тимчасова база) → вхід, магазин, товар → програма зберігає дані → сервер зупинено →
// продаж на тій самій сторінці (без перезавантаження) → сервер знову → черга відправилась сама, залишок на сервері менший.
import { app, BrowserWindow, session } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OfflineManager } from "../src/offline/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, "../../server");
const PORT = 5700 + Math.floor(Math.random() * 200), ORIGIN = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-e2e-"));
app.setPath("userData", path.join(tmp, "user"));
const results = [];
const check = (name, ok, extra = "") => { results.push(ok); console.log(`${ok ? "✔" : "✖"} ${name}${extra ? " — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let srv = null;
async function startServer() {
  srv = spawn(process.execPath.includes("electron") ? "node" : process.execPath, ["src/index.js"], { cwd: SERVER, shell: true,
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: path.join(tmp, "server"), BILLING_ENABLED: "0", SECRET_KEY: "e2e", DATABASE_URL: "", ELECTRON_RUN_AS_NODE: "" },
    stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { await fetch(ORIGIN + "/api/me"); return; } catch { await sleep(150); } }
  throw new Error("server did not start");
}
async function stopServer() {
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(srv.pid), "/T", "/F"], { shell: true });
  else srv.kill();
  for (let i = 0; i < 50; i++) { try { await fetch(ORIGIN + "/api/me"); await sleep(150); } catch { return; } }
}

app.whenReady().then(async () => {
  try {
    await startServer();
    const ses = session.defaultSession;
    const m = new OfflineManager({ dir: path.join(tmp, "offline"), origin: () => ORIGIN, isSite: (u) => u.startsWith(ORIGIN), binding: () => null,
      log: { info: () => {}, error: (...a) => console.log("  log:", ...a) }, unavailable: "недоступно" });
    m.install(ses);
    const w = new BrowserWindow({ show: false });
    await w.loadURL(ORIGIN + "/");
    const js = (s) => w.webContents.executeJavaScript(s);
    const call = (method, u, b) => js(`fetch(${JSON.stringify(u)},{method:${JSON.stringify(method)},headers:{"X-Requested-With":"fetch","Content-Type":"application/json"}${b ? `,body:${JSON.stringify(JSON.stringify(b))}` : ""}}).then(r=>r.json())`);
    const reg = await call("POST", "/api/auth/register", { first_name: "Олена", last_name: "Коваль", username: "kasa_e2e", email: "e2e@e.com", password: "password1", password2: "password1" });
    if (!reg.ok) throw new Error("register: " + JSON.stringify(reg));
    const c1 = await call("POST", "/api/stores", { name: "Магазин 1", address: "Київ" });
    if (!c1.ok) throw new Error("store: " + JSON.stringify(c1));
    await call("POST", "/api/stores", { name: "Магазин 2", address: "Львів" });
    const stores = (await call("GET", "/api/stores")).stores;
    const s1 = stores.find((s) => s.name === "Магазин 1").id, s2 = stores.find((s) => s.name === "Магазин 2").id;
    const p = (await call("POST", `/api/stores/${s1}/products`, { name: "Кава", sale_price: "100", quantity: "10", unit: "pcs" })).id;
    const p2 = (await call("POST", `/api/stores/${s2}/products`, { name: "Чай", sale_price: "50", quantity: "5", unit: "pcs" })).id;
    await m.refresh();
    check("дані збережено для обох магазинів (ПК не прив'язаний як каса)", !!m.snap(s1)?.state && !!m.snap(s2)?.state && m.ready());
    const href = await js("location.href");
    await stopServer();
    // сайт ще не знає, що сервера немає: перший же запит — і відповідає каса
    let r = await call("POST", `/api/stores/${s1}/sell`, { payment: "cash", items: [{ id: p, qty: 3 }], cash_given: "500" });
    check("продаж без зв'язку на тій самій сторінці", r.ok === true && (await js("location.href")) === href, r.error || r.number);
    r = await call("POST", `/api/stores/${s2}/sell`, { payment: "card", items: [{ id: p2, qty: 1 }] });
    check("продаж без зв'язку в іншому магазині", r.ok === true, r.error || r.number);
    r = await call("GET", `/api/stores/${s1}/products/rows?ids=${p}`);
    check("залишок на касі мінус продане", r.rows?.[0]?.qty === "7", r.rows?.[0]?.qty);
    // зміна картки, прихід, новий товар і видалення — теж без зв'язку
    r = await call("POST", `/api/stores/${s1}/products/${p}/edit`, { ...r.rows[0].form, name: "Кава мелена", sale_price: "120" });
    check("зміна товару без зв'язку", r.ok === true, r.error);
    r = await call("POST", `/api/stores/${s1}/stock`, { kind: "income", lines: [{ id: p, qty: "5" }] });
    check("прихід без зв'язку", r.ok === true, r.error || r.message);
    const np = (await call("POST", `/api/stores/${s1}/products`, { name: "Цукор", sale_price: "40", quantity: "3", unit: "pcs" })).id;
    r = await call("POST", `/api/stores/${s1}/sell`, { payment: "cash", items: [{ id: np, qty: 1 }] });
    check("новий товар продано без зв'язку", r.ok === true, r.error);
    r = await call("POST", `/api/stores/${s2}/products/${p2}/delete`);
    check("видалення без зв'язку", r.ok === true, r.error);
    r = await call("GET", `/api/stores/${s1}/products/rows?ids=${p}`);
    check("на касі: нова назва, ціна, 7 + 5", r.rows?.[0]?.name === "Кава мелена" && r.rows[0].cart.price === "120.00" && r.rows[0].qty === "12", JSON.stringify(r.rows?.[0]));
    check("статус: без зв'язку, у черзі 7", !m.status().online && m.status().queue === 7, JSON.stringify(m.status()));
    const page = await js("fetch('/stores').then(r=>r.text())");
    check("сторінка сайту — з копії в програмі", page.includes('id="root"'));
    await startServer();
    m.probedAt = 0;
    await m.tick();
    check("сервер повернувся — черга відправилась сама", m.status().online && m.status().queue === 0, JSON.stringify(m.status()));
    r = await call("GET", `/api/stores/${s1}/products/rows?ids=${p}`);
    check("на сервері: 12, нова назва й ціна", r.rows?.[0]?.qty === "12" && r.rows[0].name === "Кава мелена" && r.rows[0].cart.price === "120.00", JSON.stringify(r.rows?.[0]));
    r = await call("GET", `/api/stores/${s1}/products/rows?q=${encodeURIComponent("Цукор")}`);
    check("новий товар на сервері, продано 1", r.rows?.[0]?.qty === "2", JSON.stringify(r.rows?.[0]));
    r = await call("GET", `/api/stores/${s1}/stock?kind=income`);
    check("прихід — у журналі сервера", r.docs?.length === 1, JSON.stringify(r.docs));
    r = await call("GET", `/api/stores/${s2}/products/rows?ids=${p2}`);
    check("видалений товар зник на сервері", r.rows?.length === 0, JSON.stringify(r.rows));
    r = await call("GET", `/api/stores/${s2}/reports?period=today`);
    check("продаж другого магазину — у звіті сервера", r.summary?.count === 1, JSON.stringify(r.summary));
    r = await call("GET", "/api/me");
    check("вхід не злетів", !!r.user);
  } catch (e) { console.log("✖ помилка:", e); results.push(false); }
  finally {
    if (srv) await stopServer();
    console.log(results.every(Boolean) ? "ALL OK" : "FAILED");
    app.exit(results.every(Boolean) ? 0 : 1);
  }
});
