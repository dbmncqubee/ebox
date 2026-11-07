// Випадний список — у верхньому шарі браузера (Popover API): завжди поверх таблиць, липких шапок і вікон і не обрізається
// рамкою, що гортається. Є поле (anchor) — список рівно під ним (або над ним) і точно тієї самої ширини, без зсуву
// вліво чи вправо; розгорнутий угору — прив'язаний низом, щоб при фільтрі не відривався від поля.
// Без поля — на тому місці, що дають стилі (міряємо й «пришпилюємо»).
// Гортання поза списком чи зміна розміру вікна — список закривається (onLost), щоб не висів окремо від поля.
import { useEffect, useLayoutEffect } from "react";

const SUPPORTED = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;
const PINNED = ["position", "inset", "margin", "top", "bottom", "left", "width", "minWidth", "maxWidth"];

// ref — список; anchor() — поле, біля якого він відкривається (null — місце зі стилів); deps — що змінює місце списку (угору / вниз, висота)
// minWidth — не вужче (px): список знайдених товарів біля вузького поля в рядку таблиці; тоді — від лівого краю поля,
// а не влазить у вікно — від правого
export function useTopLayer(ref, anchor, open, onLost, deps = [], minWidth = 0) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el || !SUPPORTED) return undefined;
    const r = el.getBoundingClientRect(), a = anchor?.()?.getBoundingClientRect();
    const up = a && r.bottom <= a.top + 1;
    const GAP = 4;
    // ширина — рівно поля (відсоткові min / max у стилях у верхньому шарі рахувались би від усього вікна)
    const width = Math.max(a ? a.width : r.width, minWidth);
    let left = a ? a.left : r.left;
    if (a && left + width > window.innerWidth - 8) left = Math.max(8, a.right - width);
    el.setAttribute("popover", "manual");
    Object.assign(el.style, { position: "fixed", inset: "auto", margin: "0", left: `${left}px`,
      width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px`,
      ...(up ? { bottom: `${window.innerHeight - (a ? a.top - GAP : r.bottom)}px` } : { top: `${a ? a.bottom + GAP : r.top}px` }) });
    try { el.showPopover(); } catch { /* уже показано */ }
    return () => {
      try { el.hidePopover(); } catch { /* уже сховано */ }
      el.removeAttribute("popover");
      for (const k of PINNED) el.style[k] = "";
    };
  }, [open, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !onLost) return undefined;
    const lost = (e) => { if (e.type === "resize" || !ref.current?.contains(e.target)) onLost(); };
    window.addEventListener("scroll", lost, true);
    window.addEventListener("resize", lost);
    return () => { window.removeEventListener("scroll", lost, true); window.removeEventListener("resize", lost); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}
