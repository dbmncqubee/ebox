// Бічна панель кабінету: перемикач магазину чи складу, розділи відкритого місця, підписка, допомога, налаштування.
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useApp } from "./state.jsx";
import { t } from "../lib/i18n.js";
import { Brand, Modal, Progress } from "../ui/index.js";
import { isDesktop } from "../lib/desktop.js";
import { NetChip } from "../desktop/OfflineNotice.jsx";
import { ProfileMenu } from "./ProfileMenu.jsx";
import { SECTIONS_EVENT } from "../lib/phone.js";
import { openPlaceSettings } from "./PlaceSettings.jsx";
import { openPrintQueue, usePrintQueue } from "../components/print/PrintQueue.jsx";

function NavItem({ to, icon, label, end, count, countTitle }) {
  const cls = ({ isActive }) => `nav-item${isActive ? " is-active" : ""}`;
  return (
    <NavLink to={to} end={end} className={cls} title={label}>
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
  return { path, cur, curWh, shops, whs, hasWh, manyNets, title };
}

// рядок списку: перехід у місце; праворуч — галочка (де ми зараз) і шестерня «Налаштувати» (якщо є право):
// налаштування відкриваються вікном на поточній сторінці (app/PlaceSettings.jsx), без переходу
function PlaceMenuItem({ to, icon, label, sub, active, onGo, settings, settingsLabel }) {
  const item = (
    <Link to={to} className={`place-menu__item${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined} onClick={onGo}>
      <span className="ms">{icon}</span>
      <span className="place-menu__label">{label}{sub && <small>{sub}</small>}</span>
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

// сам список: магазини (only="shops") або склади (only="whs"); пошук — якщо їх багато
function PlaceMenu({ places, only, onGo, autoFocus }) {
  const { path, cur, curWh, shops, whs, manyNets } = places;
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (txt) => !words.length || words.every((w) => txt.toLowerCase().includes(w));
  const shopItems = shops.filter((x) => hit(`${x.name} ${x.address || ""}`));
  const whItems = whs.filter((w) => hit(`${w.name} ${w.network_name || ""} ${w.address || ""}`));
  const many = (only === "whs" ? whs.length : shops.length) >= PICK_SEARCH_FROM;
  return (
    <>
      {many && (
        <div className="search place-menu__search">
          <span className="ms search__icon" aria-hidden="true">search</span>
          <input className="search__input" type="search" inputMode="search" enterKeyHint="search" autoFocus={autoFocus} autoComplete="off" spellCheck="false"
            placeholder={t("nav.find_place")} aria-label={t("nav.find_place")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <div className="place-menu__list">
        {only === "whs" ? <>
          {whItems.map((w) => <PlaceMenuItem key={`w${w.id}`} to={`/warehouses/${w.id}`} icon="warehouse" label={w.name}
            sub={manyNets ? w.network_name : w.address} active={curWh?.id === w.id} onGo={onGo}
            settings={w.manage_via ? { wh: w.id } : null} settingsLabel={t("nav.wh_settings")} />)}
          {!whItems.length && <p className="place-menu__none">{t("search.nothing")}</p>}
          <PlaceMenuItem to="/warehouses" icon="warehouse" label={t("nav.all_warehouses")} active={path === "/warehouses"} onGo={onGo} />
        </> : <>
          {shopItems.map((x) => <PlaceMenuItem key={`s${x.id}`} to={`/stores/${x.id}`} icon="store" label={x.name} sub={x.address} active={cur?.id === x.id} onGo={onGo}
            settings={x.owner ? { store: x.id } : null} settingsLabel={t("nav.store_settings")} />)}
          {!shopItems.length && <p className="place-menu__none">{t("search.nothing")}</p>}
          <PlaceMenuItem to="/stores" icon="storefront" label={t("nav.all_stores")} active={path === "/stores"} onGo={onGo} />
        </>}
      </div>
    </>
  );
}

// Що показує кнопка вибору: магазини — відкритий магазин (або «Магазини»), склади — відкритий склад (або «Склади»);
// кнопка не поточного виду місця — приглушена (is-idle)
function switchInfo(places, only) {
  const whs = only === "whs";
  const here = whs ? places.curWh : places.cur;
  return { icon: whs ? "warehouse" : "store", title: here?.name || t(whs ? "nav.warehouses" : "nav.stores"), idle: !here,
    label: t(whs ? "nav.pick_wh" : "nav.pick_store") };
}

// перемикач у бічній панелі: картка (ПК) або квадратна кнопка-значок (згорнута панель, планшет). Магазини й склади —
// дві окремі кнопки (магазини вгорі, склади під ними), кожна зі своїм списком
function PlaceSwitch({ places, only = "shops", compact }) {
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
  const info = switchInfo(places, only);
  return (
    <div className={`place-switch${compact ? " place-switch--compact" : ""}`} ref={ref}>
      <button type="button" ref={btn} className={`nav-item place-switch__btn${open ? " is-open" : ""}${info.idle ? " is-idle" : ""}`} aria-expanded={open} aria-haspopup="dialog"
        title={`${info.title} — ${info.label}`} aria-label={compact ? info.label : undefined} data-place-switch={only}
        onClick={toggle}>
        <span className="ms">{info.icon}</span>
        <span className="nav-item__label">{info.title}</span>
        <span className="ms place-switch__chev">unfold_more</span>
      </button>
      {open && pos && (
        <div className="place-menu popover" role="dialog" aria-label={info.label}
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: `calc(100dvh - ${Math.round(pos.top)}px - 1rem)` }}>
          <PlaceMenu places={places} only={only} onGo={() => setOpen(false)} autoFocus />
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
    { key: "products", to: `${base}/products`, icon: "inventory_2", label: t("nav.products"), short: t("nav.products_short"), show: can.products !== false },
    { key: "orders", to: `${base}/orders`, icon: "shopping_cart_checkout", label: t("nav.orders"), show: can.orders, count: store.orders_new, countTitle: t("nav.orders_new") },
    { key: "stock", to: `${base}/stock`, icon: "inventory", label: t("nav.stock"), show: can.stock_docs, count: store.stock_waiting, countTitle: t("nav.stock_waiting") },
    { key: "customers", to: `${base}/customers`, icon: "group", label: t("nav.customers"), show: can.customers },
    { key: "reports", to: `${base}/reports`, icon: "receipt_long", label: t("nav.reports"), show: can.reports || can.returns },
  ].filter((x) => x.show);
  // склад: його товари й «Запаси» (прихід на склад, переміщення в магазини, списання, інвентаризація)
  // на складі послуг не буває — пункт так і зветься «Товари»
  if (curWh) return [{ key: "wh", to: `/warehouses/${curWh.id}`, icon: "inventory_2", label: t("pkind.goods"), short: t("pkind.goods"), end: true },
    ...(curWh.stock ? [{ key: "wh-stock", to: `/warehouses/${curWh.id}/stock`, icon: "inventory", label: t("nav.stock") }] : [])];
  // місце не обрано — окремих кнопок «Магазини» / «Склади» немає: вибір лише через перемикач місця (PlaceSwitch / PlacePicker)
  return [];
}

// ---------- Телефон (до 768px): вікно розділів ----------
// Розділи відкривають «Ще» у вкладках унизу (MobileTabs) і квадратна кнопка ліворуч від назви сторінки (Toolbar → openSections):
// вікно знизу, під великий палець — угорі магазин (змінити), плитки розділів із лічильниками, унизу «Допомога» й «Налаштування».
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
// Вибір місця в меню телефона: як на ПК — окремо «Магазин ▾» і під ним «Склад ▾»; розгорнуто — той самий список
function PlacePicker({ places, only, open, onToggle, onGo }) {
  const info = switchInfo(places, only);
  return (
    <div className="mnav-sheet__group">
      <button type="button" className={`mnav-sheet__item${info.idle ? " is-idle" : ""}`} aria-expanded={open} onClick={onToggle} data-place-switch={only}>
        <span className="ms">{info.icon}</span>
        <span className="mnav-sheet__label">{info.title}<small>{t(only === "whs" ? "nav.place_wh" : "nav.place_store")}</small></span>
        <span className="ms mnav-sheet__chev">{open ? "expand_less" : "expand_more"}</span>
      </button>
      {open && <div className="place-menu place-menu--inline"><PlaceMenu places={places} only={only} onGo={onGo} /></div>}
    </div>
  );
}

export function MobileNav({ store, stores, warehouses }) {
  const { openModal } = useApp();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(null);           // який список розгорнуто: "shops" / "whs" / "" (null — як заведено, див. shown)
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
  // за замовчуванням відкритий список на сторінках-переліках («Магазини» / «Склади») і коли місце не обрано
  const shown = pick ?? (path === "/warehouses" ? "whs" : path === "/stores" || (!places.cur && !places.curWh) ? "shops" : "");
  const toggle = (only) => () => setPick(shown === only ? "" : only);
  const go = (fn) => () => { close(); fn(); };
  const pq = usePrintQueue();
  return (
    <Modal open={open} onClose={close} className="modal--sheet mnav-sheet" title={t("nav.menu")}>
      <SubChip />
      <PlacePicker places={places} only="shops" open={shown === "shops"} onToggle={toggle("shops")} onGo={close} />
      {places.hasWh && <PlacePicker places={places} only="whs" open={shown === "whs"} onToggle={toggle("whs")} onGo={close} />}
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
  const { openModal } = useApp();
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
        <PlaceSwitch places={places} only="shops" />
        {places.hasWh && <PlaceSwitch places={places} only="whs" />}
        <nav className="sidebar__sections" aria-label={places.title}>
          {sections.map((x) => <NavItem key={x.key} to={x.to} end={x.end} icon={x.icon} label={x.label} count={x.count} countTitle={x.countTitle} />)}
        </nav>
      </div>
      <nav className="sidebar__nav sidebar__nav--compact">
        <PlaceSwitch places={places} only="shops" compact />
        {places.hasWh && <PlaceSwitch places={places} only="whs" compact />}
        {sections.map((x) => <NavItem key={x.key} to={x.to} end={x.end} icon={x.icon} label={x.label} count={x.count} countTitle={x.countTitle} />)}
      </nav>
      <div className="sidebar__footer">
        {/* програма для ПК без зв'язку — значок тут, а не повідомлення поверх сторінки */}
        {isDesktop && <NetChip />}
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
        {/* профіль, пароль, підписка, тема, друк — усе у вікні «Налаштування» (як у Discord) */}
        <button type="button" className="nav-item" title={t("nav.settings")} onClick={() => openModal("settings")}>
          <span className="ms">settings</span><span className="nav-item__label">{t("nav.settings")}</span>
        </button>
        {/* у самому низу — профіль: додати ще один, перейти на інший, вийти (app/ProfileMenu.jsx) */}
        <ProfileMenu />
      </div>
    </aside>
  );
}
