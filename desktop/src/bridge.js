// Команди, які сайт EBox (відкритий у програмі) дає касі цього ПК: прив'язка до каси, термінали, оплата й повернення.
// Усе про термінали лишається на цьому ПК (config.json). Фоновий нагляд сам «стукає» до терміналів,
// тож щойно на терміналі відкрили «Касове суміщення» — він на зв'язку, без жодних дій касира.
import os from "node:os";
import crypto from "node:crypto";
import { BANK_NAMES, DRIVERS, PROTOCOLS, TerminalError, MonoPosApi, detect, makeDriver } from "./terminals/index.js";
import * as scanner from "./scan.js";

// Методи, доступні сайту (усе інше — внутрішнє)
export const PUBLIC = ["info", "binding", "bind", "unbind", "terminals", "terminal_test", "terminal_save", "terminal_remove",
  "terminal_set_default", "terminal_status", "terminal_scan", "terminal_scan_usb", "terminal_com_ports", "terminal_merchants",
  "pay", "pay_cancel", "refund"];
const WATCH_OFF = 5000, WATCH_ON = 30000, RELOCATE_EVERY = 60000;   // мс
const BAUDS = [9600, 19200, 38400, 57600, 115200];
const now = () => Date.now();

export class Bridge {
  // opts.mono — налаштування клієнта API monobank (адреса, fetch; для тестів)
  constructor(config, version, log = console, opts = {}) {
    this.cfg = config; this.version = version; this.log = log;
    this.mono = opts.mono || {};
    this.busy = new Set();          // ключі «магазин:термінал», з якими зараз іде операція
    this.status = new Map();        // ключ → [час, {ok, info, tid}]
    this.running = new Map();       // магазин → драйвер поточної оплати (щоб скасувати)
    this.relocated = new Map();     // ключ → [час, пауза]
  }

  // --- про програму й касу ---
  info() { return { app: "ebox-desktop", version: this.version, device: os.hostname().slice(0, 80), platform: process.platform, drivers: DRIVERS }; }
  binding({ store_id }) {
    const st = this.cfg.store(store_id);
    if (!st?.token) return null;
    const { workstation_id, name, token, store_name } = st;
    return { workstation_id, name, token, store_name };
  }
  bind({ store_id, data }) {
    const old = this.cfg.store(store_id) || {};
    if (!data || !data.token || !Number.isInteger(Number(data.workstation_id))) throw new TerminalError("Некоректні дані каси");
    const value = { workstation_id: Number(data.workstation_id), name: String(data.name || "").slice(0, 60), token: String(data.token),
      store_name: String(data.store_name || old.store_name || "").slice(0, 120) };
    // та сама каса — термінали лишаються; інша каса — термінали треба підключити заново (вони належать касі)
    if (old.workstation_id === value.workstation_id) for (const k of ["terminals", "default_terminal"]) if (old[k]) value[k] = old[k];
    this.cfg.setStore(store_id, value);
    return this.binding({ store_id });
  }
  unbind({ store_id }) { this.cfg.setStore(store_id, null); return true; }

  // --- термінали каси (може бути кілька; один — основний) ---
  static clean(cfg = {}) {
    const driver = cfg.driver || "privat";
    if (!DRIVERS.includes(driver)) throw new TerminalError("Невідомий протокол терміналу");
    const out = { driver };
    if (driver === "demo") return out;
    const merchant = String(cfg.merchant || "").trim().slice(0, 40);
    if (merchant) out.merchant = merchant;
    if (cfg.link === "usb") {                       // USB-кабель — віртуальний COM-порт
      const com = String(cfg.com || "").trim().slice(0, 40);
      if (!com) throw new TerminalError("Оберіть COM-порт терміналу");
      const baud = parseInt(cfg.baud, 10) || 115200;
      return Object.assign(out, { link: "usb", com, baud: BAUDS.includes(baud) ? baud : 115200 });
    }
    const host = String(cfg.host || "").trim();     // мережа — Wi-Fi або кабель Ethernet
    const port = parseInt(cfg.port, 10) || PROTOCOLS[driver]?.[1] || 2000;
    if (!host) throw new TerminalError("Вкажіть IP-адресу терміналу");
    if (!(port > 0 && port < 65536)) throw new TerminalError("Некоректний порт");
    return Object.assign(out, { link: "net", host, port });
  }
  // банк не вказано (або «auto») — визначаємо сам: який протокол відповів, той і банк
  static async auto(cfg = {}) {
    cfg = { ...cfg };
    if (!cfg.driver || cfg.driver === "auto") {
      delete cfg.driver;
      if (cfg.link === "usb" && !String(cfg.com || "").trim()) throw new TerminalError("Оберіть COM-порт терміналу");
      if (cfg.link !== "usb" && !String(cfg.host || "").trim()) throw new TerminalError("Вкажіть IP-адресу терміналу");
      cfg = await detect(cfg);
    }
    return cfg;
  }
  // повні налаштування терміналів (з токеном monobank) — лише для цього процесу
  all(store_id) {
    const st = this.cfg.store(store_id) || {};
    const items = st.terminals || [];
    let def = st.default_terminal;
    if (!items.some((x) => x.id === def)) def = items[0]?.id ?? null;
    return { items: items.map((x) => ({ ...x, default: x.id === def, bank: BANK_NAMES[x.driver] || "" })), default: def };
  }
  // для сайту: токен monobank не віддаємо — лише ознаку, що він збережений
  static pub(x) {
    if (!x) return x;
    const { mono_token, ...rest } = x;
    return x.driver === "ssi" ? { ...rest, mono_token_set: !!mono_token } : rest;
  }
  terminals({ store_id }) {
    const { items, default: def } = this.all(store_id);
    return { items: items.map(Bridge.pub), default: def };
  }
  // термінал для операції: обраний у кошику → з тим самим TID, що в чеку продажу → основний
  pick(store_id, terminal_id, tid = "") {
    const items = this.all(store_id).items;
    if (terminal_id) return items.find((x) => x.id === terminal_id) || null;
    if (tid) { const hit = items.find((x) => x.tid === tid); if (hit) return hit; }
    return items.find((x) => x.default) || null;
  }
  async terminal_test({ cfg }) {
    try {
      const c = await Bridge.auto(cfg);
      const clean = Bridge.clean(c);
      const info = c.info || await makeDriver(clean).ping();
      return { ok: true, info, driver: clean.driver, bank: BANK_NAMES[clean.driver] || "", port: clean.port, baud: clean.baud };
    } catch (e) { if (e instanceof TerminalError) return { ok: false, error: e.message }; throw e; }
  }
  // додати термінал (без id) або змінити наявний (з id); перший термінал стає основним
  async terminal_save({ store_id, cfg = {} }) {
    const st = this.cfg.store(store_id);
    if (!st) return { ok: false, error: "Спершу оберіть, яка це каса" };
    let clean;
    try { clean = Bridge.clean(await Bridge.auto(cfg)); } catch (e) { if (e instanceof TerminalError) return { ok: false, error: e.message }; throw e; }
    const items = (st.terminals ||= []);
    let t = cfg.id ? items.find((x) => x.id === cfg.id) : null;
    // токен monobank (лише для monobank): новий — перевіряємо в банку; порожній — лишаємо збережений; null — видаляємо
    let monoToken = clean.driver === "ssi" ? t?.mono_token || "" : "";
    let mono = null;
    if (clean.driver === "ssi" && cfg.mono_token === null) monoToken = "";
    else if (clean.driver === "ssi" && String(cfg.mono_token || "").trim()) {
      monoToken = String(cfg.mono_token).trim().slice(0, 200);
      try { mono = await new MonoPosApi({ ...this.mono, token: monoToken }).details(); } catch (e) {
        if (e instanceof TerminalError) return { ok: false, error: `Токен monobank: ${e.message}` };
        throw e;
      }
    }
    if (!t) { t = { id: crypto.randomBytes(4).toString("hex") }; items.push(t); }
    for (const k of ["host", "port", "link", "com", "baud", "merchant", "tid", "mono_token"]) delete t[k];   // спосіб підключення міг змінитися
    Object.assign(t, clean);
    if (monoToken) t.mono_token = monoToken;
    const name = String(cfg.name || "").trim().slice(0, 40);
    const bank = BANK_NAMES[clean.driver];
    t.name = name || t.name || (items.length > 1 ? `${bank} ${items.length}` : bank) || `Термінал ${items.length}`;
    if (!items.some((x) => x.id === st.default_terminal)) st.default_terminal = t.id;
    this.cfg.setStore(store_id, st);
    this.status.delete(`${store_id}:${t.id}`);
    return { ok: true, terminal: Bridge.pub(t), ...(mono ? { mono } : {}), ...this.terminals({ store_id }) };
  }
  terminal_remove({ store_id, terminal_id }) {
    const st = this.cfg.store(store_id);
    if (st) {
      st.terminals = (st.terminals || []).filter((x) => x.id !== terminal_id);
      if (st.default_terminal === terminal_id) st.default_terminal = st.terminals[0]?.id ?? null;
      this.cfg.setStore(store_id, st);
    }
    return this.terminals({ store_id });
  }
  terminal_set_default({ store_id, terminal_id }) {
    const st = this.cfg.store(store_id);
    if (st && (st.terminals || []).some((x) => x.id === terminal_id)) { st.default_terminal = terminal_id; this.cfg.setStore(store_id, st); }
    return this.terminals({ store_id });
  }

  // --- зв'язок з терміналами: «підключитися» = регулярно стукати до терміналу ---
  // Роутер видав терміналу іншу IP (або USB став іншим COM-портом) — шукаємо його за TID і оновлюємо адресу.
  static describe(c) {
    if (c?.driver === "demo") return "Демо-термінал";
    const where = c?.link === "usb" ? `USB ${c.com}` : `${c?.host}:${c?.port}`;
    return [BANK_NAMES[c?.driver] || "", where].filter(Boolean).join(" · ");
  }
  async probe(store_id, t) {                         // null — термінал зараз зайнятий оплатою
    const key = `${store_id}:${t.id}`;
    if (this.busy.has(key)) return null;
    this.busy.add(key);
    let res;
    try {
      const info = await makeDriver(t).ping();
      res = { ok: true, info, tid: info.includes("TID ") ? info.split("TID ").pop().trim() : "" };
    } catch (e) {
      if (!(e instanceof TerminalError)) this.log.error?.("probe", e);
      res = { ok: false, info: Bridge.describe(t) };
    } finally { this.busy.delete(key); }
    const prev = this.status.get(key);
    this.status.set(key, [now(), res]);
    if (res.ok) {
      this.relocated.delete(key);
      this.remember(store_id, t.id, { tid: res.tid });
      if (prev && !prev[1].ok) this.log.info?.(`термінал ${t.name} знову на зв'язку`);
    }
    return res;
  }
  remember(store_id, terminal_id, fields) {
    const st = this.cfg.store(store_id);
    if (!st) return null;
    const t = (st.terminals || []).find((x) => x.id === terminal_id);
    const f = Object.fromEntries(Object.entries(fields).filter(([, v]) => v));
    if (!t || Object.entries(f).every(([k, v]) => t[k] === v)) return t || null;
    Object.assign(t, f);
    this.cfg.setStore(store_id, st);
    return t;
  }
  async relocate(store_id, t) {
    const key = `${store_id}:${t.id}`;
    if (!t.tid || t.driver === "demo") return null;
    const [last, wait] = this.relocated.get(key) || [0, RELOCATE_EVERY];
    if (now() - last < wait) return null;
    // термінал просто вимкнений (ніч) — шукаємо дедалі рідше: 1, 2, 4 … 10 хв
    this.relocated.set(key, [now(), last ? Math.min(600000, wait * 2) : wait]);
    try {
      if (t.link === "usb") {
        const found = (await scanner.scanUsb()).items.find((f) => (f.info || "").includes(`TID ${t.tid}`));
        if (!found || (found.com === t.com && found.baud === t.baud)) return null;
        return this.remember(store_id, t.id, { com: found.com, baud: found.baud });
      }
      const found = (await scanner.scan({ ports: [Number(t.port) || 2000] })).items.find((f) => (f.info || "").includes(`TID ${t.tid}`));
      if (!found || found.host === t.host) return null;
      return this.remember(store_id, t.id, { host: found.host });
    } catch (e) { this.log.error?.("пошук терміналу за TID", e); return null; }
  }
  async watchOnce() {
    for (const [sid, st] of this.cfg.boundStores()) {
      for (const t of [...(st.terminals || [])]) {
        if (t.driver === "demo") continue;
        const cached = this.status.get(`${sid}:${t.id}`);
        const every = cached?.[1].ok ? WATCH_ON : WATCH_OFF;
        if (cached && now() - cached[0] < every) continue;
        const res = await this.probe(sid, t);
        if (res && !res.ok) { const moved = await this.relocate(sid, t); if (moved) await this.probe(sid, moved); }
      }
    }
  }
  startWatch() {
    const loop = async () => {
      try { await this.watchOnce(); } catch (e) { this.log.error?.("нагляд за терміналами", e); }
      this.watchTimer = setTimeout(loop, 2000);
    };
    loop();
  }
  async state(store_id, t) {
    const cached = this.status.get(`${store_id}:${t.id}`);
    if (cached && now() - cached[0] < 50000) return cached[1];
    const res = await this.probe(store_id, t);
    if (res === null) return cached ? cached[1] : { ok: true, info: Bridge.describe(t) };   // саме йде оплата — не смикаємо
    return res;
  }
  // {ok, info, items: [{id, name, ok, info}]} — ok/info про основний термінал
  async terminal_status({ store_id }) {
    const data = this.terminals({ store_id });
    const items = [];
    for (const t of data.items) {
      const s = await this.state(store_id, t);
      items.push({ id: t.id, name: t.name || "", ok: s.ok, info: s.info });
    }
    if (!items.length) return { ok: false, info: "", items: [] };
    const main = items.find((i) => i.id === data.default) || items[0];
    const summary = items.length > 1 ? items.map((i) => `${i.name} ${i.ok ? "✓" : "✗"}`).join(" · ") : main.info;
    return { ok: main.ok, info: summary, items };
  }
  async terminal_scan() {
    try { return { ok: true, ...(await scanner.scan()) }; } catch (e) { return { ok: false, items: [], error: e.message }; }
  }
  async terminal_scan_usb() {
    try { return { ok: true, ...(await scanner.scanUsb()) }; } catch (e) { return { ok: false, items: [], ports: [], error: e.message }; }
  }
  async terminal_com_ports() { return { ports: await scanner.comPorts() }; }
  async terminal_merchants({ cfg }) {
    try {
      const drv = makeDriver(Bridge.clean(await Bridge.auto(cfg)));
      return { ok: true, items: drv.merchants ? await drv.merchants() : [] };
    } catch (e) { if (e instanceof TerminalError) return { ok: false, items: [], error: e.message }; throw e; }
  }

  // --- оплата й повернення ---
  async run(store_id, t, op) {
    if (!t) return { ok: false, error: "До цієї каси не підключено термінал" };
    const key = `${store_id}:${t.id}`;
    for (let i = 0; i < 10 && this.busy.has(key); i++) await new Promise((r) => setTimeout(r, 100));   // перевірка зв'язку зараз закінчиться
    if (this.busy.has(key)) return { ok: false, error: "Термінал зайнятий попередньою операцією" };
    this.busy.add(key);
    let drv = null;
    try {
      drv = makeDriver(t, { mono: this.mono });
      this.running.set(String(store_id), drv);
      let tx;
      try { tx = await op(drv); } catch (e) {
        // до терміналу не достукались (оплату не почато) — може, змінилася IP / COM-порт: шукаємо за TID
        const moved = !(e instanceof TerminalError) || drv.sent ? null : await this.relocate(store_id, t);
        if (!moved) throw e;
        this.log.info?.(`оплата: повтор за новою адресою (${e.message})`);
        t = moved; drv = makeDriver(t, { mono: this.mono });
        this.running.set(String(store_id), drv);
        tx = await op(drv);
      }
      if (tx.via !== "mono_api") {                    // повернення через API банку — термінал у ньому не брав участі
        const prev = this.status.get(key);            // термінал щойно відповів — він на зв'язку
        this.status.set(key, [now(), { ...(prev ? prev[1] : { info: Bridge.describe(t) }), ok: true, tid: tx.tid || prev?.[1].tid || "" }]);
        this.remember(store_id, t.id, { tid: tx.tid }); // за TID повернення знайде цей термінал
      }
      return { ok: true, tx, terminal: { id: t.id, name: t.name || "" } };
    } catch (e) {
      if (!(e instanceof TerminalError)) { this.log.error?.("оплата", e); e = new TerminalError(String(e.message || e)); }
      // unreachable — до терміналу не достукались і оплату на ньому не почато:
      // сайт проведе продаж карткою без терміналу (касир вводить суму на терміналі вручну)
      return { ok: false, error: e.message, cancelled: !!drv?.cancelled, unreachable: !!drv && !drv.sent };
    } finally {
      this.running.delete(String(store_id));
      this.busy.delete(key);
    }
  }
  pay_cancel({ store_id }) {
    const drv = this.running.get(String(store_id));
    return { ok: !!(drv?.cancel && drv.cancel()) };
  }
  pay({ store_id, amount, terminal_id }) { return this.run(store_id, this.pick(store_id, terminal_id), (d) => d.purchase(amount)); }
  refund({ store_id, amount, rrn = "", terminal_id, tid = "", auth = "" }) {
    return this.run(store_id, this.pick(store_id, terminal_id, tid), (d) => d.refund(amount, rrn, auth));
  }

  // Виклик із вікна: {ok, result} або {ok:false, error}
  async call(method, params) {
    if (!PUBLIC.includes(method)) return { ok: false, error: "Невідома команда" };
    try { return { ok: true, result: await this[method](params || {}) }; } catch (e) {
      if (!(e instanceof TerminalError)) this.log.error?.(method, e);
      return { ok: false, error: e.message || String(e) };
    }
  }
}
