// Телефон (до 768px): вкладки розділів унизу екрана на кожній сторінці магазину — як у POS-програмах і більшості
// мобільних застосунків: Продаж, Товари, Запаси, Звіти й «Ще» (усе інше: магазини й склади, клієнти, замовлення,
// допомога, налаштування — вікно розділів, app/Sidebar.jsx → MobileNav). Немає права — вкладки немає.
// На «Продажі» над вкладками — смуга каси (зміна й «До оплати», app/CashDock.jsx).
import { NavLink } from "react-router-dom";
import { t } from "../lib/i18n.js";
import { openSections } from "../lib/phone.js";

export function MobileTabs({ ctx }) {
  const can = ctx.can || {};
  const base = `/stores/${ctx.store.id}`;
  const tabs = [
    can.sell && { to: `${base}/sale`, icon: "point_of_sale", label: t("nav.sale") },
    can.products !== false && { to: `${base}/products`, icon: "inventory_2", label: t("nav.products_short") },
    can.stock_docs && { to: `${base}/stock`, icon: "inventory", label: t("nav.stock") },
    (can.reports || can.returns) && { to: `${base}/reports`, icon: "receipt_long", label: t("nav.reports") },
  ].filter(Boolean);
  return (
    <nav className="mtabs" aria-label={t("nav.menu")}>
      {tabs.map((x) => (
        <NavLink key={x.to} to={x.to} end={x.end} className={({ isActive }) => `mtabs__item${isActive ? " is-active" : ""}`}>
          <span className="ms">{x.icon}</span><span className="mtabs__label">{x.label}</span>
        </NavLink>
      ))}
      <button type="button" className="mtabs__item" onClick={openSections}>
        <span className="ms">menu</span><span className="mtabs__label">{t("nav.more_tab")}</span>
      </button>
    </nav>
  );
}
