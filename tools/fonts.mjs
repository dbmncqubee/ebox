// Шрифти сайту (Inter і Material Symbols) і шрифти таблиці товарів (shared/productTable.js) з локальних пакетів @fontsource —
// для знімків екрана без доступу до Google Fonts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const nm = path.join(path.dirname(fileURLToPath(import.meta.url)), "node_modules");
const files = {
  "inter.woff2": path.join(nm, "@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2"),
  "inter-latin.woff2": path.join(nm, "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"),
  "symbols.woff2": path.join(nm, "material-symbols/material-symbols-outlined.woff2"),
};
const css = `
@font-face{font-family:"Inter";font-style:normal;font-weight:100 900;font-display:block;src:url(https://fonts.gstatic.com/local/inter.woff2) format("woff2");unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
@font-face{font-family:"Inter";font-style:normal;font-weight:100 900;font-display:block;src:url(https://fonts.gstatic.com/local/inter-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+20B4,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Material Symbols Outlined";font-style:normal;font-weight:100 700;font-display:block;src:url(https://fonts.gstatic.com/local/symbols.woff2) format("woff2")}
.material-symbols-outlined{font-family:"Material Symbols Outlined";font-weight:normal;font-style:normal;line-height:1;letter-spacing:normal;text-transform:none;display:inline-block;white-space:nowrap;word-wrap:normal;direction:ltr;-webkit-font-feature-settings:"liga";font-feature-settings:"liga";-webkit-font-smoothing:antialiased}`;

// Шрифт таблиці (family=Montserrat:wght@…) → @font-face з пакета @fontsource-variable/<назва> (змінна вага) або
// @fontsource/<назва> (окремі 400 / 500 / 600 / 700); кирилиця й латиниця. Немає пакета — порожньо (запасний шрифт).
const RANGES = { cyrillic: "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116", latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+20B4,U+2122,U+2212" };
function familyCss(family) {
  const slug = family.toLowerCase().replace(/ /g, "-");
  const out = [];
  for (const [subset, range] of Object.entries(RANGES)) {
    const vf = path.join(nm, `@fontsource-variable/${slug}/files/${slug}-${subset}-wght-normal.woff2`);
    if (fs.existsSync(vf)) {
      files[path.basename(vf)] = vf;
      out.push(`@font-face{font-family:"${family}";font-style:normal;font-weight:100 900;font-display:block;src:url(https://fonts.gstatic.com/local/${path.basename(vf)}) format("woff2");unicode-range:${range}}`);
      continue;
    }
    for (const w of [400, 500, 600, 700]) {
      const sf = path.join(nm, `@fontsource/${slug}/files/${slug}-${subset}-${w}-normal.woff2`);
      if (!fs.existsSync(sf)) continue;
      files[path.basename(sf)] = sf;
      out.push(`@font-face{font-family:"${family}";font-style:normal;font-weight:${w};font-display:block;src:url(https://fonts.gstatic.com/local/${path.basename(sf)}) format("woff2");unicode-range:${range}}`);
    }
  }
  return out.join("\n");
}

export async function localFonts(context) {
  await context.route("https://fonts.googleapis.com/**", (r) => {
    const url = new URL(r.request().url());
    const fam = (url.searchParams.get("family") || "").split(":")[0];
    const body = url.href.includes("Material") ? css : fam && fam !== "Inter" ? familyCss(fam) : "";
    return r.fulfill({ contentType: "text/css", body });
  });
  await context.route("https://fonts.gstatic.com/local/*", (r) => {
    const f = files[path.basename(new URL(r.request().url()).pathname)];
    return f ? r.fulfill({ contentType: "font/woff2", body: fs.readFileSync(f) }) : r.abort();
  });
}
