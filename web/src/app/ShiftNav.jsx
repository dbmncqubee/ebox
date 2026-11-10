// Зміна каси в бічній панелі (ПК): на будь-якій сторінці магазину, над «Допомогою» (вище — лише стан зв'язку програми).
//   зміни немає — зелена кнопка «Відкрити зміну»;
//   відкрита — пункт «Зміна відкрита» зі списком: хто й коли відкрив, готівка в касі, внесення / видача, X-звіт, «Закрити зміну»;
//   понад 24 год — червоний стан, у списку головна дія — «Закрити зміну».
// Згорнута панель — лише значок, список відкривається праворуч. Телефон — без бічної панелі: там смуга зміни над товарами (PrroBar.jsx).
// Після дії — подія ebox:ctx-reload: StoreLayout перечитує магазин (кошик розблоковується, смуга й ця кнопка оновлюються).
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { money } from "../lib/format.js";
import { useApp } from "./state.jsx";
import { PrroCashModal, PrroTotalsModal } from "../pages/products/PrroBar.jsx";
import { ReceiptModal } from "../components/print/Receipt.jsx";

export const reloadStoreCtx = () => window.dispatchEvent(new Event("ebox:ctx-reload"));

export function ShiftNav({ store }) {
  const { toast, withBusy, confirm, closeConfirm } = useApp();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [cash, setCash] = useState(false);
  const [totals, setTotals] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const box = useRef(null);
  // список закривається кліком поза ним і Esc
  useEffect(() => {
    if (!open) return undefined;
    const out = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", out); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("keydown", esc); };
  }, [open]);

  const p = store?.prro, can = store?.can || {};
  if (!store || !p || p.mode === "off" || !can.sell) return null;
  const sh = p.shift, id = store.store.id, base = `/api/stores/${id}/prro`;
  const state = sh && !sh.stale ? "open" : sh ? "stale" : "closed";
  const drawer = sh && sh.cash != null ? money(sh.cash) : null;

  // запит до податкової — кілька секунд: двічі не натиснути
  const act = async (path) => {
    setOpen(false); setBusy(true);
    const d = await withBusy(() => api.post(`${base}/${path}`));
    setBusy(false);
    toast(d.ok ? d.message : d.error, d.ok ? "success" : "error");
    reloadStoreCtx();
    if (d.doc_url) setReceipt(d.doc_url);
  };
  const closeShift = () => { setOpen(false); confirm({ title: t("prro.close_shift"), text: t("prro.close_confirm"), okLabel: t("prro.close_shift"), icon: "lock",
    onOk: () => { closeConfirm(); act("shift/close"); } }); };
  const xReport = async () => { setOpen(false); const d = await api.get(`${base}/totals`); setTotals(d.ok ? d : { error: d.error }); };

  return (
    <div className="shift-nav" ref={box}>
      {state === "closed" ? (
        can.shift && (
          <button type="button" className="nav-item shift-nav__btn shift-nav__btn--closed" data-ro-hide disabled={busy}
            title={p.testing ? `${t("prro.open_shift")} · ${t("prro.test_banner_short")}` : t("prro.open_shift")} onClick={() => act("shift/open")}>
            <span className="shift-nav__dot" aria-hidden="true"></span><span className="nav-item__label">{t("prro.open_shift")}</span>
          </button>
        )
      ) : (
        <>
          <button type="button" className={`nav-item shift-nav__btn shift-nav__btn--${state}${open ? " is-open" : ""}${p.testing ? " is-test" : ""}`} aria-haspopup="menu" aria-expanded={open}
            disabled={busy} title={(state === "stale" ? t("prro.stale") : t("prro.bar_open", { time: sh.opened, name: sh.opened_by || "—" })) + (p.testing ? ` · ${t("prro.test_banner_short")}` : "")} onClick={() => setOpen(!open)}>
            <span className="shift-nav__dot" aria-hidden="true"></span>
            <span className="nav-item__label">{state === "stale" ? t("prro.stale_short") : t("prro.bar_open_short")}</span>
            <span className="ms shift-nav__chev">{open ? "expand_more" : "expand_less"}</span>
          </button>
          {open && (
            <div className="shift-nav__menu popover" role="menu">
              <div className="shift-nav__head">
                <b className="title-sm">{state === "stale" ? t("prro.stale") : t("prro.bar_open_short")}</b>
                <span className="text-xs fg-muted">{t("prro.bar_open", { time: sh.opened, name: sh.opened_by || "—" })}</span>
              </div>
              {drawer && (
                <div className="shift-nav__cash">
                  <span className="ms">account_balance_wallet</span><span className="shift-nav__cash-label">{t("prro.in_drawer_title")}</span><b>{drawer}</b>
                </div>
              )}
              {can.service_cash && state === "open" && (
                <button type="button" role="menuitem" className="shift-nav__item" data-modal-open="prro-cash-modal" onClick={() => { setOpen(false); setCash(true); }}>
                  <span className="ms">payments</span>{t("prro.cash_menu")}
                </button>
              )}
              <button type="button" role="menuitem" className="shift-nav__item" onClick={xReport}><span className="ms">summarize</span>{t("prro.x_report")}</button>
              {can.shift && (
                <button type="button" role="menuitem" className={`shift-nav__item ${state === "stale" ? "shift-nav__item--primary" : "shift-nav__item--danger"}`} onClick={closeShift}>
                  <span className="ms">lock</span>{t("prro.close_shift")}
                </button>
              )}
            </div>
          )}
        </>
      )}
      <PrroCashModal open={cash} onClose={() => setCash(false)} storeId={id} onDone={reloadStoreCtx} />
      <PrroTotalsModal data={totals} onClose={() => setTotals(null)} />
      <ReceiptModal url={receipt} storeId={id} onClose={() => setReceipt(null)} />
    </div>
  );
}
