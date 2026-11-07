// Налаштування програми — лише на цьому комп'ютері (config.json у %APPDATA%\EBox).
// Тут живе те, чого сайт у базі не зберігає: ключі кас, до яких прив'язано цей ПК, і адреси терміналів
// у локальній мережі магазину. Один ПК = одна каса в кожному магазині, з яким він працює.
// {
//   "stores": {"12": {"workstation_id": 3, "name": "Каса 1", "token": "...", "store_name": "Форсаж",
//                     "terminals": [{"id": "a1b2", "name": "PAX біля входу", "driver": "privat",
//                                    "link": "net", "host": "192.168.1.50", "port": 2000, "tid": "S1AB0001"}],
//                     "default_terminal": "a1b2"}},
//   "settings": {"autoUpdate": true, "closeAction": "ask", "autostart": true, "startHidden": false,
//                "print": {"receipt": {"mode": "direct", "printer": "XP-58"}, "label": {...}, "doc": {...}, "autoReceipt": false}},
//   "window": {"width": 1280, "height": 800, "maximized": true}
// }
import fs from "node:fs";
import path from "node:path";

// Друк: для кожного виду (чек, етикетка, документ А4) — системне вікно (dialog) або одразу на принтер (direct)
const PRINT_KINDS = ["receipt", "label", "doc"];
const defaultPrint = () => ({ receipt: { mode: "dialog", printer: "" }, label: { mode: "dialog", printer: "" }, doc: { mode: "dialog", printer: "" }, autoReceipt: false });
// autoDrivers — підключили принтер без драйвера: програма сама шукає й встановлює драйвер (printer-drivers.js)
const DEFAULT_SETTINGS = { autoUpdate: true, closeAction: "ask", autostart: true, startHidden: false, autoDrivers: true, print: defaultPrint() };
const CLOSE = ["ask", "tray", "quit"];
function cleanPrint(cur, patch) {
  const out = { ...defaultPrint(), ...(cur || {}) };
  for (const k of PRINT_KINDS) {
    const p = { ...out[k], ...(patch?.[k] || {}) };
    out[k] = { mode: p.mode === "direct" ? "direct" : "dialog", printer: String(p.printer || "").slice(0, 200) };
  }
  if (typeof patch?.autoReceipt === "boolean") out.autoReceipt = patch.autoReceipt;
  else out.autoReceipt = !!out.autoReceipt;
  return out;
}

export class Config {
  constructor(dir) {
    this.path = path.join(dir, "config.json");
    this.data = { stores: {}, settings: {}, window: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.path, "utf8"))); } catch { /* немає або зіпсований — з чистого */ }
    if (!this.data.stores || typeof this.data.stores !== "object") this.data.stores = {};
    this.data.settings = { ...DEFAULT_SETTINGS, ...(this.data.settings || {}) };
    this.data.settings.print = cleanPrint(this.data.settings.print);
    if (!this.data.window || typeof this.data.window !== "object") this.data.window = {};
  }
  get settings() { return structuredClone(this.data.settings); }
  // невідомі ключі й значення ігноруються
  setSettings(patch = {}) {
    const st = this.data.settings;
    if (CLOSE.includes(patch.closeAction)) st.closeAction = patch.closeAction;
    for (const k of ["autoUpdate", "autostart", "startHidden", "autoDrivers"]) if (typeof patch[k] === "boolean") st[k] = patch[k];
    if (patch.print && typeof patch.print === "object") st.print = cleanPrint(st.print, patch.print);
    this.save();
    return this.settings;
  }
  save() {
    fs.mkdirSync(path.dirname(this.path), { recursive: true });
    const tmp = this.path + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
    fs.renameSync(tmp, this.path);                 // атомарно: файл не буде напівзаписаним
  }
  // Що програма встановлювала з драйверів принтерів на цьому ПК: новіші — першими, не більше 50
  // [{ at, device, step: done | not_found | error, method, driver, printer, message }]
  get driverHistory() { return Array.isArray(this.data.driverHistory) ? structuredClone(this.data.driverHistory) : []; }
  addDriverHistory(rec) {
    this.data.driverHistory = [rec, ...this.driverHistory].slice(0, 50);
    this.save();
    return this.driverHistory;
  }
  store(id) { return this.data.stores[String(parseInt(id, 10))] || null; }
  setStore(id, value) {
    const key = String(parseInt(id, 10));
    if (value == null) delete this.data.stores[key]; else this.data.stores[key] = value;
    this.save();
  }
  boundStores() { return Object.entries(this.data.stores).filter(([, s]) => s?.token); }
}
