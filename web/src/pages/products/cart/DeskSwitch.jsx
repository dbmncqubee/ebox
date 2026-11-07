import { useEffect, useRef, useState } from "react";
import { t } from "../../../lib/i18n.js";
import { MAX_DESKS } from "./CartModal.jsx";
import { useTopLayer } from "../../../lib/toplayer.js";

// Кнопка кошика зі стрілкою: стрілка — список столів поверх усього, обраний — з галочкою, у кожного — скільки
// позицій; унизу — «Новий стіл», поки їх менше 6 (і коли стіл один — так другий покупець з'являється одним натиском).
// На телефоні тісно: лишається одна кнопка «Стіл N · стрілка», а «Показати кошик» — перший пункт списку
export function DeskSwitch({ info, disabled, canOpen, onOpen, onPick, onAdd, children }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null), menu = useRef(null);
  useTopLayer(menu, () => wrap.current, open, () => setOpen(false), [info.list.length], 208);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!wrap.current?.contains(e.target) && !menu.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); wrap.current?.querySelector(".cart-split__more")?.focus(); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc, true); };
  }, [open]);
  useEffect(() => { if (open) menu.current?.querySelector('[aria-checked="true"]')?.focus(); }, [open]);
  const pick = (fn) => { fn(); setOpen(false); };
  // стрілки вгору / вниз — між пунктами списку
  const moveFocus = (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...menu.current.querySelectorAll("button")], i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const off = disabled || info.busy;
  const list = info.list.length ? info.list : [{ n: 1, count: info.n }];   // кошик ще вантажиться — один стіл
  return (
    <div ref={wrap} className={`cart-split${open ? " is-open" : ""}`}>
      {children}
      <button type="button" className="icon-btn cart-split__more" data-desk-menu disabled={off} aria-haspopup="menu" aria-expanded={open}
        title={t("desk.pick")} aria-label={t("desk.pick")} onClick={() => setOpen((o) => !o)}>
        <span className="cart-split__num">{t("desk.word")} {info.desk}</span>
        <span className="ms cart-split__arrow">{open ? "expand_less" : "expand_more"}</span>
        {info.n > 0 && <span className="cart-btn__badge cart-split__badge">{info.n > 99 ? "99+" : info.n}</span>}</button>
      <div ref={menu} className="cs-menu desk-menu" role="menu" aria-label={t("desk.pick")} hidden={!open} onKeyDown={moveFocus}>
        <button type="button" role="menuitem" className="cs-option desk-menu__item desk-menu__open" disabled={!canOpen} onClick={() => pick(onOpen)}>
          <span className="cs-option__label"><span className="ms cs-icon">shopping_cart</span><span className="cs-option__text">{t("cart.show")}</span></span>
          {info.n > 0 && <span className="desks__count">{info.n}</span>}
        </button>
        {list.map((d) => (
          <button key={d.n} type="button" role="menuitemradio" aria-checked={d.n === info.desk} className="cs-option desk-menu__item" data-desk-pick={d.n}
            onClick={() => pick(() => onPick(d.n))}>
            <span className="cs-option__label"><span className="ms cs-icon">{d.count ? "shopping_basket" : "person"}</span><span className="cs-option__text">{t("desk.word")} {d.n}</span></span>
            {d.count > 0 && <span className="desks__count">{d.count}</span>}
          </button>
        ))}
        {list.length < MAX_DESKS && (
          <button type="button" role="menuitem" className="cs-option desk-menu__item desk-menu__add" data-desk-menu-add onClick={() => pick(onAdd)}>
            <span className="cs-option__label"><span className="ms cs-icon">add</span><span className="cs-option__text">{t("desk.new")}</span></span>
          </button>
        )}
      </div>
    </div>
  );
}
