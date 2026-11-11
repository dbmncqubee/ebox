// Налаштування → «Підписка й оплата»: тариф, картка, платежі.
import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { t } from "../../lib/i18n.js";
import { useApp } from "../../app/state.jsx";
import { Empty } from "../../ui/index.js";
import { PeriodPick, PlanCard, planPrices, useBusinessStores } from "../../components/Plans.jsx";
import { BILLING_EVENT, useLiqPay } from "../Billing.jsx";
import { useReconnect } from "../../lib/net.js";
import { Section, Loading } from "./AccountSettings.jsx";

const BRAND = { visa: "VISA", mastercard: "MC", prostir: "ПРОСТІР" };
export function BillingPane() {
  const { toast, confirm, closeConfirm, withBusy, openModal, loadMe } = useApp();
  const lp = useLiqPay();
  const [b, setB] = useState(null);
  const [months, setMonths] = useState("1");
  const [stores, setStores] = useBusinessStores();
  const [working, setWorking] = useState(new Set());
  const load = useCallback(async () => {
    const d = await api.get("/api/profile/billing");
    if (d.ok) { setB(d); setWorking(new Set(d.working)); setStores(Math.max(d.sub?.stores || 0, d.own_stores.length)); }
  }, [setStores]);
  useEffect(() => {
    load();
    window.addEventListener(BILLING_EVENT, load);
    return () => window.removeEventListener(BILLING_EVENT, load);
  }, [load]);
  useReconnect(load);
  if (!b) return <Loading />;
  const sub = b.sub;
  const st = sub ? sub.status : "new";
  const on = b.billing_on;
  const setup = on && st === "new";
  const cur = sub ? b.plans.find((p) => p.id === sub.plan_id) : null;
  const live = sub?.active;
  const hasCard = !!sub?.card;
  const locked = on && !hasCard;
  const post = async (url, body) => {
    const d = await withBusy(() => api.post(url, body));
    toast(d.ok ? d.message : d.error, d.ok ? "success" : "error");
    if (d.ok) { await load(); loadMe(); }
    return d;
  };
  const planName = (id) => b.plans.find((p) => p.id === id)?.name || id;
  return (
    <>
      {/* поточна підписка */}
      <Section sub="current" title={t("bill.current")}>
        <div className="set-box">
        <div className="bill-current">
          <span className="tile"><span className="ms">workspace_premium</span></span>
          <div className="min-w-0 flex-1">
            <p className="text-lg text-strong font-semibold">
              {!on ? t("bill.free_name") : setup ? t("bill.none_name") : sub.plan_id === "lifetime" ? t("bill.lifetime_name")
                : st === "trial" ? `${t("bill.trial_name")} · ${cur?.name || ""}` : cur?.name || sub.plan_id}
              {!on || live ? <span className="chip chip--green ml-1">{t("bill.active")}</span> : !setup && <span className="chip chip--red ml-1">{t("bill.expired")}</span>}
            </p>
            <p className="text-sm fg-muted">
              {!on ? null : setup ? t("bill.none_hint") : sub.plan_id === "lifetime" ? t("bill.lifetime_hint")
                : sub.period_end ? <>{t(st === "trial" ? "bill.trial_until" : "bill.until", { date: sub.period_end })}{!live && ` · ${t("bill.readonly")}`}</> : null}
            </p>
          </div>
          {!setup && <p className="bill-price">{st === "active" && cur?.price ? `${cur.price} ₴` : "0 ₴"}</p>}
        </div>
        {on && ["trial", "active", "past_due"].includes(st) && sub.has_token && (
          <div className="mt-4 border-t border-gray-200 pt-4 dark:border-white/10">
            <label className="check"><input type="checkbox" checked={!!sub.auto_renew} onChange={(e) => post("/api/billing/autorenew", { on: e.target.checked })} />
              <span>{t("bill.autorenew_label")}<span className="block text-xs fg-muted">{t(st === "trial" ? "bill.trial_autorenew_hint" : "bill.autorenew_hint")}</span></span></label>
          </div>
        )}
        </div>
      </Section>

      {/* тариф дозволяє менше магазинів, ніж є: власник обирає, які працюють */}
      {on && b.store_limit !== null && b.own_stores.length > b.store_limit && (
        <Section sub="stores" title={t("bill.stores_title")} hint={t("bill.stores_hint", { n: b.store_limit, total: b.own_stores.length })}>
          <form className="bill-stores" onSubmit={(e) => { e.preventDefault(); post("/api/billing/stores", { stores: [...working] }); }}>
            {b.own_stores.map((s) => (
              <label key={s.id} className="check">
                <input type="checkbox" checked={working.has(s.id)} disabled={!working.has(s.id) && working.size >= b.store_limit}
                  onChange={(e) => setWorking((old) => { const n = new Set(old); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })} />
                <span>{s.name}{s.address && <> <span className="text-xs fg-muted">· {s.address}</span></>}</span>
              </label>
            ))}
            <button type="submit" className="btn btn--primary w-fit">{t("btn.save")}</button>
          </form>
        </Section>
      )}

      {/* спосіб оплати: картка прив'язується у віджеті LiqPay; у EBox — лише токен і останні цифри */}
      <Section sub="method" title={t("bill.method")}>
        <div className="bill-card-slot">
          {hasCard ? (
            <>
              <span className={`bill-brand bill-brand--${sub.card.brand || "card"}`}>{BRAND[sub.card.brand] || ""}{!sub.card.brand && <span className="ms">credit_card</span>}</span>
              <div className="min-w-0 flex-1">
                <p className="text-strong">{t("bill.card", { mask: sub.card.last })}
                  {sub.card.bank && <span className="font-normal fg-muted"> · {sub.card.bank}</span>}
                  {sub.card.linked && <span className="chip chip--green ml-1">{t("bill.card_linked")}</span>}</p>
                {sub.card.linked && <p className="text-xs fg-muted">{t("bill.card_token_hint")}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn--text" onClick={() => confirm({
                  title: t("bill.card_remove"), text: t(st === "trial" ? "bill.card_remove_confirm_trial" : "bill.card_remove_confirm"), okLabel: t("bill.card_remove"), icon: "credit_card_off",
                  onOk: async () => { closeConfirm(); await post("/api/billing/card/delete"); },
                })}>{t("bill.card_remove")}</button>
              </div>
            </>
          ) : (
            <>
              <span className="tile"><span className="ms">add_card</span></span>
              <div className="min-w-0 flex-1"><p className="text-strong">{t("bill.no_card")}</p></div>
              {/* телефон: лише значок (квадратна кнопка), підпис — у title і для читалок */}
              <button type="button" className="btn btn--primary bill-add" disabled={!b.card_on} aria-label={t("bill.add_card")}
                title={b.card_on ? t("bill.add_card") : t("bill.not_ready")} onClick={() => lp.bind()}>
                <span className="ms">add_card</span><span className="bill-add__label">{t("bill.add_card")}</span></button>
            </>
          )}
        </div>
      </Section>

      {/* тарифи */}
      <Section sub="plans">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <header>
            <h3 className="set-section__title">{t("bill.plans")}</h3>
            {on && !hasCard ? <p className="set-section__hint">{t("setup.card_first")}</p> : setup && b.trial_free ? <p className="set-section__hint">{t("setup.sub", { n: b.trial_days })}</p> : null}
          </header>
          {/* період оплати: чим довше — тим дешевше */}
          <PeriodPick periods={b.periods} ariaLabel={t("bill.period")} value={months} onChange={setMonths} />
        </div>
        <div className={`bill-plans${locked ? " is-locked" : ""}`}>
          {b.plans.map((p) => {
            // безкоштовним може бути лише «Старт» на тиждень — один раз, поки тариф ще не обрано
            const isTrial = on && setup && b.trial_free && p.id === b.trial_plan;
            const popular = isTrial || (p.popular && !(setup && b.trial_free));
            const pr = planPrices(p, stores)[months];
            const n = p.custom ? stores : null;
            const mine = sub && ["active", "past_due"].includes(sub.status) && sub.plan_id === p.id && (!p.custom || sub.stores === n);
            return (
              <PlanCard key={p.id} p={p} months={months} popular={popular} stores={stores} onStores={setStores}
                badge={isTrial ? <span className="chip chip--accent"><span className="ms">redeem</span>{t("setup.trial_badge", { n: b.trial_days })}</span>
                  : popular && <span className="chip chip--accent">{t("bill.popular")}</span>}>
                {isTrial && <p className="note note--accent note--sm">{t("setup.trial_note", { n: b.trial_days })}</p>}
                {on && p.price ? (
                  <div className="mt-auto grid gap-2">
                    {isTrial && (
                      <button type="button" className="btn btn--primary btn--block" disabled={locked} onClick={async () => { const d = await post("/api/billing/trial"); if (d.ok) openModal("sub", false); }}>
                        <span className="ms">redeem</span>{t("setup.trial_btn", { n: b.trial_days })}</button>
                    )}
                    <button type="button" className={`btn${popular && !isTrial ? " btn--primary" : ""} btn--block`} disabled={locked}
                      onClick={() => lp.checkout(p.id, Number(months), `${p.name}${n ? ` · ${t("bill.stores_x", { n })}` : ""} · ${t("bill.months_" + months)} · ${pr.total} ₴`, undefined, n)}>
                      {isTrial ? t("setup.buy_now") : mine ? t("bill.extend") : t("bill.choose")}</button>
                  </div>
                ) : on ? (
                  <a className="btn btn--block mt-auto" href={`mailto:${b.support_email || ""}`}>{t("bill.contact")}</a>
                ) : <button type="button" className={`btn${p.popular ? " btn--primary" : ""} btn--block mt-auto`} disabled>{t("bill.soon")}</button>}
              </PlanCard>
            );
          })}
        </div>
        <p className="info-agree">Оплачуючи тариф, ви погоджуєтеся з{" "}
          <button type="button" onClick={() => openModal("info", "offer")}>публічною офертою</button> та{" "}
          <button type="button" onClick={() => openModal("info", "payment")}>умовами оплати й повернення</button>.</p>
      </Section>

      {/* історія платежів */}
      <Section sub="history" title={t("bill.history")}>
        {b.payments.length ? (
          <ul className="logs">
            {b.payments.map((pm) => (
              <li key={pm.reference} className="log">
                <span className="tile tile--sm"><span className="ms">{pm.kind === "renewal" ? "autorenew" : "credit_card"}</span></span>
                <div className="log__body">
                  <p className="log__text">{pm.kind === "verify" ? t("bill.verify_row") : planName(pm.plan_id)}{pm.stores ? ` (${t("bill.stores_x", { n: pm.stores })})` : ""} · {pm.amount} ₴</p>
                  <p className="log__meta">{pm.time} · {pm.reference}{pm.failure ? ` · ${pm.failure}` : ""}</p>
                </div>
                {/* стан платежу — позначкою праворуч, по центру рядка */}
                <span className={`prro-status prro-status--${pm.status === "success" ? "done" : ["failure", "expired"].includes(pm.status) ? "error" : "sent"} log__status`}>{t("bill.st_" + pm.status)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty sm icon="receipt_long" title={t("bill.history_empty")} />
        )}
      </Section>
    </>
  );
}
