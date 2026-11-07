// Відгук програми: тости (поверх усього), порожні стани, прогрес, очікування.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../app/state.jsx";
import { t } from "../lib/i18n.js";

// --- Тости: завжди поверх усього, навіть відкритого вікна (верхній шар браузера) ---
// children — постійні повідомлення в тому самому стосі (у програмі для ПК: «Оновлення завантажено»).
// Відкрите модальне вікно робить усе поза собою недоступним для натискань — тож стос переносимо всередину
// верхнього відкритого вікна (popover і там лишається у верхньому шарі, а кнопки повідомлень натискаються)
const topDialog = () => [...document.querySelectorAll("dialog[open]")].filter((d) => d.matches(":modal")).pop() || null;

export function Toasts({ children }) {
  const { toasts, hideToast } = useApp();
  const ref = useRef(null);
  const [host, setHost] = useState(null);
  const raise = () => {
    const el = ref.current;
    if (!el?.showPopover) return;
    try { if (el.matches(":popover-open")) el.hidePopover(); el.showPopover(); } catch { /* старий браузер */ }
  };
  useEffect(() => { raise(); }, [toasts.length, host]);
  useEffect(() => {
    const sync = () => { const d = topDialog(); setHost(d); if (d === host) raise(); };
    // вікно відкрили / закрили, або його прибрали зі сторінки разом із нашим стосом
    const mo = new MutationObserver((list) => {
      if (list.some((m) => m.target.tagName === "DIALOG") || (host && !host.isConnected)) sync();
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ["open"], childList: true, subtree: true });
    return () => mo.disconnect();
  }, [host]);
  const stack = (
    <div ref={ref} className="toast-stack" role="status" aria-live="polite" popover="manual">
      {toasts.map((x) => x.type === "notice" ? <Notice key={x.id} n={x} hide={() => hideToast(x.id)} /> : (
        <div key={x.id} className={`toast toast--${x.type}${x.sticky ? " toast--sticky" : ""}${x.hiding ? " is-hiding" : ""}`}
          onClick={x.sticky ? () => hideToast(x.id) : undefined}>
          <span className="ms">{{ success: "check_circle", error: "error" }[x.type] || "info"}</span><span>{x.text}</span>
        </div>
      ))}
      {children}
    </div>
  );
  return host ? createPortal(stack, host) : stack;
}

// Постійне повідомлення з вибором (напр. «У таблиці є товари з артикулами, які вже є») — як «Оновлення завантажено»
function Notice({ n, hide }) {
  const run = (a) => { hide(); a.onClick?.(); };
  return (
    <div className={`toast notice${n.hiding ? " is-hiding" : ""}`} role="alert" data-notice={n.id}>
      <span className="tile"><span className="ms">{n.icon || "info"}</span></span>
      <div className="notice__body">
        {n.title && <b>{n.title}</b>}
        {n.text && <p>{n.text}</p>}
        {n.actions?.length > 0 && (
          <div className="notice__actions">
            {n.actions.map((a) => (
              <button key={a.label} type="button" className={`btn btn--sm${a.primary ? " btn--primary" : ""}`} data-act={a.id} onClick={() => run(a)}>
                {a.icon && <span className="ms">{a.icon}</span>}{a.label}</button>
            ))}
          </div>
        )}
      </div>
      <button type="button" className="icon-btn icon-btn--sm notice__x" title={t("btn.close")} aria-label={t("btn.close")} onClick={hide}>
        <span className="ms">close</span></button>
    </div>
  );
}

export const Empty = ({ icon, title, sm = false, className = "", ...rest }) => (
  <div className={`empty${sm ? " empty--sm" : ""} ${className}`} {...rest}>
    <span className="empty__icon ms" aria-hidden="true">{icon}</span><p className="empty__title">{title}</p>
  </div>
);

// Порожній список / таблиця / пошук без результатів — один на весь EBox: іконка й текст. big — посередині великої
// області (таблиця, сітка карток); box — у сірій рамці (порожній список у вікні); as — тег (у списку <ul> — "li")
export const EmptyNote = ({ icon, big = false, box = false, as: Tag = "p", className = "", children }) => (
  <Tag className={`empty-note${big ? " empty-note--big" : ""}${box ? " empty-note--box" : ""} ${className}`}>{icon && <span className="ms" aria-hidden="true">{icon}</span>}{children}</Tag>
);

// Смуга прогресу (0…100)
export const Progress = ({ value, sm = false, className = "" }) => (
  <span className={`progress${sm ? " progress--sm" : ""} ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
    <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }}></span>
  </span>
);

// Очікування (завантаження розділу, підвантаження рядків)
export const Spinner = ({ sm = false, className = "" }) => <span className={`spinner${sm ? " spinner--sm" : ""} ${className}`} aria-hidden="true"></span>;
