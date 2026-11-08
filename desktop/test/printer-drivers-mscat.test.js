// Пошук драйвера в каталозі Microsoft Update: розбір сторінки, що шукати, порядок перевірки пакетів, коди з .inf.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMsCatalog, msQueries, rankMsCatalog, infHardwareIds } from "../src/printer-drivers.js";

const row = (id, title, products, kind, date, size) => `<tr id="${id}_R0"><td></td><td><a id="${id}_link">${title}</a></td><td>${products}</td>` +
  `<td>${kind}</td><td>${date}</td><td>n/a</td><td><span>${size}</span></td><td></td></tr>`;

test("сторінка каталогу: id, назва, продукти, розмір у байтах", () => {
  const html = row("4bcbf85c-1df9-47e3-a868-f002708019e0", "Xprinter - Printer - 2024.11.25.1", "Windows 11 Client, version 22H2 and later &amp; Servicing",
    "Drivers (Printers)", "11/24/2024", "6.1 MB 6344654");
  const [r] = parseMsCatalog(html);
  assert.equal(r.id, "4bcbf85c-1df9-47e3-a868-f002708019e0");
  assert.equal(r.title, "Xprinter - Printer - 2024.11.25.1");
  assert.match(r.products, /& Servicing/);
  assert.equal(r.bytes, 6344654);
  assert.deepEqual(parseMsCatalog("<html>нічого</html>"), []);
});

test("що шукати: назва, виробник; загальні назви (Printer POS-80) — лише якщо є виробник у коді", () => {
  assert.deepEqual(msQueries({ name: "Brother HL-1110 series" }), ["Brother HL-1110 series", "Brother printer", "Brother"]);
  assert.deepEqual(msQueries({ name: "Printer POS-80", ids: ["USBPRINT\\PrinterPOS-802BC2"] }), ["Printer POS-80"]);
  assert.deepEqual(msQueries({ name: "Принтер", ids: ["USBPRINT\\ZebraZD220ABCD"] }), ["Zebra printer", "Zebra"]);
  assert.deepEqual(msQueries({ name: "", ids: [] }), []);
});

test("порядок: модель у назві пакета → Windows 10/11 → свіжіші; Microsoft і не принтери — геть", () => {
  const rows = [
    { id: "a", title: "Brother Printer Driver Update (1.0.0.0)", products: "Windows 10 and later", kind: "Drivers (Printers)", date: "8/4/2026", bytes: 1e6 },
    { id: "b", title: "Brother - Printers - Brother HL-1110 series", products: "Windows 7, Windows 8.1", kind: "Drivers (Printers)", date: "8/27/2015", bytes: 1e6 },
    { id: "c", title: "Microsoft - Printer - 6.1", products: "Windows 10", kind: "Drivers (Printers)", date: "1/1/2020", bytes: 1e6 },
    { id: "d", title: "Brother - Other hardware - USB", products: "Windows 10", kind: "Drivers (Other Hardware)", date: "1/1/2025", bytes: 1e6 },
    { id: "e", title: "Brother Printer Driver Update (0.9)", products: "Windows 7", kind: "Drivers (Printers)", date: "1/1/2014", bytes: 1e6 },
  ];
  assert.deepEqual(rankMsCatalog(rows, { name: "Brother HL-1110 series" }).map((r) => r.id), ["b", "a", "e"]);
});

test("коди з .inf: розділи моделей з [Manufacturer], з прикрасами платформи", () => {
  const inf = ["[Version]", "Class=Printer", "[Manufacturer]", "%XP%=XPrinter, NTx86, NTamd64", "",
    "[XPrinter.NTamd64]", '"Xprinter XP-D4"\t=\tPRNTDRV,USBPRINT\\XprinterXP-D4FDA3 ; коментар', '"Xprinter XP-B1" = PRNTDRV, USBPRINT\\XprinterXP-B15E60, USB\\VID_2D37&PID_1',
    "[PRNTDRV]", "CopyFiles=a"].join("\r\n");
  assert.deepEqual(infHardwareIds(inf).sort(), ["USBPRINT\\XPRINTERXP-B15E60", "USBPRINT\\XPRINTERXP-D4FDA3", "USB\\VID_2D37&PID_1"]);
});

test("сторінка виробника: за назвою чи кодом; безіменний чековий — Xprinter; невідомий — пошук", async () => {
  const { vendorPage } = await import("../src/printer-drivers.js");
  assert.equal(vendorPage({ name: "Xprinter XP-365B", ids: [] }).vendor, "Xprinter");
  assert.equal(vendorPage({ name: "Printer POS-80", ids: [String.raw`USB\VID_0483&PID_5743`] }).vendor, "Xprinter");
  assert.equal(vendorPage({ name: "", ids: [String.raw`USBPRINT\HPLaserJet_P1005B6D7`] }).vendor, "HP");
  assert.equal(vendorPage({ name: "Brother HL-1110 series", ids: [] }).url, "https://support.brother.com/g/b/productsearch.aspx");
  assert.equal(vendorPage({ name: "Samsung M2020 Series", ids: [] }).vendor, "HP");
  assert.equal(vendorPage({ name: "TSC TE200", ids: [] }).vendor, "TSC");
  assert.equal(vendorPage({ name: "Shiny Office 3000", ids: [] }).vendor, "");
  assert.match(vendorPage({ name: "Shiny Office 3000", ids: [] }).url, /google\.com\/search\?q=Shiny%20Office%203000/);
});
