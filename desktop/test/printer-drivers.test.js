// Принтер без драйвера: назва пристрою й вибір пакета з каталогу EBox (без Windows і без Electron).
// node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceName, pickInstalledDriver } from "../src/printer-drivers.js";

test("назва: як дає Windows, інакше — модель із коду USBPRINT", () => {
  assert.equal(deviceName({ name: "XP-58", ids: [] }), "XP-58");
  assert.equal(deviceName({ name: null, ids: ["USBPRINT\\XprinterXP-58C1A2B", "USBPRINT\\XprinterXP-58C"] }), "XprinterXP-58C");
  assert.equal(deviceName({ name: "Unknown device", ids: ["USB\\VID_0483&PID_5743"] }), "Принтер");
});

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

test("помилка PowerShell: без «#< CLIXML» і XML — звичайний рядок або текст із <S S=\"Error\">", async () => {
  const { psError } = await import("../src/printer-drivers.js");
  assert.equal(psError('#< CLIXML\r\nНемає файлу програми\r\n<Objs Version="1.1.0.1"><Obj S="progress"></Obj></Objs>'), "Немає файлу програми");
  assert.equal(psError('#< CLIXML\r\n<Objs><S S="Error">Access is denied_x000D__x000A_</S><S S="Error">x</S></Objs>'), "Access is denied");
  assert.equal(psError(""), "");
});
