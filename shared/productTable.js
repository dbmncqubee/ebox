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
};
// колонка: [ключ, увімкнено, жирний, курсив, вирівнювання l / c / r]. Шаблон — порядок і ввімкнені за замовчуванням;
// жирний, курсив і вирівнювання колонок (cur — поточний список) лишаються, як були
export const ALIGNS = ["l", "c", "r"];
export const presetCols = (name, cur = []) => PRODUCT_COLS.map((c) => {
  const was = cur.find(([k]) => k === c.key);
  return [c.key, !!(c.fixed || COL_PRESETS[name].includes(c.key)), !!was?.[2], !!was?.[3], was?.[4] || "c"];
});
// той самий шаблон — ті самі колонки в тому самому порядку, ввімкнені ті самі (жирний / курсив не важать)
export const isPreset = (cols, name) => JSON.stringify(cols.map(([k, on]) => [k, on])) === JSON.stringify(presetCols(name).map(([k, on]) => [k, on]));
export const defaultCols = () => presetCols("standard");

// Будь-що (JSON з бази, тіло запиту) → повний список [[ключ, увімкнено, жирний, курсив, вирівнювання], …] за описом defs
// (align — вирівнювання за замовчуванням: таблиця — по центру, картки — ліворуч): невідомі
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
export const normalizeCols = (raw) => normalizeList(raw, PRODUCT_COLS);
export const sameCols = (a, b) => JSON.stringify(normalizeCols(a)) === JSON.stringify(normalizeCols(b));

export const FONT_SIZES = { min: 12, max: 20, def: 14 };

// Картки товарів (вигляд «картки» на сторінці «Товари»): поля картки — як колонки таблиці (увімкнути, порядок, жирний,
// курсив); артикул, код, УКТЗЕД, PLU, ID, одиниця, що стоять поруч, — одним рядочком через «·» (як було).
export const CARD_FIELDS = [
  { key: "name", on: true, fixed: true }, { key: "sku", on: true }, { key: "code", on: true }, { key: "num", on: false },
  { key: "uktzed", on: false }, { key: "plu", on: false }, { key: "unit", on: false }, { key: "cat", on: true },
  { key: "desc", on: false }, { key: "params", on: false }, { key: "sale", on: true }, { key: "market", on: false }, { key: "buy", on: true },
  { key: "qty", on: true }, { key: "min", on: false },
];
export const CARD_INLINE = new Set(["sku", "code", "num", "uktzed", "plu", "unit"]);
export const CARD_PHOTOS = ["4/3", "1/1", "3/4", "16/9", "none"];
export const CARD_WIDTH = { min: 10, max: 24, def: 15 };
export const defaultCards = () => ({ fields: normalizeList(null, CARD_FIELDS, "l"), width: CARD_WIDTH.def, photo: "4/3", fit: "cover", size: FONT_SIZES.def });
const num = (v, lo, hi, def, step = 1) => { const n = Math.round(Number(v) / step) * step; return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
export function normalizeCards(v) {
  if (!v || typeof v !== "object") return defaultCards();
  return {
    fields: normalizeList(v.fields, CARD_FIELDS, "l"),
    // ширина картки більше не налаштовується (лише формат фото) — завжди стандартна
    width: CARD_WIDTH.def,
    photo: CARD_PHOTOS.includes(v.photo) ? v.photo : "4/3",
    fit: v.fit === "contain" ? "contain" : "cover",
    size: num(v.size, FONT_SIZES.min, FONT_SIZES.max, FONT_SIZES.def),
  };
}

// Усе налаштування вигляду товарів: { cols, font, size, cards } — колонки й розмір тексту таблиці, шрифт (спільний для
// таблиці й карток), картки. Старе збережене — лише список колонок (масив) — теж читається.
export const defaultTable = () => ({ cols: defaultCols(), font: "Inter", size: FONT_SIZES.def, cards: defaultCards() });
export function normalizeTable(raw) {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = null; } }
  if (Array.isArray(v)) v = { cols: v };
  if (!v || typeof v !== "object") return defaultTable();
  const size = Math.round(Number(v.size));
  return {
    cols: normalizeCols(v.cols),
    font: isFont(v.font) ? v.font : "Inter",
    size: Number.isFinite(size) ? Math.min(FONT_SIZES.max, Math.max(FONT_SIZES.min, size)) : FONT_SIZES.def,
    cards: normalizeCards(v.cards),
  };
}
export const sameTable = (a, b) => JSON.stringify(normalizeTable(a)) === JSON.stringify(normalizeTable(b));
