// Зміна каси — на сторінці «Продаж» (ПК, планшет), над чеком: відкривати й закривати зміну там, де продають.
//   зміни немає — червона крапка, «Зміну не відкрито» і зелена кнопка «Відкрити зміну»;
//   відкрита — зелена крапка (тестовий режим — бурштинова), хто й коли відкрив, кнопка «Каса ▾» зі списком:
//   готівка в касі, внесення / видача, підсумки (X-звіт), «Закрити зміну»;
//   понад 24 год — червоний стан, у списку головна дія — «Закрити зміну».
// Телефон — смуга каси внизу «Продажу» (app/CashDock.jsx).
// Після дії — подія ebox:ctx-reload: StoreLayout перечитує магазин (кошик розблоковується, смуга оновлюється).
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { money } from "../lib/format.js";
import { useApp } from "./state.jsx";
import { PrroCashModal, PrroTotalsModal } from "../pages/products/PrroBar.jsx";
import { ReceiptModal } from "../components/print/Receipt.jsx";

export const reloadStoreCtx = () => window.dispatchEvent(new Event("ebox:ctx-reload"));

export function ShiftBar({ store, className = "" }) {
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

  const title = state === "closed" ? t("prro.shift_not_open") : state === "stale" ? t("prro.stale_short") : t("prro.bar_open_short");
  const sub = state === "closed" ? t("prro.shift_open_hint")
    : t("prro.bar_open_at", { time: sh.opened, name: sh.opened_by || "—" });

  return (
    <div className={`shift-bar shift-bar--${state}${p.testing ? " is-test" : ""} ${className}`} ref={box}
      title={state === "stale" ? t("prro.stale") : p.testing ? t("prro.test_banner_short") : undefined}>
      <span className="shift-nav__dot" aria-hidden="true"></span>
      <span className="shift-bar__text"><b>{title}</b><small>{sub}</small></span>
      {state === "closed" ? (
        can.shift && (
          <button type="button" className="btn btn--primary shift-bar__btn" data-ro-hide disabled={busy} onClick={() => act("shift/open")}>
            <span className="ms">lock_open</span>{t("prro.open_shift")}
          </button>
        )
      ) : (
        <>
          <button type="button" className={`btn shift-bar__btn${open ? " is-open" : ""}`} aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
            <span className="ms">point_of_sale</span>{t("prro.shift_menu")}<span className="ms shift-bar__chev">{open ? "expand_less" : "expand_more"}</span>
          </button>
          {open && (
            <div className="shift-bar__menu popover" role="menu">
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
