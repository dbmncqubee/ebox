// Сторінки магазину: «контекст» магазину (права, меню, каса, підписка) і стан «лише перегляд» без оплати.
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Navigate, Outlet, useOutletContext, useParams, useLocation } from "react-router-dom";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { useApp } from "./state.jsx";
import { useReconnect } from "../lib/net.js";
import { setPrintStore } from "../lib/remotePrint.js";
import { openSections } from "../lib/phone.js";
import { MobileTabs } from "./MobileTabs.jsx";
import { Modal } from "../ui/index.js";
import { CashDock } from "./CashDock.jsx";

export const useStore = () => useOutletContext();

// Кнопки дій, які без оплаченої підписки неактивні: власнику відкривається «Підписка», касиру — пояснення
const RO_ACTIONS = ['[data-modal-open="product-modal"]', '[data-modal-open="cart-modal"]', '[data-modal-open="bonus-modal"]',
  '[data-modal-open="return-modal"]', '[data-modal-open="prro-cash-modal"]',
  "[data-customer-new]", "[data-wh-new]", "[data-ro-hide]", "[data-add-to-cart]", "[data-edit-product]"].join(",");

function BillingBanner({ ctx }) {
  const { openModal } = useApp();
  const bs = ctx.billing;
  if (!bs?.enabled) return null;
  if (!bs.active) {
    return (
      <div className="prro-bar prro-bar--closed billing-bar">
        {bs.is_owner ? (
          <>
            <span className="prro-bar__text"><span className="ms">lock</span>{t(bs.paused ? "bill.banner_paused" : bs.setup ? "bill.banner_setup_own" : "bill.banner_expired")}</span>
            {bs.paused ? <button type="button" className="btn btn--primary" onClick={() => openModal("settings", { section: "billing", sub: "stores" })}>{t("bill.stores_pick")}</button>
              : <button type="button" className="btn btn--primary" onClick={() => openModal("sub")}>{t(bs.setup ? "bill.setup_btn" : "sub.renew_btn")}</button>}
          </>
        ) : <span className="prro-bar__text"><span className="ms">lock</span>{t("bill.banner_staff")}</span>}
      </div>
    );
  }
  if (bs.is_owner && bs.state === "grace") {
    return (
      <div className="prro-bar billing-bar billing-bar--warn">
        <span className="prro-bar__text"><span className="ms">credit_card_off</span>{t("bill.banner_grace", { n: bs.days_left })}</span>
        <button type="button" className="btn btn--primary" onClick={() => openModal("sub")}>{t("bill.pay")}</button>
      </div>
    );
  }
  if (bs.is_owner && bs.days_left !== null && bs.days_left <= 3 && bs.state === "active" && !(bs.sub?.card_token && bs.sub?.auto_renew) && bs.sub?.plan_id !== "lifetime") {
    return (
      <div className="prro-bar billing-bar">
        <span className="prro-bar__text"><span className="ms">schedule</span>{t("bill.banner_soon", { n: bs.days_left })}</span>
        <button type="button" className="btn btn--primary" onClick={() => openModal("sub")}>{t("bill.pay")}</button>
      </div>
    );
  }
  return null;
}

// via, wh — режим складу (/warehouses/:id): дані беруться через магазин тієї ж мережі (via), але бічна панель його не розкриває
export default function StoreLayout({ via, wh }) {
  const params = useParams();
  const storeId = via ? String(via) : params.storeId;
  const { setStore: setSidebarStore } = useOutletContext();
  const setStore = useCallback((d) => { if (!via) setSidebarStore(d); }, [via, setSidebarStore]);
  const { isReadonly, isOwnStore, openModal, toast } = useApp();
  const [ctx, setCtx] = useState(null);
  const [error, setError] = useState(null);
  const [cartDock, setCartDock] = useState(null);     // чек сторінки товарів для каси внизу (CashDock)
  const loc = useLocation();

  const reload = useCallback(async () => {
    const d = await api.get(`/api/stores/${storeId}/ctx`);
    if (d.ok) { setCtx(d); setStore(d); setError(null); }
    else setError(d.error || t("err.bad_request"));
    return d;
  }, [storeId, setStore]);

  useEffect(() => { setCtx(null); reload(); return () => setStore(null); }, [storeId]); // eslint-disable-line
  useReconnect(reload);             // зв'язок повернувся — магазин, склади, права, ПРРО — свіжі
  // зміну відкрили / закрили на «Продажі» (ShiftButton) — магазин перечитуємо: кошик, смуга й кнопка — у новому стані
  useEffect(() => { const on = () => reload(); window.addEventListener("ebox:ctx-reload", on); return () => window.removeEventListener("ebox:ctx-reload", on); }, [reload]);

  // друк на принтерах кас (телефон / ноутбук) — для відкритого магазину і з його правами (склад — через магазин via)
  useEffect(() => { if (ctx) setPrintStore({ id: Number(storeId), can: ctx.can }); }, [ctx, storeId, via]);
  useEffect(() => () => setPrintStore(null), [storeId]);
  const ro = isReadonly(storeId);
  useEffect(() => {
    document.documentElement.classList.toggle("is-readonly", ro);
    if (!ro) return undefined;
    const onClick = (e) => {
      if (!e.target.closest?.(RO_ACTIONS)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (isOwnStore(storeId)) openModal("sub");
      else toast(t("bill.banner_staff"), "error");
    };
    document.addEventListener("click", onClick, true);
    return () => { document.removeEventListener("click", onClick, true); document.documentElement.classList.remove("is-readonly"); };
  }, [ro, storeId]); // eslint-disable-line

  if (error) return <div className="page-scroll"><section className="empty"><span className="empty__icon ms">error</span><h2 className="empty__title">{error}</h2></section></div>;
  if (!ctx) return null;
  const onSale = loc.pathname.split("/").filter(Boolean).pop() === "sale";
  return (
    <>
      <BillingBanner ctx={ctx} />
      <Suspense fallback={null}><Outlet context={{ ctx, reload, ro, storeId: Number(storeId), wh: wh || null, setCartDock }} /></Suspense>
      {/* телефон: смуга каси (зміна, «До оплати») — на «Продажі», над вкладками розділів; вкладки — на кожній сторінці магазину */}
      {!wh && onSale && <CashDock ctx={ctx} cart={cartDock} reload={reload} />}
      {!wh && <MobileTabs ctx={ctx} />}
    </>
  );
}

// Товари складу: /warehouses/:whId. Склад — спільний для мережі; працюємо через магазин мережі, де є право «Склади».
export function WarehouseLayout() {
  const { whId } = useParams();
  const { warehouses } = useOutletContext();
  if (!warehouses) return null;
  const w = warehouses.warehouses.find((x) => x.id === Number(whId));
  if (!w) return <Navigate to="/warehouses" replace />;
  return <StoreLayout key={w.id} via={w.via} wh={w} />;
}

// Закріплена верхня панель сторінки; її висота → --toolbar-h (на телефоні таблиця займає рівно екран під нею).
// title / sub — назва розділу й магазин. ПК: лише для читалок (де ми — видно в бічній панелі).
// Телефон (до 768px, бічної панелі немає) — одна шапка на всіх сторінках (phone.css → «Шапка сторінки»):
//   [▦ розділи] [Назва розділу / магазин ......... значки · ⋯ · зелена «+»]
//   [пошук на всю ширину: сканер і фільтри — всередині поля]
//   [вкладки на всю ширину]
// more — вміст вікна «⋯» (рідше потрібне: вигляд списку тощо); на ПК ці керування стоять у панелі як були.
export function Toolbar({ children, className = "", stack, title, sub, more }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const setH = () => document.documentElement.style.setProperty("--toolbar-h", el.offsetHeight + "px");
    setH();
    const ro = new ResizeObserver(setH);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={`toolbar-sticky${stack ? " toolbar-sticky--stack" : ""}${children ? "" : " toolbar-sticky--bare"} ${className}`}>
      {title && (
        <div className="appbar">
          <button type="button" className="icon-btn appbar__nav" aria-label={t("nav.menu")} title={t("nav.menu")} onClick={openSections}>
            <span className="ms">apps</span></button>
          <div className="appbar__text"><h1 className="appbar__title">{title}</h1>{sub && <p className="appbar__sub">{sub}</p>}</div>
          {more && <button type="button" className="icon-btn appbar__more" aria-label={t("nav.more")} title={t("nav.more")} onClick={() => setMoreOpen(true)}>
            <span className="ms">more_horiz</span></button>}
        </div>
      )}
      {children}
      {more && <Modal open={moreOpen} onClose={() => setMoreOpen(false)} className="modal--sheet" title={title}><div className="pref-group">{more}</div></Modal>}
    </div>
  );
}
