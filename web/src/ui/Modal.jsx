// Вікно (<dialog>): шапка, прокрутка вмісту, кнопки внизу; бічні вкладки (SideNav); загальне «Підтвердити»;
// Once — вікно з окремого файлу монтується, коли його вперше відкрили.
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../lib/i18n.js";
import { norm } from "../lib/format.js";
import { useApp, reduceMotion } from "../app/state.jsx";
import { SearchInput } from "./fields.jsx";
import { usePhone } from "../lib/phone.js";
import { EmptyNote } from "./feedback.jsx";

// --- Поки відкрите вікно, сторінка за ним не прокручується ---
// Гортатися може і вся сторінка (телефон, планшет — документ), і .page-scroll (ПК) — блокуємо обидва, що з них гортається.
// Документ — через position: fixed у body (iOS не зважає на overflow: hidden у html), позицію відновлюємо після закриття.
const docScrolls = () => document.scrollingElement.scrollHeight > window.innerHeight + 1;
function lockScroll() {
  const el = document.querySelector(".page-scroll");
  if (el && !el.dataset.scrollLock && el.scrollHeight > el.clientHeight) {
    el.dataset.scrollLock = String(el.scrollTop);
    el.style.overflowY = "hidden";
  }
  if (document.body.dataset.scrollLock || !docScrolls()) return;
  const y = window.scrollY;
  document.body.dataset.scrollLock = String(y);
  Object.assign(document.body.style, { position: "fixed", top: `${-y}px`, left: "0", right: "0", width: "100%" });
}
function unlockScroll() {
  if (document.querySelector("dialog.modal[open]")) return;
  const el = document.querySelector(".page-scroll[data-scroll-lock]");
  if (el) {
    const y = Number(el.dataset.scrollLock);
    delete el.dataset.scrollLock;
    el.style.removeProperty("overflow-y");
    el.scrollTop = y;
  }
  if (!document.body.dataset.scrollLock) return;
  const y = Number(document.body.dataset.scrollLock);
  delete document.body.dataset.scrollLock;
  ["position", "top", "left", "right", "width"].forEach((k) => document.body.style.removeProperty(k));
  window.scrollTo({ top: y, left: 0, behavior: "instant" });
}

// --- Кнопка, що відкрила вікно, підсвічена, поки вікно відкрите (data-opener; стиль — buttons.css) ---
// Запам'ятовуємо останню натиснуту кнопку (мишею, пальцем чи Enter): вікно, що відкрилося одразу після неї, — від неї.
// Вікно відкрилося само (сповіщення, таймер) — нічого не підсвічуємо. Кілька вікон від однієї кнопки — лічильник.
let lastPress = { el: null, at: 0 };
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("button, a[href], [role=button], label.btn");
    if (b) lastPress = { el: b, at: Date.now() };
  }, true);
}
function markOpener(dialog) {
  const el = lastPress.el;
  // 3 с — вікно могло довантажуватись (налаштування, допомога); одне натискання — одне вікно
  if (!el || Date.now() - lastPress.at > 3000 || !el.isConnected || dialog.contains(el)) return null;
  lastPress = { el: null, at: 0 };
  el.dataset.opener = String((Number(el.dataset.opener) || 0) + 1);
  return el;
}
function unmarkOpener(el) {
  if (!el) return;
  const n = (Number(el.dataset.opener) || 1) - 1;
  if (n > 0) el.dataset.opener = String(n); else delete el.dataset.opener;
}

// Вікна, які без підписки можна лише переглядати (поля заблоковано, кнопки збереження сховано)
export function Modal({ open, onClose, id, className = "", title, titleId, sub, headerActions, footer, footerClass = "",
  children, as: Panel = "div", panelClass = "", panelProps = {}, selfScroll = false, ro = false, noEsc = false, onShown, header, side, inline = false }) {
  const ref = useRef(null);
  const opener = useRef(null);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      lockScroll();
      d.classList.remove("is-closing");
      d.showModal();
      opener.current = markOpener(d);
      // фокус — у потрібне поле, інакше на саме вікно (а не на першу кнопку — щоб без зайвої рамки фокусу)
      (d.querySelector("[data-autofocus]") || d.querySelector(".field__input:not([readonly]):not([disabled])") || d).focus({ preventScroll: true });
      onShown?.(d);
    } else if (!open && d.open) {
      unmarkOpener(opener.current); opener.current = null;
      const finish = () => { d.classList.remove("is-closing"); if (d.open) d.close(); unlockScroll(); };
      if (reduceMotion) finish();
      else {
        let done = false;
        const once = () => { if (!done) { done = true; finish(); } };
        d.classList.add("is-closing");
        d.addEventListener("animationend", once, { once: true });
        setTimeout(once, 250);
      }
    }
  }, [open, mounted]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { const d = ref.current; if (d?.open) d.close(); unlockScroll(); unmarkOpener(opener.current); opener.current = null; }, []);

  // «Лише перегляд»: блокуємо поля, поки вікно відкрите
  useEffect(() => {
    const d = ref.current;
    if (!d || !open) return undefined;
    // пошук у боковій панелі вкладок лишається робочим і в режимі «лише перегляд»
    const els = ro ? [...d.querySelectorAll("input, select, textarea")].filter((el) => !el.disabled && el.type !== "hidden" && !el.closest(".modal__side")) : [];
    els.forEach((el) => { el.disabled = true; });
    return () => els.forEach((el) => { el.disabled = false; });
  }, [ro, open]);

  if (!mounted && !inline) return null;
  // Esc закриває лише верхнє вікно: подія вкладеного вікна «спливає» в React-дереві до батьківського — її ігноруємо
  const onCancel = (e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); if (!noEsc) onClose?.(); };
  const hid = titleId || (id ? id + "-title" : undefined);
  const h2 = <h2 className="modal__title" id={hid}>{title}</h2>;
  // inline — те саме вікно, вбудоване в сторінку (кошик праворуч на «Продажі»): без затемнення й без хрестика
  const close = inline ? null : <CloseBtn onClick={onClose} />;
  const main = (
    <>
      {header !== undefined ? header : (
        <header className="modal__header">
          {sub !== undefined ? <div>{h2}<p className="modal__sub">{sub}</p></div> : h2}
          {headerActions ? <div className="modal__header-actions">{headerActions}{close}</div> : close}
        </header>
      )}
      {selfScroll ? children : <div className="modal__scroll">{children}</div>}
      {footer && <footer className={`modal__footer ${footerClass}`}>{footer}</footer>}
    </>
  );
  if (inline) return (
    <section id={id} className={`modal-inline ${className}`} aria-labelledby={hid}>
      <Panel className={`modal__panel ${panelClass}`} {...panelProps}>{main}</Panel>
    </section>
  );
  // side — бічна панель вкладок (<SideNav>): зліва пошук і вкладки, справа шапка, вміст і кнопки
  return (
    <dialog ref={ref} id={id} tabIndex={-1} className={`modal ${className}${side ? " modal--side" : ""}${ro ? " is-ro" : ""}`} aria-labelledby={hid} onCancel={onCancel}>
      <Panel className={`modal__panel${side ? " modal__panel--side" : ""} ${panelClass}`} {...panelProps}>
        {side ? <>{side}<div className="modal__main">{main}</div></> : main}
      </Panel>
    </dialog>
  );
}

// --- Вкладки вікна — вертикально зліва, з пошуком (як у налаштуваннях Discord / Claude) ---
// items: [{ key, label, icon | num, done?, group?, keywords?, hits? }]; group — підпис над групою (без нього — label усього списку);
// done — пройдений крок (номер замінюється галочкою).
// hits: [{ label, sub, keywords }] — що є всередині вкладки: пошук знаходить і їх, показує під вкладкою,
//   клік — onChange(key, sub): відкрити вкладку й прокрутити до блоку data-sub (revealSub).
// head / foot — блок угорі (картка користувача) і внизу (вихід).
// Телефон: замість рядка вкладок, який треба гортати вбік, — одна кнопка «поточна вкладка ▾» (з номером «3 / 13»);
// натиснули — знизу виїжджає список усіх вкладок з групами й пошуком, а в самому низу — foot («Вийти», «Видалити магазин»).
// 3 вкладки й менше — «таблетки» в рядок, як були.
// кожне слово запиту має бути в тексті (порядок не важливий): «етик конс» знайде «Конструктор етикеток»
const hasAll = (words, text) => { const s = norm(text); return words.every((w) => s.includes(w)); };
export function SideNav({ items, value, onChange, label, head, foot, search = true }) {
  const [q, setQ] = useState("");
  const phone = usePhone();
  const [pick, setPick] = useState(false);
  const list = useRef(null);
  const words = norm(q.trim()).split(/\s+/).filter(Boolean);
  const shown = !words.length ? items : items.map((it) => {
    const own = `${it.label} ${it.group || ""} ${it.keywords || ""}`;
    // знахідка всередині: збігається сама або разом із назвою вкладки («друк ширина»), але хоч одне слово — з неї самої
    const found = (it.hits || []).filter((h) => {
      const txt = `${h.label} ${h.keywords || ""}`;
      return hasAll(words, `${txt} ${it.label}`) && words.some((w) => norm(txt).includes(w));
    });
    return hasAll(words, own) || found.length ? { ...it, found } : null;
  }).filter(Boolean);
  // обрана вкладка завжди видна в списку (на телефоні він гортається вбік)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [value]);
  const focusTab = (key) => setTimeout(() => list.current?.querySelector(`[data-tab="${CSS.escape(String(key))}"]`)?.focus(), 0);
  const go = (key) => { onChange(key); focusTab(key); };
  const onKey = (e) => {
    const i = shown.findIndex((it) => it.key === value);
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    const next = step ? shown[(Math.max(i, 0) + step + shown.length) % shown.length]
      : e.key === "Home" ? shown[0] : e.key === "End" ? shown[shown.length - 1] : null;
    if (next) { e.preventDefault(); go(next.key); }
  };
  const onSearchKey = (e) => {
    if (e.key === "Enter" && shown[0]) { e.preventDefault(); onChange(shown[0].key, shown[0].found?.[0]?.sub); focusTab(shown[0].key); }
    else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); }
    else if (e.key === "ArrowDown" && shown[0]) { e.preventDefault(); focusTab((shown.find((it) => it.key === value) || shown[0]).key); }
  };
  const roving = shown.some((x) => x.key === value) ? value : shown[0]?.key;
  let group;
  if (phone && items.length > 3) {
    const at = Math.max(0, items.findIndex((it) => it.key === value));
    const cur = items[at] || {};
    const choose = (key, sub) => { setPick(false); setQ(""); onChange(key, sub); };
    const mark = (it) => (it.num != null ? <span className="side-nav__num">{it.done ? <span className="ms">check</span> : it.num}</span> : <span className="ms">{it.icon}</span>);
    let g2;
    return (
      <aside className="modal__side modal__side--pick">
        <button type="button" className="side-pick" aria-haspopup="dialog" aria-expanded={pick} onClick={() => setPick(true)}>
          {mark(cur)}
          <span className="side-pick__label">{cur.label}</span>
          <span className="side-pick__count">{at + 1} / {items.length}</span>
          <span className="ms side-pick__chev">expand_more</span>
        </button>
        <Modal open={pick} onClose={() => { setPick(false); setQ(""); }} className="modal--sheet side-sheet" title={label}>
          {search && <SearchInput placeholder={t("side.search")} value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) { e.preventDefault(); choose(shown[0].key, shown[0].found?.[0]?.sub); } }} />}
          <div className="side-sheet__list" role="list">
            {shown.map((it) => {
              const g = it.group;
              const headEl = g && g !== g2 ? <p key={`g-${g}`} className="side-sheet__group">{g}</p> : null;
              g2 = g;
              return [headEl,
                <button key={it.key} type="button" className={`side-sheet__item${it.key === value ? " is-active" : ""}`} aria-current={it.key === value ? "true" : undefined}
                  onClick={() => choose(it.key)}>
                  {mark(it)}<span className="side-sheet__label">{it.label}</span>
                  {it.key === value && <span className="ms side-sheet__check">check</span>}
                </button>,
                ...(it.found || []).map((h) => (
                  <button key={`${it.key}-${h.label}`} type="button" className="side-sheet__item side-sheet__item--hit" onClick={() => choose(it.key, h.sub)}>
                    <span className="ms">subdirectory_arrow_right</span><span className="side-sheet__label">{h.label}</span>
                  </button>
                ))];
            })}
            {!shown.length && <EmptyNote icon="search_off">{t("search.nothing")}</EmptyNote>}
          </div>
          {/* «Вийти», «Видалити магазин» — у самому низу списку вкладок, окремо від них */}
          {foot && <div className="side-sheet__foot" onClickCapture={() => setPick(false)}>{foot}</div>}
        </Modal>
      </aside>
    );
  }
  return (
    <aside className="modal__side">
      {head}
      {search && (
        <SearchInput as="label" className="side-nav__search" placeholder={t("side.search")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} />
      )}
      <div className="side-nav" role="tablist" aria-orientation="vertical" aria-label={label} ref={list} onKeyDown={onKey}>
        {shown.map((it) => {
          const g = it.group ?? label;
          const head = g && g !== group ? <p key={`g-${g}`} className="side-nav__group" role="presentation">{g}</p> : null;
          group = g;
          return [head,
            <button key={it.key} type="button" role="tab" className={`side-nav__item${it.done ? " is-done" : ""}`} data-tab={it.key} aria-selected={it.key === value}
              tabIndex={it.key === roving ? 0 : -1} onClick={() => onChange(it.key)}>
              {it.num != null ? <span className="side-nav__num">{it.done ? <span className="ms">check</span> : it.num}</span> : <span className="ms">{it.icon}</span>}
              <span className="side-nav__label">{it.label}</span>
            </button>,
            ...(it.found || []).map((h) => (
              <button key={`${it.key}-${h.label}`} type="button" className="side-nav__hit" tabIndex={-1} onClick={() => onChange(it.key, h.sub)}>
                <span className="ms" aria-hidden="true">subdirectory_arrow_right</span><span>{h.label}</span>
              </button>
            ))];
        })}
        {!shown.length && <EmptyNote icon="search_off">{t("search.nothing")}</EmptyNote>}
      </div>
      {foot && <div className="side-nav__foot">{foot}</div>}
    </aside>
  );
}
// Відкрити вкладку на потрібному блоці: дочекатися, поки блок [data-sub] з'явиться (дані підвантажуються),
// прокрутити до нього й коротко підсвітити
export function revealSub(scope, sub) {
  if (!sub) return;
  let tries = 0;
  const attempt = () => {
    const el = [...document.querySelectorAll(`${scope} [data-sub="${CSS.escape(sub)}"]`)].find((x) => x.offsetParent !== null);
    if (!el) { if (++tries < 15) setTimeout(attempt, 150); return; }
    el.scrollIntoView({ block: "start", behavior: "smooth" });
    el.classList.remove("is-found"); void el.offsetWidth; el.classList.add("is-found");
    setTimeout(() => el.classList.remove("is-found"), 1800);
  };
  setTimeout(attempt, 60);
}
const CloseBtn = ({ onClick }) => (
  <button type="button" className="icon-btn" data-modal-close aria-label={t("btn.close")} title={t("btn.close")} onClick={onClick}><span className="ms">close</span></button>
);

// --- Загальне вікно підтвердження: confirm({title, text, okLabel, icon, onOk}) ---
export function ConfirmModal() {
  const { confirmState: c, closeConfirm } = useApp();
  const [last, setLast] = useState(null);
  if (c && c !== last) setLast(c);
  const s = c || last || {};
  return (
    <Modal open={!!c} onClose={closeConfirm} id="confirm-modal" className="modal--sm" title={s.title}
      footer={
        <button type="button" className={`btn ${s.primary ? "btn--primary" : "btn--danger"} btn--block`} data-autofocus onClick={() => s.onOk?.()}>
          <span className="ms">{s.icon || "delete"}</span><span>{s.okLabel}</span>
        </button>
      }>
      <p className="confirm__text" onKeyDown={(e) => { if (e.key === "Enter") s.onOk?.(); }}>{s.text}</p>
    </Modal>
  );
}

// Вікно з окремого файлу (React.lazy): монтується, коли його вперше відкрили (when), і далі лишається —
// закривається з анімацією, а вдруге відкривається одразу
export function Once({ when, children }) {
  const seen = useRef(false);
  if (when) seen.current = true;
  return seen.current ? <Suspense fallback={null}>{children}</Suspense> : null;
}
