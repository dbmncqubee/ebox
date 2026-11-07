// Шрифти зі списку shared/fonts.js на сайті: підвантажуються лише тоді, коли потрібні — обраний у таблиці товарів,
// етикетці чи чеку, або всі разом, коли відкрито список шрифтів (кожен пункт показано ним самим).
// Inter — шрифт сайту, він уже є (index.html); Arial — системний. Файли шрифту браузер бере лише для потрібних літер.
import { useEffect, useState } from "react";
import { FONTS, fontCssUrl, fontOf, fontStack } from "@shared/fonts.js";

const loaded = new Set(["Inter"]);
export function loadFont(name) {
  const url = fontCssUrl(name);
  if (!url || loaded.has(name) || typeof document === "undefined") return;
  loaded.add(name);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  document.head.appendChild(link);
}
export const loadAllFonts = () => FONTS.forEach((f) => loadFont(f.name));

// Чекає, поки шрифт завантажиться (не довше 3 с): етикетку підганяють під розмір уже справжнім шрифтом
export async function fontReady(name) {
  const f = fontOf(name);
  if (!f || f.system || typeof document === "undefined" || !document.fonts) return;
  loadFont(name);
  const wait = Promise.all([400, 700].map((w) => document.fonts.load(`${w} 16px '${f.name}'`, "Аа Ґґ Єє Її Bb 0")));
  await Promise.race([wait.catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
}
// Хук: шрифт (або кілька — список шаблонів етикеток) вантажиться — компонент перемальовується, коли все готове
// (етикетки підганяють текст під розмір справжнім шрифтом)
export function useFont(names) {
  const key = [].concat(names || []).filter(Boolean).sort().join("|");
  const [ready, setReady] = useState(null);
  useEffect(() => {
    let live = true;
    Promise.all(key.split("|").filter(Boolean).map(fontReady)).then(() => { if (live) setReady(key); });
    return () => { live = false; };
  }, [key]);
  return ready === key;
}
export { fontStack };

// клас і змінні CSS таблиці товарів за налаштуванням { font, size } (жирний / курсив — у кожної колонки свій)
export const tableLook = (look) => {
  if (!look) return { className: "", style: undefined };
  loadFont(look.font);
  return { className: "dt--look", style: { "--dt-font": fontStack(look.font), "--dt-size": `${look.size}px` } };
};
