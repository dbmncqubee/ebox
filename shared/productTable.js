// Вигляд таблиці товарів — спільний для сервера (налаштування магазину) й сайту (таблиця, конструктор «Вигляд таблиці»):
// які колонки й у якому порядку, жирний, курсив і вирівнювання — окремо для кожної колонки, шрифт (shared/fonts.js), розмір тексту.
import { isFont } from "./fonts.js";

// Колонки:
// Порядок у списку — порядок за замовчуванням; on — увімкнена за замовчуванням; fixed — завжди увімкнена («Назва»).
// Кнопки рядка (опис, фото, у кошик, змінити, етикетка) — завжди праворуч, їх у конструкторі немає.
export const PRODUCT_COLS = [
  { key: "photo", on: false },
  { key: "num", on: true },
  { key: "sku", on: true },
  { key: "code", on: true },
  { key: "name", on: true, fixed: true },
  { key: "cat", on: true },
  { key: "unit", on: false },
  { key: "uktzed", on: false },
  { key: "plu", on: false },
  { key: "desc", on: false },
  { key: "params", on: false },
  { key: "buy", on: true },
  { key: "sale", on: true },
  { key: "market", on: false },
  { key: "qty", on: true },
  { key: "min", on: false },
];
const KEYS = PRODUCT_COLS.map((c) => c.key);

// Шаблони: які колонки увімкнені (порядок — за замовчуванням)
export const COL_PRESETS = {
  standard: PRODUCT_COLS.filter((c) => c.on).map((c) => c.key),
  short: ["sku", "name", "sale", "qty"],
  stock: ["num", "sku", "code", "name", "unit", "qty", "min"],
  full: KEYS,
  // «Продаж» за замовчуванням: артикул, код, назва, ціна, залишок
  sale: ["sku", "code", "name", "sale", "qty"],
};
// колонка: [ключ, увімкнено, жирний, курсив, вирівнювання l / c / r]. Шаблон — порядок і ввімкнені за замовчуванням;
// жирний, курсив і вирівнювання колонок (cur — поточний список) лишаються, як були
const ALIGNS = ["l", "c", "r"];
export const presetCols = (name, cur = []) => PRODUCT_COLS.map((c) => {
  const was = cur.find(([k]) => k === c.key);
  return [c.key, !!(c.fixed || COL_PRESETS[name].includes(c.key)), !!was?.[2], !!was?.[3], was?.[4] || "c"];
});
// той самий шаблон — ті самі колонки в тому самому порядку, ввімкнені ті самі (жирний / курсив не важать)
export const isPreset = (cols, name) => JSON.stringify(cols.map(([k, on]) => [k, on])) === JSON.stringify(presetCols(name).map(([k, on]) => [k, on]));
export const defaultCols = () => presetCols("standard");

// Будь-що (JSON з бази, тіло запиту) → повний список [[ключ, увімкнено, жирний, курсив, вирівнювання], …] за описом defs
// (align — вирівнювання за замовчуванням — по центру): невідомі
// ключі й повтори відкидаються, нові (з'явились після збереження) стають на своє місце за замовчуванням, fixed — завжди увімкнені
function normalizeList(raw, defs, align = "c") {
  const keys = defs.map((c) => c.key), def = Object.fromEntries(defs.map((c) => [c.key, c]));
  const al = (v) => (ALIGNS.includes(v) ? v : align);
  const fallback = () => defs.map((c) => [c.key, !!c.on, false, false, align]);
  let list = raw;
  if (typeof list === "string") { try { list = JSON.parse(list); } catch { list = null; } }
  if (!Array.isArray(list)) return fallback();
  const out = [], seen = new Set();
  for (const it of list) {
    const [key, on, b, i, a] = Array.isArray(it) ? it : [it?.key, it?.on, it?.b, it?.i, it?.a];
    if (!def[key] || seen.has(key)) continue;
    seen.add(key);
    out.push([key, def[key].fixed ? true : !!on, !!b, !!i, al(a)]);
  }
  if (!out.length) return fallback();
  // пропущені — після найближчої попередньої (за замовчуванням), що вже є
  keys.forEach((key, i) => {
    if (seen.has(key)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = out.findIndex(([x]) => x === keys[j]); if (k >= 0) { at = k + 1; break; } }
    out.splice(at, 0, [key, !!def[key].on, false, false, align]);
    seen.add(key);
  });
  return out;
}
const normalizeCols = (raw) => normalizeList(raw, PRODUCT_COLS);

export const FONT_SIZES = { min: 12, max: 20, def: 14 };

// Усе налаштування вигляду товарів: { cols, sale_cols, font, size } — колонки таблиці «Товари», колонки таблиці «Продаж»
// (для продавця: колонка поруч із чеком — свій набір), спільні шрифт і розмір тексту.
// Старе збережене — лише список колонок (масив) — теж читається; колишнє налаштування карток (cards) відкидається.
export const defaultSaleCols = () => presetCols("sale");
export const defaultTable = () => ({ cols: defaultCols(), sale_cols: defaultSaleCols(), font: "Inter", size: FONT_SIZES.def });
export function normalizeTable(raw) {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = null; } }
  if (Array.isArray(v)) v = { cols: v };
  if (!v || typeof v !== "object") return defaultTable();
  const size = Math.round(Number(v.size));
  return {
    cols: normalizeCols(v.cols),
    sale_cols: v.sale_cols ? normalizeCols(v.sale_cols) : defaultSaleCols(),
    font: isFont(v.font) ? v.font : "Inter",
    size: Number.isFinite(size) ? Math.min(FONT_SIZES.max, Math.max(FONT_SIZES.min, size)) : FONT_SIZES.def,
  };
}
export const sameTable = (a, b) => JSON.stringify(normalizeTable(a)) === JSON.stringify(normalizeTable(b));
