// Таблиці Excel: товари (вивантаження / завантаження, вироби, категорії, характеристики, акції й фото), клієнти.
// Фото — оригінали (те саме розширення й якість) у ZIP разом із таблицею: у колонці «Фото» — шляхи до файлів в архіві.
// Товари зіставляються за артикулом. Колонки читаються за заголовками, тож їх порядок і набір можуть бути будь-які.
// Вироби — прямо в рядку товару: «Склад (ID)» — ID інгредієнтів через кому (для нового товару з файлу — його артикул),
// «Скільки» — кількість кожного через «;» з одиницею: «10 г; 100 мл; 5 г» (кава в кг, молоко в л — можна в г / мл).
import ExcelJS from "exceljs";
import { D, ZERO, cents } from "./money.js";
import { t, unitLabel } from "./i18n.js";
import { formatPhone, normalizePhone } from "../../../shared/phones.js";
import { qtyAt, minAt } from "./model.js";
import { parseParams, paramLines, parseParamLines } from "./params.js";
import { supplierName } from "./suppliers.js";
import { splitCategoryPath } from "../services/categories.js";
import { UNITS, WHOLE_UNITS, DEFAULT_UNIT } from "../../../shared/data.js";
import { normUktzed, validUktzed, exciseLookup, needsStamps, UKTZED_DICT } from "./excise.js";
import { parsePlu } from "./productForm.js";
import { WEIGHT_UNITS } from "../../../shared/scale.js";

const CURRENCIES = ["UAH", "USD"];
const FONT = "Arial";
const HEAD = { font: { name: FONT, bold: true, color: { argb: "FFFFFFFF" } }, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2933" } } };
const MONEY_FMT = "#,##0.00", QTY_FMT = "#,##0.###";
const SMALL = { kg: ["g", 1000], l: ["ml", 1000] };   // інгредієнт у кг / л — у таблиці зручніше в г / мл

const COLUMNS = [
  ["product.id", 8, "id"], ["product.sku", 20, "sku"], ["product.code", 18, "code"], ["product.name", 44, "name"],
  ["product.purchase_price", 16, "purchase_price"], ["xlsx.purchase_currency", 16, "purchase_currency"],
  ["product.sale_price", 16, "sale_price"], ["xlsx.sale_currency", 16, "sale_currency"],
  ["product.market_price", 20, "market_price"], ["xlsx.market_currency", 20, "market_currency"],
  ["product.quantity", 14, "quantity"], ["product.unit", 14, "unit"], ["product.min_stock", 20, "min_stock"],
  ["product.uktzed", 16, "uktzed"], ["product.excise", 14, "excise"], ["scale.plu", 14, "plu"],
  ["xlsx.kind", 12, "kind"], ["xlsx.comp_ids", 22, "comp_ids"], ["xlsx.comp_qty", 30, "comp_qty"],
  ["product.description", 60, "description"],
  ["xlsx.category", 30, "category"], ["xlsx.params", 44, "params"], ["xlsx.supplier", 24, "supplier"],
  ["xlsx.promo_percent", 16, "promo_percent"], ["xlsx.promo_price", 16, "promo_price"], ["xlsx.promo_from", 14, "promo_from"], ["xlsx.promo_to", 14, "promo_to"],
  ["xlsx.promo_scope", 16, "promo_scope"],
  ["xlsx.bonus", 18, "bonus"], ["xlsx.images", 40, "images"],
];
// Фото товару в архіві: фото/<артикул>/<файл> (оригінал, як зберігається в EBox)
const PHOTO_DIR = "фото";
const photoPath = (p, ph) => `${PHOTO_DIR}/${p.sku}/${ph.filename}`;
// Характеристики в клітинці — кожна з нового рядка: «Об'єм: 1 л»
const paramsText = (p) => paramLines(p).join("\n");
// Бонуси за товар у клітинці: порожньо — як у магазині, «без бонусів», «5%», «10 грн»
function bonusText(p) {
  if (p.bonus_mode === "none") return t("xlsx.bonus_none");
  if (p.bonus_mode === "percent") return `${qtyUk(p.bonus_value)}%`;
  if (p.bonus_mode === "fixed") return `${qtyUk(p.bonus_value)} грн`;
  return null;
}
const dayOf = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const FIELD_COL = Object.fromEntries(COLUMNS.map(([, , f], i) => [f, i + 1]));
const qtyUk = (q) => D(q).toFixed().replace(".", ",");
const numOf = (v) => Number(D(v).toString());

function header(ws, columns) {
  columns.forEach(([key, width], i) => {
    const cell = ws.getCell(1, i + 1);
    cell.value = t(key);
    Object.assign(cell, { font: HEAD.font, fill: HEAD.fill, alignment: { horizontal: "center", vertical: "middle" } });
    ws.getColumn(i + 1).width = width;
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

// Склад виробу для таблиці: [«3, 5, 7», «18 г; 100 мл; 5 г»]
function composition(p) {
  if (!p.is_recipe) return [null, null];
  const ids = [], qtys = [];
  for (const it of [...p.recipe_items].sort((a, b) => a.position - b.position)) {
    const c = it.component, small = SMALL[c.unit];
    ids.push(String(c.number));
    qtys.push(`${qtyUk(D(it.qty).times(small ? small[1] : 1))} ${unitLabel(small ? small[0] : c.unit)}`);
  }
  return [ids.join(", "), qtys.join("; ")];
}

// products — з hydrate(); photos — Map(id товару → [{filename}]); cats — Map(id категорії → «Батько / Дитина»).
// → {buf, files: [[шлях в архіві, id товару, файл]]}
export async function buildProducts(products, wh, seeCost, photos, cats = new Map()) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(t("nav.products").slice(0, 31));
  header(ws, COLUMNS);
  let r = 2;
  for (const p of products) {
    const [ids, qtys] = composition(p);
    const values = { id: p.number, sku: p.sku, code: p.code || null, name: p.name,
      purchase_price: seeCost ? numOf(p.purchase_price) : null, purchase_currency: seeCost ? p.purchase_currency : null,
      sale_price: numOf(p.sale_price), sale_currency: p.sale_currency,
      // додаткова ціна: порожньо — така сама, як основна
      market_price: p.market_price !== null && p.market_price !== undefined ? numOf(p.market_price) : null,
      market_currency: p.market_price !== null && p.market_price !== undefined ? p.market_currency || "UAH" : null,
      quantity: p.is_recipe ? null : numOf(qtyAt(p, wh.id)), unit: p.unit, min_stock: p.is_recipe ? null : numOf(minAt(p, wh.id)),
      kind: t(p.is_recipe ? "xlsx.kind_recipe" : "xlsx.kind_product"), comp_ids: ids, comp_qty: qtys, description: p.description || "",
      uktzed: p.uktzed || null, excise: p.excise ? t("xlsx.yes") : null, plu: p.plu || null,
      category: cats.get(p.category_id) || null, params: paramsText(p) || null, supplier: p.supplier?.name || null,
      promo_percent: p.promo_mode === "percent" ? numOf(p.promo_value) : null, promo_price: p.promo_mode === "price" ? numOf(p.promo_value) : null,
      promo_from: p.promo_mode !== "none" ? dayOf(p.promo_from) : null, promo_to: p.promo_mode !== "none" ? dayOf(p.promo_to) : null,
      promo_scope: p.promo_mode !== "none" ? t(`xlsx.scope_${["main", "market"].includes(p.promo_scope) ? p.promo_scope : "both"}`) : null,
      bonus: bonusText(p), images: (photos.get(p.id) || []).map((ph) => photoPath(p, ph)).join("\n") || null };
    for (const [field, value] of Object.entries(values)) {
      const cell = ws.getCell(r, FIELD_COL[field]);
      cell.value = value;
      const accent = field === "kind" && p.is_recipe;
      cell.font = { name: FONT, bold: accent, ...(accent ? { color: { argb: "FF493BCA" } } : {}) };
      const left = ["name", "description", "comp_qty", "category", "params", "supplier", "images"].includes(field);
      cell.alignment = { horizontal: left ? "left" : "center", wrapText: ["description", "params", "images"].includes(field), vertical: "top" };
      if (["purchase_price", "sale_price", "market_price", "promo_price"].includes(field)) cell.numFmt = MONEY_FMT;
      else if (field === "quantity" || field === "min_stock") cell.numFmt = QTY_FMT;
      else if (field === "uktzed" || field === "code") cell.numFmt = "@";   // текст: нулі на початку коду не губляться
    }
    r++;
  }
  // Аркуш-підказка: що можна писати в колонках
  const hint = wb.addWorksheet(t("xlsx.help").slice(0, 31));
  const rows = [[t("xlsx.help_intro"), ""], ["", ""],
    [`${t("xlsx.purchase_currency")} / ${t("xlsx.sale_currency")} / ${t("xlsx.market_currency")}`, CURRENCIES.join(", ")],
    [t("product.market_price"), t("xlsx.help_market")],
    [t("product.unit"), UNITS.map((u) => `${u} = ${unitLabel(u)}`).join(", ")],
    [t("product.sku"), t("xlsx.help_sku")], [t("product.code"), t("xlsx.help_code")], [t("product.description"), t("xlsx.help_description")],
    [t("xlsx.kind"), t("xlsx.help_kind")], [`${t("xlsx.comp_ids")} / ${t("xlsx.comp_qty")}`, t("xlsx.help_comp")],
    [t("product.uktzed"), t("xlsx.help_uktzed")], [t("product.excise"), t("xlsx.help_excise")], [t("scale.plu"), t("xlsx.help_plu")],
    [t("xlsx.category"), t("xlsx.help_category")], [t("xlsx.params"), t("xlsx.help_params")], [t("xlsx.supplier"), t("xlsx.help_supplier")],
    [`${t("xlsx.promo_percent")} / ${t("xlsx.promo_price")}`, t("xlsx.help_promo")], [t("xlsx.promo_scope"), t("xlsx.help_promo_scope")], [t("xlsx.bonus"), t("xlsx.help_bonus")], [t("xlsx.images"), t("xlsx.help_images")]];
  rows.forEach(([a, b], i) => {
    const ca = hint.getCell(i + 1, 1), cb = hint.getCell(i + 1, 2);
    ca.value = a; ca.font = { name: FONT, bold: i !== 1 };
    cb.value = b; cb.font = { name: FONT }; cb.alignment = { wrapText: true, vertical: "top" };
  });
  hint.getColumn(1).width = 30; hint.getColumn(2).width = 90;
  const files = [];
  for (const p of products) for (const ph of photos.get(p.id) || []) files.push([photoPath(p, ph), p.id, ph.filename]);
  return { buf: Buffer.from(await wb.xlsx.writeBuffer()), files };
}

// Значення клітинки ExcelJS як просте значення (формули — результат, rich text і посилання — текст)
export function plain(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v) return plain(v.result);
    if (Array.isArray(v.richText)) return v.richText.map((x) => x.text).join("");
    if ("text" in v) return plain(v.text);
    if ("hyperlink" in v) return v.hyperlink;
    return null;
  }
  return v;
}
const str = (v) => String(plain(v) ?? "").trim();
// число-артикул у клітинці «123.0» → «123»
const noZeroFrac = (s) => (s.endsWith(".0") ? s.slice(0, -2) : s);
const skuText = (v) => noZeroFrac(str(v));
const empty = (v) => plain(v) === null || plain(v) === "";
const YES = new Set(["так", "1", "+", "x", "х", "yes", "true", "да", "акциз"]);

function decCell(value, field, errs) {
  if (empty(value)) return ZERO;
  const d = D(String(plain(value)).replace(/[  ]/g, ""));
  if (d.isNaN()) { errs.push(t("xlsx.bad_number", { column: t(field) })); return null; }
  if (d.lt(0)) { errs.push(t("err.not_negative")); return null; }
  return d;
}

// Дата: клітинка-дата Excel, «2026-10-28» або «28.10.2026» → «2026-10-28»; порожньо — null
function dateCell(value, errs) {
  const v = plain(value);
  if (v === null || v === "") return null;
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  errs.push(t("xlsx.bad_date", { value: s }));
  return null;
}
// Бонуси за товар: порожньо — як у магазині; «без бонусів» / «ні» — без; «5%» — відсоток; «10» / «10 грн» — сума
function bonusCell(s) {
  const v = s.toLowerCase().replace(/\s+/g, " ").trim();
  if (!v) return { bonus_mode: "inherit", bonus_value: ZERO };
  if (["без бонусів", "без", "ні", "нет", "no", "none"].includes(v)) return { bonus_mode: "none", bonus_value: ZERO };
  const m = /^(\d+(?:[.,]\d+)?)\s*(%|грн|₴|uah)?$/.exec(v);
  if (!m) return null;
  const n = D(m[1].replace(",", "."));
  if (m[2] === "%") return n.gt(0) && n.lt(100) ? { bonus_mode: "percent", bonus_value: n } : null;
  return n.gt(0) ? { bonus_mode: "fixed", bonus_value: n } : null;
}
// Шлях до фото в архіві: «фото\\123\\1.jpg», «./фото/123/1.jpg» → «фото/123/1.jpg» (порівнюємо без регістру)
export const normPath = (s) => String(s ?? "").normalize("NFC").trim().replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").toLowerCase();

// «18 г; 100 мл; 5 г» / «18 г, 100 мл» / «0,5; 2» → [[Decimal, одиниця|null]] або null (помилка)
function splitQty(text) {
  const RE = /(\d+(?:[.,]\d+)?)\s*([^\d\s;,][^\d;,]*)?/gy;
  const s = String(text ?? "").trim();
  if (!s) return [];
  const one = (m) => [D(m[1].replace(",", ".")), (m[2] || "").trim() || null];
  if (s.includes(";")) {
    const out = [];
    for (let part of s.split(";")) {
      part = part.trim();
      if (!part) continue;
      const m = new RegExp(`^${RE.source}$`).exec(part);
      if (!m) return null;
      out.push(one(m));
    }
    return out;
  }
  const out = [], re = new RegExp(RE.source, "g");
  let pos = 0, m;
  while ((m = re.exec(s))) {
    if (s.slice(pos, m.index).replace(/[ ,]/g, "")) return null;
    out.push(one(m));
    pos = m.index + m[0].length;
  }
  return s.slice(pos).replace(/[ ,]/g, "") ? null : out;
}
// «г», «g», «грам» → "g"; підпис будь-якої одиниці → її ключ; не впізнали — null
function unitKey(text) {
  const s = String(text || "").trim().toLowerCase().replace(/\.$/, "");
  if (!s) return null;
  const aliases = { "г": "g", "гр": "g", "грам": "g", "грами": "g", g: "g", "мл": "ml", ml: "ml", "кг": "kg", kg: "kg", "л": "l", l: "l" };
  if (aliases[s]) return aliases[s];
  return [...UNITS, "g", "ml"].find((u) => u === s || unitLabel(u).toLowerCase() === s) || null;
}

// → {rows, errors, images: Map(рядок → [buffer])}. Нічого не пише в БД.
export async function parseProducts(buf, catalog) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { return { rows: [], errors: [t("xlsx.bad_file")], images: new Map() }; }
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], errors: [t("xlsx.bad_file")], images: new Map() };
  const names = Object.fromEntries(COLUMNS.map(([key, , f]) => [t(key).trim().toLowerCase(), f]));
  const colmap = {};
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const f = names[str(cell.value).toLowerCase()];
    if (f && !(f in colmap)) colmap[f] = col;
  });
  if (!("name" in colmap)) return { rows: [], errors: [t("xlsx.bad_file")], images: new Map() };
  const known = new Set(catalog.map((p) => p.sku));
  const rows = [], errors = [], seen = new Set(), seenPlu = new Set(), seenCode = new Set();
  for (let idx = 2; idx <= ws.rowCount; idx++) {
    const row = ws.getRow(idx);
    const data = Object.fromEntries(COLUMNS.map(([, , f]) => [f, colmap[f] ? row.getCell(colmap[f]).value : null]));
    if (Object.keys(colmap).every((f) => empty(data[f]))) continue;
    const errs = [];
    const name = str(data.name);
    if (!name) errs.push(t("xlsx.no_name"));
    const sku = skuText(data.sku);
    if (sku && !/^\d+$/.test(sku)) errs.push(t("err.digits_only"));
    if (sku && seen.has(sku)) errs.push(t("xlsx.dup_sku", { sku }));
    seen.add(sku);
    const cur = {};
    for (const f of ["purchase_currency", "sale_currency"]) {
      let c = (str(data[f]) || "UAH").toUpperCase();
      if (!CURRENCIES.includes(c)) { errs.push(t("xlsx.bad_currency", { value: c, column: t("xlsx." + f) })); c = "UAH"; }
      cur[f] = c;
    }
    let unit = str(data.unit) || DEFAULT_UNIT;
    if (!UNITS.includes(unit)) {            // і підпис («шт»), і ключ («pcs»)
      const match = UNITS.find((u) => unitLabel(u).toLowerCase() === unit.toLowerCase());
      if (!match) errs.push(t("xlsx.bad_unit", { value: unit }));
      unit = match || DEFAULT_UNIT;
    }
    const nums = {};
    for (const [f, key] of [["purchase_price", "product.purchase_price"], ["sale_price", "product.sale_price"], ["quantity", "product.quantity"], ["min_stock", "product.min_stock"]]) {
      nums[f] = decCell(data[f], key, errs);
    }
    if (nums.quantity && WHOLE_UNITS.has(unit) && !nums.quantity.isInteger()) errs.push(t("err.whole_number"));
    // УКТЗЕД і «Підакцизний» — лише якщо колонки є в таблиці (стара таблиця без них нічого не стирає)
    const extra = {};
    if ("uktzed" in colmap) {
      let code = normUktzed(str(data.uktzed));
      // число в клітинці губить нуль на початку (0402… → 402…): довжина непарна — повертаємо його
      if (typeof plain(data.uktzed) === "number" && code.length % 2 === 1 && code.length < 10) code = "0" + code;
      if (code && !validUktzed(code)) errs.push(t("excise.err_uktzed"));
      extra.uktzed = code;
    }
    if ("excise" in colmap) {
      extra.excise = YES.has(str(data.excise).toLowerCase());
      if (extra.excise && extra.uktzed === "") errs.push(t("excise.err_uktzed_required"));
      if (extra.excise && extra.uktzed && exciseLookup(UKTZED_DICT, extra.uktzed).status === "none") errs.push(t("excise.err_not_excise"));
      if (extra.excise && needsStamps(extra.uktzed) && !WHOLE_UNITS.has(unit)) errs.push(t("excise.err_whole_unit"));
    }
    // додаткова ціна — лише якщо колонка є (стара таблиця без неї нічого не стирає); порожньо — така сама, як основна
    if ("market_price" in colmap) {
      extra.market_price = empty(data.market_price) ? null : decCell(data.market_price, "product.market_price", errs);
      let c = (str(data.market_currency) || "UAH").toUpperCase();
      if (!CURRENCIES.includes(c)) { errs.push(t("xlsx.bad_currency", { value: c, column: t("xlsx.market_currency") })); c = "UAH"; }
      extra.market_currency = c;
    }
    // код товару (свій, необов'язковий): до 64 знаків, не двічі в таблиці й не в іншого товару мережі
    if ("code" in colmap) {
      const code = skuText(data.code);
      if (code.length > 64) errs.push(t("xlsx.code_long"));
      else if (code) {
        if (seenCode.has(code)) errs.push(t("xlsx.dup_code", { code }));
        seenCode.add(code);
        const owner = catalog.find((p) => p.code === code && p.sku !== sku);
        if (owner) errs.push(t("product.err_code_taken", { code, name: owner.name }));
      }
      extra.code = code;
    }
    // код на вагах: ціле 1–999999, лише для кг / г, не двічі в таблиці й не в іншого товару мережі
    if ("plu" in colmap) {
      const plu = parsePlu(plain(data.plu));
      if (Number.isNaN(plu)) errs.push(t("scale.err_plu"));
      else if (plu && !WEIGHT_UNITS.has(unit)) errs.push(t("scale.err_plu_unit"));
      else if (plu) {
        if (seenPlu.has(plu)) errs.push(t("scale.err_plu_dup", { plu }));
        seenPlu.add(plu);
        const owner = catalog.find((p) => p.plu === plu && p.sku !== sku);
        if (owner) errs.push(t("scale.err_plu_taken", { plu, name: owner.name }));
      }
      extra.plu = Number.isNaN(plu) ? null : plu;
    }
    // категорія, характеристики, постачальник, акція, бонуси, фото — лише якщо колонка є (стара таблиця нічого не стирає)
    if ("category" in colmap) extra.category = splitCategoryPath(str(data.category)).join(" / ");
    if ("params" in colmap) {
      const pr = parseParams(parseParamLines(str(data.params)));
      if (pr.error === "dup") errs.push(t("param.err_dup", { name: pr.name }));
      else if (pr.error) errs.push(t("xlsx.bad_params"));
      else extra.params = pr.list;
    }
    if ("supplier" in colmap) extra.supplier = supplierName(str(data.supplier));
    if ("promo_percent" in colmap || "promo_price" in colmap) {
      const pct = decCell(data.promo_percent, "xlsx.promo_percent", errs), price = decCell(data.promo_price, "xlsx.promo_price", errs);
      const from = dateCell(data.promo_from, errs), to = dateCell(data.promo_to, errs);
      let mode = "none", value = ZERO;
      if (pct && price && !pct.isZero() && !price.isZero()) errs.push(t("xlsx.promo_both"));
      else if (pct && !pct.isZero()) {
        if (!pct.lt(100)) errs.push(t("promo.err_percent"));
        mode = "percent"; value = pct;
      } else if (price && !price.isZero()) {
        if (nums.sale_price && price.gte(nums.sale_price)) errs.push(t("promo.err_price"));
        mode = "price"; value = price;
      }
      if (from && to && to < from) errs.push(t("promo.err_dates"));
      // на яку ціну: «основну» / «додаткову» / «обидві» (або main / market / both); порожньо — обидві
      // (є своя додаткова ціна — основну); «обидві» — лише коли додаткова ціна порожня (така сама, як основна)
      let scope = extra.market_price ? "main" : "both";
      if ("promo_scope" in colmap && str(data.promo_scope)) {
        const v = str(data.promo_scope).toLowerCase();
        scope = ["main", "market", "both"].find((k) => k === v || t(`xlsx.scope_${k}`).toLowerCase() === v) || null;
        if (!scope) { errs.push(t("xlsx.bad_scope", { value: str(data.promo_scope) })); scope = "both"; }
      }
      if (mode !== "none" && scope === "both" && extra.market_price) errs.push(t("promo.err_both_same"));
      if (scope !== "both" && extra.market_price === null) scope = "both";
      Object.assign(extra, { promo_mode: mode, promo_value: value, promo_scope: scope, promo_from: mode !== "none" ? from : null, promo_to: mode !== "none" ? to : null });
    }
    if ("bonus" in colmap) {
      const b = bonusCell(str(data.bonus));
      if (!b) errs.push(t("xlsx.bad_bonus")); else Object.assign(extra, b);
    }
    if ("images" in colmap) extra.images = str(data.images).split(/\r?\n|;|,(?=\s*\S+\/)/).map(normPath).filter(Boolean);
    if (errs.length) { errors.push(t("xlsx.row_error", { row: idx, error: errs.join("; ") })); continue; }
    rows.push({ sku, name, unit, description: str(data.description).slice(0, 2000), is_new: !!sku && !known.has(sku), ...extra,
      _xlsx_row: idx, _id: plain(data.id), _comp_ids: plain(data.comp_ids), _comp_qty: plain(data.comp_qty), ...cur, ...nums });
  }
  if (!errors.length) errors.push(...parseCompositions(rows, catalog));
  // Вбудовані картинки: рядок аркуша (1 — заголовок) → [buffer]
  const images = new Map();
  for (const img of ws.getImages()) {
    const r = Math.floor(img.range?.tl?.nativeRow ?? img.range?.tl?.row ?? -1) + 1;
    const media = wb.getImage(Number(img.imageId));
    if (r > 1 && media?.buffer) images.set(r, [...(images.get(r) || []), Buffer.from(media.buffer)]);
  }
  return { rows, errors, images };
}

const refToken = (v) => noZeroFrac(String(v).trim());

// «Склад (ID)» і «Скільки» → row.recipe = [[["num"|"sku", значення], кількість в одиниці інгредієнта]]
function parseCompositions(rows, catalog) {
  const byNum = new Map(catalog.map((p) => [p.number, p]));
  const bySku = new Map(catalog.map((p) => [p.sku, p]));
  const fileBySku = new Map(rows.filter((r) => r.sku).map((r) => [r.sku, r]));
  const hasComp = new Set(rows.filter((r) => String(r._comp_ids ?? "").trim()));
  const errors = [];
  for (const r of rows) {
    r.recipe = null;
    const idsText = String(r._comp_ids ?? "").trim();
    if (!idsText) {
      if (String(r._comp_qty ?? "").trim()) errors.push(t("xlsx.row_error", { row: r._xlsx_row, error: t("xlsx.comp_no_ids") }));
      continue;
    }
    const tokens = idsText.replace(/;/g, ",").split(",").filter((x) => x.trim()).map(refToken);
    const qtys = splitQty(r._comp_qty);
    const err = [];
    if (qtys === null) err.push(t("xlsx.comp_bad_qty"));
    else if (qtys.length !== tokens.length) err.push(t("xlsx.comp_count", { ids: tokens.length, qtys: qtys.length }));
    const ownNum = r._id;
    const items = [];
    if (!err.length) {
      tokens.forEach((tok, i) => {
        let [q, unit] = qtys[i];
        let ref, base, ingSku, badSelf;
        if (/^\d+$/.test(tok) && byNum.has(Number(tok))) {          // спершу — ID товару
          const p = byNum.get(Number(tok));
          ref = ["num", Number(tok)]; base = p.unit; ingSku = p.sku;
          badSelf = p.sku === r.sku || (ownNum !== null && ownNum !== undefined && ownNum !== "" && refToken(ownNum) === tok);
        } else if (fileBySku.has(tok) || bySku.has(tok)) {           // інакше — артикул (і нового товару з файлу)
          const fr = fileBySku.get(tok);
          ref = ["sku", tok]; base = fr ? fr.unit : bySku.get(tok).unit; ingSku = tok; badSelf = tok === r.sku;
        } else { err.push(t("xlsx.comp_unknown", { ref: tok })); return; }
        const fr = fileBySku.get(ingSku);
        const nested = (fr && hasComp.has(fr)) || (bySku.has(ingSku) && bySku.get(ingSku).is_recipe);
        if (badSelf || nested) { err.push(t("xlsx.r_nested", { sku: tok })); return; }
        if (q.lte(0)) { err.push(t("recipe.err_qty")); return; }
        const u = unitKey(unit);
        if ((u === "g" || u === "ml") && base === { g: "kg", ml: "l" }[u]) q = q.div(1000);
        else if (u !== null && u !== base) { err.push(t("xlsx.r_bad_unit", { value: unit, unit: unitLabel(base) })); return; }
        items.push([ref, q]);
      });
    }
    if (err.length) { errors.push(t("xlsx.row_error", { row: r._xlsx_row, error: err.join("; ") })); continue; }
    r.recipe = items;
  }
  return errors;
}

// ---------------- Клієнти: телефон — ключ ----------------
const CUSTOMER_COLUMNS = [["tables.col_phone", 18, "phone"], ["tables.col_last_name", 22, "last_name"], ["tables.col_first_name", 22, "first_name"],
  ["tables.col_middle_name", 22, "middle_name"], ["tables.col_bonus", 14, "bonus_balance"], ["tables.col_note", 50, "note"]];
// лише у вивантаженні (завантаження її не читає)
const CUSTOMER_EXTRA = [["tables.col_created", 14, "created"]];

export async function buildCustomers(customers) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(t("nav.customers").slice(0, 31));
  header(ws, [...CUSTOMER_COLUMNS, ...CUSTOMER_EXTRA]);
  ws.getRow(1).height = 22;
  customers.forEach((c, i) => {
    const row = ws.getRow(i + 2);
    const day = dayOf(c.created_at);
    row.values = [formatPhone(c.phone), c.last_name || "", c.first_name || "", c.middle_name || "", numOf(c.bonus_balance), c.note || "",
      day ? day.split("-").reverse().join(".") : ""];
    row.font = { name: FONT };
    row.getCell(5).numFmt = MONEY_FMT;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function parseCustomers(buf) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { return { rows: [], errors: [t("xlsx.bad_file")] }; }
  const ws = wb.worksheets[0];
  if (!ws) return { rows: [], errors: [t("xlsx.bad_file")] };
  const rows = [], errors = [], seen = new Set();
  for (let n = 2; n <= ws.rowCount; n++) {
    const r = ws.getRow(n);
    const raw = Object.fromEntries(CUSTOMER_COLUMNS.map(([, , f], i) => [f, plain(r.getCell(i + 1).value)]));
    if (Object.values(raw).every((v) => v === null || v === "")) continue;
    const phone = normalizePhone(String(raw.phone ?? "").trim());
    if (!phone) { errors.push(t("tables.err_phone", { row: n })); continue; }
    if (seen.has(phone)) { errors.push(t("tables.err_phone_twice", { row: n })); continue; }
    seen.add(phone);
    let bonus = null;
    if (raw.bonus_balance !== null && raw.bonus_balance !== "") {
      bonus = cents(D(String(raw.bonus_balance).replace(/ /g, "")));
      if (bonus.isNaN() || bonus.lt(0)) { errors.push(t("tables.err_bonus", { row: n })); continue; }
    }
    rows.push({ phone, bonus_balance: bonus, last_name: String(raw.last_name ?? "").trim().slice(0, 120),
      first_name: String(raw.first_name ?? "").trim().slice(0, 120), middle_name: String(raw.middle_name ?? "").trim().slice(0, 120),
      note: String(raw.note ?? "").trim().slice(0, 255) });
  }
  return { rows, errors };
}
