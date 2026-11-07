// Принтер без драйвера: назва пристрою й вибір пакета з каталогу EBox (без Windows і без Electron).
// node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceName, matchCatalog } from "../src/printer-drivers.js";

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
