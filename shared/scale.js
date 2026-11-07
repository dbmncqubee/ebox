// Вагові штрихкоди: етикетка з вагою — EAN-13 «префікс · код товару · вага · контрольна цифра»:
//   префікс — 20…29: GS1 відвела їх для кодів «для внутрішнього обігу» (діють лише в межах магазину / мережі),
//   код товару (PLU) — 5 цифр, вага — 5 цифр у грамах (до 99,999 кг), остання цифра — контрольна.
// У штрихкоді лише вага — ціна завжди з картки товару в EBox.
// Той самий розбір — на сервері (пошук, продаж) і на сторінці (перевірка етикетки в налаштуваннях).

export const WEIGHT_UNITS = new Set(["kg", "g"]);           // товари, що продаються з ваг
const WEIGHT_DIGITS = 5;
const SCALE_DEFAULTS = { on: true, prefix: "22" };
export const SCALE_PREFIXES = ["20", "21", "22", "23", "24", "25", "26", "27", "28", "29"];
export const PREFIX_RE = /^2\d$/;
export const MAX_PLU = (len) => 10 ** len - 1;
const pluLen = (prefix) => 12 - String(prefix).length - WEIGHT_DIGITS;

// контрольна цифра EAN-13 для 12 цифр
export function eanCheck(d12) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(d12[i]) * (i % 2 ? 3 : 1);
  return String((10 - (s % 10)) % 10);
}

// налаштування магазину → {on, prefix, plu_len} (з рядка stores або з форми)
export function scaleCfg(row = {}) {
  const on = row.scale_on ?? row.on;
  const raw = String(row.scale_prefix ?? row.prefix ?? "").trim();
  const prefix = PREFIX_RE.test(raw) ? raw : SCALE_DEFAULTS.prefix;
  return {
    on: on === undefined || on === null ? SCALE_DEFAULTS.on : on === true || on === 1 || on === "1",
    prefix, plu_len: pluLen(prefix),
  };
}

// Розбір штрихкоду. null — це не етикетка ваг (інший префікс чи довжина);
// {error} — етикетка ваг, але зчитана з помилкою; інакше {code, plu, value (грами), parts}
export function parseScale(raw, cfg) {
  const code = String(raw ?? "").replace(/[\s-]/g, "");
  if (!/^\d{13}$/.test(code) || !code.startsWith(cfg.prefix)) return null;
  if (eanCheck(code) !== code[12]) return { code, error: "check" };
  const p = cfg.prefix.length, len = cfg.plu_len;
  const plu = Number(code.slice(p, p + len));
  const value = Number(code.slice(p + len, 12));
  const parts = [code.slice(0, p), code.slice(p, p + len), code.slice(p + len, 12), code[12]];
  if (!plu) return { code, error: "plu", parts };
  if (!value) return { code, error: "zero", parts, plu };
  return { code, plu, value, parts };
}

// кількість товару з етикетки: грами → кг (товар у кг) або грами (товар у г)
export const scaleQty = (parsed, unit) => (unit === "g" ? parsed.value : parsed.value / 1000);

// приклад етикетки для схеми в налаштуваннях: код 12, 1,234 кг
export function sampleCode(cfg) {
  const d12 = cfg.prefix + "12".padStart(cfg.plu_len, "0") + "01234";
  return d12 + eanCheck(d12);
}

// Штрихкод етикетки з вагою, яку друкує сам EBox (як ваги в Сільпо / АТБ): товар + вага.
// qty — у одиницях товару (кг або г). null — не вміщається (код чи вага завеликі).
export function buildScaleCode(cfg, plu, qty, unit) {
  if (!plu || plu > MAX_PLU(cfg.plu_len)) return null;
  const grams = Math.round(unit === "g" ? qty : qty * 1000);
  if (!(grams > 0) || grams >= 10 ** WEIGHT_DIGITS) return null;
  const d12 = cfg.prefix + String(plu).padStart(cfg.plu_len, "0") + String(grams).padStart(WEIGHT_DIGITS, "0");
  return d12 + eanCheck(d12);
}
