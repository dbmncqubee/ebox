// Принтер без драйвера: назва пристрою й вибір пакета з каталогу EBox (без Windows і без Electron).
// node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { cabFrom, deviceName, matchCatalog, pickInstalledDriver } from "../src/printer-drivers.js";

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

test("каталог: пакет драйвера без коду (знятий з іншого ПК) — за моделлю / шириною, лише своєї платформи", () => {
  const items = [
    { name: "Xprinter XP-80C (чековий 80 мм)", driver: "XP-80C", kind: "spool", env: "Windows x64", ids: [], file: "xp80.zip" },
    { name: "Xprinter XP-365B", ids: ["USBPRINT\\XprinterXP-365B"], file: "label.zip" },
  ];
  assert.equal(matchCatalog(items, POS80.ids, POS80, "Windows x64")?.file, "xp80.zip", "POS-80 без драйвера → чековий 80 мм");
  assert.equal(matchCatalog(items, POS80.ids, POS80, "Windows ARM64"), null, "x64-драйвер ARM-ноутбуку не підходить");
  assert.equal(matchCatalog(items, POS80.ids, { ...POS80, name: "Printer POS-58" }, "Windows x64"), null, "58 мм — не 80");
  assert.equal(matchCatalog(items, POS80.ids, null, "Windows x64"), null, "без пристрою — лише за кодом");
  assert.equal(matchCatalog(items, ["USBPRINT\\XprinterXP-365B6494"], { name: "Xprinter XP-365B" }, "Windows x64")?.file, "label.zip", "код з хвостом 6494 — за моделлю в назві");
});

test("помилка PowerShell: без «#< CLIXML» і XML — звичайний рядок або текст із <S S=\"Error\">", async () => {
  const { psError } = await import("../src/printer-drivers.js");
  assert.equal(psError('#< CLIXML\r\nНемає файлу програми\r\n<Objs Version="1.1.0.1"><Obj S="progress"></Obj></Objs>'), "Немає файлу програми");
  assert.equal(psError('#< CLIXML\r\n<Objs><S S="Error">Access is denied_x000D__x000A_</S><S S="Error">x</S></Objs>'), "Access is denied");
  assert.equal(psError(""), "");
});

test("cabFrom: CAB усередині інсталятора — за заголовком MSCF і розміром cbCabinet", () => {
  const cab = Buffer.alloc(100);
  cab.write("MSCF", 0, "latin1"); cab.writeUInt32LE(100, 8); cab[24] = 3; cab[25] = 1;
  const exe = Buffer.concat([Buffer.from("MZ junch MSCF\0\0\0\0 fake", "latin1"), cab, Buffer.from("tail data")]);
  const got = cabFrom(exe);
  assert.ok(got); assert.equal(got.length, 100); assert.equal(got.toString("latin1", 0, 4), "MSCF");
  assert.equal(cabFrom(Buffer.from("no cabinet here")), null);
});

test("matchCatalog: запис з сайту виробника (kind: vendor) — за кодом пристрою, окрема модель для XP-365B", () => {
  const items = [
    { name: "Xprinter XP-365B", kind: "vendor", url: "https://x", driver: "Xprinter XP-D365B", ids: ["USBPRINT\XPRINTERXP-365B6494"], sha256: "a" },
    { name: "Xprinter Label", kind: "vendor", url: "https://x", ids: ["USBPRINT\XPRINTERXP-D365BA9C6"], sha256: "a" },
  ];
  assert.equal(matchCatalog(items, ["USBPRINT\XprinterXP-365B6494"])?.driver, "Xprinter XP-D365B");
  assert.equal(matchCatalog(items, ["USBPRINT\XprinterXP-D365BA9C6"])?.name, "Xprinter Label");
});
