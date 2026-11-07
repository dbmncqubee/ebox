// Етикетки: HTML із шаблону (shared/print.js) + вписування тексту за розміром + сторінка друку.
import { LABEL_CSS, renderLabel, defaultLabel, defaultWeightLabel, labelPageSize } from "@shared/print.js";
import { fontLink } from "@shared/fonts.js";
import { loadFont } from "./fonts.js";

// Зменшує шрифт текстів із data-fit, поки вони не вмістяться у свій блок (на друк іде той самий результат).
// З автовирівнюванням назву товару не зменшуємо — її поле росте само (autoLayout).
const NAME = ".lb-e[data-t=name] .lb-t";
export function fitLabel(root) {
  root.querySelectorAll(".lb-t[data-fit]").forEach((el) => {
    if (el.closest(".lb[data-auto]") && el.matches(NAME)) return;
    const box = el.parentElement;
    const fits = () => el.scrollHeight <= box.clientHeight + 0.5 && el.scrollWidth <= box.clientWidth + 0.5;
    let size = parseFloat(getComputedStyle(el).fontSize);
    const min = size * 0.3;
    while (!fits() && size > min) { size *= 0.94; el.style.fontSize = size.toFixed(2) + "px"; }
  });
}

// Автовирівнювання (етикетка з data-auto). Змінюється лише поле «Назва товару»: довга назва переноситься на скільки
// треба рядків і поле росте вниз, коротка — поле стискається; шрифт назви зменшується, лише коли інакше не влазить
// на етикетку. Решта елементів — свого розміру, лише зсуваються. Порожній елемент (немає акції — немає старої ціни)
// зникає разом зі своїм відступом. Елементи збираються в рядки (ті, що стоять поруч, — один рядок), відступи між
// рядками — як у шаблоні, а весь стовпчик — по центру етикетки. Рамки й повернуті елементи — на своїх місцях.
export const PX_MM = 96 / 25.4;               // CSS-пікселів в 1 мм
export function autoLayout(root) {
  const lb = root.querySelector(".lb[data-auto]") || (root.matches?.(".lb[data-auto]") ? root : null);
  if (!lb) return;
  const H = lb.clientHeight;
  const items = [...lb.querySelectorAll(":scope > .lb-e")]
    .filter((e) => !("fixed" in e.dataset) && e.dataset.rot === "0")
    .map((e) => ({ e, top: e.offsetTop, h: e.offsetHeight, left: e.offsetLeft, right: e.offsetLeft + e.offsetWidth,
      empty: "empty" in e.dataset, name: e.dataset.t === "name" ? e.querySelector(".lb-t") : null }))
    .sort((a, b) => a.top - b.top);
  if (!items.length) return;
  const rows = [];
  for (const it of items) {
    const r = rows.at(-1);
    // в один рядок — лише те, що стоїть поруч (не перекривається по горизонталі); одне під одним — завжди окремі рядки
    const beside = r && it.top < r.bottom - 1 && r.items.every((o) => it.left >= o.right - 1 || it.right <= o.left + 1);
    if (beside) { r.items.push(it); r.bottom = Math.max(r.bottom, it.top + it.h); }
    else rows.push({ top: it.top, bottom: it.top + it.h, items: [it] });
  }
  const gaps = rows.map((r, i) => (i ? Math.max(0, r.top - rows[i - 1].bottom) : 0));
  // рядок лише з порожніх елементів зникає разом зі своїм відступом згори
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].items.every((it) => it.empty)) { rows.splice(i, 1); gaps.splice(i, 1); if (i === 0 && gaps.length) gaps[0] = 0; }
  }
  if (!rows.length) return;
  // висота назви — за текстом (рядків скільки треба); решта — як у шаблоні
  const measure = () => {
    for (const it of items) it.nh = it.empty ? 0 : it.name ? Math.ceil(it.name.scrollHeight + 1) : it.h;
    rows.forEach((r) => { r.nh = Math.max(...r.items.map((it) => (it.empty ? 0 : it.top - r.top + it.nh))); });
    return rows.reduce((a, r) => a + r.nh, 0);
  };
  let content = measure();
  // не влазить навіть без відступів — зменшуємо шрифт назви
  const names = items.filter((it) => it.name && !it.empty);
  if (content > H && names.length) {
    const sizes = names.map((it) => parseFloat(getComputedStyle(it.name).fontSize));
    for (let k = 0.95; content > H && k > 0.35; k -= 0.05) {
      names.forEach((it, i) => { it.name.style.fontSize = (sizes[i] * k).toFixed(2) + "px"; });
      content = measure();
    }
  }
  let gapSum = gaps.reduce((a, g) => a + g, 0);
  if (content + gapSum > H) { const k = Math.max(0, H - content) / (gapSum || 1); gaps.forEach((g, i) => { gaps[i] = g * k; }); gapSum = Math.max(0, H - content); }
  let y = Math.max(0, (H - content - gapSum) / 2);
  const mm = (px) => (px / PX_MM).toFixed(2) + "mm";
  rows.forEach((r, i) => {
    y += gaps[i];
    for (const it of r.items) {
      it.e.style.top = mm(y + it.top - r.top);
      if (it.name && it.nh !== it.h) { it.e.style.height = mm(it.nh); it.e.firstElementChild.style.height = mm(it.nh); }
    }
    y += r.nh;
  });
}

// HTML етикетки з уже підігнаним шрифтом (і розставленими елементами, якщо ввімкнено автовирівнювання)
// (шрифт Google має бути вже завантажений — fontReady() / useFont(), інакше текст підженеться під запасний)
export function labelHtml(tpl, data) {
  loadFont(tpl.font);
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:-9999px;top:0;visibility:hidden";
  box.innerHTML = `<style>${LABEL_CSS}</style>${renderLabel(tpl, data)}`;
  document.body.append(box);
  fitLabel(box);
  autoLayout(box);
  const html = box.querySelector(".lb").outerHTML;
  box.remove();
  return html;
}
// Сторінка друку: розмір сторінки = розмір етикетки, кожна копія — на своєму аркуші
// напрямок друку (tpl.dir) — етикетка повертається всередині аркуша; аркуш при 90° / 270° — h × w
export function labelsPageHtml(tpl, data, copies) {
  const { width: pw, height: ph } = labelPageSize(tpl);
  const label = labelHtml(tpl, data);
  const one = tpl.dir ? `<div class="page"><div class="page__rot" style="width:${tpl.w}mm;height:${tpl.h}mm;transform:translate(-50%,-50%) rotate(${tpl.dir}deg)">${label}</div></div>` : `<div class="page">${label}</div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title></title>${fontLink(tpl.font)}<style>
    @page{size:${pw}mm ${ph}mm;margin:0}
    html,body{margin:0;padding:0;background:#fff}
    .page{position:relative;width:${pw}mm;height:${ph}mm;overflow:hidden;break-after:page;page-break-after:always}
    .page__rot{position:absolute;left:50%;top:50%}
    .page:last-child{break-after:auto;page-break-after:auto}
    ${LABEL_CSS}
  </style></head><body>${one.repeat(copies)}</body></html>`;
}
// Дані товару для етикетки: + магазин і сьогоднішня дата
export const labelData = (product, shop) => ({ ...product, shop, date: new Date().toLocaleDateString("uk-UA") });
export const SAMPLE_PRODUCT = {
  name: "Кава мелена «Ранок» 250 г", price: "189", old_price: "215", sku: "2000000000017", unit: "шт",
  code: "KV-250", plu: "", uktzed: "0901210000", category: "Кава й чай", supplier: "ТОВ «Кавовий двір»", promo_to: "31.12.2026",
  description: "Арабіка 100 %, середнє обсмаження", params: [["Вага", "250 г"], ["Країна", "Бразилія"]],
};
export { defaultLabel, defaultWeightLabel, labelPageSize };
export const SAMPLE_WEIGHED = { name: "Яблука Голден", price: "45", sku: "2200012012345", unit: "кг", weighed: true, weight: 1.234, total: 55.53 };

// Новий розмір етикетки — вміст підлаштовується сам: положення й розміри елементів масштабуються по ширині й висоті,
// шрифти, відступ від краю й заокруглення рамок — за меншим із двох коефіцієнтів (текст не вилазить за свій блок),
// товщина ліній лишається (вона — у мм принтера). src — шаблон, з якого міняємо (а не проміжні значення під час набору).
export function resizeLabel(src, w, h) {
  const sx = w / src.w, sy = h / src.h, k = Math.min(sx, sy);
  const r = (v) => Math.round(v * 100) / 100;
  return {
    ...src, w, h, pad: r((src.pad ?? 1.5) * k),
    els: src.els.map((e) => ({
      ...e, x: r(e.x * sx), y: r(e.y * sy), w: r(e.w * sx), h: r(e.h * sy),
      ...(e.size != null ? { size: r(e.size * k) } : {}),
      ...(e.radius ? { radius: r(e.radius * k) } : {}),
    })),
  };
}
