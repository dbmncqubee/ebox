// Довідник УКТЗЕД для підказок у картці товару: tools/uktzed/source.txt → shared/uktzed.json
//   node tools/uktzed/build.mjs
// source.txt — рядки «- - код | опис» (кількість «- » — рівень вкладеності; [код] — проміжна група без власного коду).
// У джерелі латинська «i» замість української «і» — виправляємо. Щоб додати групу (наприклад 2206, 2404),
// допишіть її рядки в source.txt і запустіть скрипт.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = path.join(ROOT, "tools/uktzed/source.txt");
const OUT = path.join(ROOT, "shared/uktzed.json");

const CYR = /[Ѐ-ӿ']/;
// латинська i/I поруч із кирилицею або окремим словом («альто адідже i фріулі») → і/І
function fixI(s) {
  return s.replace(/[iI]/g, (ch, at) => {
    const a = s[at - 1] || " ", b = s[at + 1] || " ";
    const alone = /[\s(]/.test(a) && /[\s,)]/.test(b);
    return CYR.test(a) || CYR.test(b) || alone ? (ch === "i" ? "і" : "І") : ch;
  });
}
// коротка назва товарної позиції — коли в шляху коду немає змістовнішої («інші», «у посудинах…»)
const SHORT = { 2203: "Пиво із солоду", 2204: "Вина виноградні", 2205: "Вермут", 2206: "Інші зброджені напої (сидр, перрі, медовуха)",
  2207: "Спирт етиловий", 2208: "Спиртні напої", 2401: "Тютюнова сировина", 2402: "Сигари й сигарети", 2403: "Тютюн", 2404: "Нікотиновмісні продукти (ТВЕН, рідини для е-сигарет)",
  2103: "Продукти зі спиртом (соуси, приправи)", 2106: "Харчові продукти зі спиртом", 2707: "Бензол, толуол, ксилол", 2710: "Бензин, дизельне паливо, гас, мазут",
  2711: "Скраплений газ (пропан, бутан)", 2716: "Електрична енергія", 2901: "Бутан, ізобутан", 2905: "Метанол", 2909: "Присадки (ефіри)", 3811: "Антидетонатори й присадки",
  3814: "Розчинники на основі метанолу", 3824: "Альтернативне паливо; рідини для е-сигарет (старий код)", 3826: "Біодизель",
  8702: "Автобуси (10 і більше місць)", 8703: "Легкові автомобілі", 8704: "Вантажні автомобілі", 8707: "Кузови автомобілів", 8711: "Мотоцикли й мопеди", 8716: "Причепи для кемпінгу" };
// групи підакцизних товарів (ПКУ, ст. 215) — верхній рівень класифікатора у вікні вибору коду
const CATS = [["alcohol", "Алкогольні напої, пиво, спирт"], ["tobacco", "Тютюн, нікотин, рідини для е-сигарет"], ["fuel", "Пальне"],
  ["auto", "Транспортні засоби"], ["power", "Електрична енергія"]];
const catOf = (code) => (/^38249996/.test(code) || /^24/.test(code) ? "tobacco" : /^(22|2103|2106)/.test(code) ? "alcohol"
  : /^2716/.test(code) ? "power" : /^87/.test(code) ? "auto" : "fuel");
const clean = (s) => fixI(s.trim()).replace(/:$/, "").replace(/\s+/g, " ");

const headings = {}, items = [];
const stack = [];                       // [{depth, text}] — предки поточного рядка
const lines = [];
for (const raw of fs.readFileSync(SRC, "utf8").split("\n")) {
  if (!raw.trim() || raw.startsWith("#")) continue;
  const m = /^((?:- )*)(\[?)([\d ]+)\]?\s*\|\s*(.+)$/.exec(raw);
  if (!m) throw new Error("незрозумілий рядок: " + raw);
  lines.push({ depth: m[1].length / 2, group: !!m[2], code: m[3].replace(/\s/g, ""), text: clean(m[4]) });
}
lines.forEach((ln, i) => {
  const { depth, code, text } = ln;
  if (depth === 0) { headings[code] = text; stack.length = 0; stack.push({ depth, text }); return; }
  while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
  // код для вибору: 10 цифр — завжди; підгрупа без детальніших кодів (6 чи 8 цифр, напр. 2401 10) — теж
  const leaf = !(lines[i + 1] && lines[i + 1].depth > depth);
  if (code.length === 10 || (leaf && [6, 8].includes(code.length))) {
    // шлях: від підпозиції (без довгої назви товарної позиції) до батька рядка
    const parents = stack.slice(1).map((x) => x.text);
    items.push({ c: code, n: text, p: parents, h: code.slice(0, 4), g: catOf(code.padEnd(10, "0")) });
  }
  stack.push({ depth, text });
});
// у кожної товарної позиції — хоч один код для вибору
for (const h of Object.keys(headings)) if (!items.some((it) => it.h === h)) throw new Error(`позиція ${h} без кодів`);
const seen = new Set();
for (const it of items) { if (seen.has(it.c)) throw new Error("код двічі: " + it.c); seen.add(it.c); }
const short = Object.fromEntries(Object.keys(headings).map((h) => [h, SHORT[h] || headings[h].split(/[;:,]/)[0]]));
// товарні позиції за групами (для дерева й для коду, якого немає в детальному списку, але позиція підакцизна)
const groups = CATS.map(([id, name]) => ({ id, name, h: Object.keys(headings).filter((h) => catOf(h + "000000") === id || (h === "3824" && id === "fuel")) }));
fs.writeFileSync(OUT, JSON.stringify({ source: "Підакцизні товари (ПКУ, ст. 215) з кодами УКТЗЕД — за qdpro.com.ua і services.dtkt.ua", headings, short, groups, items }) + "\n");
console.log(`УКТЗЕД: ${items.length} кодів, ${Object.keys(headings).length} товарних позицій → ${path.relative(ROOT, OUT)}`);
