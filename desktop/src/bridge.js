// Команди, які сайт EBox (відкритий у програмі) дає цьому ПК: прив'язка до каси, термінали, оплата й повернення.
// Термінали — обладнання цього комп'ютера, як принтери: їх додають у налаштуваннях програми (config.terminals),
// а каса магазину, прив'язана до цього ПК, лише обирає, якими з них користуватися (terminal_ids + основний).
// Усе лишається на цьому ПК (config.json). Фоновий нагляд сам «стукає» до терміналів,
// тож щойно на терміналі відкрили «Касове суміщення» — він на зв'язку, без жодних дій касира.
import os from "node:os";
import crypto from "node:crypto";
import { BANK_NAMES, DRIVERS, PROTOCOLS, TerminalError, detect, makeDriver } from "./terminals/index.js";
import * as scanner from "./scan.js";

// Методи, доступні сайту (усе інше — внутрішнє)
export const PUBLIC = ["info", "binding", "bind", "unbind",
  // термінали цього ПК (налаштування програми → «Термінали»)
  "pc_terminals", "pc_terminal_save", "pc_terminal_remove", "pc_terminal_status",
  // вибір терміналів касою
  "till_terminals", "till_terminals_set",
  // старі назви (сайт до перенесення терміналів у налаштування програми) — працюють і далі
  "terminals", "terminal_save", "terminal_remove", "terminal_set_default", "terminal_status",
  "terminal_test", "terminal_scan", "terminal_scan_usb", "terminal_com_ports", "terminal_merchants",
  "pay", "pay_cancel", "refund"];
// що вміє ця версія програми — сайт за цим обирає, де показувати термінали
export const FEATURES = ["pc_terminals"];
const WATCH_OFF = 5000, WATCH_ON = 30000, RELOCATE_EVERY = 60000;   // мс
const BAUDS = [9600, 19200, 38400, 57600, 115200];
const KEYS = ["driver", "link", "host", "port", "com", "baud", "merchant", "tid"];
const now = () => Date.now();
const newId = () => crypto.randomBytes(4).toString("hex");
// той самий пристрій (щоб не дублювати при перенесенні старих налаштувань)
const sameDevice = (a, b) => a.driver === b.driver && (a.driver === "demo"
  || (a.link === "usb" ? b.link === "usb" && String(a.com).toUpperCase() === String(b.com).toUpperCase()
    : b.link !== "usb" && a.host === b.host && Number(a.port) === Number(b.port)));

export class Bridge {
  constructor(config, version, log = console) {
    this.cfg = config; this.version = version; this.log = log;
    this.busy = new Set();          // id терміналів, з якими зараз іде операція чи перевірка
    this.status = new Map();        // id терміналу → [час, {ok, info, tid}]
    this.running = new Map();       // магазин → драйвер поточної оплати (щоб скасувати)
    this.relocated = new Map();     // id терміналу → [час, пауза]
    this.migrate();
  }

  // Старі налаштування: термінали жили в кожній касі (stores[id].terminals). Тепер — один список на ПК,
  // а каса пам'ятає лише вибір. Термінали непідтримуваних банків (monobank) прибираємо.
  migrate() {
    const d = this.cfg.data;
    let changed = false;
    if (!Array.isArray(d.terminals)) { d.terminals = []; changed = true; }
    const ok = (t) => t && typeof t === "object" && DRIVERS.includes(t.driver || "privat");
    const before = d.terminals.length;
    d.terminals = d.terminals.filter(ok);
    if (d.terminals.length !== before) changed = true;
    for (const st of Object.values(d.stores || {})) {
      if (!st || typeof st !== "object") continue;
      if (Array.isArray(st.terminals)) {
        const ids = [];
        let def = null;
        for (const old of st.terminals) {
          if (!ok(old)) continue;
          let t = d.terminals.find((x) => sameDevice(x, old));
          if (!t) {
            t = { id: d.terminals.some((x) => x.id === old.id) ? newId() : old.id || newId(), name: old.name || "" };
            for (const k of KEYS) if (old[k] !== undefined && old[k] !== "") t[k] = old[k];
            d.terminals.push(t);
          }
          if (!ids.includes(t.id)) ids.push(t.id);
          if (old.id === st.default_terminal) def = t.id;
        }
        st.terminal_ids = ids;
        st.default_terminal = def || ids[0] || null;
        delete st.terminals;
        changed = true;
      }
      const known = new Set(d.terminals.map((x) => x.id));
      const ids = (st.terminal_ids || []).filter((id) => known.has(id));
      if (st.terminal_ids && ids.length !== st.terminal_ids.length) { st.terminal_ids = ids; changed = true; }
      if (st.terminal_ids && st.default_terminal && !ids.includes(st.default_terminal)) { st.default_terminal = ids[0] || null; changed = true; }
    }
    if (changed) this.cfg.save();
  }

  // --- про програму й касу ---
  info() {
    return { app: "ebox-desktop", version: this.version, device: os.hostname().slice(0, 80), platform: process.platform, drivers: DRIVERS, features: FEATURES };
  }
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
    if (old.workstation_id === value.workstation_id && Array.isArray(old.terminal_ids)) {
      value.terminal_ids = old.terminal_ids; value.default_terminal = old.default_terminal ?? null;   // та сама каса — вибір лишається
    } else {
      // нова каса на цьому ПК — одразу всі термінали комп'ютера, основний — перший
      value.terminal_ids = this.pcList().map((t) => t.id);
      value.default_terminal = value.terminal_ids[0] || null;
    }
    this.cfg.setStore(store_id, value);
    return this.binding({ store_id });
  }
  unbind({ store_id }) { this.cfg.setStore(store_id, null); return true; }

  // --- налаштування терміналу ---
  static clean(cfg = {}) {
    const driver = cfg.driver || "privat";
    if (!DRIVERS.includes(driver)) throw new TerminalError("Підтримуються термінали ПриватБанку");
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
  // протокол не вказано (або «auto») — перевіряємо, хто відповідає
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

  // --- термінали цього ПК ---
  pcList() { return this.cfg.data.terminals || []; }
  pcFind(id) { return this.pcList().find((x) => x.id === id) || null; }
  // які каси (магазини) цього ПК користуються терміналом
  usedBy(id) {
    return this.cfg.boundStores().filter(([, st]) => (st.terminal_ids || []).includes(id))
      .map(([sid, st]) => ({ store_id: Number(sid), store_name: st.store_name || "", till: st.name || "", default: st.default_terminal === id }));
  }
  static view(t) { return { ...t, bank: BANK_NAMES[t.driver] || "" }; }
  pc_terminals() { return { items: this.pcList().map((t) => ({ ...Bridge.view(t), used_by: this.usedBy(t.id) })) }; }
  // додати (без id) або змінити (з id) термінал ПК. Новий — одразу вмикаємо в касах цього ПК, де терміналу ще немає.
  async pc_terminal_save({ cfg = {} }) {
    let clean;
    try { clean = Bridge.clean(await this.constructor.auto(cfg)); } catch (e) { if (e instanceof TerminalError) return { ok: false, error: e.message }; throw e; }
    const items = this.pcList();
    let t = cfg.id ? this.pcFind(cfg.id) : null;
    const isNew = !t;
    if (isNew) {
      const dup = clean.driver !== "demo" && items.find((x) => sameDevice(x, clean));
      if (dup) return { ok: false, error: `Цей термінал уже додано: «${dup.name}»`, existing: dup.id };
      t = { id: newId() };
      items.push(t);
    }
    for (const k of KEYS) delete t[k];             // спосіб підключення міг змінитися
    Object.assign(t, clean);
    const name = String(cfg.name || "").trim().slice(0, 40);
    const bank = BANK_NAMES[clean.driver];
    t.name = name || t.name || (items.length > 1 ? `${bank} ${items.length}` : bank) || `Термінал ${items.length}`;
    if (isNew) {
      for (const [, st] of this.cfg.boundStores()) {
        if ((st.terminal_ids || []).length) continue;
        st.terminal_ids = [t.id]; st.default_terminal = t.id;
      }
    }
    this.cfg.save();
    this.status.delete(t.id);
    return { ok: true, terminal: Bridge.view(t), ...this.pc_terminals() };
  }
  pc_terminal_remove({ terminal_id }) {
    this.cfg.data.terminals = this.pcList().filter((x) => x.id !== terminal_id);
    for (const [, st] of this.cfg.boundStores()) {
      if (!(st.terminal_ids || []).includes(terminal_id)) continue;
      st.terminal_ids = st.terminal_ids.filter((x) => x !== terminal_id);
      if (st.default_terminal === terminal_id) st.default_terminal = st.terminal_ids[0] || null;
    }
    this.cfg.save();
    this.status.delete(terminal_id);
    return this.pc_terminals();
  }
  async pc_terminal_status() {
    const items = [];
    for (const t of this.pcList()) { const s = await this.state(t); items.push({ id: t.id, name: t.name || "", ok: s.ok, info: s.info }); }
    return { items };
  }

  // --- вибір терміналів касою ---
  // термінали каси (у порядку списку ПК) з позначкою основного
  terminals({ store_id }) {
    const st = this.cfg.store(store_id) || {};
    const ids = st.terminal_ids || [];
    const items = this.pcList().filter((t) => ids.includes(t.id));
    let def = st.default_terminal;
    if (!items.some((x) => x.id === def)) def = items[0]?.id ?? null;
    return { items: items.map((t) => ({ ...Bridge.view(t), default: t.id === def })), default: def };
  }
  // для вікна каси: усі термінали ПК + що з них обрано
  till_terminals({ store_id }) {
    const mine = this.terminals({ store_id });
    const chosen = new Set(mine.items.map((x) => x.id));
    return { items: this.pcList().map((t) => ({ ...Bridge.view(t), on: chosen.has(t.id), default: t.id === mine.default })), default: mine.default };
  }
  till_terminals_set({ store_id, ids = [], default: def = null }) {
    const st = this.cfg.store(store_id);
    if (!st) return { ok: false, error: "Спершу оберіть, яка це каса" };
    const known = new Set(this.pcList().map((x) => x.id));
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) => known.has(id));
    st.terminal_ids = list;
    st.default_terminal = list.includes(def) ? def : list[0] || null;
    this.cfg.setStore(store_id, st);
    return { ok: true, ...this.till_terminals({ store_id }) };
  }
  // термінал для операції: обраний у кошику → з тим самим TID, що в чеку продажу → основний
  pick(store_id, terminal_id, tid = "") {
    const items = this.terminals({ store_id }).items;
    if (terminal_id) return items.find((x) => x.id === terminal_id) || null;
    if (tid) { const hit = items.find((x) => x.tid === tid); if (hit) return hit; }
    return items.find((x) => x.default) || null;
  }

  // --- старі команди сайту (термінали у вікні каси) ---
  async terminal_save({ store_id, cfg = {} }) {
    const st = this.cfg.store(store_id);
    if (!st) return { ok: false, error: "Спершу оберіть, яка це каса" };
    const res = await this.pc_terminal_save({ cfg });
    const t = res.ok ? res.terminal : res.existing ? Bridge.view(this.pcFind(res.existing)) : null;   // уже є на ПК — просто обираємо
    if (!t) return res;
    const s = this.cfg.store(store_id);
    if (!(s.terminal_ids || []).includes(t.id)) {
      s.terminal_ids = [...(s.terminal_ids || []), t.id];
      if (!s.default_terminal) s.default_terminal = t.id;
      this.cfg.setStore(store_id, s);
    }
    return { ok: true, terminal: t, ...this.terminals({ store_id }) };
  }
  // «відключити від цієї каси» — термінал лишається на ПК (його видно в налаштуваннях програми)
  terminal_remove({ store_id, terminal_id }) {
    const st = this.cfg.store(store_id);
    if (st) {
      st.terminal_ids = (st.terminal_ids || []).filter((x) => x !== terminal_id);
      if (st.default_terminal === terminal_id) st.default_terminal = st.terminal_ids[0] || null;
      this.cfg.setStore(store_id, st);
    }
    return this.terminals({ store_id });
  }
  terminal_set_default({ store_id, terminal_id }) {
    const st = this.cfg.store(store_id);
    if (st && (st.terminal_ids || []).includes(terminal_id)) { st.default_terminal = terminal_id; this.cfg.setStore(store_id, st); }
    return this.terminals({ store_id });
  }
  async terminal_test({ cfg }) {
    try {
      const c = await this.constructor.auto(cfg);
      const clean = Bridge.clean(c);
      const info = c.info || await makeDriver(clean).ping();
      return { ok: true, info, driver: clean.driver, bank: BANK_NAMES[clean.driver] || "", port: clean.port, baud: clean.baud };
    } catch (e) { if (e instanceof TerminalError) return { ok: false, error: e.message }; throw e; }
  }

  // --- зв'язок з терміналами: «підключитися» = регулярно стукати до терміналу ---
  // Роутер видав терміналу іншу IP (або USB став іншим COM-портом) — шукаємо його за TID і оновлюємо адресу.
  static describe(c) {
    if (c?.driver === "demo") return "Демо-термінал";
    const where = c?.link === "usb" ? `USB ${c.com}` : `${c?.host}:${c?.port}`;
    return [BANK_NAMES[c?.driver] || "", where].filter(Boolean).join(" · ");
  }
  async probe(t) {                                   // null — термінал зараз зайнятий оплатою
    if (this.busy.has(t.id)) return null;
    this.busy.add(t.id);
    let res;
    try {
      const info = await makeDriver(t).ping();
      res = { ok: true, info, tid: info.includes("TID ") ? info.split("TID ").pop().trim() : "" };
    } catch (e) {
      if (!(e instanceof TerminalError)) this.log.error?.("probe", e);
      res = { ok: false, info: Bridge.describe(t) };
    } finally { this.busy.delete(t.id); }
    const prev = this.status.get(t.id);
    this.status.set(t.id, [now(), res]);
    if (res.ok) {
      this.relocated.delete(t.id);
      this.remember(t.id, { tid: res.tid });
      if (prev && !prev[1].ok) this.log.info?.(`термінал ${t.name} знову на зв'язку`);
    }
    return res;
  }
  remember(terminal_id, fields) {
    const t = this.pcFind(terminal_id);
    const f = Object.fromEntries(Object.entries(fields).filter(([, v]) => v));
    if (!t || Object.entries(f).every(([k, v]) => t[k] === v)) return t;
    Object.assign(t, f);
    this.cfg.save();
    return t;
  }
  async relocate(t) {
    if (!t.tid || t.driver === "demo") return null;
    const [last, wait] = this.relocated.get(t.id) || [0, RELOCATE_EVERY];
    if (now() - last < wait) return null;
    // термінал просто вимкнений (ніч) — шукаємо дедалі рідше: 1, 2, 4 … 10 хв
    this.relocated.set(t.id, [now(), last ? Math.min(600000, wait * 2) : wait]);
    try {
      if (t.link === "usb") {
        const found = (await scanner.scanUsb()).items.find((f) => (f.info || "").includes(`TID ${t.tid}`));
        if (!found || (found.com === t.com && found.baud === t.baud)) return null;
        return this.remember(t.id, { com: found.com, baud: found.baud });
      }
      const found = (await scanner.scan({ ports: [Number(t.port) || 2000] })).items.find((f) => (f.info || "").includes(`TID ${t.tid}`));
      if (!found || found.host === t.host) return null;
      return this.remember(t.id, { host: found.host });
    } catch (e) { this.log.error?.("пошук терміналу за TID", e); return null; }
  }
  async watchOnce() {
    for (const t of [...this.pcList()]) {
      if (t.driver === "demo") continue;
      const cached = this.status.get(t.id);
      const every = cached?.[1].ok ? WATCH_ON : WATCH_OFF;
      if (cached && now() - cached[0] < every) continue;
      const res = await this.probe(t);
      if (res && !res.ok) { const moved = await this.relocate(t); if (moved) await this.probe(moved); }
    }
  }
  startWatch() {
    const loop = async () => {
      try { await this.watchOnce(); } catch (e) { this.log.error?.("нагляд за терміналами", e); }
      this.watchTimer = setTimeout(loop, 2000);
    };
    loop();
  }
  async state(t) {
    const cached = this.status.get(t.id);
    if (cached && now() - cached[0] < 50000) return cached[1];
    const res = await this.probe(t);
    if (res === null) return cached ? cached[1] : { ok: true, info: Bridge.describe(t) };   // саме йде оплата — не смикаємо
    return res;
  }
  // {ok, info, items: [{id, name, ok, info}]} — про термінали каси; ok/info — про основний
  async terminal_status({ store_id }) {
    const data = this.terminals({ store_id });
    const items = [];
    for (const t of data.items) {
      const s = await this.state(t);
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
      const drv = makeDriver(Bridge.clean(await this.constructor.auto(cfg)));
      return { ok: true, items: drv.merchants ? await drv.merchants() : [] };
    } catch (e) { if (e instanceof TerminalError) return { ok: false, items: [], error: e.message }; throw e; }
  }

  // --- оплата й повернення ---
  async run(store_id, t, op) {
    if (!t) return { ok: false, error: "До цієї каси не підключено термінал" };
    for (let i = 0; i < 10 && this.busy.has(t.id); i++) await new Promise((r) => setTimeout(r, 100));   // перевірка зв'язку зараз закінчиться
    if (this.busy.has(t.id)) return { ok: false, error: "Термінал зайнятий попередньою операцією" };
    const id = t.id;
    this.busy.add(id);
    let drv = null;
    try {
      drv = makeDriver(t);
      this.running.set(String(store_id), drv);
      let tx;
      try { tx = await op(drv); } catch (e) {
        // до терміналу не достукались (оплату не почато) — може, змінилася IP / COM-порт: шукаємо за TID
        const moved = !(e instanceof TerminalError) || drv.sent ? null : await this.relocate(t);
        if (!moved) throw e;
        this.log.info?.(`оплата: повтор за новою адресою (${e.message})`);
        t = moved; drv = makeDriver(t);
        this.running.set(String(store_id), drv);
        tx = await op(drv);
      }
      const prev = this.status.get(id);              // термінал щойно відповів — він на зв'язку
      this.status.set(id, [now(), { ...(prev ? prev[1] : { info: Bridge.describe(t) }), ok: true, tid: tx.tid || prev?.[1].tid || "" }]);
      this.remember(id, { tid: tx.tid });            // за TID повернення знайде цей термінал
      return { ok: true, tx, terminal: { id, name: t.name || "" } };
    } catch (e) {
      if (!(e instanceof TerminalError)) { this.log.error?.("оплата", e); e = new TerminalError(String(e.message || e)); }
      // unreachable — до терміналу не достукались і оплату на ньому не почато:
      // сайт проведе продаж карткою без терміналу (касир вводить суму на терміналі вручну)
      return { ok: false, error: e.message, cancelled: !!drv?.cancelled, unreachable: !!drv && !drv.sent };
    } finally {
      this.running.delete(String(store_id));
      this.busy.delete(id);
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
