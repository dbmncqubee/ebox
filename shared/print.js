// Шаблони друку — спільні для сервера (перевірка, чек) і сайту (конструктори, превью, друк).
//   Етикетка: вільне полотно в мм, елементи з координатами (x, y, w, h); шрифт — увесь шаблон (shared/fonts.js).
//   Чек: стрічка 58 / 80 мм, шрифт (family) і його розмір (font), блоки по черзі; обов'язкові блоки фіскального чека не вимикаються.
// Усе, що приходить від користувача, проходить normalize*() — і на сайті, і на сервері.
import { buildBits } from "./barcode.js";
import { fontLink, fontStack, isFont } from "./fonts.js";

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (v, lo, hi, def = lo) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const r2 = (v) => Math.round(v * 100) / 100;
const pick = (v, list, def) => (list.includes(v) ? v : def);
const str = (v, max) => String(v ?? "").slice(0, max);
const ALIGN = { l: "left", c: "center", r: "right" };
const FLEX = { l: "flex-start", c: "center", r: "flex-end", t: "flex-start", m: "center", b: "flex-end" };

/* ============================== ЕТИКЕТКИ ============================== */

// Типи елементів етикетки: назва в конструкторі, іконка, стандартний розмір (мм)
export const LABEL_TYPES = {
  name:      { icon: "title",            w: 50, h: 9,  size: 3.4, bold: true },
  price:     { icon: "sell",             w: 30, h: 9,  size: 6,   bold: true },
  old_price: { icon: "money_off",        w: 20, h: 5,  size: 3,   strike: true },
  promo_to:  { icon: "event",            w: 26, h: 4,  size: 2.2 },               // «Акція до 31.12.2026»
  sku:       { icon: "tag",              w: 24, h: 4,  size: 2.4 },
  code:      { icon: "pin",              w: 24, h: 4,  size: 2.4 },               // код товару (свій)
  barcode:   { icon: "barcode",          w: 40, h: 12, size: 2.2, digits: "below" },
  plu:       { icon: "dialpad",          w: 16, h: 4,  size: 2.4 },               // код на вагах
  uktzed:    { icon: "account_balance",  w: 24, h: 4,  size: 2.2 },
  shop:      { icon: "storefront",       w: 40, h: 4,  size: 2.4 },
  category:  { icon: "category",         w: 40, h: 4,  size: 2.4 },
  supplier:  { icon: "local_shipping",   w: 40, h: 4,  size: 2.2 },
  unit:      { icon: "straighten",       w: 14, h: 4,  size: 2.4 },
  description: { icon: "notes",          w: 50, h: 12, size: 2.2 },
  params:    { icon: "list",             w: 50, h: 12, size: 2.2 },               // характеристики: «Колір: чорний» — по рядку
  weight:    { icon: "scale",            w: 26, h: 5,  size: 3.2, bold: true },   // вагова етикетка: «1,234 кг»
  total:     { icon: "payments",         w: 30, h: 8,  size: 5.5, bold: true },   // вагова етикетка: сума за вагу
  date:      { icon: "calendar_today",   w: 18, h: 4,  size: 2.2 },
  text:      { icon: "text_fields",      w: 30, h: 5,  size: 2.6, text: "Текст" },
  line:      { icon: "horizontal_rule",  w: 40, h: 1,  stroke: 0.3 },
  box:       { icon: "crop_square",      w: 30, h: 15, stroke: 0.3, radius: 0 },
};
export const BARCODE_DIGITS = ["off", "below", "stretch", "inside"];
const CODE_PRE = ["", "text", "#"];
// Змінні для власного тексту: {name}, {price}…
export const LABEL_VARS = ["name", "price", "old_price", "promo_to", "sku", "code", "plu", "uktzed", "shop", "category", "supplier", "unit", "date", "weight", "total", "description", "params"];

export const LABEL_PRESETS = [
  { w: 58, h: 40 }, { w: 58, h: 30 }, { w: 43, h: 25 }, { w: 40, h: 30 }, { w: 30, h: 20 }, { w: 100, h: 50 }, { w: 75, h: 120 },
];

const TEXTUAL = new Set([...LABEL_VARS, "text"]);
export const isTextual = (type) => TEXTUAL.has(type);

let seq = 0;
export const newId = () => `e${Date.now().toString(36)}${(seq++).toString(36)}`;

export function newLabelElement(type, tpl, at) {
  const d = LABEL_TYPES[type];
  const w = Math.min(d.w, tpl.w - 2), h = Math.min(d.h, tpl.h - 2);
  return normalizeElement({
    id: newId(), type, w, h,
    x: at ? at.x : r2((tpl.w - w) / 2), y: at ? at.y : r2((tpl.h - h) / 2),
    size: d.size, bold: !!d.bold, strike: !!d.strike, digits: d.digits, stroke: d.stroke, radius: d.radius, text: d.text,
    align: type === "price" || type === "barcode" ? "c" : "l", valign: "m", fit: true,
  }, tpl);
}

function normalizeElement(e, tpl) {
  const type = pick(e?.type, Object.keys(LABEL_TYPES), null);
  if (!type) return null;
  const d = LABEL_TYPES[type];
  const w = clamp(e.w, 0.5, 400, d.w), h = clamp(e.h, type === "line" ? 0.1 : 0.5, 400, d.h);
  const el = {
    id: str(e.id || newId(), 24), type,
    x: r2(clamp(e.x, -w + 1, tpl.w - 1, 0)), y: r2(clamp(e.y, -h + 1, tpl.h - 1, 0)), w: r2(w), h: r2(h),
    rot: pick(Number(e.rot), [0, 90, 180, 270], 0),
  };
  if (isTextual(type) || type === "barcode") {
    Object.assign(el, {
      size: r2(clamp(e.size, 0.8, 40, d.size || 2.6)), bold: !!e.bold, italic: !!e.italic, upper: !!e.upper,
      align: pick(e.align, ["l", "c", "r"], "l"), valign: pick(e.valign, ["t", "m", "b"], "m"),
      inv: !!e.inv, fit: e.fit !== false, strike: !!e.strike,
    });
  }
  if (type === "text") el.text = str(e.text ?? d.text, 300);
  if (type === "price" || type === "old_price" || type === "total") el.cur = pick(e.cur, ["₴", "грн", ""], "₴");
  // перед кодом товару: "" — лише код, "text" — «Код: KV-250», "#" — «#KV-250»
  if (type === "code") el.pre = pick(e.pre, CODE_PRE, "");
  // цифри артикула: off — без, below — під штрихкодом, stretch — під ним на всю ширину смуг, inside — у штрихкоді (як EAN на банках)
  if (type === "barcode") el.digits = e.digits === false ? "off" : e.digits === true || e.digits === undefined ? "below" : pick(e.digits, BARCODE_DIGITS, "below");
  if (type === "line" || type === "box") el.stroke = r2(clamp(e.stroke, 0.1, 5, 0.3));
  if (type === "box") { el.radius = r2(clamp(e.radius, 0, 20, 0)); el.fill = !!e.fill; }
  return el;
}

export const LABEL_DIRS = [0, 90, 180, 270];
// Розмір аркуша для принтера (мм): при 90° / 270° ширина й висота міняються місцями
export const labelPageSize = (tpl) => (tpl.dir === 90 || tpl.dir === 270 ? { width: tpl.h, height: tpl.w } : { width: tpl.w, height: tpl.h });
export function normalizeLabel(t) {
  const tpl = { name: str(t?.name || "Етикетка", 60).trim() || "Етикетка", w: r2(clamp(t?.w, 10, 300, 58)), h: r2(clamp(t?.h, 10, 300, 40)) };
  tpl.pad = r2(clamp(t?.pad, 0, 10, 1.5));
  // шрифт усієї етикетки (цифри під штрихкодом — завжди моноширинні); незнайомий — Arial
  tpl.font = isFont(t?.font) ? t.font : "Arial";
  // автовирівнювання: висота текстів — за вмістом, порожні елементи не займають місця, усе — по центру етикетки
  tpl.auto = !!t?.auto;
  // напрямок друку (°): етикетка виходить з принтера боком / догори дриґом — сторінка повертається цілком
  tpl.dir = LABEL_DIRS.includes(Number(t?.dir)) ? Number(t.dir) : 0;
  tpl.els = (Array.isArray(t?.els) ? t.els : []).slice(0, 60).map((e) => normalizeElement(e, tpl)).filter(Boolean);
  return tpl;
}

// Готова етикетка w × h: layout(el, k, p) → елементи, розмічені для 58 × 40 (k — масштаб, p — поле 2 мм)
function presetLabel(w, h, name, layout) {
  const el = (type, x, y, ww, hh, extra = {}) => ({ ...newLabelElement(type, { w, h }), x, y, w: ww, h: hh, ...extra });
  return normalizeLabel({ name, w, h, auto: true, els: layout(el, Math.min(w / 58, h / 40), 2) });
}
// Стандартна етикетка: магазин, назва, ціна, штрихкод
export const defaultLabel = (w = 58, h = 40, name = "Цінник") => presetLabel(w, h, name, (el, k, p) => [
  el("shop", p, p, w - p * 2, 3.5 * k, { size: 2.2 * k, align: "c" }),
  el("name", p, p + 4 * k, w - p * 2, 9 * k, { size: 3.2 * k, align: "c", bold: true }),
  el("price", p, p + 13.5 * k, w - p * 2, 8.5 * k, { size: 6.5 * k, align: "c", bold: true }),
  el("barcode", p, h - p - 12 * k, w - p * 2, 12 * k, { size: 2.2 * k }),
]);
// Вагова етикетка (як на вагах у супермаркеті): магазин, назва, вага й ціна за кг, сума, штрихкод з вагою
export const defaultWeightLabel = (w = 58, h = 40, name = "Вагова етикетка") => presetLabel(w, h, name, (el, k, p) => {
  const half = (w - p * 2 - 2) / 2;
  return [
    el("shop", p, p, w - p * 2, 3 * k, { size: 2 * k, align: "c" }),
    el("name", p, p + 3.5 * k, w - p * 2, 6.5 * k, { size: 3 * k, align: "c", bold: true }),
    el("weight", p, p + 10.5 * k, half, 4.5 * k, { size: 3 * k, align: "l", bold: true }),
    el("price", p + half + 2, p + 10.5 * k, half, 4.5 * k, { size: 2.6 * k, align: "r", bold: false }),
    el("total", p, p + 15.5 * k, w - p * 2, 7 * k, { size: 5.5 * k, align: "c", bold: true }),
    el("barcode", p, h - p - 11 * k, w - p * 2, 11 * k, { size: 2.2 * k }),
  ];
});

// форматери чисел — створюються один раз (етикеток друкують сотні, у кожній кілька цін)
const NUM = [0, 2].map((d) => new Intl.NumberFormat("uk-UA", { minimumFractionDigits: d, maximumFractionDigits: 2 }));
const WEIGHT = [0, 3].map((d) => new Intl.NumberFormat("uk-UA", { minimumFractionDigits: d, maximumFractionDigits: 3 }));

// ціна: «45 ₴», «45,50 ₴»; сума (cents) — завжди з копійками: «55,53 ₴»
const withCur = (v, cur, cents = false) => {
  const n = parseFloat(v) || 0;
  return NUM[cents || !Number.isInteger(n) ? 1 : 0].format(n) + (cur ? " " + cur : "");
};

// вага на етикетці: «1,234 кг» (кг — три знаки, г — цілі)
const fmtWeight = (q, unit) => WEIGHT[unit === "кг" ? 1 : 0].format(q) + " " + unit;

// Текст елемента для товару p = {name, price, old_price, sku, code, plu, uktzed, shop, category, supplier, unit, date,
// promo_to, description, params, weighed?, weight?, total?}; чого в товару немає — порожньо (з автовирівнюванням не займає місця)
// ваговий товар: ціна — за кг («45 ₴/кг»); weight / total — лише на етикетці з вагою
function labelText(el, p) {
  const per = p.weighed && p.unit ? `/${p.unit}` : "";
  const s = (v) => String(v ?? "");
  const vars = {
    name: s(p.name), sku: s(p.sku), shop: s(p.shop), unit: s(p.unit), date: s(p.date),
    code: s(p.code) && el.pre === "text" ? `Код: ${s(p.code)}` : s(p.code) && el.pre === "#" ? `#${s(p.code)}` : s(p.code), plu: s(p.plu), uktzed: s(p.uktzed), category: s(p.category), supplier: s(p.supplier),
    description: s(p.description).trim(),
    params: Array.isArray(p.params) ? p.params.filter((r) => r?.[0] && r?.[1]).map(([k, v]) => `${k}: ${v}`).join("\n") : s(p.params),
    promo_to: s(p.promo_to),
    price: withCur(p.price, el.cur ?? "₴") + per, old_price: p.old_price ? withCur(p.old_price, el.cur ?? "₴") + per : "",
    weight: p.weight ? fmtWeight(p.weight, p.unit || "кг") : "",
    total: p.total != null && p.weight ? withCur(p.total, el.cur ?? "₴", true) : "",
  };
  if (el.type === "text") return String(el.text || "").replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  if (el.type === "promo_to") return vars.promo_to && p.old_price ? `Акція до ${vars.promo_to}` : "";
  return vars[el.type] ?? "";
}

// Штрихкод: смуги SVG + цифри артикула. Тихі зони — по 5 модулів; ширина модуля кратна точці термопринтера 203 dpi
// (0,125 мм), але не менше 0,25 мм. Code128: старт — перші 11 модулів, стоп — останні 13.
// inside — середні смуги коротші, старт і стоп — до низу, між ними цифри (як EAN-13 на банках з олією чи фарбою).
function barcodeHtml(sku, wMm, hMm, { digits = "below", size = 2.2, bold = false } = {}) {
  const bits = buildBits(sku);
  if (!bits) return "";
  const n = bits.length + 10;
  let mod = Math.floor(wMm / n / 0.125) * 0.125;
  if (mod < 0.25) mod = wMm / n;
  const W = mod * n;
  const dig = digits === "off" ? 0 : Math.min(size, hMm * 0.4);
  const band = dig * (digits === "inside" ? 1.15 : 1.35);   // висота смуги з цифрами (із зазором над ними)
  const inside = digits === "inside" && dig > 0;
  const barsH = inside ? hMm : hMm - band;
  const short = inside ? Math.max(0.2, 1 - band / hMm) : 1;   // висота середніх смуг (частка)
  const guardEnd = 11, stopStart = bits.length - 13;
  let rects = "";
  for (let i = 0; i < bits.length;) {
    if (bits[i] !== "1") { i++; continue; }
    let j = i; while (bits[j] === "1") j++;
    const guard = i < guardEnd || i >= stopStart;
    rects += `<rect x="${i + 5}" y="0" width="${j - i}" height="${guard ? 1 : r2(short * 1000) / 1000}"/>`;
    i = j;
  }
  const svg = `<svg class="lb-bars" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} 1" preserveAspectRatio="none" shape-rendering="crispEdges"`
    + ` style="width:${r2(W)}mm;height:${r2(barsH)}mm" fill="currentColor">${rects}</svg>`;
  if (!dig) return svg;
  const spread = digits === "stretch" || inside;
  const chars = spread ? [...String(sku)].map((c) => `<span>${esc(c)}</span>`).join("") : esc(sku);
  // по ширині: від першої до останньої смуги (без тихих зон); у штрихкоді — між стартом і стопом
  const left = inside ? (5 + guardEnd + 1) * mod : spread ? 5 * mod : 0;
  const right = inside ? (5 + 13 + 1) * mod : spread ? 5 * mod : 0;
  const ds = `font-size:${r2(dig)}mm;height:${r2(band)}mm;${bold ? "font-weight:700;" : ""}`;
  const text = inside
    ? `<div class="lb-dig lb-dig--s lb-dig--in" style="${ds}left:${r2(left)}mm;right:${r2(right)}mm">${chars}</div>`
    : `<div class="lb-dig${spread ? " lb-dig--s" : ""}" style="${ds}padding:0 ${r2(left)}mm 0 ${r2(right)}mm">${chars}</div>`;
  return `<div class="lb-bcw" style="width:${r2(W)}mm;height:${r2(hMm)}mm">${svg}${text}</div>`;
}

export const LABEL_CSS = `.lb{position:relative;overflow:hidden;background:#fff;color:#000;font-family:Arial,Helvetica,sans-serif;box-sizing:border-box}
.lb *{box-sizing:border-box}.lb-e{position:absolute}
.lb-r{position:absolute;left:50%;top:50%;display:flex;flex-direction:column;overflow:hidden}
.lb-t{line-height:1.12;overflow-wrap:anywhere;white-space:pre-line;width:100%}
.lb-inv{background:#000;color:#fff}.lb-bc{align-items:center;justify-content:center}
.lb-bars{display:block;flex:1 1 auto;min-height:0;max-width:100%}
.lb-dig{font-family:"Courier New",monospace;letter-spacing:.05em;line-height:1;text-align:center;white-space:nowrap;display:flex;align-items:flex-end;justify-content:center;overflow:hidden}
.lb-bcw{position:relative;display:flex;flex-direction:column;flex:none;max-width:100%}.lb-bcw>.lb-bars{flex:none}
.lb-dig--s{justify-content:space-between;letter-spacing:0}.lb-dig--in{position:absolute;bottom:0}`;

// HTML етикетки (розміри в мм). Шрифт «вписується» пізніше — fitLabel() у браузері.
export function renderLabel(tpl, p) {
  const mm = (v) => r2(v) + "mm";
  const out = [];
  for (const el of tpl.els) {
    const turned = el.rot === 90 || el.rot === 270;
    const iw = turned ? el.h : el.w, ih = turned ? el.w : el.h;
    const box = `left:${mm(el.x)};top:${mm(el.y)};width:${mm(el.w)};height:${mm(el.h)}`;
    const inner = `width:${mm(iw)};height:${mm(ih)};transform:translate(-50%,-50%) rotate(${el.rot}deg)`;
    let body, cls = "lb-r", style = inner;
    // порожній елемент (немає акції — немає старої ціни): місце-заглушка, щоб автовирівнювання прибрало і його відступ
    const empty = () => out.push(`<div class="lb-e" data-id="${el.id}" data-rot="${el.rot}" data-empty style="${box}"></div>`);
    if (el.type === "line") {
      out.push(`<div class="lb-e" data-id="${el.id}" data-rot="${el.rot}" style="${box}"><div class="${cls}" style="${style};justify-content:center"><div style="height:${mm(el.stroke)};background:#000;width:100%"></div></div></div>`);
      continue;
    }
    if (el.type === "box") {
      out.push(`<div class="lb-e" data-id="${el.id}" data-fixed style="${box};border:${mm(el.stroke)} solid #000;border-radius:${mm(el.radius)}${el.fill ? ";background:#000" : ""}"></div>`);
      continue;
    }
    if (el.type === "barcode") {
      if (!p.sku) { empty(); continue; }
      cls += " lb-bc" + (el.inv ? " lb-inv" : "");
      style += `;align-items:${FLEX[el.align]}`;
      body = barcodeHtml(p.sku, iw, ih, { digits: el.digits, size: el.size, bold: el.bold });
    } else {
      const text = labelText(el, p);
      if (!text) { empty(); continue; }
      cls += el.inv ? " lb-inv" : "";
      style += `;justify-content:${FLEX[el.valign]};padding:0 ${el.inv ? mm(Math.min(1, el.h * 0.1)) : "0"}`;
      const ts = [`font-size:${mm(el.size)}`, `text-align:${ALIGN[el.align]}`,
        el.bold ? "font-weight:700" : "", el.italic ? "font-style:italic" : "", el.upper ? "text-transform:uppercase" : "",
        el.strike ? "text-decoration:line-through" : ""].filter(Boolean).join(";");
      body = `<div class="lb-t"${el.fit ? " data-fit" : ""} style="${ts}">${esc(text)}</div>`;
    }
    out.push(`<div class="lb-e" data-id="${el.id}" data-t="${el.type}" data-rot="${el.rot}" style="${box}"><div class="${cls}" style="${style}">${body}</div></div>`);
  }
  const font = tpl.font && tpl.font !== "Arial" ? `;font-family:${fontStack(tpl.font)}` : "";
  return `<div class="lb"${tpl.auto ? " data-auto" : ""} data-font="${esc(tpl.font || "Arial")}" style="width:${mm(tpl.w)};height:${mm(tpl.h)}${font}">${out.join("")}</div>`;
}

/* ================================ ЧЕК ================================ */

// Блоки чека. lock — обов'язковий (не вимикається); text — власний текст; one — блок може бути лише один
export const RECEIPT_BLOCKS = {
  logo:     { icon: "image",               one: true },
  text:     { icon: "text_fields" },
  brand:    { icon: "storefront",          one: true },
  seller:   { icon: "badge",               one: true, lock: true },
  info:     { icon: "person",              one: true, lock: true },
  items:    { icon: "format_list_bulleted", one: true, lock: true },
  totals:   { icon: "functions",           one: true, lock: true },
  payment:  { icon: "payments",            one: true, lock: true },
  bonuses:  { icon: "loyalty",             one: true },
  fiscal:   { icon: "verified",            one: true, lock: true },
  divider:  { icon: "more_horiz" },
};

export const RECEIPT_MIN_W = 40, RECEIPT_MAX_W = 120;

export function defaultReceipt() {
  return normalizeReceipt({
    width: 58, font: 11.5, pad: 2.5, dash: "dashed",
    blocks: [
      { type: "logo", on: false, size: 60 },
      { type: "brand" }, { type: "seller" }, { type: "divider" }, { type: "info" }, { type: "divider" },
      { type: "items" }, { type: "divider" }, { type: "totals" }, { type: "divider" }, { type: "payment" }, { type: "divider" },
      { type: "bonuses" }, { type: "fiscal" },
      { type: "text", text: "Дякуємо за покупку!", align: "c" },
    ],
  });
}

const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export const LOGO_MAX = 150 * 1024;

export function normalizeReceipt(t) {
  const tpl = {
    // ширина стрічки: 58 / 80 мм або своя 40…120 мм (крок 0,5)
    width: Math.round(clamp(t?.width, RECEIPT_MIN_W, RECEIPT_MAX_W, 58) * 2) / 2, font: r2(clamp(t?.font, 9, 16, 11.5)), pad: r2(clamp(t?.pad, 0, 6, 2.5)),
    family: isFont(t?.family) ? t.family : "Arial",          // шрифт (font — його розмір)
    dash: pick(t?.dash, ["dashed", "solid", "dotted"], "dashed"),
    logo: typeof t?.logo === "string" && t.logo.length <= LOGO_MAX && LOGO_RE.test(t.logo) ? t.logo : "",
  };
  const seen = new Set();
  tpl.blocks = (Array.isArray(t?.blocks) ? t.blocks : []).slice(0, 40).map((b) => {
    const type = pick(b?.type, Object.keys(RECEIPT_BLOCKS), null);
    if (!type || (RECEIPT_BLOCKS[type].one && seen.has(type))) return null;
    seen.add(type);
    const o = { id: str(b.id || newId(), 24), type, on: RECEIPT_BLOCKS[type].lock ? true : b.on !== false,
      align: pick(b.align, ["l", "c", "r"], "c"), size: Math.round(clamp(b.size, 60, 200, 100)), bold: !!b.bold };
    if (type === "text") o.text = str(b.text, 400);
    if (type === "items") o.sku = b.sku !== false;
    if (type === "info") o.cashier = b.cashier !== false;
    return o;
  }).filter(Boolean);
  // обов'язкові блоки завжди є (якщо їх видалили з JSON — повертаються в кінець у звичному порядку)
  for (const type of ["seller", "info", "items", "totals", "payment", "fiscal"]) {
    if (!seen.has(type)) tpl.blocks.push({ id: newId(), type, on: true, align: "c", size: 100, bold: false, ...(type === "items" ? { sku: true } : type === "info" ? { cashier: true } : {}) });
  }
  return tpl;
}

export const receiptCss = (tpl) => `.rcpt{box-sizing:border-box;width:${tpl.width}mm;padding:3mm ${tpl.pad}mm 4mm;background:#fff;color:#000;font:${tpl.font}px/1.35 ${fontStack(tpl.family)}}
.rcpt *{box-sizing:border-box}.rcpt__c{text-align:center}.rcpt__b{font-weight:700}.rcpt__hr{border-top:1px ${tpl.dash} #000;margin:1.8mm 0}
.rcpt__row{display:flex;justify-content:space-between;gap:2mm}.rcpt__row>span:last-child{text-align:right;white-space:nowrap}
.rcpt__row--wrap>span:first-child{flex:none}.rcpt__row--wrap>span:last-child{white-space:normal;overflow-wrap:anywhere}
.rcpt__brand{font-size:1.3em;font-weight:700;overflow-wrap:anywhere;margin-bottom:1mm}
.rcpt__item{font-weight:700;margin-top:1.2mm;overflow-wrap:anywhere}.rcpt__sub{font-size:.91em}
.rcpt__total{font-size:1.3em;font-weight:700;margin:1mm 0}.rcpt__title{font-size:1.2em;font-weight:700;text-align:center;margin:1mm 0}
.rcpt__txt{white-space:pre-line;overflow-wrap:anywhere}.rcpt__logo{display:block;max-width:100%;height:auto}
.rcpt__qr svg{display:block;margin:0 auto}`;

// рядок чека «підпис … значення» (значення праворуч)
export const receiptRow = (a, b, cls = "") => `<div class="rcpt__row${cls ? " " + cls : ""}"><span>${a}</span><span>${b}</span></div>`;

// Чек з готових рядків d (сервер форматує дані, тут — лише верстка за шаблоном).
// d = { number, testing, isReturn, brand, seller:[[text, bold]], info:[[a,b]], items:[{name, sku, line, sum, discount}],
//       totals:[[a,b,cls]], payment:[[a,b,cls]], bonuses:[[a,b,cls]] | null, fiscal:{ rows:[[a,b]], date, time, qr, notes:[[text,bold]] } }
// opts.mark — для конструктора: кожен блок (крім роздільника) у <div data-b="id"> — по ньому клікають у превью
export function renderReceipt(d, tplIn, opts = {}) {
  const tpl = tplIn ? normalizeReceipt(tplIn) : defaultReceipt();
  const AL = ALIGN, row = receiptRow;
  // шрифт Google — посиланням тут же (і на сторінці чека, і на сторінці друку); Arial — системний, без посилання
  const o = [`<div class="rcpt" data-number="${esc(d.number)}" data-width="${tpl.width}">${fontLink(tpl.family)}<style>${receiptCss(tpl)}</style>`];
  if (d.testing) o.push(`<div class="rcpt__c rcpt__b" style="border:2px solid #000;padding:1mm;margin-bottom:1.5mm">ТЕСТОВИЙ ЧЕК<br>НЕ ФІСКАЛЬНИЙ</div>`);
  const blocks = tpl.blocks.filter((b) => b.on);
  // «ВИДАТКОВИЙ ЧЕК (ПОВЕРНЕННЯ)» — обов'язково: перед відомостями про касира або (якщо їх вимкнено) перед товарами
  let retShown = !d.isReturn;
  const retTitle = () => { if (retShown) return; retShown = true; o.push(`<div class="rcpt__c rcpt__b" style="margin-bottom:1mm">ВИДАТКОВИЙ ЧЕК<br>(ПОВЕРНЕННЯ)</div>`); };
  blocks.forEach((b, i) => {
    const from = o.length;
    renderBlock(b, i);
    if (opts.mark && b.type !== "divider" && o.length > from) o.splice(from, o.length - from, `<div data-b="${esc(b.id)}">${o.slice(from).join("")}</div>`);
  });
  function renderBlock(b, i) {
    const wrap = (html) => `<div style="font-size:${b.size}%;${b.bold ? "font-weight:700;" : ""}">${html}</div>`;
    const lines = (arr, align = b.align) => arr.map(([text, bold]) => `<div style="text-align:${AL[align]}${bold ? ";font-weight:700" : ""}">${esc(text)}</div>`).join("");
    switch (b.type) {
      case "logo":
        if (tpl.logo) o.push(`<div style="text-align:${AL[b.align]}"><img class="rcpt__logo" src="${tpl.logo}" alt="" style="width:${Math.min(b.size, 100)}%;display:inline-block"></div>`);
        break;
      case "text":
        if (b.text?.trim()) o.push(wrap(`<div class="rcpt__txt" style="text-align:${AL[b.align]}">${esc(b.text)}</div>`));
        break;
      case "brand": o.push(wrap(`<div class="rcpt__brand" style="text-align:${AL[b.align]}">${esc(d.brand)}</div>`)); break;
      case "seller": if (d.seller?.length) o.push(wrap(lines(d.seller))); break;
      case "divider": {
        const prev = o.at(-1) || "";
        if (i > 0 && !prev.startsWith('<div class="rcpt__hr"')) o.push('<div class="rcpt__hr"></div>');
        break;
      }
      case "info": {
        const rows = (d.info || []).filter(([a]) => b.cashier || a !== "Касир");
        retTitle();
        o.push(wrap(rows.map(([a, v, cls]) => row(esc(a), esc(v), cls || "rcpt__row--wrap")).join("")));
        break;
      }
      case "items":
        retTitle();
        o.push(wrap((d.items || []).map((it) => `<div class="rcpt__item">${esc(it.name)}</div>`
          + (b.sku && it.sku ? `<div class="rcpt__row rcpt__sub"><span>Арт. ${esc(it.sku)}</span></div>` : "")
          // УКТЗЕД і акцизні марки — обов'язкові реквізити чека для підакцизних товарів (показуються завжди)
          + (it.uktzed ? `<div class="rcpt__row rcpt__sub"><span>УКТЗЕД ${esc(it.uktzed)}</span></div>` : "")
          + (it.excise || []).map((s) => `<div class="rcpt__row rcpt__sub rcpt__row--wrap"><span>Акц. марка</span><span>${esc(s)}</span></div>`).join("")
          + row(esc(it.line), esc(it.sum))
          + (it.discount ? row(esc(it.discount[0]), esc(it.discount[1]), "rcpt__sub") : "")).join("")));
        break;
      case "totals": case "payment": case "bonuses": {
        const rows = d[b.type];
        if (!rows?.length) break;
        o.push(wrap((b.type === "bonuses" ? '<div class="rcpt__c rcpt__b">БОНУСИ</div>' : "")
          + rows.map(([a, v, cls]) => row(esc(a), esc(v), cls || "")).join("")));
        break;
      }
      case "fiscal": {
        const f = d.fiscal || {};
        o.push(wrap((f.rows || []).map(([a, v]) => row(esc(a), esc(v))).join("") + row(esc(f.date), esc(f.time))
          + (f.qr ? `<div class="rcpt__qr" style="margin-top:1.5mm">${f.qr}</div>` : "")
          + (f.notes || []).map(([text, bold]) => `<div class="rcpt__c${bold ? " rcpt__b" : ""}" style="margin-top:1mm">${esc(text)}</div>`).join("")));
        break;
      }
      default: break;
    }
  }
  o.push("</div>");
  return o.join("");
}

// Приклад чека для конструктора
export const SAMPLE_RECEIPT = {
  number: 128, testing: false, isReturn: false, brand: "Магазин «Ромашка»",
  seller: [["ФОП Ковальчук Олена Миколаївна", true], ["Магазин «Ромашка»"], ["м. Київ, вул. Садова, 1"], ["ІД 1234567890"]],
  info: [["Касир", "Ковальчук О. М."], ["Каса", "Каса біля входу"]],
  items: [
    { name: "Кава мелена 250 г", sku: "2000000000017", line: "2 шт × 189,00", sum: "378,00" },
    { name: "Американо з молоком", sku: "2000000000048", line: "1 шт × 55,00", sum: "55,00", discount: ["Знижка (ціна 60,00)", "−5,00"] },
  ],
  totals: [["ЗНИЖКА", "5,00"], ["СУМА", "433,00 грн", "rcpt__total"], ["Без ПДВ", "", "rcpt__sub"]],
  payment: [["ГОТІВКА", "500,00 грн"], ["РЕШТА", "67,00 грн"]],
  bonuses: [["Нараховано", "4,33"], ["Залишок бонусів", "56,10", "rcpt__b"]],
  fiscal: {
    rows: [["ЧЕК №", "1234567890"], ["ФН ПРРО", "4000123456"]], date: "15.10.2026", time: "12:47:05",
    qr: `<svg viewBox="0 0 21 21" style="width:28mm;height:28mm" shape-rendering="crispEdges"><path fill="#000" d="M0 0h7v7H0zM14 0h7v7h-7zM0 14h7v7H0zM2 2h3v3H2zM16 2h3v3h-3zM2 16h3v3H2zM9 1h2v2H9zM8 5h3v2H8zM9 9h3v3H9zM14 9h2v2h-2zM17 11h3v2h-3zM9 14h2v3H9zM12 17h3v3h-3zM16 15h2v2h-2zM18 18h3v3h-3z"/><path fill="#fff" d="M1 1h5v5H1zM15 1h5v5h-5zM1 15h5v5H1z"/><path fill="#000" d="M2 2h3v3H2zM16 2h3v3h-3zM2 16h3v3H2z"/></svg>`,
    notes: [["Режим роботи: онлайн"], ["ФІСКАЛЬНИЙ ЧЕК", true], ["EBox"]],
  },
};
