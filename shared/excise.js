// Роздрібний акцизний податок (ПКУ): 5% від роздрібної ціни, яка вже містить акциз → акциз = сума × 5 / 105.
// У чеку — окремим рядком: назва, літера, ставка й сума (Положення №13); літера — та сама в рядках підакцизних товарів.
// Той самий розрахунок — у XML ПРРО (сервер) і в надрукованому чеку.
export const RETAIL_EXCISE = { letter: "Д", prc: 5, name: "Акцизний податок" };
export const retailExcise = (base) => Math.round((Number(base) * RETAIL_EXCISE.prc / (100 + RETAIL_EXCISE.prc)) * 100) / 100;

// Групи підакцизних товарів за кодом УКТЗЕД (ПКУ, ст. 215)
// алкогольні напої й пиво — для годин продажу алкоголю
export const isAlcohol = (uktzed) => /^220[3-8]/.test(uktzed || "");
// акцизна марка на кожну одиницю (сканується в кошику) — алкоголь, пиво й тютюнові вироби;
// пальне, транспорт, електроенергія, продукти зі спиртом — без марок
export const needsStamps = (uktzed) => /^(220[3-8]|240[2-4])/.test(uktzed || "");

// Перевірка коду за довідником підакцизних товарів (shared/uktzed.json):
// exact — код є в довіднику; heading — товарна позиція підакцизна, але детального коду в довіднику немає; none — не підакцизний
export function exciseLookup(dict, code) {
  const c = String(code || "").replace(/\D/g, "");
  if (!c) return { status: "empty" };
  const item = dict.items.find((it) => it.c === c);
  if (item) return { status: "exact", item };
  const h = c.slice(0, 4);
  if (c.length >= 4 && dict.headings[h]) return { status: "heading", heading: h, name: dict.short[h] || dict.headings[h] };
  return { status: "none" };
}
