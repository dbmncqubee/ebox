// Каса над таблицею товарів: смуга зміни (відкрити / готівка / X-звіт / закрити), невідправлені чеки, вікна каси.
import { useState } from "react";
import { money } from "../../lib/format.js";
import { useNarrow, usePhone } from "../../lib/phone.js";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Field, Modal, Segmented, Setting } from "../../ui/index.js";

// Відкрити / закрити зміну — спільне для смуги зміни й нижньої панелі каси на телефоні (SellBar)
export function useShiftActions(ctx, onChanged, onReceipt) {
  const { toast, withBusy, confirm, closeConfirm } = useApp();
  const [busy, setBusy] = useState(false);
  const base = `/api/stores/${ctx.store.id}/prro`;
  // запит до податкової може йти кілька секунд — не даємо натиснути двічі
  const act = async (path) => {
    setBusy(true);
    const d = await withBusy(() => api.post(`${base}/${path}`));
    setBusy(false);
    toast(d.ok ? d.message : d.error, d.ok ? "success" : "error");
    onChanged?.();
    if (d.doc_url) onReceipt?.(d.doc_url);
  };
  const openShift = () => act("shift/open");
  const closeShift = () => confirm({ title: t("prro.close_shift"), text: t("prro.close_confirm"), okLabel: t("prro.close_shift"), icon: "lock",
    onOk: () => { closeConfirm(); act("shift/close"); } });
  return { busy, act, openShift, closeShift };
}

export function ShiftBar({ ctx, onChanged, onReceipt, onCash, onTotals }) {
  const { busy, act, closeShift } = useShiftActions(ctx, onChanged, onReceipt);
  const p = ctx.prro, sh = p.shift;
  const state = sh && !sh.stale ? "open" : sh ? "stale" : "closed";
  const canShift = ctx.can.shift, canCash = ctx.can.service_cash;
  const phone = usePhone(), narrow = useNarrow();
  const [menu, setMenu] = useState(false);          // телефон: дії зміни — вікном знизу
  const cash = sh && sh.cash != null ? money(sh.cash) : null;
  // Без бічної панелі, зміни немає: смуги вгорі немає — «Відкрити зміну» стоїть унизу, у панелі каси під пальцем (SellBar)
  if (narrow && !sh) return null;
  // Телефон, зміна відкрита: один рядок «Зміна відкрита · у касі N ₴» і кнопка «Зміна» → вікно з великими діями
  if (phone && sh) {
    const run = (fn) => () => { setMenu(false); fn(); };
    return (
      <>
        <div className={`shift-bar shift-bar--compact shift-bar--${state}${p.testing ? " shift-bar--test" : ""}`}>
          <span className="shift-bar__status">
            <span className="shift-bar__dot" aria-hidden="true"></span>
            <span className="shift-bar__lines">
              <span className="shift-bar__title">{state === "stale" ? t("prro.stale") : t("prro.bar_open_short")}</span>
              {cash && <span className="shift-bar__cash">{t("prro.in_drawer", { value: cash })}</span>}
            </span>
          </span>
          {canShift && <button className="btn shift-bar__menu" type="button" disabled={busy} onClick={() => setMenu(true)}><span className="ms">tune</span>{t("prro.shift_word")}</button>}
        </div>
        <Modal open={menu} onClose={() => setMenu(false)} id="shift-menu" className="modal--sm" title={t("prro.shift_word")}
          sub={t("prro.bar_open", { time: sh.opened, name: sh.opened_by || "—" })}>
          <div className="shift-menu">
            {cash && <p className="shift-menu__cash"><span>{t("prro.in_drawer_title")}</span><b>{cash}</b></p>}
            {p.testing && <p className="shift-bar__test"><span className="ms">science</span>{t("prro.test_label")}</p>}
            {canCash && !sh.stale && <button type="button" className="shift-menu__btn" onClick={run(onCash)}><span className="ms">payments</span>{t("prro.cash_menu")}</button>}
            <button type="button" className="shift-menu__btn" onClick={run(onTotals)}><span className="ms">summarize</span>{t("prro.x_report")}</button>
            <button type="button" className={`shift-menu__btn${sh.stale ? " is-primary" : " is-danger"}`} onClick={run(closeShift)}><span className="ms">lock</span>{t("prro.close_shift")}</button>
          </div>
        </Modal>
      </>
    );
  }
  return (
    <div className={`shift-bar shift-bar--${state}${p.testing ? " shift-bar--test" : ""}`}>
      <span className="shift-bar__status">
        <span className="shift-bar__dot" aria-hidden="true"></span>
        <span className="shift-bar__title">
          {state === "closed" ? t("prro.bar_closed") : state === "stale" ? t("prro.stale") : t("prro.bar_open", { time: sh.opened, name: sh.opened_by || "—" })}
        </span>
        {cash && <span className="shift-bar__cash">{t("prro.in_drawer", { value: cash })}</span>}
        {state !== "closed" && sh.signer_name && <span className="shift-bar__sub" title={t("prro.bar_signer", { name: sh.signer_name })}>{t("prro.bar_signer", { name: sh.signer_name })}</span>}
        {p.testing && <span className="shift-bar__test" title={t("prro.test_banner_short")}><span className="ms">science</span>{t("prro.test_label")}</span>}
      </span>
      {canShift && (
        <span className="shift-bar__actions">
          {!sh ? (
            <button className="btn btn--primary" type="button" data-ro-hide disabled={busy} onClick={() => act("shift/open")}><span className="ms">lock_open</span>{t("prro.open_shift")}</button>
          ) : (
            <>
              {canCash && !sh.stale && <button className="btn" type="button" data-modal-open="prro-cash-modal" onClick={onCash}><span className="ms">payments</span>{t("prro.cash_btn")}</button>}
              <button className="btn" type="button" onClick={onTotals}><span className="ms">summarize</span>{t("prro.x_report")}</button>
              <button className={`btn ${sh.stale ? "btn--primary" : "btn--ghost"}`} type="button" disabled={busy}
                onClick={closeShift}><span className="ms">lock</span>{t("prro.close_shift")}</button>
            </>
          )}
        </span>
      )}
    </div>
  );
}

export function UnfiscalBar({ ctx, onChanged }) {
  const { toast, withBusy } = useApp();
  const [busy, setBusy] = useState(false);
  const p = ctx.prro, sh = p.shift;
  if (!p.unfiscal) return null;
  const retry = async () => {
    setBusy(true);
    const d = await withBusy(() => api.post(`/api/stores/${ctx.store.id}/prro/retry-all`));
    setBusy(false);
    toast(d.ok ? d.message : d.error, d.ok ? "success" : "error");
    onChanged?.();
  };
  return (
    <div className="prro-bar prro-bar--closed">
      <span className="prro-bar__text"><span className="ms">sync_problem</span>{t("prro.unfiscal_bar", { count: p.unfiscal })}</span>
      {ctx.can.shift && sh && !sh.stale && (
        <button className="btn btn--primary" type="button" disabled={busy} onClick={retry}><span className="ms">send</span>{t("prro.retry_all")}</button>
      )}
    </div>
  );
}

// «Готівка в касі»: службове внесення / видача
export function PrroCashModal({ open, onClose, storeId, onDone }) {
  const { toast, withBusy } = useApp();
  const [kind, setKind] = useState("in");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { onClose(); setKind("in"); setAmount(""); };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const d = await withBusy(() => api.post(`/api/stores/${storeId}/prro/cash`, { kind, amount }));
    setBusy(false);
    toast(d.ok ? d.message : d.error, d.ok ? "success" : "error");
    if (d.ok) { close(); onDone?.(); }
  };
  const k = kind === "in" ? { label: t("prro.cash_in"), icon: "add", hint: t("prro.cash_in_hint") } : { label: t("prro.cash_out"), icon: "remove", hint: t("prro.cash_out_hint") };
  return (
    <Modal open={open} onClose={close} id="prro-cash-modal" className="modal--sm" title={t("prro.cash_title")} as="form" panelProps={{ onSubmit: submit }}>
      <div className="modal__body">
        <Segmented name="kind" value={kind} onChange={setKind} className="cash-tabs" ariaLabel={t("prro.cash_title")}
          options={[{ value: "in", icon: "south_west", label: t("prro.cash_tab_in") }, { value: "out", icon: "north_east", label: t("prro.cash_tab_out") }]} />
        <p className="cash-hint">{k.hint}</p>
        <Field label={t("prro.amount")} htmlFor="prro-amount">
          <div className="price-input cash-amount">
            <input className="price-input__field" id="prro-amount" inputMode="decimal" autoComplete="off" required placeholder="0.00" data-autofocus
              value={amount} onChange={(e) => setAmount(e.target.value)} />
            <span className="cash-amount__cur">₴</span>
          </div>
          <div className="cash-quick">
            {[100, 200, 500, 1000].map((v) => <button key={v} type="button" className="chip-btn" onClick={() => setAmount(String(v))}>{v} ₴</button>)}
          </div>
        </Field>
        <button className="btn btn--primary btn--block" type="submit" disabled={busy}><span className="ms">{k.icon}</span><span>{k.label}</span></button>
      </div>
    </Modal>
  );
}

// Поточні підсумки зміни з податкової (X-звіт)
export function PrroTotalsModal({ data, onClose }) {
  const [last, setLast] = useState(null);
  if (data && data !== last) setLast(data);
  const d = data || last;
  const m2 = (v) => `${Number(v || 0).toFixed(2)} грн`;
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "");
  const Part = ({ title, icon, p }) => (
    <Setting title={title}>
      {p?.OrdersCount ? (
        <dl className="prro-kv">
          <dt>{t("prro.x_sum")}</dt><dd>{m2(p.Sum)}</dd>
          <dt>{t("prro.x_count")}</dt><dd>{p.OrdersCount}</dd>
          {(p.PayForm || []).map((f, i) => [<dt key={"t" + i}>{cap(f.PayFormName)}</dt>, <dd key={"d" + i}>{m2(f.Sum)}</dd>])}
        </dl>
      ) : <p className="field__hint">{t("prro.x_none")}</p>}
    </Setting>
  );
  return (
    <Modal open={!!data} onClose={onClose} id="prro-totals-modal" className="modal--sm" title={t("prro.x_report")}>
      <div className="modal__body">
        {d?.error ? <p className="alert mb-0"><span className="ms">error</span><span>{d.error}</span></p> : d && (
          <>
            {d.testing && <div className="prro-test"><span className="ms">science</span><span>{t("prro.test_banner_short")}</span></div>}
            <Part title={t("prro.x_sales")} icon="point_of_sale" p={d.totals.Real} />
            <Part title={t("prro.x_returns")} icon="assignment_return" p={d.totals.Ret} />
            <Setting title={t("prro.cash_title")}>
              <dl className="prro-kv">
                <dt>{t("prro.cash_in")}</dt><dd>{m2(d.totals.ServiceInput)}</dd>
                <dt>{t("prro.cash_out")}</dt><dd>{m2(d.totals.ServiceOutput)}</dd>
              </dl>
            </Setting>
          </>
        )}
      </div>
    </Modal>
  );
}
