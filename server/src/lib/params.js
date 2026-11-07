// Характеристики товару — як на Prom і Rozetka: пари «назва — значення» («Об'єм» — «1 л», «В'язкість» — «10W-40»).
// У файлі товарів для майданчика кожна — <param name="Назва">Значення</param>. Зберігаються в products.params (JSON).
// Підрозділ («Розміри в упаковці») — необов'язковий третій елемент: [назва, значення, підрозділ]. Спершу рядки без підрозділу.
const MAX_PARAMS = 60;
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().replace(/\s+/g, " ").slice(0, n);

// З картки: [[назва, значення, підрозділ?], …] або JSON-рядок → чистий список (порожні рядки відкидаються, у підрозділі назви не повторюються).
// Рядок { section: "Назва" } — заголовок: наступні рядки належать йому (так надсилає вікно товару й читає таблиця Excel).
export function parseParams(v) {
  let list = v;
  if (typeof v === "string") { try { list = JSON.parse(v || "[]"); } catch { return { error: true, list: [] }; } }
  if (!Array.isArray(list)) return { error: true, list: [] };
  const seen = new Set(), groups = new Map([["", []]]);
  let current = null;
  for (const row of list) {
    if (row && !Array.isArray(row) && "section" in row) { current = clean(row.section, 120); continue; }
    const [name, value, own] = Array.isArray(row) ? row : [row?.name, row?.value, row?.group];
    const n = clean(name, 120), val = clean(value, 500);
    if (!n && !val) continue;
    if (!n || !val) return { error: "half", list: [] };
    if (current === "") return { error: "section", list: [] };    // заголовок без назви, а під ним рядки
    const section = own !== undefined ? clean(own, 120) : current || "";
    const lower = section.toLocaleLowerCase("uk");
    const key = lower + "\n" + n.toLocaleLowerCase("uk");
    if (seen.has(key)) return { error: "dup", name: n, list: [] };
    seen.add(key);
    const group = [...groups.keys()].find((g) => g.toLocaleLowerCase("uk") === lower) ?? section;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(group ? [n, val, group] : [n, val]);
  }
  return { list: [...groups.values()].flat().slice(0, MAX_PARAMS) };
}
// Для майданчика: назва має бути одна на товар, тому повтор з іншого підрозділу — «Довжина (Розміри в упаковці)»
export function feedParams(p) {
  const seen = new Set();
  return paramsOf(p).map(([n, v, s]) => {
    const key = n.toLocaleLowerCase("uk"), name = seen.has(key) && s ? `${n} (${s})` : n;
    seen.add(key);
    return [name, v];
  });
}
// Для клітинки таблиці: рядки «Назва: значення», перед підрозділом — «[Підрозділ]»
export function paramLines(p) {
  let cur = "";
  return paramsOf(p).flatMap(([n, v, s = ""]) => {
    const line = `${n}: ${v}`;
    if (s === cur) return [line];
    cur = s;
    return [`[${s}]`, line];
  });
}
// Рядки клітинки таблиці → вхід для parseParams
export const parseParamLines = (text) => String(text ?? "").split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean).map((l) => {
  const head = /^\[(.+)\]$/.exec(l);
  if (head) return { section: head[1] };
  const i = l.indexOf(":");
  return i > 0 ? [l.slice(0, i), l.slice(i + 1)] : [l, ""];
});
// З бази: завжди список (зіпсований JSON — порожній)
export function paramsOf(p) {
  try { const v = JSON.parse(p?.params || "[]"); return Array.isArray(v) ? v.filter((r) => Array.isArray(r) && r[0] && r[1]) : []; } catch { return []; }
}
