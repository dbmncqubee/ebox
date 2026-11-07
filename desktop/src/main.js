// EBox для Windows: той самий сайт EBox у власному вікні (Chromium з Electron, без Edge WebView),
// плюс каса цього ПК — банківські термінали (мережа / USB), трей, автозапуск і автооновлення.
//
//   EBox.exe                   відкрити вікно (якщо програма вже працює — показати її вікно)
//   EBox.exe --hidden          так програму запускає система при вході: лише трей, без вікна
//   змінна EBOX_URL     інша адреса сайту (розробка: http://127.0.0.1:5000)
import { app, BrowserWindow, WebContentsView, Menu, Notification, Tray, ipcMain, nativeImage, nativeTheme, net, shell, session } from "electron";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { Config } from "./config.js";
import { Bridge } from "./bridge.js";
import { Updater } from "./updater.js";
import { listDrivers } from "./printer-list.js";
import { printHtml, printers } from "./print.js";
import { PrinterDrivers, vendorPage } from "./printer-drivers.js";
import { setAutostart } from "./autostart.js";
import { OfflineManager } from "./offline/index.js";
import { BYPASS } from "./offline/http.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8"));
// Адреси сайту EBox по черзі (package.json → ebox.sites): відкривається перша, що відповідає як сервер EBox.
const SITES = (process.env.EBOX_URL ? [process.env.EBOX_URL] : pkg.ebox?.sites || [pkg.ebox?.site || "https://ebox.org.ua"])
  .map((u) => new URL(u).origin);
const SITE = SITES[0];
const PAY_HOSTS = [/(^|\.)liqpay\.ua$/];           // оплата підписки відкривається в цьому ж вікні
const ICON = path.join(HERE, "..", "assets", process.platform === "win32" ? "icon.ico" : "icon.png");
const TRAY_ICON = path.join(HERE, "..", "assets", "tray.png");

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId("ua.org.ebox.desktop");

// --- журнал: ebox.log у папці налаштувань (надішліть його в підтримку, якщо щось не працює) ---
const logFile = path.join(app.getPath("userData"), "ebox.log");
function write(level, args) {
  const line = `${new Date().toISOString()} ${level} ${args.map((a) => (a instanceof Error ? a.stack : typeof a === "string" ? a : JSON.stringify(a))).join(" ")}\n`;
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1_000_000) fs.renameSync(logFile, logFile + ".1");
    fs.appendFileSync(logFile, line);
  } catch { /* журнал — не головне */ }
  if (!app.isPackaged) process.stdout.write(line);
}
const log = { info: (...a) => write("INFO", a), warn: (...a) => write("WARN", a), error: (...a) => write("ERROR", a) };

const config = new Config(app.getPath("userData"));
const bridge = new Bridge(config, app.getVersion(), log);
let win = null, view = null, tray = null, quitting = false;
// Адреса, на якій сайт зараз справді відповідає: ebox.org.ua або www.ebox.org.ua (поки домен переїжджає,
// працювати може лише один із них). Перевіряємо обидва; з переадресаціями — беремо кінцеву адресу.
let ORIGIN = SITE;
// Адреса підходить, лише якщо і головна сторінка, і /api/site відкриваються без циклу переадресацій
// і саме сервером EBox (а не старою сторінкою хостингу чи заглушкою реєстратора). Беремо кінцеву адресу.
async function probe(o) {
  // BYPASS — повз офлайн-режим: питаємо справжній сервер, а не збережену копію
  const page = await net.fetch(o + "/", { ...BYPASS, signal: AbortSignal.timeout(7000), cache: "no-store" });
  if (!page.ok) throw new Error(`головна: HTTP ${page.status}`);
  const final = new URL(page.url).origin;
  const r = await net.fetch(final + "/api/site", { ...BYPASS, signal: AbortSignal.timeout(7000), cache: "no-store" });
  if (!r.ok || !Array.isArray((await r.json().catch(() => ({}))).plans)) throw new Error("не сервер EBox");
  return final;
}
async function pickOrigin(skip = []) {
  if (process.env.EBOX_URL) return SITE;
  for (const o of SITES) {
    if (skip.includes(o)) continue;
    try { return await probe(o); } catch (e) { log.info("сайт не відповідає", o, String(e?.message || e)); }
  }
  return SITES.find((o) => !skip.includes(o)) || SITE;
}
// Скинути все, що могло «запам'ятати» стару переадресацію: кеш (там і 301), DNS-кеш, кеш авторизації.
// Cookie (вхід у кабінет) не чіпаємо.
async function resetNet(ses) {
  await Promise.all([
    ses.clearCache(), ses.clearHostResolverCache(), ses.clearAuthCache(),
    ses.clearStorageData({ storages: ["cachestorage", "serviceworkers"] }),
  ].map((p) => p.catch(() => {})));
}
let lastUpd = null;
const updater = new Updater({ feed: `${SITE}/download/desktop/`, config, log, onStatus: (s) => { send("desk:update", s); updBalloon(s); }, beforeQuit: () => { quitting = true; },
  theme: () => themeName(), icon: ICON });

const send = (ch, data) => { if (view && !view.webContents.isDestroyed()) view.webContents.send(ch, data); };
// ebox.org.ua і www.ebox.org.ua — той самий сайт (хостинг може переадресовувати з одного на інше)
const bare = (u) => { const x = new URL(u); return `${x.protocol}//${x.hostname.replace(/^www\./, "")}:${x.port}`; };
const sameSite = (u) => { try { return SITES.some((o) => bare(o) === bare(u)); } catch { return false; } };
const fromSite = (frame) => sameSite(frame?.url || "");

// --- Офлайн-режим: програма перехоплює запити вікна до сайту — сервер відповідає, запит іде на сервер, ні — відповідає
// сама каса (offline/); сторінка при цьому не перезавантажується, зв'язок повернувся — продажі йдуть на сервер самі ---
const offline = new OfflineManager({
  dir: path.join(app.getPath("userData"), "offline"), origin: () => ORIGIN, isSite: (u) => sameSite(u), binding: (id) => config.store(id), log,
  unavailable: "Без зв'язку з сервером це недоступно. Продавати можна; решта — коли зв'язок з'явиться.",
  onStatus: (s, event) => send("desk:offline", { ...s, event }),
});

// --- Принтер без драйвера: програма сама знаходить драйвер і встановлює (printer-drivers.js) ---
// Скрипт із правами адміністратора — лише з папки програми (asar його не віддає PowerShell: він у app.asar.unpacked)
const pdScript = path.join(HERE, "printer-drivers.ps1").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const pd = new PrinterDrivers({
  site: () => ORIGIN, scriptPath: pdScript, log,
  printersNow: async () => (await printers(view?.webContents || win?.webContents)).map((p) => p.name),
});
const pdAsked = new Set();   // кому вже пропонували драйвер у цьому сеансі; відключили — забуваємо, підключили знову — знову
pd.on("state", (s) => {
  send("desk:pd", s);
  for (const id of pdAsked) if (!s.devices.some((d) => d.id === id)) pdAsked.delete(id);
  const j = s.job;
  if (j && j.step !== pd.lastNotified) {
    pd.lastNotified = j.step;
    if (j.step === "done") notify("Принтер готовий", `«${j.printer || j.name}» — драйвер встановлено, принтер є в списку «Налаштування → Друк».`);
    else if (j.step === "not_found") {
      const v = vendorPage(pd.devices.find((d) => d.id === j.id) || { name: j.name });
      notify("Драйвер не знайдено", `Для «${j.name}» драйвера немає ні в Windows, ні в каталогах Microsoft. Візьміть його на сайті виробника${v.vendor ? ` (${v.vendor})` : ""}: «Налаштування → Друк» → «Знайти на сайті виробника». Після встановлення EBox сам додасть принтер.`);
    }
  }
});
// історія встановлень — у config.json; сторінка налаштувань показує її одразу
pd.on("result", (rec) => send("desk:pd:history", config.addDriverHistory(rec)));
pd.on("found", (d) => {
  if (!config.settings.autoDrivers || pdAsked.has(d.id)) return;
  pdAsked.add(d.id);
  notify("Підключено принтер без драйвера", `«${d.name}» — EBox шукає й встановлює драйвер. Windows попросить дозвіл.`);
  pd.install(d.id);
});

// --- рамка вікна в стилі EBox (як у Discord): своя шапка, а кнопки згорнути / розгорнути / закрити — системні Windows
// (працюють прив'язка до країв, макети Snap, подвійний клік по шапці, Alt+Space). Колір — як тема сайту.
const TB_H = 44; // кнопки Windows — на 1 px нижчі, щоб лінія-розділювач шапки йшла на всю ширину
const THEMES = {
  light: { bar: "#ffffff", bg: "#f4f4f5", symbol: "#0f0f11" },    // шапка — як бокова панель сайту, під нею — фон сторінки
  dark: { bar: "#18181b", bg: "#0f0f11", symbol: "#ffffff" },
};
const themeName = () => (config.data.theme === "dark" || config.data.theme === "light" ? config.data.theme : nativeTheme.shouldUseDarkColors ? "dark" : "light");
function paintFrame() {
  if (!win || win.isDestroyed()) return;
  const t = THEMES[themeName()];
  win.setBackgroundColor(t.bar);
  try { win.setTitleBarOverlay({ color: t.bar, symbolColor: t.symbol, height: TB_H - 1 });
  view?.setBackgroundColor(t.bg); } catch { /* не Windows */ }
  const js = `document.documentElement.dataset.theme=${JSON.stringify(themeName())};document.documentElement.style.colorScheme=${JSON.stringify(themeName())}`;
  win.webContents.executeJavaScript(js).catch(() => {});
  // сторінка без зв'язку теж перемальовується (сайт свою тему веде сам)
  try { if (view && view.webContents.getURL().startsWith("file:")) view.webContents.executeJavaScript(js).catch(() => {}); } catch { /* немає сторінки */ }
}
function layout() {
  if (!win || win.isDestroyed() || !view) return;
  const [w, h] = win.getContentSize();
  const top = win.isFullScreen() ? 0 : TB_H;
  view.setBounds({ x: 0, y: top, width: w, height: Math.max(0, h - top) });
}

function applyAutostart() {
  if (!app.isPackaged) return;
  setAutostart(config.settings, log);
}
// Підказка біля значка: «бульбашка» трею (інакше — звичайне сповіщення системи)
function notify(title, content) {
  if (process.platform === "win32") tray?.displayBalloon({ title, content, iconType: "info" });
  else if (Notification.isSupported()) new Notification({ title, body: content, icon: ICON, silent: true }).show();
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(true);
  else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
}

function createWindow(show) {
  const st = config.data.window;
  win = new BrowserWindow({
    width: st.width || 1280, height: st.height || 820, x: st.x, y: st.y, minWidth: 360, minHeight: 480,
    show: false, title: "EBox", icon: ICON, autoHideMenuBar: true,
    backgroundColor: THEMES[themeName()].bar,
    titleBarStyle: "hidden",
    titleBarOverlay: { color: THEMES[themeName()].bar, symbolColor: THEMES[themeName()].symbol, height: TB_H - 1 },
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  // шапка вікна — локальна сторінка; під нею — сам сайт (окремий вміст, тож сайт про шапку нічого не знає)
  win.loadFile(path.join(HERE, "titlebar.html"), { query: { theme: themeName(), version: app.getVersion() } });
  view = new WebContentsView({
    webPreferences: {
      preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      additionalArguments: [`--ebox-origins=${SITES.join(",")}`, `--ebox-version=${app.getVersion()}`],
    },
  });
  view.setBackgroundColor(THEMES[themeName()].bg);
  win.contentView.addChildView(view);
  layout();
  for (const ev of ["resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "restore"]) win.on(ev, layout);
  if (st.maximized) win.maximize();
  win.once("ready-to-show", () => { layout(); if (show) win.show(); });
  win.on("focus", () => { view?.webContents.focus(); updater.checkSoon(); });

  const wc = view.webContents;
  wc.loadFile(path.join(HERE, "offline.html"), { query: { mode: "loading", theme: themeName() } });   // сайт відкриється, щойно знайдемо робочу адресу
  // сайт недоступний (немає інтернету) — своя сторінка з кнопкою «Спробувати ще раз»
  // ERR_TOO_MANY_REDIRECTS (-310): Chromium міг запам'ятати старі «постійні» (301) переадресації між
  // ebox.org.ua і www.ebox.org.ua. Спершу чистимо мережеві кеші й заново шукаємо робочу адресу;
  // якщо знову цикл — пробуємо іншу адресу зі списку, і лише тоді показуємо «Немає зв'язку».
  let loopTries = 0;
  wc.on("did-finish-load", () => { if (!wc.getURL().startsWith("file:")) loopTries = 0; });
  wc.on("did-fail-load", async (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;                   // -3 — перехід скасовано, не помилка
    if (code === -310 && loopTries < SITES.length) {
      const bad = loopTries > 0 ? [ORIGIN] : [];          // 1-ша спроба — та сама адреса з чистим кешем, далі — інша
      loopTries++;
      log.info(`забагато переадресацій (спроба ${loopTries}) — чистимо кеш і шукаємо адресу`, url);
      await resetNet(wc.session);
      ORIGIN = await pickOrigin(bad);
      const path_ = (() => { try { return sameSite(url) ? new URL(url).pathname + new URL(url).search : "/"; } catch { return "/"; } })();
      wc.loadURL(new URL(path_, ORIGIN).href);
      return;
    }
    log.error("не завантажилось", url, code, desc);
    // сюди доходить, лише коли копії сайту ще немає (жодного разу не входили із зв'язком): інакше відповідає офлайн-режим
    wc.loadFile(path.join(HERE, "offline.html"), { query: { mode: "offline", url: url || ORIGIN + "/", reason: desc, theme: themeName() } });
    watchBack(url || ORIGIN + "/");
  });
  // пішли на сторінку сайту (людина натиснула «Спробувати ще раз» тощо) — чекати зв'язку вже не треба
  wc.on("did-start-navigation", (_e, u, _inPlace, isMain) => { if (isMain && !String(u).startsWith("file:")) stopWatch(); });
  // чужі сайти — у звичайному браузері; оплата LiqPay — тут же
  const allowed = (u) => { try { const x = new URL(u); return sameSite(u) || PAY_HOSTS.some((r) => r.test(x.hostname)) || x.protocol === "file:"; } catch { return false; } };
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => { if (!allowed(url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  // F5 / Ctrl+R — оновити, Ctrl+± / Ctrl+0 — масштаб, F12 — інструменти розробника, F11 — на весь екран
  wc.on("before-input-event", (e, i) => {
    if (i.type !== "keyDown") return;
    const ctrl = i.control || i.meta;
    const act = { F5: () => wc.reload(), F11: () => win.setFullScreen(!win.isFullScreen()), F12: () => wc.toggleDevTools() }[i.key]
      || (ctrl && { r: () => wc.reload(), "=": () => wc.setZoomLevel(wc.getZoomLevel() + 0.5), "+": () => wc.setZoomLevel(wc.getZoomLevel() + 0.5),
        "-": () => wc.setZoomLevel(wc.getZoomLevel() - 0.5), 0: () => wc.setZoomLevel(0) }[i.key.toLowerCase()]);
    if (act) { e.preventDefault(); act(); }
  });

  const saveBounds = () => {
    if (win.isDestroyed() || win.isMinimized()) return;
    config.data.window = win.isMaximized() ? { ...config.data.window, maximized: true } : { ...win.getBounds(), maximized: false };
    config.save();
  };
  win.on("resize", debounce(saveBounds, 500));
  win.on("move", debounce(saveBounds, 500));
  // хрестик: згорнути в трей або закрити програму — як обрано в налаштуваннях («Питати» — щоразу питаємо).
  // Питаємо вікном у стилі EBox на самій сторінці; системне вікно — лише коли сторінка сайту не відкрита (немає зв'язку)
  win.on("close", (e) => {
    if (quitting) return;
    const action = config.settings.closeAction;
    if (action === "quit") { e.preventDefault(); quitApp(); return; }
    e.preventDefault();
    if (action === "tray") { toTray(); return; }
    if (closeUi && !wc.isLoading()) { showWindow(); wc.send("desk:close-ask"); return; }
    askWindow();
  });
  // сторінка перезавантажується — її вікно закриття треба зареєструвати заново
  wc.on("did-start-navigation", (_e, _url, inPlace, isMain) => { if (isMain && !inPlace) closeUi = false; });
  win.on("closed", () => { stopWatch(); win = null; view = null; });
}

// «Немає зв'язку»: кожні 4 с тихо перевіряємо сервер; щойно відповів — самі відкриваємо ту саму сторінку
// (без мерехтіння сторінки, поки зв'язку немає). Працює й тоді, коли вікно згорнуте в трей.
let backTimer = null, backBusy = false;
function stopWatch() { clearInterval(backTimer); backTimer = null; }
function watchBack(url) {
  stopWatch();
  backTimer = setInterval(async () => {
    if (backBusy || !view || view.webContents.isDestroyed() || !net.isOnline()) return;
    backBusy = true;
    try {
      const r = await net.fetch(ORIGIN + "/api/site", { ...BYPASS, signal: AbortSignal.timeout(4000), cache: "no-store" });
      if (!r.ok) return;
      log.info("зв'язок з'явився — відкриваємо сайт");
      stopWatch();
      await reopen(url);
    } catch { /* досі немає зв'язку */ } finally { backBusy = false; }
  }, 4000);
}
// відкрити сайт знову: чистий мережевий кеш, робоча адреса (з www чи без), та сама сторінка
async function reopen(url) {
  if (!view || view.webContents.isDestroyed()) return;
  await resetNet(view.webContents.session);
  ORIGIN = await pickOrigin();
  updater.feed = `${ORIGIN}/download/desktop/`;
  view.webContents.loadURL(sameSite(String(url || "")) ? new URL(new URL(url).pathname + new URL(url).search, ORIGIN).href : ORIGIN + "/");
}

// Відповідь на питання «Закрити вікно?»: tray | quit | null (скасувати); remember — запам'ятати
let closeUi = false;
function closeChoice(choice, remember) {
  if (!choice) return;
  if (remember) config.setSettings({ closeAction: choice });
  if (choice === "quit") quitApp(); else toTray();
}
// Вихід з програми; завантажене оновлення встановлюється саме тоді (інсталятор відкриє EBox знову)
async function quitApp() {
  if (quitting) return;
  if (await updater.installOnQuit()) return;
  quitting = true;
  app.quit();
}
function toTray() { if (win && !win.isDestroyed()) win.hide(); trayHint(); }
// Сторінка ще вантажиться (вікно на ній ще не готове) — питаємо невеликим вікном EBox поверх головного
let askWin = null;
function askWindow() {
  if (askWin && !askWin.isDestroyed()) { askWin.focus(); return; }
  if (!win || win.isDestroyed()) return;
  showWindow();
  askWin = new BrowserWindow({
    parent: win, modal: true, width: 440, height: 340, resizable: false, minimizable: false, maximizable: false, frame: false,
    show: false, title: "EBox", icon: ICON, backgroundColor: nativeTheme.shouldUseDarkColors ? "#0f0f11" : "#f4f4f5",
    webPreferences: { preload: path.join(HERE, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      additionalArguments: [`--ebox-version=${app.getVersion()}`] },
  });
  askWin.loadFile(path.join(HERE, "offline.html"), { query: { mode: "ask", theme: themeName() } });
  askWin.once("ready-to-show", () => askWin.show());
  askWin.on("closed", () => { askWin = null; });
}
// локальні сторінки програми (offline.html: «підключаємося», «немає зв'язку», вікно «Закрити?»)
const isLocal = (frame) => { try { const u = new URL(frame?.url || ""); return u.protocol === "file:" && u.pathname.endsWith("/offline.html"); } catch { return false; } };

let hinted = false;
function trayHint() {
  if (hinted || !tray) return;
  hinted = true;
  notify("EBox працює у треї", "Каса на зв'язку. Відкрити — клік по значку, вийти — меню значка → «Вийти з програми».");
}

// оновлення завантажилось — підказка біля значка в треї (один раз на версію)
function updBalloon(s) {
  if (s.state !== "ready" || lastUpd === s.version || !tray) return;
  lastUpd = s.version;
  notify(`Оновлення EBox ${s.version} завантажено`, "Натисніть, щоб перезапустити й оновити зараз. Або встановиться саме, коли ви повністю закриєте EBox.");
}

function createTray() {
  const img = nativeImage.createFromPath(fs.existsSync(TRAY_ICON) ? TRAY_ICON : ICON);
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 }));
  tray.setToolTip(`EBox ${app.getVersion()}`);
  // клік по підказці біля трею: оновлення готове — вікно «Перезапустити й оновити / Закрити», інакше — сама програма
  tray.on("balloon-click", () => { if (updater.status.state === "ready") updater.open(); else showWindow(); });
  const menu = () => Menu.buildFromTemplate([
    { label: "Відкрити EBox", click: showWindow },
    { label: "Перевірити оновлення", click: () => updater.check(true, { open: true }) },
    { type: "separator" },
    { label: "Вийти з програми", click: quitApp },
  ]);
  tray.setContextMenu(menu());
  tray.on("right-click", () => tray.setContextMenu(menu()));
  tray.on("click", showWindow);
  tray.on("double-click", showWindow);
}

// адреса, на якій зараз відкрито вікно (з www чи без) — з неї друк бере картинки
function siteBase() {
  try { if (view && sameSite(view.webContents.getURL())) return new URL(view.webContents.getURL()).origin; } catch { /* лишається ORIGIN */ }
  return ORIGIN;
}

function ipc() {
  const guard = (fn) => async (e, ...args) => (fromSite(e.senderFrame) ? fn(...args) : { ok: false, error: "forbidden" });
  ipcMain.handle("desk:call", guard((method, params) => bridge.call(String(method), params)));
  // налаштування й оновлення — і для сайту, і для локальних сторінок програми (без інтернету)
  const guardUi = (fn) => async (e, ...args) => (fromSite(e.senderFrame) || isLocal(e.senderFrame) ? fn(...args) : { ok: false, error: "forbidden" });
  ipcMain.handle("desk:settings:get", guardUi(() => config.settings));
  ipcMain.handle("desk:settings:set", guardUi((patch) => {
    const s = config.setSettings(patch || {});
    applyAutostart();
    updater.setAuto(s.autoUpdate);
    return s;
  }));
  ipcMain.handle("desk:update:check", guardUi(() => updater.check(true)));
  ipcMain.handle("desk:update:download", guardUi(() => updater.startDownload()));
  ipcMain.handle("desk:update:install", guardUi(() => updater.install()));
  ipcMain.handle("desk:update:status", guardUi(() => updater.status));
  ipcMain.handle("desk:print", guard((html, opts) => printHtml(html, opts && typeof opts === "object" ? opts : {}, { base: siteBase(), log })));
  ipcMain.handle("desk:printers", guardUi(() => printers(view?.webContents || win?.webContents)));
  // принтери без драйвера: стан, перевірити зараз, встановити драйвер, пошук на сайті виробника (останній варіант)
  ipcMain.handle("desk:pd:state", guardUi(() => pd.state));
  ipcMain.handle("desk:pd:scan", guardUi(() => pd.scan()));
  ipcMain.handle("desk:pd:list", guardUi(() => listDrivers()));
  ipcMain.handle("desk:pd:history", guardUi(() => config.driverHistory));
  ipcMain.handle("desk:pd:install", guardUi((id) => { pdAsked.add(String(id)); return pd.install(String(id)); }));
  // офіційна сторінка драйверів виробника (сайт передає id або назву пристрою)
  ipcMain.handle("desk:pd:web", guardUi((key) => {
    const k = String(key || "");
    const dev = pd.devices.find((d) => d.id === k || d.name === k) || { name: k.slice(0, 120) };
    const v = vendorPage(dev);
    log.info("принтери: сторінка драйверів", dev.name, v.vendor || "пошук", v.url);
    return shell.openExternal(v.url);
  }));
  // тема сайту (світла / темна) → колір шапки й рамки вікна
  ipcMain.on("desk:theme", (e, dark) => {
    if (!view || e.sender !== view.webContents || !fromSite(e.senderFrame)) return;
    const t = dark ? "dark" : "light";
    if (config.data.theme !== t) { config.data.theme = t; config.save(); }
    paintFrame();
  });
  // тема зі сторінки без зв'язку: «Як у системі» / «Світла» / «Темна» (коли відкриється сайт, тема — як на сайті)
  const guardLocal = (fn) => async (e, ...args) => (isLocal(e.senderFrame) ? fn(...args) : null);
  ipcMain.handle("desk:theme:pref", guardLocal(() => (["light", "dark"].includes(config.data.theme) ? config.data.theme : "auto")));
  ipcMain.handle("desk:theme:pref:set", guardLocal((pref) => {
    config.data.theme = ["light", "dark"].includes(pref) ? pref : "auto";
    config.save();
    paintFrame();
    return themeName();
  }));
  // вікно «Закрити EBox?» на сторінці: сторінка готова його показати / відповідь людини
  ipcMain.on("desk:close-ready", (e) => { if (view && e.sender === view.webContents && (fromSite(e.senderFrame) || isLocal(e.senderFrame))) closeUi = true; });
  ipcMain.on("desk:close-answer", (e, choice, remember) => {
    const fromAsk = askWin && !askWin.isDestroyed() && e.sender === askWin.webContents;
    const fromMain = view && e.sender === view.webContents && (fromSite(e.senderFrame) || isLocal(e.senderFrame));
    if (!fromAsk && !fromMain) return;
    if (fromAsk) askWin.close();
    closeChoice(["tray", "quit"].includes(choice) ? choice : null, !!remember);
  });
  // сторінка «немає зв'язку» (локальний файл): спробувати ще раз
  ipcMain.on("desk:retry", async (e, url) => {
    if (!view || e.sender !== view.webContents || !isLocal(e.senderFrame)) return;
    await reopen(url);
  });
  // офлайн-режим: стан черги й зв'язку; «сайт помітив, що сервер не відповідає — перевір зараз»
  ipcMain.handle("desk:offline:status", guard(() => offline.status()));
  ipcMain.on("desk:offline:check", (e) => { if (fromSite(e.senderFrame)) offline.soon(); });
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// другий запуск EBox.exe — показати вікно; інсталятор (оновлення / видалення) просить закритися — виходимо
app.on("second-instance", (_e, _argv, _cwd, data) => {
  if (data?.eboxQuit) { log.info("інсталятор просить закрити програму"); quitting = true; app.quit(); return; }
  showWindow();
});
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => { /* лишаємось у треї */ });

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  log.info(`EBox ${app.getVersion()} · ${process.platform} ${process.arch} · Electron ${process.versions.electron} · ${ORIGIN}`);
  // дозволи сторінок: лише сповіщення й буфер обміну для нашого сайту
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => {
    // камера — лише відео (сканер штрихкодів у пошуку), мікрофон — ні
    const video = perm === "media" && (details.mediaTypes || []).length > 0 && details.mediaTypes.every((m) => m === "video");
    const ok = video || ["clipboard-sanitized-write", "notifications", "fullscreen"].includes(perm);
    try { cb(ok && sameSite(details.requestingUrl)); } catch { cb(false); }
  });
  offline.install(session.defaultSession);
  ipc();
  nativeTheme.on("updated", paintFrame);   // «Як у системі»: система перемкнула світлу / темну тему
  applyAutostart();
  createTray();
  createWindow(!process.argv.includes("--hidden"));
  await resetNet(session.defaultSession);         // старі 301 з минулих налаштувань домену не мають заважати
  ORIGIN = await pickOrigin();
  updater.feed = `${ORIGIN}/download/desktop/`;
  log.info(`сайт: ${ORIGIN}`);
  if (view) view.webContents.loadURL(ORIGIN + "/");
  bridge.startWatch();
  updater.start();
  offline.start();
  pd.start();
});
app.on("will-quit", () => pd.stop());
