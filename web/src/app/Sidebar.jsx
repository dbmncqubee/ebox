// Бічна панель кабінету: перемикач магазину чи складу, розділи відкритого місця, підписка, допомога, налаштування.
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useApp } from "./state.jsx";
import { t } from "../lib/i18n.js";
import { Avatar, Brand, Modal, Progress } from "../ui/index.js";
import { isDesktop } from "../lib/desktop.js";
import { local } from "../lib/storage.js";
import { NetChip } from "../desktop/OfflineNotice.jsx";
import { ShiftNav } from "./ShiftNav.jsx";
import { SECTIONS_EVENT } from "../lib/phone.js";
import { openPlaceSettings } from "./PlaceSettings.jsx";
import { openPrintQueue, usePrintQueue } from "../components/print/PrintQueue.jsx";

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

// ---------- Вибір місця: магазин чи склад — ОДИН перемикач на всіх пристроях ----------
// ПК — картка «де ми зараз» угорі панелі, список під нею; згорнута панель і планшет — квадратна кнопка-значок,
// список праворуч від неї; телефон — рядок у меню, список розгортається під ним (MobileNav). Список той самий:
// дві групи — «Магазини» і «Склади» (склад спільний для мережі — кожен один раз), понад 6 місць — ще й пошук.
// Під перемикачем — розділи відкритого місця одним рівним списком.
const whFromPath = (path) => Number(/^\/warehouses\/(\d+)/.exec(path)?.[1] || 0);
const PICK_SEARCH_FROM = 7;

// де ми зараз і що є в списку — однаково для панелі ПК і меню телефона
function usePlaces({ store, stores, warehouses }) {
  const path = useLocation().pathname;
  const cur = store?.store;
  const whId = whFromPath(path);
  const whs = warehouses?.warehouses || [];
  const hasWh = !!warehouses?.networks?.length;
  const manyNets = (warehouses?.networks?.length || 0) > 1;
  const curWh = !cur && whId ? whs.find((w) => w.id === whId) || null : null;
  const shops = [...(stores || [])];
  if (cur && !shops.some((x) => x.id === cur.id)) shops.unshift({ id: cur.id, name: cur.name, owner: !!store?.is_owner });
  const title = cur?.name || curWh?.name || t("nav.pick_place");
  const sub = cur ? [t("nav.place_store"), cur.address].filter(Boolean).join(" · ")
    : curWh ? [t("nav.place_wh"), manyNets ? curWh.network_name : curWh.address].filter(Boolean).join(" · ")
    : path === "/warehouses" ? t("nav.all_warehouses") : t("nav.all_stores");
  return { path, cur, curWh, shops, whs, hasWh, manyNets, title, sub, icon: curWh ? "warehouse" : "storefront" };
}

// рядок списку: перехід у місце; праворуч — галочка (де ми зараз) і шестерня «Налаштувати» (якщо є право):
// налаштування відкриваються вікном на поточній сторінці (app/PlaceSettings.jsx), без переходу
function PlaceMenuItem({ to, icon, label, sub, active, onGo, settings, settingsLabel }) {
  const item = (
    <Link to={to} className={`place-menu__item${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined} onClick={onGo}>
      <span className="ms">{icon}</span>
      <span className="place-menu__label">{label}{sub && <small>{sub}</small>}</span>
      {active && <span className="ms place-menu__check">check</span>}
    </Link>
  );
  if (!settings) return item;
  return (
    <div className="place-menu__row">
      {item}
      <button type="button" className="icon-btn place-menu__gear" title={settingsLabel} aria-label={`${settingsLabel}: ${label}`}
        onClick={() => { onGo?.(); openPlaceSettings(settings); }}><span className="ms">settings</span></button>
    </div>
  );
}

// сам список: пошук (якщо місць багато), «Магазини», «Склади»
function PlaceMenu({ places, onGo, autoFocus }) {
  const { path, cur, curWh, shops, whs, hasWh, manyNets } = places;
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (txt) => !words.length || words.every((w) => txt.toLowerCase().includes(w));
  const shopItems = shops.filter((x) => hit(`${x.name} ${x.address || ""}`));
  const whItems = whs.filter((w) => hit(`${w.name} ${w.network_name || ""} ${w.address || ""}`));
  return (
    <>
      {shops.length + whs.length >= PICK_SEARCH_FROM && (
        <div className="search place-menu__search">
          <span className="ms search__icon" aria-hidden="true">search</span>
          <input className="search__input" type="search" inputMode="search" enterKeyHint="search" autoFocus={autoFocus} autoComplete="off" spellCheck="false"
            placeholder={t("nav.find_place")} aria-label={t("nav.find_place")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <div className="place-menu__list">
        <p className="place-menu__group">{t("nav.stores")}</p>
        {shopItems.map((x) => <PlaceMenuItem key={`s${x.id}`} to={`/stores/${x.id}`} icon="store" label={x.name} sub={x.address} active={cur?.id === x.id} onGo={onGo}
          settings={x.owner ? { store: x.id } : null} settingsLabel={t("nav.store_settings")} />)}
        {!shopItems.length && <p className="place-menu__none">{t("search.nothing")}</p>}
        <PlaceMenuItem to="/stores" icon="storefront" label={t("nav.all_stores")} active={path === "/stores"} onGo={onGo} />
        {hasWh && <>
          <p className="place-menu__group">{t("nav.warehouses")}</p>
          {whItems.map((w) => <PlaceMenuItem key={`w${w.id}`} to={`/warehouses/${w.id}`} icon="warehouse" label={w.name}
            sub={manyNets ? w.network_name : w.address} active={curWh?.id === w.id} onGo={onGo}
            settings={w.manage_via ? { wh: w.id } : null} settingsLabel={t("nav.wh_settings")} />)}
          {!whItems.length && <p className="place-menu__none">{t("search.nothing")}</p>}
          <PlaceMenuItem to="/warehouses" icon="warehouse" label={t("nav.all_warehouses")} active={path === "/warehouses"} onGo={onGo} />
        </>}
      </div>
    </>
  );
}

// перемикач у бічній панелі: картка (ПК) або квадратна кнопка-значок (згорнута панель, планшет)
function PlaceSwitch({ places, compact }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const btn = useRef(null);
  // список прив'язаний до вікна (fixed): панель гортається й обрізала б його; ПК — під карткою, значок — праворуч від нього
  const toggle = () => {
    if (open) { setOpen(false); return; }
    const r = btn.current.getBoundingClientRect();
    setPos(compact ? { top: r.top, left: r.right + 12 } : { top: r.bottom + 8, left: r.left, width: Math.max(r.width, 320) });
    setOpen(true);
  };
  useEffect(() => { setOpen(false); }, [places.path]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className={`place-switch${compact ? " place-switch--compact" : ""}`} ref={ref}>
      <button type="button" ref={btn} className={`place-switch__btn${open ? " is-open" : ""}`} aria-expanded={open} aria-haspopup="dialog"
        title={compact ? `${places.title} — ${t("nav.switch_place")}` : t("nav.switch_place")} aria-label={compact ? t("nav.switch_place") : undefined}
        onClick={toggle}>
        <span className="tile"><span className="ms">{places.icon}</span></span>
        <span className="place-switch__text"><b>{places.title}</b><small>{places.sub}</small></span>
        <span className="ms place-switch__chev">unfold_more</span>
      </button>
      {open && pos && (
        <div className="place-menu popover" role="dialog" aria-label={t("nav.switch_place")}
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: `calc(100dvh - ${Math.round(pos.top)}px - 1rem)` }}>
          <PlaceMenu places={places} onGo={() => setOpen(false)} autoFocus />
        </div>
      )}
    </div>
  );
}

// розділи відкритого місця: магазин — товари, замовлення, запаси, клієнти, звіти; склад — товари; ніде — нічого
function placeSections(places, store) {
  const { cur, curWh } = places;
  const can = store?.can || {};
  const base = cur ? `/stores/${cur.id}` : "";
  if (cur) return [
    // «Продаж» — окремо від каталогу: товари в наявності плитками й чек (pages/products/Products.jsx, mode="sale")
    { key: "sale", to: `${base}/sale`, icon: "point_of_sale", label: t("nav.sale"), short: t("nav.sale"), show: can.sell },
    { key: "products", to: base, icon: "inventory_2", label: t("nav.products"), short: t("nav.products_short"), end: true, show: true },
    { key: "orders", to: `${base}/orders`, icon: "shopping_cart_checkout", label: t("nav.orders"), show: can.orders, count: store.orders_new },
    { key: "stock", to: `${base}/stock`, icon: "inventory", label: t("nav.stock"), show: can.stock_docs },
    { key: "customers", to: `${base}/customers`, icon: "group", label: t("nav.customers"), show: can.customers },
    { key: "reports", to: `${base}/reports`, icon: "receipt_long", label: t("nav.reports"), show: can.reports || can.returns },
  ].filter((x) => x.show);
  if (curWh) return [{ key: "wh", to: `/warehouses/${curWh.id}`, icon: "inventory_2", label: t("nav.products"), short: t("nav.products_short"), end: true }];
  // місце не обрано — окремих кнопок «Магазини» / «Склади» немає: вибір лише через перемикач місця (PlaceSwitch / PlacePicker)
  return [];
}

// ---------- Телефон (до 768px): вікно розділів ----------
// Нижніх кнопок розділів немає — низ екрана віддано касі (CashDock). Розділи відкриває квадратна кнопка ліворуч від назви
// сторінки (Toolbar → openSections): вікно знизу, під великий палець — угорі магазин (змінити), плитки розділів із лічильниками,
// унизу «Допомога» й «Налаштування».
function Tile({ to, icon, label, active, count, onClick, wide, full }) {
  const body = (
    <>
      <span className="ms">{icon}</span><span className="nav-tile__label">{label}</span>
      {!!count && <span className="nav-tile__count">{count > 99 ? "99+" : count}</span>}
    </>
  );
  const cls = `nav-tile${wide ? " nav-tile--row" : ""}${full ? " col-span-full" : ""}${active ? " is-active" : ""}`;
  return to ? <Link to={to} className={cls} aria-current={active ? "page" : undefined} onClick={onClick}>{body}</Link>
    : <button type="button" className={cls} onClick={onClick}>{body}</button>;
}
// Вибір місця в меню телефона: рядок «де ми зараз ▾»; розгорнуто — той самий список, що на ПК (Магазини / Склади, пошук)
function PlacePicker({ places, open, onToggle, onGo }) {
  return (
    <div className="mnav-sheet__group">
      <button type="button" className="mnav-sheet__item" aria-expanded={open} onClick={onToggle}>
        <span className="ms">{places.icon}</span>
        <span className="mnav-sheet__label">{places.title}<small>{places.sub}</small></span>
        <span className="ms mnav-sheet__chev">{open ? "expand_less" : "expand_more"}</span>
      </button>
      {open && <div className="place-menu place-menu--inline"><PlaceMenu places={places} onGo={onGo} /></div>}
    </div>
  );
}

export function MobileNav({ store, stores, warehouses }) {
  const { openModal } = useApp();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(null);           // список місць розгорнуто: true / false (null — як заведено, див. shown)
  useEffect(() => {
    const on = () => { setPick(null); setOpen(true); };
    window.addEventListener(SECTIONS_EVENT, on);
    return () => window.removeEventListener(SECTIONS_EVENT, on);
  }, []);
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  const path = loc.pathname;
  const places = usePlaces({ store, stores, warehouses });
  const close = () => setOpen(false);
  // плитки — розділи відкритого місця; магазини й склади — в одному пункті вибору місця вгорі
  const tiles = placeSections(places, store).map((x) => ({ ...x, label: x.short || x.label, on: path === x.to }));
  // за замовчуванням список місць відкритий на сторінках-переліках («Магазини» / «Склади») і коли місце не обрано
  const shown = pick ?? (path === "/stores" || path === "/warehouses" || (!places.cur && !places.curWh));
  const go = (fn) => () => { close(); fn(); };
  const pq = usePrintQueue();
  return (
    <Modal open={open} onClose={close} className="modal--sheet mnav-sheet" title={t("nav.menu")}>
      <SubChip />
      <PlacePicker places={places} open={shown} onToggle={() => setPick(!shown)} onGo={close} />
      {tiles.length > 0 && (
        <div className="nav-tiles">
          {tiles.map((x) => <Tile key={x.key} to={x.to} icon={x.icon} label={x.label} active={x.on} count={x.count} onClick={close} />)}
        </div>
      )}
      <div className="nav-tiles nav-tiles--row">
        {pq.shown && <Tile wide full icon="print" label={t("pq.title")} count={pq.count} onClick={go(openPrintQueue)} />}
        <Tile wide icon="help" label={t("help.nav")} onClick={go(() => openModal("help"))} />
        <Tile wide icon="settings" label={t("nav.settings")} onClick={go(() => openModal("settings"))} />
      </div>
    </Modal>
  );
}

export function Sidebar({ store, stores, warehouses }) {
  const { me, openModal } = useApp();
  const [collapsed, setCollapsed] = useState(document.documentElement.dataset.sidebar === "collapsed");
  const toggle = () => {
    const next = !collapsed;
    if (next) document.documentElement.dataset.sidebar = "collapsed"; else delete document.documentElement.dataset.sidebar;
    document.cookie = `sidebar=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
    setCollapsed(next);
  };
  const places = usePlaces({ store, stores, warehouses });
  const sections = placeSections(places, store);
  const label = collapsed ? t("nav.expand") : t("nav.collapse");
  const pq = usePrintQueue();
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
      {/* розгорнута панель на ПК — картка-перемикач і розділи; згорнута панель і планшет — значок-перемикач і розділи значками */}
      <div className="sidebar__tree sidebar__places">
        <PlaceSwitch places={places} />
        <nav className="sidebar__sections" aria-label={places.title}>
          {sections.map((x) => <NavItem key={x.key} to={x.to} end={x.end} icon={x.icon} label={x.label} count={x.count} countTitle={t("nav.orders_new")} sub={false} />)}
        </nav>
      </div>
      <nav className="sidebar__nav sidebar__nav--compact">
        <PlaceSwitch places={places} compact />
        {sections.map((x) => <NavItem key={x.key} to={x.to} end={x.end} icon={x.icon} label={x.label} count={x.count} countTitle={t("nav.orders_new")} sub={false} />)}
      </nav>
      <div className="sidebar__footer">
        {/* програма для ПК без зв'язку — значок тут, а не повідомлення поверх сторінки */}
        {isDesktop && <NetChip />}
        {/* зміна каси відкритого магазину: відкрити / меню відкритої зміни — під станом зв'язку, над «Допомогою» */}
        <ShiftNav store={store} />
        <SubChip />
        {/* черга друку на касах: телефон — свої завдання, ПК-каса — завдання для неї; лічильник — ще не надруковані */}
        {pq.shown && (
          <button type="button" className="nav-item" title={t("pq.title")} onClick={openPrintQueue}>
            <span className="ms">print</span><span className="nav-item__label">{t("pq.title")}</span>
            {!!pq.count && <span className="nav-item__count" title={t("pq.count_title")}>{pq.count}</span>}
          </button>
        )}
        <button type="button" className="nav-item" title={t("help.title")} onClick={() => openModal("help")}>
          <span className="ms">help</span><span className="nav-item__label">{t("help.nav")}</span>
        </button>
        {/* хто працює: аватар, прізвище й ім'я — профіль; шестерня праворуч — «Налаштування» (профіль, пароль, підписка, тема, друк…) */}
        <div className="side-user">
          <button type="button" className="side-user__me" title={me?.user?.full_name || t("nav.settings")} onClick={() => openModal("settings")}>
            <Avatar user={me?.user} className="side-user__ava" />
            <span className="side-user__name">{[me?.user?.last_name, me?.user?.first_name].filter(Boolean).join(" ") || me?.user?.full_name}</span>
          </button>
          <button type="button" className="icon-btn side-user__gear" aria-label={t("nav.settings")} title={t("nav.settings")} onClick={() => openModal("settings")}>
            <span className="ms">settings</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
