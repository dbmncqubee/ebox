// Список у стилі сайту замість системного <select>: у верхньому шарі (поверх таблиць і вікон), з пошуком і діями в рядку.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { useTopLayer } from "../lib/toplayer.js";

// --- Список у стилі сайту (замість системного <select>) ---
let openMenu = null;
const closeOpenMenu = () => { if (!openMenu) return false; openMenu(); openMenu = null; return true; };
// placeholder — текст, поки нічого не обрано (value немає серед options).
// Пункт: {value, label, sub?, icon?, depth? (відступ — дерево категорій), title? (як показати обраний на кнопці), font? (font-family
// напису — список шрифтів: кожен показано ним самим),
// keep? (лишати й під час пошуку — скажімо, «Нова категорія…»), action? {icon, label, onClick} — кнопка праворуч у рядку}.
// search — поле пошуку вгорі списку (довгі списки: категорії, групи)
// wideTo — селектор блоку довкола поля (вікно фільтрів: рядок із сусіднім полем): список завширшки з нього
const MENU_MAX = 420;   // найбільша висота списку, px; менший екран — скільки влазить
// Місце під список — у межах екрана, а не вікна: він у верхньому шарі, тож короткий список видно цілком, без прокрутки
function menuPlace(field, menu) {
  const w = field.getBoundingClientRect();
  const below = window.innerHeight - 16 - w.bottom, above = w.top - 16;
  const up = below < Math.min(menu.scrollHeight, 200) && above > below;
  return { up, max: Math.min(MENU_MAX, Math.max(Math.round(up ? above : below), 120)) };
}
export function Select({ value, onChange, options, ariaLabel, full = false, disabled, id, name, placeholder = "", search = false, wideTo }) {
  const [isOpen, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [up, setUp] = useState(false);
  const [max, setMax] = useState(null);
  const [q, setQ] = useState("");
  const wrap = useRef(null), menu = useRef(null), list = useRef(null), btn = useRef(null), find = useRef(null);
  const needle = q.trim().toLocaleLowerCase("uk");
  const visible = options.filter((o) => !o.hidden && !o.disabled
    && (!needle || o.keep || `${o.title || ""} ${o.label}`.toLocaleLowerCase("uk").includes(needle)));
  const cur = options.find((o) => String(o.value) === String(value));

  const close = () => { setOpen(false); };
  const dismiss = () => { setOpen(false); openMenu = null; };
  const open = () => {
    closeOpenMenu();
    openMenu = close;
    setQ("");
    setOpen(true);
    setActive(Math.max(0, options.filter((o) => !o.hidden && !o.disabled).findIndex((o) => String(o.value) === String(value))));
    if (search) setTimeout(() => find.current?.focus(), 0);
  };
  // поле, під яким відкривається список: саме поле вибору або все поле з ціною й валютою (combo)
  const field = () => wrap.current?.closest(".combo") || wrap.current;
  // Список не вилазить за екран: розгортаємо туди, де більше місця
  useLayoutEffect(() => {
    if (!isOpen || !menu.current) return;
    const p = menuPlace(field(), menu.current);
    setUp(p.up);
    setMax(p.max);
  }, [isOpen]);
  // список — у верхньому шарі: поверх таблиць і вікон
  useTopLayer(menu, field, isOpen, dismiss, [up, max], isOpen && wideTo ? wrap.current?.closest(wideTo)?.offsetWidth || 0 : 0);
  useEffect(() => {
    if (!isOpen) return undefined;
    const onDoc = (e) => { if (!wrap.current?.contains(e.target)) dismiss(); };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [isOpen]);
  useEffect(() => {
    if (isOpen) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, isOpen]);

  const choose = (o) => { if (!o) return; onChange?.(o.value); dismiss(); btn.current?.focus(); };
  const onKey = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) return open();
      setActive((i) => (e.key === "ArrowDown" ? Math.min(i + 1, visible.length - 1) : Math.max(i - 1, 0)));
    } else if ((e.key === "Enter" || e.key === " ") && isOpen) {
      e.preventDefault(); e.stopPropagation(); choose(visible[active]);
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault(); e.stopPropagation(); dismiss();
    } else if (e.key === "Tab") dismiss();
  };
  return (
    <span ref={wrap} className={`combo__select-wrap${full ? " combo__select-wrap--full" : ""}`}>
      <select className="combo__select cs-native" tabIndex={-1} value={value ?? ""} name={name} id={id} aria-label={ariaLabel}
        onChange={(e) => onChange?.(e.target.value)} disabled={disabled}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.sub ? `${o.label} (${o.sub})` : o.label}</option>)}
      </select>
      <button ref={btn} type="button" className="cs-btn" aria-haspopup="listbox" aria-expanded={isOpen} aria-label={ariaLabel || ""}
        disabled={disabled} onClick={() => (isOpen ? dismiss() : open())} onKeyDown={onKey}>
        <span className="cs-btn__label">{cur?.icon && <span className="ms cs-icon" aria-hidden="true">{cur.icon}</span>}{cur ? <span style={cur.font ? { fontFamily: cur.font } : undefined}>{cur.title || cur.label}</span> : <span className="cs-placeholder">{placeholder}</span>}{cur?.sub && !cur.title && <i className="cs-sub">{cur.sub}</i>}</span><span className="ms" aria-hidden="true">expand_more</span>
      </button>
      <div ref={menu} className={`cs-menu${up ? " cs-menu--up" : ""}`} role="listbox" hidden={!isOpen}
        style={max ? { "--cs-max": max + "px" } : undefined}>
        {search && (
          <div className="cs-search">
            <span className="ms" aria-hidden="true">search</span>
            <input ref={find} type="text" value={q} autoComplete="off" spellCheck="false" placeholder={t("search.placeholder_short")} aria-label={t("search.placeholder_short")}
              onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey} onClick={(e) => e.stopPropagation()} />
          </div>
        )}
        <div ref={list} className={`cs-list${visible.some((o) => o.action) ? " cs-list--acts" : ""}`}>
        {visible.map((o, i) => (
          <div key={o.value} className={`cs-option${i === active ? " is-active" : ""}${o.depth && !needle ? " cs-option--sub" : ""}`} role="option"
            style={o.depth && !needle ? { "--depth": o.depth } : undefined}
            aria-selected={String(o.value) === String(value)} onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(o)}>
            <span className="cs-option__label">{o.icon && <span className="ms cs-icon" aria-hidden="true">{o.icon}</span>}<span className="cs-option__text" style={o.font ? { fontFamily: o.font } : undefined}>{needle && o.title ? o.title : o.label}</span></span>
            {/* число (скільки товарів) — праворуч, перед кнопкою дії: в усіх рядках на одному місці */}
            {o.sub && <i className="cs-sub cs-option__sub">{o.sub}</i>}
            <span className="ms cs-check" aria-hidden="true">check</span>
            {/* дія над пунктом (змінити, видалити) — кнопка біля самого правого краю рядка, в усіх рядках на одному місці;
                пункт вона не обирає */}
            {o.action ? (
              <button type="button" className="icon-btn icon-btn--sm cs-act" title={o.action.label} aria-label={o.action.label} data-option-action={o.value}
                onClick={(e) => { e.stopPropagation(); dismiss(); o.action.onClick(); }}><span className="ms">{o.action.icon}</span></button>
            ) : <span className="cs-act-space" aria-hidden="true" />}
          </div>
        ))}
        {!visible.length && <div className="cs-empty">{t("search.nothing")}</div>}
        </div>
      </div>
    </span>
  );
}
// Поле з підказками у стилі EBox (замість системного <datalist>): вписати можна будь-що, список лише підказує.
// options — рядки або {value, label}. Список з'являється, коли поле у фокусі; Enter вибирає лише пункт, обраний стрілками
export function Suggest({ value, onChange, options = [], className = "field__input", onFocus, onBlur, onClick, onKeyDown, ...input }) {
  const [isOpen, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [up, setUp] = useState(false);
  const [max, setMax] = useState(null);
  const field = useRef(null), menu = useRef(null), list = useRef(null);
  const low = (s) => String(s ?? "").trim().toLocaleLowerCase("uk");
  const items = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  const text = low(value);
  // уже вписано готовий пункт — показуємо весь список, щоб можна було обрати інший
  const visible = !text || items.some((o) => low(o.value) === text) ? items : items.filter((o) => low(`${o.value} ${o.label}`).includes(text));
  const show = isOpen && visible.length > 0;
  const close = () => setOpen(false);
  const dismiss = () => { setOpen(false); openMenu = null; };
  const open = () => { if (isOpen) return; closeOpenMenu(); openMenu = close; setActive(-1); setOpen(true); };
  useLayoutEffect(() => {
    if (!show || !menu.current) return;
    const p = menuPlace(field.current, menu.current);
    setUp(p.up);
    setMax(p.max);
  }, [show]);
  useTopLayer(menu, () => field.current, show, dismiss, [up, max]);
  useEffect(() => { if (show && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active, show]);
  const choose = (o) => { onChange?.(o.value); dismiss(); };
  const onKey = (e) => {
    onKeyDown?.(e);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) return open();
      setActive((i) => (e.key === "ArrowDown" ? Math.min(i + 1, visible.length - 1) : Math.max(i - 1, 0)));
    } else if (e.key === "Enter" && show && active >= 0) {
      e.preventDefault(); e.stopPropagation(); choose(visible[active]);
    }
  };
  return (
    <span className="suggest">
      <input ref={field} className={className} role="combobox" aria-expanded={show} aria-autocomplete="list" autoComplete="off" value={value ?? ""} {...input}
        onChange={(e) => { onChange?.(e.target.value); setActive(-1); open(); }}
        onFocus={(e) => { onFocus?.(e); open(); }} onClick={(e) => { onClick?.(e); open(); }}
        onBlur={(e) => { onBlur?.(e); if (isOpen) dismiss(); }} onKeyDown={onKey} />
      <div ref={menu} className={`cs-menu${up ? " cs-menu--up" : ""}`} role="listbox" hidden={!show} style={max ? { "--cs-max": max + "px" } : undefined}>
        <div ref={list} className="cs-list" onMouseDown={(e) => e.preventDefault()}>
          {visible.map((o, i) => (
            <div key={o.value} className={`cs-option${i === active ? " is-active" : ""}`} role="option" aria-selected={low(o.value) === text}
              onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(o)}>
              <span className="cs-option__label"><span className="cs-option__text">{o.label}</span></span>
            </div>
          ))}
        </div>
      </div>
    </span>
  );
}
// Esc закриває спершу відкритий список, а не вікно
if (typeof document !== "undefined") {
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && closeOpenMenu()) { e.preventDefault(); e.stopPropagation(); }
  }, true);
}
