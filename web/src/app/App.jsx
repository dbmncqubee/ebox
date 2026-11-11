// Маршрути сайту. Кабінет — бічна панель + сторінка; головна, вхід і реєстрація — звичайні сторінки.
import { Suspense, lazy, useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useApp } from "./state.jsx";
import { ConfirmModal, Once, Toasts } from "../ui/index.js";
import Layout from "./Layout.jsx";
import StoreLayout, { StoreHome, WarehouseLayout } from "./StoreLayout.jsx";
import { Login, Register } from "../pages/auth/Auth.jsx";
import Stores, { loadStoreSettings } from "../pages/stores/Stores.jsx";
import Products from "../pages/products/Products.jsx";
import { SubModal, LiqPayModal } from "../modals/Billing.jsx";
import { isDesktop } from "../lib/desktop.js";
import CloseAsk from "../desktop/CloseAsk.jsx";
import UpdateNotice from "../desktop/UpdateNotice.jsx";
import OfflineNotice from "../desktop/OfflineNotice.jsx";
import { RemotePrintUI } from "../components/print/RemotePrint.jsx";
import { PrintQueue } from "../components/print/PrintQueue.jsx";

// Частини, які потрібні не одразу, — окремими файлами: перший екран (магазини, товари, каса) вантажиться швидше,
// решта підтягується у фоні, щойно сторінка відкрилась (перехід на «Запаси» чи «Звіти» — без очікування).
const LATER = {
  landing: () => import("../pages/landing/Landing.jsx"), stock: () => import("../pages/stock/Stock.jsx"), customers: () => import("../pages/customers/Customers.jsx"),
  reports: () => import("../pages/reports/Reports.jsx"), orders: () => import("../pages/orders/Orders.jsx"), warehouses: () => import("../pages/warehouses/Warehouses.jsx"),
  settings: () => import("../modals/settings/SettingsModal.jsx"), store: loadStoreSettings, help: () => import("../modals/help/HelpModal.jsx"), info: () => import("../modals/InfoModal.jsx"),
};
const Landing = lazy(LATER.landing), Stock = lazy(LATER.stock), Customers = lazy(LATER.customers), Reports = lazy(LATER.reports);
const Orders = lazy(LATER.orders), Warehouses = lazy(LATER.warehouses);
const Design = lazy(() => import("../pages/design/Design.jsx"));   // /design — живий довідник дизайну, без входу
const SettingsModal = lazy(LATER.settings), HelpModal = lazy(LATER.help), InfoModal = lazy(LATER.info);
function usePrefetch(on) {
  useEffect(() => {
    if (!on) return undefined;
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
    const id = idle(() => { for (const [k, load] of Object.entries(LATER)) if (k !== "landing") load().catch(() => {}); });
    return () => (window.cancelIdleCallback || clearTimeout)(id);
  }, [on]);
}

// Лише для тих, хто увійшов: інакше — на сторінку входу
function Private({ children }) {
  const { me } = useApp();
  const loc = useLocation();
  if (!me) return null;
  if (!me.user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return children;
}

// Повідомлення з адреси (?flash=…&flash_kind=…) — після повернення з LiqPay
function FlashFromUrl() {
  const loc = useLocation();
  const nav = useNavigate();
  const { toast } = useApp();
  useEffect(() => {
    const q = new URLSearchParams(loc.search);
    if (!q.get("flash")) return;
    toast(q.get("flash"), q.get("flash_kind") || "success");
    q.delete("flash"); q.delete("flash_kind");
    nav({ pathname: loc.pathname, search: q.toString() ? "?" + q : "" }, { replace: true });
  }, [loc.search]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// Старі адреси /profile?tab=… (так повертає LiqPay) — відкриваємо вікно «Налаштування» на потрібному розділі
const PROFILE_TABS = { main: "account", security: "security", devices: "security", kep: "kep", billing: "billing" };
function ProfileRedirect() {
  const loc = useLocation();
  const nav = useNavigate();
  const { openModal } = useApp();
  useEffect(() => {
    const q = new URLSearchParams(loc.search);
    const tab = q.get("tab");
    openModal("settings", { section: PROFILE_TABS[tab] || "account", sub: tab === "devices" ? "devices" : loc.hash === "#bill-stores" ? "stores" : null });
    q.delete("tab");
    nav({ pathname: "/stores", search: q.toString() ? "?" + q : "" }, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export default function App() {
  const { me, modal } = useApp();
  usePrefetch(!!me?.user);
  // програма для ПК відкривається одразу в кабінеті
  const home = isDesktop ? (me?.user ? <Navigate to="/stores" replace /> : <Navigate to="/login" replace />) : <Landing />;
  return (
    <>
      <FlashFromUrl />
      <Suspense fallback={null}>
      <Routes>
        <Route path="/" element={me ? home : null} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/design" element={<Design />} />
        <Route element={<Private><Layout /></Private>}>
          <Route path="/stores" element={<Stores />} />
          <Route path="/profile" element={<ProfileRedirect />} />
          <Route path="/stores/:storeId" element={<StoreLayout />}>
            {/* головна магазину — «Продаж» (товари в наявності й чек); каталог «Товари й послуги» — окремо */}
            <Route index element={<StoreHome />} />
            <Route path="sale" element={<Products mode="sale" />} />
            <Route path="products" element={<Products />} />
            <Route path="stock" element={<Stock />} />
            <Route path="customers" element={<Customers />} />
            <Route path="reports" element={<Reports />} />
            <Route path="orders" element={<Orders />} />
            <Route path="warehouses" element={<Navigate to="/warehouses" replace />} />
          </Route>
          {/* склади — спільні для мережі, окремий розділ поруч із «Магазини» */}
          <Route path="/warehouses" element={<Warehouses />} />
          <Route path="/warehouses/:whId" element={<WarehouseLayout />}>
            <Route index element={<Products />} />
            <Route path="stock" element={<Stock />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      <Once when={modal.settings}><SettingsModal /></Once>
      <Once when={modal.help}><HelpModal /></Once>
      <Once when={modal.info}><InfoModal /></Once>
      {me?.user && <SubModal />}
      {me?.user && <LiqPayModal />}
      {me?.user && <RemotePrintUI />}
      {me?.user && <PrintQueue />}
      <ConfirmModal />
      {isDesktop && <CloseAsk />}
      <Toasts>{isDesktop && <><OfflineNotice /><UpdateNotice /></>}</Toasts>
    </>
  );
}
