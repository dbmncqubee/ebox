// Формат паперу й орієнтація в драйвері: розбір PrintCapabilities і вибір формату для різних драйверів —
// справжні XP-80C і Seagull (XP-365B) з тестового ПК + змодельовані Generic / Epson / Star / Zebra / Microsoft.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { capsModel, formWidths, imageableWidth, orientName, parseXml, pickForm, ticketDelta } from "../src/printer-forms.js";

const PSF = "http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework";
const PSK = "http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords";
const fixture = (f) => fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");

// Змодельовані можливості драйвера. p — префікс psf (у різних драйверів різний), k — префікс ключових слів.
// media: [{ name, w, h, label }] (name без префікса — у просторі драйвера «drv»; «psk:…» — стандартний)
function caps({ media = [], custom = null, orient = ["psk:Portrait", "psk:Landscape"], imageable = 0, p = "psf", k = "psk" } = {}) {
  const V = (t, v) => `<${p}:Value xsi:type="xsd:${t}">${v}</${p}:Value>`;
  const nm = (n) => (n.startsWith("psk:") ? `${k}:${n.slice(4)}` : `drv:${n}`);
  const opt = (o) => `<${p}:Option name="${nm(o.name)}"><${p}:ScoredProperty name="${k}:MediaSizeWidth">${V("integer", o.w)}</${p}:ScoredProperty>`
    + `<${p}:ScoredProperty name="${k}:MediaSizeHeight">${V("integer", o.h)}</${p}:ScoredProperty>`
    + (o.label ? `<${p}:Property name="${k}:DisplayName">${V("string", o.label)}</${p}:Property>` : "") + `</${p}:Option>`;
  const par = (n, max) => `<${p}:ParameterDef name="${k}:${n}"><${p}:Property name="${p}:MaxValue">${V("integer", max)}</${p}:Property><${p}:Property name="${p}:MinValue">${V("integer", 10000)}</${p}:Property></${p}:ParameterDef>`;
  return `<?xml version="1.0" encoding="UTF-8"?><${p}:PrintCapabilities xmlns:${p}="${PSF}" xmlns:${k}="${PSK}" xmlns:drv="urn:vendor:driver" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" version="1">`
    + `<${p}:Feature name="${k}:PageMediaSize">${media.map(opt).join("")}${custom ? `<${p}:Option name="${k}:CustomMediaSize"/>` : ""}</${p}:Feature>`
    + (orient ? `<${p}:Feature name="${k}:PageOrientation">${orient.map((o) => `<${p}:Option name="${o.startsWith("psk:") ? `${k}:${o.slice(4)}` : o}"/>`).join("")}</${p}:Feature>` : "")
    + (custom ? par("PageMediaSizeMediaSizeWidth", custom.wMax) + par("PageMediaSizeMediaSizeHeight", custom.hMax) : "")
    + (imageable ? `<${p}:Property name="${k}:PageImageableSize"><${p}:Property name="${k}:ImageableArea"><${p}:Property name="${k}:ExtentWidth">${V("integer", imageable)}</${p}:Property></${p}:Property></${p}:Property>` : "")
    + `</${p}:PrintCapabilities>`;
}
const ticket = (name, w, h, orient = "psk:Portrait") => `<psf:PrintTicket xmlns:psf="${PSF}" xmlns:psk="${PSK}" xmlns:drv="urn:vendor:driver" xmlns:xsi="x" version="1">`
  + `<psf:Feature name="psk:PageMediaSize"><psf:Option name="${name.includes(":") ? name : "drv:" + name}"><psf:ScoredProperty name="psk:MediaSizeWidth"><psf:Value>${w}</psf:Value></psf:ScoredProperty><psf:ScoredProperty name="psk:MediaSizeHeight"><psf:Value>${h}</psf:Value></psf:ScoredProperty></psf:Option></psf:Feature>`
  + (orient ? `<psf:Feature name="psk:PageOrientation"><psf:Option name="${orient}"/></psf:Feature>` : "") + `</psf:PrintTicket>`;

test("parseXml: простори імен за URI, екранування, CDATA", () => {
  const x = parseXml(`<?xml version="1.0"?><a:r xmlns:a="u1"><!-- c --><b xmlns="u2" n="1 &amp; 2"><![CDATA[<x>]]></b><a:c/></a:r>`);
  assert.equal(x.uri, "u1");
  assert.equal(x.children[0].uri, "u2");
  assert.equal(x.children[0].attrs.n, "1 & 2");
  assert.equal(x.children[0].text, "<x>");
  assert.equal(x.children[1].local, "c");
});

test("справжній XP-80C: рулони за шириною паперу, власний розмір, область друку", () => {
  const m = capsModel(fixture("caps-xprinter-xp80c.xml"), ticket("ns0000:Option2", 72071, 297042));
  assert.deepEqual(m.custom, { wMin: 10009, wMax: 80078, hMin: 10009, hMax: 4099910 });
  assert.ok(m.imageable > 0);
  const r80 = pickForm(m, { width: 80 }), r58 = pickForm(m, { width: 58 });
  assert.deepEqual([r80.h >= 1e6, r80.printable, r80.landscape, r80.orient.local], [true, 72.1, false, "Portrait"]);
  assert.equal(r58.printable, 48);
  assert.equal(pickForm(m, { width: 76 }).printable, 76);   // «80(76)» — інша ширина друку того ж паперу: найближча
});

test("справжній Seagull XP-365B: етикетки — точний формат або USER, орієнтація локалізована", () => {
  const m = capsModel(fixture("caps-seagull-xp365b.xml"), "");
  assert.equal(m.custom, null);
  assert.equal(pickForm(m, { width: 58, height: 40 }).local, "Stock58x40");
  const u = pickForm(m, { width: 40, height: 30 });
  assert.equal(u.local, "StockUSER");
  assert.equal(u.orient.local, "Книжная");
  assert.equal(pickForm(m, { width: 80 }), null);   // чек на принтері етикеток без рулонів — квиток не чіпаємо
});

test("Epson / Star: рулони в міліметрах і дюймах, префікси psf / psk інші", () => {
  const epson = capsModel(caps({ p: "f", k: "kw", media: [
    { name: "RollPaper80", w: 72000, h: 3276000, label: "Roll Paper 80 x 3276 mm" },
    { name: "RollPaper58", w: 50800, h: 3276000, label: "Roll Paper 58 x 3276 mm" },
    { name: "A4", w: 210000, h: 297000, label: "A4" }] }), ticket("A4", 210000, 297000));
  assert.equal(pickForm(epson, { width: 80 }).local, "RollPaper80");
  assert.equal(pickForm(epson, { width: 80 }).printable, 72);
  assert.equal(pickForm(epson, { width: 58 }).local, "RollPaper58");
  const star = capsModel(caps({ media: [{ name: "R3", w: 72000, h: 2000000, label: "Receipt 3.15in" }, { name: "R2", w: 48000, h: 2000000, label: "Receipt 2.28in" }] }), "");
  assert.equal(formWidths({ w: 72000, label: "Receipt 3.15in" }).paper, 80);
  assert.equal(pickForm(star, { width: 80 }).local, "R3");
  assert.equal(pickForm(star, { width: 58 }).local, "R2");
  // своя ширина 70 мм — найвужчий рулон, папір якого не вужчий за чек
  assert.equal(pickForm(star, { width: 70 }).local, "R3");
});

test("рулон без підказки в назві: ширина формату = ширина друку; немає ширшого — найширший", () => {
  const m = capsModel(caps({ media: [{ name: "Roll", w: 72000, h: 1500000, label: "Roll" }] }), "");
  const r = pickForm(m, { width: 80 });
  assert.deepEqual([r.local, r.printable], ["Roll", 72]);
});

test("лише власний розмір (Microsoft / Generic POS): чек і етикетка — CustomMediaSize у межах драйвера", () => {
  const m = capsModel(caps({ media: [{ name: "psk:NorthAmericaLetter", w: 215900, h: 279400 }], custom: { wMax: 104000, hMax: 3000000 } }), "");
  const r = pickForm(m, { width: 80 });
  assert.deepEqual([r.custom, r.w, r.h, r.printable], [true, 80000, 1000000, 80]);
  const l = pickForm(m, { width: 57, height: 32 });
  assert.deepEqual([l.custom, l.w, l.h], [true, 57000, 32000]);
  assert.equal(pickForm(m, { width: 150, height: 100 }), null);   // ширше, ніж дозволяє драйвер, і формату немає
  const d = ticketDelta(l);
  assert.match(d, /CustomMediaSize/);
  assert.match(d, /PageMediaSizeMediaSizeWidth"><psf:Value xsi:type="xsd:integer">57000</);
});

test("Generic / Text Only: лише аркуші, без власного розміру й орієнтації — квиток не чіпаємо", () => {
  const m = capsModel(caps({ media: [{ name: "psk:ISOA4", w: 210000, h: 297000 }, { name: "psk:NorthAmericaLetter", w: 215900, h: 279400 }], orient: null }), "");
  assert.equal(pickForm(m, { width: 80 }), null);
  assert.equal(pickForm(m, { width: 58, height: 40 }), null);
  assert.equal(orientName(m.orients, "Portrait"), null);
});

test("Zebra / TSC / Godex: лише готові формати, частина записана повернутою (H×W)", () => {
  const m = capsModel(caps({ media: [{ name: "S100x150", w: 100000, h: 150000 }, { name: "S40x58", w: 40000, h: 58000 }] }), ticket("S100x150", 100000, 150000, "psk:Landscape"));
  const r = pickForm(m, { width: 58, height: 40 });   // етикетка 58×40, у драйвері є лише 40×58
  assert.deepEqual([r.local, r.landscape, r.orient.local, r.keep], ["S40x58", true, "Landscape", false]);
  const p = pickForm(m, { width: 100, height: 150 });   // точний, але збережена альбомна — перезаписати на книжну
  assert.deepEqual([p.local, p.landscape, p.orient.local, p.keep], ["S100x150", false, "Portrait", false]);
});

test("без функції орієнтації: формат ставимо, орієнтацію — ні (Chromium передає її в завданні)", () => {
  const m = capsModel(caps({ media: [{ name: "L58x40", w: 58000, h: 40000 }], orient: null }), "");
  const r = pickForm(m, { width: 58, height: 40 });
  assert.equal(r.orient, null);
  assert.doesNotMatch(ticketDelta(r), /PageOrientation/);
});

test("keep: той самий формат і орієнтація — квиток не переписуємо", () => {
  const m = capsModel(fixture("caps-xprinter-xp80c.xml"), ticket("ns0000:Option3", 72071, 3275974));
  // у квитку префікс ns0000 → той самий простір, що у можливостях драйвера
  const t = fixture("caps-xprinter-xp80c.xml").match(/xmlns:ns0000="([^"]+)"/)[1];
  const m2 = capsModel(fixture("caps-xprinter-xp80c.xml"), ticket("ns0000:Option3", 72071, 3275974).replace('xmlns:drv="urn:vendor:driver"', `xmlns:drv="urn:vendor:driver" xmlns:ns0000="${t}"`));
  assert.equal(pickForm(m2, { width: 80 }).keep, true);
  assert.equal(pickForm(m, { width: 80 }).keep, false);   // невідомий префікс — не той самий формат
});

test("orientName: стандартні назви, локалізовані — за порядком, менше двох — немає", () => {
  assert.equal(orientName(["psk:Portrait", "psk:Landscape"], "Landscape").local, "Landscape");
  assert.equal(orientName(["psk:Книжная", "psk:Альбомная"], "Landscape").local, "Альбомная");
  assert.equal(orientName(["psk:Portrait"], "Landscape"), null);
  assert.equal(orientName([], "Portrait"), null);
});

test("imageableWidth і ticketDelta: простори імен драйвера зберігаються", () => {
  assert.equal(imageableWidth(caps({ imageable: 48000 })), 48000);
  assert.equal(imageableWidth(caps({})), 0);
  const m = capsModel(caps({ media: [{ name: "S1", w: 50000, h: 30000 }] }), "");
  const d = ticketDelta(pickForm(m, { width: 50, height: 30 }));
  assert.match(d, /xmlns:n2="urn:vendor:driver"/);
  assert.match(d, /<psf:Option name="n2:S1">/);
  assert.match(d, /<psf:Option name="psk:Portrait"\/>/);
  assert.ok(parseXml(d));
});

test("зламаний / порожній XML — без винятків, формат не обираємо", () => {
  for (const x of ["", "<oops", "<a><b></a>", null]) assert.equal(pickForm(capsModel(x, x), { width: 80 }), null);
});
