// Рядок кошика: назва, кількість (або вага з ваг), знижка (% чи ₴ за одиницю) і ціна продажу (лише вниз, не нижче межі
// знижок — min, сервер рахує її для цієї людини), сума; акцизні марки під рядком.
import { useEffect, useState } from "react";
import { t } from "../../../lib/i18n.js";
import { money, num, round2, qty as fmtQty } from "../../../lib/format.js";
import { useApp } from "../../../app/state.jsx";
import { ScanButton } from "../../../components/CameraScanner.jsx";

// 2200012012347 → «22 00012 01234 7»
const fmtLabel = (c) => (c.length === 13 ? `${c.slice(0, 2)} ${c.slice(2, 7)} ${c.slice(7, 12)} ${c[12]}` : c);

export function CartLine({ l, p, price, regular, max, canDiscount, onQty, onPrice, onStamps, onWeigh }) {
  const [q, setQ] = useState(String(l.qty));
  const [pr, setPr] = useState(price.toFixed(2));
  const [shake, setShake] = useState(0);
  // межа знижки: найменша ціна одиниці (null — без меж); why = none — на цей товар знижку не можна
  const min = p.disc_min != null ? parseFloat(p.disc_min) : null;
  const locked = min !== null && (p.disc_why === "none" || min >= p.price - 0.005);
  const canEdit = canDiscount && !locked;
  const [unit, setUnit] = useState("pct");
  const discOf = (pp) => (regular > 0 ? (unit === "pct" ? round2(((regular - pp) / regular) * 100) : round2(regular - pp)) : 0);
  const [dv, setDv] = useState(String(discOf(price) || ""));
  useEffect(() => setQ(String(l.qty)), [l.qty]);
  useEffect(() => { if (document.activeElement?.dataset.priceFor !== String(l.id)) setPr(price.toFixed(2)); }, [price, l.id]);
  useEffect(() => { if (document.activeElement?.dataset.discFor !== String(l.id)) { const d = discOf(price); setDv(d > 0 ? String(d) : ""); } }, [price, l.id, unit]); // eslint-disable-line
  const clampLow = (v) => { if (min !== null && v < min - 0.005) { setShake((s) => s + 1); return min; } return v; };
  const onPriceInput = (val) => {
    let v = parseFloat(val.replace(",", "."));
    if (v > p.price) { v = p.price; val = p.price.toFixed(2); setShake((s) => s + 1); }   // знижка — лише вниз від основної ціни
    setPr(val);
    if (val === "" || isNaN(v) || v < 0) onPrice(null);
    else onPrice(round2(v));
  };
  // знижка у % від основної ціни або в ₴ за одиницю → ціна (не нижче межі)
  const onDiscInput = (val) => {
    setDv(val);
    const v = parseFloat(String(val).replace(",", "."));
    if (val === "" || isNaN(v) || v <= 0) { onPrice(null); return; }
    let next = unit === "pct" ? regular * (1 - Math.min(v, 100) / 100) : regular - v;
    next = Math.min(p.price, clampLow(Math.max(0, next)));
    onPrice(Math.abs(next - p.price) < 0.005 ? null : round2(next));
  };
  const maxPct = min !== null && regular > 0 ? Math.max(0, Math.floor(((regular - min) / regular) * 1000) / 10) : null;
  return (
    <li className="cart-line">
      <div><span className="line-name">{p.name}</span>
        {l.label
          ? <span className="line-meta line-meta--scale"><span className="ms">scale</span>{t("scale.from_scale")} · {fmtLabel(l.label)}</span>
          : <span className="line-meta">{p.sku}{p.promo ? ` · ${t("promo.title")} ${p.promo}` : ""}</span>}</div>
      <button type="button" className="icon-btn cart-line__remove" aria-label={t("cart.remove")} title={t("cart.remove")} onClick={() => onQty(0)}><span className="ms">close</span></button>
      <div className="cart-line__bottom">
        {l.label ? (
          // вага з етикетки — її визначили ваги, касир не змінює (помилкову етикетку — хрестиком)
          <div className="qty-stepper qty-stepper--fixed" title={t("scale.from_scale")}>
            <span className="ms">scale</span><span className="qty-stepper__value">{fmtQty(l.qty)}</span><span className="qty-stepper__unit">{p.unitLabel}</span>
          </div>
        ) : l.wkey ? (
          // зважено на касі: натиснути — зважити ще раз
          <button type="button" className="qty-stepper qty-stepper--fixed qty-stepper--btn" title={t("weigh.again")} onClick={onWeigh}>
            <span className="ms">scale</span><span className="qty-stepper__value">{fmtQty(l.qty)}</span><span className="qty-stepper__unit">{p.unitLabel}</span>
          </button>
        ) : (
        <div className="qty-stepper">
          <button type="button" className="qty-stepper__btn" title={t("qty.less")} aria-label={t("qty.less")} onClick={() => onQty(l.qty - 1)}><span className="ms">remove</span></button>
          <input className="qty-stepper__input" aria-label={t("qty.field")} type="number" min="0" inputMode="decimal" step={p.whole ? "1" : "0.001"} value={q}
            onChange={(e) => setQ(e.target.value)} onBlur={() => onQty(num(q))} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
          <span className="qty-stepper__unit">{p.unitLabel}</span>
          <button type="button" className="qty-stepper__btn" title={t("qty.more")} aria-label={t("qty.more")} disabled={l.qty >= max} onClick={() => onQty(l.qty + 1)}><span className="ms">add</span></button>
        </div>
        )}
        {canEdit && (
          <div className="cart-line__disc">
            <label className={`price-input${shake ? " shake" : ""}`} key={`d${shake}`}>
              <input className="price-input__field" type="number" min="0" step={unit === "pct" ? "1" : "0.01"} inputMode="decimal" placeholder="0"
                aria-label={t("disc.line")} data-disc-for={l.id} value={dv} onChange={(e) => onDiscInput(e.target.value)}
                onBlur={() => { const d = discOf(price); setDv(d > 0 ? String(d) : ""); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
              <button type="button" className="price-input__unit" title={t("disc.unit_switch")} aria-label={t("disc.unit_switch")}
                onClick={() => setUnit((u) => (u === "pct" ? "sum" : "pct"))}>{unit === "pct" ? "%" : "₴"}</button>
            </label>
          </div>
        )}
        <div className="cart-line__price">
          <label key={shake} className={`price-input${shake ? " shake" : ""}`}>
            <input className="price-input__field" type="number" min={min !== null ? min.toFixed(2) : "0"} step="0.01" inputMode="decimal" max={regular.toFixed(2)} disabled={!canEdit}
              aria-label={t("cart.price")} data-price-for={l.id} value={pr} onChange={(e) => onPriceInput(e.target.value)}
              onBlur={() => { const v = clampLow(price); if (Math.abs(v - p.price) < 0.005) onPrice(null); else if (v !== price) onPrice(round2(v)); setPr(v.toFixed(2)); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
            <span className="price-input__suffix">₴</span>
          </label>
          <span className="cart-line__base" hidden={Math.abs(price - regular) < 0.005}>{money(regular)}</span>
        </div>
        <span className="cart-line__sum">{money(price * l.qty)}</span>
      </div>
      {canDiscount && min !== null && (
        <p className="cart-line__limit"><span className="ms">{locked ? "lock" : "info"}</span>
          {locked ? t("disc.line_none") : t("disc.line_max", { pct: maxPct, min: money(min) })}</p>
      )}
      {p.excise && <StampBox stamps={l.excise || []} need={l.qty} onChange={onStamps} />}
    </li>
  );
}

// Акцизні марки рядка: сканер вводить марку в поле (Enter) — вона з'являється в списку; × — прибрати помилкову
export const normStamp = (v) => String(v || "").replace(/\s+/g, "").toUpperCase();
function StampBox({ stamps, need, onChange }) {
  const { toast } = useApp();
  const [v, setV] = useState("");
  const done = stamps.length >= need;
  // марка зі сканера в полі (Enter) чи з камери телефона (fromCamera — помилка підписом у вікні камери, а не повідомленням)
  const take = (raw = v, fromCamera = false) => {
    const s = normStamp(raw);
    if (!s) return null;
    const fail = (text) => { if (!fromCamera) toast(text, "error"); return { ok: false, text }; };
    if (s.length < 4 || s.length > 64) return fail(t("excise.err_stamp_short"));
    if (stamps.includes(s)) { setV(""); return fail(t("excise.err_dup", { stamp: s })); }
    onChange([...stamps, s]); setV("");
    return { ok: true, text: s };
  };
  return (
    <div className="stamp-box">
      <p className={`term-status ${done ? "is-ok" : "is-err"}`}>{t("excise.count", { have: stamps.length, need })}</p>
      {!done && (
        <div className="search">
          <span className="ms search__icon">qr_code_scanner</span>
          <input className="search__input" autoComplete="off" spellCheck={false} placeholder={t("excise.scan_ph")} aria-label={t("excise.scan_ph")}
            value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); take(); } }} />
          {/* телефон: марок кілька (за кількістю) — камера сканує далі, доки не закриють */}
          <ScanButton once={false} onCode={(c) => take(c, true)} />
        </div>
      )}
      {!!stamps.length && (
        <ul className="stamp-box__list">
          {stamps.map((s) => (
            <li key={s} className="chip">{s}
              <button type="button" className="stamp-box__del" title={t("excise.remove")} aria-label={t("excise.remove")} onClick={() => onChange(stamps.filter((x) => x !== s))}><span className="ms">close</span></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
