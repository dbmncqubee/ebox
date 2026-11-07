// Ширина бічної панелі — тягнути за край (як у Claude).
// Ширина — CSS-змінна --sidebar-w на .app, не успадковується (@property у styles/components/shell.css): зміна
// перераховує стилі лише цього елемента, а не всіх тисяч рядків таблиці; React під час перетягування не перемальовується.
// Запам'ятовується на цьому комп'ютері; подвійний клік по краю — повернути як було.
import { useCallback } from "react";
import { local } from "./storage.js";

export const PANES = {
  sidebar: { key: "ebox:sidebar-w", prop: "--sidebar-w", min: 220, max: 440, side: "right", host: ".app" },
};
const root = () => document.documentElement;
const host = (p) => document.querySelector(p.host);
const CENTER_MIN = 480;     // середній частині (товари) — не менше
const limit = (p, px) => Math.round(Math.max(p.min, Math.min(px, p.max, window.innerWidth - CENTER_MIN)));

export function applySavedWidths() {
  for (const p of Object.values(PANES)) {
    const v = Number(local.get(p.key));
    if (v) host(p)?.style.setProperty(p.prop, limit(p, v) + "px");
  }
}

// Обробники для ручки: pane — "sidebar", target — елемент, чию ширину міряємо на старті
export function useResizer(pane) {
  const p = PANES[pane];
  const onPointerDown = useCallback((e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const rect = e.currentTarget.parentElement.getBoundingClientRect();
    const startX = e.clientX, startW = rect.width;
    const html = root(), box = host(p);
    html.classList.add("is-resizing");
    // під час перетягування — прозорий шар на весь екран: курсор «↔» усюди й текст не виділяється
    // (а не правило на всі елементи — його перерахунок на великій таблиці і є тим самим гальмуванням)
    const shield = document.createElement("div");
    shield.className = "resize-shield";
    document.body.append(shield);
    let w = startW, frame = 0, lastX = startX;
    // не частіше за кадр екрана: кожна зміна ширини перемальовує сторінку
    const move = (ev) => {
      lastX = ev.clientX;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const dx = lastX - startX;
        w = limit(p, p.side === "right" ? startW + dx : startW - dx);
        box.style.setProperty(p.prop, w + "px");
      });
    };
    const up = () => {
      if (frame) cancelAnimationFrame(frame);
      shield.remove();
      html.classList.remove("is-resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      local.set(p.key, w);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }, [p]);
  const onDoubleClick = useCallback(() => {
    host(p)?.style.removeProperty(p.prop);
    local.set(p.key, null);
  }, [p]);
  // клавіатура: стрілки — на 16 px
  const onKeyDown = useCallback((e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const cur = e.currentTarget.parentElement.getBoundingClientRect().width;
    const grow = (e.key === "ArrowRight") === (p.side === "right");
    const w = limit(p, cur + (grow ? 16 : -16));
    host(p)?.style.setProperty(p.prop, w + "px");
    local.set(p.key, w);
  }, [p]);
  return { onPointerDown, onDoubleClick, onKeyDown };
}
