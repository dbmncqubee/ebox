// Зміна каси — кнопка в панелі сторінки «Продаж» (ПК, планшет), ліворуч від пошуку — там, де в «Товарах» стоїть «Додати товар»:
//   зміни немає — зелена «Відкрити зміну»;
//   відкрита — «● Зміна · 09:12 ▾» (крапка зелена, тестовий режим — бурштинова); список під нею: хто й коли відкрив,
//   готівка в касі, внесення / видача, підсумки (X-звіт), «Закрити зміну»;
//   понад 24 год — червона «● Закрийте зміну ▾», у списку головна дія — «Закрити зміну».
// Телефон — смуга каси внизу «Продажу» (app/CashDock.jsx).
// Після дії — подія ebox:ctx-reload: StoreLayout перечитує магазин (кошик розблоковується, кнопка оновлюється).
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { money } from "../lib/format.js";
import { useApp } from "./state.jsx";
import { PrroCashModal, PrroTotalsModal } from "../pages/products/PrroBar.jsx";
import { ReceiptModal } from "../components/print/Receipt.jsx";
import { OpenShiftModal, autoTill } from "./OpenShift.jsx";
import { shiftAway } from "../lib/device.js";

export const reloadStoreCtx = () => window.dispatchEvent(new Event("ebox:ctx-reload"));

export function ShiftButton({ store, className = "" }) {
  const { toast, withBusy, confirm, closeConfirm } = useApp();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [cash, setCash] = useState(false);
  const [totals, setTotals] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [opening, setOpening] = useState(false);       // вікно «Відкрити зміну» (вибір каси)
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
  const state = shiftAway(sh) ? "away" : sh && !sh.stale ? "open" : sh ? "stale" : "closed";
  const drawer = sh && sh.cash != null ? money(sh.cash) : null;

  // запит до податкової — кілька секунд: двічі не натиснути
  const act = async (path, body) => {
    setOpen(false); setBusy(true);
    const d = await withBusy(() => api.post(`${base}/${path}`, body));
    setBusy(false);
    toast(d.ok ? d.message : d.error, d.ok ? "success" : "error");
    reloadStoreCtx();
    if (d.doc_url) setReceipt(d.doc_url);
  };
  // каса визначається сама (ПК — своя, телефон — остання); інакше — вікно вибору
  const startOpen = async () => {
    setBusy(true);
    const a = await autoTill(store);
    setBusy(false);
    if (a) act("shift/open", a.wsId ? { ws_id: a.wsId } : undefined); else setOpening(true);
  };
  const closeShift = () => { setOpen(false); confirm({ title: t("prro.close_shift"), text: t("prro.close_confirm"), okLabel: t("prro.close_shift"), icon: "lock",
    onOk: () => { closeConfirm(); act("shift/close"); } }); };
  // зміну відкрито на іншому пристрої: та сама зміна продовжується тут, без закриття (одна каса ПРРО — одночасно лише на одному пристрої)
  const moveHere = () => { setOpen(false); confirm({ title: t("prro.shift_move_title"), okLabel: t("prro.shift_move"), icon: "move_down", primary: true,
    text: t("prro.shift_move_text", { device: sh.device_name || t("prro.other_device"), time: sh.opened, name: sh.opened_by || "—" }),
    onOk: () => { closeConfirm(); act("shift/transfer"); } }); };
  const xReport = async () => { setOpen(false); const d = await api.get(`${base}/totals`); setTotals(d.ok ? d : { error: d.error }); };

  return (
    <div className={`shift-btn shift-btn--${state}${p.testing ? " is-test" : ""} ${className}`} ref={box}>
      {state === "away" ? (
        can.shift ? (
          <button type="button" className="btn btn--primary" data-ro-hide disabled={busy} title={t("prro.shift_away_sub", { device: sh.device_name || t("prro.other_device"), time: sh.opened, name: sh.opened_by || "—" })}
            onClick={moveHere}>
            <span className="ms">move_down</span>{t("prro.shift_move")}
          </button>
        ) : <span className="btn shift-btn__btn is-stale" title={t("prro.shift_away_err")}><span className="shift-nav__dot" aria-hidden="true"></span>{t("prro.shift_away")}</span>
      ) : state === "closed" ? (
        can.shift ? (
          <button type="button" className="btn btn--primary" data-ro-hide disabled={busy} title={p.testing ? t("prro.test_banner_short") : t("prro.bar_closed")}
            onClick={startOpen}>
            <span className="ms">lock_open</span>{t("prro.open_shift")}
          </button>
        ) : <span />
      ) : (
        <>
          <button type="button" className={`btn shift-btn__btn${open ? " is-open" : ""}${state === "stale" ? " is-stale" : ""}`} aria-haspopup="menu" aria-expanded={open}
            disabled={busy} title={state === "stale" ? t("prro.stale") : t("prro.bar_open", { time: sh.opened, name: sh.opened_by || "—" })} onClick={() => setOpen(!open)}>
            <span className="shift-nav__dot" aria-hidden="true"></span>
            {state === "stale" ? t("prro.stale_short") : t("prro.shift_at", { time: sh.opened })}
            <span className="ms shift-btn__chev">{open ? "expand_less" : "expand_more"}</span>
          </button>
          {open && (
            <div className="shift-btn__menu popover" role="menu">
              <div className="shift-btn__head">
                <b className={state === "stale" ? "fg-danger" : undefined}>{state === "stale" ? t("prro.stale") : t("prro.bar_open_short")}</b>
                <small>{t("prro.bar_open_at", { time: sh.opened, name: sh.opened_by || "—" })}{p.testing ? ` · ${t("prro.test_banner_short")}` : ""}</small>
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
      <OpenShiftModal open={opening} store={store} onClose={() => setOpening(false)} onOpen={(wsId) => { setOpening(false); act("shift/open", { ws_id: wsId }); }} />
      <PrroCashModal open={cash} onClose={() => setCash(false)} storeId={id} onDone={reloadStoreCtx} />
      <PrroTotalsModal data={totals} onClose={() => setTotals(null)} />
      <ReceiptModal url={receipt} storeId={id} onClose={() => setReceipt(null)} />
    </div>
  );
}
