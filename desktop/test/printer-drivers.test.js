// Принтер без драйвера: назва пристрою й вибір пакета з каталогу EBox (без Windows і без Electron).
// node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceName, matchCatalog, pickInstalledDriver, pickForm, formWidths, orientName } from "../src/printer-drivers.js";

test("назва: як дає Windows, інакше — модель із коду USBPRINT", () => {
  assert.equal(deviceName({ name: "XP-58", ids: [] }), "XP-58");
  assert.equal(deviceName({ name: null, ids: ["USBPRINT\\XprinterXP-58C1A2B", "USBPRINT\\XprinterXP-58C"] }), "XprinterXP-58C");
  assert.equal(deviceName({ name: "Unknown device", ids: ["USB\\VID_0483&PID_5743"] }), "Принтер");
});

test("каталог: код збігається повністю або до межі & / \\", () => {
  const items = [
    { name: "POS-58", ids: ["USB\\VID_0483&PID_5743"], file: "pos58.zip" },
    { name: "Label", ids: ["USBPRINT\\XprinterXP-365B"], file: "label.zip" },
  ];
  assert.equal(matchCatalog(items, ["USB\\VID_0483&PID_5743&REV_0200"])?.file, "pos58.zip");
  assert.equal(matchCatalog(items, ["usb\\vid_0483&pid_5743"])?.file, "pos58.zip", "без різниці у великих / малих літерах");
  assert.equal(matchCatalog(items, ["USB\\VID_0483&PID_57431"]), null, "інша модель з тим самим початком коду");
  assert.equal(matchCatalog(items, ["USBPRINT\\XprinterXP-365B\\1&2"])?.file, "label.zip");
  assert.equal(matchCatalog(items, ["USBPRINT\\XprinterXP-365BX"]), null);
  assert.equal(matchCatalog(null, ["USB\\VID_0483&PID_5743"]), null);
});

// Драйвери, як на ПК магазину: системні Windows + встановлені інсталятором виробника (без коду обладнання) + етикетки з кодом
const DRIVERS = [
  { name: "Microsoft Print To PDF", hw: "" }, { name: "Microsoft IPP Class Driver", hw: "" }, { name: "Universal Print Class Driver", hw: "" },
  { name: "Xprinter XP-365B", hw: "usbprint\\xprinterxp-365b6494" }, { name: "XP-80C", hw: "" },
];
// Чековий POS-80 так, як його бачить Windows 11 без драйвера (USB001, без принтера)
const POS80 = { name: "Printer POS-80", ids: ["USBPRINT\\PrinterPOS-802BC2", "PrinterPOS-802BC2", "CID_MS_GENERICPRINT", "USB\\VID_0483&PID_5743&REV_0100", "USB\\VID_0483&PID_5743"] };

test("встановлений драйвер: чековий 80 мм → чековий драйвер 80 мм, не етикетки й не системний", () => {
  assert.equal(pickInstalledDriver(POS80, DRIVERS), "XP-80C");
  assert.equal(pickInstalledDriver(POS80, DRIVERS.filter((d) => d.name !== "XP-80C")), null, "лише драйвер етикеток — не підходить");
  assert.equal(pickInstalledDriver({ ...POS80, name: "Printer POS-58" }, DRIVERS), null, "інша ширина стрічки");
  assert.equal(pickInstalledDriver({ name: "POS-58", ids: ["USB\\VID_0416&PID_5011"] }, [...DRIVERS, { name: "XP-58", hw: "" }]), "XP-58");
});

test("встановлений драйвер: принтер етикеток — за кодом обладнання або моделлю, чековий драйвер йому не дістається", () => {
  const label = { name: "Xprinter XP-365B", ids: ["USBPRINT\\XprinterXP-365B6494", "USB\\VID_2D37&PID_DEF4"] };
  assert.equal(pickInstalledDriver(label, DRIVERS), "Xprinter XP-365B");
  assert.equal(pickInstalledDriver({ name: "XP-365B", ids: [] }, DRIVERS), "Xprinter XP-365B", "за моделлю в назві");
  assert.equal(pickInstalledDriver({ name: "TSC TE200", ids: [] }, [...DRIVERS, { name: "TSC TE200", hw: "" }]), "TSC TE200");
  assert.equal(pickInstalledDriver({ name: "Xprinter XP-420B", ids: ["USB\\VID_0483&PID_5743"] }, DRIVERS), null, "етикетки 420B — не 365B і не чековий 80");
  assert.equal(pickInstalledDriver(null, DRIVERS), null);
});

// формат паперу драйвера під документ (реальні формати XP-80C і XP-365B з цього ПК)
const XP80 = { custom: true, cur: { name: "ns0000:Option2", w: 72071, h: 297042 }, opts: [
  { name: "ns0000:Option7", w: 57056, h: 90089, label: "57 x 90 mm" },
  { name: "ns0000:Option2", w: 72071, h: 297042, label: "80(72.1) x 297 mm" },
  { name: "ns0000:Option3", w: 72071, h: 3275974, label: "80(72.1) x 3276 mm" },
  { name: "ns0000:Option4", w: 48047, h: 3275974, label: "58(48) x 3276 mm" },
  { name: "ns0000:Option5", w: 76075, h: 3275974, label: "80(76) x 3276 mm" },
  { name: "ns0000:Option6", w: 80079, h: 3275974, label: "82(80) x 3276 mm" },
  { name: "psk:CustomMediaSize", w: 0, h: 0, label: "" }] };
const XP365 = { custom: false, cur: { name: "seagull.driver.base:StockUSER", w: 76200, h: 101600 }, opts: [
  { name: "seagull.driver.base:StockUSER", w: 76200, h: 101600, label: "USER (76,2 mm x 101,6 mm)" },
  { name: "seagull.driver.base:Stock40x24", w: 40000, h: 24000, label: "40x24 (40,0 mm x 24,0 mm)" },
  { name: "seagull.driver.base:Stock58x40", w: 58000, h: 40000, label: "58x40 (58,0 mm x 40,0 mm)" }] };

test("formWidths: папір і ширина друку з назви формату", () => {
  assert.deepEqual(formWidths({ label: "80(72.1) x 3276 mm", w: 72071 }), { paper: 80, printable: 72.1 });
  assert.deepEqual(formWidths({ label: "57 x 90 mm", w: 57056 }), { paper: 57.1, printable: 57.1 });
});
test("pickForm: чек 80 / 58 мм — рулон тієї ж ширини паперу", () => {
  assert.equal(pickForm(XP80, { width: 80 }).name, "ns0000:Option3");
  assert.equal(pickForm(XP80, { width: 80 }).printable, 72.1);
  assert.equal(pickForm(XP80, { width: 58 }).name, "ns0000:Option4");
  // уже обрано рулон 80(76) — не перебиваємо вибір користувача
  assert.equal(pickForm({ ...XP80, cur: { name: "ns0000:Option5", w: 76075, h: 3275974 } }, { width: 80 }).keep, true);
  // своя ширина 70 мм — найближчий рулон, у який вміщується
  assert.equal(pickForm(XP80, { width: 70 }).name, "ns0000:Option3");
  // принтер без рулонів (A4) — не чіпаємо
  assert.equal(pickForm({ opts: [{ name: "psk:ISOA4", w: 210000, h: 297000 }] }, { width: 80 }), null);
});
test("pickForm: етикетка — точний формат, інакше USER / власний розмір", () => {
  assert.equal(pickForm(XP365, { width: 58, height: 40 }).name, "seagull.driver.base:Stock58x40");
  const u = pickForm(XP365, { width: 40, height: 30 });
  assert.equal(u.name, "seagull.driver.base:StockUSER");
  assert.deepEqual([u.w, u.h], [40000, 30000]);
  const c = pickForm(XP80, { width: 57, height: 40 });
  assert.equal(c.custom, true);
});

// орієнтація: стандартні назви (XP-80C) і локалізовані Seagull (XP-365B)
const SEAGULL_OR = ["psk:Книжная", "psk:Альбомная", "psk:Книжнаяреверсивная", "psk:Альбомнаяреверсивная"];
test("orientName: стандартна назва або за порядком варіантів", () => {
  assert.equal(orientName(["psk:Portrait", "psk:Landscape"], "Landscape"), "psk:Landscape");
  assert.equal(orientName(SEAGULL_OR, "Portrait"), "psk:Книжная");
  assert.equal(orientName(SEAGULL_OR, "Landscape"), "psk:Альбомная");
  assert.equal(orientName([], "Portrait"), null);
});
test("pickForm: книжна орієнтація; збережена альбомна — перезаписується", () => {
  const xp80 = { ...XP80, orients: ["psk:Portrait", "psk:Landscape"], cur: { name: "ns0000:Option3", w: 72071, h: 3275974, orient: "psk:Landscape" } };
  const r = pickForm(xp80, { width: 80 });
  assert.equal(r.orientName, "psk:Portrait");
  assert.equal(r.landscape, false);
  assert.equal(r.keep, false);
  assert.equal(pickForm({ ...xp80, cur: { ...xp80.cur, orient: "psk:Portrait" } }, { width: 80 }).keep, true);
  const lb = pickForm({ ...XP365, orients: SEAGULL_OR }, { width: 58, height: 40 });
  assert.equal(lb.orientName, "psk:Книжная");
});
test("pickForm: формат лише повернутий (H×W) — альбомна; точний і USER — книжна", () => {
  const onlyStock = { custom: false, orients: SEAGULL_OR, opts: [{ name: "x:Stock58x40", w: 58000, h: 40000, label: "58x40" }] };
  const r = pickForm(onlyStock, { width: 40, height: 58 });
  assert.equal(r.name, "x:Stock58x40");
  assert.equal(r.landscape, true);
  assert.equal(r.orientName, "psk:Альбомная");
  // є USER — точний розмір 40×58 книжною (фізично правильна етикетка), а не повернутий формат
  const u = pickForm({ ...XP365, orients: SEAGULL_OR }, { width: 40, height: 58 });
  assert.equal(u.name, "seagull.driver.base:StockUSER");
  assert.equal(u.landscape, false);
});
