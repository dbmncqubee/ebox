// Бічна панель кабінету: дерево Магазини → магазин → розділи → Склади, підписка, допомога, налаштування.
import { useEffect, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useApp } from "./state.jsx";
import { t } from "../lib/i18n.js";
import { Brand, Modal, Progress } from "../ui/index.js";
import { isDesktop } from "../lib/desktop.js";
import { local } from "../lib/storage.js";
import { NetChip } from "../desktop/OfflineNotice.jsx";
import { ShiftNav } from "./ShiftNav.jsx";

function NavItem({ to, icon, label, title, end, active, count, countTitle, sub = true }) {
  const cls = ({ isActive }) => `nav-item${sub ? " nav-item--sub" : ""}${(active ?? isActive) ? " is-active" : ""}`;
  return (
    <NavLink to={to} end={end} className={cls} title={title || label}>
      <span className="ms">{icon}</span><span className="nav-item__label">{label}</span>
      {!!count && <span className="nav-item__count" title={countTitle}>{count}</span>}
    </NavLink>
  );
}

function SubChip() {
  const { me, openModal } = useApp();
  const ms = me?.billing;
  if (!ms?.enabled || !ms.owns) return null;
  const show = ["setup", "trial", "grace", "expired"].includes(ms.state)
    || (ms.state === "active" && !ms.autorenew && ms.sub?.plan_id !== "lifetime" && ms.days_left !== null && ms.days_left <= 3);
  if (!show) return null;
  const icon = { setup: "add_card", trial: "redeem", active: "schedule", grace: "credit_card_off", expired: "lock" }[ms.state];
  const sub = ["trial", "grace", "active"].includes(ms.state) ? t("sub.days_left", { n: ms.days_left })
    : ms.state === "expired" ? t("sub.chip_expired_sub") : t("sub.chip_setup_sub", { n: ms.trial_days });
  return (
    <button type="button" className={`sub-chip sub-chip--${ms.state}${ms.state === "trial" && ms.days_left <= 2 ? " is-soon" : ""}`}
      title={t("sub.title")} onClick={() => openModal("sub")}>
      <span className="ms">{icon}</span>
      <span className="sub-chip__body">
        <b>{t("sub.chip_" + ms.state)}</b><i>{sub}</i>
        {ms.state === "trial" && ms.trial_total ? (
          <Progress sm className="my-2" value={(ms.trial_total - ms.days_left) / ms.trial_total * 100} />
        ) : null}
      </span>
    </button>
  );
}

// ---------- Дерево розгорнутої панелі: Магазини → магазини → розділи магазину; Склади → склади → розділи складу ----------
// Склад спільний для мережі магазинів — тому окрема гілка поруч із «Магазини», кожен склад — один раз.
const TREE_KEY = "ebox:nav-tree";
const readTree = () => local.json(TREE_KEY, {});
const whFromPath = (path) => Number(/^\/warehouses\/(\d+)/.exec(path)?.[1] || 0);

function TreeRow({ to, icon, label, active, current, open, onToggle, title, count, countTitle }) {
  return (
    <div className={`tree-row${active ? " is-active" : ""}${current ? " is-current" : ""}`}>
      {onToggle ? (
        <button type="button" className={`tree-row__chev${open ? " is-open" : ""}`} aria-expanded={open}
          title={open ? t("nav.branch_close") : t("nav.branch_open")} aria-label={open ? t("nav.branch_close") : t("nav.branch_open")} onClick={onToggle}>
          <span className="ms">chevron_right</span>
        </button>
      ) : <span className="tree-row__chev tree-row__chev--leaf" aria-hidden="true" />}
      <Link to={to} className="tree-row__link" title={title || label} aria-current={active ? "page" : undefined}>
        <span className="ms">{icon}</span><span className="tree-row__label">{label}</span>
        {!!count && <span className="tree-row__count" title={countTitle}>{count}</span>}
      </Link>
    </div>
  );
}

function SidebarTree({ store, stores, warehouses }) {
  const loc = useLocation();
  const [shut, setShut] = useState(readTree);      // згорнуті гілки: {stores, store, whs, ["wh:<id>"]}
  const toggle = (k) => setShut((s) => {
    const n = { ...s, [k]: !s[k] };
    local.setJson(TREE_KEY, n);
    return n;
  });
  const path = loc.pathname;
  const whId = whFromPath(path);
  const cur = store?.store;
  const base = cur ? `/stores/${cur.id}` : "";
  const can = store?.can || {};
  const whs = warehouses?.warehouses || [];
  const showWh = !!warehouses?.networks?.length;
  // відкрили склад — гілка «Склади» розкривається сама
  useEffect(() => { if (whId && shut.whs) setShut((s) => ({ ...s, whs: false })); }, [whId]); // eslint-disable-line

  // список магазинів; поточний — завжди в ньому (навіть поки список ще вантажиться)
  const list = [...(stores || [])];
  if (cur && !list.some((s) => s.id === cur.id)) list.unshift({ id: cur.id, name: cur.name });

  const sections = cur ? [
    { to: base, icon: "inventory_2", label: t("nav.products"), on: path === base, show: true },
    { to: `${base}/orders`, icon: "shopping_cart_checkout", label: t("nav.orders"), on: path === `${base}/orders`, show: can.orders, count: store.orders_new },
    { to: `${base}/stock`, icon: "inventory", label: t("nav.stock"), on: path === `${base}/stock`, show: can.stock_docs },
    { to: `${base}/customers`, icon: "group", label: t("nav.customers"), on: path === `${base}/customers`, show: can.customers },
    { to: `${base}/reports`, icon: "receipt_long", label: t("nav.reports"), on: path === `${base}/reports`, show: can.reports || can.returns },
  ].filter((x) => x.show) : [];

  return (
    <nav className="sidebar__tree" aria-label={t("nav.stores")}>
      <TreeRow to="/stores" icon="storefront" label={t("nav.stores")} active={path === "/stores"}
        open={!shut.stores} onToggle={list.length ? () => toggle("stores") : null} />
      {!shut.stores && !!list.length && (
        <div className="tree-children">
          {list.map((s) => {
            const isCur = cur && s.id === cur.id;
            if (!isCur) return <TreeRow key={s.id} to={`/stores/${s.id}`} icon="store" label={s.name} />;
            return (
              <div key={s.id} className="tree-branch">
                <TreeRow to={base} icon="store" label={cur.name} current open={!shut.store} onToggle={() => toggle("store")} />
                {!shut.store && (
                  <div className="tree-children">
                    {sections.map((x) => <TreeRow key={x.to} to={x.to} icon={x.icon} label={x.label} active={x.on} count={x.count} countTitle={t("nav.orders_new")} />)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {showWh && (
        <>
          <TreeRow to="/warehouses" icon="warehouse" label={t("nav.warehouses")} active={path === "/warehouses"}
            open={!shut.whs} onToggle={whs.length ? () => toggle("whs") : null} />
          {!shut.whs && !!whs.length && (
            <div className="tree-children">
              {whs.map((w) => {
                const atThis = whId === w.id;
                const k = `wh:${w.id}`;
                const open = atThis && !shut[k];
                return (
                  <div key={w.id} className="tree-branch">
                    <TreeRow to={`/warehouses/${w.id}`} icon="warehouse" label={w.name} current={atThis}
                      title={warehouses.networks.length > 1 ? `${w.name} · ${w.network_name}` : w.name}
                      open={open} onToggle={atThis ? () => toggle(k) : null} />
                    {open && (
                      <div className="tree-children">
                        <TreeRow to={`/warehouses/${w.id}`} icon="inventory_2" label={t("nav.products")} title={`${w.name} · ${t("nav.products")}`} active />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </nav>
  );
}

// ---------- Телефон: нижня панель (до 4 головних розділів + «Меню») і меню знизу з рештою ----------
// Пункти — квадратні кнопки-значки без підпису (підпис — у title і для читалок), як у згорнутій бічній панелі.
function TabItem({ to, icon, label, active, count, onClick }) {
  const inner = (
    <>
      <span className="mnav__icon"><span className="ms">{icon}</span>{!!count && <span className="mnav__count">{count > 99 ? "99+" : count}</span>}</span>
      <span className="mnav__label">{label}</span>
    </>
  );
  const cls = `mnav__item${active ? " is-active" : ""}`;
  return to
    ? <Link to={to} className={cls} title={label} aria-current={active ? "page" : undefined}>{inner}</Link>
    : <button type="button" className={cls} title={label} aria-expanded={active} onClick={onClick}>{inner}</button>;
}
function SheetItem({ to, icon, label, active, count, onClick, sub }) {
  const body = (
    <>
      <span className="ms">{icon}</span>
      <span className="mnav-sheet__label">{label}{sub && <small>{sub}</small>}</span>
      {!!count && <span className="nav-item__count mnav-sheet__count">{count}</span>}
      {to && <span className="ms mnav-sheet__chev">chevron_right</span>}
    </>
  );
  const cls = `mnav-sheet__item${active ? " is-active" : ""}`;
  return to ? <Link to={to} className={cls} aria-current={active ? "page" : undefined} onClick={onClick}>{body}</Link>
    : <button type="button" className={cls} onClick={onClick}>{body}</button>;
}

export function MobileNav({ store, stores, warehouses }) {
  const { modal, openModal } = useApp();
  const loc = useLocation();
  const [menu, setMenu] = useState(false);
  useEffect(() => { setMenu(false); }, [loc.pathname]);
  const path = loc.pathname;
  const can = store?.can || {};
  const base = store ? `/stores/${store.store.id}` : "";
  const whId = whFromPath(path);
  const whs = warehouses?.warehouses || [];
  const hasWh = !!warehouses?.networks?.length;
  const sections = store ? [
    { key: "products", to: base, icon: "inventory_2", label: t("nav.products_short"), on: path === base, show: true },
    { key: "orders", to: `${base}/orders`, icon: "shopping_cart_checkout", label: t("nav.orders"), on: path === `${base}/orders`, show: can.orders, count: store.orders_new },
    { key: "customers", to: `${base}/customers`, icon: "group", label: t("nav.customers"), on: path === `${base}/customers`, show: can.customers },
    { key: "reports", to: `${base}/reports`, icon: "receipt_long", label: t("nav.reports"), on: path === `${base}/reports`, show: can.reports || can.returns },
    { key: "stock", to: `${base}/stock`, icon: "inventory", label: t("nav.stock"), on: path === `${base}/stock`, show: can.stock_docs },
  ].filter((x) => x.show) : [];
  const go = (fn) => () => { setMenu(false); fn(); };
  // поза магазином: Магазини, Склади, Допомога, Налаштування — усе вміщається без меню
  if (!store) {
    return (
      <nav className="mnav" aria-label={t("nav.stores")}>
        <TabItem to="/stores" icon="storefront" label={t("nav.stores")} active={path === "/stores"} />
        {hasWh && <TabItem to="/warehouses" icon="warehouse" label={t("nav.warehouses")} active={path.startsWith("/warehouses")} />}
        <TabItem icon="help" label={t("help.nav")} active={!!modal.help} onClick={() => openModal("help")} />
        <TabItem icon="settings" label={t("nav.settings")} active={!!modal.settings} onClick={() => openModal("settings")} />
      </nav>
    );
  }
  const bar = sections.slice(0, 4), rest = sections.slice(4);
  const others = (stores || []).filter((s) => s.id !== store.store.id);
  return (
    <>
      <nav className="mnav" aria-label={store.store.name}>
        {bar.map((x) => <TabItem key={x.key} to={x.to} icon={x.icon} label={x.label} active={x.on && !menu} count={x.count} />)}
        <TabItem icon="menu" label={t("nav.menu")} active={menu || rest.some((x) => x.on)} onClick={() => setMenu((m) => !m)} />
      </nav>
      <Modal open={menu} onClose={() => setMenu(false)} className="modal--sheet mnav-sheet" title={store.store.name}>
        <SubChip />
        {rest.length > 0 && (
          <div className="mnav-sheet__group">
            {rest.map((x) => <SheetItem key={x.key} to={x.to} icon={x.icon} label={x.label} active={x.on} count={x.count} onClick={() => setMenu(false)} />)}
          </div>
        )}
        <div className="mnav-sheet__group">
          <SheetItem to="/stores" icon="storefront" label={t("nav.stores")} onClick={() => setMenu(false)} />
          {others.slice(0, 5).map((s) => <SheetItem key={s.id} to={`/stores/${s.id}`} icon="store" label={s.name} onClick={() => setMenu(false)} />)}
          {hasWh && <SheetItem to="/warehouses" icon="warehouse" label={t("nav.warehouses")} active={path === "/warehouses"} onClick={() => setMenu(false)} />}
          {hasWh && whs.slice(0, 5).map((w) => <SheetItem key={w.id} to={`/warehouses/${w.id}`} icon="warehouse" label={w.name} active={whId === w.id} onClick={() => setMenu(false)} />)}
        </div>
        <div className="mnav-sheet__group">
          <SheetItem icon="help" label={t("help.nav")} onClick={go(() => openModal("help"))} />
          <SheetItem icon="settings" label={t("nav.settings")} onClick={go(() => openModal("settings"))} />
        </div>
      </Modal>
    </>
  );
}

export function Sidebar({ store, stores, warehouses }) {
  const { modal, openModal } = useApp();
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(document.documentElement.dataset.sidebar === "collapsed");
  const toggle = () => {
    const next = !collapsed;
    if (next) document.documentElement.dataset.sidebar = "collapsed"; else delete document.documentElement.dataset.sidebar;
    document.cookie = `sidebar=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
    setCollapsed(next);
  };
  const can = store?.can || {};
  const base = store ? `/stores/${store.store.id}` : "";
  const whId = whFromPath(loc.pathname);
  const curWh = whId ? (warehouses?.warehouses || []).find((w) => w.id === whId) : null;
  const label = collapsed ? t("nav.expand") : t("nav.collapse");
  return (
    <aside className="sidebar">
      <div className="sidebar__top">
        {isDesktop
          ? <Link className="sidebar__brand" to="/stores" title={t("nav.stores")}><Brand /></Link>
          : <a className="sidebar__brand" href="/" title={t("nav.home")}><Brand /></a>}
        <button type="button" className="icon-btn sidebar__toggle" title={label} aria-label={label} onClick={toggle}>
          <span className="ms sidebar__toggle-close">left_panel_close</span>
          <span className="ms sidebar__toggle-open">left_panel_open</span>
        </button>
      </div>
      {/* розгорнута панель на ПК — дерево; згорнута панель і телефон — компактне меню нижче */}
      <SidebarTree store={store} stores={stores} warehouses={warehouses} />
      <nav className="sidebar__nav sidebar__nav--compact">
        <NavItem to="/stores" end icon="storefront" label={t("nav.stores")} sub={false} />
        {store && (
          <div className="nav-tree">
            <div className="nav-tree__node" title={store.store.name}>
              <span className="ms">store</span><span className="nav-tree__name">{store.store.name}</span>
            </div>
            <div className="nav-tree__children">
              <NavItem to={base} end icon="inventory_2" label={t("nav.products")} />
              {can.orders && <NavItem to={`${base}/orders`} icon="shopping_cart_checkout" label={t("nav.orders")} count={store.orders_new} countTitle={t("nav.orders_new")} />}
              {can.stock_docs && <NavItem to={`${base}/stock`} icon="inventory" label={t("nav.stock")} />}
              {can.customers && <NavItem to={`${base}/customers`} icon="group" label={t("nav.customers")} />}
              {(can.reports || can.returns) && <NavItem to={`${base}/reports`} icon="receipt_long" label={t("nav.reports")} />}
            </div>
          </div>
        )}
        {!!warehouses?.networks?.length && <NavItem to="/warehouses" end icon="warehouse" label={t("nav.warehouses")} sub={false} />}
        {/* відкритий склад — окремий вузол, як магазин: назва складу, під нею його розділи */}
        {curWh && (
          <div className="nav-tree">
            <div className="nav-tree__node" title={curWh.name}>
              <span className="ms">warehouse</span><span className="nav-tree__name">{curWh.name}</span>
            </div>
            <div className="nav-tree__children">
              <NavItem to={`/warehouses/${curWh.id}`} icon="inventory_2" label={t("nav.products")} title={`${curWh.name} · ${t("nav.products")}`} active />
            </div>
          </div>
        )}
      </nav>
      <div className="sidebar__footer">
        {/* програма для ПК без зв'язку — значок тут, а не повідомлення поверх сторінки */}
        {isDesktop && <NetChip />}
        {/* зміна каси відкритого магазину: відкрити / меню відкритої зміни — під станом зв'язку, над «Допомогою» */}
        <ShiftNav store={store} />
        <SubChip />
        <button type="button" className="nav-item" title={t("help.title")} onClick={() => openModal("help")}>
          <span className="ms">help</span><span className="nav-item__label">{t("help.nav")}</span>
        </button>
        {/* профіль, пароль, підписка, тема, вихід — усе у вікні «Налаштування» (як у Discord) */}
        <button type="button" className={`nav-item${modal.settings ? " is-active" : ""}`} title={t("nav.settings")} onClick={() => openModal("settings")}>
          <span className="ms">settings</span><span className="nav-item__label">{t("nav.settings")}</span>
        </button>
      </div>
    </aside>
  );
}
