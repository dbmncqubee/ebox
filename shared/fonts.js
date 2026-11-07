// Шрифти, які можна обрати у вікнах налаштувань — таблиця товарів, етикетки, чек (сервер, сайт, друк).
// Arial — системний (є на кожному комп'ютері, нічого не вантажимо); решта — безкоштовні Google Fonts з кирилицею
// (українські ґ є і ї). weights — накреслення для завантаження (не в усіх шрифтів є 500 / 600).
export const FONTS = [
  ["Arial", "sans", null, true],
  ["Inter", "sans"], ["Roboto", "sans"], ["Open Sans", "sans"], ["Montserrat", "sans"], ["Nunito", "sans"], ["Manrope", "sans"],
  ["IBM Plex Sans", "sans"], ["Fira Sans", "sans"], ["Rubik", "sans"], ["Noto Sans", "sans"], ["PT Sans", "sans", "400;700"],
  ["Comfortaa", "sans"], ["PT Serif", "serif", "400;700"], ["Lora", "serif"], ["JetBrains Mono", "mono"], ["Roboto Mono", "mono"],
].map(([name, kind, weights = "400;500;600;700", system = false]) => ({ name, kind, weights, system }));
const BY_NAME = new Map(FONTS.map((f) => [f.name, f]));
export const isFont = (name) => BY_NAME.has(name);
export const fontOf = (name) => BY_NAME.get(name) || null;

const FALLBACK = { sans: "Arial, Helvetica, sans-serif", serif: "Georgia, 'Times New Roman', serif", mono: "'Courier New', monospace" };
// font-family для CSS (одинарні лапки — можна й усередині style="…"): сам шрифт і запасний того ж типу
export const fontStack = (name) => {
  const f = BY_NAME.get(name);
  return f ? (f.system ? FALLBACK.sans : `'${f.name}', ${FALLBACK[f.kind]}`) : FALLBACK.sans;
};
// адреса CSS шрифту на Google Fonts; системний — "" (вантажити нічого)
export const fontCssUrl = (name, display = "swap") => {
  const f = BY_NAME.get(name);
  return f && !f.system ? `https://fonts.googleapis.com/css2?family=${f.name.replace(/ /g, "+")}:wght@${f.weights}&display=${display}` : "";
};
// <link> для сторінки друку (етикетка, чек): display=block — принтер не друкує запасним шрифтом, поки вантажиться обраний
export const fontLink = (name) => {
  const url = fontCssUrl(name, "block");
  return url ? `<link rel="stylesheet" href="${url}">` : "";
};
