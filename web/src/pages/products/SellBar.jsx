// Панель каси на телефоні — над нижньою панеллю розділів, під великим пальцем (як «Charge» у POS-програмах).
// Суцільна (не прозора) і завжди каже, що робити зараз, замість сірої вимкненої кнопки:
//   зміни немає        → зелена «Відкрити зміну» (немає права — пояснення, кого попросити)
//   зміна не сьогоднішня → червона «Закрити зміну»
//   чек порожній       → «Чек порожній» (відкриває кошик: столи, підказка)
//   у чеку є товари    → зелена «сума · N поз. — До оплати ›»
// Ліворуч — сканер камерою (лише телефон і планшет, лише коли продавати можна).
import { t } from "../../lib/i18n.js";
import { money } from "../../lib/format.js";
import { unlockSound } from "../../lib/beep.js";
import { useShiftActions } from "./PrroBar.jsx";

// головна кнопка панелі: значок · назва й підпис · «До оплати ›»; під час запиту до податкової — крутиться значок
function Main({ tone = "", icon, title, sub, go, busy, ...rest }) {
  return (
    <button type="button" className={`sell-bar__main${tone ? " is-" + tone : ""}`} disabled={busy} aria-busy={busy || undefined} {...rest}>
      <span className={`ms${busy ? " is-spinning" : ""}`}>{busy ? "progress_activity" : icon}</span>
      <span className="sell-bar__info"><b>{title}</b>{sub && <i>{sub}</i>}</span>
      {go && <span className="sell-bar__go">{go}<span className="ms">chevron_right</span></span>}
    </button>
  );
}

export function SellBar({ ctx, info, locked, hasCamera, onCamera, onCart, onChanged, onReceipt }) {
  const { busy, openShift, closeShift } = useShiftActions(ctx, onChanged, onReceipt);
  const sh = ctx.prro.shift, canShift = ctx.can.shift;
  let main;
  if (locked && !canShift) {
    // відкрити зміну може лише той, кому дозволено, — не кнопка, а пояснення
    main = (
      <div className="sell-bar__main is-note" role="status">
        <span className="ms">lock</span>
        <span className="sell-bar__info"><b>{t(sh ? "sell.stale_title" : "sell.closed_title")}</b><i>{t("sell.ask_open")}</i></span>
      </div>
    );
  } else if (locked && sh) {
    main = <Main busy={busy} tone="danger" icon="lock" title={t("prro.close_shift")} sub={t("sell.stale_hint")} onClick={closeShift} />;
  } else if (locked) {
    main = <Main busy={busy} tone="primary" icon="lock_open" title={t("prro.open_shift")} sub={t("sell.closed_hint")} onClick={openShift} data-ro-hide />;
  } else if (info.n > 0) {
    main = <Main tone="primary" icon="shopping_cart" title={money(info.total || 0)} data-modal-open="cart-modal" onClick={onCart}
      sub={`${t("cash.lines", { n: info.n })}${info.list.length > 1 ? ` · ${t("desk.word")} ${info.desk}` : ""}`} go={t("cash.to_pay")}
      aria-label={t("cart.show_desk", { n: info.desk })} />;
  } else {
    main = <Main icon="shopping_cart" title={t("sell.empty_title")} sub={t("sell.empty_hint")} data-modal-open="cart-modal" onClick={onCart}
      aria-label={t("cart.show_desk", { n: info.desk })} />;
  }
  return (
    <div className="sell-bar">
      {hasCamera && !locked && (
        <button type="button" className="sell-bar__scan" aria-label={t("scan.camera")} title={t("scan.camera")}
          onClick={() => { unlockSound(); onCamera(); }}><span className="ms">barcode_scanner</span></button>
      )}
      {main}
    </div>
  );
}
