// Перенесення даних з іншої програми (1С, BAS, Checkbox, Poster…): у кожної програми свої таблиці, стандарту немає.
// Тож читаємо БУДЬ-ЯКУ таблицю й самі шукаємо, де в ній заголовки і що означає кожна колонка:
//   1) readTable  — файл xlsx / csv (UTF-8 чи Windows-1251, роздільник ; , таб) / html-таблиця (1С «Зберегти як HTML») → рядки клітинок;
//   2) detect     — рядок заголовків (у звітах 1С над таблицею бувають назва звіту, період, відбір) і колонки за назвами
//                   українською й російською так, як їх пише 1С («Номенклатура», «Штрихкод», «Ед. изм.», «Цена», «Остаток»…);
//   3) extract    — дані: пропускає групи номенклатури, рядки «Итого / Разом», нумерацію колонок; числа «1 234,50 грн»;
//                   одиниці «шт.», «упак», «кг»; товар у кількох рядках (залишки по складах) — один товар, залишки по складах.
// Користувач бачить, що знайшлося, і може поправити зіставлення колонок вручну — тоді detect не потрібен.
import ExcelJS from "exceljs";
import * as XLS from "@e965/xlsx";
import iconv from "iconv-lite";
import { t, unitLabel } from "./i18n.js";
import { normalizePhone } from "../../../shared/phones.js";
import { normUktzed, validUktzed } from "./excise.js";
import { UNITS, WHOLE_UNITS, DEFAULT_UNIT } from "../../../shared/data.js";
import { WEIGHT_UNITS } from "../../../shared/scale.js";
import { plain } from "./xlsx.js";

const MAX_ROWS = 50000, MAX_COLS = 80, HEAD_SCAN = 60;

// ---------------- Поля EBox і як їх називають інші програми ----------------
// BAS / 1С, Checkbox, Вчасно.Каса, Торгсофт, Poster, Cashalot, е-Каса, Prom / Хорошоп та інші — у кожної свої назви колонок.
// [поле, обов'язкове, синоніми]. Заголовок перед порівнянням: малими літерами, «_» → пробіл («Назва_позиції» = «назва позиції»).
// Короткі синоніми (до 3 літер) збігаються лише повністю, довші — і як початок чи частина заголовка.
// not — слова, з якими колонка точно не це поле («Сумма» — не ціна й не кількість);
// weak — запасні назви: беруться, лише якщо кращої колонки немає («Наявність» у Prom — це «+/−», а не кількість).
const KINDS = {
  products: [
    { f: "name", req: true, syn: ["номенклатура", "найменування", "наименование", "назва", "назва товару", "наименование товара", "найменування товару",
      "товар", "товари", "товары", "номенклатура.наименование", "повне найменування", "полное наименование", "найменування номенклатури",
      "назва позиції", "назва позиції укр", "назва товару укр", "найменування позиції", "назва номенклатури", "товар/послуга", "товар / послуга",
      "назва товару/послуги", "назва для чека", "назва в чеку", "найменування для чека",
      "name", "product", "product name", "item name", "item", "title", "goodname", "good name"],
      not: ["груп", "категор", "поставщ", "постачальн", "склад", "контрагент", "единиц", "одиниц", "характеристик", "цех", "податк", "налог",
        "виробник", "производ", "бренд", "країн", "стран"] },
    { f: "barcode", syn: ["штрихкод", "штрих-код", "штрих код", "штрихкоди", "штрихкоды", "штрих-коди", "штрихкод товару", "ean", "ean-13", "ean13",
      "gtin", "upc", "barcode", "bar code", "шк", "код товару (штрихкод)"], not: ["карт"] },
    { f: "code", syn: ["код", "код 1с", "код номенклатуры", "код номенклатури", "код товару", "код товара", "код позиції", "код в касі",
      "id", "id товару", "id товара", "ідентифікатор товару", "ідентифікатор", "унікальний ідентифікатор", "goodid", "good id", "product id",
      "code", "внутрішній код", "внутренний код"], not: ["уктзед", "укт зед", "уктвэд", "укт вэд", "дкпп", "податк", "налог", "груп", "категор", "штрих", "ваг", "plu"] },
    { f: "article", syn: ["артикул", "арт", "арт.", "article", "articul", "sku", "артикул товару", "артикул товара", "артикул виробника"] },
    { f: "unit", syn: ["ед. изм.", "ед.изм.", "ед. изм", "ед.изм", "ед изм", "единица", "единица измерения", "базовая единица", "базовая единица измерения",
      "од. вим.", "од.вим.", "од. вим", "од.вим", "од вим", "одиниця", "одиниця виміру", "одиниці виміру", "базова одиниця", "базова одиниця виміру",
      "ед", "од", "unit", "units", "unit of measure", "uom", "упаковка"] },
    { f: "weighed", syn: ["ваговий", "ваговий товар", "ваговий продукт", "весовой", "весовой товар", "на вагу", "weighted", "is weight", "by weight"] },
    { f: "purchase_price", syn: ["закупочная цена", "цена закупки", "цена закупочная", "цена поступления", "закупівельна ціна", "ціна закупівлі",
      "ціна закупки", "ціна надходження", "ціна придбання", "цена приобретения", "себестоимость", "собівартість", "собівартість без пдв",
      "вхідна ціна", "входная цена", "закупка", "закупівля", "оптова ціна", "оптовая цена",
      "цена (закупочная)", "ціна (закупівельна)", "purchase price", "cost", "cost price", "purchaseprice"], not: ["сум", "валют"] },
    { f: "sale_price", syn: ["цена", "ціна", "цена продажи", "ціна продажу", "розничная цена", "роздрібна ціна", "цена розничная", "ціна роздрібна",
      "цена (розничная)", "ціна (роздрібна)", "продажная цена", "продажна ціна", "цена продажу", "ціна товару", "цена товара", "ціна з пдв",
      "розница", "роздріб", "price", "retail price", "retailprice", "sale price", "цена, грн", "ціна, грн"],
      not: ["сум", "закуп", "поступ", "надход", "придбан", "приобрет", "себест", "собів", "опт", "вхідн", "входн", "валют", "стар", "до знижки"] },
    // валюта цін: одна колонка — для обох цін; окрема «валюта закупки» — лише для закупівельної
    { f: "currency", syn: ["валюта", "валюта цены", "валюта ціни", "валюта продажи", "валюта продажу", "currency"],
      not: ["закуп", "поступ", "надход", "вход", "вхід"] },
    { f: "purchase_currency", syn: ["валюта закупки", "валюта закупівлі", "валюта поступления", "валюта надходження", "purchase currency"] },
    { f: "quantity", syn: ["количество", "кількість", "остаток", "залишок", "конечный остаток", "кінцевий залишок", "остаток на складе",
      "залишок на складі", "кол-во", "к-сть", "к-ть", "свободный остаток", "вільний залишок", "фактичний залишок", "qty", "quantity", "stock"],
      weak: ["в наличии", "наявність", "в наявності"],
      not: ["сум", "мин", "мін", "начальн", "початков", "приход", "расход", "надход", "видат", "резерв", "замовлен"] },
    { f: "min_stock", syn: ["минимальный остаток", "мінімальний залишок", "мин. остаток", "мін. залишок", "минимальный запас", "мінімальний запас",
      "страховой запас", "страховий запас", "min stock"] },
    { f: "warehouse", syn: ["склад", "склади", "склады", "місце зберігання", "место хранения", "warehouse"], not: ["остат", "залиш"] },
    // категорія / група: «Кава / Мелена» (через «/» чи «>») — створюється разом із підкатегоріями
    { f: "category", syn: ["категорія", "категория", "категорія товару", "категория товара", "група", "группа", "група товарів", "группа товаров",
      "група номенклатури", "группа номенклатуры", "назва групи", "название группы", "розділ", "раздел", "папка", "category", "group", "group name",
      "product category", "назва_групи"], not: ["код", "ідентифікатор", "идентификатор", "id"] },
    { f: "supplier", syn: ["поставщик", "постачальник", "основной поставщик", "основний постачальник", "supplier", "vendor"] },
    { f: "uktzed", syn: ["уктзед", "код уктзед", "уктвэд", "код уктвэд", "укт зед", "укт вэд", "код укт зед", "код укт вэд", "uktzed"] },
    { f: "description", syn: ["описание", "опис", "опис укр", "опис товару", "описание товара", "комментарий", "коментар", "примечание", "примітка",
      "description", "note"] },
  ],
  customers: [
    { f: "name", syn: ["наименование", "найменування", "контрагент", "клиент", "клієнт", "покупатель", "покупець", "фио", "піб", "ф.и.о.", "п.і.б.",
      "ф. и. о.", "п. і. б.", "полное наименование", "повне найменування", "владелец карты", "власник картки", "владелец", "власник",
      "ім'я клієнта", "піб клієнта", "фио клиента", "контакт", "контактна особа", "name", "full name", "customer", "client"],
      not: ["карт", "телефон", "груп", "категор"] },
    { f: "last_name", syn: ["фамилия", "прізвище", "last name", "surname"] },
    { f: "first_name", syn: ["имя", "ім'я", "імя", "first name"] },
    { f: "middle_name", syn: ["отчество", "по батькові", "по-батькові", "middle name"] },
    { f: "phone", req: true, syn: ["телефон", "тел", "тел.", "телефони", "телефоны", "мобильный", "мобільний", "мобильный телефон", "мобільний телефон",
      "моб. телефон", "контактный телефон", "контактний телефон", "номер телефону", "номер телефона", "телефон клієнта", "телефон клиента",
      "phone", "phone number", "mobile", "tel"] },
    { f: "card", syn: ["дисконтная карта", "дисконтна картка", "номер карты", "номер картки", "картка лояльності", "карта лояльности",
      "карта", "картка", "штрихкод карты", "штрихкод картки", "card", "card number"] },
    { f: "bonus_balance", syn: ["бонусы", "бонуси", "бонусный баланс", "бонусний баланс", "баланс бонусів", "бонусний рахунок", "бонусні бали",
      "накопичені бонуси", "баллы", "бали", "остаток бонусов", "залишок бонусів", "баланс", "bonus", "bonuses", "points"],
      not: ["процент", "відсот", "%", "знижк", "скидк"] },
    { f: "email", syn: ["email", "e-mail", "эл. почта", "ел. пошта", "электронная почта", "електронна пошта", "почта", "пошта"] },
    { f: "note", syn: ["комментарий", "коментар", "примечание", "примітка", "заметка", "нотатка", "note", "comment", "адрес", "адреса"] },
  ],
};
export const fieldsOf = (kind) => KINDS[kind] || [];

const normHead = (s) => String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/[ʼ’`]/g, "'").replace(/_/g, " ").replace(/^[*\s]+|[*:]+$/g, "")
  .replace(/\s+/g, " ").trim();

function score(head, def) {
  if (!head) return 0;
  if (def.not?.some((w) => head.includes(w))) return 0;
  let best = 0;
  const bare = head.replace(/\.$/, "");                    // «Од.», «Ед.» — як «од», «ед»
  const match = (s) => (head === s || bare === s ? 100 + s.length
    : s.length >= 4 && (head.startsWith(s + " ") || head.startsWith(s + ",") || head.startsWith(s + "(")) ? 70 + s.length
      : s.length >= 5 && head.includes(s) ? 40 + s.length : 0);
  for (const s of def.syn) best = Math.max(best, match(s));
  for (const s of def.weak || []) best = Math.max(best, match(s) && 10 + s.length);
  return best;
}

// Найкраще зіставлення «поле → колонка» для одного рядка заголовків (кожна колонка — одному полю)
function assign(headRow, kind) {
  const pairs = [];
  headRow.forEach((cell, col) => {
    const h = normHead(cell);
    if (!h) return;
    for (const def of fieldsOf(kind)) { const s = score(h, def); if (s) pairs.push([s, def.f, col]); }
  });
  pairs.sort((a, b) => b[0] - a[0]);
  const map = {}, used = new Set();
  for (const [, f, col] of pairs) if (!(f in map) && !used.has(col)) { map[f] = col; used.add(col); }
  return map;
}

// Де заголовки: рядок, у якому впізнали найбільше полів (і обов'язкове серед них)
export function detect(rows, kind) {
  const req = fieldsOf(kind).find((d) => d.req)?.f;
  let best = { header: -1, map: {}, score: 0 };
  for (let r = 0; r < Math.min(rows.length, HEAD_SCAN); r++) {
    const map = assign(rows[r], kind);
    const n = Object.keys(map).length;
    if (!n) continue;
    const s = n + (req && req in map ? 3 : 0) + ("name" in map ? 2 : 0);
    if (s > best.score) best = { header: r, map, score: s };
  }
  if (best.header < 0) {
    const first = rows.findIndex((r) => r.some((c) => String(c ?? "").trim()));
    return { header: Math.max(0, first), map: {} };
  }
  if (kind === "products") guessBarcode(rows, best.header, best.map);
  return { header: best.header, map: best.map };
}

// Штрихкод EAN-8 / UPC-12 / EAN-13 / GTIN-14 з правильною контрольною цифрою
export function isGtin(v) {
  const s = typeof v === "number" ? String(Math.round(v)) : String(v ?? "").replace(/\s/g, "");
  if (!/^(\d{8}|\d{12,14})$/.test(s)) return false;
  let sum = 0;
  for (let i = s.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(s[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(s.at(-1));
}
// Колонки «Штрихкод» немає, а штрихкоди лежать у «Код» / «Артикул» / колонці без назви (Checkbox, Poster, каси) — знаходимо за вмістом
function guessBarcode(rows, header, map) {
  if ("barcode" in map) return;
  const taken = new Map(Object.entries(map).map(([f, c]) => [c, f]));
  const body = rows.slice(header + 1, header + 301);
  const width = Math.max(0, ...body.map((r) => r.length));
  for (let c = 0; c < width; c++) {
    const f = taken.get(c);
    if (f && f !== "code" && f !== "article") continue;
    const vals = body.map((r) => r[c]).filter((v) => String(v ?? "").trim());
    if (vals.length >= 3 && vals.filter(isGtin).length >= vals.length * 0.8) {
      if (f) delete map[f];
      map.barcode = c;
      return;
    }
  }
}

// Колонки таблиці для ручного зіставлення: заголовок і кілька прикладів значень
export function columnsOf(rows, header) {
  const head = rows[header] || [];
  const width = Math.min(MAX_COLS, Math.max(head.length, ...rows.slice(header + 1, header + 200).map((r) => r.length)));
  const cols = [];
  for (let c = 0; c < width; c++) {
    const samples = [];
    for (let r = header + 1; r < rows.length && samples.length < 3; r++) {
      if (numbering(rows[r])) continue;
      const v = String(rows[r][c] ?? "").trim();
      if (v && !samples.includes(v)) samples.push(v.slice(0, 60));
    }
    const title = String(head[c] ?? "").trim();
    if (!title && !samples.length) continue;
    cols.push({ i: c, title: title.slice(0, 80) || t("mig.col_n", { n: c + 1 }), samples });
  }
  return cols;
}

// ---------------- Значення ----------------
const text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

// «1 234,50 грн» / «1.234,50» / «1,234.50» / 12.5 → число; порожнє → null; не число → NaN
function toNum(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  let s = String(v).trim().toLowerCase().replace(/[\s  ']/g, "").replace(/(грн\.?|uah|₴|руб\.?|usd|\$|€|eur|%)$/g, "").replace(/^(грн|₴|\$)/, "");
  if (!s || s === "-" || s === "—") return null;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if ((s.match(/,/g) || []).length === 1) s = s.replace(",", ".");
  else if ((s.match(/,/g) || []).length > 1) s = s.replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

// Валюта: «USD», «$», «дол.», «у.е.» → USD; «грн», «UAH», «₴» → UAH; порожньо → null; інша (EUR…) — undefined (EBox її не знає)
function curOf(v) {
  const s = text(v).toLowerCase();
  if (!s) return null;
  if (s === "980") return "UAH";                       // у 1С валюту часто пишуть кодом: 980 — гривня, 840 — долар
  if (s === "840" || /usd|\$|дол|у\.\s?[ео]\./.test(s)) return "USD";
  if (/uah|грн|₴|гривн/.test(s)) return "UAH";
  return /eur|€|руб|rub|pln|zł|gbp|£/.test(s) || /^[a-zа-яіїєґ$€£.]+$/.test(s) ? undefined : null;
}

// Одиниця з будь-якої програми → одиниця EBox (не впізнали — null)
const UNIT_ALIASES = {
  "шт": "pcs", "штука": "pcs", "штуки": "pcs", "штук": "pcs", "pcs": "pcs", "pc": "pcs", "ед": "unit", "од": "unit", "одиниця": "unit", "единица": "unit",
  "кг": "kg", "килограмм": "kg", "кілограм": "kg", "kg": "kg", "г": "g", "гр": "g", "грамм": "g", "грам": "g", "g": "g",
  "л": "l", "литр": "l", "літр": "l", "l": "l", "мл": "ml", "миллилитр": "ml", "мілілітр": "ml", "ml": "ml",
  "м": "m", "метр": "m", "мм": "mm", "м2": "m2", "м²": "m2", "кв.м": "m2", "кв м": "m2", "м3": "m3", "м³": "m3", "куб.м": "m3", "пог.м": "run_m", "п.м": "run_m",
  "уп": "pack", "упак": "pack", "упаковка": "pack", "пач": "pack", "пачка": "pack", "пак": "packing", "паков": "packing",
  "пар": "pair", "пара": "pair", "бут": "bottle", "бутылка": "bottle", "пляш": "bottle", "пляшка": "bottle", "бан": "jar", "банка": "jar",
  "порц": "portion", "порция": "portion", "порція": "portion", "усл": "service", "услуга": "service", "посл": "service", "послуга": "service",
  "компл": "set", "комплект": "set", "набор": "kit", "набір": "kit", "кор": "box", "коробка": "box", "ящ": "crate", "ящик": "crate",
  "рул": "roll", "рулон": "roll", "блок": "block", "т": "t", "тонна": "t", "час": "hour", "год": "hour", "година": "hour", "піддон": "pallet", "поддон": "pallet",
};
function unitOf(raw) {
  const s = text(raw).toLowerCase().replace(/\.$/, "").replace(/\s*\.\s*/g, ".");
  if (!s) return null;
  if (UNIT_ALIASES[s]) return UNIT_ALIASES[s];
  if (UNITS.includes(s)) return s;
  const byLabel = UNITS.find((u) => unitLabel(u).toLowerCase() === s);
  if (byLabel) return byLabel;
  // «шт (1)», «упак (10 шт)» — беремо перше слово
  const first = s.split(/[\s(,]/)[0].replace(/\.$/, "");
  return UNIT_ALIASES[first] || null;
}

const YES_RE = /^(так|да|yes|y|true|1|\+|✓|✔|x|х|ваговий|весовой)$/i;
const AVAIL_RE = /^([+\-!&@✓✔]|так|ні|да|нет|є|немає|есть|в наявності|в наличии|немає в наявності|нет в наличии|під замовлення|под заказ|yes|no|in stock|out of stock)$/i;

// \b у JS — лише для латиниці, тож кінець слова перевіряємо самі
const TOTAL_RE = /^(итого|итоги|итог|всего|всього|разом|підсумок|подсумок|total)(?=$|[\s:.,(])/i;
// «1 | 2 | 3 | 4» під заголовками (нумерація колонок у звітах 1С)
const numbering = (row) => {
  const vals = row.map((c) => String(c ?? "").trim()).filter(Boolean);
  return vals.length >= 3 && vals.every((v, i) => v === String(i + 1));
};

// ---------------- Дані з таблиці ----------------
// → { items, skipped: {groups, totals, no_phone, dup, empty}, errors: [{row, error}], warnings: {unit, barcode, uktzed} }
export function extract(rows, header, map, kind) {
  const out = { items: [], skipped: { groups: 0, totals: 0, no_phone: 0, dup: 0, empty: 0 }, errors: [], warnings: { unit: 0, barcode: 0, uktzed: 0 } };
  const has = (f) => map[f] !== undefined && map[f] !== null && map[f] !== "";
  const get = (row, f) => (has(f) ? row[Number(map[f])] : null);
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row.some((c) => String(c ?? "").trim())) continue;
    if (numbering(row)) continue;
    if (kind === "products") productRow(row, r, get, has, out);
    else customerRow(row, r, get, has, out);
  }
  if (kind === "products") out.items = mergeProducts(out.items, out);
  return out;
}

function productRow(row, r, get, has, out) {
  const name = text(get(row, "name")).slice(0, 200);
  if (!name) { out.skipped.empty++; return; }
  if (TOTAL_RE.test(name)) { out.skipped.totals++; return; }
  // група номенклатури (папка в 1С): назва (буває й код групи), але без штрихкоду, одиниці, ціни й залишку —
  // якщо хоч одна з цих колонок у таблиці є (у 1С в кожного товару є базова одиниця, у групи — ні)
  const vals = Object.fromEntries(["barcode", "article", "unit", "sale_price", "purchase_price", "quantity"].map((f) => [f, text(get(row, f))]));
  const dataCols = Object.keys(vals).filter(has);
  // її назва стає категорією наступних товарів (якщо окремої колонки категорії немає)
  if (dataCols.length && dataCols.every((f) => !vals[f])) { out.skipped.groups++; out.group = name.slice(0, 120); return; }
  const errs = [];
  const num = (f, label) => {
    const n = toNum(get(row, f));
    if (Number.isNaN(n)) { errs.push(t("mig.err_number", { column: t(label), value: text(get(row, f)).slice(0, 20) })); return null; }
    if (n !== null && n < 0) { errs.push(t("mig.err_negative", { column: t(label) })); return null; }
    return n;
  };
  const sale = num("sale_price", "product.sale_price"), purchase = num("purchase_price", "product.purchase_price");
  // «Наявність» у Prom і касах: «+», «-», «так», «в наявності» — не кількість (залишку немає), а не помилка
  const qtyRaw = get(row, "quantity");
  const qty = typeof qtyRaw === "string" && AVAIL_RE.test(qtyRaw.trim()) ? null : num("quantity", "product.quantity");
  const min = num("min_stock", "product.min_stock");
  // валюта: з колонки «Валюта», інакше — з самої ціни («12,50 USD», «$10»), інакше гривня
  const cur = (col, priceField) => {
    let c = curOf(get(row, col));
    if (c === null) c = curOf(typeof get(row, priceField) === "string" ? String(get(row, priceField)).replace(/[\d\s.,'-]/g, "") : "");
    if (c === undefined) errs.push(t("mig.err_currency", { value: text(get(row, col) || get(row, priceField)).slice(0, 20) }));
    return c || "UAH";
  };
  const saleCur = cur("currency", "sale_price");
  const purchaseCur = has("purchase_currency") ? cur("purchase_currency", "purchase_price") : has("currency") ? saleCur : cur("purchase_currency", "purchase_price");
  let unit = DEFAULT_UNIT;
  if (has("unit") && text(get(row, "unit"))) {
    const u = unitOf(get(row, "unit"));
    if (u) unit = u; else out.warnings.unit++;
  }
  // «Ваговий: так» без одиниці (Poster, каси) — продаж на вагу, у кілограмах
  if (has("weighed") && YES_RE.test(text(get(row, "weighed"))) && !WEIGHT_UNITS.has(unit) && !["l", "ml", "m"].includes(unit)) unit = "kg";
  // штрихкод EBox — лише цифри; «4820000 000017», 4.82E+12 у Excel → цифри; з літерами — не штрихкод
  let sku = "";
  const bc = get(row, "barcode");
  if (bc !== null && bc !== "") {
    const s = typeof bc === "number" ? BigInt(Math.round(bc)).toString() : String(bc).split(/[,;\n]/)[0].replace(/[\s-]/g, "");
    if (/^\d{1,32}$/.test(s)) sku = s; else out.warnings.barcode++;
  }
  let uktzed;
  if (has("uktzed") && text(get(row, "uktzed"))) {
    let code = normUktzed(text(get(row, "uktzed")));
    if (typeof get(row, "uktzed") === "number" && code.length % 2 === 1 && code.length < 10) code = "0" + code;
    if (validUktzed(code)) uktzed = code; else out.warnings.uktzed++;
  }
  if (qty !== null && WHOLE_UNITS.has(unit) && !Number.isInteger(qty)) errs.push(t("mig.err_whole", { unit: unitLabel(unit) }));
  if (errs.length) { out.errors.push({ row: r + 1, name, error: [...new Set(errs)].join("; ") }); return; }
  // артикул з іншої програми (а немає — її код) — у «Код товару» EBox; другий, якщо є, — в опис, щоб не загубився
  // (штрихкодом вони не є)
  const article = text(get(row, "article")).slice(0, 64), code1c = text(get(row, "code")).slice(0, 64);
  const own = article || code1c;
  const extra = [article && code1c && `${t("mig.code_1c")}: ${code1c}`];
  const description = [text(get(row, "description")), ...extra].filter(Boolean).join("\n").slice(0, 2000);
  out.items.push({ row: r + 1, name, sku, unit, sale_price: sale, purchase_price: purchase, sale_currency: saleCur, purchase_currency: purchaseCur, quantity: qty, min_stock: min,
    warehouse: text(get(row, "warehouse")).slice(0, 120), supplier: text(get(row, "supplier")).slice(0, 120), uktzed, description,
    category: (has("category") ? text(get(row, "category")) : out.group || "").slice(0, 500),
    code: text(get(row, "code")), article: text(get(row, "article")), own_code: own });
}

// Той самий товар у кількох рядках (звіт «Залишки по складах») — один товар, залишки окремо по складах
function mergeProducts(items, out) {
  const byKey = new Map();
  const res = [];
  for (const it of items) {
    const key = it.sku ? `s:${it.sku}` : it.code ? `c:${it.code}` : `n:${it.name.toLowerCase()}`;
    const stock = it.quantity !== null ? [[it.warehouse, it.quantity, it.min_stock]] : (it.min_stock !== null ? [[it.warehouse, null, it.min_stock]] : []);
    const prev = byKey.get(key);
    if (!prev) { const p = { ...it, stock }; byKey.set(key, p); res.push(p); continue; }
    prev.stock.push(...stock);
    for (const [f, c] of [["sale_price", "sale_currency"], ["purchase_price", "purchase_currency"], ["supplier"], ["uktzed"], ["description"], ["category"]]) {
      if ((prev[f] === null || prev[f] === "" || prev[f] === undefined) && it[f]) { prev[f] = it[f]; if (c) prev[c] = it[c]; }
    }
    out.skipped.dup++;
  }
  // залишки одного складу з кількох рядків — сумуємо
  for (const p of res) {
    const m = new Map();
    for (const [w, q, min] of p.stock) {
      const k = w.toLowerCase();
      const cur = m.get(k) || { name: w, qty: null, min: null };
      if (q !== null) cur.qty = (cur.qty || 0) + q;
      if (min !== null) cur.min = min;
      m.set(k, cur);
    }
    p.stock = [...m.values()];
    delete p.quantity; delete p.min_stock; delete p.warehouse;
  }
  return res;
}

const COMPANY_RE = /(^|\s)(тов|ооо|фоп|флп|пп|чп|ат|пат|прат|зат|оао|ао|llc|ltd)(\s|$)|["«»]/i;
function customerRow(row, r, get, has, out) {
  let last = text(get(row, "last_name")), first = text(get(row, "first_name")), middle = text(get(row, "middle_name"));
  let full = text(get(row, "name"));
  // одна колонка «Ім'я» з повним ПІБ (Poster, каси) — як «ПІБ»
  if (!full && !last && !middle && first.includes(" ")) { full = first; first = ""; }
  if (!last && !first && full) {
    if (COMPANY_RE.test(full)) last = full;
    else { const p = full.split(" "); [last, first] = [p[0] || "", p[1] || ""]; middle = p.slice(2).join(" "); }
  }
  if (TOTAL_RE.test(full || last)) { out.skipped.totals++; return; }
  // у 1С в одній клітинці буває кілька телефонів: «067 123 45 67, (044) 222-33-44» — беремо перший мобільний / справжній
  const rawPhone = String(get(row, "phone") ?? "");
  const phone = rawPhone.split(/[,;/\n]|\s{2,}/).map(normalizePhone).find(Boolean) || normalizePhone(rawPhone);
  if (!phone) {
    if (!full && !last && !rawPhone.trim()) { out.skipped.empty++; return; }
    out.skipped.no_phone++; return;
  }
  const bonus = has("bonus_balance") ? toNum(get(row, "bonus_balance")) : null;
  if (Number.isNaN(bonus) || (bonus !== null && bonus < 0)) {
    out.errors.push({ row: r + 1, name: full || last, error: t("mig.err_number", { column: t("tables.col_bonus"), value: text(get(row, "bonus_balance")).slice(0, 20) }) });
    return;
  }
  const note = [text(get(row, "note")), text(get(row, "card")) && `${t("mig.card")}: ${text(get(row, "card"))}`, text(get(row, "email"))].filter(Boolean).join(" · ").slice(0, 255);
  out.items.push({ row: r + 1, phone, last_name: last.slice(0, 120), first_name: first.slice(0, 120), middle_name: middle.slice(0, 120), bonus_balance: bonus, note });
}

export function dedupeCustomers(ex) {
  const seen = new Set();
  ex.items = ex.items.filter((c) => { if (seen.has(c.phone)) { ex.skipped.dup++; return false; } seen.add(c.phone); return true; });
  return ex;
}

// ---------------- Читання файлу ----------------
const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b;
const isOle = (b) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

// → { sheets: [{name, rows: [[значення]]}] } або { error }
export async function readTable(buf, filename = "") {
  const ext = String(filename).toLowerCase().split(".").pop();
  if (!buf?.length) return { error: t("xlsx.no_file") };
  if (ext === "mxl" || buf.slice(0, 6).toString("latin1") === "MOXCEL") return { error: t("mig.err_mxl") };
  // старий Excel (.xls — так зберігають Торгсофт, старі 1С, кабінети кас), OpenOffice (.ods) — через SheetJS
  if (isOle(buf) || (isZip(buf) && ext === "ods")) return readLegacy(buf);
  if (isZip(buf)) return readXlsx(buf);
  const textBody = decodeText(buf);
  // «Таблиця XML 2003» (.xml / .xls з XML усередині)
  if (/^\s*<\?xml/.test(textBody) && /urn:schemas-microsoft-com:office:spreadsheet/.test(textBody.slice(0, 4000))) return readLegacy(Buffer.from(textBody, "utf8"));
  if (/^\s*</.test(textBody) && /<table/i.test(textBody)) return readHtml(textBody);
  return readCsv(textBody);
}

async function readXlsx(buf) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { return { error: t("mig.err_read") }; }
  const sheets = [];
  for (const ws of wb.worksheets.slice(0, 10)) {
    const rows = [];
    const last = Math.min(ws.rowCount, MAX_ROWS);
    for (let r = 1; r <= last; r++) {
      const row = ws.getRow(r);
      const vals = [];
      const n = Math.min(row.cellCount, MAX_COLS);
      for (let c = 1; c <= n; c++) {
        const v = plain(row.getCell(c).value);
        vals.push(typeof v === "string" ? v.trim() : v);
      }
      rows.push(vals);
    }
    // картинки, вставлені в клітинки: номер рядка (як у rows) → [buffer] — стануть фото товару
    const images = new Map();
    for (const img of ws.getImages()) {
      const r = Math.floor(img.range?.tl?.nativeRow ?? img.range?.tl?.row ?? -1);
      const media = wb.getImage(Number(img.imageId));
      if (r >= 0 && media?.buffer) images.set(r, [...(images.get(r) || []), Buffer.from(media.buffer)]);
    }
    if (rows.some((r) => r.some((v) => v !== null && v !== ""))) sheets.push({ name: ws.name, rows, images });
  }
  return sheets.length ? { sheets } : { error: t("xlsx.empty") };
}

function readLegacy(buf) {
  let wb;
  try { wb = XLS.read(buf, { type: "buffer", sheetRows: MAX_ROWS, cellFormula: false, cellHTML: false, cellStyles: false }); }
  catch { return { error: t("mig.err_read") }; }
  const sheets = [];
  for (const name of wb.SheetNames.slice(0, 10)) {
    const rows = XLS.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: "", blankrows: true })
      .map((r) => r.slice(0, MAX_COLS).map((v) => (typeof v === "string" ? v.trim() : v)));
    if (rows.some((r) => r.some((v) => v !== null && v !== ""))) sheets.push({ name, rows });
  }
  return sheets.length ? { sheets } : { error: t("xlsx.empty") };
}

// UTF-8 (з BOM чи без) або Windows-1251 — так зберігає CSV 1С і Excel українською
function decodeText(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.slice(3).toString("utf8");
  if (buf[0] === 0xff && buf[1] === 0xfe) return iconv.decode(buf.slice(2), "utf16le");
  const utf = buf.toString("utf8");
  return utf.includes("�") ? iconv.decode(buf, "win1251") : utf;
}

function readCsv(body) {
  const lines = body.split(/\r?\n/).slice(0, 30);
  const delim = [";", "\t", ",", "|"].map((d) => [d, lines.reduce((n, l) => n + (l.split(d).length - 1), 0)]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < body.length && rows.length < MAX_ROWS; i++) {
    const ch = body[i];
    if (q) {
      if (ch === '"') { if (body[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++;
      row.push(cell.trim()); rows.push(row.slice(0, MAX_COLS)); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row.slice(0, MAX_COLS)); }
  const clean = rows.filter((r) => r.some((c) => c !== ""));
  return clean.length ? { sheets: [{ name: "CSV", rows }] } : { error: t("xlsx.empty") };
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", ndash: "–", mdash: "—" };
const unHtml = (s) => s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m))
  .replace(/\s+/g, " ").trim();
function readHtml(body) {
  const sheets = [];
  const tables = body.match(/<table[\s\S]*?<\/table>/gi) || [];
  tables.slice(0, 10).forEach((tb, i) => {
    const rows = [];
    for (const tr of tb.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
      const cells = [];
      for (const m of tr.matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t\1>/gi)) {
        const span = Number(/colspan\s*=\s*["']?(\d+)/i.exec(m[2])?.[1] || 1);
        cells.push(unHtml(m[3]));
        for (let k = 1; k < Math.min(span, 20); k++) cells.push("");
      }
      rows.push(cells.slice(0, MAX_COLS));
      if (rows.length >= MAX_ROWS) break;
    }
    if (rows.some((r) => r.some(Boolean))) sheets.push({ name: t("mig.table_n", { n: i + 1 }), rows });
  });
  return sheets.length ? { sheets } : { error: t("xlsx.empty") };
}
