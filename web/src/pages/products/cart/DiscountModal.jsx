// «Знижка» в кошику: на весь чек або на одну категорію товарів чека — відсотком чи сумою.
// Відсоток — від звичайної ціни кожного рядка; сума — ділиться між рядками пропорційно до їхніх сум.
// Кожен рядок — не нижче своєї найменшої ціни (межі знижок: людина, категорія, закупівля); що не влізло — касир бачить.
import { useMemo, useState } from "react";
import { t } from "../../../lib/i18n.js";
import { money, num, round2 } from "../../../lib/format.js";
import { Modal, Segmented, Select } from "../../../ui/index.js";

// lines: [{key, id, qty, price (поточна), allowed (звичайна/акційна), regular (основна), min, cat, catName}]
export function applyDiscount(lines, { kind, value }) {
  const v = Math.max(0, num(value));
  const out = new Map();
  let wanted = 0, given = 0;
  if (kind === "pct") {
    for (const l of lines) {
      const target = round2(l.regular * (1 - Math.min(v, 100) / 100));
      const price = round2(Math.min(l.allowed, Math.max(l.min, target)));
      wanted += Math.max(0, l.allowed - target) * l.qty; given += (l.allowed - price) * l.qty;
      out.set(l.key, price);
    }
  } else {
    const base = lines.reduce((s, l) => s + l.allowed * l.qty, 0);
    wanted = Math.min(v, base);
    for (const l of lines) {
      const share = base > 0 ? (wanted * l.allowed * l.qty) / base : 0;
      const price = round2(Math.min(l.allowed, Math.max(l.min, l.allowed - share / l.qty)));
      given += (l.allowed - price) * l.qty;
      out.set(l.key, price);
    }
  }
  return { prices: out, wanted: round2(wanted), given: round2(given) };
}

export function DiscountModal({ open, onClose, lines, onApply }) {
  const cats = useMemo(() => {
    const m = new Map();
    for (const l of lines) if (l.cat) m.set(String(l.cat), l.catName || t("disc.no_name"));
    return [...m.entries()];
  }, [lines]);
  const [target, setTarget] = useState("all");
  const [kind, setKind] = useState("pct");
  const [value, setValue] = useState("");
  const picked = target === "all" ? lines : lines.filter((l) => String(l.cat) === target);
  const res = applyDiscount(picked, { kind, value });
  const short = res.wanted - res.given > 0.009;
  const apply = (reset = false) => { onApply(reset ? new Map(picked.map((l) => [l.key, null])) : res.prices); onClose(); };
  return (
    <Modal open={open} onClose={onClose} id="cart-discount-modal" className="modal--sm" title={t("disc.cart_title")}
      footer={<>
        <button type="button" className="btn btn--text" onClick={() => apply(true)}>{t("disc.cart_reset")}</button>
        <button type="button" className="btn btn--primary" data-autofocus disabled={!(num(value) > 0)} onClick={() => apply()}>{t("disc.cart_apply")}</button>
      </>}>
      <div className="field">
        <span className="field__label">{t("disc.cart_target")}</span>
        <div className="combo combo--single">
          <Select full value={target} onChange={setTarget} ariaLabel={t("disc.cart_target")}
            options={[{ value: "all", label: t("disc.cart_all") }, ...cats.map(([id, name]) => ({ value: id, label: t("disc.cart_cat", { name }) }))]} />
        </div>
      </div>
      <Segmented name="disc-kind" value={kind} onChange={setKind} ariaLabel={t("disc.cart_kind")}
        options={[{ value: "pct", label: t("disc.kind_pct") }, { value: "sum", label: t("disc.kind_sum") }]} />
      <label className="price-input price-input--block">
        <input className="price-input__field" type="number" min="0" step={kind === "pct" ? "1" : "0.01"} inputMode="decimal" value={value}
          aria-label={t("disc.cart_value")} placeholder="0" onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && num(value) > 0) { e.preventDefault(); apply(); } }} />
        <span className="price-input__suffix">{kind === "pct" ? "%" : "₴"}</span>
      </label>
      {num(value) > 0 && (
        <p className={`note note--sm${short ? " note--amber" : ""}`}>
          <span className="ms">{short ? "warning" : "sell"}</span>
          <span>{short ? t("disc.cart_short", { given: money(res.given), wanted: money(res.wanted) }) : t("disc.cart_ok", { given: money(res.given), n: picked.length })}</span>
        </p>
      )}
    </Modal>
  );
}
