// Інсталятор EBox — той самий EBox.exe у режимі встановлення (вікна в стилі сайту, setup.html).
//
//   EBox-Setup-<версія>.exe            заставка розпаковує програму в тимчасову папку (assets/setup.nsi) і запускає
//                                      звідти  EBox.exe --ebox-setup [--ebox-update --ebox-dir=… --ebox-wait=<pid>]
//   EBox.exe --ebox-uninstall          видалення (так його запускають «Програми й компоненти» Windows)
//
// Встановлення: копіюємо файли з тимчасової папки в C:\Program Files (x86)\EBox з прогресом (байти, файли, %),
// стару версію спершу відсуваємо (EBox.old) і повертаємо, якщо щось пішло не так; ярлики в «Пуск» і на робочому
// столі; запис у «Програми й компоненти». Налаштування (%APPDATA%\EBox) не чіпаємо — каси й термінали лишаються.
// Старий інсталятор (NSIS, до 1.0.9) теж розуміємо: його запис і ключі прибираємо, а оновлення від старих версій
// (--updated) проходить як звичайне оновлення.
import { app, dialog, nativeTheme, Menu } from "electron";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { openSetupWindow } from "./window.js";
import * as sys from "./system.js";
import { Config } from "../config.js";

const ofs = createRequire(import.meta.url)("original-fs");   // app.asar — це файл, а не папка
const argv = process.argv.slice(1);
const arg = (name) => { const a = argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3).replace(/^"|"$/g, "") : null; };
const has = (name) => argv.includes(`--${name}`);
const MODE = has("ebox-uninstall") ? "uninstall" : has("ebox-update") || has("updated") ? "update" : "install";
const VERSION = app.getVersion();
const SRC = process.env.EBOX_SETUP_SRC || path.dirname(process.execPath);   // звідки копіюємо (тимчасова папка заставки)
const GUID = arg("ebox-guid") || sys.oldGuid();
const ICON = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "icon.ico");
const DRY = !!process.env.EBOX_SETUP_DRY;                     // розробка: без реєстру, ярликів і закриття програм

// Профіль Chromium інсталятора — у тимчасовій папці, щоб не чіпати профіль самої програми (userData лишається тим самим:
// через нього інсталятор просить запущений EBox закритися)
const TMP = path.join(os.tmpdir(), `ebox-setup-${process.pid}`);
app.setPath("sessionData", TMP);
app.setPath("crashDumps", path.join(TMP, "crashes"));
app.disableHardwareAcceleration();

const log = (...a) => { try { fs.appendFileSync(path.join(os.tmpdir(), "ebox-setup.log"), `${new Date().toISOString()} ${MODE} ${a.join(" ")}\n`); } catch { /* не головне */ } };
const fmtErr = (e) => String(e?.message || e).split("\n")[0].slice(0, 300);

let ui = null;
let state = {};
let busy = false;
let dir = arg("ebox-dir") || (argv.find((a) => /^\/D=/i.test(a)) || "").slice(3) || null;
let installed = null;              // { dir, version } — що вже стоїть на цьому ПК
let opts = { desktop: true, autostart: true };
let result = null;                 // підсумок встановлення: { desktop }

const set = (patch) => { state = { ...state, mode: MODE, ...patch }; ui?.send(state); };
const exePath = () => path.join(dir, sys.EXE);

// ----- файли -----
function walk(root) {
  const out = [];
  const go = (rel) => {
    for (const e of ofs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) { out.push({ rel: r, dir: true, size: 0 }); go(r); }
      else out.push({ rel: r, dir: false, size: ofs.statSync(path.join(root, r)).size });
    }
  };
  go("");
  return out;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry(fn, times = 20, ms = 500) {
  for (let i = 1; ; i++) {
    try { return fn(); } catch (e) { if (i >= times || !["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"].includes(e.code)) throw e; await sleep(ms); }
  }
}
function copyFile(a, b, onChunk) {
  return new Promise((resolve, reject) => {
    const r = ofs.createReadStream(a, { highWaterMark: 1 << 20 });
    const w = ofs.createWriteStream(b);
    r.on("data", (c) => onChunk(c.length));
    r.on("error", reject); w.on("error", reject); w.on("finish", resolve);
    r.pipe(w);
  });
}
// папка схожа на встановлений EBox (або порожня) — її можна відсунути / видалити цілком
const ours = (d) => { try { const l = ofs.readdirSync(d); return l.length === 0 || l.includes(sys.EXE); } catch { return false; } };

// Скопіювати програму в dir. Стару версію спершу відсуваємо в «EBox.old»: не вдалося — повертаємо як було.
async function copyApp(onProgress) {
  const files = walk(SRC);
  const total = files.reduce((s, f) => s + f.size, 0);
  const count = files.filter((f) => !f.dir).length;
  let done = 0, n = 0, last = 0, file = "";
  const tick = (force) => {
    const now = Date.now();
    if (!force && now - last < 80) return;
    last = now;
    onProgress({ done, total, files: { done: n, total: count }, file });
  };
  let backup = null;
  if (ofs.existsSync(dir) && ours(dir)) {
    backup = `${dir}.old`;
    try { ofs.rmSync(backup, { recursive: true, force: true }); } catch { /* приберемо пізніше */ }
    try { await retry(() => ofs.renameSync(dir, backup), 16, 500); } catch (e) { log("не відсунути стару папку:", fmtErr(e)); backup = null; }
  }
  try {
    ofs.mkdirSync(dir, { recursive: true });
    for (const f of files) {
      const to = path.join(dir, f.rel);
      if (f.dir) { ofs.mkdirSync(to, { recursive: true }); continue; }
      file = f.rel;
      tick();
      await retry(() => { try { ofs.rmSync(to, { force: true }); } catch (e) { if (e.code !== "ENOENT") throw e; } }, 10, 300);
      await copyFile(path.join(SRC, f.rel), to, (k) => { done += k; tick(); });
      n++;
    }
    tick(true);
  } catch (e) {
    if (backup) {
      try { ofs.rmSync(dir, { recursive: true, force: true }); ofs.renameSync(backup, dir); } catch (e2) { log("не повернути стару версію:", fmtErr(e2)); }
    }
    throw e;
  }
  if (backup) {
    try { ofs.rmSync(backup, { recursive: true, force: true }); } catch { sys.removeAfterExit(backup); }
  } else if (ours(dir)) {
    // оновлювали поверх: прибираємо файли, яких у новій версії немає
    const keep = new Set(files.map((f) => f.rel.toLowerCase()));
    for (const f of walk(dir).reverse()) {
      if (keep.has(f.rel.toLowerCase())) continue;
      try { ofs.rmSync(path.join(dir, f.rel), { recursive: true, force: true }); } catch { /* зайняте — не біда */ }
    }
  }
  return { total };
}

// Попросити запущений EBox закритися (він отримає це як «другий запуск» з eboxQuit) і дочекатися
async function closeApp() {
  if (DRY) return;
  try { app.requestSingleInstanceLock({ eboxQuit: true }); } catch { /* стара версія — закриємо примусово */ }
  await sys.closeRunning(dir, 10);
}
function launch() {
  try { app.releaseSingleInstanceLock(); } catch { /* не тримали */ }
  if (!DRY) sys.launchAsUser(exePath());
}

// ----- встановлення / оновлення -----
const STEPS_INSTALL = ["Підготовка", "Копіювання", "Реєстрація", "Готово"];
const STEPS_UPDATE = ["Закриття", "Копіювання", "Реєстрація", "Запуск"];

async function install() {
  if (busy) return;
  busy = true;
  const update = MODE === "update";
  const steps = update ? STEPS_UPDATE : STEPS_INSTALL;
  const title = update ? `Оновлюємо EBox до ${VERSION}` : `Встановлюємо EBox ${VERSION}`;
  const prog = (step, patch = {}) => set({ screen: "progress", locked: true, title, steps, step, sub: steps[step], percent: 0, total: 0, files: null, file: "",
    busy: false, note: `Версія ${VERSION}`, ...patch });
  try {
    prog(0, { sub: update ? "Чекаємо, поки EBox закриється…" : "Закриваємо EBox, якщо він відкритий…", busy: true });
    await closeApp();
    prog(1, { sub: "Копіюємо файли програми", verb: "Встановлено" });
    const { total } = await copyApp((p) => set({ ...p, percent: p.total ? (p.done / p.total) * 100 : 0 }));
    prog(2, { sub: "Ярлики в «Пуск» і на робочому столі, запис у «Програмах»", percent: 100, busy: false });
    const exe = exePath();
    if (!DRY) {
      // значок ярликів — файлом цієї версії: «Пуск» і панель задач показують новий значок одразу
      const icon = sys.versionIcon(dir, VERSION, fs.existsSync(ICON) ? ICON : null);
      sys.shortcut(sys.startMenuLink(), exe, dir, icon);
      const desk = sys.desktopLink();
      if (update ? fs.existsSync(desk) : opts.desktop) sys.shortcut(desk, exe, dir, icon);
      else if (!update && fs.existsSync(desk)) fs.rmSync(desk, { force: true });
      await sys.register({ dir, version: VERSION, sizeKb: total / 1024, guid: GUID });
      // стара копія EBox в іншій папці (зі старим значком) — прибираємо, щоб на ПК була одна програма
      const stale = await sys.removeStaleCopies(dir);
      if (stale.length) log("видалено старі копії:", stale.join(", "));
      // нова іконка — одразу в панелі задач і на ярликах (а не після перезавантаження)
      await sys.refreshIcons(exe, dir, icon);
      // кеш оновлень старої версії (electron-updater) більше не потрібен
      if (process.env.LOCALAPPDATA) fs.rm(path.join(process.env.LOCALAPPDATA, "ebox-desktop-updater"), { recursive: true, force: true }, () => {});
    }
    if (!update) {
      // «Запускати разом з Windows» — у налаштуваннях програми (сама програма вмикає автозапуск під час старту)
      try { const c = new Config(path.join(app.getPath("appData"), sys.PRODUCT)); c.setSettings({ autostart: !!opts.autostart }); } catch (e) { log("налаштування:", fmtErr(e)); }
    }
    result = { desktop: update ? fs.existsSync(sys.desktopLink()) : opts.desktop };
    log("готово", dir, VERSION);
    if (update) {
      prog(3, { sub: "Відкриваємо EBox…", percent: 100 });
      launch();
      set({ screen: "message", badge: "check", locked: true, title: `EBox оновлено до ${VERSION}`, text: "Відкриваємо програму — це кілька секунд.",
        main: "", second: "", launchOption: false, wipeOption: false, note: "" });
      setTimeout(quit, 2500);
    } else {
      set({ screen: "message", badge: "check", locked: false, title: "EBox встановлено",
        text: `Програма — в меню «Пуск»${result.desktop ? " і на робочому столі" : ""}. Увійдіть тим самим логіном, що й на сайті: магазини, товари й підписка — спільні.`,
        launchOption: true, wipeOption: false, main: "Готово", mainKind: "primary", second: "", note: `Версія ${VERSION} · ${dir}` });
    }
  } catch (e) {
    log("помилка:", e?.stack || e);
    set({ screen: "message", badge: "bad", locked: false, title: update ? "Не вдалося оновити EBox" : "Не вдалося встановити EBox",
      text: busyText(e), error: fmtErr(e), main: "Спробувати ще раз", mainKind: "primary", second: "Закрити", launchOption: false, wipeOption: false, note: "" });
  } finally { busy = false; }
}
const busyText = (e) => (["EBUSY", "EPERM", "EACCES"].includes(e?.code)
  ? "Файли програми зайняті або немає доступу до папки. Закрийте EBox (меню значка в треї → «Вийти з програми») і спробуйте ще раз."
  : e?.code === "ENOSPC" ? "На диску замало місця. Звільніть місце й спробуйте ще раз." : "Спробуйте ще раз. Якщо не допоможе — надішліть текст помилки в підтримку.");

// ----- видалення -----
async function uninstall(wipe) {
  if (busy) return;
  busy = true;
  const steps = ["Закриття", "Видалення", "Реєстр", "Готово"];
  const prog = (step, patch = {}) => set({ screen: "progress", locked: true, title: "Видаляємо EBox", steps, step, sub: steps[step], percent: 0, total: 0, files: null,
    file: "", busy: false, note: "", ...patch });
  try {
    prog(0, { busy: true, sub: "Закриваємо EBox, якщо він відкритий…" });
    await closeApp();
    prog(1, { sub: "Видаляємо файли програми", verb: "" });
    if (ours(dir)) {
      const list = walk(dir).reverse();          // спершу вкладене, потім папки
      const count = list.filter((f) => !f.dir).length;
      let n = 0, last = 0;
      for (const f of list) {
        try { if (f.dir) ofs.rmdirSync(path.join(dir, f.rel)); else ofs.rmSync(path.join(dir, f.rel), { force: true }); } catch { /* наш запущений файл — після виходу */ }
        if (!f.dir) n++;
        if (Date.now() - last > 60 || n === count) { last = Date.now(); set({ percent: count ? (n / count) * 100 : 100, files: { done: n, total: count }, file: f.rel }); }
        if (n % 40 === 0) await sleep(0);
      }
    }
    prog(2, { percent: 100, sub: "Ярлики, «Програми й компоненти», автозапуск" });
    if (!DRY) {
      for (const l of [sys.startMenuLink(), sys.desktopLink(), path.join(app.getPath("desktop"), `${sys.PRODUCT}.lnk`)]) fs.rmSync(l, { force: true });
      await sys.unregister(GUID).catch((e) => log("реєстр:", fmtErr(e)));
      if (wipe) fs.rm(path.join(app.getPath("appData"), sys.PRODUCT), { recursive: true, force: true, maxRetries: 3 }, () => {});
      if (process.env.LOCALAPPDATA) fs.rm(path.join(process.env.LOCALAPPDATA, "ebox-desktop-updater"), { recursive: true, force: true }, () => {});
    }
    log("видалено", dir);
    set({ screen: "message", badge: "check", locked: false, title: "EBox видалено з цього комп'ютера",
      text: wipe ? "Програму й налаштування цього ПК видалено. Облік, товари й продажі — на сайті ebox.org.ua."
        : "Налаштування кас і терміналів збережено — знадобляться, якщо встановите EBox знову. Облік, товари й продажі — на сайті ebox.org.ua.",
      main: "Закрити", mainKind: "primary", second: "", launchOption: false, wipeOption: false, note: "" });
    removeOnQuit = true;
  } catch (e) {
    log("помилка видалення:", e?.stack || e);
    set({ screen: "message", badge: "bad", locked: false, title: "Не вдалося видалити EBox", text: busyText(e), error: fmtErr(e),
      main: "Спробувати ще раз", mainKind: "danger", second: "Закрити", launchOption: false, wipeOption: false, note: "" });
  } finally { busy = false; }
}
let removeOnQuit = false;

// ----- екрани -----
function welcome() {
  const same = installed?.version === VERSION;
  const upgrade = installed && !same;
  set({
    screen: "welcome", locked: false, dir, options: opts,
    title: !installed ? "Встановлення EBox" : same ? "Перевстановлення EBox" : "Оновлення EBox",
    sub: !installed ? "Облік магазину, каса ПРРО й банківські термінали — у власному вікні на цьому комп'ютері."
      : `${upgrade ? `Встановлено версію ${installed.version || "попередню"} — оновимо до ${VERSION}.` : `Версію ${VERSION} вже встановлено — встановимо її заново.`} Налаштування, каси й термінали збережуться.`,
    action: !installed ? "Встановити" : same ? "Перевстановити" : "Оновити",
    note: `Версія ${VERSION} · ${sizeText}`,
  });
}
let sizeText = "";

function quit() {
  if (removeOnQuit) sys.removeAfterExit(dir);
  ui?.close();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* тимчасове */ }
  app.exit(0);
}

async function onAct(name, data) {
  const s = state.screen;
  if (name === "minimize") { ui.win.minimize(); return; }
  if (name === "close") { if (!state.locked) closeOrFinish(data); return; }
  if (name === "browse" && s === "welcome") {
    const r = await dialog.showOpenDialog(ui.win, { title: "Куди встановити EBox", defaultPath: path.dirname(dir), properties: ["openDirectory", "createDirectory", "promptToCreate"] });
    if (!r.canceled && r.filePaths[0]) {
      const p = r.filePaths[0];
      dir = path.basename(p).toLowerCase() === sys.PRODUCT.toLowerCase() ? p : path.join(p, sys.PRODUCT);
      welcome();
    }
    return;
  }
  if (name === "second") { closeOrFinish(data); return; }
  if (name !== "main") return;
  if (s === "welcome") { opts = { desktop: !!data.desktop, autostart: !!data.autostart }; install(); return; }
  if (s === "confirm") { uninstall(!!data.wipe); return; }
  if (s === "message" && state.badge === "bad") { if (MODE === "uninstall") uninstall(!!data.wipe); else install(); return; }
  closeOrFinish(data);
}
function closeOrFinish(data) {
  if (state.screen === "message" && state.badge === "check" && MODE === "install" && data?.launch !== false && state.launchOption) launch();
  quit();
}

// Заставка інсталятора (assets/setup.nsi) ховається, щойно це вікно на екрані
function signalReady() {
  const f = arg("ebox-ready");
  if (f) try { fs.writeFileSync(f, "1"); } catch { /* немає заставки */ }
}

export async function runSetup() {
  // --ebox-uninstall без прав адміністратора (з «Програм і компонентів») → перезапуск з правами (Windows спитає дозвіл)
  if (MODE === "uninstall" && !DRY && !sys.isAdmin() && !has("ebox-elevated")) {
    await app.whenReady();
    const ok = await sys.runElevated(process.execPath, ["--ebox-uninstall", "--ebox-elevated"]);
    log(ok ? "перезапуск з правами адміністратора" : "без дозволу адміністратора");
    app.exit(0);
    return;
  }
  await app.whenReady();
  Menu.setApplicationMenu(null);
  // видаляємо ту папку, з якої запущено EBox.exe (у розробці — лише явно вказану EBOX_SETUP_DIR)
  if (MODE === "uninstall") dir = DRY ? process.env.EBOX_SETUP_DIR : path.dirname(process.execPath);
  if (!dir && MODE === "uninstall") { app.exit(1); return; }
  if (!dir || MODE === "install") {
    installed = DRY ? null : await sys.findInstalled(GUID);
    if (!dir) dir = installed?.dir || process.env.EBOX_SETUP_DIR || sys.defaultDir();
  }
  try { if (MODE !== "uninstall") sizeText = `${Math.round(walk(SRC).reduce((s, f) => s + f.size, 0) / 1048576)} МБ на диску`; } catch { sizeText = ""; }
  log("старт", VERSION, "src", SRC, "dir", dir, "args", argv.join(" "));

  ui = openSetupWindow({ icon: fs.existsSync(ICON) ? ICON : undefined, onAct, onReady: signalReady, onClose: () => app.exit(0),
    title: MODE === "uninstall" ? "Видалення EBox" : "Встановлення EBox" });
  if (MODE === "update") install();
  else if (MODE === "uninstall") {
    set({ screen: "confirm", badge: "trash", locked: false, title: "Видалити EBox з цього комп'ютера?",
      text: "Буде видалено програму, ярлики й запис у «Програмах». Облік, товари й продажі зберігаються на сайті EBox — з ними нічого не станеться.",
      wipeOption: true, launchOption: false, main: "Видалити", mainKind: "danger", second: "Скасувати", note: `EBox ${VERSION} · ${dir}` });
  } else welcome();
  nativeTheme.on("updated", () => ui?.repaint());
}
