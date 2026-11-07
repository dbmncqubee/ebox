// Підписка: вікно «Підписка» (стан і оплата місяця тут же) і наше вікно оплати LiqPay.
// Прив'язка картки і перша оплата — вбудований віджет LiqPay (поля картки — у LiqPay, EBox їх не бачить).
// Картка вже прив'язана — сервер списує за токеном, а вікно лише чекає підтвердження.
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { useApp } from "../app/state.jsx";
import { Modal, Progress, Spinner } from "../ui/index.js";
import { businessStores, monthlyPrice } from "@shared/data.js";

const LIQPAY_JS = "https://static.liqpay.ua/libjs/checkout.js";
export const BILLING_EVENT = "ebox:billing";   // оплату / прив'язку завершено — сторінки перечитують дані

// pay = {url, body, title, summary}
export function useLiqPay() {
  const { openModal } = useApp();
  return {
    bind: (next) => openModal("liqpay", { url: "/api/billing/card", body: next ? { next } : {}, title: t("bill.card_bind_title") }),
    checkout: (planId, months, summary, next, stores) => openModal("liqpay", { url: `/api/billing/checkout/${planId}`, body: { months, ...(next ? { next } : {}), ...(stores ? { stores } : {}) }, title: t("bill.pay_title"), summary }),
  };
}

let scriptPromise = null;
const loadWidget = () => scriptPromise || (scriptPromise = new Promise((resolve, reject) => {
  if (window.LiqPayCheckout) return resolve();
  const s = document.createElement("script");
  s.src = LIQPAY_JS; s.async = true;
  s.onload = () => resolve();
  s.onerror = () => { scriptPromise = null; reject(new Error("liqpay.js")); };
  document.head.append(s);
}));

export function LiqPayModal() {
  const { modal, closeModal, toast, loadMe } = useApp();
  const nav = useNavigate();
  const pay = modal.liqpay || null;
  const [last, setLast] = useState(null);
  const [view, setView] = useState("wait");     // wait | widget | none
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const session = useRef(0), timer = useRef(null);
  if (pay && pay !== last) setLast(pay);
  const p = pay || last || {};

  const stop = () => { clearTimeout(timer.current); timer.current = null; session.current++; };
  const fail = (text) => { stop(); setView("none"); setErr(text); };
  const finish = (doneUrl, message) => {
    stop();
    closeModal("liqpay");
    if (message) toast(message, "success");
    loadMe();
    window.dispatchEvent(new Event(BILLING_EVENT));
    if (doneUrl) nav(doneUrl);
  };
  // опитуємо сервер (а він — LiqPay), доки платіж не стане остаточним
  const poll = (statusUrl, doneUrl) => {
    const my = session.current, started = Date.now();
    const tick = async () => {
      if (my !== session.current) return;
      const j = await api.get(statusUrl);
      if (my !== session.current) return;
      if (j.status === "success" || j.status === "refunded") { finish(doneUrl, j.message); return; }
      if (j.status === "failure" || j.status === "expired") { fail(t("bill.paid_fail", { reason: j.failure || "" })); return; }
      if (Date.now() - started > 120000) { fail(t("bill.paid_wait")); return; }
      timer.current = setTimeout(tick, 2000);
    };
    timer.current = setTimeout(tick, 1500);
  };
  useEffect(() => {
    if (!pay) { stop(); return undefined; }
    stop();
    setErr(""); setNotice(""); setView("wait");
    const my = session.current;
    (async () => {
      const j = await api.post(pay.url, pay.body || {});
      if (my !== session.current) return;
      if (!j.ok) { fail(j.error || t("cart.network")); return; }
      if (j.mode === "done") { finish(j.done_url, j.message); return; }
      if (j.mode === "redirect") { location.href = j.url; return; }        // 3-D Secure банку
      if (j.mode === "wait") { poll(j.status_url, j.done_url); return; }
      if (j.notice) setNotice(j.notice);                                     // чому картку треба ввести ще раз
      try { await loadWidget(); } catch { fail(t("cart.network")); return; }
      if (my !== session.current) return;
      const box = document.getElementById("liqpay-checkout");
      if (box) box.innerHTML = "";
      setView("widget");
      window.LiqPayCheckout.init({ data: j.data, signature: j.signature, embedTo: "#liqpay-checkout", language: "uk", mode: "embed" })
        .on("liqpay.callback", () => { setView("wait"); poll(j.status_url, j.done_url); });
    })();
    return stop;
  }, [pay]); // eslint-disable-line
  return (
    <Modal open={!!pay} onClose={() => closeModal("liqpay")} id="liqpay-modal" className="modal--wide-lg" title={p.title || t("bill.pay_title")}>
      <div className="modal__body">
        {p.summary && <p className="note note--gray">{p.summary}</p>}
        {notice && <p className="note note--amber"><span className="ms">info</span><span>{notice}</span></p>}
        <div className="liqpay-box" id="liqpay-checkout" hidden={view !== "widget"}></div>
        <div className="wait" hidden={view !== "wait"}>
          <Spinner />
          <p className="wait__title">{t("bill.waiting")}</p>
          <p className="wait__hint">{t("bill.waiting_hint")}</p>
        </div>
        <p className="field__error">{err}</p>
        <p className="liqpay-note"><span className="ms">lock</span>{t("bill.liqpay_note")}</p>
      </div>
    </Modal>
  );
}

// Вікно «Підписка»: що зараз із підпискою, оплата місяця обраного тарифу (інші періоди — у Налаштуваннях → «Підписка й платежі»)
export function SubModal() {
  const { me, modal, closeModal, openModal } = useApp();
  const lp = useLiqPay();
  const loc = useLocation();
  const ms = me?.billing;
  if (!ms?.enabled) return null;
  const sub = ms.sub;
  const cur = sub ? ms.plans.find((p) => p.id === sub.plan_id) : null;
  const next = loc.pathname + loc.search;
  const icon = { setup: "add_card", trial: "redeem", active: "verified", grace: "credit_card_off", expired: "lock" }[ms.state];
  const close = () => closeModal("sub");
  const toBilling = () => { close(); openModal("settings", { section: "billing" }); };
  const knownPlan = sub && ms.plans.some((p) => p.id === sub.plan_id);
  return (
    <Modal open={!!modal.sub} onClose={close} id="sub-modal" className="modal--wide-lg" title={t("sub.title")}>
      <div className="modal__body">
        <section className={`sub-state sub-state--${ms.state}`}>
          <span className="tile tile--lg"><span className="ms">{icon}</span></span>
          <div className="min-w-0 flex-1">
            {ms.state === "setup" ? (
              <><p className="sub-state__head">{t("sub.setup_head")}</p><p>{t("sub.setup_text", { n: ms.trial_days })}</p></>
            ) : ms.state === "trial" ? (
              <>
                <p className="sub-state__head">{t("sub.trial_head", { n: ms.days_left })}</p>
                <Progress className="my-2" value={ms.trial_total ? (ms.trial_total - ms.days_left) / ms.trial_total * 100 : 0} />
                <p>{ms.autorenew ? t("sub.trial_text", { date: sub.period_end, price: cur ? monthlyPrice(cur, sub.stores) : "", plan: cur?.name ?? "", card: ms.card_last })
                  : t("sub.trial_text_off", { date: sub.period_end })}</p>
                <p className="sub-state__note">{t("sub.trial_unlink")}</p>
              </>
            ) : ms.state === "grace" ? (
              <><p className="sub-state__head">{t("sub.grace_head")}</p><p>{t("sub.grace_text", { n: ms.days_left })}</p></>
            ) : ms.state === "expired" ? (
              <><p className="sub-state__head">{t("sub.expired_head")}</p><p>{t("sub.expired_text")}</p></>
            ) : (
              <>
                <p className="sub-state__head">{sub.plan_id === "lifetime" ? t("bill.lifetime_name") : t("sub.active_head", { plan: cur?.name || sub.plan_id })}</p>
                {sub.plan_id !== "lifetime" && sub.period_end && <p>{t(ms.autorenew ? "sub.active_auto" : "sub.active_until", { date: sub.period_end, price: cur ? monthlyPrice(cur, sub.stores) : "" })}</p>}
              </>
            )}
          </div>
        </section>
        {ms.state === "setup" ? (
          <button type="button" className="btn btn--primary btn--block" onClick={toBilling}><span className="ms">add_card</span>{t("sub.setup_btn", { n: ms.trial_days })}</button>
        ) : sub?.plan_id !== "lifetime" && (
          <>
            {ms.state === "grace" && ms.card_on && (
              <button type="button" className="btn btn--block" onClick={() => lp.bind(next)}><span className="ms">credit_card</span>{t("sub.change_card")}</button>
            )}
            <div className="sub-plans">
              {ms.plans.filter((p) => p.price).map((p) => {
                const mine = sub?.plan_id === p.id;
                // «Бізнес» — за стільки магазинів, скільки в поточній підписці (інша кількість — у Налаштуваннях)
                const n = p.custom ? businessStores(mine ? sub.stores : 0) : null;
                const price = monthlyPrice(p, n);
                return (
                  <form key={p.id} className={`sub-plan${mine ? " is-current" : ""}`}
                    onSubmit={(e) => { e.preventDefault(); lp.checkout(p.id, 1, `${p.name}${n ? ` · ${t("bill.stores_x", { n })}` : ""} · ${t("bill.months_1")} · ${price} ₴`, next, n); }}>
                    <div className="min-w-0 flex-1">
                      <p className="sub-plan__name">{p.name}{n && <span className="fg-muted font-normal"> · {t("bill.stores_x", { n })}</span>}{mine && <> <span className="sub-plan__tag">{t("sub.current")}</span></>}</p>
                      <p className="sub-plan__desc">{p.features.join(" · ")}</p>
                    </div>
                    <p className="sub-plan__price">{price} ₴<span>/{t("bill.month")}</span></p>
                    <button type="submit" className={`btn${mine || (!knownPlan && p.popular) ? " btn--primary" : ""}`}>{mine && ms.state === "active" ? t("bill.extend") : t("bill.pay")}</button>
                  </form>
                );
              })}
            </div>
          </>
        )}
        <p className="sub-foot"><span className="ms">shield</span>{t("sub.data_safe")} <button type="button" className="link" onClick={toBilling}>{t("sub.more")}</button></p>
      </div>
    </Modal>
  );
}
