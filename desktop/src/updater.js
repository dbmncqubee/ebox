// Оновлення програми — своє, без electron-updater: на сайті лежить latest.yml (версія, файл, sha512, розмір)
// і інсталятор EBox-Setup-<версія>.exe (/download/desktop/). Знайшли новішу версію — завантажуємо її у фоні
// у %TEMP%\EBox-update (видно МБ, швидкість і %), звіряємо sha512, а «Оновити й перезапустити» запускає інсталятор
// з правами адміністратора: він закриває EBox, замінює файли (з прогресом у своєму вікні) і відкриває програму знову.
//
//   автооновлення увімкнено — нову версію завантажуємо одразу, як вийшла (без жодних вікон — лише підказка біля трею),
//                             а встановлюємо, коли EBox повністю закривають або людина сама натисне «Оновити й перезапустити»;
//   вимкнено                — «Перевірити оновлення» лише показує, що є нова версія, і кнопку «Завантажити».
//
// Стан (для вікна оновлення, «Налаштувань» сайту й сторінки без зв'язку):
//   { state: idle | checking | none | available | downloading | ready | installing | error,
//     version, current, percent, transferred, total, speed, error }
import { app, powerMonitor, powerSaveBlocker } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import http from "node:http";
import path from "node:path";
import { openSetupWindow } from "./setup/window.js";
import { runElevated, IS_WIN } from "./setup/system.js";

const FEED = "latest.yml";
const FILE_RE = /^[\w.-]+\.exe$/i;
const EVERY = 5 * 60 * 1000;                   // перевіряємо раз на 5 хв (latest.yml — кілька сотень байт), через 15 с після запуску,
const SOON = 60 * 1000;                        // після сну й коли людина повертається у вікно (не частіше за раз на хвилину)
const RETRY = 5 * 60 * 1000;                   // не вдалося (немає інтернету) — ще раз за 5 хв, а не через пів години
const STEPS = ["Перевірка", "Завантаження", "Встановлення", "Запуск"];
const MB = (b) => (b / 1048576).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// a новіша за b («1.0.10» > «1.0.9»)
const newer = (a, b) => {
  const x = String(a || "").split(".").map((n) => parseInt(n, 10) || 0), y = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
// Запит саме з Node (а не net.fetch Chromium): коли вікно EBox не на передньому плані чи згорнуте в трей, Windows і Chromium
// знижують пріоритет мережевого процесу Chromium (режим ефективності) — завантаження ледве йшло, доки людина не відкриє вікно.
// Головний процес Node цього не зазнає. Переадресації — до 5; timeout — без жодного байта стільки мс.
function get(url, { timeout = 30000, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https:") ? https : http;
    const req = lib.get(url, { headers: { "User-Agent": `EBox/${app.getVersion()}`, "Cache-Control": "no-cache" } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        resolve(get(new URL(res.headers.location, url).href, { timeout, redirects: redirects - 1 }));
        return;
      }
      resolve(res);
    });
    req.setTimeout(timeout, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}
async function getText(url) {
  const res = await get(url, { timeout: 20000 });
  let body = "";
  res.setEncoding("utf8");
  for await (const c of res) body += c;
  return { status: res.statusCode, body };
}

// latest.yml → { version, path, sha512, size }
function parseLatest(yml) {
  const one = (re) => re.exec(yml)?.[1]?.trim().replace(/^['"]|['"]$/g, "");
  const info = { version: one(/^version:\s*(.+)$/m), path: one(/^path:\s*(.+)$/m), sha512: one(/^sha512:\s*(.+)$/m), size: parseInt(one(/^\s+size:\s*(\d+)/m), 10) || 0 };
  if (!info.version || !info.path || !info.sha512 || !FILE_RE.test(info.path)) throw new Error(`На сайті неповний ${FEED}`);
  return info;
}

export class Updater {
  constructor({ feed, config, log, onStatus, beforeQuit, theme, icon }) {
    Object.assign(this, { feed, config, log, onStatus, beforeQuit, theme, icon });
    this.status = { state: "idle", version: null, current: app.getVersion(), percent: 0, transferred: 0, total: 0, speed: 0, error: "" };
    this.enabled = (app.isPackaged && IS_WIN) || !!process.env.EBOX_UPDATE_TEST;
    this.dir = path.join(app.getPath("temp"), "EBox-update");
    this.file = null;
    this.ui = null;
  }
  set(patch) {
    this.status = { ...this.status, ...patch };
    this.onStatus?.(this.status);
    this.render();
  }
  setAuto(on) { if (on && this.status.state === "available") this.startDownload(false); }
  // кнопка «Завантажити» (автооновлення вимкнено): завантажуємо й показуємо хід у вікні оновлення
  startDownload(open = true) {
    if (this.status.state === "downloading") { if (open) this.open(); return this.status; }   // «Показати завантаження»
    if (this.status.state !== "available" || !this.info) return this.status;
    if (open) this.open();
    this.download(this.info).catch((e) => { this.log.error("оновлення", e); this.set({ state: "error", error: this.why(e) }); });
    return this.status;
  }
  start() {
    if (!this.enabled) return;
    setTimeout(() => this.check(false), 15000);
    setInterval(() => this.check(false), EVERY);
    // комп'ютер прокинувся / з'явилась мережа після сну — одразу дивимось, чи вийшла нова версія
    powerMonitor.on("resume", () => setTimeout(() => this.check(false), 20000));
  }
  // вікно EBox знову активне — якщо давно не дивились, перевіряємо одразу (нова версія видна без кнопки «Перевірити»)
  checkSoon() {
    if (!this.enabled || Date.now() - (this.lastCheck || 0) < SOON) return;
    this.check(false);
  }
  retry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => { if (this.status.state === "error") this.check(false); }, RETRY);
  }

  // manual — людина натиснула «Перевірити оновлення»; open — показати вікно оновлення (з меню значка в треї)
  async check(manual, { open = false } = {}) {
    if (open) this.open();
    if (!this.enabled) { this.set({ state: "none" }); return this.status; }
    if (["checking", "downloading", "installing"].includes(this.status.state)) return this.status;
    if (this.status.state === "ready" && !manual) return this.status;
    this.lastCheck = Date.now();
    this.set({ state: "checking", error: "" });
    try {
      const r = await getText(`${this.feed}${FEED}?t=${Date.now()}`);
      if (r.status !== 200) throw new Error(r.status === 404 ? "На сайті ще немає програми для Windows" : `Сайт відповів ${r.status}`);
      const info = parseLatest(r.body);
      this.info = info;
      if (!newer(info.version, app.getVersion())) { this.set({ state: "none", version: info.version }); return this.status; }
      if (this.status.state === "ready" && this.status.version === info.version) return this.status;
      this.log.info("оновлення: є нова версія", info.version, manual ? "(перевірка вручну)" : "(у фоні)");
      this.set({ state: "available", version: info.version, total: info.size, transferred: 0, percent: 0 });
      if (this.config.settings.autoUpdate) await this.download(info);
    } catch (e) {
      this.log.error("оновлення", e);
      this.set({ state: "error", error: this.why(e) });
      if (!manual) this.retry();
    }
    return this.status;
  }
  why(e) {
    const m = String(e?.message || e);
    if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_NETWORK|ERR_TIMED_OUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|socket hang up|timeout|aborted/i.test(m)) return "Немає зв'язку з сайтом EBox. Перевірте інтернет і спробуйте ще раз.";
    return m.split("\n")[0].slice(0, 200);
  }

  async download(info) {
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, info.path);
    // уже завантажено раніше — лише перевіряємо
    if (fs.existsSync(file) && (await sha512(file)) === info.sha512) return this.ready(file, info);
    for (const f of fs.readdirSync(this.dir)) fs.rmSync(path.join(this.dir, f), { force: true, recursive: true });
    const part = file + ".part";
    this.set({ state: "downloading", version: info.version, percent: 0, transferred: 0, total: info.size, speed: 0, error: "" });
    // Node, не Chromium: і повз офлайн-режим програми (offline/), і без пригальмовування, коли вікно у фоні чи в треї
    const r = await get(`${this.feed}${encodeURIComponent(info.path)}`, { timeout: 60000 });
    if (r.statusCode !== 200) { r.resume(); throw new Error(`Не вдалося завантажити оновлення (${r.statusCode})`); }
    const total = parseInt(r.headers["content-length"], 10) || info.size || 0;
    const out = fs.createWriteStream(part);
    const hash = crypto.createHash("sha512");
    let got = 0, last = 0, lastGot = 0, speed = 0, quarter = 0;
    const started = Date.now();
    // поки завантажується — Windows не присипляє програму й ПК (інакше в треї завантаження завмирає)
    const blocker = powerSaveBlocker.start("prevent-app-suspension");
    this.log.info("оновлення: завантажуємо", info.version, `${MB(total)} МБ`);
    try {
      for await (const chunk of r) {
        const buf = Buffer.from(chunk);
        hash.update(buf);
        got += buf.length;
        if (!out.write(buf)) await new Promise((res) => out.once("drain", res));
        const now = Date.now();
        if (now - last >= 250) {
          const inst = ((got - lastGot) * 1000) / Math.max(1, now - last);
          speed = speed ? speed * 0.7 + inst * 0.3 : inst;            // згладжена швидкість
          last = now; lastGot = got;
          this.set({ transferred: got, total, percent: total ? (got / total) * 100 : 0, speed: now - started > 600 ? speed : 0 });
          // у журнал — кожні 25 %: видно, чи завантаження не стоїть, коли вікно у фоні
          if (total && Math.floor((got / total) * 4) > quarter) { quarter = Math.floor((got / total) * 4); this.log.info("оновлення:", `${quarter * 25}%`, `${Math.round((now - started) / 1000)} с`); }
        }
      }
      await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
    } catch (e) { out.destroy(); fs.rmSync(part, { force: true }); throw e; }
    finally { powerSaveBlocker.stop(blocker); }
    if (hash.digest("base64") !== info.sha512) { fs.rmSync(part, { force: true }); throw new Error("Файл оновлення пошкоджено під час завантаження — спробуйте ще раз"); }
    fs.renameSync(part, file);
    this.log.info("оновлення завантажено", info.version, `${MB(got)} МБ`);
    return this.ready(file, info);
  }
  ready(file, info) {
    this.file = file;
    this.set({ state: "ready", version: info.version, percent: 100, transferred: info.size || this.status.total, total: info.size || this.status.total, speed: 0 });
    // вікно саме НЕ відкриваємо: лише підказка біля трею (main.js). Встановлюємо, коли людина сама натисне
    // «Оновити й перезапустити» (підказка, меню трею, «Налаштування») або повністю закриє EBox
    return this.status;
  }

  // Запустити інсталятор (Windows спитає дозвіл) — він закриє EBox, оновить і відкриє знову.
  async install() {
    if (this.status.state !== "ready" || !this.file || !fs.existsSync(this.file)) return false;
    this.set({ state: "installing", error: "" });
    const ok = await runElevated(this.file, ["--ebox-update", `--ebox-dir=${path.dirname(process.execPath)}`, `--ebox-wait=${process.pid}`]);
    if (!ok) { this.set({ state: "ready", error: "Windows не отримала дозволу — оновлення не встановлено. Натисніть «Оновити й перезапустити» і дозвольте зміни." }); return false; }
    this.log.info("запущено інсталятор оновлення", this.status.version);
    this.beforeQuit?.();
    setTimeout(() => app.quit(), 300);
    return true;
  }
  // Повний вихід з програми із завантаженим оновленням — встановлюємо його (інсталятор відкриє EBox знову)
  async installOnQuit() {
    if (this.status.state !== "ready") return false;
    return this.install();
  }

  // ----- вікно оновлення -----
  open() {
    if (this.ui && !this.ui.win.isDestroyed()) { const w = this.ui.win; if (w.isMinimized()) w.restore(); w.show(); w.focus(); return; }
    this.ui = openSetupWindow({
      width: 640, height: 480, icon: this.icon, title: "Оновлення EBox", theme: this.theme,
      onAct: (name) => this.act(name),
      onClose: () => { this.ui = null; },
    });
    this.render();
  }
  act(name) {
    const s = this.status.state;
    if (name === "minimize") { this.ui?.win.minimize(); return; }
    if (name === "main") {
      if (s === "ready") { this.install(); return; }
      if (s === "available") { this.startDownload(); return; }
      if (s === "error") { this.check(true); return; }
    }
    this.ui?.close();          // «Пізніше» / «Закрити»: завантаження триває у фоні
  }
  render() {
    if (!this.ui) return;
    const s = this.status, cur = app.getVersion();
    const base = { mode: "download", locked: false, launchOption: false, wipeOption: false, error: "", second: "", main: "" };
    let v;
    switch (s.state) {
      case "available":
        v = { screen: "message", badge: "down", title: `Доступна нова версія ${s.version}`,
          text: `У вас версія ${cur}.${s.total ? ` Розмір — ${MB(s.total)} МБ.` : ""} Завантаження йде у фоні — можна працювати далі, а оновиться EBox, коли ви його закриєте.`,
          main: "Завантажити", second: "Пізніше", note: "Автоматичне оновлення — у «Налаштуваннях» програми" };
        break;
      case "downloading":
        v = { screen: "progress", title: `Завантажуємо EBox ${s.version}`, sub: `У вас версія ${cur}. Можна працювати далі — EBox не закриється`,
          steps: STEPS, step: 1, percent: s.percent, done: s.transferred, total: s.total, speed: s.speed, verb: "Завантажено", busy: !s.total,
          file: "", files: null, note: "Закрийте це вікно — завантаження триває у фоні", second: "" };
        break;
      case "ready":
        v = { screen: "message", badge: "down", title: `Оновлення EBox ${s.version} завантажено`,
          text: `Перезапустіть зараз — EBox закриється, оновиться й відкриється знову (до хвилини, Windows попросить дозвіл). Або закрийте це вікно — оновлення встановиться, коли ви повністю закриєте EBox.`,
          error: s.error, main: "Перезапустити й оновити", second: "Закрити", note: `У вас версія ${cur}` };
        break;
      case "installing":
        v = { screen: "message", badge: "spin", locked: true, title: "Запускаємо встановлення…",
          text: "Windows попросить дозвіл на зміни — натисніть «Так». Далі EBox оновиться сам.", note: "" };
        break;
      case "none":
        v = { screen: "message", badge: "check", title: "У вас остання версія", text: `EBox ${cur} — найновіша версія. Програма перевіряє оновлення сама кожні 5 хвилин.`,
          main: "Закрити", note: "" };
        break;
      case "error":
        v = { screen: "message", badge: "bad", title: "Не вдалося перевірити оновлення", text: s.error || "Спробуйте ще раз трохи згодом.",
          main: "Спробувати ще раз", second: "Закрити", note: `У вас версія ${cur}` };
        break;
      default:
        v = { screen: "message", badge: "spin", title: "Перевіряємо оновлення…", text: "Кілька секунд.", second: "Закрити", note: `У вас версія ${cur}` };
    }
    this.ui.send({ ...base, ...v });
  }
}

function sha512(file) {
  return new Promise((resolve) => {
    const h = crypto.createHash("sha512");
    fs.createReadStream(file).on("data", (c) => h.update(c)).on("end", () => resolve(h.digest("base64"))).on("error", () => resolve(""));
  });
}

