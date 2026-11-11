// Каса внизу екрана на телефоні (до 768px) — на КОЖНІЙ сторінці магазину, замість нижніх кнопок розділів
// (розділи — кнопкою ліворуч від назви сторінки, app/Sidebar.jsx → MobileNav). Як «Charge» у POS-програмах:
// одна суцільна панель під великим пальцем, завжди каже, що робити зараз:
//   зміни немає           → зелена «Відкрити зміну» (немає права — пояснення, кого попросити)
//   зміна відкрита         → ліворуч «Зміна · у касі N ₴» (вікно знизу: внесення / видача, X-звіт, закрити зміну),
//                            праворуч чек: «Чек порожній» або зелена «сума · N поз. — До оплати ›»
//   зміна не сьогоднішня   → «Зміна» + червона «Закрити зміну»
// Чек: на сторінці товарів — справжній кошик (Products реєструє його через setCartDock); на інших сторінках —
// скільки позицій на столі (з пам'яті браузера), «До оплати» веде на товари й одразу відкриває кошик.
// Сканера тут немає: він — у полі пошуку товарів (один на екран).
import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { money } from "../lib/format.js";
import { local } from "../lib/storage.js";
import { useApp } from "./state.jsx";
import { Modal } from "../ui/index.js";
import { PrroCashModal, PrroTotalsModal, useShiftActions } from "../pages/products/PrroBar.jsx";
import { ReceiptModal } from "../components/print/Receipt.jsx";
import { OpenShiftModal, autoTill } from "./OpenShift.jsx";
import { shiftAway } from "../lib/device.js";

// головна кнопка панелі: значок · назва й підпис · «До оплати ›»; під час запиту до податкової крутиться значок, кнопка не блідне
// sum — сума праворуч великим шрифтом (не обрізається ніколи — обрізається підпис ліворуч)
function Main({ tone = "", icon, title, sub, go, sum, busy, ...rest }) {
  return (
    <button type="button" className={`sell-bar__main${tone ? " is-" + tone : ""}`} disabled={busy} aria-busy={busy || undefined} {...rest}>
      {(icon || busy) && <span className={`ms${busy ? " is-spinning" : ""}`}>{busy ? "progress_activity" : icon}</span>}
      <span className="sell-bar__info"><b>{title}</b>{sub && <i>{sub}</i>}</span>
      {sum && <span className="sell-bar__sum">{sum}<span className="ms">chevron_right</span></span>}
      {go && <span className="sell-bar__go">{go}<span className="ms">chevron_right</span></span>}
    </button>
  );
}

export function CashDock({ ctx, cart, reload }) {
  const { user, confirm, closeConfirm } = useApp();
  const loc = useLocation();
  const navigate = useNavigate();
  const [receipt, setReceipt] = useState(null);
  const [menu, setMenu] = useState(false);
  const [cash, setCash] = useState(false);
  const [totals, setTotals] = useState(null);
  const [opening, setOpening] = useState(false);        // вікно «Відкрити зміну» (вибір каси)
  const { busy, act, openShift, closeShift } = useShiftActions(ctx, reload, setReceipt);
  const id = ctx.store.id, base = `/stores/${id}`;
  // інша сторінка магазину: скільки позицій на обраному столі (кошик зберігається в браузері, CartModal)
  const stored = useMemo(() => {
    if (cart || !user) return 0;
    const d = local.json(`ebox-lite:desks:u${user.id}:s${id}`, null);
    return d?.list?.find((x) => x.n === d.active)?.cart?.length || 0;
  }, [cart, user, id, loc.pathname]);
  if (!ctx.can.sell) return null;

  const p = ctx.prro, prroOn = p.mode !== "off";
  const sh = prroOn ? p.shift : null;
  const away = prroOn && shiftAway(sh);
  const locked = prroOn && (!sh || sh.stale || away);
  const canShift = ctx.can.shift;
  const drawer = sh && sh.cash != null ? money(sh.cash) : null;
  const toCart = () => (cart ? cart.open() : navigate(`${base}/sale?cart=1`));

  // каса визначається сама (телефон — та, що обирали востаннє); інакше — вікно вибору
  const startOpen = async () => {
    const a = await autoTill(ctx);
    if (a) openShift(a.wsId); else setOpening(true);
  };
  let main;
  // зміну відкрито на іншому пристрої: та сама зміна продовжується тут, без закриття
  const moveHere = () => confirm({ title: t("prro.shift_move_title"), okLabel: t("prro.shift_move"), icon: "move_down", primary: true,
    text: t("prro.shift_move_text", { device: sh.device_name || t("prro.other_device"), time: sh.opened, name: sh.opened_by || "—" }),
    onOk: () => { closeConfirm(); act("shift/transfer"); } });
  if (away && canShift) {
    main = <Main busy={busy} tone="primary" icon="move_down" title={t("prro.shift_move")} onClick={moveHere} data-ro-hide
      sub={t("prro.shift_away_sub", { device: sh.device_name || t("prro.other_device"), time: sh.opened, name: sh.opened_by || "—" })} />;
  } else if (away) {
    main = (
      <div className="sell-bar__main is-note" role="status">
        <span className="ms">devices</span>
        <span className="sell-bar__info"><b>{t("prro.shift_away")}</b><i>{t("sell.ask_open")}</i></span>
      </div>
    );
  } else if (locked && !canShift) {
    // відкрити зміну може лише той, кому дозволено: не кнопка, а пояснення
    main = (
      <div className="sell-bar__main is-note" role="status">
        <span className="ms">lock</span>
        <span className="sell-bar__info"><b>{t(sh ? "sell.stale_title" : "sell.closed_title")}</b><i>{t("sell.ask_open")}</i></span>
      </div>
    );
  } else if (locked && sh) {
    main = <Main busy={busy} tone="danger" icon="lock" title={t("prro.close_shift")} sub={t("sell.stale_hint")} onClick={closeShift} />;
  } else if (locked) {
    main = <Main busy={busy} tone="primary" icon="lock_open" title={t("prro.open_shift")} sub={t("sell.closed_hint")} onClick={startOpen} data-ro-hide />;
  } else if (cart) {
    const info = cart.info;
    main = info.n > 0
      ? <Main tone="primary" title={t("cash.to_pay")} data-modal-open="cart-modal" onClick={toCart} sum={money(info.total || 0)}
          sub={`${t("cash.lines", { n: info.n })}${info.list.length > 1 ? ` · ${t("desk.word")} ${info.desk}` : ""}`} aria-label={t("cart.show_desk", { n: info.desk })} />
      : <Main icon="shopping_cart" title={t("sell.empty_title")} sub={t("sell.empty_hint")} data-modal-open="cart-modal" onClick={toCart}
          aria-label={t("cart.show_desk", { n: info.desk })} />;
  } else {
    main = stored > 0
      ? <Main tone="primary" icon="shopping_cart" title={t("cash.lines", { n: stored })} sub={t("sell.open_cart")} go={t("cash.to_pay")} onClick={toCart} />
      : <Main icon="shopping_cart" title={t("sell.empty_title")} sub={t("sell.go_products")} onClick={() => navigate(`${base}/sale`)} />;
  }

  const xReport = async () => { setMenu(false); const d = await api.get(`/api/stores/${id}/prro/totals`); setTotals(d.ok ? d : { error: d.error }); };
  const run = (fn) => () => { setMenu(false); fn(); };
  return (
    <>
      <div className="sell-bar cash-dock">
        {sh && (
          <button type="button" className={`sell-bar__shift${sh.stale ? " is-stale" : ""}${p.testing ? " is-test" : ""}`} aria-haspopup="dialog"
            onClick={() => setMenu(true)} title={sh.stale ? t("prro.stale") : t("prro.bar_open", { time: sh.opened, name: sh.opened_by || "—" })}>
            <small><span className="sell-bar__dot" aria-hidden="true"></span>{t("prro.shift_word")}{p.testing && <em className="sell-bar__test">{t("prro.test_short")}</em>}</small>
            <b>{drawer || sh.opened}</b>
          </button>
        )}
        {main}
      </div>
      {sh && (
        <Modal open={menu} onClose={() => setMenu(false)} id="shift-menu" className="modal--sm" title={t("prro.shift_word")}
          sub={t("prro.bar_open", { time: sh.opened, name: sh.opened_by || "—" })}>
          <div className="shift-menu">
            {drawer && <p className="shift-menu__cash"><span>{t("prro.in_drawer_title")}</span><b>{drawer}</b></p>}
            {p.testing && <p className="shift-bar__test"><span className="ms">science</span>{t("prro.test_label")}</p>}
            {ctx.can.service_cash && !sh.stale && <button type="button" className="shift-menu__btn" data-modal-open="prro-cash-modal" onClick={run(() => setCash(true))}><span className="ms">payments</span>{t("prro.cash_menu")}</button>}
            <button type="button" className="shift-menu__btn" onClick={xReport}><span className="ms">summarize</span>{t("prro.x_report")}</button>
            {canShift && <button type="button" className={`shift-menu__btn${sh.stale ? " is-primary" : " is-danger"}`} onClick={run(closeShift)}><span className="ms">lock</span>{t("prro.close_shift")}</button>}
          </div>
        </Modal>
      )}
      {prroOn && <PrroCashModal open={cash} onClose={() => setCash(false)} storeId={id} onDone={reload} />}
      {prroOn && <PrroTotalsModal data={totals} onClose={() => setTotals(null)} />}
      <ReceiptModal url={receipt} storeId={id} onClose={() => setReceipt(null)} />
      <OpenShiftModal open={opening} store={ctx} onClose={() => setOpening(false)} onOpen={(wsId) => { setOpening(false); openShift(wsId); }} />
    </>
  );
}
