// Одна таблиця для всієї програми (товари, замовлення, клієнти, журнал чеків, документи запасів, перенесення…).
//
// Таблиця — CSS-сітка: шапка закріплена вгорі картки, кожен рядок — та сама сітка колонок, тож колонки рівні в усіх
// рядках. Ширина КАРТКИ (а не вікна) вирішує, що видно: тісніше — колонка з `hide` ховається, а її дані (`under` або
// `render`) переходять у колонку `into` окремим рядочком; колонка з `wrap` переходить другим рядком під рядок (кнопки на
// телефоні). Таблиця з `minWidth` (товари) не ховає нічого: трохи зменшується, далі гортається вбік.
// Телефон (до 640px): кожен рядок — картка: [фото] назва, під нею поля «підпис — значення» в сітці, внизу кнопки
// (cards=false — вимкнути, напр. превʼю таблиці в конструкторі).
//
// columns: [{
//   key, head (підпис; null — лише для читалок через `sr`), w (ширина доріжки сітки: "7rem", "minmax(0,1fr)"…),
//   end (числа — праворуч), align ("l" / "c" / "r" — і шапка, і клітинки; таблиця товарів), cls (клас клітинки), render(r, moved) — вміст,
//   hide (rem: вужче — сховати), into (key колонки, куди перейти), under(r) — що показати там (за замовчуванням render),
//   wrap (rem: вужче — другим рядком під рядок), places (render сам ставить перенесене: moved — масив вузлів),
//   subCls — клас перенесеного рядочка (жирний / курсив колонки в таблиці товарів), cardHide — не показувати в картці (телефон)
// }]
// rows — рядки; rowKey(r); rowProps(r) — {className, …data-атрибути}; onOpen(r) — рядок відкривається (клік, Enter);
// sig(r) — рядок / число, що разом із самим r вирішує, чи перемальовувати рядок (рядки memo; без sig рядки
// перемальовуються разом із таблицею); virtual — малювати лише
// рядки на екрані (тисячі товарів); empty — {icon, text}; footer — під рядками (довантаження); flat — таблиця всередині
// вікна (рядки документа, техкарта): без власної прокрутки й тіні, у тонкій рамці; noHead — без шапки (прев'ю на сайті);
// scrollKey — новий пошук / фільтр: змінився — список гортається на початок (а не лишається десь посередині).
// Вирівнювання: шапка й клітинки кожної таблиці — по центру колонки; ownAlign — як у колонках (end / align) — лише
// таблиця товарів, бо там вирівнювання налаштовує магазин.
import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { scrollerOf, useVirtual } from "../lib/virtual.js";
import { t } from "../lib/i18n.js";
import { photoProps } from "../lib/photos.js";
import { EmptyNote } from "./index.js";
import { usePhone } from "../lib/phone.js";

// Колонка кнопок рядка (n кнопок-іконок): ширина — рівно під кнопки, тож колонка однакова в усіх рядках і таблицях
export const actColumn = (n, render, extra = {}) => ({ key: "act", head: t("table.actions"), end: true, cls: "dt-c--act",
  w: `calc(${n} * var(--dt-btn) + ${Math.max(0, n - 1)} * 0.5rem + 0.625rem + var(--pad))`, render, ...extra, sr: undefined });

// Клітинка «товар»: [мініатюра] назва (до двох рядків, повна — у підказці), під нею сірим — артикул чи інше.
// thumb: адреса фото, "" — сіра заглушка, undefined — без мініатюри. Одна на всі таблиці.
export const ItemCell = ({ name, sub, thumb }) => (
  <span className="dt-item">
    {thumb !== undefined && <span className="thumb">{thumb ? <img {...photoProps(thumb)} alt="" loading="lazy" decoding="async" /> : <span className="ms">image</span>}</span>}
    <span className="min-w-0"><span className="dt-name" title={name}>{name}</span>{sub && <span className="dt-sub">{sub}</span>}</span>
  </span>
);

// вирівнювання колонки — і в шапці, і в клітинках. Усі таблиці — по центру колонки; лише таблиця товарів (і її превью
// у «Вигляді товарів») — як налаштовано в магазині (ownAlign): end / "r" — праворуч, "c" — по центру, інакше — ліворуч
const alignCls = (c, own) => (!own ? " dt-c--center" : c.end || c.align === "r" ? " dt-c--end" : c.align === "c" ? " dt-c--center" : "");

// розмір rem у px — один раз (getComputedStyle на кожну зміну ширини змушував браузер перераховувати стилі всієї сторінки)
let remPx = 0;
const rem = () => (remPx ||= parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);

// Розкладка за шириною картки: які колонки в сітці, які переїхали в іншу (into), які — другим рядком (wrap)
const CARD_LAY = { shown: [], moved: {}, wrapped: [], cards: true, key: "cards" };
function layoutFor(columns, width) {
  const shown = [], moved = {}, wrapped = [];
  for (const c of columns) {
    if (c.hide && width < c.hide) { if (c.into) (moved[c.into] ||= []).push(c.key); continue; }
    if (c.wrap && width < c.wrap) { wrapped.push(c.key); continue; }
    shown.push(c.key);
  }
  return { shown, moved, wrapped, key: `${shown.join()}|${JSON.stringify(moved)}|${wrapped.join()}` };
}

// minWidth (rem) — таблиця, що нічого не ховає (товари): вужче за minWidth — вона трохи зменшується (текст і колонки,
// змінна --dt-k, не менше shrink), а якщо й так не влазить — усі колонки лишаються, таблиця гортається вбік у своїй картці
export function DataTable({ label, columns, rows, rowKey = (r) => r.id, rowProps, onOpen, sig, virtual = false, estimate = 56,
  empty, footer, flat = false, noHead = false, scrollKey, className = "", minWidth = 0, shrink = 0.85, ownAlign = false, style, cards: cardsOk = true, ...rest }) {
  const wrap = useRef(null);
  const cards = usePhone() && cardsOk && !noHead;
  const [lay, setLay] = useState(() => layoutFor(columns, Infinity));
  const [k, setK] = useState(1);
  // колонки й обробники — через ref: нові функції на кожне перемальовування сторінки не перемальовують сотні рядків
  const cols = useRef(columns), open = useRef(onOpen), props = useRef(rowProps);
  cols.current = columns; open.current = onOpen; props.current = rowProps;
  // прогорнули — під шапкою тінь (data-scrolled): видно, що рядки йдуть під шапку, а не крізь неї
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const on = () => { const v = el.scrollTop > 0; if (v !== el.hasAttribute("data-scrolled")) el.toggleAttribute("data-scrolled", v); };
    on();
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, []);
  // Під шапкою не лишається обрізаного рядка: колесо миші гортає плавно рівно на цілі рядки (без scroll-snap — той смикав колесо),
  // а після тачпада чи перетягування повзунка верхній рядок м'яко дотягується до межі
  useEffect(() => {
    const el = wrap.current;
    if (!el || flat || cards) return undefined;
    let goal = null, timer = 0;
    const max = () => el.scrollHeight - el.clientHeight;
    // межі рядків у координатах прокрутки: рядок стоїть одразу під шапкою
    const edges = () => {
      const head = el.querySelector(".dt__head")?.offsetHeight || 0;
      return [...el.querySelectorAll(".dt__row")].map((r) => r.offsetTop - head);
    };
    const go = (to) => {
      goal = to;
      clearTimeout(timer);
      timer = setTimeout(() => { goal = null; }, 600);
      el.scrollTo({ top: to, behavior: "smooth" });
    };
    const wheel = (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || max() <= 0) return;
      const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * el.clientHeight : e.deltaY;
      if (e.deltaMode === 0 && Math.abs(px) < 50) return;            // тачпад — як є, вирівняє scrollend
      const from = goal ?? el.scrollTop, end = max();
      if ((px < 0 && from <= 0) || (px > 0 && from >= end - 1)) return;
      e.preventDefault();
      const want = from + px;
      const ahead = edges().filter((y) => (px > 0 ? y > from + 1 : y < from - 1) && y >= 0 && y <= end);
      const to = ahead.length ? ahead.reduce((a, y) => (Math.abs(y - want) < Math.abs(a - want) ? y : a)) : px > 0 ? end : 0;
      go(Math.max(0, Math.min(end, to)));
    };
    const settle = () => {
      if (goal != null) { goal = null; return; }
      const top = el.scrollTop, end = max();
      if (top <= 0 || top >= end - 1) return;
      const list = edges();
      const near = list.reduce((a, y) => (Math.abs(y - top) < Math.abs(a - top) ? y : a), 0);
      if (Math.abs(near - top) > 1) go(Math.max(0, Math.min(end, near)));
    };
    // унизу — запас до межі рядка (менше за рядок), щоб і в самому кінці верхній рядок стояв цілим під шапкою
    let tail = 0;
    const fitTail = () => {
      const end0 = el.scrollHeight - tail - el.clientHeight;
      const edge = end0 > 0 ? edges().find((y) => y >= end0 - 0.5) : undefined;
      const next = end0 <= 0 ? 0 : edge == null ? tail : Math.max(0, Math.round(edge - end0));
      if (next !== tail) { tail = next; el.style.setProperty("--dt-tail", `${tail}px`); }
    };
    const ro = new ResizeObserver(fitTail);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    const wheelFit = (e) => { fitTail(); wheel(e); };
    el.addEventListener("wheel", wheelFit, { passive: false });
    el.addEventListener("scrollend", settle);
    return () => { ro.disconnect(); el.removeEventListener("wheel", wheelFit); el.removeEventListener("scrollend", settle); clearTimeout(timer); };
  }, [flat, cards]);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    // ширину дає сам ResizeObserver (без окремого вимірювання — воно змушувало браузер перераховувати розкладку)
    const fit = (width) => {
      const w = width / rem();
      setLay((cur) => { const next = layoutFor(cols.current, w); return next.key === cur.key ? cur : next; });
      // масштаб кроком 1 % — щоб дрібні зміни ширини не перемальовували таблицю
      setK(minWidth ? Math.max(shrink, Math.min(1, Math.floor((w / minWidth) * 100) / 100)) : 1);
    };
    // data-scroll — є повзунок: шапка не доходить до краю картки, рамку там не малює
    const ro = new ResizeObserver((entries) => {
      const self = entries.find((x) => x.target === el);
      if (self) fit(self.contentRect.width);
      el.toggleAttribute("data-scroll", el.scrollHeight > el.clientHeight + 1);
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
    // заново — коли змінились колонки, межі ховання чи потрібна ширина (таблиця товарів: колонки з налаштувань)
  }, [columns.map((c) => `${c.key}:${c.hide || ""}:${c.wrap || ""}`).join(), minWidth, shrink]); // eslint-disable-line react-hooks/exhaustive-deps
  useTopOn(scrollKey, wrap);
  const byKey = Object.fromEntries(columns.map((c) => [c.key, c]));
  const shown = lay.shown.map((k) => byKey[k]).filter(Boolean);
  const rowLay = cards ? CARD_LAY : lay;
  // сторінка зі 100 рядків (товари Prom) теж лише видимими: 100 свіжих рядків — понад 0,1 с першої розкладки
  const v = useVirtual(virtual ? rows : [], { estimate, min: 40 });
  const list = virtual ? v.list : rows;
  const tracks = shown.map((c) => c.w || "auto").join(" ");
  // другий рядок (wrap) — від першої «широкої» колонки (назви) до кінця
  const from = Math.max(1, shown.findIndex((c) => /fr/.test(c.w || "")) + 1);
  return (
    <section ref={wrap} className={`dt ${flat ? "dt--flat" : "card"}${noHead ? " dt--nohead" : ""}${cards ? " dt--cards" : ""} ${className}`} style={minWidth && !cards ? { ...style, "--dt-k": k } : style} {...rest}>
      <div role="table" aria-label={label} className="dt__grid"
        style={{ "--dt-cols": tracks, "--dt-wrap": from, ...(minWidth && !cards ? { minWidth: `calc(${minWidth}rem * var(--dt-k, 1))` } : {}) }}>
        <div role="row" className="dt__head" hidden={noHead || cards}>
          {shown.map((c) => (
            <span key={c.key} role="columnheader" className={`dt-c${c.key === "act" ? " dt-c--center dt-c--acthead" : alignCls(c, ownAlign)}`}>
              {c.sr ? <span className="sr-only">{c.sr}</span> : c.head}
            </span>
          ))}
        </div>
        <div role="rowgroup" ref={virtual ? v.anchor : undefined}>
          {virtual && v.top > 0 && <div className="virt-gap" aria-hidden="true" style={{ height: v.top }} />}
          {list.map((r) => (
            <Row key={rowKey(r)} r={r} lay={rowLay} cols={cols} open={open} props={props} sig={sig ? sig(r) : NaN} own={ownAlign}
              clickable={!!onOpen} measure={virtual ? v.measure : null} id={rowKey(r)} />
          ))}
          {virtual && v.bottom > 0 && <div className="virt-gap" aria-hidden="true" style={{ height: v.bottom }} />}
        </div>
      </div>
      {empty && !rows.length && <EmptyNote icon={empty.icon} big>{empty.text}</EmptyNote>}
      {footer}
    </section>
  );
}

// key змінився (новий пошук, фільтр) — те, що гортається довкола el, — на початок
export function useTopOn(key, el) {
  const was = useRef(key);
  useLayoutEffect(() => {
    if (was.current === key) return;
    was.current = key;
    const sc = scrollerOf(el.current, true);
    if (sc && sc.scrollTop > 0) sc.scrollTop = 0;
  }, [key, el]);
}

const Row = memo(function Row({ r, lay, cols, open, props, clickable, measure, id, own }) {
  const byKey = Object.fromEntries(cols.current.map((c) => [c.key, c]));
  const p = props.current?.(r) || {};
  const { className = "", ...attrs } = p;
  // колонки щойно змінились, а розкладка ще стара (наступний кадр її перерахує) — ключів, яких уже немає, не малюємо
  const moved = (key) => (lay.moved[key] || []).filter((k) => byKey[k]).map((k) => {
    const c = byKey[k];
    return c.subCls ? <span key={k} className={c.subCls}>{(c.under || c.render)(r)}</span> : <Fragment key={k}>{(c.under || c.render)(r)}</Fragment>;
  });
  const cell = (c, extra = "", labelled = false) => {
    const m = moved(c.key);
    return (
      <div key={c.key} role="cell" data-col={c.key} data-label={labelled && typeof c.head === "string" && c.head ? c.head : undefined} className={`dt-c${alignCls(c, own)}${c.cls ? " " + c.cls : ""}${extra}`}>
        {c.places ? c.render(r, m) : <>{c.render(r, m)}{m.length > 0 && <span className="dt-moved">{m}</span>}</>}
      </div>
    );
  };
  const go = clickable ? () => open.current?.(r) : undefined;
  const rowAttrs = { ref: measure ? measure(id) : undefined, tabIndex: clickable ? 0 : undefined, onClick: go,
    onKeyDown: clickable ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) go(); } : undefined, ...attrs };
  if (lay.cards) {
    // картка: [фото] головна колонка (назва — перша гумова, «fr») · решта полів з підписами · кнопки
    const all = cols.current;
    const photo = all.find((c) => c.key === "photo");
    const act = all.find((c) => c.key === "act");
    const main = all.find((c) => c !== photo && c !== act && (c.places || /fr/.test(c.w || ""))) || all.find((c) => c !== photo && c !== act);
    const rest = all.filter((c) => c !== photo && c !== act && c !== main && !c.cardHide);
    return (
      <div role="row" className={`dt__row dt__row--card${clickable ? " dt__row--click" : ""}${className ? " " + className : ""}`} {...rowAttrs}>
        <div className="dt-card__head">{photo && cell(photo)}{main && cell(main)}</div>
        {rest.length > 0 && <div className="dt-card__fields">{rest.map((c) => cell(c, " dt-c--field", true))}</div>}
        {act && cell(act)}
      </div>
    );
  }
  return (
    <div role="row" ref={measure ? measure(id) : undefined} className={`dt__row${clickable ? " dt__row--click" : ""}${lay.wrapped.length ? " dt__row--wrap" : ""}${className ? " " + className : ""}`}
      tabIndex={clickable ? 0 : undefined} onClick={go} onKeyDown={clickable ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) go(); } : undefined} {...attrs}>
      {lay.shown.filter((k) => byKey[k]).map((k) => cell(byKey[k]))}
      {lay.wrapped.filter((k) => byKey[k]).map((k) => cell(byKey[k], " dt-c--wrap"))}
    </div>
  );
}, (a, b) => a.r === b.r && a.lay === b.lay && a.sig === b.sig && a.clickable === b.clickable && a.measure === b.measure && a.own === b.own);
