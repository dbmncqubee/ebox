// Знімки екрана для вікна «Допомога»: кожен крок налаштування — кілька знімків дій (на них видно курсор — куди натиснути).
//
//   cd tools && npm install && npm run help-shots        (сайт має бути зібраний: cd web && npm run build)
// Результат: web/public/help/<крок>-<n>.webp. Тексти кроків — web/src/modals/help/steps.js (імена файлів мають збігатися).
// Сервер EBox запускається тут же з порожньою тимчасовою базою; усі імена, пошта, магазини й каси — вигадані.
// Кроки про програму для Windows знімаються з тим самим сайтом і справжнім мостом каси (desktop/src/bridge.js),
// лише термінали вигадані — без мережі магазину.
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { localFonts } from "./fonts.mjs";
import { startPromMock, demoProducts, makeOrder, DEMO_TOKEN } from "./prom-mock.mjs";
import { startNpMock, DEMO_NP_KEY } from "./np-mock.mjs";
import { startRozetkaMock, demoGoods, makeRzOrder, DEMO_RZ } from "./rozetka-mock.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "web/public/help");
const PORT = 18792, BASE = `http://127.0.0.1:${PORT}`;
const W = 1440, H = 810;
const sharp = createRequire(path.join(ROOT, "server/package.json"))("sharp");
const ExcelJS = createRequire(path.join(ROOT, "server/package.json"))("exceljs");

// Вигадана таблиця «зі старої каси» для кроку «Перейдіть з іншої програми»: над таблицею — назва звіту, колонки названо по-своєму
async function oldPosFile(file) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Товари");
  ws.addRows([["Каталог товарів · вивантажено 21.10.2026"], [],
    ["ID товару", "Назва товару", "Штрихкод", "Од. виміру", "Ціна закупівлі", "Ціна товару", "Валюта", "Залишок", "Склад", "Опис"],
    [101, "Чай чорний «Цейлон» 100 г", "4820000301011", "шт", 54, 89, "грн", 36, "Магазин", "Листовий"],
    [102, "Печиво вівсяне 300 г", "4820000301028", "шт", 31.5, 52, "грн", 48, "Магазин", ""],
    [103, "Мед гречаний 0,5 кг", "4820000301035", "шт", 160, 245, "грн", 12, "Центральний склад", "Власна пасіка"],
    [104, "Горіхи волоські", "", "кг", 180, 290, "грн", 7.5, "Центральний склад", ""],
    [105, "Кавоварка гейзерна", "4820000301059", "шт", 14, 22.5, "USD", 4, "Магазин", "Алюміній, 6 чашок"],
    [106, "Фільтри паперові №4", "4820000301066", "уп", 38, 65, "грн", 20, "Магазин", ""]]);
  ws.getColumn(2).width = 30; ws.getColumn(10).width = 22;
  await wb.xlsx.writeFile(file);
}

const only = process.argv[2] ? new RegExp(process.argv[2]) : null;     // npm run help-shots -- tills — лише ці знімки

const CURSOR_JS = String.raw`(() => {
  const ARROW = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11-6.5 1.2L16.8 22l-3.1 1.4-3.6-7.6L4 20z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const raise = (el) => { try { el.hidePopover(); el.showPopover(); } catch (e) {} };
  function setup() {
    if (document.getElementById("__cur")) return;
    const st = document.createElement("style");
    st.textContent = "#__cur,.__rip{position:fixed;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;inset:auto}"
      + "#__cur{width:26px;height:26px;z-index:2147483647}"
      + ".__rip{width:44px;height:44px;border-radius:50%;background:rgba(31,162,101,.35)!important;transform:translate(-50%,-50%) scale(.2);animation:__r .5s ease-out forwards}"
      + "@keyframes __r{to{transform:translate(-50%,-50%) scale(1.4);opacity:0}}";
    document.documentElement.appendChild(st);
    const cur = document.createElement("div"); cur.id = "__cur"; cur.popover = "manual"; cur.innerHTML = ARROW;
    document.documentElement.append(cur);
    const pos = JSON.parse(sessionStorage.getItem("__pos") || "[640,360]");
    cur.style.left = pos[0] + "px"; cur.style.top = pos[1] + "px"; raise(cur);
    addEventListener("mousemove", (e) => { cur.style.left = e.clientX + "px"; cur.style.top = e.clientY + "px"; sessionStorage.setItem("__pos", JSON.stringify([e.clientX, e.clientY])); }, true);
    addEventListener("mousedown", (e) => {
      const r = document.createElement("div"); r.className = "__rip"; r.popover = "manual";
      r.style.left = e.clientX + "px"; r.style.top = e.clientY + "px";
      document.documentElement.appendChild(r); raise(r); raise(cur); setTimeout(() => r.remove(), 600);
    }, true);
    new MutationObserver(() => raise(cur)).observe(document.documentElement, { attributes: true, attributeFilter: ["open"], subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup); else setup();
})();`;

// Програма для ПК у браузері: window.eboxDesktop поверх справжнього мосту каси з вигаданими терміналами
const DESK_JS = String.raw`(() => {
  let settings = { autoUpdate: true, closeAction: "ask", autostart: true, startHidden: false,
    print: { receipt: { mode: "direct", printer: "XP-58" }, label: { mode: "direct", printer: "XP-365B" }, doc: { mode: "dialog", printer: "" }, autoReceipt: true } };
  window.eboxDesktop = {
    version: "1.0.17", platform: "win32",
    call: (m, p) => window.__deskCall(m, p),
    settings: { get: async () => structuredClone(settings), set: async (p) => structuredClone(settings = { ...settings, ...p, print: { ...settings.print, ...(p.print || {}) } }) },
    printers: async () => [{ name: "XP-58", label: "XPrinter XP-58 (чеки)", isDefault: false }, { name: "XP-365B", label: "Xprinter XP-365B (етикетки)", isDefault: false },
      { name: "HP", label: "HP LaserJet M110", isDefault: true }],
    update: { check: async () => ({ state: "none" }), install: async () => false, status: async () => ({ state: "none" }), onStatus: () => () => {} },
    print: async () => ({ ok: true }),
  };
})();`;

async function demoBridge() {
  const { Bridge } = await import(pathToFileURL(path.join(ROOT, "desktop/src/bridge.js")).href);
  const { Config } = await import(pathToFileURL(path.join(ROOT, "desktop/src/config.js")).href);
  const fake = "PAX A35 · ПриватБанк · TID S1AB0001";
  class DemoBridge extends Bridge {
    info() { return { ...super.info(), device: "KASA-01" }; }
    static async auto(cfg) { return { ...cfg, driver: !cfg.driver || cfg.driver === "auto" ? "privat" : cfg.driver }; }
    // auto() вище — і для pc_terminal_save / terminal_save: міст викликає this.constructor.auto
    async terminal_test(p) { return super.terminal_test({ cfg: { ...p.cfg, info: fake, driver: p.cfg?.driver === "auto" || !p.cfg?.driver ? "privat" : p.cfg.driver } }); }
    async terminal_merchants() { return { ok: true, items: [] }; }
    async probe() { return { ok: true, info: fake, tid: "S1AB0001" }; }
    async terminal_scan() { return { ok: true, networks: ["192.168.1.0/24"], items: [{ host: "192.168.1.50", port: 2000, driver: "privat", bank: "ПриватБанк", info: fake }] }; }
    async terminal_scan_usb() { return { ok: true, items: [], ports: [] }; }
    async terminal_com_ports() { return { ports: [] }; }
  }
  return new DemoBridge(new Config(fs.mkdtempSync(path.join(os.tmpdir(), "ebox-desk-"))), "1.0.17", { info() {}, error() {} });
}

class Shots {
  constructor(page) { this.pg = page; }
  static async open(browser, { desk } = {}) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, locale: "uk-UA" });
    await localFonts(ctx);
    await ctx.addCookies([{ name: "theme", value: "light", url: BASE }]);
    await ctx.addInitScript(CURSOR_JS);
    if (desk) {
      await ctx.exposeFunction("__deskCall", (m, p) => desk.call(m, p));
      await ctx.addInitScript(DESK_JS);
    }
    const pg = await ctx.newPage();
    pg.setDefaultTimeout(8000);
    pg.on("pageerror", (e) => console.log("    pageerror:", e.message));
    const s = new Shots(pg);
    s.ctx = ctx;
    return s;
  }
  loc(sel) { return typeof sel === "string" ? this.pg.locator(sel).first() : sel.first(); }
  async settle() {
    await this.pg.waitForLoadState("networkidle").catch(() => {});
    await this.pg.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {});
  }
  async go(p) {
    await this.pg.goto(BASE + p);
    await this.settle();
    await this.noToasts();
    await this.pg.waitForTimeout(400);
  }
  // тости ховаємо, а не видаляємо: їх вузли належать React, і видалення ламає сторінку, коли тост зникає сам
  async noToasts() { await this.pg.evaluate(() => document.querySelectorAll(".toast").forEach((t) => { t.style.visibility = "hidden"; })).catch(() => {}); }
  async point(sel) {
    const l = this.loc(sel);
    await l.scrollIntoViewIfNeeded();
    const b = await l.boundingBox();
    await this.pg.mouse.move(b.x + b.width * 0.55, b.y + b.height * 0.6, { steps: 4 });
    await this.pg.waitForTimeout(150);
  }
  async click(sel, after = 500) {
    await this.point(sel);
    await this.loc(sel).click();
    await this.pg.waitForTimeout(200);
    await this.settle();
    await this.pg.waitForTimeout(after);
  }
  // кошик — вікно: відкрити кнопкою з візком у верхній панелі (порожній кошик не відкривається — спершу товар)
  async openCart() {
    if (await this.pg.locator("#cart-modal").isHidden()) await this.click('[data-modal-open="cart-modal"]', 500);
    await this.pg.waitForTimeout(300);
  }
  async fill(sel, text) { await this.loc(sel).fill(text); }
  // вікно товару: розділ зліва і поля-комбо (сума + валюта чи одиниця) лише цього розділу
  async tab(name) { await this.click(this.pg.locator("dialog[open] .side-nav__item").filter({ hasText: name }), 250); }
  tabCombos() { return this.pg.locator("dialog[open] .product-tab:not([hidden]) .combo__input"); }
  async shot(name) {
    if (process.env.AUDIT) await this.audit(name);
    if (only && !only.test(name)) return;
    await this.noToasts();
    await this.pg.waitForTimeout(300);
    const png = await this.pg.screenshot();
    fs.mkdirSync(OUT, { recursive: true });
    const out = path.join(OUT, `${name}.webp`);
    await sharp(png).resize(1600, 900, { kernel: "lanczos3" }).webp({ quality: 82, effort: 6 }).toFile(out);
    console.log(`  ✓ ${name}.webp (${Math.round(fs.statSync(out).size / 1024)} КБ)`);
  }
  // AUDIT=1 npm run help-shots — на кожному знімку перевірити, що всі кнопки й поля підписані: кнопка-іконка має
  // підказку (title), поле — підпис; знайдене дописується у tools/audit.txt
  async audit(name) {
    const bad = await this.pg.evaluate(() => {
      const out = [], seen = new Set();
      const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
      const words = (el) => { const c = el.cloneNode(true); c.querySelectorAll(".ms, .sr-only, svg").forEach((x) => x.remove()); return c.textContent.replace(/\s+/g, " ").trim(); };
      const where = (el) => { const m = el.closest("dialog[open]"); return (m ? "#" + (m.id || "dialog") + " " : "") + (el.id ? "#" + el.id : el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : el.tagName.toLowerCase()); };
      for (const el of document.querySelectorAll("button, a[href], [role=button], [role=tab], [role=menuitem], [role=option], summary")) {
        if (!vis(el) || el.closest("[aria-hidden=true], .land-preview")) continue;
        const text = words(el), title = el.getAttribute("title"), label = el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") && document.getElementById(el.getAttribute("aria-labelledby"))?.textContent);
        let why = "";
        if (!text && !title) why = label ? "іконка без підказки (title)" : "без підпису";
        if (why) { const k = where(el) + why; if (!seen.has(k)) { seen.add(k); out.push(`${where(el)} [${(el.querySelector(".ms")?.textContent || "").trim()}] — ${why}`); } }
      }
      for (const el of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
        if ((!vis(el) && !el.closest(".check, .switch, label")) || el.closest("[aria-hidden=true]")) continue;
        const named = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title") || el.closest("label") || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
        if (!named) { const k = where(el) + "поле"; if (!seen.has(k)) { seen.add(k); out.push(`${where(el)} <${el.tagName.toLowerCase()} ${el.type || ""}> — поле без підпису`); } }
      }
      return out;
    }).catch(() => []);
    if (bad.length) fs.appendFileSync(path.join(ROOT, "tools/audit.txt"), bad.map((b) => `${name}: ${b}\n`).join(""));
  }
  async api(method, url, body) {
    return this.pg.evaluate(async ([m, u, b]) => {
      const r = await fetch(u, { method: m, headers: { "Content-Type": "application/json", "X-Requested-With": "fetch" }, body: b ? JSON.stringify(b) : undefined });
      return r.json();
    }, [method, url, body]);
  }
}

async function startServer(storage, promUrl, np, rzUrl) {
  // Prom — вигаданий (tools/prom-mock.mjs); обмін — лише на вимогу (кнопки), без фонового таймера
  const env = { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", STORAGE_DIR: storage, BILLING_ENABLED: "0", DATABASE_URL: "", PRRO_SECRET: "help-shots-secret-0123456789abcdef",
    PROM_API_URL: promUrl, CHANNEL_SYNC_IN_PROCESS: "0", NP_API_URL: np.api, NP_PRINT_URL: np.print, NP_SYNC_IN_PROCESS: "0", ROZETKA_API_URL: rzUrl };
  const srv = spawn(process.execPath, [path.join(ROOT, "server/src/index.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  srv.stderr.on("data", (d) => process.stderr.write(d));
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + "/api/site")).ok) return srv; } catch { /* ще стартує */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  srv.kill();
  throw new Error("сервер EBox не запустився");
}

// Вікна інсталятора / оновлення програми: сама сторінка setup.html зі станом, як його надсилає setup.js / updater.js,
// у вікні 640 × 500 з тінню посеред «робочого столу» 1600 × 900
const SETUP_STATES = {
  "desk-2": [{ mode: "install", screen: "welcome", dir: "C:\\Program Files (x86)\\EBox", title: "Встановлення EBox",
    sub: "Облік магазину, каса ПРРО й банківські термінали — у власному вікні на цьому комп'ютері.", action: "Встановити", note: "Версія 1.0.17 · 262 МБ на диску" }, "#b-main"],
  "desk-3": [{ mode: "install", screen: "progress", locked: true, title: "Встановлюємо EBox 1.0.17", steps: ["Підготовка", "Копіювання", "Реєстрація", "Готово"], step: 1,
    sub: "Копіюємо файли програми", percent: 58.3, done: 160e6, total: 274.4e6, files: { done: 61, total: 118 }, file: "resources\\app.asar", verb: "Встановлено", note: "Версія 1.0.17" }, null],
  "desk-4": [{ mode: "install", screen: "message", badge: "check", title: "EBox встановлено",
    text: "Програма — в меню «Пуск» і на робочому столі. Увійдіть тим самим логіном, що й на сайті: магазини, товари й підписка — спільні.",
    launchOption: true, main: "Готово", note: "Версія 1.0.17 · C:\\Program Files (x86)\\EBox" }, "#b-main"],
  "desk-6": [{ mode: "download", screen: "message", badge: "down", title: "Оновлення 1.0.18 готове",
    text: "Оновиться саме, коли ви повністю закриєте EBox. Або зараз: EBox закриється, оновиться й відкриється знову — це до хвилини. Windows попросить дозвіл на зміни.",
    main: "Оновити й перезапустити", second: "Пізніше", note: "У вас версія 1.0.17" }, "#b-main"],
};
async function setupShots(browser) {
  const font = (f) => pathToFileURL(path.join(ROOT, "tools/node_modules/@fontsource-variable/inter/files", f)).href;
  const ctx = await browser.newContext({ viewport: { width: 640, height: 500 }, deviceScaleFactor: 2, locale: "uk-UA", bypassCSP: true });
  await ctx.addInitScript(CURSOR_JS);
  await ctx.addInitScript(() => { window.eboxSetup = { onState: (cb) => { window.__state = cb; }, act() {}, ready() {} }; });
  const pg = await ctx.newPage();
  await pg.goto(pathToFileURL(path.join(ROOT, "desktop/src/setup/setup.html")).href + "?theme=light");
  await pg.addStyleTag({ content: `@font-face{font-family:"Inter";font-weight:100 900;src:url(${font("inter-cyrillic-wght-normal.woff2")})}
    @font-face{font-family:"Inter";font-weight:100 900;src:url(${font("inter-latin-wght-normal.woff2")});unicode-range:U+0000-00FF,U+2000-206F,U+20B4}` });
  await pg.evaluate(() => document.fonts.ready);
  // «робочий стіл»: м'який градієнт у кольорах EBox
  const desktop = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#dfe9e4"/><stop offset=".55" stop-color="#e8edf2"/><stop offset="1" stop-color="#d9e0e8"/></linearGradient>
    <radialGradient id="r" cx=".2" cy=".15" r=".6"><stop offset="0" stop-color="#1fa265" stop-opacity=".18"/><stop offset="1" stop-color="#1fa265" stop-opacity="0"/></radialGradient></defs>
    <rect width="1600" height="900" fill="url(#g)"/><rect width="1600" height="900" fill="url(#r)"/></svg>`)).png().toBuffer();
  const WW = 1024, WH = 800, X = (1600 - WW) / 2, Y = (900 - WH) / 2, R = 16;
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WW}" height="${WH}"><rect width="${WW}" height="${WH}" rx="${R}" fill="#fff"/></svg>`);
  const shadow = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect x="${X}" y="${Y + 18}" width="${WW}" height="${WH}" rx="${R}" fill="#0b1a12" fill-opacity=".22"/></svg>`)).blur(28).png().toBuffer();
  for (const [name, [state, target]] of Object.entries(SETUP_STATES)) {
    if (only && !only.test(name)) continue;
    await pg.evaluate((st) => window.__state(st), state);
    await pg.waitForTimeout(500);
    if (target) { const b = await pg.locator(target).boundingBox(); await pg.mouse.move(b.x + b.width * 0.55, b.y + b.height * 0.6, { steps: 4 }); }
    else await pg.mouse.move(420, 300);
    await pg.waitForTimeout(350);
    const win = await sharp(await pg.screenshot()).resize(WW, WH, { kernel: "lanczos3" }).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
    const out = path.join(OUT, `${name}.webp`);
    await sharp(desktop).composite([{ input: shadow }, { input: win, left: X, top: Y }]).webp({ quality: 84, effort: 6 }).toFile(out);
    console.log(`  ✓ ${name}.webp (${Math.round(fs.statSync(out).size / 1024)} КБ)`);
  }
  await ctx.close();
}

async function main() {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), "ebox-help-"));
  // «опублікована» програма для ПК — щоб на головній був блок завантаження (файл-заглушка)
  const dl = path.join(storage, "downloads/desktop");
  fs.mkdirSync(dl, { recursive: true });
  fs.writeFileSync(path.join(dl, "EBox-Setup-1.0.17.exe"), Buffer.alloc(96 * 1024 * 1024));
  fs.writeFileSync(path.join(dl, "latest.yml"), `version: 1.0.17\npath: EBox-Setup-1.0.17.exe\nreleaseDate: '${new Date().toISOString()}'\n`);
  const P = demoProducts();
  // вигрузка товарів: EBox дає посилання з PUBLIC_URL (https://ebox.org.ua), вигаданий Prom бере файл з локального сервера
  const prom = await startPromMock({ rewrite: ["https://ebox.org.ua", BASE], products: P, orders: [
    makeOrder(70001, [{ ...P[0], qty: 2 }, { ...P[1], qty: 1 }], { customer: 0, minutesAgo: 4 }),
    makeOrder(70002, [{ ...P[2], qty: 1 }], { customer: 1, minutesAgo: 35, payment: "card" }),
    makeOrder(70003, [{ ...P[3], qty: 1 }], { customer: 2, minutesAgo: 80 }),
  ] });
  const npMock = await startNpMock();
  const G = demoGoods();
  const rz = await startRozetkaMock({ goods: G, orders: [
    makeRzOrder(900101, [{ ...G[0], qty: 1 }, { ...G[1], qty: 2 }], { customer: 0, minutesAgo: 12 }),
    makeRzOrder(900102, [{ ...G[1], qty: 1 }], { customer: 1, minutesAgo: 55, paid: true }),
  ] });
  const srv = await startServer(storage, prom.url, npMock, rz.url);
  // --lang=uk-UA: дата й час у полях — «17.10.2026», «14:30», кнопка файлу — українською (як у користувачів на Windows)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ["--lang=uk-UA"],
    env: { ...process.env, LANG: "uk_UA.UTF-8", LANGUAGE: "uk" } });
  try {
    // вигадані люди: касир (реєструється першим) і власниця магазину
    let s = await Shots.open(browser);
    await s.go("/login");
    const reg = (first, last, username, email) => s.api("POST", "/api/auth/register", { first_name: first, last_name: last, username, email, password: "demo12345", password2: "demo12345" });
    await reg("Андрій", "Мельник", "andrii_kasa", "andrii@example.com");
    await s.ctx.clearCookies();
    await s.ctx.addCookies([{ name: "theme", value: "light", url: BASE }]);
    await s.go("/login");
    await reg("Олена", "Ковальчук", "olena_demo", "olena@example.com");
    const cookies = await s.ctx.cookies();

    // 1. Магазин
    await s.go("/stores");
    const createBtn = s.pg.getByRole("button", { name: /Створити магазин/ });
    await s.point(createBtn); await s.shot("store-1");
    await s.click(createBtn);
    const sm = "#store-modal .field__input";
    await s.fill(s.pg.locator(sm).nth(0), "Магазин «Ромашка»"); await s.fill(s.pg.locator(sm).nth(1), "м. Київ, вул. Садова, 1");
    await s.point("#store-modal button[type=submit]"); await s.shot("store-2");
    await s.click("#store-modal button[type=submit]", 900);
    await s.point(".place-row__name"); await s.shot("store-3");
    // мережа: «+ Створити нову мережу» у полі мережі → вікно з назвою (не зберігаємо — далі знімки одного магазину)
    await s.click(createBtn, 500);
    await s.pg.locator("#store-modal select").selectOption("__new");
    await s.pg.waitForTimeout(500);
    await s.fill("#network-name", "Мережа «Ромашка»");
    await s.point("#network-modal button[type=submit]"); await s.shot("store-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    const sid = (await s.api("GET", "/api/stores")).stores?.[0]?.id || Number((await s.pg.locator(".place-row__name").first().getAttribute("href")).split("/").pop());
    // мережа в наявному магазині: налаштування → «Основне» → «Мережа»
    await s.click(".place-row__edit", 600);
    await s.point(s.pg.locator("#store-edit-modal .combo--single").first()); await s.shot("store-5");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);

    // 2. Товар
    await s.go(`/stores/${sid}`);
    await s.point('[data-modal-open="product-modal"]'); await s.shot("product-1");
    await s.click('[data-modal-open="product-modal"]');
    await s.fill(s.pg.getByLabel("Назва", { exact: false }).first(), "Кава мелена 250 г");
    await s.fill("#product-modal [data-product-code]", "KM-250");
    await s.point(s.pg.locator("#product-modal .side-nav__item").filter({ hasText: "Ціни" })); await s.shot("product-2");
    await s.tab("Ціни");
    await s.tabCombos().nth(0).fill("120"); await s.tabCombos().nth(1).fill("189");
    await s.point(s.tabCombos().nth(1)); await s.shot("product-5");
    await s.tab("Залишок");
    await s.tabCombos().nth(0).fill("24");
    await s.point("#product-modal button[type=submit]"); await s.shot("product-6");
    await s.click("#product-modal button[type=submit]", 900);
    await s.point("[data-product-id] [data-edit-product]"); await s.shot("product-3");

    // 2а. Категорії (дерево, як групи на Prom) і характеристики (як на Prom / Rozetka)
    const top = await s.api("POST", `/api/stores/${sid}/categories`, { name: "Кава й чай" });
    await s.api("POST", `/api/stores/${sid}/categories`, { name: "Мелена кава", parent_id: top.category.id });
    await s.go(`/stores/${sid}`);
    await s.pg.waitForSelector("[data-product-id]");
    await s.click(s.pg.locator("[data-product-id]").filter({ hasText: "Кава мелена" }).locator("[data-edit-product]"), 800);
    await s.click("dialog[open] .product-cats__add", 200);
    await s.click("dialog[open] [data-product-category] .cs-btn", 400);
    const catOpt = s.pg.locator("dialog[open] [data-product-category] .cs-option").filter({ hasText: "Мелена кава" });
    await s.point(catOpt); await s.shot("cat-1");
    await s.click(catOpt, 300);
    await s.tab("Характеристики");
    await s.click("dialog[open] [data-param-section-add]", 200);
    const prm = s.pg.locator("dialog[open] [data-product-params] input");
    await prm.nth(0).fill("Про каву");
    await prm.nth(1).fill("Вага"); await prm.nth(2).fill("250 г");
    await s.click("dialog[open] [data-param-add-in]", 200);
    await prm.nth(3).fill("Обсмаження"); await prm.nth(4).fill("середнє");
    await prm.nth(4).blur();
    await s.pg.locator("dialog[open] [data-product-params]").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point("dialog[open] [data-param-add-in]"); await s.shot("param-1");
    await s.click("dialog[open] button[type=submit]", 900);
    // фільтри: іконка над таблицею → вікно «Фільтри й сортування»; звідти ж — нова категорія
    await s.click("[data-filters-open]", 500);
    await s.click("#filters-products .cs-btn", 400);
    await s.point(s.pg.locator("#filters-products .cs-option").filter({ hasText: "Кава й чай" })); await s.shot("cat-3");
    await s.click(s.pg.locator("#filters-products .cs-option").filter({ hasText: "Нова категорія" }), 600);
    await s.pg.locator("#category-modal input[type=text]").first().fill("Чай листовий");
    await s.click("#category-modal .combo .cs-btn", 300);
    await s.click(s.pg.locator("#category-modal .cs-option").filter({ hasText: "Кава й чай" }), 300);
    await s.point("#category-modal [data-category-save]"); await s.shot("cat-2");
    await s.click("#category-modal [data-category-save]", 600);
    await s.click("#filters-products .cs-btn", 400);
    await s.click(s.pg.locator("#filters-products .cs-option").filter({ hasText: "Кава й чай" }), 300);
    await s.pg.locator("#filters-products .combo__input[type=number]").first().fill("50");
    await s.click("#filters-products [data-filters-apply]", 800);
    await s.point("[data-filter-chips] .filter-chip__x"); await s.shot("cat-4");
    await s.click(s.pg.locator("[data-filter-chips] .btn--text"), 600);

    // 2б. Виріб за техкартою: інгредієнти — звичайні товари (кава в кг, молоко в л, цукор у кг)
    for (const [name, unit, buy, qty, sell] of [["Кава в зернах", "kg", "800", "2", "1150"], ["Молоко 2,5%", "l", "40", "6", "52"], ["Цукор", "kg", "30", "3", "42"]]) {
      await s.api("POST", `/api/stores/${sid}/products`, { kind: "product", name, unit, purchase_price: buy, purchase_currency: "UAH", sale_price: sell, sale_currency: "UAH", quantity: qty, min_stock: "0", recipe: "[]" });
    }
    await s.go(`/stores/${sid}`);
    await s.click('[data-modal-open="product-modal"]');
    const recipeKind = s.pg.locator('#product-modal label.segmented__option:has(input[value="recipe"])');
    await s.point(recipeKind); await s.shot("recipe-1");
    await s.click(recipeKind, 300);
    await s.fill(s.pg.getByLabel("Назва", { exact: false }).first(), "Американо з молоком");
    await s.tab("Ціни");
    await s.tabCombos().nth(1).fill("55");
    await s.tab("Склад виробу");
    for (const [q, grams] of [["в зернах", "18"], ["Молоко", "100"], ["Цукор", "5"]]) {
      await s.pg.locator("#product-modal .recipe .search__input").fill(q);
      await s.pg.waitForTimeout(700);
      await s.pg.locator("#product-modal .recipe .doc-results button").first().click();
      await s.pg.waitForTimeout(300);
      await s.pg.locator("#product-modal .recipe .dt__row input").last().fill(grams);
    }
    await s.point(s.pg.locator("#product-modal .recipe .dt__row [data-col=cost]").last()); await s.shot("recipe-2");
    await s.click("#product-modal button[type=submit]", 1000);
    await s.point(".recipe-badge"); await s.shot("recipe-3");

    // 2в. Товари картками: фото на картці (фото — намальоване в браузері й завантажене як у вікні товару)
    const rows = (await s.api("GET", `/api/stores/${sid}/products/rows`)).rows || [];
    const tones = { "Кава мелена 250 г": ["#6b4226", "#b07a45", "coffee"], "Кава в зернах": ["#3b2414", "#8a5a33", "grain"], "Молоко 2,5%": ["#5d7f9e", "#cfe0ee", "local_drink"], "Цукор": ["#b9a27a", "#efe3c8", "deployed_code"] };
    for (const r of rows) {
      const tone = tones[r.name];
      if (!tone) continue;
      await s.pg.evaluate(async ([url, [a, b, icon]]) => {
        const c = Object.assign(document.createElement("canvas"), { width: 800, height: 600 });
        const g = c.getContext("2d"), gr = g.createLinearGradient(0, 0, 800, 600);
        gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, 800, 600);
        await document.fonts.load('260px "Material Symbols Outlined"', icon);
        g.font = '260px "Material Symbols Outlined"'; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillStyle = "rgba(255,255,255,.9)"; g.fillText(icon, 400, 300);
        const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
        const fd = new FormData(); fd.append("photos", blob, "photo.jpg");
        await fetch(url, { method: "POST", body: fd, headers: { "X-Requested-With": "fetch" } });
      }, [`/api/stores/${sid}/products/${r.id}/photos`, tone]);
    }
    await s.go(`/stores/${sid}`);
    const cardsOpt = s.pg.locator('label.segmented__option:has(input[name="products-view"][value="cards"])');
    await s.click(cardsOpt, 600);
    await s.point(s.pg.locator(".product-card").first()); await s.shot("product-4");
    await s.click(s.pg.locator('label.segmented__option:has(input[name="products-view"][value="table"])'), 400);

    // 2в'. Вигляд товарів: налаштування магазину → «Вигляд товарів» → «Налаштувати» — окреме вікно, як конструктор чека.
    // «Таблиця»: шрифт (випадний список), розмір, колонки (жирний / курсив кожної); «Картки»: розмір, фото, поля
    await s.go(`/stores?settings=${sid}&tab=look`);
    await s.pg.waitForSelector("[data-table-look]");
    await s.point("[data-table-look]"); await s.shot("cols-1");
    await s.click("[data-table-look]", 900);
    await s.pg.waitForSelector("#table-designer [data-cols-list]");
    await s.click("#table-designer [data-font-select] .cs-btn", 400);
    await s.pg.evaluate(() => document.fonts.ready);
    await s.point(s.pg.locator(".cs-option").filter({ hasText: "Montserrat" })); await s.shot("cols-2");
    await s.click(s.pg.locator(".cs-option").filter({ hasText: "Montserrat" }), 300);
    await s.pg.locator('#table-designer [data-look-size="table"]').fill("15");
    await s.click('#table-designer [data-col-row="photo"] .switch', 300);
    await s.click('#table-designer [data-col-row="photo"] .colcfg__move .icon-btn:last-child', 300);
    await s.click('#table-designer [data-col-row="min"] .switch', 300);
    await s.click('#table-designer [data-col-row="name"] [data-col-style="bold"]', 200);
    await s.click('#table-designer [data-col-row="code"] [data-col-style="italic"]', 200);
    await s.pg.evaluate(() => document.fonts.ready);
    await s.pg.locator('#table-designer [data-col-row="code"]').evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point('#table-designer [data-col-row="code"] [data-col-style="italic"]'); await s.shot("cols-3");
    // картки: формат 1:1 (фото квадратом), опис увімкнено, ціна — жирна
    await s.click('#table-designer label.segmented__option:has(input[name="look-tab"][value="cards"])', 400);
    await s.click('#table-designer label.card-format:has(input[name="card-photo"][value="1/1"])', 300);
    await s.click('#table-designer [data-col-row="desc"] .switch', 300);
    await s.click('#table-designer [data-col-row="sale"] [data-col-style="bold"]', 200);
    await s.pg.locator("#table-designer .card-formats").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point('#table-designer label.card-format:has(input[value="1/1"])'); await s.shot("cols-5");
    await s.click("#table-designer [data-table-save]", 900);
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.go(`/stores/${sid}`);
    await s.pg.waitForSelector("[data-product-id] .dt-c--photo img");
    await s.pg.evaluate(() => document.fonts.ready);
    await s.point(s.pg.locator("[data-product-id] .dt-c--photo .thumb--btn").first()); await s.shot("cols-4");
    await s.click(s.pg.locator('label.segmented__option:has(input[name="products-view"][value="cards"])'), 600);
    await s.point(s.pg.locator(".product-card").first()); await s.shot("cols-6");
    await s.click(s.pg.locator('label.segmented__option:has(input[name="products-view"][value="table"])'), 400);
    await s.api("POST", `/api/stores/${sid}/product-table`, {});     // далі знімки — зі звичайною таблицею й картками

    // 2г. Акція: олівець у рядку «Цукор» → блок «Акція» → знижка 10%
    const sugar = () => s.pg.locator("[data-product-id]").filter({ hasText: "Цукор" });
    await s.click(sugar().locator("[data-edit-product]"), 800);
    await s.tab("Бонуси");
    const promoSel = s.pg.locator("dialog[open] fieldset.setting").filter({ has: s.pg.locator("legend", { hasText: "Акція" }) }).locator("select").first();
    await promoSel.selectOption("percent"); await s.pg.waitForTimeout(300);
    await s.fill(s.pg.locator("dialog[open]").getByLabel("Знижка, %"), "10");
    await s.pg.locator("dialog[open]").getByLabel("Знижка, %").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point("dialog[open] button[type=submit]"); await s.shot("promo-1");
    await s.click("dialog[open] button[type=submit]", 1000);
    await s.point(sugar().locator(".promo-badge")); await s.shot("promo-2");

    // 2д. Ціни в доларах: у картці «$ USD» біля ціни (без збереження), курс — налаштування магазину → «Валюти»
    await s.click(s.pg.locator("[data-product-id]").filter({ hasText: "Кава в зернах" }).locator("[data-edit-product]"), 800);
    await s.tab("Ціни");
    await s.pg.locator("dialog[open] .combo:has(.combo__input) select").nth(0).selectOption("USD");
    await s.pg.locator("dialog[open] .combo__input").nth(0).fill("19.50");
    await s.pg.locator("dialog[open] .combo:has(.combo__input) select").nth(1).selectOption("USD");
    await s.pg.locator("dialog[open] .combo__input").nth(1).fill("27.90");
    await s.pg.evaluate(() => document.activeElement?.blur());
    await s.pg.locator("dialog[open] .combo:has(.combo__input)").nth(0).evaluate((el) => el.closest(".field").scrollIntoView({ block: "center" }));
    await s.point(s.pg.locator("dialog[open] .combo:has(.combo__input)").nth(1)); await s.shot("usd-1");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(500);
    await s.go(`/stores?settings=${sid}&tab=currency`);
    await s.point(s.pg.locator('#store-edit-modal label.segmented__option:has(input[value="nbu"])')); await s.shot("usd-2");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    // 2е. Додаткова ціна (для майданчиків): у картці — перемикач «така сама, як основна» (вимкнути → своя ціна)
    await s.go(`/stores/${sid}`);
    await s.pg.waitForSelector("[data-product-id]");
    await s.click(s.pg.locator("[data-product-id]").filter({ hasText: "Кава мелена" }).locator("[data-edit-product]"), 800);
    await s.tab("Ціни");
    await s.click("dialog[open] [data-market-price] .switch", 300);
    await s.pg.locator("dialog[open] [data-market-price] .combo__input").fill("199");
    await s.pg.evaluate(() => document.activeElement?.blur());
    await s.pg.locator("dialog[open] [data-market-price]").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point("dialog[open] [data-market-price] .combo__input"); await s.shot("mprice-1");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(500);
    // 2є. Варіанти: у вікні товару — властивості й таблиця залишків (після знімків товари видаляємо, далі таблиця та сама)
    await s.click('[data-modal-open="product-modal"]', 600);
    await s.fill(s.pg.getByLabel("Назва", { exact: false }).first(), "Футболка «Ромашка»");
    await s.tab("Ціни");
    await s.tabCombos().nth(1).fill("450");
    await s.tab("Варіанти");
    await s.point("dialog[open] [data-product-variants] .btn"); await s.shot("variant-1");
    await s.click("dialog[open] [data-product-variants] .btn", 300);
    await s.click(s.pg.locator("dialog[open] .variant-options__add"), 300);
    const vin = s.pg.locator("dialog[open] .variant-option input.field__input");
    await vin.nth(0).fill("Колір"); await vin.nth(1).fill("Біла, Чорна");
    await vin.nth(2).fill("Розмір"); await vin.nth(3).fill("S, M, L, XL");
    await s.click(s.pg.locator("dialog[open] .variant-option").first().locator(".switch").first(), 300);
    await s.point(s.pg.locator("dialog[open] .variant-option").first().locator(".switch").first()); await s.shot("variant-2");
    const vq = s.pg.locator("dialog[open] .variant-qty");
    for (const [i, q] of [[0, "3"], [1, "7"], [2, "4"], [5, "6"], [6, "2"]]) await vq.nth(i).fill(q);
    await s.pg.locator("dialog[open] .variant-table-wrap").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point(vq.nth(5)); await s.shot("variant-3");
    await s.click("dialog[open] button[type=submit]", 1000);
    await s.pg.waitForSelector('[data-product-id]:has-text("Футболка")');
    await s.point(s.pg.locator("[data-product-id]").filter({ hasText: "Футболка" }).first()); await s.shot("variant-4");
    for (const r of (await s.api("GET", `/api/stores/${sid}/products/rows?q=${encodeURIComponent("Футболка")}`)).rows || []) await s.api("POST", `/api/stores/${sid}/products/${r.id}/delete`);
    if (process.env.STOP_AFTER_VARIANTS) return;       // переробити лише знімки варіантів, не проходячи решту

    // 3. Імпорт і експорт
    await s.go("/stores");
    await s.point(".place-row__edit"); await s.shot("excel-1");
    await s.click(".place-row__edit");
    await s.click(s.pg.getByRole("tab", { name: /Імпорт і експорт/ }), 900);
    await s.point('#store-edit-modal a[href$="products/export"]'); await s.shot("excel-2");
    await s.point(s.pg.locator('#store-edit-modal .pref-row[data-sub="products"]').getByRole("button", { name: /Завантажити|Вивантажити/ })); await s.shot("excel-3");
    // 3а. Перенести з іншої програми: таблиця «зі старої каси» → перевірка (без перенесення — далі знімки того самого магазину)
    const migBtn = s.pg.locator("#store-edit-modal").getByRole("button", { name: /Перенести дані/ });
    await s.point(migBtn); await s.shot("mig-1");
    await s.click(migBtn, 700);
    await s.point("#migrate-modal .mig-drop .btn--primary"); await s.shot("mig-2");
    const oldFile = path.join(storage, "old-pos-catalog.xlsx");
    await oldPosFile(oldFile);
    const migResp = s.pg.waitForResponse((r) => r.url().includes("/migrate/file"));
    const chooser = s.pg.waitForEvent("filechooser");
    await s.pg.locator("#migrate-modal .mig-drop .btn--primary").click();
    // файл — вмістом (шлях з кирилицею вибір файлу в Chromium не приймає), під назвою, яку побачить людина
    await (await chooser).setFiles({ name: "Каталог товарів.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: fs.readFileSync(oldFile) });
    await migResp; await s.pg.waitForTimeout(800); await s.settle();
    const barcodeField = s.pg.locator("#migrate-modal .field").filter({ has: s.pg.locator(".field__label", { hasText: /^Штрихкод$/ }) }).first();
    await barcodeField.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point(barcodeField.locator(".cs-btn").first()); await s.shot("mig-3");
    await s.pg.locator("#migrate-modal [data-mig-preview]").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.pg.waitForTimeout(300);
    await s.point("#migrate-modal .modal__footer .btn--primary"); await s.shot("mig-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);

    // 3б. Запаси: прихід, інвентаризація
    await s.go(`/stores/${sid}/stock`);
    await s.point("[data-doc-new]"); await s.shot("stock-1");
    await s.click("[data-doc-new]", 700);
    const kb = s.pg.keyboard;
    for (let i = 0; i < 2; i++) { await kb.type("2000000000001", { delay: 15 }); await kb.press("Enter"); await s.pg.waitForTimeout(600); }
    await kb.type("Цукор", { delay: 30 }); await s.pg.waitForTimeout(600); await kb.press("Enter"); await s.pg.waitForTimeout(500);
    await kb.type("4820000123457", { delay: 15 }); await s.pg.waitForTimeout(700);
    await s.point(s.pg.locator("#doc-modal .doc-result--new")); await s.shot("stock-2");
    await s.pg.locator("#doc-modal [data-find]").fill(""); await s.pg.waitForTimeout(400);
    await s.click("#doc-modal .modal__footer .btn--primary", 1200);
    await s.go(`/stores/${sid}/stock?tab=inventory`);
    await s.click("[data-doc-new]", 700);
    await kb.type("Молоко", { delay: 30 }); await s.pg.waitForTimeout(600); await kb.press("Enter"); await s.pg.waitForTimeout(500);
    await s.pg.locator("#doc-modal [data-qty]").first().fill("3");
    await s.point(s.pg.locator("#doc-modal .modal__footer .btn--primary")); await s.shot("stock-3");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    // спільний незавершений документ — панель над журналом: хто почав, що й скільки вже додано, «Продовжити»
    await s.go(`/stores/${sid}/stock?tab=inventory`);
    await s.point(s.pg.locator("[data-doc-draft] .btn--primary").first()); await s.shot("stock-4");

    // 3в. Склади
    await s.go("/warehouses");
    await s.point("[data-wh-new]"); await s.shot("wh-1");
    await s.click("[data-wh-new]", 600);
    await s.fill("#wh-name", "Центральний склад");
    await s.fill("#wh-address", "м. Київ, вул. Промислова, 4");
    await s.point(s.pg.locator("#warehouse-modal [data-tab='stores']")); await s.shot("wh-2");
    await s.click(s.pg.locator("#warehouse-modal [data-tab='stores']"), 300);
    await s.click(s.pg.locator("[data-wh-store]").first(), 300);
    await s.point(s.pg.locator("#warehouse-modal .modal__footer .btn--primary")); await s.shot("wh-3");
    await s.click("#warehouse-modal .modal__footer .btn--primary", 900);
    await s.click(s.pg.locator(".place-row__name").filter({ hasText: "Центральний склад" }), 900);
    await s.point(s.pg.locator(".sidebar__places .place-switch__btn")); await s.shot("wh-4");
    // вибір місця: картка вгорі лівої панелі → список «Магазини» / «Склади», галочка й шестерня налаштувань
    await s.go(`/stores/${sid}`);
    await s.click(".sidebar__places .place-switch__btn", 500);
    await s.point(s.pg.locator(".place-menu__gear").first()); await s.shot("place-1");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);

    // 4. Касири
    await s.go("/stores");
    await s.click(".place-row__edit");
    await s.click(s.pg.getByRole("tab", { name: /Учасники/ }), 600);
    await s.fill("#member-email", "andrii_kasa");
    await s.point("[data-member-add]"); await s.shot("staff-1");
    await s.click("[data-member-add]", 1000);
    await s.point(s.pg.locator("#store-edit-modal").getByRole("button", { name: /Змінити|Права|Редагувати/ }).first()); await s.shot("staff-2");
    // знижки: права Андрія → «Знижка в кошику» → своя межа 10%, 300 ₴ на чек
    await s.click(s.pg.locator("#store-edit-modal").getByRole("button", { name: /Змінити|Права|Редагувати/ }).first(), 800);
    const discSw = s.pg.locator("#member-modal .perm").filter({ hasText: "Знижка в кошику" }).locator("input");
    if (!(await discSw.isChecked())) { await discSw.check({ force: true }); await s.pg.waitForTimeout(300); }
    await s.click(s.pg.locator("#member-modal .mdisc .segmented__option").filter({ hasText: "Своя" }), 300);
    await s.fill(s.pg.locator("#member-modal .mdisc__grid input").nth(0), "10");
    await s.fill(s.pg.locator("#member-modal .mdisc__grid input").nth(1), "300");
    await s.pg.locator("#member-modal .mdisc").scrollIntoViewIfNeeded();
    await s.point(s.pg.locator("#member-modal .mdisc__grid input").nth(0)); await s.shot("disc-2");
    await s.click("#member-modal [data-member-save]", 900);
    // налаштування «Знижки»: 5% за замовчуванням, не дешевше закупівлі, «Мелена кава» — не більше 3%
    await s.click(s.pg.locator("#store-edit-modal [data-tab='discount']"), 900);
    await s.fill(s.pg.locator("#store-edit-modal .dtab__num input").first(), "5");
    await s.pg.locator("#store-edit-modal .pref-row").filter({ hasText: "Не продавати дешевше закупівлі" }).click();
    await s.click(s.pg.locator("#store-edit-modal .dtab__add .cs-btn"), 400);
    await s.click(s.pg.locator("dialog[open] .cs-option").filter({ hasText: "Мелена кава" }).first(), 400);
    await s.click(s.pg.locator("#store-edit-modal .dtab__mode .cs-btn").first(), 300);
    await s.click(s.pg.locator("dialog[open] .cs-option").filter({ hasText: "Не більше" }).first(), 300);
    await s.fill(s.pg.locator("#store-edit-modal .dtab__rule .dtab__num input").first(), "3");
    await s.point(s.pg.locator("#store-edit-modal .modal__footer .btn--primary")); await s.shot("disc-1");
    await s.click("#store-edit-modal .modal__footer .btn--primary", 900);
    // журнал дій: налаштування магазину → «Журнал»
    await s.click(s.pg.locator("#store-edit-modal [data-tab='logs']"), 900);
    await s.point(s.pg.locator("#store-edit-modal .log").nth(1)); await s.shot("log-1");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);

    // 5. Ключ КЕП: «Налаштування» внизу лівої панелі → «Ключ КЕП»; файл ключа «впізнано» (відповідь сервера підмінено — ключ вигаданий)
    await s.go("/stores");
    await s.click(s.pg.locator(".sidebar").getByRole("button", { name: /Налаштування/ }), 700);
    const kepTab = s.pg.locator("#settings-modal").getByRole("tab", { name: /Ключ КЕП/ });
    await s.point(kepTab); await s.shot("kep-1");
    await s.pg.route("**/api/prro/key/probe", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, provider: "Дія", format: "Key-6.dat", has_certs: true }) }));
    await s.click(kepTab, 700);
    const keyfile = path.join(storage, "Key-6.dat");
    fs.writeFileSync(keyfile, "demo");
    await s.pg.locator("#settings-modal input[type=file]").first().setInputFiles(keyfile);
    await s.pg.waitForTimeout(400);
    await s.fill("#settings-modal input[type=password]", "demo-pass");
    await s.point(s.pg.locator("#settings-modal").getByRole("button", { name: /Завантажити ключ/ })); await s.shot("kep-2");
    await s.pg.unroute("**/api/prro/key/probe");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);

    // 6. ПРРО: ключ «є» → каси з податкової (вигадані) → обрати → «Зберегти»
    const regs = { ok: true, current: null, items: [
      { fiscal_num: "4000123456", local_num: 1, name: "Каса 1", point_name: "Магазин «Ромашка»", point_addr: "м. Київ, вул. Садова, 1", org_name: "ФОП Ковальчук О.", tin: "1234567890" },
      { fiscal_num: "4000123457", local_num: 2, name: "Каса 2", point_name: "Магазин «Ромашка»", point_addr: "м. Київ, вул. Садова, 1", org_name: "ФОП Ковальчук О.", tin: "1234567890" },
      { fiscal_num: "4000765432", local_num: 1, name: "Каса 1", point_name: "Склад на Лісовій", point_addr: "м. Київ, вул. Лісова, 7", org_name: "ФОП Ковальчук О.", tin: "1234567890" }] };
    await s.pg.route("**/prro/registers", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(regs) }));
    await s.pg.route("**/prro/settings", async (r) => {
      const res = await r.fetch();
      const j = await res.json();
      j.cfg = { ...j.cfg, has_key: true, fiscal_num: j.cfg.fiscal_num || "4000123457", mode: j.cfg.mode === "off" ? "test" : j.cfg.mode };
      j.owner_key = j.owner_key || { name: "Ковальчук Олена", provider: "Дія" };
      await r.fulfill({ response: res, body: JSON.stringify(j) });
    });
    await s.go("/stores");
    await s.click(".place-row__edit");
    await s.click(s.pg.getByRole("tab", { name: /ПРРО/ }), 1200);
    const reg2 = s.pg.locator("#store-edit-modal label.pick-row").nth(1);
    await s.point(reg2); await s.shot("prro-1");
    await reg2.click(); await s.pg.waitForTimeout(300);
    await s.point('#store-edit-modal .modal__footer [type="submit"]'); await s.shot("prro-2");
    // автозакриття зміни — унизу вкладки (видно, коли режим не «Вимкнено»)
    await s.pg.locator('#store-edit-modal label.segmented__option:has(input[name="prro_mode"][value="test"])').click().catch(() => {});
    await s.pg.waitForTimeout(300);
    const autoSw = s.pg.locator("#store-edit-modal [data-sub=auto-close] .switch");
    await autoSw.scrollIntoViewIfNeeded(); await s.click(autoSw, 300);
    await s.pg.locator("#prro-auto-at").fill("23:45");
    await s.pg.evaluate(() => { document.activeElement?.blur(); getSelection()?.removeAllRanges(); });
    await s.point("#prro-auto-at"); await s.shot("prro-3");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    // 6б. Друк: шаблони етикеток, конструктор етикетки й чека, принтер на цьому комп'ютері
    await s.go("/stores");
    await s.click(".place-row__edit");
    const printTab = s.pg.locator("#store-edit-modal").getByRole("tab", { name: /Друк/ });
    await s.click(printTab, 900);
    const editLbl = s.pg.locator("#store-edit-modal").getByRole("button", { name: /Редагувати/ }).first();
    await s.point(editLbl); await s.shot("print-1");
    await s.click(editLbl, 900);
    await s.click(s.pg.locator("#label-designer .lbd__box").nth(2), 300);
    await s.point(s.pg.locator("#label-designer .lbd__handle--se")); await s.shot("print-2");
    await s.pg.locator("#label-designer .modal__footer").getByRole("button", { name: "Скасувати" }).click(); await s.pg.waitForTimeout(500);
    await s.click(s.pg.locator("#store-edit-modal").getByRole("button", { name: /Налаштувати чек/ }), 900);
    // блок у прикладі клікається — відкриваються його налаштування; ширина стрічки — у вкладці «Папір і шрифт»
    await s.click(s.pg.locator('#receipt-designer .rcd__preview [data-b]').nth(4), 400);
    await s.click('#receipt-designer label.segmented__option:has(input[name="rcd-pane"][value="paper"])', 400);
    await s.point(s.pg.locator("#receipt-designer label.segmented__option", { hasText: "80 мм" })); await s.shot("print-3");
    await s.pg.locator("#receipt-designer .modal__footer .btn").nth(1).click(); await s.pg.waitForTimeout(400);
    // вагові етикетки — окремий список шаблонів, той самий конструктор
    const wSec = s.pg.locator('#store-edit-modal [data-sub="weight"]');
    await wSec.evaluate((el) => el.scrollIntoView({ block: "center" })); await s.pg.waitForTimeout(300);
    await s.point(wSec.getByRole("button", { name: /Редагувати/ }).first()); await s.shot("print-6");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    // друк етикетки з рядка товару: шаблон, копії
    await s.go(`/stores/${sid}`);
    await s.click(s.pg.locator("[data-product-id]").filter({ hasText: "Кава мелена" }).locator('button[aria-label="Друк етикетки"]').first(), 900);
    await s.pg.evaluate(() => { document.activeElement?.blur(); getSelection()?.removeAllRanges(); });
    await s.point("#label-modal .modal__footer .btn--primary"); await s.shot("print-5");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.ctx.close();

    // 7. Програма для ПК: блок завантаження на головній (гість)
    const guest = await Shots.open(browser);
    await guest.go("/");
    await guest.pg.evaluate(() => document.getElementById("download")?.scrollIntoView({ block: "center" }));
    await guest.pg.waitForTimeout(500);
    await guest.point("#download .btn--primary"); await guest.shot("desk-1");
    // тарифи на головній: «Бізнес» — зі своєю кількістю магазинів
    await guest.pg.evaluate(() => document.getElementById("pricing")?.scrollIntoView({ block: "start" }));
    await guest.pg.waitForTimeout(400);
    await guest.click(guest.pg.locator(".bill-period .segmented__option").last(), 300);
    await guest.click(guest.pg.locator(".bill-stores .qty-stepper__btn").last(), 300);
    await guest.point(guest.pg.locator(".bill-stores .qty-stepper__btn").last()); await guest.shot("bill-1");
    await guest.ctx.close();
    // 7б. Інсталятор і вікно оновлення програми (desktop/src/setup/setup.html) — на «робочому столі»
    await setupShots(browser);

    // 8. Програма для Windows: «Налаштування», каси й термінали — справжній міст каси, вигадані термінали
    const desk = await demoBridge();
    s = await Shots.open(browser, { desk });
    await s.ctx.addCookies(cookies);
    await s.go("/stores");
    await s.click(s.pg.locator(".sidebar").getByRole("button", { name: /Налаштування/ }), 600);
    await s.click(s.pg.locator("#settings-modal").getByRole("tab", { name: /Система/ }), 500);
    await s.point(s.pg.locator("#settings-modal").getByText("Запускати разом з комп'ютером")); await s.shot("desk-5");
    await s.click(s.pg.locator("#settings-modal").getByRole("tab", { name: /Друк/ }), 500);
    await s.point(s.pg.locator("#settings-modal label.segmented__option", { hasText: "Одразу на принтер" }).first()); await s.shot("print-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    // термінали — обладнання ПК, як принтери: «Налаштування» → «Термінали» → «Додати термінал» (автопошук; другий — вручну)
    await s.click(s.pg.locator(".sidebar").getByRole("button", { name: /Налаштування/ }), 600);
    await s.click(s.pg.locator("#settings-modal").getByRole("tab", { name: /Термінали/ }), 500);
    const addTerm = s.pg.locator("#settings-modal").getByRole("button", { name: /Додати термінал/ });
    await s.point(addTerm); await s.shot("term-1");
    await s.click(addTerm, 400);
    await s.click(s.pg.locator("#settings-modal").getByRole("button", { name: /Шукати термінали/ }), 900);
    await s.click("#settings-modal .pick-list li.pick-row", 900);
    await s.fill('#settings-modal input[id$="-tname"]', "PAX біля входу");
    const saveTerm = s.pg.locator("#settings-modal").getByRole("button", { name: /Зберегти термінал/ });
    await s.point(saveTerm); await s.shot("term-2");
    await s.click(saveTerm, 1200);
    await s.click(addTerm, 400);
    await s.click("#settings-modal .option-box:nth-child(2) .option-box__head", 300);
    await s.fill('#settings-modal input[id$="-host"]', "192.168.1.51");
    await s.fill('#settings-modal input[id$="-tname"]', "PAX у залі");
    await s.click(s.pg.locator("#settings-modal").getByRole("button", { name: /Перевірити зв'язок/ }).first(), 900);
    await s.point(saveTerm); await s.shot("term-3");
    await s.click(saveTerm, 1200);
    await s.point(s.pg.locator("#settings-modal .pref-row").nth(1).getByRole("button", { name: /Змінити/ })); await s.shot("term-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    // каса: «Додати касу» → назва + «Це цей комп'ютер» → вікно каси: термінали ПК уже ввімкнено, зірочка — основний
    await s.go(`/stores?settings=${sid}&tab=tills`);
    await s.pg.waitForTimeout(600);
    const addTill = s.pg.locator("#store-edit-modal").getByRole("button", { name: /Додати касу/ });
    await s.point(addTill); await s.shot("tills-1");
    await s.click(addTill, 700);
    await s.fill("#till-name", "Каса біля входу");
    await s.point(s.pg.locator("#till-modal .modal__footer .btn--primary")); await s.shot("tills-2");
    await s.click(s.pg.locator("#till-modal .modal__footer .btn--primary"), 1500);
    await s.point(s.pg.locator("#till-modal .list-row").nth(1).getByRole("button", { name: /основним/ })); await s.shot("tills-3");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.ctx.close();

    // 8б. Підакцизний товар: картка з УКТЗЕД і маркою, кошик із полем сканера марок
    s = await Shots.open(browser);
    await s.ctx.addCookies(cookies);
    await s.go(`/stores/${sid}`);
    // нова картка: «Що це» → «Підакцизний»
    await s.click('[data-modal-open="product-modal"]', 600);
    const exKind = s.pg.locator('dialog[open] label.segmented__option:has(input[value="excise"])');
    await s.click(exKind, 300);
    await s.fill(s.pg.getByLabel("Назва", { exact: false }).first(), "Горілка «Козацька» 0,5 л");
    await s.point(exKind); await s.shot("excise-1");
    // код УКТЗЕД: «Обрати з класифікатора» → пошук «горілка» → код → «Обрати»
    await s.click(s.pg.locator("dialog[open] .uktzed-pick"), 600);
    await s.pg.locator("#uktzed-picker .search__input").pressSequentially("горілка", { delay: 40 }); await s.pg.waitForTimeout(400);
    await s.click(s.pg.locator("#uktzed-picker .uktzed-tree__code").first(), 300);
    await s.point("#uktzed-picker .modal__footer .btn--primary"); await s.shot("excise-2");
    await s.click("#uktzed-picker .modal__footer .btn--primary", 500);
    await s.pg.locator("dialog[open] .uktzed-name").scrollIntoViewIfNeeded();
    await s.point(s.pg.locator("dialog[open] .uktzed-name")); await s.shot("excise-3");
    await s.tab("Ціни");
    await s.tabCombos().nth(0).fill("140"); await s.tabCombos().nth(1).fill("229");
    await s.tab("Залишок");
    await s.tabCombos().nth(0).fill("24");
    await s.click("dialog[open] button[type=submit]", 1000);
    const vodka = s.pg.locator("[data-product-id]").filter({ hasText: "Козацька" });
    await s.point(vodka.locator(".excise-badge")); await s.shot("excise-4");
    await s.click(vodka.locator("[data-add-to-cart]"), 200);
    await s.click(vodka.locator("[data-add-to-cart]"), 200);
    await s.openCart();
    const stamp = s.pg.locator("#cart-modal .stamp-box .search__input").first();
    await stamp.fill("АААВ 512367"); await stamp.press("Enter"); await s.pg.waitForTimeout(300);
    await s.point(s.pg.locator("#cart-modal .stamp-box .search__input").first()); await s.shot("excise-5");
    await s.pg.locator("#cart-modal .cart-line__remove").first().click(); await s.pg.waitForTimeout(300);
    // налаштування магазину → «Податки»: акциз у чеку, години продажу алкоголю (без збереження)
    await s.go("/stores");
    await s.click(".place-row__edit", 600);
    await s.click("#store-edit-modal [data-tab='excise']", 600);
    await s.click(s.pg.locator('#store-edit-modal [data-sub="hours"] .switch'), 400);
    await s.fill("#alc-from", "08:00"); await s.fill("#alc-to", "23:00");
    await s.pg.evaluate(() => document.activeElement?.blur());
    await s.point("#alc-to"); await s.shot("excise-6");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.ctx.close();

    // 8в. Вагові товари: картка в кг (код ваг — сам), «зважити» — етикетка з вагою, скан етикеток у кошик;
    //     потім ваги з друком етикеток: налаштування магазину → «Ваги»
    s = await Shots.open(browser);
    await s.ctx.addCookies(cookies);
    await s.go(`/stores/${sid}`);
    const ean = (d12) => d12 + String((10 - ([...d12].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
    for (const [name, buy, sale, qty] of [["Яблука Голден", "28", "45", "60"], ["Сир «Голландський»", "310", "420", "8"]]) {
      await s.api("POST", `/api/stores/${sid}/products`, { kind: "product", name, unit: "kg", purchase_price: buy, purchase_currency: "UAH", sale_price: sale, sale_currency: "UAH", quantity: qty, min_stock: "0", recipe: "[]" });
    }
    await s.go(`/stores/${sid}`);
    await s.click('[data-modal-open="product-modal"]', 600);
    await s.fill(s.pg.getByLabel("Назва", { exact: false }).first(), "Ковбаса «Лікарська»");
    const wKind = s.pg.locator('dialog[open] label.segmented__option:has(input[value="weighed"])');
    await s.click(wKind, 300);
    await s.point(wKind); await s.shot("weight-1");
    await s.tab("Ціни");
    await s.tabCombos().nth(0).fill("260"); await s.tabCombos().nth(1).fill("349");
    await s.tab("Залишок");
    await s.tabCombos().nth(0).fill("12");
    await s.click("dialog[open] button[type=submit]", 1000);
    // зважити: кнопка з вагами в рядку яблук → вага → превью етикетки
    const appleRow = s.pg.locator("[data-product-id]").filter({ hasText: "Яблука" });
    await s.click(appleRow.getByRole("button", { name: /Зважити/ }), 900);
    await s.pg.locator("#label-weight").pressSequentially("1,234", { delay: 40 });
    await s.pg.waitForTimeout(500);
    await s.point("#label-modal .modal__footer .btn--primary"); await s.shot("weight-2");
    const appleCode = await s.pg.evaluate(() => document.querySelector("#label-modal .lb-dig")?.textContent?.replace(/\s/g, ""));
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    // на касі: скан двох етикеток — два рядки з вагою
    const plu = Number(appleCode.slice(2, 7));
    for (const code of [appleCode, ean("22" + String(plu + 1).padStart(5, "0") + "00386")]) {
      await s.pg.keyboard.type(code, { delay: 12 }); await s.pg.keyboard.press("Enter"); await s.pg.waitForTimeout(900);
    }
    await s.noToasts();
    await s.openCart();
    await s.point(s.pg.locator("#cart-modal .line-meta--scale").first()); await s.shot("weight-3");
    await s.click(s.pg.locator("#cart-modal").getByRole("button", { name: "Очистити" }), 400);
    // без етикетки: кошик у рядку → вікно «Вага»
    await s.click(s.pg.locator("[data-product-id]").filter({ hasText: "Сир" }).locator("[data-add-to-cart]"), 600);
    await s.pg.locator("#weigh-input").pressSequentially("0,850", { delay: 40 });
    await s.pg.waitForTimeout(300);
    await s.point("#weight-modal .modal__footer .btn--primary"); await s.shot("weight-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);

    // ваги з друком етикеток: налаштування магазину → «Ваги»
    await s.go("/stores");
    await s.click(".place-row__edit", 600);
    await s.click("#store-edit-modal [data-tab='scales']", 600);
    await s.pg.locator("#store-edit-modal .wb-parts").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.pg.waitForTimeout(300);
    await s.point('#store-edit-modal [data-sub="format"] select'); await s.shot("scale-1");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.ctx.close();

    // 9. Продаж
    s = await Shots.open(browser);
    await s.ctx.addCookies(cookies);
    // 9а. Зміна каси — у лівій панелі (ПРРО в тестовому режимі й стан зміни вигадані: у податкову нічого не йде)
    let shiftState = null;
    const ctxRoute = async (r) => {
      const res = await r.fetch(); const j = await res.json();
      j.prro = { ...(j.prro || {}), mode: "test", testing: true, unfiscal: 0, shift: shiftState };
      await r.fulfill({ response: res, body: JSON.stringify(j) });
    };
    await s.pg.route(`**/api/stores/${sid}/ctx`, ctxRoute);
    await s.go(`/stores/${sid}`);
    await s.point(".shift-nav__btn--closed"); await s.shot("shift-1");
    shiftState = { opened: "09:00", opened_by: "Ковальчук О.", cash: 1500, stale: false };
    await s.pg.evaluate(() => window.dispatchEvent(new Event("ebox:ctx-reload"))); await s.pg.waitForTimeout(800);
    await s.click(".shift-nav__btn", 500);
    await s.point(s.pg.locator(".shift-nav__item").first()); await s.shot("shift-2");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.pg.unroute(`**/api/stores/${sid}/ctx`, ctxRoute);
    await s.go(`/stores/${sid}`);
    // кошик — вікно: спершу товари (кнопкою з візком у рядку), число на кнопці кошика, потім відкрити його
    const coffee = s.pg.locator("[data-product-id]").filter({ hasText: "Кава мелена" }).locator("[data-add-to-cart]");
    await s.click(coffee, 400); await s.click(coffee, 500);
    await s.point('[data-modal-open="cart-modal"]'); await s.shot("sale-1");
    await s.openCart();
    await s.pg.locator('#cart-modal label:has(input[value="cash"])').click();
    await s.fill("#cart-cash", "500");
    await s.point("#cart-modal .cart__foot .btn--primary"); await s.shot("sale-2");
    await s.click("#cart-modal .cart__foot .btn--primary", 1400);
    await s.point("#receipt-modal .modal__footer .btn"); await s.shot("sale-3");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    // кілька покупців: стіл 1 — кава, «+» — стіл 2, на ньому молоко; потім прибираємо все, як було
    await s.click(coffee, 400);
    await s.openCart();
    await s.click("#cart-modal [data-desk-add]", 400);
    await s.click(s.pg.locator("#cart-modal").getByRole("button", { name: "До товарів" }), 500);
    const milk = s.pg.locator("[data-product-id]").filter({ hasText: "Молоко" }).locator("[data-add-to-cart]");
    await s.click(milk, 400); await s.click(milk, 400);
    await s.openCart();
    await s.point("#cart-modal [data-desk-add]"); await s.shot("sale-4");
    // стрілка біля кнопки кошика — список столів, не відкриваючи кошик
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.click("[data-desk-menu]", 300);
    await s.point('[data-desk-pick="1"]'); await s.shot("sale-5");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.openCart();
    await s.click(s.pg.locator("#cart-modal").getByRole("button", { name: "Очистити" }), 300);
    await s.click('#cart-modal .desks__tab:has([data-desk="2"]) .desks__del', 300);
    await s.click(s.pg.locator("#cart-modal").getByRole("button", { name: "Очистити" }), 400);
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    // знижка в кошику: у рядку — % чи ₴; кнопка «Знижка» — на весь чек або категорію
    await s.click(coffee, 400); await s.click(milk, 400);
    await s.openCart();
    await s.fill(s.pg.locator("#cart-modal [data-disc-for]").first(), "10");
    await s.point(s.pg.locator("#cart-modal [data-disc-for]").first()); await s.shot("disc-3");
    await s.click("#cart-modal .cart__disc-btn", 600);
    await s.click(s.pg.locator("#cart-discount-modal .segmented__option").filter({ hasText: "Сума" }), 300);
    await s.fill("#cart-discount-modal .price-input__field", "20");
    await s.point("#cart-discount-modal .modal__footer .btn--primary"); await s.shot("disc-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.click(s.pg.locator("#cart-modal").getByRole("button", { name: "Очистити" }), 400);

    // 10. Клієнти й бонуси: клієнтка з бонусами (через API), бонусна програма, телефон у кошику
    await s.api("POST", `/api/stores/${sid}/bonus`, { enabled: true, mode: "percent", value: "5", min_total: "0", max: "0" });
    for (const [phone, name, note] of [["0671234567", "Шевченко Ірина", "Постійна покупниця"], ["0509876543", "Бондар Олег", ""], ["0631112233", "Ткаченко Марія", "Оптові замовлення"]]) {
      await s.api("POST", `/api/stores/${sid}/customers`, { phone, name, note });
    }
    const cust = ((await s.api("GET", `/api/stores/${sid}/customers`)).customers || []).find((c) => /Шевченко/.test(JSON.stringify(c)));
    if (cust) await s.api("POST", `/api/stores/${sid}/customers/${cust.id}`, { phone: "0671234567", name: "Шевченко Ірина", note: "Постійна покупниця", bonus: "84.50" });
    await s.go(`/stores/${sid}/customers`);
    await s.point("[data-customer-new]"); await s.shot("cust-1");
    await s.go(`/stores?settings=${sid}&tab=bonus`);
    await s.pg.waitForSelector("#store-edit-modal [data-bonus-enabled]");
    await s.point('#store-edit-modal .modal__footer [type="submit"]'); await s.shot("cust-2");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.go(`/stores/${sid}`);
    await s.click(s.pg.locator("[data-product-id]").filter({ hasText: "Кава мелена" }).locator("[data-add-to-cart]"), 400);
    await s.openCart();
    await s.pg.locator("#cart-phone").pressSequentially("0671234567", { delay: 30 });
    await s.pg.waitForTimeout(1200);
    await s.pg.locator("#cart-bonus").fill("50"); await s.pg.waitForTimeout(300);
    await s.pg.evaluate(() => document.activeElement?.blur());
    await s.point("#cart-bonus"); await s.shot("cust-3");
    await s.click(s.pg.locator("#cart-modal").getByRole("button", { name: "Очистити" }), 400);

    // 11. Звіти й повернення
    await s.go(`/stores/${sid}/reports`);
    await s.point(s.pg.locator('button[aria-label="Відкрити чек"]').first()); await s.shot("rep-1");
    await s.click(s.pg.getByRole("button", { name: "Фільтри" }), 600);
    await s.point(s.pg.locator("#filters-modal .segmented__option").nth(1)); await s.shot("rep-2");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    const saleNo = (await s.api("GET", `/api/stores/${sid}/reports?period=today`)).rows?.find((r) => r.type === "receipt" && !r.is_return)?.number;
    await s.click('[data-modal-open="return-modal"]', 600);
    await s.fill("#return-number", String(saleNo || 1));
    await s.point(s.pg.locator("#return-modal").getByRole("button", { name: /Знайти/ })); await s.shot("ret-1");
    await s.click(s.pg.locator("#return-modal").getByRole("button", { name: /Знайти/ }), 900);
    await s.pg.locator("#return-modal .ret-line__check:not([disabled])").first().check(); await s.pg.waitForTimeout(300);
    await s.point("#return-modal .modal__footer .btn--primary"); await s.shot("ret-2");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.ctx.close();

    // 12. Продажі онлайн: Prom → налаштування, товари, замовлення
    s = await Shots.open(browser);
    await s.ctx.addCookies(cookies);
    await s.go("/stores");
    for (const [name, sku, buy, sale, qty] of [["Чай чорний «Цейлон» 100 г", "4820000301011", "54", "89", "24"], ["Печиво вівсяне 300 г", "4820000301028", "31.5", "52", "30"],
      ["Мед гречаний 0,5 кг", "4820000301035", "160", "245", "8"], ["Мед липовий 0,5 кг", "4820000301042", "170", "260", "5"]]) {
      await s.api("POST", `/api/stores/${sid}/products`, { kind: "product", name, sku, unit: "pcs", purchase_price: buy, purchase_currency: "UAH", sale_price: sale, sale_currency: "UAH", quantity: qty, min_stock: "1", recipe: "[]" });
    }
    await s.go(`/stores?settings=${sid}&tab=online`);
    await s.pg.waitForTimeout(600);
    const SE = "#store-edit-modal";
    await s.point(`${SE} [data-connect=prom]`); await s.shot("prom-1");
    await s.click(`${SE} [data-connect=prom]`, 500);
    await s.pg.locator(`${SE} input[type=password]`).fill(DEMO_TOKEN);
    await s.pg.locator(`${SE} .ch-actions`).evaluate((el) => el.scrollIntoView({ block: "end" }));
    await s.point(`${SE} .ch-actions .btn--primary`); await s.shot("prom-2");
    // бонуси покупцям замовлень — тут же (бонусна програма вже ввімкнена в «Клієнтах»)
    await s.pg.locator(`${SE} [data-ch-bonus]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.click(`${SE} [data-ch-bonus] .switch`, 300);
    await s.point(`${SE} [data-ch-bonus] .switch`); await s.shot("prom-5");
    await s.click(`${SE} .ch-actions .btn--primary`, 2500);
    const promBtns = s.pg.locator(`${SE} [data-account=prom] .ch-card__btns .btn`);
    await s.click(promBtns.first(), 1500);
    await s.point(promBtns.nth(1)); await s.shot("prom-3");
    // «Товари» — одне вікно з двома вкладками: «Товари EBox» (вигрузка) і «Товари Prom» (зіставлення)
    await s.click(promBtns.nth(1), 1000);
    const XM = "#export-modal";
    await s.click(`${XM} .segmented__option:has(input[value=remote])`, 900);
    const lipa = s.pg.locator(`${XM} [data-offer]`).filter({ hasText: "Мед липовий" });
    await s.click(lipa.locator("[data-offer-pick]"), 300);
    await lipa.locator(".offer__find input").fill("Мед лип");      // не посимвольно: кирилицю playwright вставляє текстом, у цьому полі курсор тоді стає на початок
    await s.pg.waitForTimeout(800);
    await s.point(lipa.locator(".doc-result").first()); await s.shot("prom-4");
    await s.click(lipa.locator(".doc-result").first(), 800);

    // вигрузка: вкладка «Товари EBox» — лише те, чого ще немає на Prom; категорія — угорі, над пошуком
    await s.click(`${XM} .segmented__option:has(input[value=ebox])`, 1200);
    await s.point(`${XM} [data-export-cat] .cs-btn`); await s.shot("exp-1");
    // нова категорія — прямо в списку: лише створюється (на Prom стане групою з першими товарами)
    await s.click(`${XM} [data-export-cat] .cs-btn`, 500);
    await s.point(s.pg.locator(`${XM} [data-export-cat] .cs-option`).last()); await s.shot("exp-6");
    await s.click(s.pg.locator(`${XM} [data-export-cat] .cs-option`).last(), 600);
    await s.pg.locator("#category-modal input[type=text]").first().fill("Кава в зернах");
    await s.click("#category-modal [data-category-save]", 800);
    for (const i of [0, 1, 2]) await s.click(s.pg.locator(`${XM} [data-export-row]`).nth(i).locator("input[type=checkbox]"), 300);
    await s.point(`${XM} [data-export-send]`); await s.shot("exp-2");
    // кроки відправлення: поки Prom завантажує файл — і коли все готово
    await s.click(`${XM} [data-export-send]`, 1600);
    await s.point(`${XM} [data-export-job] .exp-step.is-running`); await s.shot("exp-3");
    await s.pg.waitForSelector(`${XM} [data-export-job].exp-job--done`, { timeout: 30000 });
    await s.pg.waitForTimeout(1200);
    // «Товари Prom»: фільтр за категорією; вибрані — перенести в категорію чи видалити з Prom
    await s.click(`${XM} .segmented__option:has(input[value=remote])`, 1500);
    await s.click(`${XM} [data-offers-cat] .cs-btn`, 500);
    await s.point(s.pg.locator(`${XM} [data-offers-cat] .cs-option`).filter({ hasText: "Кава в зернах" })); await s.shot("exp-5");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(200);
    for (const i of [0, 1]) await s.click(s.pg.locator(`${XM} [data-offer]`).nth(i).locator(".check input"), 300);
    await s.pg.locator(`${XM} [data-offers-bar]`).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await s.point(`${XM} [data-offers-move] .cs-btn`); await s.shot("exp-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(300);

    // Rozetka: логін і пароль кабінету продавця → картка поруч із Prom
    await s.go(`/stores?settings=${sid}&tab=online`);
    await s.pg.waitForTimeout(600);
    await s.click(`${SE} [data-connect=rozetka]`, 500);
    await s.pg.locator(`${SE} .tabs__panel:not([hidden]) input[type=text]`).first().fill(DEMO_RZ.username);
    await s.pg.locator(`${SE} .tabs__panel:not([hidden]) input[type=password]`).fill(DEMO_RZ.password);
    await s.point(`${SE} .ch-actions .btn--primary`); await s.shot("rz-1");
    await s.click(`${SE} .ch-actions .btn--primary`, 2500);
    await s.pg.locator(`${SE} [data-account=rozetka]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.pg.waitForTimeout(1500);
    await s.point(s.pg.locator(`${SE} [data-account=rozetka] .ch-card__btns .btn`).nth(1)); await s.shot("rz-2");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);

    // замовлення: список (лічильник у меню), вікно замовлення, відправлення з ТТН, скасування
    await s.go(`/stores/${sid}/orders`);
    await s.point(s.pg.locator("[data-order]").first()); await s.shot("ord-1");
    await s.click(s.pg.locator("[data-order]").first(), 900);
    await s.point(s.pg.locator("#order-modal .modal__footer .btn--primary")); await s.shot("ord-2");
    await s.click(s.pg.locator("#order-modal .modal__footer .btn--primary"), 900);
    await s.click(s.pg.locator("#order-modal .modal__footer .btn--primary"), 600);
    await s.pg.locator("#order-modal .ord-form input").fill("20450123456789");
    await s.point(s.pg.locator("#order-modal .modal__footer .btn--primary")); await s.shot("ord-3");
    await s.click(s.pg.locator("#order-modal .modal__footer .btn--primary"), 900);
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.click(s.pg.locator("[data-order]").filter({ hasText: "70002" }), 900);
    await s.click(s.pg.locator("#order-modal .modal__footer .btn--danger"), 500);
    await s.point(s.pg.locator("#order-modal .modal__footer .btn--danger")); await s.shot("ord-4");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);

    // 13. Нова пошта: ключ, звідки відправляємо, умови й автоматика, ТТН із замовлення
    await s.go(`/stores?settings=${sid}&tab=np`);
    await s.pg.waitForTimeout(600);
    await s.pg.locator(`${SE} input[type=password]`).fill(DEMO_NP_KEY);
    await s.point(`${SE} .ch-actions .btn--primary`); await s.shot("np-1");
    await s.click(`${SE} .ch-actions .btn--primary`, 1500);
    const snd = s.pg.locator(`${SE} .np-sender`).first();
    await s.click(snd.locator(".cs-btn").first(), 300);
    await s.click(s.pg.locator(`${SE} [role=option]`).filter({ hasText: "Ковальчук" }).first(), 300);
    await snd.locator(".np-pick input").nth(0).pressSequentially("Лоз", { delay: 40 }); await s.pg.waitForTimeout(800);
    await s.click(snd.locator(".doc-result").first(), 300);
    await snd.locator(".np-pick input").nth(1).click(); await s.pg.waitForTimeout(400);
    await snd.locator(".np-pick input").nth(1).pressSequentially("1", { delay: 40 }); await s.pg.waitForTimeout(800);
    await s.point(snd.locator(".doc-result").first()); await s.shot("np-2");
    await s.click(snd.locator(".doc-result").first(), 300);
    // «Оплата й доставка» — із замовлення; «Стан посилок» — «Відправлене» / «Виконане» самі (параметрів посилки тут немає)
    await s.pg.locator(`${SE} [data-sub=auto]`).scrollIntoViewIfNeeded();
    await s.pg.waitForTimeout(300);
    await s.point(s.pg.locator(`${SE} .ch-actions .btn--primary`).last()); await s.shot("np-3");
    await s.click(s.pg.locator(`${SE} .ch-actions .btn--primary`).last(), 800);
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.go(`/stores/${sid}/orders`);
    await s.click(s.pg.locator("[data-order]").filter({ hasText: "70003" }), 1200);
    // прийняття: «Прийняти» → вага й розміри посилки → «Прийняти й створити ТТН»
    await s.point(s.pg.locator("#order-modal [data-accept]")); await s.shot("acc-1");
    await s.click(s.pg.locator("#order-modal [data-accept]"), 900);
    await s.pg.locator("#order-modal .np-form input").first().fill("0,8");
    await s.pg.locator("#order-modal .np-form").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await s.pg.waitForTimeout(300);
    await s.point(s.pg.locator("#order-modal [data-ttn-create]")); await s.shot("np-4");
    await s.click(s.pg.locator("#order-modal .modal__footer .btn--primary"), 1500);
    await s.pg.locator("#order-modal .np-box").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await s.point(s.pg.locator("#order-modal .np-box__btns .btn").first()); await s.shot("np-5");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);

    // «Що нового»: усі підключення в одній вкладці і замовлення з Prom і Rozetka разом
    await s.go(`/stores?settings=${sid}&tab=online`);
    await s.pg.waitForTimeout(800);
    await s.pg.locator(`${SE} [data-account=rozetka]`).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await s.pg.waitForTimeout(300);
    await s.point(s.pg.locator(`${SE} [data-account=np] .ch-card__btns .btn`)); await s.shot("online-1");
    await s.pg.keyboard.press("Escape"); await s.pg.waitForTimeout(400);
    await s.go(`/stores/${sid}/orders?st=all`);
    await s.point(s.pg.locator("[data-order]").filter({ hasText: "70003" }).locator(".ord-np")); await s.shot("online-2");
    await s.ctx.close();
  } finally {
    await browser.close();
    srv.kill();
    prom.close();
    npMock.close();
    rz.close();
    // Windows ще тримає файл бази (сервер щойно зупинено) — кілька спроб; не вийшло — тимчасова папка лишається, знімки вже є
    try { fs.rmSync(storage, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
    catch (e) { console.warn(`Не вдалося прибрати ${storage}: ${e.code}`); }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
