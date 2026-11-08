// Драйвер із сайту виробника (src/vendor-drivers.js): розбір сторінок Xprinter / Rongta, пакет усередині інсталятора,
// вибір моделі з .inf — без мережі й без Windows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cabFrom, zipFrom, infModels, pickInfModel, xprinterModel, xprinterFiles, rongtaFiles } from "../src/vendor-drivers.js";

test("модель Xprinter: з назви або з коду USBPRINT", () => {
  assert.equal(xprinterModel({ name: "Xprinter XP-365B", ids: [] }), "xp365b");
  assert.equal(xprinterModel({ name: "", ids: ["USBPRINT\\XprinterXP-58IIH1A2B"] }), "xp58iih");
  assert.equal(xprinterModel({ name: "Printer POS-80", ids: ["USBPRINT\\PrinterPOS-80A1B2"] }), "");
});

test("сторінка моделі Xprinter: файли з назвою й посиланням (data-title / value)", () => {
  const html = `<ul><li class="p_item" data-title="Windows.zip" data-extname="zip"><input type="checkbox" value="https://cdn.example/file/windows(1).zip"> Windows</li>
    <li class="p_item" data-title="Windows SDK_2.1.5.ZIP"><input value="https://cdn.example/file/sdk.zip"></li></ul>`;
  assert.deepEqual(xprinterFiles(html), [
    { title: "Windows.zip", url: "https://cdn.example/file/windows(1).zip" },
    { title: "Windows SDK_2.1.5.ZIP", url: "https://cdn.example/file/sdk.zip" },
  ]);
});

test("сторінка Rongta: посилання з прихованого блоку й список «Applicable Model» перед ним", () => {
  const html = `<h3>Thermal Receipt Printer Driver (Windows)</h3><p>System: Windows Applicable Model: RP80/RP80W/RP326</p>
    <div style="display:none" class="dowload_text_data">https://file.globalso.com/file_manage/4365/x/thermal-printer-driver-windows.zip</div>
    <h3>80mm Driver (Mac)</h3><p>Applicable model: RP335</p><a class="btn" href="https://file.globalso.com/file_manage/4365/y/mac.zip">download</a>`;
  const files = rongtaFiles(html);
  assert.equal(files.length, 2);
  assert.match(files[0].text, /Windows Applicable Model: RP80\/RP80W\/RP326$/);
  assert.equal(files[0].url, "https://file.globalso.com/file_manage/4365/x/thermal-printer-driver-windows.zip");
  assert.doesNotMatch(files[1].text, /RP326/, "текст попереднього драйвера не змішується");
});

test("CAB і ZIP усередині інсталятора: CAB — за MSCF і cbCabinet, ZIP — від запису кінця архіву, не з «PK» у заглушці", () => {
  const cab = Buffer.alloc(100);
  cab.write("MSCF", 0, "latin1"); cab.writeUInt32LE(100, 8); cab[24] = 3; cab[25] = 1;
  const got = cabFrom(Buffer.concat([Buffer.from("MZ stub MSCF\0\0\0\0 fake", "latin1"), cab, Buffer.from("tail")]));
  assert.equal(got?.length, 100);
  assert.equal(cabFrom(Buffer.from("no cabinet")), null);

  // ZIP: локальний заголовок (30 байт + ім'я «a»), центральний каталог (46 + «a»), EOCD (22)
  const local = Buffer.alloc(31); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(1, 26); local.write("a", 30);
  const central = Buffer.alloc(47); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(1, 28); central.write("a", 46);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt32LE(central.length, 12); eocd.writeUInt32LE(local.length, 16);
  const zip = Buffer.concat([local, central, eocd]);
  const exe = Buffer.concat([Buffer.from("MZ stub with PK\x03\x04 inside", "latin1"), zip]);
  assert.deepEqual(zipFrom(exe), zip);
  assert.equal(zipFrom(zip), null, "звичайний .zip — не інсталятор");
});

const INF = `[Version]
Class=Printer
[Manufacturer]
"Xprinter"=Xprinter,NTamd64
[Xprinter.NTamd64]
"Xprinter XP-D365B"=TSC,USBPRINT\\XprinterXP-D365BA9C6,LPTENUM\\XprinterXP-D365BA9C6
"Xprinter XP-80"=POS,USBPRINT\\XprinterXP-80FE82
"Xprinter XP-80(300DPI)"=POS,USBPRINT\\XprinterXP-80(300DPI9031
"Xprinter XP-58"=POS,USBPRINT\\XprinterXP-58A887
[Strings]
`;

test("модель з .inf: за кодом обладнання, інакше за моделлю в назві (XP-365B → XP-D365B), безіменний POS-80 — за шириною", () => {
  const models = infModels(INF);
  assert.deepEqual(models.map((m) => m.name), ["Xprinter XP-D365B", "Xprinter XP-80", "Xprinter XP-80(300DPI)", "Xprinter XP-58"]);
  assert.deepEqual(pickInfModel({ name: "Xprinter XP-D365B", ids: ["USBPRINT\\XprinterXP-D365BA9C6"] }, models), { model: "Xprinter XP-D365B", exact: true });
  assert.deepEqual(pickInfModel({ name: "Xprinter XP-365B", ids: ["USBPRINT\\XprinterXP-365B6494"] }, models), { model: "Xprinter XP-D365B", exact: false });
  assert.deepEqual(pickInfModel({ name: "Printer POS-80", ids: ["USBPRINT\\PrinterPOS-80A1B2"] }, models), { model: "Xprinter XP-80", exact: false });
  assert.equal(pickInfModel({ name: "Brother HL-1110", ids: ["USBPRINT\\BrotherHL-1110A1B2"] }, models), null);
});
